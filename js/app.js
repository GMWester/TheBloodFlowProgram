// BloodGraphics preview: convert pictures to vector shapes, open and save .bgsi documents.
// Licensed GPL-2.0-only.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var view = $('view'), ctx = view.getContext('2d');
  var doc = null, docName = 'Picture', source = null, savedDoc = null;
  var cam = { x: 0, y: 0, s: 1 };
  var worker = null, jobId = 0;

  function status(t) { $('status').textContent = t; }
  function busy(on, text, f) {
    $('busy').hidden = !on;
    if (text) $('busy-text').textContent = text;
    $('busy-bar').style.width = Math.round((f || 0) * 100) + '%';
  }
  function setDoc(d, name) {
    doc = d;
    docName = name || docName;
    $('empty').hidden = !!doc;
    $('save').disabled = $('svg').disabled = !doc;
    fit();
  }

  // ---------------------------------------------------------------- view
  function fit() {
    if (!doc) return draw();
    var r = view.getBoundingClientRect();
    var s = Math.min(r.width / doc.canvas.width, r.height / doc.canvas.height) * 0.92;
    cam.s = s > 0 ? s : 1;
    cam.x = (r.width - doc.canvas.width * cam.s) / 2;
    cam.y = (r.height - doc.canvas.height * cam.s) / 2;
    draw();
  }
  var pending = false;
  function draw() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      var dpr = window.devicePixelRatio || 1, r = view.getBoundingClientRect();
      if (view.width !== Math.round(r.width * dpr) || view.height !== Math.round(r.height * dpr)) {
        view.width = Math.round(r.width * dpr); view.height = Math.round(r.height * dpr);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, view.width, view.height);
      if (!doc) return;
      ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, doc.canvas.width, doc.canvas.height); ctx.clip();
      BGSI.render(ctx, doc, { scale: cam.s * dpr });
      ctx.restore();
    });
  }
  window.addEventListener('resize', fit);
  // pan with a finger/mouse, zoom with the wheel or two fingers
  var pointers = new Map(), last = null;
  view.addEventListener('pointerdown', function (e) { pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { view.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } });
  view.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    var p = pointers.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { cam.x += dx; cam.y += dy; draw(); return; }
    var pts = Array.from(pointers.values()), d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (last) zoomAt((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2, d / last);
    last = d;
  });
  ['pointerup', 'pointercancel'].forEach(function (t) { view.addEventListener(t, function (e) { pointers.delete(e.pointerId); last = null; }); });
  view.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  function zoomAt(cx, cy, f) {
    var r = view.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    var ns = Math.max(0.01, Math.min(400, cam.s * f));
    cam.x = x - (x - cam.x) * ns / cam.s; cam.y = y - (y - cam.y) * ns / cam.s; cam.s = ns;
    draw();
  }

  // ---------------------------------------------------------------- converting
  function pixelsFromBlob(blob) {
    return createImageBitmap(blob).then(function (bmp) {
      var c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      var x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, c.width, c.height);
    });
  }
  function convert() {
    if (!source) return;
    var img = source.pixels, opts = { mode: $('mode').value, colors: +$('colors').value, smooth: +$('smooth').value };
    var many = BGConvert_count(img);
    if (!opts.colors && many > 60000 && !confirm('This picture has ' + many + ' colours. Converting every colour exactly makes a very large drawing. Continue? (Choose fewer colours above for photos.)')) return;
    var id = ++jobId;
    busy(true, 'Converting', 0);
    worker = worker || new Worker('js/convert-core.js');
    var data = new Uint8ClampedArray(img.data);
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.id !== id) return;
      if (m.progress !== undefined) return busy(true, 'Converting', m.progress);
      busy(false);
      if (m.error) { BloodFlow.toast('Conversion failed: ' + m.error, { kind: 'error' }); return; }
      var res = m.result, scale = +$('scale').value;
      var d = BGSI.newDoc({ widthPx: res.width * scale, heightPx: res.height * scale, background: null, title: source.name });
      var layer = d.layers[0];
      layer.name = 'Converted picture';
      res.shapes.forEach(function (s) {
        var subs = s.loops.map(function (l) {
          var nodes = [];
          for (var i = 0; i < l.length; i += 2) nodes.push(BGeom.node(l[i] * scale, l[i + 1] * scale));
          return { closed: true, nodes: nodes };
        });
        layer.items.push({ id: BGSI.nextId(d), type: 'path', visible: true, subs: subs, seam: true, style: { fill: s.color, stroke: null, width: 0, opacity: 1, blend: 'normal', rule: 'nonzero' } });
      });
      setDoc(d, source.name.replace(/\.[^.]+$/, ''));
      status(res.width + ' × ' + res.height + ' px picture → ' + res.stats.colors + ' colours, ' + res.shapes.length + ' shapes, ' + res.stats.points + ' points (' + res.stats.ms + ' ms)');
    };
    worker.postMessage({ id: id, width: img.width, height: img.height, data: data, opts: opts }, [data.buffer]);
  }
  function BGConvert_count(img) {
    var set = new Set(), d = img.data;
    for (var i = 0; i < d.length; i += 4) { if (d[i + 3]) set.add((d[i] << 24 | d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]) >>> 0); if (set.size > 60000) break; }
    return set.size;
  }
  function loadPicture(blob, name) {
    return pixelsFromBlob(blob).then(function (pixels) {
      source = { pixels: pixels, name: name || 'Picture' };
      $('again').disabled = false;
      convert();
    }).catch(function () { BloodFlow.toast('This picture could not be read here', { kind: 'error' }); });
  }

  // ---------------------------------------------------------------- documents
  function openBytes(bytes, name) {
    var kind = BFDoc.sniff(bytes);
    if (kind.kind === 'bfdoc') {
      try {
        var o = BGSI.load(bytes);
        setDoc(o.doc, (name || 'Picture').replace(/\.bgsi$/i, ''));
        savedDoc = null;
        status('Opened ' + name + (o.notes.length ? ' — ' + o.notes.join(' ') : ''));
      } catch (e) { BloodFlow.toast(e.message, { kind: 'error' }); }
      return;
    }
    if (kind.kind === 'svg') {
      try {
        var r = BGSI.fromSVG(new TextDecoder().decode(bytes), { title: name });
        setDoc(r.doc, (name || 'Drawing').replace(/\.svg$/i, ''));
        status('Imported ' + name + (r.warnings.length ? ' — ' + r.warnings.join(' ') : ''));
      } catch (e) { BloodFlow.toast(e.message, { kind: 'error' }); }
      return;
    }
    loadPicture(new Blob([bytes]), name);
  }
  function openDoc(d) {
    return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      if (/\.bgsi$/i.test(d.name)) savedDoc = d;
      openBytes(new Uint8Array(ab), d.name);
    });
  }
  BloodFlow.files.onOpen(function (docs) { if (docs && docs[0]) openDoc(docs[0]); });

  $('open-pic').onclick = function () {
    BloodFlow.files.pick({ accept: ['image/*'], title: 'Choose a picture to convert' }).then(function (list) { if (list && list[0]) openDoc(list[0]); }).catch(function (e) { BloodFlow.toast(e.message, { kind: 'error' }); });
  };
  $('open-doc').onclick = function () {
    BloodFlow.files.pick({ accept: ['.bgsi', '.svg'], title: 'Open a BloodGraphics document' }).then(function (list) { if (list && list[0]) openDoc(list[0]); }).catch(function (e) { BloodFlow.toast(e.message, { kind: 'error' }); });
  };
  $('again').onclick = convert;
  ['mode', 'colors', 'smooth', 'scale'].forEach(function (id) { $(id).onchange = function () { if (source) convert(); }; });
  $('save').onclick = function () {
    if (!doc) return;
    busy(true, 'Saving', 0.5);
    BGSI.save(doc, { module: 'BloodGraphics 0.9.0' }).then(function (bytes) {
      busy(false);
      var write = savedDoc && savedDoc.writable ? BloodFlow.files.saveTo(savedDoc, bytes)
        : BloodFlow.files.saveAs(bytes, { name: docName + '.bgsi', types: [{ name: 'BloodGraphics Scalable Image', extensions: ['bgsi'] }] });
      return write.then(function (d) {
        if (d) { savedDoc = d; status('Saved ' + d.name + ' (' + Math.round(bytes.length / 1024) + ' KB)'); BloodFlow.toast('Saved ' + d.name); }
      });
    }).catch(function (e) { busy(false); BloodFlow.toast('Could not save: ' + e.message, { kind: 'error' }); });
  };
  $('svg').onclick = function () {
    if (!doc) return;
    var text = BGSI.toSVG(doc);
    BloodFlow.files.saveAs(text, { name: docName + '.svg', types: [{ name: 'SVG picture', extensions: ['svg'] }] })
      .then(function (d) { if (d) BloodFlow.toast('Exported ' + d.name); })
      .catch(function (e) { BloodFlow.toast(e.message, { kind: 'error' }); });
  };
  // drag and drop (desktop)
  document.addEventListener('dragover', function (e) { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', function () { document.body.classList.remove('drop'); });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    document.body.classList.remove('drop');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) f.arrayBuffer().then(function (ab) { openBytes(new Uint8Array(ab), f.name); });
  });
  // For automated tests: the document on screen.
  window.__bloodgraphics = { doc: function () { return doc; } };
  BloodFlow.ready().then(function () { draw(); });
})();
