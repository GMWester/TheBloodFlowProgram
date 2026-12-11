#!/bin/bash
# The JPEG XL decoder alone (out/jxld.js), from the libjxl build that build-jxl.sh makes.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$HERE/../src
B=$HERE/../build-wasm
emcc -O3 $HERE/jxld_wasm.c -I$SRC/lib/include -I$B/lib/include \
  $B/lib/libjxl_dec.a $B/lib/libjxl_cms.a $B/third_party/brotli/libbrotlidec.a $B/third_party/brotli/libbrotlicommon.a $B/third_party/highway/libhwy.a \
  -o $HERE/out/jxld.js -s MODULARIZE=1 -s EXPORT_NAME=JXLDModule -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=4GB \
  -s ENVIRONMENT=web,worker,node -s FILESYSTEM=0 -s INITIAL_MEMORY=33554432 \
  -s EXPORTED_FUNCTIONS='["_jxl_decode","_jxl_free","_jxl_malloc","_jxl_last_error"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP32","UTF8ToString"]' 2>&1 | grep -v "^warning" | tail -20 || true
ls -la $HERE/out/jxld.js
