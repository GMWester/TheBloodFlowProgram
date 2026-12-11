//! File types BloodFlow knows: extension -> MIME type, and the groups used for
//! "open with" registration and file pickers (images, videos, audio, 3D models).

/// Images (anything a module may be able to show or convert).
pub const IMAGE_EXTS: &[&str] = &[
    "png", "apng", "jpg", "jpeg", "jpe", "jfif", "gif", "webp", "bmp", "dib", "ico", "cur", "svg", "svgz", "avif",
    "heic", "heif", "hif", "jxl", "jxr", "wdp", "hdp", "tif", "tiff", "tga", "icb", "vda", "vst", "psd", "qoi", "dds",
    "exr", "hdr", "pbm", "pgm", "ppm", "pnm", "pam", "pfm", "pcx", "xbm", "xpm", "jp2", "j2k", "jpf", "jpx", "sgi",
    "rgb", "ras", "dng", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "orf", "rw2", "raf", "srw", "pef",
    "erf", "3fr", "kdc", "mrw", "x3f", "iiq", "raw",
];
/// Videos.
pub const VIDEO_EXTS: &[&str] = &[
    "mp4", "m4v", "mov", "qt", "webm", "mkv", "avi", "wmv", "asf", "flv", "f4v", "ogv", "mpg", "mpeg", "mpe", "m1v",
    "m2v", "ts", "m2ts", "mts", "3gp", "3g2", "vob", "mxf", "divx", "rm", "rmvb", "dv", "y4m", "ivf", "h264", "h265",
    "hevc", "av1", "mjpeg", "mjpg", "nut", "bik", "smk", "wtv", "gxf",
];
/// Audio.
pub const AUDIO_EXTS: &[&str] = &[
    "mp3", "wav", "wave", "ogg", "oga", "opus", "flac", "aac", "m4a", "m4b", "wma", "aif", "aiff", "aifc", "mid",
    "midi", "amr", "ac3", "eac3", "ape", "wv", "mka", "caf", "au", "snd", "spx", "dts", "tta", "ec3", "thd",
    "mlp", "weba", "dsf", "w64", "ra",
];
/// 3D models and scenes.
pub const MODEL_EXTS: &[&str] = &[
    "glb", "gltf", "vrm", "obj", "mtl", "stl", "ply", "fbx", "dae", "3ds", "3mf", "amf", "blend", "usdz", "usd",
    "usda", "usdc", "wrl", "vrml", "x3d", "off", "lwo", "md2", "pcd", "vtk", "vtp", "xyz", "vox", "kmz", "ifc",
    "step", "stp", "gcode", "bvh", "pmx", "pmd",
];

/// BloodFlow documents saved as "name.bgsi.png" (so phones' file managers and galleries show
/// their picture) count as BloodFlow documents.
pub const PNG_WRAPPED: &[&str] = &["bgsi", "bgmm", "bmproj"];

pub fn ext_of(name: &str) -> String {
    let n = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let lower = n.to_ascii_lowercase();
    if let Some(stem) = lower.strip_suffix(".png") {
        if let Some((s, inner)) = stem.rsplit_once('.') {
            if !s.is_empty() && PNG_WRAPPED.contains(&inner) {
                return inner.to_string();
            }
        }
    }
    match n.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => ext.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// MIME type for a file name (by extension).
pub fn for_name(name: &str) -> &'static str {
    for_ext(&ext_of(name))
}

