/*!
 * BloodGraphics canvas view: camera, drawing the document with its guides, rulers, symmetry
 * axes, bones and selection, the side rulers, snapping and hit testing. Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var E = root.BGEditor, B = root.BGSI, G = root.BGeom, R = root.BGRulers, Sy = root.BGSym, U = root.BGUnits;
  var V = {
    cam: { x: 0, y: 0, s: 1 }, canvas: null, ctx: null, top: null, left: null,
    cursor: null, showPerspective: true, showRulers: true, outline: false,
    tool: null, hover: null, selRuler: null, selAxis: null, selBone: null,
    // infinite zoom: the frames zoomed into, outermost first [{ frame, parent }]; deep: allowed
    path: [], deep: true, busy: false
  };
  var FRAME_IN = 512, FRAME_OUT = 1 / 32; // zoom (CSS px per unit) where a frame is entered or left
  var colors = {};
  function dpr() { return root.devicePixelRatio || 1; }
  V.readTheme = function () {
    var cs = getComputedStyle(document.documentElement);
    var v = function (n, d) { return (cs.getPropertyValue(n) || '').trim() || d; };
    colors = {
      bg: v('--bf-bg', '#151515'), surface: v('--bf-surface', '#1f1f1f'), text: v('--bf-text', '#eee'), muted: v('--bf-muted', '#999'),
      border: v('--bf-border', '#333'), accent: v('--bf-accent', '#e5484d'), accent2: v('--bf-accent-2', '#ff8a8f'),
      ruler: '#21b8d4', sym: '#c45bd6', bone: '#f2a93b', sel: v('--bf-accent', '#e5484d'), guide: '#21b8d4'
    };
    V.draw();
  };

  // ------------------------------------------------------------------ setup
  V.init = function (stage) {
    V.stage = stage;
    V.canvas = stage.querySelector('#view');
    V.ctx = V.canvas.getContext('2d');
    V.top = stage.querySelector('#ruler-top');
    V.left = stage.querySelector('#ruler-left');
    V.readTheme();
    root.addEventListener('resize', function () { V.draw(); });
    E.on('change', function () { V.draw(); });
    E.on('select', function () { V.draw(); });
    E.on('doc', function () { V.path = []; V.fit(); });
    setupPointers();
    setupSideRulers();
  };
  V.rect = function () { return V.canvas.getBoundingClientRect(); };
  /** Client (CSS) coordinates -> document coordinates. */
  V.toDoc = function (cx, cy) { var r = V.rect(); return { x: (cx - r.left - V.cam.x) / V.cam.s, y: (cy - r.top - V.cam.y) / V.cam.s }; };
  /** Document -> CSS px inside the view. */
  V.toScreen = function (x, y) { return { x: x * V.cam.s + V.cam.x, y: y * V.cam.s + V.cam.y }; };
  V.visibleDocBox = function () {
    var r = V.rect(), a = { x: -V.cam.x / V.cam.s, y: -V.cam.y / V.cam.s };
    return { x0: a.x, y0: a.y, x1: a.x + r.width / V.cam.s, y1: a.y + r.height / V.cam.s };
  };

  // ------------------------------------------------------------------ camera
  V.fit = function () {
    leaveFrames();
    if (!E.doc) return V.draw();
    var r = V.rect(), W = E.doc.canvas.width, H = E.doc.canvas.height;
    var s = Math.min(r.width / W, r.height / H) * 0.9;
    V.cam.s = s > 0 && isFinite(s) ? s : 1;
    V.cam.x = (r.width - W * V.cam.s) / 2;
    V.cam.y = (r.height - H * V.cam.s) / 2;
    V.changed();
  };
  /** One document pixel per screen pixel (converted pictures are drawn exactly here). */
  V.actual = function () {
    leaveFrames(); // (out level by level: the middle of the screen stays where it is)
    var r = V.rect(), d = dpr(), cx = r.width / 2, cy = r.height / 2, p = V.toDoc(r.left + cx, r.top + cy);
    V.cam.s = 1 / d;
    V.cam.x = Math.round((cx - p.x * V.cam.s) * d) / d;
    V.cam.y = Math.round((cy - p.y * V.cam.s) * d) / d;
    V.changed();
  };
  V.zoomAt = function (clientX, clientY, f) {
    var r = V.rect(), x = clientX - r.left, y = clientY - r.top;
    var lo = V.path.length ? (V.busy ? FRAME_OUT / 4 : 0) : 0.005, hi = !V.deep ? 1000 : V.busy ? FRAME_IN * 8 : Infinity;
    var ns = Math.max(lo, Math.min(hi, V.cam.s * f)), one = 1 / dpr();
    if (!V.path.length && Math.abs(ns / one - 1) < 0.04 && Math.abs(V.cam.s / one - 1) >= 1e-6) ns = one; // snap to 1:1
    V.cam.x = x - (x - V.cam.x) * ns / V.cam.s;
    V.cam.y = y - (y - V.cam.y) * ns / V.cam.s;
    V.cam.s = ns;
    V.reframe();
    V.changed();
  };

  // ------------------------------------------------------------------ infinite zoom
  /*
   * Zoomed in past FRAME_IN the view enters the frame under the middle of the screen (made when
   * there is none): its unit is 1/FRAME of this one's, so drawing goes on as finely as wanted
   * with small numbers. Zoomed out past FRAME_OUT (or moved beyond its reach) it leaves it.
   */
  V.depth = function () { return V.path.length; };
  V.reframe = function () {
    if (V.busy) return;
    for (var guard = 0; guard < 64; guard++) {
      if (V.deep && V.cam.s > FRAME_IN) { descend(); continue; }
      if (V.path.length && (V.cam.s < FRAME_OUT || outOfReach())) { ascend(); continue; }
      break;
    }
  };
  function middle() { var r = V.rect(); return V.toDoc(r.left + r.width / 2, r.top + r.height / 2); }
  function outOfReach() { var c = middle(), reach = B.FRAME_REACH * B.FRAME; return Math.abs(c.x) > reach || Math.abs(c.y) > reach; }
  function descend() {
    var c = middle(), doc = E.doc, f = B.frameAt(doc, c.x, c.y);
    if (!f) { f = B.newFrame(doc, Math.round(c.x), Math.round(c.y)); (doc.frames = doc.frames || []).push(f); }
    // a parent point p = o + l / FRAME: the screen stays the same
    V.cam.x += f.ox * V.cam.s; V.cam.y += f.oy * V.cam.s; V.cam.s /= B.FRAME;
    V.path.push({ frame: f, parent: doc });
    E.enterDoc(f.doc);
  }
  function ascend() {
    var top = V.path.pop(), f = top.frame;
    V.cam.s *= B.FRAME; V.cam.x -= f.ox * V.cam.s; V.cam.y -= f.oy * V.cam.s;
    E.enterDoc(top.parent);
  }
  function leaveFrames() { while (V.path.length) ascend(); }
  /** Out of every frame, the whole page in view. */
  V.toPage = function () { V.fit(); };
  /** The zoom against the page, also deep inside frames: { value (maybe huge), level }. */
  V.totalZoom = function () { return { value: V.cam.s * dpr() * Math.pow(B.FRAME, V.path.length), level: V.path.length }; };
  V.zoomBy = function (f) { var r = V.rect(); V.zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); };
  V.zoomTo = function (b) {
    var r = V.rect(), w = Math.max(1, b.x1 - b.x0), h = Math.max(1, b.y1 - b.y0);
    V.cam.s = Math.min(r.width / w, r.height / h) * 0.9;
    V.cam.x = r.width / 2 - (b.x0 + w / 2) * V.cam.s;
    V.cam.y = r.height / 2 - (b.y0 + h / 2) * V.cam.s;
    V.changed();
  };
  V.zoomPercent = function () { return Math.round(V.cam.s * dpr() * 100 * Math.pow(B.FRAME, V.path.length)); };
  V.changed = function () { E.emit('view'); V.draw(); };

  // ------------------------------------------------------------------ drawing
  var pending = false;
  V.draw = function () {
    if (pending || !V.canvas) return;
    pending = true;
    (root.requestAnimationFrame || setTimeout)(function () { pending = false; render(); });
  };
  function sizeCanvas(c) {
    var r = c.getBoundingClientRect(), d = dpr(), w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return { w: w, h: h, cw: r.width, ch: r.height };
  }
  var checker = null;
  function checkerPattern(ctx) {
    if (checker) return checker;
    var c = document.createElement('canvas');
    c.width = c.height = 16;
    var x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 16, 16);
    x.fillStyle = '#d8d8d8'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
    checker = ctx.createPattern(c, 'repeat');
    return checker;
  }
  // The document is drawn into a cache; pointer moves only redraw the guides on top. With
  // very large drawings, moving the view reuses the last picture until the pointer rests.
  var cache = { c: null, key: '', rev: -1, cam: null, ms: 0 }, settle = 0;
  // big converted pictures sharpen as their tiles are made: draw again when more is ready
  function refine() { cache.key = ''; V.draw(); }
  var docIds = new WeakMap(), docSeq = 0;
  function docId(d) { if (!docIds.has(d)) docIds.set(d, ++docSeq); return docIds.get(d); }
  function contentKey(sz) {
    return [E.doc.__rev || 0, docId(E.doc), V.path.length, E.root ? E.root.__rev || 0 : 0, V.cam.x, V.cam.y, V.cam.s, sz.w, sz.h, V.outline ? 1 : 0, JSON.stringify(E.channelValues()), colors.bg, E.doc.canvas.width, E.doc.canvas.height].join('|');
  }
  function renderContent(sz) {
    if (!cache.c) cache.c = document.createElement('canvas');
    var c = cache.c;
    if (c.width !== sz.w || c.height !== sz.h) { c.width = sz.w; c.height = sz.h; }
    var ctx = c.getContext('2d'), d = dpr();
    if (V.path.length) { renderFrame(ctx, sz, d); return; }
    var W = E.doc.canvas.width, H = E.doc.canvas.height, s = d * V.cam.s, tx = d * V.cam.x, ty = d * V.cam.y;
    if (Math.abs(s - 1) < 1e-6) { s = 1; tx = Math.round(tx); ty = Math.round(ty); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, sz.w, sz.h);
    // the page: shadow, then checkerboard for transparent backgrounds
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 18 * d;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(tx, ty, W * s, H * s);
    ctx.restore();
    var bg = E.doc.canvas.background;
    if (!bg || B.rgba(bg)[3] < 1) { ctx.save(); ctx.fillStyle = checkerPattern(ctx); ctx.translate(tx, ty); ctx.fillRect(0, 0, W * s, H * s); ctx.restore(); }
    ctx.setTransform(s, 0, 0, s, tx, ty);
    if (V.outline) drawOutlines(ctx, s);
    else B.render(ctx, E.doc, { scale: s, channels: E.channelValues(), onRefine: refine });
    // dim what lies outside the page
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, sz.w, sz.h);
    ctx.rect(tx, ty, W * s, H * s);
    ctx.fillStyle = colors.bg;
    ctx.globalAlpha = 0.72;
    ctx.fill('evenodd');
    ctx.restore();
  }
  /*
   * Inside a frame: the frames around it drawn from 64-bit screen coordinates (lib/deep.js),
   * the frames beside it and the frame itself with the usual renderer (their numbers are small).
   */
  function renderFrame(ctx, sz, d) {
    var s = d * V.cam.s, tx = d * V.cam.x, ty = d * V.cam.y, F = B.FRAME;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, sz.w, sz.h);
    var chain = [];
    for (var i = V.path.length - 1; i >= 0; i--) chain.push({ doc: V.path[i].parent, ox: V.path[i].frame.ox, oy: V.path[i].frame.oy });
    if (root.BDeep) root.BDeep.draw(ctx, chain, { x: V.cam.x, y: V.cam.y, s: V.cam.s, dpr: d, w: sz.w, h: sz.h }, { values: E.channelValues() });
    var here = V.path[V.path.length - 1], box = V.visibleDocBox(), up = null;
    V.path.forEach(function (p) { up = B.hiddenLayers(p.parent, up); }); // layers hidden outside hide what was made from them
    (here.parent.frames || []).forEach(function (f) {
      if (f === here.frame) return;
      var dx = (f.ox - here.frame.ox) * F, dy = (f.oy - here.frame.oy) * F, b = B.frameBox(f);
      if (!b || b.x1 + dx < box.x0 || b.x0 + dx > box.x1 || b.y1 + dy < box.y0 || b.y0 + dy > box.y1) return;
      ctx.setTransform(s, 0, 0, s, tx + dx * s, ty + dy * s);
      B.render(ctx, f.doc, { scale: s, channels: E.channelValues(), onRefine: refine, background: false, hiddenUp: up });
    });
    ctx.setTransform(s, 0, 0, s, tx, ty);
    B.render(ctx, E.doc, { scale: s, channels: E.channelValues(), onRefine: refine, background: false, hiddenUp: up });
  }
  function render() {
    var ctx = V.ctx, sz = sizeCanvas(V.canvas), d = dpr();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!E.doc) { ctx.fillStyle = colors.bg; ctx.fillRect(0, 0, sz.w, sz.h); drawSideRulers(); return; }
    var key = contentKey(sz), rev = E.doc.__rev || 0;
    if (key !== cache.key) {
      var onlyView = cache.c && cache.doc === E.doc && cache.rev === rev && cache.cam && cache.ms > 60 && cache.c.width === sz.w && cache.c.height === sz.h;
      if (onlyView) {
        // heavy drawing, only the view moved: stretch the last picture now, redraw when the pointer rests
        var k = V.cam.s / cache.cam.s;
        ctx.fillStyle = colors.bg;
        ctx.fillRect(0, 0, sz.w, sz.h);
        ctx.setTransform(k, 0, 0, k, d * (V.cam.x - cache.cam.x * k), d * (V.cam.y - cache.cam.y * k));
        ctx.drawImage(cache.c, 0, 0);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        clearTimeout(settle);
        settle = setTimeout(function () { cache.key = ''; cache.rev = -1; V.draw(); }, 180);
        drawOverlays(ctx, d);
        return;
      }
      var t0 = performance.now();
      renderContent(sz);
      cache.ms = performance.now() - t0;
      cache.key = key; cache.rev = rev; cache.doc = E.doc; cache.cam = { x: V.cam.x, y: V.cam.y, s: V.cam.s };
    }
    ctx.drawImage(cache.c, 0, 0);
    drawOverlays(ctx, d);
  }
  function drawOverlays(ctx, d) {
    ctx.setTransform(d, 0, 0, d, 0, 0);
    drawGrid(ctx);
    drawGuides(ctx);
    drawRulers(ctx);
    drawSymmetry(ctx);
    drawBones(ctx);
    if (V.hover && E.selection.indexOf(V.hover) < 0) drawItemOutline(ctx, V.hover, colors.accent2, 1);
    if (V.tool && V.tool.overlay) { ctx.save(); V.tool.overlay(ctx, V); ctx.restore(); }
    drawSideRulers();
  }
  /** The document as drawn at the current view (for tests): ImageData of the cached content. */
  V.contentPixels = function () { return cache.c ? cache.c.getContext('2d').getImageData(0, 0, cache.c.width, cache.c.height) : null; };
  function drawOutlines(ctx, s) {
    ctx.lineWidth = 1 / s;
    ctx.strokeStyle = '#000';
    var rc = { values: E.channelValues(), boneCache: {} };
    E.vectorLayers().forEach(function (l) {
      if (l.visible === false) return;
      (function each(list, m) {
        list.forEach(function (it) {
          if (it.visible === false) return;
          if (it.type === 'group') return each(it.items || [], G.mul(m, it.tf || G.I()));
          if (it.type === 'mosaic' || it.type === 'smooth') { var b = it.type === 'mosaic' ? B.mosaicBounds(it.m) : { x0: 0, y0: 0, x1: it.sm.w, y1: it.sm.h }; ctx.save(); var mt = G.mul(m, it.tf || G.I()); ctx.transform(mt[0], mt[1], mt[2], mt[3], mt[4], mt[5]); ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.restore(); return; }
          var r = B.resolve(E.doc, it, rc);
          if (!r.subs.length) return;
          var t = G.mul(m, r.tf);
          ctx.save(); ctx.transform(t[0], t[1], t[2], t[3], t[4], t[5]); ctx.stroke(B.path2d(r.subs)); ctx.restore();
        });
      })(l.items || [], G.I());
    });
  }

  /** Stroke a polyline given in document coordinates, in screen space. */
  V.strokeDoc = function (ctx, flat, closed) {
    ctx.beginPath();
    for (var i = 0; i + 1 < flat.length; i += 2) {
      var p = V.toScreen(flat[i], flat[i + 1]);
      if (!i) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    if (closed) ctx.closePath();
    ctx.stroke();
  };
  /** Clip a long line to the view (so 1e5 px rulers draw fine). */
  function clipLine(flat) {
    var b = V.visibleDocBox(), pad = (b.x1 - b.x0) * 2;
    if (flat.length !== 4) return flat;
    var dx = flat[2] - flat[0], dy = flat[3] - flat[1], L = Math.hypot(dx, dy) || 1, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    var t = ((cx - flat[0]) * dx + (cy - flat[1]) * dy) / L, mx = flat[0] + dx / L * t, my = flat[1] + dy / L * t;
    var reach = pad + Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
    var t0 = Math.max(0, t - reach), t1 = Math.min(L, t + reach);
    if (t1 <= t0) return flat;
    void mx; void my;
    return [flat[0] + dx / L * t0, flat[1] + dy / L * t0, flat[0] + dx / L * t1, flat[1] + dy / L * t1];
  }
  V.handle = function (ctx, x, y, shape, color, size, filled) {
    var p = V.toScreen(x, y), r = size || 5;
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    else if (shape === 'diamond') { ctx.moveTo(p.x, p.y - r - 1); ctx.lineTo(p.x + r + 1, p.y); ctx.lineTo(p.x, p.y + r + 1); ctx.lineTo(p.x - r - 1, p.y); ctx.closePath(); }
    else ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
    ctx.fillStyle = filled ? color : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  };

  function drawGrid(ctx) {
    var g = E.doc.grid || {};
    if (!g.show || !(g.size > 0)) return;
    var step = g.size, b = V.visibleDocBox();
    while (step * V.cam.s < 6) step *= 2;
    ctx.save();
    ctx.strokeStyle = colors.muted;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = Math.floor(b.x0 / step) * step; x <= b.x1; x += step) { var p = V.toScreen(x, 0); ctx.moveTo(Math.round(p.x) + 0.5, 0); ctx.lineTo(Math.round(p.x) + 0.5, 1e5); }
    for (var y = Math.floor(b.y0 / step) * step; y <= b.y1; y += step) { var q = V.toScreen(0, y); ctx.moveTo(0, Math.round(q.y) + 0.5); ctx.lineTo(1e5, Math.round(q.y) + 0.5); }
    ctx.stroke();
    ctx.restore();
  }
  function drawGuides(ctx) {
    ctx.save();
    ctx.strokeStyle = colors.guide;
    ctx.lineWidth = 1;
    (E.doc.guides || []).forEach(function (gd) {
      var p = V.toScreen(gd.pos, gd.pos);
      ctx.beginPath();
      if (gd.axis === 'x') { ctx.moveTo(Math.round(p.x) + 0.5, 0); ctx.lineTo(Math.round(p.x) + 0.5, 1e5); }
      else { ctx.moveTo(0, Math.round(p.y) + 0.5); ctx.lineTo(1e5, Math.round(p.y) + 0.5); }
      ctx.stroke();
    });
    ctx.restore();
  }
  function drawRulers(ctx) {
    if (!V.showRulers) return;
    var box = V.visibleDocBox();
    E.layersOfType('guides').forEach(function (l) {
      if (l.visible === false) return;
      (l.rulers || []).forEach(function (r) {
        if (r.visible === false) return;
        var active = r === V.selRuler;
        ctx.save();
        ctx.strokeStyle = colors.ruler;
        ctx.globalAlpha = active ? 1 : 0.75;
        ctx.lineWidth = active ? 2 : 1.25;
        R.lines(r, box).forEach(function (line) { V.strokeDoc(ctx, clipLine(line), false); });
        if (r.kind === 'perspective') {
          if (r.grid) {
            ctx.globalAlpha = 0.2; ctx.lineWidth = 1;
            R.gridLines(r, box).forEach(function (line) { V.strokeDoc(ctx, line, false); });
          }
          // lines from the cursor to every vanishing point
          if (V.showPerspective && V.cursor && r.showLines !== false) {
            ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
            R.cursorLines(r, V.cursor.x, V.cursor.y).forEach(function (line) { V.strokeDoc(ctx, line, false); });
            ctx.setLineDash([]);
          }
          ctx.globalAlpha = 1;
          R.activeVps(r).forEach(function (vp) { V.handle(ctx, vp.x, vp.y, 'circle', colors.ruler, 4, true); });
        }
        if (r.kind === 'formula') {
          var err = R.formulaError(r);
          if (r.axes !== false) {
            ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
            var a = (r.rot || 0) * Math.PI / 180, L = 1e4;
            V.strokeDoc(ctx, clipLine([r.ox - Math.cos(a) * L, r.oy - Math.sin(a) * L, r.ox + Math.cos(a) * L, r.oy + Math.sin(a) * L]), false);
            V.strokeDoc(ctx, clipLine([r.ox + Math.sin(a) * L, r.oy - Math.cos(a) * L, r.ox - Math.sin(a) * L, r.oy + Math.cos(a) * L]), false);
          }
          if (err) { var p = V.toScreen(r.ox, r.oy); ctx.globalAlpha = 1; ctx.fillStyle = colors.accent; ctx.font = '12px sans-serif'; ctx.fillText(err, p.x + 8, p.y - 8); }
        }
        if (active || (V.tool && V.tool.id === 'ruler')) {
          ctx.globalAlpha = 1;
          R.handles(r).forEach(function (h) { V.handle(ctx, h.x, h.y, h.shape, colors.ruler, 5, h.key.indexOf('vp') === 0); });
        }
        ctx.restore();
      });
    });
  }
  function drawSymmetry(ctx) {
    E.layersOfType('symmetry').forEach(function (l) {
      if (l.visible === false) return;
      (l.axes || []).forEach(function (a) {
        if (a.visible === false) return;
        var active = a === V.selAxis, lines = Sy.lines(a);
        ctx.save();
        ctx.strokeStyle = colors.sym;
        ctx.globalAlpha = a.enabled === false ? 0.35 : active ? 1 : 0.8;
        ctx.lineWidth = active ? 2 : 1.25;
        ctx.setLineDash([8, 5]);
        lines.axis.forEach(function (line) { V.strokeDoc(ctx, line.length === 4 ? clipLine(line) : line, false); });
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1;
        lines.guides.forEach(function (line) { V.strokeDoc(ctx, line, false); });
        ctx.globalAlpha = 1;
        if (active || (V.tool && V.tool.id === 'symmetry')) Sy.handles(a).forEach(function (h) { V.handle(ctx, h.x, h.y, h.shape, colors.sym, h.key.indexOf('j:') === 0 ? 4 : 5, h.shape === 'diamond'); });
        ctx.restore();
      });
    });
  }
  /** Bone end points in the current pose: { head: {x,y}, tail: {x,y} } */
  V.bonePoints = function (layer, bone) {
    var mats = B.boneMatrices(layer), m = mats[bone.id];
    var head = G.apply(m.skin, bone.x, bone.y);
    var tail = G.apply(m.skin, bone.x + Math.cos(bone.angle || 0) * (bone.length || 0), bone.y + Math.sin(bone.angle || 0) * (bone.length || 0));
    return { head: head, tail: tail };
  };
  function drawBones(ctx) {
    E.layersOfType('skeleton').forEach(function (l) {
      if (l.visible === false) return;
      var mats = B.boneMatrices(l);
      (l.bones || []).forEach(function (b) {
        var m = mats[b.id];
        if (!m) return;
        var h = V.toScreen.apply(null, (function () { var q = G.apply(m.skin, b.x, b.y); return [q.x, q.y]; })());
        var q2 = G.apply(m.skin, b.x + Math.cos(b.angle || 0) * (b.length || 0), b.y + Math.sin(b.angle || 0) * (b.length || 0));
        var t = V.toScreen(q2.x, q2.y);
        var dx = t.x - h.x, dy = t.y - h.y, len = Math.hypot(dx, dy) || 1, w = Math.min(10, len * 0.18), nx = -dy / len * w, ny = dx / len * w;
        var mx = h.x + dx * 0.18, my = h.y + dy * 0.18;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(h.x, h.y); ctx.lineTo(mx + nx, my + ny); ctx.lineTo(t.x, t.y); ctx.lineTo(mx - nx, my - ny); ctx.closePath();
        ctx.fillStyle = b === V.selBone ? colors.bone : 'rgba(242,169,59,0.35)';
        ctx.strokeStyle = E.pose ? colors.accent : colors.bone;
        ctx.lineWidth = 1.5;
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(h.x, h.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = colors.bone; ctx.fill();
        ctx.restore();
      });
    });
  }
  /** Outline of an item in screen space (hover and selection). */
  function drawItemOutline(ctx, it, color, width) {
    var rc = { values: E.channelValues(), boneCache: {} };
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    var d = dpr();
    ctx.setTransform(d * V.cam.s, 0, 0, d * V.cam.s, d * V.cam.x, d * V.cam.y);
    (function each(x, m) {
      if (x.type === 'group') { (x.items || []).forEach(function (c) { each(c, G.mul(m, x.tf || G.I())); }); return; }
      if (x.type === 'mosaic' || x.type === 'smooth' || x.type === 'text') {
        var b = E.itemBounds(x);
        ctx.lineWidth = width / V.cam.s;
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        return;
      }
      var r = B.resolve(E.doc, x, rc), t = G.mul(m, r.tf);
      if (!r.subs.length) return;
      ctx.save();
      ctx.transform(t[0], t[1], t[2], t[3], t[4], t[5]);
      ctx.lineWidth = width / (V.cam.s * G.scaleOf(t));
      ctx.stroke(B.path2d(r.subs));
      ctx.restore();
    })(it, G.I());
    ctx.restore();
  }
  V.drawItemOutline = drawItemOutline;

  // ------------------------------------------------------------------ side rulers
  function drawSideRulers() {
    [V.top, V.left].forEach(function (c, vertical) {
      if (!c) return;
      var x = c.getContext('2d'), sz = sizeCanvas(c), d = dpr();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = colors.surface;
      x.fillRect(0, 0, sz.w, sz.h);
      x.setTransform(d, 0, 0, d, 0, 0);
      if (!E.doc) return;
      if (V.path.length) {
        // inside a frame the page's units would need dozens of digits: say how deep instead
        if (!vertical) { x.fillStyle = colors.muted; x.font = '11px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif'); x.textBaseline = 'middle'; x.fillText('Zoomed in ' + V.path.length + (V.path.length === 1 ? ' level' : ' levels') + ' (each 4096 times)', 8, sz.ch / 2); }
        return;
      }
      var unit = E.doc.canvas.unit || 'px', len = vertical ? sz.ch : sz.cw, thick = vertical ? sz.cw : sz.ch;
      var off = vertical ? V.cam.y : V.cam.x, from = -off / V.cam.s, to = (len - off) / V.cam.s;
      // the page itself is lighter
      var p0 = off, p1 = off + (vertical ? E.doc.canvas.height : E.doc.canvas.width) * V.cam.s;
      x.fillStyle = colors.bg;
      if (vertical) x.fillRect(0, Math.max(0, p0), thick, Math.max(0, Math.min(len, p1) - Math.max(0, p0))); else x.fillRect(Math.max(0, p0), 0, Math.max(0, Math.min(len, p1) - Math.max(0, p0)), thick);
      // the selection's extent
      var sb = E.selection.length ? E.selectionBounds() : null;
      if (sb) {
        x.fillStyle = colors.accent; x.globalAlpha = 0.25;
        var a = (vertical ? sb.y0 : sb.x0) * V.cam.s + off, b = (vertical ? sb.y1 : sb.x1) * V.cam.s + off;
        if (vertical) x.fillRect(0, a, thick, b - a); else x.fillRect(a, 0, b - a, thick);
        x.globalAlpha = 1;
      }
      var t = U.ticks(unit, V.cam.s, from, to, { major: E.doc.ticks && E.doc.ticks.major, minor: E.doc.ticks && E.doc.ticks.minor });
      x.strokeStyle = colors.muted; x.fillStyle = colors.text; x.lineWidth = 1;
      x.font = '10px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif');
      x.beginPath();
      var tick = function (pos, frac) {
        var s = Math.round(pos * V.cam.s + off) + 0.5;
        if (vertical) { x.moveTo(thick, s); x.lineTo(thick - thick * frac, s); } else { x.moveTo(s, thick); x.lineTo(s, thick - thick * frac); }
      };
      t.minor.forEach(function (p) { tick(p, 0.25); });
      t.half.forEach(function (p) { tick(p, 0.45); });
      t.major.forEach(function (m) { tick(m.pos, 1); });
      x.stroke();
      t.major.forEach(function (m) {
        var s = m.pos * V.cam.s + off;
        // the number starts just past its mark, so a minus sign is never hidden by the mark
        if (vertical) { x.save(); x.translate(thick - 4, s - 3); x.rotate(-Math.PI / 2); x.textAlign = 'left'; x.fillText(m.label, 0, 0); x.restore(); }
        else x.fillText(m.label, s + 3, 10);
      });
      if (V.cursor) {
        var cpos = (vertical ? V.cursor.y : V.cursor.x) * V.cam.s + off;
        x.strokeStyle = colors.accent; x.beginPath();
        if (vertical) { x.moveTo(0, cpos); x.lineTo(thick, cpos); } else { x.moveTo(cpos, 0); x.lineTo(cpos, thick); }
        x.stroke();
      }
    });
    var corner = document.getElementById('ruler-unit');
    if (corner && E.doc) corner.textContent = E.doc.canvas.unit || 'px';
  }
  /** Drag from a side ruler to place a guide; drop it back on the ruler to remove it. */
  function setupSideRulers() {
    [V.top, V.left].forEach(function (c, vertical) {
      if (!c) return;
      c.addEventListener('pointerdown', function (e) {
        if (!E.doc) return;
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
        E.begin('Add guide');
        E.touch(E.doc);
        E.doc.guides = (E.doc.guides || []).slice();
        var g = { axis: vertical ? 'x' : 'y', pos: 0 };
        E.doc.guides.push(g);
        var move = function (ev) {
          var p = V.toDoc(ev.clientX, ev.clientY);
          g.pos = Math.round((vertical ? p.x : p.y) * 100) / 100;
          V.cursor = p;
          E.changed('live');
        };
        var up = function (ev) {
          c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up);
          var r = V.rect(), inside = ev.clientX > r.left && ev.clientY > r.top;
          if (!inside) E.cancel(); else E.commit();
        };
        c.addEventListener('pointermove', move);
        c.addEventListener('pointerup', up);
        move(e);
      });
    });
  }
  /** A guide near a point (for moving/removing guides with the select tool). */
  V.guideAt = function (x, y) {
    var tol = 5 / V.cam.s, best = null;
    (E.doc.guides || []).forEach(function (g) { var d = Math.abs((g.axis === 'x' ? x : y) - g.pos); if (d < tol && (!best || d < best.d)) best = { g: g, d: d }; });
    return best ? best.g : null;
  };

  // ------------------------------------------------------------------ snapping
  /**
   * Snap a document point to the grid, guides and the page's edges and centre (within a few
   * screen pixels). Returns { x, y, snapped }.
   */
  V.snap = function (x, y, opts) {
    opts = opts || {};
    if (opts.off) return { x: x, y: y };
    var tol = 7 / V.cam.s, out = { x: x, y: y, snapped: false };
    var g = E.doc.grid || {};
    if (g.snap && g.size > 0) { out.x = Math.round(x / g.size) * g.size; out.y = Math.round(y / g.size) * g.size; out.snapped = true; }
    var xs = [0, E.doc.canvas.width / 2, E.doc.canvas.width], ys = [0, E.doc.canvas.height / 2, E.doc.canvas.height];
    (E.doc.guides || []).forEach(function (gd) { (gd.axis === 'x' ? xs : ys).push(gd.pos); });
    if (opts.points) opts.points.forEach(function (p) { xs.push(p.x); ys.push(p.y); });
    var bx = null, by = null;
    xs.forEach(function (v) { var d = Math.abs(v - x); if (d < tol && (bx === null || d < Math.abs(bx - x))) bx = v; });
    ys.forEach(function (v) { var d = Math.abs(v - y); if (d < tol && (by === null || d < Math.abs(by - y))) by = v; });
    if (bx !== null) { out.x = bx; out.snapped = true; }
    if (by !== null) { out.y = by; out.snapped = true; }
    return out;
  };

  // ------------------------------------------------------------------ hit testing
  var hitCtx = null;
  function hc() { if (!hitCtx) hitCtx = document.createElement('canvas').getContext('2d'); return hitCtx; }
  function hitItem(it, x, y, m, rc) {
    if (it.visible === false) return false;
    if (it.type === 'group') {
      var gm = G.mul(m, it.tf || G.I());
      for (var i = (it.items || []).length - 1; i >= 0; i--) if (hitItem(it.items[i], x, y, gm, rc)) return true;
      return false;
    }
    if (it.type === 'mosaic' || it.type === 'smooth' || it.type === 'text') {
      var b = E.itemBounds(it);
      if (!G.isIdentity(m)) { var inv = G.inv(m), q = G.apply(inv, x, y); x = q.x; y = q.y; }
      return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    }
    var r = B.resolve(E.doc, it, rc), st = r.style || {};
    if (!r.subs.length) return false;
    var t = G.mul(m, r.tf), c = hc(), p = B.path2d(r.subs);
    c.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
    if (st.fill && c.isPointInPath(p, x, y, st.rule === 'evenodd' ? 'evenodd' : 'nonzero')) return true;
    c.lineWidth = Math.max(st.stroke ? st.width || 0 : 0, 8 / (V.cam.s * G.scaleOf(t)));
    c.lineCap = 'round'; c.lineJoin = 'round';
    return c.isPointInStroke(p, x, y);
  }
  /** Topmost selectable item at a document point (in visible, unlocked layers). */
  V.itemAt = function (x, y, opts) {
    opts = opts || {};
    var rc = { values: E.channelValues(), boneCache: {} }, layers = E.vectorLayers();
    for (var li = layers.length - 1; li >= 0; li--) {
      var l = layers[li];
      if (l.visible === false || (l.locked && !opts.locked)) continue;
      if (opts.layer && l !== opts.layer) continue;
      for (var i = l.items.length - 1; i >= 0; i--) {
        var it = l.items[i];
        if (it.locked && !opts.locked) continue;
        if (hitItem(it, x, y, G.I(), rc)) return it;
      }
    }
    return null;
  };
  /** Items whose bounds touch (or lie inside, with `inside`) a document box. */
  V.itemsInBox = function (b, inside) {
    var out = [];
    E.vectorLayers().forEach(function (l) {
      if (l.visible === false || l.locked) return;
      l.items.forEach(function (it) {
        if (it.visible === false || it.locked) return;
        var ib = E.itemBounds(it);
        if (!isFinite(ib.x0)) return;
        var hit = inside ? ib.x0 >= b.x0 && ib.x1 <= b.x1 && ib.y0 >= b.y0 && ib.y1 <= b.y1 : !(ib.x1 < b.x0 || ib.x0 > b.x1 || ib.y1 < b.y0 || ib.y0 > b.y1);
        if (hit) out.push(it);
      });
    });
    return out;
  };
  /** A ruler handle near a screen point: { ruler, key, layer } or null. */
  V.rulerHandleAt = function (cx, cy) {
    var best = null;
    E.layersOfType('guides').forEach(function (l) {
      if (l.visible === false || l.locked) return;
      (l.rulers || []).forEach(function (r) {
        if (r.visible === false) return;
        R.handles(r).forEach(function (h) { var p = V.toScreen(h.x, h.y), d = Math.hypot(p.x - cx, p.y - cy); if (d < 10 && (!best || d < best.d)) best = { ruler: r, key: h.key, layer: l, d: d }; });
      });
    });
    return best;
  };
  V.axisHandleAt = function (cx, cy) {
    var best = null;
    E.layersOfType('symmetry').forEach(function (l) {
      if (l.visible === false || l.locked) return;
      (l.axes || []).forEach(function (a) {
        Sy.handles(a).forEach(function (h) { var p = V.toScreen(h.x, h.y), d = Math.hypot(p.x - cx, p.y - cy); if (d < 10 && (!best || d < best.d)) best = { axis: a, key: h.key, layer: l, d: d }; });
      });
    });
    return best;
  };
  /** A bone under a screen point: { bone, layer, part: 'head'|'tail'|'body' } */
  V.boneAt = function (cx, cy) {
    var best = null;
    E.layersOfType('skeleton').forEach(function (l) {
      if (l.visible === false || l.locked) return;
      (l.bones || []).forEach(function (b) {
        var pts = V.bonePoints(l, b), h = V.toScreen(pts.head.x, pts.head.y), t = V.toScreen(pts.tail.x, pts.tail.y);
        var dh = Math.hypot(h.x - cx, h.y - cy), dt = Math.hypot(t.x - cx, t.y - cy), ds = G.nearestOnSegment(cx, cy, h.x, h.y, t.x, t.y).d;
        var part = dt < 9 ? 'tail' : dh < 9 ? 'head' : ds < 7 ? 'body' : null;
        var d = Math.min(dh, dt, ds);
        if (part && (!best || d < best.d)) best = { bone: b, layer: l, part: part, d: d };
      });
    });
    return best;
  };

  // ------------------------------------------------------------------ pointers
  /**
   * One finger / mouse: the active tool. Two fingers: pan and pinch zoom (cancels a stroke).
   * Middle button or Space: pan. Wheel: zoom at the pointer (Shift: scroll sideways).
   */
  function setupPointers() {
    var c = V.canvas, pts = new Map(), pinch = null, panning = null, toolDown = false, spaceDown = false;
    function info(e) {
      var p = V.toDoc(e.clientX, e.clientY), r = V.rect();
      return { x: p.x, y: p.y, sx: e.clientX - r.left, sy: e.clientY - r.top, cx: e.clientX, cy: e.clientY, pressure: e.pointerType === 'mouse' ? 0.5 : (e.pressure || 0.5), type: e.pointerType, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, button: e.button, detail: e.detail, ev: e };
    }
    c.addEventListener('pointerdown', function (e) {
      c.focus();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
      if (pts.size === 2) {
        if (toolDown && V.tool && V.tool.cancel) V.tool.cancel();
        toolDown = false; V.busy = false;
        var a = Array.from(pts.values());
        pinch = { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx: (a[0].x + a[1].x) / 2, my: (a[0].y + a[1].y) / 2 };
        return;
      }
      if (pts.size > 2) return;
      if (e.button === 1 || spaceDown || (V.tool && V.tool.id === 'hand')) { panning = { x: e.clientX, y: e.clientY }; c.style.cursor = 'grabbing'; e.preventDefault(); return; }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (V.tool && V.tool.down) { toolDown = true; V.busy = true; V.tool.down(info(e)); }
      e.preventDefault();
    });
    c.addEventListener('pointermove', function (e) {
      var p = info(e);
      V.cursor = { x: p.x, y: p.y };
      E.emit('cursor', V.cursor);
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        var a = Array.from(pts.values()), dd = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
        V.cam.x += mx - pinch.mx; V.cam.y += my - pinch.my;
        V.zoomAt(mx, my, dd / (pinch.d || dd));
        pinch = { d: dd, mx: mx, my: my };
        return;
      }
      if (panning) { V.cam.x += e.clientX - panning.x; V.cam.y += e.clientY - panning.y; panning = { x: e.clientX, y: e.clientY }; V.reframe(); V.changed(); return; }
      if (toolDown && V.tool && V.tool.move) V.tool.move(p);
      else if (V.tool && V.tool.hover) V.tool.hover(p);
      V.draw();
    });
    function end(e) {
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) pinch = null; return; }
      if (panning) { panning = null; c.style.cursor = ''; V.updateCursor(); return; }
      if (toolDown) { toolDown = false; if (V.tool && V.tool.up) V.tool.up(info(e)); V.busy = false; V.reframe(); }
    }
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', function (e) { pts.delete(e.pointerId); pinch = null; panning = null; if (toolDown && V.tool && V.tool.cancel) V.tool.cancel(); toolDown = false; V.busy = false; });
    c.addEventListener('pointerleave', function () { if (!toolDown) { V.cursor = null; V.hover = null; V.draw(); } });
    c.addEventListener('dblclick', function (e) { if (V.tool && V.tool.dblclick) V.tool.dblclick(info(e)); });
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      if (e.shiftKey && !e.ctrlKey) { V.cam.x -= e.deltaY + e.deltaX; V.reframe(); V.changed(); return; }
      V.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    }, { passive: false });
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('keydown', function (e) {
      if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '') && !e.target.isContentEditable) { if (!spaceDown) { spaceDown = true; c.style.cursor = 'grab'; } e.preventDefault(); }
    });
    document.addEventListener('keyup', function (e) { if (e.code === 'Space') { spaceDown = false; c.style.cursor = ''; V.updateCursor(); } });
  }
  V.updateCursor = function () { V.canvas.style.cursor = (V.tool && V.tool.cursor) || 'default'; };
  V.setTool = function (t) {
    if (V.tool && V.tool.deactivate) V.tool.deactivate();
    V.tool = t;
    if (t && t.activate) t.activate();
    V.updateCursor();
    V.draw();
  };

  root.BGView = V;
})(typeof self !== 'undefined' ? self : this);
