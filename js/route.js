// BleedingMaps — offline directions on the downloaded road network. GPL-2.0-only.
// Modes: foot, bike, car, wheelchair. The graph is built from roads and paths in the
// downloaded tiles (ways share coordinates where they meet), then searched with A*.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const G = BM.geo;
  const Q = G.Q;

  BM.MODES = [
    { id: 'foot', label: 'Walk', icon: '🚶', speed: 5 },
    { id: 'bike', label: 'Bike', icon: '🚲', speed: 16 },
    { id: 'car', label: 'Drive', icon: '🚗', speed: 50 },
    { id: 'wheelchair', label: 'Wheelchair', icon: '♿', speed: 4 },
  ];

  const CAR_SPEED = { motorway: 110, motorway_link: 60, trunk: 90, trunk_link: 50, primary: 70, primary_link: 45, secondary: 60, secondary_link: 40,
    tertiary: 50, tertiary_link: 35, unclassified: 40, residential: 30, living_street: 10, service: 15, road: 30, track: 15, busway: 0 };
  const FOOT_OK = /^(footway|pedestrian|path|steps|living_street|residential|service|track|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|cycleway|road|corridor|bridleway|trunk|trunk_link)$/;
  const BIKE_OK = /^(cycleway|path|track|living_street|residential|service|unclassified|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|road|trunk|trunk_link|bridleway|busway)$/;
  const NO = /^(no|private)$/;

  function maxspeed(v) {
    if (!v) return null;
    const m = /([\d.]+)\s*(mph)?/.exec(v);
    if (!m) return null;
    return parseFloat(m[1]) * (m[2] ? 1.609 : 1);
  }

  /** For a way and mode: null (not allowed) or { fwd, back, speed km/h, penalty } */
  function rule(t, mode) {
    const hw = t.highway;
    if (!hw || t.area === 'yes') return null;
    if (NO.test(t.access || '') && !/^(yes|designated|permissive)$/.test(t[mode === 'car' ? 'motor_vehicle' : mode === 'bike' ? 'bicycle' : 'foot'] || '')) return null;
    let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.junction === 'roundabout' || t.junction === 'circular' || hw === 'motorway';
    const reverse = t.oneway === '-1';
    if (mode === 'car') {
      const s = CAR_SPEED[hw];
      if (!s || NO.test(t.motor_vehicle || '') || NO.test(t.motorcar || '') || NO.test(t.vehicle || '')) return null;
      const sp = Math.min(maxspeed(t.maxspeed) || s, s * 1.3);
      return { fwd: !reverse, back: reverse || !oneway, speed: sp, penalty: hw === 'service' ? 1.3 : 1 };
    }
    if (mode === 'bike') {
      if (hw === 'footway' || hw === 'pedestrian') { if (!/^(yes|designated|permissive)$/.test(t.bicycle || '')) return null; }
      else if (hw === 'steps') return null;
      else if (!BIKE_OK.test(hw) || NO.test(t.bicycle || '') || hw.startsWith('motorway')) return null;
      if (hw.startsWith('trunk') && t.bicycle !== 'yes') return null;
      if (t['oneway:bicycle'] === 'no' || /^opposite/.test(t.cycleway || '') || /^opposite/.test(t['cycleway:left'] || '') || /^opposite/.test(t['cycleway:right'] || '')) oneway = false;
      const speed = hw === 'cycleway' ? 18 : hw === 'track' || hw === 'path' ? 12 : 16;
      const penalty = /^(primary|secondary)/.test(hw) && !t.cycleway ? 1.5 : /^(sett|cobblestone|gravel|unpaved|dirt|ground|grass|sand)$/.test(t.surface || '') ? 1.4 : 1;
      return { fwd: !reverse, back: !oneway || reverse, speed, penalty };
    }
    // foot & wheelchair
    if (!FOOT_OK.test(hw) || NO.test(t.foot || '')) return null;
    if ((hw === 'trunk' || hw === 'trunk_link' || hw === 'primary') && !/^(yes|designated)$/.test(t.foot || '') && !t.sidewalk) {
      if (hw.startsWith('trunk')) return null;
    }
    if (mode === 'wheelchair') {
      // impassable: steps, marked inaccessible, loose or very steep ground; rough paving only costs more
      if (hw === 'steps' || t.wheelchair === 'no' || /^(dirt|ground|grass|sand|mud|rock|pebblestone|scree|stepping_stones)$/.test(t.surface || '') || (t.incline && /\d/.test(t.incline) && Math.abs(parseFloat(t.incline)) > 8)) return null;
      const rough = /^(sett|cobblestone|unhewn_cobblestone|gravel|fine_gravel|unpaved|compacted|wood)$/.test(t.surface || '');
      return { fwd: true, back: true, speed: 4, penalty: (t.wheelchair === 'yes' ? 0.9 : 1) * (rough ? 1.8 : 1) };
    }
    const oneFoot = t['oneway:foot'] === 'yes';
    return { fwd: true, back: !oneFoot, speed: hw === 'steps' ? 2 : 5, penalty: /^(primary|secondary)/.test(hw) && !t.sidewalk ? 1.2 : 1 };
  }

  // ------------------------------------------------------------------ graph
  class Graph {
    constructor() {
      this.ids = new Map(); // key -> node index
      this.x = []; this.y = []; // global integer Mercator
      this.adj = []; // node -> [to, cost s, metres, wayIndex]
      this.ways = []; // { name, ref, highway }
    }
    node(X, Y) {
      const k = X * 67108864 + Y;
      let i = this.ids.get(k);
      if (i === undefined) { i = this.x.length; this.ids.set(k, i); this.x.push(X); this.y.push(Y); this.adj.push([]); }
      return i;
    }
  }

  const metresPerUnit = (Y) => (40075016.7 / Q) * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / Q))));

  /** tiles: decoded tiles (render.js format). */
  BM.buildGraph = function (tiles, mode) {
    const g = new Graph();
    const done = new Set();
    const pieces = []; // roads of country maps, cut at tile edges: joined again below
    for (const t of tiles) {
      for (const f of t.feats) {
        if (f.g !== 1 || !f.tags.highway || done.has(f.id)) continue;
        const r = rule(f.tags, mode);
        if (!r) continue;
        done.add(f.id);
        const wi = g.ways.length;
        g.ways.push({ name: f.tags.name || '', ref: f.tags.ref || '', highway: f.tags.highway });
        for (const ring of f.rings) {
          let prev = -1;
          const nodes = t.mf ? [] : null;
          for (let i = 0; i < ring.length; i += 2) {
            const X = t.ox + ring[i], Y = t.oy + ring[i + 1];
            const n = g.node(X, Y);
            if (prev >= 0 && prev !== n) {
              const m = Math.hypot(g.x[n] - g.x[prev], g.y[n] - g.y[prev]) * metresPerUnit(Y);
              const cost = (m / (r.speed / 3.6)) * r.penalty;
              if (r.fwd) g.adj[prev].push([n, cost, m, wi]);
              if (r.back) g.adj[n].push([prev, cost, m, wi]);
            }
            if (nodes && prev !== n) nodes.push(n);
            prev = n;
          }
          if (nodes && nodes.length > 1) pieces.push({ nodes, wi, r, key: `${f.tags.highway}|${f.tags.name || ''}|${f.tags.ref || ''}` });
        }
      }
    }
    if (pieces.length) stitch(g, pieces);
    // spatial grid for snapping
    g.grid = new Map();
    const cell = 2048; // ~1.2 km at the equator
    for (let i = 0; i < g.x.length; i++) {
      if (!g.adj[i].length) continue;
      const k = Math.floor(g.x[i] / cell) * 100000 + Math.floor(g.y[i] / cell);
      let a = g.grid.get(k); if (!a) g.grid.set(k, (a = [])); a.push(i);
    }
    g.cell = cell;
    g.mode = mode;
    return g;
  };

  /**
   * Country maps (Mapsforge) store a road in every tile it crosses, cut a little beyond the
   * tile's edge, so the pieces of one road do not always share a point. Each loose end of a
   * piece is joined to the piece of the same road it lies on (within 30 m), keeping one-way
   * rules.
   */
  function stitch(g, pieces) {
    const uses = new Map();
    for (const p of pieces) for (const n of p.nodes) uses.set(n, (uses.get(n) || 0) + 1);
    const cell = 512; // about 150 m in Mercator units at mid latitudes
    const grid = new Map();
    const key = (cx, cy) => cx * 1048576 + cy;
    pieces.forEach((p, pi) => {
      for (let i = 1; i < p.nodes.length; i++) {
        const a = p.nodes[i - 1], b = p.nodes[i];
        const x0 = Math.floor(Math.min(g.x[a], g.x[b]) / cell), x1 = Math.floor(Math.max(g.x[a], g.x[b]) / cell);
        const y0 = Math.floor(Math.min(g.y[a], g.y[b]) / cell), y1 = Math.floor(Math.max(g.y[a], g.y[b]) / cell);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;
        for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
          const k = key(cx, cy);
          let list = grid.get(k);
          if (!list) grid.set(k, (list = []));
          list.push(pi, i);
        }
      }
    });
    const link = (from, to, r, wi) => {
      const m = Math.hypot(g.x[to] - g.x[from], g.y[to] - g.y[from]) * metresPerUnit(g.y[from]);
      g.adj[from].push([to, (m / (r.speed / 3.6)) * r.penalty, m, wi]);
    };
    pieces.forEach((p, pi) => {
      for (const end of [p.nodes[0], p.nodes[p.nodes.length - 1]]) {
        if (uses.get(end) !== 1) continue; // already joined to other roads
        const px = g.x[end], py = g.y[end];
        const maxU = 30 / metresPerUnit(py);
        let best = null;
        const cx = Math.floor(px / cell), cy = Math.floor(py / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const list = grid.get(key(cx + dx, cy + dy));
          if (!list) continue;
          for (let j = 0; j < list.length; j += 2) {
            const q = pieces[list[j]];
            if (list[j] === pi || q.key !== p.key) continue;
            const a = q.nodes[list[j + 1] - 1], b = q.nodes[list[j + 1]];
            if (a === end || b === end) continue;
            const vx = g.x[b] - g.x[a], vy = g.y[b] - g.y[a];
            const len2 = vx * vx + vy * vy || 1;
            const t = Math.max(0, Math.min(1, ((px - g.x[a]) * vx + (py - g.y[a]) * vy) / len2));
            const d = Math.hypot(g.x[a] + vx * t - px, g.y[a] + vy * t - py);
            if (d <= maxU && (!best || d < best.d)) best = { d, q, a, b };
          }
        }
        if (!best) continue;
        // the loose end lies between a and b on the other piece: a -> end -> b along it
        const { q, a, b } = best;
        if (q.r.fwd) { link(a, end, q.r, q.wi); link(end, b, q.r, q.wi); }
        if (q.r.back) { link(b, end, q.r, q.wi); link(end, a, q.r, q.wi); }
      }
    });
  }

  function nearest(g, lon, lat, maxM) {
    const X = G.lon2x(lon) * Q, Y = G.lat2y(lat) * Q;
    const cx = Math.floor(X / g.cell), cy = Math.floor(Y / g.cell);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        for (const i of g.grid.get((cx + dx) * 100000 + (cy + dy)) || []) {
          const d = Math.hypot(g.x[i] - X, g.y[i] - Y);
          if (d < bd) { bd = d; best = i; }
        }
      }
    }
    if (best < 0) return null;
    const m = bd * metresPerUnit(Y);
    return m <= maxM ? { node: best, metres: m } : null;
  }

  class Heap {
    constructor() { this.a = []; }
    push(n, p) { const a = this.a; a.push([p, n]); let i = a.length - 1; while (i > 0) { const j = (i - 1) >> 1; if (a[j][0] <= a[i][0]) break; [a[i], a[j]] = [a[j], a[i]]; i = j; } }
    pop() {
      const a = this.a; const top = a[0]; const last = a.pop();
      if (a.length) { a[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[i], a[m]] = [a[m], a[i]]; i = m; } }
      return top;
    }
    get size() { return this.a.length; }
  }

  /** Route from (lon, lat) to (lon, lat). Returns { coords, metres, seconds, steps } or throws. */
  BM.route = function (g, from, to) {
    const s = nearest(g, from.lon, from.lat, 3000), e = nearest(g, to.lon, to.lat, 3000);
    if (!s) throw new Error('The start is too far from any road or path in your downloaded maps.');
    if (!e) throw new Error('The destination is too far from any road or path in your downloaded maps.');
    const mode = BM.MODES.find((m) => m.id === g.mode);
    const vmax = (g.mode === 'car' ? 130 : g.mode === 'bike' ? 20 : 6) / 3.6;
    const ex = g.x[e.node], ey = g.y[e.node];
    const h = (i) => (Math.hypot(g.x[i] - ex, g.y[i] - ey) * metresPerUnit(g.y[i])) / vmax;
    const dist = new Float64Array(g.x.length).fill(Infinity);
    const prev = new Int32Array(g.x.length).fill(-1);
    const prevWay = new Int32Array(g.x.length).fill(-1);
    const heap = new Heap();
    dist[s.node] = 0;
    heap.push(s.node, h(s.node));
    let visited = 0;
    while (heap.size) {
      const [, u] = heap.pop();
      if (u === e.node) break;
      if (++visited > 3e6) break;
      const du = dist[u];
      for (const [v, cost, , wi] of g.adj[u]) {
        const nd = du + cost;
        if (nd < dist[v]) { dist[v] = nd; prev[v] = u; prevWay[v] = wi; heap.push(v, nd + h(v)); }
      }
    }
    if (!Number.isFinite(dist[e.node])) throw new Error(`No ${mode ? mode.label.toLowerCase() : ''} route found in your downloaded maps. The places may not be connected, or the roads or paths data is missing.`);
    const path = [];
    for (let n = e.node; n >= 0; n = prev[n]) path.push(n);
    path.reverse();
    if (path.length < 2) {
      const m = G.distance(from.lat, from.lon, to.lat, to.lon);
      return { coords: [[from.lon, from.lat], [to.lon, to.lat]], metres: m, seconds: m / ((mode ? mode.speed : 5) / 3.6), steps: [{ text: `Arrive at ${to.name || 'your destination'}`, metres: m, at: [to.lon, to.lat] }], mode: g.mode };
    }
    let metres = 0;
    const coords = path.map((n) => [G.x2lon(g.x[n] / Q), G.y2lat(g.y[n] / Q)]);
    for (let i = 1; i < coords.length; i++) metres += G.distance(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    const seconds = dist[e.node] + (s.metres + e.metres) / ((mode ? mode.speed : 5) / 3.6);
    return { coords: [[from.lon, from.lat], ...coords, [to.lon, to.lat]], metres: metres + s.metres + e.metres, seconds, steps: instructions(g, path, prevWay, coords, to), mode: g.mode };
  };

  function instructions(g, path, prevWay, coords, to) {
    const keyOf = (wi) => { const w = g.ways[wi]; return w ? (w.name || w.ref || label(w.highway)) : ''; };
    const steps = [];
    let cur = prevWay[path[1]];
    const b0 = G.bearing(coords[0][1], coords[0][0], coords[1][1], coords[1][0]);
    steps.push({ text: `Head ${compass(b0)} on ${keyOf(cur) || 'the path'}`, metres: 0, at: coords[0] });
    let acc = 0;
    for (let i = 1; i < path.length; i++) {
      acc += G.distance(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
      if (i + 1 >= path.length) break;
      const wi = prevWay[path[i + 1]];
      if (keyOf(wi) === keyOf(cur)) { cur = wi; continue; }
      const b1 = G.bearing(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
      const b2 = G.bearing(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
      const turn = ((b2 - b1 + 540) % 360) - 180;
      cur = wi;
      // Unnamed bits continuing straight ahead are not worth a separate step.
      if (Math.abs(turn) < 25 && !g.ways[wi]?.name) continue;
      const dir = Math.abs(turn) < 25 ? 'Continue' : Math.abs(turn) < 60 ? (turn > 0 ? 'Bear right' : 'Bear left') : Math.abs(turn) < 150 ? (turn > 0 ? 'Turn right' : 'Turn left') : 'Make a U-turn';
      steps[steps.length - 1].metres = acc;
      acc = 0;
      steps.push({ text: `${dir} onto ${keyOf(wi) || 'the path'}`, metres: 0, at: coords[i] });
    }
    steps[steps.length - 1].metres = acc;
    steps.push({ text: `Arrive at ${to.name || 'your destination'}`, metres: 0, at: [to.lon, to.lat] });
    return steps;
  }

  const compass = (b) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(b / 45) % 8];
  const label = (hw) => ({ footway: 'the footpath', path: 'the path', cycleway: 'the cycle path', steps: 'the steps', service: 'the service road', track: 'the track', pedestrian: 'the pedestrian street' }[hw] || 'the road');

  BM.routeRule = rule;
})();
