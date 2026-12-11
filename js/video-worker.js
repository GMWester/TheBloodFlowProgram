/*!
 * BleedingGallery video worker: plays the videos the system's player cannot (other codecs,
 * containers or sound: HEVC, 10-bit H.264, MPEG-4/Xvid, MPEG-2, VC-1/WMV, AVI, MKV, AC-3, DTS …).
 * FFmpeg (lib/ffvideo.js, LGPL-2.1+, WebAssembly) reads the file by HTTP ranges (or a Blob) and
 * splits it into pictures and sound. Pictures go to the web view's own decoder (WebCodecs, in
 * hardware where the device has it) when it knows the codec, else FFmpeg decodes them here
 * (8-bit I420). Sound is decoded here to stereo float samples. Licensed GPL-2.0-only.
 *
 * Messages in:
 *   { op: 'open', url | blob, size }            -> { op: 'opened', info }
 *   { op: 'start', vs, as, rate, at }           decoding starts from time `at`
 *   { op: 'more', frames, soundUntil }          keep up to `frames` pictures and sound until then
 *   { op: 'seek', t, gen }                      from the key frame before t (pictures before t dropped)
 *   { op: 'close' }
 * Messages out:
 *   { op: 'frame', gen, t, dur, frame (VideoFrame) | i420: { w, h, data }, key }
 *   { op: 'sound', gen, t, pcm (interleaved stereo Float32Array) }
 *   { op: 'end', gen }, { op: 'error', message }
 */
