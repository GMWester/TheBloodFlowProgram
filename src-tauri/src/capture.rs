//! Screenshots and screen recordings for modules (SDK `BloodFlow.screen`).
//!
//! | platform | screenshot                          | recording                                   |
//! |----------|-------------------------------------|---------------------------------------------|
//! | Windows  | GDI copy of all screens             | web view getDisplayMedia (in the module)    |
//! | macOS    | `screencapture -x`                  | `screencapture -v` (stopped through stdin)  |
//! | Linux    | X11 GetImage, or the screenshot     | web view getDisplayMedia (portal), else     |
//! |          | portal on Wayland, or common tools  | `ffmpeg -f x11grab` when ffmpeg is present  |
//! | Android  | MediaProjection (asks every time)   | MediaProjection + MediaRecorder (MP4)       |
//! | iOS      | not available (system Control Centre recorder) | in-module canvas recording only |
//!
//! Captures are saved in `<data>/captures/` and handed to the module as documents
//! (token + URL), which it can keep, show or save elsewhere.

use crate::{docs, AppState};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Default)]
pub struct CaptureState {
    recording: Mutex<Option<Recording>>,
}

struct Recording {
    path: PathBuf,
    #[allow(dead_code)]
    child: Option<std::process::Child>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    screenshot: bool,
    /// The module should try getDisplayMedia + its own recorder first.
    record_webview: bool,
    /// The app can record the screen itself (screen_record_start/stop).
    record_native: bool,
    audio: bool,
    note: String,
}

fn captures_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    let dir = app.state::<AppState>().paths.root.join("captures");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn stamp() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    // YYYY-MM-DD HH.MM.SS (UTC) without extra crates.
    let days = secs / 86_400;
    let (h, m, s) = ((secs / 3600) % 24, (secs / 60) % 60, secs % 60);
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if mo <= 2 { y + 1 } else { y };
    format!("{y:04}-{mo:02}-{d:02} {h:02}.{m:02}.{s:02}")
}

fn which(cmd: &str) -> bool {
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| d.join(cmd).is_file()))
        .unwrap_or(false)
}

#[tauri::command]
pub fn screen_capabilities() -> Capabilities {
    #[cfg(windows)]
    return Capabilities { screenshot: true, record_webview: true, record_native: false, audio: true, note: String::new() };
    #[cfg(target_os = "macos")]
    return Capabilities {
        screenshot: true,
        record_webview: false,
        record_native: true,
        audio: true,
        note: "macOS asks once to allow screen recording for BloodFlow (System Settings › Privacy & Security › Screen Recording).".into(),
    };
    #[cfg(target_os = "linux")]
    {
        let x11 = std::env::var_os("DISPLAY").is_some() && std::env::var_os("WAYLAND_DISPLAY").is_none();
        return Capabilities {
            screenshot: true,
            record_webview: true,
            record_native: x11 && which("ffmpeg"),
            audio: true,
            note: if x11 || which("ffmpeg") { String::new() } else { "Install ffmpeg for screen recording on X11 desktops.".into() },
        };
    }
    #[cfg(target_os = "android")]
    return Capabilities { screenshot: true, record_webview: false, record_native: true, audio: true, note: "Android asks for permission each time.".into() };
    #[cfg(target_os = "ios")]
    return Capabilities {
        screenshot: false,
        record_webview: false,
        record_native: false,
        audio: false,
        note: "On iPhone and iPad use the Screen Recording button in Control Centre.".into(),
    };
    #[allow(unreachable_code)]
    {
        let _ = which("x");
        Capabilities { screenshot: false, record_webview: false, record_native: false, audio: false, note: String::new() }
    }
}

/// Take a screenshot of the whole screen; returns it as a document (PNG).
#[tauri::command]
pub async fn screen_screenshot<R: Runtime>(app: AppHandle<R>) -> Result<docs::DocInfo, String> {
    let path = captures_dir(&app).join(format!("Screenshot {}.png", stamp()));
    let app2 = app.clone();
    let p2 = path.clone();
    tauri::async_runtime::spawn_blocking(move || platform::screenshot(&app2, &p2))
        .await
        .map_err(|e| e.to_string())??;
    #[cfg(target_os = "linux")]
    if !path.is_file() {
        platform::portal_screenshot(&path).await?;
    }
    if !path.is_file() {
        return Err("The screenshot was cancelled".into());
    }
    Ok(docs::insert_file(&app, path))
}

