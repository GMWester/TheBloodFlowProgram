# Sources of the WebAssembly codecs

`lib/jxl.js` and `lib/jxr.js` are compiled from these sources (all GPL-compatible):

| File | Built from |
| --- | --- |
| `lib/jxl.js` | `wasm/jxl_wasm.c` (GPL-2.0-only, this module) + [libjxl](https://github.com/libjxl/libjxl) v0.11.1 (BSD-3-Clause) with its third-party code at the commits named in `build-jxl.sh`: [Highway](https://github.com/google/highway) (BSD-3-Clause option), [Brotli](https://github.com/google/brotli) (MIT), [skcms](https://github.com/google/skcms) (BSD-3-Clause). |
| `lib/jxr.js` | `wasm/jxr_wasm.c` (GPL-2.0-only, this module) + jxrlib 1.2~git20170615.f752187 (BSD-2-Clause, Microsoft; the Debian/Ubuntu source package `jxrlib`). |

Build with Emscripten 3.1.6: `build-jxl.sh` (CMake + Ninja) and `build-jxr.sh`. Both make a
single `.js` file with the WebAssembly inside, loaded by `js/codec-worker.js` only when needed.
Licences and notices: `THIRD_PARTY.md`.
