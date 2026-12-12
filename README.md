# BloodImageryConvert

A BloodFlow module that converts pictures between formats, one or many at once, on every
platform BloodFlow runs on.

## What it reads
PNG, JPEG, GIF (first frame), WebP, BMP, ICO, SVG, AVIF, TIFF (also JPEG-compressed), TGA, PSD,
QOI, OpenEXR and Radiance HDR (tone-mapped), PCX, PNM/PAM, **JPEG XL**, **JPEG XR** (.jxr, .wdp,
.hdp) and BloodGraphics drawings (**.bgsi**, drawn at any size: they stay sharp). HEIC, camera RAW
and other formats the web view cannot read are decoded by the operating system (BloodFlow 1.2.0+).

## What it writes
- **JPEG XL** (.jxl): lossless (every pixel kept, usually the smallest lossless files) or lossy
  (quality 1–100; 90 is visually lossless). Effort 1–9 trades speed for size.
- **JPEG XR** (.jxr): lossless or lossy, with transparency.
- **PNG** (lossless), **WebP** (lossless or lossy, where the device can write it), **JPEG**.
- **BloodGraphics drawing (.bgsi)**: vector shapes. *Smooth* (the default): triangles whose
  corners carry the pixels' colours and blend between them, so zooming in never shows a pixel;
  lossless is identical to the picture at 1:1, lossy *fine* or *smaller file* merges even areas.
  *Flat colours*: exact pixel squares (lossless) or simpler shapes with 256, 64 or 16 colours.

Transparency is kept (or filled with a background colour you choose), pictures can be scaled, and
every result is read back and checked: lossless results are confirmed pixel for pixel, lossy ones
show their quality (PSNR). Save each picture, or all of them in one .zip file.

The JPEG XL and JPEG XR encoders are the reference libraries (libjxl, jxrlib) compiled to
WebAssembly; they run in a background worker, so BloodImageryConvert keeps answering while big pictures
are converted. Sources and build scripts: `wasm/`.

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
