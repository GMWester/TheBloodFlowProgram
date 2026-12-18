/*!
 * Blood Media Multi File (.bmmf): BloodFlow's own container for moving pictures and sound.
 * Licensed GPL-2.0-only. The format is described in FORMAT-bmmf.md.
 *
 * A .bmmf is modular: its tracks decide what it is (a video with several sound and subtitle
 * tracks, sound with synced lyrics, an audiobook with chapters, music with stems ...). It keeps
 * everything lossless: packets are stored exactly as they came, and everything that compresses
 * (metadata, packet tables, subtitles, fonts, and packet data when it helps) is compressed. Every
 * chunk carries a CRC-32, so damage is found and the rest still reads.
 *
 *   BMMF.sniff(bytes) -> bool
 *   BMMF.fromMatroska(reader, opts) -> Promise<Uint8Array>   an MKV (made by FFmpeg) as .bmmf
 *   BMMF.Writer(head, opts) -> { start() -> bytes, cluster(packets) -> bytes, finish(meta) -> bytes }
 *       a .bmmf written piece by piece (recordings): packets = [{ track, time, duration, key, data, … }]
 *   BMMF.read(reader) -> Promise<file>   { version, kind, title, duration, timestampScale, tracks,
 *       attachments, chapters, tags, bookmarks, poster, clusters: [{ at, time, count }] , complete }
 *   BMMF.attachment(reader, file, i) / BMMF.poster(reader, file) -> Promise<Uint8Array>
 *   BMMF.packets(reader, file) -> async iterator of packets (as Matroska.packets gives them)
 *   BMMF.matroskaLayout(reader) -> Promise<layout>   the file as a Matroska stream, worked out once
 *   BMMF.view(layout, readSync) -> { size, readSync(from, to) }   that stream read on demand (workers)
 *   BMMF.matroskaView(reader) -> Promise<view>   both at once (reader needs readSync)
 *   BMMF.verify(reader) -> Promise<{ damaged: [{ at, what }], chunks }>
 *   reader = { size, read(from, to) -> Promise<Uint8Array>, readSync?(from, to) -> Uint8Array }
 */
