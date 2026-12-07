/*!
 * BloodGraphics picture converter: turns a raster picture (PNG, JPEG, BMP, JPEG XR ...)
 * into vector shapes. Licensed GPL-2.0-only.
 *
 * "Linked pixels" (default) follows the request: every pixel becomes a point at the centre of
 * where it was, with its colour, and pixels of exactly the same colour that touch (sideways,
 * up/down or diagonally) are linked to each other. Where two diagonal links of different
 * colours cross in a 2x2 block, the link that belongs to the thinner line, the sparser shape
 * or a lone pixel wins (the heuristics of Kopf & Lischinski, "Depixelizing Pixel Art", 2011).
 * Each pixel's area is then reshaped around its links: diagonal links widen into an edge
 * between the two pixels, cutting the corners of the other two. Pixels of one colour merge
 * into shapes, so diagonal staircases become straight slanted edges when you zoom in.
 *
 * "Exact squares" keeps every pixel as a square (no diagonal links): a lossless copy.
 * "Smooth" relaxes the shared edges between colours (both neighbours move together, so no
 * gaps appear). Colours can be reduced first (median cut) for photos.
 *
 * Output coordinates are on a 1/8-pixel grid: { width, height, shapes: [{ color: '#rrggbbaa',
 * pixels, loops: [Float64Array [x,y,...] in source pixels] }], stats }.
 */
