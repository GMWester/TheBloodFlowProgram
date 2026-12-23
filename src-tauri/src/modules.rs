//! Module manager: registry, download, install, update, removal and per-module storage.
//!
//! A module is a folder with a `manifest.json` plus web files (HTML/CSS/JS/SVG...).
//! Modules are stored on disk in `<data>/modules/<id>/` and are only loaded into memory
//! when the user opens them (the UI creates an iframe on open and destroys it on close).

use crate::{paths::write_atomic, AppState};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Runtime, State};

pub const DEFAULT_REPOSITORY: &str = "GMWester/TheBloodFlowProgram";
pub const DEFAULT_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/GMWester/TheBloodFlowProgram/main/modules/registry.json";
const MAX_DOWNLOAD_BYTES: u64 = 200 * 1024 * 1024;
const MAX_STORAGE_BYTES: usize = 64 * 1024 * 1024;
const INSTALL_INFO_FILE: &str = ".bloodflow-install.json";
pub const USER_AGENT: &str = concat!("BloodFlow/", env!("CARGO_PKG_VERSION"), " (+https://github.com/GMWester/TheBloodFlowProgram)");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_entry")]
    pub entry: String,
    #[serde(default = "default_icon")]
    pub icon: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub license: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_app_version: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub widgets: Vec<WidgetSpec>,
    /// File types this module creates ("BloodGraphics Scalable Image", .bgsi ...).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub file_types: Vec<FileTypeSpec>,
    /// Other files this module can open (images, videos, 3D models ...).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opens: Option<OpensSpec>,
    /// Right-click entries for file managers (app 1.2.9+), see `menus.rs`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub menu: Vec<MenuSpec>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// A document type a module owns. Files of this type open in the module when the user
/// double-clicks them (the module with role "viewer" is preferred for plain opening).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTypeSpec {
    pub id: String,
    pub name: String,
    pub extensions: Vec<String>,
    #[serde(default)]
    pub mime: Option<String>,
    /// SVG icon for the file type (shown by the file manager).
    #[serde(default)]
    pub icon: Option<String>,
    /// "editor" or "viewer".
    #[serde(default = "default_role")]
    pub role: String,
    /// "png" when files of this type are PNG images with the document inside: file managers
    /// then show the picture as the thumbnail.
    #[serde(default)]
    pub preview: Option<String>,
}

/// Files a module can open besides its own: MIME patterns ("image/*") and extensions.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpensSpec {
    #[serde(default = "default_role")]
    pub role: String,
    #[serde(default)]
    pub mime: Vec<String>,
    #[serde(default)]
    pub extensions: Vec<String>,
}

fn default_role() -> String {
    "editor".into()
}

pub fn valid_extension(e: &str) -> bool {
    (1..=16).contains(&e.len()) && e.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

/// A right-click entry a module adds to the file manager (app 1.2.9+): shown on `on` ("files",
/// "folders"), on files only with one of `extensions` when given ("bfza", "bfza.001"); with
/// `folder` the module also gets the folder that holds the items.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuSpec {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub on: Vec<String>,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub folder: bool,
}

/// A file ending of one or two parts: "bfza", "bfza.001".
pub fn valid_ending(e: &str) -> bool {
    let parts: Vec<&str> = e.split('.').collect();
    (1..=2).contains(&parts.len()) && parts.iter().all(|p| valid_extension(p))
}

/// A menu title every system's format can carry: 1-60 characters, not starting with a dot (a
/// hidden script), without control characters or / \ " % $ ` < > | * ? : &.
pub fn valid_menu_title(t: &str) -> bool {
    let t = t.trim();
    (1..=60).contains(&t.chars().count()) && !t.starts_with('.') && !t.chars().any(|c| c.is_control() || "/\\\"%$`<>|*?:&".contains(c))
}

/// A widget a module offers. `entry` is an HTML page shown in the in-app widget board
/// and in desktop widget windows. `native.android` describes the Android home-screen
/// version: `{ "type": "clock" | "text" | "countdown" }`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSpec {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub entry: String,
    /// "small" (1x1), "wide" (2x1) or "large" (2x2)
    #[serde(default = "default_widget_size")]
    pub size: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native: Option<Value>,
}

fn default_widget_size() -> String {
    "small".into()
}

pub const WIDGET_SIZES: [&str; 3] = ["small", "wide", "large"];
pub const NATIVE_WIDGET_TYPES: [&str; 4] = ["clock", "text", "countdown", "image"];

