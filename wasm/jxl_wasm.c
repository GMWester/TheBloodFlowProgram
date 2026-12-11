/*
 * JPEG XL for BloodConvert: a small C wrapper over libjxl (BSD-3-Clause) compiled to
 * WebAssembly. Encodes 8-bit RGBA/RGB pixels (lossless or lossy) and decodes JPEG XL files
 * to 8-bit RGBA in sRGB. This wrapper: GPL-2.0-only (part of BloodConvert).
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <emscripten.h>
#include <jxl/encode.h>
#include <jxl/decode.h>
#include <jxl/cms.h>

static char last_error[256];
static void fail(const char* msg) { snprintf(last_error, sizeof last_error, "%s", msg); }

EMSCRIPTEN_KEEPALIVE const char* jxl_last_error(void) { return last_error; }
EMSCRIPTEN_KEEPALIVE void* jxl_malloc(size_t n) { return malloc(n); }
EMSCRIPTEN_KEEPALIVE void jxl_free(void* p) { free(p); }
EMSCRIPTEN_KEEPALIVE uint32_t jxl_version(void) { return JxlEncoderVersion(); }

/*
 * rgba: w*h*4 bytes. alpha: keep the alpha channel. lossless: 1 = exact.
 * distance: lossy quality (0.1 visually lossless ... 15 very small; 1.0 = high quality).
 * effort: 1 (fastest) .. 9 (smallest). out_len: the size of the returned file (free with jxl_free).
 */
