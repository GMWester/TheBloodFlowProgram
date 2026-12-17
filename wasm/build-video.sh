#!/bin/bash
# Builds lib/ffvideo.js for the gallery's own video player: FFmpeg 7.1 (LGPL-2.1-or-later;
# demuxers, parsers and decoders for video, sound and picture subtitles, libswscale and
# libswresample, no GPL or non-free parts) + wasm/ffv_wasm.c, with Emscripten 3.1.6.
#   git clone --depth 1 --branch n7.1 https://github.com/FFmpeg/FFmpeg.git src
#   ./build-video.sh src
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$(cd "${1:-$HERE/../src}" && pwd)
B=$HERE/../build-video
mkdir -p $B $HERE/out && cd $B
emconfigure $SRC/configure --prefix=$B/out --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --target-os=none --arch=x86_32 --enable-cross-compile --disable-asm --disable-x86asm --disable-inline-asm \
  --disable-stripping --disable-programs --disable-doc --disable-debug --disable-runtime-cpudetect --disable-autodetect \
  --disable-network --disable-pthreads --disable-w32threads --disable-os2threads \
  --disable-everything --disable-avdevice --disable-postproc --disable-avfilter \
  --enable-avformat --enable-avcodec --enable-swresample --enable-swscale \
  --enable-protocol=file \
  --enable-demuxer=mov,matroska,avi,flv,mpegts,mpegps,asf,ogg,h264,hevc,m4v,mpegvideo,mjpeg,vc1,ac3,eac3,dts,dtshd,truehd,mlp,aac,mp3,flac,wav,w64,caf,aiff,amr,wv,ape,tta,rm,mxf,dv,nut,ivf,yuv4mpegpipe,bink,smacker,gxf,wtv,dsf,xwma \
  --enable-parser=h264,hevc,mpeg4video,mpegvideo,vc1,vp8,vp9,av1,mjpeg,h263,ac3,dca,mlp,aac,aac_latm,mpegaudio,flac,opus,vorbis,rv30,rv40,vp3,dnxhd,h261,gsm,sipr,jpeg2000,dvaudio \
  --enable-decoder=h264,hevc,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4v3,mpeg1video,mpeg2video,vp8,vp9,vc1,wmv1,wmv2,wmv3,h263,h263p,flv,mjpeg,theora,ac3,eac3,ac3_fixed,dca,truehd,mlp,aac,aac_latm,mp1,mp2,mp3,mp3float,flac,opus,vorbis,alac,amrnb,amrwb,wavpack,ape,tta,wmav1,wmav2,wmapro,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_u8,pcm_alaw,pcm_mulaw,adpcm_ima_wav,adpcm_ms,prores,dnxhd,dvvideo,rv10,rv20,rv30,rv40,vp5,vp6,vp6a,vp6f,vp7,indeo2,indeo3,indeo4,indeo5,cinepak,svq1,svq3,h261,h263i,huffyuv,ffvhuff,ffv1,utvideo,magicyuv,qtrle,rawvideo,msvideo1,msrle,wmv3image,vc1image,bink,smackvid,jpeg2000,cook,ra_144,ra_288,atrac3,atrac3p,sipr,wmalossless,wmavoice,gsm,gsm_ms,qdm2,pcm_s24daud,pcm_dvd,pcm_bluray,adpcm_g726,adpcm_ima_qt,adpcm_swf,mace3,mace6,binkaudio_rdft,binkaudio_dct,smackaud,dsd_lsbf,dsd_msbf,dsd_lsbf_planar,dsd_msbf_planar,truespeech,s302m,dvaudio,pcm_s16le_planar,pcm_s24le_planar,pcm_s32le_planar,pcm_s8,pcm_u16le,pcm_u24le,pcm_u32le,pgssub,dvdsub,dvbsub,xsub \
  --extra-cflags="-O3" > $HERE/configure-video.log 2>&1
emmake make -j$(nproc) > $HERE/make-video.log 2>&1
emmake make install > $HERE/install-video.log 2>&1
emcc -O3 $HERE/ffv_wasm.c -I$B/out/include $B/out/lib/libavformat.a $B/out/lib/libavcodec.a $B/out/lib/libswscale.a $B/out/lib/libswresample.a $B/out/lib/libavutil.a \
  -o $HERE/out/ffvideo.js -s MODULARIZE=1 -s EXPORT_NAME=FFVideoModule -s SINGLE_FILE=1 -s ALLOW_MEMORY_GROWTH=1 \
  -s MAXIMUM_MEMORY=2GB -s ENVIRONMENT=web,worker,node -s FILESYSTEM=0 -s INITIAL_MEMORY=67108864 -s TOTAL_STACK=1048576 \
  -s EXPORTED_FUNCTIONS='["_ffv_open","_ffv_close","_ffv_duration","_ffv_stream","_ffv_codec_name","_ffv_extradata","_ffv_can_decode","_ffv_select","_ffv_seek","_ffv_next","_ffv_meta","_ffv_packet","_ffv_image","_ffv_sound","_ffv_malloc","_ffv_free","_ffv_tag","_ffv_chapters","_ffv_chapter","_ffv_subtitles","_ffv_reader","_ffv_pause_at","_ffv_sub_meta","_ffv_subimage"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAPF32","HEAPF64","UTF8ToString"]'
ls -la $HERE/out
