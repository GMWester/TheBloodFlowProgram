//! Telling the operating system which files BloodFlow opens.
//!
//! Modules declare `fileTypes` (documents they own, e.g. BloodGraphics' .bgsi) and `opens`
//! (other files they can show, e.g. images and videos) in manifest.json. Because modules
//! are installed after the app, Windows and Linux registrations are made per user at run
//! time and updated whenever modules change:
//!
//! - Windows: HKCU\Software\Classes ProgIDs, "Open with" entries, Default Apps capabilities.
//!   Documents that are PNG files inside (preview = "png") use the built-in Windows photo
//!   thumbnail provider, so Explorer shows the picture.
//! - Linux: a shared-mime-info package, a hidden .desktop entry, a thumbnailer
//!   (gdk-pixbuf-thumbnailer reads the PNG inside) and MIME icons in ~/.local/share.
//!
//! macOS, iOS and Android read file types from the app bundle, so those are declared at
//! build time (tauri.macos.conf.json, tauri.ios.conf.json, scripts/prepare-android.mjs).
//!
//! Our own document types become the default app for their extension; for common types
//! (.png, .mp4 ...) BloodFlow is only added to "Open with" unless the user asks for more.

use crate::{mime, modules, AppState};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnType {
    pub ext: String,
    pub name: String,
    pub mime: String,
    pub module: String,
    pub preview_png: bool,
    #[serde(skip)]
    #[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
    pub icon_svg: Option<Vec<u8>>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub own: Vec<OwnType>,
    pub opens: Vec<String>,
}

/// What the installed modules ask for.
pub fn collect(state: &AppState) -> Plan {
    let mut plan = Plan::default();
    let Ok(rd) = std::fs::read_dir(&state.paths.modules) else { return plan };
    let mut manifests: Vec<modules::Manifest> = rd
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| modules::read_manifest(&e.path()).ok())
        .collect();
    manifests.sort_by(|a, b| a.id.cmp(&b.id));
    for m in &manifests {
        for t in &m.file_types {
            for ext in &t.extensions {
                if plan.own.iter().any(|o| &o.ext == ext) {
                    continue;
                }
                let icon_svg = t
                    .icon
                    .as_ref()
                    .and_then(|i| modules::safe_relative(i))
                    .and_then(|rel| std::fs::read(state.paths.module_dir(&m.id).join(rel)).ok());
                plan.own.push(OwnType {
                    ext: ext.clone(),
                    name: t.name.clone(),
                    mime: t.mime.clone().unwrap_or_else(|| mime::for_ext(ext).to_string()),
                    module: m.id.clone(),
                    preview_png: t.preview.as_deref() == Some("png"),
                    icon_svg,
                });
            }
        }
        if let Some(o) = &m.opens {
            let mut list = mime::accept_extensions(&o.mime);
            list.extend(o.extensions.iter().cloned());
            for e in list {
                if !plan.opens.contains(&e) && !plan.own.iter().any(|t| t.ext == e) {
                    plan.opens.push(e);
                }
            }
        }
    }
    plan.opens.retain(|e| !plan.own.iter().any(|t| &t.ext == e));
    plan
}

fn record_file(state: &AppState) -> PathBuf {
    state.paths.root.join("filetypes.json")
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    #[serde(default)]
    plan: Plan,
    #[serde(default)]
    target: String,
}

