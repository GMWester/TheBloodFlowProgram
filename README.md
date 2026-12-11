# BleedingGallery

A BloodFlow module: one gallery for photos, videos, music, 3D models and drawings, and the
viewer BloodFlow uses for them by default.

## Where it looks
- **Phones (Android)**: the photo, video and music library (Android asks once). With
  "All files" access (the gallery offers it, BloodFlow 1.2.2+) also drawings, 3D models and
  video projects in every folder; folders can be added too.
- **Computers**: Pictures, Videos, Music, Desktop, Downloads and Documents, including
  sub-folders.
- **Folders you add** (Add folder). With BloodFlow 1.2.1 or newer they are remembered after a
  restart; remove one with the × next to it.
- **Opened files**: files opened with BloodFlow (double-click, Open with, Share) or with
  Open files.

Everything appears in one grid, newest first and grouped by month, or sorted by name or size.
Filter by Photos, Videos, Music, 3D or Drawings, search by name, and change the picture size.
Thumbnails are made once and kept with the module, so the next start is instant.

## What it opens
- **Pictures**: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG, plus its own readers for TIFF,
  TGA, Photoshop PSD (the flattened picture), OpenEXR and Radiance HDR (tone-mapped), QOI,
  PCX and PBM/PGM/PPM/PAM/PFM. Formats the system knows, such as HEIC, JPEG XR, camera RAW and
  JPEG-compressed TIFF, are decoded by the system (BloodFlow 1.2.1+ for files in folders).
  Zoom with the wheel, pinch or + and -, drag to move, double-click for actual pixels, turn,
  and see the details: size, date, camera, lens, exposure and place from the photo's EXIF.
- **Videos and music**: whatever the system's player supports (MP4, WebM, MOV, MKV, MP3, AAC,
  FLAC, Ogg, Opus, WAV, ...). Videos: speed, repeat and save the current frame as a picture.
  Music: a waveform to see and click through. On Linux, playing straight from folders needs
  BloodFlow 1.2.1 (older versions load the file into memory first, up to 1.5 GB), and the
  codecs come from GStreamer (install gstreamer1.0-libav for H.264 and AAC).
- **3D models**: glTF/GLB, VRM, OBJ (with its MTL), STL, PLY, FBX, Collada (DAE), 3DS, 3MF,
  AMF, USDZ/USD, LightWave, VTK, XYZ, PCD, KMZ, MD2, MagicaVoxel and BVH motion, Blender
  `.blend` files (2.5 to 5.x, also compressed ones) and BloodFlow `.bgmm` models. Turn them
  around, floor grid, wireframe, play their animations, move their shape keys, and save them
  as glTF, GLB, OBJ, STL, PLY or USDZ (animations and shape keys kept in glTF).
- **Drawings**: BloodGraphics `.bgsi` files as vectors (sharp at every zoom and identical to the
  original picture at 1:1 for converted pictures), with their layers and shape keys; 2D
  `.bgmm` models with their expressions. Also when saved as `name.bgsi.png` (phones) or when
  only `.png` is left of the name. Big converted photos (millions of shapes) open in a
  background worker and stay smooth to zoom and pan: their own pixels show at once, and the
  vector detail sharpens tile by tile when zoomed in. Their thumbnails are drawn in the worker
  too.
- **Video projects**: BloodMedia `.bmproj` files show their picture; open them in BloodMedia.

BloodFlow opens files in BleedingGallery first. **Open in…** (the pen button) lists the other
installed modules that handle the file (BloodGraphics for pictures and drawings, BloodMedia for
videos, sound, 3D models and projects …) and hands it over.

**Repair**: BloodFlow 1.2.1 and older saved files on Android as a list of numbers. The gallery
still shows them and puts them right with **Repair the file**.

## Keys
← → next and previous, Home/End first and last, Space slideshow, I details, R turn,
0 fit, 1 actual pixels, + and - zoom, Esc back to the grid. On phones swipe sideways.

## Settings
Slideshow: seconds per picture.

## Permissions
`files` (your files, when you choose them) and `media` (the phone's photo, video and music
library, "All files" access when you allow it, and the standard folders).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main`
branch.
