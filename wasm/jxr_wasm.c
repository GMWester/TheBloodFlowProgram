/*
 * JPEG XR in WebAssembly for BloodConvert: encode RGBA pixels (lossless or lossy) and decode
 * JPEG XR files to RGBA, with jxrlib (Microsoft, BSD 2-Clause). Licensed GPL-2.0-only.
 *
 * jxr_encode(rgba, w, h, alpha, quality, outLen) -> malloc'ed JPEG XR bytes or 0
 *   quality: 1.0 = lossless; 0 < quality < 1 = lossy, the same scale and tables as jxrlib's
 *   JxrEncApp (-q): from 0.5 up 4:4:4 colour, below 4:2:0.
 * jxr_decode(bytes, len, info) -> malloc'ed RGBA (w*h*4) or 0; info[0..3] = w, h, had alpha,
 *   source bits per channel (16 and 32 bit images are reduced to 8, floats tone-mapped).
 */
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <emscripten/emscripten.h>
#include "JXRGlue.h"

/* quality tables from jxrlib's JxrEncApp.c (optimized for PSNR): Y, U, V, YHP, UHP, VHP */
static const int QPS_420[11][6] = {
    { 66, 65, 70, 72, 72, 77 }, { 59, 58, 63, 64, 63, 68 }, { 52, 51, 57, 56, 56, 61 },
    { 48, 48, 54, 51, 50, 55 }, { 43, 44, 48, 46, 46, 49 }, { 37, 37, 42, 38, 38, 43 },
    { 26, 28, 31, 27, 28, 31 }, { 16, 17, 22, 16, 17, 21 }, { 10, 11, 13, 10, 10, 13 },
    {  5,  5,  6,  5,  5,  6 }, {  2,  2,  3,  2,  2,  2 }
};
static const int QPS_8[12][6] = {
    { 67, 79, 86, 72, 90, 98 }, { 59, 74, 80, 64, 83, 89 }, { 53, 68, 75, 57, 76, 83 },
    { 49, 64, 71, 53, 70, 77 }, { 45, 60, 67, 48, 67, 74 }, { 40, 56, 62, 42, 59, 66 },
    { 33, 49, 55, 35, 51, 58 }, { 27, 44, 49, 28, 45, 50 }, { 20, 36, 42, 20, 38, 44 },
    { 13, 27, 34, 13, 28, 34 }, {  7, 17, 21,  8, 17, 21 }, {  2,  5,  6,  2,  5,  6 }
};

static int last_error = 0;

/* the encoder writes the image when it is released and goes back to fill in the header:
   the length of the file is the furthest byte written */
static size_t max_written = 0;
static ERR (*mem_write)(struct WMPStream *, const void *, size_t) = 0;
static ERR tracked_write(struct WMPStream *s, const void *pv, size_t cb)
{
    size_t p = 0;
    s->GetPos(s, &p);
    if (p + cb > max_written) max_written = p + cb;
    return mem_write(s, pv, cb);
}
EMSCRIPTEN_KEEPALIVE int jxr_last_error(void) { return last_error; }