(function (root) {
  'use strict';

  /** Interleave the bits of R, G, B and A (high bits first) into one sortable number. */
  function morton(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16), a = parseInt(hex.slice(7, 9), 16);
    var key = 0;
    for (var bit = 7; bit >= 0; bit--) key = key * 16 + (((g >> bit) & 1) << 3) + (((r >> bit) & 1) << 2) + (((b >> bit) & 1) << 1) + ((a >> bit) & 1);
    return key;
  }

  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16); }
  function colorHex(c) { return '#' + hex2((c >>> 24) & 255) + hex2((c >>> 16) & 255) + hex2((c >>> 8) & 255) + hex2(c & 255); }

  // ------------------------------------------------------------------ colour reduction
  /** Median cut over the picture's colours (weighted by use). Returns a palette of packed RGBA. */
  function medianCut(colors, counts, k) {
    var boxes = [{ idx: Array.from(colors.keys()) }];
    function stats(box) {
      var mn = [255, 255, 255, 255], mx = [0, 0, 0, 0];
      box.idx.forEach(function (i) {
        var c = colors[i];
        var ch = [(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255];
        for (var j = 0; j < 4; j++) { if (ch[j] < mn[j]) mn[j] = ch[j]; if (ch[j] > mx[j]) mx[j] = ch[j]; }
      });
      var best = 0, range = -1;
      for (var j = 0; j < 4; j++) if (mx[j] - mn[j] > range) { range = mx[j] - mn[j]; best = j; }
      box.ch = best; box.range = range;
    }
    boxes.forEach(stats);
    while (boxes.length < k) {
      boxes.sort(function (a, b) { return b.range * b.idx.length - a.range * a.idx.length; });
      var box = boxes[0];
      if (box.range <= 0 || box.idx.length < 2) break;
      var shift = 24 - box.ch * 8;
      box.idx.sort(function (a, b) { return ((colors[a] >>> shift) & 255) - ((colors[b] >>> shift) & 255); });
      var total = 0, half = 0, cut = 0;
      box.idx.forEach(function (i) { total += counts[i]; });
      // both halves keep at least one colour
      for (cut = 0; cut < box.idx.length - 2; cut++) { half += counts[box.idx[cut]]; if (half >= total / 2) break; }
      var a = { idx: box.idx.slice(0, cut + 1) }, b = { idx: box.idx.slice(cut + 1) };
      stats(a); stats(b);
      boxes.splice(0, 1, a, b);
    }
    // each box -> weighted average colour
    var map = new Map();
    boxes.forEach(function (box) {
      var s = [0, 0, 0, 0], n = 0;
      box.idx.forEach(function (i) {
        var c = colors[i], w = counts[i];
        s[0] += ((c >>> 24) & 255) * w; s[1] += ((c >>> 16) & 255) * w; s[2] += ((c >>> 8) & 255) * w; s[3] += (c & 255) * w; n += w;
      });
      var avg = ((Math.round(s[0] / n) << 24) | (Math.round(s[1] / n) << 16) | (Math.round(s[2] / n) << 8) | Math.round(s[3] / n)) >>> 0;
      box.idx.forEach(function (i) { map.set(colors[i], avg); });
    });
    return map;
  }

  /** Packed RGBA per pixel (fully transparent pixels become 0 = "nothing"). */
  function pixelColors(img, opts) {
    var n = img.width * img.height, d = img.data, out = new Uint32Array(n);
    var alphaCut = opts.alphaThreshold === undefined ? 0 : opts.alphaThreshold;
    var keepAlpha = opts.keepAlpha !== false;
    for (var i = 0; i < n; i++) {
      var a = d[i * 4 + 3];
      if (a <= alphaCut) { out[i] = 0; continue; }
      out[i] = ((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | (keepAlpha ? a : 255)) >>> 0;
      if (out[i] === 0) out[i] = 1; // black with alpha 0 after quantising: keep it visible
    }
    return out;
  }

  /** How many different colours (stops counting at `limit`). */
  function countColors(img, limit) {
    var set = new Set(), d = img.data, n = img.width * img.height;
    for (var i = 0; i < n; i++) {
      if (!d[i * 4 + 3]) continue;
      set.add(((d[i * 4] << 24) | (d[i * 4 + 1] << 16) | (d[i * 4 + 2] << 8) | d[i * 4 + 3]) >>> 0);
      if (limit && set.size > limit) return set.size;
    }
    return set.size;
  }

  function reduceColors(px, k) {
    var counts = new Map();
    for (var i = 0; i < px.length; i++) if (px[i]) counts.set(px[i], (counts.get(px[i]) || 0) + 1);
    if (counts.size <= k) return px;
    var colors = Array.from(counts.keys()), cnt = colors.map(function (c) { return counts.get(c); });
    var map = medianCut(colors, cnt, k);
    var out = new Uint32Array(px.length);
    for (var j = 0; j < px.length; j++) out[j] = px[j] ? map.get(px[j]) || px[j] : 0;
    return out;
  }

  // ------------------------------------------------------------------ similarity graph
  /**
   * Diagonal links per 2x2 block (top-left pixel at x,y): 0 none, 1 = TL-BR, 2 = TR-BL.
   * Crossing links of different colours are resolved with the curve / sparse / island votes.
   */
  function resolveDiagonals(px, W, H, opts) {
    var diag = new Uint8Array(Math.max(0, (W - 1) * (H - 1)));
    if (opts.mode === 'squares') return diag;
    var at = function (x, y) { return x < 0 || y < 0 || x >= W || y >= H ? -1 : px[y * W + x]; };
    // valence (number of same-colour neighbours) used for curves and islands
    function linked(x1, y1, x2, y2) {
      var a = at(x1, y1);
      if (a <= 0 || a !== at(x2, y2)) return false;
      if (x1 !== x2 && y1 !== y2) {
        // diagonal: only if not part of a fully same-coloured block and not crossed
        var bx = Math.min(x1, x2), by = Math.min(y1, y2);
        var d = diag[by * (W - 1) + bx];
        var tl = x1 === bx ? (y1 === by) : (y2 === by);
        return d === (tl ? 1 : 2);
      }
      return true;
    }
    var NB = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    function valence(x, y) {
      var v = 0;
      for (var i = 0; i < 8; i++) if (linked(x, y, x + NB[i][0], y + NB[i][1])) v++;
      return v;
    }
    // First pass: provisional diagonals (both kept where they cross), fully connected blocks cleared.
    var crossings = [];
    for (var y = 0; y < H - 1; y++) for (var x = 0; x < W - 1; x++) {
      var tl = at(x, y), tr = at(x + 1, y), bl = at(x, y + 1), br = at(x + 1, y + 1);
      var d1 = tl > 0 && tl === br, d2 = tr > 0 && tr === bl;
      if (d1 && d2) {
        if (tl === tr) continue; // all four the same: no diagonals needed
        crossings.push(x, y);
        diag[y * (W - 1) + x] = 1; // provisional, decided below
      } else if (d1) {
        // A diagonal is redundant when the two pixels are already linked around the block.
        if (tl === tr || tl === bl) continue;
        diag[y * (W - 1) + x] = 1;
      } else if (d2) {
        if (tr === tl || tr === br) continue;
        diag[y * (W - 1) + x] = 2;
      }
    }
    // Curve length: follow pixels of valence 2 along the chain starting from a link.
    function curveLength(x0, y0, x1, y1) {
      var len = 1, seen = new Set([y0 * W + x0, y1 * W + x1]);
      var walk = function (px0, py0, cx, cy) {
        var steps = 0;
        while (steps < 64) {
          if (valence(cx, cy) !== 2) return steps;
          var next = null;
          for (var i = 0; i < 8; i++) {
            var nx = cx + NB[i][0], ny = cy + NB[i][1];
            if ((nx !== px0 || ny !== py0) && linked(cx, cy, nx, ny) && !seen.has(ny * W + nx)) { next = [nx, ny]; break; }
          }
          if (!next) return steps;
          seen.add(next[1] * W + next[0]);
          px0 = cx; py0 = cy; cx = next[0]; cy = next[1];
          steps++;
        }
        return steps;
      };
      len += walk(x1, y1, x0, y0) + walk(x0, y0, x1, y1);
      return len;
    }
    function sparse(x, y, color) {
      var n = 0;
      for (var yy = y - 3; yy <= y + 4; yy++) for (var xx = x - 3; xx <= x + 4; xx++) if (at(xx, yy) === color) n++;
      return n;
    }
    for (var c = 0; c < crossings.length; c += 2) {
      var bx = crossings[c], by = crossings[c + 1], idx = by * (W - 1) + bx;
      var colA = at(bx, by), colB = at(bx + 1, by);
      var wA = 0, wB = 0;
      diag[idx] = 1; var lA = curveLength(bx, by, bx + 1, by + 1);
      diag[idx] = 2; var lB = curveLength(bx + 1, by, bx, by + 1);
      if (lA > lB) wA += lA - lB; else wB += lB - lA;
      var sA = sparse(bx, by, colA), sB = sparse(bx, by, colB);
      if (sA < sB) wA += sB - sA; else wB += sA - sB;
      diag[idx] = 2; if (valence(bx, by) === 0 || valence(bx + 1, by + 1) === 0) wA += 5;
      diag[idx] = 1; if (valence(bx + 1, by) === 0 || valence(bx, by + 1) === 0) wB += 5;
      // ties: keep the darker colour's link (usually the outline)
      if (wA === wB) {
        var lum = function (col) { return ((col >>> 24) & 255) * 0.3 + ((col >>> 16) & 255) * 0.59 + ((col >>> 8) & 255) * 0.11; };
        wA += lum(colA) <= lum(colB) ? 0.5 : 0;
      }
      diag[idx] = wA >= wB ? 1 : 2;
    }
    return diag;
  }

  // ------------------------------------------------------------------ cell boundaries
  /*
   * Coordinates on an integer grid 8 units per pixel; the corner shared by pixels
   * (x-1,y-1),(x,y-1),(x-1,y),(x,y) is K = (8x, 8y). With a TL-BR link in the block at K,
   * the cells use these points (offsets from K): TR is cut by (2,0)-(1,-1)-(0,-2), BL by
   * (-2,0)-(-1,1)-(0,2), and TL/BR share the edge (1,-1)-(-1,1). TR-BL links mirror this.
   */
  function boundaries(px, W, H, diag, opts) {
    var S = 8, GW = W * S + 1;
    var colorAt = function (x, y) { return x < 0 || y < 0 || x >= W || y >= H ? 0 : px[y * W + x]; };
    var diagAt = function (cx, cy) { return cx <= 0 || cy <= 0 || cx >= W || cy >= H ? 0 : diag[(cy - 1) * (W - 1) + (cx - 1)]; };
    var key = function (x, y) { return y * GW + x; };
    // boundary graph: point -> list of directed half-edges { to, color(left), other(right) }
    var out = new Map();      // fromKey -> array of [toKey, color]
    var deg = new Map();      // pointKey -> number of distinct boundary neighbours
    function addEdge(ax, ay, bx, by, color, other) {
      if (color === other) return;
      if (color) {
        var k = key(ax, ay), arr = out.get(k);
        if (!arr) { arr = []; out.set(k, arr); }
        arr.push(key(bx, by), color);
      }
    }
    function bumpDeg(ax, ay, bx, by) {
      var ka = key(ax, ay), kb = key(bx, by);
      deg.set(ka, (deg.get(ka) || 0) + 1);
      deg.set(kb, (deg.get(kb) || 0) + 1);
    }
    // A piece from a to b (walking clockwise around `color`'s cell) with `other` on the outside.
    function piece(ax, ay, bx, by, color, other) {
      if (color === other) return;
      addEdge(ax, ay, bx, by, color, other);
      // count each geometric edge once for junction detection
      if (color > other || !other) bumpDeg(ax, ay, bx, by);
    }
    // Corner point sequences for a cell corner. Corner index: 0 TL, 1 TR, 2 BR, 3 BL of the cell.
    // Returns the list of points (offsets from the corner) walking clockwise around the cell.
    function cornerSeq(cx, cy, which) {
      var d = diagAt(cx, cy);
      if (!d) return [[0, 0]];
      // the cell is the block's TL/TR/BR/BL pixel when the corner is its BR/BL/TL/TR corner
      var role = ['BR', 'BL', 'TL', 'TR'][which]; // which corner of the cell -> role of cell in block
      if (d === 1) {
        if (role === 'TL') return [[0, -2], [1, -1], [-1, 1], [-2, 0]];
        if (role === 'BR') return [[0, 2], [-1, 1], [1, -1], [2, 0]];
        if (role === 'TR') return [[2, 0], [1, -1], [0, -2]];
        return [[-2, 0], [-1, 1], [0, 2]]; // BL
      }
      if (role === 'TR') return [[2, 0], [1, 1], [-1, -1], [0, -2]];
      if (role === 'BL') return [[-2, 0], [-1, -1], [1, 1], [0, 2]];
      if (role === 'TL') return [[0, -2], [-1, -1], [-2, 0]];
      return [[0, 2], [1, 1], [2, 0]]; // BR
    }
    // Who is on the other side of a piece inside a block (diagonal region), by role and offsets.
    function otherInBlock(cx, cy, role, a, b) {
      var d = diagAt(cx, cy);
      var px0 = cx - 1, py0 = cy - 1; // block TL pixel
      var c = { TL: colorAt(px0, py0), TR: colorAt(px0 + 1, py0), BL: colorAt(px0, py0 + 1), BR: colorAt(px0 + 1, py0 + 1) };
      var mid = function (p, q) { return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; };
      var m = mid(a, b);
      if (d === 1) {
        // Diamond split: TL keeps the upper-left half, BR the lower-right; TR/BL are cut.
        if (role === 'TL' || role === 'BR') {
          if (Math.abs(m[0] + m[1]) < 0.01) return role === 'TL' ? c.BR : c.TL; // the shared diagonal edge
          if (m[0] - m[1] > 0) return c.TR; // piece towards the top-right
          return c.BL;
        }
        if (role === 'TR') return m[0] + m[1] < 0 ? c.TL : c.BR;
        return m[0] + m[1] < 0 ? c.TL : c.BR; // BL
      }
      if (role === 'TR' || role === 'BL') {
        if (Math.abs(m[0] - m[1]) < 0.01) return role === 'TR' ? c.BL : c.TR;
        if (m[0] + m[1] < 0) return c.TL;
        return c.BR;
      }
      return m[0] - m[1] > 0 ? c.TR : c.BL; // TL, BR cut by the TR-BL link
    }
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var col = px[y * W + x];
        if (!col) continue;
        // corners clockwise: TL(x,y) TR(x+1,y) BR(x+1,y+1) BL(x,y+1)
        var corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
        var pts = [], owner = []; // owner[i]: piece from pts[i] to pts[i+1] lies inside block corner i (or -1 = side)
        for (var ci = 0; ci < 4; ci++) {
          var cx = corners[ci][0], cy = corners[ci][1];
          var seq = cornerSeq(cx, cy, ci);
          for (var si = 0; si < seq.length; si++) {
            pts.push([cx * S + seq[si][0], cy * S + seq[si][1], ci, si, seq.length]);
          }
        }
        for (var p = 0; p < pts.length; p++) {
          var A = pts[p], Bp = pts[(p + 1) % pts.length];
          var other;
          if (A[2] === Bp[2] && A[3] + 1 === Bp[3]) {
            // inside one block corner
            var ccx = corners[A[2]][0], ccy = corners[A[2]][1];
            var role = ['BR', 'BL', 'TL', 'TR'][A[2]];
            other = otherInBlock(ccx, ccy, role, [A[0] - ccx * S, A[1] - ccy * S], [Bp[0] - ccx * S, Bp[1] - ccy * S]);
          } else {
            // along a side: top (0->1), right (1->2), bottom (2->3), left (3->0)
            var side = A[2];
            other = side === 0 ? colorAt(x, y - 1) : side === 1 ? colorAt(x + 1, y) : side === 2 ? colorAt(x, y + 1) : colorAt(x - 1, y);
          }
          if (A[0] === Bp[0] && A[1] === Bp[1]) continue;
          piece(A[0], A[1], Bp[0], Bp[1], col, other);
        }
      }
    }
    return { out: out, deg: deg, GW: GW };
  }

  /** Chain directed boundary edges into closed loops per colour. */
  function loops(graph) {
    var out = graph.out, GW = graph.GW, byColor = new Map();
    out.forEach(function (arr, from) {
      for (var i = 0; i < arr.length; i += 2) {
        var color = arr[i + 1], m = byColor.get(color);
        if (!m) { m = new Map(); byColor.set(color, m); }
        var list = m.get(from);
        if (!list) { list = []; m.set(from, list); }
        list.push(arr[i]);
      }
    });
    var result = [];
    byColor.forEach(function (m, color) {
      var shapeLoops = [];
      m.forEach(function (list, start) {
        while (list.length) {
          var loop = [start], cur = list.pop(), guard = 0;
          while (cur !== start && guard++ < 50000000) {
            loop.push(cur);
            var nexts = m.get(cur);
            if (!nexts || !nexts.length) break;
            cur = nexts.pop();
          }
          if (loop.length >= 3) shapeLoops.push(loop);
        }
      });
      result.push({ color: color, loops: shapeLoops.map(function (l) { return l.map(function (k) { return [k % GW, Math.floor(k / GW)]; }); }) });
    });
    return result;
  }

  /** Remove points in the middle of straight runs. */
  function straighten(pts) {
    var n = pts.length;
    if (n < 4) return pts;
    var out = [];
    for (var i = 0; i < n; i++) {
      var a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
      var cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cross) > 1e-9) out.push(b);
    }
    return out.length >= 3 ? out : pts;
  }

  /**
   * Smooth shared edges: move every boundary point that sits between exactly two colours
   * towards the middle of its neighbours. Junctions (3+ colours) and the picture border stay.
   */
  function smoothPositions(shapes, deg, GW, W, H, iterations, maxShift) {
    var S = 8, pos = new Map(), nbr = new Map(), orig = new Map();
    shapes.forEach(function (s) {
      s.loops.forEach(function (loop) {
        for (var i = 0; i < loop.length; i++) {
          var k = loop[i][1] * GW + loop[i][0];
          var n1 = loop[(i + 1) % loop.length], k1 = n1[1] * GW + n1[0];
          if (!pos.has(k)) { pos.set(k, [loop[i][0], loop[i][1]]); orig.set(k, [loop[i][0], loop[i][1]]); }
          var set = nbr.get(k);
          if (!set) { set = new Set(); nbr.set(k, set); }
          set.add(k1);
          var set1 = nbr.get(k1);
          if (!set1) { set1 = new Set(); nbr.set(k1, set1); }
          set1.add(k);
        }
      });
    });
    var movable = new Set();
    nbr.forEach(function (set, k) {
      var p = pos.get(k);
      var border = p[0] === 0 || p[1] === 0 || p[0] === W * S || p[1] === H * S;
      if (set.size === 2 && !border) movable.add(k);
    });
    for (var it = 0; it < iterations; it++) {
      var next = new Map();
      movable.forEach(function (k) {
        var p = pos.get(k), sx = 0, sy = 0, c = 0;
        nbr.get(k).forEach(function (q) { var pq = pos.get(q); sx += pq[0]; sy += pq[1]; c++; });
        var nx = p[0] * 0.5 + sx / c * 0.5, ny = p[1] * 0.5 + sy / c * 0.5;
        // never move an edge far from where the pixels put it, so thin lines survive
        var o = orig.get(k), dx = nx - o[0], dy = ny - o[1], d = Math.hypot(dx, dy);
        if (d > maxShift) { nx = o[0] + dx / d * maxShift; ny = o[1] + dy / d * maxShift; }
        next.set(k, [nx, ny]);
      });
      next.forEach(function (v, k) { pos.set(k, v); });
    }
    return pos;
  }

  /**
   * Convert RGBA pixels. opts: { mode: 'linked'|'squares', colors: 0 (exact) or N,
   * smooth: 0..4, alphaThreshold, onProgress(fraction) }
   */
  function convert(img, opts) {
    opts = opts || {};
    var W = img.width, H = img.height, t0 = Date.now();
    var px = pixelColors(img, opts);
    if (opts.colors && opts.colors > 0) px = reduceColors(px, opts.colors);
    if (opts.onProgress) opts.onProgress(0.15);
    var diag = resolveDiagonals(px, W, H, opts);
    if (opts.onProgress) opts.onProgress(0.4);
    var graph = boundaries(px, W, H, diag, opts);
    if (opts.onProgress) opts.onProgress(0.75);
    var shapes = loops(graph);
    var pixelCount = new Map();
    for (var i = 0; i < px.length; i++) if (px[i]) pixelCount.set(px[i], (pixelCount.get(px[i]) || 0) + 1);
    // smooth 1..3: edges may move up to 2, 3 or 4 eighths of a pixel (level 1 keeps every pixel's centre)
    var pos = opts.smooth ? smoothPositions(shapes, graph.deg, graph.GW, W, H, Math.min(12, opts.smooth * 4), 1 + Math.min(3, opts.smooth)) : null;
    var GW = graph.GW, points = 0;
    var result = shapes.map(function (s) {
      var ls = s.loops.map(function (loop) {
        var pts = pos ? loop.map(function (p) { return pos.get(p[1] * GW + p[0]) || p; }) : loop;
        pts = straighten(pts);
        var f = new Float64Array(pts.length * 2);
        for (var j = 0; j < pts.length; j++) { f[j * 2] = pts[j][0] / 8; f[j * 2 + 1] = pts[j][1] / 8; }
        points += pts.length;
        return f;
      });
      return { color: colorHex(s.color), pixels: pixelCount.get(s.color) || 0, loops: ls };
    });
    // The shapes never overlap, so their order only matters for file size: similar colours
    // next to each other (Morton order of R, G, B, A) make the palette compress well.
    result.forEach(function (s) { s.order = morton(s.color); });
    result.sort(function (a, b) { return a.order - b.order; });
    result.forEach(function (s) { delete s.order; });
    if (opts.onProgress) opts.onProgress(1);
    return { width: W, height: H, shapes: result, stats: { colors: result.length, points: points, ms: Date.now() - t0 } };
  }

  var api = { convert: convert, countColors: countColors, colorHex: colorHex, reduceColors: reduceColors, pixelColors: pixelColors };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BGConvert = api;

  // Worker entry: postMessage({ id, width, height, data, opts }) -> { id, result } | { id, error }
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    root.onmessage = function (e) {
      var m = e.data;
      try {
        var res = convert({ width: m.width, height: m.height, data: m.data }, Object.assign({}, m.opts, {
          onProgress: function (f) { root.postMessage({ id: m.id, progress: f }); }
        }));
        var transfer = [];
        res.shapes.forEach(function (s) { s.loops.forEach(function (l) { transfer.push(l.buffer); }); });
        root.postMessage({ id: m.id, result: res }, transfer);
      } catch (err) {
        root.postMessage({ id: m.id, error: err && err.message || String(err) });
      }
    };
  }
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
