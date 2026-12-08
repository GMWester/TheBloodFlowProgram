//! Module files and network access for modules (SDK: BloodFlow.files / BloodFlow.net).
//!
//! Each module gets a private folder `<data>/module-files/<id>/` for large data such as
//! offline maps. Files are downloaded straight to disk by Rust (no size limit through the
//! IPC bridge), written from the module, and read back through the bfmod protocol at
//! `<module base>/<id>/~files/<name>` with plain fetch().

use crate::{modules, AppState};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Runtime, State};

const MAX_DOWNLOAD: u64 = 4 * 1024 * 1024 * 1024; // 4 GB per file
const MAX_HTTP_RESPONSE: usize = 16 * 1024 * 1024; // BloodFlow.net.fetch is for small requests

pub fn files_root(state: &AppState, id: &str) -> PathBuf {
    state.paths.root.join("module-files").join(id)
}

/// "[137,80,78,71]" -> the bytes, when the text is nothing but a JSON list of byte values.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn number_list(b: &[u8]) -> Option<Vec<u8>> {
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_whitespace() {
        i += 1;
    }
    if b.get(i) != Some(&b'[') {
        return None;
    }
    let mut out = Vec::with_capacity(b.len() / 3);
    let mut v: i32 = -1;
    let mut closed = false;
    for &c in &b[i + 1..] {
        if closed {
            if !c.is_ascii_whitespace() {
                return None;
            }
        } else if c.is_ascii_digit() {
            v = if v < 0 { 0 } else { v * 10 } + (c - b'0') as i32;
            if v > 255 {
                return None;
            }
        } else if c == b',' || c == b']' {
            if v < 0 {
                if c == b']' && out.is_empty() {
                    closed = true;
                    continue;
                }
                return None;
            }
            out.push(v as u8);
            v = -1;
            closed = c == b']';
        } else if !c.is_ascii_whitespace() {
            return None;
        }
    }
    (closed && !out.is_empty()).then_some(out)
}

/// BloodFlow 1.2.1 and older wrote module files on Android as a text list of numbers
/// ("[137,80,78,...]", the way Tauri sends bytes there). Turns them back into bytes, once.
#[cfg(target_os = "android")]
pub fn repair_number_lists(state: &AppState) {
    use std::io::Read;
    let root = state.paths.root.join("module-files");
    let marker = root.join(".lists-repaired");
    if marker.exists() {
        return;
    }
    fn visit(dir: &Path) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                visit(&p);
                continue;
            }
            let mut head = [0u8; 2];
            let looks = std::fs::File::open(&p).and_then(|mut f| f.read_exact(&mut head)).is_ok()
                && head[0] == b'['
                && head[1].is_ascii_digit();
            if looks {
                if let Some(bytes) = std::fs::read(&p).ok().and_then(|b| number_list(&b)) {
                    let _ = crate::paths::write_atomic(&p, &bytes);
                }
            }
        }
    }
    visit(&root);
    let _ = std::fs::create_dir_all(&root);
    let _ = std::fs::write(marker, b"1");
}

/// "tiles/r1/60_24.json" -> safe path inside the module's folder.
pub fn file_path(state: &AppState, id: &str, name: &str) -> Result<PathBuf, String> {
    if !modules::valid_id(id) {
        return Err("Invalid module id".into());
    }
    let ok_chars = name.len() <= 240
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-/ ".contains(c));
    let rel = modules::safe_relative(name).filter(|_| ok_chars).ok_or("Invalid file name: use letters, digits, . _ - / only")?;
    Ok(files_root(state, id).join(rel))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileProgress<'a> {
    id: &'a str,
    name: &'a str,
    received: u64,
    total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    name: String,
    bytes: u64,
    modified: u64,
}

fn check_url(url: &str) -> Result<(), String> {
    if url.starts_with("https://") || url.starts_with("http://") {
        Ok(())
    } else {
        Err("Only http and https addresses are allowed".into())
    }
}