EMSCRIPTEN_KEEPALIVE
unsigned char *jxr_encode(const unsigned char *rgba, int w, int h, int alpha, float quality, int *outLen)
{
    ERR err = WMP_errSuccess;
    PKCodecFactory *pCodecFactory = NULL;
    PKImageEncode *pEncoder = NULL;
    struct WMPStream *pStream = NULL;
    CWMIStrCodecParam scp;
    unsigned char *pixels = NULL, *out = NULL;
    size_t cap = (size_t)w * h * (alpha ? 4 : 3) * 2 + 65536, pos = 0;
    int stride = w * (alpha ? 4 : 3), i;

    last_error = 0;
    *outLen = 0;
    out = (unsigned char *)malloc(cap);
    if (!out) { last_error = -100; return 0; }
    if (!alpha) {
        /* 24 bpp RGB from RGBA */
        pixels = (unsigned char *)malloc((size_t)w * h * 3);
        if (!pixels) { free(out); last_error = -100; return 0; }
        for (i = 0; i < w * h; i++) {
            pixels[i * 3] = rgba[i * 4];
            pixels[i * 3 + 1] = rgba[i * 4 + 1];
            pixels[i * 3 + 2] = rgba[i * 4 + 2];
        }
    }

    Call(CreateWS_Memory(&pStream, out, cap));
    max_written = 0;
    mem_write = pStream->Write;
    pStream->Write = tracked_write;
    Call(PKCreateCodecFactory(&pCodecFactory, WMP_SDK_VERSION));
    Call(pCodecFactory->CreateCodec(&IID_PKImageWmpEncode, (void **)&pEncoder));

    memset(&scp, 0, sizeof(scp));
    scp.bVerbose = FALSE;
    scp.cfColorFormat = YUV_444;
    scp.bdBitDepth = BD_LONG;
    scp.bfBitstreamFormat = FREQUENCY;
    scp.bProgressiveMode = TRUE;
    scp.olOverlap = OL_ONE;
    scp.cNumOfSliceMinus1H = scp.cNumOfSliceMinus1V = 0;
    scp.sbSubband = SB_ALL;
    scp.uAlphaMode = alpha ? 2 : 0;
    scp.uiDefaultQPIndex = 1;
    scp.uiDefaultQPIndexAlpha = 1;
    Call(pEncoder->Initialize(pEncoder, pStream, &scp, sizeof(scp)));

    if (quality < 1.0f) {
        int qi;
        float qf;
        const int *q;
        if (quality < 0.f) quality = 0.f;
        pEncoder->WMP.wmiSCP.olOverlap = (quality >= 0.5f || w < 2 * MB_WIDTH_PIXEL) ? OL_ONE : OL_TWO;
        pEncoder->WMP.wmiSCP.cfColorFormat = quality >= 0.5f ? YUV_444 : YUV_420;
        if (quality > 0.8f && pEncoder->WMP.wmiSCP.cfColorFormat == YUV_444)
            quality = 0.8f + (quality - 0.8f) * 1.5f;
        qi = (int)(10.f * quality);
        qf = 10.f * quality - (float)qi;
        if (pEncoder->WMP.wmiSCP.cfColorFormat == YUV_420) { if (qi > 9) { qi = 9; qf = 1.f; } q = QPS_420[qi]; }
        else { if (qi > 10) { qi = 10; qf = 1.f; } q = QPS_8[qi]; }
        pEncoder->WMP.wmiSCP.uiDefaultQPIndex = (U8)(0.5f + (float)q[0] * (1.f - qf) + (float)q[6] * qf);
        pEncoder->WMP.wmiSCP.uiDefaultQPIndexU = (U8)(0.5f + (float)q[1] * (1.f - qf) + (float)q[7] * qf);
        pEncoder->WMP.wmiSCP.uiDefaultQPIndexV = (U8)(0.5f + (float)q[2] * (1.f - qf) + (float)q[8] * qf);
        pEncoder->WMP.wmiSCP.uiDefaultQPIndexYHP = (U8)(0.5f + (float)q[3] * (1.f - qf) + (float)q[9] * qf);
        pEncoder->WMP.wmiSCP.uiDefaultQPIndexUHP = (U8)(0.5f + (float)q[4] * (1.f - qf) + (float)q[10] * qf);
        pEncoder->WMP.wmiSCP.uiDefaultQPIndexVHP = (U8)(0.5f + (float)q[5] * (1.f - qf) + (float)q[11] * qf);
    }
    if (pEncoder->WMP.wmiSCP.uAlphaMode == 2)
        pEncoder->WMP.wmiSCP_Alpha.uiDefaultQPIndex = 1; /* the alpha plane always stays exact */

    Call(pEncoder->SetPixelFormat(pEncoder, alpha ? GUID_PKPixelFormat32bppRGBA : GUID_PKPixelFormat24bppRGB));
    Call(pEncoder->SetSize(pEncoder, w, h));
    Call(pEncoder->SetResolution(pEncoder, 96.f, 96.f));
    Call(pEncoder->WritePixels(pEncoder, h, alpha ? (U8 *)rgba : pixels, stride));
    /* releasing the encoder finishes the file (and closes the stream) */
    Call(pEncoder->Release(&pEncoder));
    pEncoder = NULL;
    pStream = NULL;
    pos = max_written;
    FailIf(pos == 0 || pos >= cap, WMP_errBufferOverflow);
    *outLen = (int)pos;

Cleanup:
    if (pEncoder) pEncoder->Release(&pEncoder);
    else if (pStream) pStream->Close(&pStream);
    if (pCodecFactory) pCodecFactory->Release(&pCodecFactory);
    if (pixels) free(pixels);
    if (Failed(err)) { last_error = (int)err; free(out); *outLen = 0; return 0; }
    return out;
}

static float half2float(unsigned short h)
{
    unsigned s = (h >> 15) & 1, e = (h >> 10) & 31, m = h & 1023;
    float v;
    if (e == 0) v = (float)m / 1024.f / 16384.f;
    else if (e == 31) v = m ? 0.f : 65504.f;
    else v = ldexpf(1.f + (float)m / 1024.f, (int)e - 15);
    return s ? -v : v;
}
static unsigned char tone(float v)
{
    /* scene-linear (scRGB) to sRGB 8 bit: simple Reinhard above 1, then the sRGB curve */
    if (!(v > 0.f)) return 0;
    if (v > 1.f) v = v / (1.f + (v - 1.f) * 0.5f);
    if (v > 1.f) v = 1.f;
    v = v <= 0.0031308f ? v * 12.92f : 1.055f * powf(v, 1.f / 2.4f) - 0.055f;
    return (unsigned char)(v * 255.f + 0.5f);
}

