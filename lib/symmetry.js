/*!
 * symmetry — BloodGraphics symmetry axes. Licensed GPL-2.0-only.
 *
 * Axes live in symmetry layers (layer.axes). A vector layer with `sym: axisId` shows each of its
 * items together with the item's symmetric images, live while you draw; exports bake them.
 *
 * axis = { id, name, kind, visible, enabled, ... }
 *   mirror    { x1, y1, x2, y2 }            reflection in a line
 *   radial    { cx, cy, n, mirror, angle }  n-fold rotation, with mirror lines (kaleidoscope)
 *   skeleton  a mirror axis that bends, made of joints and bones:
 *     joints   [{ id, x, y }]
 *     spine    [jointId, ...]               the chain of bones that is the mirror axis
 *     converge { left: {x, y} | null, right: {x, y} | null, joints: [jointId, ...] }
 *              convergence points on either side, with lines to the chosen spine joints: what
 *              lies between two lines on one side is mapped between the matching lines on the
 *              other side (symmetry seen in perspective, e.g. a face turned to one side)
 *     splits   [{ at: jointId, branches: [[jointId, ...], ...], mirror }]
 *              the axis splits at a joint into branches (legs, arms, petals): what is drawn
 *              along one branch appears along every other branch (mirrored when `mirror`)
 *
 * Images: linear axes give matrices; skeleton axes map points, so curves are flattened, mapped
 * and (when baked) fitted again.
 */
