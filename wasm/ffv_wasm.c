/*
 * Videos for BleedingGallery: a small C wrapper over FFmpeg's libavformat, libavcodec,
 * libswscale and libswresample (LGPL-2.1-or-later), compiled to WebAssembly. It opens a video
 * file read through Module.readAt(buffer, size, position), tells its streams, and then gives,
 * one at a time: the video's coded packets (for the web view's own hardware decoders,
 * WebCodecs), or its pictures decoded here (8-bit I420) when the web view cannot decode them,
 * and its sound as stereo float samples at the sound device's rate.
 * This wrapper: GPL-2.0-only (part of BleedingGallery).
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <emscripten.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libswscale/swscale.h>
#include <libswresample/swresample.h>
#include <libavutil/channel_layout.h>
#include <libavutil/display.h>
#include <libavutil/imgutils.h>
#include <libavutil/opt.h>

EM_JS(int, js_read, (uint8_t *buf, int size, double pos), {
  return Module.readAt(buf, size, pos);
});

static struct {
  AVFormatContext *fmt;
  AVIOContext *io;
  int64_t size, pos;
  int vs, as, soft, rate;
  AVCodecContext *vdec, *adec;
  SwrContext *swr;
  struct SwsContext *sws;
  int sws_w, sws_h, sws_f;
  AVPacket *pkt;
  AVFrame *vframe, *aframe;
  int vpending, apending, eof, flushed;
  /* what ffv_next gave last */
  double pts, dur;
  int key, len, w, h;
  uint8_t *pbuf; int pcap;     /* coded packet */
  uint8_t *ibuf; int icap;     /* I420 picture */
  float *abuf; int acap;       /* stereo samples */
  double anext;                /* time of the next sample */
  double araw;                 /* the time the last sound piece came with */
  double vnext;                /* time of the next picture, for streams without times (raw H.264 …) */
  double t0;                   /* the file's start time: every time given is counted from it */
  int64_t data0;               /* where the coded data starts (byte), for formats seeked by bytes */
} S;

static int read_cb(void *opaque, uint8_t *buf, int size) {
  (void)opaque;
  if (S.pos >= S.size) return AVERROR_EOF;
  int n = js_read(buf, size, (double)S.pos);
  if (n <= 0) return AVERROR_EOF;
  S.pos += n;
  return n;
}
static int64_t seek_cb(void *opaque, int64_t offset, int whence) {
  (void)opaque;
  if (whence & AVSEEK_SIZE) return S.size;
  whence &= ~AVSEEK_FORCE;
  int64_t p = whence == SEEK_SET ? offset : whence == SEEK_CUR ? S.pos + offset : whence == SEEK_END ? S.size + offset : -1;
  if (p < 0) return -1;
  S.pos = p;
  return p;
}

EMSCRIPTEN_KEEPALIVE void ffv_close(void) {
  if (S.swr) swr_free(&S.swr);
  if (S.sws) sws_freeContext(S.sws);
  if (S.vdec) avcodec_free_context(&S.vdec);
  if (S.adec) avcodec_free_context(&S.adec);
  if (S.fmt) avformat_close_input(&S.fmt);
  if (S.io) { av_freep(&S.io->buffer); avio_context_free(&S.io); }
  if (S.pkt) av_packet_free(&S.pkt);
  if (S.vframe) av_frame_free(&S.vframe);
  if (S.aframe) av_frame_free(&S.aframe);
  free(S.pbuf); free(S.ibuf); free(S.abuf);
  memset(&S, 0, sizeof S);
}

