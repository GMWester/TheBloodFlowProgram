/*!
 * BloodGraphics tools. Licensed GPL-2.0-only.
 * Each tool: { id, name, shortcut, icon, cursor, options(el), down(p), move(p), up(p), hover(p),
 * cancel(), dblclick(p), key(e) -> handled, overlay(ctx, V), activate(), deactivate() }.
 * p = { x, y (document), sx, sy (view px), pressure, type, shift, alt, ctrl }.
 * Drawing tools follow rulers (hold Alt to draw freely) and show symmetric images live.
 */
(function (root) {
  'use strict';
  var E = root.BGEditor, V = root.BGView, B = root.BGSI, G = root.BGeom, R = root.BGRulers, Sy = root.BGSym;
  var T = { list: [], byId: {}, opts: { sides: 6, inner: 0.5, radius: 0, smooth: 2, font: 'sans-serif', size: 48, weight: 400, italic: false, align: 'left', textColor: '#1e1e1eff', rulerKind: 'perspective', symKind: 'mirror', symMode: 'joints' } };
  function add(t) { T.list.push(t); T.byId[t.id] = t; return t; }
  T.get = function (id) { return T.byId[id]; };
  function toast(t, err) { if (root.BloodFlow) BloodFlow.toast(t, err ? { kind: 'error' } : undefined); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
  /** Style for new shapes: fill + stroke from the current style. */
  /*
   * Sizes "on the screen" (E.sizeOnScreen): a width means screen pixels at the zoom it is drawn
   * at, so lines and brushes keep their look however far in (or out) the view is: zoomed in far
   * enough (infinite zoom) they become as small as wanted.
   */
  function pageWidth(w) { return E.sizeOnScreen ? w / V.cam.s : w; }
  T.pageWidth = pageWidth;
  function newStyle(kind) {
    var s = Object.assign({}, E.style);
    if (kind === 'stroke') { s.fill = null; if (!s.stroke) s.stroke = '#1e1e1eff'; if (!(s.width > 0)) s.width = 2; }
    if (kind === 'brush') { s.fill = s.stroke || s.fill || '#1e1e1eff'; s.stroke = null; s.width = 0; }
    if (s.width > 0) s.width = pageWidth(s.width);
    return s;
  }
  function brushWidth() { return pageWidth(E.style.width > 0 ? E.style.width * 3 : 8); }

  // ------------------------------------------------------------------ ruler and symmetry helpers
  function activeRulers() {
    if (!V.showRulers) return [];
    var out = [];
    E.layersOfType('guides').forEach(function (l) { if (l.visible !== false) (l.rulers || []).forEach(function (r) { if (r.visible !== false && r.snap !== false) out.push(r); }); });
    return out;
  }
  /** The ruler a stroke starting at p follows (null with Alt or without rulers). */
  T.rulerFor = function (p) {
    if (p.alt) return null;
    var r = R.pick(activeRulers(), p.x, p.y, 14 / V.cam.s);
    return r ? R.snapper(r, p.x, p.y, 12 / V.cam.s) : null;
  };
  /** The ruler a stroke starting at p follows (Alt: none). */
  T.rulerAt = function (p) {
    if (p.alt) return null;
    return R.pick(activeRulers(), p.x, p.y, 14 / V.cam.s);
  };
  /**
   * Points of a stroke along its ruler: the direction (for straight and perspective rulers)
   * comes from the whole stroke so far, not its first wobble.
   */
  function snapStroke(s) {
    if (!s.ruler) return s.raw.slice();
    var n = s.raw.length, ex = s.raw[n - 2], ey = s.raw[n - 1];
    // the farthest point from the start decides the direction
    var fx = ex, fy = ey, fd = -1;
    for (var i = 0; i < n; i += 2) { var d = dist(s.raw[0], s.raw[1], s.raw[i], s.raw[i + 1]); if (d > fd) { fd = d; fx = s.raw[i]; fy = s.raw[i + 1]; } }
    var snap = R.snapper(s.ruler, s.raw[0], s.raw[1], Math.min(12 / V.cam.s, fd * 0.5 || 1e-6));
    snap(fx, fy);
    var out = [];
    for (var j = 0; j < n; j += 2) { var q = snap(s.raw[j], s.raw[j + 1]); out.push(q.x, q.y); }
    return out;
  }
  /** The symmetry axis of the layer new drawing goes into. */
  function drawAxis() {
    var l = E.activeLayer();
    if (!l || l.type !== 'vector' || !l.sym) return null;
    var a = B.findAxis(E.doc, l.sym);
    return a && a.enabled !== false ? a : null;
  }
  /** Draw a polyline [x, y, ...] and its symmetric images (screen overlay). */
  function strokePreview(ctx, flat, color, width, closed, fill) {
    var a = drawAxis(), lines = [flat];
    if (a && flat.length >= 4) {
      if (Sy.isLinear(a)) Sy.matrices(a).forEach(function (m) { var o = new Float64Array(flat.length); for (var i = 0; i < flat.length; i += 2) { var q = G.apply(m, flat[i], flat[i + 1]); o[i] = q.x; o[i + 1] = q.y; } lines.push(o); });
      else Sy.mapPolyline(a, flat).forEach(function (o) { lines.push(o); });
    }
    lines.forEach(function (l, k) {
      ctx.save();
      ctx.globalAlpha = k ? 0.55 : 1;
      if (fill) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        for (var i = 0; i + 1 < l.length; i += 2) { var p = V.toScreen(l[i], l[i + 1]); if (!i) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
        ctx.closePath(); ctx.fill();
      } else {
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        V.strokeDoc(ctx, l, closed);
      }
      ctx.restore();
    });
  }

  // ------------------------------------------------------------------ select / transform
  var HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  function handlePoints(b) {
    var cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    return { nw: [b.x0, b.y0], n: [cx, b.y0], ne: [b.x1, b.y0], e: [b.x1, cy], se: [b.x1, b.y1], s: [cx, b.y1], sw: [b.x0, b.y1], w: [b.x0, cy] };
  }
  function selHandleAt(p) {
    if (!E.selection.length) return null;
    var b = E.selectionBounds();
    if (!b) return null;
    var hp = handlePoints(b), best = null;
    HANDLES.forEach(function (h) { var s = V.toScreen(hp[h][0], hp[h][1]), d = dist(s.x, s.y, p.sx, p.sy); if (d < 10 && (!best || d < best.d)) best = { h: h, d: d }; });
    var top = V.toScreen((b.x0 + b.x1) / 2, b.y0);
    if (dist(top.x, top.y - 26, p.sx, p.sy) < 10) return { h: 'rotate' };
    return best;
  }
  var sel = { mode: null };
  add({
    id: 'select', name: 'Select and move', shortcut: 'v', icon: 'i-select', cursor: 'default',
    hover: function (p) {
      var h = selHandleAt(p);
      V.canvas.style.cursor = h ? (h.h === 'rotate' ? 'grab' : (h.h === 'n' || h.h === 's') ? 'ns-resize' : (h.h === 'e' || h.h === 'w') ? 'ew-resize' : (h.h === 'nw' || h.h === 'se') ? 'nwse-resize' : 'nesw-resize') : V.guideAt(p.x, p.y) ? 'move' : 'default';
      V.hover = h ? null : V.itemAt(p.x, p.y);
    },
    down: function (p) {
      sel = { mode: null, start: p };
      var h = selHandleAt(p);
      if (h) {
        var b = E.selectionBounds();
        sel.mode = h.h === 'rotate' ? 'rotate' : 'scale';
        sel.handle = h.h; sel.box = b;
        sel.items = E.selection.slice();
        E.begin(sel.mode === 'rotate' ? 'Rotate' : 'Scale');
        sel.items.forEach(E.touch);
        sel.tfs = sel.items.map(function (it) { return (it.tf || G.I()).slice(); });
        return;
      }
      var it = V.itemAt(p.x, p.y);
      if (!it) {
        var g = V.guideAt(p.x, p.y);
        if (g) { sel.mode = 'guide'; E.begin('Move guide'); E.touch(E.doc); E.doc.guides = E.doc.guides.map(function (x) { return x === g ? (sel.guide = Object.assign({}, x)) : x; }); return; }
        sel.mode = 'marquee';
        if (!p.shift) E.deselect();
        return;
      }
      if (p.shift) { E.select([it], 'toggle'); if (E.selection.indexOf(it) < 0) return; }
      else if (E.selection.indexOf(it) < 0) E.select([it]);
      sel.mode = 'move';
      E.begin(p.alt ? 'Duplicate' : 'Move');
      if (p.alt) {
        var copies = E.selection.map(function (x) { var c = E.cloneItem(x), pp = E.parentOf(x); E.touch(pp.owner); pp.list.splice(pp.list.indexOf(x) + 1, 0, c); return c; });
        E.select(copies);
      }
      sel.items = E.selection.slice();
      sel.items.forEach(E.touch);
      sel.tfs = sel.items.map(function (x) { return (x.tf || G.I()).slice(); });
      sel.box = E.selectionBounds();
    },
    move: function (p) {
      var s = sel.start;
      if (sel.mode === 'move') {
        var dx = p.x - s.x, dy = p.y - s.y;
        if (p.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        if (sel.box) {
          // snap the moved box's edges or centre to guides, grid and the page
          var b = sel.box, xs = [b.x0 + dx, (b.x0 + b.x1) / 2 + dx, b.x1 + dx], ys = [b.y0 + dy, (b.y0 + b.y1) / 2 + dy, b.y1 + dy], bx = 0, by = 0, fx = false, fy = false;
          xs.forEach(function (x) { var q = V.snap(x, 0); if (!fx && q.snapped && q.x !== x) { bx = q.x - x; fx = true; } });
          ys.forEach(function (y) { var q = V.snap(0, y); if (!fy && q.snapped && q.y !== y) { by = q.y - y; fy = true; } });
          if (Math.abs(bx) * V.cam.s < 7) dx += bx;
          if (Math.abs(by) * V.cam.s < 7) dy += by;
        }
        sel.items.forEach(function (it, i) { it.tf = G.mul(G.translate(dx, dy), sel.tfs[i]); });
        E.changed('live');
      } else if (sel.mode === 'scale') {
        var bb = sel.box, h = sel.handle, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
        var ax = p.alt ? cx : h.indexOf('w') >= 0 ? bb.x1 : bb.x0, ay = p.alt ? cy : h.indexOf('n') >= 0 ? bb.y1 : bb.y0;
        var ox = h.indexOf('w') >= 0 ? bb.x0 : bb.x1, oy = h.indexOf('n') >= 0 ? bb.y0 : bb.y1;
        var sx = h === 'n' || h === 's' ? 1 : (p.x - ax) / ((ox - ax) || 1e-9), sy = h === 'e' || h === 'w' ? 1 : (p.y - ay) / ((oy - ay) || 1e-9);
        if (p.shift && h.length === 2) { var k = Math.max(Math.abs(sx), Math.abs(sy)); sx = k * (sx < 0 ? -1 : 1); sy = k * (sy < 0 ? -1 : 1); }
        if (Math.abs(sx) < 1e-4) sx = 1e-4; if (Math.abs(sy) < 1e-4) sy = 1e-4;
        var m = G.scale(sx, sy, ax, ay);
        sel.items.forEach(function (it, i) { it.tf = G.mul(m, sel.tfs[i]); });
        E.changed('live');
      } else if (sel.mode === 'rotate') {
        var c2x = (sel.box.x0 + sel.box.x1) / 2, c2y = (sel.box.y0 + sel.box.y1) / 2;
        var a = Math.atan2(p.y - c2y, p.x - c2x) - Math.atan2(s.y - c2y, s.x - c2x);
        if (p.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        sel.angle = a;
        var rm = G.rotate(a, c2x, c2y);
        sel.items.forEach(function (it, i) { it.tf = G.mul(rm, sel.tfs[i]); });
        E.changed('live');
      } else if (sel.mode === 'marquee') {
        sel.box2 = { x0: Math.min(s.x, p.x), y0: Math.min(s.y, p.y), x1: Math.max(s.x, p.x), y1: Math.max(s.y, p.y) };
        V.draw();
      } else if (sel.mode === 'guide') {
        sel.guide.pos = Math.round((sel.guide.axis === 'x' ? p.x : p.y) * 100) / 100;
        E.changed('live');
      }
    },
    up: function (p) {
      if (sel.mode === 'move' || sel.mode === 'scale' || sel.mode === 'rotate') {
        if (sel.mode === 'move' && dist(p.sx, p.sy, sel.start.sx, sel.start.sy) < 2 && !p.alt) E.cancel();
        else E.commit();
      } else if (sel.mode === 'marquee') {
        if (sel.box2) E.select(V.itemsInBox(sel.box2), p.shift ? 'add' : null);
      } else if (sel.mode === 'guide') {
        var r = V.rect();
        if (p.cx < r.left || p.cy < r.top) { E.doc.guides = E.doc.guides.filter(function (g) { return g !== sel.guide; }); }
        E.commit();
      }
      sel = { mode: null };
      V.draw();
    },
    cancel: function () { if (E.inTransaction()) E.cancel(); sel = { mode: null }; },
    dblclick: function (p) {
      var it = V.itemAt(p.x, p.y);
      if (!it) return;
      if (it.type === 'text') { T.editText(it); return; }
      if (it.type === 'group') { var inner = (it.items || [])[it.items.length - 1]; if (inner) E.select([inner]); return; }
      if (it.type !== 'mosaic' && it.type !== 'smooth') { E.select([it]); root.BGApp && root.BGApp.setTool('node'); }
    },
    key: function (e) {
      var step = e.shiftKey ? 10 : 1, k = e.key;
      if (k === 'ArrowLeft') { E.moveSelection(-step, 0, 'Nudge'); return true; }
      if (k === 'ArrowRight') { E.moveSelection(step, 0, 'Nudge'); return true; }
      if (k === 'ArrowUp') { E.moveSelection(0, -step, 'Nudge'); return true; }
      if (k === 'ArrowDown') { E.moveSelection(0, step, 'Nudge'); return true; }
      return false;
    },
    overlay: function (ctx) {
      if (sel.mode === 'marquee' && sel.box2) {
        var a = V.toScreen(sel.box2.x0, sel.box2.y0), b = V.toScreen(sel.box2.x1, sel.box2.y1);
        ctx.fillStyle = 'rgba(229,72,77,0.08)'; ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--bf-accent') || '#e5484d';
        ctx.setLineDash([4, 3]); ctx.lineWidth = 1; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y); ctx.setLineDash([]);
      }
      selectionOverlay(ctx, true);
    }
  });
  function accent() { return (getComputedStyle(document.documentElement).getPropertyValue('--bf-accent') || '#e5484d').trim(); }
  function selectionOverlay(ctx, handles) {
    if (!E.selection.length) return;
    E.selection.forEach(function (it) { V.drawItemOutline(ctx, it, accent(), 1); });
    var b = E.selectionBounds();
    if (!b) return;
    var a = V.toScreen(b.x0, b.y0), c = V.toScreen(b.x1, b.y1);
    ctx.save();
    ctx.strokeStyle = accent(); ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(c.x - a.x), Math.round(c.y - a.y));
    ctx.setLineDash([]);
    if (handles) {
      var hp = handlePoints(b);
      HANDLES.forEach(function (h) { V.handle(ctx, hp[h][0], hp[h][1], 'square', accent(), 4); });
      var top = V.toScreen((b.x0 + b.x1) / 2, b.y0);
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(top.x, top.y - 20); ctx.strokeStyle = accent(); ctx.stroke();
      ctx.beginPath(); ctx.arc(top.x, top.y - 26, 5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
      if (sel.mode === 'rotate' && sel.angle !== undefined) { ctx.fillStyle = accent(); ctx.font = '12px sans-serif'; ctx.fillText(Math.round(sel.angle * 180 / Math.PI) + '°', top.x + 10, top.y - 30); }
    }
    ctx.restore();
  }
  T.selectionOverlay = selectionOverlay;

  // ------------------------------------------------------------------ nodes
  var nd = { item: null, sel: new Set(), mode: null };
  function nodeTarget() {
    var it = E.selection[E.selection.length - 1];
    return it && (it.type === 'path' || it.type === 'rect' || it.type === 'ellipse' || it.type === 'polygon' || it.type === 'star' || it.type === 'line') ? it : null;
  }
  /** Working nodes of the edited item: flat list of { s, i, node } (key nodes while editing a shape key). */
  function workNodes(it) {
    var out = [];
    if (E.keyEdit) {
      var kn = E.keyNodes(it, E.keyEdit), k = 0;
      (it.subs || []).forEach(function (sub, si) { sub.nodes.forEach(function (n, ni) { out.push({ s: si, i: ni, node: kn[k++] }); }); });
      out.key = kn;
      return out;
    }
    (it.subs || []).forEach(function (sub, si) { sub.nodes.forEach(function (n, ni) { out.push({ s: si, i: ni, node: n }); }); });
    return out;
  }
  function ensurePath(it) {
    if (it.type === 'path') return it;
    var p = E.toPath([it])[0];
    E.select([p]);
    return p;
  }
  function nodeScreen(it, x, y) { var q = G.apply(it.tf || G.I(), x, y); return V.toScreen(q.x, q.y); }
  function toLocal(it, x, y) { return G.apply(G.inv(it.tf || G.I()), x, y); }
  function nodeHit(it, p) {
    var best = null, wn = workNodes(it);
    wn.forEach(function (w, k) {
      var n = w.node, key = w.s + ':' + w.i;
      if (nd.sel.has(key)) {
        [['in', n.ix, n.iy], ['out', n.ox, n.oy]].forEach(function (h) {
          if (Math.abs(h[1] - n.x) < 1e-9 && Math.abs(h[2] - n.y) < 1e-9) return;
          var s = nodeScreen(it, h[1], h[2]), d = dist(s.x, s.y, p.sx, p.sy);
          if (d < 8 && (!best || d < best.d)) best = { kind: h[0], w: w, k: k, d: d - 0.5 };
        });
      }
      var s2 = nodeScreen(it, n.x, n.y), d2 = dist(s2.x, s2.y, p.sx, p.sy);
      if (d2 < 8 && (!best || d2 < best.d)) best = { kind: 'node', w: w, k: k, d: d2 };
    });
    return best;
  }
  function writeBack(it, wn) { if (E.keyEdit) E.setKeyNodes(it, E.keyEdit, wn.key); E.dirtyItem(it); }
  add({
    id: 'node', name: 'Edit points', shortcut: 'a', icon: 'i-node', cursor: 'default',
    activate: function () { nd.item = nodeTarget(); nd.sel = new Set(); },
    hover: function (p) { V.hover = null; var it = nodeTarget(); V.canvas.style.cursor = it && nodeHit(it, p) ? 'pointer' : 'default'; },
    down: function (p) {
      nd.start = p;
      var it = nodeTarget();
      if (it && it.bind && it.bind.weights) { toast('Unbind this shape from its skeleton to edit its points'); return; }
      var hit = it ? nodeHit(it, p) : null;
      if (hit) {
        if (it.type !== 'path') { E.begin('Edit points'); it = ensurePath(it); hit = nodeHit(it, p); if (!hit) return; }
        var key = hit.w.s + ':' + hit.w.i;
        if (hit.kind === 'node') {
          if (p.shift) { if (nd.sel.has(key)) nd.sel.delete(key); else nd.sel.add(key); }
          else if (!nd.sel.has(key)) { nd.sel = new Set([key]); }
        }
        nd.mode = hit.kind === 'node' ? 'nodes' : 'handle';
        nd.handle = hit;
        nd.item = it;
        if (!E.inTransaction()) E.begin(nd.mode === 'handle' ? 'Edit handle' : 'Move points');
        E.touch(it);
        nd.wn = workNodes(it);
        nd.orig = nd.wn.map(function (w) { return G.cloneNode(w.node); });
        V.draw();
        return;
      }
      var other = V.itemAt(p.x, p.y);
      if (other && other !== it) { E.select([other]); nd.sel = new Set(); nd.item = other; nd.mode = null; return; }
      if (it && other === it && p.detail >= 2) return; // double click inserts (dblclick handler)
      nd.mode = 'marquee';
      nd.box = null;
    },
    move: function (p) {
      var it = nd.item;
      if (nd.mode === 'nodes' && it) {
        var a = toLocal(it, nd.start.x, nd.start.y), b = toLocal(it, p.x, p.y), dx = b.x - a.x, dy = b.y - a.y;
        nd.wn.forEach(function (w, k) {
          if (!nd.sel.has(w.s + ':' + w.i)) return;
          var o = nd.orig[k], n = w.node;
          n.x = o.x + dx; n.y = o.y + dy; n.ix = o.ix + dx; n.iy = o.iy + dy; n.ox = o.ox + dx; n.oy = o.oy + dy;
        });
        writeBack(it, nd.wn);
        E.changed('live');
      } else if (nd.mode === 'handle' && it) {
        var q = toLocal(it, p.x, p.y), w = nd.handle.w, n = w.node, o = nd.orig[nd.handle.k];
        var out = nd.handle.kind === 'out';
        if (out) { n.ox = q.x; n.oy = q.y; } else { n.ix = q.x; n.iy = q.y; }
        var t = p.alt ? 0 : n.t || 0;
        if (t === 2) { if (out) { n.ix = 2 * n.x - n.ox; n.iy = 2 * n.y - n.oy; } else { n.ox = 2 * n.x - n.ix; n.oy = 2 * n.y - n.iy; } }
        else if (t === 1) {
          var hx = out ? n.ox - n.x : n.ix - n.x, hy = out ? n.oy - n.y : n.iy - n.y, hl = Math.hypot(hx, hy) || 1;
          var other2 = out ? Math.hypot(o.ix - o.x, o.iy - o.y) : Math.hypot(o.ox - o.x, o.oy - o.y);
          if (out) { n.ix = n.x - hx / hl * other2; n.iy = n.y - hy / hl * other2; } else { n.ox = n.x - hx / hl * other2; n.oy = n.y - hy / hl * other2; }
        }
        if (p.alt) n.t = 0;
        writeBack(it, nd.wn);
        E.changed('live');
      } else if (nd.mode === 'marquee') {
        nd.box = { x0: Math.min(nd.start.x, p.x), y0: Math.min(nd.start.y, p.y), x1: Math.max(nd.start.x, p.x), y1: Math.max(nd.start.y, p.y) };
        V.draw();
      }
    },
    up: function (p) {
      if (nd.mode === 'nodes' || nd.mode === 'handle') {
        if (dist(p.sx, p.sy, nd.start.sx, nd.start.sy) < 1) E.cancel(); else E.commit();
      } else if (nd.mode === 'marquee') {
        var it = nodeTarget();
        if (nd.box && it) {
          if (!p.shift) nd.sel = new Set();
          workNodes(it).forEach(function (w) { var q = G.apply(it.tf || G.I(), w.node.x, w.node.y); if (q.x >= nd.box.x0 && q.x <= nd.box.x1 && q.y >= nd.box.y0 && q.y <= nd.box.y1) nd.sel.add(w.s + ':' + w.i); });
        } else if (!nd.box && !V.itemAt(p.x, p.y)) { nd.sel = new Set(); if (!p.shift) E.deselect(); }
        nd.box = null;
      }
      nd.mode = null;
      V.draw();
    },
    cancel: function () { if (E.inTransaction()) E.cancel(); nd.mode = null; },
    dblclick: function (p) {
      var it = nodeTarget();
      if (!it || E.keyEdit) return;
      E.begin('Add point');
      it = ensurePath(it);
      var q = toLocal(it, p.x, p.y), best = null;
      it.subs.forEach(function (sub, si) {
        G.segments(sub).forEach(function (c, ci) {
          var r = G.bezNearest(c[0], c[1], c[2], c[3], q.x, q.y);
          if (!best || r.d < best.d) best = { si: si, ci: ci, t: r.t, d: r.d, c: c };
        });
      });
      if (!best || best.d * V.cam.s > 12) { E.cancel(); return; }
      E.touch(it);
      var sub = it.subs[best.si], parts = G.bezSplit(best.c[0], best.c[1], best.c[2], best.c[3], best.t);
      var a = sub.nodes[best.ci], b = sub.nodes[(best.ci + 1) % sub.nodes.length];
      a.ox = parts[0][1].x; a.oy = parts[0][1].y;
      var nn = { x: parts[0][3].x, y: parts[0][3].y, ix: parts[0][2].x, iy: parts[0][2].y, ox: parts[1][1].x, oy: parts[1][1].y, t: 1 };
      b.ix = parts[1][2].x; b.iy = parts[1][2].y;
      sub.nodes.splice(best.ci + 1, 0, nn);
      E.dirtyItem(it);
      E.commit();
      nd.sel = new Set([best.si + ':' + (best.ci + 1)]);
    },
    key: function (e) {
      if (e.key === 'Delete' || e.key === 'Backspace') { T.deleteNodes(); return true; }
      return false;
    },
    overlay: function (ctx) {
      var it = nodeTarget();
      E.selection.forEach(function (x) { V.drawItemOutline(ctx, x, accent(), 1); });
      if (!it) return;
      var wn = workNodes(it), col = accent();
      ctx.save();
      ctx.lineWidth = 1;
      wn.forEach(function (w) {
        var n = w.node, key = w.s + ':' + w.i, s = nodeScreen(it, n.x, n.y);
        if (nd.sel.has(key)) {
          [[n.ix, n.iy], [n.ox, n.oy]].forEach(function (h) {
            if (Math.abs(h[0] - n.x) < 1e-9 && Math.abs(h[1] - n.y) < 1e-9) return;
            var hs = nodeScreen(it, h[0], h[1]);
            ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(hs.x, hs.y); ctx.stroke();
            ctx.beginPath(); ctx.arc(hs.x, hs.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
          });
        }
        ctx.beginPath();
        if ((n.t || 0) === 0) ctx.rect(s.x - 4, s.y - 4, 8, 8); else ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = nd.sel.has(key) ? col : '#fff'; ctx.strokeStyle = col; ctx.fill(); ctx.stroke();
      });
      if (nd.box) { var a = V.toScreen(nd.box.x0, nd.box.y0), b = V.toScreen(nd.box.x1, nd.box.y1); ctx.setLineDash([4, 3]); ctx.strokeStyle = col; ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); }
      ctx.restore();
    }
  });
  T.nodeSelection = function () { return nd.sel; };
  /** Set the type of the selected points: 0 corner, 1 smooth, 2 symmetric. */
  T.setNodeType = function (t) {
    var it = nodeTarget();
    if (!it || !nd.sel.size) return;
    E.begin('Point type');
    it = ensurePath(it);
    E.touch(it);
    it.subs.forEach(function (sub, si) {
      sub.nodes.forEach(function (n, ni) {
        if (!nd.sel.has(si + ':' + ni)) return;
        n.t = t;
        if (t === 0) return;
        // give the point handles along the direction between its neighbours
        var prev = sub.nodes[(ni - 1 + sub.nodes.length) % sub.nodes.length], next = sub.nodes[(ni + 1) % sub.nodes.length];
        var dx = next.x - prev.x, dy = next.y - prev.y, l = Math.hypot(dx, dy) || 1;
        var li = Math.hypot(n.ix - n.x, n.iy - n.y) || Math.hypot(prev.x - n.x, prev.y - n.y) / 3, lo = Math.hypot(n.ox - n.x, n.oy - n.y) || Math.hypot(next.x - n.x, next.y - n.y) / 3;
        if (t === 2) li = lo = (li + lo) / 2;
        n.ix = n.x - dx / l * li; n.iy = n.y - dy / l * li; n.ox = n.x + dx / l * lo; n.oy = n.y + dy / l * lo;
      });
    });
    E.dirtyItem(it);
    E.commit();
  };
  T.deleteNodes = function () {
    var it = nodeTarget();
    if (!it || !nd.sel.size || E.keyEdit) return;
    E.begin('Delete points');
    it = ensurePath(it);
    E.touch(it);
    it.subs = it.subs.map(function (sub, si) { return { closed: sub.closed, nodes: sub.nodes.filter(function (n, ni) { return !nd.sel.has(si + ':' + ni); }) }; }).filter(function (s) { return s.nodes.length >= 2; });
    if (!it.subs.length) E.removeItems([it]);
    E.dirtyItem(it);
    E.commit();
    nd.sel = new Set();
  };
  /** Open a closed path at the selected point, or close an open path. */
  T.toggleClosed = function () {
    var it = nodeTarget();
    if (!it) return;
    E.begin('Open / close path');
    it = ensurePath(it);
    E.touch(it);
    it.subs.forEach(function (s) { s.closed = !s.closed; });
    E.dirtyItem(it);
    E.commit();
  };

  // ------------------------------------------------------------------ pen
  var pen = null;
  function finishPen(close) {
    if (!pen) return;
    var it = pen.item;
    if (it.subs[0].nodes.length < 2) { E.cancel(); pen = null; V.draw(); return; }
    if (close) it.subs[0].closed = true;
    E.dirtyItem(it);
    E.commit();
    E.select([it]);
    pen = null;
  }
  add({
    id: 'pen', name: 'Pen (curves)', shortcut: 'p', icon: 'i-pen', cursor: 'crosshair',
    deactivate: function () { finishPen(false); },
    down: function (p) {
      var q = V.snap(p.x, p.y);
      if (pen && pen.snap) { var sq = pen.snap(p.x, p.y); q = { x: sq.x, y: sq.y }; }
      if (pen) {
        var first = pen.item.subs[0].nodes[0], fs = V.toScreen(first.x, first.y);
        if (pen.item.subs[0].nodes.length > 2 && dist(fs.x, fs.y, p.sx, p.sy) < 9) { finishPen(true); return; }
      } else {
        E.begin('Pen');
        var item = { id: B.nextId(E.doc), type: 'path', name: 'Path', visible: true, style: newStyle(), subs: [{ closed: false, nodes: [] }] };
        E.addItem(item);
        pen = { item: item };
      }
      var n = G.node(q.x, q.y, 0);
      pen.item.subs[0].nodes.push(n);
      pen.cur = n; pen.down = true;
      // the next point follows the ruler through this one
      pen.snap = T.rulerFor({ x: q.x, y: q.y, alt: p.alt });
      E.dirtyItem(pen.item);
      E.changed('live');
    },
    move: function (p) {
      if (!pen || !pen.down) return;
      var n = pen.cur;
      if (dist(n.x, n.y, p.x, p.y) * V.cam.s < 3) return;
      n.ox = p.x; n.oy = p.y; n.ix = 2 * n.x - p.x; n.iy = 2 * n.y - p.y; n.t = 2;
      E.dirtyItem(pen.item);
      E.changed('live');
    },
    up: function () { if (pen) pen.down = false; },
    hover: function (p) { V.hover = null; if (pen) { pen.mouse = pen.snap ? pen.snap(p.x, p.y) : p; } },
    dblclick: function () { if (pen) { var nodes = pen.item.subs[0].nodes; if (nodes.length > 2) { nodes.pop(); } finishPen(false); } },
    cancel: function () { if (pen) { E.cancel(); pen = null; } },
    key: function (e) {
      if (!pen) return false;
      if (e.key === 'Enter') { finishPen(false); return true; }
      if (e.key === 'Escape') { finishPen(false); return true; }
      if (e.key === 'Backspace') { var nodes = pen.item.subs[0].nodes; nodes.pop(); if (!nodes.length) { E.cancel(); pen = null; } else E.dirtyItem(pen.item); E.changed('live'); return true; }
      return false;
    },
    overlay: function (ctx) {
      if (!pen) return;
      var nodes = pen.item.subs[0].nodes, col = accent();
      if (pen.mouse && nodes.length) {
        var last = nodes[nodes.length - 1];
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = col; ctx.lineWidth = 1;
        V.strokeDoc(ctx, [last.x, last.y, pen.mouse.x, pen.mouse.y], false); ctx.restore();
      }
      var flat = [];
      G.flattenPath(pen.item.subs, 0.5).forEach(function (f) { for (var i = 0; i < f.length; i++) flat.push(f[i]); });
      if (drawAxis()) strokePreview(ctx, flat, col, 1, false);
      nodes.forEach(function (n, i) { V.handle(ctx, n.x, n.y, i ? 'square' : 'circle', col, 4, i === 0); });
      var cur = pen.cur;
      if (cur && (cur.t || 0) === 2) { V.handle(ctx, cur.ox, cur.oy, 'circle', col, 3); V.handle(ctx, cur.ix, cur.iy, 'circle', col, 3); }
    }
  });

  // ------------------------------------------------------------------ pencil and brush
  var stroke = null;
  function strokeDown(p) {
    stroke = { raw: [p.x, p.y], pts: [p.x, p.y], pr: [p.pressure || 0.5], ruler: T.rulerAt(p) };
    stroke.snap = !!stroke.ruler;
  }
  function strokeMove(p) {
    if (!stroke) return;
    var n = stroke.raw.length;
    if (dist(stroke.raw[n - 2], stroke.raw[n - 1], p.x, p.y) * V.cam.s < 1.5) return;
    stroke.raw.push(p.x, p.y); stroke.pr.push(p.pressure || 0.5);
    stroke.pts = snapStroke(stroke);
    V.draw();
  }
  /** Outline of a brush stroke with pressure: a closed polygon [x, y, ...]. */
  function brushOutline(pts, pr, width) {
    var n = pts.length / 2, left = [], right = [];
    if (n < 2) { // a dot
      var out = [], r = width / 2;
      for (var k = 0; k < 16; k++) out.push(pts[0] + Math.cos(k / 16 * Math.PI * 2) * r, pts[1] + Math.sin(k / 16 * Math.PI * 2) * r);
      return out;
    }
    for (var i = 0; i < n; i++) {
      var a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      var dx = pts[b * 2] - pts[a * 2], dy = pts[b * 2 + 1] - pts[a * 2 + 1], l = Math.hypot(dx, dy) || 1;
      var w = width / 2 * (0.15 + 0.85 * Math.min(1, (pr[i] || 0.5) * 1.6));
      left.push(pts[i * 2] - dy / l * w, pts[i * 2 + 1] + dx / l * w);
      right.push(pts[i * 2] + dy / l * w, pts[i * 2 + 1] - dx / l * w);
    }
    var poly = left.slice();
    // round end cap
    var ex = pts[(n - 1) * 2], ey = pts[(n - 1) * 2 + 1], ew = Math.hypot(left[(n - 1) * 2] - ex, left[(n - 1) * 2 + 1] - ey), ea = Math.atan2(left[(n - 1) * 2 + 1] - ey, left[(n - 1) * 2] - ex);
    for (var c = 1; c < 8; c++) poly.push(ex + Math.cos(ea - Math.PI * c / 8) * ew, ey + Math.sin(ea - Math.PI * c / 8) * ew);
    for (var j = n - 1; j >= 0; j--) poly.push(right[j * 2], right[j * 2 + 1]);
    var sx = pts[0], sy = pts[1], sw = Math.hypot(right[0] - sx, right[1] - sy), sa = Math.atan2(right[1] - sy, right[0] - sx);
    for (var c2 = 1; c2 < 8; c2++) poly.push(sx + Math.cos(sa - Math.PI * c2 / 8) * sw, sy + Math.sin(sa - Math.PI * c2 / 8) * sw);
    return poly;
  }
  function finishStroke(kind) {
    if (!stroke) return;
    var s = stroke;
    stroke = null;
    var tol = Math.max(0.05, T.opts.smooth) / V.cam.s; // screen pixels, at any zoom
    var item;
    if (kind === 'brush') {
      var poly = brushOutline(s.pts, s.pr, brushWidth());
      var simple = G.simplify(poly, tol * 0.5);
      item = { type: 'path', name: 'Brush stroke', style: newStyle('brush'), subs: [{ closed: true, nodes: G.fitNodes(simple.concat([simple[0], simple[1]]), tol, true) }] };
    } else {
      if (s.pts.length < 4) return;
      var simple2 = s.snap ? s.pts : G.simplify(s.pts, tol * 0.5);
      item = { type: 'path', name: 'Pencil stroke', style: newStyle('stroke'), subs: [{ closed: false, nodes: G.fitNodes(simple2, s.snap ? 0.25 : tol, false) }] };
    }
    E.begin(kind === 'brush' ? 'Brush' : 'Pencil');
    E.addItem(item);
    E.commit();
  }
  add({
    id: 'pencil', name: 'Pencil (freehand lines)', shortcut: 'n', icon: 'i-pencil', cursor: 'crosshair',
    down: strokeDown, move: strokeMove, up: function () { finishStroke('pencil'); }, cancel: function () { stroke = null; },
    hover: function () { V.hover = null; },
    overlay: function (ctx) { if (stroke) strokePreview(ctx, stroke.pts, E.style.stroke ? B.css(E.style.stroke) : '#000', Math.max(1, pageWidth(E.style.width || 2) * V.cam.s), false); }
  });
  add({
    id: 'brush', name: 'Brush (pressure)', shortcut: 'b', icon: 'i-brush', cursor: 'crosshair',
    down: strokeDown, move: strokeMove, up: function () { finishStroke('brush'); }, cancel: function () { stroke = null; },
    hover: function () { V.hover = null; },
    overlay: function (ctx) {
      if (!stroke) return;
      strokePreview(ctx, brushOutline(stroke.pts, stroke.pr, brushWidth()), null, 1, true, E.style.stroke ? B.css(E.style.stroke) : '#000');
    }
  });

  // ------------------------------------------------------------------ shapes
  var shape = null;
  function shapeGeometry(kind, a, b, p) {
    var x0 = a.x, y0 = a.y, x1 = b.x, y1 = b.y;
    if (p.shift && kind !== 'line') { var d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)); x1 = x0 + d * (x1 < x0 ? -1 : 1); y1 = y0 + d * (y1 < y0 ? -1 : 1); }
    if (p.shift && kind === 'line') { var ang = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 12)) * (Math.PI / 12), L = dist(x0, y0, x1, y1); x1 = x0 + Math.cos(ang) * L; y1 = y0 + Math.sin(ang) * L; }
    if (p.alt && kind !== 'line') { x0 = 2 * a.x - x1; y0 = 2 * a.y - y1; }
    var bx = Math.min(x0, x1), by = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    if (kind === 'rect') return { x: bx, y: by, w: w, h: h, r: T.opts.radius || 0 };
    if (kind === 'ellipse') return { cx: bx + w / 2, cy: by + h / 2, rx: w / 2, ry: h / 2 };
    if (kind === 'polygon' || kind === 'star') return { cx: bx + w / 2, cy: by + h / 2, r: Math.max(w, h) / 2, sides: T.opts.sides, points: T.opts.sides, inner: T.opts.inner, rot: -90 };
    return { x1: x0, y1: y0, x2: x1, y2: y1 };
  }
  function shapeTool(kind, name, key, icon) {
    add({
      id: kind, name: name, shortcut: key, icon: icon, cursor: 'crosshair',
      hover: function () { V.hover = null; },
      down: function (p) {
        var q = V.snap(p.x, p.y);
        shape = { kind: kind, a: { x: q.x, y: q.y }, item: null, snap: kind === 'line' ? T.rulerFor(p) : null, startS: p };
      },
      move: function (p) {
        if (!shape) return;
        var q = shape.snap ? shape.snap(p.x, p.y) : V.snap(p.x, p.y);
        if (!shape.item) {
          if (dist(p.sx, p.sy, shape.startS.sx, shape.startS.sy) < 3) return;
          E.begin('Add ' + name.toLowerCase());
          shape.item = E.addItem(Object.assign({ id: B.nextId(E.doc), type: kind === 'star' ? 'star' : kind, name: name, visible: true, style: newStyle(kind === 'line' ? 'stroke' : null) }, shapeGeometry(kind, shape.a, q, p)));
        } else Object.assign(shape.item, shapeGeometry(kind, shape.a, q, p));
        E.changed('live');
      },
      up: function (p) {
        if (!shape) return;
        if (!shape.item) {
          // a tap makes a shape of a standard size
          var s = 100 / Math.max(V.cam.s, 0.01) * 0.5;
          var a = { x: shape.a.x - s, y: shape.a.y - s }, b = { x: shape.a.x + s, y: shape.a.y + s };
          E.begin('Add ' + name.toLowerCase());
          shape.item = E.addItem(Object.assign({ id: B.nextId(E.doc), type: kind, name: name, visible: true, style: newStyle(kind === 'line' ? 'stroke' : null) }, shapeGeometry(kind, kind === 'line' ? shape.a : a, kind === 'line' ? { x: shape.a.x + s * 2, y: shape.a.y } : b, p)));
        }
        E.commit();
        E.select([shape.item]);
        shape = null;
      },
      cancel: function () { if (shape && shape.item) E.cancel(); shape = null; },
      overlay: function (ctx) { if (shape && shape.item && drawAxis()) { var f = []; G.flattenPath(B.baseGeometry(shape.item), 0.5).forEach(function (x) { for (var i = 0; i < x.length; i++) f.push(x[i]); }); strokePreview(ctx, f, accent(), 1, kind !== 'line'); } }
    });
  }
  shapeTool('rect', 'Rectangle', 'r', 'i-rect');
  shapeTool('ellipse', 'Ellipse', 'e', 'i-ellipse');
  shapeTool('polygon', 'Polygon', 'g', 'i-polygon');
  shapeTool('star', 'Star', 's', 'i-star');
  shapeTool('line', 'Line', 'l', 'i-line');

  // ------------------------------------------------------------------ text
  var editor = null;
  T.editText = function (it, at) {
    T.closeText();
    var isNew = !it;
    var x = it ? it.x : at.x, y = it ? it.y : at.y;
    var ta = document.createElement('textarea');
    ta.className = 'text-edit';
    ta.value = it ? it.text || '' : '';
    var size = it ? it.size || 32 : T.opts.size, s = V.toScreen(x, y), m = it && it.tf ? G.apply(it.tf, x, y) : null;
    if (m) s = V.toScreen(m.x, m.y);
    ta.style.left = s.x + 'px';
    ta.style.top = (s.y - size * V.cam.s * 0.9) + 'px';
    ta.style.fontSize = Math.max(8, size * V.cam.s) + 'px';
    ta.style.fontFamily = it ? it.font || T.opts.font : T.opts.font;
    ta.style.fontWeight = it ? it.weight || 400 : T.opts.weight;
    ta.style.color = B.css((it && it.style && it.style.fill) || T.opts.textColor);
    V.stage.appendChild(ta);
    ta.focus();
    setTimeout(function () { if (document.activeElement !== ta) ta.focus(); }, 0);
    editor = { ta: ta, item: it, isNew: isNew, at: { x: x, y: y } };
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); T.closeText(); }
      e.stopPropagation();
    });
    ta.addEventListener('blur', function () { setTimeout(T.closeText, 0); });
  };
  T.closeText = function () {
    if (!editor) return;
    var ed = editor;
    editor = null;
    var text = ed.ta.value;
    ed.ta.remove();
    if (ed.isNew) {
      if (!text.trim()) return;
      E.begin('Add text');
      var st = Object.assign({}, E.style, { fill: T.opts.textColor, stroke: null, width: 0 });
      var it = E.addItem({ id: B.nextId(E.doc), type: 'text', name: text.split('\n')[0].slice(0, 30), visible: true, x: ed.at.x, y: ed.at.y, text: text, font: T.opts.font, size: T.opts.size, weight: T.opts.weight, italic: T.opts.italic, align: T.opts.align, style: st });
      E.commit();
      E.select([it]);
    } else if (text !== ed.item.text) {
      if (!text.trim()) { E.begin('Delete text'); E.removeItems([ed.item]); E.commit(); return; }
      E.setItem(ed.item, { text: text, name: text.split('\n')[0].slice(0, 30) }, 'Edit text');
    }
  };
  add({
    id: 'text', name: 'Text', shortcut: 't', icon: 'i-text', cursor: 'text',
    hover: function () { V.hover = null; },
    down: function (p) {
      var it = V.itemAt(p.x, p.y);
      if (it && it.type === 'text') { T.editText(it); return; }
      T.editText(null, V.snap(p.x, p.y));
    },
    deactivate: function () { T.closeText(); }
  });

  // ------------------------------------------------------------------ eyedropper
  /** Colour of the converted-picture shape at a point. */
  function mosaicColorAt(it, x, y) {
    var q = G.apply(G.inv(it.tf || G.I()), x, y), m = it.m;
    var px = Math.floor(q.x), py = Math.floor(q.y), found = null;
    for (var s = m.colors.length - 1; s >= 0 && !found; s--) {
      var loops = B.mosaicLoops(m, s), w = 0;
      loops.forEach(function (l) {
        for (var i = 0, n = l.length / 2; i < n; i++) {
          var ax = l[i * 2], ay = l[i * 2 + 1], bx = l[((i + 1) % n) * 2], by = l[((i + 1) % n) * 2 + 1];
          if (ay <= py + 0.5) { if (by > py + 0.5 && (bx - ax) * (py + 0.5 - ay) - (px + 0.5 - ax) * (by - ay) > 0) w++; }
          else if (by <= py + 0.5 && (bx - ax) * (py + 0.5 - ay) - (px + 0.5 - ax) * (by - ay) < 0) w--;
        }
      });
      if (w) found = B.packedHex(m.colors[s]);
    }
    return found;
  }
  add({
    id: 'eyedropper', name: 'Pick a colour', shortcut: 'i', icon: 'i-eyedropper', cursor: 'copy',
    hover: function (p) { V.hover = V.itemAt(p.x, p.y); },
    down: function (p) {
      var it = V.itemAt(p.x, p.y);
      if (!it) return;
      if (it.type === 'mosaic' || it.type === 'smooth') {
        var q = G.apply(G.inv(it.tf || G.I()), p.x, p.y);
        var c = it.type === 'mosaic' ? mosaicColorAt(it, p.x, p.y) : B.smoothColorAt(it.sm, q.x, q.y);
        if (c) { if (p.alt) E.applyStyle({ stroke: c }, 'Pick colour'); else E.applyStyle({ fill: c }, 'Pick colour'); }
        return;
      }
      var st = clone(it.style || {});
      if (p.shift || E.selection.length) E.applyStyle(st, 'Pick style'); else { Object.assign(E.style, st); E.emit('style'); }
      toast('Picked the style of ' + (it.name || it.type));
    }
  });

  // ------------------------------------------------------------------ hand and zoom
  add({ id: 'hand', name: 'Move the view', shortcut: 'h', icon: 'i-hand', cursor: 'grab' });
  var zoomBox = null;
  add({
    id: 'zoom', name: 'Zoom', shortcut: 'z', icon: 'i-zoom', cursor: 'zoom-in',
    down: function (p) { zoomBox = { a: p, b: p }; },
    move: function (p) { if (zoomBox) { zoomBox.b = p; V.draw(); } },
    up: function (p) {
      if (!zoomBox) return;
      var a = zoomBox.a, b = zoomBox.b;
      zoomBox = null;
      if (dist(a.sx, a.sy, b.sx, b.sy) > 8) V.zoomTo({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
      else V.zoomAt(p.cx, p.cy, p.alt || p.shift ? 0.5 : 2);
    },
    overlay: function (ctx) { if (zoomBox) { var a = V.toScreen(zoomBox.a.x, zoomBox.a.y), b = V.toScreen(zoomBox.b.x, zoomBox.b.y); ctx.strokeStyle = accent(); ctx.setLineDash([4, 3]); ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); } }
  });

  // ------------------------------------------------------------------ rulers
  var rt = null;
  function rulerUnder(p) {
    var best = null;
    E.layersOfType('guides').forEach(function (l) {
      if (l.visible === false) return;
      (l.rulers || []).forEach(function (r) {
        if (r.visible === false) return;
        var d = r.kind === 'perspective' ? Math.min.apply(null, R.activeVps(r).map(function (vp) { return dist(vp.x, vp.y, p.x, p.y); }).concat([R.distance(Object.assign({}, r, { kind: 'line', x1: r.hx1, y1: r.hy1, x2: r.hx2, y2: r.hy2, infinite: true }), p.x, p.y)])) : R.distance(r, p.x, p.y);
        if (d * V.cam.s < 8 && (!best || d < best.d)) best = { r: r, l: l, d: d };
      });
    });
    return best;
  }
  T.rulerLayerOf = function (r) { var f = null; E.layersOfType('guides').forEach(function (l) { if ((l.rulers || []).indexOf(r) >= 0) f = l; }); return f; };
  add({
    id: 'ruler', name: 'Rulers (perspective, straight, curved, formula)', shortcut: 'u', icon: 'i-ruler', cursor: 'crosshair',
    hover: function (p) { V.hover = null; V.canvas.style.cursor = V.rulerHandleAt(p.sx, p.sy) ? 'move' : 'crosshair'; },
    down: function (p) {
      var h = V.rulerHandleAt(p.sx, p.sy);
      if (h) {
        V.selRuler = h.ruler;
        E.begin('Edit ruler');
        E.touch(h.ruler);
        rt = { mode: 'handle', r: h.ruler, key: h.key, start: clone(h.ruler) };
        E.emit('rulers');
        return;
      }
      var u = rulerUnder(p);
      if (u) { V.selRuler = u.r; rt = null; E.emit('rulers'); V.draw(); return; }
      var kind = T.opts.rulerKind, l = E.layerFor('guides', 'Rulers');
      E.begin('Add ruler');
      var r = R.create(kind, p.x, p.y, 600 / V.cam.s);
      if (kind === 'line' || kind === 'curve') { r.x1 = r.x2 = p.x; r.y1 = r.y2 = p.y; }
      if (kind === 'ellipse') { r.cx = p.x; r.cy = p.y; r.rx = r.ry = 1; }
      if (kind === 'formula') { r.ox = p.x; r.oy = p.y; }
      if (kind === 'perspective') { r.hx1 = r.hx2 = p.x; r.hy1 = r.hy2 = p.y; }
      E.touch(l);
      l.rulers = (l.rulers || []).concat([r]);
      V.selRuler = r;
      rt = { mode: 'create', r: r, a: p };
      E.emit('rulers');
    },
    move: function (p) {
      if (!rt) return;
      var r = rt.r;
      if (rt.mode === 'handle') { R.dragHandle(r, rt.key, p.x, p.y, rt.start); E.changed('live'); return; }
      var a = rt.a;
      if (r.kind === 'line' || r.kind === 'curve') { r.x2 = p.x; r.y2 = p.y; }
      else if (r.kind === 'ellipse') { r.rx = Math.max(1, Math.abs(p.x - a.x)); r.ry = Math.max(1, Math.abs(p.y - a.y)); if (p.shift) r.ry = r.rx; }
      else if (r.kind === 'formula') { r.unit = Math.max(2, dist(a.x, a.y, p.x, p.y)); }
      else if (r.kind === 'perspective') {
        r.hx2 = p.x; r.hy2 = p.y;
        var L = dist(r.hx1, r.hy1, r.hx2, r.hy2);
        if (L > 1) {
          var ux = (r.hx2 - r.hx1) / L, uy = (r.hy2 - r.hy1) / L;
          if (r.points === 1) { r.vps[0] = { x: (r.hx1 + r.hx2) / 2, y: (r.hy1 + r.hy2) / 2 }; }
          else { r.vps[0] = { x: r.hx1, y: r.hy1 }; r.vps[1] = { x: r.hx2, y: r.hy2 }; }
          r.vps[2] = { x: (r.hx1 + r.hx2) / 2 + uy * L * 1.4, y: (r.hy1 + r.hy2) / 2 - ux * L * 1.4 };
          if (r.vps[2].y < r.hy1) r.vps[2] = { x: (r.hx1 + r.hx2) / 2 - uy * L * 1.4, y: (r.hy1 + r.hy2) / 2 + ux * L * 1.4 };
        }
      }
      E.changed('live');
    },
    up: function (p) {
      if (!rt) return;
      if (rt.mode === 'create' && dist(p.sx, p.sy, rt.a.sx, rt.a.sy) < 4) {
        // a tap places a ruler of a standard size
        var r = rt.r, d = R.create(r.kind, rt.a.x, rt.a.y, 600 / V.cam.s);
        Object.keys(d).forEach(function (k) { if (k !== 'id') r[k] = d[k]; });
      }
      E.commit();
      rt = null;
      E.emit('rulers');
    },
    cancel: function () { if (rt) E.cancel(); rt = null; },
    key: function (e) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && V.selRuler) { T.deleteRuler(V.selRuler); return true; }
      return false;
    }
  });
  T.deleteRuler = function (r) {
    var l = T.rulerLayerOf(r);
    if (!l) return;
    E.begin('Delete ruler');
    E.touch(l);
    l.rulers = l.rulers.filter(function (x) { return x !== r; });
    E.commit();
    if (V.selRuler === r) V.selRuler = null;
    E.emit('rulers');
  };

  // ------------------------------------------------------------------ symmetry axes
  var sym = null;
  T.axisLayerOf = function (a) { var f = null; E.layersOfType('symmetry').forEach(function (l) { if ((l.axes || []).indexOf(a) >= 0) f = l; }); return f; };
  T.selJoint = null;
  function useAxis(a) {
    // the layer you draw on follows the new axis
    var l = E.drawLayer();
    if (l && !l.sym) { E.touch(l); l.sym = a.id; }
  }
  add({
    id: 'symmetry', name: 'Symmetry axes', shortcut: 'y', icon: 'i-symmetry', cursor: 'crosshair',
    hover: function (p) { V.hover = null; V.canvas.style.cursor = V.axisHandleAt(p.sx, p.sy) ? 'move' : 'crosshair'; },
    down: function (p) {
      var h = V.axisHandleAt(p.sx, p.sy), a = V.selAxis;
      var mode = T.opts.symMode;
      if (h) {
        V.selAxis = h.axis;
        if (h.key.indexOf('j:') === 0) T.selJoint = h.key.slice(2);
        if (h.axis.kind === 'skeleton' && mode === 'fan' && h.key.indexOf('j:') === 0) {
          // choose which joints get lines from the convergence points
          E.begin('Convergence lines');
          E.touch(h.axis);
          var cv = h.axis.converge = h.axis.converge || { left: null, right: null, joints: [] }, id = h.key.slice(2);
          cv.joints = cv.joints.indexOf(id) >= 0 ? cv.joints.filter(function (x) { return x !== id; }) : h.axis.spine.filter(function (x) { return x === id || cv.joints.indexOf(x) >= 0; });
          E.commit();
          E.emit('symmetry');
          return;
        }
        E.begin('Edit symmetry');
        E.touch(h.axis);
        sym = { mode: 'handle', a: h.axis, key: h.key, start: clone(h.axis) };
        E.emit('symmetry');
        return;
      }
      if (a && a.kind === 'skeleton' && T.opts.symKind === 'skeleton') {
        if (mode === 'left' || mode === 'right') {
          E.begin('Convergence point');
          E.touch(a);
          a.converge = a.converge || { left: null, right: null, joints: [] };
          a.converge[mode] = { x: p.x, y: p.y };
          if (!a.converge.joints.length) a.converge.joints = a.spine.slice();
          E.commit(); E.emit('symmetry');
          return;
        }
        if (mode === 'joints') {
          E.begin('Add joint');
          E.touch(a);
          var j = Sy.addJoint(a, p.x, p.y, T.selJoint || a.spine[a.spine.length - 1], p.alt);
          T.selJoint = j.id;
          useAxis(a);
          E.commit(); E.emit('symmetry');
          return;
        }
      }
      var kind = T.opts.symKind, l = E.layerFor('symmetry', 'Symmetry');
      E.begin('Add symmetry');
      var ax;
      if (kind === 'skeleton') { ax = Sy.create('skeleton', p.x, p.y, 400 / V.cam.s); ax.joints = [{ id: 'j' + Date.now().toString(36), x: p.x, y: p.y }]; ax.spine = [ax.joints[0].id]; T.selJoint = ax.joints[0].id; T.opts.symMode = 'joints'; }
      else ax = Sy.create(kind, p.x, p.y, 400 / V.cam.s);
      if (kind === 'mirror') { ax.x1 = ax.x2 = p.x; ax.y1 = ax.y2 = p.y; }
      E.touch(l);
      l.axes = (l.axes || []).concat([ax]);
      useAxis(ax);
      V.selAxis = ax;
      sym = { mode: 'create', a: ax, p0: p };
      E.emit('symmetry');
    },
    move: function (p) {
      if (!sym) return;
      if (sym.mode === 'handle') { Sy.dragHandle(sym.a, sym.key, p.x, p.y, sym.start); E.changed('live'); return; }
      if (sym.a.kind === 'mirror') { sym.a.x2 = p.x; sym.a.y2 = p.y; if (p.shift) { var dx = p.x - sym.a.x1, dy = p.y - sym.a.y1; if (Math.abs(dx) > Math.abs(dy)) sym.a.y2 = sym.a.y1; else sym.a.x2 = sym.a.x1; } }
      E.changed('live');
    },
    up: function (p) {
      if (!sym) return;
      if (sym.mode === 'create' && sym.a.kind === 'mirror' && dist(p.sx, p.sy, sym.p0.sx, sym.p0.sy) < 4) { sym.a.y1 = sym.p0.y - 300 / V.cam.s; sym.a.y2 = sym.p0.y + 300 / V.cam.s; }
      E.commit();
      sym = null;
      E.emit('symmetry');
    },
    cancel: function () { if (sym) E.cancel(); sym = null; },
    key: function (e) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && V.selAxis) {
        if (V.selAxis.kind === 'skeleton' && T.selJoint) { E.begin('Delete joint'); E.touch(V.selAxis); Sy.removeJoint(V.selAxis, T.selJoint); T.selJoint = null; E.commit(); }
        else T.deleteAxis(V.selAxis);
        E.emit('symmetry');
        return true;
      }
      return false;
    }
  });
  T.deleteAxis = function (a) {
    var l = T.axisLayerOf(a);
    if (!l) return;
    E.begin('Delete symmetry');
    E.touch(l);
    l.axes = l.axes.filter(function (x) { return x !== a; });
    E.vectorLayers().forEach(function (v) { if (v.sym === a.id) { E.touch(v); delete v.sym; } });
    E.commit();
    if (V.selAxis === a) V.selAxis = null;
  };

  // ------------------------------------------------------------------ bones
  var bt = null;
  add({
    id: 'bone', name: 'Skeleton (bones and posing)', shortcut: 'k', icon: 'i-bone', cursor: 'crosshair',
    hover: function (p) { V.hover = null; V.canvas.style.cursor = V.boneAt(p.sx, p.sy) ? (E.pose ? 'grab' : 'move') : 'crosshair'; },
    down: function (p) {
      var hit = V.boneAt(p.sx, p.sy);
      if (E.pose) {
        if (!hit) return;
        V.selBone = hit.bone;
        var pts = V.bonePoints(hit.layer, hit.bone);
        E.begin('Pose');
        E.touch(hit.bone);
        bt = { mode: p.shift && !hit.bone.parent ? 'posemove' : 'pose', b: hit.bone, l: hit.layer, head: pts.head, a0: Math.atan2(p.y - pts.head.y, p.x - pts.head.x), pose: Object.assign({ rot: 0, tx: 0, ty: 0 }, hit.bone.pose || {}), p0: p };
        E.emit('bones');
        return;
      }
      if (hit && (hit.part !== 'tail' || p.alt)) {
        // drag a bone's head or body to move it; Alt-drag its tip to turn and stretch it
        V.selBone = hit.bone;
        E.begin('Move bone');
        E.touch(hit.bone);
        bt = { mode: hit.part === 'head' ? 'head' : hit.part === 'tail' ? 'tail' : 'body', b: hit.bone, l: hit.layer, p0: p, start: clone(hit.bone) };
        E.emit('bones');
        return;
      }
      // a new bone (from the tip of the bone under the pointer, if any)
      var l = E.layerFor('skeleton', 'Skeleton'), parent = hit && hit.part === 'tail' ? hit.bone : null;
      var start = parent ? V.bonePoints(hit.layer, parent).tail : V.snap(p.x, p.y);
      if (parent && hit.layer !== l) l = hit.layer;
      E.begin('Add bone');
      E.touch(l);
      var b = { id: B.uid('b'), name: 'Bone ' + ((l.bones || []).length + 1), x: start.x, y: start.y, angle: 0, length: 0 };
      if (parent) b.parent = parent.id;
      l.bones = (l.bones || []).concat([b]);
      V.selBone = b;
      bt = { mode: 'create', b: b, l: l, p0: p };
      E.emit('bones');
    },
    move: function (p) {
      if (!bt) return;
      var b = bt.b;
      if (bt.mode === 'create' || bt.mode === 'tail') { b.angle = Math.atan2(p.y - b.y, p.x - b.x); b.length = dist(b.x, b.y, p.x, p.y); if (p.shift) b.angle = Math.round(b.angle / (Math.PI / 12)) * (Math.PI / 12); }
      else if (bt.mode === 'head' || bt.mode === 'body') {
        var dx = p.x - bt.p0.x, dy = p.y - bt.p0.y;
        b.x = bt.start.x + dx; b.y = bt.start.y + dy;
        if (bt.mode === 'head') { var ex = bt.start.x + Math.cos(bt.start.angle) * bt.start.length, ey = bt.start.y + Math.sin(bt.start.angle) * bt.start.length; b.angle = Math.atan2(ey - b.y, ex - b.x); b.length = dist(b.x, b.y, ex, ey); }
      } else if (bt.mode === 'pose') {
        var a = Math.atan2(p.y - bt.head.y, p.x - bt.head.x) - bt.a0;
        if (p.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        b.pose = Object.assign({}, bt.pose, { rot: bt.pose.rot + a });
      } else if (bt.mode === 'posemove') {
        var r0 = -(b.angle || 0), ddx = p.x - bt.p0.x, ddy = p.y - bt.p0.y;
        b.pose = Object.assign({}, bt.pose, { tx: bt.pose.tx + ddx * Math.cos(r0) - ddy * Math.sin(r0), ty: bt.pose.ty + ddx * Math.sin(r0) + ddy * Math.cos(r0) });
      }
      E.changed('live');
    },
    up: function () {
      if (!bt) return;
      if (bt.mode === 'create' && bt.b.length * V.cam.s < 4) { E.cancel(); }
      else E.commit();
      bt = null;
      E.emit('bones');
    },
    cancel: function () { if (bt) E.cancel(); bt = null; },
    key: function (e) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && V.selBone && !E.pose) {
        var b = V.selBone, l = null;
        E.layersOfType('skeleton').forEach(function (x) { if ((x.bones || []).indexOf(b) >= 0) l = x; });
        if (!l) return true;
        E.begin('Delete bone');
        E.touch(l);
        l.bones = l.bones.filter(function (x) { return x !== b; }).map(function (x) { if (x.parent === b.id) { E.touch(x); x.parent = b.parent; } return x; });
        E.commit();
        V.selBone = null;
        E.emit('bones');
        return true;
      }
      return false;
    }
  });

  root.BGTools = T;
})(typeof self !== 'undefined' ? self : this);
