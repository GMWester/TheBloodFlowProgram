//! Desktop / home-screen shortcuts that open one module directly.
//!
//! Windows : .lnk on the Desktop and in Start Menu\Programs\BloodFlow Modules
//! Linux   : .desktop file in ~/.local/share/applications and on the Desktop
//! macOS   : tiny launcher .app on the Desktop and in ~/Applications/BloodFlow Modules
//! Android : pinned launcher shortcut (system asks the user to confirm)
//! iOS     : not possible for third-party apps
//!
//! Every created path is recorded in `shortcuts.json` so removal deletes exactly those.

use crate::{modules, paths::write_atomic, AppState};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::PathBuf;
use tauri::{AppHandle, Runtime, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutSupport {
    pub supported: bool,
    /// "desktop", "homescreen" or "none"
    pub kind: &'static str,
}

type Records = BTreeMap<String, Vec<String>>;

fn load_records(state: &AppState) -> Records {
    std::fs::read(state.paths.shortcuts_file())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_records(state: &AppState, records: &Records) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(records).map_err(|e| e.to_string())?;
    write_atomic(&state.paths.shortcuts_file(), &bytes)
}

#[allow(dead_code)]
fn file_name_safe(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|\n\r\t".contains(c) { ' ' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "BloodFlow module".into()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn shortcut_support<R: Runtime>(app: AppHandle<R>) -> ShortcutSupport {
    #[cfg(desktop)]
    {
        let _ = app;
        ShortcutSupport { supported: true, kind: "desktop" }
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        ShortcutSupport { supported: app.native().shortcuts_supported(), kind: "homescreen" }
    }
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        ShortcutSupport { supported: false, kind: "none" }
    }
}

#[tauri::command]
pub fn shortcut_list(state: State<'_, AppState>) -> Records {
    load_records(&state)
}

#[tauri::command]
pub fn shortcut_create<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<String>, String> {
    let manifest = modules::installed_manifest(&state, &id)?;
    // Replace any older shortcut (name or icon may have changed).
    let _ = remove_for(&app, &state, &id);
    std::fs::create_dir_all(state.paths.icon_cache()).map_err(|e| e.to_string())?;
    let created = platform::create(&app, &state, &manifest)?;
    let created: Vec<String> = created.into_iter().map(|p| p.to_string_lossy().to_string()).collect();
    let mut records = load_records(&state);
    records.insert(id, created.clone());
    save_records(&state, &records)?;
    Ok(created)
}

#[tauri::command]
pub fn shortcut_remove<R: Runtime>(app: AppHandle<R>, state: State<'_, AppState>, id: String) -> Result<(), String> {
    if !modules::valid_id(&id) {
        return Err("Invalid module id".into());
    }
    remove_for(&app, &state, &id)
}

pub fn remove_for<R: Runtime>(app: &AppHandle<R>, state: &AppState, id: &str) -> Result<(), String> {
    let mut records = load_records(state);
    let paths = records.remove(id).unwrap_or_default();
    for p in &paths {
        platform::remove(app, id, p);
    }
    save_records(state, &records)
}

// ------------------------------------------------------------------------- Windows
#[cfg(windows)]
mod platform {
    use super::*;
    use crate::icons;
    use tauri::Manager;

    pub fn create<R: Runtime>(app: &AppHandle<R>, state: &AppState, m: &modules::Manifest) -> Result<Vec<PathBuf>, String> {
        let svg = icons::module_svg(&state.paths, m);
        let ico_path = state.paths.icon_cache().join(format!("{}.ico", m.id));
        let mut dir = ico::IconDir::new(ico::ResourceType::Icon);
        for size in [16u32, 24, 32, 48, 64, 128, 256] {
            let img = icons::render_svg(&svg, size, 0.0, None)?;
            let image = ico::IconImage::from_rgba_data(size, size, img.data);
            dir.add_entry(ico::IconDirEntry::encode(&image).map_err(|e| e.to_string())?);
        }
        let file = std::fs::File::create(&ico_path).map_err(|e| e.to_string())?;
        dir.write(file).map_err(|e| e.to_string())?;

        let target = crate::paths::launch_target();
        let name = file_name_safe(&m.name);
        let mut places = Vec::new();
        if let Ok(desktop) = app.path().desktop_dir() {
            places.push(desktop.join(format!("{name}.lnk")));
        }
        if let Ok(roaming) = app.path().data_dir() {
            places.push(
                roaming
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs")
                    .join("BloodFlow Modules")
                    .join(format!("{name}.lnk")),
            );
        }
        let mut created = Vec::new();
        for lnk in places {
            if let Some(parent) = lnk.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut link = mslnk::ShellLink::new(&target).map_err(|e| e.to_string())?;
            link.set_arguments(Some(format!("--module {}", m.id)));
            link.set_icon_location(Some(ico_path.to_string_lossy().to_string()));
            link.set_working_dir(target.parent().map(|p| p.to_string_lossy().to_string()));
            if !m.description.is_empty() {
                link.set_name(Some(m.description.clone()));
            }
            link.create_lnk(&lnk).map_err(|e| format!("Cannot create {}: {e}", lnk.display()))?;
            created.push(lnk);
        }
        Ok(created)
    }