/* Open a file of `size` bytes: the number of streams, or < 0. */
EMSCRIPTEN_KEEPALIVE int ffv_open(double size) {
  ffv_close();
  av_log_set_level(AV_LOG_QUIET);
  S.vs = S.as = -1;
  S.size = (int64_t)size;
  unsigned char *buf = av_malloc(1 << 16);
  S.io = avio_alloc_context(buf, 1 << 16, 0, NULL, read_cb, NULL, seek_cb);
  S.fmt = avformat_alloc_context();
  if (!S.io || !S.fmt) return -1;
  S.fmt->pb = S.io;
  S.fmt->flags |= AVFMT_FLAG_CUSTOM_IO;
  if (avformat_open_input(&S.fmt, NULL, NULL, NULL) < 0) return -2;
  S.data0 = avio_tell(S.fmt->pb);
  if (S.data0 < 0) S.data0 = 0;
  if (avformat_find_stream_info(S.fmt, NULL) < 0) return -3;
  S.t0 = S.fmt->start_time != AV_NOPTS_VALUE && S.fmt->start_time > 0 ? S.fmt->start_time / (double)AV_TIME_BASE : 0;
  S.pkt = av_packet_alloc();
  S.vframe = av_frame_alloc();
  S.aframe = av_frame_alloc();
  return (int)S.fmt->nb_streams;
}

EMSCRIPTEN_KEEPALIVE double ffv_duration(void) {
  if (!S.fmt) return 0;
  if (S.fmt->duration > 0) return S.fmt->duration / (double)AV_TIME_BASE;
  /* no length in the file (RealAudio 1.0 …): from its size and bit rate */
  int64_t rate = S.fmt->bit_rate;
  if (rate <= 0) for (unsigned i = 0; i < S.fmt->nb_streams; i++) if (S.fmt->streams[i]->codecpar->bit_rate > 0) rate += S.fmt->streams[i]->codecpar->bit_rate;
  return rate > 0 && S.size > S.data0 ? (S.size - S.data0) * 8.0 / rate : 0;
}

/*
 * About stream i: o[0] kind (0 video, 1 sound, 2 other), [1] width, [2] height, [3] profile,
 * [4] level, [5] pixel format, [6] sample rate, [7] channels, [8] extradata bytes,
 * [9] rotation (degrees, clockwise), [10][11] sample aspect ratio, [12] frames per second,
 * [13] duration (s), [14] bits per sample, [15] 1 = default stream, [16] 1 = a cover picture.
 */
EMSCRIPTEN_KEEPALIVE void ffv_stream(int i, double *o) {
  memset(o, 0, 17 * sizeof(double));
  if (!S.fmt || i < 0 || i >= (int)S.fmt->nb_streams) { o[0] = 2; return; }
  AVStream *st = S.fmt->streams[i];
  AVCodecParameters *p = st->codecpar;
  o[0] = p->codec_type == AVMEDIA_TYPE_VIDEO ? 0 : p->codec_type == AVMEDIA_TYPE_AUDIO ? 1 : 2;
  o[1] = p->width; o[2] = p->height; o[3] = p->profile; o[4] = p->level; o[5] = p->format;
  o[6] = p->sample_rate; o[7] = p->ch_layout.nb_channels; o[8] = p->extradata_size;
  const AVPacketSideData *sd = av_packet_side_data_get(p->coded_side_data, p->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX);
  if (sd && sd->size >= 9 * 4) {
    double r = -av_display_rotation_get((const int32_t *)sd->data);
    if (r < 0) r += 360;
    o[9] = r;
  }
  o[10] = p->sample_aspect_ratio.num; o[11] = p->sample_aspect_ratio.den;
  o[12] = st->avg_frame_rate.den ? av_q2d(st->avg_frame_rate) : 0;
  o[13] = st->duration > 0 ? st->duration * av_q2d(st->time_base) : 0;
  o[14] = p->bits_per_raw_sample;
  o[15] = (st->disposition & AV_DISPOSITION_DEFAULT) ? 1 : 0;
  o[16] = (st->disposition & AV_DISPOSITION_ATTACHED_PIC) ? 1 : 0;
}
EMSCRIPTEN_KEEPALIVE const char *ffv_codec_name(int i) {
  if (!S.fmt || i < 0 || i >= (int)S.fmt->nb_streams) return "";
  return avcodec_get_name(S.fmt->streams[i]->codecpar->codec_id);
}
EMSCRIPTEN_KEEPALIVE uint8_t *ffv_extradata(int i) {
  if (!S.fmt || i < 0 || i >= (int)S.fmt->nb_streams) return NULL;
  return S.fmt->streams[i]->codecpar->extradata;
}
/* Whether this FFmpeg build can decode stream i itself. */
EMSCRIPTEN_KEEPALIVE int ffv_can_decode(int i) {
  if (!S.fmt || i < 0 || i >= (int)S.fmt->nb_streams) return 0;
  return avcodec_find_decoder(S.fmt->streams[i]->codecpar->codec_id) != NULL;
}

