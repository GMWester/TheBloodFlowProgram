//! Documents: files the user opens, picks or saves with a module (SDK `BloodFlow.files.pick`,
//! `saveAs`, `saveTo`, `onOpen`), folders the user shares with a module, and files the
//! operating system asks BloodFlow to open (double-click, "Open with", Android share/view).
//!
//! Every document gets an unguessable token. Modules read documents through the bfmod
//! protocol at `<base>/_doc/<token>/<name>` (byte ranges supported, so videos stream and
//! seek without loading the whole file), and write back with `doc_write`. A folder token
//! serves the files inside it: `<base>/_doc/<token>/<relative path>`. Tokens last until
//! the app quits.

use crate::{mime, modules, protocol, AppState};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[derive(Clone, Debug)]
pub struct DocEntry {
    /// Local file (or folder). On Android, documents from other apps are copied into the
    /// app cache first; `uri` then names the original so writes can be copied back.
    pub path: PathBuf,
    pub name: String,
    pub folder: bool,
    pub writable: bool,
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub uri: Option<String>,
}

/// Files a window took, the page that took them, and when.
type Taken = (Vec<DocInfo>, String, std::time::Instant);

#[derive(Default)]
pub struct DocStore {
    entries: Mutex<HashMap<String, DocEntry>>,
    /// Files opened from outside, per window label, until the window takes them.
    opened: Mutex<HashMap<String, Vec<DocInfo>>>,
    /// Files handed over that no installed module opens (not copied): the UI offers to pass
    /// them on to another app.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    unhandled: Mutex<Vec<Unhandled>>,
    /// Per window: the last files it took, which page took them and when. A page of the same
    /// window that starts right after (it reloaded) gets them again instead of losing them; another
    /// window never does.
    recent: Mutex<HashMap<String, Taken>>,
    /// Right-click calls (menus.rs) per window label, until the window takes them.
    menus: Mutex<HashMap<String, Vec<MenuBatch>>>,
}

/// A file another app handed over that no installed module opens.
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Unhandled {
    pub uri: String,
    pub name: String,
    pub mime: String,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub token: String,
    pub name: String,
    pub mime: String,
    pub kind: String,
    pub size: u64,
    pub modified: u64,
    pub folder: bool,
    pub writable: bool,
    pub url: String,
    /// URL for <video> and <audio>: the same file where the system's media player can read
    /// it (Linux: a loopback port, see stream.rs). Same as `url` elsewhere.
    pub stream: String,
    /// Full path on desktops (shown to the user, e.g. in a title bar); null on phones.
    pub path: Option<String>,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FolderItem {
    pub name: String,
    /// Path relative to the shared folder ("Holiday/IMG_1.jpg").
    pub path: String,
    pub folder: bool,
    pub size: u64,
    pub modified: u64,
    pub mime: String,
    pub kind: String,
    pub url: String,
    /// URL for <video> and <audio> (see DocInfo::stream).
    pub stream: String,
}

fn secs(t: std::io::Result<SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn new_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut out = String::with_capacity(32);
    for i in 0..2u64 {
        // RandomState is seeded from the OS random source.
        let mut h = RandomState::new().build_hasher();
        h.write_u64(n);
        h.write_u64(i);
        h.write_u128(nanos);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

fn encode_segment(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

pub fn doc_url(token: &str, name: &str) -> String {
    format!("{}/_doc/{}/{}", protocol::BASE_URL, token, encode_segment(name))
}

fn folder_item_url(token: &str, rel: &str) -> String {
    let parts: Vec<String> = rel.split('/').map(encode_segment).collect();
    format!("{}/_doc/{}/{}", protocol::BASE_URL, token, parts.join("/"))
}

/// Where media elements read a shared file (Linux: the loopback server; otherwise `url`).
fn stream_url(token: &str, rel: &str) -> String {
    match crate::stream::base() {
        Some(base) => {
            let parts: Vec<String> = rel.split('/').map(encode_segment).collect();
            format!("{}/_doc/{}/{}", base, token, parts.join("/"))
        }
        None => folder_item_url(token, rel),
    }
}

impl DocStore {
    pub fn insert(&self, entry: DocEntry) -> DocInfo {
        let token = new_token();
        let info = info_for(&token, &entry);
        if let Ok(mut map) = self.entries.lock() {
            map.insert(token, entry);
        }
        info
    }

    pub fn get(&self, token: &str) -> Option<DocEntry> {
        self.entries.lock().ok().and_then(|m| m.get(token).cloned())
    }

    /// Point a document at another file (a copy made later, see materialize).
    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub fn set_path(&self, token: &str, path: PathBuf) {
        if let Ok(mut map) = self.entries.lock() {
            if let Some(e) = map.get_mut(token) {
                e.path = path;
            }
        }
    }

    pub fn info(&self, token: &str) -> Option<DocInfo> {
        self.get(token).map(|e| info_for(token, &e))
    }

    fn queue_opened(&self, window: &str, info: DocInfo) {
        if let Ok(mut q) = self.opened.lock() {
            q.entry(window.to_string()).or_default().push(info);
        }
    }

    /// The files waiting for a window (`page`: this page load of it).
    pub fn take_opened(&self, window: &str, page: &str) -> Vec<DocInfo> {
        let taken = self.opened.lock().map(|mut q| q.remove(window).unwrap_or_default()).unwrap_or_default();
        let Ok(mut recent) = self.recent.lock() else { return taken };
        if !taken.is_empty() {
            recent.insert(window.to_string(), (taken.clone(), page.to_string(), std::time::Instant::now()));
            return taken;
        }
        // a new page of this window shortly after another took files: it reloaded before it could
        // open them, so hand them over again (once per page)
        if let Some((docs, by, at)) = recent.get_mut(window) {
            if !page.is_empty() && by != page && at.elapsed() < std::time::Duration::from_secs(30) {
                *by = page.to_string();
                return docs.clone();
            }
        }
        Vec::new()
    }

    pub fn queue_menu(&self, window: &str, b: MenuBatch) {
        if let Ok(mut q) = self.menus.lock() {
            q.entry(window.to_string()).or_default().push(b);
        }
    }

    /// The right-click calls waiting for a window, each taken once.
    pub fn take_menu(&self, window: &str) -> Vec<MenuBatch> {
        self.menus.lock().map(|mut q| q.remove(window).unwrap_or_default()).unwrap_or_default()
    }

    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    fn queue_unhandled(&self, u: Unhandled) {
        if let Ok(mut q) = self.unhandled.lock() {
            q.push(u);
        }
    }
}

/// Does an installed module open files of this name (by its extension: its own file types,
/// or what it `opens`)? A name without an extension counts as yes (the window decides).
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn handled_by_modules(state: &AppState, name: &str) -> bool {
    handled_in(&state.paths.modules, name)
}
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn handled_in(modules_dir: &Path, name: &str) -> bool {
    let ext = mime::ext_of(name);
    if ext.is_empty() {
        return true;
    }
    let Ok(rd) = std::fs::read_dir(modules_dir) else { return true };
    for e in rd.flatten() {
        if e.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let Ok(m) = modules::read_manifest(&e.path()) else { continue };
        if m.file_types.iter().any(|t| t.extensions.iter().any(|x| x.eq_ignore_ascii_case(&ext))) {
            return true;
        }
        if let Some(o) = &m.opens {
            if o.extensions.iter().any(|x| x.eq_ignore_ascii_case(&ext)) || o.mime.iter().any(|p| p == "*/*" || p == "*") {
                return true;
            }
            if mime::accept_extensions(&o.mime).iter().any(|x| *x == ext) {
                return true;
            }
        }
    }
    false
}

fn info_for(token: &str, e: &DocEntry) -> DocInfo {
    let meta = std::fs::metadata(&e.path).ok();
    DocInfo {
        token: token.to_string(),
        name: e.name.clone(),
        mime: if e.folder { "inode/directory".into() } else { mime::for_name(&e.name).to_string() },
        kind: if e.folder { "folder".into() } else { mime::kind_of(&e.name).to_string() },
        size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
        modified: meta.map(|m| secs(m.modified())).unwrap_or(0),
        folder: e.folder,
        writable: e.writable,
        url: if e.folder { folder_item_url(token, "") } else { doc_url(token, &e.name) },
        stream: if e.folder { folder_item_url(token, "") } else { stream_url(token, &e.name) },
        path: if cfg!(mobile) { None } else { Some(e.path.to_string_lossy().to_string()) },
    }
}

pub(crate) fn file_name_of(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into())
}

/// Write bytes next to the target first, then swap it in, so a crash never leaves half a file.
pub fn write_replace(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".bloodflow-tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, bytes).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Cannot save {}: {e}", path.display())
    })
}