    pub fn remove<R: Runtime>(_app: &AppHandle<R>, _id: &str, path: &str) {
        let _ = std::fs::remove_file(path);
    }
}

// ------------------------------------------------------------------------- Linux & BSD
#[cfg(all(desktop, not(windows), not(target_os = "macos")))]
mod platform {
    use super::*;
    use crate::icons;
    use tauri::Manager;

    fn exec_quote(arg: &str) -> String {
        let mut out = String::from("\"");
        for c in arg.chars() {
            match c {
                '"' | '`' | '$' | '\\' => {
                    out.push('\\');
                    out.push(c);
                }
                '%' => out.push_str("%%"),
                _ => out.push(c),
            }
        }
        out.push('"');
        out
    }

    fn one_line(s: &str) -> String {
        s.replace(['\n', '\r'], " ")
    }

    pub fn create<R: Runtime>(app: &AppHandle<R>, state: &AppState, m: &modules::Manifest) -> Result<Vec<PathBuf>, String> {
        let svg = icons::module_svg(&state.paths, m);
        let icon_path = state.paths.icon_cache().join(format!("{}.png", m.id));
        let png = icons::encode_png(&icons::render_svg(&svg, 256, 0.0, None)?)?;
        std::fs::write(&icon_path, png).map_err(|e| e.to_string())?;

        let target = crate::paths::launch_target();
        let entry = format!(
            "[Desktop Entry]\nType=Application\nVersion=1.0\nName={name}\nComment={comment}\nExec={exec} --module {id}\nIcon={icon}\nTerminal=false\nCategories=Utility;\nStartupNotify=true\nX-BloodFlow-Module={id}\n",
            name = one_line(&m.name),
            comment = one_line(&m.description),
            exec = exec_quote(&target.to_string_lossy()),
            id = m.id,
            icon = icon_path.to_string_lossy(),
        );
        let file_name = format!("bloodflow-module-{}.desktop", m.id);
        let mut places = Vec::new();
        if let Ok(data) = app.path().data_dir() {
            places.push(data.join("applications").join(&file_name));
        }
        if let Ok(desktop) = app.path().desktop_dir() {
            if desktop.is_dir() {
                places.push(desktop.join(&file_name));
            }
        }
        let mut created = Vec::new();
        for place in places {
            if let Some(parent) = place.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&place, &entry).map_err(|e| format!("Cannot create {}: {e}", place.display()))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&place, std::fs::Permissions::from_mode(0o755));
            }
            // GNOME only launches desktop files marked trusted.
            let _ = std::process::Command::new("gio")
                .args(["set", &place.to_string_lossy(), "metadata::trusted", "true"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
            created.push(place);
        }
        Ok(created)
    }

    pub fn remove<R: Runtime>(_app: &AppHandle<R>, _id: &str, path: &str) {
        let _ = std::fs::remove_file(path);
    }
}