/// Start recording the screen with the app's own recorder (see screen_capabilities).
#[tauri::command]
pub async fn screen_record_start<R: Runtime>(app: AppHandle<R>, audio: bool) -> Result<(), String> {
    let state = app.state::<CaptureState>();
    if state.recording.lock().map(|r| r.is_some()).unwrap_or(false) {
        return Err("Already recording".into());
    }
    let dir = captures_dir(&app);
    let app2 = app.clone();
    let rec = tauri::async_runtime::spawn_blocking(move || platform::record_start(&app2, &dir, audio))
        .await
        .map_err(|e| e.to_string())??;
    if let Ok(mut slot) = state.recording.lock() {
        *slot = Some(rec);
    }
    Ok(())
}

#[tauri::command]
pub async fn screen_record_stop<R: Runtime>(app: AppHandle<R>) -> Result<docs::DocInfo, String> {
    let rec = app.state::<CaptureState>().recording.lock().ok().and_then(|mut r| r.take()).ok_or("Not recording")?;
    let app2 = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || platform::record_stop(&app2, rec))
        .await
        .map_err(|e| e.to_string())??;
    if !path.is_file() || std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) == 0 {
        return Err("The recording is empty. Check that BloodFlow may record the screen.".into());
    }
    Ok(docs::insert_file(&app, path))
}

#[tauri::command]
pub fn screen_recording(app: AppHandle<impl Runtime>) -> bool {
    app.state::<CaptureState>().recording.lock().map(|r| r.is_some()).unwrap_or(false)
}

#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
fn rgba_png(width: u32, height: u32, data: Vec<u8>, path: &std::path::Path) -> Result<(), String> {
    let png = crate::icons::encode_png(&crate::icons::Rgba { width, height, data })?;
    std::fs::write(path, png).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------------- Windows
#[cfg(windows)]
mod platform {
    use super::*;
    use windows_sys::Win32::Graphics::Gdi::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    pub fn screenshot<R: Runtime>(_app: &AppHandle<R>, path: &std::path::Path) -> Result<(), String> {
        unsafe {
            let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if w <= 0 || h <= 0 {
                return Err("No screen found".into());
            }
            let screen = GetDC(std::ptr::null_mut());
            let mem = CreateCompatibleDC(screen);
            let bmp = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bmp as _);
            let ok = BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT) != 0;
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = w;
            info.bmiHeader.biHeight = -h; // top-down rows
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
            let lines = GetDIBits(mem, bmp, 0, h as u32, buf.as_mut_ptr() as _, &mut info, DIB_RGB_COLORS);
            SelectObject(mem, old);
            DeleteObject(bmp as _);
            DeleteDC(mem);
            ReleaseDC(std::ptr::null_mut(), screen);
            if !ok || lines == 0 {
                return Err("Windows did not allow the screenshot".into());
            }
            for px in buf.chunks_exact_mut(4) {
                px.swap(0, 2);
                px[3] = 255;
            }
            rgba_png(w as u32, h as u32, buf, path)
        }
    }

    pub fn record_start<R: Runtime>(_app: &AppHandle<R>, _dir: &std::path::Path, _audio: bool) -> Result<Recording, String> {
        Err("Recording on Windows runs inside the module".into())
    }

    pub fn record_stop<R: Runtime>(_app: &AppHandle<R>, rec: Recording) -> Result<PathBuf, String> {
        Ok(rec.path)
    }
}

// ------------------------------------------------------------------------- macOS
#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn screenshot<R: Runtime>(_app: &AppHandle<R>, path: &std::path::Path) -> Result<(), String> {
        let status = Command::new("/usr/sbin/screencapture")
            .args(["-x", "-C", "-m", "-t", "png"])
            .arg(path)
            .status()
            .map_err(|e| format!("screencapture: {e}"))?;
        if !status.success() || !path.is_file() {
            return Err("macOS did not allow the screenshot. Allow BloodFlow under System Settings › Privacy & Security › Screen Recording.".into());
        }
        Ok(())
    }

    pub fn record_start<R: Runtime>(_app: &AppHandle<R>, dir: &std::path::Path, audio: bool) -> Result<Recording, String> {
        let path = dir.join(format!("Screen recording {}.mov", stamp()));
        let mut cmd = Command::new("/usr/sbin/screencapture");
        cmd.args(["-v", "-C", "-k", "-x"]);
        if audio {
            cmd.arg("-g");
        }
        let child = cmd
            .arg(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("screencapture: {e}"))?;
        Ok(Recording { path, child: Some(child) })
    }

    pub fn record_stop<R: Runtime>(_app: &AppHandle<R>, mut rec: Recording) -> Result<PathBuf, String> {
        if let Some(mut child) = rec.child.take() {
            // screencapture stops when any key is typed.
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b"q\n");
                let _ = stdin.flush();
            }
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    _ if std::time::Instant::now() > deadline => {
                        let _ = Command::new("/bin/kill").args(["-INT", &child.id().to_string()]).status();
                        let _ = child.wait();
                        break;
                    }
                    _ => std::thread::sleep(std::time::Duration::from_millis(100)),
                }
            }
        }
        Ok(rec.path)
    }
}

