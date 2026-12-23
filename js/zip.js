/*!
 * BloodCraft zip files (mods and modpacks are zips): opened from their end, and only what is asked
 * for is read, so a mod on a server or a modpack of a gigabyte is no more than a few small reads.
 * Uses lib/fflate.js. Licensed GPL-2.0-only.
 *
 *   Zip.source(bytes | Blob | { size, read })  -> { size, read(from, to) -> Promise<Uint8Array> }
 *   Zip.open(source) -> Promise<{ entries: [{ path, size, packed, method, offset, dir }], find(path),
 *                       read(entry) -> Promise<Uint8Array>, text(path, most bytes) -> Promise<string | null> }>
 *   Zip.make([{ path, data: Uint8Array | Blob }]) -> Promise<Blob>   nothing is packed: jars are already
 */
(function (root) {
  'use strict';
  const Z = {}, TAIL = 65536, MOST = 1 << 30, MOST_TEXT = 64 << 20;
  const le16 = (b, o) => b[o] | (b[o + 1] << 8), le32 = (b, o) => (le16(b, o) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const le64 = (b, o) => le32(b, o) + le32(b, o + 4) * 4294967296;
  const utf8 = (b) => new TextDecoder().decode(b);

  Z.source = function (from) {
    if (from && typeof from.read === 'function') return from;
    if (from instanceof Uint8Array) return { size: from.length, read: async (a, b) => from.subarray(a, Math.min(b, from.length)) };
    return { size: from.size, read: async (a, b) => new Uint8Array(await from.slice(a, b).arrayBuffer()) };
  };

  Z.open = async function (src) {
    // the end record is the last thing in the file, behind it only a comment of up to 64 KB
    let start = Math.max(0, src.size - TAIL), tail = await src.read(start, src.size), at = findEnd(tail);
    if (at < 0 && start > 0) { start = Math.max(0, src.size - 2 * TAIL); tail = await src.read(start, src.size); at = findEnd(tail); }
    if (at < 0) {
      const head = await src.read(0, 4);
      throw new Error(head[0] === 0x50 && head[1] === 0x4b ? 'The file is cut short' : 'This is not a zip file');
    }
    let size = le32(tail, at + 12), offset = le32(tail, at + 16), end = start + at;
    if (at >= 20 && le32(tail, at - 20) === 0x07064b50) {
      const where = le64(tail, at - 12), r = await src.read(where, where + 56);
      if (le32(r, 0) === 0x06064b50) { size = le64(r, 40); offset = le64(r, 48); end = where; }
    }
    const shift = end - size - offset; // bytes somebody put in front of the zip
    if (shift < 0 || size > src.size) throw new Error('The file is cut short');
    const dir = await src.read(offset + shift, offset + shift + size), entries = [];
    for (let o = 0; o + 46 <= dir.length && le32(dir, o) === 0x02014b50;) {
      const n = le16(dir, o + 28), x = le16(dir, o + 30), c = le16(dir, o + 32), path = utf8(dir.subarray(o + 46, o + 46 + n)).replace(/\\/g, '/');
      const e = { path, method: le16(dir, o + 10), packed: le32(dir, o + 20), size: le32(dir, o + 24), offset: le32(dir, o + 42), dir: path.endsWith('/'), secret: !!(dir[o + 8] & 1) };
      for (let p = o + 46 + n, stop = p + x; p + 4 <= stop;) { // numbers too big for their place
        const len = le16(dir, p + 2);
        if (le16(dir, p) === 1) { let q = p + 4; for (const k of ['size', 'packed', 'offset']) if (e[k] === 0xffffffff) { e[k] = le64(dir, q); q += 8; } }
        p += 4 + len;
      }
      e.offset += shift;
      entries.push(e);
      o += 46 + n + x + c;
    }
    const byPath = new Map(entries.map((e) => [e.path, e]));

    async function read(e) {
      if (e.secret) throw new Error(`${e.path} is locked with a password`);
      if (e.packed > MOST || e.size > MOST) throw new Error(`${e.path} is too big`);
      if (e.method === 8 && e.size > e.packed * 1040 + 1024) throw new Error(`${e.path} is damaged`); // more than packing can do
      const room = 30 + e.path.length * 3 + 64; // the file's own header: usually this long at most
      let b = await src.read(e.offset, Math.min(src.size, e.offset + room + e.packed));
      if (b.length < 30 || le32(b, 0) !== 0x04034b50) throw new Error(`${e.path} is damaged`);
      const from = 30 + le16(b, 26) + le16(b, 28);
      if (from + e.packed > b.length) b = await src.read(e.offset, e.offset + from + e.packed);
      const data = b.subarray(from, from + e.packed);
      if (data.length !== e.packed) throw new Error(`${e.path} is damaged`);
      if (e.method === 0) return data.slice();
      if (e.method !== 8) throw new Error(`${e.path} is packed in a way BloodCraft does not know (${e.method})`);
      let out;
      try { out = root.fflate.inflateSync(data, { out: new Uint8Array(e.size) }); } catch (x) { throw new Error(`${e.path} is damaged`); }
      if (out.length !== e.size) throw new Error(`${e.path} is damaged`);
      return out;
    }
    const find = (path) => byPath.get(path) || null;
    return { entries, find, read, text: async (path, most) => { const e = find(path); if (e && e.size > (most || MOST_TEXT)) throw new Error(`${path} is too big`); return e ? utf8(await read(e)) : null; } };
  };
  function findEnd(b) {
    for (let i = b.length - 22; i >= 0; i--) if (b[i] === 0x50 && le32(b, i) === 0x06054b50 && i + 22 + le16(b, i + 20) <= b.length) return i;
    return -1;
  }

  // ------------------------------------------------------------------ writing
  let table = null;
  function crc(c, b) {
    if (!table) { table = new Int32Array(256); for (let n = 0; n < 256; n++) { let v = n; for (let k = 0; k < 8; k++) v = v & 1 ? (v >>> 1) ^ 0xedb88320 : v >>> 1; table[n] = v; } }
    for (let i = 0; i < b.length; i++) c = (c >>> 8) ^ table[(c ^ b[i]) & 255];
    return c;
  }
  Z.make = async function (files) {
    const parts = [], central = [];
    let at = 0;
    const record = (n, fill) => { const b = new Uint8Array(n); fill(new DataView(b.buffer)); return b; };
    for (const f of files) {
      const name = new TextEncoder().encode(f.path), src = Z.source(f.data);
      let c = -1;
      for (let o = 0; o < src.size; o += 8 << 20) c = crc(c, await src.read(o, Math.min(src.size, o + (8 << 20))));
      c = ~c >>> 0;
      if (at + src.size > 0xfffffff0) throw new Error('More than 4 GB do not fit into one zip');
      parts.push(record(30, (v) => { v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x800, true); v.setUint16(12, 0x21, true); v.setUint32(14, c, true); v.setUint32(18, src.size, true); v.setUint32(22, src.size, true); v.setUint16(26, name.length, true); }), name, f.data);
      central.push(record(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true); v.setUint16(14, 0x21, true); v.setUint32(16, c, true); v.setUint32(20, src.size, true); v.setUint32(24, src.size, true); v.setUint16(28, name.length, true); v.setUint32(42, at, true); }), name);
      at += 30 + name.length + src.size;
    }
    const size = central.reduce((n, b) => n + b.length, 0);
    return new Blob(parts.concat(central, record(22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); })), { type: 'application/zip' });
  };

  root.Zip = Z;
})(typeof self !== 'undefined' ? self : globalThis);
