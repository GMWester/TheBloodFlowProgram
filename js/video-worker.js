/*!
 * BleedingGallery video worker: plays the videos the system's player cannot (other codecs,
 * containers or sound: HEVC, 10-bit H.264, MPEG-4/Xvid, MPEG-2, VC-1/WMV, AVI, MKV, AC-3, DTS …).
 * FFmpeg (lib/ffvideo.js, LGPL-2.1+, WebAssembly) reads the file by HTTP ranges (or a Blob) and
 * splits it into pictures and sound. Pictures go to the web view's own decoder (WebCodecs, in
 * hardware where the device has it) when it knows the codec, else FFmpeg decodes them here
 * (8-bit I420). Sound is decoded here to stereo float samples. Licensed GPL-2.0-only.
 *
 * Blood Media Multi Files (.bmmf) are read as the Matroska stream they hold (lib/bmmf.js).
 *
 * Messages in:
 *   { op: 'open', url | blob, size }            -> { op: 'opened', info }
 *   { op: 'start', vs, as, rate, at, subs }     decoding starts from time `at` (subs: subtitles too)
 *   { op: 'more', frames, soundUntil }          keep up to `frames` pictures and sound until then
 *   { op: 'seek', t, gen }                      from the key frame before t (pictures before t dropped)
 *   { op: 'reader', clock, at, until, gen }     only the subtitles, from `at` until `until` (s)
 *   { op: 'readto', until }                     the reader goes on until then
 *   { op: 'attachment', index }                 -> { op: 'attachment', index, data }
 *   { op: 'close' }
 * Messages out:
 *   { op: 'frame', gen, t, dur, frame (VideoFrame) | i420: { w, h, data }, key }
 *   { op: 'sound', gen, t, pcm (interleaved stereo Float32Array) }
 *   { op: 'sub', gen, stream, t, dur, text }    a text subtitle (SRT, ASS event, WebVTT, MP4 text)
 *   { op: 'subpic', gen, stream, t, dur, x, y, w, h, sw, sh, rgba }  a picture subtitle (0 x 0: none)
 *   { op: 'end', gen }, { op: 'error', message }
 */