fn read_record(state: &AppState) -> Record {
    std::fs::read(record_file(state)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Whether the user wants BloodFlow registered with the system (default: yes, except in
/// portable copies, which should leave no trace unless asked).
pub fn wanted(state: &AppState) -> bool {
    let settings: serde_json::Value = std::fs::read(state.paths.settings_file())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    settings.pointer("/files/register").and_then(|v| v.as_bool()).unwrap_or(!state.paths.portable)
}

pub fn supported() -> bool {
    cfg!(any(windows, target_os = "linux"))
}

/// Bring the system registration in line with the installed modules (runs in the background).
pub fn sync<R: Runtime>(app: &AppHandle<R>) {
    if !supported() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let plan = if wanted(&state) { collect(&state) } else { Plan::default() };
        let target = crate::paths::launch_target().to_string_lossy().to_string();
        let old = read_record(&state);
        // Same as last time (icons are compared by the module versions behind them, which
        // filetypes_refresh resets after installs): nothing to do.
        if serde_json::to_string(&old.plan).ok() == serde_json::to_string(&plan).ok() && old.target == target {
            return;
        }
        if let Err(e) = platform::apply(&state, &old.plan, &plan, &target) {
            log::warn!("File type registration failed: {e}");
            return;
        }
        let rec = Record { plan, target };
        if let Ok(b) = serde_json::to_vec_pretty(&rec) {
            let _ = crate::paths::write_atomic(&record_file(&state), &b);
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    supported: bool,
    /// "dynamic" (Windows/Linux), "bundle" (macOS/iOS/Android: declared by the app),
    platform_mode: &'static str,
    registered: bool,
    own: Vec<OwnType>,
    opens: usize,
    can_set_defaults: bool,
}

#[tauri::command]
pub fn filetypes_status<R: Runtime>(app: AppHandle<R>) -> Status {
    let state = app.state::<AppState>();
    let plan = collect(&state);
    Status {
        supported: supported(),
        platform_mode: if supported() { "dynamic" } else { "bundle" },
        registered: supported() && wanted(&state),
        opens: plan.opens.len(),
        own: plan.own,
        can_set_defaults: cfg!(any(windows, target_os = "linux")),
    }
}

/// Re-run registration (after the user toggled it in Settings).
#[tauri::command]
pub fn filetypes_refresh<R: Runtime>(app: AppHandle<R>) {
    refresh(&app);
}

/// Rewrite the registration even if nothing seems to have changed (module installed,
/// updated or removed; the setting toggled).
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<AppState>();
    // Force a rewrite even if nothing changed (e.g. a module update brought new icons).
    let mut rec = read_record(&state);
    rec.target.clear();
    if let Ok(b) = serde_json::to_vec_pretty(&rec) {
        let _ = crate::paths::write_atomic(&record_file(&state), &b);
    }
    sync(app);
}

/// Make BloodFlow the default app for a group of common files ("image", "video", "audio",
/// "model"). Linux sets it directly; Windows opens its Default Apps page (Windows does not
/// let apps change defaults themselves).
#[tauri::command]
pub fn filetypes_make_default<R: Runtime>(app: AppHandle<R>, kinds: Vec<String>) -> Result<String, String> {
    let state = app.state::<AppState>();
    let plan = collect(&state);
    let exts: Vec<String> = plan
        .opens
        .iter()
        .filter(|e| kinds.iter().any(|k| k == mime::kind_of(&format!("x.{e}"))))
        .cloned()
        .collect();
    platform::make_default(&exts)
}

// ------------------------------------------------------------------------- Windows
#[cfg(windows)]
mod platform {
    use super::*;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_ALL_ACCESS};
    use winreg::RegKey;

    const THUMB_HANDLER: &str = "{e357fccd-a995-4576-b01f-234630154e96}";
    const PREVIEW_HANDLER: &str = "{8895b1c6-b41f-4c1c-a562-0d564250836f}";
    const PHOTO_THUMBNAILS: &str = "{C7657C4A-9F68-40fa-A4DF-96BC08EB3551}";
    const PHOTO_PREVIEW: &str = "{FFE2A43C-56B9-4bf5-9A79-CC6D4285608A}";
    const GENERIC_PROGID: &str = "BloodFlow.File";
    const APP_KEY: &str = "Software\\BloodFlow\\Capabilities";

    fn progid(ext: &str) -> String {
        format!("BloodFlow.{ext}")
    }

    fn icon_for(state: &AppState, t: &OwnType, exe: &str) -> String {
        let Some(svg) = &t.icon_svg else { return format!("\"{exe}\",0") };
        let path = state.paths.icon_cache().join(format!("filetype-{}.ico", t.ext));
        let mut dir = ico::IconDir::new(ico::ResourceType::Icon);
        for size in [16u32, 24, 32, 48, 64, 128, 256] {
            let Ok(img) = crate::icons::render_svg(svg, size, 0.0, None) else { return format!("\"{exe}\",0") };
            let image = ico::IconImage::from_rgba_data(size, size, img.data);
            match ico::IconDirEntry::encode(&image) {
                Ok(e) => dir.add_entry(e),
                Err(_) => return format!("\"{exe}\",0"),
            }
        }
        let _ = std::fs::create_dir_all(state.paths.icon_cache());
        match std::fs::File::create(&path).map(|f| dir.write(f)) {
            Ok(Ok(())) => format!("\"{}\",0", path.display()),
            _ => format!("\"{exe}\",0"),
        }
    }

    fn remove(classes: &RegKey, old: &Plan, new: &Plan) {
        for t in &old.own {
            if new.own.iter().any(|n| n.ext == t.ext) {
                continue;
            }
            let id = progid(&t.ext);
            let _ = classes.delete_subkey_all(&id);
            if let Ok(k) = classes.open_subkey_with_flags(format!(".{}", t.ext), KEY_ALL_ACCESS) {
                let cur: String = k.get_value("").unwrap_or_default();
                if cur == id {
                    let _ = k.set_value("", &"");
                }
                if let Ok(o) = k.open_subkey_with_flags("OpenWithProgids", KEY_ALL_ACCESS) {
                    let _ = o.delete_value(&id);
                }
            }
            for base in [format!(".{}", t.ext), format!("SystemFileAssociations\\.{}", t.ext)] {
                let _ = classes.delete_subkey_all(format!("{base}\\ShellEx\\{THUMB_HANDLER}"));
                let _ = classes.delete_subkey_all(format!("{base}\\ShellEx\\{PREVIEW_HANDLER}"));
            }
        }
        for e in &old.opens {
            if new.opens.contains(e) {
                continue;
            }
            if let Ok(o) = classes.open_subkey_with_flags(format!(".{e}\\OpenWithProgids"), KEY_ALL_ACCESS) {
                let _ = o.delete_value(GENERIC_PROGID);
            }
        }
    }

    pub fn apply(state: &AppState, old: &Plan, plan: &Plan, exe: &str) -> Result<(), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (classes, _) = hkcu.create_subkey("Software\\Classes").map_err(|e| e.to_string())?;
        remove(&classes, old, plan);
        let command = format!("\"{exe}\" \"%1\"");
        let set = |key: &RegKey, name: &str, value: &str| key.set_value(name, &value.to_string()).map_err(|e| e.to_string());

        if plan.own.is_empty() && plan.opens.is_empty() {
            let _ = classes.delete_subkey_all(GENERIC_PROGID);
            let _ = classes.delete_subkey_all("Applications\\bloodflow.exe");
            let _ = hkcu.delete_subkey_all("Software\\BloodFlow");
            if let Ok(r) = hkcu.open_subkey_with_flags("Software\\RegisteredApplications", KEY_ALL_ACCESS) {
                let _ = r.delete_value("BloodFlow");
            }
            notify();
            return Ok(());
        }

        let (caps, _) = hkcu.create_subkey(APP_KEY).map_err(|e| e.to_string())?;
        set(&caps, "ApplicationName", "The BloodFlow Program")?;
        set(&caps, "ApplicationDescription", "Opens pictures, videos, 3D models and BloodFlow documents with BloodFlow modules")?;
        set(&caps, "ApplicationIcon", &format!("\"{exe}\",0"))?;
        let (assoc, _) = caps.create_subkey("FileAssociations").map_err(|e| e.to_string())?;

        for t in &plan.own {
            let id = progid(&t.ext);
            let (prog, _) = classes.create_subkey(&id).map_err(|e| e.to_string())?;
            set(&prog, "", &t.name)?;
            set(&prog, "FriendlyTypeName", &t.name)?;
            // The preview picture already carries the BloodFlow badge: no extra overlay or frame.
            set(&prog, "TypeOverlay", "")?;
            prog.set_value("Treatment", &0u32).map_err(|e| e.to_string())?;
            let (icon, _) = prog.create_subkey("DefaultIcon").map_err(|e| e.to_string())?;
            set(&icon, "", &icon_for(state, t, exe))?;
            let (open, _) = prog.create_subkey("shell\\open").map_err(|e| e.to_string())?;
            set(&open, "", "Open with BloodFlow")?;
            let (cmd, _) = prog.create_subkey("shell\\open\\command").map_err(|e| e.to_string())?;
            set(&cmd, "", &command)?;

            let (ext, _) = classes.create_subkey(format!(".{}", t.ext)).map_err(|e| e.to_string())?;
            let cur: String = ext.get_value("").unwrap_or_default();
            if cur.is_empty() || cur.starts_with("BloodFlow.") {
                set(&ext, "", &id)?;
            }
            set(&ext, "Content Type", &t.mime)?;
            if t.preview_png {
                set(&ext, "PerceivedType", "image")?;
            }
            let (owp, _) = ext.create_subkey("OpenWithProgids").map_err(|e| e.to_string())?;
            set(&owp, &id, "")?;
            if t.preview_png {
                for base in [format!(".{}", t.ext), format!("SystemFileAssociations\\.{}", t.ext)] {
                    let (k, _) = classes.create_subkey(format!("{base}\\ShellEx\\{THUMB_HANDLER}")).map_err(|e| e.to_string())?;
                    set(&k, "", PHOTO_THUMBNAILS)?;
                    let (k, _) = classes.create_subkey(format!("{base}\\ShellEx\\{PREVIEW_HANDLER}")).map_err(|e| e.to_string())?;
                    set(&k, "", PHOTO_PREVIEW)?;
                }
            }
            set(&assoc, &format!(".{}", t.ext), &id)?;
        }

        if !plan.opens.is_empty() {
            let (prog, _) = classes.create_subkey(GENERIC_PROGID).map_err(|e| e.to_string())?;
            set(&prog, "", "BloodFlow file")?;
            let (icon, _) = prog.create_subkey("DefaultIcon").map_err(|e| e.to_string())?;
            set(&icon, "", &format!("\"{exe}\",0"))?;
            let (cmd, _) = prog.create_subkey("shell\\open\\command").map_err(|e| e.to_string())?;
            set(&cmd, "", &command)?;
            let (appk, _) = classes.create_subkey("Applications\\bloodflow.exe").map_err(|e| e.to_string())?;
            set(&appk, "FriendlyAppName", "The BloodFlow Program")?;
            let (acmd, _) = appk.create_subkey("shell\\open\\command").map_err(|e| e.to_string())?;
            set(&acmd, "", &command)?;
            let (supported, _) = appk.create_subkey("SupportedTypes").map_err(|e| e.to_string())?;
            for e in &plan.opens {
                let (owp, _) = classes.create_subkey(format!(".{e}\\OpenWithProgids")).map_err(|e| e.to_string())?;
                set(&owp, GENERIC_PROGID, "")?;
                set(&supported, &format!(".{e}"), "")?;
                set(&assoc, &format!(".{e}"), GENERIC_PROGID)?;
            }
        }
        let (reg, _) = hkcu.create_subkey("Software\\RegisteredApplications").map_err(|e| e.to_string())?;
        set(&reg, "BloodFlow", APP_KEY)?;
        notify();
        Ok(())
    }

    fn notify() {
        use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as _, SHCNF_IDLIST, std::ptr::null(), std::ptr::null()) };
    }

    pub fn make_default(_exts: &[String]) -> Result<String, String> {
        // Windows asks the user itself; open the Default Apps page for BloodFlow.
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:defaultapps?registeredAppUser=BloodFlow"])
            .spawn();
        Ok("Choose BloodFlow for the file types you want in the Windows settings that just opened.".into())
    }
}

