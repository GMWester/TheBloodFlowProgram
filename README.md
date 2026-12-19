# BloodExtractor

A BloodFlow module that takes files apart and puts them together, on every platform BloodFlow runs on.

## Taking files apart
**Videos and sound** (MKV, MP4, WebM, MOV, AVI, MPEG-TS, FLV, WMV, Ogg, MKA, MP3, FLAC, Blood Media
Multi Files and everything else FFmpeg reads): every part is listed — video tracks, every sound
track, every subtitle track, fonts and other attachments, cover art, chapters and tags — with its
language, name and flags (default, forced, commentary, for the hard of hearing …). Videos that
streaming sites hid behind tiny pictures (a 1×1 PNG in front of every piece, so other players see
only a picture) open with their real tracks. Tick the parts you want and choose a format for each:
- video as it is (in Matroska, MP4 or WebM, or the bare stream), or converted (H.264, VP9, lossless
  FFV1, animated GIF, one picture);
- sound as it is (.m4a, .mp3, .opus, .ogg, .flac, .ac3, .dts …), or converted (FLAC, WAV, MP3, M4A,
  Opus, Ogg Vorbis);
- subtitles as SRT, ASS (with their styles), WebVTT or plain text; Blu-ray picture subtitles as .sup;
- fonts and other attachments as the files they are;
- chapters as text, Matroska XML, FFmpeg metadata, a cue sheet or JSON.

**Archives and libraries**: ZIP and everything built on it (EPUB books, Word/Excel/PowerPoint and
OpenDocument files, APK, JAR, comic books …; stored, deflate, LZMA, zstd and xz entries, ZIP64), TAR
(also .tar.gz and .tar.xz), single .gz and .xz files, **Blood Flow Zip Archives** (.bfza, made by
BloodZip, whole or in parts; every file checked against its checksum, a cut-off one still gives what is
complete), and **ZIM** libraries — offline Wikipedia and
every other Kiwix download, old (XZ) and new (zstd) — with their title, description and language.
Only what is needed is read, so libraries of many gigabytes open at once; find entries by name or
path, tick them, and take them out (one file, or a .zip of all of them with their folders). ZIP and
TAR archives can also be packed again as TAR. RAR and 7z are not supported: their decoders' licences
do not fit BloodFlow's GPL.

## Parts
**Joining:** add the parts of a file that was cut up (`name.ext.001`, `.002` …, as 7-Zip, HJSplit and
BloodExtractor make them, or ZIP volumes `name.z01` … `name.zip`). They show as one file: what is
inside opens straight away, read across the parts (ZIP, TAR, ZIM, videos, sound, .bmmf …), and
**Join** saves them as one file (ZIP volumes as one ordinary ZIP that every app opens). A missing
part is named, with **Add the missing parts**; parts of different sizes are flagged. 7z and RAR
archives are joined and saved whole: what is inside them cannot be opened in BloodFlow, because
their unpackers' licences do not fit BloodFlow's GPL. RAR's own volumes (`.part1.rar`, `.r00`) are
not plain cuts and are not joined.

**Cutting:** every file (also one BloodExtractor cannot take apart) can be **cut into parts**:
choose the **number of parts** (2–999) or the **size of each part** (10 MB, 25 MB, 100 MB, 700 MB,
4 GB, or your own in KB, MB or GB); a line shows what you get ("4 parts: 3 of 25 MB and 1 of 20.4
MB"). The parts are named `name.ext.001`, `.002` … With BloodFlow 1.2.8 they are written into a
folder of their own, `name.ext parts`, inside the Save to folder (or one you choose), 8 MB at a
time, so even very big files never have to fit in memory. When an earlier cut left parts there, the
new ones go into `name.ext parts (2)`, so no old part is ever joined with new ones. With older apps
each part gets its own save dialog.

## Save to
**Save to** (in the header) sets the folder BloodExtractor saves into: parts of cut files, joined
files, what is taken out of files and files put together. With a folder set, saving asks nothing
(only before replacing files that are already there). What comes out of one file goes into a
folder of its own inside it: the parts of `x.bin` into `x.bin parts`, what is taken out of
`movie.mkv` or `photos.zip` into `movie` or `photos` (as separate files, not one ZIP). On computers
and Android the folder is kept for the next start; **Ask each time** lets it go. **Stop** stops
saving between pieces. Saving into a folder needs BloodFlow 1.2.8 or later and is not offered on
iPhone and iPad (no folders can be chosen there): there each file gets its own save dialog.

## Putting files together
Add parts of any open files (and subtitle or font files as they are) to **Put together**, give each
track a name, a language, flags and a start, put them in order, choose chapters, and make:
- a **Blood Media Multi File (.bmmf)**: BloodFlow's own format (see `FORMAT-bmmf.md`). It is lossless:
  every part is kept exactly; uncompressed or lossless pictures and sound are packed with the
  smallest lossless codec (each tried on a sample, checked to give back exactly the same pixels or
  samples, and used only when it is smaller and fast enough for the whole stream on your device);
  subtitles, fonts and metadata are compressed; every part carries a checksum. A .bmmf can be a
  video with many sound and subtitle tracks, sound with synced lyrics, an audiobook with chapters or
  music with its stems;
- Matroska (.mkv), MP4, WebM or QuickTime (.mov).

### Lining up sound and subtitles
Sound or subtitles from another file often do not fit the video: they start early or late, are
longer, or drift because they run at another speed (sound from a European DVD runs about 4 % fast).
Press **Line up** on a sound or subtitle track (the first video in the list is the one it is lined
up against): the video plays with that track, from any spot you pick, while you move it (−1 s, −0.1,
−0.01, +0.01, +0.1, +1 s, or type the start) and change its speed (25 → 23.976 fps and the other
usual ones, or your own); every change is heard at once. **Keep the pitch** stretches the sound
instead of playing it faster or slower like a tape. A bar shows what sticks out before or after the
video, and **Parts past the video** decides what happens to it: **Cut them** (trimmed to the video's
first and last frame) or **Keep them** (the file starts before the picture or runs on after it).
Moving and cutting copy the sound untouched; only a new speed re-encodes it (losslessly as FLAC in
.bmmf and MKV; AAC in MP4, ALAC in MOV, Opus in WebM).

## How
FFmpeg 5.1 (built without threads, the same build as BloodReEncoder's and BloodConvert's) does the
media work in a worker and reads big files piece by piece; Matroska (`lib/ebml.js`) and .bmmf
(`lib/bmmf.js`) are read and written in JavaScript; archives are read by `js/archive.js` with fflate,
fzstd and an XZ/LZMA2 decoder written for this module (`lib/xz.js`); .bfza through BloodZip's
`lib/bfza.js` with zstd as WebAssembly (`lib/zstd.js`, `lib/zstd.wasm`) and BloodFlow's dictionary
(`lib/bfza.dict`), the same files as BloodZip's: keep the copies the same.

Tests: `node --test 'tests/*.test.mjs'` (Node 20+ with `ffmpeg` and `ffprobe`; the ZIM tests need
Python with `libzim`, set `BLOODEX_PYTHON` to it, and are skipped without it).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`, the FFmpeg build in `wasm/README.md`. Developer notes are in the Module catalog of
`AI_GUIDE.md` on the `main` branch.