// ------------------------------------------------------------------------- Linux
#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn x11_screenshot(path: &std::path::Path) -> Result<(), String> {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{ConnectionExt, ImageFormat};
        let (conn, screen_num) = x11rb::connect(None).map_err(|e| e.to_string())?;
        let screen = &conn.setup().roots[screen_num];
        let (w, h) = (screen.width_in_pixels, screen.height_in_pixels);
        let depth = screen.root_depth;
        let bpp = conn
            .setup()
            .pixmap_formats
            .iter()
            .find(|f| f.depth == depth)
            .map(|f| f.bits_per_pixel)
            .unwrap_or(32);
        if bpp != 32 {
            return Err(format!("Unsupported screen format ({bpp} bits)"));
        }
        let reply = conn
            .get_image(ImageFormat::Z_PIXMAP, screen.root, 0, 0, w, h, !0)
            .map_err(|e| e.to_string())?
            .reply()
            .map_err(|e| e.to_string())?;
        let little = conn.setup().image_byte_order == x11rb::protocol::xproto::ImageOrder::LSB_FIRST;
        let mut out = Vec::with_capacity(w as usize * h as usize * 4);
        for px in reply.data.chunks_exact(4) {
            if little {
                out.extend_from_slice(&[px[2], px[1], px[0], 255]);
            } else {
                out.extend_from_slice(&[px[1], px[2], px[3], 255]);
            }
        }
        rgba_png(w as u32, h as u32, out, path)
    }

    fn tool_screenshot(path: &std::path::Path) -> Result<(), String> {
        let p = path.to_string_lossy().to_string();
        let tries: Vec<(&str, Vec<&str>)> = vec![
            ("gnome-screenshot", vec!["-f", &p]),
            ("spectacle", vec!["-b", "-n", "-f", "-o", &p]),
            ("grim", vec![&p]),
            ("scrot", vec!["-o", &p]),
            ("import", vec!["-window", "root", &p]),
        ];
        for (cmd, args) in tries {
            if which(cmd) && Command::new(cmd).args(&args).status().map(|s| s.success()).unwrap_or(false) && path.is_file() {
                return Ok(());
            }
        }
        Err("No way to take a screenshot was found".into())
    }

    pub fn screenshot<R: Runtime>(_app: &AppHandle<R>, path: &std::path::Path) -> Result<(), String> {
        let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        if !wayland && std::env::var_os("DISPLAY").is_some() && x11_screenshot(path).is_ok() {
            return Ok(());
        }
        // Wayland (or X11 failed): the async portal is tried by the caller when no file
        // exists yet; tools are the last resort.
        if wayland {
            return Ok(());
        }
        tool_screenshot(path)
    }

    /// xdg-desktop-portal Screenshot (GNOME, KDE, wlroots ... on Wayland and X11).
    pub async fn portal_screenshot(path: &std::path::Path) -> Result<(), String> {
        use futures_util::StreamExt;
        use std::collections::HashMap;
        use zbus::zvariant::{OwnedValue, Value};
        let run = async {
            let conn = zbus::Connection::session().await.map_err(|e| e.to_string())?;
            let token = format!("bloodflow{}", &crate::docs::new_token()[..12]);
            let sender = conn
                .unique_name()
                .map(|n| n.as_str().trim_start_matches(':').replace('.', "_"))
                .ok_or("No D-Bus name")?;
            let request_path = format!("/org/freedesktop/portal/desktop/request/{sender}/{token}");
            let request = zbus::Proxy::new(&conn, "org.freedesktop.portal.Desktop", request_path.as_str(), "org.freedesktop.portal.Request")
                .await
                .map_err(|e| e.to_string())?;
            let mut responses = request.receive_signal("Response").await.map_err(|e| e.to_string())?;
            let portal = zbus::Proxy::new(&conn, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.Screenshot")
                .await
                .map_err(|e| e.to_string())?;
            let mut options: HashMap<&str, Value> = HashMap::new();
            options.insert("handle_token", Value::from(token.as_str()));
            options.insert("interactive", Value::from(false));
            let _: zbus::zvariant::OwnedObjectPath = portal.call("Screenshot", &("", options)).await.map_err(|e| e.to_string())?;
            let msg = responses.next().await.ok_or("No answer from the screenshot portal")?;
            let (code, results): (u32, HashMap<String, OwnedValue>) = msg.body().deserialize().map_err(|e| e.to_string())?;
            if code != 0 {
                return Err("The screenshot was cancelled".to_string());
            }
            let uri: String = results
                .get("uri")
                .and_then(|v| String::try_from(v.clone()).ok())
                .ok_or("The portal returned no picture")?;
            let src = tauri::Url::parse(&uri).ok().and_then(|u| u.to_file_path().ok()).ok_or("Invalid picture path")?;
            std::fs::copy(&src, path).map_err(|e| e.to_string())?;
            Ok::<(), String>(())
        };
        match tokio_timeout(run).await {
            Ok(r) => r.or_else(|e| tool_screenshot(path).map_err(|_| e)),
            Err(_) => tool_screenshot(path),
        }
    }

    async fn tokio_timeout<F: std::future::Future>(f: F) -> Result<F::Output, ()> {
        tokio::time::timeout(std::time::Duration::from_secs(60), f).await.map_err(|_| ())
    }

    pub fn record_start<R: Runtime>(_app: &AppHandle<R>, dir: &std::path::Path, audio: bool) -> Result<Recording, String> {
        if !which("ffmpeg") {
            return Err("Screen recording needs ffmpeg on this system".into());
        }
        let display = std::env::var("DISPLAY").map_err(|_| "Recording needs an X11 desktop")?;
        let encoders = Command::new("ffmpeg").args(["-hide_banner", "-encoders"]).output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
        let (codec, ext): (Vec<&str>, &str) = if encoders.contains("libx264") {
            (vec!["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p"], "mp4")
        } else if encoders.contains("libvpx") {
            (vec!["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "6M"], "webm")
        } else {
            (vec!["-c:v", "mpeg4", "-q:v", "3"], "mp4")
        };
        let path = dir.join(format!("Screen recording {}.{ext}", stamp()));
        let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into()];
        args.extend(["-f", "x11grab", "-framerate", "30", "-i", &display].iter().map(|s| s.to_string()));
        if audio {
            args.extend(["-f", "pulse", "-i", "default"].iter().map(|s| s.to_string()));
        }
        args.extend(codec.iter().map(|s| s.to_string()));
        if audio {
            args.extend(if ext == "webm" { ["-c:a", "libopus"] } else { ["-c:a", "aac"] }.iter().map(|s| s.to_string()));
        }
        args.push(path.to_string_lossy().to_string());
        let child = Command::new("ffmpeg")
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("ffmpeg: {e}"))?;
        Ok(Recording { path, child: Some(child) })
    }

    pub fn record_stop<R: Runtime>(_app: &AppHandle<R>, mut rec: Recording) -> Result<PathBuf, String> {
        if let Some(mut child) = rec.child.take() {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b"q");
                let _ = stdin.flush();
            }
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
            while std::time::Instant::now() < deadline {
                if let Ok(Some(_)) = child.try_wait() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
        Ok(rec.path)
    }
}

