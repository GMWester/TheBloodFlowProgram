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
 * "Smooth" pictures (opts.mode 'smooth', opts.tol) are made by lib/smooth.js instead: triangles
 * whose corners carry the pixels' colours and blend between them, so zooming in never shows a
 * pixel; the result is { width, height, smooth: true, sm, rt, stats }.
 * "Smooth" relaxes the shared edges between colours (both neighbours move together, so no
 * gaps appear). Colours can be reduced first (median cut) for photos.
 *
 * Every pixel's centre ends up inside a shape of exactly its colour (the result is checked),
 * so drawing the shapes at 1:1 without anti-aliasing gives back the picture pixel for pixel.
 *
 * Output (packed, so pictures with millions of colours fit in memory), shapes in Morton
 * colour order, coordinates in source pixels on a 1/8 pixel grid (1/256 when smoothed):
 *   { width, height, colors: Uint32Array (RGBA per shape), shapeLoops: Uint32Array (first loop
 *     of each shape, plus the end), loopPts: Uint32Array (first point of each loop, plus the
 *     end), pts: Float32Array [x, y, ...], stats }
 * BGConvert.shapes(result) lists them as [{ color: '#rrggbbaa', loops: [Float32Array] }].
 */
(function (root) {
  'use strict';
  // geom.js has the pixel-centre sampler used to check the result
  var G = root.BGeom;
  if (!G && typeof importScripts === 'function') { try { importScripts('../lib/geom.js'); G = root.BGeom; } catch (e) { G = null; } }
  if (!G && typeof require === 'function') { try { G = require('../lib/geom.js'); } catch (e) { G = null; } }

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

  /**
   * Merge specks: same-coloured areas (4-connected) smaller than minArea pixels take the
   * colour their neighbours use most, so photos become cleaner shapes and smaller files.
   */
  function mergeSpecks(px, W, H, minArea) {
    var out = new Uint32Array(px), label = new Int32Array(W * H).fill(-1), stack = new Int32Array(W * H);
    for (var pass = 0; pass < 3; pass++) {
      label.fill(-1);
      var changed = 0, comp = 0;
      for (var start = 0; start < out.length; start++) {
        if (label[start] >= 0) continue;
        var col = out[start], sp = 0, members = [start];
        label[start] = comp; stack[sp++] = start;
        while (sp) {
          var p = stack[--sp], x = p % W, y = (p - x) / W;
          var nb = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1];
          for (var k = 0; k < 4; k++) {
            var q = nb[k];
            if (q >= 0 && label[q] < 0 && out[q] === col) { label[q] = comp; stack[sp++] = q; if (members.length < minArea) members.push(q); }
          }
        }
        if (members.length < minArea && col) {
          // most common colour around the speck (transparent areas stay as they are)
          var votes = new Map(), best = 0, bestN = 0;
          members.forEach(function (m) {
            var mx = m % W, my = (m - mx) / W;
            [mx > 0 ? m - 1 : -1, mx < W - 1 ? m + 1 : -1, my > 0 ? m - W : -1, my < H - 1 ? m + W : -1].forEach(function (q) {
              if (q < 0 || label[q] === comp || !out[q]) return;
              var n = (votes.get(out[q]) || 0) + 1;
              votes.set(out[q], n);
              if (n > bestN) { bestN = n; best = out[q]; }
            });
          });
          if (best) { members.forEach(function (m) { out[m] = best; }); changed++; }
        }
        comp++;
      }
      if (!changed) break;
    }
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
    if ((H * S + 1) * GW > 4294967295) throw new Error('This picture is too large to convert (at most 8191 pixels a side)');
    var colorAt = function (x, y) { return x < 0 || y < 0 || x >= W || y >= H ? 0 : px[y * W + x]; };
    var diagAt = function (cx, cy) { return cx <= 0 || cy <= 0 || cx >= W || cy >= H ? 0 : diag[(cy - 1) * (W - 1) + (cx - 1)]; };
    // directed boundary edges (points as keys y * GW + x on the 1/8 grid), colour on the inside
    var guess = Math.min(1 << 26, Math.max(1024, W * H));
    var EF = new U32(guess), ET = new U32(guess), EC = new U32(guess);
    // A piece from a to b (walking clockwise around `color`'s cell) with `other` on the outside.
    function piece(ax, ay, bx, by, color, other) {
      if (color === other || !color) return;
      EF.push(ay * GW + ax); ET.push(by * GW + bx); EC.push(color);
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
    return { from: EF.view(), to: ET.view(), color: EC.view(), GW: GW };
  }

  // ------------------------------------------------------------------ typed helpers
  /** Growable Uint32Array. */
  function U32(n) { this.a = new Uint32Array(n || 1024); this.n = 0; }
  U32.prototype.push = function (v) {
    if (this.n === this.a.length) { var b = new Uint32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = v;
  };
  U32.prototype.view = function () { return this.a.subarray(0, this.n); };

  /** Indexes 0..n-1 ordered by 32-bit keys (stable LSD radix sort). */
  function radixOrder(keys) {
    var n = keys.length, a = new Uint32Array(n), b = new Uint32Array(n), cnt = new Uint32Array(256), max = 0, i;
    for (i = 0; i < n; i++) { a[i] = i; if (keys[i] > max) max = keys[i]; }
    for (var shift = 0; shift < 32 && (max >>> shift) > 0; shift += 8) {
      cnt.fill(0);
      for (i = 0; i < n; i++) cnt[(keys[a[i]] >>> shift) & 255]++;
      for (var j = 0, sum = 0; j < 256; j++) { var t = cnt[j]; cnt[j] = sum; sum += t; }
      for (i = 0; i < n; i++) { var v = a[i]; b[cnt[(keys[v] >>> shift) & 255]++] = v; }
      var tmp = a; a = b; b = tmp;
    }
    return a;
  }
  function lowerBound(sorted, k) {
    var lo = 0, hi = sorted.length;
    while (lo < hi) { var mid = (lo + hi) >>> 1; if (sorted[mid] < k) lo = mid + 1; else hi = mid; }
    return lo;
  }

  /** Morton key of a packed RGBA colour: interleaved bits of G, R, B, A (similar colours sort together). */
  function mortonPacked(c) {
    var r = c >>> 24, g = (c >>> 16) & 255, b = (c >>> 8) & 255, a = c & 255, key = 0;
    for (var bit = 7; bit >= 0; bit--) key = key * 16 + (((g >> bit) & 1) << 3) + (((r >> bit) & 1) << 2) + (((b >> bit) & 1) << 1) + ((a >> bit) & 1);
    return key;
  }

  // ------------------------------------------------------------------ loops
  /**
   * Chain the directed edges into closed loops: each loop follows edges of one colour, so
   * the colour's shape is the area its loops wind around. -> { keys (point keys of all loops
   * one after another), starts (first key of each loop, plus the end), colors (per loop) }
   */
  function traceLoops(E) {
    var n = E.from.length, from = E.from, to = E.to, col = E.color;
    var order = radixOrder(from), sorted = new Uint32Array(n), used = new Uint8Array(n), i;
    for (i = 0; i < n; i++) sorted[i] = from[order[i]];
    var keys = new U32(n + 16), starts = new U32(Math.max(16, n >> 2)), colors = new U32(Math.max(16, n >> 2));
    for (var s = 0; s < n; s++) {
      var e = order[s];
      if (used[e]) continue;
      var startKey = from[e], c = col[e];
      starts.push(keys.n); colors.push(c);
      for (;;) {
        used[e] = 1;
        keys.push(from[e]);
        var k = to[e];
        if (k === startKey) break;
        var nx = -1;
        for (var j = lowerBound(sorted, k); j < n && sorted[j] === k; j++) {
          var cand = order[j];
          if (!used[cand] && col[cand] === c) { nx = cand; break; }
        }
        if (nx < 0) break; // cannot happen for a closed boundary
        e = nx;
      }
    }
    starts.push(keys.n);
    return { keys: keys.view(), starts: starts.view(), colors: colors.view() };
  }

  /**
   * Smooth shared edges: a boundary point between exactly two neighbours (not a junction of
   * three colours, not on the picture's border) moves toward the middle of its neighbours, at
   * most maxShift (1/8 px units) from where the pixels put it. Both colours share the point,
   * so no gaps open. -> Float64Array positions per loop point (x, y in 1/8 px units).
   */
  function smoothLoops(L, GW, W, H, iterations, maxShift) {
    var keys = L.keys, starts = L.starts, n = keys.length, i, l;
    var prev = new Uint32Array(n), next = new Uint32Array(n);
    for (l = 0; l + 1 < starts.length; l++) {
      var a = starts[l], b = starts[l + 1];
      for (i = a; i < b; i++) { prev[i] = keys[i === a ? b - 1 : i - 1]; next[i] = keys[i === b - 1 ? a : i + 1]; }
    }
    var order = radixOrder(keys), occU = new Uint32Array(n);
    var uk = new U32(Math.max(16, n >> 1)), n1 = new U32(Math.max(16, n >> 1)), n2 = new U32(Math.max(16, n >> 1)), mv = new U32(Math.max(16, n >> 1));
    var SW = W * 8, SH = H * 8;
    for (i = 0; i < n;) {
      var k = keys[order[i]], j = i, nb = [];
      for (; j < n && keys[order[j]] === k; j++) {
        var o = order[j];
        occU[o] = uk.n;
        if (nb.length < 3 && nb.indexOf(prev[o]) < 0) nb.push(prev[o]);
        if (nb.length < 3 && nb.indexOf(next[o]) < 0) nb.push(next[o]);
      }
      var x = k % GW, y = (k - x) / GW;
      var border = x === 0 || y === 0 || x === SW || y === SH;
      uk.push(k); mv.push(nb.length === 2 && !border ? 1 : 0);
      n1.push(nb[0] || 0); n2.push(nb[1] || 0);
      i = j;
    }
    var U = uk.view(), M = mv.view(), N1 = n1.view(), N2 = n2.view(), u = U.length;
    var ox = new Float64Array(u), oy = new Float64Array(u), px = new Float64Array(u), py = new Float64Array(u);
    var i1 = new Int32Array(u), i2 = new Int32Array(u);
    for (i = 0; i < u; i++) {
      var kk = U[i], xx = kk % GW;
      ox[i] = px[i] = xx; oy[i] = py[i] = (kk - xx) / GW;
      if (M[i]) { i1[i] = lowerBound(U, N1[i]); i2[i] = lowerBound(U, N2[i]); }
    }
    var tx = new Float64Array(u), ty = new Float64Array(u);
    for (var it = 0; it < iterations; it++) {
      for (i = 0; i < u; i++) {
        if (!M[i]) { tx[i] = px[i]; ty[i] = py[i]; continue; }
        var nx = px[i] * 0.5 + (px[i1[i]] + px[i2[i]]) * 0.25, ny = py[i] * 0.5 + (py[i1[i]] + py[i2[i]]) * 0.25;
        var dx = nx - ox[i], dy = ny - oy[i], d = Math.sqrt(dx * dx + dy * dy);
        if (d > maxShift) { nx = ox[i] + dx / d * maxShift; ny = oy[i] + dy / d * maxShift; }
        tx[i] = nx; ty[i] = ny;
      }
      var sx = px; px = tx; tx = sx; var sy = py; py = ty; ty = sy;
    }
    var out = new Float64Array(n * 2);
    for (i = 0; i < n; i++) { var q = occU[i]; out[i * 2] = px[q]; out[i * 2 + 1] = py[q]; }
    return out;
  }

  /**
   * Pack loops into shapes in Morton colour order, dropping points in the middle of straight
   * runs. pos: smoothed positions per loop point (1/8 px units) or null for the pixel grid.
   */
  function packShapes(L, GW, pos) {
    var nl = L.starts.length - 1, mk = new Uint32Array(nl), l;
    for (l = 0; l < nl; l++) mk[l] = mortonPacked(L.colors[l]);
    var order = radixOrder(mk), keys = L.keys, starts = L.starts;
    var pts = new Float32Array(keys.length * 2), np = 0;
    var loopPts = new U32(nl + 1), colors = new U32(1024), shapeLoops = new U32(1024), last = -1;
    var xs = [], ys = [];
    for (var oi = 0; oi < nl; oi++) {
      l = order[oi];
      var a = starts[l], b = starts[l + 1], c = L.colors[l];
      xs.length = 0; ys.length = 0;
      for (var i = a; i < b; i++) {
        var x, y;
        if (pos) { x = Math.round(pos[i * 2] * 32) / 256; y = Math.round(pos[i * 2 + 1] * 32) / 256; } // 1/256 px grid
        else { var k = keys[i]; x = k % GW; y = (k - x) / GW; x /= 8; y /= 8; }
        xs.push(x); ys.push(y);
      }
      // straighten: drop points on the line between their neighbours
      var m = xs.length, kept = 0, start = np;
      for (var t = 0; t < m; t++) {
        var p0 = t === 0 ? m - 1 : t - 1, p2 = t === m - 1 ? 0 : t + 1;
        var cross = (xs[t] - xs[p0]) * (ys[p2] - ys[t]) - (ys[t] - ys[p0]) * (xs[p2] - xs[t]);
        if (m > 3 && Math.abs(cross) < 1e-9) continue;
        pts[np++] = xs[t]; pts[np++] = ys[t]; kept++;
      }
      if (kept < 3) { np = start; continue; } // degenerate
      if (c !== last) { colors.push(c); shapeLoops.push(loopPts.n); last = c; }
      loopPts.push(start / 2);
    }
    loopPts.push(np / 2);
    shapeLoops.push(loopPts.n - 1);
    return { colors: colors.view().slice(), shapeLoops: shapeLoops.view().slice(), loopPts: loopPts.view().slice(), pts: pts.slice(0, np) };
  }

  /** The loops of shape s as point arrays. */
  function shapeLoopArrays(R, s) {
    var out = [];
    for (var l = R.shapeLoops[s]; l < R.shapeLoops[s + 1]; l++) out.push(R.pts.subarray(R.loopPts[l] * 2, R.loopPts[l + 1] * 2));
    return out;
  }

  /**
   * Sample the shapes at every pixel centre, the way pictures define their pixels, and count
   * the pixels that do not come back exactly (a different colour, none, or covered twice).
   */
  function mismatches(R, px, W, H) {
    if (!G || !G.scanFill) return -1;
    var got = new Uint32Array(W * H), seen = new Uint8Array(W * H), bad = 0;
    for (var s = 0; s < R.colors.length; s++) {
      var col = R.colors[s];
      G.scanFill(shapeLoopArrays(R, s), false, W, H, function (y, x0, x1) {
        for (var i = y * W + x0, e = y * W + x1; i < e; i++) { if (seen[i]) bad++; seen[i] = 1; got[i] = col; }
      });
    }
    for (var i = 0; i < px.length; i++) if (got[i] !== px[i]) bad++;
    return bad;
  }

  /** [{ color: '#rrggbbaa', loops: [Float32Array] }] for a packed result. */
  function shapes(R) {
    var out = [];
    for (var s = 0; s < R.colors.length; s++) out.push({ color: colorHex(R.colors[s]), loops: shapeLoopArrays(R, s) });
    return out;
  }

  /**
   * Convert RGBA pixels. opts: { mode: 'linked'|'squares', colors: 0 (exact) or N,
   * smooth: 0..3, minArea (merge specks smaller than this many pixels), alphaThreshold,
   * check: false (skip the exactness check), onProgress(fraction) }
   * stats.exact: every pixel centre lies in a shape of exactly its colour, so drawing the
   * shapes at 1:1 without anti-aliasing gives back the (colour-reduced) picture unchanged.
   */
  function convert(img, opts) {
    opts = opts || {};
    var W = img.width, H = img.height, t0 = Date.now();
    var progress = opts.onProgress || function () {};
    var px = pixelColors(img, opts);
    if (opts.colors && opts.colors > 0) px = reduceColors(px, opts.colors);
    if (opts.minArea > 1) px = mergeSpecks(px, W, H, opts.minArea);
    progress(0.1);
    var diag = resolveDiagonals(px, W, H, opts);
    progress(0.3);
    var E = boundaries(px, W, H, diag, opts);
    diag = null;
    progress(0.55);
    var L = traceLoops(E);
    E = null;
    progress(0.7);
    var smoothed = !!opts.smooth;
    var pos = smoothed ? smoothLoops(L, W * 8 + 1, W, H, Math.min(12, opts.smooth * 4), 1 + Math.min(3, opts.smooth)) : null;
    var R = packShapes(L, W * 8 + 1, pos);
    progress(0.85);
    var bad = opts.check === false ? -1 : mismatches(R, px, W, H);
    if (bad > 0 && smoothed) {
      // smoothing moved an edge over a pixel centre: keep the edges where the pixels put them
      R = packShapes(L, W * 8 + 1, null);
      smoothed = false;
      bad = mismatches(R, px, W, H);
    }
    progress(1);
    R.width = W; R.height = H;
    R.stats = {
      colors: R.colors.length, loops: R.loopPts.length - 1, points: R.pts.length / 2, ms: Date.now() - t0,
      exact: bad === 0, mismatched: bad, smoothed: smoothed, checked: bad >= 0
    };
    return R;
  }

  var api = { convert: convert, shapes: shapes, countColors: countColors, colorHex: colorHex, reduceColors: reduceColors, pixelColors: pixelColors, mergeSpecks: mergeSpecks, mismatches: mismatches, radixOrder: radixOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BGConvert = api;

  // Worker entry: postMessage({ id, width, height, data, opts }) -> { id, result } | { id, error }
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    root.onmessage = function (e) {
      var m = e.data;
      try {
        if (m.opts && m.opts.mode === 'smooth') {
          // smooth shapes (lib/smooth.js): triangles with blended corners on the pixel centres
          if (!root.BSmooth) importScripts('../lib/smooth.js');
          var t0 = Date.now(), en = root.BSmooth.encode(m.data, m.width, m.height, { tol: m.opts.tol || 0, progress: function (f) { root.postMessage({ id: m.id, progress: f }); } });
          var far = new Uint32Array(en.rt.far.size * 2), fi = 0;
          en.rt.far.forEach(function (v, k) { far[fi++] = k; far[fi++] = v; });
          var sres = { width: m.width, height: m.height, smooth: true, sm: en.sm, rt: { ring: en.rt.ring, split: en.rt.split, far: far },
            stats: { smooth: true, corners: en.sm.nv, tol: en.sm.tol, exact: en.sm.tol === 0, ms: Date.now() - t0 } };
          root.postMessage({ id: m.id, result: sres }, [en.sm.bits.buffer, en.sm.res.buffer, en.rt.ring.buffer, en.rt.split.buffer, far.buffer]);
          return;
        }
        var res = convert({ width: m.width, height: m.height, data: m.data }, Object.assign({}, m.opts, {
          onProgress: function (f) { root.postMessage({ id: m.id, progress: f }); }
        }));
        root.postMessage({ id: m.id, result: res }, [res.colors.buffer, res.shapeLoops.buffer, res.loopPts.buffer, res.pts.buffer]);
      } catch (err) {
        root.postMessage({ id: m.id, error: err && err.message || String(err) });
      }
    };
  }
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
