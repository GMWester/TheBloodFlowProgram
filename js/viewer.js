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
    if (V.wake) V.wake();
    document.body.classList.add('viewing');
    V.show(i);
  };
  V.close = function () {
    stopSlideshow();
    clear();
    $('viewer').hidden = true;
    document.body.classList.remove('viewing');
    V.panelOpen = null;
  };
  function clear() {
    cleanup.forEach(function (f) { try { f(); } catch (e) { /* already gone */ } });
    cleanup = [];
    stage.textContent = '';
    $('v-panel').textContent = '';
    $('v-panel').hidden = true;
    $('v-panel-btn').hidden = true;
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
  /**
   * Show the side panel when it has something. On phones it covers the picture, so there it waits
   * for the panel button (the choice is kept while the viewer stays open).
   */
  V.panelOpen = null;
  function showPanel() {
    var panel = $('v-panel'), has = panel.childNodes.length > 0;
    if (V.panelOpen === null) V.panelOpen = !(root.matchMedia && root.matchMedia('(max-width: 700px)').matches);
    $('v-panel-btn').hidden = !has;
    panel.hidden = !has || !V.panelOpen;
  }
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
    showPanel();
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
      showPanel();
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
  /**
   * A video: the system's player first; when it cannot play the file (or shows no picture),
   * BloodFlow's own player (js/videoplayer.js: FFmpeg with the web view's hardware decoders).
   * The options panel can switch between them.
   */
  var VIDEO_EXT_PICTURE = /^(mp4|m4v|mov|qt|mkv|webm|avi|wmv|asf|flv|f4v|ogv|mpg|mpeg|m2v|ts|m2ts|mts|3gp|3g2|vob|divx|mxf)$/;
  function videoView(it) {
    if (V.ownPlayer[it.id]) return ownVideoView(it, '');
    // Blood Media Multi Files: only BloodFlow's own player reads them
    if (it.ext === 'bmmf') return ownVideoView(it, '');
    var v = document.createElement('video');
    v.controls = true; v.autoplay = true; v.playsInline = true; v.className = 'v-media';
    var switched = false;
    var failed = function () {
      if (V.item !== it || switched) return;
      switched = true;
      ownVideoView(it, 'The system\'s player cannot play this video: BloodFlow plays it itself.');
    };
    v.onerror = function () {
      if (v.__reloading) return; // (read again for a volume above 100 %)
      v.onerror = function () { if (!v.__reloading) failed(); };
      GA().mediaFallback(it).then(function (u) { if (V.item === it) { v.src = u; v.play().catch(function () { /* paused */ }); } }, failed);
    };
    v.src = GA().mediaUrl(it);
    v.onloadedmetadata = function () {
      it.duration = v.duration; it.width = v.videoWidth; it.height = v.videoHeight; info(it);
      // sound but no picture (a codec the system lacks, such as HEVC): BloodFlow's own player
      if (!v.videoWidth && VIDEO_EXT_PICTURE.test(it.ext)) failed();
    };
    stage.appendChild(v);
    // playing without sound (AC-3, DTS … that the system lacks, or no sound at all): offer ours
    var hint = null, hintTimer = setTimeout(function check() {
      if (V.item !== it || switched) return;
      if (v.paused || v.currentTime < 1.5) { hintTimer = setTimeout(check, 700); return; }
      if (v.webkitAudioDecodedByteCount === 0 && !hint) {
        hint = el('div', 'v-note v-nosound');
        hint.appendChild(el('span', '', 'No sound?'));
        var go = el('button', 'bf-btn', 'Play with BloodFlow\'s own player'), x = el('button', 'iconbtn', '×');
        go.onclick = function () { switched = true; ownVideoView(it, ''); };
        x.onclick = function () { hint.remove(); };
        x.setAttribute('aria-label', 'Close');
        hint.appendChild(go); hint.appendChild(x);
        stage.appendChild(hint);
        setTimeout(function () { if (hint) hint.remove(); }, 12000);
      }
    }, 2200);
    cleanup.push(function () { clearTimeout(hintTimer); v.pause(); v.removeAttribute('src'); v.load(); });
    videoPanel(it, v, function () {
      var c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
      return c;
    }, false);
    systemTracks(it, v);
  }
  /** Where the picture of a <video> is in the stage (it keeps its shape inside the element). */
  function mediaRect(v) {
    var sr = stage.getBoundingClientRect(), vr = v.getBoundingClientRect(), vw = v.videoWidth, vh = v.videoHeight;
    var x = vr.left - sr.left, y = vr.top - sr.top, w = vr.width, h = vr.height;
    if (vw && vh && w && h) { var k = Math.min(w / vw, h / vh), cw = vw * k, ch = vh * k; return { x: x + (w - cw) / 2, y: y + (h - ch) / 2, w: cw, h: ch }; }
    return { x: x, y: y, w: w, h: h };
  }
  /**
   * The system's player: its tracks (read by FFmpeg beside it), subtitles over its picture
   * (taken out of the file a little ahead), another sound track through BloodFlow's own player
   * (or the web view's own choice of sound track where it has one).
   */
  function systemTracks(it, v) {
    if (!root.Tracks || !root.Subtitles) return;
    var reader = root.Tracks.reader({ url: abs(GA().mediaUrl(it)), size: it.size });
    var overlay = root.Subtitles.overlay(stage, { rect: function () { return mediaRect(v); } });
    var stopped = false, raf = 0, lastFollow = 0;
    var loop = function () {
      if (stopped) return;
      overlay.update(v.currentTime);
      var nowMs = performance.now();
      if (nowMs - lastFollow > 500) { lastFollow = nowMs; reader.follow(v.currentTime); }
      raf = requestAnimationFrame(loop);
    };
    v.addEventListener('seeking', function () { reader.seek(v.currentTime); });
    cleanup.push(function () { stopped = true; cancelAnimationFrame(raf); reader.destroy(); overlay.destroy(); });
    reader.ready.then(function (inf) {
      if (V.item !== it || stopped) return;
      var sounds = inf.streams.filter(function (x) { return x.kind === 'sound'; });
      var systemSound = function () {
        var at = v.audioTracks;
        if (at && at.length === sounds.length) { for (var k = 0; k < at.length; k++) if (at[k].enabled) return sounds[k].index; }
        var d = sounds.filter(function (x) { return x.isDefault; })[0] || sounds[0];
        return d ? d.index : -1;
      };
      tracksPanel(it, {
        info: inf, media: v, overlay: overlay, kind: 'video',
        sound: systemSound,
        setSound: function (i) {
          var at = v.audioTracks, k = sounds.findIndex(function (x) { return x.index === i; });
          if (at && at.length === sounds.length && k >= 0) { for (var j = 0; j < at.length; j++) at[j].enabled = j === k; return; }
          if (i === systemSound()) return;
          ownVideoView(it, 'The system\'s player plays one sound track: BloodFlow\'s own player plays the one chosen.', i, v.currentTime);
        },
        subtitles: reader.track, attachment: reader.attachment,
        onSubtitles: function () { reader.follow(v.currentTime); }
      });
      if (!inf.streams.some(function (x) { return x.kind === 'subtitles'; })) reader.destroy();
      raf = requestAnimationFrame(loop);
    }, function () { /* FFmpeg cannot read it: no tracks to choose */ });
  }
  // ------------------------------------------------------------------ tracks, subtitles, chapters
  var SUB_EXT = /\.(srt|ass|ssa|vtt|lrc)$/i;
  /** Subtitle files in the video's folder, those named like the video first. */
  function subtitlesNear(it) {
    var d = dirOf(it), s = stemOf(it.name), out = [];
    ((it.src && it.src.subtitles) || []).forEach(function (f) {
      var fd = f.path ? f.path.replace(/[^/]*$/, '') : '';
      if (fd !== d) return;
      var fs = stemOf(f.name).replace(/\.(forced|sdh|cc|hi|[a-z]{2,3}(-[a-z]{2,4})?)$/i, '');
      var rank = fs === s ? 0 : related(fs, s) || related(stemOf(f.name), s) ? 1 : 2;
      if (rank < 2) out.push({ name: f.name, rank: rank, read: function () { return fetch(f.url).then(function (r) { if (!r.ok && r.status !== 0) throw new Error('(' + r.status + ')'); return r.arrayBuffer(); }).then(decodeText); } });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.name.localeCompare(b.name); });
    return out;
  }
  /** Text in UTF-8 (with or without a BOM), UTF-16, or else Windows-1252 (old subtitle files). */
  function decodeText(buf) {
    var b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); }
  }
  var subsMemory = null;
  function subsKey(it) { return soundKey(it); }
  /** The tracks part of the options panel (js/tracks.js), with what was chosen for this video before. */
  function tracksPanel(it, ctl) {
    var box = $('v-tracks');
    if (!box || !root.Tracks) return;
    if (!subsMemory) subsMemory = Promise.resolve(BloodFlow.storage.get('subtitles', {})).then(function (m) { return m && typeof m === 'object' ? m : {}; }, function () { return {}; });
    subsMemory.then(function (m) {
      if (V.item !== it) return;
      var k = subsKey(it);
      ctl.memory = {
        get: function () { return m[k] || null; },
        set: function (rec) { delete m[k]; m[k] = rec; var keys = Object.keys(m); if (keys.length > 300) delete m[keys[0]]; BloodFlow.storage.set('subtitles', m); }
      };
      ctl.files = subtitlesNear(it);
      ctl.pickFile = function () {
        return BloodFlow.files.pick({ accept: ['.srt', '.ass', '.ssa', '.vtt', '.lrc'], multiple: false, title: (ctl.kind === 'audio' ? 'Words for ' : 'Subtitles for ') + it.name }).then(function (docs) {
          var d = docs && docs[0];
          if (!d) return null;
          return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (b) { return { name: d.name, text: decodeText(b) }; });
        });
      };
      box.textContent = '';
      root.Tracks.panel(box, ctl);
    });
  }
  V.ownPlayer = {}; // items playing with BloodFlow's own player (kept while the gallery is open)
  /** The video with BloodFlow's own player. */
  function ownVideoView(it, why, sound, at) {
    clear();
    V.ownPlayer[it.id] = true;
    var player = V.player = root.VideoPlayer.open(stage, { url: abs(GA().mediaUrl(it)), fetchUrl: abs(it.url), name: it.name, size: it.size }, { sound: sound });
    cleanup.push(function () { player.destroy(); V.player = null; });
    videoPanel(it, player.media, function () { return player.snapshot(); }, true, why);
    return player.ready.then(function (inf) {
      if (V.item !== it) return;
      it.duration = inf.duration;
      var vs = inf.video >= 0 ? inf.streams[inf.video] : null, ss = inf.sound >= 0 ? inf.streams[inf.sound] : null;
      if (vs) { it.width = vs.width; it.height = vs.height; }
      info(it);
      var st = document.querySelector('.v-player-state');
      if (st) st.textContent = [vs ? vs.codec.toUpperCase() + ' ' + vs.width + ' × ' + vs.height + (inf.decoder === 'hardware' ? ' (decoded by the device)' : ' (decoded by BloodFlow)') : null, ss ? ss.codec.toUpperCase() + (ss.channels ? ', ' + (ss.channels > 2 ? ss.channels + ' channels as stereo' : ss.channels === 1 ? 'mono' : 'stereo') : '') : 'no sound'].filter(Boolean).join(' · ');
      if (at > 0) player.media.currentTime = at;
      var card = inf.video < 0 ? musicCard(it, player, inf) : null;
      tracksPanel(it, {
        info: inf, media: player.media, overlay: card ? null : player.overlay, kind: card ? 'audio' : 'video', onLyrics: card ? card.setTrack : null,
        sound: function () { return player.info.sound; }, setSound: player.setSound,
        video: function () { return player.info.video; }, setVideo: player.setVideo,
        subtitles: player.subtitles, attachment: player.attachment
      });
    }, function (e) {
      if (V.item !== it) return;
      message('This video cannot be played on this device.', (e && e.message) || String(e));
    });
  }
  /**
   * Volume 0-500 % for a media element (through Web Audio above 100 %) or the own player's
   * media (its gain), with a warning above 200 %.
   */
  function volumeRow(v, own, what) {
    var VB = root.VolumeBoost, r;
    if (own) {
      r = VB.row('Volume', v.volume, function (x) { v.volume = x; });
      v.addEventListener('volumechange', function () { r.show(v.volume); });
      return r;
    }
    var boost = v.__boost = VB.forElement(v, function () { GA().toast(what + ' cannot play louder than 100 % here', true); });
    r = VB.row('Volume', boost.level, function (x) { boost.set(x); });
    boost.onchange = function (l) { r.show(l); };
    return r;
  }
  /** Video options: speed, repeat, save this frame, which player, the sound. */
  function videoPanel(it, v, snapshot, own, why) {
    var panel = $('v-panel');
    var speed = document.createElement('select');
    [0.25, 0.5, 1, 1.5, 2].forEach(function (s) { var o = document.createElement('option'); o.value = s; o.textContent = s + '×'; if (s === 1) o.selected = true; speed.appendChild(o); });
    speed.onchange = function () { v.playbackRate = +speed.value; };
    var loop = el('label', 'check'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.onchange = function () { v.loop = cb.checked; };
    loop.appendChild(cb); loop.appendChild(document.createTextNode(' Repeat'));
    panel.appendChild(el('h4', '', 'Video'));
    var row = el('label', 'row'); row.appendChild(el('span', '', 'Speed ')); row.appendChild(speed); panel.appendChild(row);
    panel.appendChild(loop);
    panel.appendChild(volumeRow(v, own, 'This video').el);
    var frame = el('button', 'bf-btn', 'Save this frame');
    frame.onclick = function () {
      var c = snapshot();
      if (!c) return;
      c.toBlob(function (b) { BloodFlow.files.saveAs(b, { name: it.name.replace(/\.[^.]+$/, '') + ' ' + Math.floor(v.currentTime) + 's.png', types: [{ name: 'PNG picture', extensions: ['png'] }] }).then(function (d) { if (d) GA().toast('Saved ' + d.name); }); }, 'image/png');
    };
    panel.appendChild(frame);
    // which player
    var who = document.createElement('select');
    who.id = 'v-player';
    [['system', 'The system\'s'], ['own', 'BloodFlow\'s own (FFmpeg)']].forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; who.appendChild(op); });
    who.value = own ? 'own' : 'system';
    who.onchange = function () {
      if (who.value === 'own') ownVideoView(it, '');
      else { delete V.ownPlayer[it.id]; V.show(V.index); }
    };
    var prow = el('label', 'row'); prow.appendChild(el('span', '', 'Player ')); prow.appendChild(who); panel.appendChild(prow);
    panel.appendChild(el('p', 'muted small v-player-state', own ? (why || 'Opening…') : 'No picture or no sound? BloodFlow\'s own player plays nearly every video (HEVC, AVI, MKV, WMV, AC-3, DTS …).'));
    var tb = el('div', 'v-tracks');
    tb.id = 'v-tracks';
    panel.appendChild(tb);
    soundPanel(it, v, panel);
    showPanel();
  }
  // ------------------------------------------------------------------ sound from another file
  var SOUND_TYPES = ['audio/*', '.ac3', '.eac3', '.ec3', '.dts', '.thd', '.mlp', '.mka', '.m4a', '.aac', '.flac', '.opus', '.ogg', '.wav', '.mp3', '.wv', '.ape', '.tta', '.mkv', '.mp4', '.mov', '.webm'];
  var CODECS = { ac3: 'Dolby Digital (AC-3)', eac3: 'Dolby Digital Plus (E-AC-3)', dts: 'DTS', dca: 'DTS', truehd: 'Dolby TrueHD', mlp: 'MLP', aac: 'AAC', mp3: 'MP3', mp3float: 'MP3', mp2: 'MP2', flac: 'FLAC', opus: 'Opus', vorbis: 'Vorbis', alac: 'Apple Lossless', wavpack: 'WavPack', ape: "Monkey's Audio", tta: 'True Audio', amrnb: 'AMR', amrwb: 'AMR-WB' };
  function abs(u) { try { return new URL(u, location.href).href; } catch (e) { return u; } }
  function stemOf(n) { return String(n || '').replace(/\.[^.]+$/, '').toLowerCase(); }
  function dirOf(it) { return it.path ? it.path.replace(/[^/]*$/, '') : (it.folder || ''); }
  /** One name starts with the other, then ends or goes on after . _ - a space or a bracket. */
  function related(a, b) {
    if (a.length > b.length) { var t = a; a = b; b = t; }
    return a.length >= 2 && b.indexOf(a) === 0 && (b.length === a.length || /[.\s_\-([]/.test(b.charAt(a.length)));
  }
  /** Sound files in the video's folder, those named like the video first. */
  function soundsNear(it) {
    var d = dirOf(it), s = stemOf(it.name), out = [];
    ((it.src && it.src.items) || []).forEach(function (a) {
      if (a === it || a.type !== 'audio' || dirOf(a) !== d) return;
      var as = stemOf(a.name);
      out.push({ item: a, name: a.name, rank: as === s ? 0 : related(as, s) ? 1 : 2 });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.name.localeCompare(b.name); });
    return out.slice(0, 40);
  }
  function clock(t) { t = Math.max(0, Math.round(t || 0)); var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = t % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x; }
  function describeSound(inf) {
    if (!inf) return '';
    var ch = inf.channels, parts = [];
    if (!inf.native) parts.push(CODECS[inf.codec] || String(inf.codec || '').toUpperCase());
    if (ch) parts.push(ch === 1 ? 'mono' : ch === 2 ? 'stereo' : ch === 6 ? '5.1 (played as stereo)' : ch === 8 ? '7.1 (played as stereo)' : ch + ' channels (played as stereo)');
    if (inf.duration > 0) parts.push(clock(inf.duration));
    return parts.join(' · ');
  }
  var soundMemory = null;
  function sounds() {
    if (!soundMemory) soundMemory = Promise.resolve(BloodFlow.storage.get('sounds', {})).then(function (m) { return m && typeof m === 'object' ? m : {}; }, function () { return {}; });
    return soundMemory;
  }
  function soundKey(it) { return (it.src ? it.src.id : '') + '|' + (it.path || ((it.folder || '') + it.name)); }
  function rememberSound(it, rec) {
    sounds().then(function (m) {
      var k = soundKey(it);
      delete m[k];
      if (rec) m[k] = rec;
      var keys = Object.keys(m);
      if (keys.length > 300) delete m[keys[0]];
      BloodFlow.storage.set('sounds', m);
    });
  }
  /**
   * Sound: the video's own, a sound file next to it (an .ac3 with the same name …) or any file
   * chosen; played in step with the picture, with an offset and a volume. Kept per video.
   */
  function soundPanel(it, v, panel) {
    if (!root.AudioTrack) return;
    panel.appendChild(el('h4', '', 'Sound'));
    var sel = document.createElement('select');
    sel.className = 'wide';
    sel.id = 'v-sound';
    sel.setAttribute('aria-label', 'Sound');
    panel.appendChild(sel);
    var state = el('p', 'muted small v-sound-state', '');
    panel.appendChild(state);
    var near = soundsNear(it), picked = [], track = null, cur = '', set = { offset: 0, volume: 1 };
    // offset: + plays the sound earlier, - later
    var offBox = el('div', 'slider'), offLab = el('span', 'small', ''), off = document.createElement('input');
    off.type = 'range'; off.min = -10; off.max = 10; off.step = 0.05; off.value = 0; off.id = 'v-sound-offset';
    var fine = el('div', 'row'), minus = el('button', 'bf-btn', '−0.05 s'), plus = el('button', 'bf-btn', '+0.05 s'), zero = el('button', 'bf-btn', 'Reset');
    fine.appendChild(minus); fine.appendChild(plus); fine.appendChild(zero);
    offBox.appendChild(offLab); offBox.appendChild(off); offBox.appendChild(fine);
    var volR = root.VolumeBoost.row('Volume', 1, function (x) { set.volume = x; if (track) track.setVolume(set.volume); });
    var volBox = volR.el, vol = volR.input;
    vol.id = 'v-sound-volume';
    vol.addEventListener('change', function () { save(); });
    panel.appendChild(offBox); panel.appendChild(volBox);
    var showSet = function () {
      var o = Math.round(set.offset * 100) / 100;
      offLab.textContent = o === 0 ? 'Sound in step with the picture' : 'Sound ' + Math.abs(o).toFixed(2) + ' s ' + (o > 0 ? 'earlier' : 'later');
      off.value = o;
      volR.show(set.volume);
      offBox.hidden = volBox.hidden = !cur;
    };
    var opt = function (parent, value, label) { var o = document.createElement('option'); o.value = value; o.textContent = label; parent.appendChild(o); };
    var fill = function () {
      sel.textContent = '';
      opt(sel, '', 'Sound of the video');
      if (near.length) {
        var g = document.createElement('optgroup');
        g.label = 'In the same folder';
        near.forEach(function (n, i) { opt(g, 'n' + i, n.name + (n.rank === 0 ? ' (same name)' : '')); });
        sel.appendChild(g);
      }
      if (picked.length) {
        var g2 = document.createElement('optgroup');
        g2.label = 'Chosen';
        picked.forEach(function (d, i) { opt(g2, 'p' + i, d.name); });
        sel.appendChild(g2);
      }
      opt(sel, 'pick', 'Choose a file…');
      sel.value = cur;
    };
    var sourceOf = function (value) {
      if (value.charAt(0) === 'n') { var a = near[+value.slice(1)].item; return { url: abs(GA().mediaUrl(a)), fetchUrl: abs(a.url), name: a.name, size: a.size }; }
      var d = picked[+value.slice(1)];
      return { url: abs(d.stream || d.url), fetchUrl: abs(d.url), name: d.name, size: d.size, doc: d };
    };
    var save = function () {
      if (!cur) { rememberSound(it, null); return; }
      var s = sourceOf(cur);
      rememberSound(it, { name: s.name, path: s.doc ? s.doc.path || null : null, offset: set.offset, volume: set.volume });
    };
    var use = function (value) {
      if (track) { track.stop(); track = null; }
      V.soundTrack = null;
      cur = value;
      showSet();
      state.textContent = '';
      if (!value) return;
      var s = sourceOf(value);
      state.textContent = 'Opening ' + s.name + '…';
      var t = track = V.soundTrack = root.AudioTrack.attach(v, s, { offset: set.offset, volume: set.volume, onState: function (txt) { if (track === t) state.textContent = txt; } });
      t.ready.then(function (inf) {
        if (track !== t) return;
        var text = describeSound(inf);
        if (inf && inf.duration > 0 && v.duration > 0 && Math.abs(inf.duration - v.duration) > 2) text += ' · ' + clock(Math.abs(inf.duration - v.duration)) + (inf.duration > v.duration ? ' longer' : ' shorter') + ' than the video';
        state.textContent = text;
      }, function (e) {
        if (track !== t) return;
        track = null;
        state.textContent = 'This sound cannot be played: ' + (e.message || e);
      });
    };
    sel.onchange = function () {
      var value = sel.value;
      if (value !== 'pick') { use(value); save(); return; }
      sel.value = cur;
      BloodFlow.files.pick({ accept: SOUND_TYPES, title: 'Choose the sound for ' + it.name }).then(function (list) {
        var d = list && list[0];
        if (!d || V.item !== it) return;
        picked.push(d);
        if (BloodFlow.files.remember) Promise.resolve(BloodFlow.files.remember(d)).catch(function () { /* app 1.2.0 */ });
        cur = 'p' + (picked.length - 1);
        fill();
        use(cur);
        save();
      }).catch(function (e) { GA().toast(e.message || String(e), true); });
    };
    off.oninput = function () { set.offset = +off.value; showSet(); if (track) track.setOffset(set.offset); };
    off.onchange = save;
    var nudge = function (d) { set.offset = Math.max(-10, Math.min(10, Math.round((set.offset + d) * 100) / 100)); showSet(); if (track) track.setOffset(set.offset); save(); };
    minus.onclick = function () { nudge(-0.05); };
    plus.onclick = function () { nudge(0.05); };
    zero.onclick = function () { nudge(-set.offset); };
    // the video's own volume control sets the chosen sound's volume (the video itself stays silent)
    var onVolume = function () {
      if (!track || v.muted) return;
      set.volume = v.volume;
      track.setVolume(set.volume);
      v.muted = true;
      showSet();
      save();
    };
    v.addEventListener('volumechange', onVolume);
    cleanup.unshift(function () { v.removeEventListener('volumechange', onVolume); if (track) track.stop(); track = null; V.soundTrack = null; });
    fill();
    showSet();
    // the sound chosen for this video before
    sounds().then(function (m) {
      var rec = m[soundKey(it)];
      if (!rec || V.item !== it || cur) return null;
      set.offset = +rec.offset || 0;
      set.volume = rec.volume === undefined || rec.volume === null ? 1 : +rec.volume;
      for (var i = 0; i < near.length; i++) if (near[i].name === rec.name) return 'n' + i;
      if (!rec.path || !BloodFlow.files.remembered) return null;
      return Promise.resolve(BloodFlow.files.remembered()).then(function (docs) {
        var d = (docs || []).filter(function (x) { return !x.folder && x.path === rec.path; })[0];
        if (!d) return null;
        picked.push(d);
        return 'p' + (picked.length - 1);
      }, function () { return null; });
    }).then(function (value) {
      if (!value || V.item !== it || cur) { showSet(); return; }
      cur = value;
      fill();
      use(value);
    });
  }
  V._sound = { soundsNear: soundsNear, related: related, describe: describeSound };

  /** Sound the system cannot play (AC-3, DTS, TrueHD, Monkey's Audio …), decoded by FFmpeg. */
  function decodedPlayer(it, box, a, wave) {
    if (!root.AudioTrack) return Promise.reject(new Error(''));
    a.hidden = true;
    wave.hidden = true;
    var c = root.AudioTrack.clock();
    V.audioMedia = c;
    var bar = el('div', 'v-player'), btn = el('button', 'iconbtn'), seek = document.createElement('input'), time = el('span', 'time', '');
    btn.id = 'v-decoded-play';
    btn.setAttribute('aria-label', 'Play');
    seek.type = 'range'; seek.min = 0; seek.max = 1; seek.step = 0.01; seek.value = 0; seek.id = 'v-decoded-seek';
    bar.appendChild(btn); bar.appendChild(seek); bar.appendChild(time);
    var note = el('p', 'muted small', 'Decoding…');
    var dVol = root.VolumeBoost.row('Volume', 1, function (x) { t.setVolume(x); });
    dVol.el.classList.add('v-audio-vol');
    var oldVol = box.querySelector('.v-audio-vol');
    if (oldVol) oldVol.remove();
    box.appendChild(bar); box.appendChild(dVol.el); box.appendChild(note);
    var dragging = false;
    var show = function () {
      btn.innerHTML = '<svg class="ic"><use href="#' + (c.paused ? 'i-play' : 'i-pause') + '"/></svg>';
      if (!dragging) seek.value = c.currentTime;
      time.textContent = clock(c.currentTime) + ' / ' + clock(c.duration);
    };
    btn.onclick = function () { if (c.paused) c.play(); else c.pause(); show(); };
    seek.oninput = function () { dragging = true; time.textContent = clock(+seek.value) + ' / ' + clock(c.duration); };
    seek.onchange = function () { dragging = false; c.currentTime = +seek.value; show(); };
    ['play', 'pause', 'timeupdate', 'ended', 'seeked'].forEach(function (n) { c.addEventListener(n, show); });
    var t = root.AudioTrack.attach(c, { url: abs(GA().mediaUrl(it)), fetchUrl: abs(it.url), name: it.name, size: it.size }, { decode: true, noDrift: true, onState: function (txt) { note.textContent = txt; } });
    c.track = t;
    cleanup.push(function () { t.stop(); c.stop(); });
    return t.ready.then(function (inf) {
      c.duration = inf.duration || 0;
      seek.max = c.duration || 1;
      it.duration = c.duration;
      info(it);
      note.textContent = describeSound(inf);
      show();
      c.play();
      show();
    }, function (e) {
      try { t.stop(); c.stop(); } catch (x) { /* stopped */ }
      bar.remove(); dVol.el.remove(); note.remove();
      throw e;
    });
  }
  /** Sound that neither the web view nor the sound decoder reads (RealAudio, DSD …): BloodFlow's own player. */
  function ownSoundPlayer(it, box) {
    if (!root.VideoPlayer) return Promise.reject(new Error(''));
    var holder = el('div', 'v-sound-own');
    var old = box.querySelector('.v-audio-vol');
    if (old) old.remove();
    box.appendChild(holder);
    var player = V.player = root.VideoPlayer.open(holder, { url: abs(GA().mediaUrl(it)), fetchUrl: abs(it.url), name: it.name, size: it.size }, {});
    V.audioMedia = player.media;
    cleanup.push(function () { player.destroy(); if (V.player === player) V.player = null; });
    var vol = volumeRow(player.media, true, 'This sound');
    vol.el.classList.add('v-audio-vol');
    box.appendChild(vol.el);
    var note = el('p', 'muted small', 'Decoding…');
    box.appendChild(note);
    return player.ready.then(function (inf) {
      it.duration = inf.duration;
      info(it);
      var ss = inf.sound >= 0 ? inf.streams[inf.sound] : null;
      note.textContent = ss ? ss.codec.toUpperCase() + (ss.channels ? ', ' + (ss.channels > 2 ? ss.channels + ' channels as stereo' : ss.channels === 1 ? 'mono' : 'stereo') : '') + ' · played by BloodFlow' : 'This file has no sound';
    }, function (e) {
      holder.remove(); vol.el.remove(); note.remove();
      throw e;
    });
  }
  /**
   * The words of music as a list that follows it (box: where it goes, before `before`): the line
   * being sung stands out, a tap on a line goes there. -> { setTrack(track) }
   */
  function lyricsList(box, before, media) {
    var lyricsBox = null, track = null, drawn = -1, current = -1, timer = 0;
    function make() {
      if (lyricsBox) return;
      lyricsBox = el('div', 'v-lyrics');
      lyricsBox.hidden = true;
      box.insertBefore(lyricsBox, before && before.parentNode === box ? before : null);
      timer = setInterval(draw, 250);
      cleanup.push(function () { clearInterval(timer); });
    }
    function draw() {
      if (!lyricsBox) return;
      if (!track) { lyricsBox.hidden = true; return; }
      lyricsBox.hidden = false;
      if (drawn !== track.version) {
        drawn = track.version;
        lyricsBox.textContent = '';
        track.cues.forEach(function (c, k) {
          if (c.empty) return;
          var line = el('p', 'v-lyric', root.Subtitles.plainText(c));
          line.dataset.k = k;
          line.onclick = function () { var m = media(); m.currentTime = c.start + 0.001; if (m.paused && m.play) m.play(); };
          lyricsBox.appendChild(line);
        });
        current = -1;
      }
      var t = media().currentTime, on = -1;
      track.cues.forEach(function (c, k) { if (c.start <= t + 0.05) on = k; });
      if (on !== current) {
        current = on;
        Array.prototype.forEach.call(lyricsBox.children, function (p) {
          var k = +p.dataset.k, c = track.cues[k], end = c.end > c.start ? c.end : (track.cues[k + 1] ? track.cues[k + 1].start : c.start + 6);
          var isOn = k === on && t < end + 0.3;
          p.classList.toggle('on', isOn);
          if (isOn) p.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
      }
    }
    return { setTrack: function (t) { if (t) make(); track = t; drawn = -1; draw(); } };
  }
  /** A music card for sound without a picture in BloodFlow's own player (a .bmmf song …). */
  function musicCard(it, player, inf) {
    var card = el('div', 'v-audio v-audio-own');
    card.innerHTML = '<svg class="ic big"><use href="#i-music"/></svg>';
    var tags = inf.tags || {}, title = tags.title || tags.TITLE || (inf.bmmf && inf.bmmf.title) || it.name.replace(/\.[^.]+$/, ''), artist = tags.artist || tags.ARTIST || tags.album_artist;
    card.appendChild(el('h3', '', title));
    if (artist) card.appendChild(el('p', 'muted v-artist', artist));
    stage.appendChild(card);
    return lyricsList(card, null, function () { return player.media; });
  }
  /**
   * Music with its words (subtitle tracks in MKA, MP4 or .bmmf files: lyrics), chapters and
   * tags: the words follow the music, the line being sung stands out, a tap on a line goes there.
   */
  function soundTracks(it, box) {
    if (!root.Tracks || !root.Subtitles) return;
    var reader = root.Tracks.reader({ url: abs(GA().mediaUrl(it)), size: it.size }), stopped = false;
    cleanup.push(function () { stopped = true; reader.destroy(); });
    var media = function () { return V.audioMedia || { currentTime: 0, paused: true, addEventListener: function () { /* none */ } }; };
    var words = lyricsList(box, box.querySelector('.wave'), media);
    reader.ready.then(function (inf) {
      if (V.item !== it || stopped) return;
      var subs = inf.streams.filter(function (x) { return x.kind === 'subtitles'; });
      var tags = inf.tags || {}, title = tags.title || tags.TITLE || (inf.bmmf && inf.bmmf.title), artist = tags.artist || tags.ARTIST || tags.album_artist;
      if (title || artist) { var h = box.querySelector('h3'); if (h) { h.textContent = title || h.textContent; if (artist) box.insertBefore(el('p', 'muted v-artist', artist), h.nextSibling); } }
      if (subs.length) reader.readAll();
      else reader.destroy();
      var panel = $('v-panel');
      var tb = el('div', 'v-tracks');
      tb.id = 'v-tracks';
      panel.appendChild(tb);
      tracksPanel(it, { info: inf, media: media(), kind: 'audio', subtitles: reader.track, onLyrics: words.setTrack });
      showPanel();
    }, function () { /* FFmpeg cannot read it */ });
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
    var failed = function () {
      if (V.item !== it) return;
      decodedPlayer(it, box, a, wave).catch(function () {
        if (V.item !== it) return null;
        return ownSoundPlayer(it, box);
      }).catch(function (e) {
        if (V.item === it) box.appendChild(el('p', 'muted', 'This sound cannot be played on this device (.' + it.ext + '). ' + (e && e.message ? e.message : '')));
      });
    };
    a.onerror = function () {
      if (a.__reloading) return; // (read again for a volume above 100 %)
      a.onerror = function () { if (!a.__reloading) failed(); };
      GA().mediaFallback(it).then(function (u) { if (V.item === it) { a.src = u; a.play().catch(function () { /* paused */ }); } }, failed);
    };
    a.src = GA().mediaUrl(it);
    box.appendChild(a);
    V.audioMedia = a;
    soundTracks(it, box);
    var aVol = volumeRow(a, false, 'This sound');
    aVol.el.classList.add('v-audio-vol');
    box.appendChild(aVol.el);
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
    showPanel();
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
  /** The arrows (and the own player's bar) fade out after the pointer rests for 2.5 s. */
  function idleWatch() {
    var t = 0, viewer = $('viewer');
    var wake = function () {
      viewer.classList.remove('idle');
      clearTimeout(t);
      t = setTimeout(function () {
        // not while the pointer is on an arrow or a control, or a menu is open
        if (document.querySelector('.v-nav:hover, .vp-bar:hover, .menu-pop')) { wake(); return; }
        viewer.classList.add('idle');
      }, 2500);
    };
    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (n) { viewer.addEventListener(n, wake, { passive: true }); });
    V.wake = wake;
  }
  V.init = function () {
    stage = $('v-stage');
    idleWatch();
    $('v-close').onclick = V.close;
    $('v-prev').onclick = function () { V.next(-1); };
    $('v-next').onclick = function () { V.next(1); };
    $('v-info-btn').onclick = function () { $('v-info').hidden = !$('v-info').hidden; };
    $('v-panel-btn').onclick = function () { V.panelOpen = $('v-panel').hidden; showPanel(); };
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
      else if (k === 'p' && !$('v-panel-btn').hidden) $('v-panel-btn').click();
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