/* global importScripts, FFVideoModule, FileReaderSync, VideoDecoder, EncodedVideoChunk */
(function () {
  'use strict';
  var M = null, src = null, meta = null, smeta = null, info = null, reader = null;
  var utf8 = new TextDecoder('utf-8');
  // AV_DISPOSITION_* bits
  var DISP = [[1, 'default'], [2, 'dub'], [4, 'original'], [8, 'comment'], [16, 'lyrics'], [32, 'karaoke'], [64, 'forced'], [128, 'hearingImpaired'], [256, 'visualImpaired'], [512, 'cleanEffects'], [1024, 'attachedPic'], [0x10000, 'captions'], [0x20000, 'descriptions']];
  var vs = -1, as = -1, rate = 48000, soft = true, dec = null, decConfig = null;
  var dbg = { fed: 0, keys: 0, skipped: 0, out: 0 }; // counters for the player's stats
  var gen = 0, framesOut = 0, wantFrames = 8, soundUntil = 0, soundAt = 0, dropBefore = -1, ended = false, busy = false, waitingKey = true;

  // ------------------------------------------------------------------ reading the file
  function blobSource(b) {
    var r = new FileReaderSync();
    return { size: b.size, read: function (at, n) { return new Uint8Array(r.readAsArrayBuffer(b.slice(at, at + n))); } };
  }
  function rangeSource(url, size, piece) {
    var PIECE = piece || 1 << 20, cache = [];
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
    cache.push({ at: 0, b: get(0, Math.max(PIECE, 65536)) });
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
  /** Exactly the bytes from..to of source s (sources may give a piece at a time). */
  function readFull(s, from, to) {
    var out = new Uint8Array(Math.max(0, to - from)), p = 0;
    while (p < out.length) { var c = s.read(from + p, out.length - p); if (!c.length) break; out.set(c, p); p += c.length; }
    return p === out.length ? out : out.subarray(0, p);
  }
  /**
   * A .bmmf (in source `small`, read in small pieces for the tables of its clusters): read as
   * the Matroska stream it holds, through source `play` while it plays.
   */
  function bmmfSource(small, play) {
    // LZMA-JS answers messages itself when it is loaded in a worker: keep this worker's own handler
    var mine = self.onmessage;
    importScripts('../lib/fflate.js', '../lib/lzma.js', '../lib/ebml.js', '../lib/bmmf.js');
    self.onmessage = mine;
    var B = self.BMMF, rd = { size: small.size, read: function (a, b) { return Promise.resolve(readFull(small, a, Math.min(small.size, b))); } }, file;
    return B.read(rd).then(function (f) { file = f; return B.matroskaLayout(rd); }).then(function (lay) {
      var view = B.view(lay, function (a, b) { return readFull(play, a, b); });
      src = { size: view.size, read: function (at, n) { return view.readSync(at, Math.min(view.size, at + n)); } };
      return { kind: file.kind, title: file.title, version: file.version, complete: file.complete, writer: file.writer, bookmarks: file.bookmarks || [],
        roles: file.tracks.map(function (t) { var f = t.flags || {}; return { lyrics: !!f.lyrics, stem: f.stem || '', commentary: !!f.commentary }; }) };
    });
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
    var bm = null;
    return got.then(function (s) {
      src = s;
      var head = src.read(0, 8);
      if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x42 && head[2] === 0x4d && head[3] === 0x4d && head[4] === 0x46) {
        // the tables of its clusters are many small pieces: with ranges, ask for small ones
        var small = src;
        if (!d.blob) { try { small = rangeSource(d.url, d.size || 0, 65536); } catch (e) { /* the same source */ } }
        return bmmfSource(small, src).then(function (b) { bm = b; });
      }
    }).then(function () {
      if (!M) { importScripts('../lib/ffvideo.js'); M = FFVideoModule({ readAt: readAt }); }
      return M;
    }).then(function (mod) {
      M = mod;
      meta = meta || M._ffv_malloc(8 * 20);
      smeta = smeta || M._ffv_malloc(8 * 8);
      var n = M._ffv_open(src.size);
      if (n < 0) throw new Error(n === -2 ? 'This video file cannot be read' : 'This video file is damaged or not supported (' + n + ')');
      var tagsOf = function (i) {
        var o = {};
        if (!M._ffv_tag) return o;
        for (var k = 0; k < 500; k++) { var kp = M._ffv_tag(i, k, 0); if (!kp) break; o[M.UTF8ToString(kp)] = M.UTF8ToString(M._ffv_tag(i, k, 1)); }
        return o;
      };
      var tagOf = function (t, k) { for (var key in t) if (key.toLowerCase() === k) return t[key]; return ''; };
      var streams = [];
      for (var i = 0; i < n; i++) {
        M._ffv_stream(i, meta);
        var o = M.HEAPF64.subarray(meta >> 3, (meta >> 3) + 18), x = null;
        if (o[8] > 0 && o[0] !== 4) { var p = M._ffv_extradata(i); x = M.HEAPU8.slice(p, p + o[8]); }
        var tags = tagsOf(i), flags = {}, bits = o[17] | 0;
        DISP.forEach(function (dd) { if (bits & dd[0]) flags[dd[1]] = true; });
        var title = tagOf(tags, 'title'), handler = tagOf(tags, 'handler_name');
        if (!title && handler && !/^(Sound|Video|Subtitle|Text|Core Media|Apple|ISO Media|Mainconcept|GPAC|L-SMASH|DataHandler|Timed Text|Chapter)/i.test(handler)) title = handler;
        var st = { index: i, kind: ['video', 'sound', 'other', 'subtitles', 'attachment'][o[0]] || 'other', codec: M.UTF8ToString(M._ffv_codec_name(i)), width: o[1], height: o[2], profile: o[3], level: o[4], pixFmt: o[5],
          rate: o[6], channels: o[7], extradata: x, rotation: o[9], sar: o[11] ? o[10] / o[11] : 1, fps: o[12], duration: o[13], bits: o[14], isDefault: !!o[15], cover: !!o[16], canDecode: !!M._ffv_can_decode(i),
          flags: flags, tags: tags, language: tagOf(tags, 'language'), title: title };
        if (st.kind === 'subtitles') {
          st.picture = /^(hdmv_pgs_subtitle|dvd_subtitle|dvb_subtitle|xsub)$/.test(st.codec);
          if ((st.codec === 'ass' || st.codec === 'ssa') && x) st.header = utf8.decode(x);
        }
        if (st.kind === 'attachment') { st.filename = tagOf(tags, 'filename'); st.mimetype = tagOf(tags, 'mimetype'); st.size = o[8]; }
        if (bm && bm.roles[i]) { if (bm.roles[i].lyrics) st.flags.lyrics = true; if (bm.roles[i].stem) st.stem = bm.roles[i].stem; }
        streams.push(st);
      }
      var chapters = [];
      var nc = M._ffv_chapters ? M._ffv_chapters() : 0;
      for (var c = 0; c < nc; c++) {
        M._ffv_chapter(c, meta);
        var co = M.HEAPF64.subarray(meta >> 3, (meta >> 3) + 2), ct = tagsOf(-2 - c);
        chapters.push({ start: Math.max(0, co[0]), end: co[1], title: tagOf(ct, 'title') });
      }
      info = { duration: M._ffv_duration(), streams: streams, tags: tagsOf(-1), chapters: chapters, bmmf: bm };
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
      configuredFor = info.video;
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
  var configuredFor = -1;
  function start(d) {
    // another picture stream than the one opened: can the device decode it?
    if (d.vs >= 0 && d.vs !== configuredFor && info.streams[d.vs]) {
      var g0 = gen = d.gen || 0;
      hardwareConfig(info.streams[d.vs]).then(function (cfg) {
        if (gen !== g0) return;
        decConfig = cfg; configuredFor = d.vs;
        try { start(d); } catch (err) { self.postMessage({ op: 'error', message: String(err && err.message || err) }); }
      });
      return;
    }
    vs = d.vs; as = d.as; rate = d.rate || 48000;
    var vx = vs >= 0 ? info.streams[vs].extradata : null;
    lengthSize = 0;
    if (vx && vx.length > 4 && vx[0] === 1) lengthSize = info.streams[vs].codec === 'hevc' ? (vx.length > 21 ? (vx[21] & 3) + 1 : 4) : (vx[4] & 3) + 1;
    soft = !(vs >= 0 && decConfig) || d.soft === true;
    reader = null;
    if (M._ffv_subtitles) M._ffv_subtitles(d.subs ? 1 : 0);
    var r = M._ffv_select(vs, as, soft && vs >= 0 ? 1 : 0, rate);
    if (r < 0) throw new Error(r <= -10 ? 'The sound of this video cannot be decoded here' : 'The pictures of this video cannot be decoded here');
    gen = d.gen || 0;
    if (!soft) newDecoder();
    seekTo(d.at || 0, gen);
  }
  function seekTo(t, g) {
    gen = g;
    if (reader) { M._ffv_seek(Math.max(0, t)); reader.ended = false; pumpReader(); return; }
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
        } else if (k === 4 || k === 5) {
          postSub(k, g, t, dur, len);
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

  // ------------------------------------------------------------------ subtitles
  function postSub(k, g, t, dur, len) {
    M._ffv_sub_meta(smeta);
    var q = M.HEAPF64.subarray(smeta >> 3, (smeta >> 3) + 7), si = q[0], s = info.streams[si];
    if (k === 4) {
      var p = M._ffv_packet(), b = M.HEAPU8.subarray(p, p + len), text;
      if (s && s.codec === 'mov_text' && b.length >= 2) { var n = b[0] << 8 | b[1]; text = utf8.decode(b.subarray(2, 2 + n)); }
      else text = utf8.decode(b);
      self.postMessage({ op: 'sub', gen: g, stream: si, t: t, dur: dur, text: text });
      return;
    }
    var w = q[3], h = q[4], ip = M._ffv_subimage(), rgba = w && h ? M.HEAPU8.slice(ip, ip + w * h * 4) : new Uint8Array(0);
    self.postMessage({ op: 'subpic', gen: g, stream: si, t: t, dur: dur, x: q[1], y: q[2], w: w, h: h, sw: q[5], sh: q[6], rgba: rgba }, [rgba.buffer]);
  }
  /** The reader: subtitles only, paced by a stream of the file (the time playback is at). */
  function pumpReader() {
    if (busy || !M || !reader || reader.ended) return;
    busy = true;
    var g = gen, t0 = Date.now();
    try {
      M._ffv_pause_at(reader.until);
      while (g === gen && reader) {
        var k = M._ffv_next();
        if (k === 0) { reader.ended = true; self.postMessage({ op: 'end', gen: g }); break; }
        if (k < 0) { self.postMessage({ op: 'error', message: 'The subtitles stopped (' + k + ')' }); reader.ended = true; break; }
        M._ffv_meta(meta);
        var o = M.HEAPF64.subarray(meta >> 3, (meta >> 3) + 6);
        if (k === 6) { reader.at = o[0]; break; }
        if (k === 4 || k === 5) postSub(k, g, o[0], o[1], o[3]);
        if (Date.now() - t0 > 30) { setTimeout(pumpReader, 0); break; }
      }
    } catch (e) {
      self.postMessage({ op: 'error', message: String(e && e.message || e) });
    }
    busy = false;
  }
  function startReader(d) {
    gen = d.gen || 0;
    if (dec) { try { dec.close(); } catch (e) { /* closed */ } dec = null; }
    vs = -1; as = -1;
    if (M._ffv_reader(d.clock) < 0) throw new Error('The subtitles cannot be read');
    reader = { until: d.until || 30, ended: false, at: 0 };
    M._ffv_seek(Math.max(0, d.at || 0));
    pumpReader();
  }

  self.onmessage = function (e) {
    var d = e.data || {};
    try {
      if (d.op === 'open') open(d).then(function (i) { self.postMessage({ op: 'opened', info: i }); }, function (err) { self.postMessage({ op: 'error', message: String(err && err.message || err) }); });
      else if (d.op === 'start') start(d);
      else if (d.op === 'reader') startReader(d);
      else if (d.op === 'readto') { if (reader) { reader.until = d.until; pumpReader(); } }
      else if (d.op === 'attachment') {
        M._ffv_stream(d.index, meta);
        var size = M.HEAPF64[(meta >> 3) + 8], ap = M._ffv_extradata(d.index), data = ap && size > 0 ? M.HEAPU8.slice(ap, ap + size) : new Uint8Array(0);
        self.postMessage({ op: 'attachment', index: d.index, data: data }, [data.buffer]);
      }
      else if (d.op === 'more') {
        if (d.consumed) framesOut = Math.max(0, framesOut - d.consumed);
        if (d.frames) wantFrames = d.frames;
        if (d.soundUntil !== undefined) soundUntil = d.soundUntil;
        pump();
      } else if (d.op === 'seek') seekTo(d.t, d.gen);
      else if (d.op === 'close') { gen++; reader = null; if (dec) { try { dec.close(); } catch (x) { /* closed */ } } if (M) M._ffv_close(); src = null; }
    } catch (err) { self.postMessage({ op: 'error', message: String(err && err.message || err) }); }
  };
})();
