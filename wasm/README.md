# Sources of the WebAssembly codecs

`lib/jxl.js`, `lib/jxr.js` and `lib/ffmpeg/` are compiled from these sources (all GPL-compatible):

| File | Built from |
| --- | --- |
| `lib/jxl.js` | `wasm/jxl_wasm.c` (GPL-2.0-only, this module) + [libjxl](https://github.com/libjxl/libjxl) v0.11.1 (BSD-3-Clause) with its third-party code at the commits named in `build-jxl.sh`: [Highway](https://github.com/google/highway) (BSD-3-Clause option), [Brotli](https://github.com/google/brotli) (MIT), [skcms](https://github.com/google/skcms) (BSD-3-Clause). |
| `lib/jxr.js` | `wasm/jxr_wasm.c` (GPL-2.0-only, this module) + jxrlib 1.2~git20170615.f752187 (BSD-2-Clause, Microsoft; the Debian/Ubuntu source package `jxrlib`). |
| `lib/ffmpeg/ffmpeg-core.js`, `ffmpeg-core.wasm` | [FFmpeg](https://github.com/FFmpeg/FFmpeg) n5.1.9 (GPL-2.0-or-later as built: `--enable-gpl`, no `--enable-version3`) with [p2r3/convert](https://github.com/p2r3/convert)'s recipe (`recipe/ffmpeg/build.sh`, its patches `allmuxers.patch` and `muxercodecs.patch`) and BloodFlow's changes (`tools/bloodconvert/patch-upstream.mjs`, `tools/bloodconvert/ffmpeg-5.1/bloodflow.patch` in the BloodFlow repository): no threads, x265 and the AMR encoders left out. Libraries, at the versions in that recipe's `requirements.config.ts`: x264 (GPL-2.0-or-later), libvpx, libaom, dav1d, libwebp, libogg, libvorbis, Opus, libtheora, Speex, iLBC (BSD), LAME and codec2 (LGPL), GSM (permissive), zlib (zlib licence). |

Build with Emscripten 3.1.6: `build-jxl.sh` (CMake + Ninja) and `build-jxr.sh`. FFmpeg is built with Emscripten 6.0.10 by the
`bloodconvert-sync` workflow of the BloodFlow repository (`bun run build:prebuild ffmpeg` on the patched recipe); the build is
published on the `ffmpeg-single-thread` branch of the BloodFlow repository and copied here, `ffmpeg-core.wasm` unpacked. Both make a
single `.js` file with the WebAssembly inside, loaded by `js/codec-worker.js` only when needed.
Licences and notices: `THIRD_PARTY.md`.