EMSCRIPTEN_KEEPALIVE uint8_t* jxl_encode(const uint8_t* rgba, int w, int h, int alpha, int lossless, float distance, int effort, size_t* out_len) {
  *out_len = 0;
  last_error[0] = 0;
  JxlEncoder* enc = JxlEncoderCreate(NULL);
  if (!enc) { fail("Cannot start the JPEG XL encoder"); return NULL; }
  JxlEncoderSetCms(enc, *JxlGetDefaultCms());
  JxlBasicInfo info;
  JxlEncoderInitBasicInfo(&info);
  info.xsize = (uint32_t)w; info.ysize = (uint32_t)h;
  info.bits_per_sample = 8; info.exponent_bits_per_sample = 0;
  info.num_color_channels = 3;
  info.num_extra_channels = alpha ? 1 : 0;
  info.alpha_bits = alpha ? 8 : 0;
  info.uses_original_profile = lossless ? JXL_TRUE : JXL_FALSE;
  uint8_t* rgb = NULL;
  uint8_t* out = NULL;
  if (JxlEncoderSetBasicInfo(enc, &info) != JXL_ENC_SUCCESS) { fail("The picture size or kind is not accepted"); goto done; }
  JxlColorEncoding ce;
  JxlColorEncodingSetToSRGB(&ce, JXL_FALSE);
  if (JxlEncoderSetColorEncoding(enc, &ce) != JXL_ENC_SUCCESS) { fail("Cannot set the colours (sRGB)"); goto done; }
  JxlEncoderFrameSettings* fs = JxlEncoderFrameSettingsCreate(enc, NULL);
  if (lossless) {
    JxlEncoderSetFrameDistance(fs, 0.0f);
    if (JxlEncoderSetFrameLossless(fs, JXL_TRUE) != JXL_ENC_SUCCESS) { fail("Lossless is not available"); goto done; }
  } else {
    if (distance < 0.01f) distance = 0.01f;
    if (distance > 25.0f) distance = 25.0f;
    if (JxlEncoderSetFrameDistance(fs, distance) != JXL_ENC_SUCCESS) { fail("That quality is not accepted"); goto done; }
    if (alpha) JxlEncoderSetExtraChannelDistance(fs, 0, 0.0f); // see-through parts stay exact
  }
  if (effort < 1) effort = 1;
  if (effort > 9) effort = 9;
  JxlEncoderFrameSettingsSetOption(fs, JXL_ENC_FRAME_SETTING_EFFORT, effort);
  JxlPixelFormat pf = { alpha ? 4u : 3u, JXL_TYPE_UINT8, JXL_NATIVE_ENDIAN, 0 };
  const uint8_t* px = rgba;
  size_t n = (size_t)w * (size_t)h, size = n * (alpha ? 4 : 3);
  if (!alpha) {
    rgb = (uint8_t*)malloc(n * 3);
    if (!rgb) { fail("Out of memory"); goto done; }
    for (size_t i = 0; i < n; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
    px = rgb;
  }
  if (JxlEncoderAddImageFrame(fs, &pf, px, size) != JXL_ENC_SUCCESS) { fail("Cannot add the picture"); goto done; }
  JxlEncoderCloseInput(enc);
  size_t cap = 1 << 16;
  out = (uint8_t*)malloc(cap);
  if (!out) { fail("Out of memory"); goto done; }
  uint8_t* next = out;
  size_t avail = cap;
  JxlEncoderStatus st;
  while ((st = JxlEncoderProcessOutput(enc, &next, &avail)) == JXL_ENC_NEED_MORE_OUTPUT) {
    size_t used = (size_t)(next - out);
    cap *= 2;
    uint8_t* bigger = (uint8_t*)realloc(out, cap);
    if (!bigger) { fail("Out of memory"); free(out); out = NULL; goto done; }
    out = bigger; next = out + used; avail = cap - used;
  }
  if (st != JXL_ENC_SUCCESS) { fail("The JPEG XL encoder failed"); free(out); out = NULL; goto done; }
  *out_len = (size_t)(next - out);
done:
  if (rgb) free(rgb);
  JxlEncoderDestroy(enc);
  return out;
}

/*
 * Decode the first frame of a JPEG XL file to 8-bit RGBA in sRGB.
 * info[0] = width, info[1] = height, info[2] = has alpha, info[3] = bits per sample,
 * info[4] = frames (1 for a still picture; animations give their first frame).
 */
EMSCRIPTEN_KEEPALIVE uint8_t* jxl_decode(const uint8_t* data, size_t len, int32_t* info) {
  last_error[0] = 0;
  JxlDecoder* dec = JxlDecoderCreate(NULL);
  if (!dec) { fail("Cannot start the JPEG XL decoder"); return NULL; }
  uint8_t* buf = NULL;
  JxlBasicInfo bi;
  memset(&bi, 0, sizeof bi);
  JxlPixelFormat pf = { 4, JXL_TYPE_UINT8, JXL_NATIVE_ENDIAN, 0 };
  int frames = 0, done = 0;
  JxlDecoderSetCms(dec, *JxlGetDefaultCms());
  if (JxlDecoderSubscribeEvents(dec, JXL_DEC_BASIC_INFO | JXL_DEC_COLOR_ENCODING | JXL_DEC_FULL_IMAGE) != JXL_DEC_SUCCESS) { fail("Decoder setup failed"); goto bad; }
  JxlDecoderSetInput(dec, data, len);
  JxlDecoderCloseInput(dec);
  while (!done) {
    JxlDecoderStatus st = JxlDecoderProcessInput(dec);
    switch (st) {
      case JXL_DEC_ERROR: fail("This JPEG XL file is damaged or not supported"); goto bad;
      case JXL_DEC_NEED_MORE_INPUT: fail("This JPEG XL file is cut short"); goto bad;
      case JXL_DEC_BASIC_INFO:
        if (JxlDecoderGetBasicInfo(dec, &bi) != JXL_DEC_SUCCESS) { fail("Cannot read the picture size"); goto bad; }
        if ((uint64_t)bi.xsize * bi.ysize > 268435456ull) { fail("The picture is too large"); goto bad; }
        break;
      case JXL_DEC_COLOR_ENCODING: {
        // always sRGB out (the colour management converts other colour spaces)
        JxlColorEncoding srgb;
        JxlColorEncodingSetToSRGB(&srgb, JXL_FALSE);
        JxlDecoderSetOutputColorProfile(dec, &srgb, NULL, 0);
        break;
      }
      case JXL_DEC_NEED_IMAGE_OUT_BUFFER: {
        size_t sz = 0;
        if (JxlDecoderImageOutBufferSize(dec, &pf, &sz) != JXL_DEC_SUCCESS) { fail("Cannot size the picture"); goto bad; }
        if (!buf) buf = (uint8_t*)malloc(sz);
        if (!buf) { fail("Out of memory"); goto bad; }
        if (JxlDecoderSetImageOutBuffer(dec, &pf, buf, sz) != JXL_DEC_SUCCESS) { fail("Cannot set the picture buffer"); goto bad; }
        break;
      }
      case JXL_DEC_FULL_IMAGE:
        frames++;
        done = 1; // the first frame is enough
        break;
      case JXL_DEC_SUCCESS:
        done = 1;
        break;
      default:
        break;
    }
  }
  if (!buf || !frames) { fail("No picture in the file"); goto bad; }
  info[0] = (int32_t)bi.xsize; info[1] = (int32_t)bi.ysize; info[2] = bi.alpha_bits ? 1 : 0;
  info[3] = (int32_t)bi.bits_per_sample; info[4] = bi.have_animation ? 2 : 1;
  JxlDecoderDestroy(dec);
  return buf;
bad:
  if (buf) free(buf);
  JxlDecoderDestroy(dec);
  return NULL;
}
