// BleedingMaps — sea areas from OSM coastlines, per tile. GPL-2.0-only.
// OSM has no sea polygons: the coast is drawn as lines with land on the left. For each
// tile, coastline chains are clipped to the tile and closed along its edges (clockwise on
// screen, which keeps the water on the right of the coastline) into water polygons.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});

  /** chains: arrays of [x, y] (local tile coordinates, y down). rect: [x0, y0, x1, y1]. */
  BM.seaPolygons = function (chains, rect, centerIsSea) {
    const [x0, y0, x1, y1] = rect;
    const W = x1 - x0, H = y1 - y0;
    const inside = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    const tOf = (p) => {
      const eps = 1e-6 * Math.max(W, H);
      if (Math.abs(p[1] - y0) < eps) return (p[0] - x0) / W;
      if (Math.abs(p[0] - x1) < eps) return 1 + (p[1] - y0) / H;
      if (Math.abs(p[1] - y1) < eps) return 2 + (x1 - p[0]) / W;
      return 3 + (y1 - p[1]) / H;
    };
    const corner = [[x1, y0], [x1, y1], [x0, y1], [x0, y0]]; // corner after edge i
    // Liang-Barsky: part of segment a-b inside the rect, or null
    function clip(a, b) {
      let t0 = 0, t1 = 1;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const ps = [-dx, dx, -dy, dy], qs = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
      for (let i = 0; i < 4; i++) {
        if (ps[i] === 0) { if (qs[i] < 0) return null; continue; }
        const r = qs[i] / ps[i];
        if (ps[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
      }
      return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy], t0 > 0, t1 < 1];
    }

    const pieces = []; // open pieces crossing the border: { pts, tin, tout }
    const rings = [];  // closed coastlines inside the tile (islands)
    for (const chain of chains) {
      if (chain.length < 2) continue;
      const closed = chain[0][0] === chain[chain.length - 1][0] && chain[0][1] === chain[chain.length - 1][1];
      if (closed && chain.every(inside)) { rings.push(chain); continue; }
      let cur = null;
      for (let i = 0; i + 1 < chain.length; i++) {
        const c = clip(chain[i], chain[i + 1]);
        if (!c) { cur = null; continue; }
        const [a, b, enters, exits] = c;
        if (!cur || enters) {
          cur = { pts: [a], tin: enters ? tOf(a) : null };
          pieces.push(cur);
        }
        cur.pts.push(b);
        if (exits) { cur.tout = tOf(b); cur = null; }
      }
    }
    const open = pieces.filter((p) => p.tin !== null && p.tout !== undefined && p.tout !== null && p.pts.length >= 2);
    const polys = [];
    if (open.length) {
      const used = new Set();
      for (let s = 0; s < open.length; s++) {
        if (used.has(s)) continue;
        const poly = [];
        let k = s, guard = 0;
        while (!used.has(k) && guard++ < 1000) {
          used.add(k);
          const p = open[k];
          poly.push(...p.pts);
          // walk clockwise along the border to the next entry point
          let best = -1, bestD = Infinity;
          for (let j = 0; j < open.length; j++) {
            let d = open[j].tin - p.tout;
            if (d < 0) d += 4;
            if (d < bestD) { bestD = d; best = j; }
          }
          let t = p.tout;
          const target = t + bestD;
          let edge = Math.floor(t);
          while (edge + 1 <= target) {
            poly.push(corner[edge % 4]);
            edge++;
          }
          k = best;
        }
        if (poly.length >= 3) polys.push(poly);
      }
    } else if (centerIsSea) {
      polys.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    }
    return { water: polys, islands: open.length || centerIsSea ? rings : [] };
  };
})();