static int open_dec(int i, AVCodecContext **out) {
  AVStream *st = S.fmt->streams[i];
  const AVCodec *c = avcodec_find_decoder(st->codecpar->codec_id);
  if (!c) return -5;
  AVCodecContext *d = avcodec_alloc_context3(c);
  if (!d || avcodec_parameters_to_context(d, st->codecpar) < 0) return -6;
  d->pkt_timebase = st->time_base;
  if (avcodec_open2(d, c, NULL) < 0) { avcodec_free_context(&d); return -7; }
  *out = d;
  return 0;
}
static int make_swr(void) {
  AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
  if (S.swr) swr_free(&S.swr);
  if (S.adec->ch_layout.order == AV_CHANNEL_ORDER_UNSPEC) av_channel_layout_default(&S.adec->ch_layout, S.adec->ch_layout.nb_channels);
  if (swr_alloc_set_opts2(&S.swr, &stereo, AV_SAMPLE_FMT_FLT, S.rate, &S.adec->ch_layout, S.adec->sample_fmt, S.adec->sample_rate, 0, NULL) < 0) return -1;
  return swr_init(S.swr) < 0 ? -1 : 0;
}

/*
 * Choose the video stream vs and the sound stream as (-1: none), and whether the video is
 * decoded here (soft). rate: the sound device's sample rate. 0 = ok.
 */
EMSCRIPTEN_KEEPALIVE int ffv_select(int vs, int as, int soft, int rate) {
  if (!S.fmt) return -1;
  if (S.vdec) avcodec_free_context(&S.vdec);
  if (S.adec) avcodec_free_context(&S.adec);
  S.vs = vs; S.as = as; S.soft = soft; S.rate = rate > 0 ? rate : 48000;
  for (unsigned i = 0; i < S.fmt->nb_streams; i++) S.fmt->streams[i]->discard = ((int)i == vs || (int)i == as) ? AVDISCARD_DEFAULT : AVDISCARD_ALL;
  if (vs >= 0 && soft) { int r = open_dec(vs, &S.vdec); if (r < 0) return r; }
  if (as >= 0) { int r = open_dec(as, &S.adec); if (r < 0) return r - 10; if (make_swr() < 0) return -20; }
  S.vpending = S.apending = S.eof = S.flushed = 0;
  S.anext = -1; S.araw = -2; S.vnext = -1;
  return 0;
}

/* Go to time t (s): the next pictures start at the key frame at or before it. */
EMSCRIPTEN_KEEPALIVE int ffv_seek(double t) {
  if (!S.fmt) return -1;
  if (t < 0) t = 0;
  int64_t ts = (int64_t)((t + S.t0) * AV_TIME_BASE);
  int r = -1;
  /* the very start of a stream format without an index whose packets carry their own times
     (MPEG-TS, MPEG-PS) or none at all (raw streams): back to the first byte, or a seek by time lands
     just after the first key frame. Other formats (Matroska, AVI, ...) count times from where they
     read, so they seek by time. */
  int bytes_ok = !(S.fmt->iformat->flags & AVFMT_NO_BYTE_SEEK);
  if (t <= 0.001 && (S.fmt->iformat->flags & (AVFMT_TS_DISCONT | AVFMT_NOTIMESTAMPS)) && bytes_ok)
    r = av_seek_frame(S.fmt, -1, S.data0, AVSEEK_FLAG_BYTE);
  if (r < 0) r = av_seek_frame(S.fmt, -1, ts, AVSEEK_FLAG_BACKWARD);
  if (r < 0) r = av_seek_frame(S.fmt, -1, ts, AVSEEK_FLAG_BACKWARD | AVSEEK_FLAG_ANY);
  /* raw streams (H.264, HEVC … without times) cannot seek by time: back to the start at least */
  if (r < 0 && t <= 0.001 && bytes_ok) r = av_seek_frame(S.fmt, -1, S.data0, AVSEEK_FLAG_BYTE);
  if (S.vdec) avcodec_flush_buffers(S.vdec);
  if (S.adec) { avcodec_flush_buffers(S.adec); make_swr(); }
  S.vpending = S.apending = S.eof = S.flushed = 0;
  S.anext = -1; S.araw = -2; S.vnext = -1;
  return r < 0 ? -2 : 0;
}

