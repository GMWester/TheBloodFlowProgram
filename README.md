# BloodExtractor

A BloodFlow module that takes files apart and puts them together, on every platform BloodFlow runs on.

## Taking files apart
**Videos and sound** (MKV, MP4, WebM, MOV, AVI, MPEG-TS, FLV, WMV, Ogg, MKA, MP3, FLAC, Blood Media
Multi Files and everything else FFmpeg reads): every part is listed — video tracks, every sound
track, every subtitle track, fonts and other attachments, cover art, chapters and tags — with its
language, name and flags (default, forced, commentary, for the hard of hearing …). Tick the parts you
want and choose a format for each:
- video as it is (in Matroska, MP4 or WebM, or the bare stream), or converted (H.264, VP9, lossless
  FFV1, animated GIF, one picture);
- sound as it is (.m4a, .mp3, .opus, .ogg, .flac, .ac3, .dts …), or converted (FLAC, WAV, MP3, M4A,
  Opus, Ogg Vorbis);
- subtitles as SRT, ASS (with their styles), WebVTT or plain text; Blu-ray picture subtitles as .sup;
- fonts and other attachments as the files they are;
- chapters as text, Matroska XML, FFmpeg metadata, a cue sheet or JSON.

**Archives and libraries**: ZIP and everything built on it (EPUB books, Word/Excel/PowerPoint and
OpenDocument files, APK, JAR, comic books …; stored, deflate, LZMA, zstd and xz entries, ZIP64), TAR
(also .tar.gz and .tar.xz), single .gz and .xz files, and **ZIM** libraries — offline Wikipedia and
every other Kiwix download, old (XZ) and new (zstd) — with their title, description and language.
Only what is needed is read, so libraries of many gigabytes open at once; find entries by name or
path, tick them, and take them out (one file, or a .zip of all of them with their folders). ZIP and
TAR archives can also be packed again as TAR. RAR and 7z are not supported: their decoders' licences
do not fit BloodFlow's GPL.

## Putting files together
Add parts of any open files (and subtitle or font files as they are) to **Put together**, give each
track a name, a language, flags and a delay, put them in order, choose chapters, and make:
- a **Blood Media Multi File (.bmmf)**: BloodFlow's own format (see `FORMAT-bmmf.md`). It is lossless:
  every part is kept exactly; uncompressed or lossless pictures and sound are packed with the
  smallest lossless codec (each tried on a sample, checked to give back exactly the same pixels or
  samples, and used only when it is smaller and fast enough for the whole stream on your device);
  subtitles, fonts and metadata are compressed; every part carries a checksum. A .bmmf can be a
  video with many sound and subtitle tracks, sound with synced lyrics, an audiobook with chapters or
  music with its stems;
- Matroska (.mkv), MP4, WebM or QuickTime (.mov).

## How
FFmpeg 5.1 (built without threads, the same build as BloodReEncoder's and BloodConvert's) does the
media work in a worker and reads big files piece by piece; Matroska (`lib/ebml.js`) and .bmmf
(`lib/bmmf.js`) are read and written in JavaScript; archives are read by `js/archive.js` with fflate,
fzstd and an XZ/LZMA2 decoder written for this module (`lib/xz.js`).

Tests: `node --test 'tests/*.test.mjs'` (Node 20+ with `ffmpeg` and `ffprobe`; the ZIM tests need
Python with `libzim`, set `BLOODEX_PYTHON` to it, and are skipped without it).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`, the FFmpeg build in `wasm/README.md`. Developer notes are in the Module catalog of
`AI_GUIDE.md` on the `main` branch.