/// The bytes of a request body. Desktop webviews send them raw. Android has no request bodies
/// on custom schemes, so Tauri sends the payload as JSON there: the bridge sends base64 text
/// (header `x-bf-encoding: base64`); a list of numbers (what Tauri makes of a Uint8Array) is
/// also understood.
fn decode_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let base64 = request
        .headers()
        .get("x-bf-encoding")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("base64"));
    let b64 = |b: &[u8]| {
        base64::engine::general_purpose::STANDARD
            .decode(b)
            .map_err(|e| format!("Damaged file data: {e}"))
    };
    match request.body() {
        tauri::ipc::InvokeBody::Raw(b) if base64 => b64(b),
        tauri::ipc::InvokeBody::Raw(b) => Ok(b.clone()),
        tauri::ipc::InvokeBody::Json(serde_json::Value::String(s)) if base64 => b64(s.as_bytes()),
        tauri::ipc::InvokeBody::Json(serde_json::Value::String(s)) => Ok(s.clone().into_bytes()),
        tauri::ipc::InvokeBody::Json(serde_json::Value::Array(a)) => a
            .iter()
            .map(|v| v.as_u64().filter(|n| *n < 256).map(|n| n as u8))
            .collect::<Option<Vec<u8>>>()
            .ok_or_else(|| "Damaged file data: expected bytes".to_string()),
        tauri::ipc::InvokeBody::Json(v) => Ok(v.to_string().into_bytes()),
    }
}

fn upload_path<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Bad upload".into());
    }
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("uploads");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(id))
}

/// Removes pieces of uploads that were never finished (called when the app starts).
pub fn clear_uploads<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(dir) = app.path().app_cache_dir() {
        let _ = std::fs::remove_dir_all(dir.join("uploads"));
    }
}

/// One piece of a large file the bridge sends in parts (Android, where a whole file in one
/// message would be copied several times). Header x-bf-upload names the upload; the command
/// that uses it gets the same header and an empty body.
#[tauri::command]
pub fn upload_part<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    use std::io::Write;
    let id = header(&request, "x-bf-upload").ok_or("Missing upload")?;
    let path = upload_path(&app, &id)?;
    let bytes = decode_body(&request)?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    f.write_all(&bytes).map_err(|e| e.to_string())
}

/// The bytes of a file sent by the bridge: the request body, or the parts sent before with
/// upload_part (header x-bf-upload).
pub(crate) fn body_bytes<R: Runtime>(app: &AppHandle<R>, request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match header(request, "x-bf-upload") {
        Some(id) => {
            let path = upload_path(app, &id)?;
            let bytes = std::fs::read(&path).map_err(|_| "The file data did not arrive".to_string());
            let _ = std::fs::remove_file(&path);
            bytes
        }
        None => decode_body(request),
    }
}

fn header(request: &tauri::ipc::Request<'_>, k: &str) -> Option<String> {
    request
        .headers()
        .get(k)
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_encoding::percent_decode_str(v).decode_utf8_lossy().to_string())
}

/// Folder the app keeps its own documents in (captures, files saved on iOS...).
pub fn app_documents_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    let state = app.state::<AppState>();
    #[cfg(target_os = "ios")]
    if let Ok(d) = app.path().document_dir() {
        return d;
    }
    let _ = app;
    state.paths.root.join("documents")
}

#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..10_000)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(candidate)
}

fn clean_name(name: &str) -> String {
    let n: String = name
        .chars()
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() {
        "Untitled".into()
    } else {
        n.chars().take(180).collect()
    }
}

// ------------------------------------------------------------------ Android helpers

/// Name and type of a content:// document, without copying it.
#[cfg(target_os = "android")]
fn android_peek<R: Runtime>(app: &AppHandle<R>, uri: &str) -> Option<(String, String)> {
    use tauri_plugin_bloodflow_native::NativeExt;
    let r = app.native().call("uriInfo", serde_json::json!({ "uri": uri })).ok()?;
    let name = r.get("name").and_then(|v| v.as_str())?.to_string();
    let mime = r.get("mime").and_then(|v| v.as_str()).unwrap_or("").to_string();
    Some((name, mime))
}

#[cfg(target_os = "android")]
fn android_import<R: Runtime>(app: &AppHandle<R>, uri: &str) -> Result<DocEntry, String> {
    use tauri_plugin_bloodflow_native::NativeExt;
    let dir = app.state::<AppState>().paths.cache.join("opened").join(new_token());
    let r = app
        .native()
        .call("importUri", serde_json::json!({ "uri": uri, "dir": dir.to_string_lossy() }))?;
    let path = r.get("path").and_then(|v| v.as_str()).ok_or("The file could not be read")?;
    let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("file").to_string();
    let writable = r.get("writable").and_then(|v| v.as_bool()).unwrap_or(false);
    // When the document is a plain media file the app can read directly, no copy was made.
    let copied = r.get("copied").and_then(|v| v.as_bool()).unwrap_or(true);
    Ok(DocEntry {
        path: PathBuf::from(path),
        name,
        folder: false,
        writable,
        uri: if copied { Some(uri.to_string()) } else { None },
    })
}

/// Library items the app may not read as files (Android gives no path for them) are copied
/// from their content:// address the first time they are needed.
#[cfg(target_os = "android")]
pub fn materialize<R: Runtime>(app: &AppHandle<R>, rest: &str) {
    use tauri_plugin_bloodflow_native::NativeExt;
    let token = rest.split_once('/').map(|(t, _)| t).unwrap_or(rest);
    let Some(store) = app.try_state::<DocStore>() else { return };
    let Some(entry) = store.get(token) else { return };
    if entry.folder || entry.path.is_file() {
        return;
    }
    let Some(uri) = entry.uri.clone() else { return };
    let dir = app.state::<AppState>().paths.cache.join("library").join(token);
    if let Ok(r) = app.native().call("importUri", serde_json::json!({ "uri": uri, "dir": dir.to_string_lossy() })) {
        if let Some(p) = r.get("path").and_then(|v| v.as_str()) {
            store.set_path(token, PathBuf::from(p));
        }
    }
}

#[cfg(target_os = "android")]
fn android_export<R: Runtime>(app: &AppHandle<R>, uri: &str, path: &Path) -> Result<(), String> {
    use tauri_plugin_bloodflow_native::NativeExt;
    app.native()
        .call("exportToUri", serde_json::json!({ "uri": uri, "path": path.to_string_lossy() }))
        .map(|_| ())
}

