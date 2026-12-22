# BloodReEncoder

A BloodFlow module that converts pictures, animations, videos and sound between formats, and
repairs broken ones, one or many at once, on every platform BloodFlow runs on.

## Repair
Switch the panel on the right from **Convert** to **Repair**, add the files and press **Repair**.
Each file gets a quick look when it is added ("Looks damaged: …"), and after the repair a list of
what was fixed and what was lost. Every repaired file keeps its format, and everything that
survived stays exactly as it was: only pictures or sound that are damaged inside are re-encoded.
Every result is read back to the end before it is offered.

- **Videos that only some players play** (Windows Media Player does, VLC does not): MP4, MOV, M4A
  and 3GP files whose media data has a wrong size (which hides the table of contents), data that
  moved, junk before the start, start codes where lengths belong, a wrong length size or a missing
  codec description, switched-off tracks, zero time scales, broken edit lists, tables that do not
  agree, broken information boxes. The file is rebuilt cleanly with its pictures and sound copied
  untouched.
- **Videos hidden behind tiny pictures** (other players show a 1×1 picture): streaming sites put a
  small PNG, JPEG or GIF in front of every piece of a video so the pieces pass for pictures, and
  downloaders that join the pieces keep them. Every picture is taken out and the video kept
  exactly (transport streams packet by packet, fragmented MP4 box by box).
- **What comes out is what the file is, whatever its name**: a transport stream named .mp4 or .txt
  (as browser downloaders save streamed videos) comes out as a transport stream (.ts), a QuickTime
  movie as a QuickTime movie, an MP4 as an MP4 (the brand in the file says which), a Blu-ray or
  camcorder stream with its 192-byte packets as an .m2ts, a kind of file Repair has no rule for in
  its own format when FFmpeg can write it (else as Matroska, .mkv, said in the notes). The same
  broken file gives the same repaired file under any name; its own extension is kept only when it
  names that format (.jpeg, .m4b, .mka). Junk in front of a video or a picture is found by what
  follows it, never by the name (a picture only when it fills the rest of the file, and not inside
  icons: a file that holds a picture is not turned into that picture).
- **Cut-off downloads and recordings**: everything up to the cut is kept (MP4 with its table of
  contents first, MKV, WebM, TS, AVI, fragmented MP4 …). Recordings cut off before their table of
  contents was written need a working file from the same camera; the repair says so.
- **Broken structure** found by FFmpeg (MKV, WebM, AVI, MPEG-TS/PS, FLV, WMV, Ogg, FLAC, MP3 …),
  files that do not say how long they are (as browsers record them), AVI files without an index:
  rebuilt around their pictures and sound, nothing re-encoded.
- **Damage inside the pictures or sound** (with *Check every frame*): the damaged streams are
  re-encoded in the same format with the gaps patched; sound gaps become silence, so the timing
  stays. Frames that players skip without a word (FLAC) are found too.
- **Sound recordings** whose sizes were never written (WAV, RF64, AIFF), MP3 tags that hide the
  first frames.
- **Pictures**: cut-off JPEGs keep their whole rows of blocks exactly (found by decoding the
  compressed data; also with restart markers), cut-off progressive JPEGs become whole again,
  missing Huffman tables, broken information blocks, PNG checksums and cut-off rows, GIF frames and
  trailers, BMP headers and rows, WebP containers, SVG markup.
- **Blood Media Multi Files (.bmmf)**: every part carries a checksum; a recording that stopped
  before it was finished gets its index and end, damaged parts are left out and named, and the
  file is written again with everything else exactly as it was.
- **Wrong names** (a WebM called .mp4 comes back as .webm, a transport stream called .mp4 as .ts)
  and files that BloodFlow 1.2.1 on Android saved as lists of numbers.

### Repairing any file
Repair takes every kind of file (in Repair mode the picker offers them all, and BloodFlow's
*Open in…* offers BloodReEncoder for every file). What a file is comes from its contents, about 100
kinds, so a wrong name is put right ("it is a PDF document but was named .docx"):
- **ZIP and everything built on it** (Word, Excel, PowerPoint, OpenDocument, EPUB, APK, JAR, XPS,
  3MF, comic books …): every entry that survived is kept byte for byte and checked against its
  CRC-32 (also when its sizes come after its data, and in ZIP64 archives); entries that were
  damaged or cut off are named; the table of contents is written again. Locked entries are kept as
  they are, unchecked. When a document's main part is lost the repair says so.
