#!/bin/bash
# jxrlib + the BloodConvert wrapper -> jxr.js (WebAssembly inside, one file)
set -e
cd /tmp/claude-0/s/047903515608/scratchpad/jxr
J="src/jxrlib-1.2~git20170615.f752187/"
SRC="$J/image/sys/adapthuff.c $J/image/sys/image.c $J/image/sys/strcodec.c $J/image/sys/strPredQuant.c $J/image/sys/strTransform.c $J/image/sys/perfTimerANSI.c  $J/image/decode/decode.c $J/image/decode/postprocess.c $J/image/decode/segdec.c $J/image/decode/strdec.c $J/image/decode/strInvTransform.c $J/image/decode/strPredQuantDec.c $J/image/decode/JXRTranscode.c  $J/image/encode/encode.c $J/image/encode/segenc.c $J/image/encode/strenc.c $J/image/encode/strFwdTransform.c $J/image/encode/strPredQuantEnc.c  $J/jxrgluelib/JXRGlue.c $J/jxrgluelib/JXRMeta.c $J/jxrgluelib/JXRGluePFC.c $J/jxrgluelib/JXRGlueJxr.c wasm/jxr_wasm.c"
emcc -O3 -I$J -I$J/common/include -I$J/image/sys -I$J/jxrgluelib -D__ANSI__ -DDISABLE_PERF_MEASUREMENT -w   -Wno-implicit-function-declaration -Wno-int-conversion -Wno-incompatible-pointer-types   $SRC -o out/jxr.js   -s MODULARIZE=1 -s EXPORT_NAME=JXRModule -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=4GB   -s ENVIRONMENT=web,worker,node -s FILESYSTEM=0   -s EXPORTED_FUNCTIONS='["_jxr_encode","_jxr_decode","_jxr_free","_jxr_malloc","_jxr_last_error","_malloc","_free"]'   -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP32"]'
ls -la out/
