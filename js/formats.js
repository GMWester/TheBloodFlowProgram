/*!
 * BloodReEncoder formats: reads any picture (and frames of videos) into RGBA pixels and writes
 * them in 35 picture formats, each with the options that make it worth choosing. Videos,
 * animations and sound: js/media.js. Licensed GPL-2.0-only.
 *
 *   Formats.kindOf(bytes, name) -> 'jxl' | 'png' | 'video' | 'audio' | 'ffpic' | ... | 'unknown'
 *   Formats.read(file, { scale, at }) -> Promise<{ width, height, data, note }>
 *       file = { name, bytes (Uint8Array), doc (BloodFlow document, optional) }
 *   Formats.write(img, formatId, opts) -> Promise<Uint8Array>
 *   Formats.check(bytes, formatId, img, opts) -> Promise<{ exact, psnr }> (reads the result back)
 */
(function (root) {
  'use strict';
  var F = {}, E = root.Engine, Wr = root.Writers;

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
    bgsi: 'bgsi', bgmm: 'bfdoc', bmproj: 'bfdoc', icns: 'icns', ff: 'farbfeld', farbfeld: 'farbfeld', wbmp: 'wbmp',
    // pictures FFmpeg reads
    jp2: 'ffpic', j2k: 'ffpic', j2c: 'ffpic', jpc: 'ffpic', jpf: 'ffpic', jpx: 'ffpic', jpm: 'ffpic', dds: 'ffpic', dpx: 'ffpic',
    cin: 'ffpic', sgi: 'ffpic', rgb: 'ffpic', rgba: 'ffpic', bw: 'ffpic', int: 'ffpic', inta: 'ffpic', ras: 'ffpic', sun: 'ffpic',
    im1: 'ffpic', im8: 'ffpic', im24: 'ffpic', im32: 'ffpic', rs: 'ffpic', xwd: 'ffpic', xbm: 'ffpic', xpm: 'ffpic', fits: 'ffpic',
    fit: 'ffpic', fts: 'ffpic', jls: 'ffpic', phm: 'ffpic', pix: 'ffpic', ptx: 'ffpic', vbn: 'ffpic', msp: 'ffpic', pgmyuv: 'ffpic',
    pic: 'ffpic', sgir: 'ffpic', cr2: 'raw', nef: 'raw', arw: 'raw', dng: 'raw', orf: 'raw', rw2: 'raw', raf: 'raw', cr3: 'raw',
    // videos and sound (FFmpeg)
    mp4: 'video', m4v: 'video', mov: 'video', qt: 'video', mkv: 'video', webm: 'video', avi: 'video', wmv: 'video', asf: 'video',
    flv: 'video', f4v: 'video', mpg: 'video', mpeg: 'video', mpe: 'video', m1v: 'video', m2v: 'video', mpv: 'video', vob: 'video',
    ts: 'video', mts: 'video', m2ts: 'video', m2t: 'video', '3gp': 'video', '3g2': 'video', ogv: 'video', mxf: 'video', dv: 'video',
    y4m: 'video', nut: 'video', rm: 'video', rmvb: 'video', divx: 'video', ivf: 'video', obu: 'video', h264: 'video', '264': 'video',
    h265: 'video', '265': 'video', hevc: 'video', avc: 'video', mjpeg: 'video', mjpg: 'video', bik: 'video', smk: 'video',
    flc: 'video', fli: 'video', roq: 'video', nsv: 'video', amv: 'video', swf: 'video', gxf: 'video', wtv: 'video', mj2: 'video',
    mp3: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', wav: 'audio', oga: 'audio', opus: 'audio', wma: 'audio',
    aif: 'audio', aiff: 'audio', ac3: 'audio', eac3: 'audio', dts: 'audio', amr: 'audio', ape: 'audio', wv: 'audio', mka: 'audio',
    mpc: 'audio', ra: 'audio', au: 'audio', caf: 'audio', tta: 'audio', w64: 'audio', ogg: 'video', mid: 'audio'
  };
  /** Kinds this page reads (pictures, videos, sound): anything else is left to Repair. */
  var KNOWN_KIND = {};
  for (var ek in EXT_KIND) KNOWN_KIND[EXT_KIND[ek]] = 1;
  F.known = function (kind) { return KNOWN_KIND[kind] === 1; };
  F.extOf = function (name) {
    var n = String(name || '').toLowerCase().replace(/\.(bgsi|bgmm|bmproj)\.png$/, '.$1');
    var m = /\.([a-z0-9]+)$/.exec(n);
    return m ? m[1] : '';
  };
  var VIDEO_BRANDS = /^(isom|iso[2-9]|mp4[12]|avc1|M4V |M4VH|M4VP|qt  |3gp[4-9]|3g2[abc]|dash|msnv|f4v |MSNV|XAVC|mmp4|NDAS|MP4 )$/;
  F.kindOf = function (b, name) {
    var ext = EXT_KIND[F.extOf(name)];
    if (b && b.length >= 12) {
      // Blood Media Multi Files: videos or sound (FFmpeg reads the Matroska stream they hold)
      if (b[0] === 0x89 && ascii(b, 1, 4) === 'BMMF') return 'video';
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
      if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'AVI ') return 'video';
      if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'audio';
      if (ascii(b, 0, 2) === 'BM') return 'bmp';
      if (ascii(b, 0, 4) === 'icns') return 'icns';
      if (ascii(b, 0, 4) === 'DDS ') return 'ffpic';
      if (ascii(b, 0, 8) === 'farbfeld') return 'farbfeld';
      if (b[0] === 0 && b[1] === 0 && (b[2] === 1 || b[2] === 2) && b[3] === 0) return ext === 'ico' ? 'ico' : (ext || 'ico');
      if (ascii(b, 4, 4) === 'ftyp') {
        var brand = ascii(b, 8, 4);
        if (/^(avif|avis)$/.test(brand)) return 'avif';
        if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return ext === 'avif' ? 'avif' : 'heic';
        if (/^(M4A |M4B |M4P )$/.test(brand)) return 'audio';
        if (/^(jp2 |jpx |jpm )$/.test(brand)) return 'ffpic';
        if (/^(mjp2|mj2s)$/.test(brand)) return 'video';
        if (VIDEO_BRANDS.test(brand)) return ext === 'audio' ? 'audio' : 'video';
        return ext === 'audio' ? 'audio' : 'video';
      }
      if (b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x0c && ascii(b, 4, 4) === 'jP  ') return 'ffpic';
      if (b[0] === 0xff && b[1] === 0x4f && b[2] === 0xff && b[3] === 0x51) return 'ffpic';
      if (ascii(b, 0, 4) === 'II*\u0000' || ascii(b, 0, 4) === 'MM\u0000*') return ext === 'tiff' || !ext ? 'tiff' : ext === 'raw' ? 'raw' : 'tiff';
      if (ascii(b, 0, 4) === '8BPS') return 'psd';
      if (ascii(b, 0, 4) === 'qoif') return 'qoi';
      if (b[0] === 0x76 && b[1] === 0x2f && b[2] === 0x31 && b[3] === 0x01) return 'exr';
      if (/^#\?(RADIANCE|RGBE)/.test(ascii(b, 0, 10))) return 'hdr';
      if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return ext === 'audio' ? 'audio' : 'video';
      if (ascii(b, 0, 4) === 'OggS') return ext === 'audio' ? 'audio' : 'video';
      if (ascii(b, 0, 3) === 'FLV') return 'video';
      if (ascii(b, 0, 9) === 'YUV4MPEG2' || ascii(b, 0, 4) === 'DKIF' || ascii(b, 0, 4) === '.RMF') return 'video';
      if (b[0] === 0 && b[1] === 0 && b[2] === 1 && (b[3] === 0xba || b[3] === 0xb3)) return 'video';
      if (b[0] === 0x47 && b.length > 376 && b[188] === 0x47 && b[376] === 0x47) return 'video';
      if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) return ext === 'audio' ? 'audio' : 'video';
      if (b[0] === 0x06 && b[1] === 0x0e && b[2] === 0x2b && b[3] === 0x34) return 'video';
      if (ascii(b, 0, 3) === 'ID3' || ascii(b, 0, 4) === 'fLaC' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ext === 'audio')) return 'audio';
      if (ascii(b, 0, 4) === 'SDPX' || ascii(b, 0, 4) === 'XPDS' || (b[0] === 0x01 && b[1] === 0xda)) return 'ffpic';
      var head = ascii(b, 0, Math.min(b.length, 512));
      if (/<svg[\s>]/i.test(head)) return 'svg';
      if (/^\/\* XPM \*\//.test(head) || /^#define \w+_width/.test(head)) return 'ffpic';
    }
    return ext || 'unknown';
  };
  /** Pictures the browser itself decodes everywhere BloodFlow runs. */
  var WEB = { jpeg: 1, gif: 1, webp: 1, bmp: 1, ico: 1, avif: 1 };
  /** Whether a GIF, PNG or WebP holds more than one frame. */
  F.animated = function (b, kind) {
    var i;
    if (kind === 'gif') {
      var n = 0;
      for (i = 13; i < b.length - 2 && n < 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) n++;
      return n > 1;
    }
    if (kind === 'png') {
      for (i = 8; i + 8 < b.length;) {
        var len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0, t = ascii(b, i + 4, 4);
        if (t === 'acTL') return true;
        if (t === 'IDAT') return false;
        i += 12 + len;
      }
      return false;
    }
    if (kind === 'webp') return ascii(b, 12, 4) === 'VP8X' && (b[20] & 2) !== 0;
    return false;
  };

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
  F.canvasOf = canvasOf;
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
  F.scaled = scaled;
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
  /** A file name FFmpeg understands (it guesses some formats from the extension). */
  function ffName(file) { var e = F.extOf(file.name); if (e === 'bmmf' || file.bmmf) e = 'mkv'; return 'input' + (e ? '.' + e : ''); }
  F.ffName = ffName;
  /** One frame through FFmpeg (videos, and pictures only FFmpeg reads). */
  function viaFFmpeg(file, scale, at) {
    if (!E) return Promise.reject(new Error('FFmpeg is missing'));
    var v = file.info && file.info.video, pre = v && v.decoder ? ['-c:v', v.decoder] : [];
    // videos come as a reference that FFmpeg reads piece by piece (js/source.js)
    return E.frame(ffName(file), file.input || file.bytes, { at: at || 0, pre: pre }).then(function (r) {
      var out = scaled({ width: r.width, height: r.height, data: r.data }, scale);
      return out;
    });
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
  /** The largest picture of an icon file. */
  function iconFile(b, kind, scale) {
    var list = kind === 'icns' ? Wr.icnsEntries(b).filter(function (e) { return e.png; }) : Wr.icoEntries(b);
    var best = list[list.length - 1];
    if (!best) throw new Error('No picture in this icon');
    if (best.png) return Promise.resolve(scaled(root.BFDoc.decodePng(best.bytes), scale));
    return viaBrowser(b, 'image/x-icon', scale);
  }

  F.read = function (file, opts) {
    opts = opts || {};
    // videos and sound may come without bytes (file.input, read by FFmpeg): their kind is known
    var scale = opts.scale || 1, b = file.bytes, kind = file.bytes ? F.kindOf(b, file.name) : file.kind || F.kindOf(null, file.name);
    return Promise.resolve().then(function () {
      switch (kind) {
        case 'bgsi': return drawing(b, scale);
        case 'bfdoc': return preview(b, scale);
        case 'jxl': return codec('decode-jxl', { bytes: b.slice() }).then(function (r) { r.note = r.frames > 1 ? 'first frame of an animation' : ''; return scaled(r, scale); });
        case 'jxr': return codec('decode-jxr', { bytes: b.slice() }).then(function (r) { return scaled(r, scale); });
        case 'png': return scaled(root.BFDoc.decodePng(b), scale);
        case 'svg': return viaBrowser(b, 'image/svg+xml', scale);
        case 'icns': return iconFile(b, 'icns', scale);
        case 'farbfeld': return scaled(Wr.readFarbfeld(b), scale);
        case 'wbmp': return scaled(Wr.readWbmp(b), scale);
        case 'video': case 'audio': case 'ffpic':
          return viaFFmpeg(file, scale, opts.at).catch(function (e) { return viaSystem(file, scale).catch(function () { throw e; }); });
        case 'tiff': case 'tga': case 'exr': case 'hdr': case 'psd': case 'qoi': case 'pcx': case 'pnm':
          return needThree().then(function () {
            var buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
            return root.Decoders.decode(kind === 'pnm' ? F.extOf(file.name) || 'ppm' : kind, buf);
          }).then(function (r) { return scaled(r, scale); }, function (e) {
            return viaFFmpeg(file, scale).catch(function () { return viaSystem(file, scale); }).catch(function () { throw e; });
          });
        default:
          if (kind === 'ico' && b.length > 22) return iconFile(b, 'ico', scale).catch(function () { return viaBrowser(b, 'image/x-icon', scale); });
          if (WEB[kind]) {
            var mime = { jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif' }[kind];
            return viaBrowser(b, mime, scale).then(function (r) { if (kind === 'gif' && F.animated(b, 'gif')) r.note = 'first frame'; return r; }, function (e) {
              return viaFFmpeg(file, scale).catch(function () { return viaSystem(file, scale); }).catch(function () { throw e; });
            });
          }
          // HEIC, camera RAW and the rest: the system first (it knows them), then FFmpeg
          return viaSystem(file, scale).catch(function (e) { return viaFFmpeg(file, scale).catch(function () { throw e; }); });
      }
    });
  };

  // ------------------------------------------------------------------ helpers for writing
  var webpOk = null;
  function canWebp() {
    if (webpOk === null) {
      try { var c = document.createElement('canvas'); c.width = c.height = 1; webpOk = c.toDataURL('image/webp').indexOf('data:image/webp') === 0; } catch (e) { webpOk = false; }
    }
    return webpOk;
  }
  function flatten(img, bg) {
    var c = img.data, out = new Uint8ClampedArray(c.length), r = bg[0], g = bg[1], b = bg[2];
    for (var i = 0; i < c.length; i += 4) {
      var a = c[i + 3] / 255;
      out[i] = c[i] * a + r * (1 - a); out[i + 1] = c[i + 1] * a + g * (1 - a); out[i + 2] = c[i + 2] * a + b * (1 - a); out[i + 3] = 255;
    }
    return { width: img.width, height: img.height, data: out };
  }
  F.flatten = flatten;
  function hexRgb(hex) { var m = /^#?([0-9a-f]{6})/i.exec(hex || '#ffffff'); var v = parseInt(m ? m[1] : 'ffffff', 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
  F.hexRgb = hexRgb;
  function opaque(img) { var d = img.data; for (var i = 3; i < d.length; i += 4) if (d[i] !== 255) return false; return true; }
  function viaCanvas(img, mime, quality) {
    var c = canvasOf(img.width, img.height);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    var blob = c.convertToBlob ? c.convertToBlob({ type: mime, quality: quality }) : new Promise(function (res) { c.toBlob(res, mime, quality); });
    return blob.then(function (bl) {
      if (!bl || bl.type !== mime) throw new Error('This device cannot write ' + mime.replace('image/', '').toUpperCase());
      return bl.arrayBuffer();
    }).then(function (ab) { return new Uint8Array(ab); });
  }
  function pngOf(img, alpha) { var c = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) }; return codec('encode-png', { img: c, alpha: alpha !== false }, [c.data.buffer]); }
  F.pngOf = pngOf;
  /** FFmpeg encodes the pixels; `args` are the encoder and muxer options. */
  function ff(img, ext, args, ctx) { return E.encodePixels(img, 'out.' + ext, args, { onProgress: ctx && ctx.onProgress }); }
  function single(fmt) { return ['-f', fmt || 'image2', '-update', '1']; }
  /** A palette filter: up to `colors` colours, dithered, with one see-through entry when `alpha`. */
  function palette(colors, dither, alpha) {
    var d = dither === 'bayer' ? 'bayer:bayer_scale=3' : dither || 'sierra2_4a';
    return ['-filter_complex', '[0:v]split[a][b];[a]palettegen=max_colors=' + colors + ':stats_mode=full' + (alpha ? ':reserve_transparent=1' : ':reserve_transparent=0') + '[p];[b][p]paletteuse=dither=' + d + (alpha ? ':alpha_threshold=128' : '')];
  }
  /** The quality slider (1..100) in a codec's own scale, through anchor points [quality, value]. */
  function curve(q, points) {
    for (var i = 1; i < points.length; i++) {
      var a = points[i - 1], b = points[i];
      if (q >= b[0]) return Math.round(a[1] + (b[1] - a[1]) * (a[0] - q) / (a[0] - b[0]));
    }
    return points[points.length - 1][1];
  }
  F.curve = curve;
  var deflate = function (bytes) { return root.fflate.zlibSync(bytes, { level: 9 }); };

  // ------------------------------------------------------------------ the picture formats
  var DITHER = [['sierra2_4a', 'Smooth (Sierra Lite)'], ['floyd_steinberg', 'Floyd–Steinberg'], ['bayer', 'Ordered pattern'], ['none', 'None (flat areas)']];
  var COLOURS = [['256', '256'], ['128', '128'], ['64', '64'], ['32', '32'], ['16', '16'], ['8', '8'], ['4', '4'], ['2', '2']];
  var ICO_SIZES = [16, 24, 32, 48, 64, 128, 256], ICNS_SIZES = [16, 32, 64, 128, 256, 512, 1024];
  var LOSSLESS = ['lossless'], BOTH = ['lossless', 'lossy'], LOSSY = ['lossy'];
  function needFF() { return !!E; }

  F.FORMATS = [
    { id: 'jxl', name: 'JPEG XL', ext: 'jxl', modes: BOTH, alpha: true, effort: true, engine: 'codec',
      note: 'Smallest files; lossless keeps every pixel. Newer: not every program opens it yet.' },
    { id: 'avif', name: 'AVIF', ext: 'avif', modes: LOSSY, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [
        { id: 'speed', label: 'Speed', type: 'select', def: '6', choices: [['8', 'Fast'], ['6', 'Balanced'], ['4', 'Smaller files (slow)']] },
        { id: 'chroma', label: 'Colour detail', type: 'select', def: '420', choices: [['420', 'Standard (4:2:0)'], ['444', 'Full, sharpest colour edges (4:4:4)']] },
        { id: 'depth', label: 'Bit depth', type: 'select', def: '8', choices: [['8', '8-bit'], ['10', '10-bit, smoother gradients']] }],
      note: 'AV1 pictures: very small files, transparency, 10-bit. Opens in browsers, Windows, macOS and Android.' },
    { id: 'webp', name: 'WebP', ext: 'webp', modes: BOTH, alpha: true, effort: true, engine: 'webp', available: function () { return needFF() || canWebp(); },
      options: [{ id: 'preset', label: 'Kind of picture', type: 'select', def: 'default', when: function (o, ll) { return !ll; }, choices: [['default', 'Any'], ['photo', 'Photo'], ['picture', 'Portrait, indoor'], ['drawing', 'Drawing, high contrast'], ['icon', 'Icon, small colourful'], ['text', 'Text']] }],
      note: 'Small, opens in browsers and most programs; lossless or lossy, both with transparency.' },
    { id: 'png', name: 'PNG', ext: 'png', modes: LOSSLESS, alpha: true, engine: 'png', exactWhen: function (o) { return o.colours === 'all'; },
      options: [
        { id: 'colours', label: 'Colours', type: 'select', def: 'all', choices: [['all', 'All colours (lossless)'], ['256', '256-colour palette, with transparency'], ['64', '64 colours'], ['16', '16 colours (4-bit)'], ['4', '4 colours (2-bit)'], ['2', '2 colours (1-bit)'], ['gray', 'Grey']] },
        { id: 'dither', label: 'Dithering', type: 'select', def: 'sierra2_4a', choices: DITHER, when: function (o) { return +o.colours > 0; } },
        { id: 'compress', label: 'Compression', type: 'select', def: 'normal', choices: [['normal', 'Normal'], ['best', 'Best (slower)']] }],
      note: 'Lossless and opens everywhere. A palette (with smooth transparency, and exact when the picture has that few colours) makes graphics, icons and screenshots much smaller.' },
    { id: 'jpeg', name: 'JPEG', ext: 'jpg', modes: LOSSY, alpha: false, engine: 'jpeg',
      options: [{ id: 'chroma', label: 'Colour detail', type: 'select', def: '420', choices: [['420', 'Standard (4:2:0, smallest)'], ['422', 'More (4:2:2)'], ['444', 'Full (4:4:4, sharpest colour edges)']] }],
      note: 'Opens everywhere; no transparency (the background colour fills it). Optimal Huffman tables.' },
    { id: 'gif', quality: false, name: 'GIF', ext: 'gif', modes: LOSSY, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'colours', label: 'Colours', type: 'select', def: '256', choices: COLOURS }, { id: 'dither', label: 'Dithering', type: 'select', def: 'sierra2_4a', choices: DITHER }],
      note: 'Up to 256 colours and on/off transparency; opens everywhere. For moving pictures pick “GIF (animated)”.' },
    { id: 'jp2', name: 'JPEG 2000', ext: 'jp2', modes: BOTH, alpha: false, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'wrap', label: 'File', type: 'select', def: 'jp2', choices: [['jp2', 'JP2 (with header)'], ['j2k', 'J2K (bare codestream)']] }],
      note: 'Lossless or lossy wavelets, used in medicine, film, maps and archives. No transparency here (the background colour fills it).' },
    { id: 'jls', name: 'JPEG-LS', ext: 'jls', modes: LOSSLESS, alpha: false, engine: 'ffmpeg', available: needFF,
      note: 'Fast lossless JPEG (medical and scientific pictures). No transparency.' },
    { id: 'jxr', name: 'JPEG XR', ext: 'jxr', modes: BOTH, alpha: true, engine: 'codec',
      note: 'Windows Photo format (.jxr, also .wdp/.hdp); lossless keeps every pixel.' },
    { id: 'tiff', name: 'TIFF', ext: 'tif', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'compress', label: 'Compression', type: 'select', def: 'lzw', choices: [['lzw', 'LZW (opens everywhere)'], ['deflate', 'Deflate (smaller)'], ['packbits', 'PackBits (fast)'], ['raw', 'None']] }],
      note: 'Lossless, for printing, scanning and photo editing.' },
    { id: 'bmp', name: 'BMP', ext: 'bmp', modes: LOSSLESS, alpha: function (o) { return o.bits === '32'; }, exactWhen: function (o) { return o.bits === '32' || o.bits === '24'; }, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'bits', label: 'Colours', type: 'select', def: '32', choices: [['32', '32-bit, with transparency'], ['24', '24-bit'], ['16', '16-bit (65 536 colours)'], ['8', '8-bit palette (256 colours)'], ['1', '1-bit black and white']] }],
      note: 'Windows bitmap: no compression, opens everywhere.' },
    { id: 'ico', name: 'Windows icon (.ico)', ext: 'ico', modes: LOSSLESS, alpha: true, engine: 'js',
      options: [
        { id: 'sizes', label: 'Sizes', type: 'sizes', def: [16, 32, 48, 256], choices: ICO_SIZES },
        { id: 'inner', label: 'Inside', type: 'select', def: 'png', choices: [['png', 'PNG (smaller)'], ['bmp', 'BMP below 256 px (any Windows)']] }],
      note: 'One icon with several sizes; the picture is fitted into each square.' },
    { id: 'icns', name: 'Apple icon (.icns)', ext: 'icns', modes: LOSSLESS, alpha: true, engine: 'js',
      options: [{ id: 'sizes', label: 'Sizes', type: 'sizes', def: [16, 32, 64, 128, 256, 512, 1024], choices: ICNS_SIZES }],
      note: 'macOS app icon with sizes up to 1024 × 1024.' },
    { id: 'tga', name: 'TGA (Targa)', ext: 'tga', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'rle', label: 'Run-length compression', type: 'check', def: true }],
      note: 'Lossless with transparency; common in games and 3D tools.' },
    { id: 'qoi', name: 'QOI', ext: 'qoi', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF,
      note: '“Quite OK Image”: lossless, with transparency, and very fast to read and write.' },
    { id: 'exr', name: 'OpenEXR', ext: 'exr', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [
        { id: 'pixel', label: 'Numbers', type: 'select', def: 'half', choices: [['half', '16-bit floating point'], ['float', '32-bit floating point']] },
        { id: 'compress', label: 'Compression', type: 'select', def: 'zip16', choices: [['zip16', 'ZIP, 16 rows'], ['zip1', 'ZIP, 1 row'], ['rle', 'RLE'], ['none', 'None']] }],
      note: 'High dynamic range in linear light, for compositing, 3D rendering and visual effects.' },
    { id: 'hdr', name: 'Radiance HDR', ext: 'hdr', modes: LOSSLESS, alpha: false, engine: 'js',
      note: 'High dynamic range (RGBE) in linear light, used for 3D lighting (environment maps).' },
    { id: 'pfm', name: 'PFM (floating point)', ext: 'pfm', modes: LOSSLESS, alpha: false, engine: 'js',
      note: 'Portable float map: 32-bit floating point colour in linear light, simple to read in research and graphics tools.' },
    { id: 'dds', quality: false, name: 'DDS (texture)', ext: 'dds', modes: BOTH, alpha: true, engine: 'js',
      options: [
        { id: 'kind', label: 'Compression', type: 'select', def: 'bc3', when: function (o, ll) { return !ll; }, choices: [['bc3', 'BC3 / DXT5, smooth transparency'], ['bc1', 'BC1 / DXT1, smallest (on/off transparency)']] },
        { id: 'mipmaps', label: 'Smaller copies (mipmaps)', type: 'check', def: true }],
      note: 'DirectDraw Surface textures for games: GPU-compressed (lossy) or exact RGBA.' },
    { id: 'ppm', name: 'PPM (Netpbm colour)', ext: 'ppm', modes: LOSSLESS, alpha: false, engine: 'ffmpeg', available: needFF, note: 'Uncompressed colour, read by almost every tool.' },
    { id: 'pgm', quality: false, name: 'PGM (Netpbm grey)', ext: 'pgm', modes: LOSSY, alpha: false, engine: 'ffmpeg', available: needFF, note: 'Uncompressed grey.' },
    { id: 'pbm', quality: false, name: 'PBM (Netpbm black and white)', ext: 'pbm', modes: LOSSY, alpha: false, engine: 'ffmpeg', available: needFF, note: 'One bit per pixel.' },
    { id: 'pam', name: 'PAM (Netpbm with transparency)', ext: 'pam', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF, note: 'Uncompressed colour with transparency.' },
    { id: 'pcx', name: 'PCX', ext: 'pcx', modes: LOSSLESS, alpha: false, exactWhen: function (o) { return o.bits !== '8'; }, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'bits', label: 'Colours', type: 'select', def: '24', choices: [['24', '24-bit'], ['8', '256-colour palette']] }],
      note: 'PC Paintbrush, an old DOS and Windows format.' },
    { id: 'sgi', name: 'SGI', ext: 'sgi', modes: LOSSLESS, alpha: true, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'rle', label: 'Run-length compression', type: 'check', def: true }], note: 'Silicon Graphics picture, lossless with transparency.' },
    { id: 'ras', name: 'Sun Raster', ext: 'ras', modes: LOSSLESS, alpha: false, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'rle', label: 'Run-length compression', type: 'check', def: true }], note: 'Sun workstation picture.' },
    { id: 'xwd', name: 'XWD (X Window dump)', ext: 'xwd', modes: LOSSLESS, alpha: false, engine: 'ffmpeg', available: needFF, note: 'X11 window dump.' },
    { id: 'xbm', quality: false, name: 'XBM (X bitmap)', ext: 'xbm', modes: LOSSY, alpha: false, engine: 'ffmpeg', available: needFF, note: 'Black and white, as C source text (X11 cursors and icons).' },
    { id: 'fits', name: 'FITS', ext: 'fits', modes: LOSSLESS, alpha: false, engine: 'ffmpeg', available: needFF, note: 'Flexible Image Transport System, the astronomy format.' },
    { id: 'dpx', name: 'DPX', ext: 'dpx', modes: LOSSLESS, alpha: function (o) { return o.depth === '8'; }, engine: 'ffmpeg', available: needFF,
      options: [{ id: 'depth', label: 'Bit depth', type: 'select', def: '10', choices: [['8', '8-bit, with transparency'], ['10', '10-bit (film and TV)'], ['16', '16-bit']] }],
      note: 'Digital Picture Exchange, the film scanning and grading format.' },
    { id: 'pdf', name: 'PDF', ext: 'pdf', modes: BOTH, alpha: true, engine: 'js',
      options: [{ id: 'page', label: 'Page', type: 'select', def: 'picture', choices: [['picture', 'The picture\'s size (96 dpi)'], ['a4', 'A4, picture fitted'], ['letter', 'Letter, picture fitted']] }],
      note: 'A document with the picture: lossless (Flate) or JPEG inside; transparency kept.' },
    { id: 'svg', quality: false, name: 'SVG', ext: 'svg', modes: BOTH, alpha: true, engine: 'js',
      options: [{ id: 'flat', label: 'Shapes', type: 'select', def: 'detailed', when: function (o, ll) { return !ll; }, choices: [['detailed', 'Flat, 256 colours'], ['balanced', 'Flat, 64 colours'], ['poster', 'Flat, 16 colours']] }],
      note: 'Lossless: the picture inside an SVG. Lossy: real vector shapes in flat colours. BloodGraphics drawings become their own vector shapes.' },
    { id: 'farbfeld', name: 'farbfeld', ext: 'ff', modes: LOSSLESS, alpha: true, engine: 'js', note: 'The suckless 16-bit RGBA format: trivial to read.' },
    { id: 'wbmp', quality: false, name: 'WBMP', ext: 'wbmp', modes: LOSSY, alpha: false, engine: 'js',
      options: [{ id: 'dither', label: 'Dithering', type: 'check', def: true }], note: 'Wireless bitmap: black and white, for very old phones.' },
    { id: 'bgsi', name: 'BloodGraphics drawing (.bgsi)', ext: 'bgsi', modes: BOTH, alpha: true, vector: true, engine: 'bgsi',
      note: 'Vector shapes instead of pixels: smooth shapes whose colours blend (zooming in never shows a pixel), or flat colour shapes. Lossless ones are identical to the picture at 1:1.' }
  ];
  F.FORMATS.forEach(function (f) { f.group = f.group || 'picture'; });
  F.format = function (id) {
    var f = F.FORMATS.filter(function (x) { return x.id === id; })[0];
    return f || (root.Media ? root.Media.format(id) : undefined);
  };
  /** The options of a format with their defaults filled in. */
  F.optionValues = function (fmt, stored) {
    var o = {};
    (fmt.options || []).forEach(function (op) { o[op.id] = stored && stored[op.id] !== undefined ? stored[op.id] : op.def; });
    return o;
  };
  /** Whether the result keeps transparency (some formats only with some options). */
  F.keepsAlpha = function (fmt, o, alphaWanted) {
    var a = typeof fmt.alpha === 'function' ? fmt.alpha(o || F.optionValues(fmt)) : fmt.alpha;
    return !!a && alphaWanted !== false;
  };
  /** cjxl's mapping from a 0..100 quality to a JPEG XL distance (90 = distance 1, visually lossless). */
  F.jxlDistance = function (q) { return q >= 30 ? 0.1 + (100 - q) * 0.09 : 6.4 + Math.pow(2.5, (30 - q) / 5) / 6.25; };

  var convWorker = null, convSeq = 0;
  /** Vector shapes from the pixels (the BloodGraphics converter, in its worker); returns the document. */
  function toDoc(img, opts, name) {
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
      return doc;
    });
  }
  function toDrawing(img, opts, name) {
    return toDoc(img, opts, name).then(function (doc) {
      var B = root.BGSI;
      return B.saveAsync(doc, { module: 'BloodReEncoder ' + (F.VERSION || '') }).then(function (bytes) { B.forget(doc); return bytes; });
    });
  }
  function avifOf(src, o, ctx) {
    var crf = curve(ctx.quality, [[100, 4], [90, 18], [75, 28], [50, 38], [1, 63]]);
    var fmtC = (o.chroma === '444' ? 'yuv444p' : 'yuv420p') + (o.depth === '10' ? '10le' : '');
    var color = ['-vf', 'scale=out_color_matrix=bt601:out_range=full,format=' + fmtC, '-c:v', 'libaom-av1', '-crf', String(crf), '-b:v', '0', '-cpu-used', o.speed || '6',
      '-color_range', 'pc', '-colorspace', 'smpte170m', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-f', 'ivf'];
    return ff(src, 'ivf', color, ctx).then(function (c) {
      if (!ctx.keepAlpha || opaque(src)) return Wr.avif(c, null);
      var acrf = Math.max(0, crf - 8);
      return ff(src, 'ivf', ['-vf', 'alphaextract,format=gray' + (o.depth === '10' ? '10le' : ''), '-c:v', 'libaom-av1', '-crf', String(acrf), '-b:v', '0', '-cpu-used', o.speed || '6', '-color_range', 'pc', '-f', 'ivf'], ctx)
        .then(function (a) { return Wr.avif(c, a); });
    });
  }
  function svgOf(img, o, ctx) {
    if (ctx.lossless) return pngOf(img, ctx.keepAlpha).then(function (png) { return Wr.svgPicture(img, png, ctx.name); });
    return toDoc(img, { look: o.flat || 'detailed', onProgress: ctx.onProgress }, ctx.name).then(function (doc) {
      var text = root.BGSI.toSVG(doc);
      root.BGSI.forget(doc);
      return new TextEncoder().encode(text);
    });
  }

  /** Writes RGBA pixels as one picture format; ctx = { lossless, quality, effort, keepAlpha, name, onProgress }. */
  var WRITE = {
    jxl: function (src, o, c) { var p = copy(src); return codec('encode-jxl', { img: p, alpha: c.keepAlpha, lossless: c.lossless, distance: F.jxlDistance(c.quality), effort: c.effort || 7 }, [p.data.buffer]); },
    jxr: function (src, o, c) { var p = copy(src); return codec('encode-jxr', { img: p, alpha: c.keepAlpha, lossless: c.lossless, quality: c.quality / 100 }, [p.data.buffer]); },
    avif: avifOf,
    webp: function (src, o, c) {
      if (!E) return viaCanvas(src, 'image/webp', c.lossless ? 1 : c.quality / 100);
      var m = String(Math.round(((c.effort || 7) - 1) * 6 / 8));
      var args = c.lossless ? ['-c:v', 'libwebp', '-lossless', '1', '-compression_level', m, '-pix_fmt', c.keepAlpha ? 'bgra' : 'bgr24']
        : ['-c:v', 'libwebp', '-lossless', '0', '-q:v', String(c.quality), '-compression_level', m, '-preset', o.preset || 'default', '-pix_fmt', c.keepAlpha && !opaque(src) ? 'yuva420p' : 'yuv420p'];
      return ff(src, 'webp', args.concat(single('webp')), c).catch(function (e) { if (canWebp()) return viaCanvas(src, 'image/webp', c.lossless ? 1 : c.quality / 100); throw e; });
    },
    png: function (src, o, c) {
      // a palette with transparency per entry (FFmpeg 5.1's palette filters only know on/off)
      if (+o.colours > 0) return Promise.resolve(Wr.pngIndexed(Wr.quantize(src, +o.colours, o.dither), src.width, src.height, deflate));
      if (o.colours === 'all' && o.compress !== 'best' || !E) return pngOf(src, c.keepAlpha);
      var args = [];
      if (o.colours === 'gray') args = ['-pix_fmt', c.keepAlpha ? 'ya8' : 'gray'];
      else args = ['-pix_fmt', c.keepAlpha ? 'rgba' : 'rgb24'];
      if (o.compress === 'best') args.push('-compression_level', '9', '-pred', 'mixed');
      return ff(src, 'png', ['-c:v', 'png'].concat(args, single()), c);
    },
    jpeg: function (src, o, c) {
      if (!E) return viaCanvas(src, 'image/jpeg', c.quality / 100);
      var q = curve(c.quality, [[100, 1], [95, 2], [90, 3], [80, 4], [70, 6], [50, 10], [25, 18], [1, 31]]);
      return ff(src, 'jpg', ['-c:v', 'mjpeg', '-q:v', String(q), '-qmin', '1', '-pix_fmt', 'yuvj' + (o.chroma || '420') + 'p', '-huffman', 'optimal'].concat(single()), c);
    },
    gif: function (src, o, c) { return ff(src, 'gif', palette(+o.colours || 256, o.dither, c.keepAlpha).concat(['-c:v', 'gif', '-loop', '-1'], single('gif')), c); },
    jp2: function (src, o, c) {
      var args = ['-c:v', 'jpeg2000', '-format', o.wrap || 'jp2', '-pix_fmt', 'rgb24'];
      if (c.lossless) args.push('-pred', 'dwt53');
      else args.push('-pred', 'dwt97int', '-q:v', String(curve(c.quality, [[100, 1], [90, 2], [75, 4], [50, 8], [25, 16], [1, 31]])));
      return ff(src, o.wrap === 'j2k' ? 'j2k' : 'jp2', args.concat(single()), c);
    },
    jls: function (src, o, c) { return ff(src, 'jls', ['-c:v', 'jpegls', '-pix_fmt', 'rgb24'].concat(single()), c); },
    tiff: function (src, o, c) { return ff(src, 'tif', ['-c:v', 'tiff', '-compression_algo', o.compress || 'lzw', '-pix_fmt', c.keepAlpha ? 'rgba' : 'rgb24'].concat(single()), c); },
    bmp: function (src, o, c) {
      var b = o.bits || '32', args;
      if (b === '8') args = palette(256, 'sierra2_4a', false).concat(['-pix_fmt', 'pal8']);
      else args = ['-pix_fmt', { 32: 'bgra', 24: 'bgr24', 16: 'rgb565le', 1: 'monob' }[b]];
      return ff(src, 'bmp', ['-c:v', 'bmp'].concat(args, single()), c);
    },
    ico: function (src, o, c) { return Wr.ico(src, { sizes: o.sizes, inner: o.inner, png: function (p) { return pngOf(p, true); } }); },
    icns: function (src, o) { return Wr.icns(src, { sizes: o.sizes, png: function (p) { return pngOf(p, true); } }); },
    tga: function (src, o, c) { return ff(src, 'tga', ['-c:v', 'targa', '-rle', o.rle === false ? '0' : '1', '-pix_fmt', c.keepAlpha ? 'bgra' : 'bgr24'].concat(single()), c); },
    qoi: function (src, o, c) { return ff(src, 'qoi', ['-c:v', 'qoi', '-pix_fmt', c.keepAlpha ? 'rgba' : 'rgb24'].concat(single()), c); },
    exr: function (src, o, c) {
      // EXR holds linear light: the sRGB values are linearized here, FFmpeg only packs them
      return E.encodeRaw(Wr.linearPlanes(src, c.keepAlpha), c.keepAlpha ? 'gbrapf32le' : 'gbrpf32le', src.width, src.height, 'out.exr',
        ['-c:v', 'exr', '-format', o.pixel || 'half', '-compression', o.compress || 'zip16'].concat(single()), { onProgress: c.onProgress });
    },
    hdr: function (src) { return Promise.resolve(Wr.hdr(src)); },
    pfm: function (src) { return Promise.resolve(Wr.pfm(src)); },
    dds: function (src, o, c) { return Promise.resolve(Wr.dds(src, { kind: c.lossless ? 'rgba' : o.kind || 'bc3', mipmaps: o.mipmaps !== false })); },
    ppm: function (src, o, c) { return ff(src, 'ppm', ['-c:v', 'ppm', '-pix_fmt', 'rgb24'].concat(single()), c); },
    pgm: function (src, o, c) { return ff(src, 'pgm', ['-c:v', 'pgm', '-pix_fmt', 'gray'].concat(single()), c); },
    pbm: function (src, o, c) { return ff(src, 'pbm', ['-c:v', 'pbm', '-pix_fmt', 'monob'].concat(single()), c); },
    pam: function (src, o, c) { return ff(src, 'pam', ['-c:v', 'pam', '-pix_fmt', c.keepAlpha ? 'rgba' : 'rgb24'].concat(single()), c); },
    pcx: function (src, o, c) { return ff(src, 'pcx', ['-c:v', 'pcx'].concat(o.bits === '8' ? palette(256, 'sierra2_4a', false).concat(['-pix_fmt', 'pal8']) : ['-pix_fmt', 'rgb24'], single()), c); },
    sgi: function (src, o, c) { return ff(src, 'sgi', ['-c:v', 'sgi', '-rle', o.rle === false ? '0' : '1', '-pix_fmt', c.keepAlpha ? 'rgba' : 'rgb24'].concat(single()), c); },
    ras: function (src, o, c) { return ff(src, 'ras', ['-c:v', 'sunrast', '-rle', o.rle === false ? '0' : '1', '-pix_fmt', 'bgr24'].concat(single()), c); },
    xwd: function (src, o, c) { return ff(src, 'xwd', ['-c:v', 'xwd', '-pix_fmt', 'rgb24'].concat(single()), c); },
    xbm: function (src, o, c) { return ff(src, 'xbm', ['-c:v', 'xbm', '-pix_fmt', 'monow'].concat(single()), c); },
    fits: function (src, o, c) { return ff(src, 'fits', ['-c:v', 'fits', '-pix_fmt', 'gbrp'].concat(single()), c); },
    dpx: function (src, o, c) {
      var d = o.depth || '10', pf = d === '8' ? (c.keepAlpha ? 'rgba' : 'rgb24') : d === '16' ? (c.keepAlpha ? 'rgba64le' : 'rgb48le') : 'gbrp10le';
      return ff(src, 'dpx', ['-c:v', 'dpx', '-pix_fmt', pf].concat(single()), c);
    },
    pdf: function (src, o, c) {
      var page = { page: o.page || 'picture', deflate: deflate };
      if (c.lossless) return Promise.resolve(Wr.pdf(src, page));
      // the colours as they are, made opaque: the soft mask carries the transparency (flattening
      // here as well would blend twice in PDF viewers)
      var opaqueSrc = { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
      for (var a = 3; a < opaqueSrc.data.length; a += 4) opaqueSrc.data[a] = 255;
      var jpeg = E ? ff(opaqueSrc, 'jpg', ['-c:v', 'mjpeg', '-q:v', String(curve(c.quality, [[100, 1], [95, 2], [90, 3], [80, 4], [70, 6], [50, 10], [25, 18], [1, 31]])), '-qmin', '1', '-pix_fmt', 'yuvj420p', '-huffman', 'optimal'].concat(single()), c)
        : viaCanvas(opaqueSrc, 'image/jpeg', c.quality / 100);
      return jpeg.then(function (j) { page.jpeg = j; return Wr.pdf(src, page); });
    },
    svg: svgOf,
    farbfeld: function (src) { return Promise.resolve(Wr.farbfeld(src)); },
    wbmp: function (src, o) { return Promise.resolve(Wr.wbmp(src, { dither: o.dither !== false })); },
    bgsi: function (src, o, c) {
      // smooth or flat shapes; lossless keeps every pixel's colour at 1:1
      var look = c.look, smooth = !look || look.indexOf('smooth') === 0;
      var lk = c.lossless ? (smooth ? 'smoothExact' : 'exact') : smooth ? (look === 'smoothLight' ? 'smoothLight' : 'smooth') : look || 'detailed';
      return toDrawing(src, { look: lk, onProgress: c.onProgress }, c.name);
    }
  };
  function copy(src) { return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) }; }

  /**
   * Encode pixels. opts: { lossless, quality (1..100), effort (1..9), alpha (keep transparency),
   * background ('#rrggbb' behind see-through pixels when not kept), look (bgsi), fo (the format's
   * own options), name, onProgress }
   */
  F.write = function (img, id, opts) {
    opts = opts || {};
    var fmt = F.format(id);
    if (!fmt || !WRITE[id]) return Promise.reject(new Error('Unknown format ' + id));
    var o = F.optionValues(fmt, opts.fo), keepAlpha = F.keepsAlpha(fmt, o, opts.alpha);
    var src = keepAlpha ? img : flatten(img, hexRgb(opts.background));
    var q = Math.max(1, Math.min(100, opts.quality || 90));
    var lossless = fmt.modes.indexOf('lossy') < 0 || (opts.lossless && fmt.modes.indexOf('lossless') >= 0);
    return WRITE[id](src, o, { lossless: lossless, quality: q, effort: opts.effort || 7, keepAlpha: keepAlpha, look: opts.look, name: opts.name, onProgress: opts.onProgress });
  };

  // ------------------------------------------------------------------ checking a result
  /** Pixels of a written result, read back the surest way for its format. */
  function readBack(bytes, fmt, o, ctx) {
    var id = fmt.id;
    if (id === 'hdr') return Promise.resolve(Wr.readHdr(bytes));
    if (id === 'pfm') return Promise.resolve(Wr.readPfm(bytes));
    if (id === 'exr') return needThree().then(function () { return Wr.fromLinear(root.Decoders.exrLinear(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))); });
    if (id === 'farbfeld') return Promise.resolve(Wr.readFarbfeld(bytes));
    if (id === 'wbmp') return Promise.resolve(Wr.readWbmp(bytes));
    if (id === 'ico' || id === 'icns') return iconFile(bytes, id, 1);
    if (id === 'svg') return viaBrowser(bytes, 'image/svg+xml', 1);
    if (id === 'avif') {
      // the browser checks the whole file where it reads AVIF; elsewhere FFmpeg decodes its AV1 items
      return viaBrowser(bytes, 'image/avif', 1).catch(function () {
        var items = Wr.avifItems(bytes);
        return E.frame('c.ivf', Wr.ivf(items.color), {}).then(function (c) {
          if (!items.alpha) return c;
          return E.frame('a.ivf', Wr.ivf(items.alpha), {}).then(function (a) {
            for (var i = 3; i < c.data.length; i += 4) c.data[i] = a.data[i - 3];
            return c;
          });
        });
      });
    }
    if (id === 'pdf') return Wr.readPdf(bytes, function (z) { return root.fflate.unzlibSync(z); }, function (j) { return viaBrowser(j, 'image/jpeg', 1); });
    if (id === 'bgsi' || id === 'jxl' || id === 'jxr' || id === 'png') return F.read({ name: 'x.' + fmt.ext, bytes: bytes }, {});
    if ((id === 'webp' || id === 'jpeg') && !E) return F.read({ name: 'x.' + fmt.ext, bytes: bytes }, {});
    return E.frame('check.' + fmt.ext, bytes, {}).then(function (r) { return { width: r.width, height: r.height, data: r.data }; });
  }
  /** What a result should look like for its options (icons are fitted into their largest square). */
  function expected(img, fmt, o) {
    if (fmt.id === 'ico' || fmt.id === 'icns') { var s = Math.max.apply(null, o.sizes && o.sizes.length ? o.sizes : fmt.options[0].def); return Wr.fit(img, s, s); }
    return img;
  }
  function compare(ref, back) {
    if (back.width !== ref.width || back.height !== ref.height) return { exact: false, psnr: 0, size: back.width + ' × ' + back.height };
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
  }
  F.compare = compare;
  /** Read the result back: is it pixel for pixel the same (lossless), or how close (PSNR in dB)? */
  F.check = function (bytes, id, img, opts) {
    opts = opts || {};
    var fmt = F.format(id), o = F.optionValues(fmt, opts.fo), keepAlpha = F.keepsAlpha(fmt, o, opts.alpha);
    var ref = expected(keepAlpha ? img : flatten(img, hexRgb(opts.background)), fmt, o);
    return readBack(bytes, fmt, o).then(function (back) { return compare(ref, back); });
  };

  root.Formats = F;
})(typeof self !== 'undefined' ? self : this);