// ------------------------------------------------------------------ commands

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PickOptions {
    #[serde(default)]
    pub accept: Vec<String>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub folder: bool,
    #[serde(default)]
    pub title: Option<String>,
}

/// Let the user choose files (or a folder) to open in a module.
#[tauri::command]
pub async fn doc_pick<R: Runtime>(app: AppHandle<R>, options: PickOptions) -> Result<Vec<DocInfo>, String> {
    let store = app.state::<DocStore>();
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        if options.folder {
            let app2 = app.clone();
            let r = tauri::async_runtime::spawn_blocking(move || app2.native().call("pickFolder", serde_json::json!({})))
                .await
                .map_err(|e| e.to_string())??;
            if r.get("uri").is_none() {
                return Ok(Vec::new());
            }
            let path = r.get("path").and_then(|v| v.as_str()).map(PathBuf::from);
            let Some(path) = path.filter(|p| p.is_dir()) else {
                return Err("Choose a folder on the phone or its memory card. To see every file in it, allow BloodFlow \"All files\" access (BleedingGallery offers it).".into());
            };
            let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("Folder").to_string();
            let writable = probe_writable(&path);
            return Ok(vec![store.insert(DocEntry { name, path, folder: true, writable, uri: None })]);
        }
        let exts = mime::accept_extensions(&options.accept);
        let mut mimes: Vec<String> = exts.iter().map(|e| mime::for_ext(e).to_string()).collect();
        mimes.retain(|m| m != "application/octet-stream");
        mimes.dedup();
        let app2 = app.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || {
            app2.native().call("pickDocuments", serde_json::json!({ "mimeTypes": mimes, "multiple": options.multiple }))
        })
        .await
        .map_err(|e| e.to_string())??;
        let mut out = Vec::new();
        for uri in picked.get("uris").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            if let Some(uri) = uri.as_str() {
                let app3 = app.clone();
                let u = uri.to_string();
                let entry = tauri::async_runtime::spawn_blocking(move || android_import(&app3, &u))
                    .await
                    .map_err(|e| e.to_string())??;
                out.push(store.insert(entry));
            }
        }
        return Ok(out);
    }
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        #[cfg(target_os = "ios")]
        if options.folder {
            return Err("Choosing folders is not available on iPhone and iPad; pick files instead".into());
        }
        let exts = mime::accept_extensions(&options.accept);
        let app2 = app.clone();
        let picked: Vec<PathBuf> = tauri::async_runtime::spawn_blocking(move || {
            let mut d = app2.dialog().file();
            if let Some(t) = options.title.as_deref() {
                d = d.set_title(t);
            }
            if !exts.is_empty() && !options.folder {
                let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
                d = d.add_filter("Supported files", &refs);
                d = d.add_filter("All files", &["*"]);
            }
            let to_paths = |v: Vec<tauri_plugin_dialog::FilePath>| -> Vec<PathBuf> {
                v.into_iter().filter_map(|p| p.into_path().ok()).collect()
            };
            if options.folder {
                #[cfg(desktop)]
                {
                    d.blocking_pick_folder().map(|p| to_paths(vec![p])).unwrap_or_default()
                }
                #[cfg(mobile)]
                {
                    Vec::new()
                }
            } else if options.multiple {
                d.blocking_pick_files().map(to_paths).unwrap_or_default()
            } else {
                d.blocking_pick_file().map(|p| to_paths(vec![p])).unwrap_or_default()
            }
        })
        .await
        .map_err(|e| e.to_string())?;
        Ok(picked
            .into_iter()
            .map(|p| {
                let folder = p.is_dir();
                store.insert(DocEntry { name: file_name_of(&p), writable: true, folder, path: p, uri: None })
            })
            .collect())
    }
}

/// Save new bytes as a document the user names (save dialog). Body = file bytes;
/// headers: x-bf-name (suggested name), x-bf-types (JSON [{name, extensions}]).
#[tauri::command]
pub async fn doc_save<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<Option<DocInfo>, String> {
    let bytes = body_bytes(&app, &request)?;
    let name = clean_name(&header(&request, "x-bf-name").unwrap_or_else(|| "Untitled".into()));
    let types: Vec<serde_json::Value> = header(&request, "x-bf-types")
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let store = app.state::<DocStore>();
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        // "Drawing.bgsi.png" is saved as a PNG picture, so file managers and galleries show it.
        let mime_type = if name.to_ascii_lowercase().ends_with(".png") { "image/png".to_string() } else { mime::for_name(&name).to_string() };
        let app2 = app.clone();
        let n2 = name.clone();
        let r = tauri::async_runtime::spawn_blocking(move || {
            app2.native().call("createDocument", serde_json::json!({ "name": n2, "mime": mime_type }))
        })
        .await
        .map_err(|e| e.to_string())??;
        let Some(uri) = r.get("uri").and_then(|v| v.as_str()).map(String::from) else { return Ok(None) };
        let final_name = r.get("name").and_then(|v| v.as_str()).map(String::from).unwrap_or(name);
        let dir = app.state::<AppState>().paths.cache.join("saved").join(new_token());
        let path = dir.join(&final_name);
        write_replace(&path, &bytes)?;
        let app3 = app.clone();
        let (u2, p2) = (uri.clone(), path.clone());
        tauri::async_runtime::spawn_blocking(move || android_export(&app3, &u2, &p2))
            .await
            .map_err(|e| e.to_string())??;
        let _ = types;
        return Ok(Some(store.insert(DocEntry { path, name: final_name, folder: false, writable: true, uri: Some(uri) })));
    }
    #[cfg(target_os = "ios")]
    {
        // No save dialog: files go to BloodFlow's folder in the Files app.
        let _ = types;
        let dir = app_documents_dir(&app);
        let path = unique_path(&dir, &name);
        write_replace(&path, &bytes)?;
        return Ok(Some(store.insert(DocEntry { name: file_name_of(&path), path, folder: false, writable: true, uri: None })));
    }
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let app2 = app.clone();
        let n2 = name.clone();
        let chosen = tauri::async_runtime::spawn_blocking(move || {
            let mut d = app2.dialog().file().set_file_name(&n2);
            for t in &types {
                let label = t.get("name").and_then(|v| v.as_str()).unwrap_or("Files");
                let exts: Vec<String> = t
                    .get("extensions")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.trim_start_matches('.').to_string())).collect())
                    .unwrap_or_default();
                if !exts.is_empty() {
                    let refs: Vec<&str> = exts.iter().map(String::as_str).collect();
                    d = d.add_filter(label, &refs);
                }
            }
            d.blocking_save_file().and_then(|p| p.into_path().ok())
        })
        .await
        .map_err(|e| e.to_string())?;
        let Some(path) = chosen else { return Ok(None) };
        write_replace(&path, &bytes)?;
        Ok(Some(store.insert(DocEntry { name: file_name_of(&path), path, folder: false, writable: true, uri: None })))
    }
}

