/*!
 * BleedingGallery viewer: pictures (zoom, pan, turn), BloodGraphics drawings and 2D models
 * (vectors, exact at 1:1, layers and shape keys), videos, music (waveform), 3D models
 * (orbit, animations, shape keys, convert), with slideshow, swipe and details.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var V = { index: -1, list: null, slideshow: 0 };
  var GA = function () { return root.Gallery; };
  var $ = function (id) { return document.getElementById(id); };
  var stage, cleanup = [];
  function items() { return V.list || GA().shown; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function fmtSize(n) { return n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' bytes'; }

  V.open = function (i, list) {
    V.list = list || null;
    $('viewer').hidden = false;
    document.body.classList.add('viewing');
    V.show(i);
  };
  V.close = function () {
    stopSlideshow();
    clear();
    $('viewer').hidden = true;
    document.body.classList.remove('viewing');
  };
  function clear() {
    cleanup.forEach(function (f) { try { f(); } catch (e) { /* already gone */ } });
    cleanup = [];
    stage.textContent = '';
    $('v-panel').textContent = '';
    $('v-panel').hidden = true;
  }
  V.next = function (d) {
    var n = items().length;
    if (!n) return;
    V.show((V.index + d + n) % n);
  };
  V.show = function (i) {
    var list = items(), it = list[i];
    if (!it) return;
    clear();
    tools('none');
    V.index = i;
    V.item = it;
    $('v-name').textContent = it.name;
    $('v-count').textContent = (i + 1) + ' / ' + list.length;
    $('v-edit').hidden = false;
    $('v-edit').title = 'Open in another module';
    var p;
    if (it.type === 'video') p = videoView(it);
    else if (it.type === 'audio') p = audioView(it);
    else if (it.type === 'model') p = modelView(it);
    else if (it.type === 'project') p = projectView(it);
    else if (it.ext === 'bgsi') p = drawingView(it);
    else if (it.ext === 'png') p = pngView(it);
    else p = imageView(it);
    Promise.resolve(p).catch(function (e) { message(e.message || String(e)); });
    checkDamage(it);
    info(it);
    // the next picture starts loading now
    var nx = list[(i + 1) % list.length];
    if (nx && nx.type === 'photo' && GA().webImage(nx.ext)) { var pre = new Image(); pre.src = nx.url; }
  };
  /** Which view buttons apply: 'zoom' (pictures, drawings), '3d' (fit only) or 'none'. */
  function tools(kind) { $('viewer').setAttribute('data-tools', kind); if (kind !== 'zoom') $('v-zoom').textContent = ''; }
  function message(text, sub) {
    stage.textContent = '';
    var m = el('div', 'v-msg');
    m.appendChild(el('p', '', text));
    if (sub) m.appendChild(el('p', 'muted small', sub));
    stage.appendChild(m);
  }

  // ------------------------------------------------------------------ zoomable pictures
  /** Pan and zoom an element (img or canvas) of natural size w x h inside the stage. */
  function zoomable(node, w, h, opts) {
    opts = opts || {};
    var wrap = el('div', 'zoomwrap'), cam = { s: 1, x: 0, y: 0, r: 0 };
    tools('zoom');
    wrap.appendChild(node);
    stage.appendChild(wrap);
    node.style.transformOrigin = '0 0';
    node.classList.add('zoomnode');
    var apply = function () {
      if (opts.onView) { opts.onView(cam); return; }
      node.style.width = w + 'px'; node.style.height = h + 'px';
      node.style.transform = 'translate(' + cam.x + 'px,' + cam.y + 'px) scale(' + cam.s + ')' + (cam.r ? ' rotate(' + cam.r + 'deg)' : '');
      node.style.imageRendering = cam.s * (root.devicePixelRatio || 1) >= 3 ? 'pixelated' : 'auto';
      $('v-zoom').textContent = Math.round(cam.s * (root.devicePixelRatio || 1) * 100) + '%';
    };
    var turned = function () { return cam.r % 180 !== 0; };
    var fit = function () {
      var r = wrap.getBoundingClientRect(), W = turned() ? h : w, H = turned() ? w : h;
      cam.s = Math.min(r.width / W, r.height / H, opts.upscale ? 8 : 1);
      center();
    };
    var center = function () {
      var r = wrap.getBoundingClientRect(), W = (turned() ? h : w) * cam.s, H = (turned() ? w : h) * cam.s;
      cam.x = (r.width - W) / 2; cam.y = (r.height - H) / 2;
      if (cam.r === 90) cam.x += W; else if (cam.r === 180) { cam.x += W; cam.y += H; } else if (cam.r === 270) cam.y += H;
      apply();
    };
    var zoomAt = function (cx, cy, f) {
      var r = wrap.getBoundingClientRect(), x = cx - r.left, y = cy - r.top, ns = Math.max(0.02, Math.min(64, cam.s * f));
      var one = 1 / (root.devicePixelRatio || 1);
      if (Math.abs(ns / one - 1) < 0.04 && Math.abs(cam.s / one - 1) > 1e-6) ns = one;
      cam.x = x - (x - cam.x) * ns / cam.s; cam.y = y - (y - cam.y) * ns / cam.s; cam.s = ns;
      apply();
    };
    var actual = function () { var r = wrap.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, (1 / (root.devicePixelRatio || 1)) / cam.s); cam.x = Math.round(cam.x); cam.y = Math.round(cam.y); apply(); };
    wrap.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    var pts = new Map(), pinch = null, start = null;
    wrap.addEventListener('pointerdown', function (e) { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); start = { x: e.clientX, y: e.clientY, t: Date.now(), s: cam.s }; try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } });
    wrap.addEventListener('pointermove', function (e) {
      if (!pts.has(e.pointerId)) return;
      var p = pts.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size >= 2) {
        var a = Array.from(pts.values()), d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
        if (pinch) { cam.x += mx - pinch.x; cam.y += my - pinch.y; zoomAt(mx, my, d / pinch.d); }
        pinch = { d: d, x: mx, y: my };
        return;
      }
      cam.x += dx; cam.y += dy; apply();
    });
    var up = function (e) {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      // a quick sideways swipe at the fitted size goes to the next picture
      if (start && !pts.size && e.type === 'pointerup') {
        var dx = e.clientX - start.x, dt = Date.now() - start.t;
        var r = wrap.getBoundingClientRect(), fitted = Math.min(r.width / w, r.height / h, 1);
        if (Math.abs(dx) > 60 && dt < 600 && start.s <= fitted * 1.05) { V.next(dx < 0 ? 1 : -1); return; }
      }
    };
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
    wrap.addEventListener('dblclick', function (e) { var one = 1 / (root.devicePixelRatio || 1); if (Math.abs(cam.s - one) < 1e-6) fit(); else { zoomAt(e.clientX, e.clientY, one / cam.s); } });
    var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () { fit(); }) : null;
    if (ro) { ro.observe(wrap); cleanup.push(function () { ro.disconnect(); }); }
    V.zoom = { fit: fit, actual: actual, by: function (f) { var r = wrap.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); }, turn: function () { cam.r = (cam.r + 90) % 360; fit(); } };
    cleanup.push(function () { V.zoom = null; });
    fit();
    return { fit: fit, cam: cam };
  }
  function imageView(it) {
    var img = new Image();
    img.decoding = 'async';
    return new Promise(function (resolve) {
      img.onload = function () { it.width = img.naturalWidth || it.width; it.height = img.naturalHeight || it.height; zoomable(img, img.naturalWidth || 800, img.naturalHeight || 600); info(it); resolve(); };
      img.onerror = function () {
        // formats the web view cannot show: own decoders, then the system's
        // web formats were tried above: straight to the own decoders and the system's
        root.Thumbs.picture(Object.assign({}, it, { ext: root.Gallery.webImage(it.ext) ? 'x-' + it.ext : it.ext })).then(function (p) {
          var c = document.createElement('canvas');
          c.width = p.w; c.height = p.h;
          c.getContext('2d').drawImage(p.source, 0, 0);
          it.width = p.w; it.height = p.h;
          zoomable(c, p.w, p.h);
          info(it);
          resolve();
        }).catch(function (e) {
          message('This picture cannot be shown here.', /update/.test(e.message) ? 'Update BloodFlow to 1.2.1 or newer so the system can open this format.' : 'Its format (.' + it.ext + ') is not supported on this device.');
          resolve();
        });
      };
      img.src = it.url;
    });
  }

  // ------------------------------------------------------------------ drawings and 2D models
  function vectorView(doc, opts) {
    opts = opts || {};
    var c = document.createElement('canvas'), ctx = c.getContext('2d'), W = doc.canvas.width, H = doc.canvas.height, channels = {};
    // one drawing per frame at most; big converted pictures sharpen as their tiles are made
    var queued = false, gone = false;
    var redraw = function () {
      if (queued || gone || !camRef) return;
      queued = true;
      (root.requestAnimationFrame || setTimeout)(function () { queued = false; if (!gone && camRef) paint(camRef); });
    };
    cleanup.push(function () { gone = true; if (root.BGSI.forget) root.BGSI.forget(doc); });
    var paint = function (cam) {
      var r = c.parentNode.getBoundingClientRect(), d = root.devicePixelRatio || 1;
      c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
      if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      var s = d * cam.s, tx = d * cam.x, ty = d * cam.y;
      if (Math.abs(s - 1) < 1e-6) { s = 1; tx = Math.round(tx); ty = Math.round(ty); }
      ctx.setTransform(s, 0, 0, s, tx, ty);
      if (!doc.canvas.background) { ctx.fillStyle = '#ffffff10'; ctx.fillRect(0, 0, W, H); }
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      root.BGSI.render(ctx, doc, { scale: s, channels: channels, onRefine: redraw });
      ctx.restore();
      $('v-zoom').textContent = Math.round(cam.s * d * 100) + '%';
    };
    var draw = function (cam) { camRef = cam; redraw(); };
    var camRef = null;
    var z = zoomable(c, W, H, { upscale: true, onView: function (cam) { camRef = cam; draw(cam); } });
    void z;
    // layers and shape keys
    var panel = $('v-panel'), layers = [];
    (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); if (l.type === 'vector') layers.push(l); }); })(doc.layers);
    if (layers.length > 1) {
      panel.appendChild(el('h4', '', 'Layers'));
      layers.slice().reverse().forEach(function (l) {
        var lab = el('label', 'check'), cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = l.visible !== false;
        cb.onchange = function () { l.visible = cb.checked; root.BGSI.touch(doc); if (camRef) draw(camRef); };
        lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + l.name));
        panel.appendChild(lab);
      });
    }
    var chans = doc.channels || [];
    if (chans.length) {
      panel.appendChild(el('h4', '', opts.model ? 'Expressions (shape keys)' : 'Shape keys'));
      chans.forEach(function (ch) {
        var row = el('label', 'slider'), r = document.createElement('input');
        r.type = 'range'; r.min = ch.min === undefined ? 0 : ch.min; r.max = ch.max === undefined ? 1 : ch.max; r.step = 0.01; r.value = ch.value || 0;
        r.oninput = function () { channels[ch.name] = +r.value; if (camRef) draw(camRef); };
        row.appendChild(el('span', '', ch.name)); row.appendChild(r);
        panel.appendChild(row);
      });
    }
    panel.hidden = !panel.childNodes.length;
  }
  function drawingView(it, bytes) {
    var b = bytes ? Promise.resolve(bytes) : fetch(it.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { return new Uint8Array(ab); });
    message('Opening…');
    return b.then(function (u8) {
      // unpacked in a worker: big converted pictures do not stop the gallery
      return root.BGSI.loadAsync ? root.BGSI.loadAsync(u8) : root.BGSI.load(u8);
    }).then(function (o) {
      if (V.item !== it) return;
      stage.textContent = '';
      it.width = o.doc.canvas.width; it.height = o.doc.canvas.height;
      info(it);
      vectorView(o.doc);
    });
  }
  /** A PNG can be a BloodFlow document whose name lost its .bgsi (shared, renamed …). */
  function pngView(it) {
    return fetch(it.url, { headers: { Range: 'bytes=0-262143' } }).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      var s = BFDoc.sniff(new Uint8Array(ab));
      if (V.item !== it) return;
      if (s.kind === 'bfdoc' && s.format === 'bgsi') { it.realExt = 'bgsi'; return drawingView(it); }
      if (s.kind === 'bfdoc' && s.format === 'bgmm') { it.realExt = 'bgmm'; return modelView(Object.assign({}, it, { ext: 'bgmm' })); }
      if (s.kind === 'bfdoc' && s.format === 'bmproj') { it.realExt = 'bmproj'; return projectView(it); }
      return imageView(it);
    }, function () { return imageView(it); });
  }
  /** A BloodMedia project: its picture, what is in it, and the way to BloodMedia. */
  function projectView(it) {
    return imageView(it).then(function () {
      if (V.item !== it) return;
      var panel = $('v-panel');
      panel.appendChild(el('h4', '', 'Video project'));
      panel.appendChild(el('p', 'muted small', 'A BloodMedia project (.bmproj): its clips, sound and animation. Open it in BloodMedia to play, edit or export it.'));
      var go = el('button', 'bf-btn primary', 'Open in BloodMedia');
      go.onclick = function () { V.openIn('bloodmedia'); };
      panel.appendChild(go);
      panel.hidden = false;
    });
  }

  // ------------------------------------------------------------------ damaged files
  /**
   * BloodFlow 1.2.1 and older saved files on Android as a text list of numbers. Such files
   * are shown (the readers undo it) and can be put right with one tap.
   */
  function checkDamage(it) {
    if (it.damaged === false) return;
    fetch(it.url, { headers: { Range: 'bytes=0-1' } }).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      var b = new Uint8Array(ab);
      it.damaged = b.length >= 2 && b[0] === 0x5b && b[1] >= 48 && b[1] <= 57;
      if (it.damaged && V.item === it) repairNote(it);
    }).catch(function () { /* left as it is */ });
  }
  function repairNote(it) {
    var bar = el('div', 'v-note');
    bar.appendChild(el('span', '', 'This file was damaged by an older BloodFlow on Android. It can be repaired.'));
    var b = el('button', 'bf-btn primary', 'Repair the file');
    b.onclick = function () {
      b.disabled = true;
      V.repair(it).then(function (d) {
        if (!d) { b.disabled = false; return; }
        bar.remove();
        GA().toast('Repaired ' + d.name);
        if (V.item === it) V.show(V.index);
      }).catch(function (e) { b.disabled = false; GA().toast('Could not repair: ' + (e.message || e), true); });
    };
    bar.appendChild(b);
    stage.appendChild(bar);
  }
  /** Write the real bytes back (or save a repaired copy when the file cannot be changed). */
  V.repair = function (it) {
    return fetch(it.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      var bytes = BFDoc.unlist(new Uint8Array(ab));
      if (!bytes) throw new Error('the file is not what an older BloodFlow made of it');
      return docOf(it).then(function (d) {
        if (d && d.writable) return BloodFlow.files.saveTo(d, bytes);
        return BloodFlow.files.saveAs(bytes, { name: it.name, types: [{ name: 'Repaired file', extensions: [it.ext] }] });
      }).then(function (d) {
        if (d) { it.damaged = false; it.thumb = null; it.thumbFailed = false; it.size = bytes.length; }
        return d;
      });
    });
  };

  // ------------------------------------------------------------------ video and music
  function videoView(it) {
    var v = document.createElement('video');
    v.controls = true; v.autoplay = true; v.playsInline = true; v.className = 'v-media';
    var failed = function () { message('This video cannot be played on this device.', 'Its format (.' + it.ext + ') or the codec inside it is not supported by this system\'s video player.'); };
    v.onerror = function () {
      v.onerror = failed;
      GA().mediaFallback(it).then(function (u) { if (V.item === it) { v.src = u; v.play().catch(function () { /* paused */ }); } }, failed);
    };
    v.src = GA().mediaUrl(it);
    v.onloadedmetadata = function () { it.duration = v.duration; it.width = v.videoWidth; it.height = v.videoHeight; info(it); };
    stage.appendChild(v);
    cleanup.push(function () { v.pause(); v.removeAttribute('src'); v.load(); });
    var panel = $('v-panel');
    var speed = document.createElement('select');
    [0.25, 0.5, 1, 1.5, 2].forEach(function (s) { var o = document.createElement('option'); o.value = s; o.textContent = s + '×'; if (s === 1) o.selected = true; speed.appendChild(o); });
    speed.onchange = function () { v.playbackRate = +speed.value; };
    var loop = el('label', 'check'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.onchange = function () { v.loop = cb.checked; };
    loop.appendChild(cb); loop.appendChild(document.createTextNode(' Repeat'));
    panel.appendChild(el('h4', '', 'Video'));
    var row = el('label', 'row'); row.appendChild(el('span', '', 'Speed ')); row.appendChild(speed); panel.appendChild(row);
    panel.appendChild(loop);
    var frame = el('button', 'bf-btn', 'Save this frame');
    frame.onclick = function () {
      var c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
      c.toBlob(function (b) { BloodFlow.files.saveAs(b, { name: it.name.replace(/\.[^.]+$/, '') + ' ' + Math.floor(v.currentTime) + 's.png', types: [{ name: 'PNG picture', extensions: ['png'] }] }).then(function (d) { if (d) GA().toast('Saved ' + d.name); }); }, 'image/png');
    };
    panel.appendChild(frame);
    panel.hidden = false;
  }
  function audioView(it) {
    var box = el('div', 'v-audio');
    box.innerHTML = '<svg class="ic big"><use href="#i-music"/></svg>';
    box.appendChild(el('h3', '', it.name.replace(/\.[^.]+$/, '')));
    var wave = document.createElement('canvas');
    wave.className = 'wave';
    box.appendChild(wave);
    var a = document.createElement('audio');
    a.controls = true; a.autoplay = true;
    a.onloadedmetadata = function () { it.duration = a.duration; info(it); };
    var failed = function () { box.appendChild(el('p', 'muted', 'This sound cannot be played on this device (.' + it.ext + ').')); };
    a.onerror = function () {
      a.onerror = failed;
      GA().mediaFallback(it).then(function (u) { if (V.item === it) { a.src = u; a.play().catch(function () { /* paused */ }); } }, failed);
    };
    a.src = GA().mediaUrl(it);
    box.appendChild(a);
    stage.appendChild(box);
    cleanup.push(function () { a.pause(); a.removeAttribute('src'); a.load(); });
    // waveform, with where the playback is
    var peaks = null;
    var paint = function () {
      var r = wave.getBoundingClientRect(), d = root.devicePixelRatio || 1;
      wave.width = Math.round(r.width * d); wave.height = Math.round(r.height * d);
      var x = wave.getContext('2d'), n = peaks ? peaks.length : 0, mid = wave.height / 2;
      x.clearRect(0, 0, wave.width, wave.height);
      if (!n) return;
      var played = a.duration ? a.currentTime / a.duration : 0, acc = getComputedStyle(document.documentElement).getPropertyValue('--bf-accent') || '#e5484d';
      for (var i = 0; i < n; i++) {
        var px = i / n * wave.width, h = Math.max(1, peaks[i] * mid * 0.95);
        x.fillStyle = i / n < played ? acc : '#8888';
        x.fillRect(px, mid - h, Math.max(1, wave.width / n - 1), h * 2);
      }
    };
    a.ontimeupdate = paint;
    wave.onclick = function (e) { var r = wave.getBoundingClientRect(); if (a.duration) a.currentTime = (e.clientX - r.left) / r.width * a.duration; };
    if (it.size < 80e6 && (root.AudioContext || root.webkitAudioContext)) {
      fetch(it.url).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
        var ac = new (root.AudioContext || root.webkitAudioContext)();
        return ac.decodeAudioData(buf).then(function (ab) { ac.close(); return ab; });
      }).then(function (ab) {
        var ch = ab.getChannelData(0), n = 400, step = Math.floor(ch.length / n) || 1;
        peaks = new Float32Array(n);
        var top = 0;
        for (var i = 0; i < n; i++) { var m = 0; for (var k = i * step; k < (i + 1) * step && k < ch.length; k += 8) m = Math.max(m, Math.abs(ch[k])); peaks[i] = m; top = Math.max(top, m); }
        for (var j = 0; j < n && top > 0; j++) peaks[j] /= top; // quiet recordings fill the height too
        paint();
      }).catch(function () { /* no waveform */ });
    }
  }

  // ------------------------------------------------------------------ 3D
  function modelView(it) {
    var box = el('div', 'v-3d');
    stage.appendChild(box);
    message('Loading the model…');
    stage.appendChild(box);
    return root.Model3D.load(it.ext, it.url).then(function (res) {
      var m = stage.querySelector('.v-msg'); if (m) m.remove();
      var view = new root.Model3D.Viewer(box, { grid: true });
      cleanup.push(function () { view.dispose(); V.zoom = null; });
      view.show(res);
      tools('3d');
      V.zoom = { fit: function () { view.fit(); } };
      it.info = res.info;
      info(it);
      panel3d(it, view, res);
    }, function (e) {
      if (e.model2d) { stage.textContent = ''; vectorView(e.model2d.doc2d, { model: true }); return; }
      throw e;
    });
  }
  function panel3d(it, view, res) {
    var panel = $('v-panel');
    panel.appendChild(el('h4', '', '3D model'));
    var inf = res.info;
    panel.appendChild(el('p', 'muted small', inf.format + ' · ' + inf.meshes + ' meshes · ' + inf.triangles.toLocaleString() + ' triangles · ' + inf.vertices.toLocaleString() + ' points' + (inf.bones ? ' · ' + inf.bones + ' bones' : '') + (inf.blender ? ' · Blender ' + (inf.blender / 100).toFixed(2) : '')));
    var chk = function (label, on, fn) { var l = el('label', 'check'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = on; c.onchange = function () { fn(c.checked); }; l.appendChild(c); l.appendChild(document.createTextNode(' ' + label)); panel.appendChild(l); };
    chk('Floor grid', true, function (v) { view.grid.visible = v; });
    chk('Wireframe', false, function (v) { view.setWireframe(v); });
    chk('Turn slowly', false, function (v) { view.controls.autoRotate = v; });
    if (view.clips && view.clips.length) {
      panel.appendChild(el('h4', '', 'Animations'));
      var s = document.createElement('select');
      view.clips.forEach(function (c, i) { var o = document.createElement('option'); o.value = i; o.textContent = c.name || 'Animation ' + (i + 1); s.appendChild(o); });
      var none = document.createElement('option'); none.value = -1; none.textContent = 'Stopped'; s.appendChild(none);
      s.onchange = function () { view.play(+s.value); };
      panel.appendChild(s);
    }
    var morphs = view.morphs();
    if (morphs.length) {
      panel.appendChild(el('h4', '', 'Shape keys'));
      morphs.slice(0, 80).forEach(function (m) {
        var row = el('label', 'slider'), r = document.createElement('input');
        r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.01; r.value = m.mesh.morphTargetInfluences[m.index] || 0;
        r.oninput = function () { m.mesh.morphTargetInfluences[m.index] = +r.value; };
        row.appendChild(el('span', '', m.name)); row.appendChild(r);
        panel.appendChild(row);
      });
    }
    panel.appendChild(el('h4', '', 'Save as'));
    var fmt = document.createElement('select');
    root.Model3D.EXPORTS.forEach(function (f) { var o = document.createElement('option'); o.value = f[0]; o.textContent = f[1]; fmt.appendChild(o); });
    var go = el('button', 'bf-btn', 'Convert');
    go.onclick = function () {
      go.disabled = true;
      root.Model3D.exportAs(res.object, fmt.value, res.animations).then(function (out) {
        return BloodFlow.files.saveAs(out.data, { name: it.name.replace(/\.[^.]+$/, '') + '.' + out.ext, types: [{ name: out.name, extensions: [out.ext] }] });
      }).then(function (d) { if (d) GA().toast('Saved ' + d.name); }).catch(function (e) { GA().toast('Could not convert: ' + (e.message || e), true); }).then(function () { go.disabled = false; });
    };
    var row = el('div', 'row'); row.appendChild(fmt); row.appendChild(go); panel.appendChild(row);
    panel.hidden = false;
  }

  // ------------------------------------------------------------------ details
  function info(it) {
    var box = $('v-info');
    box.textContent = '';
    var add = function (k, v) { if (v === undefined || v === null || v === '') return; var r = el('div', 'irow'); r.appendChild(el('span', 'k', k)); r.appendChild(el('span', 'v', String(v))); box.appendChild(r); };
    add('Name', it.name);
    add('Where', it.src ? it.src.name + (it.path && it.path.indexOf('/') > 0 ? ' / ' + it.path.slice(0, it.path.lastIndexOf('/')) : '') : '');
    add('Type', ({ photo: 'Picture', video: 'Video', audio: 'Music or sound', model: '3D model', drawing: 'Drawing' })[it.type] + ' (.' + it.ext + ')');
    if (it.size) add('Size', fmtSize(it.size));
    if (it.time) add('Date', new Date(it.time).toLocaleString());
    if (it.width) add('Pixels', it.width + ' × ' + it.height + (it.width * it.height > 1e6 ? ' (' + (it.width * it.height / 1e6).toFixed(1) + ' MP)' : ''));
    if (it.duration && isFinite(it.duration)) add('Length', GA().duration(it.duration));
    if (it.info) add('Model', it.info.meshes + ' meshes, ' + it.info.triangles.toLocaleString() + ' triangles');
    if (it.exif) Object.keys(it.exif).forEach(function (k) { add(k, it.exif[k]); });
    else if ((it.ext === 'jpg' || it.ext === 'jpeg' || it.ext === 'jfif') && !it.exifTried) {
      it.exifTried = true;
      fetch(it.url, { headers: { Range: 'bytes=0-131071' } }).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { it.exif = root.Exif.read(new Uint8Array(ab)); if (V.item === it) info(it); }).catch(function () { /* none */ });
    }
  }

  // ------------------------------------------------------------------ slideshow and keys
  function stopSlideshow() { clearInterval(V.slideshow); V.slideshow = 0; $('v-play').classList.remove('on'); }
  V.toggleSlideshow = function () {
    if (V.slideshow) { stopSlideshow(); return; }
    var secs = (GA().settings && GA().settings.slideshow) || 4;
    $('v-play').classList.add('on');
    V.slideshow = setInterval(function () {
      var list = items(), n = list.length, j = V.index;
      for (var k = 0; k < n; k++) { j = (j + 1) % n; if (list[j].type === 'photo' || list[j].type === 'drawing') break; }
      V.show(j);
    }, secs * 1000);
  };
  /** The file as a document other modules can be given. */
  function docOf(it) {
    if (it.doc) return Promise.resolve(it.doc);
    if (it.path && BloodFlow.files.folder && BloodFlow.files.folder.open) return BloodFlow.files.folder.open(it.src.doc, it.path).then(function (d) { it.doc = d; return d; });
    return Promise.reject(new Error('Update BloodFlow to 1.2.1 or newer to hand files from folders to other modules'));
  }
  V.openIn = function (module) {
    return docOf(V.item).then(function (d) { return BloodFlow.files.openWith(d, { module: module, role: 'editor' }); }).catch(function (e) { GA().toast(e.message || String(e), true); });
  };
  /** "Open in …": the other installed modules that handle the file. */
  V.edit = function () {
    var it = V.item, btn = $('v-edit');
    var old = document.querySelector('.menu-pop');
    if (old) { old.remove(); return; }
    docOf(it).then(function (d) {
      return Promise.resolve(BloodFlow.files.handlers ? BloodFlow.files.handlers(d) : []).catch(function () { return []; });
    }).then(function (list) {
      var self = (BloodFlow.module && BloodFlow.module.id) || 'bleedinggallery';
      list = (list || []).filter(function (h) { return h.id !== self; });
      if (V.item !== it) return;
      var pop = el('div', 'menu-pop');
      pop.setAttribute('role', 'menu');
      if (!list.length) pop.appendChild(el('div', 'muted', 'No other installed module opens .' + (it.realExt || it.ext) + ' files. More modules are in the Library.'));
      list.forEach(function (h) {
        var b = el('button', '', (h.role === 'viewer' ? 'Show in ' : 'Open in ') + h.name);
        b.setAttribute('role', 'menuitem');
        b.onclick = function () { pop.remove(); V.openIn(h.id); };
        pop.appendChild(b);
      });
      var r = btn.getBoundingClientRect();
      document.body.appendChild(pop);
      pop.style.top = Math.round(r.bottom + 6) + 'px';
      pop.style.left = Math.round(Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth))) + 'px';
      var first = pop.querySelector('button'); if (first) first.focus();
      setTimeout(function () {
        var close = function (e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close, true); } };
        document.addEventListener('pointerdown', close, true);
      }, 0);
    }).catch(function (e) { GA().toast(e.message || String(e), true); });
  };
  V.init = function () {
    stage = $('v-stage');
    $('v-close').onclick = V.close;
    $('v-prev').onclick = function () { V.next(-1); };
    $('v-next').onclick = function () { V.next(1); };
    $('v-info-btn').onclick = function () { $('v-info').hidden = !$('v-info').hidden; };
    $('v-play').onclick = V.toggleSlideshow;
    $('v-turn').onclick = function () { if (V.zoom && V.zoom.turn) V.zoom.turn(); };
    $('v-fit').onclick = function () { if (V.zoom) V.zoom.fit(); };
    $('v-one').onclick = function () { if (V.zoom && V.zoom.actual) V.zoom.actual(); };
    $('v-edit').onclick = V.edit;
    document.addEventListener('keydown', function (e) {
      if ($('viewer').hidden || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      var k = e.key;
      if (k === 'Escape') { var m = document.querySelector('.menu-pop'); if (m) m.remove(); else V.close(); }
      else if (k === 'ArrowRight' || k === 'PageDown') V.next(1);
      else if (k === 'ArrowLeft' || k === 'PageUp') V.next(-1);
      else if (k === 'Home') V.show(0);
      else if (k === 'End') V.show(items().length - 1);
      else if (k === 'i') $('v-info').hidden = !$('v-info').hidden;
      else if (k === 'r' && V.zoom && V.zoom.turn) V.zoom.turn();
      else if (k === '0' && V.zoom) V.zoom.fit();
      else if (k === '1' && V.zoom && V.zoom.actual) V.zoom.actual();
      else if ((k === '+' || k === '=') && V.zoom && V.zoom.by) V.zoom.by(1.25);
      else if (k === '-' && V.zoom && V.zoom.by) V.zoom.by(0.8);
      else if (k === ' ' && (V.item.type === 'photo' || V.item.type === 'drawing')) { e.preventDefault(); V.toggleSlideshow(); }
      else return;
      e.preventDefault();
    });
  };
  root.Viewer = V;
})(typeof self !== 'undefined' ? self : this);
