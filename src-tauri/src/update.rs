//! App updates, downloaded and installed from inside the app.
//!
//! * Installed desktop builds (Windows setup.exe and .msi, macOS app, Linux AppImage, .deb
//!   and .rpm) use the signed Tauri updater feed (`latest.json` in the newest GitHub release).
//! * When that feed has nothing for this build, and for Android and portable copies, the app
//!   downloads the matching file of the newest GitHub release itself and installs it:
//!   - Android: the APK through Android's package installer (the system asks to confirm;
//!     every release is signed with the same key, so modules and data stay),
//!   - portable copies: the new package replaces this copy (data folder untouched),
//!   - setup.exe / .msi: run quietly; .deb / .rpm: installed with the system password
//!     prompt; AppImage and macOS app: replaced in place.
//!   Files that have a `.sig` beside them in the release are checked against the updater key.
//! * iOS cannot install apps from inside an app; it gets a link to the release.

use crate::{modules::http_client, AppState};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

pub const REPOSITORY: &str = "GMWester/TheBloodFlowProgram";

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current: String,
    pub latest: Option<String>,
    pub notes: Option<String>,
    /// "install" (inside the app), "download" (open a link) or "none"
    pub method: String,
    /// How it installs: "updater", "apk", "portable", "nsis", "msi", "deb", "rpm",
    /// "appimage", "macapp" or "link"
    pub kind: String,
    pub url: Option<String>,
    pub release_url: Option<String>,
    pub size: Option<u64>,
}

#[derive(Debug, Clone)]
struct PendingAsset {
    kind: String,
    name: String,
    url: String,
    sig_url: Option<String>,
}

#[derive(Default)]
pub struct UpdateState {
    #[cfg(desktop)]
    pub pending: Mutex<Option<tauri_plugin_updater::Update>>,
    asset: Mutex<Option<PendingAsset>>,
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
    #[serde(default)]
    size: u64,
}

/// How this copy of the app was installed (what an update has to replace).
fn install_kind(portable: bool) -> &'static str {
    if cfg!(target_os = "android") {
        return "apk";
    }
    if cfg!(target_os = "ios") {
        return "link";
    }
    if portable {
        return "portable";
    }
    #[cfg(desktop)]
    {
        use tauri::utils::config::BundleType;
        match tauri::utils::platform::bundle_type() {
            Some(BundleType::Msi) => return "msi",
            Some(BundleType::Nsis) => return "nsis",
            Some(BundleType::Deb) => return "deb",
            Some(BundleType::Rpm) => return "rpm",
            Some(BundleType::AppImage) => return "appimage",
            Some(BundleType::App) | Some(BundleType::Dmg) => return "macapp",
            _ => {}
        }
        if cfg!(windows) {
            return "nsis";
        }
        if cfg!(target_os = "macos") {
            return "macapp";
        }
        if std::env::var_os("APPIMAGE").is_some() {
            return "appimage";
        }
    }
    "link"
}

/// Does this build replace itself through the signed Tauri updater feed?
pub fn self_updating(portable: bool) -> bool {
    !portable && matches!(install_kind(portable), "msi" | "nsis" | "deb" | "rpm" | "appimage" | "macapp")
}

