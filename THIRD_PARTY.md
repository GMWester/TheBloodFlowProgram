# Third-party software

This module is licensed under the GNU GPL v2.0 (see `LICENSE`). It includes the following
software under GPL-compatible licenses, minified or compiled; their notices are reproduced here.
The Matroska reader and writer (`lib/ebml.js`), the Blood Media Multi File code (`lib/bmmf.js`) and
the XZ/LZMA/LZMA2 decoder (`lib/xz.js`) were written for BloodFlow and are under the module's GPL v2.0.

## fflate (`lib/fflate.js`)

MIT License. Copyright (c) 2023 Arjun Barrett

```
Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## LZMA-JS (`lib/lzma.js`)

MIT License. Copyright (c) 2015 Nathan Rugg

```
Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## fzstd 0.1.1 (`lib/fzstd.js`)

MIT License. Copyright (c) 2020 Arjun Barrett. Turned from an ES module into a plain script; the
code is otherwise unchanged.

```
Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## FFmpeg 5.1.9 and its libraries (`lib/ffmpeg/`)

FFmpeg is licensed under the GNU LGPL 2.1 or later; this build is configured with `--enable-gpl`
and includes x264, so the build as a whole is under the GNU GPL 2.0 or later (used here under
version 2). It is built without threads for BloodFlow; the exact sources, build script and patches
are listed in `wasm/README.md` (FFmpeg n5.1.9 from https://github.com/FFmpeg/FFmpeg, the recipe of
https://github.com/p2r3/convert, and `tools/bloodconvert/` of https://github.com/GMWester/TheBloodFlowProgram).
Included libraries and their licences:

| Library | Licence |
| --- | --- |
| x264 | GPL-2.0-or-later |
| libvpx (VP8, VP9) | BSD-3-Clause |
| libaom (AV1 encoding) | BSD-2-Clause, with the Alliance for Open Media Patent License 1.0 |
| dav1d (AV1 decoding) | BSD-2-Clause |
| libwebp | BSD-3-Clause |
| LAME (MP3) | LGPL-2.0-or-later |
| Opus | BSD-3-Clause |
| libogg, libvorbis, libtheora, Speex | BSD-3-Clause (Xiph.Org) |
| iLBC (libilbc) | BSD-3-Clause |
| codec2 | LGPL-2.1 |
| GSM 06.10 (libgsm) | permissive (Jutta Degener and Carsten Bormann, Technische Universitaet Berlin) |
| zlib | zlib licence |

The BSD, LGPL, zlib and GSM licences are compatible with the GPL. Their full texts are in the source
packages named above; the BSD licences require this notice: redistributions in binary form reproduce
the copyright notices of the libraries above (The WebM project authors; the Alliance for Open Media;
VideoLAN and dav1d authors; Google Inc.; Xiph.Org Foundation; Jean-Marc Valin and others), and their
names are not used to endorse this module.
