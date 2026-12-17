/*!
 * BloodMedia and Blood Media Multi Files (.bmmf): recordings made as .bmmf (the coded pictures and
 * sound of WebCodecs kept exactly as they come; voices as lossless FLAC), screen recordings and
 * other video files turned into .bmmf without decoding anything (MP4, MOV, WebM, MKV), and a copy
 * a media element can play (MP4, WebM or FLAC: the same coded data, nothing decoded) for the editor.
 * Licensed GPL-2.0-only.
 *
 *   BMRec.collector({ video: { codec, width, height } | null, audio: { codec, rate, channels } | null })
 *     -> { addVideoChunk(chunk, meta), addAudioChunk(chunk, meta), finalize() -> Uint8Array }
 *   new BMRec.FlacRecorder({ rate, channels, bits }) -> { sound(chs), finish() -> Promise<Uint8Array>, abort() }
 *   BMRec.toBmmf(bytes, { title }) -> Promise<Uint8Array>        MP4/MOV/WebM/MKV -> .bmmf
 *   BMRec.playable(bytes) -> Promise<{ blob, mime, kind, duration, width, height, hasAudio }>
 *   BMRec.info(bytes) -> Promise<{ kind, duration, width, height, hasAudio }>
 */
(function (root) {
  'use strict';
  var R = {};
  var SCALE = 1000000; // nanoseconds in a tick: times in milliseconds, as Matroska files keep them
  function B() { if (!root.BMMF) throw new Error('The .bmmf reader is missing'); return root.BMMF; }
  function cat(list) {
    var n = 0; list.forEach(function (b) { n += b.length; });
    var out = new Uint8Array(n), at = 0;
    list.forEach(function (b) { out.set(b, at); at += b.length; });
    return out;
  }
  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16); }
  function uid() { return 1 + Math.floor(Math.random() * 2147483646); }
  function readerOf(bytes) { return { size: bytes.length, read: function (a, b) { return Promise.resolve(bytes.subarray(a, Math.min(b, bytes.length))); }, readSync: function (a, b) { return bytes.subarray(a, Math.min(b, bytes.length)); } }; }

  // ------------------------------------------------------------------ writing .bmmf
  var VCODEC = { avc: 'V_MPEG4/ISO/AVC', hevc: 'V_MPEGH/ISO/HEVC', vp9: 'V_VP9', V_VP9: 'V_VP9', vp8: 'V_VP8', V_VP8: 'V_VP8', av1: 'V_AV1', V_AV1: 'V_AV1' };
  var ACODEC = { aac: 'A_AAC', opus: 'A_OPUS', A_OPUS: 'A_OPUS', flac: 'A_FLAC' };
  /** Opus's own header (Matroska keeps it as CodecPrivate). */
  function opusHead(channels, rate, preSkip) {
    var b = new Uint8Array(19), dv = new DataView(b.buffer);
    b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, channels || 2], 0);
    dv.setUint16(10, preSkip === undefined ? 312 : preSkip, true);
    dv.setUint32(12, rate || 48000, true);
    return b;
  }
  function videoTrack(n, codecId, w, h, priv) { return { number: n, uid: uid(), type: 'video', codecId: codecId, codecPrivate: priv || null, name: '', language: 'und', flags: { enabled: true, default: true }, video: { width: w, height: h } }; }
  function audioTrack(n, codecId, rate, channels, priv, bits) { return { number: n, uid: uid(), type: 'audio', codecId: codecId, codecPrivate: priv || null, name: '', language: 'und', flags: { enabled: true, default: true }, audio: { rate: rate, channels: channels, bitDepth: bits || 0 } }; }
  /**
   * A .bmmf from tracks and packets ({ track (index), time (ticks), key, data, duration? }) in
   * the order they are decoded: clusters start at key frames about every two seconds.
   */
  function write(tracks, packets, meta) {
    meta = meta || {};
    var head = { title: meta.title || '', timestampScale: SCALE, tracks: tracks, attachments: [], chapters: { editions: [] }, tags: meta.tags || [], duration: meta.duration || 0 };
    var w = B().Writer(head, { writer: 'BloodMedia' }), parts = [w.start()], cur = [], t0 = 0;
    var vIndex = tracks.findIndex(function (t) { return t.type === 'video'; });
    packets.forEach(function (p) {
      var starts = vIndex >= 0 ? p.track === vIndex && p.key : true;
      if (cur.length && ((starts && p.time - t0 >= 2000) || cur.length >= 20000 || p.time - t0 > 30000)) { parts.push(w.cluster(cur)); cur = []; }
      if (!cur.length) t0 = p.time;
      cur.push(p);
    });
    if (cur.length) parts.push(w.cluster(cur));
    parts.push(w.finish({ duration: meta.duration || 0 }));
    return cat(parts);
  }
  R.write = write;

  /**
   * Collects WebCodecs' coded chunks (in place of an MP4 or WebM muxer) and makes a .bmmf of them.
   * o: { video: { codec ('avc', 'vp9', 'V_VP8' …), width, height } | null, audio: { codec, rate, channels } | null }
   */
  R.collector = function (o) {
    var tracks = [], packets = [], priv = {}, vi = -1, ai = -1, last = {};
    if (o.video) { vi = tracks.length; tracks.push(videoTrack(tracks.length + 1, VCODEC[o.video.codec] || o.video.codec, o.video.width, o.video.height)); }
    if (o.audio) { ai = tracks.length; tracks.push(audioTrack(tracks.length + 1, ACODEC[o.audio.codec] || o.audio.codec, o.audio.rate, o.audio.channels)); }
    function add(i, chunk, meta) {
      var data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !priv[i]) {
        var d = meta.decoderConfig.description;
        priv[i] = d instanceof Uint8Array ? d.slice() : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d.slice(0));
      }
      var p = { track: i, time: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key', data: data };
      if (chunk.duration) p.duration = Math.max(1, Math.round(chunk.duration / 1000));
      packets.push(p);
      last[i] = Math.max(last[i] || 0, p.time + (p.duration || 0));
    }
    return {
      addVideoChunk: function (c, m) { add(vi, c, m); },
      addAudioChunk: function (c, m) { add(ai, c, m); },
      finalize: function () {
        tracks.forEach(function (t, i) {
          t.codecPrivate = priv[i] || null;
          if (t.codecId === 'A_OPUS' && !t.codecPrivate) t.codecPrivate = opusHead(t.audio.channels, t.audio.rate);
        });
        // in time order (decode order within a track stays)
        packets.sort(function (a, b) { return a.time - b.time || (a.track === b.track ? 0 : a.track - b.track); });
        var t0 = packets.length ? packets[0].time : 0;
        packets.forEach(function (p) { p.time -= t0; });
        var end = Math.max.apply(null, Object.keys(last).map(function (k) { return last[k]; }).concat([t0])) - t0;
        this.bytes = write(tracks, packets, { duration: end / 1000 });
        return this.bytes;
      }
    };
  };

  /**
   * A voice recording: sound in, lossless FLAC (in a worker) out, kept as a .bmmf.
   * Same use as BloodMedia's encoder: sound(channels) as it comes, finish() at the end.
   */
  R.FlacRecorder = function (o) {
    var self = this;
    this.o = { rate: o.rate || 48000, channels: o.channels || 2, bits: o.bits || 24, block: 4096 };
    this.frames = [];
    this.error = null;
    this.worker = new Worker('js/flac-worker.js');
    this.done = new Promise(function (resolve, reject) {
      self.worker.onmessage = function (e) {
        var d = e.data || {};
        if (d.op === 'frames') self.frames.push.apply(self.frames, d.frames);
        else if (d.op === 'done') { self.frames.push.apply(self.frames, d.frames); resolve(d); }
        else if (d.op === 'error') { self.error = new Error(d.message); reject(self.error); }
      };
      self.worker.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); reject(new Error('The sound could not be packed')); };
    });
    this.done.catch(function () { /* told at finish */ });
    this.worker.postMessage({ op: 'init', o: this.o });
  };
  R.FlacRecorder.prototype.sound = function (channels) {
    if (this.error) return;
    var copy = channels.map(function (c) { return new Float32Array(c); });
    this.worker.postMessage({ op: 'push', chs: copy }, copy.map(function (c) { return c.buffer; }));
  };
  R.FlacRecorder.prototype.finish = function () {
    var self = this, o = this.o;
    this.worker.postMessage({ op: 'flush' });
    return this.done.then(function (d) {
      self.worker.terminate();
      var packets = [], at = 0;
      self.frames.forEach(function (f, k) {
        var n = k < self.frames.length - 1 ? o.block : d.samples - at;
        packets.push({ track: 0, time: Math.round(at / o.rate * 1000), duration: Math.max(1, Math.round(n / o.rate * 1000)), key: true, data: f });
        at += n;
      });
      // the FLAC header (with the length) is the track's CodecPrivate
      var t = audioTrack(1, 'A_FLAC', o.rate, o.channels, d.header, o.bits);
      return write([t], packets, { duration: d.samples / o.rate });
    });
  };
  R.FlacRecorder.prototype.abort = function () { try { this.worker.terminate(); } catch (e) { /* gone */ } };

  // ------------------------------------------------------------------ MP4 and MOV files
  function u16(b, o) { return b[o] << 8 | b[o + 1]; }
  function u32(b, o) { return (b[o] * 16777216) + (b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]); }
  function s32(b, o) { var v = u32(b, o); return v > 2147483647 ? v - 4294967296 : v; }
  function u64(b, o) { return u32(b, o) * 4294967296 + u32(b, o + 4); }
  function type4(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }
  /** The boxes in b[from..to): [{ type, at, data (payload start), end }]. */
  function boxes(b, from, to) {
    var out = [], p = from;
    while (p + 8 <= to) {
      var size = u32(b, p), type = type4(b, p + 4), hl = 8;
      if (size === 1) { size = u64(b, p + 8); hl = 16; } else if (size === 0) size = to - p;
      if (size < hl || p + size > to) break;
      out.push({ type: type, at: p, data: p + hl, end: p + size });
      p += size;
    }
    return out;
  }
  function child(b, box, type) { return boxes(b, box.data, box.end).filter(function (x) { return x.type === type; })[0] || null; }
  function path(b, box, types) { var cur = box; for (var i = 0; i < types.length && cur; i++) cur = child(b, cur, types[i]); return cur; }
  /** A box anywhere below `box` (sample entries keep their codec boxes at different depths). */
  function find(b, from, to, type, depth) {
    var list = boxes(b, from, to);
    for (var i = 0; i < list.length; i++) {
      if (list[i].type === type) return list[i];
      if ((depth || 0) < 3 && list[i].end - list[i].data > 8) { var f = find(b, list[i].data, list[i].end, type, (depth || 0) + 1); if (f) return f; }
    }
    return null;
  }
  /** MPEG-4 descriptors in esds: { object, config } (the decoder's setup bytes). */
  function esds(b, box) {
    var p = box.data + 4, out = { object: 0, config: null };
    function len() { var n = 0; for (var i = 0; i < 4; i++) { var c = b[p++]; n = n << 7 | (c & 127); if (!(c & 128)) break; } return n; }
    while (p < box.end) {
      var tag = b[p++], n = len(), start = p;
      if (tag === 3) { var fl = b[p + 2]; p += 3; if (fl & 128) p += 2; if (fl & 64) p += 1 + b[p]; if (fl & 32) p += 2; continue; }
      if (tag === 4) { out.object = b[p]; p += 13; continue; }
      if (tag === 5) { out.config = b.slice(p, p + n); break; }
      p = start + n;
    }
    return out;
  }
  /**
   * The tracks of an MP4/MOV file with their samples: [{ type, codecId, codecPrivate, width,
   * height, rate, channels, bits, timescale, samples: [{ offset, size, dts, pts, key }] }].
   */
  function mp4Tracks(b) {
    var top = boxes(b, 0, b.length), moov = top.filter(function (x) { return x.type === 'moov'; })[0];
    if (!moov) throw new Error('This MP4 file has no index (moov)');
    if (child(b, moov, 'mvex')) throw new Error('Fragmented MP4 files are not turned into .bmmf yet');
    return boxes(b, moov.data, moov.end).filter(function (x) { return x.type === 'trak'; }).map(function (trak) {
      var mdia = child(b, trak, 'mdia'), hdlr = child(b, mdia, 'hdlr'), mdhd = child(b, mdia, 'mdhd'), stbl = path(b, mdia, ['minf', 'stbl']);
      if (!hdlr || !mdhd || !stbl) return null;
      var handler = type4(b, hdlr.data + 8), v1 = b[mdhd.data] === 1, timescale = v1 ? u32(b, mdhd.data + 20) : u32(b, mdhd.data + 12);
      if (handler !== 'vide' && handler !== 'soun') return null;
      var stsd = child(b, stbl, 'stsd'), entry = boxes(b, stsd.data + 8, stsd.end)[0];
      if (!entry) return null;
      var t = { type: handler === 'vide' ? 'video' : 'audio', fourcc: entry.type, timescale: timescale, codecId: null, codecPrivate: null };
      if (t.type === 'video') {
        t.width = u16(b, entry.data + 24); t.height = u16(b, entry.data + 26);
        var inner = entry.data + 78;
        var cfg = function (k) { return find(b, inner, entry.end, k); };
        if (/^(avc1|avc3)$/.test(entry.type)) { var c = cfg('avcC'); t.codecId = 'V_MPEG4/ISO/AVC'; t.codecPrivate = c && b.slice(c.data, c.end); }
        else if (/^(hvc1|hev1)$/.test(entry.type)) { var h = cfg('hvcC'); t.codecId = 'V_MPEGH/ISO/HEVC'; t.codecPrivate = h && b.slice(h.data, h.end); }
        else if (entry.type === 'av01') { var a = cfg('av1C'); t.codecId = 'V_AV1'; t.codecPrivate = a && b.slice(a.data, a.end); }
        else if (entry.type === 'vp09') t.codecId = 'V_VP9';
        else if (entry.type === 'vp08') t.codecId = 'V_VP8';
        else if (entry.type === 'mp4v') { var e = cfg('esds'); t.codecId = 'V_MPEG4/ISO/ASP'; t.codecPrivate = e && esds(b, e).config; }
      } else {
        var ver = u16(b, entry.data + 8), extra = ver === 1 ? 16 : ver === 2 ? 36 : 0;
        t.channels = u16(b, entry.data + 16); t.bits = u16(b, entry.data + 18); t.rate = u32(b, entry.data + 24) / 65536;
        if (ver === 2) { var dv = new DataView(b.buffer, b.byteOffset); t.rate = dv.getFloat64(entry.data + 32); t.channels = u32(b, entry.data + 40); }
        var ia = entry.data + 28 + extra;
        if (entry.type === 'mp4a') {
          var es = find(b, ia, entry.end, 'esds'), d = es ? esds(b, es) : { object: 0x40 };
          if (d.object === 0x6b || d.object === 0x69) t.codecId = 'A_MPEG/L3';
          else { t.codecId = 'A_AAC'; t.codecPrivate = d.config; }
        } else if (entry.type === 'Opus') {
          var dops = find(b, ia, entry.end, 'dOps');
          t.codecId = 'A_OPUS';
          t.codecPrivate = opusHead(dops ? b[dops.data + 1] : t.channels, dops ? u32(b, dops.data + 4) : 48000, dops ? u16(b, dops.data + 2) : 312);
        } else if (entry.type === 'ac-3') t.codecId = 'A_AC3';
        else if (entry.type === 'ec-3') t.codecId = 'A_EAC3';
        else if (entry.type === 'sowt' || (entry.type === 'lpcm' && t.bits === 16)) t.codecId = 'A_PCM/INT/LIT';
        else if (entry.type === 'twos') t.codecId = 'A_PCM/INT/BIG';
        else if (entry.type === 'fLaC') { var fl = find(b, ia, entry.end, 'dfLa'); t.codecId = 'A_FLAC'; if (fl) t.codecPrivate = cat([new Uint8Array([0x66, 0x4c, 0x61, 0x43]), b.slice(fl.data + 4, fl.end)]); }
      }
      if (!t.codecId) throw new Error('The codec ' + entry.type + ' cannot go into a .bmmf here');
      // samples: sizes, places, times, key frames
      var get = function (k) { return child(b, stbl, k); }, stsz = get('stsz'), stz2 = get('stz2'), stco = get('stco'), co64 = get('co64'), stsc = get('stsc'), stts = get('stts'), ctts = get('ctts'), stss = get('stss');
      var sizes = [], i, n;
      if (stsz) { var fixed = u32(b, stsz.data + 4); n = u32(b, stsz.data + 8); for (i = 0; i < n; i++) sizes.push(fixed || u32(b, stsz.data + 12 + i * 4)); }
      else if (stz2) { var fs = b[stz2.data + 7]; n = u32(b, stz2.data + 8); for (i = 0; i < n; i++) sizes.push(fs === 16 ? u16(b, stz2.data + 12 + i * 2) : fs === 8 ? b[stz2.data + 12 + i] : (b[stz2.data + 12 + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15); }
      var chunks = [];
      if (stco) { n = u32(b, stco.data + 4); for (i = 0; i < n; i++) chunks.push(u32(b, stco.data + 8 + i * 4)); }
      else if (co64) { n = u32(b, co64.data + 4); for (i = 0; i < n; i++) chunks.push(u64(b, co64.data + 8 + i * 8)); }
      var runs = [];
      n = u32(b, stsc.data + 4);
      for (i = 0; i < n; i++) runs.push({ first: u32(b, stsc.data + 8 + i * 12) - 1, per: u32(b, stsc.data + 12 + i * 12) });
      var samples = [], s = 0;
      for (var r = 0; r < runs.length && s < sizes.length; r++) {
        var endChunk = r + 1 < runs.length ? runs[r + 1].first : chunks.length;
        for (var ch = runs[r].first; ch < endChunk && s < sizes.length; ch++) {
          var off = chunks[ch];
          for (var k = 0; k < runs[r].per && s < sizes.length; k++) { samples.push({ offset: off, size: sizes[s], dts: 0, pts: 0, key: !stss }); off += sizes[s]; s++; }
        }
      }
      var dts = 0;
      n = u32(b, stts.data + 4); s = 0;
      for (i = 0; i < n; i++) { var cnt = u32(b, stts.data + 8 + i * 8), delta = u32(b, stts.data + 12 + i * 8); for (var q = 0; q < cnt && s < samples.length; q++) { samples[s].dts = dts; samples[s].pts = dts; samples[s].dur = delta; dts += delta; s++; } }
      if (ctts) {
        var cv = b[ctts.data]; n = u32(b, ctts.data + 4); s = 0;
        for (i = 0; i < n; i++) { var cc = u32(b, ctts.data + 8 + i * 8), co = cv === 1 ? s32(b, ctts.data + 12 + i * 8) : u32(b, ctts.data + 12 + i * 8); for (var z = 0; z < cc && s < samples.length; z++) { samples[s].pts = samples[s].dts + co; s++; } }
      }
      if (stss) { n = u32(b, stss.data + 4); for (i = 0; i < n; i++) { var ks = u32(b, stss.data + 8 + i * 4) - 1; if (samples[ks]) samples[ks].key = true; } }
      // the edit list's start: presentation begins there (B-frames make it later than 0)
      var elst = path(b, trak, ['edts', 'elst']), start = 0;
      if (elst) {
        var ev = b[elst.data], en = u32(b, elst.data + 4), ep = elst.data + 8;
        for (i = 0; i < en; i++) {
          var mt = ev === 1 ? u64(b, ep + 8) : s32(b, ep + 4);
          if (mt >= 0 && mt < 4294967295) { start = mt; break; }
          ep += ev === 1 ? 20 : 12;
        }
      }
      t.start = start;
      t.samples = samples;
      return t;
    }).filter(Boolean);
  }
  R._mp4Tracks = mp4Tracks;
  function fromMp4(b, meta) {
    var list = mp4Tracks(b);
    var vids = list.filter(function (t) { return t.type === 'video'; }), auds = list.filter(function (t) { return t.type === 'audio'; });
    var use = vids.slice(0, 1).concat(auds);
    if (!use.length) throw new Error('This file has no pictures or sound');
    var tracks = use.map(function (t, i) { return t.type === 'video' ? videoTrack(i + 1, t.codecId, t.width, t.height, t.codecPrivate) : audioTrack(i + 1, t.codecId, t.rate, t.channels, t.codecPrivate, /PCM/.test(t.codecId) ? t.bits : 0); });
    var packets = [], end = 0;
    use.forEach(function (t, ti) {
      t.samples.forEach(function (s) {
        var ms = (s.pts - t.start) / t.timescale * 1000, dms = s.dts / t.timescale * 1000;
        packets.push({ track: ti, time: Math.round(ms), order: dms, key: s.key, data: b.subarray(s.offset, s.offset + s.size), duration: t.type === 'audio' ? Math.max(1, Math.round(s.dur / t.timescale * 1000)) : undefined });
        end = Math.max(end, ms + s.dur / t.timescale * 1000);
      });
    });
    // decode order across tracks (each track's own order stays)
    packets.sort(function (a, b2) { return a.order - b2.order || a.track - b2.track; });
    packets.forEach(function (p) { if (p.time < 0) p.time = 0; delete p.order; });
    return write(tracks, packets, { title: meta && meta.title, duration: end / 1000 });
  }
  R._fromMp4 = fromMp4;

  /** A video or sound file as a .bmmf: nothing is decoded, every coded packet is kept. */
  R.toBmmf = function (bytes, meta) {
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (B().sniff(b)) return Promise.resolve(b);
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return B().fromMatroska(readerOf(b), { writer: 'BloodMedia' });
    if (type4(b, 4) === 'ftyp' || type4(b, 4) === 'moov' || type4(b, 4) === 'wide' || type4(b, 4) === 'mdat' || type4(b, 4) === 'free') {
      try { return Promise.resolve(fromMp4(b, meta)); } catch (e) { return Promise.reject(e); }
    }
    return Promise.reject(new Error('Only MP4, MOV, WebM and MKV files are turned into .bmmf'));
  };

  // ------------------------------------------------------------------ playing a .bmmf
  /** The tracks and packets of a .bmmf: { file, video, audio, packets (in file order) }. */
  function load(bytes) {
    var rd = readerOf(bytes), file;
    return B().read(rd).then(function (f) {
      file = f;
      var it = B().packets(rd, f), list = [];
      function next() { return it.next().then(function (r) { if (r.done) return list; list.push(r.value); return next(); }); }
      return next();
    }).then(function (packets) {
      var vi = file.tracks.findIndex(function (t) { return t.type === 'video' && !(t.flags && t.flags.attachedPic); }), ai = file.tracks.findIndex(function (t) { return t.type === 'audio'; });
      return { file: file, vi: vi, ai: ai, video: vi >= 0 ? file.tracks[vi] : null, audio: ai >= 0 ? file.tracks[ai] : null, packets: packets };
    });
  }
  R.info = function (bytes) {
    var rd = readerOf(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return B().read(rd).then(function (f) {
      var v = f.tracks.filter(function (t) { return t.type === 'video'; })[0], a = f.tracks.filter(function (t) { return t.type === 'audio'; })[0];
      return { kind: f.kind, duration: f.duration || 0, width: v && v.video ? v.video.width : 0, height: v && v.video ? v.video.height : 0, hasAudio: !!a };
    });
  };
  function avcString(p) { return p && p.length > 3 ? 'avc1.' + hex2(p[1]) + hex2(p[2]) + hex2(p[3]) : 'avc1.640028'; }
  /**
   * A copy of a .bmmf that the web view's player plays: the same coded data in MP4 (H.264, HEVC,
   * VP9, AV1 with AAC or Opus), WebM (VP8, Vorbis) or a FLAC file (sound alone).
   */
  R.playable = function (bytes) {
    return load(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).then(function (L) {
      var f = L.file, scale = (f.timestampScale || SCALE) / 1000; // ticks -> microseconds
      var info = { kind: f.kind, duration: f.duration || 0, width: L.video && L.video.video ? L.video.video.width : 0, height: L.video && L.video.video ? L.video.video.height : 0, hasAudio: !!L.audio };
      var vp = L.packets.filter(function (p) { return p.track === L.vi; }), ap = L.packets.filter(function (p) { return p.track === L.ai; });
      if (!L.video && L.audio && L.audio.codecId === 'A_FLAC') {
        var head = L.audio.codecPrivate && L.audio.codecPrivate.length ? L.audio.codecPrivate : null;
        if (!head) throw new Error('The FLAC sound has no header');
        return Object.assign(info, { blob: new Blob([head].concat(ap.map(function (p) { return p.data; })), { type: 'audio/flac' }), mime: 'audio/flac' });
      }
      var vc = L.video ? { 'V_MPEG4/ISO/AVC': 'avc', 'V_MPEGH/ISO/HEVC': 'hevc', V_VP9: 'vp9', V_AV1: 'av1', V_VP8: 'vp8' }[L.video.codecId] : null;
      var ac = L.audio ? { A_AAC: 'aac', A_OPUS: 'opus', A_VORBIS: 'vorbis' }[L.audio.codecId] || (/^A_AAC/.test(L.audio.codecId) ? 'aac' : null) : null;
      if ((L.video && !vc) || (L.audio && !ac)) throw new Error('This .bmmf holds ' + (L.video && !vc ? L.video.codecId : L.audio.codecId) + ', which BloodMedia cannot play');
      var webm = vc === 'vp8' || ac === 'vorbis';
      var Mx = webm ? root.WebMMuxer : root.Mp4Muxer, target = new Mx.ArrayBufferTarget();
      var o = { target: target, firstTimestampBehavior: 'offset' };
      if (L.video) o.video = { codec: webm ? { vp8: 'V_VP8', vp9: 'V_VP9', av1: 'V_AV1' }[vc] : vc, width: L.video.video.width, height: L.video.video.height };
      if (L.audio) o.audio = { codec: webm ? { opus: 'A_OPUS', vorbis: 'A_VORBIS' }[ac] : ac, numberOfChannels: L.audio.audio.channels || 2, sampleRate: Math.round(L.audio.audio.rate || 48000) };
      if (!webm) o.fastStart = 'in-memory';
      if ((webm && o.video && !o.video.codec) || (webm && o.audio && !o.audio.codec)) throw new Error('This .bmmf cannot be played here');
      var mux = new Mx.Muxer(o);
      // decode times for pictures from their presentation times (B-frames): the sorted times, as late as needed
      var pts = vp.map(function (p) { return p.time * scale; }), sorted = pts.slice().sort(function (a, b) { return a - b; }), delay = 0;
      for (var i = 0; i < pts.length; i++) delay = Math.max(delay, sorted[i] - pts[i]);
      var vmeta = L.video ? { decoderConfig: { codec: vc === 'avc' ? avcString(L.video.codecPrivate) : vc === 'hevc' ? 'hev1.1.6.L93.B0' : vc === 'vp9' ? 'vp09.00.10.08' : vc === 'av1' ? 'av01.0.08M.08' : 'vp8', codedWidth: L.video.video.width, codedHeight: L.video.video.height, description: L.video.codecPrivate || undefined } } : null;
      var ameta = L.audio ? { decoderConfig: { codec: ac === 'aac' ? 'mp4a.40.2' : ac, sampleRate: Math.round(L.audio.audio.rate || 48000), numberOfChannels: L.audio.audio.channels || 2, description: L.audio.codecPrivate || undefined } } : null;
      var all = L.packets.filter(function (p) { return p.track === L.vi || p.track === L.ai; }), vk = 0;
      // the next time in each track, for lengths
      var nextAt = {}, dur = {};
      for (var j = all.length - 1; j >= 0; j--) {
        var p = all[j];
        if (p.track === L.ai) { dur[j] = p.duration ? p.duration * scale : nextAt.a !== undefined ? Math.max(0, nextAt.a - p.time * scale) : 20000; nextAt.a = p.time * scale; }
      }
      var dts = sorted.map(function (x) { return x - delay; }), vlen = [];
      for (var d2 = 0; d2 < dts.length; d2++) vlen.push(d2 + 1 < dts.length ? Math.max(0, dts[d2 + 1] - dts[d2]) : (dts.length > 1 ? dts[1] - dts[0] : 33333));
      all.forEach(function (p, idx) {
        if (p.track === L.vi) {
          var k = vk++, t = pts[k];
          if (webm) mux.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', t, k === 0 ? vmeta : undefined);
          else mux.addVideoChunkRaw(p.data, p.key ? 'key' : 'delta', t, vlen[k], k === 0 ? vmeta : undefined, t - dts[k]);
        } else {
          var first = !ameta.used;
          ameta.used = true;
          if (webm) mux.addAudioChunkRaw(p.data, 'key', p.time * scale, first ? ameta : undefined);
          else mux.addAudioChunkRaw(p.data, 'key', p.time * scale, dur[idx], first ? ameta : undefined);
        }
      });
      mux.finalize();
      var mime = webm ? (L.video ? 'video/webm' : 'audio/webm') : (L.video ? 'video/mp4' : 'audio/mp4');
      return Object.assign(info, { blob: new Blob([target.buffer], { type: mime }), mime: mime });
    });
  };

  root.BMRec = R;
})(typeof self !== 'undefined' ? self : this);
