/*!
 * BSmooth: pictures as smooth shapes. Licensed GPL-2.0-only.
 *
 * A picture becomes a mesh of triangles whose corners sit on pixel centres and carry those
 * pixels' colours; inside a triangle the colour changes smoothly from corner to corner. At
 * 1:1 every pixel centre shows its colour (exactly, with tolerance 0), and zoomed in there are
 * only smooth colour changes and slanted edges: never a pixel square.
 *
 * The mesh is a right-triangulated irregular network (RTIN, Evans, Kirkpatrick & Townsend
 * 1997, as in terrain meshes such as Mapbox's Martini): the picture lies on a grid of
 * 2^k + 1 points (a ring of one pixel around it), cut by its diagonal into two right
 * triangles, each split at the middle of its long side into two halves, and so on, wherever
 * a triangle would show some pixel centre more than `tol` colour levels away from its colour.
 * Even areas end up as big triangles, detail as small ones. (The check of each split looks at
 * the middle of the long side and everything split below it, as Martini does: quick, and with
 * a tolerance a pixel can end up a little further off than it, about twice at most in photos.) Where two pixel-sized triangles
 * make a square, its diagonal joins the two corners of closer colour (a data-dependent
 * triangulation), so thin slanted lines stay joined when zoomed in. Neither choice changes a
 * pixel centre.
 *
 * Stored form ("sm"): { v: 1, w, h, k, tol, alpha, nv, bits, res, corners }
 *   bits: one bit per point where the mesh was asked to split (1 = split), in the order a
 *         depth-first walk over the triangles meets them;
 *   res:  the colour of every new corner as the difference from the middle of the long side it
 *         splits (lossless, modulo 256), in planes: G, R-G, B-G (and A);
 *   corners: RGBA of the 4 grid corners.
 * In memory (made from it, never stored): rt = { ring: RGBA of the grid points 0..w+1 x 0..h+1
 *   (the picture at 1:1 with its ring; between corners filled in as the mesh shows it),
 *   split: one bit per grid point, far: Map of corners beyond the ring }.
 *
 *   BSmooth.encode(rgba, w, h, { tol, progress(f) }) -> { sm, rt }
 *   BSmooth.decode(sm) -> rt
 *   BSmooth.render(sm, rt, z, ox, oy, W, H, out8) draws the region from (ox, oy) (picture px)
 *     at z device px per picture px into RGBA bytes W x H (a job with .step(until) when sliced)
 *   BSmooth.pixels(sm, rt) -> RGBA w x h (the picture at 1:1)
 */
