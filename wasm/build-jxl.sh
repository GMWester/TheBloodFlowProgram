#!/bin/bash
# Builds lib/jxl.js: libjxl (BSD-3-Clause) + wasm/jxl_wasm.c, with Emscripten 3.1.6.
#   git clone --depth 1 --branch v0.11.1 https://github.com/libjxl/libjxl.git src
#   third_party/highway 457c891775a7397bdb0376bb1031e6e027af1c48 (github.com/google/highway)
#   third_party/brotli  36533a866ed1ca4b75cf049f4521e4ec5fe24727 (github.com/google/brotli)
#   third_party/skcms   42030a771244ba67f86b1c1c76a6493f873c5f91 (github.com/google/skcms)
set -e
SRC=${1:-src}
B=build-wasm
emcmake cmake -S $SRC -B $B -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_TESTING=OFF -DBUILD_SHARED_LIBS=OFF -DJPEGXL_STATIC=ON \
  -DJPEGXL_ENABLE_TOOLS=OFF -DJPEGXL_ENABLE_DOXYGEN=OFF -DJPEGXL_ENABLE_MANPAGES=OFF \
  -DJPEGXL_ENABLE_BENCHMARK=OFF -DJPEGXL_ENABLE_EXAMPLES=OFF -DJPEGXL_ENABLE_JNI=OFF \
  -DJPEGXL_ENABLE_SJPEG=OFF -DJPEGXL_ENABLE_OPENEXR=OFF -DJPEGXL_ENABLE_JPEGLI=OFF \
  -DJPEGXL_ENABLE_PLUGINS=OFF -DJPEGXL_ENABLE_SKCMS=ON -DJPEGXL_BUNDLE_LIBPNG=OFF \
  -DJPEGXL_ENABLE_TCMALLOC=OFF -DJPEGXL_ENABLE_VIEWERS=OFF -DJPEGXL_ENABLE_FUZZERS=OFF \
  -DJPEGXL_ENABLE_DEVTOOLS=OFF -DJPEGXL_WARNINGS_AS_ERRORS=OFF -DCMAKE_C_FLAGS=-O3 -DCMAKE_CXX_FLAGS=-O3
ninja -C $B jxl-static jxl_cms-static
emcc -O3 jxl_wasm.c -I$SRC/lib/include -I$B/lib/include $B/lib/libjxl.a $B/lib/libjxl_cms.a \
  $B/third_party/brotli/libbrotlienc.a $B/third_party/brotli/libbrotlidec.a $B/third_party/brotli/libbrotlicommon.a \
  $B/third_party/highway/libhwy.a -o jxl.js \
  -s MODULARIZE=1 -s EXPORT_NAME=JXLModule -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=4GB \
  -s ENVIRONMENT=web,worker,node -s FILESYSTEM=0 -s INITIAL_MEMORY=33554432 \
  -s EXPORTED_FUNCTIONS='["_jxl_encode","_jxl_decode","_jxl_free","_jxl_malloc","_jxl_last_error","_jxl_version"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP32","UTF8ToString"]'
