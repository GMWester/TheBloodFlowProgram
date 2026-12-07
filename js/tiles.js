// BleedingMaps — downloading OpenStreetMap data from Overpass and storing it compactly. GPL-2.0-only.
//
// An area ("region") is cut into grid tiles. Each tile is one Overpass request, processed
// into a compact file tiles/<region>/<tile>.json:
//   { v, key, bbox, ts, ox, oy, f: [[id, class, g, rings, tags]], refs: [owner tiles] }
// g: 0 point, 1 line, 2 area. rings: delta-encoded integer Mercator coordinates relative
// to (ox, oy). ts: OSM data timestamp, used to check for map updates later.
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const G = BM.geo;

  BM.SERVERS = {
    main: 'https://overpass-api.de/api/interpreter',
    kumi: 'https://overpass.kumi.systems/api/interpreter',
    mailru: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  };
  BM.serverUrl = (settings) => (settings.server === 'custom' && /^https?:\/\//.test(settings.customServer || '') ? settings.customServer.trim() : BM.SERVERS[settings.server] || BM.SERVERS.main);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

  // ------------------------------------------------------------------ queries
  function buildQuery(bbox, cats) {
    const [w, s, e, n] = bbox;
    const sel = [], clip = [];
    for (const id of cats) {
      const c = BM.CATEGORIES.find((x) => x.id === id);
      if (c) (c.clip ? clip : sel).push(...c.q);
    }
    const b = `${s},${w},${n},${e}`;
    let q = `[out:json][timeout:180][bbox:${b}];\n`;
    if (sel.length) {
      q += `(\n${sel.map((x) => `  ${x};`).join('\n')}\n)->.d;\n`;
      // full geometry for ways and relations so roads stay connected across tiles
      q += `node.d;out;\nway.d;out geom;\nrel.d;out geom;\n`;
    }
    if (clip.length) {
      // huge relations such as country borders: only the part inside the tile
      q += `(\n${clip.map((x) => `  ${x};`).join('\n')}\n)->.c;\nrel.c;out geom(${b});\n`;
    }
    return q;
  }
  BM.buildQuery = buildQuery;

  // ------------------------------------------------------------------ processing
  const Q = G.Q;
  const toXY = (lon, lat) => [Math.round(G.lon2x(lon) * Q), Math.round(G.lat2y(lat) * Q)];

  function encodeRing(pts, ox, oy) {
    const out = new Array(pts.length * 2);
    let px = ox, py = oy;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      out[i * 2] = x - px;
      out[i * 2 + 1] = y - py;
      px = x; py = y;
    }
    return out;
  }

  /** Join open way segments of a multipolygon into closed rings. */
  function assembleRings(segments) {
    const rings = [];
    const segs = segments.filter((s) => s.length >= 2).map((s) => s.slice());
    const key = (p) => p[0] + ',' + p[1];
    while (segs.length) {
      let ring = segs.shift();
      let guard = 0;
      while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 10000) {
        const end = key(ring[ring.length - 1]);
        let found = -1, rev = false;
        for (let i = 0; i < segs.length; i++) {
          if (key(segs[i][0]) === end) { found = i; break; }
          if (key(segs[i][segs[i].length - 1]) === end) { found = i; rev = true; break; }
        }
        if (found < 0) break;
        const next = segs.splice(found, 1)[0];
        if (rev) next.reverse();
        ring = ring.concat(next.slice(1));
      }
      if (ring.length >= 3) rings.push(ring);
    }
    return rings;
  }

  function geomToXY(geometry) {
    // Overpass may return null for nodes outside a clipped bounding box: split there.
    const parts = [[]];
    for (const p of geometry || []) {
      if (!p || p.lat === undefined) { if (parts[parts.length - 1].length) parts.push([]); continue; }
      parts[parts.length - 1].push(toXY(p.lon, p.lat));
    }
    return parts.filter((p) => p.length);
  }

  function centerOf(rings) {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const r of rings) for (const [x, y] of r) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    return [(minx + maxx) / 2, (miny + maxy) / 2, minx, miny, maxx, maxy];
  }

  /**
   * Overpass JSON -> compact tile. `owners` maps big element ids to the tile that stores
   * them (shared across a region so forests and lakes are stored once).
   */
  function processTile(json, key, bbox, owners) {
    const [ox, oy] = toXY(bbox[0], bbox[3]);
    const [tx1, ty1] = toXY(bbox[2], bbox[1]);
    const tileArea = Math.max(1, (tx1 - ox) * (ty1 - oy));
    const f = [];
    const names = [];
    const refs = new Set();
    const seen = new Set();
    const push = (id, tags, g, rings) => {
      const cls = BM.classify(tags, g === 0 ? 'point' : g === 1 ? 'line' : 'area');
      const clsG = BM.CLASSES[cls].g;
      const gg = g === 0 ? 0 : clsG === 'area' ? 2 : 1;
      f.push([id, cls, gg, rings.map((r) => encodeRing(r, ox, oy)), tags]);
      const name = BM.nameOf(tags);
      if (name) {
        const c = centerOf(rings);
        names.push([name, cls, +G.x2lon(c[0] / Q).toFixed(6), +G.y2lat(c[1] / Q).toFixed(6), id]);
      }
    };
    for (const el of json.elements || []) {
      const tags = el.tags || {};
      if (el.type === 'node') {
        if (!el.tags || el.lat === undefined) continue;
        push('n' + el.id, tags, 0, [[toXY(el.lon, el.lat)]]);
        continue;
      }
      const id = (el.type === 'way' ? 'w' : 'r') + el.id;
      if (seen.has(id)) continue;
      seen.add(id);
      if (owners[id] && owners[id] !== key) { refs.add(owners[id]); continue; }
      let parts, g;
      if (el.type === 'way') {
        parts = geomToXY(el.geometry);
        const r = parts[0];
        const closed = parts.length === 1 && r.length >= 4 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1];
        g = closed ? 2 : 1;
      } else {
        const t = tags.type;
        const ways = (el.members || []).filter((m) => m.type === 'way' && m.geometry);
        if (t === 'multipolygon') {
          const outer = assembleRings(ways.filter((m) => m.role !== 'inner').flatMap((m) => geomToXY(m.geometry)));
          const inner = assembleRings(ways.filter((m) => m.role === 'inner').flatMap((m) => geomToXY(m.geometry)));
          parts = outer.concat(inner);
          g = 2;
        } else if (t === 'boundary' || t === 'waterway' || t === 'route' || t === 'multilinestring') {
          parts = ways.flatMap((m) => geomToXY(m.geometry));
          g = 1;
        } else {
          // other relations (sites, restrictions...): keep their tags at their centre so the data is searchable
          const pts = (el.members || []).filter((m) => m.type === 'node' && m.lat !== undefined).map((m) => toXY(m.lon, m.lat))
            .concat(ways.flatMap((m) => geomToXY(m.geometry)).flat());
          if (!pts.length || !Object.keys(tags).length) continue;
          const c = centerOf([pts]);
          parts = [[[Math.round(c[0]), Math.round(c[1])]]];
          g = 0;
        }
      }
      if (!parts || !parts.length || !parts[0].length) continue;
      if (g === 1 && parts.every((p) => p.length < 2)) continue;
      // big features are stored once per region
      const c = centerOf(parts);
      if ((c[4] - c[2]) * (c[5] - c[3]) > tileArea * 4) owners[id] = key;
      push(id, tags, g, parts);
    }
    const ts = json.osm3s && json.osm3s.timestamp_osm_base ? json.osm3s.timestamp_osm_base : new Date().toISOString();
    return { tile: { v: 1, key, bbox, ts, ox, oy, f, refs: [...refs] }, names };
  }
  BM.processTile = processTile;

  // ------------------------------------------------------------------ downloading
  /**
   * Download (or update) every unfinished tile of a region.
   * hooks: { onProgress(region, info), shouldStop() -> bool, save(region) }
   */
  BM.downloadRegion = async function (region, settings, hooks) {
    const server = BM.serverUrl(settings);
    const ownersFile = `regions/${region.id}/owners.json`;
    const namesFile = `regions/${region.id}/names.json`;
    let owners = {};
    let names = {};
    try { owners = await BloodFlow.files.read(ownersFile, 'json'); } catch { owners = {}; }
    try { names = await BloodFlow.files.read(namesFile, 'json'); } catch { names = {}; }
    let sinceSave = 0;
    const flush = async () => {
      await BloodFlow.files.write(ownersFile, JSON.stringify(owners));
      await BloodFlow.files.write(namesFile, JSON.stringify(names));
    };

    const queue = () => Object.values(region.tiles).filter((t) => !t.done);
    let failures = 0;
    while (queue().length) {
      if (hooks.shouldStop()) { await flush(); return 'stopped'; }
      const t = queue()[0];
      hooks.onProgress(region, { tile: t, stage: 'download' });
      const query = buildQuery(t.bbox, region.cats);
      let res;
      try {
        res = await BloodFlow.files.download('tmp/overpass.json', server, { method: 'POST', headers: FORM, body: 'data=' + encodeURIComponent(query) });
      } catch (e) {
        failures++;
        if (failures > 5) { region.error = `Cannot reach the map server: ${e.message}`; await flush(); return 'error'; }
        hooks.onProgress(region, { tile: t, stage: 'retry', wait: 10 * failures });
        await sleep(10000 * failures);
        continue;
      }
      if (res.status === 429 || res.status === 504 || res.status === 503) {
        // busy server: wait and try again (Overpass usage policy)
        failures++;
        const wait = Math.min(120, 15 * failures);
        hooks.onProgress(region, { tile: t, stage: 'busy', wait });
        await sleep(wait * 1000);
        if (failures > 8) { region.error = 'The map server is busy. Try again later or choose another server in settings.'; await flush(); return 'error'; }
        continue;
      }
      let json = null;
      if (res.status === 200) {
        try { json = await BloodFlow.files.read('tmp/overpass.json', 'json'); } catch { json = null; }
      }
      const tooBig = res.status === 200 && json && json.remark && /runtime error|out of memory|timed out/i.test(json.remark);
      if (res.status !== 200 || !json || tooBig) {
        if ((tooBig || res.status === 400 || !json) && (t.bbox[2] - t.bbox[0]) > 0.003) {
          // split the tile in four and try the smaller parts
          delete region.tiles[t.key];
          G.splitBox(t.bbox).forEach((b, i) => {
            const k = `${t.key}-${i}`;
            region.tiles[k] = { key: k, bbox: b, done: false, bytes: 0, ts: null };
          });
          hooks.save(region);
          continue;
        }
        region.error = `The map server answered ${res.status}. ${json && json.remark ? json.remark : ''}`.trim();
        await flush();
        return 'error';
      }
      failures = 0;
      hooks.onProgress(region, { tile: t, stage: 'process' });
      const { tile, names: tileNames } = processTile(json, t.key, t.bbox, owners);
      const text = JSON.stringify(tile);
      await BloodFlow.files.write(`tiles/${region.id}/${t.key}.json`, text);
      names[t.key] = tileNames;
      t.done = true;
      t.bytes = text.length;
      t.ts = tile.ts;
      t.count = tile.f.length;
      region.bytes = Object.values(region.tiles).reduce((s, x) => s + (x.bytes || 0), 0);
      region.updated = Date.now();
      hooks.save(region);
      if (++sinceSave >= 5) { sinceSave = 0; await flush(); }
      hooks.onProgress(region, { tile: t, stage: 'done' });
      await sleep(1000); // be gentle with the shared server
    }
    await BloodFlow.files.remove('tmp/overpass.json').catch(() => {});
    await flush();
    return 'done';
  };

  // ------------------------------------------------------------------ map updates
  /** Number of map elements changed in bbox since ISO time ts. */
  BM.countChanges = async function (settings, bbox, ts) {
    const [w, s, e, n] = bbox;
    const q = `[out:json][timeout:60][bbox:${s},${w},${n},${e}];nwr(newer:"${ts}");out count;`;
    const r = await BloodFlow.net.fetch(BM.serverUrl(settings), { method: 'POST', headers: FORM, body: 'data=' + encodeURIComponent(q) });
    if (r.status === 429 || r.status === 504) throw new Error('The map server is busy. Try again in a few minutes.');
    if (r.status !== 200) throw new Error(`The map server answered ${r.status}`);
    const j = r.json();
    const c = (j.elements || []).find((x) => x.type === 'count');
    return c ? parseInt(c.tags.total, 10) || 0 : 0;
  };

  /** Check a whole region (one request). Returns number of changed elements. */
  BM.checkRegion = async function (region, settings) {
    const tss = Object.values(region.tiles).map((t) => t.ts).filter(Boolean).sort();
    if (!tss.length) return 0;
    return BM.countChanges(settings, region.bbox, tss[0]);
  };

  /** Mark only the tiles that changed for download again. Returns tiles marked. */
  BM.markChangedTiles = async function (region, settings, onTile) {
    let marked = 0;
    for (const t of Object.values(region.tiles)) {
      if (!t.done || !t.ts) continue;
      onTile && onTile(t);
      const n = await BM.countChanges(settings, t.bbox, t.ts);
      if (n > 0) { t.done = false; marked++; }
      await sleep(600);
    }
    return marked;
  };
})();
