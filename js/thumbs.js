/*!
 * BleedingGallery thumbnails: the phone's own previews for library items, small pictures as
 * they are, and for everything else a picture drawn once and kept in the module's files
 * (big photos, other picture formats, a frame of each video, a view of each 3D model).
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var TH = {}, GA = function () { return root.Gallery; };
  var SIZE = 320, known = null, fmt = null;
  var queues = { image: [], video: [], model: [] }, busy = { image: 0, video: 0, model: 0 }, LIMIT = { image: 3, video: 1, model: 1 };

  function hash(s) { var h = 0x811c9dc5; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  function keyOf(it) { return hash(it.id + '|' + it.size + '|' + it.time); }
  function format() {
    if (fmt) return fmt;
    var c = document.createElement('canvas');
    c.width = c.height = 1;
    fmt = c.toDataURL('image/webp').indexOf('data:image/webp') === 0 ? { mime: 'image/webp', ext: 'webp' } : { mime: 'image/png', ext: 'png' };
    return fmt;
  }
  TH.init = function () {
    return Promise.resolve(BloodFlow.files.list('thumbs/')).then(function (list) {
      known = new Set((list || []).map(function (f) { return f.name; }));
    }).catch(function () { known = new Set(); });
  };
  function cachedName(it) { return 'thumbs/' + keyOf(it) + '.' + format().ext; }

  /** Put the tile's picture in place (now if it is ready, later when it is made). */
  TH.fill = function (it, img, tile) {
    if (it.thumb) { img.src = it.thumb; return; }
    if (it.thumbFailed) { tile.classList.add('noimg'); return; }
    // the phone's own previews for its photos, videos and music; drawings, models and
    // projects from "All files" access are drawn here like files from folders
    if (it.src && it.src.kind === 'library' && BloodFlow.media.thumbnail && (it.type === 'photo' || it.type === 'video' || it.type === 'audio' || /\.png$/i.test(it.name))) {
      BloodFlow.media.thumbnail(it.doc, SIZE).then(function (u) { if (u) { it.thumb = u; img.src = u; } else tile.classList.add('noimg'); }).catch(function () { tile.classList.add('noimg'); });
      return;
    }
    var name = cachedName(it);
    if (known && known.has(name)) {
      it.thumb = BloodFlow.files.url(name);
      // a damaged picture in the cache is drawn again
      img.onerror = function () { img.onerror = null; known.delete(name); it.thumb = null; TH.fill(it, img, tile); };
      img.src = it.thumb;
      return;
    }
    var t = it.type;
    if (t === 'audio') { tile.classList.add('noimg'); TH.duration(it, tile); return; }
    var q = t === 'video' ? 'video' : t === 'model' ? 'model' : 'image';
    if ((t === 'photo' || t === 'drawing') && GA().webImage(it.ext) && it.size && it.size < 350000 && !it.direct) {
      // small pictures as they are (a drawing saved without a preview is drawn instead)
      img.onerror = function () { img.onerror = null; it.direct = 'failed'; queues[q].push({ it: it, img: img, tile: tile }); pump(q); };
      img.src = it.url;
      return;
    }
    queues[q].push({ it: it, img: img, tile: tile });
    // the tile is put on the page right after this: start once it is there
    if (!waiting[q]) { waiting[q] = true; setTimeout(function () { waiting[q] = false; pump(q); }, 0); }
  };
  var waiting = {};
  function pump(q) {
    while (busy[q] < LIMIT[q] && queues[q].length) {
      var job = queues[q].shift(), it = job.it;
      if (!job.img.isConnected) continue; // scrolled away or drawn again: the new tile asks again
      if (it.thumb) { job.img.src = it.thumb; continue; }
      if (it.thumbFailed) { job.tile.classList.add('noimg'); continue; }
      if (it.thumbJob) { attach(it.thumbJob, job); continue; }
      busy[q]++;
      it.thumbJob = make(it);
      attach(it.thumbJob, job);
      it.thumbJob.catch(function () { /* shown on the tile */ }).then(function () { busy[q]--; pump(q); });
    }
  }
  function attach(p, job) {
    p.then(function (url) {
      if (url) { job.it.thumb = url; if (job.img.isConnected) job.img.src = url; if (job.it.duration) badge(job.it, job.tile); }
      else { job.it.thumbFailed = true; job.tile.classList.add('noimg'); }
    }, function () { job.it.thumbFailed = true; job.tile.classList.add('noimg'); });
  }
  /** Draw a picture or canvas into a thumbnail, keep it, and return its URL. */
  function save(it, source, w, h) {
    var s = Math.min(1, SIZE / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    var x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(source, 0, 0, c.width, c.height);
    if (!it.width) { it.width = w; it.height = h; }
    return blobOf(c).then(function (blob) { return keep(it, blob); });
  }
  function blobOf(c) { return new Promise(function (r) { c.toBlob(r, format().mime, 0.82); }); }
  function keep(it, blob) {
    var name = cachedName(it);
    // bytes, not the Blob: BloodFlow 1.2.0 writes only strings and byte arrays
    return blob.arrayBuffer().then(function (buf) { return BloodFlow.files.write(name, new Uint8Array(buf)); }).then(function () { known.add(name); return BloodFlow.files.url(name); }, function () { return URL.createObjectURL(blob); });
  }
  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.decoding = 'async';
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error('cannot show')); };
      im.src = url;
    });
  }
  /** The picture of an item as something drawable: web formats, own decoders, the system. */
  TH.picture = function (it) {
    // web formats this web view may not know (AVIF, WebP on older systems): the system decodes them
    if (GA().webImage(it.ext) || it.ext === 'svgz') return loadImage(it.url).then(function (im) { return { source: im, w: im.naturalWidth || 512, h: im.naturalHeight || 512 }; }, function () { return TH.systemPicture(it); });
    if (root.Decoders.handles(it.ext)) {
      return fetch(it.url).then(function (r) { return r.arrayBuffer(); }).then(function (buf) { return root.Decoders.decode(it.ext, buf); }).then(function (px) {
        var c = root.Decoders.toCanvas(px);
        return { source: c, w: px.width, h: px.height };
      }).catch(function () { return TH.systemPicture(it); });
    }
    return loadImage(it.url).then(function (im) { return { source: im, w: im.naturalWidth, h: im.naturalHeight }; }, function () { return TH.systemPicture(it); });
  };
  /** HEIC, JPEG XR, camera RAW ...: decoded by the operating system (needs BloodFlow 1.2.1 for folder items). */
  TH.systemPicture = function (it) {
    var docP = it.doc ? Promise.resolve(it.doc) : it.path && BloodFlow.files.folder && BloodFlow.files.folder.open ? BloodFlow.files.folder.open(it.src.doc, it.path) : Promise.reject(new Error('update'));
    return docP.then(function (d) { return BloodFlow.media.decodeImage(d); }).then(function (png) { return loadImage(png.url); }).then(function (im) { return { source: im, w: im.naturalWidth, h: im.naturalHeight }; });
  };
  /** A BloodGraphics document drawn small. */
  function drawDoc(doc) {
    var W = doc.canvas.width, H = doc.canvas.height, s = Math.min(1, SIZE / Math.max(W, H));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * s)); c.height = Math.max(1, Math.round(H * s));
    var x = c.getContext('2d');
    x.scale(s, s);
    x.beginPath(); x.rect(0, 0, W, H); x.clip();
    root.BGSI.render(x, doc, { scale: s });
    return c;
  }
  function model3d(it) {
    return root.Model3D.load(it.ext, it.url).then(function (res) { it.info = res.info; return root.Model3D.thumbnail(res, 256); }).then(function (blob) { return blob ? keep(it, blob) : null; }, function (e) {
      if (e && e.model2d && e.model2d.doc2d) { var c = drawDoc(e.model2d.doc2d); return save(it, c, c.width, c.height); }
      throw e;
    });
  }
  function make(it) {
    if (it.type === 'video') return videoFrame(it);
    // BloodFlow documents are PNG pictures of themselves, unless saved without a preview
    var preview = function () { return loadImage(it.url).then(function (im) { if (im.naturalWidth < 8) throw new Error('no preview'); return save(it, im, im.naturalWidth, im.naturalHeight); }); };
    // the drawing or model itself; its file preview (a film frame) if it cannot be read
    if (it.type === 'model') return model3d(it).catch(function (e) { if (it.ext === 'bgmm') return preview(); throw e; });
    if (it.ext === 'bgsi') {
      return fetch(it.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
        var u8 = new Uint8Array(ab);
        // drawn small in the worker: big drawings never come to the page for their thumbnail
        var here = function () {
          return (root.BGSI.loadAsync ? root.BGSI.loadAsync(u8) : Promise.resolve(root.BGSI.load(u8))).then(function (o) {
            var c = drawDoc(o.doc);
            if (root.BGSI.forget) root.BGSI.forget(o.doc);
            return c;
          });
        };
        if (!root.BGSI.thumbAsync) return here();
        return root.BGSI.thumbAsync(u8, SIZE).then(function (t) {
          var c = document.createElement('canvas');
          c.width = t.width; c.height = t.height;
          c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.data.buffer, t.data.byteOffset, t.data.length), t.width, t.height), 0, 0);
          return c;
        }, function (e) { if (e && e.fallback) return here(); throw e; });
      }).then(function (c) { return save(it, c, c.width, c.height); }).catch(preview);
    }
    return TH.picture(it).then(function (p) { return save(it, p.source, p.w, p.h); });
  }
  /** A frame from a tenth of the way into the video (at most 2 s in), and its length. */
  function videoFrame(it) {
    return frameOnce(it).catch(function () {
      return new Promise(function (r) { setTimeout(r, 800); }).then(function () { return frameOnce(it); });
    }).catch(function (e) {
      // a video the system cannot show (HEVC, WMV, MPEG-2, RealMedia …): BloodFlow's own decoder
      if (!root.VideoPlayer || !root.VideoPlayer.thumbnail) throw e;
      var abs = function (u) { try { return new URL(u, location.href).href; } catch (x) { return u; } };
      return root.VideoPlayer.thumbnail({ url: abs(GA().mediaUrl(it)), size: it.size }).then(function (r) {
        if (r.duration) it.duration = r.duration;
        it.width = r.width; it.height = r.height;
        return save(it, r.canvas, r.width, r.height);
      });
    });
  }
  function frameOnce(it) {
    var vid = document.createElement('video');
    vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.crossOrigin = 'anonymous';
    return new Promise(function (resolve, reject) {
      var done = false, tried = false, timer = setTimeout(function () { finish(new Error('timeout')); }, 20000);
      var finish = function (err, url) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        vid.onloadedmetadata = vid.onseeked = vid.onerror = null;
        vid.removeAttribute('src');
        try { vid.load(); } catch (e) { /* released */ }
        if (err) reject(err); else resolve(url);
      };
      vid.onerror = function () {
        // BloodFlow 1.2.0 on Linux: the player reads only files loaded into memory
        if (!tried && it.size <= 300e6) { tried = true; GA().mediaFallback(it).then(function (u) { if (!done) vid.src = u; }, function () { finish(new Error('This video cannot be played here')); }); return; }
        finish(new Error('This video cannot be played here'));
      };
      vid.onloadedmetadata = function () {
        if (isFinite(vid.duration)) it.duration = vid.duration;
        it.width = vid.videoWidth; it.height = vid.videoHeight;
        vid.currentTime = isFinite(vid.duration) && vid.duration > 0 ? Math.min(2, vid.duration * 0.1) : 0.5;
      };
      vid.onseeked = function () {
        if (!vid.videoWidth) { finish(new Error('no picture')); return; }
        save(it, vid, vid.videoWidth, vid.videoHeight).then(function (u) { finish(null, u); }, finish);
      };
      vid.src = GA().mediaUrl(it);
    });
  }
  var aud = null, lengths = [], measuring = false;
  /** Length of a sound, shown on its tile (one at a time). */
  TH.duration = function (it, tile) {
    if (it.duration) { badge(it, tile); return; }
    lengths.push({ it: it, tile: tile });
    if (!measuring) { measuring = true; setTimeout(nextLength, 0); }
  };
  function badge(it, tile) {
    var e = tile.querySelector('.badge');
    if (e && isFinite(it.duration) && !e.querySelector('em')) e.insertAdjacentHTML('beforeend', '<em>' + GA().duration(it.duration) + '</em>');
  }
  function nextLength() {
    var job = lengths.shift();
    if (!job) { measuring = false; return; }
    if (job.it.duration) { badge(job.it, job.tile); nextLength(); return; }
    if (!job.tile.isConnected && lengths.some(function (j) { return j.it === job.it; })) { nextLength(); return; }
    measuring = true;
    aud = aud || document.createElement('audio');
    aud.preload = 'metadata';
    var done = false, finish = function () {
      if (done) return;
      done = true; clearTimeout(timer);
      aud.onloadedmetadata = aud.onerror = null;
      if (isFinite(aud.duration) && aud.duration > 0) { job.it.duration = aud.duration; badge(job.it, job.tile); lengths.forEach(function (j) { if (j.it === job.it) badge(j.it, j.tile); }); }
      nextLength();
    };
    var timer = setTimeout(finish, 5000);
    aud.onloadedmetadata = aud.onerror = finish;
    aud.src = GA().mediaUrl(job.it);
  }
  root.Thumbs = TH;
})(typeof self !== 'undefined' ? self : this);
