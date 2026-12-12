/*!
 * BloodImageryConvert formats: reads any picture into RGBA pixels and writes them as JPEG XL,
 * JPEG XR, PNG, WebP, JPEG or a BloodGraphics drawing (.bgsi). Licensed GPL-2.0-only.
 *
 *   Formats.kindOf(bytes, name) -> 'jxl' | 'jxr' | 'png' | 'jpeg' | 'bgsi' | ... | 'unknown'
 *   Formats.read(file, { scale }) -> Promise<{ width, height, data, note }>
 *       file = { name, bytes (Uint8Array), doc (BloodFlow document, optional) }
 *   Formats.write(img, formatId, opts) -> Promise<Uint8Array>
 *   Formats.check(bytes, formatId, img) -> Promise<{ exact, psnr }> (reads the result back)
 */
(function (root) {
  'use strict';
  var F = {};

  // ------------------------------------------------------------------ the codec worker
  var worker = null, seq = 0, waiting = {};
  function codec(op, data, transfer) {
    if (!worker) {
      worker = new Worker('js/codec-worker.js');
      worker.onmessage = function (e) {
        var d = e.data || {}, w = waiting[d.id];
        if (!w) return;
        delete waiting[d.id];
        if (d.ok) w.resolve(d.result); else w.reject(new Error(d.error));
      };
      worker.onerror = function (e) {
        var list = waiting;
        waiting = {};
        worker = null;
        Object.keys(list).forEach(function (k) { list[k].reject(new Error((e && e.message) || 'The converter stopped')); });
      };
    }
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      waiting[id] = { resolve: resolve, reject: reject };
      data.id = id; data.op = op;
      worker.postMessage(data, transfer || []);
    });
  }
  F.codec = codec;

  // ------------------------------------------------------------------ what a file is
  function ascii(b, a, n) { var s = ''; for (var i = a; i < a + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
  var EXT_KIND = {
    jxl: 'jxl', jxr: 'jxr', wdp: 'jxr', hdp: 'jxr', png: 'png', apng: 'png', jpg: 'jpeg', jpeg: 'jpeg', jpe: 'jpeg', jfif: 'jpeg',
    gif: 'gif', webp: 'webp', bmp: 'bmp', dib: 'bmp', ico: 'ico', cur: 'ico', svg: 'svg', svgz: 'svg', avif: 'avif',
    heic: 'heic', heif: 'heic', hif: 'heic', tif: 'tiff', tiff: 'tiff', tga: 'tga', icb: 'tga', vda: 'tga', vst: 'tga',
    exr: 'exr', hdr: 'hdr', psd: 'psd', qoi: 'qoi', pcx: 'pcx', pbm: 'pnm', pgm: 'pnm', ppm: 'pnm', pnm: 'pnm', pam: 'pnm', pfm: 'pnm',
    bgsi: 'bgsi', bgmm: 'bfdoc', bmproj: 'bfdoc'
  };
  F.extOf = function (name) {
    var n = String(name || '').toLowerCase().replace(/\.(bgsi|bgmm|bmproj)\.png$/, '.$1');
    var m = /\.([a-z0-9]+)$/.exec(n);
    return m ? m[1] : '';
  };
  F.kindOf = function (b, name) {
    if (b && b.length >= 12) {
      if (b[0] === 0xff && b[1] === 0x0a) return 'jxl';
      if (b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x0c && ascii(b, 4, 4) === 'JXL ') return 'jxl';
      if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0xbc) return 'jxr';
      if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
        var s = root.BFDoc ? root.BFDoc.sniff(b) : null;
        if (s && s.kind === 'bfdoc') return s.format === 'bgsi' ? 'bgsi' : 'bfdoc';
        return 'png';
      }
      if (ascii(b, 0, 4) === 'BFDC') return 'bfdoc';
      if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
      if (ascii(b, 0, 4) === 'GIF8') return 'gif';
      if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
      if (ascii(b, 0, 2) === 'BM') return 'bmp';
      if (b[0] === 0 && b[1] === 0 && (b[2] === 1 || b[2] === 2) && b[3] === 0) return EXT_KIND[F.extOf(name)] === 'ico' ? 'ico' : (EXT_KIND[F.extOf(name)] || 'ico');
      if (ascii(b, 4, 4) === 'ftyp') {
        var brand = ascii(b, 8, 4);
        if (/^(avif|avis)$/.test(brand)) return 'avif';
        if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return EXT_KIND[F.extOf(name)] === 'avif' ? 'avif' : 'heic';
      }
      if (ascii(b, 0, 4) === 'II*\u0000' || ascii(b, 0, 4) === 'MM\u0000*') return EXT_KIND[F.extOf(name)] === 'tiff' || !EXT_KIND[F.extOf(name)] ? 'tiff' : 'raw';
      if (ascii(b, 0, 4) === '8BPS') return 'psd';
      if (ascii(b, 0, 4) === 'qoif') return 'qoi';
      if (b[0] === 0x76 && b[1] === 0x2f && b[2] === 0x31 && b[3] === 0x01) return 'exr';
      if (/^#\?(RADIANCE|RGBE)/.test(ascii(b, 0, 10))) return 'hdr';
      var head = ascii(b, 0, Math.min(b.length, 512));
      if (/<svg[\s>]/i.test(head)) return 'svg';
    }
    return EXT_KIND[F.extOf(name)] || 'unknown';
  };
  /** Pictures the browser itself decodes everywhere BloodFlow runs. */
  var WEB = { jpeg: 1, gif: 1, webp: 1, bmp: 1, ico: 1, avif: 1 };

  // ------------------------------------------------------------------ reading
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = function () { reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  var threeP = null;
  function needThree() { return root.THREE ? Promise.resolve() : (threeP = threeP || loadScript('lib/three-bundle.js')); }

  function canvasOf(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function pixelsOfImage(img, w, h, scale) {
    var W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale));
    var c = canvasOf(W, H), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, W, H);
    var d = x.getImageData(0, 0, W, H);
    return { width: W, height: H, data: d.data };
  }
  /** Resize RGBA pixels (smooth), or the same pixels at scale 1. */
  function scaled(img, scale) {
    if (!scale || scale === 1) return img;
    var c = canvasOf(img.width, img.height);
    c.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
    var out = pixelsOfImage(c, img.width, img.height, scale);
    out.note = img.note;
    return out;
  }
  function blobOf(bytes, mime) { return new Blob([bytes], { type: mime }); }
  function viaBrowser(bytes, mime, scale) {
    var blob = blobOf(bytes, mime);
    if (root.createImageBitmap && mime !== 'image/svg+xml') {
      return createImageBitmap(blob).then(function (bm) {
        var out = pixelsOfImage(bm, bm.width, bm.height, scale || 1);
        if (bm.close) bm.close();
        return out;
      });
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob), im = new Image();
      im.onload = function () {
        var w = im.naturalWidth || 1024, h = im.naturalHeight || 1024;
        try { resolve(pixelsOfImage(im, w, h, scale || 1)); } catch (e) { reject(e); }
        URL.revokeObjectURL(url);
      };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error('This picture cannot be read here')); };
      im.src = url;
    });
  }
  /** HEIC, camera RAW, ...: the operating system decodes them (BloodFlow 1.2.0+). */
  function viaSystem(file, scale) {
    var M = root.BloodFlow && root.BloodFlow.media;
    if (!file.doc || !M || !M.decodeImage) return Promise.reject(new Error('This format (.' + (F.extOf(file.name) || '?') + ') can only be read with the system\'s help: open the file in BloodFlow from your files.'));
    return M.decodeImage(file.doc).then(function (png) {
      return fetch(png.url).then(function (r) { return r.arrayBuffer(); });
    }).then(function (ab) { return scaled(root.BFDoc.decodePng(new Uint8Array(ab)), scale); });
  }
  /** A BloodGraphics drawing at `scale` (1 = its own size; converted pictures come out exact). */
  function drawing(bytes, scale) {
    return root.BGSI.loadAsync(bytes).then(function (o) {
      var doc = o.doc, W = Math.max(1, Math.round(doc.canvas.width * scale)), H = Math.max(1, Math.round(doc.canvas.height * scale));
      if (W * H > 268435456) throw new Error('That size is too large (' + W + ' × ' + H + ')');
      var c = canvasOf(W, H), x = c.getContext('2d');
      x.scale(scale, scale);
      root.BGSI.render(x, doc, { scale: scale });
      var d = x.getImageData(0, 0, W, H);
      root.BGSI.forget(doc);
      return { width: W, height: H, data: d.data, note: scale !== 1 ? 'drawn at ' + Math.round(scale * 100) + '%' : '' };
    });
  }
  /** Pixels of a document's picture (other BloodFlow documents: their preview). */
  function preview(bytes, scale) {
    var b = bytes;
    try { b = root.BFDoc.fix(bytes).bytes; } catch (e) { /* as it is */ }
    var p = root.BFDoc.decodePng(b);
    p.note = 'its preview picture';
    return scaled(p, scale);
  }

  F.read = function (file, opts) {
    opts = opts || {};
    var scale = opts.scale || 1, b = file.bytes, kind = F.kindOf(b, file.name);
    return Promise.resolve().then(function () {
      switch (kind) {
        case 'bgsi': return drawing(b, scale);
        case 'bfdoc': return preview(b, scale);
        case 'jxl': return codec('decode-jxl', { bytes: b.slice() }).then(function (r) { r.note = r.frames > 1 ? 'first frame of an animation' : ''; return scaled(r, scale); });
        case 'jxr': return codec('decode-jxr', { bytes: b.slice() }).then(function (r) { return scaled(r, scale); });
        case 'png': return scaled(root.BFDoc.decodePng(b), scale);
        case 'svg': return viaBrowser(b, 'image/svg+xml', scale);
        case 'tiff': case 'tga': case 'exr': case 'hdr': case 'psd': case 'qoi': case 'pcx': case 'pnm':
          return needThree().then(function () {
            var buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
            return root.Decoders.decode(kind === 'pnm' ? F.extOf(file.name) || 'ppm' : kind, buf);
          }).then(function (r) { return scaled(r, scale); }, function (e) { return viaSystem(file, scale).catch(function () { throw e; }); });
        default:
          if (WEB[kind]) {
            var mime = { jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' }[kind];
            return viaBrowser(b, mime, scale).then(function (r) { if (kind === 'gif') r.note = 'first frame'; return r; }, function () { return viaSystem(file, scale); });
          }
          return viaSystem(file, scale);
      }
    });
  };

  // ------------------------------------------------------------------ writing
  var webpOk = null;
  function canWebp() {
    if (webpOk === null) {
      try { var c = document.createElement('canvas'); c.width = c.height = 1; webpOk = c.toDataURL('image/webp').indexOf('data:image/webp') === 0; } catch (e) { webpOk = false; }
    }
    return webpOk;
  }
  F.FORMATS = [
    { id: 'jxl', name: 'JPEG XL', ext: 'jxl', modes: ['lossless', 'lossy'], alpha: true, effort: true, note: 'Smallest files; lossless keeps every pixel. Newer: not every program opens it yet.' },
    { id: 'jxr', name: 'JPEG XR', ext: 'jxr', modes: ['lossless', 'lossy'], alpha: true, note: 'Windows Photo format (.jxr, also .wdp/.hdp); lossless keeps every pixel.' },
    { id: 'png', name: 'PNG', ext: 'png', modes: ['lossless'], alpha: true, note: 'Lossless and opens everywhere.' },
    { id: 'webp', name: 'WebP', ext: 'webp', modes: ['lossless', 'lossy'], alpha: true, available: canWebp, note: 'Small, opens in browsers and most programs.' },
    { id: 'jpeg', name: 'JPEG', ext: 'jpg', modes: ['lossy'], alpha: false, note: 'Opens everywhere; no transparency (the background colour fills it).' },
    { id: 'bgsi', name: 'BloodGraphics drawing (.bgsi)', ext: 'bgsi', modes: ['lossless', 'lossy'], alpha: true, vector: true, note: 'Vector shapes instead of pixels: smooth shapes whose colours blend (zooming in never shows a pixel), or flat colour shapes. Lossless ones are identical to the picture at 1:1.' }
  ];
  F.format = function (id) { return F.FORMATS.filter(function (f) { return f.id === id; })[0]; };
  /** cjxl's mapping from a 0..100 quality to a JPEG XL distance (90 = distance 1, visually lossless). */
  F.jxlDistance = function (q) { return q >= 30 ? 0.1 + (100 - q) * 0.09 : 6.4 + Math.pow(2.5, (30 - q) / 5) / 6.25; };

  function flatten(img, bg) {
    var c = img.data, out = new Uint8ClampedArray(c.length), r = bg[0], g = bg[1], b = bg[2];
    for (var i = 0; i < c.length; i += 4) {
      var a = c[i + 3] / 255;
      out[i] = c[i] * a + r * (1 - a); out[i + 1] = c[i + 1] * a + g * (1 - a); out[i + 2] = c[i + 2] * a + b * (1 - a); out[i + 3] = 255;
    }
    return { width: img.width, height: img.height, data: out };
  }
  function hexRgb(hex) { var m = /^#?([0-9a-f]{6})/i.exec(hex || '#ffffff'); var v = parseInt(m ? m[1] : 'ffffff', 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
  function viaCanvas(img, mime, quality) {
    var c = canvasOf(img.width, img.height);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    var blob = c.convertToBlob ? c.convertToBlob({ type: mime, quality: quality }) : new Promise(function (res) { c.toBlob(res, mime, quality); });
    return blob.then(function (bl) {
      if (!bl || bl.type !== mime) throw new Error('This device cannot write ' + mime.replace('image/', '').toUpperCase());
      return bl.arrayBuffer();
    }).then(function (ab) { return new Uint8Array(ab); });
  }
  var convWorker = null, convSeq = 0;
  /** Vector shapes from the pixels (the BloodGraphics converter, in its worker). */
  function toDrawing(img, opts, name) {
    var LOOKS = { exact: { colors: 0, smooth: 0, minArea: 0 }, detailed: { colors: 256, smooth: 1, minArea: 4 }, balanced: { colors: 64, smooth: 1, minArea: 8 }, poster: { colors: 16, smooth: 2, minArea: 16 },
      // smooth pictures (lib/smooth.js): tol = colour levels a pixel may move to save corners
      smoothExact: { mode: 'smooth', tol: 0 }, smooth: { mode: 'smooth', tol: 4 }, smoothLight: { mode: 'smooth', tol: 8 } };
    var look = LOOKS[opts.look] || LOOKS.exact;
    convWorker = convWorker || new Worker('js/convert-core.js');
    var id = ++convSeq, data = new Uint8ClampedArray(img.data);
    return new Promise(function (resolve, reject) {
      convWorker.onmessage = function (e) {
        var m = e.data;
        if (m.id !== id) return;
        if (m.progress !== undefined) { if (opts.onProgress) opts.onProgress(m.progress); return; }
        if (m.error) reject(new Error(m.error)); else resolve(m.result);
      };
      convWorker.onerror = function (e) { convWorker = null; reject(new Error(e.message || 'The converter stopped')); };
      convWorker.postMessage({ id: id, width: img.width, height: img.height, data: data, opts: look.mode === 'smooth' ? { mode: 'smooth', tol: look.tol } : { mode: 'linked', colors: look.colors, smooth: look.smooth, minArea: look.minArea } }, [data.buffer]);
    }).then(function (res) {
      var B = root.BGSI, doc = B.newDoc({ widthPx: res.width, heightPx: res.height, background: null, title: name || 'Picture' });
      doc.meta.source = 'picture';
      doc.layers[0].name = name || 'Picture';
      var it = res.smooth ? B.smoothFrom(doc, res, 1, name || 'Picture') : B.mosaicFrom(doc, res, 1, name || 'Picture');
      if (!res.smooth && look.colors === 0 && res.stats && res.stats.exact) B.seedPixels(it.m, img);
      doc.layers[0].items.push(it);
      return B.saveAsync(doc, { module: 'BloodImageryConvert ' + (F.VERSION || '') }).then(function (bytes) { B.forget(doc); return bytes; });
    });
  }

  /**
   * Encode pixels. opts: { lossless, quality (1..100), effort (1..9, JPEG XL), alpha (keep
   * transparency), background ('#rrggbb' behind see-through pixels when not kept), look (bgsi) }
   */
  F.write = function (img, id, opts) {
    opts = opts || {};
    var fmt = F.format(id);
    if (!fmt) return Promise.reject(new Error('Unknown format ' + id));
    var keepAlpha = fmt.alpha && opts.alpha !== false;
    var src = keepAlpha ? img : flatten(img, hexRgb(opts.background));
    var q = Math.max(1, Math.min(100, opts.quality || 90));
    var lossless = fmt.modes.indexOf('lossy') < 0 || (opts.lossless && fmt.modes.indexOf('lossless') >= 0);
    var copy = function () { return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) }; };
    switch (id) {
      case 'jxl': { var c1 = copy(); return codec('encode-jxl', { img: c1, alpha: keepAlpha, lossless: lossless, distance: F.jxlDistance(q), effort: opts.effort || 7 }, [c1.data.buffer]); }
      case 'jxr': { var c2 = copy(); return codec('encode-jxr', { img: c2, alpha: keepAlpha, lossless: lossless, quality: q / 100 }, [c2.data.buffer]); }
      case 'png': { var c3 = copy(); return codec('encode-png', { img: c3, alpha: keepAlpha }, [c3.data.buffer]); }
      case 'webp': return viaCanvas(src, 'image/webp', lossless ? 1 : q / 100);
      case 'jpeg': return viaCanvas(src, 'image/jpeg', q / 100);
      case 'bgsi': {
        // smooth or flat shapes; lossless keeps every pixel's colour at 1:1
        var smooth = !opts.look || opts.look.indexOf('smooth') === 0;
        var lk = lossless ? (smooth ? 'smoothExact' : 'exact') : smooth ? (opts.look === 'smoothLight' ? 'smoothLight' : 'smooth') : opts.look || 'detailed';
        return toDrawing(src, { look: lk, onProgress: opts.onProgress }, opts.name);
      }
    }
    return Promise.reject(new Error('Unknown format ' + id));
  };

  /** Read the result back: is it pixel for pixel the same (lossless), or how close (PSNR in dB)? */
  F.check = function (bytes, id, img, opts) {
    opts = opts || {};
    var fmt = F.format(id), keepAlpha = fmt.alpha && opts.alpha !== false;
    var ref = keepAlpha ? img : flatten(img, hexRgb(opts.background));
    return F.read({ name: 'x.' + fmt.ext, bytes: bytes }, {}).then(function (back) {
      if (back.width !== ref.width || back.height !== ref.height) return { exact: false, psnr: 0 };
      var a = ref.data, b = back.data, se = 0, n = 0, same = true;
      for (var i = 0; i < a.length; i += 4) {
        var aa = a[i + 3], ba = b[i + 3];
        if (!aa && !ba) continue; // see-through: colour does not matter
        for (var k = 0; k < 4; k++) {
          var d = a[i + k] - b[i + k];
          if (d) { same = false; se += d * d; }
          n++;
        }
      }
      return { exact: same, psnr: same ? Infinity : 10 * Math.log10(255 * 255 / (se / Math.max(1, n))) };
    });
  };

  root.Formats = F;
})(typeof self !== 'undefined' ? self : this);
