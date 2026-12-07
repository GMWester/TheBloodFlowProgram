//! Renders module SVG icons to bitmaps for shortcuts (PNG, ICO, ICNS).

use crate::{modules::Manifest, paths::AppPaths};
use resvg::{tiny_skia, usvg};

pub const APP_LOGO_SVG: &[u8] = include_bytes!("../../src/assets/logo.svg");

pub struct Rgba {
    pub width: u32,
    pub height: u32,
    /// Straight (non-premultiplied) RGBA8.
    pub data: Vec<u8>,
}

/// The module's SVG icon, or the app logo when it is missing or not SVG.
pub fn module_svg(paths: &AppPaths, manifest: &Manifest) -> Vec<u8> {
    let dir = paths.module_dir(&manifest.id);
    if let Some(rel) = crate::modules::safe_relative(&manifest.icon) {
        if rel.extension().map(|e| e.eq_ignore_ascii_case("svg")).unwrap_or(false) {
            if let Ok(bytes) = std::fs::read(dir.join(rel)) {
                if usvg::Tree::from_data(&bytes, &usvg::Options::default()).is_ok() {
                    return bytes;
                }
            }
        }
    }
    APP_LOGO_SVG.to_vec()
}

/// Render an SVG into a square bitmap.
/// `inset` is the fraction of the size left empty on each side (0.17 keeps art inside
/// the Android adaptive-icon safe zone). `background` fills the whole square.
pub fn render_svg(svg: &[u8], size: u32, inset: f32, background: Option<[u8; 4]>) -> Result<Rgba, String> {
    let tree = usvg::Tree::from_data(svg, &usvg::Options::default()).map_err(|e| e.to_string())?;
    let mut pixmap = tiny_skia::Pixmap::new(size, size).ok_or("Invalid icon size")?;
    if let Some([r, g, b, a]) = background {
        pixmap.fill(tiny_skia::Color::from_rgba8(r, g, b, a));
    }
    let avail = size as f32 * (1.0 - 2.0 * inset);
    let ts = tree.size();
    let scale = (avail / ts.width()).min(avail / ts.height());
    let dx = (size as f32 - ts.width() * scale) / 2.0;
    let dy = (size as f32 - ts.height() * scale) / 2.0;
    let transform = tiny_skia::Transform::from_row(scale, 0.0, 0.0, scale, dx, dy);
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    let mut data = Vec::with_capacity((size * size * 4) as usize);
    for p in pixmap.pixels() {
        let c = p.demultiply();
        data.extend_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
    }
    Ok(Rgba { width: size, height: size, data })
}

pub fn encode_png(img: &Rgba) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, img.width, img.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&img.data).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// Remove cached renders of a module's icon (after update or removal).
pub fn clear_cache(paths: &AppPaths, id: &str) {
    for ext in ["png", "ico", "icns"] {
        let _ = std::fs::remove_file(paths.icon_cache().join(format!("{id}.{ext}")));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_app_logo() {
        let img = render_svg(APP_LOGO_SVG, 64, 0.0, None).unwrap();
        assert_eq!(img.data.len(), 64 * 64 * 4);
        assert!(img.data.chunks(4).any(|p| p[3] > 0));
        let png = encode_png(&img).unwrap();
        assert_eq!(&png[1..4], b"PNG");
    }
}
