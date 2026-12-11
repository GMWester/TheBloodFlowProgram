#!/bin/bash
# Builds lib/ffaudio.js: FFmpeg 7.1 (LGPL-2.1-or-later; audio demuxers, parsers, decoders and
# libswresample only) + wasm/ffa_wasm.c, with Emscripten 3.1.6.
#   git clone --depth 1 --branch n7.1 https://github.com/FFmpeg/FFmpeg.git src
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=${1:-$HERE/../src}
B=$HERE/../build
mkdir -p $B && cd $B
emconfigure $SRC/configure --prefix=$B/out --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --target-os=none --arch=x86_32 --enable-cross-compile --disable-asm --disable-x86asm --disable-inline-asm \
  --disable-stripping --disable-programs --disable-doc --disable-debug --disable-runtime-cpudetect --disable-autodetect \
  --disable-network --disable-pthreads --disable-w32threads --disable-os2threads \
  --disable-everything --disable-avdevice --disable-swscale --disable-postproc --disable-avfilter \
  --enable-avformat --enable-avcodec --enable-swresample \
  --enable-protocol=file \
  --enable-demuxer=ac3,eac3,dts,dtshd,truehd,mlp,aac,mp3,flac,ogg,matroska,mov,wav,w64,caf,aiff,amr,wv,ape,tta \
  --enable-parser=ac3,dca,mlp,aac,aac_latm,mpegaudio,flac,opus,vorbis \
  --enable-decoder=ac3,eac3,ac3_fixed,dca,truehd,mlp,aac,aac_latm,mp1,mp2,mp3,mp3float,flac,opus,vorbis,alac,amrnb,amrwb,wavpack,ape,tta,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_u8,pcm_alaw,pcm_mulaw,adpcm_ima_wav,adpcm_ms \
  --extra-cflags="-O3" > $HERE/configure.log 2>&1
emmake make -j$(nproc) > $HERE/make.log 2>&1
emmake make install > $HERE/install.log 2>&1
emcc -O3 $HERE/ffa_wasm.c -I$B/out/include $B/out/lib/libavformat.a $B/out/lib/libavcodec.a $B/out/lib/libswresample.a $B/out/lib/libavutil.a \
  -o $HERE/out/ffaudio.js -s MODULARIZE=1 -s EXPORT_NAME=FFAudioModule -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 \
  -s MAXIMUM_MEMORY=2GB -s ENVIRONMENT=web,worker,node -s FILESYSTEM=0 -s INITIAL_MEMORY=33554432 \
  -s EXPORTED_FUNCTIONS='["_ffa_open","_ffa_info","_ffa_codec","_ffa_seek","_ffa_decode","_ffa_buffer","_ffa_close","_ffa_malloc","_ffa_free"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAPF32","HEAPF64","UTF8ToString"]'
ls -la $HERE/out
