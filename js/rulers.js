/*!
 * BloodGraphics rulers: drawing guides that strokes can snap to.
 * Licensed GPL-2.0-only.
 *
 * Kinds (stored in guide layers, layer.rulers):
 *   line         straight ruler at any angle: { x1, y1, x2, y2, infinite }
 *   perspective  horizon line + vanishing points: { hx1, hy1, hx2, hy2, points: 1|2|3|0 (any),
 *                vps: [{ x, y }], showLines, grid, density } — lines from the cursor to every
 *                vanishing point are drawn while you work (hide them with showLines: false)
 *   curve        curved ruler: { x1, y1, x2, y2, bend (degrees), ease: 'even'|'start'|'end'|
 *                'both'|'middle', strength 0..1 } — bends faster or slower toward one or both ends
 *   ellipse      { cx, cy, rx, ry, rot (degrees) }
 *   formula      graph of a formula: { expr ('y = sin(x)', 'r = 2cos(3θ)', '(cos t, sin 2t)',
 *                'x = y^2'), ox, oy (origin), unit (px per 1), rot, min, max, axes }
 * Every ruler also has { id, name, kind, visible, snap }.
 */
(function (root) {
  'use strict';
  var G = root.BGeom || (typeof require === 'function' ? require('../lib/geom.js') : null);
  var R = {};
  var DEG = Math.PI / 180;

  R.KINDS = [
    { id: 'perspective', name: 'Horizon / perspective' },
    { id: 'line', name: 'Straight ruler' },
    { id: 'curve', name: 'Curved ruler' },
    { id: 'ellipse', name: 'Ellipse ruler' },
    { id: 'formula', name: 'Formula ruler' }
  ];

  var n = 0;
  function rid() { return 'r' + Date.now().toString(36) + (n++).toString(36); }

  /** A new ruler centred on (cx, cy) sized for a view about `size` px across. */
  R.create = function (kind, cx, cy, size) {
    var s = size || 600, base = { id: rid(), kind: kind, visible: true, snap: true };
    switch (kind) {
      case 'line': return Object.assign(base, { name: 'Straight ruler', x1: cx - s * 0.3, y1: cy, x2: cx + s * 0.3, y2: cy, infinite: true });
      case 'perspective': return Object.assign(base, {
        name: 'Horizon', hx1: cx - s * 0.6, hy1: cy - s * 0.1, hx2: cx + s * 0.6, hy2: cy - s * 0.1, points: 2,
        vps: [{ x: cx - s * 0.45, y: cy - s * 0.1 }, { x: cx + s * 0.45, y: cy - s * 0.1 }, { x: cx, y: cy + s * 1.4 }],
        showLines: true, grid: false, density: 24
      });
      case 'curve': return Object.assign(base, { name: 'Curved ruler', x1: cx - s * 0.3, y1: cy + s * 0.1, x2: cx + s * 0.3, y2: cy + s * 0.1, bend: 90, ease: 'even', strength: 0.5 });
      case 'ellipse': return Object.assign(base, { name: 'Ellipse ruler', cx: cx, cy: cy, rx: s * 0.3, ry: s * 0.18, rot: 0 });
      case 'formula': return Object.assign(base, { name: 'Formula ruler', expr: 'y = sin(x)', ox: cx, oy: cy, unit: s / 12, rot: 0, min: -6, max: 6, axes: true });
    }
    return base;
  };

  // ------------------------------------------------------------------ shapes
  function rotateAround(x, y, cx, cy, a) {
    var c = Math.cos(a), s = Math.sin(a), dx = x - cx, dy = y - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  }

  /** Normalised curvature density along the curve for an easing. */
  function weightFn(ease, strength) {
    var a = 1 + 5 * Math.max(0, Math.min(1, strength === undefined ? 0.5 : strength));
    switch (ease) {
      case 'start': return function (s) { return Math.pow(1 - s, a); };
      case 'end': return function (s) { return Math.pow(s, a); };
      case 'both': return function (s) { return Math.pow(Math.abs(2 * s - 1), a); };
      case 'middle': return function (s) { return Math.pow(1 - Math.abs(2 * s - 1), a); };
      default: return function () { return 1; };
    }
  }

  /** Points of a curved ruler: integrate the heading along its length, then fit it between its ends. */
  function curvePoints(r, N) {
    N = N || 160;
    var bend = Math.max(-350, Math.min(350, r.bend || 0)) * DEG;
    var w = weightFn(r.ease, r.strength), total = 0, ws = [], i;
    for (i = 0; i < N; i++) { var v = w((i + 0.5) / N); ws.push(v); total += v; }
    var pts = [0, 0], x = 0, y = 0, heading = 0;
    for (i = 0; i < N; i++) {
      var dh = total ? bend * ws[i] / total : 0;
      heading += dh / 2;
      x += Math.cos(heading) / N; y += Math.sin(heading) / N;
      heading += dh / 2;
      pts.push(x, y);
    }
    // place: the chord (0,0)->(x,y) maps onto (x1,y1)->(x2,y2)
    var tx = r.x2 - r.x1, ty = r.y2 - r.y1;
    var chord = Math.hypot(x, y) || 1e-9, target = Math.hypot(tx, ty);
    var sc = target / chord, ang = Math.atan2(ty, tx) - Math.atan2(y, x);
    var c = Math.cos(ang) * sc, s = Math.sin(ang) * sc;
    var out = [];
    for (i = 0; i < pts.length; i += 2) out.push(r.x1 + pts[i] * c - pts[i + 1] * s, r.y1 + pts[i] * s + pts[i + 1] * c);
    return out;
  }

  function ellipsePoints(r, N) {
    N = N || 180;
    var out = [], a = (r.rot || 0) * DEG;
    for (var i = 0; i <= N; i++) {
      var t = i / N * Math.PI * 2;
      var p = rotateAround(r.cx + r.rx * Math.cos(t), r.cy + r.ry * Math.sin(t), r.cx, r.cy, a);
      out.push(p[0], p[1]);
    }
    return out;
  }

  var formulaCache = new Map();
  /** Graph of the formula as polylines in document space (breaks at gaps). */
  function formulaLines(r) {
    var key = [r.expr, r.ox, r.oy, r.unit, r.rot, r.min, r.max].join('|');
    if (formulaCache.has(key)) return formulaCache.get(key);
    var lines = [], err = null;
    try {
      if (!root.BloodCalc) throw new Error('Formula engine missing');
      var g = root.BloodCalc.compileGraph(String(r.expr || '').replace(/θ/g, 'theta'), { vars: {}, funcs: {}, angle: 'rad' });
      var min = isFinite(r.min) ? r.min : -10, max = isFinite(r.max) ? r.max : 10;
      if (g.kind === 'polar' && !(r.max > r.min)) { min = 0; max = Math.PI * 2; }
      var N = 600, cur = [], prev = null;
      var unit = r.unit || 40, a = (r.rot || 0) * DEG;
      var place = function (X, Y) { return rotateAround(r.ox + X * unit, r.oy - Y * unit, r.ox, r.oy, a); };
      for (var i = 0; i <= N; i++) {
        var t = min + (max - min) * i / N, X, Y;
        if (g.kind === 'y') { X = t; Y = g.fn(t); }
        else if (g.kind === 'x') { Y = t; X = g.fn(t); }
        else if (g.kind === 'polar') { var rr = g.fn(t); X = rr * Math.cos(t); Y = rr * Math.sin(t); }
        else { var xy = g.fn(t); X = xy[0]; Y = xy[1]; }
        if (!isFinite(X) || !isFinite(Y) || Math.abs(X) > 1e6 || Math.abs(Y) > 1e6) { if (cur.length > 2) lines.push(cur); cur = []; prev = null; continue; }
        var p = place(X, Y);
        // a jump of more than a quarter of the range means an asymptote: break the line
        if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) > (max - min) * unit / 4) { if (cur.length > 2) lines.push(cur); cur = []; }
        cur.push(p[0], p[1]);
        prev = p;
      }
      if (cur.length > 2) lines.push(cur);
    } catch (e) { err = e.message || String(e); }
    var res = { lines: lines, error: err };
    if (formulaCache.size > 64) formulaCache.clear();
    formulaCache.set(key, res);
    return res;
  }
  R.formulaError = function (r) { return r.kind === 'formula' ? formulaLines(r).error : null; };

  /** Polylines that show the ruler (document space). Lines are [x, y, x, y, ...]. */
  R.lines = function (r, bounds) {
    switch (r.kind) {
      case 'line': {
        if (!r.infinite) return [[r.x1, r.y1, r.x2, r.y2]];
        var L = bounds ? Math.hypot(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0) * 2 + 1e4 : 1e5;
        var dx = r.x2 - r.x1, dy = r.y2 - r.y1, d = Math.hypot(dx, dy) || 1;
        return [[r.x1 - dx / d * L, r.y1 - dy / d * L, r.x2 + dx / d * L, r.y2 + dy / d * L]];
      }
      case 'curve': return [curvePoints(r)];
      case 'ellipse': return [ellipsePoints(r)];
      case 'formula': return formulaLines(r).lines;
      case 'perspective': {
        var Lh = 1e5, hx = r.hx2 - r.hx1, hy = r.hy2 - r.hy1, hd = Math.hypot(hx, hy) || 1;
        return [[r.hx1 - hx / hd * Lh, r.hy1 - hy / hd * Lh, r.hx2 + hx / hd * Lh, r.hy2 + hy / hd * Lh]];
      }
    }
    return [];
  };

  /** Vanishing points that are in use (1, 2, 3 or all). */
  R.activeVps = function (r) {
    var count = r.points === 0 ? r.vps.length : Math.min(r.points || 1, r.vps.length);
    return r.vps.slice(0, count);
  };

  /** Keep the first two vanishing points on the horizon line (1- and 2-point perspective). */
  R.constrainVps = function (r) {
    if (r.kind !== 'perspective') return;
    var hx = r.hx2 - r.hx1, hy = r.hy2 - r.hy1;
    for (var i = 0; i < Math.min(2, r.vps.length); i++) {
      var p = G.nearestOnSegment(r.vps[i].x, r.vps[i].y, r.hx1 - hx * 50, r.hy1 - hy * 50, r.hx2 + hx * 50, r.hy2 + hy * 50);
      r.vps[i].x = p.x; r.vps[i].y = p.y;
    }
  };

  /** Lines from the cursor to every vanishing point (and the vertical/horizontal for 1-2 point). */
  R.cursorLines = function (r, x, y) {
    var out = [];
    R.activeVps(r).forEach(function (vp) { out.push([x, y, vp.x, vp.y]); });
    return out;
  };

  /** Converging grid lines of a perspective ruler (in a box around the canvas). */
  R.gridLines = function (r, box) {
    var out = [], count = r.density || 24, L = Math.hypot(box.x1 - box.x0, box.y1 - box.y0) * 2;
    R.activeVps(r).forEach(function (vp) {
      for (var i = 0; i < count; i++) {
        var a = i / count * Math.PI * 2;
        out.push([vp.x, vp.y, vp.x + Math.cos(a) * L, vp.y + Math.sin(a) * L]);
      }
    });
    return out;
  };

  // ------------------------------------------------------------------ handles
  /** Draggable points: [{ key, x, y, shape, hint }]. */
  R.handles = function (r) {
    switch (r.kind) {
      case 'line': return [{ key: 'p1', x: r.x1, y: r.y1, shape: 'square' }, { key: 'p2', x: r.x2, y: r.y2, shape: 'square' }, { key: 'move', x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2, shape: 'circle', hint: 'Move' }];
      case 'curve': {
        var pts = curvePoints(r, 64), mid = Math.floor(pts.length / 4) * 2;
        return [{ key: 'p1', x: r.x1, y: r.y1, shape: 'square' }, { key: 'p2', x: r.x2, y: r.y2, shape: 'square' }, { key: 'bend', x: pts[mid], y: pts[mid + 1], shape: 'diamond', hint: 'Bend' }];
      }
      case 'ellipse': {
        var a = (r.rot || 0) * DEG;
        var hx = rotateAround(r.cx + r.rx, r.cy, r.cx, r.cy, a), hy = rotateAround(r.cx, r.cy - r.ry, r.cx, r.cy, a);
        var rh = rotateAround(r.cx + r.rx * 0.72, r.cy - r.ry * 0.72, r.cx, r.cy, a);
        return [{ key: 'center', x: r.cx, y: r.cy, shape: 'circle' }, { key: 'rx', x: hx[0], y: hx[1], shape: 'square' }, { key: 'ry', x: hy[0], y: hy[1], shape: 'square' }, { key: 'rot', x: rh[0], y: rh[1], shape: 'diamond', hint: 'Turn' }];
      }
      case 'formula': {
        var b = (r.rot || 0) * DEG, u = rotateAround(r.ox + r.unit, r.oy, r.ox, r.oy, b), t = rotateAround(r.ox, r.oy - r.unit, r.ox, r.oy, b);
        return [{ key: 'origin', x: r.ox, y: r.oy, shape: 'circle' }, { key: 'unit', x: u[0], y: u[1], shape: 'square', hint: 'Scale' }, { key: 'rot', x: t[0], y: t[1], shape: 'diamond', hint: 'Turn' }];
      }
      case 'perspective': {
        var hs = [{ key: 'h1', x: r.hx1, y: r.hy1, shape: 'square' }, { key: 'h2', x: r.hx2, y: r.hy2, shape: 'square' }];
        R.activeVps(r).forEach(function (vp, i) { hs.push({ key: 'vp' + i, x: vp.x, y: vp.y, shape: 'circle', hint: 'Vanishing point ' + (i + 1) }); });
        return hs;
      }
    }
    return [];
  };

  /** Move a handle to (x, y). `start` is the ruler as it was when the drag began. */
  R.dragHandle = function (r, key, x, y, start) {
    var dx, dy;
    switch (r.kind + ':' + key) {
      case 'line:p1': case 'curve:p1': r.x1 = x; r.y1 = y; break;
      case 'line:p2': case 'curve:p2': r.x2 = x; r.y2 = y; break;
      case 'line:move':
        dx = x - (start.x1 + start.x2) / 2; dy = y - (start.y1 + start.y2) / 2;
        r.x1 = start.x1 + dx; r.y1 = start.y1 + dy; r.x2 = start.x2 + dx; r.y2 = start.y2 + dy; break;
      case 'curve:bend': {
        // the bend follows how far the handle is from the chord (signed), up to ±350°
        var mx = (r.x1 + r.x2) / 2, my = (r.y1 + r.y2) / 2, cl = Math.hypot(r.x2 - r.x1, r.y2 - r.y1) || 1;
        var side = G.side(x, y, r.x1, r.y1, r.x2, r.y2) / cl, off = side / cl;
        r.bend = Math.max(-350, Math.min(350, Math.round(-off * 360)));
        void mx; void my;
        break;
      }
      case 'ellipse:center': r.cx = x; r.cy = y; break;
      case 'ellipse:rx': case 'ellipse:ry': case 'ellipse:rot': {
        var a = (r.rot || 0) * DEG, lx = (x - r.cx) * Math.cos(-a) - (y - r.cy) * Math.sin(-a), ly = (x - r.cx) * Math.sin(-a) + (y - r.cy) * Math.cos(-a);
        if (key === 'rx') r.rx = Math.max(2, Math.abs(lx));
        else if (key === 'ry') r.ry = Math.max(2, Math.abs(ly));
        else r.rot = Math.round((Math.atan2(y - r.cy, x - r.cx) / DEG + 45) * 10) / 10;
        break;
      }
      case 'formula:origin': r.ox = x; r.oy = y; break;
      case 'formula:unit': r.unit = Math.max(2, Math.hypot(x - r.ox, y - r.oy)); break;
      case 'formula:rot': r.rot = Math.round((Math.atan2(y - r.oy, x - r.ox) / DEG + 90) * 10) / 10; break;
      case 'perspective:h1': r.hx1 = x; r.hy1 = y; R.constrainVps(r); break;
      case 'perspective:h2': r.hx2 = x; r.hy2 = y; R.constrainVps(r); break;
      default:
        if (r.kind === 'perspective' && key.indexOf('vp') === 0) {
          var i = +key.slice(2);
          r.vps[i].x = x; r.vps[i].y = y;
          if (i < 2 && r.points !== 0 && r.points <= 2) R.constrainVps(r);
        }
    }
    if (r.kind === 'formula') formulaCache.clear();
  };

  // ------------------------------------------------------------------ snapping
  function nearestOnPolyline(pts, x, y) {
    var best = { d: Infinity, x: x, y: y, i: 0, t: 0 };
    for (var i = 0; i + 3 < pts.length; i += 2) {
      var q = G.nearestOnSegment(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
      if (q.d < best.d) best = { d: q.d, x: q.x, y: q.y, i: i, t: q.t };
    }
    return best;
  }

  /** Distance from a point to the ruler (for choosing which ruler a stroke snaps to). */
  R.distance = function (r, x, y) {
    if (r.kind === 'perspective') {
      // perspective rulers apply anywhere
      return 0;
    }
    var best = Infinity;
    R.lines(r).forEach(function (l) { best = Math.min(best, nearestOnPolyline(l, x, y).d); });
    return best;
  };

  /**
   * Start snapping a stroke that begins at (sx, sy). Returns a function mapping each later
   * pointer position to the snapped position, or null when this ruler does not apply.
   *   line: along the ruler, or parallel to it through the start
   *   perspective: toward the vanishing point that best matches the movement (`minDist` doc px
 *                from the start decides; or
   *                the horizon direction / vertical for 1- and 2-point perspective)
   *   curve / formula: along the curve, or an offset copy through the start
   *   ellipse: along the ellipse, or a concentric one through the start
   */
  R.snapper = function (r, sx, sy, minDist) {
    minDist = minDist || 6;
    if (!r.snap || r.visible === false) return null;
    if (r.kind === 'line') {
      var dx = r.x2 - r.x1, dy = r.y2 - r.y1, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      return function (x, y) {
        var t = (x - sx) * ux + (y - sy) * uy;
        return { x: sx + ux * t, y: sy + uy * t };
      };
    }
    if (r.kind === 'ellipse') {
      var a = (r.rot || 0) * DEG, ca = Math.cos(-a), sa = Math.sin(-a);
      var local = function (x, y) { return [(x - r.cx) * ca - (y - r.cy) * sa, (x - r.cx) * sa + (y - r.cy) * ca]; };
      var s0 = local(sx, sy), k = Math.sqrt((s0[0] * s0[0]) / (r.rx * r.rx) + (s0[1] * s0[1]) / (r.ry * r.ry)) || 1;
      return function (x, y) {
        var p = local(x, y), t = Math.atan2(p[1] / r.ry, p[0] / r.rx);
        var q = rotateAround(r.cx + r.rx * k * Math.cos(t), r.cy + r.ry * k * Math.sin(t), r.cx, r.cy, a);
        return { x: q[0], y: q[1] };
      };
    }
    if (r.kind === 'curve' || r.kind === 'formula') {
      var lines = R.lines(r);
      if (!lines.length) return null;
      var bestLine = null, bestQ = null;
      lines.forEach(function (l) { var q = nearestOnPolyline(l, sx, sy); if (!bestQ || q.d < bestQ.d) { bestQ = q; bestLine = l; } });
      var pts = bestLine;
      // signed offset of the start from the curve
      var i0 = bestQ.i, nx = -(pts[i0 + 3] - pts[i0 + 1]), ny = pts[i0 + 2] - pts[i0], nl = Math.hypot(nx, ny) || 1;
      nx /= nl; ny /= nl;
      var off = (sx - bestQ.x) * nx + (sy - bestQ.y) * ny;
      return function (x, y) {
        var q = nearestOnPolyline(pts, x, y), i = q.i;
        var mx = -(pts[i + 3] - pts[i + 1]), my = pts[i + 2] - pts[i], ml = Math.hypot(mx, my) || 1;
        return { x: q.x + mx / ml * off, y: q.y + my / ml * off };
      };
    }
    if (r.kind === 'perspective') {
      var dirs = null;
      var vps = R.activeVps(r);
      return function (x, y) {
        if (!dirs) {
          if (Math.hypot(x - sx, y - sy) < minDist) return { x: x, y: y };
          // pick the direction closest to the first movement
          var mv = Math.atan2(y - sy, x - sx), cands = [];
          vps.forEach(function (vp) { cands.push({ vp: vp }); });
          var hx = r.hx2 - r.hx1, hy = r.hy2 - r.hy1, hd = Math.hypot(hx, hy) || 1;
          if ((r.points || 1) <= 2) {
            cands.push({ dir: [hx / hd, hy / hd] }); // parallel to the horizon
            cands.push({ dir: [-hy / hd, hx / hd] }); // upright
          } else if (r.points === 1) {
            cands.push({ dir: [hx / hd, hy / hd] });
          }
          var best = null, bestErr = Infinity;
          cands.forEach(function (c) {
            var ang = c.vp ? Math.atan2(c.vp.y - sy, c.vp.x - sx) : Math.atan2(c.dir[1], c.dir[0]);
            var e = Math.abs(Math.atan2(Math.sin(mv - ang), Math.cos(mv - ang)));
            e = Math.min(e, Math.PI - e); // either way along the line
            if (e < bestErr) { bestErr = e; best = c; }
          });
          if (best.vp) { var vx = best.vp.x - sx, vy = best.vp.y - sy, vl = Math.hypot(vx, vy) || 1; dirs = [vx / vl, vy / vl]; }
          else dirs = best.dir;
        }
        var t = (x - sx) * dirs[0] + (y - sy) * dirs[1];
        return { x: sx + dirs[0] * t, y: sy + dirs[1] * t };
      };
    }
    return null;
  };

  /**
   * Choose the ruler a stroke starting at (sx, sy) should follow: the nearest snapping
   * ruler within `tol` doc px, else a perspective ruler (they apply everywhere).
   */
  R.pick = function (rulers, sx, sy, tol) {
    var best = null, bestD = Infinity, persp = null;
    (rulers || []).forEach(function (r) {
      if (!r.snap || r.visible === false) return;
      if (r.kind === 'perspective') { persp = persp || r; return; }
      var d = R.distance(r, sx, sy);
      if (d < bestD) { bestD = d; best = r; }
    });
    if (best && bestD <= tol) return best;
    if (persp) return persp;
    // far from every ruler: still follow the closest one (parallel / offset), like a real ruler
    return best && bestD <= tol * 8 ? best : null;
  };

  /** Length and angle text for a straight ruler (for the panel). */
  R.describe = function (r, fmt) {
    if (r.kind === 'line') return fmt(Math.hypot(r.x2 - r.x1, r.y2 - r.y1)) + ', ' + Math.round(Math.atan2(-(r.y2 - r.y1), r.x2 - r.x1) / DEG * 10) / 10 + '°';
    if (r.kind === 'curve') return 'bend ' + r.bend + '°, ' + r.ease;
    if (r.kind === 'ellipse') return fmt(r.rx * 2) + ' × ' + fmt(r.ry * 2);
    if (r.kind === 'formula') return r.expr;
    if (r.kind === 'perspective') return (r.points === 0 ? R.activeVps(r).length : r.points) + '-point';
    return '';
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = R;
  root.BGRulers = R;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
