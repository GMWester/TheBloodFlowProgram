// BleedingMaps — canvas map renderer and interaction. GPL-2.0-only.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const G = BM.geo;
  const Q = G.Q;
  const TILE_MIN_Z = 11; // below this the map shows the world base and area outlines
  const MAX_TILES_IN_VIEW = 48;
  const CACHE_TILES = 72;
  const CACHE_BLOCKS = 420; // country-map blocks are many at low zoom, small each

  // ------------------------------------------------------------------ tile decoding
  const SEPARATE = new Set([BM.classId('sea'), BM.classId('nosea')]);
  function decodeTile(raw) {
    const feats = [];
    const batches = new Map(); // class -> Path2D
    const coastChains = [];
    for (const [id, cls, g, rings, tags] of raw.f) {
      const dec = [];
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const r of rings) {
        const a = new Float64Array(r.length);
        let x = 0, y = 0;
        for (let i = 0; i < r.length; i += 2) {
          x += r[i]; y += r[i + 1];
          a[i] = x; a[i + 1] = y;
          if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        }
        dec.push(a);
      }
      const f = { id, cls, g, rings: dec, tags, bb: [minx, miny, maxx, maxy], name: BM.nameOf(tags) };
      feats.push(f);
      if (g === 0) continue;
      // sea and land areas of country maps overlap each other: each is filled on its own
      if (SEPARATE.has(cls)) {
        const one = new Path2D();
        for (const a of dec) { if (a.length < 4) continue; one.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) one.lineTo(a[i], a[i + 1]); one.closePath(); }
        let list = batches.get(cls);
        if (!list) { list = []; batches.set(cls, list); }
        list.push(one);
        continue;
      }
      let p = batches.get(cls);
      if (!p) { p = new Path2D(); batches.set(cls, p); }
      for (const a of dec) {
        if (a.length < 4) continue;
        p.moveTo(a[0], a[1]);
        for (let i = 2; i < a.length; i += 2) p.lineTo(a[i], a[i + 1]);
        if (g === 2) p.closePath();
      }
      if (BM.CLASSES[cls].id === 'coastline') for (const a of dec) { const pts = []; for (let i = 0; i < a.length; i += 2) pts.push([a[i], a[i + 1]]); coastChains.push(pts); }
    }
    const [tx1, ty1] = [Math.round(G.lon2x(raw.bbox[2]) * Q) - raw.ox, Math.round(G.lat2y(raw.bbox[1]) * Q) - raw.oy];
    return { key: raw.key, bbox: raw.bbox, ox: raw.ox, oy: raw.oy, refs: raw.refs || [], feats, batches, coastChains, rect: [0, 0, tx1, ty1], sea: null, ts: raw.ts, mf: !!raw.mf };
  }

  /** Join coastline ways that continue each other. */
  function joinChains(chains) {
    const k = (p) => p[0] + ',' + p[1];
    const list = chains.map((c) => c.slice());
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < list.length && !merged; i++) {
        for (let j = 0; j < list.length; j++) {
          if (i === j) continue;
          if (k(list[i][list[i].length - 1]) === k(list[j][0]) && k(list[i][0]) !== k(list[i][list[i].length - 1])) {
            list[i] = list[i].concat(list[j].slice(1));
            list.splice(j, 1);
            merged = true;
            break;
          }
        }
      }
    }
    return list;
  }

  // ------------------------------------------------------------------ world base
  function decodeWorld(w) {
    const s = w.scale;
    const ring = (q) => {
      const out = new Float64Array(q.length);
      let x = 0, y = 0;
      for (let i = 0; i < q.length; i += 2) {
        x += q[i]; y += q[i + 1];
        out[i] = G.lon2x(x / s); out[i + 1] = G.lat2y(y / s);
      }
      return out;
    };
    const countries = w.countries.map(([name, iso, bbox, rings]) => {
      const rr = rings.map(ring);
      // label at the middle of the biggest piece of land (not of the bounding box, which
      // overseas territories or the date line stretch across the map)
      let best = null, bestA = -1;
      for (const r of rr) {
        let a = 0, cx = 0, cy = 0;
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
          const f = r[j] * r[i + 1] - r[i] * r[j + 1];
          a += f; cx += (r[j] + r[i]) * f; cy += (r[j + 1] + r[i + 1]) * f;
        }
        if (Math.abs(a) > bestA && a !== 0) { bestA = Math.abs(a); best = [cx / (3 * a), cy / (3 * a)]; }
      }
      return { name, iso, bbox, rings: rr, label: best, labelArea: bestA / 2 };
    });
    const land = new Path2D();
    for (const c of countries) for (const r of c.rings) { land.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) land.lineTo(r[i], r[i + 1]); land.closePath(); }
    const lakes = new Path2D();
    for (const q of w.lakes) { const r = ring(q); lakes.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) lakes.lineTo(r[i], r[i + 1]); lakes.closePath(); }
    const places = w.places.map(([name, lon, lat, rank, pop]) => ({ name, lon, lat, rank, pop, x: G.lon2x(lon), y: G.lat2y(lat) }));
    return { countries, land, lakes, places };
  }

  function pointInRings(rings, x, y) {
    let inside = false;
    for (const r of rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-30) + xi) inside = !inside;
      }
    }
    return inside;
  }
  BM.pointInRings = pointInRings;

  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l = dx * dx + dy * dy;
    let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    return Math.hypot(px - qx, py - qy);
  }

  // ------------------------------------------------------------------ the map view
  class MapView {
    /**
     * opts: { world, index(): [{ key, region, file, bbox }], load(entry) -> Promise<raw tile>,
     *         scheme(): 'light'|'dark', labels: bool, interactive: bool,
     *         onTap(hit), onLongPress(pt), onMove(view), onSelection(bbox) }
     */
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ labels: true, interactive: true, onTap() {}, onLongPress() {}, onMove() {}, onSelection() {} }, opts);
      this.world = opts.world ? decodeWorld(opts.world) : null;
      this.view = { x: 0.5, y: 0.5, z: 2 };
      this.cache = new Map(); // key -> decoded tile (Map keeps insertion order for LRU)
      this.loading = new Set();
      this.overlays = { location: null, route: null, favorites: [], pin: null, selection: null, regions: [] };
      this.pointers = new Map();
      this.dpr = window.devicePixelRatio || 1;
      if (this.opts.interactive) this._bind();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
      this.resize();
    }

    // ---------------------------------------------------------------- view
    get worldSize() { return 256 * Math.pow(2, this.view.z); }
    setView(lon, lat, z) {
      this.view.x = G.lon2x(lon);
      this.view.y = G.lat2y(lat);
      if (z !== undefined) this.view.z = Math.max(1.5, Math.min(20, z));
      this.redraw();
      this.opts.onMove(this.getView());
    }
    getView() { return { lon: G.x2lon(this.view.x), lat: G.y2lat(this.view.y), z: this.view.z }; }
    fitBounds(b, pad = 40) {
      const x0 = G.lon2x(b[0]), x1 = G.lon2x(b[2]), y0 = G.lat2y(b[3]), y1 = G.lat2y(b[1]);
      const zx = Math.log2((this.w - pad * 2) / 256 / Math.max(1e-9, x1 - x0));
      const zy = Math.log2((this.h - pad * 2) / 256 / Math.max(1e-9, y1 - y0));
      this.view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.max(1.5, Math.min(18, Math.min(zx, zy))) };
      this.redraw();
      this.opts.onMove(this.getView());
    }
    toScreen(x, y) { const ws = this.worldSize; return [(x - this.view.x) * ws + this.w / 2, (y - this.view.y) * ws + this.h / 2]; }
    toWorld(sx, sy) { const ws = this.worldSize; return [(sx - this.w / 2) / ws + this.view.x, (sy - this.h / 2) / ws + this.view.y]; }
    lonLatAt(sx, sy) { const [x, y] = this.toWorld(sx, sy); return [G.x2lon(x), G.y2lat(y)]; }
    screenOf(lon, lat) { return this.toScreen(G.lon2x(lon), G.lat2y(lat)); }
    viewBBox() { const [w, n] = this.lonLatAt(0, 0), [e, s] = this.lonLatAt(this.w, this.h); return [w, s, e, n]; }
    zoomBy(f, sx = this.w / 2, sy = this.h / 2) {
      const [wx, wy] = this.toWorld(sx, sy);
      this.view.z = Math.max(1.5, Math.min(20, this.view.z + Math.log2(f)));
      const ws = this.worldSize;
      this.view.x = wx - (sx - this.w / 2) / ws;
      this.view.y = wy - (sy - this.h / 2) / ws;
      this.redraw();
      this.opts.onMove(this.getView());
    }

    resize() {
      const r = this.canvas.parentElement.getBoundingClientRect();
      this.dpr = window.devicePixelRatio || 1;
      this.w = Math.max(10, r.width);
      this.h = Math.max(10, r.height);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      this.redraw();
    }

    setOverlay(name, value) { this.overlays[name] = value; this.redraw(); }
    invalidate() { this.cache.clear(); this.redraw(); }

    // ---------------------------------------------------------------- tiles
    neededTiles() {
      const vb = this.viewBBox();
      const pad = [(vb[2] - vb[0]) * 0.15, (vb[3] - vb[1]) * 0.15];
      const b = [vb[0] - pad[0], vb[1] - pad[1], vb[2] + pad[0], vb[3] + pad[1]];
      // country maps (Mapsforge) have data for every zoom level
      const blocks = this.opts.blocks ? this.opts.blocks([vb[0] - pad[0] / 3, vb[1] - pad[1] / 3, vb[2] + pad[0] / 3, vb[3] + pad[1] / 3], this.view.z) : { list: [], tooMany: false };
      if (this.view.z < TILE_MIN_Z - 0.01) return blocks;
      const list = this.opts.index().filter((t) => G.bboxIntersects(t.bbox, b));
      if (list.length > MAX_TILES_IN_VIEW) return { list: blocks.list, tooMany: true };
      return { list: blocks.list.concat(list), tooMany: blocks.tooMany };
    }
    async _load(entry) {
      const id = entry.region + '/' + entry.key;
      if (this.cache.has(id) || this.loading.has(id)) return;
      this.loading.add(id);
      try {
        const raw = entry.mf && this.opts.loadBlock ? await this.opts.loadBlock(entry) : await this.opts.load(entry);
        const t = decodeTile(raw);
        t.region = entry.region;
        this.cache.set(id, t);
        while (this.cache.size > (this.opts.blocks ? CACHE_BLOCKS : CACHE_TILES)) this.cache.delete(this.cache.keys().next().value);
        // tiles holding big shared features (forests, lakes) this tile refers to
        for (const ref of t.refs) {
          const owner = this.opts.index().find((x) => x.region === entry.region && x.key === ref);
          if (owner) this._load(owner);
        }
      } catch (e) {
        console.warn('tile', id, e);
      } finally {
        this.loading.delete(id);
        this.redraw();
      }
    }

    tilesForDraw() {
      const { list } = this.neededTiles();
      const out = [];
      for (const e of list) {
        const id = e.region + '/' + e.key;
        const t = this.cache.get(id);
        if (t) {
          this.cache.delete(id); this.cache.set(id, t); // LRU touch
          out.push(t);
          for (const ref of t.refs) { const o = this.cache.get(e.region + '/' + ref); if (o && !out.includes(o)) out.push(o); }
        } else this._load(e);
      }
      return out;
    }

    // ---------------------------------------------------------------- drawing
    redraw() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
    }

    draw() {
      const { ctx, w, h, dpr } = this;
      const S = BM.STYLES[this.opts.scheme ? this.opts.scheme() : 'light'] || BM.STYLES.light;
      const ws = this.worldSize;
      const z = this.view.z;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = S.ocean;
      ctx.fillRect(0, 0, w, h);
      // world base (Natural Earth)
      const wx = (-this.view.x) * ws + w / 2, wy = (-this.view.y) * ws + h / 2;
      if (this.world) {
        for (const shift of [-1, 0, 1]) {
          ctx.setTransform(ws * dpr, 0, 0, ws * dpr, (wx + shift * ws) * dpr, wy * dpr);
          ctx.fillStyle = S.land;
          ctx.fill(this.world.land, 'evenodd');
          ctx.fillStyle = S.ocean;
          ctx.fill(this.world.lakes);
          ctx.strokeStyle = S.country;
          ctx.lineWidth = 0.8 / ws;
          ctx.stroke(this.world.land);
        }
      }
      // detailed map tiles
      const tiles = this.tilesForDraw();
      const a = ws / Q;
      const tf = (t) => [a * dpr, 0, 0, a * dpr, ((t.ox / Q - this.view.x) * ws + w / 2) * dpr, ((t.oy / Q - this.view.y) * ws + h / 2) * dpr];
      for (const t of tiles) {
        ctx.setTransform(...tf(t));
        ctx.fillStyle = S.land;
        ctx.fillRect(t.rect[0], t.rect[1], t.rect[2], t.rect[3]);
        if (t.mf) continue; // country maps carry their own sea and land areas
        if (!t.sea) {
          const cx = (t.ox + t.rect[2] / 2) / Q, cy = (t.oy + t.rect[3] / 2) / Q;
          // Open sea only if the coarse world map says so AND the tile has nothing that lives
          // on land (roads, buildings, land use). Wrong guesses would flood a whole tile.
          const landy = t.feats.some((f) => { const id = BM.CLASSES[f.cls].id; return id.startsWith('road') || id === 'building' || id.startsWith('land-') || id.startsWith('path'); });
          const centerSea = !landy && this.world ? !this.world.countries.some((c) => pointInRings(c.rings, cx, cy)) : false;
          const sea = BM.seaPolygons(joinChains(t.coastChains), t.rect, centerSea);
          const p = new Path2D();
          for (const poly of sea.water.concat(sea.islands)) { p.moveTo(poly[0][0], poly[0][1]); for (let i = 1; i < poly.length; i++) p.lineTo(poly[i][0], poly[i][1]); p.closePath(); }
          t.sea = p;
        }
        ctx.fillStyle = S.ocean;
        ctx.fill(t.sea, 'evenodd');
      }
      // features, class by class (areas, then lines; roads get casings first)
      const classes = BM.DRAW_ORDER || BM.CLASSES;
      for (const pass of ['area', 'casing', 'line']) {
        for (const c of classes) {
          if (c.g === 'point' || z < c.z) continue;
          if (pass === 'area' && c.g !== 'area') continue;
          if (pass !== 'area' && c.g !== 'line') continue;
          const st = S[c.id];
          if (!st) continue;
          if (pass === 'casing' && !st.casing) continue;
          const zs = Math.pow(2, (z - 16) * 0.7);
          for (const t of tiles) {
            const p = t.batches.get(c.i);
            if (!p) continue;
            ctx.setTransform(...tf(t));
            if (pass === 'area' && Array.isArray(p)) {
              ctx.fillStyle = st.fill;
              for (const one of p) ctx.fill(one, 'evenodd');
            } else if (pass === 'area') {
              ctx.fillStyle = st.fill;
              ctx.fill(p, 'evenodd');
              if (st.stroke && z >= 16) { ctx.strokeStyle = st.stroke; ctx.lineWidth = 0.8 / a; ctx.setLineDash([]); ctx.stroke(p); }
            } else {
              const px = Math.max(c.id.startsWith('road') ? 1 : 0.6, st.w * zs);
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              if (pass === 'casing') {
                ctx.setLineDash([]);
                ctx.strokeStyle = st.casing;
                ctx.lineWidth = (px + (c.id === 'rail' ? 2 : Math.max(1.5, px * 0.35))) / a;
              } else {
                ctx.strokeStyle = st.stroke;
                ctx.lineWidth = px / a;
                ctx.setLineDash(st.dash && z >= 13 ? st.dash.map((d) => d / a) : []);
              }
              ctx.stroke(p);
            }
          }
        }
      }
      ctx.setLineDash([]);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // downloaded area outlines (when zoomed out)
      if (z < TILE_MIN_Z + 1) {
        for (const r of this.overlays.regions || []) {
          const [x0, y0] = this.screenOf(r.bbox[0], r.bbox[3]), [x1, y1] = this.screenOf(r.bbox[2], r.bbox[1]);
          ctx.strokeStyle = r.color || '#9a0202';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
          ctx.setLineDash([]);
        }
      }
      if (this.opts.labels) this._labels(tiles, S);
      this._overlays(S);
    }

    _labels(tiles, S) {
      const { ctx } = this;
      const z = this.view.z;
      const taken = [];
      const free = (r) => !taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
      const font = getComputedStyle(document.documentElement).getPropertyValue('--bf-font') || 'sans-serif';
      const text = (str, x, y, size, weight, color, opts = {}) => {
        ctx.font = `${weight} ${size}px ${font}`;
        const tw = ctx.measureText(str).width;
        const r = [x - tw / 2 - 2, y - size / 2 - 2, x + tw / 2 + 2, y + size / 2 + 2];
        if (r[2] < 0 || r[0] > this.w || r[3] < 0 || r[1] > this.h || !free(r)) return false;
        taken.push(r);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = S.halo;
        ctx.lineJoin = 'round';
        ctx.strokeText(str, x, y);
        ctx.fillStyle = color;
        ctx.fillText(str, x, y);
        if (opts.dot) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y + size, 2.5, 0, Math.PI * 2); ctx.fill(); }
        return true;
      };
      // places from the detailed data first, then world places
      const ws = this.worldSize, a = ws / Q;
      const cands = [];
      const PLACE_RANK = { 'place-city': 0, 'place-town': 1, 'place-suburb': 2, 'place-village': 3, 'place-other': 4 };
      for (const t of tiles) {
        const ex = (t.ox / Q - this.view.x) * ws + this.w / 2, ey = (t.oy / Q - this.view.y) * ws + this.h / 2;
        for (const f of t.feats) {
          const c = BM.CLASSES[f.cls];
          if (!f.name || z < c.z) continue;
          if (c.g === 'point' || (c.g === 'area' && ['water', 'park', 'land-forest', 'building', 'amenity-area', 'pitch', 'cemetery'].includes(c.id))) {
            const cx = (f.bb[0] + f.bb[2]) / 2, cy = (f.bb[1] + f.bb[3]) / 2;
            const sx = cx * a + ex, sy = cy * a + ey;
            if (sx < -50 || sx > this.w + 50 || sy < -20 || sy > this.h + 20) continue;
            const areaPx = (f.bb[2] - f.bb[0]) * a * (f.bb[3] - f.bb[1]) * a;
            if (c.g === 'area' && (areaPx < 3000 || (c.id === 'building' && z < 17))) continue;
            const rank = PLACE_RANK[c.id] ?? (c.g === 'area' ? 6 : c.id === 'address' ? 9 : 7);
            cands.push({ f, c, sx, sy, rank });
          } else if (c.g === 'line' && z >= 15 && c.id.startsWith('road') || (c.g === 'line' && c.id.startsWith('waterway') && z >= 13)) {
            cands.push({ f, c, line: true, ex, ey, rank: 8 });
          }
        }
      }
      cands.sort((p, q) => p.rank - q.rank);
      let n = 0;
      for (const cd of cands) {
        if (n > 220) break;
        const { f, c } = cd;
        if (cd.line) { if (this._lineLabel(f, cd.ex, cd.ey, a, S, font, taken)) n++; continue; }
        if (c.id === 'address') {
          if (z >= 18 && f.tags['addr:housenumber'] && text(f.tags['addr:housenumber'], cd.sx, cd.sy, 10, 500, S.address)) n++;
          continue;
        }
        const placeSize = { 'place-city': 17, 'place-town': 15, 'place-suburb': 13, 'place-village': 13 }[c.id];
        if (placeSize) { if (text(f.name, cd.sx, cd.sy, placeSize, 760, S.text)) n++; continue; }
        if (c.g === 'point') {
          // poi dot + name
          const color = S[c.id] || S.poi;
          ctx.fillStyle = color;
          ctx.strokeStyle = S.halo;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cd.sx, cd.sy, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (z >= 17 && text(f.name, cd.sx, cd.sy + 12, 11, 600, color)) n++;
          continue;
        }
        if (text(f.name, cd.sx, cd.sy, c.id === 'water' ? 12 : 11, c.id === 'water' ? 600 : 500, c.id === 'water' ? '#3a7ea3' : S.text)) n++;
      }
      // world places / countries when zoomed out or outside detailed data
      if (this.world && z < 13 && !(z >= 5 && tiles.some((t) => t.mf))) {
        const maxRank = z < 3 ? 1 : z < 4 ? 2 : z < 5 ? 3 : z < 6 ? 5 : z < 7 ? 6 : 10;
        for (const p of this.world.places) {
          if (p.rank > maxRank) continue;
          const [sx, sy] = this.toScreen(p.x, p.y);
          if (sx < -40 || sx > this.w + 40 || sy < -20 || sy > this.h + 20) continue;
          text(p.name, sx, sy - 8, p.rank <= 1 ? 13 : 12, p.rank <= 2 ? 700 : 600, S.text, { dot: true });
        }
        if (z < 6) {
          const ws2 = this.worldSize * this.worldSize;
          for (const c of this.world.countries) {
            if (!c.label) continue;
            // only countries big enough on screen for their name
            if (c.labelArea * ws2 < 2500) continue;
            const [sx, sy] = this.toScreen(c.label[0], c.label[1]);
            text(c.name, sx, sy, 11, 600, S.country);
          }
        }
      }
    }

    _lineLabel(f, ex, ey, a, S, font, taken) {
      // name along the longest on-screen segment
      const { ctx } = this;
      let best = null;
      for (const r of f.rings) {
        for (let i = 0; i + 3 < r.length; i += 2) {
          const x1 = r[i] * a + ex, y1 = r[i + 1] * a + ey, x2 = r[i + 2] * a + ex, y2 = r[i + 3] * a + ey;
          const len = Math.hypot(x2 - x1, y2 - y1);
          if ((!best || len > best.len) && x1 > 0 && x1 < this.w && y1 > 0 && y1 < this.h) best = { x1, y1, x2, y2, len };
        }
      }
      if (!best) return false;
      ctx.font = `600 11px ${font}`;
      const tw = ctx.measureText(f.name).width;
      if (best.len < tw + 16) return false;
      const mx = (best.x1 + best.x2) / 2, my = (best.y1 + best.y2) / 2;
      const r = [mx - tw / 2, my - 8, mx + tw / 2, my + 8];
      if (taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) return false;
      taken.push(r);
      let ang = Math.atan2(best.y2 - best.y1, best.x2 - best.x1);
      if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = S.halo;
      ctx.strokeText(f.name, 0, 0);
      ctx.fillStyle = f.cls === BM.classId('waterway-river') || f.cls === BM.classId('waterway-stream') ? '#3a7ea3' : S.text;
      ctx.fillText(f.name, 0, 0);
      ctx.restore();
      return true;
    }

    _overlays(S) {
      const { ctx } = this;
      const o = this.overlays;
      // download selection
      if (o.selection) {
        const b = o.selection;
        const [x0, y0] = this.screenOf(b[0], b[3]), [x1, y1] = this.screenOf(b[2], b[1]);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.rect(0, 0, this.w, this.h);
        ctx.rect(x0, y0, x1 - x0, y1 - y0);
        ctx.fill('evenodd');
        ctx.strokeStyle = '#ff6b00';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = '#ff6b00';
        for (const [hx, hy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill(); }
      }
      // route
      if (o.route && o.route.coords && o.route.coords.length > 1) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const [color, wdt] of [['rgba(0,0,0,0.35)', 9], [o.route.color || '#2f7ed8', 6]]) {
          ctx.strokeStyle = color;
          ctx.lineWidth = wdt;
          ctx.setLineDash(o.route.mode === 'foot' || o.route.mode === 'wheelchair' ? [1, 10] : []);
          if (o.route.mode === 'foot' || o.route.mode === 'wheelchair') ctx.lineWidth = wdt + 2;
          ctx.beginPath();
          o.route.coords.forEach(([lon, lat], i) => { const [sx, sy] = this.screenOf(lon, lat); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
          ctx.stroke();
        }
        ctx.setLineDash([]);
        for (const [pt, col] of [[o.route.coords[0], '#22a861'], [o.route.coords[o.route.coords.length - 1], '#e0302a']]) {
          const [sx, sy] = this.screenOf(pt[0], pt[1]);
          ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(sx, sy, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      }
      // favourites
      for (const f of o.favorites || []) {
        const [sx, sy] = this.screenOf(f.lon, f.lat);
        if (sx < -20 || sx > this.w + 20 || sy < -20 || sy > this.h + 20) continue;
        star(ctx, sx, sy, 9, '#ffb400', S.halo);
        if (this.view.z >= 12 && f.name) {
          ctx.font = `700 11px ${getComputedStyle(document.documentElement).getPropertyValue('--bf-font') || 'sans-serif'}`;
          ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = S.halo; ctx.strokeText(f.name, sx, sy + 19); ctx.fillStyle = S.text; ctx.fillText(f.name, sx, sy + 19);
        }
      }
      // pin (search result or tapped point)
      if (o.pin) {
        const [sx, sy] = this.screenOf(o.pin.lon, o.pin.lat);
        ctx.fillStyle = '#9a0202';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.bezierCurveTo(sx - 12, sy - 14, sx - 9, sy - 30, sx, sy - 30);
        ctx.bezierCurveTo(sx + 9, sy - 30, sx + 12, sy - 14, sx, sy);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ff6b00';
        ctx.beginPath(); ctx.arc(sx, sy - 20, 4, 0, Math.PI * 2); ctx.fill();
      }
      // you are here
      if (o.location) {
        const l = o.location;
        const [sx, sy] = this.screenOf(l.lon, l.lat);
        const mpp = (40075016.7 * Math.cos((l.lat * Math.PI) / 180)) / this.worldSize;
        const r = l.accuracy ? l.accuracy / mpp : 0;
        if (r > 8) { ctx.fillStyle = 'rgba(47,126,216,0.15)'; ctx.strokeStyle = 'rgba(47,126,216,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
        if (Number.isFinite(l.heading)) {
          ctx.save(); ctx.translate(sx, sy); ctx.rotate((l.heading * Math.PI) / 180);
          ctx.fillStyle = 'rgba(47,126,216,0.85)'; ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(7, -7); ctx.lineTo(-7, -7); ctx.closePath(); ctx.fill(); ctx.restore();
        }
        ctx.fillStyle = '#2f7ed8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(sx, sy, 7.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // ---------------------------------------------------------------- hit testing
    hitTest(sx, sy) {
      const z = this.view.z, ws = this.worldSize, a = ws / Q;
      let best = null;
      const consider = (f, t, score) => { if (!best || score < best.score) best = { f, t, score }; };
      for (const t of this.tilesForDraw()) {
        const ex = (t.ox / Q - this.view.x) * ws + this.w / 2, ey = (t.oy / Q - this.view.y) * ws + this.h / 2;
        const lx = (sx - ex) / a, ly = (sy - ey) / a;
        const tol = 14 / a;
        for (const f of t.feats) {
          const c = BM.CLASSES[f.cls];
          if (z < c.z - 1) continue;
          if (lx < f.bb[0] - tol || lx > f.bb[2] + tol || ly < f.bb[1] - tol || ly > f.bb[3] + tol) continue;
          if (f.g === 0) {
            const d = Math.hypot(f.rings[0][0] - lx, f.rings[0][1] - ly) * a;
            if (d < 16) consider(f, t, d);
          } else if (f.g === 1) {
            let d = Infinity;
            for (const r of f.rings) for (let i = 0; i + 3 < r.length; i += 2) d = Math.min(d, distToSeg(lx, ly, r[i], r[i + 1], r[i + 2], r[i + 3]));
            d *= a;
            if (d < 9) consider(f, t, 20 + d);
          } else if (pointInRings(f.rings, lx, ly)) {
            const area = (f.bb[2] - f.bb[0]) * (f.bb[3] - f.bb[1]) * a * a;
            const bigLand = c.id.startsWith('land-') || c.id === 'military';
            consider(f, t, (bigLand ? 1e9 : 100) + Math.log(1 + area));
          }
        }
      }
      if (!best) return null;
      const f = best.f, t = best.t;
      const cx = (f.bb[0] + f.bb[2]) / 2, cy = (f.bb[1] + f.bb[3]) / 2;
      return { feature: f, lon: G.x2lon((t.ox + cx) / Q), lat: G.y2lat((t.oy + cy) / Q), cls: BM.CLASSES[f.cls].id };
    }

    // ---------------------------------------------------------------- interaction
    _bind() {
      const c = this.canvas;
      c.style.touchAction = 'none';
      let last = null, moved = false, pinch = null, downAt = 0, lpTimer = null, lastTap = 0, dragSel = null;
      const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      const selHandle = (p) => {
        const b = this.overlays.selection;
        if (!b || !this.overlays.selectionEditable) return null;
        const [x0, y0] = this.screenOf(b[0], b[3]), [x1, y1] = this.screenOf(b[2], b[1]);
        const corners = { nw: [x0, y0], ne: [x1, y0], sw: [x0, y1], se: [x1, y1] };
        for (const [k, [hx, hy]] of Object.entries(corners)) if (Math.hypot(p[0] - hx, p[1] - hy) < 24) return k;
        if (p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1) return 'move';
        return null;
      };
      c.addEventListener('pointerdown', (e) => {
        try { c.setPointerCapture(e.pointerId); } catch { /* synthetic or inactive pointer */ }
        const p = pos(e);
        this.pointers.set(e.pointerId, p);
        moved = false;
        last = p;
        downAt = Date.now();
        dragSel = this.pointers.size === 1 ? selHandle(p) : null;
        if (dragSel) dragSel = { kind: dragSel, start: this.lonLatAt(p[0], p[1]), box: this.overlays.selection.slice() };
        clearTimeout(lpTimer);
        if (this.pointers.size === 1) {
          lpTimer = setTimeout(() => {
            if (!moved && this.pointers.size === 1) { const [lon, lat] = this.lonLatAt(p[0], p[1]); this.opts.onLongPress({ lon, lat, sx: p[0], sy: p[1] }); moved = true; }
          }, 600);
        }
        if (this.pointers.size === 2) {
          const [a, b] = [...this.pointers.values()];
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: this.view.z };
          clearTimeout(lpTimer);
        }
      });
      c.addEventListener('pointermove', (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        const p = pos(e);
        this.pointers.set(e.pointerId, p);
        if (this.pointers.size === 2 && pinch) {
          const [a, b] = [...this.pointers.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const target = pinch.z + Math.log2(d / pinch.d);
          this.zoomBy(Math.pow(2, target - this.view.z), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          moved = true;
          return;
        }
        const dx = p[0] - last[0], dy = p[1] - last[1];
        if (Math.abs(dx) + Math.abs(dy) > 3) { moved = true; clearTimeout(lpTimer); }
        if (!moved) return;
        if (dragSel) {
          const [lon, lat] = this.lonLatAt(p[0], p[1]);
          const b = dragSel.box.slice();
          if (dragSel.kind === 'move') {
            const dl = lon - dragSel.start[0], dt = lat - dragSel.start[1];
            b[0] += dl; b[2] += dl; b[1] += dt; b[3] += dt;
          } else {
            if (dragSel.kind.includes('w')) b[0] = Math.min(lon, b[2] - 1e-4);
            if (dragSel.kind.includes('e')) b[2] = Math.max(lon, b[0] + 1e-4);
            if (dragSel.kind.includes('n')) b[3] = Math.max(lat, b[1] + 1e-4);
            if (dragSel.kind.includes('s')) b[1] = Math.min(lat, b[3] - 1e-4);
          }
          this.overlays.selection = b;
          this.opts.onSelection(b);
          this.redraw();
        } else {
          const ws = this.worldSize;
          this.view.x -= dx / ws;
          this.view.y -= dy / ws;
          this.view.x = ((this.view.x % 1) + 1) % 1;
          this.view.y = Math.max(0, Math.min(1, this.view.y));
          this.redraw();
          this.opts.onMove(this.getView(), true);
        }
        last = p;
      });
      const end = (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        const p = pos(e);
        this.pointers.delete(e.pointerId);
        clearTimeout(lpTimer);
        if (this.pointers.size < 2) pinch = null;
        if (this.pointers.size === 1) last = [...this.pointers.values()][0];
        if (!moved && e.type === 'pointerup' && Date.now() - downAt < 500) {
          const now = Date.now();
          if (now - lastTap < 300) { this.zoomBy(2, p[0], p[1]); lastTap = 0; return; }
          lastTap = now;
          const tapP = p;
          setTimeout(() => {
            if (lastTap !== now) return; // became a double tap
            const hit = this.hitTest(tapP[0], tapP[1]);
            const [lon, lat] = this.lonLatAt(tapP[0], tapP[1]);
            this.opts.onTap({ hit, lon, lat, sx: tapP[0], sy: tapP[1] });
          }, 260);
        }
        dragSel = null;
      };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
      c.addEventListener('wheel', (e) => { e.preventDefault(); const p = pos(e); this.zoomBy(Math.pow(2, -e.deltaY * 0.0025), p[0], p[1]); }, { passive: false });
    }
  }

  function star(ctx, x, y, r, fill, halo) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = x + rr * Math.cos(ang), py = y + rr * Math.sin(ang);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = halo;
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  BM.MapView = MapView;
  BM.decodeTile = decodeTile;
  BM.joinChains = joinChains;
  BM.TILE_MIN_Z = TILE_MIN_Z;
})();