static int grow(void **p, int *cap, int need) {
  if (need <= *cap) return 0;
  void *n = realloc(*p, (size_t)need);
  if (!n) return -1;
  *p = n; *cap = need;
  return 0;
}
static double frame_step(AVStream *st) {
  AVRational r = st->avg_frame_rate.num && st->avg_frame_rate.den ? st->avg_frame_rate : st->r_frame_rate;
  double fps = r.num && r.den ? av_q2d(r) : 0;
  return fps > 1 && fps < 1000 ? 1 / fps : 1 / 25.0;
}
/* A time for a picture without one: right after the one before. */
static double picture_time(double t, double dur, AVStream *st) {
  if (t < 0) t = S.vnext >= 0 ? S.vnext : 0;
  S.vnext = t + (dur > 0 ? dur : frame_step(st));
  return t;
}
static double frame_time(AVFrame *f, AVStream *st) {
  int64_t ts = f->best_effort_timestamp != AV_NOPTS_VALUE ? f->best_effort_timestamp : f->pts;
  return ts == AV_NOPTS_VALUE ? -1 : ts * av_q2d(st->time_base) - S.t0;
}
/* A decoded picture as 8-bit I420 in S.ibuf. */
static int to_i420(AVFrame *f) {
  int w = f->width, h = f->height, cw = (w + 1) / 2, ch = (h + 1) / 2, need = w * h + 2 * cw * ch;
  if (grow((void **)&S.ibuf, &S.icap, need) < 0) return -1;
  uint8_t *dst[4] = { S.ibuf, S.ibuf + w * h, S.ibuf + w * h + cw * ch, NULL };
  int ls[4] = { w, cw, cw, 0 };
  if ((f->format == AV_PIX_FMT_YUV420P || f->format == AV_PIX_FMT_YUVJ420P)) {
    for (int y = 0; y < h; y++) memcpy(dst[0] + y * w, f->data[0] + y * f->linesize[0], w);
    for (int y = 0; y < ch; y++) { memcpy(dst[1] + y * cw, f->data[1] + y * f->linesize[1], cw); memcpy(dst[2] + y * cw, f->data[2] + y * f->linesize[2], cw); }
  } else {
    if (!S.sws || S.sws_w != w || S.sws_h != h || S.sws_f != f->format) {
      if (S.sws) sws_freeContext(S.sws);
      S.sws = sws_getContext(w, h, f->format, w, h, AV_PIX_FMT_YUV420P, SWS_BILINEAR, NULL, NULL, NULL);
      S.sws_w = w; S.sws_h = h; S.sws_f = f->format;
      if (!S.sws) return -2;
    }
    sws_scale(S.sws, (const uint8_t *const *)f->data, f->linesize, 0, h, dst, ls);
  }
  S.w = w; S.h = h; S.len = need;
  return 0;
}

/*
 * The next thing in the file: 1 a coded video packet (ffv_data, S.len bytes), 2 a decoded
 * picture (ffv_data: I420, S.w x S.h), 3 sound (ffv_data: S.len stereo float frames),
 * 0 the end, < 0 an error. ffv_meta gives its time, length and key flag.
 */
