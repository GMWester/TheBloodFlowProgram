# Compiled code

`lib/ffmpeg/ffmpeg-core.js` and `lib/ffmpeg/ffmpeg-core.wasm` are the same FFmpeg build as BloodReEncoder's and BloodConvert's:

| File | Built from |
| --- | --- |
| `lib/ffmpeg/ffmpeg-core.js`, `ffmpeg-core.wasm` | [FFmpeg](https://github.com/FFmpeg/FFmpeg) n5.1.9 (GPL-2.0-or-later as built: `--enable-gpl`, no `--enable-version3`) with [p2r3/convert](https://github.com/p2r3/convert)'s recipe (`recipe/ffmpeg/build.sh`, its patches `allmuxers.patch` and `muxercodecs.patch`) and BloodFlow's changes (`tools/bloodconvert/patch-upstream.mjs`, `tools/bloodconvert/ffmpeg-5.1/bloodflow.patch` in the BloodFlow repository): no threads, x265 and the AMR encoders left out. Libraries, at the versions in that recipe's `requirements.config.ts`: x264 (GPL-2.0-or-later), libvpx, libaom, dav1d, libwebp, libogg, libvorbis, Opus, libtheora, Speex, iLBC (BSD), LAME and codec2 (LGPL), GSM (permissive), zlib (zlib licence). |

FFmpeg is built with Emscripten 6.0.10 by the `bloodconvert-sync` workflow of the BloodFlow repository
(`bun run build:prebuild ffmpeg` on the patched recipe); the build is published on the `ffmpeg-single-thread`
branch of the BloodFlow repository and copied here, `ffmpeg-core.wasm` unpacked. It is loaded by
`js/ffmpeg-worker.js` only when a video or sound file is opened.

**One mistake in it is put right when it is loaded** (`js/ffmpeg-fix.js`, one byte): FFmpeg's DTS writer spoils
the bass channel of 5.1 sound, because `channel_reorder_lfe[9]` in `libavcodec/dcaenc.h` has no entry for it.
The file here stays the same as in the other modules; the BloodFlow repository's `bloodflow.patch` has the
fix in the source, so the next build no longer needs it (`dtsBass` then finds nothing to do).
Licences and notices: `THIRD_PARTY.md`.