impl WidgetSpec {
    pub fn android_type(&self) -> Option<String> {
        self.native
            .as_ref()
            .and_then(|n| n.pointer("/android/type"))
            .and_then(Value::as_str)
            .filter(|t| NATIVE_WIDGET_TYPES.contains(t))
            .map(String::from)
    }
}

fn default_entry() -> String {
    "index.html".into()
}
fn default_icon() -> String {
    "icon.svg".into()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModule {
    #[serde(flatten)]
    pub manifest: Manifest,
    pub dir: String,
    pub installed_at: Option<u64>,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryEntry {
    pub id: String,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub repository: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub manifest_url: Option<String>,
    #[serde(default)]
    pub zip_url: Option<String>,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Registry {
    #[serde(default)]
    pub repository: Option<String>,
    #[serde(default)]
    pub modules: Vec<RegistryEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModule {
    pub id: String,
    pub branch: String,
    pub name: String,
    pub description: String,
    pub version: Option<String>,
    pub icon_url: String,
    pub zip_url: String,
    pub manifest_url: String,
    pub manifest: Option<Manifest>,
    pub compatible: bool,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    id: &'a str,
    stage: &'a str,
    received: u64,
    total: Option<u64>,
}

// ---------------------------------------------------------------- validation

pub fn valid_id(id: &str) -> bool {
    let len = id.len();
    (2..=48).contains(&len)
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && id.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
        && !id.ends_with('-')
}

/// A relative path that stays inside its folder ("a/b.js" ok, "../x" or "/x" rejected).
pub fn safe_relative(path: &str) -> Option<PathBuf> {
    let p = Path::new(path);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn app_version_ok(min: Option<&str>) -> bool {
    let Some(min) = min else { return true };
    let current = semver::Version::parse(env!("CARGO_PKG_VERSION")).ok();
    let required = semver::Version::parse(min.trim_start_matches('v')).ok();
    match (current, required) {
        (Some(c), Some(r)) => c >= r,
        _ => true,
    }
}

pub fn validate_manifest(m: &Manifest) -> Result<(), String> {
    if !valid_id(&m.id) {
        return Err(format!(
            "Module id \"{}\" is invalid: use 2-48 lowercase letters, digits or dashes",
            m.id
        ));
    }
    if m.name.trim().is_empty() {
        return Err("Module name is empty".into());
    }
    semver::Version::parse(&m.version)
        .map_err(|e| format!("Module version \"{}\" is not semantic (x.y.z): {e}", m.version))?;
    safe_relative(&m.entry).ok_or_else(|| format!("Module entry \"{}\" is not a safe relative path", m.entry))?;
    safe_relative(&m.icon).ok_or_else(|| format!("Module icon \"{}\" is not a safe relative path", m.icon))?;
    let mut seen = std::collections::HashSet::new();
    for w in &m.widgets {
        if !valid_id(&w.id) || !seen.insert(w.id.clone()) {
            return Err(format!("Widget id \"{}\" is invalid or repeated", w.id));
        }
        safe_relative(&w.entry).ok_or_else(|| format!("Widget entry \"{}\" is not a safe relative path", w.entry))?;
        if !WIDGET_SIZES.contains(&w.size.as_str()) {
            return Err(format!("Widget size \"{}\" must be small, wide or large", w.size));
        }
    }
    let roles = ["editor", "viewer"];
    for t in &m.file_types {
        if !valid_id(&t.id) || t.name.trim().is_empty() {
            return Err(format!("File type \"{}\" needs a valid id and a name", t.id));
        }
        if t.extensions.is_empty() || !t.extensions.iter().all(|e| valid_extension(e)) {
            return Err(format!("File type \"{}\": extensions must be 1-16 lowercase letters or digits", t.id));
        }
        if !roles.contains(&t.role.as_str()) {
            return Err(format!("File type \"{}\": role must be editor or viewer", t.id));
        }
        if let Some(icon) = &t.icon {
            safe_relative(icon).ok_or_else(|| format!("File type icon \"{icon}\" is not a safe relative path"))?;
        }
    }
    if let Some(o) = &m.opens {
        if !roles.contains(&o.role.as_str()) {
            return Err("opens.role must be editor or viewer".into());
        }
        if !o.extensions.iter().all(|e| valid_extension(e)) {
            return Err("opens.extensions must be lowercase letters or digits".into());
        }
    }
    if !m.menu.is_empty() {
        if m.menu.len() > 8 {
            return Err("menu: at most 8 right-click entries".into());
        }
        if !m.permissions.iter().any(|p| p == "files") {
            return Err("menu: a module with right-click entries must list the \"files\" permission".into());
        }
        let mut ids = std::collections::HashSet::new();
        for e in &m.menu {
            let at = format!("Right-click entry \"{}\"", e.id);
            if !valid_id(&e.id) || !ids.insert(e.id.clone()) {
                return Err(format!("{at}: the id is invalid or repeated"));
            }
            if !valid_menu_title(&e.title) {
                return Err(format!("{at}: the title must be 1-60 characters, not start with a dot, and leave out / \\ \" % $ ` < > | * ? : & and control characters"));
            }
            if e.on.is_empty() || e.on.iter().any(|k| k != "files" && k != "folders") {
                return Err(format!("{at}: \"on\" must list files, folders or both"));
            }
            if !e.extensions.is_empty() && e.on.iter().any(|k| k != "files") {
                return Err(format!("{at}: extensions are for entries on files only"));
            }
            if !e.extensions.iter().all(|x| valid_ending(x)) {
                return Err(format!("{at}: extensions must be endings like bfza or bfza.001 (lowercase letters and digits)"));
            }
        }
    }
    Ok(())
}

pub fn read_manifest(dir: &Path) -> Result<Manifest, String> {
    let bytes = std::fs::read(dir.join("manifest.json"))
        .map_err(|e| format!("manifest.json missing in {}: {e}", dir.display()))?;
    let m: Manifest = serde_json::from_slice(&bytes).map_err(|e| format!("manifest.json is invalid: {e}"))?;
    validate_manifest(&m)?;
    Ok(m)
}

pub fn installed_manifest(state: &AppState, id: &str) -> Result<Manifest, String> {
    if !valid_id(id) {
        return Err("Invalid module id".into());
    }
    read_manifest(&state.paths.module_dir(id))
}

/// Where the installed copy of a module came from (its archive's address, a file or a folder); empty when
/// it does not say.
#[cfg_attr(mobile, allow(dead_code))]
pub fn installed_source(state: &AppState, id: &str) -> String {
    if !valid_id(id) {
        return String::new();
    }
    let info: Value =
        std::fs::read(state.paths.module_dir(id).join(INSTALL_INFO_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    info.get("source").and_then(Value::as_str).unwrap_or("").to_string()
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn unique_suffix() -> String {
    let n = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{n:x}")
}

// ---------------------------------------------------------------- networking

pub fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())
}

fn is_remote(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

fn local_path(url: &str) -> PathBuf {
    PathBuf::from(url.strip_prefix("file://").unwrap_or(url))
}

fn with_cache_buster(url: &str) -> String {
    if url.contains("raw.githubusercontent.com") {
        let sep = if url.contains('?') { '&' } else { '?' };
        format!("{url}{sep}t={}", now_secs() / 60)
    } else {
        url.to_string()
    }
}

async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    if !is_remote(url) {
        return std::fs::read(local_path(url)).map_err(|e| format!("Cannot read {url}: {e}"));
    }
    let resp = client
        .get(with_cache_buster(url))
        .send()
        .await
        .map_err(|e| format!("Cannot reach {url}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("{url} answered {}", resp.status()));
    }
    resp.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())
}

fn join_url(base: &str, rel: &str) -> String {
    if is_remote(base) {
        format!("{}/{}", base.trim_end_matches('/'), rel.trim_start_matches('/'))
    } else {
        local_path(base).join(rel).to_string_lossy().to_string()
    }
}

// ---------------------------------------------------------------- registry

#[tauri::command]
pub async fn registry_fetch(url: Option<String>) -> Result<Vec<RemoteModule>, String> {
    let url = url.filter(|u| !u.trim().is_empty()).unwrap_or_else(|| DEFAULT_REGISTRY_URL.to_string());
    let client = http_client()?;
    let bytes = fetch_bytes(&client, &url).await?;
    let registry: Registry =
        serde_json::from_slice(&bytes).map_err(|e| format!("The module library file is invalid: {e}"))?;
    let default_repo = registry.repository.clone().unwrap_or_else(|| DEFAULT_REPOSITORY.to_string());
    let local_base = if is_remote(&url) {
        None
    } else {
        local_path(&url).parent().map(|p| p.to_path_buf())
    };

    let mut tasks = Vec::new();
    for entry in registry.modules.into_iter().filter(|e| valid_id(&e.id)) {
        let client = client.clone();
        let repo = entry.repository.clone().unwrap_or_else(|| default_repo.clone());
        let local_base = local_base.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            let branch = entry.branch.clone().unwrap_or_else(|| entry.id.clone());
            // Local registries (development): modules live in sibling folders named after the id.
            let (raw_base, default_zip) = match &local_base {
                Some(base) => {
                    let dir = base.join(&entry.id);
                    (dir.to_string_lossy().to_string(), dir.to_string_lossy().to_string())
                }
                None => (
                    format!("https://raw.githubusercontent.com/{repo}/{branch}"),
                    format!("https://codeload.github.com/{repo}/zip/refs/heads/{branch}"),
                ),
            };
            let manifest_url = entry.manifest_url.clone().unwrap_or_else(|| join_url(&raw_base, "manifest.json"));
            let zip_url = entry.zip_url.clone().unwrap_or(default_zip);
            let manifest = match fetch_bytes(&client, &manifest_url).await {
                Ok(b) => serde_json::from_slice::<Manifest>(&b)
                    .map_err(|e| format!("manifest.json is invalid: {e}"))
                    .and_then(|m| validate_manifest(&m).map(|_| m)),
                Err(e) => Err(e),
            };
            let (manifest, error) = match manifest {
                Ok(m) => (Some(m), None),
                Err(e) => (None, Some(e)),
            };
            let icon_rel = manifest.as_ref().map(|m| m.icon.clone()).unwrap_or_else(default_icon);
            RemoteModule {
                id: entry.id.clone(),
                branch,
                name: manifest
                    .as_ref()
                    .map(|m| m.name.clone())
                    .or(entry.name.clone())
                    .unwrap_or_else(|| entry.id.clone()),
                description: manifest
                    .as_ref()
                    .map(|m| m.description.clone())
                    .or(entry.description.clone())
                    .unwrap_or_default(),
                version: manifest.as_ref().map(|m| m.version.clone()),
                icon_url: entry.icon_url.clone().unwrap_or_else(|| join_url(&raw_base, &icon_rel)),
                zip_url,
                manifest_url,
                compatible: manifest.as_ref().map(|m| app_version_ok(m.min_app_version.as_deref())).unwrap_or(true),
                manifest,
                error,
            }
        }));
    }
    let mut out = Vec::with_capacity(tasks.len());
    for t in tasks {
        if let Ok(m) = t.await {
            out.push(m);
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

// ---------------------------------------------------------------- installed modules

#[tauri::command]
pub fn modules_installed(state: State<'_, AppState>) -> Result<Vec<InstalledModule>, String> {
    let mut out = Vec::new();
    let entries = match std::fs::read_dir(&state.paths.modules) {
        Ok(e) => e,
        Err(_) => return Ok(out),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || !entry.path().is_dir() {
            continue;
        }
        let dir = entry.path();
        match read_manifest(&dir) {
            Ok(manifest) if manifest.id == name => {
                let info: Value = std::fs::read(dir.join(INSTALL_INFO_FILE))
                    .ok()
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .unwrap_or(Value::Null);
                out.push(InstalledModule {
                    manifest,
                    dir: dir.to_string_lossy().to_string(),
                    installed_at: info.get("installedAt").and_then(Value::as_u64),
                    source: info.get("source").and_then(Value::as_str).map(String::from),
                });
            }
            Ok(_) => log::warn!("Skipping {name}: manifest id does not match its folder"),
            Err(e) => log::warn!("Skipping {name}: {e}"),
        }
    }
    out.sort_by(|a, b| a.manifest.name.to_lowercase().cmp(&b.manifest.name.to_lowercase()));
    Ok(out)
}

/// Install or update a module from a URL (zip download), a local .zip file or a local folder.
/// `id` may be empty when side-loading; the manifest id is used then.
#[tauri::command]
pub async fn module_install<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    source: String,
) -> Result<InstalledModule, String> {
    let expected = id.trim().to_string();
    if !expected.is_empty() && !valid_id(&expected) {
        return Err("Invalid module id".into());
    }
    let progress_id = if expected.is_empty() { "sideload".to_string() } else { expected.clone() };
    let emit = |stage: &str, received: u64, total: Option<u64>| {
        let _ = app.emit("module-progress", Progress { id: &progress_id, stage, received, total });
    };

    let staging = state.paths.modules.join(format!(".staging-{}", unique_suffix()));
    let result = async {
        let source_path = local_path(&source);
        if !is_remote(&source) && source_path.is_dir() {
            emit("extract", 0, None);
            copy_dir(&source_path, &staging)?;
        } else {
            let bytes = if is_remote(&source) {
                download_with_progress(&source, |r, t| emit("download", r, t)).await?
            } else {
                std::fs::read(&source_path).map_err(|e| format!("Cannot read {}: {e}", source_path.display()))?
            };
            emit("extract", bytes.len() as u64, Some(bytes.len() as u64));
            extract_zip(&bytes, &staging)?;
        }
        let manifest = read_manifest(&staging)?;
        if !expected.is_empty() && manifest.id != expected {
            return Err(format!(
                "Downloaded module is \"{}\" but \"{}\" was requested",
                manifest.id, expected
            ));
        }
        if !app_version_ok(manifest.min_app_version.as_deref()) {
            return Err(format!(
                "{} needs BloodFlow {} or newer. Update the app first.",
                manifest.name,
                manifest.min_app_version.clone().unwrap_or_default()
            ));
        }
        let entry = staging.join(safe_relative(&manifest.entry).unwrap_or_default());
        if !entry.is_file() {
            return Err(format!("Module entry file \"{}\" is missing", manifest.entry));
        }
        let info = serde_json::json!({ "source": source, "installedAt": now_secs() });
        write_atomic(&staging.join(INSTALL_INFO_FILE), info.to_string().as_bytes())?;

        let target = state.paths.module_dir(&manifest.id);
        if target.exists() {
            let old = state.paths.modules.join(format!(".old-{}-{}", manifest.id, unique_suffix()));
            std::fs::rename(&target, &old).map_err(|e| format!("Cannot replace the old version: {e}"))?;
            let _ = std::fs::remove_dir_all(&old);
        }
        std::fs::rename(&staging, &target).map_err(|e| format!("Cannot finish install: {e}"))?;
        // Icons are rendered from the module's SVG; drop stale cached renders.
        crate::icons::clear_cache(&state.paths, &manifest.id);
        // File types the module opens are registered with the system (Windows, Linux).
        crate::filetypes::refresh(&app);
        // and its right-click entries (Windows, Linux, macOS)
        crate::menus::refresh(&app);
        emit("done", 0, None);
        Ok(InstalledModule {
            dir: target.to_string_lossy().to_string(),
            installed_at: Some(now_secs()),
            source: Some(source.clone()),
            manifest,
        })
    }
    .await;
    if staging.exists() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    if result.is_err() {
        emit("error", 0, None);
    }
    result
}

async fn download_with_progress(url: &str, mut on_progress: impl FnMut(u64, Option<u64>)) -> Result<Vec<u8>, String> {
    let client = http_client()?;
    let mut resp = client.get(url).send().await.map_err(|e| format!("Cannot reach {url}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed: {url} answered {}", resp.status()));
    }
    let total = resp.content_length();
    if total.map(|t| t > MAX_DOWNLOAD_BYTES).unwrap_or(false) {
        return Err("Module download is larger than 200 MB".into());
    }
    let mut buf: Vec<u8> = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut last = 0u64;
    on_progress(0, total);
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("Download interrupted: {e}"))? {
        buf.extend_from_slice(&chunk);
        let got = buf.len() as u64;
        if got > MAX_DOWNLOAD_BYTES {
            return Err("Module download is larger than 200 MB".into());
        }
        if got - last > 64 * 1024 {
            last = got;
            on_progress(got, total);
        }
    }
    on_progress(buf.len() as u64, total);
    Ok(buf)
}

/// Extract a module zip. GitHub branch archives wrap everything in one top folder; it is stripped.
pub fn extract_zip(bytes: &[u8], dest: &Path) -> Result<(), String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("Not a valid zip file: {e}"))?;
    let names: Vec<String> = archive.file_names().map(String::from).collect();
    let prefix: Option<String> = if names.iter().any(|n| n == "manifest.json") {
        None
    } else {
        names
            .iter()
            .filter(|n| n.ends_with("/manifest.json") && n.matches('/').count() == 1)
            .map(|n| n.trim_end_matches("manifest.json").to_string())
            .next()
    };
    if prefix.is_none() && !names.iter().any(|n| n == "manifest.json") {
        return Err("The archive has no manifest.json".into());
    }
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let mut total: u64 = 0;
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = file.enclosed_name() else { continue };
        let rel = match &prefix {
            Some(p) => match rel.strip_prefix(p.trim_end_matches('/')) {
                Ok(r) => r.to_path_buf(),
                Err(_) => continue,
            },
            None => rel,
        };
        if rel.as_os_str().is_empty()
            || rel.components().any(|c| matches!(c, Component::Normal(s) if s == ".git" || s == ".github"))
        {
            continue;
        }
        let out = dest.join(&rel);
        if file.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut data = Vec::with_capacity(file.size() as usize);
        file.read_to_end(&mut data).map_err(|e| format!("Cannot extract {}: {e}", rel.display()))?;
        total += data.len() as u64;
        if total > MAX_DOWNLOAD_BYTES * 2 {
            return Err("Module is too large once extracted".into());
        }
        std::fs::write(&out, data).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(from).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name();
        if name == ".git" || name == ".github" {
            continue;
        }
        let src = entry.path();
        let dst = to.join(&name);
        if src.is_dir() {
            copy_dir(&src, &dst)?;
        } else {
            std::fs::copy(&src, &dst).map_err(|e| format!("Cannot copy {}: {e}", src.display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn module_uninstall<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    purge_data: bool,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let _ = crate::shortcuts::remove_for(&app, &state, &id);
    crate::widgets::close_all_for_module(&app, &state, &id);
    let dir = state.paths.module_dir(&id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("Cannot remove {}: {e}", dir.display()))?;
    }
    crate::icons::clear_cache(&state.paths, &id);
    #[cfg(desktop)]
    crate::java::forget(&state.paths.root, &id);
    crate::filetypes::refresh(&app);
    crate::menus::refresh(&app);
    if purge_data {
        let _ = std::fs::remove_file(state.paths.module_storage_file(&id));
        let _ = std::fs::remove_dir_all(crate::files::files_root(&state, &id));
        crate::docs::forget_module(&app, &id);
    }
    Ok(())
}

// ---------------------------------------------------------------- module storage

fn read_storage(state: &AppState, id: &str) -> Map<String, Value> {
    std::fs::read(state.paths.module_storage_file(id))
        .ok()
        .and_then(|b| serde_json::from_slice::<Map<String, Value>>(&b).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn module_storage_read(state: State<'_, AppState>, id: String) -> Result<Map<String, Value>, String> {
    if !valid_id(&id) {
        return Err("Invalid module id".into());
    }
    Ok(read_storage(&state, &id))
}

/// Set (`value` present) or delete (`value` null/absent) one key of a module's storage.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageChange {
    id: String,
    key: Option<String>,
    value: Value,
}

#[tauri::command]
pub fn module_storage_write<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    key: String,
    value: Option<Value>,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let _guard = state.storage_lock.lock().map_err(|_| "Storage is busy".to_string())?;
    let mut map = read_storage(&state, &id);
    let value = value.unwrap_or(Value::Null);
    if value.is_null() {
        map.remove(&key);
    } else {
        map.insert(key.clone(), value.clone());
    }
    let bytes = serde_json::to_vec(&map).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_STORAGE_BYTES {
        return Err("Module storage is full (64 MB)".into());
    }
    write_atomic(&state.paths.module_storage_file(&id), &bytes)?;
    // Widgets and other windows showing the same module pick the change up live.
    let _ = app.emit("module-storage-changed", StorageChange { id, key: Some(key), value });
    Ok(())
}

#[tauri::command]
pub fn module_storage_clear<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Invalid module id".into());
    }
    let _guard = state.storage_lock.lock().map_err(|_| "Storage is busy".to_string())?;
    let file = state.paths.module_storage_file(&id);
    if file.exists() {
        std::fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    let _ = app.emit("module-storage-changed", StorageChange { id, key: None, value: Value::Null });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(valid_id("bloodnotes"));
        assert!(valid_id("blood-calc2"));
        assert!(!valid_id("Blood"));
        assert!(!valid_id("-x"));
        assert!(!valid_id("a"));
        assert!(!valid_id("x-"));
        assert!(!valid_id("../x"));
    }

    fn with_menu(menu: serde_json::Value, perms: &[&str]) -> Manifest {
        serde_json::from_value(serde_json::json!({
            "id": "bloodzip", "name": "BloodZip", "version": "1.0.0", "permissions": perms, "menu": menu
        }))
        .unwrap()
    }

    fn bloodzip_menu() -> serde_json::Value {
        serde_json::json!([
            { "id": "add", "title": "Add to an archive…", "on": ["files", "folders"] },
            { "id": "make-here", "title": "Make an archive here", "on": ["files", "folders"], "folder": true },
            { "id": "open", "title": "Open", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true },
            { "id": "extract-here", "title": "Extract here", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true },
            { "id": "extract-folder", "title": "Extract to a folder", "on": ["files"], "extensions": ["bfza", "bfza.001"], "folder": true }
        ])
    }

    #[test]
    fn menu_entries_are_checked() {
        let ok = with_menu(bloodzip_menu(), &["files"]);
        assert_eq!(validate_manifest(&ok), Ok(()));
        assert_eq!(ok.menu.len(), 5);
        assert!(ok.menu[1].folder && !ok.menu[0].folder);
        assert_eq!(ok.menu[3].extensions, vec!["bfza".to_string(), "bfza.001".to_string()]);
        assert_eq!(ok.menu[0].on, vec!["files".to_string(), "folders".to_string()]);

        let nine: Vec<serde_json::Value> =
            (0..9).map(|i| serde_json::json!({ "id": format!("e{i}"), "title": "Do it", "on": ["files"] })).collect();
        assert!(validate_manifest(&with_menu(serde_json::json!(nine), &["files"])).is_err(), "9 entries");
        let twice = serde_json::json!([
            { "id": "x1", "title": "One", "on": ["files"] },
            { "id": "x1", "title": "Two", "on": ["files"] }
        ]);
        assert!(validate_manifest(&with_menu(twice, &["files"])).unwrap_err().contains("x1"), "repeated id");
        let bad = |entry: serde_json::Value, why: &str| {
            let e = validate_manifest(&with_menu(serde_json::json!([entry]), &["files"]));
            assert!(e.as_ref().is_err_and(|m| m.contains("x1")), "{why}: {e:?}");
        };
        bad(serde_json::json!({ "id": "x1", "title": ".hidden", "on": ["files"] }), "title starting with a dot");
        bad(serde_json::json!({ "id": "x1", "title": "Add & go", "on": ["files"] }), "& in the title");
        bad(serde_json::json!({ "id": "x1", "title": "x".repeat(61), "on": ["files"] }), "61 characters");
        bad(serde_json::json!({ "id": "x1", "title": "  ", "on": ["files"] }), "empty title");
        bad(serde_json::json!({ "id": "x1", "title": "Go", "on": [] }), "no kind of item");
        bad(serde_json::json!({ "id": "x1", "title": "Go", "on": ["drives"] }), "unknown kind of item");
        bad(serde_json::json!({ "id": "x1", "title": "Go", "on": ["files", "folders"], "extensions": ["bfza"] }), "endings with folders");
        bad(serde_json::json!({ "id": "x1", "title": "Go", "on": ["files"], "extensions": ["BFZA"] }), "capital ending");
        bad(serde_json::json!({ "id": "x1", "title": "Go", "on": ["files"], "extensions": ["a.b.c"] }), "three-part ending");
        let no_files = validate_manifest(&with_menu(bloodzip_menu(), &[]));
        assert!(no_files.is_err_and(|m| m.contains("files")), "menu without the files permission");
        assert_eq!(validate_manifest(&with_menu(serde_json::json!([]), &[])), Ok(()), "an empty menu needs nothing");

        assert!(valid_ending("bfza") && valid_ending("bfza.001") && valid_ending("tar.gz"));
        assert!(!valid_ending("BFZA") && !valid_ending("a.b.c") && !valid_ending(".bfza") && !valid_ending("bfza.") && !valid_ending(""));
        assert!(valid_menu_title("Extract to “name”") && valid_menu_title("Add to an archive…"));
        for t in [".x", "a/b", "a\\b", "a\"b", "50%", "$x", "a`b", "a<b", "a>b", "a|b", "a*b", "a?b", "a:b", "a&b", "a\tb", ""] {
            assert!(!valid_menu_title(t), "{t:?}");
        }
    }

    #[test]
    fn relative_paths() {
        assert!(safe_relative("index.html").is_some());
        assert!(safe_relative("./a/b.js").is_some());
        assert!(safe_relative("../a").is_none());
        assert!(safe_relative("/etc/passwd").is_none());
        assert!(safe_relative("").is_none());
    }
}
