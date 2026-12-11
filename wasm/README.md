# Source of the WebAssembly sound decoder

`lib/ffaudio.js` plays sound the system's player cannot (AC-3, E-AC-3, DTS, TrueHD, Monkey's
Audio, WavPack, TTA … also inside MKA/MP4): `js/audio-worker.js` loads it in a worker.

| File | What it is |
| --- | --- |
| `ffa_wasm.c` | The wrapper (GPL-2.0-only, this module): open, seek, decode to stereo float samples at the device's rate, reading the file through `Module.readAt`. |
| `build.sh` | Configures and builds FFmpeg 7.1 (LGPL-2.1-or-later; audio demuxers, parsers and decoders only) and links it with the wrapper into one `.js` file (Emscripten 3.1.6). |
| `COPYING.LGPLv2.1` | FFmpeg's licence. |

FFmpeg source: `git clone --depth 1 --branch n7.1 https://github.com/FFmpeg/FFmpeg.git src`
(commit b08d7969c550a804a59511c7b83f2dd8cc0499b8), then `./build.sh src`. Notices: `THIRD_PARTY.md`.
