//! Module files and network access for modules (SDK: BloodFlow.files / BloodFlow.net).
//!
//! Each module gets a private folder `<data>/module-files/<id>/` for large data such as
//! offline maps. Files are downloaded straight to disk by Rust (no size limit through the
//! IPC bridge), written from the module, and read back through the bfmod protocol at
//! `<module base>/<id>/~files/<name>` with plain fetch().

use crate::{modules, AppState};
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::io::{Read, Write};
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

/// A module's download besides its address and target.
#[derive(Default)]
struct Ask {
    method: Option<String>,
    body: Option<String>,
    headers: HashMap<String, String>,
    resume: bool,
    /// What the whole file must add up to (hexadecimal).
    sha1: Option<String>,
}

/// Download a URL straight into a module file. Emits `module-file-progress`. With `sha1` a file that adds
/// up to something else is an error and does not stay.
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
    sha1: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = file_path(&state, &id, &name)?;
    let key = format!("{id}/{name}");
    cancelled().lock().map(|mut c| c.remove(&key)).ok();
    let ask = Ask { method, body, headers: headers.unwrap_or_default(), resume: resume.unwrap_or(false), sha1 };
    let tell = |received, total| drop(app.emit("module-file-progress", FileProgress { id: &id, name: &name, received, total }));
    let stop = || cancelled().lock().map(|mut c| c.remove(&key)).unwrap_or(false);
    let (status, received) = download(&target, &url, ask, tell, stop).await?;
    Ok(serde_json::json!({ "status": status, "bytes": received }))
}

/// Downloads into `target` through a `.part` file next to it: the answer's status and the size.
async fn download(target: &Path, url: &str, ask: Ask, progress: impl Fn(u64, Option<u64>), cancelled: impl Fn() -> bool) -> Result<(u16, u64), String> {
    check_url(url)?;
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = target.with_extension("part");
    // resume: continue a .part left by an interrupted download (servers that answer ranges)
    let Ask { method, body, mut headers, resume, sha1 } = ask;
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
    let mut resp = build_request(&client, url, method.as_deref(), body, Some(headers))?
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
    let mut sum = sha1.is_some().then(Sha1::new);
    if let (Some(s), true) = (&mut sum, appending) {
        let mut there = std::fs::File::open(&part).map_err(|e| e.to_string())?.take(have);
        std::io::copy(&mut there, &mut HashWriter(s)).map_err(|e| e.to_string())?;
    }
    let mut last_emit: u64 = 0;
    progress(received, total);
    loop {
        if cancelled() {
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
        if let Some(s) = &mut sum {
            s.update(&chunk);
        }
        if received - last_emit > 256 * 1024 {
            last_emit = received;
            progress(received, total);
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if let (Some(s), Some(want)) = (sum, &sha1) {
        // "not found" and the like: the status says it, and the page that came with it is not the file
        if !(200..300).contains(&status) {
            let _ = std::fs::remove_file(&part);
            return Ok((status, received));
        }
        if !want.eq_ignore_ascii_case(&hex(&s.finalize())) {
            let _ = std::fs::remove_file(&part);
            return Err(format!("{} arrived damaged", target.file_name().unwrap_or_default().to_string_lossy()));
        }
    }
    std::fs::rename(&part, target).map_err(|e| e.to_string())?;
    progress(received, Some(received));
    Ok((status, received))
}

struct HashWriter<'a>(&'a mut Sha1);

impl Write for HashWriter<'_> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.update(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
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

/// Move a file or folder inside the module's folder. A file takes the place of another one.
#[tauri::command]
pub fn module_file_move(state: State<'_, AppState>, id: String, from: String, to: String) -> Result<(), String> {
    move_file(&state, &id, &from, &to)
}

fn move_file(state: &AppState, id: &str, from: &str, to: &str) -> Result<(), String> {
    let (a, b) = (file_path(state, id, from)?, file_path(state, id, to)?);
    if !a.exists() {
        return Err(format!("There is no {from}"));
    }
    if b.is_dir() {
        return Err(format!("{to} is there already"));
    }
    if let Some(parent) = b.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&a, &b).map_err(|e| format!("{from} cannot be moved: {e}"))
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
    use super::*;
    use crate::testing::{go, state, web};

    fn folder() -> PathBuf {
        let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let d = std::env::temp_dir().join(format!("bloodflow-files-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_download_is_checked() {
        let body = vec![5u8; 100_000];
        let sum = hex(&Sha1::digest(&body));
        let w = web(|_| HashMap::from([("/mod.jar".to_string(), body.clone())]));
        let d = folder();
        let (to, part) = (d.join("mod.jar"), d.join("mod.part"));
        let get = |sha1: &str, resume: bool, path: &str| {
            let ask = Ask { sha1: Some(sha1.into()), resume, ..Ask::default() };
            go(download(&to, &format!("{}{path}", w.at), ask, |_, _| {}, || false))
        };
        let nothing_left = || std::fs::read_dir(&d).unwrap().count() == 0;
        let e = get(&"0".repeat(40), false, "/mod.jar").unwrap_err();
        assert_eq!(e, "mod.jar arrived damaged");
        assert!(nothing_left(), "neither the file nor a part of it stays");
        assert_eq!(get(&sum.to_uppercase(), false, "/mod.jar"), Ok((200, 100_000)));
        assert_eq!(std::fs::read(&to).unwrap(), body);
        // continued: the part that was there counts, too
        std::fs::remove_file(&to).unwrap();
        std::fs::write(&part, &body[..40_000]).unwrap();
        assert_eq!(get(&sum, true, "/mod.jar"), Ok((200, 100_000)));
        assert_eq!(std::fs::read(&to).unwrap(), body);
        std::fs::remove_file(&to).unwrap();
        std::fs::write(&part, vec![6u8; 40_000]).unwrap();
        assert!(get(&sum, true, "/mod.jar").is_err(), "a part of something else");
        assert!(nothing_left());
        assert_eq!(get(&sum, false, "/no.jar").map(|r| r.0), Ok(404), "what is not there says so itself");
        assert!(nothing_left(), "and its \"not found\" page is not taken for the file");
    }

    #[test]
    fn files_move_inside_the_modules_folder() {
        let d = folder();
        let s = state(&d);
        let at = |n: &str| d.join("module-files/bloodtest").join(n);
        let put = |n: &str, t: &str| {
            std::fs::create_dir_all(at(n).parent().unwrap()).unwrap();
            std::fs::write(at(n), t).unwrap();
        };
        put("a/one.jar", "1");
        put("two.jar", "2");
        assert_eq!(move_file(&s, "bloodtest", "a/one.jar", "off/new/one.jar"), Ok(()));
        assert!(!at("a/one.jar").exists() && at("off/new/one.jar").exists());
        assert_eq!(move_file(&s, "bloodtest", "two.jar", "off/new/one.jar"), Ok(()), "over a file");
        assert_eq!(std::fs::read(at("off/new/one.jar")).unwrap(), b"2");
        assert_eq!(move_file(&s, "bloodtest", "off", "on"), Ok(()), "a whole folder");
        assert!(at("on/new/one.jar").exists());
        assert_eq!(move_file(&s, "bloodtest", "gone.jar", "x"), Err("There is no gone.jar".into()));
        assert!(move_file(&s, "bloodtest", "on", "a").unwrap_err().contains("already"));
        for (from, to) in [("../../settings.json", "x"), ("on", "../other/on"), ("on", "")] {
            assert!(move_file(&s, "bloodtest", from, to).is_err(), "{from} -> {to}");
        }
    }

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