EMSCRIPTEN_KEEPALIVE
unsigned char *jxr_decode(const unsigned char *data, int len, int *info)
{
    ERR err = WMP_errSuccess;
    PKCodecFactory *pCodecFactory = NULL;
    PKImageDecode *pDecoder = NULL;
    struct WMPStream *pStream = NULL;
    PKPixelInfo PI;
    PKRect rect = {0, 0, 0, 0};
    unsigned char *native = NULL, *out = NULL;
    size_t bpp, stride;
    int x, y, ch, bits, isFloat, isHalf, isBGR, hasAlpha, gray;

    last_error = 0;
    Call(CreateWS_Memory(&pStream, (void *)data, (size_t)len));
    Call(PKCreateCodecFactory(&pCodecFactory, WMP_SDK_VERSION));
    Call(pCodecFactory->CreateCodec(&IID_PKImageWmpDecode, (void **)&pDecoder));
    Call(pDecoder->Initialize(pDecoder, pStream));
    pDecoder->fStreamOwner = !0; /* the decoder closes the stream */
    pStream = NULL;

    PI.pGUIDPixFmt = &pDecoder->guidPixFormat;
    Call(PixelFormatLookup(&PI, LOOKUP_FORWARD));
    Call(pDecoder->GetSize(pDecoder, &rect.Width, &rect.Height));
    hasAlpha = !!(PI.grBit & PK_pixfmtHasAlpha);
    pDecoder->WMP.wmiSCP.uAlphaMode = hasAlpha ? 2 : 0;
    ch = (int)PI.cChannel;
    bits = (int)PI.uBitsPerSample;
    isHalf = PI.bdBitDepth == BD_16F;
    isFloat = PI.bdBitDepth == BD_32F;
    isBGR = !!(PI.grBit & PK_pixfmtBGR);
    gray = PI.cfColorFormat == Y_ONLY;
    FailIf(PI.cfColorFormat == CMYK || PI.cfColorFormat == NCOMPONENT, WMP_errUnsupportedFormat);
    FailIf(PI.bdBitDepth != BD_8 && PI.bdBitDepth != BD_16 && PI.bdBitDepth != BD_16F && PI.bdBitDepth != BD_32F, WMP_errUnsupportedFormat);

    bpp = (PI.cbitUnit + 7) / 8;
    stride = ((size_t)rect.Width * bpp + 127) & ~(size_t)127;
    native = (unsigned char *)calloc(stride, (size_t)rect.Height + 16);
    out = (unsigned char *)malloc((size_t)rect.Width * rect.Height * 4);
    FailIf(!native || !out, WMP_errOutOfMemory);
    Call(pDecoder->Copy(pDecoder, &rect, native, (U32)stride));

    for (y = 0; y < rect.Height; y++) {
        const unsigned char *row = native + (size_t)y * stride;
        unsigned char *o = out + (size_t)y * rect.Width * 4;
        for (x = 0; x < rect.Width; x++) {
            float v[4] = {0, 0, 0, 1};
            int c, n = ch < 4 ? ch : 4;
            for (c = 0; c < n; c++) {
                if (bits == 8) v[c] = row[x * bpp + c] / 255.f;
                else if (isHalf) v[c] = half2float(((const unsigned short *)(row + x * bpp))[c]);
                else if (isFloat) v[c] = ((const float *)(row + x * bpp))[c];
                else v[c] = ((const unsigned short *)(row + x * bpp))[c] / 65535.f;
            }
            if (gray) v[1] = v[2] = v[0];
            if (isBGR && !gray) { float t = v[0]; v[0] = v[2]; v[2] = t; }
            for (c = 0; c < 3; c++) {
                if (isHalf || isFloat) o[x * 4 + c] = tone(v[c]);
                else { float f = v[c] < 0 ? 0 : v[c] > 1 ? 1 : v[c]; o[x * 4 + c] = (unsigned char)(f * 255.f + 0.5f); }
            }
            if (hasAlpha && ch >= 4) { float a = v[3] < 0 ? 0 : v[3] > 1 ? 1 : v[3]; o[x * 4 + 3] = (unsigned char)(a * 255.f + 0.5f); }
            else o[x * 4 + 3] = 255;
        }
    }
    info[0] = rect.Width;
    info[1] = rect.Height;
    info[2] = hasAlpha;
    info[3] = isHalf ? 16 : isFloat ? 32 : bits;

Cleanup:
    if (pDecoder) pDecoder->Release(&pDecoder);
    if (pStream) pStream->Close(&pStream);
    if (pCodecFactory) pCodecFactory->Release(&pCodecFactory);
    if (native) free(native);
    if (Failed(err)) { last_error = (int)err; if (out) free(out); return 0; }
    return out;
}

EMSCRIPTEN_KEEPALIVE void jxr_free(void *p) { free(p); }
EMSCRIPTEN_KEEPALIVE void *jxr_malloc(int n) { return malloc((size_t)n); }
