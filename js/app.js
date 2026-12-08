// BloodGraphics preview: turn pictures, screenshots and camera photos into vector shapes;
// open and save .bgsi documents. Licensed GPL-2.0-only.
(function () {
  'use strict';
  var VERSION = '0.9.1';
  var $ = function (id) { return document.getElementById(id); };
  var view = $('view'), ctx = view.getContext('2d');
  var doc = null, docName = 'Picture', source = null, savedDoc = null;
  var cam = { x: 0, y: 0, s: 1 };
  var worker = null, jobId = 0;
  var LOOKS = {
    exact: { colors: 0, smooth: 0, specks: 0 },
    detailed: { colors: 256, smooth: 1, specks: 4 },
    balanced: { colors: 64, smooth: 1, specks: 8 },
    poster: { colors: 16, smooth: 2, specks: 16 },
    ink: { colors: 8, smooth: 3, specks: 32 }
  };

  function dpr() { return window.devicePixelRatio || 1; }
  function status(t) { $('status').textContent = t; }
  function toastError(prefix, e) { BloodFlow.toast(prefix + (e && e.message ? e.message : String(e)), { kind: 'error' }); }
  function busy(on, text, f) {
    $('busy').hidden = !on;
    if (text) $('busy-text').textContent = text;
    $('busy-bar').style.width = Math.round((f || 0) * 100) + '%';
  }
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '.' + p(d.getMinutes()) + '.' + p(d.getSeconds());
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function setDoc(d, name, opts) {
    doc = d;
    docName = name || docName;
    $('empty').hidden = !!doc;
    $('zoom').hidden = !doc;
    $('save').disabled = $('svg').disabled = !doc;
    if (opts && opts.actual) actualPixels(); else fit();
  }

  // ---------------------------------------------------------------- view
  function zoomLabel() { $('z-label').textContent = Math.round(cam.s * dpr() * 100) + '%'; }
  function fit() {
    if (!doc) return draw();
    var r = view.getBoundingClientRect();
    var s = Math.min(r.width / doc.canvas.width, r.height / doc.canvas.height) * 0.92;
    cam.s = s > 0 ? s : 1;
    cam.x = (r.width - doc.canvas.width * cam.s) / 2;
    cam.y = (r.height - doc.canvas.height * cam.s) / 2;
    draw();
  }
  /** One picture pixel per screen pixel: the drawing is identical to the original here. */
  function actualPixels() {
    if (!doc) return;
    var r = view.getBoundingClientRect(), d = dpr();
    cam.s = 1 / d;
    cam.x = Math.round((r.width - doc.canvas.width * cam.s) / 2 * d) / d;
    cam.y = Math.round((r.height - doc.canvas.height * cam.s) / 2 * d) / d;
    if (doc.canvas.width * cam.s > r.width) cam.x = 0;
    if (doc.canvas.height * cam.s > r.height) cam.y = 0;
    draw();
  }
  var pending = false;
  function draw() {
    zoomLabel();
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      var d = dpr(), r = view.getBoundingClientRect();
      if (view.width !== Math.round(r.width * d) || view.height !== Math.round(r.height * d)) {
        view.width = Math.round(r.width * d); view.height = Math.round(r.height * d);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, view.width, view.height);
      if (!doc) return;
      var s = d * cam.s, tx = d * cam.x, ty = d * cam.y;
      // at 1:1 keep picture pixels on screen pixels, so they come out exact
      if (Math.abs(s - 1) < 1e-6) { s = 1; tx = Math.round(tx); ty = Math.round(ty); }
      ctx.setTransform(s, 0, 0, s, tx, ty);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, doc.canvas.width, doc.canvas.height); ctx.clip();
      BGSI.render(ctx, doc, { scale: s });
      ctx.restore();
    });
  }
  window.addEventListener('resize', function () { if (doc && Math.abs(cam.s * dpr() - 1) < 1e-6) actualPixels(); else fit(); });
  var pointers = new Map(), last = null;
  view.addEventListener('pointerdown', function (e) { pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { view.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } });
  view.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    var p = pointers.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { cam.x += dx; cam.y += dy; draw(); return; }
    var pts = Array.from(pointers.values()), dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (last) zoomAt((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2, dist / last);
    last = dist;
  });
  ['pointerup', 'pointercancel'].forEach(function (t) { view.addEventListener(t, function (e) { pointers.delete(e.pointerId); last = null; }); });
  view.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  view.addEventListener('dblclick', function () { if (Math.abs(cam.s * dpr() - 1) < 1e-6) fit(); else actualPixels(); });
  function zoomAt(cx, cy, f) {
    var r = view.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    var ns = Math.max(0.01, Math.min(400, cam.s * f)), one = 1 / dpr();
    // passing 1:1 snaps to it, where the picture is shown exactly
    if (Math.abs(ns / one - 1) < 0.04 && Math.abs(cam.s / one - 1) >= 1e-6) ns = one;
    cam.x = x - (x - cam.x) * ns / cam.s; cam.y = y - (y - cam.y) * ns / cam.s; cam.s = ns;
    draw();
  }
  $('z-in').onclick = function () { var r = view.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.25); };
  $('z-out').onclick = function () { var r = view.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.8); };
  $('z-fit').onclick = fit;
  $('z-one').onclick = actualPixels;
  document.addEventListener('keydown', function (e) {
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === '1' && !e.ctrlKey && !e.metaKey) actualPixels();
    else if (e.key === '0' && !e.ctrlKey && !e.metaKey) fit();
  });

  // ---------------------------------------------------------------- pixels of a picture
  /** Exact pixel values: PNGs are decoded here, others by the browser without colour changes. */
  function pixelsFromBytes(bytes) {
    if (BFDoc.sniff(bytes).kind === 'png' || (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
      try { return Promise.resolve(BFDoc.decodePng(bytes)); } catch (e) { /* fall back to the browser */ }
    }
    var blob = new Blob([bytes]);
    var opts = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
    return createImageBitmap(blob, opts).catch(function () { return createImageBitmap(blob); }).then(function (bmp) {
      var c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      var x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, c.width, c.height);
    });
  }
  function countColors(img) {
    var set = new Set(), d = img.data;
    for (var i = 0; i < d.length; i += 4) { if (d[i + 3]) set.add((d[i] << 24 | d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]) >>> 0); if (set.size > 60000) break; }
    return set.size;
  }
  function options() {
    return { mode: $('mode').value, colors: +$('colors').value, smooth: +$('smooth').value, minArea: +$('specks').value, scale: +$('scale').value };
  }
  function setOptions(o) {
    if (o.colors !== undefined) $('colors').value = String(o.colors);
    if (o.smooth !== undefined) $('smooth').value = String(o.smooth);
    if (o.specks !== undefined) $('specks').value = String(o.specks);
    if (o.scale !== undefined) $('scale').value = String(o.scale);
  }

  // ---------------------------------------------------------------- converting
  /** Run the converter in a worker: Promise<result>. */
  function runConverter(img, opts) {
    var id = ++jobId;
    worker = worker || new Worker('js/convert-core.js');
    var data = new Uint8ClampedArray(img.data);
    return new Promise(function (resolve, reject) {
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.id !== id) return;
        if (m.progress !== undefined) return busy(true, null, m.progress);
        if (m.error) reject(new Error(m.error)); else resolve(m.result);
      };
      worker.onerror = function (e) { reject(new Error(e.message || 'The converter stopped')); };
      worker.postMessage({ id: id, width: img.width, height: img.height, data: data, opts: opts }, [data.buffer]);
    });
  }
  function docFromResult(res, scale, title, layerName, kind) {
    var d = BGSI.newDoc({ widthPx: res.width * scale, heightPx: res.height * scale, background: null, title: title });
    d.meta.source = kind;
    var layer = d.layers[0];
    layer.name = layerName;
    // all shapes of the picture in one compact item (fine even with millions of colours)
    layer.items.push(BGSI.mosaicFrom(d, res, scale, layerName));
    return d;
  }
  var KIND_NAME = { picture: 'picture', screenshot: 'screenshot', photo: 'photo' };
  function convert(how) {
    if (!source) return Promise.resolve();
    how = how || {};
    var img = source.pixels, o = options();
    if (source.kind === 'screenshot') { o.colors = 0; o.minArea = 0; o.scale = 1; } // identical to the screen
    if (!o.colors && source.kind !== 'photo' && !how.quiet) {
      var many = countColors(img);
      if (many > 60000 && !confirm('This picture has ' + many + ' colours. Keeping every colour exactly makes a very large drawing. Continue? (Choose fewer colours above for photos.)')) return Promise.resolve();
    }
    busy(true, source.kind === 'screenshot' ? 'Converting the screenshot' : 'Converting', 0);
    return runConverter(img, { mode: o.mode, colors: o.colors, smooth: o.smooth, minArea: o.minArea }).then(function (res) {
      busy(false);
      var title = source.name.replace(/\.[^.]+$/, '');
      var d = docFromResult(res, o.scale, title, source.kind === 'screenshot' ? 'Screenshot' : source.kind === 'photo' ? 'Photo' : 'Converted picture', source.kind);
      savedDoc = null;
      setDoc(d, title, { actual: source.kind === 'screenshot' });
      var st = res.stats, what = res.width + ' × ' + res.height + ' px ' + KIND_NAME[source.kind];
      var exact = st.exact && !o.colors && !o.minArea && o.scale === 1;
      status(what + ' → ' + st.colors + ' colours, ' + st.loops + ' outlines, ' + st.points + ' points (' + st.ms + ' ms)' +
        (exact ? ' · identical to the original at 1:1, every pixel checked' : st.exact ? ' · exact to the ' + st.colors + ' colours at 1:1' : st.checked ? ' · ' + st.mismatched + ' pixels differ' : ''));
      return res;
    }).catch(function (e) { busy(false); toastError('Conversion failed: ', e); });
  }
  function loadPicture(bytes, name, kind, fromDoc) {
    return pixelsFromBytes(bytes).catch(function (err) {
      // formats the web view cannot read (HEIC, JPEG XR, camera RAW ...): the system decodes them
      if (!fromDoc || !BloodFlow.media || !BloodFlow.media.decodeImage) throw err;
      return BloodFlow.media.decodeImage(fromDoc).then(function (png) {
        return fetch(png.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { return BFDoc.decodePng(new Uint8Array(ab)); });
      });
    }).then(function (pixels) {
      source = { pixels: pixels, name: name || 'Picture', kind: kind || 'picture' };
      $('again').disabled = false;
      return convert();
    }).catch(function () { BloodFlow.toast('This picture could not be read here', { kind: 'error' }); });
  }

  // ---------------------------------------------------------------- documents
  function openBytes(bytes, name, fromDoc) {
    var kind = BFDoc.sniff(bytes);
    if (kind.kind === 'bfdoc') {
      try {
        var o = BGSI.load(bytes);
        setDoc(o.doc, (name || 'Picture').replace(/\.bgsi$/i, ''));
        status('Opened ' + name + (o.notes.length ? ' — ' + o.notes.join(' ') : ''));
      } catch (e) { toastError('', e); }
      return;
    }
    if (kind.kind === 'svg') {
      try {
        var r = BGSI.fromSVG(new TextDecoder().decode(bytes), { title: name });
        savedDoc = null;
        setDoc(r.doc, (name || 'Drawing').replace(/\.svg$/i, ''));
        status('Imported ' + name + (r.warnings.length ? ' — ' + r.warnings.join(' ') : ''));
      } catch (e) { toastError('', e); }
      return;
    }
    savedDoc = null;
    loadPicture(bytes, name, 'picture', fromDoc);
  }
  function openDoc(d) {
    return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      savedDoc = /\.bgsi$/i.test(d.name) ? d : null;
      openBytes(new Uint8Array(ab), d.name, d);
    });
  }
  BloodFlow.files.onOpen(function (docs) { if (docs && docs[0]) openDoc(docs[0]); });

  $('open-pic').onclick = function () {
    BloodFlow.files.pick({ accept: ['image/*'], title: 'Choose a picture to convert' }).then(function (list) { if (list && list[0]) openDoc(list[0]); }).catch(function (e) { toastError('', e); });
  };
  $('open-doc').onclick = function () {
    BloodFlow.files.pick({ accept: ['.bgsi', '.svg'], title: 'Open a BloodGraphics document' }).then(function (list) { if (list && list[0]) openDoc(list[0]); }).catch(function (e) { toastError('', e); });
  };
  $('again').onclick = function () { convert(); };
  ['mode', 'colors', 'smooth', 'specks', 'scale'].forEach(function (id) { $(id).onchange = function () { if (source) convert(); }; });
  $('save').onclick = function () {
    if (!doc) return;
    busy(true, 'Saving', 0.5);
    BGSI.save(doc, { module: 'BloodGraphics ' + VERSION }).then(function (bytes) {
      busy(false);
      var write = savedDoc && savedDoc.writable ? BloodFlow.files.saveTo(savedDoc, bytes)
        : BloodFlow.files.saveAs(bytes, { name: docName + '.bgsi', types: [{ name: 'BloodGraphics Scalable Image', extensions: ['bgsi'] }] });
      return write.then(function (d) {
        if (d) { savedDoc = d; status('Saved ' + d.name + ' (' + Math.round(bytes.length / 1024) + ' KB)'); BloodFlow.toast('Saved ' + d.name); }
      });
    }).catch(function (e) { busy(false); toastError('Could not save: ', e); });
  };

  // SVG export (sharp edges: exact pixels at 100% in other programs too)
  $('svg').onclick = function () { if (doc) { $('svg-crisp').checked = doc.meta.source === 'screenshot'; $('svg-dlg').hidden = false; } };
  $('svg-cancel').onclick = function () { $('svg-dlg').hidden = true; };
  $('svg-go').onclick = function () {
    $('svg-dlg').hidden = true;
    var text = BGSI.toSVG(doc, { crisp: $('svg-crisp').checked });
    BloodFlow.files.saveAs(text, { name: docName + '.svg', types: [{ name: 'SVG picture', extensions: ['svg'] }] })
      .then(function (d) { if (d) BloodFlow.toast('Exported ' + d.name); })
      .catch(function (e) { toastError('', e); });
  };

  // ---------------------------------------------------------------- screenshot
  var screenCaps = null;
  function screenCapabilities() {
    if (screenCaps) return Promise.resolve(screenCaps);
    if (!BloodFlow.screen) return Promise.resolve({ screenshot: false, note: 'This version of BloodFlow cannot take screenshots.' });
    return BloodFlow.screen.capabilities().then(function (c) { screenCaps = c; return c; }, function (e) { return { screenshot: false, note: e.message }; });
  }
  $('shot').onclick = function () {
    screenCapabilities().then(function (c) {
      $('shot-note').hidden = c.screenshot;
      $('shot-note').textContent = c.screenshot ? '' : (c.note || 'Screenshots are not available on this device.');
      $('shot-go').disabled = !c.screenshot;
      $('shot-dlg').hidden = false;
    });
  };
  $('shot-cancel').onclick = function () { $('shot-dlg').hidden = true; };
  function countdown(el, seconds) {
    if (!seconds) return Promise.resolve();
    el.hidden = false;
    var n = seconds;
    return new Promise(function (resolve) {
      (function tick() {
        if (n <= 0) { el.hidden = true; el.textContent = ''; resolve(); return; }
        el.textContent = String(n--);
        setTimeout(tick, 1000);
      })();
    });
  }
  $('shot-go').onclick = function () {
    $('shot-dlg').hidden = true;
    var delay = +$('shot-delay').value;
    countdown($('count'), delay)
      .then(function () { return wait(250); }) // let the dialog and the countdown leave the screen
      .then(function () { status('Taking a screenshot…'); return BloodFlow.screen.screenshot(); })
      .then(function (d) { return fetch(d.url).then(function (r) { return r.arrayBuffer(); }); })
      .then(function (ab) {
        var pixels = BFDoc.decodePng(new Uint8Array(ab));
        source = { pixels: pixels, name: 'Screenshot ' + stamp(), kind: 'screenshot' };
        $('again').disabled = false;
        savedDoc = null;
        return convert({ quiet: true });
      })
      .catch(function (e) { status('No screenshot'); toastError('Screenshot: ', e); });
  };

  // ---------------------------------------------------------------- camera
  var camera = { stream: null, facing: 'environment', device: '', pworker: null, pbusy: false, pid: 0, open: false };
  var video = $('cam-video'), pcanvas = $('cam-preview'), pctx = pcanvas.getContext('2d');
  var grab = document.createElement('canvas'), gctx = grab.getContext('2d', { willReadFrequently: true });
  function camMessage(t) { $('cam-msg').hidden = !t; $('cam-msg').textContent = t || ''; }
  function stopStream() {
    if (camera.stream) camera.stream.getTracks().forEach(function (t) { t.stop(); });
    camera.stream = null;
    video.srcObject = null;
  }
  function startStream() {
    stopStream();
    camMessage('Starting the camera…');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camMessage('No camera access in this web view.'); return; }
    var wh = $('cam-res').value.split('x').map(Number);
    var c = { width: { ideal: wh[0] }, height: { ideal: wh[1] } };
    if (camera.device) c.deviceId = { exact: camera.device }; else c.facingMode = { ideal: camera.facing };
    navigator.mediaDevices.getUserMedia({ video: c, audio: false }).then(function (s) {
      if (!camera.open) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      camera.stream = s;
      video.srcObject = s;
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* autoplay with muted video is allowed */ });
      var track = s.getVideoTracks()[0], set = track && track.getSettings ? track.getSettings() : {};
      video.classList.toggle('mirror', set.facingMode === 'user' || (!set.facingMode && camera.facing === 'user' && !camera.device));
      camMessage('');
      listCameras();
      video.onloadedmetadata = function () { $('cam-info').textContent = video.videoWidth + ' × ' + video.videoHeight; previewLoop(); };
    }).catch(function (e) {
      var name = e && e.name;
      camMessage(name === 'NotAllowedError' ? 'BloodFlow was not allowed to use the camera. Allow it in your system settings and try again.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera was found.' : 'The camera could not start: ' + (e && e.message || e));
    });
  }
  function listCameras() {
    if (!navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      var cams = list.filter(function (d) { return d.kind === 'videoinput'; }), sel = $('cam-dev');
      sel.innerHTML = '<option value="">Default</option>' + cams.map(function (d, i) {
        return '<option value="' + d.deviceId.replace(/"/g, '&quot;') + '">' + (d.label || 'Camera ' + (i + 1)).replace(/</g, '&lt;') + '</option>';
      }).join('');
      sel.value = camera.device;
      sel.parentNode.hidden = cams.length < 2;
      $('cam-flip').hidden = cams.length < 2;
    });
  }
  function look() { return LOOKS[$('cam-look').value] || LOOKS.balanced; }
  // live preview of the vector look at low resolution
  function previewLoop() {
    if (!camera.open || !$('cam-live').checked || camera.pbusy || !camera.stream) { if (!$('cam-live').checked) pctx.clearRect(0, 0, pcanvas.width, pcanvas.height); return; }
    if (!video.videoWidth) { setTimeout(previewLoop, 150); return; }
    var w = 320, h = Math.max(1, Math.round(video.videoHeight / video.videoWidth * w));
    grab.width = w; grab.height = h;
    gctx.drawImage(video, 0, 0, w, h);
    var img = gctx.getImageData(0, 0, w, h), L = look();
    camera.pworker = camera.pworker || new Worker('js/convert-core.js');
    camera.pbusy = true;
    var id = ++camera.pid;
    camera.pworker.onmessage = function (e) {
      var m = e.data;
      if (m.id !== id || m.progress !== undefined) return;
      camera.pbusy = false;
      if (m.result) drawPreview(m.result);
      if (camera.open) setTimeout(previewLoop, 40);
    };
    var area = Math.max(0, Math.round(L.specks * (w / video.videoWidth) * (w / video.videoWidth)));
    camera.pworker.postMessage({ id: id, width: w, height: h, data: img.data, opts: { mode: 'linked', colors: L.colors || 128, smooth: L.smooth, minArea: area, check: false } }, [img.data.buffer]);
  }
  function drawPreview(res) {
    var r = pcanvas.getBoundingClientRect(), d = dpr();
    pcanvas.width = Math.round(r.width * d); pcanvas.height = Math.round(r.height * d);
    var s = Math.min(pcanvas.width / res.width, pcanvas.height / res.height);
    var ox = (pcanvas.width - res.width * s) / 2, oy = (pcanvas.height - res.height * s) / 2;
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, pcanvas.width, pcanvas.height);
    if (video.classList.contains('mirror')) pctx.setTransform(-s, 0, 0, s, pcanvas.width - ox, oy); else pctx.setTransform(s, 0, 0, s, ox, oy);
    for (var sh = 0; sh < res.colors.length; sh++) {
      var p = new Path2D(), pts = res.pts;
      for (var l = res.shapeLoops[sh]; l < res.shapeLoops[sh + 1]; l++) {
        var a = res.loopPts[l] * 2, b = res.loopPts[l + 1] * 2;
        p.moveTo(pts[a], pts[a + 1]);
        for (var i = a + 2; i < b; i += 2) p.lineTo(pts[i], pts[i + 1]);
        p.closePath();
      }
      pctx.fillStyle = BGSI.css(BGSI.packedHex(res.colors[sh]));
      pctx.fill(p);
      pctx.strokeStyle = pctx.fillStyle; pctx.lineWidth = 0.6; pctx.stroke(p);
    }
  }
  function openCamera() {
    camera.open = true;
    $('cam').hidden = false;
    startStream();
  }
  function closeCamera() {
    camera.open = false;
    $('cam').hidden = true;
    stopStream();
    pctx.clearRect(0, 0, pcanvas.width, pcanvas.height);
  }
  $('camera').onclick = openCamera;
  $('cam-close').onclick = closeCamera;
  $('cam-dev').onchange = function () { camera.device = this.value; startStream(); };
  $('cam-flip').onclick = function () { camera.device = ''; camera.facing = camera.facing === 'user' ? 'environment' : 'user'; startStream(); };
  $('cam-res').onchange = startStream;
  $('cam-live').onchange = previewLoop;
  $('cam-look').onchange = function () { if (this.value === 'exact') BloodFlow.toast('Exact keeps every pixel of the photo: identical at 1:1, but large files that draw slowly when zoomed.'); };
  document.addEventListener('keydown', function (e) { if (camera.open && e.key === 'Escape') closeCamera(); });
  $('cam-shoot').onclick = function () {
    if (!camera.stream || !video.videoWidth) return;
    $('cam-shoot').disabled = true;
    countdown($('cam-count'), +$('cam-timer').value).then(function () {
      var w = video.videoWidth, h = video.videoHeight, c = document.createElement('canvas');
      c.width = w; c.height = h;
      var x = c.getContext('2d');
      x.drawImage(video, 0, 0, w, h);
      var img = x.getImageData(0, 0, w, h);
      $('cam-flash').classList.add('on');
      setTimeout(function () { $('cam-flash').classList.remove('on'); }, 60);
      $('cam-shoot').disabled = false;
      var L = look();
      setOptions({ colors: L.colors, smooth: L.smooth, specks: L.specks, scale: 1 });
      source = { pixels: img, name: 'Photo ' + stamp(), kind: 'photo' };
      $('again').disabled = false;
      savedDoc = null;
      setTimeout(closeCamera, 250);
      return convert({ quiet: true });
    }).catch(function (e) { $('cam-shoot').disabled = false; toastError('Camera: ', e); });
  };

  // ---------------------------------------------------------------- drag and drop (desktop)
  document.addEventListener('dragover', function (e) { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', function () { document.body.classList.remove('drop'); });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    document.body.classList.remove('drop');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) f.arrayBuffer().then(function (ab) { savedDoc = null; openBytes(new Uint8Array(ab), f.name); });
  });

  // For automated tests: the document on screen and the view.
  window.__bloodgraphics = {
    doc: function () { return doc; },
    source: function () { return source; },
    actualPixels: actualPixels,
    view: function () { return { s: cam.s, x: cam.x, y: cam.y, dpr: dpr() }; }
  };
  screenCapabilities().then(function (c) { if (!c.screenshot) $('shot').title = c.note || 'Screenshots are not available on this device'; });
  BloodFlow.ready().then(function () { draw(); });
})();