// ------------------------------------------------------------------------- Android
#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use tauri_plugin_bloodflow_native::NativeExt;

    pub fn screenshot<R: Runtime>(app: &AppHandle<R>, path: &std::path::Path) -> Result<(), String> {
        app.native().call("screenshot", serde_json::json!({ "path": path.to_string_lossy() })).map(|_| ())
    }

    pub fn record_start<R: Runtime>(app: &AppHandle<R>, dir: &std::path::Path, audio: bool) -> Result<Recording, String> {
        let path = dir.join(format!("Screen recording {}.mp4", stamp()));
        app.native().call("recordStart", serde_json::json!({ "path": path.to_string_lossy(), "audio": audio }))?;
        Ok(Recording { path, child: None })
    }

    pub fn record_stop<R: Runtime>(app: &AppHandle<R>, rec: Recording) -> Result<PathBuf, String> {
        app.native().call("recordStop", serde_json::json!({}))?;
        Ok(rec.path)
    }
}

// ------------------------------------------------------------------------- iOS
#[cfg(target_os = "ios")]
mod platform {
    use super::*;

    pub fn screenshot<R: Runtime>(_app: &AppHandle<R>, _path: &std::path::Path) -> Result<(), String> {
        Err("Screenshots are taken with the buttons on iPhone and iPad".into())
    }

    pub fn record_start<R: Runtime>(_app: &AppHandle<R>, _dir: &std::path::Path, _audio: bool) -> Result<Recording, String> {
        Err("Use the Screen Recording button in Control Centre".into())
    }

    pub fn record_stop<R: Runtime>(_app: &AppHandle<R>, rec: Recording) -> Result<PathBuf, String> {
        Ok(rec.path)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn stamp_format() {
        let s = super::stamp();
        assert_eq!(s.len(), 19);
        assert!(s.starts_with("20"));
    }
}
