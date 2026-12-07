//! Where BloodFlow keeps its data, and portable-mode detection.
//!
//! Portable mode: put an empty file named `portable` (or `portable.txt` / `.portable`)
//! next to the executable (next to the `.AppImage` on Linux, next to `BloodFlow.app`
//! on macOS). All data then lives in a `BloodFlowData` folder beside it.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

pub const PORTABLE_MARKERS: [&str; 3] = ["portable", "portable.txt", ".portable"];
pub const PORTABLE_DATA_DIR: &str = "BloodFlowData";

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root: PathBuf,
    pub modules: PathBuf,
    pub module_data: PathBuf,
    pub cache: PathBuf,
    pub portable: bool,
}

impl AppPaths {
    pub fn resolve<R: Runtime>(app: &AppHandle<R>, portable_root: Option<PathBuf>) -> Result<Self, String> {
        let portable = portable_root.is_some();
        let root = match portable_root {
            Some(p) => p,
            None => app.path().app_data_dir().map_err(|e| e.to_string())?,
        };
        let paths = AppPaths {
            modules: root.join("modules"),
            module_data: root.join("module-data"),
            cache: root.join("cache"),
            root,
            portable,
        };
        for dir in [&paths.root, &paths.modules, &paths.module_data, &paths.cache] {
            std::fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
        }
        Ok(paths)
    }

    pub fn settings_file(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    pub fn shortcuts_file(&self) -> PathBuf {
        self.root.join("shortcuts.json")
    }

    pub fn module_dir(&self, id: &str) -> PathBuf {
        self.modules.join(id)
    }

    pub fn module_storage_file(&self, id: &str) -> PathBuf {
        self.module_data.join(format!("{id}.json"))
    }

    pub fn icon_cache(&self) -> PathBuf {
        self.cache.join("icons")
    }
}

/// The folder the user sees the app in: where a portable marker is looked for.
pub fn launcher_dir() -> Option<PathBuf> {
    if let Ok(appimage) = std::env::var("APPIMAGE") {
        if let Some(parent) = Path::new(&appimage).parent() {
            return Some(parent.to_path_buf());
        }
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    #[cfg(target_os = "macos")]
    {
        // .../BloodFlow.app/Contents/MacOS/bloodflow -> folder containing BloodFlow.app
        if dir.ends_with("Contents/MacOS") {
            if let Some(outer) = dir.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
                return Some(outer.to_path_buf());
            }
        }
    }
    Some(dir)
}

/// What a desktop shortcut should start: the AppImage, the .app bundle or the executable.
#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
pub fn launch_target() -> PathBuf {
    if let Ok(appimage) = std::env::var("APPIMAGE") {
        return PathBuf::from(appimage);
    }
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("bloodflow"));
    #[cfg(target_os = "macos")]
    {
        if let Some(bundle) = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)) {
            return bundle.to_path_buf();
        }
    }
    exe
}

/// Returns the portable data folder when a portable marker is present (desktop only).
pub fn detect_portable() -> Option<PathBuf> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return None;
    }
    if std::env::var_os("BLOODFLOW_PORTABLE").is_some() {
        return launcher_dir().map(|d| d.join(PORTABLE_DATA_DIR));
    }
    let dir = launcher_dir()?;
    if PORTABLE_MARKERS.iter().any(|m| dir.join(m).is_file()) {
        return Some(dir.join(PORTABLE_DATA_DIR));
    }
    None
}

/// Write a file atomically (temp file + rename) so a crash never leaves half a JSON file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| format!("Cannot write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Cannot replace {}: {e}", path.display()))
}