// ------------------------------------------------------------------------- Linux
#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::process::Command;

    const DESKTOP_ID: &str = "bloodflow-open.desktop";

    fn data_home() -> Option<PathBuf> {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
    }

    fn mime_icon_name(mime: &str) -> String {
        mime.replace('/', "-").replace('+', "-")
    }

    fn run(cmd: &str, args: &[&str]) {
        let _ = Command::new(cmd).args(args).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    }

    fn xml_escape(s: &str) -> String {
        s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
    }

    pub fn apply(state: &AppState, old: &Plan, plan: &Plan, exe: &str) -> Result<(), String> {
        let home = data_home().ok_or("No home folder")?;
        let mime_pkg = home.join("mime/packages/bloodflow.xml");
        let desktop = home.join("applications").join(DESKTOP_ID);
        let thumbnailer = home.join("thumbnailers/bloodflow.thumbnailer");
        let icons = home.join("icons/hicolor/scalable/mimetypes");

        for t in &old.own {
            if !plan.own.iter().any(|n| n.mime == t.mime) {
                let _ = std::fs::remove_file(icons.join(format!("{}.svg", mime_icon_name(&t.mime))));
            }
        }
        if plan.own.is_empty() && plan.opens.is_empty() {
            for f in [&mime_pkg, &desktop, &thumbnailer] {
                let _ = std::fs::remove_file(f);
            }
            run("update-mime-database", &[&home.join("mime").to_string_lossy()]);
            run("update-desktop-database", &[&home.join("applications").to_string_lossy()]);
            return Ok(());
        }

        // 1. MIME types for our own documents (PNG files inside, so they inherit image/png).
        let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<mime-info xmlns=\"http://www.freedesktop.org/standards/shared-mime-info\">\n");
        for t in &plan.own {
            xml.push_str(&format!("  <mime-type type=\"{}\">\n    <comment>{}</comment>\n", xml_escape(&t.mime), xml_escape(&t.name)));
            if t.preview_png {
                xml.push_str("    <sub-class-of type=\"image/png\"/>\n");
            }
            xml.push_str(&format!("    <glob pattern=\"*.{}\" weight=\"80\"/>\n", t.ext));
            xml.push_str(&format!("    <icon name=\"{}\"/>\n  </mime-type>\n", mime_icon_name(&t.mime)));
        }
        xml.push_str("</mime-info>\n");
        crate::paths::write_atomic(&mime_pkg, xml.as_bytes())?;
        for t in &plan.own {
            if let Some(svg) = &t.icon_svg {
                let _ = std::fs::create_dir_all(&icons);
                let _ = std::fs::write(icons.join(format!("{}.svg", mime_icon_name(&t.mime))), svg);
            }
        }

        // 2. A hidden launcher entry that opens files.
        let mut mimes: Vec<String> = plan.own.iter().map(|t| t.mime.clone()).collect();
        for e in &plan.opens {
            let m = mime::for_ext(e).to_string();
            if m != "application/octet-stream" && !mimes.contains(&m) {
                mimes.push(m);
            }
        }
        let icon_png = state.paths.icon_cache().join("bloodflow.png");
        if !icon_png.exists() {
            if let Ok(img) = crate::icons::render_svg(crate::icons::APP_LOGO_SVG, 256, 0.0, None) {
                if let Ok(png) = crate::icons::encode_png(&img) {
                    let _ = std::fs::create_dir_all(state.paths.icon_cache());
                    let _ = std::fs::write(&icon_png, png);
                }
            }
        }
        let entry = format!(
            "[Desktop Entry]\nType=Application\nName=The BloodFlow Program\nComment=Open with BloodFlow\nExec=\"{}\" %F\nIcon={}\nTerminal=false\nNoDisplay=true\nMimeType={};\n",
            exe.replace('"', "\\\""),
            icon_png.display(),
            mimes.join(";")
        );
        crate::paths::write_atomic(&desktop, entry.as_bytes())?;

        // 3. Thumbnails: the documents are PNG pictures, so the standard image thumbnailer
        //    (which lives in /usr and works inside the GNOME thumbnailer sandbox) can read them.
        let previews: Vec<&str> = plan.own.iter().filter(|t| t.preview_png).map(|t| t.mime.as_str()).collect();
        if !previews.is_empty() {
            let gdk = "/usr/bin/gdk-pixbuf-thumbnailer";
            let exec = if std::path::Path::new(gdk).exists() {
                format!("TryExec={gdk}\nExec={gdk} -s %s %u %o")
            } else {
                format!("TryExec={exe}\nExec=\"{exe}\" --thumbnail %i %o %s")
            };
            let t = format!("[Thumbnailer Entry]\n{exec}\nMimeType={};\n", previews.join(";"));
            crate::paths::write_atomic(&thumbnailer, t.as_bytes())?;
        }

        run("update-mime-database", &[&home.join("mime").to_string_lossy()]);
        run("update-desktop-database", &[&home.join("applications").to_string_lossy()]);
        run("gtk-update-icon-cache", &["-q", "-t", "-f", &home.join("icons/hicolor").to_string_lossy()]);
        // Our own documents open in BloodFlow by default.
        for t in &plan.own {
            if !old.own.iter().any(|o| o.mime == t.mime) {
                run("xdg-mime", &["default", DESKTOP_ID, &t.mime]);
            }
        }
        Ok(())
    }

    pub fn make_default(exts: &[String]) -> Result<String, String> {
        let mut mimes: Vec<&str> = exts.iter().map(|e| mime::for_ext(e)).filter(|m| *m != "application/octet-stream").collect();
        mimes.sort();
        mimes.dedup();
        if mimes.is_empty() {
            return Err("No installed module opens these files yet".into());
        }
        let mut args = vec!["default", DESKTOP_ID];
        args.extend(mimes.iter().copied());
        let ok = Command::new("xdg-mime").args(&args).status().map(|s| s.success()).unwrap_or(false);
        if ok {
            Ok(format!("BloodFlow now opens {} file types.", mimes.len()))
        } else {
            Err("Could not change the default apps (xdg-mime is missing)".into())
        }
    }
}