- **PDF**: a missing or wrong index of objects (a cross-reference table, or a stream for PDFs that
  pack their objects) is rebuilt from the objects found; a cut-off PDF keeps every complete object
  and gets a proper end; a lost catalog or page list is made again from the pages found. Damaged
  compressed parts are named. A locked PDF stays locked.
- **.gz and .tar** (also .tar.gz): everything up to the damage is kept as a proper file; a .tar
  keeps its complete files byte for byte and gets its end marker, a .gz is packed again (a .tar in
  it is ended properly too).
- **Text** with zero bytes from a crash (at the end of a file that was being saved, or in the middle
  of a log): the zeros are taken off; UTF-16 keeps the zeros of its characters.
- **Blood Flow Zip Archives** (.bfza, made by BloodZip): every block whose checksums still match is
  kept byte for byte with the files lying wholly in it, reading picks up again after damage, names
  come from the index or, when that is damaged, from the lists of names along the way; the archive
  gets a new index and end, and the files that were lost are named. The result reads back in BloodZip
  with every block checked.
- **Every other kind** (7z, RAR, SQLite, programs, fonts, ISO images, Photoshop, camera RAW, MIDI …)
  is identified and checked where a cheap check exists (cut off, header damaged), then left alone:
  Repair says plainly that the kind can be checked but not repaired.

Safety: a file's own kind is found before anything looks inside it for a picture or a video, so a
PDF, ZIP or camera RAW with a picture inside is never "repaired" into that picture. A program named
as something else (an .exe named .pdf) is not renamed: Repair warns that this is a common trick of
harmful software. A web page or a short message saved instead of a download is explained as a
failed download, with its title or first line.

Repaired files are kept in the list to save one by one or all in one .zip, or, if you choose
*Replace the damaged files*, written over the originals once they read back without errors (a
repaired file of another kind is kept as a copy instead: its name would be wrong). Protected (DRM)
files are left alone.

## What it reads
Pictures: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, ICNS, SVG, TIFF (also JPEG-compressed), TGA, PSD,
QOI, OpenEXR and Radiance HDR (tone-mapped), PCX, PNM/PAM, **JPEG XL**, **JPEG XR** (.jxr, .wdp,
.hdp), JPEG 2000, DDS, DPX, Cineon, SGI, Sun Raster, XWD, XBM, XPM, FITS, JPEG-LS, farbfeld, WBMP and
BloodGraphics drawings (**.bgsi**, drawn at any size: they stay sharp). HEIC, camera RAW and other
formats the web view cannot read are decoded by the operating system (BloodFlow 1.2.0+).

Videos and animations: MP4, MKV, WebM, MOV, AVI, WMV/ASF, FLV, MPEG-1/2, MPEG-TS (.ts, .mts,
.m2ts), 3GP, OGV, MXF, DV, Y4M, IVF, raw H.264/HEVC/AV1 and anything else FFmpeg reads, plus animated
GIF, APNG and (where the web view decodes it) animated WebP, and **Blood Media Multi Files (.bmmf)**,
BloodFlow's own format. Sound files can be converted to sound.

## What it writes
Videos and sound can also become **Blood Media Multi Files (.bmmf)**: lossless FFV1 pictures and
FLAC sound by default (or H.264, VP9, AV1 with Opus or AAC), a checksum on every part, checked
frame for frame like every lossless result.

