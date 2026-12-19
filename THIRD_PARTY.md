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

## zstd (Zstandard) as WebAssembly: `lib/zstd.wasm`

- **What:** the official zstd library (compress, decompress), compiled to WebAssembly.
- **From:** the npm package `@bokuweb/zstd-wasm` 0.0.28, file `dist/web/zstd.wasm` (the same file as
  its `dist/common/zstd.wasm`). Its build script compiles zstd's own single-file source with
  Emscripten.
- **SHA-256:** `c2b26d1969ae6f4d52bcc04b506cc480312e71b28023da4d0eb2e6b3b7ed664b`
- **Checked before use** (`tests/zstd.test.mjs`, against the official `zstd` 1.5.5 command line
  tool): what it packs at levels 1–19 the official zstd unpacks to the same bytes, and it unpacks
  what the official zstd packs; damaged frames are refused. Its packed bytes equal zstd 1.5.5's
  at some levels and inputs and differ by a few bytes at others, as a newer 1.5 release's tuning
  does; the format is the same.
- **The glue** (`lib/zstd.js`) is BloodZip's own (GPL-2.0-only); the package's JavaScript is not
  used.
- **Licences:** zstd is BSD-3-Clause (or GPL-2.0, at your choice); the build is MIT.

```
BSD License

For Zstandard software

Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

 * Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

 * Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

 * Neither the name Facebook, nor Meta, nor the names of its contributors may
   be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

```
MIT License (the WebAssembly build, @bokuweb/zstd-wasm)

Copyright (c) bokuweb

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## BloodFlow's zstd dictionary: `lib/bfza.dict`

- **What:** a zstd dictionary (256 KiB, dictionary ID `0x42460001`, SHA-256
  `c231082d1a9778c904b61510392c93150ddf85a5c6de4e3bc7c66c8e83fa7c50`), part of the .bfza format:
  small blocks and lists of names are packed with it when that makes them smaller.
- **Made by** the official `zstd --train` (1.5.5, 16 KB samples) from: BloodFlow's own sources (the
  app and its modules: code, pages, styles, JSON, Markdown, configuration; GPL-2.0-only), the
  common licence texts (GPL, LGPL, GFDL, Apache, MPL, Artistic, BSD, CC0, which may be copied
  verbatim), and about a third of Python 3.11's standard library (PSF License, below). A
  dictionary holds short pieces of what it was made from.
- **Measured** on files it was not made from (small archives of 8 files, 60–110 KB, at level 9):
  7–13 % smaller (configuration files, documentation, other people's JavaScript and JSON, Python),
  single files under 16 KB 17–28 % smaller.

Python's standard library: Copyright (c) 2001-2023 Python Software Foundation; All Rights
Reserved.

```
PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2
--------------------------------------------

1. This LICENSE AGREEMENT is between the Python Software Foundation
("PSF"), and the Individual or Organization ("Licensee") accessing and
otherwise using this software ("Python") in source or binary form and
its associated documentation.

2. Subject to the terms and conditions of this License Agreement, PSF hereby
grants Licensee a nonexclusive, royalty-free, world-wide license to reproduce,
analyze, test, perform and/or display publicly, prepare derivative works,
distribute, and otherwise use Python alone or in any derivative version,
provided, however, that PSF's License Agreement and PSF's notice of copyright,
i.e., "Copyright (c) 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009, 2010,
2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023 Python Software Foundation;
All Rights Reserved" are retained in Python alone or in any derivative version
prepared by Licensee.

3. In the event Licensee prepares a derivative work that is based on
or incorporates Python or any part thereof, and wants to make
the derivative work available to others as provided herein, then
Licensee hereby agrees to include in any such work a brief summary of
the changes made to Python.

4. PSF is making Python available to Licensee on an "AS IS"
basis.  PSF MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PSF MAKES NO AND
DISCLAIMS ANY REPRESENTATION OR WARRANTY OF MERCHANTABILITY OR FITNESS
FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF PYTHON WILL NOT
INFRINGE ANY THIRD PARTY RIGHTS.

5. PSF SHALL NOT BE LIABLE TO LICENSEE OR ANY OTHER USERS OF PYTHON
FOR ANY INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES OR LOSS AS
A RESULT OF MODIFYING, DISTRIBUTING, OR OTHERWISE USING PYTHON,
OR ANY DERIVATIVE THEREOF, EVEN IF ADVISED OF THE POSSIBILITY THEREOF.

6. This License Agreement will automatically terminate upon a material
breach of its terms and conditions.

7. Nothing in this License Agreement shall be deemed to create any
relationship of agency, partnership, or joint venture between PSF and
Licensee.  This License Agreement does not grant permission to use PSF
trademarks or trade name in a trademark sense to endorse or promote
products or services of Licensee, or any third party.

8. By copying, installing or otherwise using Python, Licensee
agrees to be bound by the terms and conditions of this License
Agreement.
```