pub fn for_ext(ext: &str) -> &'static str {
    match ext {
        // web files (module content)
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "wasm" => "application/wasm",
        "txt" | "md" | "log" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" | "tgz" => "application/gzip",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        // BloodFlow module documents (PNG files with the document inside)
        "bgsi" => "image/x-bgsi",
        "bgmm" => "model/x-bgmm",
        "bmproj" => "application/x-bloodmedia",
        // images
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" | "jpe" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" | "dib" => "image/bmp",
        "ico" | "cur" => "image/x-icon",
        "svg" | "svgz" => "image/svg+xml",
        "avif" => "image/avif",
        "heic" | "hif" => "image/heic",
        "heif" => "image/heif",
        "jxl" => "image/jxl",
        "jxr" | "wdp" | "hdp" => "image/jxr",
        "tif" | "tiff" => "image/tiff",
        "tga" | "icb" | "vda" | "vst" => "image/x-tga",
        "psd" => "image/vnd.adobe.photoshop",
        "qoi" => "image/qoi",
        "dds" => "image/vnd-ms.dds",
        "exr" => "image/x-exr",
        "hdr" => "image/vnd.radiance",
        "pbm" => "image/x-portable-bitmap",
        "pgm" => "image/x-portable-graymap",
        "ppm" => "image/x-portable-pixmap",
        "pnm" | "pam" | "pfm" => "image/x-portable-anymap",
        "pcx" => "image/x-pcx",
        "xbm" => "image/x-xbitmap",
        "xpm" => "image/x-xpixmap",
        "jp2" | "j2k" | "jpf" | "jpx" => "image/jp2",
        "sgi" | "rgb" => "image/x-sgi",
        "ras" => "image/x-cmu-raster",
        "dng" => "image/x-adobe-dng",
        "cr2" | "cr3" | "crw" => "image/x-canon-cr2",
        "nef" | "nrw" => "image/x-nikon-nef",
        "arw" | "srf" | "sr2" => "image/x-sony-arw",
        "orf" => "image/x-olympus-orf",
        "rw2" => "image/x-panasonic-rw2",
        "raf" => "image/x-fuji-raf",
        "srw" => "image/x-samsung-srw",
        "pef" => "image/x-pentax-pef",
        "erf" | "3fr" | "kdc" | "mrw" | "x3f" | "iiq" | "raw" => "image/x-dcraw",
        // video
        "mp4" | "m4v" => "video/mp4",
        "mov" | "qt" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" | "divx" => "video/x-msvideo",
        "wmv" | "asf" => "video/x-ms-wmv",
        "flv" | "f4v" => "video/x-flv",
        "ogv" => "video/ogg",
        "mpg" | "mpeg" | "mpe" | "m1v" | "m2v" | "vob" => "video/mpeg",
        "ts" | "m2ts" | "mts" => "video/mp2t",
        "3gp" => "video/3gpp",
        "3g2" => "video/3gpp2",
        "mxf" => "application/mxf",
        "rm" | "rmvb" => "application/vnd.rn-realmedia",
        "dv" => "video/dv",
        "y4m" | "ivf" | "h264" | "h265" | "hevc" | "av1" | "mjpeg" | "mjpg" => "video/x-raw-stream",
        "nut" => "video/x-nut",
        "bik" => "video/vnd.radgamettools.bink",
        "smk" => "video/vnd.radgamettools.smacker",
        "wtv" => "video/x-ms-wtv",
        "gxf" => "application/gxf",
        // audio
        "mp3" => "audio/mpeg",
        "wav" | "wave" => "audio/wav",
        "ogg" | "oga" | "spx" => "audio/ogg",
        "opus" => "audio/opus",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "m4a" | "m4b" => "audio/mp4",
        "wma" => "audio/x-ms-wma",
        "aif" | "aiff" | "aifc" => "audio/aiff",
        "mid" | "midi" => "audio/midi",
        "amr" => "audio/amr",
        "ac3" | "eac3" | "ec3" => "audio/ac3",
        "thd" | "mlp" => "audio/vnd.dolby.mlp",
        "weba" => "audio/webm",
        "dsf" => "audio/x-dsf",
        "w64" => "audio/x-w64",
        "ra" => "audio/vnd.rn-realaudio",
        "ape" => "audio/x-ape",
        "wv" => "audio/x-wavpack",
        "mka" => "audio/x-matroska",
        "caf" => "audio/x-caf",
        "au" | "snd" => "audio/basic",
        "dts" => "audio/vnd.dts",
        "tta" => "audio/x-tta",
        // 3D
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "vrm" => "model/vrm",
        "obj" => "model/obj",
        "mtl" => "model/mtl",
        "stl" => "model/stl",
        "ply" => "model/ply",
        "fbx" => "model/fbx",
        "dae" => "model/vnd.collada+xml",
        "3ds" => "model/x-3ds",
        "3mf" => "model/3mf",
        "amf" => "model/amf",
        "blend" => "application/x-blender",
        "usdz" => "model/vnd.usdz+zip",
        "usd" | "usda" | "usdc" => "model/vnd.usd",
        "wrl" | "vrml" => "model/vrml",
        "x3d" => "model/x3d+xml",
        "off" => "model/x-off",
        "lwo" => "model/x-lwo",
        "md2" => "model/x-md2",
        "pcd" => "model/x-pcd",
        "vtk" | "vtp" => "model/x-vtk",
        "xyz" => "model/x-xyz",
        "vox" => "model/x-vox",
        "kmz" => "application/vnd.google-earth.kmz",
        "ifc" => "model/x-ifc",
        "step" | "stp" => "model/step",
        "gcode" => "text/x-gcode",
        "bvh" => "model/x-bvh",
        "pmx" | "pmd" => "model/x-mmd",
        _ => "application/octet-stream",
    }
}