fn build_request(
    client: &reqwest::Client,
    url: &str,
    method: Option<&str>,
    body: Option<String>,
    headers: Option<HashMap<String, String>>,
) -> Result<reqwest::RequestBuilder, String> {
    let method = reqwest::Method::from_bytes(method.unwrap_or("GET").to_uppercase().as_bytes())
        .map_err(|_| "Invalid HTTP method".to_string())?;
    let mut req = client.request(method, url);
    for (k, v) in headers.unwrap_or_default() {
        if k.eq_ignore_ascii_case("user-agent") || k.eq_ignore_ascii_case("host") {
            continue;
        }
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    Ok(req)
}

/// Download a URL straight into a module file. Emits `module-file-progress`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn module_file_download<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    name: String,
    url: String,
    method: Option<String>,
    body: Option<String>,
    headers: Option<HashMap<String, String>>,
    resume: Option<bool>,
) -> Result<serde_json::Value, String> {
    check_url(&url)?;
    let target = file_path(&state, &id, &name)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let key = format!("{id}/{name}");
    cancelled().lock().map(|mut c| c.remove(&key)).ok();
    let part = target.with_extension("part");
    // resume: continue a .part left by an interrupted download (servers that answer ranges)
    let resume = resume.unwrap_or(false);
    let mut headers = headers.unwrap_or_default();
    let have = if resume { std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) } else { 0 };
    // the caller's own single range ("bytes=a-b" or "bytes=a-") moves on by what is there
    let asked = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("range")).map(|(k, v)| (k.clone(), v.clone()));
    let have = match (&asked, have) {
        (_, 0) => 0,
        (None, h) => {
            headers.insert("Range".into(), format!("bytes={h}-"));
            h
        }
        (Some((k, v)), h) => {
            let r = v.trim().strip_prefix("bytes=").and_then(|r| r.split_once('-')).filter(|_| !v.contains(','));
            match r.and_then(|(a, b)| Some((a.trim().parse::<u64>().ok()?, b.trim().to_string()))) {
                Some((a, b)) if b.is_empty() || b.parse::<u64>().map(|e| a + h <= e).unwrap_or(false) => {
                    headers.insert(k.clone(), format!("bytes={}-{}", a + h, b));
                    h
                }
                _ => 0,
            }
        }
    };
    let client = modules::http_client()?;
    let mut resp = build_request(&client, &url, method.as_deref(), body, Some(headers))?
        .send()
        .await
        .map_err(|e| format!("Cannot reach {url}: {e}"))?;
    let mut status = resp.status().as_u16();
    // 206 to our own range: append; anything else starts over
    let appending = have > 0 && status == 206;
    if appending {
        status = 200;
    }
    let total = resp.content_length().map(|n| if appending { n + have } else { n });
    let mut file = if appending {
        std::fs::OpenOptions::new().append(true).open(&part).map_err(|e| e.to_string())?
    } else {
        std::fs::File::create(&part).map_err(|e| e.to_string())?
    };
    let mut received: u64 = if appending { have } else { 0 };
    let mut last_emit: u64 = 0;
    let _ = app.emit("module-file-progress", FileProgress { id: &id, name: &name, received, total });
    loop {
        if cancelled().lock().map(|mut c| c.remove(&key)).unwrap_or(false) {
            drop(file);
            let _ = std::fs::remove_file(&part);
            return Err("Download cancelled".into());
        }
        let chunk = match resp.chunk().await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(e) => {
                drop(file);
                if !resume {
                    let _ = std::fs::remove_file(&part);
                }
                return Err(format!("Download interrupted: {e}"));
            }
        };
        received += chunk.len() as u64;
        if received > MAX_DOWNLOAD {
            drop(file);
            let _ = std::fs::remove_file(&part);
            return Err("Download is larger than 4 GB".into());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        if received - last_emit > 256 * 1024 {
            last_emit = received;
            let _ = app.emit("module-file-progress", FileProgress { id: &id, name: &name, received, total });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    std::fs::rename(&part, &target).map_err(|e| e.to_string())?;
    let _ = app.emit("module-file-progress", FileProgress { id: &id, name: &name, received, total: Some(received) });
    Ok(serde_json::json!({ "status": status, "bytes": received }))
}

fn cancelled() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static C: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = std::sync::OnceLock::new();
    C.get_or_init(Default::default)
}

