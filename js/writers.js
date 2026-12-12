/*!
 * BloodReEncoder writers: picture formats written in JavaScript (ICO, ICNS, AVIF container,
 * PDF, DDS, Radiance HDR, farbfeld, WBMP, PAM, SVG) and the small readers that check them.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var W = {};

  // ------------------------------------------------------------------ bytes
  function Out() { this.parts = []; this.len = 0; }
  Out.prototype.bytes = function (b) { b = b instanceof Uint8Array ? b : new Uint8Array(b); this.parts.push(b); this.len += b.length; return this; };
  Out.prototype.u8 = function (v) { return this.bytes([v & 255]); };
  Out.prototype.u16le = function (v) { return this.bytes([v & 255, (v >> 8) & 255]); };
  Out.prototype.u32le = function (v) { return this.bytes([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]); };
  Out.prototype.u16be = function (v) { return this.bytes([(v >> 8) & 255, v & 255]); };
  Out.prototype.u32be = function (v) { return this.bytes([(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]); };
  Out.prototype.str = function (s) { var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return this.bytes(b); };
  Out.prototype.done = function () { var r = new Uint8Array(this.len), o = 0; this.parts.forEach(function (p) { r.set(p, o); o += p.length; }); return r; };
  W.Out = Out;
  function cat(list) { var o = new Out(); list.forEach(function (b) { o.bytes(b); }); return o.done(); }
  function ascii(b, a, n) { var s = ''; for (var i = a; i < a + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
  function be32(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
  function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function le16(b, o) { return b[o] | (b[o + 1] << 8); }

  // ------------------------------------------------------------------ resizing (for icons, mipmaps)
  function canvasOf(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  /** RGBA pixels fitted into w × h (kept in proportion, centred, see-through around), smooth. */
  W.fit = function (img, w, h, cover) {
    if (img.width === w && img.height === h) return img;
    var src = canvasOf(img.width, img.height);
    src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    var s = cover ? Math.max(w / img.width, h / img.height) : Math.min(w / img.width, h / img.height);
    var dw = Math.max(1, Math.round(img.width * s)), dh = Math.max(1, Math.round(img.height * s));
    // halve step by step for a clean small icon
    var cur = src, cw = img.width, ch = img.height;
    while (cw / 2 >= dw && ch / 2 >= dh) {
      var nw = Math.max(dw, Math.floor(cw / 2)), nh = Math.max(dh, Math.floor(ch / 2)), n = canvasOf(nw, nh), nx = n.getContext('2d');
      nx.imageSmoothingQuality = 'high';
      nx.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
      cur = n; cw = nw; ch = nh;
    }
    var c = canvasOf(w, h), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, cw, ch, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
    var d = x.getImageData(0, 0, w, h);
    return { width: w, height: h, data: d.data };
  };

  // ------------------------------------------------------------------ ICO
  /** BMP entry for an icon (32-bit BGRA, bottom-up, height doubled, empty AND mask). */
  function icoBmp(img) {
    var w = img.width, h = img.height, maskRow = Math.ceil(w / 32) * 4, o = new Out();
    o.u32le(40).u32le(w).u32le(h * 2).u16le(1).u16le(32).u32le(0).u32le(w * h * 4 + maskRow * h).u32le(0).u32le(0).u32le(0).u32le(0);
    var px = new Uint8Array(w * h * 4), d = img.data;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var s = ((h - 1 - y) * w + x) * 4, t = (y * w + x) * 4;
        px[t] = d[s + 2]; px[t + 1] = d[s + 1]; px[t + 2] = d[s]; px[t + 3] = d[s + 3];
      }
    }
    o.bytes(px);
    var mask = new Uint8Array(maskRow * h);
    for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++) if (d[((h - 1 - yy) * w + xx) * 4 + 3] === 0) mask[yy * maskRow + (xx >> 3)] |= 0x80 >> (xx & 7);
    o.bytes(mask);
    return o.done();
  }
  /**
   * ICO (or CUR) with several sizes. opts: { sizes: [16, 32, 48, 256], inner: 'png' | 'bmp' (small
   * sizes as BMP for the oldest Windows), png: function (img) -> Promise<Uint8Array>, cursor, hotspot }
   */
  W.ico = function (img, opts) {
    var sizes = (opts.sizes && opts.sizes.length ? opts.sizes : [16, 32, 48, 256]).slice().sort(function (a, b) { return a - b; });
    return Promise.all(sizes.map(function (s) {
      var px = W.fit(img, s, s);
      return opts.inner === 'bmp' && s < 256 ? Promise.resolve(icoBmp(px)) : opts.png(px);
    })).then(function (entries) {
      var o = new Out(), off = 6 + 16 * entries.length;
      o.u16le(0).u16le(opts.cursor ? 2 : 1).u16le(entries.length);
      entries.forEach(function (e, i) {
        var s = sizes[i];
        o.u8(s >= 256 ? 0 : s).u8(s >= 256 ? 0 : s).u8(0).u8(0);
        if (opts.cursor) { var hs = opts.hotspot || [0, 0]; o.u16le(Math.round(hs[0] * s)).u16le(Math.round(hs[1] * s)); } else o.u16le(1).u16le(32);
        o.u32le(e.length).u32le(off);
        off += e.length;
      });
      entries.forEach(function (e) { o.bytes(e); });
      return o.done();
    });
  };
  /** The entries of an ICO/CUR: [{ size, bytes, png }] (largest last). */
  W.icoEntries = function (b) {
    var n = le16(b, 4), out = [];
    for (var i = 0; i < n; i++) {
      var e = 6 + 16 * i, w = b[e] || 256, size = le32(b, e + 8), off = le32(b, e + 12);
      var bytes = b.subarray(off, off + size);
      out.push({ size: w, bytes: bytes, png: bytes[0] === 0x89 });
    }
    return out.sort(function (a, b2) { return a.size - b2.size; });
  };

  // ------------------------------------------------------------------ ICNS
  var ICNS_TYPES = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' };
  /** Apple icon (.icns) of PNG entries; sizes from 16 to 1024. */
  W.icns = function (img, opts) {
    var sizes = (opts.sizes && opts.sizes.length ? opts.sizes : [16, 32, 64, 128, 256, 512, 1024]).filter(function (s) { return ICNS_TYPES[s]; });
    return Promise.all(sizes.map(function (s) { return opts.png(W.fit(img, s, s)); })).then(function (pngs) {
      var body = new Out();
      pngs.forEach(function (p, i) { body.str(ICNS_TYPES[sizes[i]]).u32be(p.length + 8).bytes(p); });
      var b = body.done(), o = new Out();
      o.str('icns').u32be(b.length + 8).bytes(b);
      return o.done();
    });
  };
  W.icnsEntries = function (b) {
    var out = [], i = 8, total = Math.min(b.length, be32(b, 4));
    while (i + 8 <= total) {
      var type = ascii(b, i, 4), len = be32(b, i + 4);
      if (len < 8) break;
      var data = b.subarray(i + 8, i + len);
      out.push({ type: type, bytes: data, png: data[0] === 0x89 });
      i += len;
    }
    return out;
  };

  // ------------------------------------------------------------------ AVIF (AV1 in HEIF)
  /** AV1 frames out of an IVF file. */
  W.ivfFrames = function (b) {
    if (ascii(b, 0, 4) !== 'DKIF') throw new Error('Not an IVF file');
    var hl = le16(b, 6), i = hl, frames = [];
    while (i + 12 <= b.length) {
      var size = le32(b, i);
      frames.push(b.subarray(i + 12, i + 12 + size));
      i += 12 + size;
    }
    return frames;
  };
  function leb128(b, i) { var v = 0, n = 0; for (var k = 0; k < 8; k++) { var c = b[i + k]; v |= (c & 0x7f) << (7 * k); n++; if (!(c & 0x80)) break; } return { v: v >>> 0, n: n }; }
  /** OBUs of a temporal unit: [{ type, start, end (whole OBU), payload: [a, b] }] */
  function obus(b) {
    var out = [], i = 0;
    while (i < b.length) {
      var h = b[i], type = (h >> 3) & 15, ext = (h >> 2) & 1, hasSize = (h >> 1) & 1, p = i + 1 + ext, size;
      if (hasSize) { var l = leb128(b, p); size = l.v; p += l.n; } else size = b.length - p;
      out.push({ type: type, start: i, end: p + size, payload: [p, p + size] });
      i = p + size;
    }
    return out;
  }
  /** Bit reader for the AV1 sequence header. */
  function Bits(b, a) { this.b = b; this.pos = a * 8; }
  Bits.prototype.f = function (n) { var v = 0; for (var k = 0; k < n; k++) { v = v * 2 + ((this.b[this.pos >> 3] >> (7 - (this.pos & 7))) & 1); this.pos++; } return v; };
  /** The parts of an AV1 sequence header that av1C and pixi need. */
  function seqHeader(b, p) {
    var r = new Bits(b, p[0]), s = {};
    s.profile = r.f(3); s.still = r.f(1); s.reduced = r.f(1);
    var tier = 0, level = 0;
    if (s.reduced) { level = r.f(5); }
    else {
      var timing = r.f(1), decoderModel = 0, bufDelay = 0;
      if (timing) {
        r.f(32); r.f(32);
        if (r.f(1)) { var lz = 0; while (!r.f(1)) lz++; r.f(lz); }
        decoderModel = r.f(1);
        if (decoderModel) { bufDelay = r.f(5) + 1; r.f(32); r.f(5); r.f(5); }
      }
      var initDisplay = r.f(1), cnt = r.f(5) + 1;
      for (var i = 0; i < cnt; i++) {
        r.f(12);
        var lv = r.f(5), t = lv > 7 ? r.f(1) : 0;
        if (i === 0) { level = lv; tier = t; }
        if (decoderModel) { if (r.f(1)) { r.f(bufDelay); r.f(bufDelay); r.f(1); } }
        if (initDisplay) { if (r.f(1)) r.f(4); }
      }
    }
    s.level = level; s.tier = tier;
    var fwb = r.f(4) + 1, fhb = r.f(4) + 1;
    s.width = r.f(fwb) + 1; s.height = r.f(fhb) + 1;
    if (!s.reduced) { if (r.f(1)) { r.f(4); r.f(3); } }
    r.f(1); r.f(1); r.f(1);
    if (!s.reduced) {
      r.f(1); r.f(1); r.f(1); r.f(1);
      var orderHint = r.f(1);
      if (orderHint) { r.f(1); r.f(1); }
      var seqForce = r.f(1) ? 2 : r.f(1);
      if (seqForce > 0) { if (!r.f(1)) r.f(1); }
      if (orderHint) r.f(3);
    }
    r.f(1); r.f(1); r.f(1);
    // color_config
    var high = r.f(1), bits = 8;
    if (s.profile === 2 && high) bits = r.f(1) ? 12 : 10; else bits = high ? 10 : 8;
    s.bits = bits; s.high = high; s.twelve = bits === 12 ? 1 : 0;
    s.mono = s.profile === 1 ? 0 : r.f(1);
    var cp = 2, tc = 2, mc = 2;
    if (r.f(1)) { cp = r.f(8); tc = r.f(8); mc = r.f(8); }
    s.cp = cp; s.tc = tc; s.mc = mc;
    if (s.mono) { s.full = r.f(1); s.sx = 1; s.sy = 1; s.csp = 0; }
    else if (cp === 1 && tc === 13 && mc === 0) { s.full = 1; s.sx = 0; s.sy = 0; }
    else {
      s.full = r.f(1);
      if (s.profile === 0) { s.sx = 1; s.sy = 1; }
      else if (s.profile === 1) { s.sx = 0; s.sy = 0; }
      else if (bits === 12) { s.sx = r.f(1); s.sy = s.sx ? r.f(1) : 0; } else { s.sx = 1; s.sy = 0; }
      s.csp = s.sx && s.sy ? r.f(2) : 0;
    }
    return s;
  }
  function box(type, parts) { var body = cat(parts || []), o = new Out(); o.u32be(body.length + 8).str(type).bytes(body); return o.done(); }
  function fullbox(type, version, flags, parts) { var o = new Out(); o.u8(version).u8(flags >> 16).u8(flags >> 8).u8(flags); return box(type, [o.done()].concat(parts || [])); }
  function u16be(v) { return new Out().u16be(v).done(); }
  function u32be(v) { return new Out().u32be(v).done(); }
  /**
   * AVIF from AV1 still frames (IVF from FFmpeg's libaom encoder). color: IVF bytes; alpha: IVF bytes
   * of a monochrome AV1 picture for the transparency, or null.
   */
  W.avif = function (colorIvf, alphaIvf) {
    function item(ivf) {
      var tu = W.ivfFrames(ivf)[0], list = obus(tu), sh = null, data = [];
      list.forEach(function (o) {
        if (o.type === 2) return; // temporal delimiter
        if (o.type === 1 && !sh) sh = { s: seqHeader(tu, o.payload), obu: tu.subarray(o.start, o.end) };
        data.push(tu.subarray(o.start, o.end));
      });
      if (!sh) throw new Error('The AV1 picture has no sequence header');
      var s = sh.s, cfg = new Out();
      cfg.u8(0x81).u8((s.profile << 5) | s.level).u8((s.tier << 7) | (s.high << 6) | (s.twelve << 5) | (s.mono << 4) | (s.sx << 3) | (s.sy << 2) | (s.csp || 0)).u8(0);
      cfg.bytes(sh.obu);
      return { s: s, data: cat(data), av1C: box('av1C', [cfg.done()]) };
    }
    var c = item(colorIvf), a = alphaIvf ? item(alphaIvf) : null;
    var s = c.s, ispe = fullbox('ispe', 0, 0, [u32be(s.width), u32be(s.height)]);
    var pixi = function (it) { var n = it.s.mono ? 1 : 3, o = new Out(); o.u8(n); for (var k = 0; k < n; k++) o.u8(it.s.bits); return fullbox('pixi', 0, 0, [o.done()]); };
    var colr = (function () { var o = new Out(); o.str('nclx').u16be(s.cp).u16be(s.tc).u16be(s.mc).u8(s.full ? 0x80 : 0); return box('colr', [o.done()]); })();
    var props = [c.av1C, ispe, pixi(c), colr];
    var assoc = [[1, [1, 2, 3, 4]]];
    if (a) {
      var auxC = fullbox('auxC', 0, 0, [new Out().str('urn:mpeg:mpegB:cicp:systems:auxiliary:alpha').u8(0).done()]);
      props.push(a.av1C, pixi(a), auxC);
      assoc.push([2, [5, 2, 6, 7]]);
    }
    var hdlr = fullbox('hdlr', 0, 0, [u32be(0), new Out().str('pict').done(), new Uint8Array(12), new Uint8Array([0])]);
    var pitm = fullbox('pitm', 0, 0, [u16be(1)]);
    var infe = function (id, name) { return fullbox('infe', 2, 0, [u16be(id), u16be(0), new Out().str('av01').done(), new Out().str(name).u8(0).done()]); };
    var iinf = fullbox('iinf', 0, 0, [u16be(a ? 2 : 1), infe(1, 'Color')].concat(a ? [infe(2, 'Alpha')] : []));
    var iref = a ? fullbox('iref', 0, 0, [box('auxl', [u16be(2), u16be(1), u16be(1)])]) : null;
    var ipco = box('ipco', props);
    var ipma = (function () {
      var o = new Out();
      o.u32be(assoc.length);
      assoc.forEach(function (as) { o.u16be(as[0]).u8(as[1].length); as[1].forEach(function (p, k) { o.u8((k === 0 ? 0x80 : 0) | p); }); }); // av1C is essential
      return fullbox('ipma', 0, 0, [o.done()]);
    })();
    var iprp = box('iprp', [ipco, ipma]);
    var ftyp = box('ftyp', [new Out().str('avif').u32be(0).str('avifmif1miaf').done()]);
    // iloc needs the offsets of the data in mdat, which depend on the size of meta: build twice
    function build(offColor, offAlpha) {
      var o = new Out();
      o.u8(0x44).u8(0x00); // offset_size 4, length_size 4, base_offset_size 0, reserved
      o.u16be(a ? 2 : 1);
      o.u16be(1).u16be(0).u16be(1).u32be(offColor).u32be(c.data.length);
      if (a) o.u16be(2).u16be(0).u16be(1).u32be(offAlpha).u32be(a.data.length);
      var iloc = fullbox('iloc', 0, 0, [o.done()]);
      var parts = [hdlr, pitm, iloc, iinf];
      if (iref) parts.push(iref);
      parts.push(iprp);
      return fullbox('meta', 0, 0, parts);
    }
    var meta = build(0, 0), start = ftyp.length + meta.length + 8;
    meta = build(start, start + c.data.length);
    var mdat = box('mdat', [c.data].concat(a ? [a.data] : []));
    return cat([ftyp, meta, mdat]);
  };

  /** The AV1 data of an AVIF's primary item and its alpha item: { color, alpha } (Uint8Array | null). */
  W.avifItems = function (b) {
    function boxes(a, end) {
      var out = [];
      while (a + 8 <= end) {
        var size = be32(b, a), type = ascii(b, a + 4, 4), hdr = 8;
        if (size === 1) { size = be32(b, a + 8) * 4294967296 + be32(b, a + 12); hdr = 16; } else if (size === 0) size = end - a;
        if (size < hdr) break;
        out.push({ type: type, start: a + hdr, end: a + size });
        a += size;
      }
      return out;
    }
    function find(list, t) { return list.filter(function (x) { return x.type === t; })[0]; }
    function uint(p, n) { return n === 0 ? 0 : n === 2 ? (b[p] << 8) | b[p + 1] : n === 4 ? be32(b, p) : n === 8 ? be32(b, p) * 4294967296 + be32(b, p + 4) : 0; }
    var meta = find(boxes(0, b.length), 'meta');
    if (!meta) throw new Error('Not an AVIF file');
    var mc = boxes(meta.start + 4, meta.end), pitm = find(mc, 'pitm'), iloc = find(mc, 'iloc'), iref = find(mc, 'iref');
    var primary = pitm ? (b[pitm.start] === 0 ? uint(pitm.start + 4, 2) : uint(pitm.start + 4, 4)) : 1;
    var locs = {}, p = iloc.start, v = b[p];
    var os = b[p + 4] >> 4, ls = b[p + 4] & 15, bs = b[p + 5] >> 4, is = v === 1 || v === 2 ? b[p + 5] & 15 : 0;
    p += 6;
    var count = v < 2 ? uint(p, 2) : uint(p, 4); p += v < 2 ? 2 : 4;
    for (var i = 0; i < count; i++) {
      var id = v < 2 ? uint(p, 2) : uint(p, 4); p += v < 2 ? 2 : 4;
      if (v === 1 || v === 2) p += 2; // construction method (0: offsets in this file)
      p += 2; // data reference index
      var base = uint(p, bs); p += bs;
      var ext = uint(p, 2), parts = [];
      p += 2;
      for (var e = 0; e < ext; e++) { p += is; var off = uint(p, os); p += os; var len = uint(p, ls); p += ls; parts.push(b.subarray(base + off, base + off + len)); }
      locs[id] = parts.length === 1 ? parts[0] : cat(parts);
    }
    var alphaId = null;
    if (iref) {
      var rv = b[iref.start], refs = boxes(iref.start + 4, iref.end);
      refs.forEach(function (r) {
        if (r.type !== 'auxl') return;
        var q = r.start, from = rv === 0 ? uint(q, 2) : uint(q, 4); q += rv === 0 ? 2 : 4;
        var n = uint(q, 2); q += 2;
        for (var k = 0; k < n; k++) { var to = rv === 0 ? uint(q, 2) : uint(q, 4); q += rv === 0 ? 2 : 4; if (to === primary && alphaId === null) alphaId = from; }
      });
    }
    return { color: locs[primary] || null, alpha: alphaId !== null ? locs[alphaId] || null : null };
  };
  /** AV1 data in an IVF file (for FFmpeg's dav1d decoder). */
  W.ivf = function (av1) {
    var o = new Out();
    o.str('DKIF').u16le(0).u16le(32).str('AV01').u16le(0).u16le(0).u32le(1).u32le(1).u32le(1).u32le(0);
    o.u32le(av1.length).u32le(0).u32le(0).bytes(av1);
    return o.done();
  };

  // ------------------------------------------------------------------ PDF
  /**
   * One page with the picture. opts: { jpeg: Uint8Array (DCT data of the opaque picture) or null for
   * lossless Flate, page: 'picture' | 'a4' | 'letter', dpi, deflate: function (bytes) -> zlib bytes }
   */
  W.pdf = function (img, opts) {
    var w = img.width, h = img.height, dpi = opts.dpi || 96;
    var pw = w * 72 / dpi, ph = h * 72 / dpi;
    if (opts.page === 'a4' || opts.page === 'letter') {
      var P = opts.page === 'a4' ? [595.28, 841.89] : [612, 792];
      if (w > h) P = [P[1], P[0]];
      var s = Math.min((P[0] - 72) / pw, (P[1] - 72) / ph, 1);
      var iw = pw * s, ih = ph * s;
      var place = [P[0], P[1], (P[0] - iw) / 2, (P[1] - ih) / 2, iw, ih];
    } else place = [pw, ph, 0, 0, pw, ph];
    var d = img.data, hasAlpha = false;
    for (var i = 3; i < d.length; i += 4) if (d[i] !== 255) { hasAlpha = true; break; }
    var objs = [], f = function (n) { return (Math.round(n * 1000) / 1000).toString(); };
    var image, smask = null;
    if (opts.jpeg) image = { dict: '/Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', data: opts.jpeg };
    else {
      var rgb = new Uint8Array(w * h * 3);
      for (var p = 0, q = 0; p < d.length; p += 4, q += 3) { rgb[q] = d[p]; rgb[q + 1] = d[p + 1]; rgb[q + 2] = d[p + 2]; }
      image = { dict: '/Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode', data: opts.deflate(rgb) };
    }
    if (hasAlpha) {
      var al = new Uint8Array(w * h);
      for (var k = 0; k < al.length; k++) al[k] = d[k * 4 + 3];
      smask = { dict: '/Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode', data: opts.deflate(al) };
    }
    var content = 'q ' + f(place[4]) + ' 0 0 ' + f(place[5]) + ' ' + f(place[2]) + ' ' + f(place[3]) + ' cm /Im0 Do Q';
    // 1 catalog, 2 pages, 3 page, 4 content, 5 image, 6 smask
    objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
    objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(place[0]) + ' ' + f(place[1]) + '] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>';
    var o = new Out(), offsets = [];
    o.str('%PDF-1.4\n%âãÏÓ\n');
    function obj(n, head, stream) {
      offsets[n] = o.len;
      o.str(n + ' 0 obj\n');
      if (stream) { o.str('<< ' + head + ' /Length ' + stream.length + ' >>\nstream\n').bytes(stream).str('\nendstream\nendobj\n'); }
      else o.str(head + '\nendobj\n');
    }
    obj(1, objs[1]); obj(2, objs[2]); obj(3, objs[3]);
    obj(4, '', new Out().str(content).done());
    obj(5, image.dict + (smask ? ' /SMask 6 0 R' : ''), image.data);
    if (smask) obj(6, smask.dict, smask.data);
    var n = smask ? 7 : 6, xref = o.len;
    o.str('xref\n0 ' + n + '\n0000000000 65535 f \n');
    for (var j = 1; j < n; j++) o.str(String(offsets[j]).padStart(10, '0') + ' 00000 n \n');
    o.str('trailer\n<< /Size ' + n + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return o.done();
  };

  /**
   * The picture of a PDF written by W.pdf, to check it: { width, height, data } (JPEG pages need
   * `decodeJpeg(bytes) -> Promise<pixels>`), alpha from the soft mask.
   */
  W.readPdf = function (b, inflate, decodeJpeg) {
    var text = new TextDecoder('latin1').decode(b), re = /(\d+) 0 obj\n<< ([^\n]*?) \/Length (\d+) >>\nstream\n/g, m, image = null, mask = null;
    while ((m = re.exec(text))) {
      var dict = m[2], start = m.index + m[0].length, data = b.subarray(start, start + +m[3]);
      if (!/\/Subtype \/Image/.test(dict)) continue;
      var o = { w: +/\/Width (\d+)/.exec(dict)[1], h: +/\/Height (\d+)/.exec(dict)[1], dct: /DCTDecode/.test(dict), data: data };
      if (/DeviceGray/.test(dict)) mask = o; else image = o;
    }
    if (!image) return Promise.reject(new Error('No picture in this PDF'));
    var px = image.dct ? decodeJpeg(image.data) : Promise.resolve((function () {
      var rgb = inflate(image.data), out = new Uint8ClampedArray(image.w * image.h * 4);
      for (var i = 0, j = 0; i < out.length; i += 4, j += 3) { out[i] = rgb[j]; out[i + 1] = rgb[j + 1]; out[i + 2] = rgb[j + 2]; out[i + 3] = 255; }
      return { width: image.w, height: image.h, data: out };
    })());
    return px.then(function (p) {
      if (mask) { var a = inflate(mask.data); for (var k = 0; k < a.length; k++) p.data[k * 4 + 3] = a[k]; }
      return p;
    });
  };

  // ------------------------------------------------------------------ DDS (DirectDraw Surface)
  function rgb565(r, g, b) { return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3); }
  function unpack565(c) { var r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31; return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]; }
  /** BC1 colour block from 16 RGBA texels: endpoints along the main axis, best index per texel. */
  function bc1Block(px, punch, out, o) {
    var mr = 0, mg = 0, mb = 0, n = 0, i;
    for (i = 0; i < 16; i++) { if (punch && px[i * 4 + 3] < 128) continue; mr += px[i * 4]; mg += px[i * 4 + 1]; mb += px[i * 4 + 2]; n++; }
    var transparent = punch && n < 16;
    if (!n) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; out[o + 4] = out[o + 5] = out[o + 6] = out[o + 7] = 255; return; }
    mr /= n; mg /= n; mb /= n;
    // power iteration for the main axis of the covariance
    var c = [0, 0, 0, 0, 0, 0];
    for (i = 0; i < 16; i++) {
      if (punch && px[i * 4 + 3] < 128) continue;
      var r = px[i * 4] - mr, g = px[i * 4 + 1] - mg, b = px[i * 4 + 2] - mb;
      c[0] += r * r; c[1] += r * g; c[2] += r * b; c[3] += g * g; c[4] += g * b; c[5] += b * b;
    }
    var ax = [1, 1, 1];
    for (var it = 0; it < 6; it++) {
      var x = c[0] * ax[0] + c[1] * ax[1] + c[2] * ax[2], y = c[1] * ax[0] + c[3] * ax[1] + c[4] * ax[2], z = c[2] * ax[0] + c[4] * ax[1] + c[5] * ax[2];
      var m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) || 1;
      ax = [x / m, y / m, z / m];
    }
    var lo = Infinity, hi = -Infinity;
    for (i = 0; i < 16; i++) {
      if (punch && px[i * 4 + 3] < 128) continue;
      var t = (px[i * 4] - mr) * ax[0] + (px[i * 4 + 1] - mg) * ax[1] + (px[i * 4 + 2] - mb) * ax[2];
      if (t < lo) lo = t; if (t > hi) hi = t;
    }
    var len2 = ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2] || 1;
    function at(t) { return [Math.max(0, Math.min(255, mr + ax[0] * t / len2)), Math.max(0, Math.min(255, mg + ax[1] * t / len2)), Math.max(0, Math.min(255, mb + ax[2] * t / len2))]; }
    var A = at(hi), B = at(lo), c0 = rgb565(A[0], A[1], A[2]), c1 = rgb565(B[0], B[1], B[2]);
    if (transparent) { if (c0 > c1) { var tmp = c0; c0 = c1; c1 = tmp; } }
    else if (c0 < c1) { var t2 = c0; c0 = c1; c1 = t2; }
    else if (c0 === c1) { if (c1 > 0) c1--; else c0++; }
    var e0 = unpack565(c0), e1 = unpack565(c1), pal;
    if (c0 > c1) pal = [e0, e1, [(2 * e0[0] + e1[0]) / 3, (2 * e0[1] + e1[1]) / 3, (2 * e0[2] + e1[2]) / 3], [(e0[0] + 2 * e1[0]) / 3, (e0[1] + 2 * e1[1]) / 3, (e0[2] + 2 * e1[2]) / 3]];
    else pal = [e0, e1, [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2, (e0[2] + e1[2]) / 2], null];
    var bits = 0;
    for (i = 0; i < 16; i++) {
      var best = 0;
      if (transparent && px[i * 4 + 3] < 128) best = 3;
      else {
        var bd = Infinity;
        for (var k = 0; k < 4; k++) {
          if (!pal[k]) continue;
          var dr = px[i * 4] - pal[k][0], dg = px[i * 4 + 1] - pal[k][1], db = px[i * 4 + 2] - pal[k][2], dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
          if (dd < bd) { bd = dd; best = k; }
        }
      }
      bits |= best << (2 * i);
    }
    out[o] = c0 & 255; out[o + 1] = c0 >> 8; out[o + 2] = c1 & 255; out[o + 3] = c1 >> 8;
    out[o + 4] = bits & 255; out[o + 5] = (bits >> 8) & 255; out[o + 6] = (bits >> 16) & 255; out[o + 7] = (bits >>> 24) & 255;
  }
  /** BC3 alpha block: 8 levels between the smallest and largest alpha. */
  function bc3Alpha(px, out, o) {
    var lo = 255, hi = 0, i;
    for (i = 0; i < 16; i++) { var a = px[i * 4 + 3]; if (a < lo) lo = a; if (a > hi) hi = a; }
    out[o] = hi; out[o + 1] = lo;
    var pal = [hi, lo];
    if (hi > lo) for (i = 1; i < 7; i++) pal.push(((7 - i) * hi + i * lo) / 7);
    else for (i = 0; i < 6; i++) pal.push(lo);
    var bits = [];
    for (i = 0; i < 16; i++) {
      var best = 0, bd = 1e9;
      for (var k = 0; k < 8; k++) { var d = Math.abs(px[i * 4 + 3] - pal[k]); if (d < bd) { bd = d; best = k; } }
      bits.push(best);
    }
    var lo24 = 0, hi24 = 0;
    for (i = 0; i < 8; i++) lo24 |= bits[i] << (3 * i);
    for (i = 0; i < 8; i++) hi24 |= bits[8 + i] << (3 * i);
    out[o + 2] = lo24 & 255; out[o + 3] = (lo24 >> 8) & 255; out[o + 4] = (lo24 >> 16) & 255;
    out[o + 5] = hi24 & 255; out[o + 6] = (hi24 >> 8) & 255; out[o + 7] = (hi24 >> 16) & 255;
  }
  function compress(img, kind) {
    var w = img.width, h = img.height, bw = Math.max(1, Math.ceil(w / 4)), bh = Math.max(1, Math.ceil(h / 4));
    var bs = kind === 'bc1' ? 8 : 16, out = new Uint8Array(bw * bh * bs), px = new Uint8Array(64), d = img.data;
    for (var by = 0; by < bh; by++) for (var bx = 0; bx < bw; bx++) {
      for (var i = 0; i < 16; i++) {
        var x = Math.min(w - 1, bx * 4 + (i & 3)), y = Math.min(h - 1, by * 4 + (i >> 2)), s = (y * w + x) * 4;
        px[i * 4] = d[s]; px[i * 4 + 1] = d[s + 1]; px[i * 4 + 2] = d[s + 2]; px[i * 4 + 3] = d[s + 3];
      }
      var o = (by * bw + bx) * bs;
      if (kind === 'bc3') { bc3Alpha(px, out, o); bc1Block(px, false, out, o + 8); }
      else bc1Block(px, true, out, o);
    }
    return out;
  }
  function halve(img) {
    var w = Math.max(1, img.width >> 1), h = Math.max(1, img.height >> 1), d = img.data, out = new Uint8ClampedArray(w * h * 4), W0 = img.width, H0 = img.height;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var acc = [0, 0, 0, 0], wsum = 0;
      for (var dy = 0; dy < 2; dy++) for (var dx = 0; dx < 2; dx++) {
        var sx = Math.min(W0 - 1, x * 2 + dx), sy = Math.min(H0 - 1, y * 2 + dy), s = (sy * W0 + sx) * 4, a = d[s + 3] / 255;
        acc[0] += d[s] * a; acc[1] += d[s + 1] * a; acc[2] += d[s + 2] * a; acc[3] += d[s + 3]; wsum += a;
      }
      var t = (y * w + x) * 4;
      out[t] = wsum ? acc[0] / wsum : 0; out[t + 1] = wsum ? acc[1] / wsum : 0; out[t + 2] = wsum ? acc[2] / wsum : 0; out[t + 3] = acc[3] / 4;
    }
    return { width: w, height: h, data: out };
  }
  /** DDS: kind 'bc1' (DXT1, 1-bit transparency), 'bc3' (DXT5, smooth transparency) or 'rgba'; mipmaps. */
  W.dds = function (img, opts) {
    var kind = opts.kind || 'bc3', levels = [img];
    if (opts.mipmaps) while (levels[levels.length - 1].width > 1 || levels[levels.length - 1].height > 1) levels.push(halve(levels[levels.length - 1]));
    var data = levels.map(function (l) {
      if (kind === 'rgba') { var r = new Uint8Array(l.width * l.height * 4); r.set(l.data); return r; }
      return compress(l, kind);
    });
    var o = new Out(), w = img.width, h = img.height;
    var flags = 0x1 | 0x2 | 0x4 | 0x1000 | (levels.length > 1 ? 0x20000 : 0) | (kind === 'rgba' ? 0x8 : 0x80000);
    o.str('DDS ').u32le(124).u32le(flags).u32le(h).u32le(w);
    o.u32le(kind === 'rgba' ? w * 4 : data[0].length).u32le(0).u32le(levels.length);
    for (var i = 0; i < 11; i++) o.u32le(0);
    o.u32le(32);
    if (kind === 'rgba') o.u32le(0x41).u32le(0).u32le(32).u32le(0x000000ff).u32le(0x0000ff00).u32le(0x00ff0000).u32le(0xff000000);
    else o.u32le(0x4).str(kind === 'bc1' ? 'DXT1' : 'DXT5').u32le(0).u32le(0).u32le(0).u32le(0).u32le(0);
    o.u32le(0x1000 | (levels.length > 1 ? 0x400008 : 0)).u32le(0).u32le(0).u32le(0).u32le(0);
    data.forEach(function (d) { o.bytes(d); });
    return o.done();
  };

  // ------------------------------------------------------------------ Radiance HDR (RGBE)
  function lin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  /** Radiance .hdr with run-length rows; the 8-bit sRGB picture becomes linear light (exposure 1). */
  W.hdr = function (img, opts) {
    var w = img.width, h = img.height, d = img.data, o = new Out(), LUT = new Float32Array(256), exposure = (opts && opts.exposure) || 1;
    for (var i = 0; i < 256; i++) LUT[i] = lin(i) * exposure;
    o.str('#?RADIANCE\n# Written by BloodReEncoder\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=1.0\n\n-Y ' + h + ' +X ' + w + '\n');
    var row = new Uint8Array(w * 4);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var s = (y * w + x) * 4, r = LUT[d[s]], g = LUT[d[s + 1]], b = LUT[d[s + 2]], m = Math.max(r, g, b);
        if (m < 1e-32) { row[x] = row[w + x] = row[2 * w + x] = row[3 * w + x] = 0; continue; }
        var e = Math.ceil(Math.log2(m) + 1e-9), f = 256 / Math.pow(2, e);
        if (m * f >= 256) { e++; f /= 2; }
        row[x] = Math.min(255, Math.floor(r * f)); row[w + x] = Math.min(255, Math.floor(g * f)); row[2 * w + x] = Math.min(255, Math.floor(b * f)); row[3 * w + x] = e + 128;
      }
      if (w < 8 || w > 32767) { // flat
        var flat = new Uint8Array(w * 4);
        for (var k = 0; k < w; k++) { flat[k * 4] = row[k]; flat[k * 4 + 1] = row[w + k]; flat[k * 4 + 2] = row[2 * w + k]; flat[k * 4 + 3] = row[3 * w + k]; }
        o.bytes(flat);
        continue;
      }
      o.bytes([2, 2, w >> 8, w & 255]);
      for (var c = 0; c < 4; c++) {
        var base = c * w, p = 0, buf = [];
        while (p < w) {
          var run = 1;
          while (p + run < w && run < 127 && row[base + p + run] === row[base + p]) run++;
          if (run >= 3) { buf.push(128 + run, row[base + p]); p += run; continue; }
          var start = p, n = 0;
          while (p < w && n < 128) {
            var r2 = 1;
            while (p + r2 < w && r2 < 3 && row[base + p + r2] === row[base + p]) r2++;
            if (r2 >= 3) break;
            p++; n++;
          }
          buf.push(n);
          for (var q = start; q < start + n; q++) buf.push(row[base + q]);
        }
        o.bytes(buf);
      }
    }
    return o.done();
  };

  /** Reads a Radiance .hdr back without tone mapping (linear light -> sRGB), to check what was written. */
  W.readHdr = function (b) {
    var i = 0;
    function readLine() { var t = ''; while (i < b.length && b[i] !== 10) t += String.fromCharCode(b[i++]); i++; return t; }
    var l;
    do { l = readLine(); } while (l !== '' && i < b.length); // the header ends with an empty line
    var m = /-Y (\d+) \+X (\d+)/.exec(readLine());
    if (!m) throw new Error('Not a Radiance picture');
    var h = +m[1], w = +m[2], data = new Uint8ClampedArray(w * h * 4), row = new Uint8Array(w * 4), LUT = new Uint8Array(4097);
    for (var k = 0; k <= 4096; k++) { var v = k / 4096; LUT[k] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
    for (var y = 0; y < h; y++) {
      if (b[i] === 2 && b[i + 1] === 2 && ((b[i + 2] << 8) | b[i + 3]) === w) {
        i += 4;
        for (var ch = 0; ch < 4; ch++) {
          var p = 0;
          while (p < w) {
            var n = b[i++];
            if (n > 128) { n -= 128; var val = b[i++]; while (n--) row[ch * w + p++] = val; }
            else while (n--) row[ch * w + p++] = b[i++];
          }
        }
      } else {
        for (var x0 = 0; x0 < w; x0++) { row[x0] = b[i++]; row[w + x0] = b[i++]; row[2 * w + x0] = b[i++]; row[3 * w + x0] = b[i++]; }
      }
      for (var x = 0; x < w; x++) {
        var e = row[3 * w + x], t = (y * w + x) * 4;
        data[t + 3] = 255;
        if (!e) continue;
        var f = Math.pow(2, e - 136);
        data[t] = LUT[Math.min(4096, Math.round((row[x] + 0.5) * f * 4096))];
        data[t + 1] = LUT[Math.min(4096, Math.round((row[w + x] + 0.5) * f * 4096))];
        data[t + 2] = LUT[Math.min(4096, Math.round((row[2 * w + x] + 0.5) * f * 4096))];
      }
    }
    return { width: w, height: h, data: data };
  };

  // ------------------------------------------------------------------ small formats
  // ------------------------------------------------------------------ palette PNG with transparency
  /**
   * Up to `n` colours with their transparency (median cut in RGBA, see-through pixels get their own
   * entry), mapped with dithering: 'sierra2_4a' | 'floyd_steinberg' | 'bayer' | 'none'. A picture
   * with no more colours than that keeps every one (exact). -> { palette: [[r, g, b, a]], indices }
   */
  W.quantize = function (img, n, dither) {
    var d = img.data, px = img.width * img.height, i, hist = new Map(), clear = false;
    for (i = 0; i < px; i++) {
      if (d[i * 4 + 3] === 0) { clear = true; continue; }
      var k = ((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | d[i * 4 + 3]) >>> 0;
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    var slots = n - (clear ? 1 : 0), palette = [], exact = hist.size <= slots;
    if (exact) hist.forEach(function (c, k) { palette.push([k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255]); });
    else {
      // fewer, coarser colours first when a photo has very many
      var entries = [], shift = hist.size > 65536 ? 3 : 0;
      if (shift) {
        var coarse = new Map();
        hist.forEach(function (c, k) {
          var r = k >>> 24, g = (k >>> 16) & 255, b = (k >>> 8) & 255, a = k & 255, ck = ((r >> 3) << 15) | ((g >> 3) << 10) | ((b >> 3) << 5) | (a >> 3), e = coarse.get(ck);
          if (!e) coarse.set(ck, e = [0, 0, 0, 0, 0]);
          e[0] += r * c; e[1] += g * c; e[2] += b * c; e[3] += a * c; e[4] += c;
        });
        coarse.forEach(function (e) { entries.push([e[0] / e[4], e[1] / e[4], e[2] / e[4], e[3] / e[4], e[4]]); });
      } else hist.forEach(function (c, k) { entries.push([k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255, c]); });
      var boxes = [{ e: entries }];
      var stats = function (b) {
        var lo = [255, 255, 255, 255], hi = [0, 0, 0, 0], cnt = 0;
        b.e.forEach(function (x) { for (var c = 0; c < 4; c++) { if (x[c] < lo[c]) lo[c] = x[c]; if (x[c] > hi[c]) hi[c] = x[c]; } cnt += x[4]; });
        var ch = 0, best = -1;
        for (var c = 0; c < 4; c++) if (hi[c] - lo[c] > best) { best = hi[c] - lo[c]; ch = c; }
        b.ch = ch; b.range = best; b.count = cnt; b.score = best * Math.sqrt(cnt);
      };
      stats(boxes[0]);
      while (boxes.length < slots) {
        var bi = -1, bs = 0;
        boxes.forEach(function (b, j) { if (b.e.length > 1 && b.score > bs) { bs = b.score; bi = j; } });
        if (bi < 0) break;
        var box = boxes[bi], ch = box.ch;
        box.e.sort(function (x, y) { return x[ch] - y[ch]; });
        var half = box.count / 2, acc = 0, cut = 1;
        for (var j = 0; j < box.e.length - 1; j++) { acc += box.e[j][4]; if (acc >= half) { cut = j + 1; break; } }
        var a1 = { e: box.e.slice(0, cut) }, a2 = { e: box.e.slice(cut) };
        stats(a1); stats(a2);
        boxes.splice(bi, 1, a1, a2);
      }
      boxes.forEach(function (b) {
        var s0 = 0, s1 = 0, s2 = 0, s3 = 0, c = 0;
        b.e.forEach(function (x) { s0 += x[0] * x[4]; s1 += x[1] * x[4]; s2 += x[2] * x[4]; s3 += x[3] * x[4]; c += x[4]; });
        palette.push([Math.round(s0 / c), Math.round(s1 / c), Math.round(s2 / c), Math.round(s3 / c)]);
      });
    }
    var T = -1;
    if (clear) { T = palette.length; palette.push([0, 0, 0, 0]); }
    // nearest entry by premultiplied colour and alpha (so see-through colours count less)
    var P = palette.map(function (c) { var a = c[3] / 255; return [c[0] * a, c[1] * a, c[2] * a, c[3]]; });
    var cache = new Map();
    function nearest(r, g, b, a) {
      var al = a / 255, pr = r * al, pg = g * al, pb = b * al, best = 0, bd = Infinity;
      for (var q = 0; q < P.length; q++) {
        if (q === T && a > 0) continue;
        var e = P[q], dr = pr - e[0], dg = pg - e[1], db = pb - e[2], da = a - e[3], dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11 + da * da * 0.5;
        if (dd < bd) { bd = dd; best = q; }
      }
      return best;
    }
    var w = img.width, h = img.height, idx = new Uint8Array(px), mode = exact ? 'none' : dither || 'sierra2_4a';
    var err = mode === 'sierra2_4a' || mode === 'floyd_steinberg' ? [new Float32Array((w + 2) * 4), new Float32Array((w + 2) * 4)] : null;
    var BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
    var spread = 255 / Math.max(2, Math.cbrt(palette.length));
    for (var y = 0; y < h; y++) {
      if (err) { var tmp = err[0]; err[0] = err[1]; err[1] = tmp; err[1].fill(0); }
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        if (d[o + 3] === 0 && T >= 0) { idx[y * w + x] = T; continue; }
        var r = d[o], g = d[o + 1], b = d[o + 2], a = d[o + 3];
        if (err) { var eo = (x + 1) * 4; r += err[0][eo]; g += err[0][eo + 1]; b += err[0][eo + 2]; a += err[0][eo + 3]; }
        else if (mode === 'bayer') { var t = (BAYER[(y & 7) * 8 + (x & 7)] / 64 - 0.5) * spread; r += t; g += t; b += t; }
        r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b; a = a < 1 ? 1 : a > 255 ? 255 : a;
        var q;
        if (mode === 'none') { var key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0; q = cache.get(key); if (q === undefined) { q = nearest(r, g, b, a); cache.set(key, q); } }
        else q = nearest(r, g, b, a);
        idx[y * w + x] = q;
        if (err) {
          var c = palette[q], er = r - c[0], eg = g - c[1], eb = b - c[2], ea = a - c[3], e0 = err[0], e1 = err[1], base = (x + 1) * 4;
          var add = function (arr, off, f) { arr[off] += er * f; arr[off + 1] += eg * f; arr[off + 2] += eb * f; arr[off + 3] += ea * f; };
          if (mode === 'floyd_steinberg') { add(e0, base + 4, 7 / 16); add(e1, base - 4, 3 / 16); add(e1, base, 5 / 16); add(e1, base + 4, 1 / 16); }
          else { add(e0, base + 4, 2 / 4); add(e1, base - 4, 1 / 4); add(e1, base, 1 / 4); }
        }
      }
    }
    return { palette: palette, indices: idx, exact: exact };
  };
  var CRC = (function () { var t = new Int32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
  function crc32(bytes) { var c = -1; for (var i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
  function pngChunk(o, type, data) {
    var t = new Uint8Array(4 + data.length);
    for (var i = 0; i < 4; i++) t[i] = type.charCodeAt(i);
    t.set(data, 4);
    o.u32be(data.length).bytes(t).u32be(crc32(t));
  }
  /** A palette PNG (1, 2, 4 or 8 bits per pixel) with transparency per entry (tRNS). */
  W.pngIndexed = function (q, w, h, deflate) {
    var n = q.palette.length, bits = n <= 2 ? 1 : n <= 4 ? 2 : n <= 16 ? 4 : 8, o = new Out();
    o.bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    var ihdr = new Out().u32be(w).u32be(h).u8(bits).u8(3).u8(0).u8(0).u8(0).done();
    pngChunk(o, 'IHDR', ihdr);
    var plte = new Uint8Array(n * 3), trns = new Uint8Array(n), last = -1;
    q.palette.forEach(function (c, k) { plte[k * 3] = c[0]; plte[k * 3 + 1] = c[1]; plte[k * 3 + 2] = c[2]; trns[k] = c[3]; if (c[3] !== 255) last = k; });
    pngChunk(o, 'PLTE', plte);
    if (last >= 0) pngChunk(o, 'tRNS', trns.subarray(0, last + 1));
    var stride = Math.ceil(w * bits / 8), raw = new Uint8Array((stride + 1) * h), per = 8 / bits;
    for (var y = 0; y < h; y++) {
      var off = y * (stride + 1) + 1;
      for (var x = 0; x < w; x++) {
        var v = q.indices[y * w + x];
        if (bits === 8) raw[off + x] = v;
        else raw[off + Math.floor(x / per)] |= v << (8 - bits * (x % per + 1));
      }
    }
    pngChunk(o, 'IDAT', deflate(raw));
    pngChunk(o, 'IEND', new Uint8Array(0));
    return o.done();
  };

  /** sRGB 8-bit -> linear light, as a table. */
  var LIN = (function () { var t = new Float32Array(256); for (var i = 0; i < 256; i++) t[i] = lin(i); return t; })();
  function srgb8(v) { v = Math.max(0, Math.min(1, v)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
  W.srgb8 = srgb8;
  /** Linear floats (rows bottom-up when `flip`) -> 8-bit sRGB RGBA, rounded exactly. */
  W.fromLinear = function (f) {
    var w = f.width, h = f.height, ch = f.channels, out = new Uint8ClampedArray(w * h * 4);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var s = ((f.flip ? h - 1 - y : y) * w + x) * ch, t = (y * w + x) * 4;
      out[t] = srgb8(f.data[s]); out[t + 1] = srgb8(f.data[s + 1]); out[t + 2] = srgb8(f.data[s + 2]);
      out[t + 3] = ch > 3 ? Math.round(255 * Math.max(0, Math.min(1, f.data[s + 3]))) : 255;
    }
    return { width: w, height: h, data: out };
  };
  /** Planar linear floats (FFmpeg's gbrpf32le / gbrapf32le) for the EXR encoder. */
  W.linearPlanes = function (img, alpha) {
    var n = img.width * img.height, d = img.data, planes = alpha ? 4 : 3, f = new Float32Array(n * planes);
    for (var i = 0; i < n; i++) {
      f[i] = LIN[d[i * 4 + 1]]; f[n + i] = LIN[d[i * 4 + 2]]; f[2 * n + i] = LIN[d[i * 4]];
      if (alpha) f[3 * n + i] = d[i * 4 + 3] / 255;
    }
    return new Uint8Array(f.buffer);
  };
  /** PFM: 32-bit float RGB in linear light, rows from the bottom, little-endian. */
  W.pfm = function (img) {
    var w = img.width, h = img.height, d = img.data, head = 'PF\n' + w + ' ' + h + '\n-1.0\n', o = new Out();
    o.str(head);
    var f = new Float32Array(w * h * 3);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var s = ((h - 1 - y) * w + x) * 4, t = (y * w + x) * 3;
      f[t] = LIN[d[s]]; f[t + 1] = LIN[d[s + 1]]; f[t + 2] = LIN[d[s + 2]];
    }
    return o.bytes(new Uint8Array(f.buffer)).done();
  };
  W.readPfm = function (b) {
    var i = 0, fields = [], cur = '';
    while (fields.length < 4 && i < b.length) { var c = b[i++]; if (c === 10 || c === 32 || c === 9 || c === 13) { if (cur) { fields.push(cur); cur = ''; } } else cur += String.fromCharCode(c); }
    var color = fields[0] === 'PF', w = +fields[1], h = +fields[2], scale = +fields[3], le = scale < 0, ch = color ? 3 : 1;
    var dv = new DataView(b.buffer, b.byteOffset + i, w * h * ch * 4), data = new Uint8ClampedArray(w * h * 4);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var s = ((h - 1 - y) * w + x) * ch * 4, t = (y * w + x) * 4;
      for (var k = 0; k < 3; k++) data[t + k] = srgb8(dv.getFloat32(s + (color ? k : 0) * 4, le));
      data[t + 3] = 255;
    }
    return { width: w, height: h, data: data };
  };

  /** farbfeld: 16-bit RGBA, big-endian (8-bit values repeated). */
  W.farbfeld = function (img) {
    var w = img.width, h = img.height, d = img.data, out = new Uint8Array(16 + w * h * 8);
    out.set([0x66, 0x61, 0x72, 0x62, 0x66, 0x65, 0x6c, 0x64], 0);
    var dv = new DataView(out.buffer);
    dv.setUint32(8, w); dv.setUint32(12, h);
    for (var i = 0, o = 16; i < d.length; i++, o += 2) { out[o] = d[i]; out[o + 1] = d[i]; }
    return out;
  };
  W.readFarbfeld = function (b) {
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), w = dv.getUint32(8), h = dv.getUint32(12), data = new Uint8ClampedArray(w * h * 4);
    for (var i = 0; i < data.length; i++) data[i] = b[16 + i * 2];
    return { width: w, height: h, data: data };
  };
  /** WBMP (wireless bitmap): 1 bit per pixel, dithered (Floyd–Steinberg) or by threshold. */
  W.wbmp = function (img, opts) {
    var w = img.width, h = img.height, d = img.data, lum = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) { var a = d[i * 4 + 3] / 255; lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) * a + 255 * (1 - a); }
    var mb = function (v) { var bytes = [v & 127]; v >>>= 7; while (v) { bytes.unshift((v & 127) | 128); v >>>= 7; } return bytes; };
    var o = new Out(), rowBytes = Math.ceil(w / 8), bits = new Uint8Array(rowBytes * h), dither = !opts || opts.dither !== false;
    o.bytes([0, 0]).bytes(mb(w)).bytes(mb(h));
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var k = y * w + x, v = lum[k], white = v >= 128, err = v - (white ? 255 : 0);
      if (white) bits[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      if (dither) {
        if (x + 1 < w) lum[k + 1] += err * 7 / 16;
        if (y + 1 < h) { if (x > 0) lum[k + w - 1] += err * 3 / 16; lum[k + w] += err * 5 / 16; if (x + 1 < w) lum[k + w + 1] += err / 16; }
      }
    }
    return o.bytes(bits).done();
  };
  W.readWbmp = function (b) {
    var i = 2, rd = function () { var v = 0, c; do { c = b[i++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
    var w = rd(), h = rd(), rowBytes = Math.ceil(w / 8), data = new Uint8ClampedArray(w * h * 4);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var on = (b[i + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1, t = (y * w + x) * 4;
      data[t] = data[t + 1] = data[t + 2] = on ? 255 : 0; data[t + 3] = 255;
    }
    return { width: w, height: h, data: data };
  };
  /** PAM (Netpbm with transparency), used to hand frames to FFmpeg. */
  W.pam = function (img) {
    var head = 'P7\nWIDTH ' + img.width + '\nHEIGHT ' + img.height + '\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n';
    var o = new Out();
    o.str(head).bytes(new Uint8Array(img.data.buffer, img.data.byteOffset, img.width * img.height * 4));
    return o.done();
  };
  /** SVG with the picture inside (PNG), at its own size. */
  W.svgPicture = function (img, png, title) {
    var b64 = '', CH = 0x8000;
    for (var i = 0; i < png.length; i += CH) b64 += String.fromCharCode.apply(null, png.subarray(i, i + CH));
    b64 = btoa(b64);
    var esc = String(title || 'Picture').replace(/[<&>"]/g, function (c) { return { '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]; });
    var s = '<svg xmlns="http://www.w3.org/2000/svg" width="' + img.width + '" height="' + img.height + '" viewBox="0 0 ' + img.width + ' ' + img.height + '">\n<title>' + esc + '</title>\n<image width="' + img.width + '" height="' + img.height + '" image-rendering="optimizeQuality" href="data:image/png;base64,' + b64 + '"/>\n</svg>\n';
    return new TextEncoder().encode(s);
  };

  root.Writers = W;
})(typeof self !== 'undefined' ? self : this);