(function (root) {
  'use strict';
  var G = root.BGeom || (typeof require === 'function' ? require('./geom.js') : null);
  var S = {};
  var n = 0;
  function uid(p) { return (p || 'a') + Date.now().toString(36) + (n++).toString(36); }

  S.KINDS = [
    { id: 'mirror', name: 'Mirror line' },
    { id: 'radial', name: 'Radial (kaleidoscope)' },
    { id: 'skeleton', name: 'Bending axis (joints, splits, perspective)' }
  ];

  /** A new axis centred on (cx, cy) for a view about `size` px across. */
  S.create = function (kind, cx, cy, size) {
    var s = size || 600, base = { id: uid('a'), kind: kind, name: '', visible: true, enabled: true };
    if (kind === 'mirror') return Object.assign(base, { name: 'Mirror', x1: cx, y1: cy - s * 0.4, x2: cx, y2: cy + s * 0.4 });
    if (kind === 'radial') return Object.assign(base, { name: 'Radial', cx: cx, cy: cy, n: 6, mirror: true, angle: -90 });
    var j = [0, 1, 2, 3].map(function (i) { return { id: uid('j'), x: cx, y: cy - s * 0.35 + i * s * 0.2 }; });
    return Object.assign(base, { name: 'Bending axis', joints: j, spine: j.map(function (q) { return q.id; }), converge: { left: null, right: null, joints: [] }, splits: [] });
  };

  S.isLinear = function (a) { return a.kind === 'mirror' || a.kind === 'radial'; };

  // ------------------------------------------------------------------ linear axes
  function reflectMatrix(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy || 1;
    var a = (dx * dx - dy * dy) / l, b = 2 * dx * dy / l; // [a b; b -a]
    return [a, b, b, -a, x1 - a * x1 - b * y1, y1 - b * x1 + a * y1];
  }
  /** Matrices of the images for mirror and radial axes. */
  S.matrices = function (a) {
    if (a.kind === 'mirror') return [reflectMatrix(a.x1, a.y1, a.x2, a.y2)];
    if (a.kind !== 'radial') return [];
    var out = [], count = Math.max(1, Math.min(64, Math.round(a.n || 2))), base = (a.angle || 0) * Math.PI / 180;
    for (var k = 1; k < count; k++) out.push(G.rotate(2 * Math.PI * k / count, a.cx, a.cy));
    if (a.mirror) {
      for (var m = 0; m < count; m++) {
        var ang = base + Math.PI * m / count;
        out.push(reflectMatrix(a.cx, a.cy, a.cx + Math.cos(ang), a.cy + Math.sin(ang)));
      }
    }
    return out;
  };

  // ------------------------------------------------------------------ skeleton axes
  function jointMap(a) { var m = {}; (a.joints || []).forEach(function (j) { m[j.id] = j; }); return m; }
  function chain(a, ids) { var m = jointMap(a); return (ids || []).map(function (id) { return m[id]; }).filter(Boolean); }

  /** Closest place on a polyline: { s (arc length), len, x, y, ux, uy (tangent), d (signed), seg, t } */
  function nearestOn(pts, px, py, extend) {
    var best = null, acc = 0, total = 0, i;
    var lens = [];
    for (i = 0; i + 1 < pts.length; i++) { var l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y); lens.push(l); total += l; }
    for (i = 0; i + 1 < pts.length; i++) {
      var A = pts[i], B = pts[i + 1], dx = B.x - A.x, dy = B.y - A.y, L = lens[i] || 1e-9;
      var t = ((px - A.x) * dx + (py - A.y) * dy) / (L * L);
      var lo = extend && i === 0 ? -Infinity : 0, hi = extend && i === pts.length - 2 ? Infinity : 1;
      var tc = Math.max(lo, Math.min(hi, t));
      var qx = A.x + dx * tc, qy = A.y + dy * tc, dist = Math.hypot(px - qx, py - qy);
      if (!best || dist < best.dist - 1e-9) {
        var ux = dx / L, uy = dy / L;
        best = { dist: dist, seg: i, t: tc, x: qx, y: qy, ux: ux, uy: uy, s: acc + tc * L, d: (px - qx) * -uy + (py - qy) * ux };
      }
      acc += L;
    }
    if (!best) return null;
    best.len = total;
    // at an inner joint the mirror line follows the bisector of the two bones
    var atJoint = (best.t <= 0 && best.seg > 0) ? best.seg : (best.t >= 1 && best.seg < pts.length - 2) ? best.seg + 1 : -1;
    if (atJoint > 0) {
      var P0 = pts[atJoint - 1], P1 = pts[atJoint], P2 = pts[atJoint + 1];
      var ax = P1.x - P0.x, ay = P1.y - P0.y, al = Math.hypot(ax, ay) || 1, bx = P2.x - P1.x, by = P2.y - P1.y, bl = Math.hypot(bx, by) || 1;
      var ux2 = ax / al + bx / bl, uy2 = ay / al + by / bl, ul = Math.hypot(ux2, uy2);
      if (ul > 1e-9) { best.ux = ux2 / ul; best.uy = uy2 / ul; best.d = (px - best.x) * -best.uy + (py - best.y) * best.ux; }
    }
    return best;
  }
  /** Point and tangent at arc length s along a polyline (extrapolated past the ends). */
  function along(pts, s) {
    var acc = 0;
    for (var i = 0; i + 1 < pts.length; i++) {
      var A = pts[i], B = pts[i + 1], L = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9;
      if (s <= acc + L || i === pts.length - 2) {
        var t = (s - acc) / L;
        if (i === 0 && s < 0) t = s / L;
        return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, ux: (B.x - A.x) / L, uy: (B.y - A.y) / L };
      }
      acc += L;
    }
    var P = pts[0] || { x: 0, y: 0 };
    return { x: P.x, y: P.y, ux: 1, uy: 0 };
  }

  function reflectIn(q, px, py) {
    var vx = px - q.x, vy = py - q.y, dot = vx * q.ux + vy * q.uy;
    return { x: q.x + 2 * dot * q.ux - vx, y: q.y + 2 * dot * q.uy - vy };
  }

  /** Perspective mapping through the convergence points: P on src's side -> dst's side. */
  function convergeMap(fan, src, dst, px, py) {
    var best = null;
    for (var k = 0; k + 1 < fan.length; k++) {
      var A = fan[k], B = fan[k + 1];
      var hit = G.lineIntersect(src.x, src.y, px, py, A.x, A.y, B.x, B.y);
      if (!hit) continue;
      // hit.t: along src->P, hit.u: along A->B
      var inside = hit.u >= -1e-9 && hit.u <= 1 + 1e-9;
      var score = inside ? 0 : Math.min(Math.abs(hit.u), Math.abs(hit.u - 1));
      if (hit.t <= 0) continue;
      if (!best || score < best.score) best = { score: score, u: hit.u, r: 1 / hit.t, A: A, B: B };
    }
    if (!best) return null;
    var qx = best.A.x + (best.B.x - best.A.x) * best.u, qy = best.A.y + (best.B.y - best.A.y) * best.u;
    return { x: dst.x + (qx - dst.x) * best.r, y: dst.y + (qy - dst.y) * best.r };
  }

  /**
   * Which part of a skeleton axis a set of points belongs to: the spine (mirrored across it)
   * or one branch of a split (copied to the other branches).
   */
  S.region = function (a, flat) {
    var spine = chain(a, a.spine), votes = { spine: 0 }, branches = [];
    (a.splits || []).forEach(function (sp, si) {
      sp.branches.forEach(function (br, bi) {
        var pts = chain(a, [sp.at].concat(br));
        if (pts.length > 1) branches.push({ key: si + ':' + bi, split: si, branch: bi, pts: pts });
      });
    });
    if (!branches.length) return { type: 'spine' };
    var step = Math.max(2, Math.floor(flat.length / 64) * 2);
    for (var i = 0; i + 1 < flat.length; i += step) {
      var px = flat[i], py = flat[i + 1];
      var bestKey = 'spine', bestD = spine.length > 1 ? nearestOn(spine, px, py, true).dist : Infinity;
      branches.forEach(function (b) { var q = nearestOn(b.pts, px, py, false); if (q.dist < bestD) { bestD = q.dist; bestKey = b.key; } });
      votes[bestKey] = (votes[bestKey] || 0) + 1;
    }
    var win = 'spine', most = -1;
    for (var k in votes) if (votes[k] > most) { most = votes[k]; win = k; }
    if (win === 'spine') return { type: 'spine' };
    var parts = win.split(':');
    return { type: 'branch', split: +parts[0], branch: +parts[1] };
  };

  /** Images of one point for a region of a skeleton axis: [{x, y}] (may be empty). */
  S.mapPoint = function (a, region, px, py) {
    if (S.isLinear(a)) return S.matrices(a).map(function (m) { return G.apply(m, px, py); });
    if (region && region.type === 'branch') {
      var sp = a.splits[region.split];
      if (!sp) return [];
      var all = sp.branches.map(function (br) { return chain(a, [sp.at].concat(br)); });
      var mine = all[region.branch];
      if (!mine || mine.length < 2) return [];
      var q = nearestOn(mine, px, py, true), u = q.len ? q.s / q.len : 0, out = [];
      var mirror = sp.mirror !== undefined ? sp.mirror : sp.branches.length === 2;
      all.forEach(function (pts, bi) {
        if (bi === region.branch || pts.length < 2) return;
        var len = 0;
        for (var i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
        var at = along(pts, u * len), k = q.len ? len / q.len : 1, d = (mirror ? -q.d : q.d) * k;
        out.push({ x: at.x - at.uy * d, y: at.y + at.ux * d });
      });
      return out;
    }
    var spine = chain(a, a.spine);
    if (spine.length < 2) return [];
    var near = nearestOn(spine, px, py, true);
    var cv = a.converge || {}, fan = chain(a, cv.joints);
    if (cv.left && cv.right && fan.length >= 2) {
      var leftSide = nearestOn(spine, cv.left.x, cv.left.y, true).d;
      var mineLeft = (near.d >= 0) === (leftSide >= 0);
      var m = convergeMap(fan, mineLeft ? cv.left : cv.right, mineLeft ? cv.right : cv.left, px, py);
      if (m) return [m];
    }
    return [reflectIn(near, px, py)];
  };

  /** Images of a polyline [x, y, ...] -> [Float64Array] (one per image). */
  S.mapPolyline = function (a, flat, region) {
    region = region || (S.isLinear(a) ? null : S.region(a, flat));
    var count = -1, outs = [];
    for (var i = 0; i + 1 < flat.length; i += 2) {
      var imgs = S.mapPoint(a, region, flat[i], flat[i + 1]);
      if (count < 0) { count = imgs.length; for (var k = 0; k < count; k++) outs.push(new Float64Array(flat.length)); }
      for (var j = 0; j < count; j++) { var p = imgs[j] || imgs[0]; outs[j][i] = p.x; outs[j][i + 1] = p.y; }
    }
    return outs;
  };

  /**
   * Images of sub-paths (document space). Linear axes: { matrices }. Skeleton axes:
   * { images: [[{ closed, pts: Float64Array }]] } with curves flattened to `tol` px.
   */
  S.imagesOfSubs = function (a, subs, tol) {
    if (S.isLinear(a)) return { matrices: S.matrices(a) };
    var flats = G.flattenPath(subs, tol || 0.5), all = [];
    flats.forEach(function (f) { for (var i = 0; i < f.length; i++) all.push(f[i]); });
    var region = S.region(a, all), images = [];
    flats.forEach(function (f) {
      S.mapPolyline(a, f, region).forEach(function (m, k) {
        (images[k] = images[k] || []).push({ closed: f.closed, pts: m });
      });
    });
    return { images: images };
  };

  /** Mapped polylines as sub-paths with fitted curves (for baking images into real items). */
  S.fitImage = function (polys, tol) {
    return polys.map(function (p) {
      var flat = Array.prototype.slice.call(p.pts), nodes;
      if (flat.length > 4) nodes = G.fitNodes(flat, tol || 0.5, p.closed);
      else { nodes = []; for (var i = 0; i + 1 < flat.length; i += 2) nodes.push(G.node(flat[i], flat[i + 1])); }
      return { closed: p.closed, nodes: nodes };
    });
  };

  // ------------------------------------------------------------------ editing
  /** Lines to draw for an axis (document space): [[x, y, x, y, ...]] plus points. */
  S.lines = function (a) {
    if (a.kind === 'mirror') {
      var dx = a.x2 - a.x1, dy = a.y2 - a.y1, d = Math.hypot(dx, dy) || 1, L = 1e5;
      return { axis: [[a.x1 - dx / d * L, a.y1 - dy / d * L, a.x2 + dx / d * L, a.y2 + dy / d * L]], guides: [] };
    }
    if (a.kind === 'radial') {
      var out = [], count = Math.max(1, Math.round(a.n || 2)), base = (a.angle || 0) * Math.PI / 180, R = 1e5;
      var lines = a.mirror ? count : count;
      for (var k = 0; k < lines; k++) {
        var ang = base + (a.mirror ? Math.PI * k / count : 2 * Math.PI * k / count);
        if (a.mirror) out.push([a.cx - Math.cos(ang) * R, a.cy - Math.sin(ang) * R, a.cx + Math.cos(ang) * R, a.cy + Math.sin(ang) * R]);
        else out.push([a.cx, a.cy, a.cx + Math.cos(ang) * R, a.cy + Math.sin(ang) * R]);
      }
      return { axis: out, guides: [] };
    }
    var spine = chain(a, a.spine), axis = [], guides = [];
    if (spine.length > 1) {
      var f = [];
      // extend the ends a little so the mirror reaches past the last joints
      var A = spine[0], B = spine[1], Y = spine[spine.length - 2], Z = spine[spine.length - 1];
      var e1 = Math.hypot(B.x - A.x, B.y - A.y) || 1, e2 = Math.hypot(Z.x - Y.x, Z.y - Y.y) || 1;
      f.push(A.x - (B.x - A.x) / e1 * 4000, A.y - (B.y - A.y) / e1 * 4000);
      spine.forEach(function (p) { f.push(p.x, p.y); });
      f.push(Z.x + (Z.x - Y.x) / e2 * 4000, Z.y + (Z.y - Y.y) / e2 * 4000);
      axis.push(f);
    }
    (a.splits || []).forEach(function (sp) {
      sp.branches.forEach(function (br) {
        var pts = chain(a, [sp.at].concat(br)), g = [];
        pts.forEach(function (p) { g.push(p.x, p.y); });
        if (g.length > 2) axis.push(g);
      });
    });
    var cv = a.converge || {}, fan = chain(a, cv.joints);
    ['left', 'right'].forEach(function (side) {
      var c = cv[side];
      if (c) fan.forEach(function (j) { guides.push([c.x, c.y, j.x, j.y]); });
    });
    return { axis: axis, guides: guides };
  };

  /** Draggable points: [{ key, x, y, shape }] */
  S.handles = function (a) {
    if (a.kind === 'mirror') return [{ key: 'p1', x: a.x1, y: a.y1, shape: 'square' }, { key: 'p2', x: a.x2, y: a.y2, shape: 'square' }, { key: 'move', x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2, shape: 'circle' }];
    if (a.kind === 'radial') {
      var ang = (a.angle || 0) * Math.PI / 180;
      return [{ key: 'center', x: a.cx, y: a.cy, shape: 'circle' }, { key: 'angle', x: a.cx + Math.cos(ang) * 80, y: a.cy + Math.sin(ang) * 80, shape: 'diamond' }];
    }
    var hs = (a.joints || []).map(function (j) { return { key: 'j:' + j.id, x: j.x, y: j.y, shape: 'circle' }; });
    var cv = a.converge || {};
    if (cv.left) hs.push({ key: 'cl', x: cv.left.x, y: cv.left.y, shape: 'diamond' });
    if (cv.right) hs.push({ key: 'cr', x: cv.right.x, y: cv.right.y, shape: 'diamond' });
    return hs;
  };
  S.dragHandle = function (a, key, x, y, start) {
    if (a.kind === 'mirror') {
      if (key === 'p1') { a.x1 = x; a.y1 = y; }
      else if (key === 'p2') { a.x2 = x; a.y2 = y; }
      else { var dx = x - (start.x1 + start.x2) / 2, dy = y - (start.y1 + start.y2) / 2; a.x1 = start.x1 + dx; a.y1 = start.y1 + dy; a.x2 = start.x2 + dx; a.y2 = start.y2 + dy; }
      return;
    }
    if (a.kind === 'radial') {
      if (key === 'center') { a.cx = x; a.cy = y; }
      else a.angle = Math.round(Math.atan2(y - a.cy, x - a.cx) * 180 / Math.PI * 10) / 10;
      return;
    }
    if (key === 'cl' || key === 'cr') { a.converge[key === 'cl' ? 'left' : 'right'] = { x: x, y: y }; return; }
    if (key.indexOf('j:') === 0) {
      var j = jointMap(a)[key.slice(2)];
      if (j) { j.x = x; j.y = y; }
    }
  };

  /**
   * Add a joint to a skeleton axis after joint `fromId`: an end of the spine grows the spine,
   * the end of a branch grows the branch, anything else (or `branch`) starts a new branch there.
   */
  S.addJoint = function (a, x, y, fromId, branch) {
    var j = { id: uid('j'), x: x, y: y };
    a.joints.push(j);
    if (!branch && (!fromId || fromId === a.spine[a.spine.length - 1])) { a.spine.push(j.id); return j; }
    if (!branch && fromId === a.spine[0]) { a.spine.unshift(j.id); return j; }
    // from an inner joint or a branch: start or extend a split
    var owner = null;
    if (!branch) (a.splits || []).forEach(function (sp) { sp.branches.forEach(function (br) { if (br[br.length - 1] === fromId) owner = br; }); });
    if (owner) { owner.push(j.id); return j; }
    var sp = (a.splits = a.splits || []).filter(function (s) { return s.at === fromId; })[0];
    if (!sp) { sp = { at: fromId, branches: [], mirror: true }; a.splits.push(sp); }
    sp.branches.push([j.id]);
    return j;
  };
  /** Remove a joint (and branches that only hang off it). */
  S.removeJoint = function (a, id) {
    a.joints = a.joints.filter(function (j) { return j.id !== id; });
    a.spine = a.spine.filter(function (x) { return x !== id; });
    a.splits = (a.splits || []).filter(function (sp) { return sp.at !== id; }).map(function (sp) {
      sp.branches = sp.branches.map(function (br) { return br.filter(function (x) { return x !== id; }); }).filter(function (br) { return br.length; });
      return sp;
    }).filter(function (sp) { return sp.branches.length; });
    if (a.converge) a.converge.joints = (a.converge.joints || []).filter(function (x) { return x !== id; });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = S;
  root.BGSym = S;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
