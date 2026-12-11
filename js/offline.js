// BleedingMaps — country and region maps for offline use (Mapsforge files). GPL-2.0-only.
//
// The catalog (data/catalog.json, made from download.mapsforge.org) lists every map with its
// size, date and area; big maps are also offered in parts: bands of tile rows of about
// 100–250 MB, planned so that cities are not cut in two. A whole map is one file; a part is
// the file's header plus, for each zoom interval, the slice of the tile index and the slice
// of tile data for its rows (byte ranges of the same file on the server), read back with
// their original offsets by BM.MF.MapFile.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const G = BM.geo, Q = G.Q, MF = BM.MF;
  const O = (BM.offline = {});
  const S = () => BloodFlow.storage;
  const MARGIN = 0.05; // degrees of latitude a part reaches into its neighbours
  const RAD = Math.PI / 180;

  let catalog = null;
  let maps = [];            // [{ id, path, part, name, bbox, size, date, state, file | ranges, rows, error }]
  const open = new Map();   // id -> { m, mf, bbox }
  const listeners = new Set();
  O.onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const changed = () => { for (const fn of listeners) try { fn(); } catch (e) { console.error(e); } };
  const save = () => S().set('mfmaps', maps.map((m) => { const c = { ...m }; delete c.progress; return c; }));

  // ------------------------------------------------------------------ names
  const SPECIAL = {
    us: 'United States', 'us-midwest': 'US Midwest', 'us-northeast': 'US Northeast', 'us-pacific': 'US Pacific', 'us-south': 'US South', 'us-west': 'US West',
    'great-britain': 'Great Britain', 'united-kingdom': 'United Kingdom', 'czech-republic': 'Czech Republic', 'bosnia-herzegovina': 'Bosnia and Herzegovina',
    'ile-de-france': 'Île-de-France', 'baden-wuerttemberg': 'Baden-Württemberg', 'thueringen': 'Thüringen', 'nordrhein-westfalen': 'Nordrhein-Westfalen',
    'rheinland-pfalz': 'Rheinland-Pfalz', 'mecklenburg-vorpommern': 'Mecklenburg-Vorpommern', 'sachsen-anhalt': 'Sachsen-Anhalt', 'schleswig-holstein': 'Schleswig-Holstein',
    'provence-alpes-cote-d-azur': "Provence-Alpes-Côte d'Azur", 'auvergne-rhone-alpes': 'Auvergne-Rhône-Alpes', 'bourgogne-franche-comte': 'Bourgogne-Franche-Comté',
    'australia-oceania': 'Australia and Oceania', 'central-america': 'Central America', 'north-america': 'North America', 'south-america': 'South America',
    'dr-congo': 'DR Congo', 'congo-brazzaville': 'Congo (Brazzaville)', 'guinea-bissau': 'Guinea-Bissau', 'saint-helena-ascension-and-tristan-da-cunha': 'Saint Helena, Ascension and Tristan da Cunha',
  };
  const pretty = (seg) => SPECIAL[seg] || seg.split('-').map((w) => (w === 'fed' ? 'Federal' : w === 'and' || w === 'of' || w === 'de' ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ').replace(/ District (\d)$/, ' District, part $1');
  O.nameOf = (path) => pretty(path.split('/').pop());
  O.folderOf = (path) => path.split('/').slice(0, -1).map(pretty).join(' › ');

  let world = null; // the decoded world map of the renderer (countries and big cities)
  /** The biggest city of the world map inside a part (and inside the country when known). */
  function bigPlace(path, s, n) {
    if (!world) return '';
    const e = catalog.maps[path];
    const segs = path.split('/');
    const norm = (x) => x.toLowerCase().replace(/[^a-z]/g, '');
    const country = world.countries.find((c) => segs.slice(1).some((sg) => norm(c.name) === norm(pretty(sg)) || norm(c.name) === norm(sg)));
    let best = null;
    for (const p of world.places) {
      if (p.lat < s || p.lat > n || p.lon < e.bbox[0] || p.lon > e.bbox[2]) continue;
      if (country && !BM.pointInRings(country.rings, p.x, p.y)) continue;
      if (!best || p.pop > best.pop) best = p;
    }
    return best ? best.name : '';
  }
  const SIDES = { 2: ['North', 'South'], 3: ['North', 'Middle', 'South'], 4: ['North', 'North middle', 'South middle', 'South'], 5: ['North', 'North middle', 'Middle', 'South middle', 'South'] };
  O.partName = (path, i) => {
    const parts = catalog.maps[path].parts;
    const side = (SIDES[parts.length] || [])[i] || `Part ${i + 1} of ${parts.length}`;
    const city = bigPlace(path, parts[i][0], parts[i][1]);
    return `${O.nameOf(path)}: ${side}${city ? ` (${city})` : ''}`;
  };

  // ------------------------------------------------------------------ catalog
  O.catalog = () => catalog;
  /** Groups for browsing: [{ name, items: [{ path, name, size, parts?, children? }] }] */
  O.tree = () => {
    const groups = new Map();
    const paths = Object.keys(catalog.maps).sort();
    for (const p of paths) {
      const segs = p.split('/');
      const top = segs[0];
      if (!groups.has(top)) groups.set(top, { name: pretty(top), items: [] });
      const g = groups.get(top);
      if (segs.length === 2) g.items.push({ path: p, name: pretty(segs[1]), ...catalog.maps[p], children: [] });
    }
    // regions of a country (germany/bayern ...) go under the country, or a folder entry
    for (const p of paths) {
      const segs = p.split('/');
      if (segs.length < 3) continue;
      const g = groups.get(segs[0]);
      const parentPath = segs.slice(0, 2).join('/');
      let parent = g.items.find((x) => x.path === parentPath);
      if (!parent) { parent = { path: parentPath, name: pretty(segs[1]), folder: true, children: [] }; g.items.push(parent); }
      parent.children.push({ path: p, name: pretty(segs[segs.length - 1]), ...catalog.maps[p] });
    }
    for (const g of groups.values()) g.items.sort((a, b) => a.name.localeCompare(b.name));
    return [...groups.values()];
  };
  /** Maps whose area covers a point, smallest first: [{ path, part (index or null), size, name }] */
  O.covering = (lon, lat) => {
    const out = [];
    for (const [p, e] of Object.entries(catalog.maps)) {
      if (!G.bboxContains(e.bbox, lon, lat)) continue;
      out.push({ path: p, part: null, size: e.size, name: O.nameOf(p) });
      (e.parts || []).forEach((pt, i) => { if (lat >= pt[0] && lat <= pt[1]) out.push({ path: p, part: i, size: pt[2], name: O.partName(p, i) }); });
    }
    return out.sort((a, b) => a.size - b.size);
  };

  // ------------------------------------------------------------------ reading local files
  async function fetchRange(url, off, len) {
    const out = new Uint8Array(len);
    let got = 0;
    while (got < len) {
      const r = await fetch(url, { headers: { Range: `bytes=${off + got}-${off + len - 1}` } });
      if (r.status !== 206) throw new Error(r.status === 200 ? 'Byte ranges are not supported' : `Cannot read the map (${r.status})`);
      const b = new Uint8Array(await r.arrayBuffer());
      if (!b.length) break;
      out.set(b.subarray(0, len - got), got);
      got += b.length;
    }
    return got === len ? out : out.subarray(0, got);
  }
  const fileName = (m, f) => `maps/${m.id.replace(/[^\w.-]+/g, '_')}/${f}`;
  function readerFor(m) {
    if (m.file) {
      const url = BloodFlow.files.url(fileName(m, m.file));
      return (off, len) => fetchRange(url, off, len);
    }
    const ranges = m.ranges.map((r) => ({ ...r, url: BloodFlow.files.url(fileName(m, r.file)) }));
    return async (off, len) => {
      const r = ranges.find((x) => off >= x.off && off < x.off + x.len);
      if (!r) throw new Error('Not in this part of the map');
      return fetchRange(r.url, off - r.off, Math.min(len, r.off + r.len - off));
    };
  }
  async function openMap(m) {
    if (open.has(m.id)) return open.get(m.id);
    const mf = new MF.MapFile(readerFor(m), { rows: m.rows || null, lang: (navigator.language || '').slice(0, 2).toLowerCase() });
    await mf.open();
    const o = { m, mf, bbox: m.bbox };
    open.set(m.id, o);
    return o;
  }

  O.init = async (decodedWorld) => {
    world = decodedWorld;
    catalog = await fetch('data/catalog.json').then((r) => r.json());
    maps = await S().get('mfmaps', []);
    for (const m of maps) {
      if (m.state === 'downloading') m.state = 'paused';
      if (m.state === 'done') await openMap(m).catch((e) => { m.state = 'error'; m.error = e.message || String(e); });
    }
    changed();
  };
  O.list = () => maps;
  O.has = () => maps.some((m) => m.state === 'done');
  O.bytes = () => maps.reduce((s, m) => s + (m.state === 'done' ? m.size || 0 : 0), 0);

  // ------------------------------------------------------------------ drawing
  const MAX_BLOCKS = 320;
  /**
   * Blocks to draw for a view: [{ key, bbox, region, mf }] (keys shared by a whole map and its
   * parts, so a block is drawn once).
   */
  O.blocksFor = (bbox, z) => {
    const out = [], seen = new Set();
    for (const o of open.values()) {
      if (!G.bboxIntersects(o.bbox, bbox)) continue;
      const { s, qz } = MF.subFor(o.mf.h, z);
      const b = o.mf.blockRange(s, bbox);
      for (let row = b.r0; row <= b.r1; row++) {
        if (!o.mf.hasRow(s, row)) continue;
        for (let col = b.c0; col <= b.c1; col++) {
          const key = `mf:${o.m.path}:${s.base}:${s.left + col}:${s.top + row}:${qz}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ key, region: o.m.id, bbox: o.mf.blockBBox(s, col, row), mf: { o, s, col, row, qz } });
          if (out.length > MAX_BLOCKS) return { list: [], tooMany: true };
        }
      }
    }
    return { list: out, tooMany: false };
  };

  // Blocks asked for in the same moment are read together, row by row (one read per row).
  let pending = new Map(); // `${id}:${si}:${row}` -> { o, s, row, cols: Map(col -> [{ e, resolve, reject }]) }
  let flushT = 0;
  O.load = (e) => new Promise((resolve, reject) => {
    const { o, s, col, row } = e.mf;
    const k = `${o.m.id}:${s.i}:${row}`;
    let p = pending.get(k);
    if (!p) { p = { o, s, row, cols: new Map() }; pending.set(k, p); }
    if (!p.cols.has(col)) p.cols.set(col, []);
    p.cols.get(col).push({ e, resolve, reject });
    if (!flushT) flushT = setTimeout(flush, 0);
  });
  function flush() {
    flushT = 0;
    const jobs = [...pending.values()];
    pending = new Map();
    for (const p of jobs) {
      const cols = [...p.cols.keys()].sort((a, b) => a - b);
      p.o.mf.rowBlocks(p.s, p.row, cols[0], cols[cols.length - 1]).then((blocks) => {
        for (const b of blocks) {
          const waiting = p.cols.get(b.col);
          if (!waiting) continue;
          for (const w of waiting) {
            try { w.resolve(toTile(p.o, p.s, b, w.e)); } catch (err) { w.reject(err); }
          }
        }
      }, (err) => { for (const ws of p.cols.values()) for (const w of ws) w.reject(err); });
    }
  }

  const isArea = (t) => {
    if (t.area === 'yes') return true;
    if (t.area === 'no') return false;
    return !(t.highway || t.barrier || t.waterway || t.railway || t.power === 'line' || t.natural === 'coastline' || t.natural === 'tree_row' || t.natural === 'cliff' || t.natural === 'ridge' || t.man_made === 'pipeline' || t.route || t.boundary);
  };
  /** A block in the renderer's tile format: { key, bbox, ox, oy, f: [[id, class, g, rings, tags]] } */
  function toTile(o, s, b, e) {
    const bbox = e.bbox;
    const ox = Math.round(G.lon2x(bbox[0]) * Q), oy = Math.round(G.lat2y(bbox[3]) * Q);
    const f = [];
    const enc = (a) => { // [lat, lon, ...] degrees -> delta integers around (ox, oy)
      const r = new Array(a.length);
      let px = ox, py = oy;
      for (let i = 0; i < a.length; i += 2) {
        const x = Math.round(G.lon2x(a[i + 1]) * Q), y = Math.round(G.lat2y(a[i]) * Q);
        r[i] = x - px; r[i + 1] = y - py; px = x; py = y;
      }
      return r;
    };
    const tag = `x${s.base}.${s.left + b.col}.${s.top + b.row}.`;
    if (b.water && !b.bytes) {
      // a tile of open sea
      f.push([tag + 'sea', BM.classId('sea'), 2, [enc([bbox[3], bbox[0], bbox[3], bbox[2], bbox[1], bbox[2], bbox[1], bbox[0], bbox[3], bbox[0]])], { natural: 'sea' }]);
    }
    if (b.bytes) {
      const d = o.mf.decode(s, b.col, b.row, b.bytes, e.mf.qz);
      d.pois.forEach((p, i) => {
        f.push([tag + 'p' + i, BM.classify(p.tags, 'point'), 0, [enc([p.lat, p.lon])], p.tags]);
      });
      d.ways.forEach((w, i) => {
        const t = w.tags;
        const ring0 = w.blocks[0];
        const closed = ring0.length >= 8 && ring0[0] === ring0[ring0.length - 2] && ring0[1] === ring0[ring0.length - 1];
        const g = t.natural === 'sea' || t.natural === 'nosea' ? 2 : closed && isArea(t) ? 2 : w.blocks.length > 1 && isArea(t) ? 2 : 1;
        const cls = t.natural === 'sea' ? BM.classId('sea') : t.natural === 'nosea' ? BM.classId('nosea') : BM.classify(t, g === 2 ? 'area' : 'line');
        f.push([tag + 'w' + i, cls, g, w.blocks.map(enc), t]);
      });
    }
    return { v: 1, mf: true, key: e.key, bbox, ox, oy, f, refs: [], ts: new Date(o.mf.h.date).toISOString() };
  }
  O.toTile = toTile;

  // ------------------------------------------------------------------ search
  /** Names near a point from the detailed blocks: [[name, class, lon, lat, id]] */
  O.namesNear = async (lon, lat, km = 3) => {
    const out = [];
    const dLat = km / 111.32, dLon = km / (111.32 * Math.cos(lat * RAD));
    const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
    for (const o of open.values()) {
      if (!G.bboxIntersects(o.bbox, bbox)) continue;
      const s = o.mf.h.subs[o.mf.h.subs.length - 1];
      const b = o.mf.blockRange(s, bbox);
      for (let row = b.r0; row <= b.r1; row++) {
        for (const bl of await o.mf.rowBlocks(s, row, b.c0, b.c1)) {
          if (!bl.bytes) continue;
          const d = o.mf.decode(s, bl.col, bl.row, bl.bytes, s.max);
          const id = `x${s.base}.${s.left + bl.col}.${s.top + bl.row}.`;
          d.pois.forEach((p, i) => { if (p.tags.name) out.push([p.tags.name, BM.classify(p.tags, 'point'), p.lon, p.lat, id + 'p' + i]); });
          d.ways.forEach((w, i) => {
            if (!w.tags.name) return;
            const a = w.blocks[0], k = Math.floor(a.length / 4) * 2;
            const at = w.label || [a[k], a[k + 1]];
            out.push([w.tags.name, BM.classify(w.tags, w.blocks.length > 1 || isArea(w.tags) ? 'area' : 'line'), at[1], at[0], id + 'w' + i]);
          });
          if (bl.bytes && d.ways.length) {
            for (const w of d.ways) if (w.tags['addr:housenumber'] && !w.tags.name) { const a = w.blocks[0]; out.push([w.tags['addr:housenumber'], BM.classId('address'), a[1], a[0], id + 'h']); }
          }
        }
      }
    }
    return out;
  };
  /**
   * A house number on a street, around a point: [{ number, lon, lat, d }] (d: metres from the
   * street), nearest first. Map files keep the number of a building or entrance but not its
   * street, so the street is found by its name and the number is the one beside it.
   */
  O.addresses = async (street, number, lon, lat, km = 1.5) => {
    const canon = (x) => String(x).toLowerCase().replace(/\s+/g, '');
    const want = canon(number), wantN = parseInt(want, 10);
    // "12", "12a", "10-14" (a range holds 12), "12;14"
    const has = (hn) => {
      if (!hn) return null;
      for (const part of String(hn).split(/[;,]/)) {
        const c = canon(part);
        if (c === want) return part.trim();
        const r = /^(\d+)-(\d+)$/.exec(c);
        if (r && String(wantN) === want && wantN >= +r[1] && wantN <= +r[2] && (wantN - r[1]) % 2 === 0) return part.trim();
      }
      return null;
    };
    const name = String(street).toLowerCase();
    const dLat = km / 111.32, dLon = km / (111.32 * Math.cos(lat * RAD));
    const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
    const segs = [], others = [], cands = [];
    for (const o of open.values()) {
      if (!G.bboxIntersects(o.bbox, bbox)) continue;
      const s = o.mf.h.subs[o.mf.h.subs.length - 1];
      const b = o.mf.blockRange(s, bbox);
      for (let row = b.r0; row <= b.r1; row++) {
        for (const bl of await o.mf.rowBlocks(s, row, b.c0, b.c1)) {
          if (!bl.bytes) continue;
          const d = o.mf.decode(s, bl.col, bl.row, bl.bytes, s.max);
          for (const p of d.pois) { const n = has(p.tags['addr:housenumber']); if (n) cands.push({ number: n, lon: p.lon, lat: p.lat }); }
          for (const w of d.ways) {
            if (w.tags.highway && w.tags.name) { for (const a of w.blocks) (w.tags.name.toLowerCase() === name ? segs : others).push(a); continue; }
            const n = has(w.tags['addr:housenumber']);
            if (!n) continue;
            if (w.label) { cands.push({ number: n, lon: w.label[1], lat: w.label[0] }); continue; }
            const a = w.blocks[0];
            let sx = 0, sy = 0, c = 0;
            for (let i = 0; i + 1 < a.length; i += 2) { sy += a[i]; sx += a[i + 1]; c++; }
            if (c) cands.push({ number: n, lon: sx / c, lat: sy / c });
          }
        }
      }
    }
    if (!segs.length || !cands.length) return [];
    // metres from a point to the street (flat around here)
    const kx = 111320 * Math.cos(lat * RAD), ky = 110540;
    const toStreet = (px, py, list) => {
      let best = Infinity;
      for (const a of list) {
        for (let i = 0; i + 3 < a.length; i += 2) {
          const ax = a[i + 1] * kx, ay = a[i] * ky, bx = a[i + 3] * kx, by = a[i + 2] * ky;
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
          const ex = ax + t * dx - px, ey = ay + t * dy - py, e = ex * ex + ey * ey;
          if (e < best) best = e;
        }
      }
      return Math.sqrt(best);
    };
    const out = [];
    for (const c of cands) {
      const px = c.lon * kx, py = c.lat * ky, d = toStreet(px, py, segs);
      // the house belongs to the nearest named street (a corner house numbered on the other one is not this address)
      if (d > 80 || toStreet(px, py, others) + 3 < d) continue;
      if (!out.some((o) => Math.abs(o.lat - c.lat) < 2e-4 && Math.abs(o.lon - c.lon) < 3e-4)) out.push({ ...c, d });
    }
    return out.sort((a, b) => a.d - b.d);
  };
  /**
   * Places of a whole map (cities to villages and suburbs) from its middle zoom levels, made
   * once and kept: [[name, class, lon, lat, id]].
   */
  O.places = async (m, progress) => {
    const file = fileName(m, 'places.json');
    try { return await BloodFlow.files.read(file, 'json'); } catch { /* make it */ }
    const o = await openMap(m);
    const subs = o.mf.h.subs;
    const s = subs.length > 1 ? subs[subs.length - 2] : subs[0];
    const out = [];
    for (let row = 0; row < s.h; row++) {
      if (!o.mf.hasRow(s, row)) continue;
      for (const bl of await o.mf.rowBlocks(s, row, 0, s.w - 1)) {
        if (!bl.bytes) continue;
        const d = o.mf.decode(s, bl.col, bl.row, bl.bytes, s.max, { ways: () => false });
        for (const p of d.pois) if (p.tags.name && (p.tags.place || p.tags.railway === 'station' || p.tags.aeroway === 'aerodrome')) out.push([p.tags.name, BM.classify(p.tags, 'point'), +p.lon.toFixed(5), +p.lat.toFixed(5), `p${s.base}.${bl.col}.${bl.row}.${out.length}`]);
      }
      if (progress && row % 8 === 0) progress(row / s.h);
    }
    await BloodFlow.files.write(file, JSON.stringify(out)).catch(() => {});
    return out;
  };

  /**
   * Every name of a map (streets, places, shops, stops …) for search anywhere in it, made once
   * in the background after the download and kept: [[name, class, lon, lat, id]]. One entry
   * per name and kind in each square of about 2 km, so a long street is found once per town.
   */
  const indexJobs = new Map();
  O.indexed = (m) => !!m.indexed;
  O.index = (m, progress) => {
    if (indexJobs.has(m.id)) return indexJobs.get(m.id);
    const job = (async () => {
      const file = fileName(m, 'names.json');
      if (m.indexed) { try { return await BloodFlow.files.read(file, 'json'); } catch { m.indexed = false; } }
      const o = await openMap(m);
      const s = o.mf.h.subs[o.mf.h.subs.length - 1];
      const seen = new Set(), out = [];
      const add = (name, cls, lon, lat, id) => {
        const k = name + '|' + cls + '|' + Math.round(lat * 50) + '|' + Math.round(lon * 25);
        if (seen.has(k)) return;
        seen.add(k);
        out.push([name, cls, +lon.toFixed(5), +lat.toFixed(5), id]);
      };
      let rows = 0, total = 0;
      for (let row = 0; row < s.h; row++) if (o.mf.hasRow(s, row)) total++;
      for (let row = 0; row < s.h; row++) {
        if (!o.mf.hasRow(s, row)) continue;
        for (const bl of await o.mf.rowBlocks(s, row, 0, s.w - 1)) {
          if (!bl.bytes) continue;
          const d = o.mf.decode(s, bl.col, bl.row, bl.bytes, s.max);
          const id = `x${s.base}.${s.left + bl.col}.${s.top + bl.row}.`;
          d.pois.forEach((p, i) => { if (p.tags.name) add(p.tags.name, BM.classify(p.tags, 'point'), p.lon, p.lat, id + 'p' + i); });
          d.ways.forEach((w, i) => {
            if (!w.tags.name) return;
            const a = w.blocks[0], k = Math.floor(a.length / 4) * 2;
            const at = w.label || [a[k], a[k + 1]];
            add(w.tags.name, BM.classify(w.tags, w.blocks.length > 1 || isArea(w.tags) ? 'area' : 'line'), at[1], at[0], id + 'w' + i);
          });
        }
        rows++;
        if (progress && rows % 4 === 0) progress(rows / total);
        if (rows % 2 === 0) await new Promise((r) => setTimeout(r, 0)); // keep the map responsive
      }
      await BloodFlow.files.write(file, JSON.stringify(out));
      m.indexed = true;
      await save();
      return out;
    })();
    indexJobs.set(m.id, job);
    job.catch(() => {}).then(() => indexJobs.delete(m.id));
    return job;
  };

  // ------------------------------------------------------------------ routing data
  const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;
  /**
   * Road network for directions between points: detailed blocks around the start and the
   * end, and the main roads between them. Returns tiles for BM.buildGraph, or null when no
   * downloaded map covers the points.
   */
  O.routeTiles = async (pts, mode, progress) => {
    const top = (o) => o.mf.h.subs[o.mf.h.subs.length - 1];
    const holds = (o, p) => G.bboxContains(o.bbox, p.lon, p.lat) && o.mf.hasRow(top(o), o.mf.blockRange(top(o), [p.lon, p.lat, p.lon, p.lat]).r0);
    const covering = [...open.values()].filter((o) => pts.every((p) => holds(o, p)));
    if (!covering.length) return null;
    const tiles = [], seen = new Set();
    const span = G.distance(pts[0].lat, pts[0].lon, pts[1].lat, pts[1].lon) / 1000;
    const pad = Math.max(2, Math.min(25, span * 0.15));
    const box = (p, km) => { const dLat = km / 111.32, dLon = km / (111.32 * Math.cos(p.lat * RAD)); return [p.lon - dLon, p.lat - dLat, p.lon + dLon, p.lat + dLat]; };
    const all = [Math.min(pts[0].lon, pts[1].lon), Math.min(pts[0].lat, pts[1].lat), Math.max(pts[0].lon, pts[1].lon), Math.max(pts[0].lat, pts[1].lat)];
    const mid = { lat: (all[1] + all[3]) / 2, lon: (all[0] + all[2]) / 2 };
    const padded = [all[0] - pad / (111.32 * Math.cos(mid.lat * RAD)), all[1] - pad / 111.32, all[2] + pad / (111.32 * Math.cos(mid.lat * RAD)), all[3] + pad / 111.32];
    const near = [box(pts[0], Math.min(6, Math.max(2, span / 2))), box(pts[1], Math.min(6, Math.max(2, span / 2)))];
    const short = span < (mode === 'car' ? 40 : 25);
    let done = 0;
    for (const o of covering.slice(0, 1)) {
      const s = o.mf.h.subs[o.mf.h.subs.length - 1];
      const b = o.mf.blockRange(s, padded);
      // a band along the straight line between the points (not the whole rectangle)
      const [p0, p1] = pts[0].lat >= pts[1].lat ? pts : [pts[1], pts[0]];
      const band = (row) => {
        const bb = o.mf.blockBBox(s, 0, row);
        const lat = (bb[1] + bb[3]) / 2;
        const t = p0.lat === p1.lat ? 0.5 : Math.max(0, Math.min(1, (p0.lat - lat) / (p0.lat - p1.lat)));
        const lon = p0.lon + (p1.lon - p0.lon) * t;
        const dLon = pad / (111.32 * Math.cos(lat * RAD));
        const lo = Math.min(lon - dLon, Math.min(p0.lon, p1.lon) - (span < 30 ? dLon : 0)), hi = Math.max(lon + dLon, Math.max(p0.lon, p1.lon) + (span < 30 ? dLon : 0));
        const r = o.mf.blockRange(s, [lo, lat, hi, lat]);
        return [Math.max(b.c0, r.c0), Math.min(b.c1, r.c1)];
      };
      let total = 0;
      for (let row = b.r0; row <= b.r1; row++) { const [c0, c1] = band(row); total += Math.max(0, c1 - c0 + 1); }
      if (total > 40000) throw new Error('That is too far for offline directions on this device. Choose points closer together.');
      for (let row = b.r0; row <= b.r1; row++) {
        if (!o.mf.hasRow(s, row)) continue;
        const [c0, c1] = band(row);
        if (c1 < c0) continue;
        for (const bl of await o.mf.rowBlocks(s, row, c0, c1)) {
          if (!bl.bytes) continue;
          const bb = o.mf.blockBBox(s, bl.col, bl.row);
          const detail = short || near.some((n) => G.bboxIntersects(n, bb));
          if (!detail && mode !== 'car') continue;
          const key = `${s.base}:${bl.col}:${bl.row}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const e = { key, bbox: bb, mf: { o, s, col: bl.col, row: bl.row, qz: s.max } };
          const d = o.mf.decode(s, bl.col, bl.row, bl.bytes, s.max, { noPois: true, ways: (t) => !!t.highway && (detail || MAJOR.test(t.highway)) });
          const t = toTileFromDecoded(o, s, bl, e, d);
          tiles.push(BM.decodeTile(t));
        }
        done++;
        if (progress && done % 10 === 0) progress(done / (b.r1 - b.r0 + 1));
        if (done % 20 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    return tiles;
  };
  function toTileFromDecoded(o, s, b, e, d) {
    const bbox = e.bbox;
    const ox = Math.round(G.lon2x(bbox[0]) * Q), oy = Math.round(G.lat2y(bbox[3]) * Q);
    const enc = (a) => { const r = new Array(a.length); let px = ox, py = oy; for (let i = 0; i < a.length; i += 2) { const x = Math.round(G.lon2x(a[i + 1]) * Q), y = Math.round(G.lat2y(a[i]) * Q); r[i] = x - px; r[i + 1] = y - py; px = x; py = y; } return r; };
    const tag = `x${s.base}.${s.left + b.col}.${s.top + b.row}.`;
    return { v: 1, mf: true, key: e.key, bbox, ox, oy, refs: [], f: d.ways.map((w, i) => [tag + 'w' + i, BM.classify(w.tags, 'line'), 1, w.blocks.map(enc), w.tags]) };
  }

  // ------------------------------------------------------------------ downloads
  let active = null; // { id, cancel }
  O.active = () => active;
  const sources = () => [catalog.base, catalog.mirror].filter(Boolean);

  async function download(name, url, opts) {
    const r = await BloodFlow.files.download(name, url, opts);
    if (r && r.status && r.status !== 200 && r.status !== 206) {
      await BloodFlow.files.remove(name).catch(() => {});
      throw new Error(`The map server answered ${r.status}`);
    }
    return r;
  }
  async function readBin(name) { return new Uint8Array(await BloodFlow.files.read(name, 'arrayBuffer')); }

  /** Download a whole map (part === null) or one of its parts. hooks: { progress(received, total, text) } */
  O.download = async (path, part, hooks = {}, opts = {}) => {
    if (active) throw new Error('Another map is downloading; it continues first');
    const e = catalog.maps[path];
    if (!e) throw new Error('This map is not in the list of maps');
    const id = opts.id || (part === null ? path : `${path}#${part + 1}`);
    let m = maps.find((x) => x.id === id);
    if (!m) {
      const p = part === null ? null : e.parts[part];
      m = { id, path, part, name: opts.name || (part === null ? O.nameOf(path) : O.partName(path, part)), bbox: p ? [e.bbox[0], Math.max(e.bbox[1], p[0] - MARGIN), e.bbox[2], Math.min(e.bbox[3], p[1] + MARGIN)] : e.bbox.slice(), size: p ? p[2] : e.size, state: 'paused', created: Date.now() };
      maps.push(m);
    }
    m.state = 'downloading';
    delete m.error;
    active = { id, cancelled: false };
    await save();
    changed();
    const off = BloodFlow.files.onProgress((p) => { if (active && active.current && p.name === active.current) { active.received = p.received; m.progress = (active.done + p.received) / (active.total || 1); hooks.progress && hooks.progress(m); changed(); } });
    try {
      let lastErr = null;
      for (const base of sources()) {
        try {
          if (part === null) await downloadWhole(m, base + path + '.map');
          else await downloadPart(m, base + path + '.map', e.parts[part]);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (active.cancelled) break;
        }
      }
      if (active.cancelled) throw new Error('cancelled');
      if (lastErr) throw lastErr;
      open.delete(m.id);
      await openMap(m);
      m.state = 'done';
      m.updated = Date.now();
      delete m.progress;
      await save();
      return m;
    } catch (err) {
      m.state = active && active.cancelled ? 'paused' : 'error';
      if (m.state === 'error') m.error = err.message || String(err);
      delete m.progress;
      await save();
      throw err;
    } finally {
      off();
      active = null;
      changed();
    }
  };
  O.cancel = async () => {
    if (!active) return;
    active.cancelled = true;
    if (active.current) await BloodFlow.files.cancelDownload?.(active.current).catch(() => {});
  };

  async function downloadWhole(m, url) {
    const name = fileName(m, 'map.map');
    active.total = catalog.maps[m.path].size;
    active.done = 0;
    active.current = name;
    await download(name, url, { resume: true });
    const head = await fetchRange(BloodFlow.files.url(name), 0, 64);
    const date = new DataView(head.buffer, head.byteOffset).getBigInt64(36);
    m.file = 'map.map';
    delete m.ranges; delete m.rows;
    m.date = Number(date);
    m.size = catalog.maps[m.path].size;
  }

  async function downloadPart(m, url, band) {
    const dir = (f) => fileName(m, f);
    active.done = 0;
    active.total = band[2];
    // header (and the date that ties every slice to one version of the file)
    active.current = dir('h.bin');
    await download(dir('h.bin'), url, { headers: { Range: 'bytes=0-65535' } });
    let hb = await readBin(dir('h.bin'));
    let h = MF.parseHeader(hb);
    if (h.need) { await download(dir('h.bin'), url, { headers: { Range: `bytes=0-${h.need - 1}` } }); hb = await readBin(dir('h.bin')); h = MF.parseHeader(hb); }
    const ranges = [{ off: 0, len: hb.length, file: 'h.bin' }];
    const rows = {};
    const plan = [];
    for (const s of h.subs) {
      const r0 = Math.max(0, MF.lat2tileY(Math.min(85, band[1] + MARGIN), s.base) - s.top);
      const r1 = Math.min(s.h - 1, MF.lat2tileY(Math.max(-85, band[0] - MARGIN), s.base) - s.top);
      if (r1 < r0) continue;
      rows[s.i] = [r0, r1];
      const last = r1 === s.h - 1;
      const n = (r1 - r0 + 1) * s.w + (last ? 0 : 1);
      plan.push({ s, r0, r1, last, ioff: s.index + r0 * s.w * 5, ilen: n * 5 });
    }
    // index slices first: they say how big the data slices are
    for (const p of plan) {
      if (active.cancelled) throw new Error('cancelled');
      const f = `i${p.s.i}.bin`;
      active.current = dir(f);
      await download(dir(f), url, { headers: { Range: `bytes=${p.ioff}-${p.ioff + p.ilen - 1}` } });
      const ib = await readBin(dir(f));
      if (ib.length !== p.ilen) throw new Error('The map server sent an incomplete index');
      const ptr = (i) => { const o = i * 5; return (ib[o] & 0x7f) * 4294967296 + ((ib[o + 1] << 24) >>> 0) + (ib[o + 2] << 16) + (ib[o + 3] << 8) + ib[o + 4]; };
      p.from = ptr(0);
      p.to = p.last ? p.s.size : ptr(p.ilen / 5 - 1);
      ranges.push({ off: p.ioff, len: p.ilen, file: f });
    }
    active.total = plan.reduce((sum, p) => sum + Math.max(0, p.to - p.from), 0) + hb.length;
    m.size = active.total + plan.reduce((sum, p) => sum + p.ilen, 0);
    for (const p of plan) {
      if (active.cancelled) throw new Error('cancelled');
      if (p.to <= p.from) continue;
      const f = `d${p.s.i}.bin`;
      const off = p.s.start + p.from, len = p.to - p.from;
      active.current = dir(f);
      await download(dir(f), url, { headers: { Range: `bytes=${off}-${off + len - 1}` }, resume: true });
      active.done += len;
      ranges.push({ off, len, file: f });
    }
    // the file must not have changed on the server meanwhile
    await download(dir('check.bin'), url, { headers: { Range: 'bytes=0-63' } });
    const cb = await readBin(dir('check.bin'));
    await BloodFlow.files.remove(dir('check.bin')).catch(() => {});
    if (cb.length < 44 || Number(new DataView(cb.buffer, cb.byteOffset).getBigInt64(36)) !== h.date) throw new Error('The map was updated on the server during the download; start it again');
    m.ranges = ranges;
    m.rows = rows;
    m.date = h.date;
    delete m.file;
  }

  /** Delete a downloaded map or part. */
  O.remove = async (m) => {
    if (active && active.id === m.id) await O.cancel();
    open.delete(m.id);
    maps = maps.filter((x) => x !== m);
    await BloodFlow.files.remove(`maps/${m.id.replace(/[^\w.-]+/g, '_')}`).catch(() => {});
    await save();
    changed();
  };

  /** Maps with a newer version on the server: [{ m, date }] */
  O.checkUpdates = async () => {
    const out = [];
    for (const m of maps.filter((x) => x.state === 'done')) {
      const name = `maps/check-${Date.now()}.bin`;
      try {
        await download(name, catalog.base + m.path + '.map', { headers: { Range: 'bytes=0-63' } });
        const b = await readBin(name);
        const date = Number(new DataView(b.buffer, b.byteOffset).getBigInt64(36));
        if (date > (m.date || 0) + 86400000) out.push({ m, date });
      } catch { /* offline */ }
      await BloodFlow.files.remove(name).catch(() => {});
    }
    return out;
  };
  /** Download the newest version of a map; the old one is used until the new one is ready. */
  O.update = async (m, hooks) => {
    const n = await O.download(m.path, m.part === undefined ? null : m.part, hooks, { id: `${m.path}${m.part === null || m.part === undefined ? '' : '#' + (m.part + 1)}@${Date.now().toString(36)}`, name: m.name });
    await O.remove(m);
    return n;
  };
})();