EMSCRIPTEN_KEEPALIVE int ffv_next(void) {
  if (!S.fmt) return -1;
  for (;;) {
    if (S.vdec && S.vpending) {
      int r = avcodec_receive_frame(S.vdec, S.vframe);
      if (r == 0) {
        AVStream *st = S.fmt->streams[S.vs];
        S.dur = S.vframe->duration > 0 ? S.vframe->duration * av_q2d(st->time_base) : 0;
        S.pts = picture_time(frame_time(S.vframe, st), S.dur, st);
        S.key = (S.vframe->flags & AV_FRAME_FLAG_KEY) ? 1 : 0;
        r = to_i420(S.vframe);
        av_frame_unref(S.vframe);
        if (r < 0) return -3;
        return 2;
      }
      S.vpending = 0;
      if (r != AVERROR(EAGAIN) && r != AVERROR_EOF) return -4;
    }
    if (S.adec && S.apending) {
      int r = avcodec_receive_frame(S.adec, S.aframe);
      if (r == 0) {
        AVStream *st = S.fmt->streams[S.as];
        double t = frame_time(S.aframe, st);
        int max = swr_get_out_samples(S.swr, S.aframe->nb_samples);
        if (grow((void **)&S.abuf, &S.acap, max * 2 * (int)sizeof(float)) < 0) return -5;
        uint8_t *out = (uint8_t *)S.abuf;
        int n = swr_convert(S.swr, &out, max, (const uint8_t **)S.aframe->extended_data, S.aframe->nb_samples);
        av_frame_unref(S.aframe);
        if (n <= 0) continue;
        /* no time, or one that goes back (RealAudio 1.0 gives every piece time 0): the sound
           goes on from the piece before */
        double raw = t;
        if (t < 0 || (S.anext >= 0 && (t < S.anext - 0.05 || t == S.araw))) t = S.anext >= 0 ? S.anext : 0;
        S.araw = raw;
        S.pts = t; S.len = n; S.dur = n / (double)S.rate; S.key = 0;
        S.anext = t + S.dur;
        return 3;
      }
      S.apending = 0;
      if (r != AVERROR(EAGAIN) && r != AVERROR_EOF) return -6;
    }
    if (S.eof) {
      if (!S.flushed) {
        S.flushed = 1;
        if (S.vdec) { avcodec_send_packet(S.vdec, NULL); S.vpending = 1; }
        if (S.adec) { avcodec_send_packet(S.adec, NULL); S.apending = 1; }
        continue;
      }
      return 0;
    }
    int r = av_read_frame(S.fmt, S.pkt);
    if (r < 0) { S.eof = 1; continue; }
    int si = S.pkt->stream_index;
    if (si == S.vs && !S.soft) {
      AVStream *st = S.fmt->streams[si];
      int64_t ts = S.pkt->pts != AV_NOPTS_VALUE ? S.pkt->pts : S.pkt->dts;
      S.dur = S.pkt->duration > 0 ? S.pkt->duration * av_q2d(st->time_base) : 0;
      S.pts = picture_time(ts == AV_NOPTS_VALUE ? -1 : ts * av_q2d(st->time_base) - S.t0, S.dur, st);
      S.key = (S.pkt->flags & AV_PKT_FLAG_KEY) ? 1 : 0;
      if (grow((void **)&S.pbuf, &S.pcap, S.pkt->size) < 0) { av_packet_unref(S.pkt); return -7; }
      memcpy(S.pbuf, S.pkt->data, S.pkt->size);
      S.len = S.pkt->size;
      av_packet_unref(S.pkt);
      return 1;
    }
    if (si == S.vs && S.vdec) { avcodec_send_packet(S.vdec, S.pkt); S.vpending = 1; }
    else if (si == S.as && S.adec) { avcodec_send_packet(S.adec, S.pkt); S.apending = 1; }
    av_packet_unref(S.pkt);
  }
}
/* o[0] time (s), [1] length (s), [2] key, [3] bytes or sample frames, [4] width, [5] height. */
EMSCRIPTEN_KEEPALIVE void ffv_meta(double *o) { o[0] = S.pts; o[1] = S.dur; o[2] = S.key; o[3] = S.len; o[4] = S.w; o[5] = S.h; }
EMSCRIPTEN_KEEPALIVE uint8_t *ffv_packet(void) { return S.pbuf; }
EMSCRIPTEN_KEEPALIVE uint8_t *ffv_image(void) { return S.ibuf; }
EMSCRIPTEN_KEEPALIVE float *ffv_sound(void) { return S.abuf; }
EMSCRIPTEN_KEEPALIVE void *ffv_malloc(int n) { return malloc((size_t)n); }
EMSCRIPTEN_KEEPALIVE void ffv_free(void *p) { free(p); }