/// Release file name endings for an install kind, most specific first
/// (see .github/workflows/release.yml for the names).
fn wanted_assets(kind: &str) -> Vec<String> {
    let arch = std::env::consts::ARCH;
    let win = if arch == "aarch64" { "arm64" } else { "x64" };
    let linux = match arch {
        "x86_64" => "x86_64",
        "aarch64" => "aarch64",
        "arm" => "armv7",
        other => other,
    };
    match kind {
        "apk" => vec!["_android_universal.apk".into(), ".apk".into()],
        "portable" if cfg!(windows) => vec![format!("_windows_{win}_portable.zip")],
        "portable" if cfg!(target_os = "macos") => vec!["_macos_universal_portable.zip".into()],
        "portable" => vec![format!("_linux_{linux}_portable.tar.gz")],
        "nsis" => vec![format!("_{win}-setup.exe")],
        "msi" => vec![format!("_{win}_en-US.msi"), format!("_{win}.msi")],
        "macapp" => vec!["_universal.app.tar.gz".into()],
        "deb" => vec![match arch { "x86_64" => "_amd64.deb", "aarch64" => "_arm64.deb", _ => "_armhf.deb" }.into()],
        "rpm" => vec![match arch { "x86_64" => ".x86_64.rpm", "aarch64" => ".aarch64.rpm", _ => ".armhfp.rpm" }.into()],
        "appimage" => vec![match arch { "x86_64" => "_amd64.AppImage", _ => "_aarch64.AppImage" }.into()],
        "link" if cfg!(target_os = "ios") => vec!["_ios_unsigned.ipa".into()],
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

async fn github_check(current: String, portable: bool, updates: &UpdateState) -> Result<UpdateInfo, String> {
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
    let kind = install_kind(portable);
    let asset = wanted_assets(kind)
        .iter()
        .find_map(|end| release.assets.iter().find(|a| a.name.ends_with(end.as_str())));
    let installable = available && kind != "link" && asset.is_some();
    if let (true, Some(a)) = (installable, asset) {
        let sig_name = format!("{}.sig", a.name);
        let sig_url = release.assets.iter().find(|s| s.name == sig_name).map(|s| s.browser_download_url.clone());
        if let Ok(mut slot) = updates.asset.lock() {
            *slot = Some(PendingAsset { kind: kind.into(), name: a.name.clone(), url: a.browser_download_url.clone(), sig_url });
        }
    }
    Ok(UpdateInfo {
        available,
        current,
        latest: Some(latest),
        notes: release.body,
        method: if !available { "none".into() } else if installable { "install".into() } else { "download".into() },
        kind: if installable { kind.into() } else { "link".into() },
        url: asset.map(|a| a.browser_download_url.clone()).or_else(|| Some(release.html_url.clone())),
        size: asset.map(|a| a.size),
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
    if let Ok(mut slot) = updates.asset.lock() {
        *slot = None;
    }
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
                        kind: "updater".into(),
                        url: None,
                        release_url: Some(format!("https://github.com/{REPOSITORY}/releases/latest")),
                        size: None,
                    };
                    if let Ok(mut slot) = updates.pending.lock() {
                        *slot = Some(update);
                    }
                    return Ok(info);
                }
                Ok(None) => {
                    // The feed may not list this kind of build (e.g. armv7 packages): check GitHub too.
                    let info = github_check(current.clone(), portable, &updates).await;
                    return Ok(info.unwrap_or(UpdateInfo { current, method: "none".into(), ..Default::default() }));
                }
                Err(e) => log::warn!("Updater feed unavailable, using GitHub releases: {e}"),
            },
            Err(e) => log::warn!("Updater not configured: {e}"),
        }
    }
    github_check(current, portable, &updates).await
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    received: u64,
    total: Option<u64>,
    stage: &'static str,
}