/// Write new contents into a document that was opened or saved before. Body = bytes;
/// header x-bf-token.
#[tauri::command]
pub async fn doc_write<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<DocInfo, String> {
    let token = header(&request, "x-bf-token").ok_or("Missing document token")?;
    let store = app.state::<DocStore>();
    let entry = store.get(&token).ok_or("This document is no longer open")?;
    if entry.folder || !entry.writable {
        return Err("This document cannot be changed".into());
    }
    let bytes = body_bytes(&app, &request)?;
    write_replace(&entry.path, &bytes)?;
    #[cfg(target_os = "android")]
    if let Some(uri) = entry.uri.clone() {
        let app2 = app.clone();
        let p = entry.path.clone();
        tauri::async_runtime::spawn_blocking(move || android_export(&app2, &uri, &p))
            .await
            .map_err(|e| e.to_string())??;
    }
    Ok(info_for(&token, &entry))
}

#[tauri::command]
pub fn doc_info(store: State<'_, DocStore>, token: String) -> Option<DocInfo> {
    store.info(&token)
}

/// Files handed over that no installed module opens (cleared once read).
#[tauri::command]
pub fn doc_take_unhandled(store: State<'_, DocStore>) -> Vec<Unhandled> {
    store.unhandled.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default()
}

/// Android: "Open with" every other app that can open this document.
#[tauri::command]
pub fn doc_view_elsewhere<R: Runtime>(app: AppHandle<R>, uri: String, mime: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        app.native()
            .call("viewElsewhere", serde_json::json!({ "uri": uri, "mime": mime.unwrap_or_default(), "title": "Open with" }))
            .map(|_| ())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, uri, mime);
        Err("Only on Android".into())
    }
}

/// Files the operating system asked BloodFlow to open, for the window that asks (cleared once read).
#[tauri::command]
pub fn doc_take_opened<R: Runtime>(window: tauri::WebviewWindow<R>, store: State<'_, DocStore>, page: Option<String>) -> Vec<DocInfo> {
    store.take_opened(window.label(), &page.unwrap_or_default())
}

fn list_dir(root: &Path, rel: &str, token: &str) -> Result<Vec<FolderItem>, String> {
    let dir = if rel.is_empty() { root.to_path_buf() } else { root.join(modules::safe_relative(rel).ok_or("Invalid folder")?) };
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(|e| format!("Cannot open {}: {e}", dir.display()))?.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        out.push(FolderItem {
            mime: if meta.is_dir() { "inode/directory".into() } else { mime::for_name(&name).to_string() },
            kind: if meta.is_dir() { "folder".into() } else { mime::kind_of(&name).to_string() },
            url: folder_item_url(token, &path),
            stream: stream_url(token, &path),
            folder: meta.is_dir(),
            size: meta.len(),
            modified: secs(meta.modified()),
            name,
            path,
        });
    }
    out.sort_by(|a, b| b.folder.cmp(&a.folder).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

/// What is inside a shared folder (one level).
#[tauri::command]
pub fn doc_folder_list(store: State<'_, DocStore>, token: String, path: Option<String>) -> Result<Vec<FolderItem>, String> {
    let entry = store.get(&token).ok_or("This folder is no longer shared")?;
    if !entry.folder {
        return Err("Not a folder".into());
    }
    list_dir(&entry.path, path.as_deref().unwrap_or("").trim_matches('/'), &token)
}

/// Every file of the given kinds ("image", "video", "audio", "model", or extensions)
/// inside a shared folder and its sub-folders, newest first.
#[tauri::command]
pub async fn doc_folder_scan<R: Runtime>(
    app: AppHandle<R>,
    token: String,
    kinds: Vec<String>,
    limit: Option<usize>,
) -> Result<Vec<FolderItem>, String> {
    let store = app.state::<DocStore>();
    let entry = store.get(&token).ok_or("This folder is no longer shared")?;
    if !entry.folder {
        return Err("Not a folder".into());
    }
    let limit = limit.unwrap_or(20_000).min(200_000);
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        let mut stack = vec![(entry.path.clone(), String::new(), 0usize)];
        while let Some((dir, rel, depth)) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                let Ok(meta) = e.metadata() else { continue };
                let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
                if meta.is_dir() {
                    if depth < 12 {
                        stack.push((e.path(), path, depth + 1));
                    }
                    continue;
                }
                let kind = mime::kind_of(&name);
                let ext = mime::ext_of(&name);
                if !kinds.is_empty() && !kinds.iter().any(|k| k == kind || *k == ext) {
                    continue;
                }
                out.push(FolderItem {
                    mime: mime::for_name(&name).to_string(),
                    kind: kind.to_string(),
                    url: folder_item_url(&token, &path),
                    stream: stream_url(&token, &path),
                    folder: false,
                    size: meta.len(),
                    modified: secs(meta.modified()),
                    name,
                    path,
                });
                if out.len() >= limit {
                    break;
                }
            }
            if out.len() >= limit {
                break;
            }
        }
        out.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The user's standard folders (Pictures, Videos, Music, Downloads, Desktop, Documents),
/// shared with the module that asks (modules need the "media" permission).
#[tauri::command]
pub fn doc_known_folders<R: Runtime>(app: AppHandle<R>, store: State<'_, DocStore>) -> Vec<serde_json::Value> {
    #[allow(unused_mut)]
    let mut list: Vec<(String, String, Option<PathBuf>)> = Vec::new();
    // Phones keep photos in their media library (BloodFlow.media.query) instead.
    #[cfg(desktop)]
    {
        let p = app.path();
        for (id, label, dir) in [
            ("pictures", "Pictures", p.picture_dir().ok()),
            ("videos", "Videos", p.video_dir().ok()),
            ("music", "Music", p.audio_dir().ok()),
            ("downloads", "Downloads", p.download_dir().ok()),
            ("desktop", "Desktop", p.desktop_dir().ok()),
            ("documents", "Documents", p.document_dir().ok()),
        ] {
            list.push((id.to_string(), label.to_string(), dir));
        }
    }
    // Android: the phone's own folders, when the user allowed "All files" access (photos,
    // videos and music come from the media library otherwise): the standard folders, app
    // media, the whole phone storage and every memory card or USB drive (app 1.2.3+).
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let found = app
            .native()
            .call("storageFolders", serde_json::json!({}))
            .ok()
            .and_then(|r| r.get("folders").and_then(|v| v.as_array()).cloned())
            .unwrap_or_default();
        for f in &found {
            let (Some(id), Some(path)) = (f.get("id").and_then(|v| v.as_str()), f.get("path").and_then(|v| v.as_str())) else { continue };
            let fallback = match id {
                "camera" => "Camera",
                "pictures" => "Pictures",
                "videos" => "Videos",
                "music" => "Music",
                "downloads" => "Downloads",
                "recordings" => "Recordings",
                "appmedia" => "App media",
                "storage" => "Phone storage",
                _ => "Documents",
            };
            let label = f.get("name").and_then(|v| v.as_str()).unwrap_or(fallback).to_string();
            list.push((id.to_string(), label, Some(PathBuf::from(path))));
        }
    }
    list.push(("bloodflow".to_string(), "BloodFlow".to_string(), Some(app_documents_dir(&app))));
    let mut out = Vec::new();
    for (id, label, dir) in list {
        let Some(dir) = dir else { continue };
        if id == "bloodflow" {
            let _ = std::fs::create_dir_all(&dir);
        }
        if !dir.is_dir() {
            continue;
        }
        let info = store.insert(DocEntry { name: label.clone(), path: dir, folder: true, writable: false, uri: None });
        let volume = id.starts_with("volume:") || id == "storage";
        out.push(serde_json::json!({ "id": id, "name": label, "doc": info, "volume": volume }));
    }
    out
}

