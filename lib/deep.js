/*!
 * BloodGraphics infinite zoom: drawing what lies around the zoom frame being edited. The frames
 * around it are thousands to millions of times larger than the screen, beyond what the
 * canvas's own (32-bit) coordinates can hold, so their shapes are turned into screen
 * coordinates here with 64-bit numbers: curves are split only where they cross the screen,
 * strokes become their outline near the screen, everything is clipped to the screen and only
 * then drawn. Levels further out than PRECISE are shown as the colour under the middle of the
 * screen (their stored coordinates do not go finer than that). Licensed GPL-2.0-only.
 *
 *   BDeep.draw(ctx, chain, cam, opts)
 *     chain: [{ doc, ox, oy }, ...] from the parent outwards: chain[0].doc is the document the
 *            frame being edited lies in, at (chain[0].ox, chain[0].oy); chain[1].doc is the one
 *            chain[0].doc lies in, and so on (the last is the page).
 *     cam:   { x, y, s, dpr, w, h } the view of the frame being edited (CSS px) and the canvas
 *            size in device px.
 *     opts:  { page: true (the last document has a page), bg: css colour around the page,
 *              values: shape key values }
 */
(function (root) {
  'use strict';
  var B = root.BGSI, G = root.BGeom;
  var F = (B && B.FRAME) || 4096;
  var PRECISE = 2;     // levels drawn as shapes; further out: the colour at the middle
  var FLAT = 0.2;      // device px a curve may be off its straight pieces
  var D = { PRECISE: PRECISE };

  // ------------------------------------------------------------------ coordinates
  /** Device point of a point of chain level j (1 = the parent) [x, y] -> [dx, dy]. */
  function devMap(chain, cam, j) {
    var k = cam.s * cam.dpr, cx = cam.x * cam.dpr, cy = cam.y * cam.dpr;
    return function (x, y) {
      // outermost first: each step exact for points near the screen (whole offsets, x4096)
      for (var i = j - 1; i >= 0; i--) { x = (x - chain[i].ox) * F; y = (y - chain[i].oy) * F; }
      return [x * k + cx, y * k + cy];
    };
  }
  /** The other way: a device point -> chain level j coordinates (for culling and sampling). */
  function levelPoint(chain, cam, j, dx, dy) {
    var x = (dx / cam.dpr - cam.x) / cam.s, y = (dy / cam.dpr - cam.y) / cam.s;
    for (var i = 0; i < j; i++) { x = chain[i].ox + x / F; y = chain[i].oy + y / F; }
    return [x, y];
  }
  /** Device px per unit of chain level j (may be beyond 1e15: only for sizes). */
  function levelScale(cam, j) { return cam.s * cam.dpr * Math.pow(F, j); }

  // ------------------------------------------------------------------ clipping
  /** Sutherland-Hodgman: a closed polygon [x, y, ...] clipped to a rectangle. */
  function clipPoly(p, r) {
    var out = p;
    var edges = [[0, r.x0, 1], [0, r.x1, -1], [1, r.y0, 1], [1, r.y1, -1]];
    for (var e = 0; e < 4 && out.length >= 6; e++) {
      var ax = edges[e][0], lim = edges[e][1], sg = edges[e][2], inp = out, n = inp.length / 2, res = [];
      for (var i = 0; i < n; i++) {
        var cx = inp[i * 2], cy = inp[i * 2 + 1], pi = (i + n - 1) % n, px = inp[pi * 2], py = inp[pi * 2 + 1];
        var cv = ax ? cy : cx, pv = ax ? py : px, cin = (cv - lim) * sg >= 0, pin = (pv - lim) * sg >= 0;
        if (cin !== pin) {
          var t = (lim - pv) / (cv - pv);
          res.push(px + (cx - px) * t, py + (cy - py) * t);
        }
        if (cin) res.push(cx, cy);
      }
      out = res;
    }
    return out.length >= 6 ? out : null;
  }
  function boxHits(minx, miny, maxx, maxy, r) { return !(maxx < r.x0 || minx > r.x1 || maxy < r.y0 || miny > r.y1); }

  // ------------------------------------------------------------------ curves near the screen
  /** A cubic (device points) as straight pieces, split only where it can be seen. */
  function cubic(ax, ay, bx, by, cx, cy, dx, dy, r, out, depth) {
    var minx = Math.min(ax, bx, cx, dx), maxx = Math.max(ax, bx, cx, dx), miny = Math.min(ay, by, cy, dy), maxy = Math.max(ay, by, cy, dy);
    if (depth > 64 || !boxHits(minx, miny, maxx, maxy, r)) { out.push(dx, dy); return; }
    var ux = dx - ax, uy = dy - ay, L = Math.hypot(ux, uy);
    var flat = L > 1e-9 ? Math.max(Math.abs((bx - ax) * uy - (by - ay) * ux), Math.abs((cx - ax) * uy - (cy - ay) * ux)) / L : Math.max(Math.hypot(bx - ax, by - ay), Math.hypot(cx - ax, cy - ay));
    if (flat <= FLAT) { out.push(dx, dy); return; }
    var abx = (ax + bx) / 2, aby = (ay + by) / 2, bcx = (bx + cx) / 2, bcy = (by + cy) / 2, cdx = (cx + dx) / 2, cdy = (cy + dy) / 2;
    var abcx = (abx + bcx) / 2, abcy = (aby + bcy) / 2, bcdx = (bcx + cdx) / 2, bcdy = (bcy + cdy) / 2, mx = (abcx + bcdx) / 2, my = (abcy + bcdy) / 2;
    cubic(ax, ay, abx, aby, abcx, abcy, mx, my, r, out, depth + 1);
    cubic(mx, my, bcdx, bcdy, cdx, cdy, dx, dy, r, out, depth + 1);
  }
  /** Sub-paths (item space) -> device polylines [{ pts, closed }] near the rectangle r. */
  function flatten(subs, T, map, r) {
    var out = [];
    subs.forEach(function (sp) {
      var ns = sp.nodes || [];
      if (!ns.length) return;
      var P = function (x, y) { var q = G.apply(T, x, y); return map(q.x, q.y); };
      var first = P(ns[0].x, ns[0].y), pts = [first[0], first[1]];
      var count = sp.closed ? ns.length : ns.length - 1;
      for (var i = 0; i < count; i++) {
        var a = ns[i], b = ns[(i + 1) % ns.length];
        var p0 = P(a.x, a.y), p1 = P(a.ox, a.oy), p2 = P(b.ix, b.iy), p3 = P(b.x, b.y);
        cubic(p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], r, pts, 0);
      }
      out.push({ pts: pts, closed: !!sp.closed });
    });
    return out;
  }

  // ------------------------------------------------------------------ strokes near the screen
  function ccw(p) { var a = 0, n = p.length / 2; for (var i = 0; i < n; i++) { var j = (i + 1) % n; a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1]; } return a >= 0 ? p : reverse(p); }
  function reverse(p) { var o = []; for (var i = p.length / 2 - 1; i >= 0; i--) o.push(p[i * 2], p[i * 2 + 1]); return o; }
  /** A round dot of radius hw at (x, y), only as much of it as can matter for rectangle r. */
  function disk(x, y, hw, r, add) {
    var corners = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
    var near = Math.max(r.x0 - x, 0, x - r.x1), nearY = Math.max(r.y0 - y, 0, y - r.y1);
    if (Math.hypot(near, nearY) > hw) return; // does not reach the screen
    if (corners.every(function (c) { return Math.hypot(c[0] - x, c[1] - y) <= hw; })) { add([r.x0, r.y0, r.x1, r.y0, r.x1, r.y1, r.x0, r.y1]); return; }
    var step = 2 * Math.acos(Math.max(-1, 1 - FLAT / Math.max(hw, FLAT)));
    var a0 = 0, a1 = Math.PI * 2, inside = x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    if (!inside && hw > 4 * Math.max(r.x1 - r.x0, r.y1 - r.y0)) {
      // a huge dot seen from outside: only the arc facing the screen
      var angs = corners.map(function (c) { return Math.atan2(c[1] - y, c[0] - x); }), mid = Math.atan2((r.y0 + r.y1) / 2 - y, (r.x0 + r.x1) / 2 - x);
      var lo = 0, hi = 0;
      angs.forEach(function (t) { var d = Math.atan2(Math.sin(t - mid), Math.cos(t - mid)); lo = Math.min(lo, d); hi = Math.max(hi, d); });
      a0 = mid + lo - step; a1 = mid + hi + step;
    }
    var n = Math.min(4096, Math.max(8, Math.ceil((a1 - a0) / step))), p = [];
    if (a1 - a0 < Math.PI * 2 - 1e-9) p.push(x, y);
    for (var i = 0; i <= n; i++) { var t = a0 + (a1 - a0) * i / n; p.push(x + Math.cos(t) * hw, y + Math.sin(t) * hw); }
    add(p);
  }
  /** The outline of a stroke of half width hw (device px) along device polylines, near r. */
  function strokeShapes(lines, hw, r, add, round) {
    var rr = { x0: r.x0 - hw, y0: r.y0 - hw, x1: r.x1 + hw, y1: r.y1 + hw };
    lines.forEach(function (ln) {
      var p = ln.pts, n = p.length / 2;
      if (n === 1) { disk(p[0], p[1], hw, r, add); return; }
      var segs = ln.closed ? n : n - 1;
      for (var i = 0; i < segs; i++) {
        var j = (i + 1) % n, ax = p[i * 2], ay = p[i * 2 + 1], bx = p[j * 2], by = p[j * 2 + 1];
        if (!boxHits(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), rr)) continue;
        var dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
        if (L < 1e-12) continue;
        var nx = -dy / L * hw, ny = dx / L * hw;
        add([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]);
        if (round !== false) disk(bx, by, hw, r, add);
        if (i === 0 && round !== false) disk(ax, ay, hw, r, add);
      }
    });
  }

  // ------------------------------------------------------------------ colours
  function css(p) {
    if (!p) return null;
    if (typeof p === 'string') return B.css(p);
    var st = p.stops || [];
    if (!st.length) return null;
    var c = st.length > 1 ? B.mixColor(st[0][1], st[st.length - 1][1], 0.5) : st[0][1];
    return B.css(c);
  }
  function rgbaCss(c) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (c[3] === undefined ? 1 : c[3] > 1 ? c[3] / 255 : c[3]) + ')'; }

  // ------------------------------------------------------------------ one level
  function fillPolys(ctx, polys, color, rule) {
    if (!polys.length || !color) return;
    ctx.beginPath();
    polys.forEach(function (p) {
      ctx.moveTo(p[0], p[1]);
      for (var i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.closePath();
    });
    ctx.fillStyle = color;
    ctx.fill(rule || 'nonzero');
  }
  /*
   * Colour of a converted picture (mosaic or smooth) at a point of its own (item) space, or null.
   * Far in, one pixel covers the screen many times over: the answer is kept per pixel.
   */
  var picCache = new Map(), picIds = typeof WeakMap !== 'undefined' ? new WeakMap() : null, picSeq = 0;
  function pictureColor(it, x, y) {
    var data = it.type === 'mosaic' ? it.m : it.sm;
    if (!data) return null;
    var px = Math.floor(x), py = Math.floor(y), id = picIds ? picIds.get(data) : null;
    if (picIds && !id) { id = ++picSeq; picIds.set(data, id); }
    var key = id + ':' + px + ',' + py;
    if (id && picCache.has(key)) return picCache.get(key);
    var col = null;
    if (it.type === 'smooth' && B.smoothColorAt) { var c = B.smoothColorAt(it.sm, x, y); col = !c ? null : typeof c === 'string' ? B.css(c) : rgbaCss(c); }
    else if (it.type === 'mosaic' && B.sampleItems) {
      var b = B.mosaicBounds(it.m);
      if (x >= b.x0 && y >= b.y0 && x < b.x1 && y < b.y1) {
        var out = new Uint8ClampedArray(4);
        // (the point is in the picture's own space already: sampled without its placement)
        try { B.sampleItems([{ type: 'mosaic', m: it.m, visible: true }], px, py, 1, 1, out); col = out[3] ? rgbaCss([out[0], out[1], out[2], out[3]]) : null; } catch (e) { col = null; }
      }
    }
    if (id) { if (picCache.size > 512) picCache.clear(); picCache.set(key, col); }
    return col;
  }
  function drawItem(ctx, doc, it, M, map, r, k, rc, cx, cy) {
    if (it.visible === false) return;
    if (it.type === 'group') {
      var a0 = ctx.globalAlpha;
      if (it.style && it.style.opacity !== undefined) ctx.globalAlpha *= it.style.opacity;
      var Mg = G.mul(M, it.tf || G.I());
      (it.items || []).forEach(function (c) { drawItem(ctx, doc, c, Mg, map, r, k, rc, cx, cy); });
      ctx.globalAlpha = a0;
      return;
    }
    if (it.type === 'text') return; // (letters are not drawn this far in)
    var a1 = ctx.globalAlpha;
    if (it.type === 'mosaic' || it.type === 'smooth') {
      // a picture this far in is the colour under the middle of the screen, inside its edges
      var T = G.mul(M, it.tf || G.I()), inv = G.inv(T), q = G.apply(inv, cx, cy);
      var col = pictureColor(it, q.x, q.y);
      if (!col) return;
      var bb = it.type === 'mosaic' ? B.mosaicBounds(it.m) : { x0: 0, y0: 0, x1: it.sm.w, y1: it.sm.h };
      var poly = [];
      [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]].forEach(function (c) { var p = G.apply(T, c[0], c[1]), d = map(p.x, p.y); poly.push(d[0], d[1]); });
      var cp = clipPoly(ccw(poly), r);
      if (cp) fillPolys(ctx, [cp], col);
      return;
    }
    var res = B.resolve(doc, it, rc), st = res.style || {};
    if (!res.subs.length) return;
    var Ti = G.mul(M, res.tf);
    if (st.opacity !== undefined && st.opacity < 1) ctx.globalAlpha *= Math.max(0, st.opacity);
    var hw = st.stroke && st.width > 0 ? st.width / 2 * G.scaleOf(Ti) * k : 0;
    var rr = { x0: r.x0 - hw - 2, y0: r.y0 - hw - 2, x1: r.x1 + hw + 2, y1: r.y1 + hw + 2 };
    var lines = flatten(res.subs, Ti, map, rr);
    if (st.fill) {
      var polys = [];
      lines.forEach(function (ln) { if (ln.pts.length >= 6) { var c = clipPoly(ln.pts, r); if (c) polys.push(c); } });
      fillPolys(ctx, polys, css(st.fill), st.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    }
    if (hw > 0) {
      var shapes = [];
      strokeShapes(lines, hw, r, function (p) { var c = clipPoly(ccw(p), r); if (c) shapes.push(c); }, st.join !== 'miter' || st.cap === 'round');
      fillPolys(ctx, shapes, css(st.stroke), 'nonzero');
    }
    ctx.globalAlpha = a1;
  }
  /** One level (a document and maybe its page) drawn as shapes. */
  function drawLevel(ctx, doc, map, r, k, opts, isPage, cx, cy) {
    if (isPage && opts.page !== false) {
      var c = doc.canvas, bg = c.background && B.rgba(c.background)[3] > 0 ? B.css(c.background) : '#ffffff', poly = [];
      [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]].forEach(function (p) { var d = map(p[0], p[1]); poly.push(d[0], d[1]); });
      var cp = clipPoly(ccw(poly), r);
      if (cp) fillPolys(ctx, [cp], bg);
    }
    var rc = { values: opts.values || {}, boneCache: {} };
    (function layers(list) {
      (list || []).forEach(function (l) {
        if (l.visible === false) return;
        var a = ctx.globalAlpha;
        if (l.opacity !== undefined && l.opacity < 1) ctx.globalAlpha *= l.opacity;
        if (l.children) layers(l.children);
        else if (l.type === 'vector') (l.items || []).forEach(function (it) { drawItem(ctx, doc, it, G.I(), map, r, k, rc, cx, cy); });
        ctx.globalAlpha = a;
      });
    })(doc.layers);
  }

  // ------------------------------------------------------------------ further out: a colour
  function inside(pts, x, y, evenodd) {
    var w = 0, n = pts.length / 2, cross = 0;
    for (var i = 0; i < n; i++) {
      var j = (i + 1) % n, ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[j * 2], by = pts[j * 2 + 1];
      if ((ay <= y) !== (by <= y)) {
        var t = (y - ay) / (by - ay), xx = ax + t * (bx - ax);
        if (xx > x) { cross++; w += by > ay ? 1 : -1; }
      }
    }
    return evenodd ? cross % 2 === 1 : w !== 0;
  }
  function nearLine(pts, x, y, hw, closed) {
    var n = pts.length / 2, segs = closed ? n : n - 1;
    for (var i = 0; i < segs; i++) {
      var j = (i + 1) % n, ax = pts[i * 2], ay = pts[i * 2 + 1], dx = pts[j * 2] - ax, dy = pts[j * 2 + 1] - ay, l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= hw) return true;
    }
    return false;
  }
  /** The colour a document shows at (x, y) of its own coordinates: topmost item first. */
  function colorAt(doc, x, y, opts, isPage) {
    var found = null, rc = { values: opts.values || {}, boneCache: {} };
    if (isPage && opts.page !== false) {
      var c = doc.canvas;
      if (x >= 0 && y >= 0 && x <= c.width && y <= c.height) found = c.background && B.rgba(c.background)[3] > 0 ? B.css(c.background) : '#ffffff';
    }
    var id = function (px, py) { return [px, py]; };
    var test = function (it, M) {
      if (it.visible === false || it.type === 'text') return;
      if (it.type === 'group') { (it.items || []).forEach(function (cI) { test(cI, G.mul(M, it.tf || G.I())); }); return; }
      if (it.type === 'mosaic' || it.type === 'smooth') {
        var T = G.mul(M, it.tf || G.I()), q = G.apply(G.inv(T), x, y), col = pictureColor(it, q.x, q.y);
        if (col) found = col;
        return;
      }
      var res = B.resolve(doc, it, rc), st = res.style || {};
      if (!res.subs.length) return;
      var Ti = G.mul(M, res.tf), b = B.itemBoxLoose ? B.itemBoxLoose(doc, it) : null;
      if (b) { var bb = [[b.x0, b.y0], [b.x1, b.y1]].map(function (p) { return G.apply(M, p[0], p[1]); }); if (x < Math.min(bb[0].x, bb[1].x) || x > Math.max(bb[0].x, bb[1].x) || y < Math.min(bb[0].y, bb[1].y) || y > Math.max(bb[0].y, bb[1].y)) return; }
      var size = b ? Math.max(b.x1 - b.x0, b.y1 - b.y0) : 1, big = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
      var save = FLAT, lines;
      FLAT = Math.max(1e-9, size / 4000);
      try { lines = flatten(res.subs, Ti, id, big); } finally { FLAT = save; }
      if (st.stroke && st.width > 0 && lines.some(function (ln) { return nearLine(ln.pts, x, y, st.width / 2 * G.scaleOf(Ti), ln.closed); })) { found = css(st.stroke); return; }
      if (st.fill) {
        var all = [];
        lines.forEach(function (ln) { all = all.concat(ln.pts); });
        // every sub-path counts (holes too): winding over all rings
        var w = 0, cross = 0;
        lines.forEach(function (ln) { if (ln.pts.length >= 6 && inside(ln.pts, x, y, false)) w++; if (ln.pts.length >= 6 && inside(ln.pts, x, y, true)) cross++; });
        if (st.rule === 'evenodd' ? cross % 2 === 1 : w > 0) found = css(st.fill);
      }
    };
    (function layers(list) {
      (list || []).forEach(function (l) {
        if (l.visible === false) return;
        if (l.children) layers(l.children);
        else if (l.type === 'vector') (l.items || []).forEach(function (it) { test(it, G.I()); });
      });
    })(doc.layers);
    return found;
  }

  // ------------------------------------------------------------------ all of it
  D.draw = function (ctx, chain, cam, opts) {
    opts = opts || {};
    var r = { x0: -2, y0: -2, x1: cam.w + 2, y1: cam.h + 2 };
    var n = chain.length, cxD = cam.w / 2, cyD = cam.h / 2;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // furthest out first: the colour at the middle of the screen
    if (n > PRECISE) {
      var color = null;
      for (var j = n; j > PRECISE; j--) {
        var pt = levelPoint(chain, cam, j, cxD, cyD), c = colorAt(chain[j - 1].doc, pt[0], pt[1], opts, j === n);
        if (c) color = c;
      }
      if (color) { ctx.fillStyle = color; ctx.fillRect(0, 0, cam.w, cam.h); }
    }
    // then the nearer levels as shapes, each with the frames beside the one we came in through
    for (var j2 = Math.min(n, PRECISE); j2 >= 1; j2--) {
      var A = chain[j2 - 1].doc, map = devMap(chain, cam, j2), ctr = levelPoint(chain, cam, j2, cxD, cyD);
      drawLevel(ctx, A, map, r, levelScale(cam, j2), opts, j2 === n, ctr[0], ctr[1]);
      if (j2 >= 2) besideFrames(ctx, chain, cam, j2, r, opts, cxD, cyD);
    }
    ctx.restore();
  };
  /*
   * Frames of level j other than the one on the way in are one level in: a point r of such a
   * frame f is, in the coordinates of the frame on the way in, exactly (f - via) * FRAME + r.
   */
  function besideFrames(ctx, chain, cam, j, r, opts, cxD, cyD) {
    var A = chain[j - 1].doc, via = chain[j - 1], inner = chain[j - 2].doc, mapIn = devMap(chain, cam, j - 1);
    var c2 = levelPoint(chain, cam, j - 1, cxD, cyD), k = levelScale(cam, j - 1);
    (A.frames || []).forEach(function (f) {
      if (f.doc === inner) return;
      var dx = (f.ox - via.ox) * F, dy = (f.oy - via.oy) * F;
      // more than a whole frame's reach away from the middle of the screen: not on it
      if (Math.abs(c2[0] - dx) > 4 * B.FRAME_REACH * F || Math.abs(c2[1] - dy) > 4 * B.FRAME_REACH * F) return;
      var m2 = function (x, y) { return mapIn(dx + x, dy + y); };
      drawLevel(ctx, f.doc, m2, r, k, opts, false, c2[0] - dx, c2[1] - dy);
    });
  }
  D.colorAt = colorAt;
  D.clipPoly = clipPoly;
  root.BDeep = D;
})(typeof self !== 'undefined' ? self : this);
