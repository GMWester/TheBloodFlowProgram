//! App icon style chosen by the user: dark, light, OLED black or see-through.
//!
//! * Android: switches the launcher icon (one enabled activity-alias per style).
//! * Windows / Linux: the window and taskbar icon of the running app.
//! * macOS: the Dock icon of the running app.
//! * iOS: not supported (alternate icons need extra Xcode project setup).
//!
//! The installed shortcut/Start-menu/Finder icon of desktop builds cannot change at runtime.

use crate::icons;
use serde::Serialize;
use tauri::{AppHandle, Runtime};

pub const STYLES: [&str; 4] = ["dark", "light", "oled", "clear"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconSupport {
    pub supported: bool,
    /// "launcher" (Android home screen), "window" (taskbar/window), "dock" (macOS) or "none"
    pub kind: &'static str,
    pub transparent: bool,
}

fn background(style: &str) -> Option<[u8; 4]> {
    match style {
        "light" => Some([0xF2, 0xF2, 0xF3, 0xFF]),
        "oled" => Some([0x00, 0x00, 0x00, 0xFF]),
        "clear" => None,
        _ => Some([0x26, 0x26, 0x26, 0xFF]),
    }
}

/// The logo on a rounded square of the style's colour (or on nothing for "clear").
pub fn render(style: &str, size: u32) -> Result<icons::Rgba, String> {
    use resvg::tiny_skia::{FillRule, Paint, PathBuilder, Pixmap, Transform};
    let Some([r, g, b, a]) = background(style) else {
        return icons::render_svg(icons::APP_LOGO_SVG, size, 0.02, None);
    };
    let s = size as f32;
    let (inset, radius) = (s * 0.04, s * 0.22);
    let (x0, y0, x1, y1) = (inset, inset, s - inset, s - inset);
    let mut pb = PathBuilder::new();
    pb.move_to(x0 + radius, y0);
    pb.line_to(x1 - radius, y0);
    pb.quad_to(x1, y0, x1, y0 + radius);
    pb.line_to(x1, y1 - radius);
    pb.quad_to(x1, y1, x1 - radius, y1);
    pb.line_to(x0 + radius, y1);
    pb.quad_to(x0, y1, x0, y1 - radius);
    pb.line_to(x0, y0 + radius);
    pb.quad_to(x0, y0, x0 + radius, y0);
    pb.close();
    let path = pb.finish().ok_or("icon shape")?;
    let mut base = Pixmap::new(size, size).ok_or("icon size")?;
    let mut paint = Paint::default();
    paint.set_color_rgba8(r, g, b, a);
    paint.anti_alias = true;
    base.fill_path(&path, &paint, FillRule::Winding, Transform::identity(), None);
    // Logo on top (straight RGBA -> composite over the background).
    let logo = icons::render_svg(icons::APP_LOGO_SVG, size, 0.15, None)?;
    let mut data = Vec::with_capacity((size * size * 4) as usize);
    for (i, px) in base.pixels().iter().enumerate() {
        let bgc = px.demultiply();
        let l = &logo.data[i * 4..i * 4 + 4];
        let la = l[3] as f32 / 255.0;
        let ba = bgc.alpha() as f32 / 255.0;
        let oa = la + ba * (1.0 - la);
        let mix = |lc: u8, bc: u8| -> u8 {
            if oa <= 0.0 { 0 } else { ((lc as f32 * la + bc as f32 * ba * (1.0 - la)) / oa).round() as u8 }
        };
        data.extend_from_slice(&[mix(l[0], bgc.red()), mix(l[1], bgc.green()), mix(l[2], bgc.blue()), (oa * 255.0).round() as u8]);
    }
    Ok(icons::Rgba { width: size, height: size, data })
}

/// The style saved in settings.json (`appIcon`), default "dark".
pub fn saved_style(paths: &crate::paths::AppPaths) -> String {
    std::fs::read(paths.settings_file())
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.get("appIcon").and_then(|s| s.as_str()).map(String::from))
        .filter(|s| STYLES.contains(&s.as_str()))
        .unwrap_or_else(|| "dark".into())
}

/// Apply the style to one desktop window (used for new windows).
#[cfg(desktop)]
pub fn apply_to_window<R: Runtime>(window: &tauri::WebviewWindow<R>, style: &str) {
    if let Ok(img) = render(style, 256) {
        let _ = window.set_icon(tauri::image::Image::new_owned(img.data, img.width, img.height));
    }
}

pub fn apply<R: Runtime>(app: &AppHandle<R>, style: &str) -> Result<(), String> {
    if !STYLES.contains(&style) {
        return Err("Unknown icon style".into());
    }
    #[cfg(desktop)]
    {
        use tauri::Manager;
        for (_, w) in app.webview_windows() {
            apply_to_window(&w, style);
        }
        #[cfg(target_os = "macos")]
        {
            let png = icons::encode_png(&render(style, 512)?)?;
            let _ = app.run_on_main_thread(move || {
                use objc2::{AllocAnyThread, MainThreadMarker};
                use objc2_app_kit::{NSApplication, NSImage};
                use objc2_foundation::NSData;
                if let Some(mtm) = MainThreadMarker::new() {
                    let data = NSData::with_bytes(&png);
                    if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
                        let ns_app = NSApplication::sharedApplication(mtm);
                        unsafe { ns_app.setApplicationIconImage(Some(&image)) };
                    }
                }
            });
        }
    }
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_bloodflow_native::NativeExt;
        app.native().set_app_icon(style)?;
    }
    #[cfg(target_os = "ios")]
    let _ = app;
    Ok(())
}

#[tauri::command]
pub fn app_icon_support() -> IconSupport {
    if cfg!(target_os = "android") {
        IconSupport { supported: true, kind: "launcher", transparent: true }
    } else if cfg!(target_os = "macos") {
        IconSupport { supported: true, kind: "dock", transparent: true }
    } else if cfg!(target_os = "ios") {
        IconSupport { supported: false, kind: "none", transparent: false }
    } else {
        IconSupport { supported: true, kind: "window", transparent: true }
    }
}

#[tauri::command]
pub fn app_icon_set<R: Runtime>(app: AppHandle<R>, style: String) -> Result<(), String> {
    apply(&app, &style)
}

#[cfg(test)]
mod tests {
    #[test]
    fn renders_all_styles() {
        for s in super::STYLES {
            let img = super::render(s, 64).unwrap();
            assert_eq!(img.data.len(), 64 * 64 * 4);
            let corner_alpha = img.data[3];
            assert_eq!(corner_alpha, 0, "{s}: corners stay transparent");
            let centre = ((32 * 64 + 32) * 4 + 3) as usize;
            assert!(img.data[centre] > 0, "{s}: centre is drawn");
        }
    }
}