**Pictures (35 formats)**, each with the options that make it worth choosing:
- **JPEG XL**: lossless (usually the smallest lossless files) or lossy (quality 1–100), effort 1–9.
- **AVIF**: AV1 pictures, very small, with transparency, 4:4:4 colour and 10-bit.
- **WebP**: lossless or lossy with transparency; kind of picture (photo, drawing, icon, text...) and effort.
- **PNG**: lossless; or a 256-colour palette (with a choice of dithering) or grey for much smaller files; best compression.
- **JPEG**: colour detail 4:2:0, 4:2:2 or 4:4:4, optimal Huffman tables. **JPEG 2000** (lossless or lossy, JP2 or J2K), **JPEG-LS**, **JPEG XR**.
- **GIF** (2–256 colours, dithering, transparency), **TIFF** (LZW, Deflate, PackBits), **BMP** (32/24/16/8/1-bit), **TGA** (RLE), **QOI**.
- **Windows icon (.ico)** and **Apple icon (.icns)** with every size you tick (16 to 1024).
- High dynamic range: **OpenEXR** (16/32-bit float, ZIP/RLE), **Radiance HDR**, **PFM** — the picture in linear light.
- **DDS** textures for games: BC1/BC3 (DXT1/DXT5) or exact RGBA, with mipmaps.
- **PDF** (lossless or JPEG inside, picture size, A4 or Letter), **SVG** (the picture inside, or real vector shapes in flat colours).
- Netpbm **PPM/PGM/PBM/PAM**, **PCX**, **SGI**, **Sun Raster**, **XWD**, **XBM**, **FITS**, **DPX** (8/10/16-bit), **farbfeld**, **WBMP**.
- **BloodGraphics drawing (.bgsi)**: vector shapes. *Smooth* (the default): triangles whose corners carry
  the pixels' colours and blend between them, so zooming in never shows a pixel; lossless is identical
  to the picture at 1:1. *Flat colours*: exact pixel squares or simpler shapes with 256, 64 or 16 colours.

**Animations**: animated **GIF** (colours, dithering, palette per frame or for moving parts), **APNG**
(lossless, transparency), animated **WebP** (lossless or lossy), or every frame as pictures in a .zip.

**Video (17 formats)**: MP4 (H.264, AV1), WebM (VP9 with transparency and lossless RGB, VP8, AV1),
Matroska (H.264, VP9, AV1, MPEG-4, MJPEG; Opus, AAC, FLAC, Vorbis, MP3, AC-3), Matroska FFV1 lossless
archive, QuickTime ProRes (Proxy to 4444 XQ with transparency), QuickTime (H.264, PNG, QuickTime
Animation, MJPEG), AVI (MJPEG, Xvid, HuffYUV, Ut Video), Ogg Theora, MPEG-2, MPEG-TS, FLV, 3GP, WMV and
uncompressed Y4M. Options: quality, speed, colour detail, size (144p to 4K), frames per second, a part
(from–to), sound kept or removed and its quality; still pictures become videos of 1–30 seconds.

**Sound only**: MP3, M4A (AAC), Opus, Ogg Vorbis, FLAC, WAV.

Every result is read back and checked: lossless pictures pixel for pixel, lossless videos and
animations frame for frame (an MD5 of every frame against the converted source), lossy ones with
their quality (PSNR in dB); sound is played to the end. Save each result, or all of them in one .zip.

## How
Big files are never copied whole in memory: FFmpeg reads them piece by piece from the disk
(`js/lazyfile.js`), so many big videos can be converted or repaired at once.

Videos, animations and most picture formats go through **FFmpeg 5.1**, built for BloodFlow without
threads (WebAssembly threads need a cross-origin isolated page, which BloodFlow's module frames are not),
with x264, libvpx, libaom, dav1d, libwebp, LAME, Opus, Vorbis, Theora, Speex and zlib. It is the same
build as BloodConvert's, made by BloodFlow's `bloodconvert-sync` workflow (`tools/bloodconvert` in the
BloodFlow repository, published on its `ffmpeg-single-thread` branch); its sources are listed in `wasm/README.md`. JPEG XL and JPEG XR use the reference
libraries (libjxl, jxrlib); ICO, ICNS, AVIF containers, PDF, DDS, HDR, farbfeld, WBMP and SVG are written
by this module itself. Everything runs in background workers, so the module keeps answering.

BloodReEncoder was called BloodImageryConvert (1.2) and, before that, BloodConvert (1.0–1.1); the
name BloodConvert now belongs to the universal converter based on p2r3/convert.

Repairing any other file is done in plain scripts: `js/repair-kinds.js` (what a file is, and the
cheap checks), `js/repair-zip.js`, `js/repair-pdf.js`, `js/repair-archives.js` (.gz, .tar),
`js/repair-text.js`, and `js/flate.js` (a streaming inflate that says where a deflate stream ends,
on top of fflate); `js/repair.js` sends each file to the right one.

Tests: `node --test 'tests/*.test.mjs'` (Node 20+, with `ffmpeg`, `ffprobe`, Python (with Pillow),
`zip`/`unzip`, `gzip`, `tar` and poppler's `pdfinfo`/`pdftotext` installed; LibreOffice is used
when it is there; they damage files on purpose and check the repairs with them and the module's
FFmpeg).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