/* global importScripts, FFVideoModule, FileReaderSync, VideoDecoder, EncodedVideoChunk */
(function () {
  'use strict';
  var M = null, src = null, meta = null, info = null;
  var vs = -1, as = -1, rate = 48000, soft = true, dec = null, decConfig = null;
  var dbg = { fed: 0, keys: 0, skipped: 0, out: 0 }; // counters for the player's stats
  var gen = 0, framesOut = 0, wantFrames = 8, soundUntil = 0, soundAt = 0, dropBefore = -1, ended = false, busy = false, waitingKey = true;

  // ------------------------------------------------------------------ reading the file
  function blobSource(b) {
    var r = new FileReaderSync();
    return { size: b.size, read: function (at, n) { return new Uint8Array(r.readAsArrayBuffer(b.slice(at, at + n))); } };
  }
  function rangeSource(url, size) {
    var PIECE = 1 << 20, cache = [];
    var get = function (at, n) {
      var x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.responseType = 'arraybuffer';
      x.setRequestHeader('Range', 'bytes=' + at + '-' + (at + n - 1));
      x.send();
      if (x.status !== 206 || !x.response) throw new Error('no ranges (' + x.status + ')');
      var total = /\/(\d+)\s*$/.exec(x.getResponseHeader('Content-Range') || '');
      if (total) size = +total[1];
      return new Uint8Array(x.response);
    };
    cache.push({ at: 0, b: get(0, PIECE) });
    if (!size) throw new Error('unknown size');
    return {
      size: size,
      read: function (at, n) {
        var c = null;
        for (var i = 0; i < cache.length; i++) if (at >= cache[i].at && at < cache[i].at + cache[i].b.length) { c = cache[i]; break; }
        if (!c) {
          var start = at - at % PIECE;
          c = { at: start, b: get(start, Math.min(PIECE, size - start)) };
          cache.push(c);
          if (cache.length > 12) cache.shift();
        }
        var off = at - c.at;
        return c.b.subarray(off, off + Math.min(n, c.b.length - off));
      }
    };
  }
  function readAt(ptr, n, at) {
    if (!src || at >= src.size) return 0;
    var b = src.read(at, Math.min(n, src.size - at));
    M.HEAPU8.set(b, ptr);
    return b.length;
  }

  // ------------------------------------------------------------------ codecs for WebCodecs
  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16); }
  /** The WebCodecs codec string of a stream, from its extradata (avcC, hvcC, av1C) or profile. */
  function codecString(s) {
    var x = s.extradata;
    switch (s.codec) {
      case 'h264':
        if (x && x.length > 3 && x[0] === 1) return 'avc1.' + hex2(x[1]) + hex2(x[2]) + hex2(x[3]);
        return 'avc1.' + hex2(s.profile > 0 ? s.profile & 255 : 100) + '00' + hex2(s.level > 0 ? s.level : 40);
      case 'hevc': {
        if (x && x.length > 22 && x[0] === 1) {
          var ps = x[1] >> 6, tier = (x[1] >> 5) & 1, pidc = x[1] & 31, compat = (x[2] << 24 | x[3] << 16 | x[4] << 8 | x[5]) >>> 0, lvl = x[12];
          var rev = 0; for (var b = 0; b < 32; b++) if (compat & (1 << b)) rev |= (1 << (31 - b));
          var cons = [x[6], x[7], x[8], x[9], x[10], x[11]];
          while (cons.length && !cons[cons.length - 1]) cons.pop();
          return 'hvc1.' + ['', 'A', 'B', 'C'][ps] + pidc + '.' + (rev >>> 0).toString(16) + '.' + (tier ? 'H' : 'L') + lvl + (cons.length ? '.' + cons.map(function (c) { return c.toString(16); }).join('.') : '');
        }
        var p = s.profile > 0 ? s.profile : 1;
        return 'hvc1.' + p + '.' + (p === 2 ? 4 : 6) + '.L' + (s.level > 0 ? s.level : 120) + '.B0';
      }
      case 'vp8': return 'vp8';
      case 'vp9': return 'vp09.' + hex2(Math.max(0, s.profile)) .slice(-2).padStart(2, '0') + '.10.' + (s.bits > 8 ? '10' : '08');
      case 'av1': {
        if (x && x.length >= 4 && (x[0] & 0x80)) {
          var prof = x[1] >> 5, lv = x[1] & 31, t = x[2] >> 7, hb = (x[2] >> 6) & 1, tw = (x[2] >> 5) & 1;
          return 'av01.' + prof + '.' + (lv < 10 ? '0' : '') + lv + (t ? 'H' : 'M') + '.' + (hb ? (tw ? '12' : '10') : '08');
        }
        return 'av01.0.08M.08';
      }
    }
    return null;
  }
  /** Can the web view decode this stream? Resolves with a VideoDecoder config or null. */
  function hardwareConfig(s) {
    if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') return Promise.resolve(null);
    var codec = codecString(s);
    if (!codec) return Promise.resolve(null);
    var cfg = { codec: codec, codedWidth: s.width, codedHeight: s.height, optimizeForLatency: false };
    // length-prefixed packets (MP4, MKV) come with their description; Annex B (TS, AVI) without
    if ((s.codec === 'h264' || s.codec === 'hevc') && s.extradata && s.extradata.length && s.extradata[0] === 1) cfg.description = s.extradata;
    if (s.codec === 'av1' && s.extradata && s.extradata.length) cfg.description = s.extradata;
    return VideoDecoder.isConfigSupported(cfg).then(function (r) { return r && r.supported ? cfg : null; }, function () { return null; });
  }

  /**
   * Whether a coded packet starts a picture the decoder can begin with (some containers, such
   * as MPEG-TS, do not say): H.264 IDR (NAL type 5) or HEVC IRAP (16-21), in Annex B (start
   * codes) or length-prefixed form.
   */
  function nalKey(codec, d, lenSize) {
    var h264 = codec === 'h264', hevc = codec === 'hevc';
    if (!h264 && !hevc) return false;
    var isKey = function (b) { return h264 ? (b & 31) === 5 : ((b >> 1) & 63) >= 16 && ((b >> 1) & 63) <= 21; };
    if (lenSize) {
      for (var i = 0; i + lenSize < d.length;) {
        var n = 0;
        for (var k = 0; k < lenSize; k++) n = n * 256 + d[i + k];
        if (isKey(d[i + lenSize])) return true;
        if (n <= 0) break;
        i += lenSize + n;
      }
      return false;
    }
    for (var j = 0; j + 3 < d.length; j++) {
      if (d[j] === 0 && d[j + 1] === 0 && d[j + 2] === 1) { if (isKey(d[j + 3])) return true; j += 2; }
    }
    return false;
  }
  var lengthSize = 0; // bytes of each NAL length in length-prefixed packets (0: Annex B)

  // ------------------------------------------------------------------ opening
  function open(d) {
    var got;
    if (d.blob) got = Promise.resolve(blobSource(d.blob));
    else {
      try { got = Promise.resolve(rangeSource(d.url, d.size || 0)); } catch (e) {
        got = fetch(d.url).then(function (r) { if (!r.ok && r.status !== 0) throw new Error('Cannot read the video (' + r.status + ')'); return r.blob(); }).then(blobSource);
      }
    }
    return got.then(function (s) {
      src = s;
      if (!M) { importScripts('../lib/ffvideo.js'); M = FFVideoModule({ readAt: readAt }); }
      return M;
    }).then(function (mod) {
      M = mod;
      meta = meta || M._ffv_malloc(8 * 17);
      var n = M._ffv_open(src.size);
      if (n < 0) throw new Error(n === -2 ? 'This video file cannot be read' : 'This video file is damaged or not supported (' + n + ')');
      var streams = [];
      for (var i = 0; i < n; i++) {
        M._ffv_stream(i, meta);
        var o = M.HEAPF64.subarray(meta >> 3, (meta >> 3) + 17), x = null;
        if (o[8] > 0) { var p = M._ffv_extradata(i); x = M.HEAPU8.slice(p, p + o[8]); }
        streams.push({ index: i, kind: ['video', 'sound', 'other'][o[0]], codec: M.UTF8ToString(M._ffv_codec_name(i)), width: o[1], height: o[2], profile: o[3], level: o[4], pixFmt: o[5],
          rate: o[6], channels: o[7], extradata: x, rotation: o[9], sar: o[11] ? o[10] / o[11] : 1, fps: o[12], duration: o[13], bits: o[14], isDefault: !!o[15], cover: !!o[16], canDecode: !!M._ffv_can_decode(i) });
      }
      info = { duration: M._ffv_duration(), streams: streams };
      // which streams: the default video (not a cover picture) and sound
      var pick = function (kind) {
        var list = streams.filter(function (s) { return s.kind === kind && !s.cover; });
        return (list.filter(function (s) { return s.isDefault; })[0] || list[0] || null);
      };
      var v = pick('video'), a = pick('sound');
      info.video = v ? v.index : -1;
      info.sound = a ? a.index : -1;
      return v ? hardwareConfig(v) : null;
    }).then(function (cfg) {
      decConfig = cfg;
      var v = info.video >= 0 ? info.streams[info.video] : null;
      info.decoder = !v ? 'none' : cfg ? 'hardware' : v.canDecode ? 'software' : 'none';
      info.codecString = cfg ? cfg.codec : null;
      // (extradata stays here)
      var copy = JSON.parse(JSON.stringify(info, function (k, val) { return k === 'extradata' ? undefined : val; }));
      return copy;
    });
  }

  // ------------------------------------------------------------------ decoding
  function newDecoder() {
    if (dec) { try { dec.close(); } catch (e) { /* closed */ } }
    var g = gen;
    dec = new VideoDecoder({
      output: function (frame) {
        dbg.out++;
        if (g !== gen) { frame.close(); return; }
        var t = frame.timestamp / 1e6;
        if (dropBefore >= 0 && t + (frame.duration || 0) / 1e6 < dropBefore - 0.001) { frame.close(); return; }
        framesOut++;
        self.postMessage({ op: 'frame', gen: g, t: t, dur: (frame.duration || 0) / 1e6, frame: frame }, [frame]);
      },
      error: function (e) { if (g === gen) self.postMessage({ op: 'error', message: 'The video could not be decoded: ' + (e && e.message || e) }); }
    });
    dec.configure(decConfig);
    waitingKey = true;
  }
  function start(d) {
    vs = d.vs; as = d.as; rate = d.rate || 48000;
    var vx = vs >= 0 ? info.streams[vs].extradata : null;
    lengthSize = 0;
    if (vx && vx.length > 4 && vx[0] === 1) lengthSize = info.streams[vs].codec === 'hevc' ? (vx.length > 21 ? (vx[21] & 3) + 1 : 4) : (vx[4] & 3) + 1;
    soft = !(vs >= 0 && decConfig) || d.soft === true;
    var r = M._ffv_select(vs, as, soft && vs >= 0 ? 1 : 0, rate);
    if (r < 0) throw new Error(r <= -10 ? 'The sound of this video cannot be decoded here' : 'The pictures of this video cannot be decoded here');
    gen = d.gen || 0;
    if (!soft) newDecoder();
    seekTo(d.at || 0, gen);
  }
  function seekTo(t, g) {
    gen = g;
    M._ffv_seek(Math.max(0, t));
    framesOut = 0; ended = false; soundAt = 0;
    dropBefore = t > 0.001 ? t : -1;
    if (!soft) newDecoder();
    pump();
  }
  function pump() {
    if (busy || !M || ended) return;
    busy = true;
    var g = gen, t0 = Date.now();
    try {
      while (g === gen) {
        var pending = framesOut + (dec ? dec.decodeQueueSize : 0);
        var needPictures = vs >= 0 && pending < wantFrames;
        var needSound = as >= 0 && soundAt < soundUntil;
        if (!needPictures && !needSound) break;
        var k = M._ffv_next();
        if (k === 0) {
          ended = true;
          if (dec) dec.flush().then(function () { if (g === gen) self.postMessage({ op: 'end', gen: g, dbg: dbg }); }, function (e) { self.postMessage({ op: 'end', gen: g, dbg: dbg, flushError: String(e && e.message || e) }); });
          else self.postMessage({ op: 'end', gen: g, dbg: dbg });
          break;
        }
        if (k < 0) { self.postMessage({ op: 'error', message: 'This video stopped decoding (' + k + ')' }); ended = true; break; }
        M._ffv_meta(meta);
        var o = M.HEAPF64.subarray(meta >> 3, (meta >> 3) + 6), t = o[0], dur = o[1], key = o[2], len = o[3];
        if (k === 1) {
          if (!key && waitingKey) { var pk = M._ffv_packet(); key = nalKey(info.streams[vs].codec, M.HEAPU8.subarray(pk, pk + len), lengthSize) ? 1 : 0; }
          if (waitingKey && !key) { dbg.skipped++; continue; } // a decoder starts at a key frame
          waitingKey = false;
          var p = M._ffv_packet(), data = M.HEAPU8.slice(p, p + len);
          dbg.fed++; if (key) dbg.keys++;
          dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: Math.round(Math.max(0, t) * 1e6), duration: dur > 0 ? Math.round(dur * 1e6) : undefined, data: data }));
        } else if (k === 2) {
          if (dropBefore >= 0 && t + dur < dropBefore - 0.001) continue;
          var w = o[4], h = o[5], ip = M._ffv_image(), img = M.HEAPU8.slice(ip, ip + len);
          framesOut++;
          self.postMessage({ op: 'frame', gen: g, t: t, dur: dur, key: !!key, i420: { w: w, h: h, data: img } }, [img.buffer]);
        } else if (k === 3) {
          var sp = M._ffv_sound() >> 2, pcm = M.HEAPF32.slice(sp, sp + len * 2), st = t;
          if (dropBefore >= 0 && t < dropBefore) {
            var skip = Math.round((dropBefore - t) * rate);
            if (skip >= len) { soundAt = t + dur; continue; }
            pcm = pcm.slice(skip * 2); st = t + skip / rate;
          }
          soundAt = st + pcm.length / 2 / rate;
          self.postMessage({ op: 'sound', gen: g, t: st, pcm: pcm }, [pcm.buffer]);
        }
        if (Date.now() - t0 > 30) { setTimeout(pump, 0); break; } // answer messages between pieces
      }
    } catch (e) {
      self.postMessage({ op: 'error', message: String(e && e.message || e) });
    }
    busy = false;
  }

  self.onmessage = function (e) {
    var d = e.data || {};
    try {
      if (d.op === 'open') open(d).then(function (i) { self.postMessage({ op: 'opened', info: i }); }, function (err) { self.postMessage({ op: 'error', message: String(err && err.message || err) }); });
      else if (d.op === 'start') start(d);
      else if (d.op === 'more') {
        if (d.consumed) framesOut = Math.max(0, framesOut - d.consumed);
        if (d.frames) wantFrames = d.frames;
        if (d.soundUntil !== undefined) soundUntil = d.soundUntil;
        pump();
      } else if (d.op === 'seek') seekTo(d.t, d.gen);
      else if (d.op === 'close') { gen++; if (dec) { try { dec.close(); } catch (x) { /* closed */ } } if (M) M._ffv_close(); src = null; }
    } catch (err) { self.postMessage({ op: 'error', message: String(err && err.message || err) }); }
  };
})();
