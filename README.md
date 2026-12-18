# BloodConvert

**Converts any file to any other format**, all on your device, for
[The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram). It is
[Convert to it!](https://convert.to.it/) ([p2r3/convert](https://github.com/p2r3/convert), GPL-2.0-or-later)
running inside BloodFlow.

- Documents, images, video, audio, archives, fonts, 3D models, spreadsheets and data formats, e-books,
  and many game and niche formats. When no single tool converts one format to another, it finds a chain
  of conversions through other formats.
- Nothing is uploaded: every tool (FFmpeg, ImageMagick, pandoc, Typst, MuPDF, pdf.js, 7-Zip, three.js,
  SQLite and dozens more) runs in WebAssembly or JavaScript inside the module.
- **Open with:** files opened with BloodFlow, shared to it or sent from another module's *Open in…* go
  straight into the converter. Results are saved with BloodFlow's save dialog.

**Always up to date.** A scheduled job in the BloodFlow repository checks p2r3/convert's `main` branch
every day. When it changed, the job builds it, wraps it for BloodFlow and publishes a new BloodConvert
version, so the Library offers the update (or installs it, with automatic module updates).

This build: version 2.0.3, from p2r3/convert commit [`ba51ee9`](https://github.com/p2r3/convert/commit/ba51ee92515916834b564b3cf3c6f14dc450fdf9) (2026-12-17).

## Differences from convert.to.it

BloodFlow runs modules in frames that are not cross-origin isolated (Android's web view cannot be), and
WebAssembly threads only run in isolated pages, so:

- **FFmpeg 5.1 without threads.** Upstream builds FFmpeg 9 with threads; since FFmpeg 6 the ffmpeg command
  line cannot run without them. BloodConvert builds FFmpeg 5.1.9, the newest one that can, with upstream's
  libraries, build script and patches. It uses one core, so it is slower, and it lacks what FFmpeg added
  after 2022 (VVC, animated WebP input and some rare formats), but it works on every platform. Left out:
  x265 (HEVC encoding; it cannot run without threads) and opencore-amr and vo-amrwbenc (AMR encoding;
  their Apache licence would make FFmpeg GPL-3.0). HEVC and AMR files can still be read.
- **clang** (C/C++ to programs, 137 MB) is not included.

Added for BloodFlow:

- **Several videos or sounds at once** become one file each (upstream joins them into one).
- **Blood Media Multi Files (.bmmf)**, BloodFlow's own format for videos and sound (made by
  BloodExtractor, BloodMedia and BloodReEncoder), convert to and from every video and sound format:
  a handler turns a .bmmf into the Matroska stream it holds and Matroska into a .bmmf, without
  decoding anything (`src/handlers/bmmf.ts`, with BloodExtractor's GPL-2.0-only `ebml.js`, `xz.js`
  and `bmmf.js`).

Everything else is the upstream converter, unchanged except for the bridge (`bloodflow-bridge.js`,
`bloodflow-theme.css`) that saves results, takes opened files and uses BloodFlow's colours. The scripts
that make this module are in the BloodFlow repository under `tools/bloodconvert/`.

Licence: GPL-2.0-or-later. Bundled third-party components keep their own licences, see `THIRD_PARTY.md`.