/// Download and install the update found by `app_update_check`, then restart.
#[tauri::command]
pub async fn app_update_install<R: Runtime>(app: AppHandle<R>, updates: State<'_, UpdateState>) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let plugin_update = updates.pending.lock().map_err(|_| "Update state is busy".to_string())?.take();
        if let Some(update) = plugin_update {
            let mut received: u64 = 0;
            let handle = app.clone();
            update
                .download_and_install(
                    move |chunk, total| {
                        received += chunk as u64;
                        let _ = handle.emit("app-update-progress", InstallProgress { received, total, stage: "download" });
                    },
                    || {},
                )
                .await
                .map_err(|e| format!("Update failed: {e}"))?;
            app.restart();
        }
    }
    let asset = updates
        .asset
        .lock()
        .map_err(|_| "Update state is busy".to_string())?
        .clone()
        .ok_or("Check for updates first")?;
    let dir = app.state::<AppState>().paths.cache.join("updates");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(&asset.name);
    download(&app, &asset.url, &file).await?;
    if let Some(sig_url) = &asset.sig_url {
        let _ = app.emit("app-update-progress", InstallProgress { received: 0, total: None, stage: "verify" });
        let sig = http_client()?
            .get(sig_url)
            .send()
            .await
            .map_err(|e| format!("Cannot download the signature: {e}"))?
            .text()
            .await
            .map_err(|e| e.to_string())?;
        let path = file.clone();
        let app2 = app.clone();
        tauri::async_runtime::spawn_blocking(move || verify_signature(&app2, &path, sig.trim()))
            .await
            .map_err(|e| e.to_string())??;
    }
    let _ = app.emit("app-update-progress", InstallProgress { received: 0, total: None, stage: "install" });
    let app2 = app.clone();
    let kind = asset.kind.clone();
    tauri::async_runtime::spawn_blocking(move || install::run(&app2, &kind, &file))
        .await
        .map_err(|e| e.to_string())?
}

