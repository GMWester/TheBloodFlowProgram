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
  /*
   * Drawing is cached: the map (base, tiles, labels) is drawn into a picture a little larger
   * than the view, and while the view moves, zooms or turns only that picture is moved, scaled
   * and turned (cheap), with the location, route and pins drawn on top as they are. When the
   * map rests (or the picture no longer covers the view, or new tiles came) it is drawn again.
   * The view has a bearing: the compass direction that points up (0 = north up); labels stay
   * upright.
   */
  const D2R = Math.PI / 180;
  function angleDiff(a, b) { return Math.abs(((a - b + 540) % 360) - 180); }
  function inQuad(p, q) { // point inside a convex quadrilateral (corners in order)
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      if (c !== 0) { if (sign && Math.sign(c) !== sign) return false; sign = Math.sign(c); }
    }
    return true;
  }

  class MapView {
    /**
     * opts: { world, index(): [{ key, region, file, bbox }], load(entry) -> Promise<raw tile>,
     *         scheme(): 'light'|'dark', labels: bool, interactive: bool,
     *         onTap(hit), onLongPress(pt), onMove(view, byUser), onRotate(byUser), onSelection(bbox) }
     */
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ labels: true, interactive: true, onTap() {}, onLongPress() {}, onMove() {}, onRotate() {}, onSelection() {} }, opts);
      this.world = opts.world ? decodeWorld(opts.world) : null;
      this.view = { x: 0.5, y: 0.5, z: 2, b: 0 };
      this.cache = new Map(); // key -> decoded tile (Map keeps insertion order for LRU)
      this.loading = new Set();
      this.overlays = { location: null, route: null, favorites: [], pin: null, selection: null, regions: [], results: null };
      this.pointers = new Map();
      this.dpr = window.devicePixelRatio || 1;
      this._pic = null;      // the cached map picture
      this._moving = false;  // the view changed within the last moment
      this._settleT = 0;
      if (this.opts.interactive) this._bind();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
      this.resize();
    }

    // ---------------------------------------------------------------- view
    get worldSize() { return 256 * Math.pow(2, this.view.z); }
    get bearing() { return this.view.b || 0; }
    _cs() { const r = this.bearing * D2R; return [Math.cos(r), Math.sin(r)]; }
    _moved() {
      this._moving = true;
      clearTimeout(this._settleT);
      this._settleT = setTimeout(() => { this._moving = false; this.redraw(); }, 180);
    }
    /** Turn the map so that compass direction `deg` points up (0 = north up). */
    setBearing(deg, byUser) {
      const b = ((deg % 360) + 360) % 360;
      if (Math.abs(b - this.bearing) < 1e-4) return;
      this.view.b = b < 1e-4 || b > 360 - 1e-4 ? 0 : b;
      this._moved();
      this.redraw();
      this.opts.onRotate(!!byUser, this.view.b);
    }
    setView(lon, lat, z) {
      this.view.x = G.lon2x(lon);
      this.view.y = G.lat2y(lat);
      if (z !== undefined) this.view.z = Math.max(1.5, Math.min(20, z));
      this._moved();
      this.redraw();
      this.opts.onMove(this.getView());
    }
    getView() { return { lon: G.x2lon(this.view.x), lat: G.y2lat(this.view.y), z: this.view.z, b: this.bearing }; }
    fitBounds(b, pad = 40) {
      const x0 = G.lon2x(b[0]), x1 = G.lon2x(b[2]), y0 = G.lat2y(b[3]), y1 = G.lat2y(b[1]);
      const [c, s] = this._cs(), dx = x1 - x0, dy = y1 - y0;
      const ex = Math.abs(dx * c) + Math.abs(dy * s), ey = Math.abs(dx * s) + Math.abs(dy * c); // extents on a turned map
      const zx = Math.log2((this.w - pad * 2) / 256 / Math.max(1e-9, ex));
      const zy = Math.log2((this.h - pad * 2) / 256 / Math.max(1e-9, ey));
      this.view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.max(1.5, Math.min(18, Math.min(zx, zy))), b: this.bearing };
      this._moved();
      this.redraw();
      this.opts.onMove(this.getView());
    }
    toScreen(x, y) {
      const ws = this.worldSize, [c, s] = this._cs(), dx = (x - this.view.x) * ws, dy = (y - this.view.y) * ws;
      return [dx * c + dy * s + this.w / 2, -dx * s + dy * c + this.h / 2];
    }
    toWorld(sx, sy) {
      const ws = this.worldSize, [c, s] = this._cs(), px = sx - this.w / 2, py = sy - this.h / 2;
      return [(px * c - py * s) / ws + this.view.x, (px * s + py * c) / ws + this.view.y];
    }
    lonLatAt(sx, sy) { const [x, y] = this.toWorld(sx, sy); return [G.x2lon(x), G.y2lat(y)]; }
    screenOf(lon, lat) { return this.toScreen(G.lon2x(lon), G.lat2y(lat)); }
    viewBBox() {
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const [sx, sy] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]]) {
        const [lon, lat] = this.lonLatAt(sx, sy);
        if (lon < w) w = lon; if (lon > e) e = lon; if (lat < s) s = lat; if (lat > n) n = lat;
      }
      return [w, s, e, n];
    }
    /** Keep the world point under (sx, sy) there after the view changed. */
    _pin(wx, wy, sx, sy) {
      const ws = this.worldSize, [c, s] = this._cs(), px = sx - this.w / 2, py = sy - this.h / 2;
      this.view.x = wx - (px * c - py * s) / ws;
      this.view.y = wy - (px * s + py * c) / ws;
    }
    zoomBy(f, sx = this.w / 2, sy = this.h / 2) {
      const [wx, wy] = this.toWorld(sx, sy);
      this.view.z = Math.max(1.5, Math.min(20, this.view.z + Math.log2(f)));
      this._pin(wx, wy, sx, sy);
      this._moved();
      this.redraw();
      this.opts.onMove(this.getView());
    }
    /** Turn the map by `deg` around the screen point (sx, sy). */
    rotateBy(deg, sx = this.w / 2, sy = this.h / 2, byUser) {
      const [wx, wy] = this.toWorld(sx, sy);
      this.view.b = (((this.bearing + deg) % 360) + 360) % 360;
      this._pin(wx, wy, sx, sy);
      this._moved();
      this.redraw();
      this.opts.onRotate(!!byUser, this.view.b);
      this.opts.onMove(this.getView(), byUser);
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
      if (this._pic) this._pic.dirty = true;
      this.redraw();
    }

    setOverlay(name, value) { this.overlays[name] = value; if (name === 'regions' && this._pic) this._pic.dirty = true; this.redraw(); }
    invalidate() { this.cache.clear(); if (this._pic) this._pic.dirty = true; this.redraw(); }

    // ---------------------------------------------------------------- tiles
    neededTiles(F) {
      const vb = F ? F.bbox() : this.viewBBox(), z = F ? F.z : this.view.z;
      const pad = [(vb[2] - vb[0]) * 0.15, (vb[3] - vb[1]) * 0.15];
      const b = [vb[0] - pad[0], vb[1] - pad[1], vb[2] + pad[0], vb[3] + pad[1]];
      // country maps (Mapsforge) have data for every zoom level
      const blocks = this.opts.blocks ? this.opts.blocks([vb[0] - pad[0] / 3, vb[1] - pad[1] / 3, vb[2] + pad[0] / 3, vb[3] + pad[1] / 3], z) : { list: [], tooMany: false };
      if (z < TILE_MIN_Z - 0.01) return blocks;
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
        // drawn again once (a burst of tiles is one drawing, after the view rests)
        if (this._pic) this._pic.dirty = true;
        this.redraw();
      }
    }

    tilesForDraw(F) {
      const { list } = this.neededTiles(F);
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

    /**
     * Draw now. The cached picture is drawn again when it is stale: at once when it is of no
     * use any more (first drawing, a jump, a big zoom, `force` for snapshots), otherwise in
     * slices between frames into a second picture that replaces it when done, so moving the
     * map never waits for it.
     */
    draw(force) {
      const key = this.opts.scheme ? this.opts.scheme() : 'light';
      const S = BM.STYLES[key] || BM.STYLES.light;
      const p = this._pic;
      const gesture = this.pointers.size > 0;
      this._track();
      const useless = force || !p || p.scheme !== key || Math.abs(this.view.z - p.view.z) > 2 || this._coverage() < 0.25;
      // while moving, a quick picture (lower resolution) is enough; at rest a sharp one
      const stale = !useless && (!this._covers() || Math.abs(this.view.z - p.view.z) > 1 ||
        (p.dirty && !this._moving) || (!this._moving && (!this._same(p.view) || p.dpr !== this.dpr)) || (!gesture && angleDiff(this.bearing, p.view.b) > 15));
      if (useless) { this._job = null; this._renderNow(S, key); }
      else if (stale && (!this._job || !this._jobFits())) this._startJob(S, key);
      this._compose(S);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._overlays(S);
    }
    _same(v) { return Math.abs(v.x - this.view.x) < 1e-12 && Math.abs(v.y - this.view.y) < 1e-12 && Math.abs(v.z - this.view.z) < 1e-9 && angleDiff(v.b, this.bearing) < 1e-6; }
    /** Where a world point is on a picture (its CSS px). */
    _onPic(x, y, p = this._pic) {
      const v = p.view, ws = 256 * Math.pow(2, v.z), r = v.b * D2R, c = Math.cos(r), s = Math.sin(r);
      let dx = x - v.x;
      if (dx > 0.5) dx -= 1; else if (dx < -0.5) dx += 1;
      dx *= ws;
      const dy = (y - v.y) * ws;
      return [dx * c + dy * s + p.w / 2, -dx * s + dy * c + p.h / 2];
    }
    _covers(p = this._pic) {
      if (!p) return false;
      for (const [sx, sy] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]]) {
        const [wx, wy] = this.toWorld(sx, sy), [qx, qy] = this._onPic(wx, wy, p);
        if (qx < -0.5 || qy < -0.5 || qx > p.w + 0.5 || qy > p.h + 0.5) return false;
      }
      return true;
    }
    /** How much of the view the cached picture covers (0..1, a 5 x 5 sample). */
    _coverage() {
      const p = this._pic;
      if (!p) return 0;
      let n = 0;
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
        const [wx, wy] = this.toWorld((i + 0.5) * this.w / 5, (j + 0.5) * this.h / 5), [qx, qy] = this._onPic(wx, wy, p);
        if (qx >= 0 && qy >= 0 && qx <= p.w && qy <= p.h) n++;
      }
      return n / 25;
    }
    /** How fast the view moves (world units per ms), to draw the next picture ahead of it. */
    _track() {
      const t = performance.now(), v = this.view, l = this._last;
      if (l && t > l.t) {
        let dx = v.x - l.x;
        if (dx > 0.5) dx -= 1; else if (dx < -0.5) dx += 1;
        const k = Math.min(1, (t - l.t) / 100);
        this._vel = this._vel || [0, 0];
        this._vel = [this._vel[0] * (1 - k) + (dx / (t - l.t)) * k, this._vel[1] * (1 - k) + ((v.y - l.y) / (t - l.t)) * k];
        if (Math.abs(v.z - l.z) > 1e-9) this._vel = [0, 0];
      }
      this._last = { x: v.x, y: v.y, z: v.z, t };
      if (!this._moving) this._vel = [0, 0];
    }
    /** A frozen view (with a margin) to draw into a picture: its own transforms. `lead`: centre ahead (world units). */
    _frame(ctx, W, H, dpr = this.dpr, lead = [0, 0]) {
      const v = { x: this.view.x + lead[0], y: this.view.y + lead[1], z: this.view.z, b: this.bearing };
      const ws = 256 * Math.pow(2, v.z), r = v.b * D2R, c = Math.cos(r), s = Math.sin(r);
      const toScreen = (x, y) => { const dx = (x - v.x) * ws, dy = (y - v.y) * ws; return [dx * c + dy * s + W / 2, -dx * s + dy * c + H / 2]; };
      const lonLatAt = (sx, sy) => { const px = sx - W / 2, py = sy - H / 2; return [G.x2lon((px * c - py * s) / ws + v.x), G.y2lat((px * s + py * c) / ws + v.y)]; };
      const cx = (W / 2) * dpr, cy = (H / 2) * dpr, cs = c, sn = -s; // the canvas turns by -bearing
      return {
        ctx, w: W, h: H, dpr, v, ws, z: v.z, toScreen, lonLatAt,
        screenOf: (lon, lat) => toScreen(G.lon2x(lon), G.lat2y(lat)),
        bbox() {
          let w = Infinity, so = Infinity, e = -Infinity, n = -Infinity;
          for (const [sx, sy] of [[0, 0], [W, 0], [0, H], [W, H]]) { const [lon, lat] = lonLatAt(sx, sy); if (lon < w) w = lon; if (lon > e) e = lon; if (lat < so) so = lat; if (lat > n) n = lat; }
          return [w, so, e, n];
        },
        // a matrix for the north-up view (device px), turned by the bearing
        tf(a, b, cc, d, e, f) { ctx.setTransform(cs * a - sn * b, sn * a + cs * b, cs * cc - sn * d, sn * cc + cs * d, cs * (e - cx) - sn * (f - cy) + cx, sn * (e - cx) + cs * (f - cy) + cy); },
      };
    }
    _picSize() {
      const mx = Math.round(this.w * 0.35), my = Math.round(this.h * 0.35);
      return [Math.round(this.w) + 2 * mx, Math.round(this.h) + 2 * my];
    }
    _picture(W, H, dpr = this.dpr) {
      const dw = Math.round(W * dpr), dh = Math.round(H * dpr);
      let p = this._spare;
      this._spare = null;
      if (!p) { const cv = document.createElement('canvas'); p = { canvas: cv, ctx: cv.getContext('2d') }; }
      if (p.canvas.width !== dw || p.canvas.height !== dh) { p.canvas.width = dw; p.canvas.height = dh; }
      return p;
    }
    /** Draw the whole picture now (it is shown at once). */
    _renderNow(S, key) {
      const [W, H] = this._picSize(), p = this._picture(W, H), F = this._frame(p.ctx, W, H);
      const it = this._paint(F, S);
      while (!it.next().done) { /* all at once */ }
      this._swap(p, F, key);
    }
    /** Start drawing a new picture a slice at a time (it replaces the one shown when done). */
    _startJob(S, key) {
      if (this._job && this._job.p !== this._pic) this._spare = this._job.p;
      const [W, H] = this._picSize();
      // moving: lower resolution (quicker), and centred where the view will be in about 0.3 s
      const dpr = this._moving ? Math.min(this.dpr, 1.25) : this.dpr;
      let lead = [0, 0];
      if (this._moving && this._vel) {
        const ws = this.worldSize, maxX = (W - this.w) / 2 * 0.8 / ws, maxY = (H - this.h) / 2 * 0.8 / ws;
        lead = [Math.max(-maxX, Math.min(maxX, this._vel[0] * 300)), Math.max(-maxY, Math.min(maxY, this._vel[1] * 300))];
        if (this.bearing) { // the margin is on the turned picture: keep the lead within the smaller one
          const m = Math.min(maxX, maxY); lead = [Math.max(-m, Math.min(m, lead[0])), Math.max(-m, Math.min(m, lead[1]))];
        }
      }
      const p = this._picture(W, H, dpr), F = this._frame(p.ctx, W, H, dpr, lead);
      this._job = { p, F, key, it: this._paint(F, S) };
      this._runJob();
    }
    /** The job being drawn still suits the view (else it starts again). */
    _jobFits() {
      const j = this._job;
      return !!j && Math.abs(j.F.v.z - this.view.z) <= 1 && this._covers({ view: j.F.v, w: j.F.w, h: j.F.h });
    }
    _runJob() {
      if (!this._job || this._jobT) return;
      this._jobT = requestAnimationFrame(() => {
        this._jobT = 0;
        const j = this._job;
        if (!j) return;
        const until = performance.now() + 7;
        let done = false;
        while (performance.now() < until) { if (j.it.next().done) { done = true; break; } }
        if (!done) { this._runJob(); return; }
        if (this._job === j) this._job = null;
        this._swap(j.p, j.F, j.key);
        this.redraw();
      });
    }
    _swap(p, F, key) {
      if (this._pic && this._pic !== p) this._spare = this._pic;
      Object.assign(p, { w: F.w, h: F.h, dpr: F.dpr, view: F.v, dirty: false, scheme: key });
      this._pic = p;
    }
    /** Everything of the map into the picture of frame F, a step at a time. */
    *_paint(F, S) {
      const tiles = yield* this._content(F, S);
      if (this.opts.labels) yield* this._labels(F, tiles, S);
    }
    /** The cached picture, moved, scaled and turned to the current view (only the part on screen). */
    _compose(S) {
      const { ctx, dpr } = this, p = this._pic;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = S.ocean;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      if (!p) return;
      ctx.imageSmoothingEnabled = true;
      // the part of the picture under the screen (picture CSS px)
      let qx0 = Infinity, qy0 = Infinity, qx1 = -Infinity, qy1 = -Infinity;
      for (const [sx, sy] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]]) {
        const [wx, wy] = this.toWorld(sx, sy), [qx, qy] = this._onPic(wx, wy, p);
        if (qx < qx0) qx0 = qx; if (qx > qx1) qx1 = qx; if (qy < qy0) qy0 = qy; if (qy > qy1) qy1 = qy;
      }
      qx0 = Math.max(0, Math.floor(qx0 - 1)); qy0 = Math.max(0, Math.floor(qy0 - 1));
      qx1 = Math.min(p.w, Math.ceil(qx1 + 1)); qy1 = Math.min(p.h, Math.ceil(qy1 + 1));
      if (qx1 <= qx0 || qy1 <= qy0) return;
      const pd = p.dpr, sx = qx0 * pd, sy = qy0 * pd, sw = (qx1 - qx0) * pd, sh = (qy1 - qy0) * pd;
      const turned = angleDiff(p.view.b, this.bearing) > 1e-6, zoomed = Math.abs(p.view.z - this.view.z) > 1e-9;
      if (!turned && !zoomed && pd === dpr) {
        // only moved: copy the pixels (no resampling)
        const [wx, wy] = this.toWorld(0, 0), [ox, oy] = this._onPic(wx, wy, p);
        ctx.drawImage(p.canvas, sx, sy, sw, sh, Math.round((qx0 - ox) * dpr), Math.round((qy0 - oy) * dpr), sw, sh);
        return;
      }
      const ws = this.worldSize;
      let dx = p.view.x - this.view.x;
      if (dx > 0.5) dx -= 1; else if (dx < -0.5) dx += 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(this.w / 2, this.h / 2);
      ctx.rotate(-this.bearing * D2R);
      ctx.translate(dx * ws, (p.view.y - this.view.y) * ws);
      const k = Math.pow(2, this.view.z - p.view.z);
      ctx.scale(k, k);
      ctx.rotate(p.view.b * D2R);
      ctx.translate(-p.w / 2, -p.h / 2);
      ctx.drawImage(p.canvas, sx, sy, sw, sh, qx0, qy0, qx1 - qx0, qy1 - qy0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    /** Base map, tiles and area outlines into the picture of frame F (a step at a time). Returns the tiles. */
    *_content(F, S) {
      const { ctx, w, h, dpr, ws, z } = F;
      const view = F.v;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = S.ocean;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      // world base (Natural Earth)
      const wx = (-view.x) * ws + w / 2, wy = (-view.y) * ws + h / 2;
      if (this.world) {
        for (const shift of [-1, 0, 1]) {
          F.tf(ws * dpr, 0, 0, ws * dpr, (wx + shift * ws) * dpr, wy * dpr);
          ctx.fillStyle = S.land;
          ctx.fill(this.world.land, 'evenodd');
          ctx.fillStyle = S.ocean;
          ctx.fill(this.world.lakes);
          ctx.strokeStyle = S.country;
          ctx.lineWidth = 0.8 / ws;
          ctx.stroke(this.world.land);
          yield;
        }
      }
      // detailed map tiles
      const tiles = this.tilesForDraw(F);
      const a = ws / Q;
      const tf = (t) => [a * dpr, 0, 0, a * dpr, ((t.ox / Q - view.x) * ws + w / 2) * dpr, ((t.oy / Q - view.y) * ws + h / 2) * dpr];
      for (const t of tiles) {
        F.tf(...tf(t));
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
        yield;
      }
      // features, class by class (areas, then lines; roads get casings first)
      const classes = BM.DRAW_ORDER || BM.CLASSES;
      const zs = Math.pow(2, (z - 16) * 0.7);
      for (const pass of ['area', 'casing', 'line']) {
        for (const c of classes) {
          if (c.g === 'point' || z < c.z) continue;
          if (pass === 'area' && c.g !== 'area') continue;
          if (pass !== 'area' && c.g !== 'line') continue;
          const st = S[c.id];
          if (!st) continue;
          if (pass === 'casing' && !st.casing) continue;
          for (const t of tiles) {
            const p = t.batches.get(c.i);
            if (!p) continue;
            F.tf(...tf(t));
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
            if (tiles.length > 6) yield;
          }
          yield;
        }
      }
      ctx.setLineDash([]);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // downloaded area outlines (when zoomed out)
      if (z < TILE_MIN_Z + 1) {
        for (const r of this.overlays.regions || []) {
          const q = [F.screenOf(r.bbox[0], r.bbox[3]), F.screenOf(r.bbox[2], r.bbox[3]), F.screenOf(r.bbox[2], r.bbox[1]), F.screenOf(r.bbox[0], r.bbox[1])];
          ctx.strokeStyle = r.color || '#9a0202';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath(); q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      return tiles;
    }

    *_labels(F, tiles, S) {
      const { ctx, z } = F;
      const W = F.w, H = F.h;
      const taken = [];
      const free = (r) => !taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
      const font = this._font || (this._font = getComputedStyle(document.documentElement).getPropertyValue('--bf-font') || 'sans-serif');
      const text = (str, x, y, size, weight, color, opts = {}) => {
        ctx.font = `${weight} ${size}px ${font}`;
        const tw = ctx.measureText(str).width;
        const r = [x - tw / 2 - 2, y - size / 2 - 2, x + tw / 2 + 2, y + size / 2 + 2];
        if (r[2] < 0 || r[0] > W || r[3] < 0 || r[1] > H || !free(r)) return false;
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
      const ws = F.ws, a = ws / Q;
      const cands = [];
      const PLACE_RANK = { 'place-city': 0, 'place-town': 1, 'place-suburb': 2, 'place-village': 3, 'place-other': 4 };
      for (const t of tiles) {
        yield;
        for (const f of t.feats) {
          const c = BM.CLASSES[f.cls];
          const isPoi = c.g === 'point' && c.id.startsWith('poi-');
          if ((!f.name && !isPoi) || z < c.z) continue;
          if (c.g === 'point' || (c.g === 'area' && ['water', 'park', 'land-forest', 'building', 'amenity-area', 'pitch', 'cemetery'].includes(c.id))) {
            const cx = (f.bb[0] + f.bb[2]) / 2, cy = (f.bb[1] + f.bb[3]) / 2;
            const [sx, sy] = F.toScreen((t.ox + cx) / Q, (t.oy + cy) / Q);
            if (sx < -50 || sx > W + 50 || sy < -20 || sy > H + 20) continue;
            const areaPx = (f.bb[2] - f.bb[0]) * a * (f.bb[3] - f.bb[1]) * a;
            if (c.g === 'area' && (areaPx < 3000 || (c.id === 'building' && z < 17))) continue;
            const rank = PLACE_RANK[c.id] ?? (c.g === 'area' ? 6 : c.id === 'address' ? 9 : f.name ? 7 : 7.5);
            cands.push({ f, c, sx, sy, rank });
          } else if (c.g === 'line' && z >= 15 && c.id.startsWith('road') || (c.g === 'line' && c.id.startsWith('waterway') && z >= 13)) {
            cands.push({ f, c, t, line: true, rank: 8 });
          }
        }
      }
      cands.sort((p, q) => p.rank - q.rank);
      let n = 0, icons = 0, k = 0;
      for (const cd of cands) {
        if (n > 220) break;
        if ((++k & 31) === 0) yield;
        const { f, c } = cd;
        if (cd.line) { if (this._lineLabel(F, f, cd.t, S, font, taken)) n++; continue; }
        if (c.id === 'address') {
          if (z >= 18 && f.tags['addr:housenumber'] && text(f.tags['addr:housenumber'], cd.sx, cd.sy, 10, 500, S.address)) n++;
          continue;
        }
        const placeSize = { 'place-city': 17, 'place-town': 15, 'place-suburb': 13, 'place-village': 13 }[c.id];
        if (placeSize) { if (f.name && text(f.name, cd.sx, cd.sy, placeSize, 760, S.text)) n++; continue; }
        if (c.g === 'point') {
          // an icon for the kind of place (restaurant, shop, bus stop ...), its name below
          if (icons > 300) continue;
          const icon = BM.poiIcon ? BM.poiIcon(f.tags) : null;
          const r = z >= 16.5 ? 8.5 : 5;
          const box = [cd.sx - r, cd.sy - r, cd.sx + r, cd.sy + r];
          if (!free(box)) continue;
          taken.push(box);
          icons++;
          if (icon) BM.drawPoiIcon(ctx, icon, cd.sx, cd.sy, r, S.halo);
          else {
            ctx.fillStyle = S[c.id] || S.poi;
            ctx.strokeStyle = S.halo;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(cd.sx, cd.sy, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
          if (z >= 17 && f.name && text(f.name, cd.sx, cd.sy + r + 9, 11, 600, icon ? icon.color : S[c.id] || S.poi)) n++;
          continue;
        }
        if (text(f.name, cd.sx, cd.sy, c.id === 'water' ? 12 : 11, c.id === 'water' ? 600 : 500, c.id === 'water' ? '#3a7ea3' : S.text)) n++;
      }
      // world places / countries when zoomed out or outside detailed data
      if (this.world && z < 13 && !(z >= 5 && tiles.some((t) => t.mf))) {
        const maxRank = z < 3 ? 1 : z < 4 ? 2 : z < 5 ? 3 : z < 6 ? 5 : z < 7 ? 6 : 10;
        for (const p of this.world.places) {
          if (p.rank > maxRank) continue;
          const [sx, sy] = F.toScreen(p.x, p.y);
          if (sx < -40 || sx > W + 40 || sy < -20 || sy > H + 20) continue;
          text(p.name, sx, sy - 8, p.rank <= 1 ? 13 : 12, p.rank <= 2 ? 700 : 600, S.text, { dot: true });
        }
        if (z < 6) {
          const ws2 = F.ws * F.ws;
          for (const c of this.world.countries) {
            if (!c.label) continue;
            // only countries big enough on screen for their name
            if (c.labelArea * ws2 < 2500) continue;
            const [sx, sy] = F.toScreen(c.label[0], c.label[1]);
            text(c.name, sx, sy, 11, 600, S.country);
          }
        }
      }
    }

    _lineLabel(F, f, t, S, font, taken) {
      // name along the longest on-screen segment (upright on a turned map too)
      const { ctx } = F;
      let best = null;
      for (const r of f.rings) {
        for (let i = 0; i + 3 < r.length; i += 2) {
          const [x1, y1] = F.toScreen((t.ox + r[i]) / Q, (t.oy + r[i + 1]) / Q), [x2, y2] = F.toScreen((t.ox + r[i + 2]) / Q, (t.oy + r[i + 3]) / Q);
          const len = Math.hypot(x2 - x1, y2 - y1);
          if ((!best || len > best.len) && x1 > 0 && x1 < F.w && y1 > 0 && y1 < F.h) best = { x1, y1, x2, y2, len };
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
      // download selection (a turned rectangle on a turned map)
      if (o.selection) {
        const b = o.selection;
        const q = [this.screenOf(b[0], b[3]), this.screenOf(b[2], b[3]), this.screenOf(b[2], b[1]), this.screenOf(b[0], b[1])];
        const path = () => { ctx.beginPath(); q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.rect(0, 0, this.w, this.h);
        q.slice().reverse().forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fill('evenodd');
        ctx.strokeStyle = '#ff6b00';
        ctx.lineWidth = 2.5;
        path();
        ctx.stroke();
        ctx.fillStyle = '#ff6b00';
        for (const [hx, hy] of q) { ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill(); }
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
          ctx.font = `700 11px ${this._font || 'sans-serif'}`;
          ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = S.halo; ctx.strokeText(f.name, sx, sy + 19); ctx.fillStyle = S.text; ctx.fillText(f.name, sx, sy + 19);
        }
      }
      // search results: numbered pins (the highlighted one last, so it is on top)
      if (o.results && o.results.items.length) {
        const items = o.results.items, act = o.results.active;
        const font = this._font || 'sans-serif';
        for (let i = items.length - 1; i >= -1; i--) {
          const k = i < 0 ? act : i;
          if (k < 0 || k >= items.length || (i >= 0 && k === act)) continue;
          const [sx, sy] = this.screenOf(items[k].lon, items[k].lat);
          if (sx < -40 || sx > this.w + 40 || sy < -10 || sy > this.h + 60) continue;
          numberedPin(ctx, sx, sy, k + 1, k === act, font);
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
      // you are here, and which way you face (a beam like a torch)
      if (o.location) {
        const l = o.location;
        const [sx, sy] = this.screenOf(l.lon, l.lat);
        const mpp = (40075016.7 * Math.cos((l.lat * Math.PI) / 180)) / this.worldSize;
        const r = l.accuracy ? l.accuracy / mpp : 0;
        if (r > 8) { ctx.fillStyle = 'rgba(47,126,216,0.15)'; ctx.strokeStyle = 'rgba(47,126,216,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
        if (Number.isFinite(l.heading)) {
          const ang = ((l.heading - this.bearing) * Math.PI) / 180;
          ctx.save(); ctx.translate(sx, sy); ctx.rotate(ang);
          const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 46);
          g.addColorStop(0, 'rgba(47,126,216,0.55)'); g.addColorStop(1, 'rgba(47,126,216,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 46, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#2f7ed8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(6.5, -8); ctx.lineTo(-6.5, -8); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = '#2f7ed8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(sx, sy, 7.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // ---------------------------------------------------------------- hit testing
    /** Index of the search-result pin at a screen point (the one drawn on top), or -1. */
    resultAt(sx, sy) {
      const o = this.overlays.results;
      if (!o || !o.items.length) return -1;
      const order = [o.active, ...o.items.keys()].filter((k, j) => k >= 0 && k < o.items.length && (j === 0 || k !== o.active));
      for (const k of order) {
        const s = k === o.active ? PIN_ACTIVE : 1;
        const [px, py] = this.screenOf(o.items[k].lon, o.items[k].lat);
        if (Math.hypot(sx - px, sy - (py - 20 * s)) <= 17 * s || (Math.abs(sx - px) <= 8 * s && sy <= py + 2 && sy >= py - 32 * s)) return k;
      }
      return -1;
    }
    hitTest(sx, sy) {
      const z = this.view.z, ws = this.worldSize, a = ws / Q;
      const [wx, wy] = this.toWorld(sx, sy);
      let best = null;
      const consider = (f, t, score) => { if (!best || score < best.score) best = { f, t, score }; };
      for (const t of this.tilesForDraw()) {
        const lx = wx * Q - t.ox, ly = wy * Q - t.oy;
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
        const corners = { nw: this.screenOf(b[0], b[3]), ne: this.screenOf(b[2], b[3]), se: this.screenOf(b[2], b[1]), sw: this.screenOf(b[0], b[1]) };
        for (const [k, [hx, hy]] of Object.entries(corners)) if (Math.hypot(p[0] - hx, p[1] - hy) < 24) return k;
        if (inQuad(p, [corners.nw, corners.ne, corners.se, corners.sw])) return 'move';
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
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]), z: this.view.z, b: this.bearing, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], turning: false };
          clearTimeout(lpTimer);
        }
      });
      c.addEventListener('pointermove', (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        const p = pos(e);
        this.pointers.set(e.pointerId, p);
        if (this.pointers.size === 2 && pinch) {
          const [a, b] = [...this.pointers.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          // move with the fingers, zoom with their distance, turn with their angle (after 12°)
          const [wx, wy] = this.toWorld(pinch.mid[0], pinch.mid[1]);
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          let turn = (((ang - pinch.ang) / D2R) + 540) % 360 - 180;
          if (!pinch.turning && Math.abs(turn) > 12) { pinch.turning = true; pinch.ang = ang; pinch.b = this.bearing; turn = 0; }
          this.view.z = Math.max(1.5, Math.min(20, pinch.z + Math.log2(d / pinch.d)));
          if (pinch.turning) { this.view.b = (((pinch.b - turn) % 360) + 360) % 360; this.opts.onRotate(true, this.view.b); }
          this._pin(wx, wy, mid[0], mid[1]);
          pinch.mid = mid;
          this._moved();
          this.redraw();
          this.opts.onMove(this.getView(), true);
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
          const ws = this.worldSize, [cs, sn] = this._cs();
          this.view.x -= (dx * cs - dy * sn) / ws;
          this.view.y -= (dx * sn + dy * cs) / ws;
          this.view.x = ((this.view.x % 1) + 1) % 1;
          this.view.y = Math.max(0, Math.min(1, this.view.y));
          this._moved();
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
        if (!this.pointers.size) this.redraw(); // labels upright again after a turn
        if (!moved && e.type === 'pointerup' && Date.now() - downAt < 500) {
          const now = Date.now();
          if (now - lastTap < 300) { this.zoomBy(2, p[0], p[1]); lastTap = 0; return; }
          lastTap = now;
          const tapP = p;
          setTimeout(() => {
            if (lastTap !== now) return; // became a double tap
            const [lon, lat] = this.lonLatAt(tapP[0], tapP[1]);
            const result = this.resultAt(tapP[0], tapP[1]);
            if (result >= 0) { this.opts.onTap({ hit: null, result, lon, lat, sx: tapP[0], sy: tapP[1] }); return; }
            const hit = this.hitTest(tapP[0], tapP[1]);
            this.opts.onTap({ hit, lon, lat, sx: tapP[0], sy: tapP[1] });
          }, 260);
        }
        dragSel = null;
      };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
      c.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = pos(e);
        // Shift + wheel turns the map (desktops)
        if (e.shiftKey) this.rotateBy((e.deltaY || e.deltaX) * 0.15, p[0], p[1], true);
        else this.zoomBy(Math.pow(2, -e.deltaY * 0.0025), p[0], p[1]);
      }, { passive: false });
    }
  }

  const PIN_ACTIVE = 1.3;
/** A map pin with a number in its head (search results); the highlighted one is larger and brighter. */
function numberedPin(ctx, sx, sy, n, active, font) {
  const k = active ? PIN_ACTIVE : 1;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.scale(k, k);
  if (active) { ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 2; }
  ctx.fillStyle = active ? '#ff2100' : '#9a0202';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2 / k;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-13, -14, -12, -32, 0, -32);
  ctx.bezierCurveTo(12, -32, 13, -14, 0, 0);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = `800 ${n > 99 ? 8.5 : n > 9 ? 10 : 11.5}px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 0, -20);
  ctx.restore();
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