/// Turn one of the module's own files (BloodFlow.files) into a document, e.g. so another
/// module can open a recording.
#[tauri::command]
pub fn doc_from_module_file(state: State<'_, AppState>, store: State<'_, DocStore>, id: String, name: String) -> Result<DocInfo, String> {
    let path = crate::files::file_path(&state, &id, &name)?;
    if !path.is_file() {
        return Err("File not found".into());
    }
    Ok(store.insert(DocEntry { name: file_name_of(&path), path, folder: false, writable: true, uri: None }))
}

/// Copy a document into the module's own files (BloodFlow.files), e.g. to keep an import.
#[tauri::command]
pub async fn doc_copy_to_module<R: Runtime>(app: AppHandle<R>, token: String, id: String, name: String) -> Result<u64, String> {
    let entry = app.state::<DocStore>().get(&token).ok_or("This document is no longer open")?;
    let target = crate::files::file_path(&app.state::<AppState>(), &id, &name)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::copy(&entry.path, &target).map_err(|e| format!("Cannot copy: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ------------------------------------------------------------------ opened by the OS

pub enum OpenItem {
    Path(PathBuf),
    #[allow(dead_code)]
    Uri(String),
}

/// Paths from the command line that look like files to open (not flags, not links).
pub fn paths_from_args<I, S>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args.into_iter().map(|a| a.as_ref().to_string()).collect();
    // a right-click entry (menus.rs): its items go to the entry's module, not plain opening
    if args.iter().skip(1).any(|a| a == "--menu") {
        return Vec::new();
    }
    let mut skip_next = false;
    let mut out = Vec::new();
    for (i, a) in args.iter().enumerate() {
        let a = a.as_str();
        if i == 0 {
            continue; // the program itself
        }
        if skip_next {
            skip_next = false;
            continue;
        }
        if a == "--module" || a == "--thumbnail" {
            skip_next = true;
            continue;
        }
        if a.starts_with('-') || a.contains("://") {
            continue;
        }
        let p = PathBuf::from(a);
        if p.is_file() {
            out.push(p);
        }
    }
    out
}

/// Files the OS handed to BloodFlow: remember them and tell the UI.
pub fn open_from_os<R: Runtime>(app: &AppHandle<R>, items: Vec<OpenItem>) {
    if items.is_empty() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let store = app.state::<DocStore>();
        let mut infos = Vec::new();
        #[allow(unused_mut)]
        let mut unhandled = 0usize;
        for item in items {
            let entry = match item {
                OpenItem::Path(p) => {
                    if !p.is_file() {
                        continue;
                    }
                    Some(DocEntry { name: file_name_of(&p), path: p, folder: false, writable: true, uri: None })
                }
                OpenItem::Uri(u) => {
                    #[cfg(target_os = "android")]
                    {
                        // Files no module opens are not copied: the window offers another app.
                        // (Samsung's My Files offers BloodFlow for every file it has no type for.)
                        if let Some((name, mime)) = android_peek(&app, &u) {
                            if !handled_by_modules(&app.state::<AppState>(), &name) {
                                store.queue_unhandled(Unhandled { uri: u.clone(), name, mime });
                                unhandled += 1;
                                continue;
                            }
                        }
                        android_import(&app, &u).ok()
                    }
                    #[cfg(not(target_os = "android"))]
                    {
                        tauri::Url::parse(&u).ok().and_then(|u| u.to_file_path().ok()).filter(|p| p.is_file()).map(|p| DocEntry {
                            name: file_name_of(&p),
                            path: p,
                            folder: false,
                            writable: true,
                            uri: None,
                        })
                    }
                }
            };
            if let Some(e) = entry {
                infos.push(store.insert(e));
            }
        }
        if unhandled > 0 {
            let _ = app.emit("docs-unhandled", unhandled);
        }
        route_opened(&app, infos);
    });
}

/// Documents opened from outside (or dropped on a window that runs another module) go to the window
/// files from outside go to: on computers a window of their own, unless one is idle or the user
/// keeps one window; on phones the main one.
pub fn route_opened<R: Runtime>(app: &AppHandle<R>, infos: Vec<DocInfo>) {
    if infos.is_empty() {
        return;
    }
    let store = app.state::<DocStore>();
    let app = app.clone();
    use crate::windows::Target;
    // computers: a window of their own, unless one is idle or the user keeps one window
    #[cfg(desktop)]
    let target = crate::windows::target_for_files(&app);
    #[cfg(mobile)]
    let target = Target::Main;
    let label = match &target {
        Target::Main => "main".to_string(),
        Target::Existing(l) => l.clone(),
        Target::New => crate::windows::new_label(&app),
    };
    for info in &infos {
        store.queue_opened(&label, info.clone());
    }
    if target == Target::New {
        #[cfg(desktop)]
        {
            let title = format!("{} — The BloodFlow Program", infos[0].name);
            if crate::windows::open_window(&app, &label, &title).is_err() {
                // no new window: the main one takes them
                let docs: Vec<DocInfo> = store.take_opened(&label, "");
                for d in docs {
                    store.queue_opened("main", d);
                }
                let _ = app.emit_to("main", "docs-opened", &infos);
            }
        }
        return;
    }
    let _ = app.emit_to(label.as_str(), "docs-opened", &infos);
    let window = if label == "main" { crate::ensure_main_window(&app).ok() } else { app.get_webview_window(&label) };
    if let Some(w) = window {
        #[cfg(desktop)]
        {
            let _ = w.unminimize();
            let _ = w.show();
        }
        let _ = w.set_focus();
    }
}

/// Documents dropped on a window whose module cannot open them: opened as files from outside are
/// (the module that opens them, in a window of its own). Tokens the store does not know are skipped.
#[tauri::command]
pub fn doc_open_in_window<R: Runtime>(app: AppHandle<R>, store: State<'_, DocStore>, tokens: Vec<String>) -> usize {
    let infos: Vec<DocInfo> = tokens.iter().filter_map(|t| store.info(t)).collect();
    let n = infos.len();
    // on a thread of its own: making a window from a command's thread can hang on Windows
    std::thread::spawn(move || route_opened(&app, infos));
    n
}

// ---------------------------------------------------------------- right-click entries (menus.rs)

/// An item a right-click entry hands over, with the folder holding it when the entry asks for it.
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MenuDoc {
    #[serde(flatten)]
    pub doc: DocInfo,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<DocInfo>,
}

/// One right-click for a module: `menu` is the entry's id; `notice` says what was left out and why.
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MenuBatch {
    pub module: String,
    pub menu: String,
    pub title: String,
    pub docs: Vec<MenuDoc>,
    pub left_out: usize,
    pub notice: Option<String>,
}

fn joined(list: &[String]) -> String {
    match list.len() {
        0 => String::new(),
        1 => list[0].clone(),
        n => format!("{} and {}", list[..n - 1].join(", "), list[n - 1]),
    }
}