async fn download<R: Runtime>(app: &AppHandle<R>, url: &str, to: &Path) -> Result<(), String> {
    use std::io::Write;
    let client = http_client()?;
    let mut resp = client.get(url).send().await.map_err(|e| format!("Cannot download the update: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("The download failed: {}", resp.status()));
    }
    let total = resp.content_length();
    let part = to.with_extension("part");
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let (mut received, mut last) = (0u64, 0u64);
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("The download was interrupted: {e}"))? {
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if received - last > 256 * 1024 {
            last = received;
            let _ = app.emit("app-update-progress", InstallProgress { received, total, stage: "download" });
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    let _ = app.emit("app-update-progress", InstallProgress { received, total, stage: "download" });
    std::fs::rename(&part, to).map_err(|e| e.to_string())
}

/// Check a release file against its `.sig` with the updater public key (minisign).
fn verify_signature<R: Runtime>(app: &AppHandle<R>, file: &Path, sig_b64: &str) -> Result<(), String> {
    let pubkey_b64 = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|v| v.as_str())
        .ok_or("No update key in this build")?;
    let data = std::fs::read(file).map_err(|e| e.to_string())?;
    verify_bytes(pubkey_b64, &data, sig_b64)
}

/// minisign check with Tauri's base64-wrapped key and signature texts.
fn verify_bytes(pubkey_b64: &str, data: &[u8], sig_b64: &str) -> Result<(), String> {
    use base64::Engine;
    let b64 = |s: &str| -> Result<String, String> {
        let bytes = base64::engine::general_purpose::STANDARD.decode(s.trim()).map_err(|e| e.to_string())?;
        String::from_utf8(bytes).map_err(|e| e.to_string())
    };
    let key = minisign_verify::PublicKey::decode(&b64(pubkey_b64)?).map_err(|e| format!("Bad update key: {e}"))?;
    let sig = minisign_verify::Signature::decode(&b64(sig_b64)?).map_err(|e| format!("Bad signature file: {e}"))?;
    key.verify(data, &sig, true).map_err(|_| "The downloaded update is not signed by BloodFlow. It was not installed.".to_string())
}

/// Remove files left over from replacing a running copy (portable and in-place updates).
pub fn cleanup_after_update() {
    let Ok(exe) = std::env::current_exe() else { return };
    if let Some(dir) = exe.parent() {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().ends_with(".bloodflow-old") {
                    let p = e.path();
                    let _ = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(bundle) = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)) {
        let old = PathBuf::from(format!("{}.bloodflow-old", bundle.display()));
        let _ = std::fs::remove_dir_all(old);
    }
}

mod install {
    use super::*;

    pub fn run<R: Runtime>(app: &AppHandle<R>, kind: &str, file: &Path) -> Result<(), String> {
        match kind {
            "apk" => apk(app, file),
            #[cfg(desktop)]
            "portable" => desktop::portable(app, file),
            #[cfg(windows)]
            "nsis" => desktop::nsis(app, file),
            #[cfg(windows)]
            "msi" => desktop::msi(app, file),
            #[cfg(target_os = "linux")]
            "deb" | "rpm" => desktop::package(app, kind, file),
            #[cfg(target_os = "linux")]
            "appimage" => desktop::appimage(app, file),
            #[cfg(target_os = "macos")]
            "macapp" => desktop::macapp(app, file),
            _ => Err("This kind of update cannot be installed here".into()),
        }
    }

    fn apk<R: Runtime>(app: &AppHandle<R>, file: &Path) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            use tauri_plugin_bloodflow_native::NativeExt;
            return app.native().call("installApk", serde_json::json!({ "path": file.to_string_lossy() })).map(|_| ());
        }
        #[allow(unreachable_code)]
        {
            let _ = (app, file);
            Err("Not an Android device".into())
        }
    }

    #[cfg(desktop)]
    pub mod desktop {
        use super::*;
        use std::process::Command;

        fn old_name(p: &Path) -> PathBuf {
            PathBuf::from(format!("{}.bloodflow-old", p.display()))
        }

        /// The running program file (without the " (deleted)" Linux adds after a swap).
        fn exe_path() -> Result<PathBuf, String> {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let s = exe.to_string_lossy().to_string();
            Ok(PathBuf::from(s.trim_end_matches(" (deleted)")))
        }

        /// Swap `new` into `target` (works for a running program: the old one is moved aside).
        pub(crate) fn swap(new: &Path, target: &Path) -> Result<(), String> {
            let old = old_name(target);
            if old.exists() {
                let _ = if old.is_dir() { std::fs::remove_dir_all(&old) } else { std::fs::remove_file(&old) };
            }
            if target.exists() {
                std::fs::rename(target, &old).map_err(|e| format!("Cannot replace {}: {e}", target.display()))?;
            }
            if let Err(e) = std::fs::rename(new, target).or_else(|_| copy_any(new, target)) {
                let _ = std::fs::rename(&old, target); // put the old one back
                return Err(format!("Cannot install the update: {e}"));
            }
            Ok(())
        }

        fn copy_any(from: &Path, to: &Path) -> std::io::Result<()> {
            if from.is_dir() {
                std::fs::create_dir_all(to)?;
                for e in std::fs::read_dir(from)?.flatten() {
                    copy_any(&e.path(), &to.join(e.file_name()))?;
                }
                Ok(())
            } else {
                std::fs::copy(from, to).map(|_| ())
            }
        }

        fn relaunch<R: Runtime>(app: &AppHandle<R>, program: &Path) -> Result<(), String> {
            #[cfg(target_os = "macos")]
            {
                if program.extension().map(|e| e == "app").unwrap_or(false) {
                    Command::new("/usr/bin/open").arg("-n").arg(program).spawn().map_err(|e| e.to_string())?;
                    app.exit(0);
                    return Ok(());
                }
            }
            Command::new(program).spawn().map_err(|e| format!("Updated, but could not restart: {e}"))?;
            app.exit(0);
            Ok(())
        }

        pub(crate) fn extract(archive: &Path, into: &Path) -> Result<(), String> {
            std::fs::create_dir_all(into).map_err(|e| e.to_string())?;
            let name = archive.to_string_lossy().to_lowercase();
            if name.ends_with(".zip") {
                let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
                let mut zip = zip::ZipArchive::new(f).map_err(|e| format!("The download is damaged: {e}"))?;
                for i in 0..zip.len() {
                    let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
                    let Some(rel) = entry.enclosed_name() else { continue };
                    let out = into.join(rel);
                    if entry.is_dir() {
                        std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
                        continue;
                    }
                    if let Some(p) = out.parent() {
                        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
                    }
                    let mut w = std::fs::File::create(&out).map_err(|e| e.to_string())?;
                    std::io::copy(&mut entry, &mut w).map_err(|e| e.to_string())?;
                    #[cfg(unix)]
                    if let Some(mode) = entry.unix_mode() {
                        use std::os::unix::fs::PermissionsExt;
                        let _ = std::fs::set_permissions(&out, std::fs::Permissions::from_mode(mode));
                    }
                }
                Ok(())
            } else {
                let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
                let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(f));
                tar.set_preserve_permissions(true);
                tar.unpack(into).map_err(|e| format!("The download is damaged: {e}"))
            }
        }

        pub(crate) fn find(dir: &Path, test: &dyn Fn(&Path) -> bool, depth: usize) -> Option<PathBuf> {
            for e in std::fs::read_dir(dir).ok()?.flatten() {
                let p = e.path();
                if test(&p) {
                    return Some(p);
                }
                if p.is_dir() && depth > 0 && p.extension().map(|x| x != "app").unwrap_or(true) {
                    if let Some(f) = find(&p, test, depth - 1) {
                        return Some(f);
                    }
                }
            }
            None
        }

        /// Portable copies: replace the program next to the BloodFlowData folder.
        pub fn portable<R: Runtime>(app: &AppHandle<R>, archive: &Path) -> Result<(), String> {
            let stage = archive.with_extension("unpacked");
            let _ = std::fs::remove_dir_all(&stage);
            extract(archive, &stage)?;
            #[cfg(target_os = "macos")]
            {
                let new_app = find(&stage, &|p: &Path| p.extension().map(|e| e == "app").unwrap_or(false), 3).ok_or("The package has no app")?;
                let exe = exe_path()?;
                let bundle = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)).ok_or("Cannot find this app")?.to_path_buf();
                swap(&new_app, &bundle)?;
                return relaunch(app, &bundle);
            }
            #[allow(unreachable_code)]
            {
                let target = std::env::var_os("APPIMAGE").map(PathBuf::from).map(Ok).unwrap_or_else(exe_path)?;
                let wanted = |p: &Path| {
                    let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                    p.is_file() && (n == "bloodflow.exe" || n == "bloodflow.appimage" || n == "bloodflow")
                };
                let new_exe = find(&stage, &wanted, 3).ok_or("The package has no program file")?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = std::fs::set_permissions(&new_exe, std::fs::Permissions::from_mode(0o755));
                }
                swap(&new_exe, &target)?;
                relaunch(app, &target)
            }
        }

        #[cfg(windows)]
        fn all_users() -> bool {
            let exe = exe_path().unwrap_or_default().to_string_lossy().to_lowercase();
            ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
                .iter()
                .filter_map(|v| std::env::var(v).ok())
                .any(|pf| !pf.is_empty() && exe.starts_with(&pf.to_lowercase()))
        }

        /// setup.exe: run it quietly (it closes BloodFlow, updates and starts it again).
        #[cfg(windows)]
        pub fn nsis<R: Runtime>(app: &AppHandle<R>, file: &Path) -> Result<(), String> {
            let mode = if all_users() { "/AllUsers" } else { "/CurrentUser" };
            Command::new(file).args(["/P", "/UPDATE", mode]).spawn().map_err(|e| format!("Cannot start the installer: {e}"))?;
            app.exit(0);
            Ok(())
        }

        #[cfg(windows)]
        pub fn msi<R: Runtime>(app: &AppHandle<R>, file: &Path) -> Result<(), String> {
            Command::new("msiexec.exe")
                .args(["/i"])
                .arg(file)
                .args(["/passive", "/norestart", "AUTOLAUNCHAPP=True"])
                .spawn()
                .map_err(|e| format!("Cannot start the installer: {e}"))?;
            app.exit(0);
            Ok(())
        }

        /// .deb / .rpm: install with the system's password prompt, then restart.
        #[cfg(target_os = "linux")]
        pub fn package<R: Runtime>(app: &AppHandle<R>, kind: &str, file: &Path) -> Result<(), String> {
            let f = file.to_string_lossy().to_string();
            let args: Vec<&str> = if kind == "deb" { vec!["dpkg", "-i", &f] } else { vec!["rpm", "-U", "--force", &f] };
            let ok = Command::new("pkexec").args(&args).status().map(|s| s.success()).unwrap_or(false);
            if !ok {
                return Err("The update was not installed (the password prompt was cancelled or failed).".into());
            }
            let exe = exe_path()?;
            relaunch(app, &exe)
        }

        #[cfg(target_os = "linux")]
        pub fn appimage<R: Runtime>(app: &AppHandle<R>, file: &Path) -> Result<(), String> {
            use std::os::unix::fs::PermissionsExt;
            let target = std::env::var_os("APPIMAGE").map(PathBuf::from).ok_or("Not running as an AppImage")?;
            let _ = std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755));
            swap(file, &target)?;
            relaunch(app, &target)
        }

        /// macOS app (.app.tar.gz from the release): replace the app bundle.
        #[cfg(target_os = "macos")]
        pub fn macapp<R: Runtime>(app: &AppHandle<R>, archive: &Path) -> Result<(), String> {
            let stage = archive.with_extension("unpacked");
            let _ = std::fs::remove_dir_all(&stage);
            extract(archive, &stage)?;
            let new_app = find(&stage, &|p: &Path| p.extension().map(|e| e == "app").unwrap_or(false), 2).ok_or("The package has no app")?;
            let exe = exe_path()?;
            let bundle = exe.ancestors().find(|p| p.extension().map(|e| e == "app").unwrap_or(false)).ok_or("Cannot find this app")?.to_path_buf();
            swap(&new_app, &bundle)?;
            relaunch(app, &bundle)
        }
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

    /// Real release files: BF_TEST_FILE + BF_TEST_SIG (skipped when not set).
    #[test]
    fn signature_check() {
        let (Ok(file), Ok(sig)) = (std::env::var("BF_TEST_FILE"), std::env::var("BF_TEST_SIG")) else { return };
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let key = conf.pointer("/plugins/updater/pubkey").and_then(|v| v.as_str()).unwrap();
        let data = std::fs::read(&file).unwrap();
        let sig = std::fs::read_to_string(&sig).unwrap();
        assert!(verify_bytes(key, &data, &sig).is_ok(), "genuine release file must verify");
        let mut bad = data.clone();
        bad[data.len() / 2] ^= 1;
        assert!(verify_bytes(key, &bad, &sig).is_err(), "changed file must fail");
    }

    /// A portable package (.tar.gz like make-portable.mjs builds) replaces the program file.
    #[cfg(target_os = "linux")]
    #[test]
    fn portable_swap() {
        use install::desktop::{extract, find, swap};
        let dir = std::env::temp_dir().join(format!("bf-upd-{}", crate::docs::new_token()));
        let pkg = dir.join("pkg/BloodFlow-portable");
        std::fs::create_dir_all(&pkg).unwrap();
        std::fs::write(pkg.join("BloodFlow.AppImage"), b"new version").unwrap();
        std::fs::write(pkg.join("portable"), b"marker").unwrap();
        let archive = dir.join("BloodFlow_9.9.9_linux_x86_64_portable.tar.gz");
        let status = std::process::Command::new("tar").args(["-czf"]).arg(&archive).arg("-C").arg(dir.join("pkg")).arg("BloodFlow-portable").status().unwrap();
        assert!(status.success());
        let stage = dir.join("stage");
        extract(&archive, &stage).unwrap();
        let found = find(&stage, &|p: &Path| p.file_name().map(|n| n == "BloodFlow.AppImage").unwrap_or(false), 3).unwrap();
        let target = dir.join("BloodFlow.AppImage");
        std::fs::write(&target, b"old version").unwrap();
        swap(&found, &target).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new version");
        assert_eq!(std::fs::read(dir.join("BloodFlow.AppImage.bloodflow-old")).unwrap(), b"old version");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn asset_names() {
        assert!(!wanted_assets("apk").is_empty());
        assert!(wanted_assets("link").is_empty() || cfg!(target_os = "ios"));
        let deb = wanted_assets("deb");
        assert!(deb[0].ends_with(".deb"));
    }
}
