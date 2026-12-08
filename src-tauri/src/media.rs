//! Media helpers for modules (SDK `BloodFlow.media`):
//!
//! - `media_query`: the device's photo, video and music library on Android (MediaStore). On
//!   desktops modules browse the user's Pictures/Videos folders instead (doc_known_folders).
//! - `media_thumbnail`: a small JPEG preview made by Android's media database.
//! - `image_decode_os`: decode a picture with the operating system's own codecs (HEIC,
//!   camera RAW, JPEG XR on Windows, JPEG 2000 on macOS ...) into a PNG document, for
//!   formats the web view cannot show.

use crate::docs::{self, DocInfo, DocStore};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    #[serde(flatten)]
    doc: DocInfo,
    width: u32,
    height: u32,
    duration: f64,
    folder: String,
    taken: u64,
}

/// Photos, videos and music on the device (Android), newest first. `extensions` adds other
/// files (BloodFlow documents, 3D models), which Android only shows with "All files" access.
#[tauri::command]
pub async fn media_query<R: Runtime>(
    app: AppHandle<R>,
    kinds: Vec<String>,
    offset: usize,
    limit: usize,
    extensions: Option<Vec<String>>,
) -> Result<Vec<MediaItem>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let app2 = app.clone();
        let exts = extensions.unwrap_or_default();
        let r = tauri::async_runtime::spawn_blocking(move || {
            app2.native().call(
                "mediaQuery",
                serde_json::json!({ "kinds": kinds, "offset": offset, "limit": limit.min(500), "extensions": exts }),
            )
        })
        .await
        .map_err(|e| e.to_string())??;
        let store = app.state::<DocStore>();
        let mut out = Vec::new();
        for it in r.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            let uri = it.get("uri").and_then(|v| v.as_str()).map(String::from);
            // No readable path: the file is copied from its uri when it is first opened.
            let path = it.get("path").and_then(|v| v.as_str()).map(PathBuf::from).unwrap_or_default();
            if path.as_os_str().is_empty() && uri.is_none() {
                continue;
            }
            let name = it.get("name").and_then(|v| v.as_str()).unwrap_or("file").to_string();
            let mut doc = store.insert(docs::DocEntry { path, name, folder: false, writable: false, uri });
            if doc.size == 0 {
                doc.size = it.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                doc.modified = it.get("modified").and_then(|v| v.as_u64()).unwrap_or(0);
            }
            out.push(MediaItem {
                doc,
                width: it.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                height: it.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                duration: it.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
                folder: it.get("folder").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                taken: it.get("taken").and_then(|v| v.as_u64()).unwrap_or(0),
            });
        }
        return Ok(out);
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, kinds, offset, limit, extensions);
        Err("unsupported".into())
    }
}

/// What the app may see of the device's files (Android):
/// { media: granted|partial|denied, audio, allFiles, allFilesPossible }. Elsewhere null.
#[tauri::command]
pub async fn media_access<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let app2 = app.clone();
        return tauri::async_runtime::spawn_blocking(move || app2.native().call("mediaAccess", serde_json::json!({})))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[allow(unreachable_code)]
    {
        let _ = app;
        Ok(serde_json::Value::Null)
    }
}

/// Ask for access (Android): the library permissions, `all_files` opens Android's
/// "All files access" page, `settings` the app's settings page. Answers like media_access.
#[tauri::command]
pub async fn media_request_access<R: Runtime>(app: AppHandle<R>, all_files: bool, settings: bool) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let app2 = app.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            app2.native().call("mediaRequestAccess", serde_json::json!({ "allFiles": all_files, "settings": settings }))
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, all_files, settings);
        Ok(serde_json::Value::Null)
    }
}

/// Which app opens a kind of file now (Android): { state: bloodflow|other|ask, app, package }.
#[tauri::command]
pub async fn default_app<R: Runtime>(app: AppHandle<R>, mime: String) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let app2 = app.clone();
        return tauri::async_runtime::spawn_blocking(move || app2.native().call("defaultApp", serde_json::json!({ "mime": mime })))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, mime);
        Ok(serde_json::Value::Null)
    }
}

/// Open the system settings page of an app (Android), e.g. to clear its "open by default".
#[tauri::command]
pub async fn open_app_settings<R: Runtime>(app: AppHandle<R>, package: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let app2 = app.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            app2.native().call("openAppSettings", serde_json::json!({ "package": package.unwrap_or_default() }))
        })
        .await
        .map_err(|e| e.to_string())?
        .map(|_| ());
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, package);
        Err("Only on Android".into())
    }
}

