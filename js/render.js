/*!
 * BloodMedia compositor: draws a project at any moment — videos, pictures, text, colour,
 * BloodGraphics drawings (shape keys and bones animated) and 3D models (their animations,
 * shape keys and camera) — with position, size, turn, opacity, fades and keyframes.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, MD = root.BMMedia;
  var R = { videos: {}, audios: {}, scenes: {}, missing: {} };
  R.FONTS = [['system-ui, sans-serif', 'Sans'], ['Georgia, "Times New Roman", serif', 'Serif'], ['ui-monospace, "DejaVu Sans Mono", monospace', 'Mono'], ['Archivo, system-ui, sans-serif', 'BloodFlow'], ['Impact, "Arial Black", sans-serif', 'Poster'], ['"Comic Sans MS", "Comic Neue", cursive', 'Hand']];

  /** Current value of an animatable property of a clip at clip time lt. */
  R.value = function (clip, prop, lt, def) {
    var keys = clip.anim && clip.anim[prop];
    if (keys && keys.length) return U.keyValue(keys, lt, def);
    return def === undefined ? clip[prop] : def;
  };
  /** Fade-in/out factor at clip time lt. */
  R.fade = function (clip, lt) {
    var f = 1;
    if (clip.fadeIn > 0 && lt < clip.fadeIn) f *= Math.max(0, lt / clip.fadeIn);
    if (clip.fadeOut > 0 && lt > clip.dur - clip.fadeOut) f *= Math.max(0, (clip.dur - lt) / clip.fadeOut);
    return f;
  };
  /** Natural size of a clip's content in project pixels before its own scale. */
  R.size = function (project, clip) {
    var m = clip.media ? P.media(project, clip.media) : null;
    var w = project.width, h = project.height;
    if (clip.type === 'text' || clip.type === 'color' || clip.type === 'model') return { w: w, h: h };
    if (m && m.width && m.height) {
      var s = clip.fit === 'none' ? 1 : clip.fit === 'cover' ? Math.max(w / m.width, h / m.height) : Math.min(w / m.width, h / m.height);
      return { w: m.width * s, h: m.height * s, base: s, nw: m.width, nh: m.height };
    }
    return { w: w, h: h, base: 1, nw: w, nh: h };
  };

  // ------------------------------------------------------------------ sources
  /** The video (or audio) element of a clip: Promise<element>. Every clip has its own. */
  R.mediaEl = function (project, clip) {
    var store = clip.type === 'audio' ? R.audios : R.videos;
    var have = store[clip.id];
    if (have && have.media === clip.media) return have.ready;
    if (have) dropEl(have);
    var m = P.media(project, clip.media);
    if (!m) return Promise.reject(new Error('Missing media'));
    var entry = { media: clip.media, el: null };
    entry.ready = MD.element(m, clip.type === 'audio' ? 'audio' : 'video').then(function (el) { entry.el = el; el.muted = false; return el; });
    entry.ready.catch(function (e) { R.missing[clip.id] = e.message || String(e); });
    store[clip.id] = entry;
    return entry.ready;
  };
  function dropEl(entry) { if (entry.el) { entry.el.pause(); entry.el.removeAttribute('src'); try { entry.el.load(); } catch (e) { /* gone */ } U.detach(entry.el); } }
  /** Forget elements and scenes of clips that are no longer in the project. */
  R.sweep = function (project) {
    var live = {};
    project.tracks.forEach(function (t) { t.clips.forEach(function (c) { live[c.id] = c; }); });
    [R.videos, R.audios].forEach(function (store) { Object.keys(store).forEach(function (id) { if (!live[id] || live[id].media !== store[id].media) { dropEl(store[id]); delete store[id]; } }); });
    Object.keys(R.scenes).forEach(function (id) { if (!live[id] || live[id].media !== R.scenes[id].media) { disposeScene(R.scenes[id]); delete R.scenes[id]; } });
  };
  /** Load everything the project shows: Promise (missing files are listed in R.missing). */
  R.prepare = function (project) {
    var jobs = [];
    project.tracks.forEach(function (t) {
      t.clips.forEach(function (c) {
        var m = c.media ? P.media(project, c.media) : null;
        if (!m) return;
        var job;
        if (c.type === 'video' || c.type === 'audio') job = R.mediaEl(project, c);
        else if (c.type === 'image') job = MD.image(m);
        else if (c.type === 'drawing') job = MD.drawing(m);
        else if (c.type === 'model') job = R.scene(project, c);
        if (job) jobs.push(job.then(function () { delete R.missing[c.id]; }, function (e) { R.missing[c.id] = e.message || String(e); }));
      });
    });
    return Promise.all(jobs);
  };

  // ------------------------------------------------------------------ 3D
  var gl = null;
  function renderer() {
    if (gl) return gl;
    var THREE = root.THREE;
    gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    gl.setPixelRatio(1);
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.setClearColor(0x000000, 0);
    return gl;
  }
  function disposeScene(s) { if (s && s.mixer) s.mixer.stopAllAction(); }
  /** A clip's own 3D scene (a copy of the model, so clips animate independently): Promise */
  R.scene = function (project, clip) {
    var have = R.scenes[clip.id];
    if (have && have.media === clip.media) return have.ready;
    var m = P.media(project, clip.media);
    var s = { media: clip.media };
    s.ready = MD.model(m).then(function (res) {
      var THREE = root.THREE;
      if (res.doc2d) throw new Error('2D model');
      var object = THREE.SkeletonUtils ? THREE.SkeletonUtils.clone(res.object) : res.object.clone(true);
      var scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.6));
      var sun = new THREE.DirectionalLight(0xffffff, 1.8);
      sun.position.set(3, 5, 4);
      scene.add(sun);
      scene.add(object);
      var box = new THREE.Box3().setFromObject(object);
      if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
      s.center = box.getCenter(new THREE.Vector3());
      s.radius = box.getSize(new THREE.Vector3()).length() / 2 || 1;
      s.scene = scene;
      s.object = object;
      s.camera = new THREE.PerspectiveCamera(35, 16 / 9, s.radius / 100, s.radius * 100);
      s.clips = res.animations || [];
      s.mixer = s.clips.length ? new THREE.AnimationMixer(object) : null;
      s.actions = {};
      s.morphs = [];
      object.traverse(function (o) { if (o.morphTargetDictionary) Object.keys(o.morphTargetDictionary).forEach(function (n) { s.morphs.push({ mesh: o, name: n, index: o.morphTargetDictionary[n] }); }); });
      return s;
    });
    R.scenes[clip.id] = s;
    s.ready.catch(function () { /* listed as missing */ });
    return s.ready;
  };
  function drawModel(ctx, s, clip, lt, w, h, px) {
    var r = renderer();
    var cw = Math.max(1, Math.round(w * px)), ch = Math.max(1, Math.round(h * px));
    if (r.domElement.width !== cw || r.domElement.height !== ch) r.setSize(cw, ch, false);
    var mo = clip.model || {};
    var yaw = R.value(clip, 'cam:yaw', lt, mo.yaw || 0) * Math.PI / 180, pitch = R.value(clip, 'cam:pitch', lt, mo.pitch || 0) * Math.PI / 180;
    var dist = R.value(clip, 'cam:dist', lt, mo.dist || 1);
    var cam = s.camera;
    cam.aspect = cw / ch;
    var half = cam.fov * Math.PI / 360, fit = s.radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * cam.aspect))) * 1.04 * dist;
    cam.position.set(s.center.x + fit * Math.sin(yaw) * Math.cos(pitch), s.center.y + fit * Math.sin(pitch), s.center.z + fit * Math.cos(yaw) * Math.cos(pitch));
    cam.near = fit / 100; cam.far = fit * 100;
    cam.lookAt(s.center);
    cam.updateProjectionMatrix();
    if (s.mixer) {
      var name = mo.clip, a = null;
      for (var i = 0; i < s.clips.length; i++) if (s.clips[i].name === name || (!name && i === 0 && mo.clip !== '-')) a = s.clips[i];
      s.mixer.stopAllAction();
      if (a) {
        var act = s.actions[a.name] || (s.actions[a.name] = s.mixer.clipAction(a));
        act.play();
        var at = lt * (clip.speed || 1);
        s.mixer.setTime(mo.loop === false ? Math.min(at, a.duration) : a.duration > 0 ? at % a.duration : 0);
      }
    }
    s.morphs.forEach(function (mm) { var keys = clip.anim && clip.anim['morph:' + mm.name]; if (keys && keys.length) mm.mesh.morphTargetInfluences[mm.index] = U.keyValue(keys, lt, 0); });
    r.render(s.scene, cam);
    ctx.drawImage(r.domElement, -w / 2, -h / 2, w, h);
  }

  // ------------------------------------------------------------------ drawing
  function drawText(ctx, tx, scale) {
    var size = tx.size || 72, lines = String(tx.value || '').split('\n'), lh = size * 1.2;
    ctx.font = (tx.weight || 700) + ' ' + size + 'px ' + (tx.font || 'system-ui, sans-serif');
    ctx.textBaseline = 'middle';
    var widths = lines.map(function (l) { return ctx.measureText(l).width; }), maxW = Math.max.apply(null, widths.concat([1])), total = lh * lines.length;
    var align = tx.align || 'center';
    if (U.alpha(tx.box) > 0) {
      var pad = size * 0.3;
      ctx.fillStyle = U.css(tx.box);
      ctx.fillRect(-maxW / 2 - pad, -total / 2 - pad * 0.6, maxW + pad * 2, total + pad * 1.2);
    }
    if (tx.shadow) { ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = size * 0.12 * scale; ctx.shadowOffsetY = size * 0.04 * scale; }
    ctx.fillStyle = U.css(tx.color || '#ffffffff');
    ctx.textAlign = align;
    var x = align === 'left' ? -maxW / 2 : align === 'right' ? maxW / 2 : 0;
    lines.forEach(function (l, i) { ctx.fillText(l, x, -total / 2 + lh * (i + 0.5)); });
    ctx.shadowColor = 'transparent';
    return { w: maxW, h: total };
  }
  /** Size of a text clip's block (for selection outlines). */
  R.textSize = function (clip) {
    var c = R._measure || (R._measure = document.createElement('canvas').getContext('2d'));
    var tx = clip.text || {}, size = tx.size || 72, lines = String(tx.value || '').split('\n');
    c.font = (tx.weight || 700) + ' ' + size + 'px ' + (tx.font || 'system-ui, sans-serif');
    return { w: Math.max.apply(null, lines.map(function (l) { return c.measureText(l).width; }).concat([1])) + size * 0.6, h: size * 1.2 * lines.length + size * 0.36 };
  };
  function drawingValues(doc, clip, lt) {
    var channels = {}, poses = null;
    (doc.channels || []).forEach(function (ch) { var k = clip.anim && clip.anim['ch:' + ch.name]; if (k && k.length) channels[ch.name] = U.keyValue(k, lt, ch.value || 0); });
    Object.keys(clip.anim || {}).forEach(function (prop) {
      if (prop.indexOf('bone:') !== 0 || !clip.anim[prop].length) return;
      poses = poses || {};
      poses[prop.slice(5)] = { rot: U.keyValue(clip.anim[prop], lt, 0) * Math.PI / 180 };
    });
    return { channels: channels, poses: poses };
  }

  /**
   * Draw the project at time t into a 2D context whose canvas shows the whole frame.
   * opts: { background: false to leave it transparent, missing: true to mark missing files }
   */
  R.draw = function (ctx, project, t, opts) {
    opts = opts || {};
    var cw = ctx.canvas.width, chh = ctx.canvas.height, s = Math.min(cw / project.width, chh / project.height);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, chh);
    ctx.translate((cw - project.width * s) / 2, (chh - project.height * s) / 2);
    ctx.scale(s, s);
    ctx.beginPath(); ctx.rect(0, 0, project.width, project.height); ctx.clip();
    if (opts.background !== false && U.alpha(project.background) > 0) { ctx.fillStyle = U.css(project.background); ctx.fillRect(0, 0, project.width, project.height); }
    P.activeAt(project, t, 'visual').forEach(function (a) {
      if (a.track.hidden) return;
      var clip = a.clip, lt = t - clip.start;
      var alpha = U.clamp(R.value(clip, 'opacity', lt, clip.opacity), 0, 1) * R.fade(clip, lt);
      if (alpha <= 0.001) return;
      var x = R.value(clip, 'x', lt, clip.x), y = R.value(clip, 'y', lt, clip.y), sc = R.value(clip, 'scale', lt, clip.scale), rot = R.value(clip, 'rot', lt, clip.rot);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      if (rot) ctx.rotate(rot * Math.PI / 180);
      if (sc !== 1) ctx.scale(sc, sc);
      var z = R.size(project, clip), m = clip.media ? P.media(project, clip.media) : null;
      try {
        if (clip.type === 'video') {
          var v = R.videos[clip.id];
          if (v && v.el && v.el.readyState >= 2 && v.el.videoWidth) ctx.drawImage(v.el, -z.w / 2, -z.h / 2, z.w, z.h);
          else if (opts.missing && R.missing[clip.id]) missingBox(ctx, z, m);
        } else if (clip.type === 'image') {
          var im = m && MD.images[m.id];
          if (im) ctx.drawImage(im, -z.w / 2, -z.h / 2, z.w, z.h);
          else if (opts.missing && R.missing[clip.id]) missingBox(ctx, z, m);
        } else if (clip.type === 'drawing') {
          var doc = m && MD.docs2d[m.id];
          if (doc) {
            ctx.translate(-z.w / 2, -z.h / 2);
            ctx.scale(z.base, z.base);
            ctx.beginPath(); ctx.rect(0, 0, doc.canvas.width, doc.canvas.height); ctx.clip();
            var dv = drawingValues(doc, clip, lt);
            root.BGSI.render(ctx, doc, { scale: z.base * sc * s, channels: dv.channels, poses: dv.poses, exact: false });
          } else if (opts.missing && R.missing[clip.id]) missingBox(ctx, z, m);
        } else if (clip.type === 'model') {
          var sn = R.scenes[clip.id];
          if (sn && sn.scene) drawModel(ctx, sn, clip, lt, project.width, project.height, Math.min(s * sc, 2048 / Math.max(project.width, project.height)));
          else if (opts.missing && R.missing[clip.id]) missingBox(ctx, z, m);
        } else if (clip.type === 'text') {
          drawText(ctx, clip.text || {}, sc * s);
        } else if (clip.type === 'color') {
          ctx.fillStyle = U.css(clip.color);
          ctx.fillRect(-project.width / 2, -project.height / 2, project.width, project.height);
        }
      } catch (e) { /* a frame that cannot be drawn is skipped */ }
      ctx.restore();
    });
    ctx.restore();
    return s;
  };
  function missingBox(ctx, z, m) {
    ctx.fillStyle = 'rgba(120,0,0,0.55)';
    ctx.fillRect(-z.w / 2, -z.h / 2, z.w, z.h);
    ctx.fillStyle = '#fff';
    ctx.font = Math.max(16, z.h / 14) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Missing: ' + (m ? m.name : 'file'), 0, 0);
  }

  /**
   * Make the video frames match time t (seek every visible video): Promise.
   * `stale()` (optional) says the result is no longer wanted (playback started meanwhile).
   */
  R.seekAll = function (project, t, fps, stale) {
    var tol = 0.5 / (fps || project.fps || 30), jobs = [];
    P.activeAt(project, t, 'visual').forEach(function (a) {
      var c = a.clip;
      if (c.type !== 'video') return;
      jobs.push(R.mediaEl(project, c).then(function (el) {
        if (stale && stale()) return;
        var target = Math.min(c.in + (t - c.start) * (c.speed || 1), Math.max(0, (el.duration || 1e9) - 0.001));
        if (Math.abs(el.currentTime - target) < tol && el.readyState >= 2) return;
        return new Promise(function (resolve) {
          var done = false, finish = function () { if (done) return; done = true; clearTimeout(timer); el.removeEventListener('seeked', finish); resolve(); };
          var timer = setTimeout(finish, 4000);
          el.addEventListener('seeked', finish);
          if (!el.paused) el.pause();
          el.currentTime = target;
        });
      }).catch(function () { /* missing */ }));
    });
    return Promise.all(jobs);
  };
  /** Exact frame at time t (waits for videos and drawings): Promise */
  R.drawExact = function (ctx, project, t, opts) {
    var docs = [];
    P.activeAt(project, t, 'visual').forEach(function (a) {
      var m = a.clip.media ? P.media(project, a.clip.media) : null;
      if (a.clip.type === 'drawing' && m) docs.push(MD.drawing(m).catch(function () { /* missing */ }));
      if (a.clip.type === 'image' && m) docs.push(MD.image(m).catch(function () { /* missing */ }));
      if (a.clip.type === 'model' && m) docs.push(R.scene(project, a.clip).catch(function () { /* missing */ }));
    });
    return Promise.all(docs.concat([R.seekAll(project, t)])).then(function () { return R.draw(ctx, project, t, opts); });
  };

  // ------------------------------------------------------------------ hit testing
  /** Frame of a visual clip at time t in project px: { x, y, w, h, rot } */
  R.frame = function (project, clip, t) {
    var lt = t - clip.start, z = clip.type === 'text' ? R.textSize(clip) : R.size(project, clip);
    var sc = R.value(clip, 'scale', lt, clip.scale);
    return { x: R.value(clip, 'x', lt, clip.x), y: R.value(clip, 'y', lt, clip.y), w: z.w * sc, h: z.h * sc, rot: R.value(clip, 'rot', lt, clip.rot) };
  };
  /** Topmost visible clip under project point (px, py) at time t, or null. */
  R.hit = function (project, t, px, py) {
    var list = P.activeAt(project, t, 'visual').reverse();
    for (var i = 0; i < list.length; i++) {
      if (list[i].track.hidden || list[i].track.locked) continue;
      var f = R.frame(project, list[i].clip, t), a = -f.rot * Math.PI / 180;
      var dx = px - f.x, dy = py - f.y, lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= f.w / 2 && Math.abs(ly) <= f.h / 2) return list[i].clip;
    }
    return null;
  };
  root.BMRender = R;
})(typeof self !== 'undefined' ? self : this);
