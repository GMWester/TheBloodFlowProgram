/*
 * Audio tracks for BleedingGallery: a small C wrapper over FFmpeg's libavformat, libavcodec
 * and libswresample (LGPL-2.1-or-later), compiled to WebAssembly. Opens an audio file (AC-3,
 * E-AC-3, DTS, TrueHD, AAC, MP3, FLAC, Opus, Vorbis, PCM; raw or in MKA/MP4/Ogg/WAV), seeks,
 * and decodes it to interleaved stereo float samples at the sound device's rate. The file is
 * read through Module.readAt(buffer, size, position) (HTTP ranges or a Blob, in the worker).
 * This wrapper: GPL-2.0-only (part of BleedingGallery).
 */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libswresample/swresample.h>
#include <libavutil/channel_layout.h>
#include <libavutil/opt.h>

EM_JS(int, js_read, (uint8_t *buf, int size, double pos), {
  return Module.readAt(buf, size, pos);
});

static struct {
  AVFormatContext *fmt;
  AVIOContext *io;
  AVCodecContext *dec;
  SwrContext *swr;
  AVPacket *pkt;
  AVFrame *frame;
  int stream;
  int rate;
  int64_t size, pos;
  float *out;
  int cap;
  double next_t;      /* time of the next sample to come out */
  int eof;
  char codec[64];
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

EMSCRIPTEN_KEEPALIVE void ffa_close(void) {
  if (S.swr) swr_free(&S.swr);
  if (S.dec) avcodec_free_context(&S.dec);
  if (S.fmt) avformat_close_input(&S.fmt);
  if (S.io) { av_freep(&S.io->buffer); avio_context_free(&S.io); }
  if (S.pkt) av_packet_free(&S.pkt);
  if (S.frame) av_frame_free(&S.frame);
  free(S.out);
  memset(&S, 0, sizeof S);
}

static int make_swr(void) {
  AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
  if (S.swr) swr_free(&S.swr);
  if (S.dec->ch_layout.order == AV_CHANNEL_ORDER_UNSPEC) av_channel_layout_default(&S.dec->ch_layout, S.dec->ch_layout.nb_channels);
  if (swr_alloc_set_opts2(&S.swr, &stereo, AV_SAMPLE_FMT_FLT, S.rate, &S.dec->ch_layout, S.dec->sample_fmt, S.dec->sample_rate, 0, NULL) < 0) return -1;
  return swr_init(S.swr) < 0 ? -1 : 0;
}

/* Open a file of `size` bytes; `track`: which audio track (0 = the main one). 0 = ok. */
EMSCRIPTEN_KEEPALIVE int ffa_open(double size, int rate, int track) {
  ffa_close();
  S.size = (int64_t)size;
  S.rate = rate > 0 ? rate : 48000;
  unsigned char *buf = av_malloc(1 << 16);
  S.io = avio_alloc_context(buf, 1 << 16, 0, NULL, read_cb, NULL, seek_cb);
  S.fmt = avformat_alloc_context();
  if (!S.io || !S.fmt) return -1;
  S.fmt->pb = S.io;
  S.fmt->flags |= AVFMT_FLAG_CUSTOM_IO;
  if (avformat_open_input(&S.fmt, NULL, NULL, NULL) < 0) return -2;
  if (avformat_find_stream_info(S.fmt, NULL) < 0) return -3;
  int n = 0, want = -1;
  for (unsigned i = 0; i < S.fmt->nb_streams; i++) {
    if (S.fmt->streams[i]->codecpar->codec_type != AVMEDIA_TYPE_AUDIO) continue;
    if (n == track) want = (int)i;
    n++;
  }
  if (want < 0) want = av_find_best_stream(S.fmt, AVMEDIA_TYPE_AUDIO, -1, -1, NULL, 0);
  if (want < 0) return -4;
  S.stream = want;
  AVStream *st = S.fmt->streams[want];
  const AVCodec *codec = avcodec_find_decoder(st->codecpar->codec_id);
  if (!codec) return -5;
  snprintf(S.codec, sizeof S.codec, "%s", codec->name);
  S.dec = avcodec_alloc_context3(codec);
  if (!S.dec || avcodec_parameters_to_context(S.dec, st->codecpar) < 0) return -6;
  if (avcodec_open2(S.dec, codec, NULL) < 0) return -7;
  for (unsigned i = 0; i < S.fmt->nb_streams; i++) if ((int)i != want) S.fmt->streams[i]->discard = AVDISCARD_ALL;
  S.pkt = av_packet_alloc();
  S.frame = av_frame_alloc();
  if (make_swr() < 0) return -8;
  S.next_t = 0;
  return 0;
}

/* info[0] duration (s), [1] sample rate, [2] channels, [3] audio tracks, [4] bit rate. */
EMSCRIPTEN_KEEPALIVE void ffa_info(double *info) {
  int n = 0;
  for (unsigned i = 0; i < S.fmt->nb_streams; i++) if (S.fmt->streams[i]->codecpar->codec_type == AVMEDIA_TYPE_AUDIO) n++;
  AVStream *st = S.fmt->streams[S.stream];
  double d = S.fmt->duration > 0 ? S.fmt->duration / (double)AV_TIME_BASE : st->duration > 0 ? st->duration * av_q2d(st->time_base) : 0;
  info[0] = d; info[1] = S.dec->sample_rate; info[2] = S.dec->ch_layout.nb_channels; info[3] = n; info[4] = (double)S.dec->bit_rate;
}
EMSCRIPTEN_KEEPALIVE const char *ffa_codec(void) { return S.codec; }

EMSCRIPTEN_KEEPALIVE int ffa_seek(double t) {
  if (t < 0) t = 0;
  int64_t ts = (int64_t)(t * AV_TIME_BASE);
  if (av_seek_frame(S.fmt, -1, ts, AVSEEK_FLAG_BACKWARD) < 0) av_seek_frame(S.fmt, -1, ts, AVSEEK_FLAG_BACKWARD | AVSEEK_FLAG_ANY);
  avcodec_flush_buffers(S.dec);
  make_swr();
  S.eof = 0;
  S.next_t = -1; /* taken from the first frame */
  return 0;
}

static int grow(int frames) {
  if (frames <= S.cap) return 0;
  float *p = realloc(S.out, (size_t)frames * 2 * sizeof(float));
  if (!p) return -1;
  S.out = p; S.cap = frames;
  return 0;
}

/*
 * Decode at least `want` stereo frames (or to the end). Returns the frames written to
 * ffa_buffer(); *t gets the time of the first one. 0 at the end, < 0 on errors.
 */
EMSCRIPTEN_KEEPALIVE int ffa_decode(int want, double *t) {
  int got = 0;
  *t = S.next_t;
  while (got < want) {
    int r = avcodec_receive_frame(S.dec, S.frame);
    if (r == 0) {
      AVStream *st = S.fmt->streams[S.stream];
      if (S.next_t < 0) {
        int64_t ts = S.frame->best_effort_timestamp;
        S.next_t = ts != AV_NOPTS_VALUE ? ts * av_q2d(st->time_base) : 0;
        if (got == 0) *t = S.next_t;
      }
      int max = swr_get_out_samples(S.swr, S.frame->nb_samples);
      if (grow(got + max) < 0) return -1;
      uint8_t *dst = (uint8_t *)(S.out + got * 2);
      int n = swr_convert(S.swr, &dst, max, (const uint8_t **)S.frame->extended_data, S.frame->nb_samples);
      av_frame_unref(S.frame);
      if (n > 0) { got += n; }
      continue;
    }
    if (r == AVERROR_EOF) break;
    if (r != AVERROR(EAGAIN)) return -2;
    if (S.eof) { avcodec_send_packet(S.dec, NULL); continue; }
    r = av_read_frame(S.fmt, S.pkt);
    if (r < 0) { S.eof = 1; continue; }
    if (S.pkt->stream_index == S.stream) avcodec_send_packet(S.dec, S.pkt); /* damaged packets are skipped */
    av_packet_unref(S.pkt);
  }
  if (got > 0) {
    if (*t < 0) *t = 0;
    S.next_t = *t + got / (double)S.rate;
  }
  return got;
}
EMSCRIPTEN_KEEPALIVE float *ffa_buffer(void) { return S.out; }
EMSCRIPTEN_KEEPALIVE void *ffa_malloc(int n) { return malloc((size_t)n); }
EMSCRIPTEN_KEEPALIVE void ffa_free(void *p) { free(p); }