/// JPEG preview of a library item as a data: URL (Android).
#[tauri::command]
pub async fn media_thumbnail<R: Runtime>(app: AppHandle<R>, token: String, size: u32) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        let entry = app.state::<DocStore>().get(&token).ok_or("Unknown item")?;
        let app2 = app.clone();
        let r = tauri::async_runtime::spawn_blocking(move || {
            app2.native().call(
                "mediaThumbnail",
                serde_json::json!({ "uri": entry.uri, "path": entry.path.to_string_lossy(), "size": size.clamp(64, 1024) }),
            )
        })
        .await
        .map_err(|e| e.to_string())??;
        return Ok(r.get("jpeg").and_then(|v| v.as_str()).map(|b| format!("data:image/jpeg;base64,{b}")));
    }
    #[allow(unreachable_code)]
    {
        let _ = (app, token, size);
        Ok(None)
    }
}

/// Whether image_decode_os can do anything on this platform.
#[tauri::command]
pub fn image_decode_os_supported() -> bool {
    cfg!(any(windows, target_os = "macos", target_os = "linux", target_os = "android"))
}

/// Decode a picture document with the system codecs; returns a new PNG document.
#[tauri::command]
pub async fn image_decode_os<R: Runtime>(app: AppHandle<R>, token: String) -> Result<DocInfo, String> {
    let entry = app.state::<DocStore>().get(&token).ok_or("This document is no longer open")?;
    let out_dir = app.state::<crate::AppState>().paths.cache.join("decoded");
    let _ = std::fs::create_dir_all(&out_dir);
    let stem = entry.name.rsplit_once('.').map(|(s, _)| s.to_string()).unwrap_or(entry.name.clone());
    let out = out_dir.join(format!("{}-{stem}.png", &docs::new_token()[..8]));
    let app2 = app.clone();
    let (src, dst) = (entry.path.clone(), out.clone());
    tauri::async_runtime::spawn_blocking(move || platform::decode(&app2, &src, &dst))
        .await
        .map_err(|e| e.to_string())??;
    Ok(docs::insert_file(&app, out))
}

#[cfg(windows)]
mod platform {
    use super::*;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::*;
    use windows::Win32::System::Com::*;

    pub fn decode<R: Runtime>(_app: &AppHandle<R>, src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let factory: IWICImagingFactory =
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
            let decoder = factory
                .CreateDecoderFromFilename(&HSTRING::from(src.as_os_str()), None, GENERIC_READ, WICDecodeMetadataCacheOnDemand)
                .map_err(|_| "Windows has no codec for this picture (try installing the HEIF or Raw Image Extension)".to_string())?;
            let frame = decoder.GetFrame(0).map_err(|e| e.to_string())?;
            let converter = factory.CreateFormatConverter().map_err(|e| e.to_string())?;
            converter
                .Initialize(&frame, &GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, None, 0.0, WICBitmapPaletteTypeCustom)
                .map_err(|e| e.to_string())?;
            let (mut w, mut h) = (0u32, 0u32);
            converter.GetSize(&mut w, &mut h).map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
            converter.CopyPixels(std::ptr::null(), w * 4, &mut buf).map_err(|e| e.to_string())?;
            let png = crate::icons::encode_png(&crate::icons::Rgba { width: w, height: h, data: buf })?;
            std::fs::write(dst, png).map_err(|e| e.to_string())
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use objc2::AllocAnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSData, NSDictionary};

    pub fn decode<R: Runtime>(_app: &AppHandle<R>, src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
        let bytes = std::fs::read(src).map_err(|e| e.to_string())?;
        let data = NSData::with_bytes(&bytes);
        let image = NSImage::initWithData(NSImage::alloc(), &data).ok_or("macOS cannot read this picture")?;
        let tiff = image.TIFFRepresentation().ok_or("macOS cannot read this picture")?;
        let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("macOS cannot read this picture")?;
        let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
            .ok_or("Could not convert the picture")?;
        std::fs::write(dst, png.to_vec()).map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;

    pub fn decode<R: Runtime>(_app: &AppHandle<R>, src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
        let pixbuf = gdk_pixbuf::Pixbuf::from_file(src).map_err(|e| format!("No installed image loader can read this picture ({e})"))?;
        pixbuf.savev(dst, "png", &[]).map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use tauri_plugin_bloodflow_native::NativeExt;

    pub fn decode<R: Runtime>(app: &AppHandle<R>, src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
        app.native()
            .call("decodeImage", serde_json::json!({ "path": src.to_string_lossy(), "out": dst.to_string_lossy() }))
            .map(|_| ())
    }
}

#[cfg(target_os = "ios")]
mod platform {
    use super::*;

    pub fn decode<R: Runtime>(_app: &AppHandle<R>, _src: &std::path::Path, _dst: &std::path::Path) -> Result<(), String> {
        Err("Pictures are shown by the system directly on iPhone and iPad".into())
    }
}

#[allow(dead_code)]
fn _unused(_: PathBuf) {}
