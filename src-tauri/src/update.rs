//! App updates.
//!
//! * Installed desktop builds (Windows installer, macOS app, Linux AppImage) use the
//!   signed Tauri updater feed (`latest.json` in the newest GitHub release) and update in place.
//! * Android, iOS, portable builds and Linux .deb/.rpm installs check the newest GitHub
//!   release and offer the matching download. Android APKs are signed with the same key
//!   every release, so the downloaded APK installs over the current one and keeps data.

use crate::{modules::http_client, AppState};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};

pub const REPOSITORY: &str = "GMWester/TheBloodFlowProgram";

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current: String,
    pub latest: Option<String>,
    pub notes: Option<String>,
    /// "install" (in-app), "download" (open url) or "none"
    pub method: String,
    pub url: Option<String>,
    pub release_url: Option<String>,
}

#[derive(Default)]
pub struct UpdateState {
    #[cfg(desktop)]
    pub pending: std::sync::Mutex<Option<tauri_plugin_updater::Update>>,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// Does this build replace itself through the Tauri updater?
pub fn self_updating(portable: bool) -> bool {
    if portable {
        return false;
    }
    if cfg!(any(target_os = "windows", target_os = "macos")) {
        return true;
    }
    if cfg!(target_os = "linux") && !cfg!(target_os = "android") {
        return std::env::var_os("APPIMAGE").is_some();
    }
    false
}

fn arch_label() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x86_64",
        "aarch64" => "aarch64",
        "arm" => "armv7",
        "x86" => "x86",
        other => other,
    }
}

/// Asset-name endings to try, most specific first (see .github/workflows/release.yml).
fn wanted_assets(portable: bool) -> Vec<String> {
    let os = std::env::consts::OS;
    let win_arch = if std::env::consts::ARCH == "aarch64" { "arm64" } else { "x64" };
    match os {
        "android" => vec!["_android_universal.apk".into(), ".apk".into()],
        "ios" => vec![".ipa".into()],
        "windows" if portable => vec![format!("_windows_{win_arch}_portable.zip")],
        "windows" => vec![format!("_{win_arch}-setup.exe")],
        "macos" if portable => vec!["_macos_universal_portable.zip".into()],
        "macos" => vec![".dmg".into()],
        _ if portable => vec![format!("_linux_{}_portable.tar.gz", arch_label())],
        _ => Vec::new(),
    }
}

fn newer(latest: &str, current: &str) -> bool {
    match (
        semver::Version::parse(latest.trim_start_matches('v')),
        semver::Version::parse(current.trim_start_matches('v')),
    ) {
        (Ok(l), Ok(c)) => l > c,
        _ => false,
    }
}

async fn github_check(current: String, portable: bool) -> Result<UpdateInfo, String> {
    let client = http_client()?;
    let url = format!("https://api.github.com/repos/{REPOSITORY}/releases/latest");
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Cannot reach GitHub: {e}"))?;
    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo { current, method: "none".into(), ..Default::default() });
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub answered {}", resp.status()));
    }
    let release: Release = resp.json().await.map_err(|e| e.to_string())?;
    let latest = release.tag_name.trim_start_matches('v').to_string();
    let available = newer(&latest, &current);
    let url = wanted_assets(portable)
        .iter()
        .find_map(|end| release.assets.iter().find(|a| a.name.ends_with(end.as_str())))
        .map(|a| a.browser_download_url.clone())
        .or_else(|| Some(release.html_url.clone()));
    Ok(UpdateInfo {
        available,
        current,
        latest: Some(latest),
        notes: release.body,
        method: if available { "download".into() } else { "none".into() },
        url,
        release_url: Some(release.html_url),
    })
}

#[tauri::command]
pub async fn app_update_check<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    updates: State<'_, UpdateState>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let portable = state.paths.portable;
    #[cfg(desktop)]
    if self_updating(portable) {
        use tauri_plugin_updater::UpdaterExt;
        match app.updater() {
            Ok(updater) => match updater.check().await {
                Ok(Some(update)) => {
                    let info = UpdateInfo {
                        available: true,
                        current: current.clone(),
                        latest: Some(update.version.clone()),
                        notes: update.body.clone(),
                        method: "install".into(),
                        url: None,
                        release_url: Some(format!("https://github.com/{REPOSITORY}/releases/latest")),
                    };
                    if let Ok(mut slot) = updates.pending.lock() {
                        *slot = Some(update);
                    }
                    return Ok(info);
                }
                Ok(None) => return Ok(UpdateInfo { current, method: "none".into(), ..Default::default() }),
                Err(e) => log::warn!("Updater feed unavailable, falling back to GitHub releases: {e}"),
            },
            Err(e) => log::warn!("Updater not configured: {e}"),
        }
    }
    let _ = &updates;
    github_check(current, portable).await
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    received: u64,
    total: Option<u64>,
}

/// Download and install the update found by `app_update_check`, then restart.
#[tauri::command]
pub async fn app_update_install<R: Runtime>(app: AppHandle<R>, updates: State<'_, UpdateState>) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::Emitter;
        let update = updates
            .pending
            .lock()
            .map_err(|_| "Update state is busy".to_string())?
            .take()
            .ok_or("Check for updates first")?;
        let mut received: u64 = 0;
        let handle = app.clone();
        update
            .download_and_install(
                move |chunk, total| {
                    received += chunk as u64;
                    let _ = handle.emit("app-update-progress", InstallProgress { received, total });
                },
                || {},
            )
            .await
            .map_err(|e| format!("Update failed: {e}"))?;
        app.restart();
    }
    #[cfg(mobile)]
    {
        let _ = (app, updates);
        Err("Download the update from the release page".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_compare() {
        assert!(newer("v1.2.0", "1.1.9"));
        assert!(!newer("1.0.0", "1.0.0"));
        assert!(!newer("garbage", "1.0.0"));
    }
}