// ------------------------------------------------------------------------- macOS
#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use crate::icons;
    use tauri::Manager;

    fn xml(s: &str) -> String {
        s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
    }

    fn sh_single(s: &str) -> String {
        format!("'{}'", s.replace('\'', "'\\''"))
    }

    pub fn create<R: Runtime>(app: &AppHandle<R>, state: &AppState, m: &modules::Manifest) -> Result<Vec<PathBuf>, String> {
        let svg = icons::module_svg(&state.paths, m);
        let mut family = icns::IconFamily::new();
        for size in [16u32, 32, 128, 256, 512] {
            let img = icons::render_svg(&svg, size, 0.06, None)?;
            let image = icns::Image::from_data(icns::PixelFormat::RGBA, size, size, img.data).map_err(|e| e.to_string())?;
            family.add_icon(&image).map_err(|e| e.to_string())?;
        }
        let mut icns_bytes = Vec::new();
        family.write(&mut icns_bytes).map_err(|e| e.to_string())?;

        let app_path = crate::paths::launch_target();
        let script = format!(
            "#!/bin/sh\n# BloodFlow module shortcut: {id}\n/usr/bin/open {url} 2>/dev/null || /usr/bin/open -a {app} --args --module {id}\n",
            id = m.id,
            url = sh_single(&format!("bloodflow://module/{}", m.id)),
            app = sh_single(&app_path.to_string_lossy()),
        );
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>launch</string>
  <key>CFBundleIdentifier</key><string>com.gmwester.bloodflow.module.{id}</string>
  <key>CFBundleName</key><string>{name}</string>
  <key>CFBundleDisplayName</key><string>{name}</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>{version}</string>
  <key>CFBundleVersion</key><string>{version}</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
"#,
            id = m.id,
            name = xml(&m.name),
            version = xml(&m.version),
        );

        let name = file_name_safe(&m.name);
        let mut places = Vec::new();
        if let Ok(desktop) = app.path().desktop_dir() {
            places.push(desktop.join(format!("{name}.app")));
        }
        if let Ok(home) = app.path().home_dir() {
            places.push(home.join("Applications").join("BloodFlow Modules").join(format!("{name}.app")));
        }
        let mut created = Vec::new();
        for bundle in places {
            let contents = bundle.join("Contents");
            let macos = contents.join("MacOS");
            let resources = contents.join("Resources");
            std::fs::create_dir_all(&macos).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&resources).map_err(|e| e.to_string())?;
            std::fs::write(contents.join("Info.plist"), &plist).map_err(|e| e.to_string())?;
            std::fs::write(resources.join("icon.icns"), &icns_bytes).map_err(|e| e.to_string())?;
            let launcher = macos.join("launch");
            std::fs::write(&launcher, &script).map_err(|e| e.to_string())?;
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&launcher, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
            created.push(bundle);
        }
        Ok(created)
    }

    pub fn remove<R: Runtime>(_app: &AppHandle<R>, _id: &str, path: &str) {
        let p = std::path::Path::new(path);
        // Only ever delete launcher bundles this app created.
        if p.extension().map(|e| e == "app").unwrap_or(false) && p.join("Contents/MacOS/launch").is_file() {
            let _ = std::fs::remove_dir_all(p);
        }
    }
}

// ------------------------------------------------------------------------- Android
#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use crate::icons;
    use base64::Engine;
    use tauri_plugin_bloodflow_native::{NativeExt, PinShortcutRequest};

    pub fn create<R: Runtime>(app: &AppHandle<R>, state: &AppState, m: &modules::Manifest) -> Result<Vec<PathBuf>, String> {
        if !app.native().shortcuts_supported() {
            return Err("This launcher does not support home-screen shortcuts".into());
        }
        let svg = icons::module_svg(&state.paths, m);
        // Adaptive icon: full-bleed background, art inside the centre safe zone.
        let png = icons::encode_png(&icons::render_svg(&svg, 216, 0.19, Some([0xF4, 0xF4, 0xF5, 0xFF]))?)?;
        app.native().pin_shortcut(PinShortcutRequest {
            id: m.id.clone(),
            label: m.name.clone(),
            icon_png_base64: Some(base64::engine::general_purpose::STANDARD.encode(png)),
        })?;
        Ok(vec![PathBuf::from(format!("android-shortcut:{}", m.id))])
    }

    pub fn remove<R: Runtime>(app: &AppHandle<R>, id: &str, _path: &str) {
        let _ = app.native().remove_shortcut(id);
    }
}

// ------------------------------------------------------------------------- iOS
#[cfg(target_os = "ios")]
mod platform {
    use super::*;

    pub fn create<R: Runtime>(_app: &AppHandle<R>, _state: &AppState, _m: &modules::Manifest) -> Result<Vec<PathBuf>, String> {
        Err("iOS does not let apps add home-screen icons".into())
    }

    pub fn remove<R: Runtime>(_app: &AppHandle<R>, _id: &str, _path: &str) {}
}