/// The documents for a right-click call: files and folders that fit the entry (with their folder as a
/// folder document when it asks: one per folder); the rest is counted and named in a notice. No entry
/// (`spec` None: the module or the entry is gone): nothing, and a notice.
pub fn menu_batch(store: &DocStore, spec: Option<(&str, &modules::MenuSpec)>, req: &crate::menus::MenuRequest) -> MenuBatch {
    let Some((name, spec)) = spec else {
        return MenuBatch {
            module: req.module.clone(),
            menu: req.entry.clone(),
            title: String::new(),
            docs: Vec::new(),
            left_out: req.items.len(),
            notice: Some(format!("The module “{}” is not installed any more, so its right-click entry did nothing. Its entries are being removed.", req.module)),
        };
    };
    let mut docs: Vec<MenuDoc> = Vec::new();
    let mut parents: Vec<(PathBuf, DocInfo)> = Vec::new();
    let (mut unfit, mut gone) = (0usize, 0usize);
    for p in &req.items {
        let Ok(meta) = std::fs::metadata(p) else {
            gone += 1;
            continue;
        };
        if !crate::menus::fits(spec, p, meta.is_dir()) {
            unfit += 1;
            continue;
        }
        let doc = store.insert(DocEntry { name: file_name_of(p), path: p.clone(), folder: meta.is_dir(), writable: true, uri: None });
        let parent = if !spec.folder {
            None
        } else {
            p.parent().filter(|d| !d.as_os_str().is_empty()).map(|d| match parents.iter().find(|(q, _)| q == d) {
                Some((_, info)) => info.clone(),
                None => {
                    let info = store.insert(DocEntry { name: file_name_of(d), path: d.to_path_buf(), folder: true, writable: true, uri: None });
                    parents.push((d.to_path_buf(), info.clone()));
                    info
                }
            })
        };
        docs.push(MenuDoc { doc, parent });
    }
    let mut says = Vec::new();
    if unfit > 0 {
        let what = if !spec.extensions.is_empty() {
            format!("{} files", joined(&spec.extensions.iter().map(|e| format!(".{e}")).collect::<Vec<_>>()))
        } else if spec.on.iter().all(|k| k == "folders") {
            "folders".to_string()
        } else {
            "files".to_string()
        };
        says.push(format!("“{}” works on {what}, so {unfit} item{} left out", spec.title, if unfit == 1 { " was" } else { "s were" }));
    }
    if gone > 0 {
        says.push(format!("{gone} item{} no longer there", if gone == 1 { " is" } else { "s are" }));
    }
    MenuBatch {
        module: req.module.clone(),
        menu: spec.id.clone(),
        title: docs.first().map(|d| d.doc.name.clone()).unwrap_or_default(),
        docs,
        left_out: unfit + gone,
        notice: if says.is_empty() { None } else { Some(format!("{name}: {}.", says.join("; "))) },
    }
}

/// A gathered right-click call: its module gets the items in a window, the way files opened from
/// outside do. A call for a module or entry that is gone only shows a notice (and the entries are
/// written again).
pub fn open_for_menu<R: Runtime>(app: &AppHandle<R>, req: crate::menus::MenuRequest) {
    let state = app.state::<AppState>();
    let manifest = modules::read_manifest(&state.paths.module_dir(&req.module)).ok();
    let spec = manifest.as_ref().and_then(|m| m.menu.iter().find(|e| e.id == req.entry).map(|e| (m.name.as_str(), e)));
    let batch = menu_batch(&app.state::<DocStore>(), spec, &req);
    if spec.is_none() {
        crate::menus::refresh(app);
    }
    route_menu(app, batch);
}

fn route_menu<R: Runtime>(app: &AppHandle<R>, batch: MenuBatch) {
    use crate::windows::Target;
    let store = app.state::<DocStore>();
    #[cfg(desktop)]
    let target = if batch.docs.is_empty() { Target::Main } else { crate::windows::target_for_files(app) };
    #[cfg(mobile)]
    let target = Target::Main;
    let label = match &target {
        Target::Main => "main".to_string(),
        Target::Existing(l) => l.clone(),
        Target::New => crate::windows::new_label(app),
    };
    let title = format!("{} — The BloodFlow Program", if batch.title.is_empty() { "BloodFlow" } else { batch.title.as_str() });
    store.queue_menu(&label, batch);
    if target == Target::New {
        #[cfg(desktop)]
        {
            if crate::windows::open_window(app, &label, &title).is_ok() {
                return; // the new window takes it when it starts
            }
        }
        // no new window: the main one takes it
        for b in store.take_menu(&label) {
            store.queue_menu("main", b);
        }
        tell_window(app, "main");
        return;
    }
    let _ = title;
    tell_window(app, &label);
}

fn tell_window<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let _ = app.emit_to(label, "menu-opened", ());
    let window = if label == "main" { crate::ensure_main_window(app).ok() } else { app.get_webview_window(label) };
    if let Some(w) = window {
        #[cfg(desktop)]
        {
            let _ = w.unminimize();
            let _ = w.show();
        }
        let _ = w.set_focus();
    }
}

/// The right-click calls waiting for this window.
#[tauri::command]
pub fn menu_take<R: Runtime>(window: tauri::WebviewWindow<R>, store: State<'_, DocStore>) -> Vec<MenuBatch> {
    store.take_menu(window.label())
}

/// Create a document for a file the app made itself (screenshots, recordings, decoded images).
pub fn insert_file<R: Runtime>(app: &AppHandle<R>, path: PathBuf) -> DocInfo {
    let store = app.state::<DocStore>();
    store.insert(DocEntry { name: file_name_of(&path), path, folder: false, writable: true, uri: None })
}

/// Protocol: `_doc/<token>/<name or relative path>`.
// ---------------------------------------------------------------- remembered folders
// A folder (or file) the user picked for a module stays shared with that module after
// BloodFlow restarts: the module asks once with files.remember(doc).

