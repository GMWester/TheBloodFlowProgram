# Licences

BloodConvert is [p2r3/convert](https://github.com/p2r3/convert) (GPL-2.0-or-later) with a small BloodFlow
bridge (GPL-2.0-or-later). The converter bundles many third-party tools and libraries, each under its own
licence. The main ones:

| Component | Licence |
|---|---|
| FFmpeg 5.1.9 (built without threads, with LAME, libvorbis, Opus, Speex, GSM, iLBC, codec2, Theora, libvpx, x264, libwebp, dav1d, libaom, zlib) | GPL-2.0-or-later as built (`--enable-gpl`): LGPL-2.1-or-later (FFmpeg core), GPL-2.0-or-later (x264), BSD (libvpx, libaom, dav1d, libwebp, Opus, Vorbis, Theora) |
| ImageMagick (`@imagemagick/magick-wasm`) | Apache-2.0 (ImageMagick licence) |
| MuPDF (`mupdf`) | AGPL-3.0 |
| pdf.js (`pdfjs-dist`) | Apache-2.0 |
| pandoc (WebAssembly) | GPL-2.0-or-later |
| Typst (`@myriaddreamin/typst.ts`) | Apache-2.0 |
| SQLite WebAssembly (`@sqlite.org/sqlite-wasm`) | Apache-2.0 / public domain |
| 7-Zip | LGPL-2.1-or-later (with the unRAR restriction) |
| libopenmpt | BSD-3-Clause |
| mediabunny | MPL-2.0 |
| three.js, jsPDF, PDFKit, JSZip, fflate, opentype.js, VexFlow, papaparse, yaml and others | MIT / BSD / ISC |
| FluidSynth (`js-synthesizer`) | LGPL-2.1-or-later |
| WABT | Apache-2.0 |

Because some components are Apache-2.0 or AGPL-3.0, the combined module is distributed under the terms that
cover all of them together (GPL-3.0 / AGPL-3.0 for the combination). The full list of dependencies is in
upstream's `package.json` and `recipe/`.
