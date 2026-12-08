// BleedingMaps — reader for Mapsforge binary map files (versions 3 to 5). GPL-2.0-only.
//
// Mapsforge maps (download.mapsforge.org, OpenStreetMap data, ODbL) hold a whole country or
// region in one file, about as small as other offline map apps. A file has a header and one
// "sub-file" per zoom interval; each sub-file is a grid of tiles ("blocks") at its base zoom
// level with an index of 5-byte pointers. Blocks are read on demand with byte ranges, so a
// map of several GB is never loaded whole. Written from the published specification
// (docs/Specification-Binary-Map-File.md in the mapsforge project).
//
// read(offset, length) -> Promise<Uint8Array> gives the file's bytes; parts of a map (a band
// of rows downloaded on its own) answer only for the rows they hold (see `rows`).
(function (root) {
  'use strict';
  const BM = (root.BM = root.BM || {});
  const MAGIC = 'mapsforge binary OSM';
  const td = new TextDecoder();
  const DEG = Math.PI / 180;

  // ------------------------------------------------------------------ tiles (Web Mercator)
  const lon2tileX = (lon, z) => Math.max(0, Math.min((1 << z) - 1, Math.floor(((lon + 180) / 360) * (1 << z))));
  const lat2tileY = (lat, z) => {
    const s = Math.sin(Math.max(-85.0511287798, Math.min(85.0511287798, lat)) * DEG);
    const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    return Math.max(0, Math.min((1 << z) - 1, Math.floor(y * (1 << z))));
  };
  const tileX2lon = (x, z) => (x / (1 << z)) * 360 - 180;
  const tileY2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / (1 << z); return (Math.atan(Math.sinh(n)) * 180) / Math.PI; };

  // ------------------------------------------------------------------ bytes
  class Buf {
    constructor(b, p = 0) { this.b = b; this.p = p; }
    u8() { return this.b[this.p++]; }
    i8() { const v = this.b[this.p++]; return v > 127 ? v - 256 : v; }
    i16() { const b = this.b, p = this.p; this.p += 2; const v = (b[p] << 8) | b[p + 1]; return v > 32767 ? v - 65536 : v; }
    i32() { const b = this.b, p = this.p; this.p += 4; return (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]; }
    i64() { const hi = this.i32(), lo = this.i32() >>> 0; return hi * 4294967296 + lo; }
    f32() { const v = new DataView(this.b.buffer, this.b.byteOffset + this.p, 4).getFloat32(0); this.p += 4; return v; }
    vu() { // VBE-U
      let v = 0, shift = 0, b;
      do { b = this.b[this.p++]; v += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
      return v;
    }
    vs() { // VBE-S
      let v = 0, shift = 0, b = this.b[this.p++];
      while (b & 0x80) { v += (b & 0x7f) * 2 ** shift; shift += 7; b = this.b[this.p++]; }
      v += (b & 0x3f) * 2 ** shift;
      return b & 0x40 ? -v : v;
    }
    str() { const n = this.vu(); const s = td.decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
  }

  /** "Default\rde\bDeutsch\ren\bEnglish" -> the name in `lang`, else the default one. */
  function localName(s, lang) {
    if (!s) return s;
    const parts = s.split('\r');
    if (lang) for (let i = 1; i < parts.length; i++) { const [l, n] = parts[i].split('\b'); if (l && n && l.toLowerCase() === lang) return n; }
    return parts[0];
  }

  // ------------------------------------------------------------------ header
  function parseHeader(bytes) {
    if (td.decode(bytes.subarray(0, 20)) !== MAGIC) throw new Error('Not a Mapsforge map file');
    const r = new Buf(bytes, 20);
    const headerSize = r.i32();
    if (bytes.length < headerSize + 24) return { need: headerSize + 24 };
    const h = { headerSize, version: r.i32(), fileSize: r.i64(), date: r.i64() };
    if (h.version < 3 || h.version > 5) throw new Error('Unsupported Mapsforge map version ' + h.version);
    const minLat = r.i32() / 1e6, minLon = r.i32() / 1e6, maxLat = r.i32() / 1e6, maxLon = r.i32() / 1e6;
    h.bbox = [minLon, minLat, maxLon, maxLat];
    h.tileSize = r.i16();
    h.projection = r.str();
    const flags = r.u8();
    h.debug = !!(flags & 0x80);
    if (flags & 0x40) h.start = [r.i32() / 1e6, r.i32() / 1e6];
    if (flags & 0x20) h.startZoom = r.u8();
    if (flags & 0x10) h.languages = r.str();
    if (flags & 0x08) h.comment = r.str();
    if (flags & 0x04) h.createdBy = r.str();
    const tags = () => { const n = r.i16(); const out = []; for (let i = 0; i < n; i++) { const s = r.str(); const k = s.indexOf('='); out.push(k < 0 ? [s, ''] : [s.slice(0, k), s.slice(k + 1)]); } return out; };
    h.poiTags = tags();
    h.wayTags = tags();
    const n = r.u8();
    h.subs = [];
    for (let i = 0; i < n; i++) {
      const s = { base: r.u8(), min: r.u8(), max: r.u8(), start: r.i64(), size: r.i64() };
      s.left = lon2tileX(minLon, s.base); s.right = lon2tileX(maxLon, s.base);
      s.top = lat2tileY(maxLat, s.base); s.bottom = lat2tileY(minLat, s.base);
      s.w = s.right - s.left + 1; s.h = s.bottom - s.top + 1;
      s.blocks = s.w * s.h;
      s.index = s.start + (h.debug ? 16 : 0); // absolute offset of the first index entry
      s.i = i;
      h.subs.push(s);
    }
    h.subs.sort((a, b) => a.min - b.min);
    h.subs.forEach((s, i) => { s.i = i; });
    return h;
  }

  /** The sub-file for a zoom level, and the zoom level to read it at. */
  function subFor(h, z) {
    z = Math.floor(z);
    for (const s of h.subs) if (z >= s.min && z <= s.max) return { s, qz: z };
    const last = h.subs[h.subs.length - 1], first = h.subs[0];
    return z > last.max ? { s: last, qz: last.max } : { s: first, qz: first.min };
  }

  // ------------------------------------------------------------------ the file
  class MapFile {
    /**
     * read(offset, length) -> Promise<Uint8Array>. opts.rows: { [subIndex]: [firstRow, lastRow] }
     * when only a band of rows is available (a downloaded part of a map).
     */
    constructor(read, opts = {}) {
      this.read = read;
      this.rows = opts.rows || null;
      this.lang = opts.lang || null;
      this.indexCache = new Map(); // `${si}:${row}` -> Float64Array of pointers (w + 1)
    }
    async open() {
      let bytes = await this.read(0, 4096);
      let h = parseHeader(bytes);
      if (h.need) { bytes = await this.read(0, h.need); h = parseHeader(bytes); }
      this.h = h;
      return h;
    }
    hasRow(s, row) {
      if (!this.rows) return row >= 0 && row < s.h;
      const r = this.rows[s.i];
      return !!r && row >= r[0] && row <= r[1];
    }
    /** Pointers (relative to the sub-file) of a whole row of blocks plus the next one, with water flags. */
    async rowIndex(s, row) {
      const key = s.i + ':' + row;
      let e = this.indexCache.get(key);
      if (e) return e;
      const n = s.w + (row * s.w + s.w < s.blocks ? 1 : 0);
      const b = await this.read(s.index + row * s.w * 5, n * 5);
      const ptr = new Float64Array(s.w + 1), water = new Uint8Array(s.w);
      for (let i = 0; i < n; i++) {
        const o = i * 5;
        const v = (b[o] & 0x7f) * 4294967296 + ((b[o + 1] << 24) >>> 0) + (b[o + 2] << 16) + (b[o + 3] << 8) + b[o + 4];
        ptr[i] = v;
        if (i < s.w) water[i] = b[o] >> 7;
      }
      if (n === s.w) ptr[s.w] = s.size; // the last block ends with the sub-file
      e = { ptr, water };
      this.indexCache.set(key, e);
      if (this.indexCache.size > 4096) this.indexCache.delete(this.indexCache.keys().next().value);
      return e;
    }
    /**
     * Blocks c0..c1 of one row, read in one go: [{ col, row, bytes (or null when empty), water }].
     * Rows that are not in this file (parts of a map) give nothing.
     */
    async rowBlocks(s, row, c0, c1) {
      if (row < 0 || row >= s.h || !this.hasRow(s, row)) return [];
      c0 = Math.max(0, c0); c1 = Math.min(s.w - 1, c1);
      if (c1 < c0) return [];
      const { ptr, water } = await this.rowIndex(s, row);
      const from = ptr[c0], to = ptr[c1 + 1];
      const out = [];
      let all = null;
      if (to > from) all = await this.read(s.start + from, to - from);
      for (let c = c0; c <= c1; c++) {
        const a = ptr[c] - from, b = ptr[c + 1] - from;
        out.push({ col: c, row, water: !!water[c], bytes: b > a && all ? all.subarray(a, b) : null });
      }
      return out;
    }
    /** Top-left corner (lat, lon) of a block. */
    blockOrigin(s, col, row) { return [tileY2lat(s.top + row, s.base), tileX2lon(s.left + col, s.base)]; }
    blockBBox(s, col, row) {
      const x = s.left + col, y = s.top + row;
      return [tileX2lon(x, s.base), tileY2lat(y + 1, s.base), tileX2lon(x + 1, s.base), tileY2lat(y, s.base)];
    }
    /** Block columns and rows of a sub-file that cover a bbox [w, s, e, n]. */
    blockRange(s, b) {
      return {
        c0: Math.max(0, lon2tileX(b[0], s.base) - s.left), c1: Math.min(s.w - 1, lon2tileX(b[2], s.base) - s.left),
        r0: Math.max(0, lat2tileY(b[3], s.base) - s.top), r1: Math.min(s.h - 1, lat2tileY(b[1], s.base) - s.top),
      };
    }

    /**
     * Decode a block for zoom level qz: { pois: [{ lat, lon, tags, layer }], ways: [{ tags,
     * layer, blocks: [[Float64Array lat,lon,...] outer first], label }] }. Coordinates in
     * degrees. opts.ways(tags) can reject ways before their points are read (routing).
     */
    decode(s, col, row, bytes, qz, opts = {}) {
      const h = this.h;
      const [olat, olon] = this.blockOrigin(s, col, row);
      // the writer stores differences to the tile corner in whole microdegrees, cut toward
      // zero: adding them to the same whole number gives every node the same coordinates in
      // every tile it appears in (roads that cross tile edges join up)
      const tlatU = Math.trunc(olat * 1e6), tlonU = Math.trunc(olon * 1e6);
      const r = new Buf(bytes);
      if (h.debug) r.p += 32;
      const rows = s.max - s.min + 1;
      let nPois = 0, nWays = 0;
      const want = Math.max(0, Math.min(rows - 1, qz - s.min));
      for (let i = 0; i < rows; i++) {
        const p = r.vu(), w = r.vu();
        if (i <= want) { nPois += p; nWays += w; }
      }
      const firstWay = r.vu();
      const wayStart = r.p + firstWay;
      const pois = [], ways = [];
      const ptags = h.poiTags, wtags = h.wayTags;
      const readTags = (list, n) => {
        const t = {};
        const ids = [];
        for (let i = 0; i < n; i++) ids.push(r.vu());
        for (const id of ids) {
          const kv = list[id];
          if (!kv) continue;
          let v = kv[1];
          if (v.length === 2 && v[0] === '%') {
            const c = v[1];
            if (c === 'b') v = String(r.i8());
            else if (c === 'h') v = String(r.i16());
            else if (c === 'i') v = kv[0].includes(':colour') ? '#' + (r.i32() >>> 0).toString(16) : String(r.i32());
            else if (c === 'f') v = String(Math.round(r.f32() * 1000) / 1000);
            else if (c === 's') v = r.str();
          }
          t[kv[0]] = v;
        }
        return t;
      };
      if (!opts.noPois) {
        for (let i = 0; i < nPois; i++) {
          if (h.debug) r.p += 32;
          const lat = (tlatU + r.vs()) / 1e6, lon = (tlonU + r.vs()) / 1e6;
          const special = r.u8();
          const tags = readTags(ptags, special & 0x0f);
          const f = r.u8();
          if (f & 0x80) tags.name = localName(r.str(), this.lang);
          if (f & 0x40) tags['addr:housenumber'] = r.str();
          if (f & 0x20) tags.ele = String(r.vs());
          pois.push({ lat, lon, tags, layer: (special >> 4) - 5 });
        }
      }
      r.p = wayStart;
      for (let i = 0; i < nWays; i++) {
        if (h.debug) r.p += 32;
        const size = r.vu();
        const end = r.p + size;
        r.p += 2; // sub-tile bitmap
        const special = r.u8();
        const tags = readTags(wtags, special & 0x0f);
        const f = r.u8();
        if (f & 0x80) tags.name = localName(r.str(), this.lang);
        if (f & 0x40) tags['addr:housenumber'] = r.str();
        if (f & 0x20) tags.ref = r.str();
        if (opts.ways && !opts.ways(tags)) { r.p = end; continue; }
        let label = null;
        if (f & 0x10) label = [r.vs() / 1e6, r.vs() / 1e6];
        const nBlocks = f & 0x08 ? r.vu() : 1;
        const dd = !!(f & 0x04);
        for (let k = 0; k < nBlocks; k++) {
          const nCoord = r.vu();
          const blocks = [];
          for (let c = 0; c < nCoord; c++) {
            const n = r.vu();
            const a = new Float64Array(n * 2);
            // integer microdegrees while decoding: exact, then one division per point
            let la = r.vs(), lo = r.vs();
            a[0] = la; a[1] = lo;
            if (dd) {
              let pla = 0, plo = 0;
              for (let j = 1; j < n; j++) { pla += r.vs(); plo += r.vs(); la += pla; lo += plo; a[j * 2] = la; a[j * 2 + 1] = lo; }
            } else {
              for (let j = 1; j < n; j++) { la += r.vs(); lo += r.vs(); a[j * 2] = la; a[j * 2 + 1] = lo; }
            }
            for (let j = 0; j < a.length; j += 2) { a[j] = (tlatU + a[j]) / 1e6; a[j + 1] = (tlonU + a[j + 1]) / 1e6; }
            blocks.push(a);
          }
          if (blocks.length && blocks[0].length >= 4) {
            ways.push({ tags, layer: (special >> 4) - 5, blocks, label: label ? [blocks[0][0] + label[0], blocks[0][1] + label[1]] : null });
          }
        }
        r.p = end;
      }
      return { pois, ways };
    }
  }

  BM.MF = { MapFile, parseHeader, subFor, lon2tileX, lat2tileY, tileX2lon, tileY2lat, localName };
  if (typeof module !== 'undefined' && module.exports) module.exports = BM.MF;
})(typeof window !== 'undefined' ? window : globalThis);
