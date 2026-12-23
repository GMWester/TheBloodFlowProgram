# Single-threaded FFmpeg for BloodFlow

FFmpeg 5.1.9 compiled to WebAssembly without threads (no SharedArrayBuffer, no cross-origin
isolation needed), so it runs in every BloodFlow web view, Android's included. BloodConvert
contains it, and BloodReEncoder bundles these files as `lib/ffmpeg/`.

- `ffmpeg-core.js`: ES module (Emscripten, `MODULARIZE`, `callMain`, `FS`), `ffmpeg-core.d.ts` its types
- `ffmpeg-core.wasm.gz`: the WebAssembly, gzipped (sha256 `91f4db5850031e99812d9a33565ca22874353ce39a6e809064ef0aa2719972af`)

Built by run 51206251774 of the bloodconvert-sync workflow (https://github.com/GMWester/TheBloodFlowProgram/actions/runs/51206251774)
from p2r3/convert's FFmpeg recipe with BloodFlow's changes (`tools/bloodconvert/` on `main`:
FFmpeg n5.1.9, no threads, x264, libvpx, libaom, dav1d, libwebp, LAME, Opus, Vorbis, Theora,
Speex, iLBC, codec2, GSM, zlib; x265 and the AMR encoders left out). Licence: GPL-2.0-or-later
as built; the sources are FFmpeg n5.1.9 (https://github.com/FFmpeg/FFmpeg), the recipe of
https://github.com/p2r3/convert and the libraries at the versions in its
`recipe/ffmpeg/requirements.config.ts`.
