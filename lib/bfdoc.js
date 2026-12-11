/*!
 * bfdoc — BloodFlow document files (BloodGraphics .bgsi/.bgmm, BloodMedia .bmproj ...).
 * Part of the BloodFlow modules. Licensed GPL-2.0-only.
 *
 * A document file is a normal PNG picture (its preview: what file managers, image viewers
 * and the OS show as thumbnail) with the document stored in two private PNG chunks:
 *   bfHd  header: which format and version wrote it, what it needs to be read
 *   bfDt  data (may repeat): the document, packed and deflate-compressed
 * Files written without a preview use a bare container: "BFDC" + header + data.
 *
 * Reading never trusts the file name: BFDoc.sniff() looks at the bytes, BFDoc.open() finds
 * the format's decoder for the version that wrote the file and runs the upgrade steps up to
 * the current version, so files from older versions keep opening in newer ones. Files from
 * newer versions open when they declare that this version can read them (minReader).
 *
 * The data is packed with BFON, a small binary encoding for JSON-like values plus typed
 * number streams (delta + zig-zag varints for coordinates, raw floats for meshes, raw bytes
 * for embedded images). Similar numbers are stored together, which deflate compresses well.
 */
(function (root) {
  'use strict';
  var fflate = root.fflate || (typeof require === 'function' ? require('./fflate.js') : null);
  // LZMA (LZMA-JS, MIT) packs documents 15-50% smaller than deflate; optional.
  var LZMAlib = root.LZMA || (function () { try { return typeof require === 'function' ? require('./lzma.js').LZMA : null; } catch (e) { return null; } })();

  var PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  var RAW_MAGIC = [66, 70, 68, 67]; // "BFDC"
  var CONTAINER_VERSION = 1;
  var DATA_CHUNK = 1 << 20; // split data into 1 MB PNG chunks

  // ------------------------------------------------------------------ CRC-32 (PNG chunks)
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes, start, end, seed) {
    var c = seed === undefined ? 0xffffffff : seed;
    for (var i = start || 0, n = end === undefined ? bytes.length : end; i < n; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return c;
  }
  function crcFinal(c) { return (c ^ 0xffffffff) >>> 0; }

  // ------------------------------------------------------------------ byte writer / reader
  function Writer(size) { this.buf = new Uint8Array(size || 4096); this.len = 0; }
  Writer.prototype.ensure = function (n) {
    if (this.len + n <= this.buf.length) return;
    var cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    var nb = new Uint8Array(cap);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  };
  Writer.prototype.u8 = function (v) { this.ensure(1); this.buf[this.len++] = v & 255; };
  Writer.prototype.bytes = function (a) { this.ensure(a.length); this.buf.set(a, this.len); this.len += a.length; };
  Writer.prototype.u32 = function (v) { this.ensure(4); var b = this.buf, i = this.len; b[i] = v >>> 24; b[i + 1] = (v >>> 16) & 255; b[i + 2] = (v >>> 8) & 255; b[i + 3] = v & 255; this.len += 4; };
  // Unsigned LEB128 for integers up to 2^53.
  Writer.prototype.uvar = function (v) {
    this.ensure(8);
    while (v >= 128) { this.buf[this.len++] = (v % 128) | 128; v = Math.floor(v / 128); }
    this.buf[this.len++] = v;
  };
  Writer.prototype.svar = function (v) { this.uvar(v >= 0 ? v * 2 : -v * 2 - 1); };
  var F32 = new Float32Array(1), F32B = new Uint8Array(F32.buffer);
  var F64 = new Float64Array(1), F64B = new Uint8Array(F64.buffer);
  var LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  Writer.prototype.f32 = function (v) { F32[0] = v; this.ensure(4); for (var i = 0; i < 4; i++) this.buf[this.len++] = F32B[LITTLE ? i : 3 - i]; };
  Writer.prototype.f64 = function (v) { F64[0] = v; this.ensure(8); for (var i = 0; i < 8; i++) this.buf[this.len++] = F64B[LITTLE ? i : 7 - i]; };
  Writer.prototype.str = function (s) { var b = utf8(s); this.uvar(b.length); this.bytes(b); };
  Writer.prototype.result = function () { return this.buf.slice(0, this.len); };

  function Reader(bytes, pos, end) { this.b = bytes; this.p = pos || 0; this.end = end === undefined ? bytes.length : end; }
  Reader.prototype.need = function (n) { if (this.p + n > this.end) throw new Error('The file is cut short or damaged'); };
  Reader.prototype.u8 = function () { this.need(1); return this.b[this.p++]; };
  Reader.prototype.u32 = function () { this.need(4); var b = this.b, p = this.p; this.p += 4; return ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3]; };
  Reader.prototype.uvar = function () {
    var v = 0, mul = 1, byte;
    do {
      this.need(1);
      byte = this.b[this.p++];
      v += (byte & 127) * mul;
      mul *= 128;
      if (mul > 9007199254740992 * 128) throw new Error('Damaged number in the file');
    } while (byte & 128);
    return v;
  };
  Reader.prototype.svar = function () { var z = this.uvar(); return z % 2 ? -(z + 1) / 2 : z / 2; };
  Reader.prototype.f32 = function () { this.need(4); for (var i = 0; i < 4; i++) F32B[LITTLE ? i : 3 - i] = this.b[this.p++]; return F32[0]; };
  Reader.prototype.f64 = function () { this.need(8); for (var i = 0; i < 8; i++) F64B[LITTLE ? i : 7 - i] = this.b[this.p++]; return F64[0]; };
  Reader.prototype.bytes = function (n) { this.need(n); var s = this.b.subarray(this.p, this.p + n); this.p += n; return s; };
  Reader.prototype.str = function () { var n = this.uvar(); return fromUtf8(this.bytes(n)); };

  var te = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var td = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
  function utf8(s) { return te.encode(String(s)); }
  function fromUtf8(b) { return td.decode(b); }

  // ------------------------------------------------------------------ BFON value packing
  // Value tags
  var T_NULL = 0, T_FALSE = 1, T_TRUE = 2, T_INT = 3, T_F64 = 4, T_STR = 5, T_ARR = 6, T_OBJ = 7, T_STREAM = 8, T_F32 = 9, T_UNDEF = 10;
  // Stream kinds
  var S_DELTA = 1, S_INTS = 2, S_F32 = 3, S_BYTES = 4, S_UINTS = 5, S_F64 = 6, S_DELTA2 = 7;

  function Stream(kind, data, meta) { this.__bfs = kind; this.data = data; this.meta = meta || null; }
  var stream = {
    /** Integers stored as differences from the previous one (coordinates, sorted ids). */
    deltas: function (arr) { return new Stream(S_DELTA, arr); },
    /** Interleaved (x, y) integer pairs, each axis delta-coded on its own. */
    pairs: function (arr) { return new Stream(S_DELTA2, arr); },
    ints: function (arr) { return new Stream(S_INTS, arr); },
    uints: function (arr) { return new Stream(S_UINTS, arr); },
    floats: function (arr) { return new Stream(S_F32, arr); },
    doubles: function (arr) { return new Stream(S_F64, arr); },
    bytes: function (arr, mime) { return new Stream(S_BYTES, arr, mime || null); }
  };

  function isInt(v) { return Math.floor(v) === v && Math.abs(v) <= 9007199254740991; }

  /** Pack a JSON-like value (plus BFDoc.stream markers) into bytes. */
  function pack(value) {
    var strings = [], strIndex = new Map(), streams = [];
    function sid(s) {
      var i = strIndex.get(s);
      if (i === undefined) { i = strings.length; strings.push(s); strIndex.set(s, i); }
      return i;
    }
    var body = new Writer(1 << 14);
    function put(v) {
      if (v === null) return body.u8(T_NULL);
      if (v === undefined) return body.u8(T_UNDEF);
      if (v === false) return body.u8(T_FALSE);
      if (v === true) return body.u8(T_TRUE);
      if (typeof v === 'number') {
        if (isInt(v) && !(v === 0 && 1 / v < 0)) { body.u8(T_INT); body.svar(v); return; }
        if (Math.fround(v) === v || v !== v) { body.u8(T_F32); body.f32(v); return; }
        body.u8(T_F64); body.f64(v); return;
      }
      if (typeof v === 'string') { body.u8(T_STR); body.uvar(sid(v)); return; }
      if (v instanceof Stream) { body.u8(T_STREAM); body.uvar(streams.length); streams.push(v); return; }
      if (ArrayBuffer.isView(v)) {
        var s = v instanceof Uint8Array ? stream.bytes(v) : v instanceof Float32Array ? stream.floats(v) : v instanceof Float64Array ? stream.doubles(v) : stream.ints(v);
        body.u8(T_STREAM); body.uvar(streams.length); streams.push(s); return;
      }
      if (Array.isArray(v)) {
        body.u8(T_ARR); body.uvar(v.length);
        for (var i = 0; i < v.length; i++) put(v[i]);
        return;
      }
      if (typeof v === 'object') {
        var keys = Object.keys(v).filter(function (k) { return v[k] !== undefined && typeof v[k] !== 'function'; });
        body.u8(T_OBJ); body.uvar(keys.length);
        for (var j = 0; j < keys.length; j++) { body.uvar(sid(keys[j])); put(v[keys[j]]); }
        return;
      }
      body.u8(T_NULL);
    }
    put(value);
    var out = new Writer(body.len + 1024);
    out.bytes([66, 70, 79, 78, 1]); // "BFON" v1
    out.uvar(strings.length);
    for (var i = 0; i < strings.length; i++) out.str(strings[i]);
    out.uvar(streams.length);
    for (var k = 0; k < streams.length; k++) writeStream(out, streams[k]);
    out.bytes(body.result());
    return out.result();
  }

  function writeStream(out, s) {
    var d = s.data, n = d.length, i;
    out.u8(s.__bfs);
    out.uvar(n);
    if (s.__bfs === S_DELTA) { var prev = 0; for (i = 0; i < n; i++) { var v = Math.round(d[i]); out.svar(v - prev); prev = v; } }
    else if (s.__bfs === S_DELTA2) {
      var px = 0, py = 0;
      for (i = 0; i + 1 < n; i += 2) { var x = Math.round(d[i]), y = Math.round(d[i + 1]); out.svar(x - px); out.svar(y - py); px = x; py = y; }
    }
    else if (s.__bfs === S_INTS) for (i = 0; i < n; i++) out.svar(Math.round(d[i]));
    else if (s.__bfs === S_UINTS) for (i = 0; i < n; i++) out.uvar(Math.max(0, Math.round(d[i])));
    else if (s.__bfs === S_F32) { out.ensure(n * 4); for (i = 0; i < n; i++) out.f32(d[i]); }
    else if (s.__bfs === S_F64) { out.ensure(n * 8); for (i = 0; i < n; i++) out.f64(d[i]); }
    else if (s.__bfs === S_BYTES) { out.str(s.meta || ''); out.bytes(d instanceof Uint8Array ? d : new Uint8Array(d)); }
  }

  function readStream(r) {
    var kind = r.u8(), n = r.uvar(), i, out;
    if (n > 1e9) throw new Error('Damaged data in the file');
    if (kind === S_DELTA) { out = new Float64Array(n); var prev = 0; for (i = 0; i < n; i++) { prev += r.svar(); out[i] = prev; } return toInts(out); }
    if (kind === S_DELTA2) { out = new Float64Array(n); var px = 0, py = 0; for (i = 0; i + 1 < n; i += 2) { px += r.svar(); py += r.svar(); out[i] = px; out[i + 1] = py; } return toInts(out); }
    if (kind === S_INTS) { out = new Float64Array(n); for (i = 0; i < n; i++) out[i] = r.svar(); return toInts(out); }
    if (kind === S_UINTS) { out = new Float64Array(n); for (i = 0; i < n; i++) out[i] = r.uvar(); return toInts(out); }
    if (kind === S_F32) { out = new Float32Array(n); for (i = 0; i < n; i++) out[i] = r.f32(); return out; }
    if (kind === S_F64) { out = new Float64Array(n); for (i = 0; i < n; i++) out[i] = r.f64(); return out; }
    if (kind === S_BYTES) { var mime = r.str(); var b = r.bytes(n).slice(); if (mime) b.mime = mime; return b; }
    throw new Error('This file uses a newer kind of data (stream ' + kind + '). Update the module.');
  }
  function toInts(f) {
    for (var i = 0; i < f.length; i++) if (f[i] > 2147483647 || f[i] < -2147483648) return f;
    return Int32Array.from(f);
  }

  /** Unpack bytes made by pack(). Streams come back as typed arrays. */
  function unpack(bytes) {
    var r = new Reader(bytes);
    var magic = fromUtf8(r.bytes(4));
    if (magic !== 'BFON') throw new Error('Not BloodFlow data');
    var ver = r.u8();
    if (ver > 1) throw new Error('This file uses a newer data layout. Update the module.');
    var ns = r.uvar(), strings = new Array(ns), i;
    for (i = 0; i < ns; i++) strings[i] = r.str();
    var nstream = r.uvar(), streams = new Array(nstream);
    for (i = 0; i < nstream; i++) streams[i] = readStream(r);
    function get() {
      var t = r.u8();
      switch (t) {
        case T_NULL: return null;
        case T_UNDEF: return undefined;
        case T_FALSE: return false;
        case T_TRUE: return true;
        case T_INT: return r.svar();
        case T_F32: return r.f32();
        case T_F64: return r.f64();
        case T_STR: return strings[r.uvar()];
        case T_STREAM: return streams[r.uvar()];
        case T_ARR: { var n = r.uvar(), a = new Array(n); for (var j = 0; j < n; j++) a[j] = get(); return a; }
        case T_OBJ: { var m = r.uvar(), o = {}; for (var k = 0; k < m; k++) { var key = strings[r.uvar()]; o[key] = get(); } return o; }
        default: throw new Error('This file uses a newer kind of value (' + t + '). Update the module.');
      }
    }
    return get();
  }

  // ------------------------------------------------------------------ PNG chunks
  function isPng(b) { for (var i = 0; i < 8; i++) if (b[i] !== PNG_SIG[i]) return false; return b.length > 8; }
  function isRaw(b) { for (var i = 0; i < 4; i++) if (b[i] !== RAW_MAGIC[i]) return false; return true; }

  function chunks(b) {
    var out = [], p = 8;
    while (p + 12 <= b.length) {
      var len = ((b[p] << 24) >>> 0) + (b[p + 1] << 16) + (b[p + 2] << 8) + b[p + 3];
      var type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (p + 12 + len > b.length) break;
      out.push({ type: type, start: p, data: b.subarray(p + 8, p + 8 + len), end: p + 12 + len });
      p += 12 + len;
      if (type === 'IEND') break;
    }
    return out;
  }

  function writeChunk(w, type, data) {
    w.u32(data.length);
    var t = utf8(type);
    w.bytes(t);
    w.bytes(data);
    var c = crc32(t);
    c = crc32(data, 0, data.length, c);
    w.u32(crcFinal(c));
  }

  // ------------------------------------------------------------------ compression
  function lzmaBytes(r) {
    if (typeof r === 'string') return utf8(r); // LZMA-JS returns text when the bytes look like UTF-8
    var out = new Uint8Array(r.length);
    for (var i = 0; i < r.length; i++) out[i] = r[i] & 255;
    return out;
  }
  /**
   * { codec, data } for the payload. codec: 'deflate' | 'lzma' | 'best' (smaller of both).
   * opts: { deflateLevel (default 9, or 6 above 1 MB: much faster, about 1.5% bigger),
   *         lzmaMax (largest payload tried with LZMA: 4 MB in a worker, 1 MB on the page) }
   */
  function compress(payload, codec, level, opts) {
    opts = opts || {};
    // LZMA-JS packs about 1 MB a second: large documents (big screenshots) use deflate only
    var lzMax = opts.lzmaMax !== undefined ? opts.lzmaMax : (typeof document === 'undefined' ? 4 : 1) * 1024 * 1024;
    var lz = LZMAlib && (codec === 'lzma' || ((codec === 'best' || !codec) && payload.length <= lzMax));
    var dl = opts.deflateLevel !== undefined ? opts.deflateLevel : payload.length > 1024 * 1024 ? 6 : 9;
    var z = fflate.deflateSync(payload, { level: dl, mem: 12 });
    if (!lz || payload.length < 2048) return { codec: 'deflate', data: z };
    var l = lzmaBytes(LZMAlib.compress(payload, level || 1));
    return l.length < z.length ? { codec: 'lzma', data: l } : { codec: 'deflate', data: z };
  }
  function decompress(codec, data) {
    if (!codec || codec === 'deflate') return fflate.inflateSync(data);
    if (codec === 'none') return data;
    if (codec === 'lzma') {
      if (!LZMAlib) throw new Error('This file is LZMA-compressed and the LZMA reader is missing');
      return lzmaBytes(LZMAlib.decompress(data));
    }
    throw new Error('This file uses a newer compression (' + codec + '). Update the module.');
  }

  // ------------------------------------------------------------------ container
  /**
   * Write a document file.
   * info = { format, version, minReader, app, module, created, modified, extra }
   * payload = Uint8Array (usually pack(...) output); preview = PNG bytes or null (bare file)
   */
  function write(info, payload, preview, opts) {
    opts = opts || {};
    var packed = compress(payload, opts.codec || 'best', opts.lzmaLevel, opts);
    var z = packed.data;
    var header = pack({
      format: info.format, version: info.version, minReader: info.minReader || info.version,
      app: info.app || null, module: info.module || null,
      created: info.created || null, modified: info.modified || null,
      codec: packed.codec, size: payload.length, crc: crcFinal(crc32(payload)),
      extra: info.extra || null
    });
    var w = new Writer(z.length + header.length + (preview ? preview.length : 0) + 256);
    if (preview && isPng(preview)) {
      w.bytes(PNG_SIG);
      var list = chunks(preview);
      var wroteHeader = false;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.type === 'bfHd' || c.type === 'bfDt') continue;
        if (c.type === 'IEND') break;
        w.bytes(preview.subarray(c.start, c.end));
        if (c.type === 'IHDR' && !wroteHeader) {
          var hd = new Writer(header.length + 8);
          hd.u8(CONTAINER_VERSION);
          hd.bytes(header);
          writeChunk(w, 'bfHd', hd.result());
          wroteHeader = true;
        }
      }
      for (var p = 0; p < z.length || p === 0; p += DATA_CHUNK) writeChunk(w, 'bfDt', z.subarray(p, Math.min(z.length, p + DATA_CHUNK)));
      writeChunk(w, 'IEND', new Uint8Array(0));
    } else {
      w.bytes(RAW_MAGIC);
      w.u8(CONTAINER_VERSION);
      w.uvar(header.length);
      w.bytes(header);
      w.bytes(z);
    }
    return w.result();
  }

  /**
   * BloodFlow 1.2.1 and older saved files on Android as a text list of numbers
   * ("[137,80,78,...]") instead of the bytes themselves. Returns the real bytes, or null.
   */
  function unlist(b) {
    var n = b.length, i = 0;
    while (i < n && (b[i] === 32 || b[i] === 9 || b[i] === 10 || b[i] === 13)) i++;
    if (b[i] !== 0x5b || !(b[i + 1] >= 48 && b[i + 1] <= 57)) return null;
    var out = new Uint8Array(Math.ceil((n - i) / 2)), len = 0, v = -1, closed = false;
    for (i++; i < n; i++) {
      var c = b[i];
      if (closed) { if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return null; }
      else if (c >= 48 && c <= 57) { v = (v < 0 ? 0 : v * 10) + c - 48; if (v > 255) return null; }
      else if (c === 44 || c === 93) { if (v < 0) return null; out[len++] = v; v = -1; closed = c === 93; }
      else if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return null;
    }
    return closed ? out.slice(0, len) : null;
  }

  /** Bytes as they should be: damaged number-list files are turned back into bytes. */
  function fix(b) {
    if (!b || b.length < 4 || isRaw(b) || isPng(b)) return { bytes: b, repaired: false };
    var u = unlist(b);
    return u ? { bytes: u, repaired: true } : { bytes: b, repaired: false };
  }

  /** Quick look at the bytes: what kind of file is this? */
  function sniff(b) {
    if (!b || b.length < 4) return { kind: 'unknown' };
    var fixed = fix(b);
    if (fixed.repaired) { var s = sniff(fixed.bytes); s.repaired = true; return s; }
    if (isRaw(b)) {
      try { var r = new Reader(b, 4); r.u8(); var hl = r.uvar(); var h = unpack(r.bytes(hl)); return { kind: 'bfdoc', container: 'raw', format: h.format, version: h.version, header: h }; } catch (e) { return { kind: 'bfdoc', container: 'raw', damaged: true }; }
    }
    if (isPng(b)) {
      var list = chunks(b);
      for (var i = 0; i < list.length; i++) {
        if (list[i].type === 'bfHd') {
          try { var hh = unpack(list[i].data.subarray(1)); return { kind: 'bfdoc', container: 'png', format: hh.format, version: hh.version, header: hh }; } catch (e) { return { kind: 'bfdoc', container: 'png', damaged: true }; }
        }
        if (list[i].type === 'IDAT') break; // the header always comes before the picture
      }
      return { kind: 'png' };
    }
    var head = fromUtf8(b.subarray(0, Math.min(b.length, 512))).replace(/^﻿/, '').trimStart();
    if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return { kind: 'svg' };
    if (b[0] === 0xff && b[1] === 0xd8) return { kind: 'jpeg' };
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { kind: 'gif' };
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return { kind: 'webp' };
    if (b[0] === 0x42 && b[1] === 0x4d) return { kind: 'bmp' };
    if (fromUtf8(b.subarray(0, 7)) === 'BLENDER') return { kind: 'blend' };
    if (b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46) return { kind: 'glb' };
    return { kind: 'unknown' };
  }

  /** Read a document file: { header, payload (inflated bytes), container, preview (bool) }. */
  function read(b) {
    var header, z, container, fixed = fix(b);
    b = fixed.bytes;
    if (isRaw(b)) {
      var r = new Reader(b, 4);
      var cv = r.u8();
      if (cv > CONTAINER_VERSION) throw new Error('This file was saved by a newer BloodFlow module. Update the module to open it.');
      var hl = r.uvar();
      header = unpack(r.bytes(hl));
      z = b.subarray(r.p);
      container = 'raw';
    } else if (isPng(b)) {
      var list = chunks(b), parts = [], total = 0;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.type === 'bfHd') {
          if (c.data[0] > CONTAINER_VERSION) throw new Error('This file was saved by a newer BloodFlow module. Update the module to open it.');
          header = unpack(c.data.subarray(1));
        } else if (c.type === 'bfDt') { parts.push(c.data); total += c.data.length; }
      }
      if (!header) throw new Error('This is an ordinary PNG picture, not a BloodFlow document');
      z = new Uint8Array(total);
      for (var k = 0, off = 0; k < parts.length; k++) { z.set(parts[k], off); off += parts[k].length; }
      container = 'png';
    } else {
      throw new Error('Not a BloodFlow document');
    }
    var payload = decompress(header.codec, z);
    if (header.crc !== undefined && header.crc !== null && crcFinal(crc32(payload)) !== header.crc) throw new Error('The file is damaged (check sum does not match)');
    return { header: header, payload: payload, container: container, preview: container === 'png', repaired: fixed.repaired, bytes: fixed.repaired ? b : null };
  }

  // ------------------------------------------------------------------ formats and versions
  var formats = {};
  /**
   * Register a document format:
   * { current: N, minReader: M or fn(doc) -> M, encode(doc) -> value, decoders: { 1: fn(value, header), ... },
   *   upgrades: { 1: fn(doc) -> doc at version 2, ... } }
   */
  function register(name, spec) { formats[name] = spec; }

  function encodeDoc(name, doc, opts) {
    var f = formats[name];
    if (!f) throw new Error('Unknown format ' + name);
    opts = opts || {};
    var payload = pack(f.encode(doc));
    return write({
      format: name, version: f.current, minReader: typeof f.minReader === 'function' ? f.minReader(doc) : f.minReader || f.current,
      app: opts.app || null, module: opts.module || null,
      created: opts.created || null, modified: opts.modified || Math.floor(Date.now() / 1000), extra: opts.extra || null
    }, payload, opts.preview || null, opts);
  }

  /** Open document bytes: { format, doc, header, version, upgraded, newer, notes }. */
  function open(bytes, expected) {
    var file = read(bytes);
    var h = file.header, f = formats[h.format];
    if (!f) throw new Error('This is a ' + String(h.format).toUpperCase() + ' document. Open it with the module that makes them.');
    if (expected && expected.indexOf(h.format) < 0) throw new Error('This is a ' + String(h.format).toUpperCase() + ' document, not ' + expected.join(' or ').toUpperCase());
    var notes = [], version = h.version, decoder, newer = false;
    if (version > f.current) {
      if ((h.minReader || version) > f.current) throw new Error('This file was saved by a newer version (' + (h.module || 'format ' + version) + '). Update the module to open it.');
      newer = true;
      decoder = f.decoders[f.current];
      notes.push('Saved by a newer version; anything new in it may be left out.');
      version = f.current;
    } else {
      decoder = f.decoders[version];
      if (!decoder) throw new Error('No reader for ' + h.format + ' version ' + version);
    }
    var doc = decoder(unpack(file.payload), h);
    var from = version;
    while (version < f.current) {
      var step = f.upgrades && f.upgrades[version];
      if (!step) throw new Error('Cannot upgrade ' + h.format + ' version ' + version);
      doc = step(doc);
      version++;
    }
    if (from < f.current) notes.push('Upgraded from format version ' + from + '.');
    if (file.repaired) notes.push('The file was damaged by an older BloodFlow on Android and has been repaired.');
    return { format: h.format, doc: doc, header: h, version: f.current, upgraded: from < f.current, newer: newer, notes: notes, container: file.container, repaired: file.repaired, bytes: file.bytes };
  }

  // ------------------------------------------------------------------ small PNG encoder
  /**
   * Encode RGBA pixels as a compact PNG: up to 256 colours become a palette image (colours
   * are reduced with median cut when there are more), which is 2-3x smaller than what a
   * canvas writes for previews. opts.lossless keeps full colour.
   */
  function encodePng(img, opts) {
    opts = opts || {};
    var W = img.width, H = img.height, d = img.data, n = W * H;
    var colors = new Map(), i;
    for (i = 0; i < n; i++) {
      var c = ((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | d[i * 4 + 3]) >>> 0;
      colors.set(c, (colors.get(c) || 0) + 1);
      if (colors.size > 4096 && opts.lossless) break;
    }
    var w = new Writer(n + 1024);
    w.bytes(PNG_SIG);
    var ihdr = new Uint8Array(13);
    ihdr[0] = W >>> 24; ihdr[1] = (W >>> 16) & 255; ihdr[2] = (W >>> 8) & 255; ihdr[3] = W & 255;
    ihdr[4] = H >>> 24; ihdr[5] = (H >>> 16) & 255; ihdr[6] = (H >>> 8) & 255; ihdr[7] = H & 255;
    if (opts.lossless && colors.size > 256) {
      ihdr[8] = 8; ihdr[9] = 6;
      writeChunk(w, 'IHDR', ihdr);
      var raw = new Uint8Array((W * 4 + 1) * H);
      for (var y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; raw.set(d.subarray(y * W * 4, (y + 1) * W * 4), y * (W * 4 + 1) + 1); }
      writeChunk(w, 'IDAT', fflate.zlibSync(raw, { level: 9 }));
      writeChunk(w, 'IEND', new Uint8Array(0));
      return w.result();
    }
    var map = colors.size <= 256 ? null : quantize(colors, 256);
    var palette = [], index = new Map();
    colors.forEach(function (cnt, c) {
      var q = map ? map.get(c) : c;
      if (!index.has(q)) { index.set(q, palette.length); palette.push(q); }
    });
    // smaller bit depths for few colours
    var bits = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : palette.length <= 16 ? 4 : 8;
    ihdr[8] = bits; ihdr[9] = 3;
    writeChunk(w, 'IHDR', ihdr);
    var plte = new Uint8Array(palette.length * 3), trns = new Uint8Array(palette.length), lastAlpha = -1;
    palette.forEach(function (c, k) {
      plte[k * 3] = c >>> 24; plte[k * 3 + 1] = (c >>> 16) & 255; plte[k * 3 + 2] = (c >>> 8) & 255;
      trns[k] = c & 255;
      if ((c & 255) !== 255) lastAlpha = k;
    });
    writeChunk(w, 'PLTE', plte);
    if (lastAlpha >= 0) writeChunk(w, 'tRNS', trns.subarray(0, lastAlpha + 1));
    var stride = Math.ceil(W * bits / 8), rows = new Uint8Array((stride + 1) * H);
    for (var yy = 0; yy < H; yy++) {
      var o = yy * (stride + 1) + 1;
      for (var x = 0; x < W; x++) {
        var p = yy * W + x;
        var cc = ((d[p * 4] << 24) | (d[p * 4 + 1] << 16) | (d[p * 4 + 2] << 8) | d[p * 4 + 3]) >>> 0;
        var v = index.get(map ? map.get(cc) : cc);
        if (bits === 8) rows[o + x] = v;
        else { var per = 8 / bits, b = o + Math.floor(x / per), sh = 8 - bits * (x % per + 1); rows[b] |= v << sh; }
      }
    }
    writeChunk(w, 'IDAT', fflate.zlibSync(rows, { level: 9 }));
    writeChunk(w, 'IEND', new Uint8Array(0));
    return w.result();
  }

  // ------------------------------------------------------------------ PNG decoder
  /**
   * Decode a PNG to { width, height, data: RGBA bytes } with the exact values stored in the
   * file: no colour management, gamma or premultiplied alpha (which a canvas would apply), so
   * a screenshot converts to exactly the colours that were on the screen. All colour types,
   * bit depths 1-16 (16-bit keeps the high byte), transparency and interlacing.
   */
  function decodePng(b) {
    if (!isPng(b)) throw new Error('Not a PNG picture');
    var W = 0, H = 0, depth = 8, type = 6, interlace = 0, plte = null, trns = null, idat = [], size = 0;
    chunks(b).forEach(function (c) {
      var d = c.data;
      if (c.type === 'IHDR') {
        W = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
        H = ((d[4] << 24) | (d[5] << 16) | (d[6] << 8) | d[7]) >>> 0;
        depth = d[8]; type = d[9]; interlace = d[12];
      } else if (c.type === 'PLTE') plte = d;
      else if (c.type === 'tRNS') trns = d;
      else if (c.type === 'IDAT') { idat.push(d); size += d.length; }
    });
    if (!W || !H || W * H > 0x7fffffff / 4) throw new Error('This PNG has no usable size');
    var all = new Uint8Array(size), off = 0;
    idat.forEach(function (d) { all.set(d, off); off += d.length; });
    var raw = fflate.unzlibSync(all);
    var ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
    if (!ch) throw new Error('Unknown PNG colour type ' + type);
    var bpp = Math.max(1, (ch * depth) >> 3), out = new Uint8ClampedArray(W * H * 4), pos = 0;
    var tKey = null;
    if (trns && type === 0) tKey = [(trns[0] << 8) | trns[1]];
    if (trns && type === 2) tKey = [(trns[0] << 8) | trns[1], (trns[2] << 8) | trns[3], (trns[4] << 8) | trns[5]];
    function pass(x0, y0, dx, dy) {
      var w = Math.ceil((W - x0) / dx), h = Math.ceil((H - y0) / dy);
      if (w <= 0 || h <= 0) return;
      var stride = Math.ceil(w * ch * depth / 8), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
      for (var y = 0; y < h; y++) {
        var f = raw[pos++];
        cur.set(raw.subarray(pos, pos + stride));
        pos += stride;
        var i, a, up, ul, pa, pb, pc, p;
        for (i = 0; i < stride; i++) {
          a = i >= bpp ? cur[i - bpp] : 0; up = prev[i]; ul = i >= bpp ? prev[i - bpp] : 0;
          if (f === 1) cur[i] = cur[i] + a;
          else if (f === 2) cur[i] = cur[i] + up;
          else if (f === 3) cur[i] = cur[i] + ((a + up) >> 1);
          else if (f === 4) { p = a + up - ul; pa = Math.abs(p - a); pb = Math.abs(p - up); pc = Math.abs(p - ul); cur[i] = cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? up : ul); }
        }
        for (var x = 0; x < w; x++) {
          var s = new Array(ch);
          for (var k = 0; k < ch; k++) {
            if (depth === 8) s[k] = cur[x * ch + k];
            else if (depth === 16) s[k] = (cur[(x * ch + k) * 2] << 8) | cur[(x * ch + k) * 2 + 1];
            else { var bit = (x * ch + k) * depth; s[k] = (cur[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1); }
          }
          var o = (((y0 + y * dy) * W) + x0 + x * dx) * 4, r, g, bl, al = 255;
          if (type === 3) {
            var ix = s[0];
            r = plte ? plte[ix * 3] : 0; g = plte ? plte[ix * 3 + 1] : 0; bl = plte ? plte[ix * 3 + 2] : 0;
            if (trns && ix < trns.length) al = trns[ix];
          } else {
            var scale = depth === 16 ? function (v) { return v >> 8; } : depth === 8 ? function (v) { return v; } : function (v) { return Math.round(v * 255 / ((1 << depth) - 1)); };
            if (type === 0 || type === 4) { r = g = bl = scale(s[0]); if (type === 4) al = scale(s[1]); else if (tKey && s[0] === tKey[0]) al = 0; }
            else { r = scale(s[0]); g = scale(s[1]); bl = scale(s[2]); if (type === 6) al = scale(s[3]); else if (tKey && s[0] === tKey[0] && s[1] === tKey[1] && s[2] === tKey[2]) al = 0; }
          }
          out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = al;
        }
        var t = prev; prev = cur; cur = t;
      }
    }
    if (interlace) [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]].forEach(function (p) { pass(p[0], p[1], p[2], p[3]); });
    else pass(0, 0, 1, 1);
    return { width: W, height: H, data: out };
  }

  /** Median cut over a colour histogram (Map packedRGBA -> count) to k colours. */
  function quantize(colors, k) {
    var list = Array.from(colors.keys()), boxes = [{ c: list }];
    var ch = function (c, j) { return j === 0 ? c >>> 24 : j === 1 ? (c >>> 16) & 255 : j === 2 ? (c >>> 8) & 255 : c & 255; };
    var span = function (box) {
      var best = 0, range = -1;
      for (var j = 0; j < 4; j++) {
        var mn = 255, mx = 0;
        for (var i = 0; i < box.c.length; i++) { var v = ch(box.c[i], j); if (v < mn) mn = v; if (v > mx) mx = v; }
        if (mx - mn > range) { range = mx - mn; best = j; }
      }
      box.axis = best; box.range = range;
      box.weight = box.c.reduce(function (a, c) { return a + colors.get(c); }, 0);
    };
    span(boxes[0]);
    while (boxes.length < k) {
      var bi = -1, score = 0;
      for (var b = 0; b < boxes.length; b++) { var s2 = boxes[b].range * Math.sqrt(boxes[b].weight); if (boxes[b].c.length > 1 && s2 > score) { score = s2; bi = b; } }
      if (bi < 0) break;
      var box = boxes[bi], axis = box.axis;
      box.c.sort(function (a, c) { return ch(a, axis) - ch(c, axis); });
      var half = box.weight / 2, acc = 0, cut = 0;
      // both halves keep at least one colour
      for (; cut < box.c.length - 2; cut++) { acc += colors.get(box.c[cut]); if (acc >= half) break; }
      var A = { c: box.c.slice(0, cut + 1) }, B = { c: box.c.slice(cut + 1) };
      span(A); span(B);
      boxes.splice(bi, 1, A, B);
    }
    var map = new Map();
    boxes.forEach(function (box) {
      var s = [0, 0, 0, 0], t = 0;
      box.c.forEach(function (c) { var wgt = colors.get(c); for (var j = 0; j < 4; j++) s[j] += ch(c, j) * wgt; t += wgt; });
      var avg = ((Math.round(s[0] / t) << 24) | (Math.round(s[1] / t) << 16) | (Math.round(s[2] / t) << 8) | Math.round(s[3] / t)) >>> 0;
      box.c.forEach(function (c) { map.set(c, avg); });
    });
    return map;
  }

  // ------------------------------------------------------------------ previews
  var logoImage = null;
  function loadLogo() {
    if (logoImage) return logoImage;
    logoImage = new Promise(function (resolve) {
      if (typeof Image === 'undefined') return resolve(null);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = '/_sdk/logo.svg';
    });
    return logoImage;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /**
   * Make the preview picture: draw(ctx, x, y, w, h) paints the document scaled into the box.
   * opts: { width, height (document aspect), size: max pixels (default 256), style: 'film'
   * (film strip like a video preview) | 'plain', badge: true (BloodFlow star, bottom right) }
   * Resolves to PNG bytes.
   */
  function makePreview(draw, opts) {
    opts = opts || {};
    var size = opts.size || 256;
    var aspect = Math.max(0.2, Math.min(5, (opts.width || 1) / (opts.height || 1)));
    var film = opts.style !== 'plain';
    var W, H;
    if (aspect >= 1) { W = size; H = Math.round(size / aspect); } else { H = size; W = Math.round(size * aspect); }
    var holes = film ? Math.max(14, Math.round(Math.min(W, H) * 0.11)) : 0;
    if (film) { W += holes * 2; }
    W = Math.max(48, W); H = Math.max(48, H);
    var canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    var ctx = canvas.getContext('2d');
    return loadLogo().then(function (logo) {
      var x = 0, y = 0, w = W, h = H;
      if (film) {
        ctx.fillStyle = '#1e1e1e';
        roundRect(ctx, 0, 0, W, H, Math.min(W, H) * 0.06);
        ctx.fill();
        // sprocket holes on both sides, like a strip of film
        var n = Math.max(3, Math.round(H / (holes * 1.25)));
        var step = H / n, hw = holes * 0.46, hh = Math.min(step * 0.56, hw * 1.15);
        ctx.fillStyle = '#f4f4f4';
        for (var i = 0; i < n; i++) {
          var cy = step * (i + 0.5) - hh / 2;
          roundRect(ctx, (holes - hw) / 2, cy, hw, hh, hw * 0.25); ctx.fill();
          roundRect(ctx, W - holes + (holes - hw) / 2, cy, hw, hh, hw * 0.25); ctx.fill();
        }
        x = holes; y = Math.round(holes * 0.22); w = W - holes * 2; h = H - y * 2;
        ctx.save();
        roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.04);
        ctx.clip();
      } else {
        ctx.save();
      }
      // checkerboard behind transparent art
      if (opts.checker !== false) {
        var cs = Math.max(4, Math.round(Math.min(w, h) / 16));
        for (var cy2 = 0; cy2 < h; cy2 += cs) for (var cx = 0; cx < w; cx += cs) {
          ctx.fillStyle = ((cx / cs + cy2 / cs) & 1) ? '#cfcfcf' : '#f0f0f0';
          ctx.fillRect(x + cx, y + cy2, cs, cs);
        }
      }
      return Promise.resolve(draw(ctx, x, y, w, h)).then(function () {
        ctx.restore();
        if (opts.badge !== false && logo) {
          var s = Math.round(Math.min(W, H) * 0.3);
          var bx = W - s - (film ? holes * 0.55 : Math.round(s * 0.08)), by = H - s - Math.round(s * 0.08);
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.55)';
          ctx.shadowBlur = s * 0.18;
          ctx.drawImage(logo, bx, by, s, s);
          ctx.restore();
        }
        return encodePng(ctx.getImageData(0, 0, W, H), { lossless: opts.lossless });
      });
    });
  }

  var api = {
    pack: pack, unpack: unpack, stream: stream, Stream: Stream,
    write: write, read: read, sniff: sniff, fix: fix, unlist: unlist, chunks: chunks, crc32: function (b) { return crcFinal(crc32(b)); },
    register: register, formats: formats, encode: encodeDoc, open: open,
    makePreview: makePreview, encodePng: encodePng, decodePng: decodePng, compress: compress, decompress: decompress,
    hasLzma: function () { return !!LZMAlib; },
    Writer: Writer, Reader: Reader, utf8: utf8, fromUtf8: fromUtf8
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BFDoc = api;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
