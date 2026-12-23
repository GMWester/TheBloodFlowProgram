/*!
 * BloodCraft class files: which Java a class was made for, its name and its annotations. Old Forge mods
 * say only there who they are (@Mod). Licensed GPL-2.0-only.
 *
 *   ClassFile.read(bytes) -> { major, name, annotations: [{ type: 'net/x/Mod', values: { modid: 'x' } }] } | null
 */
(function (root) {
  'use strict';
  // how long an entry of the constant pool is, by its kind
  const LENGTH = { 3: 4, 4: 4, 5: 8, 6: 8, 7: 2, 8: 2, 9: 4, 10: 4, 11: 4, 12: 4, 15: 3, 16: 2, 17: 4, 18: 4, 19: 2, 20: 2 };

  function read(b) {
    if (b.length < 24 || b[0] !== 0xca || b[1] !== 0xfe || b[2] !== 0xba || b[3] !== 0xbe) return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), pool = [null], text = new TextDecoder();
    let o = 10;
    const u1 = () => v.getUint8(o++), u2 = () => { o += 2; return v.getUint16(o - 2); }, u4 = () => { o += 4; return v.getUint32(o - 4); };
    try {
      for (let i = 1, n = v.getUint16(8); i < n; i++) {
        const tag = u1();
        if (tag === 1) { const len = u2(); if (o + len > b.length) return null; pool[i] = text.decode(b.subarray(o, o + len)); o += len; continue; }
        if (!LENGTH[tag]) return null;
        pool[i] = tag === 7 ? { at: v.getUint16(o) } : tag === 3 ? { n: v.getInt32(o) } : tag === 6 ? { n: v.getFloat64(o) } : tag === 4 ? { n: v.getFloat32(o) } : null;
        o += LENGTH[tag];
        if (tag === 5 || tag === 6) i++; // these take two places
      }
      o += 2;
      const me = pool[u2()], name = me ? pool[me.at] : '';
      o += 2;
      o += 2 * v.getUint16(o) + 2;
      const skipAttributes = () => { for (let n = u2(); n > 0; n--) { o += 2; const len = u4(); o += len; } };
      for (let part = 0; part < 2; part++) for (let n = u2(); n > 0; n--) { o += 6; skipAttributes(); } // fields, then methods

      const element = () => {
        const tag = String.fromCharCode(u1());
        if (tag === 'e') { o += 2; return pool[u2()]; }
        if (tag === '@') return annotation();
        if (tag === '[') { const list = []; for (let n = u2(); n > 0; n--) list.push(element()); return list; }
        const c = pool[u2()];
        if (tag === 's' || tag === 'c') return c;
        return tag === 'Z' ? !!(c && c.n) : c ? c.n : null;
      };
      const annotation = () => {
        const type = String(pool[u2()]).replace(/^L|;$/g, ''), values = {};
        for (let n = u2(); n > 0; n--) { const k = pool[u2()]; values[k] = element(); }
        return { type, values };
      };
      const annotations = [];
      for (let n = u2(); n > 0; n--) {
        const kind = pool[u2()], end = u4() + o;
        if (/^Runtime(V|Inv)isibleAnnotations$/.test(kind)) for (let k = u2(); k > 0; k--) annotations.push(annotation());
        o = end;
      }
      return { major: v.getUint16(6), name, annotations };
    } catch (e) { return null; /* cut short */ }
  }
  root.ClassFile = { read };
})(typeof self !== 'undefined' ? self : globalThis);