fn remembered_path<R: Runtime>(app: &AppHandle<R>, id: &str) -> PathBuf {
    app.state::<crate::AppState>().paths.root.join("remembered").join(format!("{id}.json"))
}
fn remembered_list<R: Runtime>(app: &AppHandle<R>, id: &str) -> Vec<String> {
    std::fs::read(remembered_path(app, id)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save_remembered<R: Runtime>(app: &AppHandle<R>, id: &str, list: &[String]) -> Result<(), String> {
    let p = remembered_path(app, id);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    write_replace(&p, &serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?)
}
/// Forget everything a module remembered (when it is removed with its data).
pub fn forget_module<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let _ = std::fs::remove_file(remembered_path(app, id));
}

#[tauri::command]
pub fn doc_remember<R: Runtime>(app: AppHandle<R>, store: State<'_, DocStore>, id: String, token: String) -> Result<(), String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let entry = store.get(&token).ok_or("This document is no longer open")?;
    if entry.uri.is_some() {
        return Err("Files shared by another app cannot be remembered".into());
    }
    let path = entry.path.to_string_lossy().to_string();
    let mut list = remembered_list(&app, &id);
    if !list.contains(&path) {
        list.push(path);
        save_remembered(&app, &id, &list)?;
    }
    Ok(())
}

#[tauri::command]
pub fn doc_remembered<R: Runtime>(app: AppHandle<R>, store: State<'_, DocStore>, id: String) -> Vec<DocInfo> {
    if !modules::valid_id(&id) {
        return Vec::new();
    }
    remembered_list(&app, &id)
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .map(|p| {
            let folder = p.is_dir();
            store.insert(DocEntry { name: file_name_of(&p), path: p, folder, writable: true, uri: None })
        })
        .collect()
}

#[tauri::command]
pub fn doc_forget<R: Runtime>(app: AppHandle<R>, store: State<'_, DocStore>, id: String, token: String) -> Result<(), String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let entry = store.get(&token).ok_or("This document is no longer open")?;
    let path = entry.path.to_string_lossy().to_string();
    let list: Vec<String> = remembered_list(&app, &id).into_iter().filter(|p| *p != path).collect();
    save_remembered(&app, &id, &list)
}

/// A file inside a shared folder as a document of its own (so modules can decode it with
/// the system, hand it to another module, or save over it when the folder is writable).
#[tauri::command]
pub fn doc_folder_open(store: State<'_, DocStore>, token: String, path: String) -> Result<DocInfo, String> {
    let entry = store.get(&token).ok_or("This folder is no longer shared")?;
    if !entry.folder {
        return Err("Not a folder".into());
    }
    let file = resolve(&store, &format!("{token}/{path}")).map_err(|e| e.to_string())?;
    Ok(store.insert(DocEntry { name: file_name_of(&file), path: file, folder: false, writable: entry.writable, uri: None }))
}

/// Writes a file into a picked folder (BloodFlow.files.folder.write): headers x-bf-token (the
/// folder), x-bf-path (where in it; subfolders are made) and x-bf-append ("1" adds to the end, so
/// big files are written piece by piece). The body holds the bytes, or arrives in parts on Android.
#[tauri::command]
pub async fn doc_folder_write<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<DocInfo, String> {
    let token = header(&request, "x-bf-token").ok_or("Missing folder")?;
    let rel = header(&request, "x-bf-path").ok_or("Missing file name")?;
    let append = header(&request, "x-bf-append").as_deref() == Some("1");
    let store = app.state::<DocStore>();
    let entry = store.get(&token).ok_or("This folder is no longer shared")?;
    if !entry.folder {
        return Err("Not a folder".into());
    }
    if !entry.writable {
        return Err("BloodFlow cannot write into this folder".into());
    }
    let bytes = body_bytes(&app, &request)?;
    let path = write_into(&entry.path, &rel, &bytes, append)?;
    Ok(store.insert(DocEntry { name: file_name_of(&path), path, folder: false, writable: true, uri: None }))
}

/// Writes (or adds to) `rel` inside `root`, making its folders; never outside `root`, not even
/// through a link, and never over a folder.
pub fn write_into(root: &Path, rel: &str, data: &[u8], append: bool) -> Result<PathBuf, String> {
    use std::io::Write;
    let bad = || "This file name is not allowed".to_string();
    let rel = modules::safe_relative(rel).ok_or_else(bad)?;
    let path = root.join(&rel);
    let parent = path.parent().ok_or_else(bad)?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Cannot make the folder {}: {e}", parent.display()))?;
    let (croot, cparent) = (root.canonicalize().map_err(|e| e.to_string())?, parent.canonicalize().map_err(|e| e.to_string())?);
    if !cparent.starts_with(&croot) {
        return Err(bad());
    }
    if path.is_dir() {
        return Err("A folder has that name".into());
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&path)
        .map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    f.write_all(data).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    Ok(path)
}

/// Whether the app may write into a folder (on Android only with "All files" access): a file is
/// made and removed again.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn probe_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".bloodflow-write-{}", new_token()));
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

pub fn resolve(store: &DocStore, rest: &str) -> Result<PathBuf, &'static str> {
    let (token, sub) = rest.split_once('/').unwrap_or((rest, ""));
    let entry = store.get(token).ok_or("unknown document")?;
    if !entry.folder {
        return Ok(entry.path);
    }
    let rel = modules::safe_relative(sub).ok_or("forbidden")?;
    let path = entry.path.join(rel);
    match (path.canonicalize(), entry.path.canonicalize()) {
        (Ok(p), Ok(root)) if p.starts_with(&root) && p.is_file() => Ok(p),
        _ => Err("not found"),
    }
}

#[cfg(test)]
mod tests {
    use crate::menus::MenuRequest;

    fn menu_spec(on: &[&str], ext: &[&str], folder: bool) -> crate::modules::MenuSpec {
        crate::modules::MenuSpec {
            id: "extract-here".into(),
            title: "Extract here".into(),
            on: on.iter().map(|s| s.to_string()).collect(),
            extensions: ext.iter().map(|s| s.to_string()).collect(),
            folder,
        }
    }
    fn fresh_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bf-menu-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn req(entry: &str, items: Vec<PathBuf>) -> MenuRequest {
        MenuRequest { module: "bloodzip".into(), entry: entry.into(), items }
    }