(function (root) {
  'use strict';
  var SM = {};

  function gridK(w, h) { var k = 1; while ((1 << k) + 1 < Math.max(w, h) + 2) k++; return k; }
  SM.gridK = gridK;

  // ------------------------------------------------------------------ bit and byte writers
  function Bits() { this.buf = new Uint8Array(1 << 16); this.n = 0; }
  Bits.prototype.put = function (b) {
    var i = this.n >> 3;
    if (i >= this.buf.length) { var nb = new Uint8Array(this.buf.length * 2); nb.set(this.buf); this.buf = nb; }
    if (b) this.buf[i] |= 128 >> (this.n & 7);
    this.n++;
  };
  Bits.prototype.done = function () { return this.buf.slice(0, (this.n + 7) >> 3); };
  function Bytes(cap) { this.buf = new Uint8Array(cap || (1 << 16)); this.n = 0; }
  Bytes.prototype.put = function (v) {
    if (this.n >= this.buf.length) { var nb = new Uint8Array(this.buf.length * 2); nb.set(this.buf); this.buf = nb; }
    this.buf[this.n++] = v;
  };

  // ------------------------------------------------------------------ errors of the mesh
  /*
   * err[m] for every grid point m that is the middle of some triangle's long side: how far
   * (colour levels, rounded up) the pixel centres under the two triangles sharing that side
   * would be from the mesh if they were not split, at most, including everything below them.
   * Made level by level from the smallest triangles (so both sides of every split count).
   */
  function errors(data, w, h, alpha, S, N) {
    var err = new Uint8Array(S * S), C = alpha ? 4 : 3;
    var W1 = w - 1, H1 = h - 1;
    function own(mx, my, ax, ay, bx, by) {
      if (mx < 1 || my < 1 || mx > w || my > h) return 0;
      var im = ((my - 1) * w + (mx - 1)) * 4;
      var x = ax - 1, y = ay - 1; x = x < 0 ? 0 : x > W1 ? W1 : x; y = y < 0 ? 0 : y > H1 ? H1 : y;
      var ia = (y * w + x) * 4;
      x = bx - 1; y = by - 1; x = x < 0 ? 0 : x > W1 ? W1 : x; y = y < 0 ? 0 : y > H1 ? H1 : y;
      var ib = (y * w + x) * 4, e = 0;
      for (var c = 0; c < C; c++) {
        var d = 2 * data[im + c] - data[ia + c] - data[ib + c];
        if (d < 0) d = -d;
        if (d > e) e = d;
      }
      return (e + 1) >> 1;
    }
    var gxMax = w + 1, gyMax = h + 1;
    for (var s = 2; s <= N; s <<= 1) {
      var hs = s >> 1, q = hs >> 1, xLim = Math.min(N, gxMax + s), yLim = Math.min(N, gyMax + s), x, y, e, t, o;
      // edge level: the middle of each side of the squares of size s
      for (y = 0; y <= yLim; y += s) {
        for (x = hs; x <= xLim; x += s) {
          e = own(x, y, x - hs, y, x + hs, y);
          if (q) {
            if (y >= q) { t = err[(y - q) * S + x - q]; if (t > e) e = t; t = err[(y - q) * S + x + q]; if (t > e) e = t; }
            if (y + q <= N) { t = err[(y + q) * S + x - q]; if (t > e) e = t; t = err[(y + q) * S + x + q]; if (t > e) e = t; }
          }
          err[y * S + x] = e;
        }
      }
      for (y = hs; y <= yLim; y += s) {
        for (x = 0; x <= xLim; x += s) {
          e = own(x, y, x, y - hs, x, y + hs);
          if (q) {
            if (x >= q) { t = err[(y - q) * S + x - q]; if (t > e) e = t; t = err[(y + q) * S + x - q]; if (t > e) e = t; }
            if (x + q <= N) { t = err[(y - q) * S + x + q]; if (t > e) e = t; t = err[(y + q) * S + x + q]; if (t > e) e = t; }
          }
          err[y * S + x] = e;
        }
      }
      // diagonal level: the middle of each square of size s (its diagonal alternates)
      for (var j = 0; (y = j * s + hs) <= yLim; j++) {
        for (var i = 0; (x = i * s + hs) <= xLim; i++) {
          e = ((i + j) & 1) === 0 ? own(x, y, x - hs, y - hs, x + hs, y + hs) : own(x, y, x - hs, y + hs, x + hs, y - hs);
          o = y * S + x;
          t = err[o - hs * S]; if (t > e) e = t;
          t = err[o + hs * S]; if (t > e) e = t;
          t = err[o - hs]; if (t > e) e = t;
          t = err[o + hs]; if (t > e) e = t;
          err[o] = e;
        }
      }
    }
    return err;
  }

  // ------------------------------------------------------------------ the walk over the mesh
  /*
   * Both encoder and decoder walk the triangles depth first from the two halves of the grid,
   * the first child (c, a, m) before the second (b, c, m) (a-b the long side, c the right
   * angle, m the middle of a-b). Triangles outside the picture and its ring are never split
   * (no bit). A point decided once (from either side of its long side) is not asked again.
   */
  function relevant(ax, ay, bx, by, cx, cy, w, h) {
    var x0 = ax < bx ? ax : bx, x1 = ax < bx ? bx : ax, y0 = ay < by ? ay : by, y1 = ay < by ? by : ay;
    if (cx < x0) x0 = cx; else if (cx > x1) x1 = cx;
    if (cy < y0) y0 = cy; else if (cy > y1) y1 = cy;
    return x0 <= w && x1 >= 1 && y0 <= h && y1 >= 1;
  }

  // ------------------------------------------------------------------ encoding
  SM.encode = function (data, w, h, opts) {
    opts = opts || {};
    var tol = Math.max(0, Math.min(255, opts.tol | 0));
    var alpha = false;
    for (var i = 3; i < data.length; i += 4) if (data[i] !== 255) { alpha = true; break; }
    var k = gridK(w, h), N = 1 << k, S = N + 1;
    if (opts.progress) opts.progress(0.05);
    var err = errors(data, w, h, alpha, S, N);
    if (opts.progress) opts.progress(0.4);
    var RW = w + 2, RH = h + 2, ring = new Uint8ClampedArray(RW * RH * 4);
    var far = new Map(), split = new Uint8Array((S * S + 7) >> 3), state = new Uint8Array(S * S);
    var W1 = w - 1, H1 = h - 1;
    // the colour of a grid point (the picture's own; the ring and beyond repeat its edge)
    function src(gx, gy) { var x = gx - 1, y = gy - 1; x = x < 0 ? 0 : x > W1 ? W1 : x; y = y < 0 ? 0 : y > H1 ? H1 : y; return (y * w + x) * 4; }
    function keep(gx, gy) {
      var s = src(gx, gy);
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; ring[o] = data[s]; ring[o + 1] = data[s + 1]; ring[o + 2] = data[s + 2]; ring[o + 3] = data[s + 3]; }
      else far.set(gy * S + gx, ((data[s] << 24) | (data[s + 1] << 16) | (data[s + 2] << 8) | data[s + 3]) >>> 0);
    }
    var bits = new Bits(), cap = Math.min(1 << 24, Math.max(1 << 12, w * h));
    var pg = new Bytes(cap), pr = new Bytes(cap), pb = new Bytes(cap), pa = alpha ? new Bytes(cap) : null;
    var corners = new Uint8Array(16), cs = [[0, 0], [N, 0], [0, N], [N, N]];
    cs.forEach(function (c, ci) { var s = src(c[0], c[1]); for (var q = 0; q < 4; q++) corners[ci * 4 + q] = data[s + q]; keep(c[0], c[1]); });
    var nv = 4;
    // depth-first walk with a stack of triangles (ax, ay, bx, by, cx, cy)
    var stack = new Int32Array(6 * 2 * (2 * k + 4)), sp = 0, visited = 0, total = 2 * N * N;
    function push(ax, ay, bx, by, cx, cy) { stack[sp] = ax; stack[sp + 1] = ay; stack[sp + 2] = bx; stack[sp + 3] = by; stack[sp + 4] = cx; stack[sp + 5] = cy; sp += 6; }
    push(N, N, 0, 0, 0, N);
    push(0, 0, N, N, N, 0);
    while (sp) {
      sp -= 6;
      var ax = stack[sp], ay = stack[sp + 1], bx = stack[sp + 2], by = stack[sp + 3], cx = stack[sp + 4], cy = stack[sp + 5];
      if ((++visited & 0xfffff) === 0 && opts.progress) opts.progress(0.4 + 0.55 * Math.min(1, visited / total));
      var leg = Math.abs(ax - cx) + Math.abs(ay - cy);
      if (leg <= 1 || !relevant(ax, ay, bx, by, cx, cy, w, h)) continue;
      var mx = (ax + bx) >> 1, my = (ay + by) >> 1, mi = my * S + mx, st = state[mi];
      if (!st) {
        st = state[mi] = err[mi] > tol ? 2 : 1;
        bits.put(st === 2);
        if (st === 2) {
          split[mi >> 3] |= 128 >> (mi & 7);
          var sm = src(mx, my), sa = src(ax, ay), sb = src(bx, by);
          var dg = (data[sm + 1] - ((data[sa + 1] + data[sb + 1]) >> 1)) & 255;
          var dr = (data[sm] - ((data[sa] + data[sb]) >> 1)) & 255;
          var db = (data[sm + 2] - ((data[sa + 2] + data[sb + 2]) >> 1)) & 255;
          pg.put(dg); pr.put((dr - dg) & 255); pb.put((db - dg) & 255);
          if (pa) pa.put((data[sm + 3] - ((data[sa + 3] + data[sb + 3]) >> 1)) & 255);
          keep(mx, my);
          nv++;
        }
      }
      if (st === 2) {
        push(bx, by, cx, cy, mx, my);
        push(cx, cy, ax, ay, mx, my);
      }
    }
    var parts = pa ? [pg, pr, pb, pa] : [pg, pr, pb], len = 0;
    parts.forEach(function (p) { len += p.n; });
    var res = new Uint8Array(len), at = 0;
    parts.forEach(function (p) { res.set(p.buf.subarray(0, p.n), at); at += p.n; });
    var sm2 = { v: 1, w: w, h: h, k: k, tol: tol, alpha: alpha, nv: nv, bits: bits.done(), res: res, corners: corners };
    var rt = { ring: ring, split: split, far: far };
    fill(sm2, rt); // (tolerance 0 too: points on an even slope are not corners)
    if (opts.progress) opts.progress(1);
    return { sm: sm2, rt: rt };
  };

  // ------------------------------------------------------------------ decoding
  SM.decode = function (sm) {
    var w = sm.w, h = sm.h, k = sm.k, N = 1 << k, S = N + 1, RW = w + 2, RH = h + 2;
    var ring = new Uint8ClampedArray(RW * RH * 4), far = new Map(), split = new Uint8Array((S * S + 7) >> 3), state = new Uint8Array(S * S);
    var bits = sm.bits, bi = 0, res = sm.res, nv = sm.nv, n = nv - 4, C = sm.alpha ? 4 : 3;
    if (res.length < n * C) throw new Error('This smooth picture is damaged');
    var rg = 0, rr = n, rb = 2 * n, ra = 3 * n;
    function get(gx, gy, out) {
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; out[0] = ring[o]; out[1] = ring[o + 1]; out[2] = ring[o + 2]; out[3] = ring[o + 3]; return; }
      var p = far.get(gy * S + gx) || 0;
      out[0] = p >>> 24; out[1] = (p >>> 16) & 255; out[2] = (p >>> 8) & 255; out[3] = p & 255;
    }
    function set(gx, gy, r, g, b, a) {
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; ring[o] = r; ring[o + 1] = g; ring[o + 2] = b; ring[o + 3] = a; return; }
      far.set(gy * S + gx, ((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
    }
    var cs = [[0, 0], [N, 0], [0, N], [N, N]], c = sm.corners;
    cs.forEach(function (p, ci) { set(p[0], p[1], c[ci * 4], c[ci * 4 + 1], c[ci * 4 + 2], c[ci * 4 + 3]); });
    var A = [0, 0, 0, 0], Bv = [0, 0, 0, 0];
    var stack = new Int32Array(6 * 2 * (2 * k + 4)), sp = 0, made = 0;
    function push(ax, ay, bx, by, cx, cy) { stack[sp] = ax; stack[sp + 1] = ay; stack[sp + 2] = bx; stack[sp + 3] = by; stack[sp + 4] = cx; stack[sp + 5] = cy; sp += 6; }
    push(N, N, 0, 0, 0, N);
    push(0, 0, N, N, N, 0);
    while (sp) {
      sp -= 6;
      var ax = stack[sp], ay = stack[sp + 1], bx = stack[sp + 2], by = stack[sp + 3], cx = stack[sp + 4], cy = stack[sp + 5];
      var leg = Math.abs(ax - cx) + Math.abs(ay - cy);
      if (leg <= 1 || !relevant(ax, ay, bx, by, cx, cy, w, h)) continue;
      var mx = (ax + bx) >> 1, my = (ay + by) >> 1, mi = my * S + mx, st = state[mi];
      if (!st) {
        if ((bi >> 3) >= bits.length) throw new Error('This smooth picture is damaged');
        st = state[mi] = (bits[bi >> 3] & (128 >> (bi & 7))) ? 2 : 1;
        bi++;
        if (st === 2) {
          if (made >= n) throw new Error('This smooth picture is damaged');
          split[mi >> 3] |= 128 >> (mi & 7);
          get(ax, ay, A); get(bx, by, Bv);
          var dg = res[rg + made], dr = (res[rr + made] + dg) & 255, db = (res[rb + made] + dg) & 255;
          var r = (((A[0] + Bv[0]) >> 1) + dr) & 255, g = (((A[1] + Bv[1]) >> 1) + dg) & 255, b = (((A[2] + Bv[2]) >> 1) + db) & 255;
          var a = C === 4 ? (((A[3] + Bv[3]) >> 1) + res[ra + made]) & 255 : 255;
          set(mx, my, r, g, b, a);
          made++;
        }
      }
      if (st === 2) {
        push(bx, by, cx, cy, mx, my);
        push(cx, cy, ax, ay, mx, my);
      }
    }
    if (made !== n) throw new Error('This smooth picture is damaged');
    var rt = { ring: ring, split: split, far: far };
    fill(sm, rt);
    return rt;
  };

  // ------------------------------------------------------------------ in-between points
  /*
   * With a tolerance not every grid point is a corner: those inside a triangle (or on its side)
   * get the colour the triangle shows there, rounded the same way from either side.
   */
  function fill(sm, rt) {
    var w = sm.w, h = sm.h, k = sm.k, N = 1 << k, S = N + 1, RW = w + 2, ring = rt.ring, split = rt.split;
    var V = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    var stack = new Int32Array(6 * 2 * (2 * k + 4)), sp = 0;
    function push(ax, ay, bx, by, cx, cy) { stack[sp] = ax; stack[sp + 1] = ay; stack[sp + 2] = bx; stack[sp + 3] = by; stack[sp + 4] = cx; stack[sp + 5] = cy; sp += 6; }
    function color(gx, gy, out) {
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; out[0] = ring[o]; out[1] = ring[o + 1]; out[2] = ring[o + 2]; out[3] = ring[o + 3]; return; }
      var p = rt.far.get(gy * S + gx) || 0;
      out[0] = p >>> 24; out[1] = (p >>> 16) & 255; out[2] = (p >>> 8) & 255; out[3] = p & 255;
    }
    push(N, N, 0, 0, 0, N);
    push(0, 0, N, N, N, 0);
    while (sp) {
      sp -= 6;
      var ax = stack[sp], ay = stack[sp + 1], bx = stack[sp + 2], by = stack[sp + 3], cx = stack[sp + 4], cy = stack[sp + 5];
      if (!relevant(ax, ay, bx, by, cx, cy, w, h)) continue;
      var leg = Math.abs(ax - cx) + Math.abs(ay - cy);
      var mx = (ax + bx) >> 1, my = (ay + by) >> 1, mi = my * S + mx;
      if (leg > 1 && (split[mi >> 3] & (128 >> (mi & 7)))) {
        push(bx, by, cx, cy, mx, my);
        push(cx, cy, ax, ay, mx, my);
        continue;
      }
      if (leg <= 1) continue; // a pixel-sized triangle has no points but its corners
      // a leaf with points inside: interpolate them (exact rational rounding)
      color(ax, ay, V[0]); color(bx, by, V[1]); color(cx, cy, V[2]);
      var x0 = Math.max(0, Math.min(ax, bx, cx)), x1 = Math.min(w + 1, Math.max(ax, bx, cx));
      var y0 = Math.max(0, Math.min(ay, by, cy)), y1 = Math.min(h + 1, Math.max(ay, by, cy));
      var area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), sg = area < 0 ? -1 : 1, den = area * sg;
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          var wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * sg;
          var wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * sg;
          var wc = den - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          if ((x === ax && y === ay) || (x === bx && y === by) || (x === cx && y === cy)) continue;
          var o = (y * RW + x) * 4;
          for (var q = 0; q < 4; q++) ring[o + q] = Math.floor((2 * (wa * V[0][q] + wb * V[1][q] + wc * V[2][q]) + den) / (2 * den));
        }
      }
    }
  }
  SM._fill = fill;

  /** The picture at 1:1 (RGBA, w x h) from the grid's colours. */
  SM.pixels = function (sm, rt) {
    var w = sm.w, h = sm.h, RW = w + 2, out = new Uint8ClampedArray(w * h * 4);
    for (var y = 0; y < h; y++) out.set(rt.ring.subarray(((y + 1) * RW + 1) * 4, ((y + 1) * RW + 1 + w) * 4), y * w * 4);
    return out;
  };

  // ------------------------------------------------------------------ drawing
  /*
   * Draws the picture region starting at (ox, oy) (picture px) at z device px per picture px
   * into out (RGBA bytes, W x H; left as it is outside the picture). Each device pixel takes
   * the colour at its centre. Returns a job: job.step(until ms) -> true when done (call
   * job.step(Infinity) to draw at once).
   */
  SM.render = function (sm, rt, z, ox, oy, W, H, out) {
    var w = sm.w, h = sm.h, k = sm.k, N = 1 << k, S = N + 1, RW = w + 2, ring = rt.ring, split = rt.split, far = rt.far;
    var alpha = sm.alpha;
    // the picture's own box on the device
    var cx0 = Math.max(0, Math.ceil(-ox * z - 0.5)), cy0 = Math.max(0, Math.ceil(-oy * z - 0.5));
    var cx1 = Math.min(W, Math.ceil((w - ox) * z - 0.5)), cy1 = Math.min(H, Math.ceil((h - oy) * z - 0.5));
    var stack = new Int32Array(6 * 2 * (2 * k + 4)), sp = 0;
    function push(ax, ay, bx, by, cx, cy) { stack[sp] = ax; stack[sp + 1] = ay; stack[sp + 2] = bx; stack[sp + 3] = by; stack[sp + 4] = cx; stack[sp + 5] = cy; sp += 6; }
    var cA = new Float64Array(4), cB = new Float64Array(4), cC = new Float64Array(4), cD = new Float64Array(4), cM = new Float64Array(4);
    function color(gx, gy, out4) {
      var r, g, b, a;
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; r = ring[o]; g = ring[o + 1]; b = ring[o + 2]; a = ring[o + 3]; }
      else { var p = far.get(gy * S + gx) || 0; r = p >>> 24; g = (p >>> 16) & 255; b = (p >>> 8) & 255; a = p & 255; }
      if (alpha) { var f = a / 255; r *= f; g *= f; b *= f; } // blended premultiplied
      out4[0] = r; out4[1] = g; out4[2] = b; out4[3] = a;
    }
    // grid point -> device: ((g - 0.5) - o) * z
    var gz = z, gox = (-0.5 - ox) * z, goy = (-0.5 - oy) * z;
    function tri(x0, y0, x1, y1, x2, y2, c0, c1, c2) {
      var area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (area === 0) return;
      if (area < 0) { var t; t = x1; x1 = x2; x2 = t; t = y1; y1 = y2; y2 = t; t = c1; c1 = c2; c2 = t; area = -area; }
      var mnx = Math.min(x0, x1, x2), mxx = Math.max(x0, x1, x2), mny = Math.min(y0, y1, y2), mxy = Math.max(y0, y1, y2);
      var px0 = Math.max(cx0, Math.ceil(mnx - 0.5)), px1 = Math.min(cx1, Math.floor(mxx - 0.5) + 1);
      var py0 = Math.max(cy0, Math.ceil(mny - 0.5)), py1 = Math.min(cy1, Math.floor(mxy - 0.5) + 1);
      if (px1 <= px0 || py1 <= py0) return;
      var inv = 1 / area, eps = -1e-9 * area;
      // edge functions at the first pixel centre, and their steps
      var sx = px0 + 0.5, sy = py0 + 0.5;
      var e0r = (x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1), e0x = -(y2 - y1), e0y = x2 - x1;
      var e1r = (x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2), e1x = -(y0 - y2), e1y = x0 - x2;
      var e2r = (x1 - x0) * (sy - y0) - (y1 - y0) * (sx - x0), e2x = -(y1 - y0), e2y = x1 - x0;
      var r0 = c0[0], g0 = c0[1], b0 = c0[2], a0 = c0[3];
      var dr1 = (c1[0] - r0) * inv, dg1 = (c1[1] - g0) * inv, db1 = (c1[2] - b0) * inv, da1 = (c1[3] - a0) * inv;
      var dr2 = (c2[0] - r0) * inv, dg2 = (c2[1] - g0) * inv, db2 = (c2[2] - b0) * inv, da2 = (c2[3] - a0) * inv;
      for (var py = py0; py < py1; py++) {
        var e0 = e0r, e1 = e1r, e2 = e2r, o = (py * W + px0) * 4;
        for (var px = px0; px < px1; px++, o += 4) {
          if (e0 >= eps && e1 >= eps && e2 >= eps) {
            // colour = c0 + (c1 - c0) * w1 + (c2 - c0) * w2, w1 = e1 / area, w2 = e2 / area
            var A = a0 + da1 * e1 + da2 * e2;
            if (alpha) {
              if (A <= 0.5) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; }
              else {
                var f = 255 / A;
                out[o] = (r0 + dr1 * e1 + dr2 * e2) * f; out[o + 1] = (g0 + dg1 * e1 + dg2 * e2) * f; out[o + 2] = (b0 + db1 * e1 + db2 * e2) * f; out[o + 3] = A;
              }
            } else {
              out[o] = r0 + dr1 * e1 + dr2 * e2; out[o + 1] = g0 + dg1 * e1 + dg2 * e2; out[o + 2] = b0 + db1 * e1 + db2 * e2; out[o + 3] = 255; // (the array rounds)
            }
          }
          e0 += e0x; e1 += e1x; e2 += e2x;
        }
        e0r += e0y; e1r += e1y; e2r += e2y;
      }
    }
    push(N, N, 0, 0, 0, N);
    push(0, 0, N, N, N, 0);
    var job = {
      done: false,
      step: function (until) {
        var count = 0;
        while (sp) {
          sp -= 6;
          var ax = stack[sp], ay = stack[sp + 1], bx = stack[sp + 2], by = stack[sp + 3], cx = stack[sp + 4], cy = stack[sp + 5];
          if (!relevant(ax, ay, bx, by, cx, cy, w, h)) continue;
          // on the device?
          var dax = ax * gz + gox, day = ay * gz + goy, dbx = bx * gz + gox, dby = by * gz + goy, dcx = cx * gz + gox, dcy = cy * gz + goy;
          var mnx = Math.min(dax, dbx, dcx), mxx = Math.max(dax, dbx, dcx), mny = Math.min(day, dby, dcy), mxy = Math.max(day, dby, dcy);
          if (mxx < cx0 - 1 || mnx > cx1 + 1 || mxy < cy0 - 1 || mny > cy1 + 1) continue;
          var leg = Math.abs(ax - cx) + Math.abs(ay - cy), mx = (ax + bx) >> 1, my = (ay + by) >> 1, mi = my * S + mx;
          if (leg > 1 && (split[mi >> 3] & (128 >> (mi & 7)))) {
            push(bx, by, cx, cy, mx, my);
            push(cx, cy, ax, ay, mx, my);
            continue;
          }
          color(ax, ay, cA); color(bx, by, cB); color(cx, cy, cC);
          if (leg === 1) {
            // half of a pixel square: its diagonal joins the corners of closer colour
            var dx = ax + bx - cx, dy = ay + by - cy;
            color(dx, dy, cD);
            var dab = Math.abs(cA[0] - cB[0]) + Math.abs(cA[1] - cB[1]) + Math.abs(cA[2] - cB[2]) + Math.abs(cA[3] - cB[3]);
            var dcd = Math.abs(cC[0] - cD[0]) + Math.abs(cC[1] - cD[1]) + Math.abs(cC[2] - cD[2]) + Math.abs(cC[3] - cD[3]);
            if (dcd < dab) {
              for (var q = 0; q < 4; q++) cM[q] = (cC[q] + cD[q]) / 2;
              var dmx = ((ax + bx) / 2) * gz + gox, dmy = ((ay + by) / 2) * gz + goy; // the square's middle
              tri(dax, day, dmx, dmy, dcx, dcy, cA, cM, cC);
              tri(dbx, dby, dmx, dmy, dcx, dcy, cB, cM, cC);
              if ((++count & 255) === 0 && now() > until) return false;
              continue;
            }
          }
          tri(dax, day, dbx, dby, dcx, dcy, cA, cB, cC);
          if ((++count & 255) === 0 && now() > until) return false;
        }
        job.done = true;
        return true;
      }
    };
    return job;
  };
  function now() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }

  /**
   * Every triangle as it is drawn (pixel squares with their chosen diagonal), in picture px:
   * onTri(x0, y0, x1, y1, x2, y2, c0, c1, c2) with colours [r, g, b, a] (not premultiplied).
   * Returns the count. Triangles wholly outside the picture are left out.
   */
  SM.triangles = function (sm, rt, onTri) {
    var w = sm.w, h = sm.h, k = sm.k, N = 1 << k, S = N + 1, RW = w + 2, ring = rt.ring, split = rt.split, far = rt.far;
    var stack = new Int32Array(6 * 2 * (2 * k + 4)), sp = 0, count = 0;
    function push(ax, ay, bx, by, cx, cy) { stack[sp] = ax; stack[sp + 1] = ay; stack[sp + 2] = bx; stack[sp + 3] = by; stack[sp + 4] = cx; stack[sp + 5] = cy; sp += 6; }
    function color(gx, gy) {
      if (gx <= w + 1 && gy <= h + 1) { var o = (gy * RW + gx) * 4; return [ring[o], ring[o + 1], ring[o + 2], ring[o + 3]]; }
      var p = far.get(gy * S + gx) || 0;
      return [p >>> 24, (p >>> 16) & 255, (p >>> 8) & 255, p & 255];
    }
    var X = function (g) { return g - 0.5; };
    push(N, N, 0, 0, 0, N);
    push(0, 0, N, N, N, 0);
    while (sp) {
      sp -= 6;
      var ax = stack[sp], ay = stack[sp + 1], bx = stack[sp + 2], by = stack[sp + 3], cx = stack[sp + 4], cy = stack[sp + 5];
      if (!relevant(ax, ay, bx, by, cx, cy, w, h)) continue;
      var leg = Math.abs(ax - cx) + Math.abs(ay - cy), mx = (ax + bx) >> 1, my = (ay + by) >> 1, mi = my * S + mx;
      if (leg > 1 && (split[mi >> 3] & (128 >> (mi & 7)))) {
        push(bx, by, cx, cy, mx, my);
        push(cx, cy, ax, ay, mx, my);
        continue;
      }
      var cA = color(ax, ay), cB = color(bx, by), cC = color(cx, cy);
      if (leg === 1) {
        var cD = color(ax + bx - cx, ay + by - cy);
        var dab = Math.abs(cA[0] - cB[0]) + Math.abs(cA[1] - cB[1]) + Math.abs(cA[2] - cB[2]) + Math.abs(cA[3] - cB[3]);
        var dcd = Math.abs(cC[0] - cD[0]) + Math.abs(cC[1] - cD[1]) + Math.abs(cC[2] - cD[2]) + Math.abs(cC[3] - cD[3]);
        if (dcd < dab) {
          var cM = [(cC[0] + cD[0]) / 2, (cC[1] + cD[1]) / 2, (cC[2] + cD[2]) / 2, (cC[3] + cD[3]) / 2], qx = (ax + bx) / 2 - 0.5, qy = (ay + by) / 2 - 0.5;
          onTri(X(ax), X(ay), qx, qy, X(cx), X(cy), cA, cM, cC);
          onTri(X(bx), X(by), qx, qy, X(cx), X(cy), cB, cM, cC);
          count += 2;
          continue;
        }
      }
      onTri(X(ax), X(ay), X(bx), X(by), X(cx), X(cy), cA, cB, cC);
      count++;
    }
    return count;
  };
  /** How many triangles SM.triangles gives (without making them). */
  SM.count = function (sm, rt) { var n = 0; SM.triangles(sm, rt, function () { n++; }); return n; };

  /** Smaller copy of the picture at scale S <= 1 (box average of S x S blocks, weighted by alpha). */
  SM.small = function (sm, rt, S) {
    var w = sm.w, h = sm.h, RW = w + 2, ring = rt.ring, f = Math.max(1, Math.round(1 / S));
    var W = Math.max(1, Math.ceil(w / f)), H = Math.max(1, Math.ceil(h / f)), out = new Uint8ClampedArray(W * H * 4);
    for (var Y = 0; Y < H; Y++) {
      for (var X = 0; X < W; X++) {
        var r = 0, g = 0, b = 0, a = 0, n = 0;
        for (var y = Y * f; y < Math.min(h, Y * f + f); y++) {
          for (var x = X * f, o = ((y + 1) * RW + x + 1) * 4; x < Math.min(w, X * f + f); x++, o += 4) {
            var A = ring[o + 3];
            r += ring[o] * A; g += ring[o + 1] * A; b += ring[o + 2] * A; a += A; n++;
          }
        }
        var p = (Y * W + X) * 4;
        if (a) { out[p] = r / a; out[p + 1] = g / a; out[p + 2] = b / a; out[p + 3] = a / n; }
      }
    }
    return { px: out, w: W, h: H, f: f };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SM;
  root.BSmooth = SM;
})(typeof self !== 'undefined' ? self : this);
