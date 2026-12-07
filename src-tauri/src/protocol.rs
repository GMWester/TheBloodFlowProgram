//! `bfmod://` protocol: serves installed module files and the module SDK.
//!
//! URL layout (the host differs per platform, the path does not):
//!   macOS / Linux / iOS : bfmod://localhost/<module-id>/<path>
//!   Windows / Android   : http://bfmod.localhost/<module-id>/<path>
//!   SDK                 : .../_sdk/bloodflow.js, .../_sdk/bloodflow.css, .../_sdk/fonts/*.woff2

use crate::{modules, AppState};
use std::path::PathBuf;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

pub const SCHEME: &str = "bfmod";

#[cfg(any(windows, target_os = "android"))]
pub const BASE_URL: &str = "http://bfmod.localhost";
#[cfg(not(any(windows, target_os = "android")))]
pub const BASE_URL: &str = "bfmod://localhost";

const SDK_JS: &[u8] = include_bytes!("../../src/sdk/bloodflow.js");
const SDK_CSS: &[u8] = include_bytes!("../../src/sdk/bloodflow.css");
const FONT_LATIN: &[u8] = include_bytes!("../../src/fonts/archivo-latin.woff2");
const FONT_LATIN_EXT: &[u8] = include_bytes!("../../src/fonts/archivo-latin-ext.woff2");

pub fn handle<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    std::thread::spawn(move || {
        let response = match app.try_state::<AppState>() {
            Some(state) => serve(&state, &request),
            None => text(StatusCode::SERVICE_UNAVAILABLE, "starting"),
        };
        responder.respond(response);
    });
}

fn text(status: StatusCode, body: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body.as_bytes().to_vec())
        .unwrap()
}

pub fn mime_for(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "txt" | "md" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn ok(bytes: Vec<u8>, mime: &str, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCEPT_RANGES, "bytes")
        .header("X-Content-Type-Options", "nosniff");
    // Minimal single-range support so <audio>/<video> can seek.
    if let Some(range) = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_range(range, bytes.len()) {
            let slice = bytes[start..=end].to_vec();
            return builder
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{}", bytes.len()))
                .body(slice)
                .unwrap();
        }
    }
    builder.status(StatusCode::OK).body(bytes).unwrap()
}

fn parse_range(value: &str, len: usize) -> Option<(usize, usize)> {
    if len == 0 {
        return None;
    }
    let spec = value.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: usize = b.parse().ok()?;
        (len.saturating_sub(n), len - 1)
    } else {
        let s: usize = a.parse().ok()?;
        let e: usize = if b.is_empty() { len - 1 } else { b.parse().ok()? };
        (s, e.min(len - 1))
    };
    (start <= end && start < len).then_some((start, end))
}

fn serve(state: &AppState, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() == tauri::http::Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
            .body(Vec::new())
            .unwrap();
    }
    let raw = request.uri().path();
    let decoded = percent_encoding::percent_decode_str(raw).decode_utf8_lossy().to_string();
    let path = decoded.trim_start_matches('/');

    if let Some(rest) = path.strip_prefix("_sdk/") {
        return match rest {
            "bloodflow.js" => ok(SDK_JS.to_vec(), mime_for(rest), request),
            "bloodflow.css" => ok(SDK_CSS.to_vec(), mime_for(rest), request),
            "fonts/archivo-latin.woff2" => ok(FONT_LATIN.to_vec(), mime_for(rest), request),
            "fonts/archivo-latin-ext.woff2" => ok(FONT_LATIN_EXT.to_vec(), mime_for(rest), request),
            "logo.svg" => ok(crate::icons::APP_LOGO_SVG.to_vec(), mime_for(rest), request),
            _ => text(StatusCode::NOT_FOUND, "not found"),
        };
    }

    let (id, rel) = path.split_once('/').unwrap_or((path, ""));
    if !modules::valid_id(id) {
        return text(StatusCode::NOT_FOUND, "unknown module");
    }
    // Module data files (BloodFlow.files): <id>/~files/<name>
    if let Some(name) = rel.strip_prefix("~files/") {
        return match crate::files::file_path(state, id, name) {
            Ok(p) => match std::fs::read(&p) {
                Ok(bytes) => ok(bytes, mime_for(name), request),
                Err(_) => text(StatusCode::NOT_FOUND, "not found"),
            },
            Err(_) => text(StatusCode::FORBIDDEN, "forbidden"),
        };
    }
    let base = state.paths.module_dir(id);
    let rel = if rel.is_empty() {
        match modules::read_manifest(&base) {
            Ok(m) => m.entry,
            Err(_) => return text(StatusCode::NOT_FOUND, "module not installed"),
        }
    } else {
        rel.to_string()
    };
    let Some(rel_path) = modules::safe_relative(&rel) else {
        return text(StatusCode::FORBIDDEN, "forbidden");
    };
    let mut file: PathBuf = base.join(rel_path);
    if file.is_dir() {
        file = file.join("index.html");
    }
    // Defence in depth: the resolved file must still be inside the module folder.
    match (file.canonicalize(), base.canonicalize()) {
        (Ok(f), Ok(b)) if f.starts_with(&b) => match std::fs::read(&f) {
            Ok(bytes) => ok(bytes, mime_for(&f.to_string_lossy()), request),
            Err(_) => text(StatusCode::NOT_FOUND, "not found"),
        },
        _ => text(StatusCode::NOT_FOUND, "not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 9)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=200-", 100), None);
    }
}
