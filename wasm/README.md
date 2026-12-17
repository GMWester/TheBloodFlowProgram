# Sources of the WebAssembly decoders

`lib/ffaudio.js` plays sound the system's player cannot (AC-3, E-AC-3, DTS, TrueHD, Monkey's
Audio, WavPack, TTA … also inside MKA/MP4): `js/audio-worker.js` loads it in a worker.

| File | What it is |
| --- | --- |
| `ffa_wasm.c` | The wrapper (GPL-2.0-only, this module): open, seek, decode to stereo float samples at the device's rate, reading the file through `Module.readAt`. |
| `build.sh` | Configures and builds FFmpeg 7.1 (LGPL-2.1-or-later; audio demuxers, parsers and decoders only) and links it with the wrapper into one `.js` file (Emscripten 3.1.6). |
| `COPYING.LGPLv2.1` | FFmpeg's licence. |

FFmpeg source: `git clone --depth 1 --branch n7.1 https://github.com/FFmpeg/FFmpeg.git src`
(commit b08d7969c550a804a59511c7b83f2dd8cc0499b8), then `./build.sh src`. Notices: `THIRD_PARTY.md`.

## Videos

`lib/ffvideo.js` is the gallery's own video player (`js/videoplayer.js`), loaded by
`js/video-worker.js` in a worker only when a video plays with it.

| File | What it is |
| --- | --- |
| `ffv_wasm.c` | The wrapper (GPL-2.0-only, this module): opens a video read through `Module.readAt`, lists its streams with every tag and its chapters, seeks, and gives its coded packets (for the device's decoders through WebCodecs), or its pictures decoded here as 8-bit I420, its sound as stereo float samples, its text subtitles as they are and its picture subtitles (Blu-ray, DVD, DVB) as RGBA; a reader mode gives only the subtitles, paced by the time another player is at. |
| `build-video.sh` | Configures and builds FFmpeg 7.1 (LGPL-2.1-or-later; video and sound demuxers, parsers and decoders, the decoders of picture subtitles, libswscale and libswresample) and links it with the wrapper into one `.js` file (Emscripten 3.1.6). Run `./build-video.sh src` with the FFmpeg source above. |

## Pictures

| File | Built from |
| --- | --- |
| `lib/jxld.js` | `jxld_wasm.c` (GPL-2.0-only, this module) + the decoder of [libjxl](https://github.com/libjxl/libjxl) v0.11.1 (BSD-3-Clause) with Highway (BSD-3-Clause option), Brotli (MIT) and skcms (BSD-3-Clause) at the commits named in `build-jxl.sh`. Build libjxl with `build-jxl.sh`, then `build-jxld.sh` links the decoder alone. |
| `lib/jxr.js` | `jxr_wasm.c` (GPL-2.0-only) + jxrlib 1.2~git20170615.f752187 (BSD-2-Clause, Microsoft; the Debian/Ubuntu source package `jxrlib`), `build-jxr.sh`. |

`js/codec-worker.js` loads them only when a JPEG XL or JPEG XR picture is shown. `build.sh` builds
the sound decoder (`lib/ffaudio.js`). Emscripten 3.1.6 for all of them.
