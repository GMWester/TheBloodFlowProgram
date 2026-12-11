/*
 * JPEG XL pictures for BleedingGallery: the decoder of libjxl (BSD-3-Clause) compiled to
 * WebAssembly, decoding to 8-bit RGBA in sRGB (the first frame of animations). This wrapper:
 * GPL-2.0-only (part of BleedingGallery; the same decoder as BloodConvert's wasm/jxl_wasm.c).
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <emscripten.h>
#include <jxl/decode.h>
#include <jxl/cms.h>
#include <jxl/color_encoding.h>

static char last_error[256];
static void fail(const char* msg) { snprintf(last_error, sizeof last_error, "%s", msg); }

EMSCRIPTEN_KEEPALIVE const char* jxl_last_error(void) { return last_error; }
EMSCRIPTEN_KEEPALIVE void* jxl_malloc(size_t n) { return malloc(n); }
EMSCRIPTEN_KEEPALIVE void jxl_free(void* p) { free(p); }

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
        memset(&srgb, 0, sizeof srgb);
        srgb.color_space = JXL_COLOR_SPACE_RGB;
        srgb.white_point = JXL_WHITE_POINT_D65;
        srgb.primaries = JXL_PRIMARIES_SRGB;
        srgb.transfer_function = JXL_TRANSFER_FUNCTION_SRGB;
        srgb.rendering_intent = JXL_RENDERING_INTENT_PERCEPTUAL;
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
