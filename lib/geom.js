/*!
 * geom — 2D geometry for BloodFlow vector modules: matrices, Bézier curves, paths,
 * curve fitting and simplification. Licensed GPL-2.0-only.
 *
 * Paths are lists of sub-paths { closed, nodes: [node] }. A node is an anchor with
 * optional handles, all in absolute coordinates:
 *   { x, y, ix, iy, ox, oy, t }   t: 0 corner, 1 smooth, 2 symmetric
 * A handle equal to its anchor means "no handle"; a segment with no handles is a line.
 */
(function (root) {
  'use strict';
  var G = {};
  var EPS = 1e-9;

  // ------------------------------------------------------------------ matrices [a b c d e f]
  // x' = a x + c y + e ; y' = b x + d y + f   (same as canvas/SVG)
  G.I = function () { return [1, 0, 0, 1, 0, 0]; };
  G.mul = function (m, n) { // m * n (apply n first)
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  };
  G.inv = function (m) {
    var det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-14) return G.I();
    var id = 1 / det;
    return [m[3] * id, -m[1] * id, -m[2] * id, m[0] * id, (m[2] * m[5] - m[3] * m[4]) * id, (m[1] * m[4] - m[0] * m[5]) * id];
  };
  G.apply = function (m, x, y) { return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }; };
  G.applyVec = function (m, x, y) { return { x: m[0] * x + m[2] * y, y: m[1] * x + m[3] * y }; };
  G.translate = function (tx, ty) { return [1, 0, 0, 1, tx, ty]; };
  G.scale = function (sx, sy, cx, cy) { sy = sy === undefined ? sx : sy; cx = cx || 0; cy = cy || 0; return [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy]; };
  G.rotate = function (a, cx, cy) {
    cx = cx || 0; cy = cy || 0;
    var c = Math.cos(a), s = Math.sin(a);
    return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
  };
  G.isIdentity = function (m) { return !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0); };
  /** Translation, rotation, scale and skew of a matrix. */
  G.decompose = function (m) {
    var sx = Math.hypot(m[0], m[1]);
    var rot = Math.atan2(m[1], m[0]);
    var det = m[0] * m[3] - m[1] * m[2];
    var sy = sx ? det / sx : 0;
    var skew = sx ? (m[0] * m[2] + m[1] * m[3]) / (sx * sx) : 0;
    return { tx: m[4], ty: m[5], rotation: rot, sx: sx, sy: sy, skew: skew };
  };
  G.scaleOf = function (m) { return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; };

  // ------------------------------------------------------------------ points
  G.dist = function (ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); };
  G.lerp = function (a, b, t) { return a + (b - a) * t; };
  G.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  /** Closest point on segment ab to p: { x, y, t, d }. */
  G.nearestOnSegment = function (px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    var t = l2 ? G.clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
    var x = ax + dx * t, y = ay + dy * t;
    return { x: x, y: y, t: t, d: Math.hypot(px - x, py - y) };
  };
  /** Reflect p across the line through a and b. */
  G.reflect = function (px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    var t = ((px - ax) * dx + (py - ay) * dy) / l2;
    var fx = ax + dx * t, fy = ay + dy * t;
    return { x: 2 * fx - px, y: 2 * fy - py };
  };
  /** Which side of the line a->b the point is on: >0 left, <0 right. */
  G.side = function (px, py, ax, ay, bx, by) { return (bx - ax) * (py - ay) - (by - ay) * (px - ax); };
  G.lineIntersect = function (ax, ay, bx, by, cx, cy, dx, dy) {
    var d = (ax - bx) * (cy - dy) - (ay - by) * (cx - dx);
    if (Math.abs(d) < EPS) return null;
    var t = ((ax - cx) * (cy - dy) - (ay - cy) * (cx - dx)) / d;
    var u = -((ax - bx) * (ay - cy) - (ay - by) * (ax - cx)) / d;
    return { x: ax + t * (bx - ax), y: ay + t * (by - ay), t: t, u: u };
  };

  // ------------------------------------------------------------------ cubic Bézier
  G.bez = function (p0, p1, p2, p3, t) {
    var mt = 1 - t, a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
  };
  G.bezDeriv = function (p0, p1, p2, p3, t) {
    var mt = 1 - t;
    return {
      x: 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
      y: 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y)
    };
  };
  /** Split a cubic at t: [left 4 points, right 4 points]. */
  G.bezSplit = function (p0, p1, p2, p3, t) {
    var a = { x: G.lerp(p0.x, p1.x, t), y: G.lerp(p0.y, p1.y, t) };
    var b = { x: G.lerp(p1.x, p2.x, t), y: G.lerp(p1.y, p2.y, t) };
    var c = { x: G.lerp(p2.x, p3.x, t), y: G.lerp(p2.y, p3.y, t) };
    var d = { x: G.lerp(a.x, b.x, t), y: G.lerp(a.y, b.y, t) };
    var e = { x: G.lerp(b.x, c.x, t), y: G.lerp(b.y, c.y, t) };
    var f = { x: G.lerp(d.x, e.x, t), y: G.lerp(d.y, e.y, t) };
    return [[p0, a, d, f], [f, e, c, p3]];
  };
  function quadRoots(a, b, c, out) {
    if (Math.abs(a) < EPS) { if (Math.abs(b) > EPS) out.push(-c / b); return; }
    var disc = b * b - 4 * a * c;
    if (disc < 0) return;
    var s = Math.sqrt(disc);
    out.push((-b + s) / (2 * a), (-b - s) / (2 * a));
  }
  /** Tight bounding box of a cubic: { x0, y0, x1, y1 }. */
  G.bezBounds = function (p0, p1, p2, p3) {
    var ts = [0, 1];
    quadRoots(3 * (-p0.x + 3 * p1.x - 3 * p2.x + p3.x), 6 * (p0.x - 2 * p1.x + p2.x), 3 * (p1.x - p0.x), ts);
    quadRoots(3 * (-p0.y + 3 * p1.y - 3 * p2.y + p3.y), 6 * (p0.y - 2 * p1.y + p2.y), 3 * (p1.y - p0.y), ts);
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      if (t < 0 || t > 1) continue;
      var p = G.bez(p0, p1, p2, p3, t);
      if (p.x < b.x0) b.x0 = p.x; if (p.x > b.x1) b.x1 = p.x;
      if (p.y < b.y0) b.y0 = p.y; if (p.y > b.y1) b.y1 = p.y;
    }
    return b;
  };
  /** Points along a cubic, flat within `tol` (adaptive subdivision). */
  G.bezFlatten = function (p0, p1, p2, p3, tol, out, depth) {
    depth = depth || 0;
    var d1 = Math.abs((p1.x - p3.x) * (p0.y - p3.y) - (p1.y - p3.y) * (p0.x - p3.x));
    var d2 = Math.abs((p2.x - p3.x) * (p0.y - p3.y) - (p2.y - p3.y) * (p0.x - p3.x));
    var l2 = (p3.x - p0.x) * (p3.x - p0.x) + (p3.y - p0.y) * (p3.y - p0.y);
    if (depth > 12 || (d1 + d2) * (d1 + d2) <= tol * tol * Math.max(l2, EPS) * 16) {
      out.push(p3.x, p3.y);
      return out;
    }
    var s = G.bezSplit(p0, p1, p2, p3, 0.5);
    G.bezFlatten(s[0][0], s[0][1], s[0][2], s[0][3], tol, out, depth + 1);
    G.bezFlatten(s[1][0], s[1][1], s[1][2], s[1][3], tol, out, depth + 1);
    return out;
  };
  G.bezLength = function (p0, p1, p2, p3) {
    var pts = [p0.x, p0.y];
    G.bezFlatten(p0, p1, p2, p3, 0.05, pts);
    var len = 0;
    for (var i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    return len;
  };
  /** Closest point on a cubic: { x, y, t, d }. */
  G.bezNearest = function (p0, p1, p2, p3, px, py) {
    var best = { t: 0, d: Infinity, x: p0.x, y: p0.y }, N = 24;
    for (var i = 0; i <= N; i++) {
      var p = G.bez(p0, p1, p2, p3, i / N), d = Math.hypot(p.x - px, p.y - py);
      if (d < best.d) best = { t: i / N, d: d, x: p.x, y: p.y };
    }
    var step = 1 / N;
    for (var k = 0; k < 12; k++) {
      step /= 2;
      [best.t - step, best.t + step].forEach(function (t) {
        if (t < 0 || t > 1) return;
        var q = G.bez(p0, p1, p2, p3, t), d2 = Math.hypot(q.x - px, q.y - py);
        if (d2 < best.d) best = { t: t, d: d2, x: q.x, y: q.y };
      });
    }
    return best;
  };

  // ------------------------------------------------------------------ nodes and paths
  G.node = function (x, y, t) { return { x: x, y: y, ix: x, iy: y, ox: x, oy: y, t: t || 0 }; };
  G.hasIn = function (n) { return Math.abs(n.ix - n.x) > EPS || Math.abs(n.iy - n.y) > EPS; };
  G.hasOut = function (n) { return Math.abs(n.ox - n.x) > EPS || Math.abs(n.oy - n.y) > EPS; };
  G.cloneNode = function (n) { return { x: n.x, y: n.y, ix: n.ix, iy: n.iy, ox: n.ox, oy: n.oy, t: n.t || 0 }; };
  G.clonePath = function (subs) { return subs.map(function (s) { return { closed: !!s.closed, nodes: s.nodes.map(G.cloneNode) }; }); };

  /** Every segment of a sub-path as 4 control points. */
  G.segments = function (sub) {
    var n = sub.nodes, out = [], last = sub.closed ? n.length : n.length - 1;
    for (var i = 0; i < last; i++) {
      var a = n[i], b = n[(i + 1) % n.length];
      out.push([{ x: a.x, y: a.y }, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, { x: b.x, y: b.y }]);
    }
    return out;
  };

  /** Apply a matrix to path nodes (returns a new path). */
  G.transformPath = function (subs, m) {
    return subs.map(function (s) {
      return {
        closed: s.closed,
        nodes: s.nodes.map(function (n) {
          var p = G.apply(m, n.x, n.y), i = G.apply(m, n.ix, n.iy), o = G.apply(m, n.ox, n.oy);
          return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y, t: n.t || 0 };
        })
      };
    });
  };

  G.pathBounds = function (subs, m) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    var ps = m ? G.transformPath(subs, m) : subs;
    ps.forEach(function (s) {
      if (s.nodes.length === 1) { var n0 = s.nodes[0]; b.x0 = Math.min(b.x0, n0.x); b.x1 = Math.max(b.x1, n0.x); b.y0 = Math.min(b.y0, n0.y); b.y1 = Math.max(b.y1, n0.y); }
      G.segments(s).forEach(function (c) {
        var bb = G.bezBounds(c[0], c[1], c[2], c[3]);
        if (bb.x0 < b.x0) b.x0 = bb.x0; if (bb.y0 < b.y0) b.y0 = bb.y0;
        if (bb.x1 > b.x1) b.x1 = bb.x1; if (bb.y1 > b.y1) b.y1 = bb.y1;
      });
    });
    return b;
  };

  /** Polyline(s) approximating the path: [[x,y,x,y...], ...] (closed flag kept on the array). */
  G.flattenPath = function (subs, tol) {
    tol = tol || 0.25;
    return subs.map(function (s) {
      var pts = s.nodes.length ? [s.nodes[0].x, s.nodes[0].y] : [];
      G.segments(s).forEach(function (c) {
        if (!G.hasOut({ x: c[0].x, y: c[0].y, ox: c[1].x, oy: c[1].y }) && !G.hasIn({ x: c[3].x, y: c[3].y, ix: c[2].x, iy: c[2].y })) pts.push(c[3].x, c[3].y);
        else G.bezFlatten(c[0], c[1], c[2], c[3], tol, pts);
      });
      pts.closed = !!s.closed;
      return pts;
    });
  };

  /** SVG path data for sub-paths (precision = decimals). */
  G.toSvgD = function (subs, precision) {
    var p = precision === undefined ? 3 : precision;
    var f = function (v) { var s = (Math.round(v * Math.pow(10, p)) / Math.pow(10, p)).toString(); return s === '-0' ? '0' : s; };
    var out = [];
    subs.forEach(function (s) {
      var n = s.nodes;
      if (!n.length) return;
      out.push('M' + f(n[0].x) + ' ' + f(n[0].y));
      var segs = G.segments(s);
      for (var i = 0; i < segs.length; i++) {
        var c = segs[i], line = Math.abs(c[1].x - c[0].x) < EPS && Math.abs(c[1].y - c[0].y) < EPS && Math.abs(c[2].x - c[3].x) < EPS && Math.abs(c[2].y - c[3].y) < EPS;
        if (s.closed && i === segs.length - 1 && line) break; // Z draws the closing line
        out.push(line ? 'L' + f(c[3].x) + ' ' + f(c[3].y) : 'C' + f(c[1].x) + ' ' + f(c[1].y) + ' ' + f(c[2].x) + ' ' + f(c[2].y) + ' ' + f(c[3].x) + ' ' + f(c[3].y));
      }
      if (s.closed) out.push('Z');
    });
    return out.join('');
  };

  /** Build a canvas Path2D (or call into any ctx with moveTo/lineTo/bezierCurveTo/closePath). */
  G.tracePath = function (ctx, subs) {
    subs.forEach(function (s) {
      var n = s.nodes;
      if (!n.length) return;
      ctx.moveTo(n[0].x, n[0].y);
      G.segments(s).forEach(function (c) {
        if (c[1].x === c[0].x && c[1].y === c[0].y && c[2].x === c[3].x && c[2].y === c[3].y) ctx.lineTo(c[3].x, c[3].y);
        else ctx.bezierCurveTo(c[1].x, c[1].y, c[2].x, c[2].y, c[3].x, c[3].y);
      });
      if (s.closed) ctx.closePath();
    });
  };

  /** Parse SVG path data into sub-paths (absolute nodes). Arcs become cubics. */
  G.parseSvgD = function (d) {
    var tokens = String(d || '').match(/[a-df-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
    var i = 0, subs = [], cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = '', lastC = null, lastQ = null;
    function num() { return parseFloat(tokens[i++]); }
    function isNum() { return i < tokens.length && !/^[a-z]$/i.test(tokens[i]); }
    function start(px, py) { cur = { closed: false, nodes: [G.node(px, py)] }; subs.push(cur); sx = px; sy = py; }
    function last() { return cur.nodes[cur.nodes.length - 1]; }
    function cubic(x1, y1, x2, y2, px, py) {
      if (!cur) start(x, y);
      var l = last(); l.ox = x1; l.oy = y1;
      var n = G.node(px, py); n.ix = x2; n.iy = y2;
      cur.nodes.push(n);
      x = px; y = py;
    }
    function line(px, py) { if (!cur) start(x, y); cur.nodes.push(G.node(px, py)); x = px; y = py; }
    while (i < tokens.length) {
      if (/^[a-z]$/i.test(tokens[i])) cmd = tokens[i++];
      else if (!cmd) { i++; continue; }
      var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
      if (C === 'Z') {
        if (cur) {
          var f0 = cur.nodes[0], l0 = last();
          if (cur.nodes.length > 1 && Math.abs(f0.x - l0.x) < 1e-6 && Math.abs(f0.y - l0.y) < 1e-6) { f0.ix = l0.ix; f0.iy = l0.iy; cur.nodes.pop(); }
          cur.closed = true; x = sx; y = sy; cur = null;
        }
        lastC = lastQ = null;
        continue;
      }
      if (!isNum()) { cmd = ''; continue; }
      if (C === 'M') { var mx = num() + ox, my = num() + oy; start(mx, my); x = mx; y = my; cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
      if (C === 'L') { line(num() + ox, num() + oy); lastC = lastQ = null; }
      else if (C === 'H') { line(num() + (rel ? x : 0), y); lastC = lastQ = null; }
      else if (C === 'V') { line(x, num() + (rel ? y : 0)); lastC = lastQ = null; }
      else if (C === 'C') { var a1 = num() + ox, b1 = num() + oy, a2 = num() + ox, b2 = num() + oy, a3 = num() + ox, b3 = num() + oy; cubic(a1, b1, a2, b2, a3, b3); lastC = { x: a2, y: b2 }; lastQ = null; }
      else if (C === 'S') {
        var r1x = lastC ? 2 * x - lastC.x : x, r1y = lastC ? 2 * y - lastC.y : y;
        var s2x = num() + ox, s2y = num() + oy, s3x = num() + ox, s3y = num() + oy;
        cubic(r1x, r1y, s2x, s2y, s3x, s3y); lastC = { x: s2x, y: s2y }; lastQ = null;
      } else if (C === 'Q' || C === 'T') {
        var qx, qy;
        if (C === 'Q') { qx = num() + ox; qy = num() + oy; } else { qx = lastQ ? 2 * x - lastQ.x : x; qy = lastQ ? 2 * y - lastQ.y : y; }
        var ex = num() + ox, ey = num() + oy;
        cubic(x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey), ex, ey);
        lastQ = { x: qx, y: qy }; lastC = null;
      } else if (C === 'A') {
        var rx = num(), ry = num(), rot = num(), large = num(), sweep = num(), ax = num() + ox, ay = num() + oy;
        G.arcToCubics(x, y, rx, ry, rot, large, sweep, ax, ay).forEach(function (c) { cubic(c[0], c[1], c[2], c[3], c[4], c[5]); });
        lastC = lastQ = null;
      } else { i++; }
    }
    return subs.filter(function (s) { return s.nodes.length > 0; });
  };

  /** SVG elliptical arc to cubic Béziers: [[x1,y1,x2,y2,x,y], ...] */
  G.arcToCubics = function (x1, y1, rx, ry, angle, large, sweep, x2, y2) {
    if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
    var phi = angle * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
    rx = Math.abs(rx); ry = Math.abs(ry);
    var lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    var sign = large === sweep ? -1 : 1;
    var num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    var co = sign * Math.sqrt(Math.max(0, num / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    var cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    var cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    var ang = function (ux, uy, vx, vy) { var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
    var t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
    var segs = Math.ceil(Math.abs(dt) / (Math.PI / 2)), out = [];
    var d = dt / segs, k = 4 / 3 * Math.tan(d / 4);
    for (var i = 0; i < segs; i++) {
      var a1 = t1 + i * d, a2 = a1 + d;
      var c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
      var p = function (px, py) { return [cos * rx * px - sin * ry * py + cx, sin * rx * px + cos * ry * py + cy]; };
      var q1 = p(c1 - k * s1, s1 + k * c1), q2 = p(c2 + k * s2, s2 - k * c2), q3 = p(c2, s2);
      out.push([q1[0], q1[1], q2[0], q2[1], q3[0], q3[1]]);
    }
    return out;
  };

  // ------------------------------------------------------------------ simplify and fit
  /** Ramer–Douglas–Peucker on a flat [x,y,...] list. */
  G.simplify = function (pts, tol) {
    var n = pts.length / 2;
    if (n < 3) return pts.slice();
    var keep = new Uint8Array(n);
    keep[0] = keep[n - 1] = 1;
    var stack = [[0, n - 1]];
    while (stack.length) {
      var r = stack.pop(), a = r[0], b = r[1], maxD = 0, idx = -1;
      for (var i = a + 1; i < b; i++) {
        var d = G.nearestOnSegment(pts[i * 2], pts[i * 2 + 1], pts[a * 2], pts[a * 2 + 1], pts[b * 2], pts[b * 2 + 1]).d;
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
    }
    var out = [];
    for (var j = 0; j < n; j++) if (keep[j]) out.push(pts[j * 2], pts[j * 2 + 1]);
    return out;
  };

  // Schneider's algorithm: fit cubic Béziers through points within `error`.
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function mulS(a, s) { return { x: a.x * s, y: a.y * s }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function norm(a) { var l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; }
  function chordParams(p, first, last) {
    var u = [0];
    for (var i = first + 1; i <= last; i++) u.push(u[u.length - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
    var total = u[u.length - 1] || 1;
    return u.map(function (v) { return v / total; });
  }
  function generate(p, first, last, u, t1, t2) {
    var A = [], n = last - first + 1;
    for (var i = 0; i < n; i++) {
      var t = u[i], mt = 1 - t;
      A.push([mulS(t1, 3 * mt * mt * t), mulS(t2, 3 * mt * t * t)]);
    }
    var C = [[0, 0], [0, 0]], X = [0, 0], p0 = p[first], p3 = p[last];
    for (var j = 0; j < n; j++) {
      var tt = u[j], m = 1 - tt;
      C[0][0] += dot(A[j][0], A[j][0]); C[0][1] += dot(A[j][0], A[j][1]);
      C[1][0] = C[0][1]; C[1][1] += dot(A[j][1], A[j][1]);
      var tmp = sub(p[first + j], add(mulS(p0, m * m * m + 3 * m * m * tt), mulS(p3, 3 * m * tt * tt + tt * tt * tt)));
      X[0] += dot(A[j][0], tmp); X[1] += dot(A[j][1], tmp);
    }
    var det = C[0][0] * C[1][1] - C[1][0] * C[0][1];
    var a1 = det ? (X[0] * C[1][1] - X[1] * C[0][1]) / det : 0;
    var a2 = det ? (C[0][0] * X[1] - C[1][0] * X[0]) / det : 0;
    var segLen = Math.hypot(p3.x - p0.x, p3.y - p0.y), eps = 1e-6 * segLen;
    if (a1 < eps || a2 < eps) { a1 = a2 = segLen / 3; }
    return [p0, add(p0, mulS(t1, a1)), add(p3, mulS(t2, a2)), p3];
  }
  function maxError(p, first, last, bez, u) {
    var maxD = 0, split = Math.floor((last - first + 1) / 2) + first;
    for (var i = first + 1; i < last; i++) {
      var q = G.bez(bez[0], bez[1], bez[2], bez[3], u[i - first]);
      var d = (q.x - p[i].x) * (q.x - p[i].x) + (q.y - p[i].y) * (q.y - p[i].y);
      if (d >= maxD) { maxD = d; split = i; }
    }
    return { d: maxD, split: split };
  }
  function reparam(p, first, last, u, bez) {
    return u.map(function (t, i) {
      var pt = p[first + i], q = G.bez(bez[0], bez[1], bez[2], bez[3], t);
      var d1 = G.bezDeriv(bez[0], bez[1], bez[2], bez[3], t);
      var mt = 1 - t;
      var d2 = {
        x: 6 * mt * (bez[2].x - 2 * bez[1].x + bez[0].x) + 6 * t * (bez[3].x - 2 * bez[2].x + bez[1].x),
        y: 6 * mt * (bez[2].y - 2 * bez[1].y + bez[0].y) + 6 * t * (bez[3].y - 2 * bez[2].y + bez[1].y)
      };
      var num = (q.x - pt.x) * d1.x + (q.y - pt.y) * d1.y;
      var den = d1.x * d1.x + d1.y * d1.y + (q.x - pt.x) * d2.x + (q.y - pt.y) * d2.y;
      return den ? G.clamp(t - num / den, 0, 1) : t;
    });
  }
  function fitCubic(p, first, last, t1, t2, err, out, depth) {
    if (last - first === 1) {
      var dd = Math.hypot(p[last].x - p[first].x, p[last].y - p[first].y) / 3;
      out.push([p[first], add(p[first], mulS(t1, dd)), add(p[last], mulS(t2, dd)), p[last]]);
      return;
    }
    var u = chordParams(p, first, last), bez = generate(p, first, last, u, t1, t2), e = maxError(p, first, last, bez, u);
    if (e.d < err * err) { out.push(bez); return; }
    if (e.d < err * err * 16) {
      for (var k = 0; k < 6; k++) {
        u = reparam(p, first, last, u, bez);
        bez = generate(p, first, last, u, t1, t2);
        e = maxError(p, first, last, bez, u);
        if (e.d < err * err) { out.push(bez); return; }
      }
    }
    if (depth > 40) { out.push(bez); return; }
    var s = e.split, tc = norm(sub(p[s - 1], p[s + 1]));
    fitCubic(p, first, s, t1, tc, err, out, depth + 1);
    fitCubic(p, s, last, mulS(tc, -1), t2, err, out, depth + 1);
  }
  /** Fit a smooth path through [x,y,...] points; returns nodes (open sub-path). */
  G.fitNodes = function (pts, error, closed) {
    var p = [];
    for (var i = 0; i < pts.length; i += 2) {
      if (p.length && Math.abs(p[p.length - 1].x - pts[i]) < 1e-9 && Math.abs(p[p.length - 1].y - pts[i + 1]) < 1e-9) continue;
      p.push({ x: pts[i], y: pts[i + 1] });
    }
    if (p.length < 2) return p.map(function (q) { return G.node(q.x, q.y); });
    if (closed && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) > 1e-6) p.push({ x: p[0].x, y: p[0].y });
    var curves = [];
    var t1 = closed ? norm(sub(p[1], p[p.length - 2])) : norm(sub(p[1], p[0]));
    var t2 = closed ? mulS(t1, -1) : norm(sub(p[p.length - 2], p[p.length - 1]));
    fitCubic(p, 0, p.length - 1, t1, t2, error || 1, curves, 0);
    var nodes = [G.node(curves[0][0].x, curves[0][0].y, 1)];
    curves.forEach(function (c) {
      var prev = nodes[nodes.length - 1];
      prev.ox = c[1].x; prev.oy = c[1].y;
      var n = G.node(c[3].x, c[3].y, 1);
      n.ix = c[2].x; n.iy = c[2].y;
      nodes.push(n);
    });
    if (closed && nodes.length > 2) { var lastN = nodes.pop(); nodes[0].ix = lastN.ix; nodes[0].iy = lastN.iy; }
    else { nodes[0].t = 0; nodes[nodes.length - 1].t = 0; }
    return nodes;
  };

  /** Moving-average smoothing of a stroke (keeps the end points). */
  G.smoothPoints = function (pts, radius) {
    var n = pts.length / 2;
    if (n < 3 || radius < 1) return pts.slice();
    var out = [];
    for (var i = 0; i < n; i++) {
      var a = Math.max(0, i - radius), b = Math.min(n - 1, i + radius), sx = 0, sy = 0;
      for (var j = a; j <= b; j++) { sx += pts[j * 2]; sy += pts[j * 2 + 1]; }
      out.push(sx / (b - a + 1), sy / (b - a + 1));
    }
    out[0] = pts[0]; out[1] = pts[1];
    out[out.length - 2] = pts[pts.length - 2]; out[out.length - 1] = pts[pts.length - 1];
    return out;
  };

  /** Signed area of a polygon [x,y,...] (positive = clockwise in screen coordinates). */
  G.area = function (pts) {
    var a = 0, n = pts.length;
    for (var i = 0; i < n; i += 2) {
      var j = (i + 2) % n;
      a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
    }
    return a / 2;
  };

  /** Round a value to a step (for snapping). */
  G.snapTo = function (v, step) { return step ? Math.round(v / step) * step : v; };

  /**
   * Scan-convert closed polygons the way a picture's pixels are defined: pixel (x, y) is
   * inside when its centre (x + 0.5, y + 0.5) is inside (non-zero winding, or even-odd).
   * No anti-aliasing, so shapes that share an edge never both take a pixel and never leave
   * a gap. polys: [[x, y, x, y, ...]] (Float64Array or Array, implicitly closed), in pixels
   * relative to the output's top-left (plus the offset ox, oy). Calls span(y, x0, x1) for each
   * run of covered pixels x0 <= x < x1, within 0 <= x < W and 0 <= y < H.
   */
  // scratch buffers reused by scanFill (it is called once per shape, millions of times)
  var SF = { cap: 0, rows: 0 };
  function sfGrow(n) {
    if (SF.cap >= n) return;
    var c = Math.max(n, SF.cap * 2, 256);
    SF.cap = c;
    SF.X0 = new Float64Array(c); SF.Y0 = new Float64Array(c); SF.DX = new Float64Array(c); SF.XS = new Float64Array(c);
    SF.DIR = new Int8Array(c); SF.R0 = new Int32Array(c); SF.R1 = new Int32Array(c); SF.ORD = new Int32Array(c); SF.ACT = new Int32Array(c);
  }
  G.scanFill = function (polys, evenOdd, W, H, span, ox, oy) {
    ox = ox || 0; oy = oy || 0; // offset added to every point
    var total = 0, p, i;
    for (p = 0; p < polys.length; p++) total += polys[p].length >> 1;
    if (!total) return;
    sfGrow(total);
    var X0 = SF.X0, Y0 = SF.Y0, DX = SF.DX, XS = SF.XS, DIR = SF.DIR, R0 = SF.R0, R1 = SF.R1, ORD = SF.ORD, ACT = SF.ACT;
    var e = 0, first = H, last = -1;
    for (p = 0; p < polys.length; p++) {
      var pts = polys[p], n = pts.length >> 1;
      for (i = 0; i < n; i++) {
        var j = i + 1 === n ? 0 : i + 1;
        var xa = pts[i * 2] + ox, ya = pts[i * 2 + 1] + oy, xb = pts[j * 2] + ox, yb = pts[j * 2 + 1] + oy, dir = 1;
        if (ya === yb) continue;
        if (ya > yb) { var t = xa; xa = xb; xb = t; t = ya; ya = yb; yb = t; dir = -1; }
        // rows whose centre lies in [ya, yb): half-open, so a vertex counts once
        var r0 = Math.ceil(ya - 0.5), r1 = Math.ceil(yb - 0.5) - 1;
        if (r0 > r1 || r1 < 0 || r0 >= H) continue;
        if (r0 < 0) r0 = 0;
        if (r1 > H - 1) r1 = H - 1;
        X0[e] = xa; Y0[e] = ya; DX[e] = (xb - xa) / (yb - ya); DIR[e] = dir; R0[e] = r0; R1[e] = r1;
        if (r0 < first) first = r0;
        if (r1 > last) last = r1;
        e++;
      }
    }
    if (!e) return;
    // edges in order of their first row (counting sort)
    var range = last - first + 2;
    if (SF.rows < range) { SF.rows = Math.max(range, SF.rows * 2, 256); SF.CNT = new Int32Array(SF.rows); }
    var CNT = SF.CNT;
    for (i = 0; i < range; i++) CNT[i] = 0;
    for (i = 0; i < e; i++) CNT[R0[i] - first + 1]++;
    for (i = 1; i < range; i++) CNT[i] += CNT[i - 1];
    for (i = 0; i < e; i++) ORD[CNT[R0[i] - first]++] = i;
    var next = 0, k = 0;
    for (var row = first; row <= last; row++) {
      while (next < e && R0[ORD[next]] === row) ACT[k++] = ORD[next++];
      var yc = row + 0.5, m = 0;
      for (var q = 0; q < k; q++) {
        var ed = ACT[q];
        if (R1[ed] < row) continue; // finished
        ACT[m++] = ed;
        XS[ed] = X0[ed] + (yc - Y0[ed]) * DX[ed];
      }
      k = m;
      // nearly sorted from the last row: insertion sort
      for (var s2 = 1; s2 < k; s2++) {
        var v = ACT[s2], vx = XS[v], w = s2 - 1;
        while (w >= 0 && XS[ACT[w]] > vx) { ACT[w + 1] = ACT[w]; w--; }
        ACT[w + 1] = v;
      }
      var wind = 0, start = 0;
      for (var c = 0; c < k; c++) {
        var ec = ACT[c], was = evenOdd ? (wind & 1) : wind !== 0;
        wind += DIR[ec];
        var now = evenOdd ? (wind & 1) : wind !== 0;
        if (!was && now) start = XS[ec];
        else if (was && !now) {
          var x0 = Math.ceil(start - 0.5), x1 = Math.ceil(XS[ec] - 0.5);
          if (x0 < 0) x0 = 0;
          if (x1 > W) x1 = W;
          if (x1 > x0) span(row, x0, x1);
        }
      }
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  root.BGeom = G;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
