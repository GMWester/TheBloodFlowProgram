/*!
 * BleedingGallery picture decoders for formats web views cannot show: TIFF (UTIF; JPEG-compressed
 * TIFF through the web view's JPEG decoder), TGA,
 * OpenEXR and Radiance HDR (three.js loaders, tone-mapped), Photoshop PSD (the flattened
 * picture), QOI, PCX and PNM/PAM; JPEG XL and JPEG XR with their own decoders compiled to
 * WebAssembly (js/codec-worker.js, in a worker). Licensed GPL-2.0-only.
 *   Decoders.handles(ext) -> bool
 *   Decoders.decode(ext, ArrayBuffer) -> { width, height, data: Uint8ClampedArray RGBA }
 */
(function (root) {
  'use strict';
  var D = {};
  var T = function () { return root.THREE; };
  var EXTS = { tif: 1, tiff: 1, tga: 1, icb: 1, vda: 1, vst: 1, exr: 1, hdr: 1, psd: 1, qoi: 1, pcx: 1, pbm: 1, pgm: 1, ppm: 1, pnm: 1, pam: 1, pfm: 1, jxl: 1, jxr: 1, wdp: 1, hdp: 1 };
  // JPEG XL and JPEG XR: WebAssembly decoders in a worker (loaded when first needed)
  var cw = null, cwSeq = 0, cwWait = {};
  function codec(op, buf) {
    if (typeof Worker === 'undefined') return Promise.reject(new Error('no workers'));
    if (!cw) {
      cw = new Worker('js/codec-worker.js');
      cw.onmessage = function (e) { var d = e.data, w = cwWait[d.id]; if (!w) return; delete cwWait[d.id]; if (d.ok) w.resolve(d.result); else w.reject(new Error(d.error)); };
      cw.onerror = function (e) { var l = cwWait; cwWait = {}; cw = null; Object.keys(l).forEach(function (k) { l[k].reject(new Error((e && e.message) || 'The picture decoder stopped')); }); };
    }
    return new Promise(function (resolve, reject) {
      var id = ++cwSeq, copy = buf.slice(0);
      cwWait[id] = { resolve: resolve, reject: reject };
      cw.postMessage({ id: id, op: op, bytes: copy }, [copy]);
    });
  }
  D._codec = codec;
  D.handles = function (ext) { return !!EXTS[String(ext || '').toLowerCase()]; };

  function rgbaOut(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  /** Floating-point RGBA -> 8-bit with exposure, Reinhard tone mapping and sRGB gamma. */
  function toneMap(src, w, h, channels, flip) {
    var out = rgbaOut(w, h), d = out.data, sum = 0, n = 0;
    for (var i = 0; i < w * h; i += Math.max(1, Math.floor(w * h / 4096))) { var L = 0.2126 * src[i * channels] + 0.7152 * src[i * channels + 1] + 0.0722 * src[i * channels + 2]; if (L > 0 && isFinite(L)) { sum += Math.log(1e-4 + L); n++; } }
    var key = 0.18 / Math.exp(n ? sum / n : 0);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var si = ((flip ? h - 1 - y : y) * w + x) * channels, oi = (y * w + x) * 4;
      for (var c = 0; c < 3; c++) {
        var v = Math.max(0, src[si + c]) * key;
        v = v / (1 + v);
        d[oi + c] = Math.round(255 * Math.pow(v, 1 / 2.2));
      }
      d[oi + 3] = channels > 3 ? Math.round(255 * Math.max(0, Math.min(1, src[si + 3]))) : 255;
    }
    return out;
  }
  function half(u) { // float16 -> float32
    var s = (u & 0x8000) >> 15, e = (u & 0x7c00) >> 10, f = u & 0x03ff;
    if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    if (e === 31) return f ? NaN : (s ? -Infinity : Infinity);
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
  }

  /*
   * JPEG-compressed TIFF (compression 7, what cameras and scanners often write): every strip
   * or tile is a JPEG stream that shares its tables with the others. Each becomes a complete
   * JPEG (tables + piece) that the web view's own JPEG decoder reads.
   */
  function concat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  function tiffJpeg(buf, ifd) {
    var b = new Uint8Array(buf), W = ifd.t256[0], H = ifd.t257[0];
    var tiled = !!(ifd.t322 && ifd.t324), offs = tiled ? ifd.t324 : ifd.t273, lens = tiled ? ifd.t325 : ifd.t279;
    if (!offs || !lens) return Promise.reject(new Error('This TIFF has no picture data'));
    var tw = tiled ? ifd.t322[0] : W, th = tiled ? ifd.t323[0] : (ifd.t278 ? Math.min(H, ifd.t278[0]) : H), across = Math.ceil(W / tw);
    var tables = ifd.t347 ? new Uint8Array(ifd.t347) : null;
    var rgb = ifd.t262 && ifd.t262[0] === 2; // RGB inside, not YCbCr: say so (Adobe marker), or it is converted twice
    var adobe = new Uint8Array([0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0]);
    var c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    var x = c.getContext('2d'), jobs = [];
    for (var i = 0; i < offs.length; i++) {
      var piece = b.subarray(offs[i], offs[i] + lens[i]);
      if (piece.length < 4 || piece[0] !== 0xff || piece[1] !== 0xd8) continue;
      var parts = [new Uint8Array([0xff, 0xd8])];
      if (rgb) parts.push(adobe);
      if (tables && tables.length > 4) parts.push(tables.subarray(2, tables[tables.length - 2] === 0xff && tables[tables.length - 1] === 0xd9 ? tables.length - 2 : tables.length));
      parts.push(piece.subarray(2));
      (function (k, jpeg) {
        jobs.push(createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })).then(function (bm) {
          x.drawImage(bm, (k % across) * tw, Math.floor(k / across) * th);
          if (bm.close) bm.close();
        }));
      })(i, concat(parts));
    }
    if (!jobs.length) return Promise.reject(new Error('This TIFF has no JPEG pictures inside'));
    return Promise.all(jobs).then(function () {
      var d = x.getImageData(0, 0, W, H);
      return { width: W, height: H, data: d.data };
    });
  }
  function tiff(buf) {
    var U = T().UTIF, ifds = U.decode(buf);
    if (!ifds.length) throw new Error('No picture in this TIFF');
    // the largest picture (some TIFFs start with a thumbnail)
    var best = ifds[0];
    ifds.forEach(function (i) { if ((i.t256 ? i.t256[0] : 0) * (i.t257 ? i.t257[0] : 0) > (best.t256 ? best.t256[0] : 0) * (best.t257 ? best.t257[0] : 0)) best = i; });
    if (best.t259 && best.t259[0] === 7 && typeof createImageBitmap !== 'undefined') return tiffJpeg(buf, best);
    U.decodeImage(buf, best);
    var rgba = U.toRGBA8(best);
    return { width: best.width, height: best.height, data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
  }
  function tga(buf) {
    var t = new (T().TGALoader)().parse(buf), w = t.width, h = t.height, out = rgbaOut(w, h);
    // three keeps the picture bottom-up when flipY is set
    for (var y = 0; y < h; y++) out.data.set(t.data.subarray((t.flipY ? h - 1 - y : y) * w * 4, ((t.flipY ? h - 1 - y : y) + 1) * w * 4), y * w * 4);
    return out;
  }
  function exr(buf) {
    var L = new (T().EXRLoader)();
    L.setDataType(T().FloatType);
    var t = L.parse(buf), ch = t.data.length / (t.width * t.height);
    return toneMap(t.data, t.width, t.height, ch, true);
  }
  function hdr(buf) {
    var L = new (T().HDRLoader)();
    L.setDataType(T().FloatType);
    var t = L.parse(buf), ch = t.data.length / (t.width * t.height);
    return toneMap(t.data, t.width, t.height, ch, false);
  }
  function qoi(buf) {
    var b = new Uint8Array(buf), dv = new DataView(buf);
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'qoif') throw new Error('Not a QOI picture');
    var w = dv.getUint32(4), h = dv.getUint32(8), out = rgbaOut(w, h), d = out.data;
    var idx = new Uint8Array(256), r = 0, g = 0, bl = 0, a = 255, p = 14, run = 0;
    for (var o = 0; o < w * h * 4; o += 4) {
      if (run > 0) run--;
      else {
        var c = b[p++];
        if (c === 0xfe) { r = b[p++]; g = b[p++]; bl = b[p++]; }
        else if (c === 0xff) { r = b[p++]; g = b[p++]; bl = b[p++]; a = b[p++]; }
        else if ((c & 0xc0) === 0x00) { var k = (c & 63) * 4; r = idx[k]; g = idx[k + 1]; bl = idx[k + 2]; a = idx[k + 3]; }
        else if ((c & 0xc0) === 0x40) { r = (r + ((c >> 4) & 3) - 2) & 255; g = (g + ((c >> 2) & 3) - 2) & 255; bl = (bl + (c & 3) - 2) & 255; }
        else if ((c & 0xc0) === 0x80) { var c2 = b[p++], vg = (c & 63) - 32; r = (r + vg - 8 + ((c2 >> 4) & 15)) & 255; g = (g + vg) & 255; bl = (bl + vg - 8 + (c2 & 15)) & 255; }
        else run = c & 63;
        var hk = ((r * 3 + g * 5 + bl * 7 + a * 11) % 64) * 4;
        idx[hk] = r; idx[hk + 1] = g; idx[hk + 2] = bl; idx[hk + 3] = a;
      }
      d[o] = r; d[o + 1] = g; d[o + 2] = bl; d[o + 3] = a;
    }
    return out;
  }
  function pcx(buf) {
    var b = new Uint8Array(buf), dv = new DataView(buf);
    if (b[0] !== 0x0a) throw new Error('Not a PCX picture');
    var bpp = b[3], x0 = dv.getUint16(4, true), y0 = dv.getUint16(6, true), x1 = dv.getUint16(8, true), y1 = dv.getUint16(10, true);
    var planes = b[65], bpl = dv.getUint16(66, true), w = x1 - x0 + 1, h = y1 - y0 + 1, out = rgbaOut(w, h), d = out.data;
    var line = new Uint8Array(bpl * planes), p = 128;
    var pal = bpp === 8 && planes === 1 && b.length > 769 && b[b.length - 769] === 12 ? b.subarray(b.length - 768) : null;
    for (var y = 0; y < h; y++) {
      for (var i = 0; i < line.length;) {
        var c = b[p++];
        if ((c & 0xc0) === 0xc0) { var cnt = c & 0x3f, v = b[p++]; while (cnt-- && i < line.length) line[i++] = v; }
        else line[i++] = c;
      }
      for (var x = 0; x < w; x++) {
        var o = (y * w + x) * 4;
        if (planes >= 3) { d[o] = line[x]; d[o + 1] = line[bpl + x]; d[o + 2] = line[2 * bpl + x]; d[o + 3] = planes === 4 ? line[3 * bpl + x] : 255; }
        else if (pal) { var k = line[x] * 3; d[o] = pal[k]; d[o + 1] = pal[k + 1]; d[o + 2] = pal[k + 2]; d[o + 3] = 255; }
        else if (bpp === 1) { var bit = (line[x >> 3] >> (7 - (x & 7))) & 1; d[o] = d[o + 1] = d[o + 2] = bit ? 255 : 0; d[o + 3] = 255; }
        else { d[o] = d[o + 1] = d[o + 2] = line[x]; d[o + 3] = 255; }
      }
    }
    return out;
  }
  function pnm(buf) {
    var b = new Uint8Array(buf), p = 0;
    var word = function () {
      while (p < b.length) { if (b[p] === 35) { while (p < b.length && b[p] !== 10) p++; } else if (b[p] <= 32) p++; else break; }
      var s = p; while (p < b.length && b[p] > 32) p++;
      return String.fromCharCode.apply(null, b.subarray(s, p));
    };
    var magic = word(), w, h, max = 1, depth = 1, tuple = '';
    if (magic === 'P7') {
      for (var k = word(); k !== 'ENDHDR' && p < b.length; k = word()) {
        if (k === 'WIDTH') w = +word(); else if (k === 'HEIGHT') h = +word(); else if (k === 'DEPTH') depth = +word(); else if (k === 'MAXVAL') max = +word(); else if (k === 'TUPLTYPE') tuple = word();
      }
      p++;
    } else {
      w = +word(); h = +word();
      if (magic !== 'P1' && magic !== 'P4') max = +word();
      depth = magic === 'P3' || magic === 'P6' ? 3 : 1;
      if (magic === 'Pf' || magic === 'PF') { depth = magic === 'PF' ? 3 : 1; }
      p++;
    }
    var out = rgbaOut(w, h), d = out.data, ascii = magic === 'P1' || magic === 'P2' || magic === 'P3';
    if (magic === 'PF' || magic === 'Pf') {
      var scale = max, little = scale < 0, dv = new DataView(buf), f = new Float32Array(w * h * depth);
      for (var q = 0; q < f.length; q++) f[q] = dv.getFloat32(p + q * 4, little);
      var rgb = depth === 3 ? f : (function () { var t = new Float32Array(w * h * 3); for (var i = 0; i < w * h; i++) t[i * 3] = t[i * 3 + 1] = t[i * 3 + 2] = f[i]; return t; })();
      return toneMap(rgb, w, h, 3, true);
    }
    var wide = max > 255, read;
    if (ascii) read = function () { return +word(); };
    else if (magic === 'P4') { var rowBytes = Math.ceil(w / 8), base = p; read = null; for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var bit = (b[base + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1, o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = bit ? 0 : 255; d[o + 3] = 255; } return out; }
    else read = wide ? function () { var v = (b[p] << 8) | b[p + 1]; p += 2; return v; } : function () { return b[p++]; };
    for (var i = 0; i < w * h; i++) {
      var o2 = i * 4, v0 = read(), s = 255 / max;
      if (magic === 'P1') { d[o2] = d[o2 + 1] = d[o2 + 2] = v0 ? 0 : 255; d[o2 + 3] = 255; continue; }
      if (depth >= 3) { d[o2] = v0 * s; d[o2 + 1] = read() * s; d[o2 + 2] = read() * s; d[o2 + 3] = depth === 4 ? read() * s : 255; }
      else { d[o2] = d[o2 + 1] = d[o2 + 2] = v0 * s; d[o2 + 3] = depth === 2 ? read() * s : 255; }
    }
    void tuple;
    return out;
  }
  /** Photoshop: the flattened picture stored after the layers (raw or PackBits). */
  function psd(buf) {
    var b = new Uint8Array(buf), dv = new DataView(buf);
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== '8BPS') throw new Error('Not a Photoshop file');
    var version = dv.getUint16(4), ch = dv.getUint16(12), h = dv.getUint32(14), w = dv.getUint32(18), depth = dv.getUint16(22), mode = dv.getUint16(24);
    var p = 26;
    p += 4 + dv.getUint32(p); // colour mode data
    p += 4 + dv.getUint32(p); // image resources
    p += version === 2 ? 8 + dv.getUint32(p + 4) + dv.getUint32(p) * 4294967296 : 4 + dv.getUint32(p); // layers
    var comp = dv.getUint16(p); p += 2;
    var bpc = depth === 16 ? 2 : depth === 32 ? 4 : 1, planeLen = w * h, planes = [];
    var take = Math.min(ch, 4);
    if (comp === 0) {
      for (var c = 0; c < take; c++) { planes.push(b.subarray(p, p + planeLen * bpc)); p += planeLen * bpc; }
    } else if (comp === 1) {
      var counts = [], cw = version === 2 ? 4 : 2;
      for (var r = 0; r < ch * h; r++) { counts.push(cw === 4 ? dv.getUint32(p) : dv.getUint16(p)); p += cw; }
      for (var c2 = 0; c2 < ch; c2++) {
        var plane = new Uint8Array(planeLen * bpc), o = 0;
        for (var row = 0; row < h; row++) {
          var end = p + counts[c2 * h + row];
          while (p < end) {
            var n = b[p++];
            if (n < 128) { plane.set(b.subarray(p, p + n + 1), o); o += n + 1; p += n + 1; }
            else if (n > 128) { plane.fill(b[p++], o, o + 257 - n); o += 257 - n; }
          }
        }
        if (c2 < take) planes.push(plane);
      }
    } else throw new Error('This Photoshop file uses a compression BleedingGallery does not read');
    var out = rgbaOut(w, h), d = out.data;
    var val = function (pl, i) { return bpc === 1 ? pl[i] : bpc === 2 ? pl[i * 2] : Math.round(Math.min(1, Math.max(0, new DataView(pl.buffer, pl.byteOffset).getFloat32(i * 4))) * 255); };
    for (var i = 0; i < planeLen; i++) {
      var o2 = i * 4;
      if (mode === 3 && planes.length >= 3) { d[o2] = val(planes[0], i); d[o2 + 1] = val(planes[1], i); d[o2 + 2] = val(planes[2], i); d[o2 + 3] = planes[3] ? val(planes[3], i) : 255; }
      else if (mode === 4 && planes.length >= 4) { // CMYK (stored inverted)
        var C = 1 - val(planes[0], i) / 255, M = 1 - val(planes[1], i) / 255, Y = 1 - val(planes[2], i) / 255, K = 1 - val(planes[3], i) / 255;
        d[o2] = 255 * (1 - C) * (1 - K); d[o2 + 1] = 255 * (1 - M) * (1 - K); d[o2 + 2] = 255 * (1 - Y) * (1 - K); d[o2 + 3] = 255;
      } else { var g = val(planes[0], i); d[o2] = d[o2 + 1] = d[o2 + 2] = g; d[o2 + 3] = planes[1] && ch === 2 ? val(planes[1], i) : 255; }
    }
    return out;
  }

  D.decode = function (ext, buf) {
    ext = String(ext).toLowerCase();
    return Promise.resolve().then(function () {
      switch (ext) {
        case 'tif': case 'tiff': return tiff(buf);
        case 'tga': case 'icb': case 'vda': case 'vst': return tga(buf);
        case 'exr': return exr(buf);
        case 'hdr': return hdr(buf);
        case 'psd': return psd(buf);
        case 'qoi': return qoi(buf);
        case 'pcx': return pcx(buf);
        case 'jxl': return codec('decode-jxl', buf);
        case 'jxr': case 'wdp': case 'hdp': return codec('decode-jxr', buf);
        default: return pnm(buf);
      }
    });
  };
  /** Draw decoded pixels into a canvas. */
  D.toCanvas = function (img) {
    var c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    return c;
  };
  D.half = half;
  root.Decoders = D;
})(typeof self !== 'undefined' ? self : this);
