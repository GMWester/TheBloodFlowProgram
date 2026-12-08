// Builds BleedingMaps' data/catalog.json: every Mapsforge map with its size, date and area,
// and for big maps a split into parts (bands of tile rows) of about TARGET bytes, planned from
// the size of each row in the map's middle zoom interval. GPL-2.0-only.
// usage: python3 tools/crawl.py raw.json && node tools/catalog.cjs raw.json data/catalog.json
const fs = require('fs');
const MF = require('../js/mapsforge.js');
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const TARGET = 160e6, SPLIT_OVER = 260e6;
const base = raw.base;
const get = async (url, off, len) => {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${off}-${off + len - 1}`, 'User-Agent': 'BleedingMaps-catalog/1.1' } });
      if (r.status !== 206) throw new Error('status ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) { if (i === 4) throw e; await new Promise((r) => setTimeout(r, 2000 * (i + 1))); }
  }
};
async function plan(path, info) {
  const url = base + path;
  const m = new MF.MapFile((o, l) => get(url, o, l));
  const h = await m.open();
  const top = h.subs[h.subs.length - 1];
  // the interval below the top one: small index, same density pattern
  const mid = h.subs.length > 1 ? h.subs[h.subs.length - 2] : top;
  const idx = await get(url, mid.index, mid.blocks * 5);
  const ptr = (i) => { const o = i * 5; return (idx[o] & 0x7f) * 4294967296 + ((idx[o + 1] << 24) >>> 0) + (idx[o + 2] << 16) + (idx[o + 3] << 8) + idx[o + 4]; };
  const rowBytes = [];
  for (let r = 0; r < mid.h; r++) {
    const a = ptr(r * mid.w), b = r + 1 < mid.h ? ptr((r + 1) * mid.w) : mid.size;
    rowBytes.push(Math.max(0, b - a));
  }
  const total = rowBytes.reduce((s, v) => s + v, 0) || 1;
  const nParts = Math.max(2, Math.round(info.size / TARGET));
  const per = total / nParts;
  // cut at row edges of the middle interval, north to south, moving each cut to the
  // emptiest edge nearby so cities are not split between two parts
  const cuts = [0];
  let acc = 0;
  for (let r = 0; r < mid.h; r++) {
    acc += rowBytes[r];
    if (acc >= per * cuts.length && r < mid.h - 1 && cuts.length < nParts) cuts.push(r + 1);
  }
  const rowsPer = mid.h / nParts;
  const win = Math.max(1, Math.floor(rowsPer * 0.2));
  for (let i = 1; i < cuts.length; i++) {
    let best = cuts[i], bestV = Infinity;
    for (let c = cuts[i] - win; c <= cuts[i] + win; c++) {
      if (c <= cuts[i - 1] || c >= mid.h || (i + 1 < cuts.length && c >= cuts[i + 1])) continue;
      const v = rowBytes[c - 1] + rowBytes[c];
      if (v < bestV) { bestV = v; best = c; }
    }
    cuts[i] = best;
  }
  cuts.push(mid.h);
  const parts = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const r0 = cuts[i], r1 = cuts[i + 1] - 1;
    if (r1 < r0) continue;
    const share = rowBytes.slice(r0, r1 + 1).reduce((s, v) => s + v, 0) / total;
    const north = Math.min(h.bbox[3], MF.tileY2lat(mid.top + r0, mid.base));
    const south = Math.max(h.bbox[1], MF.tileY2lat(mid.top + r1 + 1, mid.base));
    parts.push([+south.toFixed(5), +north.toFixed(5), Math.round(info.size * share)]);
  }
  // merge slivers (under a quarter of the target) into their neighbour
  for (let i = parts.length - 1; i > 0; i--) if (parts[i][2] < TARGET / 4) { parts[i - 1][0] = parts[i][0]; parts[i - 1][2] += parts[i][2]; parts.splice(i, 1); }
  if (parts.length > 1 && parts[0][2] < TARGET / 4) { parts[1][1] = parts[0][1]; parts[1][2] += parts[0][2]; parts.shift(); }
  return { parts: parts.length > 1 ? parts : null, zooms: h.subs.map((s) => [s.min, s.max, s.base]) };
}
(async () => {
  const out = { base: raw.base, mirror: raw.mirror, made: raw.made, maps: {} };
  const entries = Object.entries(raw.maps).filter(([p]) => !p.startsWith('world/'));
  let done = 0;
  const work = entries.map(([p, v]) => async () => {
    const e = { size: v.size, date: v.date, bbox: v.bbox.map((x) => +x.toFixed(4)) };
    if (v.size > SPLIT_OVER) {
      try { const r = await plan(p, v); if (r.parts) e.parts = r.parts; } catch (err) { console.error('plan', p, err.message); }
    }
    out.maps[p.replace(/\.map$/, '')] = e;
    if (++done % 40 === 0) console.error(done, '/', entries.length);
  });
  const pool = 4;
  let i = 0;
  await Promise.all(Array.from({ length: pool }, async () => { while (i < work.length) await work[i++](); }));
  fs.writeFileSync(process.argv[3], JSON.stringify(out));
  const split = Object.values(out.maps).filter((m) => m.parts);
  console.error('maps', Object.keys(out.maps).length, 'split', split.length, 'bytes', fs.statSync(process.argv[3]).size);
})();