/// Stop a module's download of `name` (its .part file is removed).
#[tauri::command]
pub fn module_file_download_cancel(id: String, name: String) {
    if let Ok(mut c) = cancelled().lock() {
        c.insert(format!("{id}/{name}"));
    }
}

/// Write a module file. Raw body = file bytes; headers `x-bf-module` and `x-bf-name`
/// (URL-encoded) say where. Sent from the app's bridge, never directly by modules.
#[tauri::command]
pub fn module_file_write<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<u64, String> {
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().to_string())
            .ok_or_else(|| format!("Missing {k}"))
    };
    let id = header("x-bf-module")?;
    let name = header("x-bf-name")?;
    let target = file_path(&state, &id, &name)?;
    let bytes = crate::docs::body_bytes(&app, &request)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    crate::paths::write_atomic(&target, &bytes)?;
    Ok(bytes.len() as u64)
}

fn walk(base: &Path, dir: &Path, out: &mut Vec<FileInfo>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            walk(base, &p, out);
        } else if let Ok(meta) = e.metadata() {
            let name = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            if name.ends_with(".part") || name.ends_with(".tmp") {
                continue;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            out.push(FileInfo { name, bytes: meta.len(), modified });
        }
    }
}

/// Files of a module, optionally only those under a folder prefix.
#[tauri::command]
pub fn module_file_list(state: State<'_, AppState>, id: String, prefix: Option<String>) -> Result<Vec<FileInfo>, String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let root = files_root(&state, &id);
    let start = match prefix.as_deref().filter(|p| !p.is_empty()) {
        Some(p) => file_path(&state, &id, p)?,
        None => root.clone(),
    };
    let mut out = Vec::new();
    walk(&root, &start, &mut out);
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Remove a file, or a whole folder when `name` is a folder.
#[tauri::command]
pub fn module_file_remove(state: State<'_, AppState>, id: String, name: String) -> Result<(), String> {
    let p = file_path(&state, &id, &name)?;
    if p.is_dir() {
        std::fs::remove_dir_all(&p).map_err(|e| e.to_string())
    } else if p.exists() {
        std::fs::remove_file(&p).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn module_file_usage(state: State<'_, AppState>, id: String) -> Result<u64, String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let mut out = Vec::new();
    let root = files_root(&state, &id);
    walk(&root, &root, &mut out);
    Ok(out.iter().map(|f| f.bytes).sum())
}

/// Small HTTP request on behalf of a module (identifies as BloodFlow, no CORS limits).
#[tauri::command]
pub async fn module_http(
    url: String,
    method: Option<String>,
    body: Option<String>,
    headers: Option<HashMap<String, String>>,
) -> Result<serde_json::Value, String> {
    check_url(&url)?;
    let client = modules::http_client()?;
    let resp = build_request(&client, &url, method.as_deref(), body, headers)?
        .send()
        .await
        .map_err(|e| format!("Cannot reach {url}: {e}"))?;
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_HTTP_RESPONSE {
        return Err("Response is larger than 16 MB; use BloodFlow.files.download".into());
    }
    Ok(serde_json::json!({
        "status": status,
        "contentType": content_type,
        "body": String::from_utf8_lossy(&bytes),
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn number_lists() {
        assert_eq!(super::number_list(b"[137,80, 78,71]"), Some(vec![137, 80, 78, 71]));
        assert_eq!(super::number_list(b" [0]\n"), Some(vec![0]));
        assert_eq!(super::number_list(b"[256]"), None);
        assert_eq!(super::number_list(b"[1,,2]"), None);
        assert_eq!(super::number_list(b"[1,2"), None);
        assert_eq!(super::number_list(b"{\"a\":1}"), None);
        assert_eq!(super::number_list(b"[1.5]"), None);
        assert_eq!(super::number_list(b"[]"), None);
    }

    #[test]
    fn names() {
        let ok = |n: &str| crate::modules::safe_relative(n).is_some() && n.chars().all(|c| c.is_ascii_alphanumeric() || "._-/ ".contains(c));
        assert!(ok("tiles/r1/60_24.json"));
        assert!(!ok("../x"));
        assert!(!ok("a\\b"));
    }
}