// ------------------------------------------------------------------------- others
#[cfg(not(any(windows, target_os = "linux")))]
mod platform {
    use super::*;

    pub fn apply(_state: &AppState, _old: &Plan, _plan: &Plan, _exe: &str) -> Result<(), String> {
        Ok(())
    }

    pub fn make_default(_exts: &[String]) -> Result<String, String> {
        Err(if cfg!(target_os = "macos") {
            "On macOS: select a file in Finder, choose Get Info, pick BloodFlow under Open with, then Change All.".into()
        } else {
            "Choose BloodFlow and Always the next time your device asks which app to use.".into()
        })
    }
}

/// `bloodflow --thumbnail <input> <output.png> <size>`: thumbnail of a BloodFlow document
/// (used by Linux file managers when gdk-pixbuf-thumbnailer is missing). The documents are
/// PNG files, so this only scales the picture down.
pub fn thumbnail_cli(args: &[String]) -> Option<i32> {
    let pos = args.iter().position(|a| a == "--thumbnail")?;
    let input = args.get(pos + 1)?;
    let output = args.get(pos + 2)?;
    let size: u32 = args.get(pos + 3).and_then(|s| s.parse().ok()).unwrap_or(256).clamp(16, 1024);
    let input = input.strip_prefix("file://").unwrap_or(input);
    let result = (|| -> Result<(), String> {
        let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
        let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        // palette previews (BloodFlow writes compact 8-bit palette PNGs) and 16-bit files
        decoder.set_transformations(png::Transformations::normalize_to_color8());
        let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
        let mut buf = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
        let (w, h) = (info.width, info.height);
        let rgba: Vec<u8> = match info.color_type {
            png::ColorType::Rgba => buf[..info.buffer_size()].to_vec(),
            png::ColorType::Rgb => buf[..info.buffer_size()].chunks(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
            png::ColorType::GrayscaleAlpha => buf[..info.buffer_size()].chunks(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
            png::ColorType::Grayscale => buf[..info.buffer_size()].iter().flat_map(|&g| [g, g, g, 255]).collect(),
            _ => return Err("unsupported PNG".into()),
        };
        let scale = (size as f32 / w.max(h) as f32).min(1.0);
        let (tw, th) = (((w as f32 * scale).round() as u32).max(1), ((h as f32 * scale).round() as u32).max(1));
        let mut out = Vec::with_capacity((tw * th * 4) as usize);
        for y in 0..th {
            for x in 0..tw {
                let sx = ((x as f32 + 0.5) / scale) as u32;
                let sy = ((y as f32 + 0.5) / scale) as u32;
                let i = ((sy.min(h - 1) * w + sx.min(w - 1)) * 4) as usize;
                out.extend_from_slice(&rgba[i..i + 4]);
            }
        }
        let png = crate::icons::encode_png(&crate::icons::Rgba { width: tw, height: th, data: out })?;
        std::fs::write(output, png).map_err(|e| e.to_string())
    })();
    Some(if result.is_ok() { 0 } else { 1 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbnail_cli_scales_png() {
        let dir = std::env::temp_dir().join(format!("bf-thumb-{}", crate::docs::new_token()));
        std::fs::create_dir_all(&dir).unwrap();
        let img = crate::icons::render_svg(crate::icons::APP_LOGO_SVG, 512, 0.0, Some([20, 20, 20, 255])).unwrap();
        std::fs::write(dir.join("a.bgsi"), crate::icons::encode_png(&img).unwrap()).unwrap();
        let args: Vec<String> = ["app", "--thumbnail", &dir.join("a.bgsi").to_string_lossy(), &dir.join("t.png").to_string_lossy(), "128"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(thumbnail_cli(&args), Some(0));
        let out = std::fs::read(dir.join("t.png")).unwrap();
        let reader = png::Decoder::new(std::io::Cursor::new(out)).read_info().unwrap();
        assert_eq!(reader.info().width, 128);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
