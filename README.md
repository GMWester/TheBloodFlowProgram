# BleedingGallery

A BloodFlow module: one gallery for photos, videos, music, 3D models and drawings, and the
viewer BloodFlow uses for them by default.

## Where it looks
- **Phones (Android)**: the photo, video and music library (Android asks once). With
  "All files" access (the gallery offers it, BloodFlow 1.2.2+) also drawings, 3D models and
  video projects in every folder; folders can be added too. With BloodFlow 1.2.3 the camera
  and recordings folders are looked through, and the whole phone storage, memory cards, USB
  drives and other apps' media (Android/media) are places in the list, read when you choose
  them. If a place cannot be read, the gallery says why and what to allow.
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
  PCX and PBM/PGM/PPM/PAM/PFM, also JPEG-compressed TIFF, JPEG XL and JPEG XR (its own decoders,
  so they open on every device). Formats the system knows, such as HEIC and camera RAW, are
  decoded by the system (BloodFlow 1.2.1+ for files in folders).
  Zoom with the wheel, pinch or + and -, drag to move, double-click for actual pixels, turn,
  and see the details: size, date, camera, lens, exposure and place from the photo's EXIF.
- **Videos and music**: whatever the system's player supports (MP4, WebM, MOV, MKV, MP3, AAC,
  FLAC, Ogg, Opus, WAV, ...), and videos it cannot play with BloodFlow's own player: H.264
  (also 10-bit), HEVC/H.265, VP8, VP9, MPEG-1/2/4 (DivX, Xvid), WMV, VC-1, H.263, FLV, Theora,
  Motion JPEG, Apple ProRes, Avid DNxHD/DNxHR, DV, RealVideo, VP6, Indeo, Cinepak, Sorenson,
  HuffYUV, FFV1, Ut Video, JPEG 2000, Bink, Smacker and, where the device decodes it, AV1, in
  MP4, MOV, 3GP, MKV, WebM, AVI, MPEG-TS (.ts, .m2ts, .mts), MPEG-PS (.mpg, .vob), WMV/ASF,
  FLV, Ogg, MXF, GXF, DV, RealMedia (.rm, .rmvb), NUT, IVF, Y4M, WTV and raw H.264/HEVC files,
  with any of the sounds below. Their grid pictures are made by the same decoder. It switches to its own
  player by itself when the system's cannot show the video, and **Player** in the video's
  options chooses either one (kept for each video), e.g. when the system plays the picture but
  not the sound. The pictures are decoded by the device's video decoder where the web view
  offers one (WebCodecs) and otherwise by the module (FFmpeg). Videos: speed, repeat, volume up
  to 500 % (with a warning above 200 %) and save the current frame as a picture. The arrows to
  the next and previous file and the player's bar fade out while the pointer rests and come
  back when it moves or the screen is touched.
  Music: a waveform to see and click through. Sound the system cannot play, such as Dolby
  Digital (AC-3), Dolby Digital Plus (E-AC-3), DTS, Dolby TrueHD, Monkey's Audio, WavPack and
  TTA (also inside MKA and MP4), RealAudio, DSD (.dsf), Wave64 and old Windows Media speech, is
  decoded by the module itself (FFmpeg) and plays with its own controls. On Linux, playing straight from folders needs BloodFlow 1.2.1 (older versions load
  the file into memory first, up to 1.5 GB), and the codecs come from GStreamer (install
  gstreamer1.0-libav for H.264 and AAC).
- **Everything inside a video**: under **Tracks** in the video's options choose the **sound
  track** (another language, the director's commentary …), the **picture** where a file has
  several, and **subtitles**: the file's own (SRT, ASS/SSA with their styles, places, fades,
  moves and the fonts that come inside the video, WebVTT, MP4 text, and the picture subtitles of
  Blu-ray, DVD and DVB), a subtitle file with the video's name in the same folder (.srt, .ass,
  .ssa, .vtt) or **Open a subtitle file…**, at the size you like. Forced or default subtitles
  come on by themselves; the choice is kept for each video. **Chapters** are listed to jump to,
  with the one playing marked, and the file's title, artist and other tags are shown. The system's
  player keeps playing the video while subtitles are read from the file a little ahead of it;
  another sound track than its own is played by BloodFlow's own player, from the same moment.
- **Blood Media Multi Files (.bmmf)**, BloodFlow's lossless format (made by BloodExtractor):
  videos with all their sound and subtitle tracks, fonts and chapters, and music, played by
  BloodFlow's own player.
- **Music with its words**: lyrics inside the file (a subtitle track in MKA, MP4 or .bmmf, or
  marked as lyrics) or an .lrc, .srt or .vtt file are shown under the title, the line being sung
  marked; tap a line to go there. Title and artist come from the file's tags.
- **A video with its sound in another file**: under **Sound** in the video's options choose a
  sound file from the same folder (files with the video's name come first, e.g. `film.ac3`
  next to `film.mp4`) or **Choose a file…**. The sound plays in step with the picture through
  pause, seeking and speed changes, while the video's own sound is silent; move it earlier or
  later in steps of 0.05 s if the file is out of step, and set its volume up to 500 % (the
  video's volume control works too). The choice is kept for each video.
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
  too. Smooth pictures (BloodGraphics 1.2) show their blended triangles when zoomed in: no
  pixel squares at any zoom. Drawings with zoom frames (BloodGraphics 1.3 infinite zoom) open,
  with what is drawn deeper in as the fine detail it is.
- **Video projects**: BloodMedia `.bmproj` files show their picture; open them in BloodMedia.

BloodFlow opens files in BleedingGallery first. **Open in…** (the pen button) lists the other
installed modules that handle the file (BloodGraphics for pictures and drawings, BloodMedia for
videos, sound, 3D models and projects …) and hands it over.

**Repair**: BloodFlow 1.2.1 and older saved files on Android as a list of numbers. The gallery
still shows them and puts them right with **Repair the file**.

## Keys
← → next and previous, Home/End first and last, Space slideshow, I details, P options
(on phones the options panel opens with its button), R turn, 0 fit, 1 actual pixels, + and -
zoom, Esc back to the grid. On phones swipe sideways.

## Settings
Slideshow: seconds per picture.

## Permissions
`files` (your files, when you choose them) and `media` (the phone's photo, video and music
library, "All files" access when you allow it, and the standard folders).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`; the sound decoder's sources are in `wasm/`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main`
branch.