/// Extensions for an accept entry: "png", ".png", "image/*", "image/png", "*/*".
pub fn accept_extensions(accept: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |e: &str| {
        let e = e.trim_start_matches('.').to_ascii_lowercase();
        if !e.is_empty() && !out.contains(&e) {
            out.push(e);
        }
    };
    for a in accept {
        let a = a.trim().to_ascii_lowercase();
        if a.is_empty() || a == "*" || a == "*/*" {
            return Vec::new(); // anything
        }
        if let Some(group) = a.strip_suffix("/*") {
            let list = match group {
                "image" => IMAGE_EXTS,
                "video" => VIDEO_EXTS,
                "audio" => AUDIO_EXTS,
                "model" => MODEL_EXTS,
                _ => &[],
            };
            list.iter().for_each(|e| push(e));
        } else if a.contains('/') {
            let all = IMAGE_EXTS.iter().chain(VIDEO_EXTS).chain(AUDIO_EXTS).chain(MODEL_EXTS);
            for e in all.chain(["bgsi", "bgmm", "bmproj"].iter()) {
                if for_ext(e) == a {
                    push(e);
                }
            }
        } else {
            push(&a);
        }
    }
    out
}

/// Media kind of a file name: "image", "video", "audio", "model" or "".
pub fn kind_of(name: &str) -> &'static str {
    let e = ext_of(name);
    let e = e.as_str();
    if IMAGE_EXTS.contains(&e) || e == "bgsi" {
        "image"
    } else if VIDEO_EXTS.contains(&e) {
        "video"
    } else if AUDIO_EXTS.contains(&e) {
        "audio"
    } else if MODEL_EXTS.contains(&e) || e == "bgmm" {
        "model"
    } else {
        ""
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn png_wrapped_documents() {
        assert_eq!(super::ext_of("Photo 1.bgsi.png"), "bgsi");
        assert_eq!(super::ext_of("dir/Model.BGMM.PNG"), "bgmm");
        assert_eq!(super::ext_of("x.png"), "png");
        assert_eq!(super::ext_of(".bgsi.png"), "png");
        assert_eq!(super::kind_of("a.bgsi.png"), "image");
    }

    use super::*;

    #[test]
    fn lookups() {
        assert_eq!(for_name("a/b/Photo.JPG"), "image/jpeg");
        assert_eq!(for_name("drawing.bgsi"), "image/x-bgsi");
        assert_eq!(ext_of(".bashrc"), "");
        assert_eq!(kind_of("clip.MKV"), "video");
        let e = accept_extensions(&["image/*".into(), ".bgsi".into()]);
        assert!(e.contains(&"png".to_string()) && e.contains(&"bgsi".to_string()));
        assert!(accept_extensions(&["*/*".into()]).is_empty());
        assert_eq!(accept_extensions(&["model/gltf-binary".into()]), vec!["glb".to_string()]);
        // 1.2.4: videos and sound the gallery's own players read
        for v in ["rmvb", "mxf", "nut", "bik", "wtv", "ts", "vob"] {
            assert_eq!(kind_of(&format!("clip.{v}")), "video", "{v}");
        }
        for a in ["ec3", "thd", "mlp", "weba", "dsf", "w64", "ra"] {
            assert_eq!(kind_of(&format!("sound.{a}")), "audio", "{a}");
            assert_ne!(for_ext(a), "application/octet-stream", "{a}");
        }
        assert!(accept_extensions(&["audio/*".into()]).contains(&"thd".to_string()));
    }
}