    #[test]
    fn menu_batch_folders() {
        let d = fresh_dir("folders");
        let sub = d.join("Photos");
        std::fs::create_dir_all(&sub).unwrap();
        let f = d.join("a.txt");
        std::fs::write(&f, b"hi").unwrap();
        let store = DocStore::default();
        let add = crate::modules::MenuSpec { id: "add".into(), ..menu_spec(&["files", "folders"], &[], false) };
        let b = menu_batch(&store, Some(("BloodZip", &add)), &req("add", vec![sub.clone(), f.clone()]));
        assert_eq!(b.docs.len(), 2);
        assert!(b.docs[0].doc.folder && b.docs[0].doc.name == "Photos" && b.docs[0].doc.kind == "folder");
        assert!(!b.docs[1].doc.folder && b.docs[1].doc.name == "a.txt" && b.docs[1].doc.size == 2);
        assert!(b.docs.iter().all(|d| d.parent.is_none()), "no folder was asked for");
        assert_eq!((b.module.as_str(), b.menu.as_str(), b.left_out, b.notice.is_none()), ("bloodzip", "add", 0, true));
        assert_eq!(store.get(&b.docs[0].doc.token).unwrap().path, sub, "the token reaches the folder");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn menu_batch_gives_parents() {
        let d = fresh_dir("parents");
        let e = d.join("other");
        std::fs::create_dir_all(&e).unwrap();
        let items = vec![d.join("x.bfza"), d.join("y.bfza"), e.join("z.bfza")];
        for p in &items {
            std::fs::write(p, b"BFZA").unwrap();
        }
        let store = DocStore::default();
        let spec = menu_spec(&["files"], &["bfza"], true);
        let b = menu_batch(&store, Some(("BloodZip", &spec)), &req("extract-here", items));
        assert_eq!(b.docs.len(), 3);
        let parent = |i: usize| b.docs[i].parent.clone().expect("a parent");
        assert_eq!(parent(0).token, parent(1).token, "one folder document per folder");
        assert_ne!(parent(0).token, parent(2).token);
        assert!(parent(0).folder && parent(0).writable && parent(0).kind == "folder");
        assert_eq!(store.get(&parent(0).token).unwrap().path, d);
        assert_eq!(store.get(&parent(2).token).unwrap().path, e);
        assert_eq!(b.title, "x.bfza");
        let v = serde_json::to_value(&b).unwrap();
        assert!(v["docs"][0]["token"].is_string() && v["docs"][0]["name"] == "x.bfza", "the document's fields stay at the top: {v}");
        assert_eq!(v["docs"][0]["parent"]["folder"], true);
        assert_eq!(v["leftOut"], 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn menu_batch_leaves_out() {
        let d = fresh_dir("leaves");
        let good = d.join("x.bfza");
        std::fs::write(&good, b"BFZA").unwrap();
        let other = d.join("note.txt");
        std::fs::write(&other, b"hi").unwrap();
        let dir = d.join("y.bfza");
        std::fs::create_dir_all(&dir).unwrap();
        let store = DocStore::default();
        let spec = menu_spec(&["files"], &["bfza"], true);
        let b = menu_batch(&store, Some(("BloodZip", &spec)), &req("extract-here", vec![dir, d.join("gone.bfza"), good, other]));
        assert_eq!(b.docs.len(), 1);
        assert_eq!(b.docs[0].doc.name, "x.bfza");
        assert_eq!(b.left_out, 3);
        let n = b.notice.clone().unwrap_or_default();
        assert!(n.contains("Extract here") && n.contains(".bfza"), "{n}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn menu_batch_unknown_module() {
        let store = DocStore::default();
        let b = menu_batch(&store, None, &req("add", vec![PathBuf::from("/x")]));
        assert!(b.docs.is_empty());
        assert!(b.notice.clone().unwrap_or_default().contains("not installed"), "{:?}", b.notice);
    }

    #[test]
    fn take_menu_once() {
        let store = DocStore::default();
        let b = MenuBatch { module: "bloodzip".into(), menu: "add".into(), title: "x".into(), docs: vec![], left_out: 0, notice: None };
        store.queue_menu("window-2", b);
        assert!(store.take_menu("main").is_empty(), "other windows get nothing");
        assert_eq!(store.take_menu("window-2").len(), 1);
        assert!(store.take_menu("window-2").is_empty(), "taken once");
    }

    #[test]
    fn paths_from_args_ignores_menu_calls() {
        let dir = std::env::temp_dir().join(format!("bf-menu-args-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.txt");
        std::fs::write(&f, b"x").unwrap();
        let p = f.to_string_lossy().to_string();
        assert_eq!(paths_from_args(["app", p.as_str()]), vec![f.clone()], "a plain file still opens");
        assert!(paths_from_args(["app", "--menu", "bloodzip:add", "--", p.as_str()]).is_empty(), "a right-click call is not plain opening");
        let _ = std::fs::remove_dir_all(&dir);
    }

    use super::*;

    #[test]
    fn which_files_a_module_opens() {
        let dir = std::env::temp_dir().join(format!("bf-handled-{}", new_token()));
        let put = |id: &str, json: &str| {
            let d = dir.join(id);
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join("manifest.json"), json).unwrap();
        };
        // no modules: nothing is opened (but names without an extension go to the window)
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!handled_in(&dir, "Photo 2026-12-08 08.01.bgsi"));
        assert!(handled_in(&dir, "README"));
        put("bloodgraphics", r#"{ "id": "bloodgraphics", "name": "BloodGraphics", "version": "1.3.0", "entry": "index.html", "icon": "icon.svg",
            "fileTypes": [{ "id": "bgsi", "name": "BloodGraphics Scalable Image", "extensions": ["bgsi"], "role": "editor" }],
            "opens": { "role": "editor", "mime": ["image/*"] } }"#);
        put("bleedingmaps", r#"{ "id": "bleedingmaps", "name": "BleedingMaps", "version": "1.3.0", "entry": "index.html", "icon": "icon.svg" }"#);
        assert!(handled_in(&dir, "Photo 2026-12-08 08.01.bgsi"));
        assert!(handled_in(&dir, "drawing.bgsi.png"));
        assert!(handled_in(&dir, "picture.JXL"));
        assert!(!handled_in(&dir, "report.pdf"));
        assert!(!handled_in(&dir, "archive.zip"));
        put("bloodnotes", r#"{ "id": "bloodnotes", "name": "BloodNotes", "version": "1.0.0", "entry": "index.html", "icon": "icon.svg",
            "opens": { "role": "viewer", "mime": ["*/*"] } }"#);
        assert!(handled_in(&dir, "report.pdf"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tokens_and_args() {
        let a = new_token();
        let b = new_token();
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
        let dir = std::env::temp_dir().join(format!("bf-doc-test-{}", new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("pic one.png");
        std::fs::write(&f, b"x").unwrap();
        let args = vec!["app".to_string(), "--module".into(), "bloodnotes".into(), f.to_string_lossy().to_string(), "--background".into()];
        assert_eq!(paths_from_args(&args), vec![f.clone()]);
        let store = DocStore::default();
        let info = store.insert(DocEntry { name: "pics".into(), path: dir.clone(), folder: true, writable: false, uri: None });
        assert_eq!(resolve(&store, &format!("{}/pic one.png", info.token)).unwrap(), f.canonicalize().unwrap());
        assert!(resolve(&store, &format!("{}/../etc/passwd", info.token)).is_err());
        let items = list_dir(&dir, "", &info.token).unwrap();
        assert_eq!(items[0].name, "pic one.png");
        assert!(items[0].url.ends_with("/pic%20one%2Epng") || items[0].url.ends_with("/pic%20one.png"));
        write_replace(&dir.join("doc.bgsi"), b"abc").unwrap();
        assert_eq!(std::fs::read(dir.join("doc.bgsi")).unwrap(), b"abc");
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(clean_name("a/b:c?.png"), "a_b_c_.png");
    }

    fn opened(name: &str) -> DocInfo {
        DocInfo { token: name.into(), name: name.into(), mime: String::new(), kind: String::new(), size: 0, modified: 0, folder: false,
            writable: true, url: String::new(), stream: String::new(), path: None }
    }
    fn names(list: Vec<DocInfo>) -> Vec<String> { list.into_iter().map(|d| d.name).collect() }

    #[test]
    fn each_window_takes_only_its_own_files() {
        let s = DocStore::default();
        s.queue_opened("window-1", opened("a.txt"));
        assert!(s.take_opened("main", "p1").is_empty());
        assert_eq!(names(s.take_opened("window-1", "p2")), ["a.txt"]);
        // a reload of the same window gets them again; another window never does
        assert_eq!(names(s.take_opened("window-1", "p3")), ["a.txt"]);
        assert!(s.take_opened("window-2", "p4").is_empty());
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bf-{tag}-{}", new_token()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn write_into_makes_subfolders_and_replaces() {
        let root = temp_dir("write");
        let p = write_into(&root, "a/b/c.bin", &[1, 2, 3], false).unwrap();
        assert_eq!(p, root.join("a/b/c.bin"));
        assert_eq!(std::fs::read(&p).unwrap(), vec![1, 2, 3]);
        write_into(&root, "a/b/c.bin", &[9], false).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), vec![9]);
    }

    #[test]
    fn write_into_appends() {
        let root = temp_dir("append");
        write_into(&root, "x.001", &[1, 2], false).unwrap();
        write_into(&root, "x.001", &[3], true).unwrap();
        assert_eq!(std::fs::read(root.join("x.001")).unwrap(), vec![1, 2, 3]);
        // appending to a file that is not there yet makes it
        write_into(&root, "new/y.bin", &[7], true).unwrap();
        assert_eq!(std::fs::read(root.join("new/y.bin")).unwrap(), vec![7]);
    }

    #[test]
    fn write_into_refuses_paths_out_of_the_folder() {
        let root = temp_dir("escape");
        let inner = root.join("inner");
        std::fs::create_dir_all(&inner).unwrap();
        for bad in ["../x", "/abs/x", "a/../../x", "", ".."] {
            assert!(write_into(&inner, bad, &[1], false).is_err(), "{bad} must be refused");
        }
        assert!(!root.join("x").exists());
    }

    #[cfg(unix)]
    #[test]
    fn write_into_refuses_a_link_out() {
        let root = temp_dir("link");
        let other = temp_dir("elsewhere");
        std::os::unix::fs::symlink(&other, root.join("out")).unwrap();
        assert!(write_into(&root, "out/x", &[1], false).is_err());
        assert!(!other.join("x").exists());
    }

    #[test]
    fn write_into_refuses_a_folder_name() {
        let root = temp_dir("dir");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        assert!(write_into(&root, "sub", &[1], false).is_err());
    }

    #[test]
    fn probe_writable_says_yes_for_a_temp_dir_and_no_for_a_missing_one() {
        let root = temp_dir("probe");
        assert!(probe_writable(&root));
        assert!(std::fs::read_dir(&root).unwrap().next().is_none(), "the probe leaves nothing behind");
        assert!(!probe_writable(&root.join("missing")));
    }
}