(function (root) {
  'use strict';
  var B = {}, MK = root.Matroska, FF = root.fflate;
  var SIG = [0x89, 0x42, 0x4d, 0x4d, 0x46, 0x0d, 0x0a, 0x1a];
  var VERSION = 1;
  var LZ = function () { return root.LZMA || null; };

  // ------------------------------------------------------------------ bytes
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b, c) { c = c === undefined ? 0xffffffff : c; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return c; }
  function cat(parts) { var n = 0, i; for (i = 0; i < parts.length; i++) n += parts[i].length; var o = new Uint8Array(n), p = 0; for (i = 0; i < parts.length; i++) { o.set(parts[i], p); p += parts[i].length; } return o; }
  function le32(v) { return new Uint8Array([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]); }
  function le64(v) { var hi = Math.floor(v / 4294967296); return cat([le32(v - hi * 4294967296), le32(hi)]); }
  function rd32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function rd64(b, o) { return rd32(b, o) + rd32(b, o + 4) * 4294967296; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function unutf8(b) { return new TextDecoder().decode(b); }
  function b64(b) { if (!b) return null; var s = ''; for (var i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }
  function unb64(s) { if (!s) return null; var t = atob(s), o = new Uint8Array(t.length); for (var i = 0; i < t.length; i++) o[i] = t.charCodeAt(i); return o; }

  /** Growing byte writer with LEB128 numbers (signed ones zig-zag). */
  function W() {
    var buf = new Uint8Array(1024), n = 0;
    function room(k) { if (n + k <= buf.length) return; var nb = new Uint8Array(Math.max(buf.length * 2, n + k)); nb.set(buf.subarray(0, n)); buf = nb; }
    var w = {
      u: function (v) { room(10); do { var x = v % 128; v = Math.floor(v / 128); buf[n++] = x | (v > 0 ? 128 : 0); } while (v > 0); return w; },
      s: function (v) { return w.u(v < 0 ? -2 * v - 1 : 2 * v); },
      bytes: function (b) { room(b.length); buf.set(b, n); n += b.length; return w; },
      done: function () { return buf.slice(0, n); }
    };
    return w;
  }
  function R(b, o) {
    var p = o || 0;
    var r = {
      u: function () { var v = 0, m = 1, x; do { x = b[p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v; },
      s: function () { var v = r.u(); return v % 2 ? -(v + 1) / 2 : v / 2; },
      bytes: function (k) { var x = b.subarray(p, p + k); p += k; return x; },
      get pos() { return p; }
    };
    return r;
  }

  // ------------------------------------------------------------------ compression
  var METHOD = { none: 0, deflate: 1, lzma: 2 };
  function pack(bytes, how) {
    if (how === 'none' || !bytes.length) return { method: 0, data: bytes };
    var z = FF.zlibSync(bytes, { level: 9 });
    var best = { method: 1, data: z };
    var L = LZ();
    if (L && how !== 'deflate' && bytes.length <= (how === 'lzma' ? 16 << 20 : 4 << 20)) {
      var r = L.compress(bytes, 9), l = new Uint8Array(r.length);
      for (var i = 0; i < r.length; i++) l[i] = r[i] & 255;
      if (l.length < z.length) best = { method: 2, data: l };
    }
    return best.data.length < bytes.length ? best : { method: 0, data: bytes };
  }
  function unpack(method, data) {
    if (!method) return data;
    if (method === 1) return FF.unzlibSync(data);
    if (method === 2) {
      var L = LZ();
      // LZMA-JS where it is loaded, else the XZ/LZMA decoder (lib/xz.js) where that is
      if (!L && root.XZ && root.XZ.lzma) return root.XZ.lzma(data);
      if (!L) throw new Error('This .bmmf has LZMA-compressed parts and the LZMA reader is missing');
      var r = L.decompress(data);
      return typeof r === 'string' ? utf8(r) : Uint8Array.from(r, function (x) { return x & 255; });
    }
    throw new Error('This .bmmf uses a newer compression (' + method + '): update the module');
  }

  // ------------------------------------------------------------------ chunks
  // type (4) · flags (1: 1 compressed, 2 critical, 4 copy) · method (1) · 0 (2) · size (8) · payload · CRC-32 (4)
  function chunk(type, payload, opts) {
    opts = opts || {};
    var p = opts.pack ? pack(payload, opts.pack) : { method: 0, data: payload };
    var head = new Uint8Array(16);
    for (var i = 0; i < 4; i++) head[i] = type.charCodeAt(i);
    head[4] = (p.method ? 1 : 0) | (opts.critical ? 2 : 0) | (opts.copy ? 4 : 0);
    head[5] = p.method;
    head.set(le64(p.data.length), 8);
    var c = crc32(p.data, crc32(head));
    return cat([head, p.data, le32((c ^ 0xffffffff) >>> 0)]);
  }
  function json(obj) { return utf8(JSON.stringify(obj)); }

  B.sniff = function (b) { if (!b || b.length < 8) return false; for (var i = 0; i < 8; i++) if (b[i] !== SIG[i]) return false; return true; };

  // ------------------------------------------------------------------ what a track is
  /** The kind of a file from its tracks: 'video', 'sound', 'subtitles' or 'empty'. */
  function kindOf(tracks) {
    if (tracks.some(function (t) { return t.type === 'video' && !t.cover; })) return 'video';
    if (tracks.some(function (t) { return t.type === 'audio'; })) return 'sound';
    if (tracks.some(function (t) { return t.type === 'subtitle'; })) return 'subtitles';
    return 'empty';
  }
  B.kindOf = kindOf;
  var TEXT_CODEC = /^S_TEXT\/|^S_SSA|^S_ASS|^D_WEBVTT|^S_KATE/;
  /** A track as stored in the head (binary parts in base64). */
  function trackJson(t, i, role) {
    var o = { index: i, number: t.number, uid: t.uid, type: t.type, codecId: t.codecId, codecPrivate: b64(t.codecPrivate), name: t.name || '', language: t.language || 'und',
      flags: Object.assign({}, t.flags || {}, role || {}), defaultDuration: t.defaultDuration || 0, codecDelay: t.codecDelay || 0, seekPreRoll: t.seekPreRoll || 0 };
    if (t.video) o.video = t.video;
    if (t.audio) o.audio = t.audio;
    if (t.raw) o.matroska = b64(t.raw);
    if (t.lossless) o.lossless = t.lossless;
    return o;
  }
  function trackFrom(j) {
    var t = Object.assign({}, j);
    t.codecPrivate = unb64(j.codecPrivate);
    t.raw = unb64(j.matroska);
    if (t.raw && j.edited) { t.changed = true; }
    return t;
  }

  // ------------------------------------------------------------------ writing
  /**
   * head = { title, timestampScale (ns per tick, 1e6), tracks: [Matroska-style tracks], attachments:
   *          [{ name, mime, description, uid, data }], chapters, tags, bookmarks, poster: { mime, data },
   *          info (Matroska info: raw kept), duration, roles: { trackIndex: { lyrics, stem, ... } } }
   * opts = { writer, compress: { trackIndex: 'none' | 'deflate' | 'lzma' } }
   */
  B.Writer = function (head, opts) {
    opts = opts || {};
    var at = 0, clusters = [], count = 0, chunks = 0, firstTime = null, lastTime = 0;
    var scale = head.timestampScale || 1000000;
    var comp = head.tracks.map(function (t, i) {
      if (opts.compress && opts.compress[i]) return opts.compress[i];
      // packet data is only ever deflated: players read it in workers, where only fflate is loaded
      return TEXT_CODEC.test(t.codecId || '') ? 'deflate' : 'auto';
    });
    function put(bytes) { at += bytes.length; chunks++; return bytes; }
    var w = {
      start: function () {
        var parts = [new Uint8Array(SIG)];
        at = SIG.length;
        var atts = (head.attachments || []).map(function (a, i) {
          var c = chunk('ATCH', a.data, { pack: /^(image\/(jpeg|png|webp|gif|avif)|video\/|audio\/|application\/(zip|gzip|x-7z))/.test(a.mime || '') ? 'none' : 'auto' });
          var meta = { name: a.name, mime: a.mime, description: a.description || '', uid: a.uid || i + 1, size: a.data.length, role: a.role || (/font|truetype|opentype/.test(a.mime || '') || /\.(ttf|otf|ttc|woff2?)$/i.test(a.name) ? 'font' : /^cover/i.test(a.name) ? 'cover' : 'file'), at: 0 };
          return { meta: meta, bytes: c };
        });
        var h = {
          format: 'bmmf', version: VERSION, minReader: 1, kind: kindOf(head.tracks), created: head.created || new Date().toISOString(), modified: new Date().toISOString(),
          writer: opts.writer || 'BloodFlow', title: head.title || (head.info && head.info.title) || '', duration: head.duration || 0, timestampScale: scale,
          tracks: head.tracks.map(function (t, i) { return trackJson(t, i, head.roles && head.roles[i]); }),
          attachments: atts.map(function (a) { return a.meta; }), chapters: head.chapters || { editions: [] }, tags: head.tags || [], bookmarks: head.bookmarks || [],
          matroska: { info: b64(head.info && head.info.raw), chapters: b64(head.chaptersRaw), tags: b64(head.tagsRaw), attachments: !!head.attachmentsRaw }
        };
        // attachments follow the head; their places are counted from the end of the head, so the
        // head's own (compressed) size does not change them
        var p = 0;
        atts.forEach(function (a) { a.meta.at = p; p += a.bytes.length; });
        var hb = chunk('HEAD', json(h), { pack: 'auto', critical: true });
        parts.push(put(hb));
        atts.forEach(function (a) { parts.push(put(a.bytes)); });
        if (head.poster && head.poster.data) parts.push(put(chunk('PICT', cat([utf8(head.poster.mime || 'image/png'), new Uint8Array([0]), head.poster.data]))));
        return cat(parts);
      },
      /** One cluster of packets (any tracks, in time order). */
      cluster: function (packets) {
        if (!packets.length) return new Uint8Array(0);
        var t0 = packets[0].time, table = W(), streams = [], byTrack = {};
        packets.forEach(function (p) { t0 = Math.min(t0, p.time); });
        // packet data: one stream of what stays as it is, one per track that compresses
        packets.forEach(function (p) {
          var how = comp[p.track];
          var key = how === 'none' ? 'raw' : 'z' + p.track;
          (byTrack[key] = byTrack[key] || []).push(p);
        });
        var keys = Object.keys(byTrack).sort(), order = [], streamOf = {};
        keys.forEach(function (k, si) {
          var list = byTrack[k], data = cat(list.map(function (p) { return p.data; }));
          var tr = k === 'raw' ? -1 : +k.slice(1), how = tr < 0 ? 'none' : comp[tr];
          var pk = how === 'none' ? { method: 0, data: data } : pack(data, 'deflate');
          // compression that saves under 2% is not worth the time to undo it when playing
          if (how === 'auto' && pk.method && pk.data.length > data.length * 0.98) pk = { method: 0, data: data };
          streams.push({ track: tr, method: pk.method, raw: data.length, data: pk.data });
          var off = 0;
          list.forEach(function (p) { streamOf[order.length] = null; p.__s = si; p.__o = off; off += p.data.length; });
        });
        table.u(1).s(t0).u(packets.length).u(streams.length);
        streams.forEach(function (s) { table.s(s.track).u(s.method).u(s.raw).u(s.data.length); });
        packets.forEach(function (p) {
          var fl = (p.key ? 1 : 0) | (p.invisible ? 2 : 0) | (p.discardable ? 4 : 0) | (p.group ? 8 : 0) | ((p.lacing || 0) << 3) /* bits 4-5 */
            | (p.refs && p.refs.length ? 64 : 0) | (p.discardPadding ? 128 : 0) | (p.additions && p.additions.length ? 256 : 0) | (p.duration !== null && p.duration !== undefined ? 512 : 0);
          table.u(p.track).s(p.time - t0).u(fl).u(p.data.length).u(p.__s);
          if (fl & 512) table.u(p.duration);
          if (fl & 64) { table.u(p.refs.length); p.refs.forEach(function (r) { table.s(r); }); }
          if (fl & 128) table.s(p.discardPadding);
          if (fl & 256) { table.u(p.additions.length); p.additions.forEach(function (a) { table.u(a[0]).u(a[1].length).bytes(a[1]); }); }
          delete p.__s; delete p.__o;
          if (firstTime === null || p.time < firstTime) firstTime = p.time;
          lastTime = Math.max(lastTime, p.time + (p.duration || 0));
        });
        var tb = pack(table.done(), 'deflate');
        var body = W().u(tb.method).u(tb.data.length).done();
        var payload = cat([body, tb.data].concat(streams.map(function (s) { return s.data; })));
        var keyTracks = {};
        packets.forEach(function (p) { if (p.key) keyTracks[p.track] = 1; });
        clusters.push({ at: at, time: t0, count: packets.length, keys: Object.keys(keyTracks).map(Number) });
        count += packets.length;
        return put(chunk('CLST', payload));
      },
      /** The index, final values (duration …) and the end. */
      finish: function (meta) {
        meta = meta || {};
        var dur = meta.duration || head.duration || (firstTime !== null ? (lastTime - firstTime) * scale / 1e9 : 0);
        var ix = W().u(clusters.length);
        var prev = 0, prevT = 0;
        clusters.forEach(function (c) { ix.u(c.at - prev).s(c.time - prevT).u(c.count).u(c.keys.length); c.keys.forEach(function (k) { ix.u(k); }); prev = c.at; prevT = c.time; });
        var parts = [];
        var indexAt = at;
        parts.push(put(chunk('INDX', ix.done(), { pack: 'deflate' })));
        var m = Object.assign({ duration: dur, packets: count, modified: new Date().toISOString() }, meta);
        var metaAt = at;
        parts.push(put(chunk('META', json(m), { pack: 'auto' })));
        parts.push(put(chunk('END ', cat([le64(indexAt), le64(metaAt)]), { critical: true })));
        return cat(parts);
      }
    };
    return w;
  };

  /** An MKV (as FFmpeg writes them) as a .bmmf; opts = { writer, roles: { trackIndex: {...} }, poster: { mime, data }, clusterSeconds } */
  B.fromMatroska = function (rd, opts) {
    opts = opts || {};
    return MK.read(rd).then(function (m) {
      var head = { title: m.info.title, timestampScale: m.info.timestampScale, duration: m.info.duration, info: m.info, tracks: m.tracks, attachments: m.attachments,
        chapters: m.chapters, tags: m.tags, chaptersRaw: m.chaptersRaw, tagsRaw: m.tagsRaw, attachmentsRaw: m.attachmentsRaw, roles: opts.roles, poster: opts.poster };
      var w = B.Writer(head, opts), parts = [w.start()], cur = [], t0 = null;
      var video = m.tracks.findIndex(function (t) { return t.type === 'video'; });
      var span = (opts.clusterSeconds || 2) * 1e9 / m.info.timestampScale;
      var it = MK.packets(rd, m);
      function next() {
        return it.next().then(function (r) {
          if (r.done) { if (cur.length) parts.push(w.cluster(cur)); parts.push(w.finish({ duration: m.info.duration })); return cat(parts); }
          var p = r.value, key = video < 0 || (p.track === video && p.key);
          if (cur.length && ((key && p.time - t0 >= span) || cur.length >= 20000 || Math.abs(p.time - t0) > 30000)) { parts.push(w.cluster(cur)); cur = []; }
          if (!cur.length) t0 = p.time;
          cur.push(p);
          return next();
        });
      }
      return next();
    });
  };

  // ------------------------------------------------------------------ reading
  function readChunk(rd, at) {
    return rd.read(at, Math.min(rd.size, at + 16)).then(function (h) {
      if (h.length < 16) return null;
      var type = String.fromCharCode(h[0], h[1], h[2], h[3]), size = rd64(h, 8);
      return { at: at, type: type, flags: h[4], method: h[5], size: size, data: at + 16, next: at + 16 + size + 4 };
    });
  }
  function payloadOf(rd, c) {
    return rd.read(c.data, c.data + c.size).then(function (d) { return unpack(c.method, d); });
  }
  function checked(rd, c) {
    return rd.read(c.at, c.next).then(function (all) {
      var got = rd32(all, all.length - 4), want = (crc32(all.subarray(0, all.length - 4)) ^ 0xffffffff) >>> 0;
      return { ok: got === want && all.length === c.next - c.at, bytes: all.subarray(16, 16 + c.size) };
    });
  }

  B.read = function (rd) {
    return rd.read(0, Math.min(rd.size, 8)).then(function (sig) {
      if (!B.sniff(sig)) throw new Error('This is not a Blood Media Multi File (.bmmf)');
      return readChunk(rd, 8);
    }).then(function (c) {
      if (!c || c.type !== 'HEAD') throw new Error('The .bmmf has no head');
      return payloadOf(rd, c).then(function (p) { return { head: JSON.parse(unutf8(p)), next: c.next }; });
    }).then(function (h) {
      var H = h.head;
      if (H.minReader > VERSION) throw new Error('This .bmmf needs a newer reader (version ' + H.minReader + '): update the module');
      var file = { version: H.version, kind: H.kind, title: H.title, duration: H.duration, timestampScale: H.timestampScale || 1000000, writer: H.writer,
        created: H.created, modified: H.modified, tracks: H.tracks.map(trackFrom),
        attachments: (H.attachments || []).map(function (x) { return Object.assign({}, x, { at: h.next + x.at }); }), chapters: H.chapters || { editions: [] },
        tags: H.tags || [], bookmarks: H.bookmarks || [], matroska: H.matroska || {}, clusters: [], poster: null, complete: false, firstChunk: h.next };
      // the end says where the index is; without it (a recording that stopped) the chunks are walked
      return rd.read(Math.max(0, rd.size - 36), rd.size).then(function (tail) {
        var e = tail.length >= 36 ? tail.subarray(tail.length - 36) : null;
        if (e && String.fromCharCode(e[0], e[1], e[2], e[3]) === 'END ') {
          var ix = rd64(e, 16), meta = rd64(e, 24);
          return readChunk(rd, ix).then(function (c) {
            if (!c || c.type !== 'INDX') throw new Error('index');
            return payloadOf(rd, c).then(function (p) {
              var r = R(p), n = r.u(), at = 0, t = 0;
              for (var i = 0; i < n; i++) { at += r.u(); t += r.s(); var cnt = r.u(), kn = r.u(), keys = []; for (var k = 0; k < kn; k++) keys.push(r.u()); file.clusters.push({ at: at, time: t, count: cnt, keys: keys }); }
              return readChunk(rd, meta).then(function (mc) { return mc && mc.type === 'META' ? payloadOf(rd, mc).then(function (mp) { Object.assign(file, pickMeta(JSON.parse(unutf8(mp)))); }) : null; });
            });
          }).then(function () { file.complete = true; }, function () { return walk(rd, file); });
        }
        return walk(rd, file);
      }).then(function () {
        return findPoster(rd, file);
      }).then(function () { return file; });
    });
  };
  var KNOWN = ['HEAD', 'ATCH', 'PICT', 'CLST', 'INDX', 'META', 'END '];
  function pickMeta(m) { var o = {}; ['duration', 'title', 'chapters', 'tags', 'bookmarks'].forEach(function (k) { if (m[k] !== undefined) o[k] = m[k]; }); return o; }
  /** Every chunk from the first, for files without an index (cut-off recordings). */
  function walk(rd, file) {
    var at = file.firstChunk;
    file.clusters = [];
    function next() {
      if (at + 20 > rd.size) return Promise.resolve();
      return readChunk(rd, at).then(function (c) {
        if (!c || c.next > rd.size || !/^[A-Z ]{4}$/.test(c.type)) return;
        if (c.type === 'CLST') {
          return checked(rd, c).then(function (k) {
            if (!k.ok) return; // a cut-off last cluster
            var t = clusterTable(k.bytes, c.method);
            file.clusters.push({ at: c.at, time: t.t0, count: t.count, keys: [] });
            at = c.next; return next();
          });
        }
        if (c.type === 'META') return payloadOf(rd, c).then(function (mp) { Object.assign(file, pickMeta(JSON.parse(unutf8(mp)))); at = c.next; return next(); });
        if (c.type === 'PICT') file.posterChunk = c;
        // a critical part this reader does not know: what follows it cannot be understood
        if ((c.flags & 2) && KNOWN.indexOf(c.type) < 0) return;
        at = c.next;
        return next();
      });
    }
    return next();
  }
  function findPoster(rd, file) {
    if (file.posterChunk) return Promise.resolve();
    var at = file.firstChunk;
    // the poster follows the head and the attachments
    function next(k) {
      if (k > (file.attachments.length + 2) || at + 20 > rd.size) return Promise.resolve();
      return readChunk(rd, at).then(function (c) {
        if (!c) return;
        if (c.type === 'PICT') { file.posterChunk = c; return; }
        if (c.type === 'CLST') return;
        at = c.next;
        return next(k + 1);
      });
    }
    return next(0).then(function () {
      if (file.posterChunk) file.poster = { size: file.posterChunk.size };
    });
  }

  /** A cluster's table: { t0, count, streams: [{ track, method, raw, size, at (in payload) }], packets }. */
  function clusterTable(payload, method) {
    var r = R(payload), tm = r.u(), tl = r.u();
    return clusterTableHead(payload, tm, tl, r.pos);
  }

  B.attachment = function (rd, file, i) {
    var a = file.attachments[i];
    return readChunk(rd, a.at).then(function (c) { if (!c || c.type !== 'ATCH') throw new Error('The attachment is missing'); return payloadOf(rd, c); });
  };
  B.poster = function (rd, file) {
    if (!file.posterChunk) return Promise.resolve(null);
    return payloadOf(rd, file.posterChunk).then(function (p) { var z = p.indexOf(0); return { mime: unutf8(p.subarray(0, z)), data: p.slice(z + 1) }; });
  };

  /** Every packet in file order, with its data. */
  B.packets = function (rd, file) {
    var ci = 0, queue = [];
    var it = {
      next: function () {
        if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
        if (ci >= file.clusters.length) return Promise.resolve({ value: undefined, done: true });
        var c = file.clusters[ci++];
        return readChunk(rd, c.at).then(function (ch) { return rd.read(ch.data, ch.data + ch.size); }).then(function (payload) {
          var t = clusterTable(payload, 0), data = t.streams.map(function (s) { return unpack(s.method, payload.subarray(s.at, s.at + s.size)); });
          t.packets.forEach(function (p) { p.data = data[p.stream].subarray(p.offset, p.offset + p.size); queue.push(p); });
          return it.next();
        });
      }
    };
    it[Symbol.asyncIterator] = function () { return it; };
    return it;
  };

  // ------------------------------------------------------------------ the Matroska view
  /**
   * The file as a Matroska stream, worked out from the head and every cluster's table (small reads):
   * { size, starts: Float64Array (virtual offset of each span), spans: [Uint8Array | [cluster, packet]],
   *   clusters: [{ at (chunk), data (payload start), streams, packets: [{ stream, offset, size }] }] }
   */
  B.matroskaLayout = function (rd, opts) {
    return B.read(rd).then(function (file) {
      // clusters to leave out (damaged ones, when rebuilding)
      if (opts && opts.skip && opts.skip.length) file.clusters = file.clusters.filter(function (c) { return opts.skip.indexOf(c.at) < 0; });
      var m = {
        info: { timestampScale: file.timestampScale, duration: file.duration, title: file.title, raw: unb64(file.matroska.info) },
        tracks: file.tracks.map(function (t) { var o = Object.assign({}, t); return o; }),
        chapters: file.chapters, chaptersRaw: unb64(file.matroska.chapters), tags: file.tags, tagsRaw: unb64(file.matroska.tags), attachments: []
      };
      var cls = [];
      return file.clusters.reduce(function (p, c, ci) {
        return p.then(function () {
          return readChunk(rd, c.at).then(function (ch) {
            // the table is at the start of the payload: read only as much as it needs
            return rd.read(ch.data, Math.min(ch.data + ch.size, ch.data + 16)).then(function (h) {
              var r = R(h), tm = r.u(), tl = r.u();
              return rd.read(ch.data, ch.data + r.pos + tl).then(function (tb) {
                var fake = new Uint8Array(r.pos + tl);
                fake.set(tb);
                var t = clusterTableHead(fake, tm, tl, r.pos);
                cls.push({ index: ci, data: ch.data, size: ch.size, t0: t.t0, streams: t.streams, packets: t.packets });
              });
            });
          });
        });
      }, Promise.resolve()).then(function () {
        // attachments for players and extractors are read from the .bmmf itself; the view carries the streams
        return Promise.all(file.attachments.map(function (a, i) { return B.attachment(rd, file, i).then(function (d) { m.attachments.push({ name: a.name, mime: a.mime, description: a.description, uid: a.uid, data: d }); }); }));
      }).then(function () {
        if (file.matroska.attachments) m.attachmentsChanged = true;
        var clusters = cls.map(function (c, ci) {
          return { time: c.t0, packets: c.packets.map(function (p, pi) { return Object.assign({}, p, { trackNumber: m.tracks[p.track].number, ref: [ci, pi] }); }) };
        });
        var lay = MK.layout(m, clusters, { app: 'BloodFlow .bmmf' });
        var starts = new Float64Array(lay.parts.length), spans = new Array(lay.parts.length), o = 0;
        lay.parts.forEach(function (x, i) { starts[i] = o; spans[i] = x.ref ? x.ref : x; o += x.ref ? x.size : x.length; });
        return { size: lay.size, starts: starts, spans: spans, clusters: cls.map(function (c) { return { data: c.data, streams: c.streams, packets: c.packets.map(function (p) { return { stream: p.stream, offset: p.offset, size: p.size }; }) }; }) };
      });
    });
  };
  /** The table part of a cluster's payload, from the bytes before its data. */
  function clusterTableHead(b, tm, tl, start) {
    var tb = unpack(tm, b.subarray(start, start + tl));
    var t = R(tb), ver = t.u();
    if (ver !== 1) throw new Error('This .bmmf uses a newer cluster layout (' + ver + '): update the module');
    var t0 = t.s(), n = t.u(), sn = t.u(), streams = [], at = start + tl;
    for (var i = 0; i < sn; i++) { var s = { track: t.s(), method: t.u(), raw: t.u(), size: t.u(), at: 0 }; s.at = at; at += s.size; streams.push(s); }
    var packets = [], offs = streams.map(function () { return 0; });
    for (var k = 0; k < n; k++) {
      var p = { track: t.u() };
      p.time = t0 + t.s();
      var fl = t.u();
      if (fl > 1023) throw new Error('This .bmmf uses newer packet flags: update the module');
      p.size = t.u(); p.stream = t.u();
      p.key = !!(fl & 1); p.invisible = !!(fl & 2); p.discardable = !!(fl & 4); p.group = !!(fl & 8); p.lacing = (fl >> 3) & 6;
      p.duration = fl & 512 ? t.u() : null;
      p.refs = [];
      if (fl & 64) { var rn = t.u(); for (var q = 0; q < rn; q++) p.refs.push(t.s()); }
      p.discardPadding = fl & 128 ? t.s() : null;
      p.additions = [];
      if (fl & 256) { var an = t.u(); for (var a = 0; a < an; a++) { var id = t.u(), len = t.u(); p.additions.push([id, t.bytes(len).slice()]); } }
      p.offset = offs[p.stream]; offs[p.stream] += p.size;
      packets.push(p);
    }
    return { version: ver, t0: t0, count: n, streams: streams, packets: packets };
  }
  /** Reads the Matroska view on demand; readSync(from, to) reads the .bmmf (synchronously, in workers). */
  B.view = function (lay, readSync) {
    var cache = [];
    function stream(ci, si) {
      for (var i = 0; i < cache.length; i++) if (cache[i].ci === ci && cache[i].si === si) return cache[i].bytes;
      var c = lay.clusters[ci], s = c.streams[si];
      var bytes = s.method ? unpack(s.method, readSync(c.data + s.at, c.data + s.at + s.size)) : null;
      cache.push({ ci: ci, si: si, bytes: bytes });
      if (cache.length > 8) cache.shift();
      return bytes;
    }
    function packet(ref, from, to) {
      var c = lay.clusters[ref[0]], p = c.packets[ref[1]], s = c.streams[p.stream];
      if (!s.method) { var at = c.data + s.at + p.offset; return readSync(at + from, at + to); }
      return stream(ref[0], p.stream).subarray(p.offset + from, p.offset + to);
    }
    return {
      size: lay.size,
      readSync: function (from, to) {
        to = Math.min(to, lay.size);
        if (to <= from) return new Uint8Array(0);
        var out = new Uint8Array(to - from), lo = 0, hi = lay.starts.length - 1;
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (lay.starts[mid] <= from) lo = mid; else hi = mid - 1; }
        for (var i = lo, o = 0; i < lay.starts.length && o < out.length; i++) {
          var st = lay.starts[i], sp = lay.spans[i], len = Array.isArray(sp) ? lay.clusters[sp[0]].packets[sp[1]].size : sp.length;
          var a = Math.max(0, from - st), e = Math.min(len, to - st);
          if (e <= a) continue;
          out.set(Array.isArray(sp) ? packet(sp, a, e) : sp.subarray(a, e), o);
          o += e - a;
        }
        return out;
      }
    };
  };
  B.matroskaView = function (rd) {
    return B.matroskaLayout(rd).then(function (lay) { var v = B.view(lay, rd.readSync); v.layout = lay; return v; });
  };

  /**
   * A new .bmmf from what is readable in one (rd needs readSync): clusters whose checksum fails
   * are left out, a file that was never finished (a recording that stopped) gets its index and its
   * end; tracks, roles, attachments, chapters, tags and the poster stay.
   * -> Promise<{ bytes, dropped (clusters left out), finished (it had no end), file }>
   */
  B.rebuild = function (rd, opts) {
    opts = opts || {};
    var file = null, bad = [], poster = null;
    return B.verify(rd).then(function (v) {
      bad = v.damaged.filter(function (d) { return d.type === 'CLST'; }).map(function (d) { return d.at; });
      return B.read(rd);
    }).then(function (f) {
      file = f;
      return B.poster(rd, f).catch(function () { return null; });
    }).then(function (p) {
      poster = p;
      return B.matroskaLayout(rd, { skip: bad });
    }).then(function (lay) {
      var view = B.view(lay, rd.readSync), roles = {};
      file.tracks.forEach(function (t, i) { var f = t.flags || {}, r = {}; if (f.lyrics) r.lyrics = true; if (f.stem) r.stem = f.stem; if (Object.keys(r).length) roles[i] = r; });
      var vr = { size: view.size, read: function (a, b) { return Promise.resolve(view.readSync(a, Math.min(b, view.size))); } };
      return B.fromMatroska(vr, { writer: opts.writer || file.writer || 'BloodFlow', roles: roles, poster: poster });
    }).then(function (bytes) {
      return { bytes: bytes, dropped: bad.length, finished: !file.complete, file: file };
    });
  };

  // ------------------------------------------------------------------ checking
  B.verify = function (rd) {
    var damaged = [], chunks = 0, at = 8;
    var NAMES = { HEAD: 'the head (tracks, chapters, tags)', ATCH: 'an attachment', PICT: 'the poster', CLST: 'pictures and sound (a cluster of packets)', INDX: 'the index', META: 'the closing information', 'END ': 'the end' };
    function next() {
      if (at + 20 > rd.size) return Promise.resolve();
      return readChunk(rd, at).then(function (c) {
        if (!c || !/^[A-Z ]{4}$/.test(c.type) || c.next > rd.size) { damaged.push({ at: at, what: 'the file is cut off or broken from here on' }); return; }
        chunks++;
        return checked(rd, c).then(function (k) {
          if (!k.ok) damaged.push({ at: c.at, what: NAMES[c.type] || c.type, type: c.type });
          at = c.next;
          return next();
        });
      });
    }
    return rd.read(0, 8).then(function (s) {
      if (!B.sniff(s)) { damaged.push({ at: 0, what: 'not a .bmmf' }); return; }
      return next();
    }).then(function () { return { damaged: damaged, chunks: chunks }; });
  };

  B.VERSION = VERSION;
  B._internal = { chunk: chunk, clusterTable: clusterTable, pack: pack, unpack: unpack, W: W, R: R };
  root.BMMF = B;
})(typeof self !== 'undefined' ? self : this);
