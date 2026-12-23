// Makes small jars and class files for the tests.
import zlib from 'node:zlib';
const enc = new TextEncoder(), le = (n, b) => { const o = Buffer.alloc(b); b === 8 ? o.writeBigUInt64LE(BigInt(n)) : b === 4 ? o.writeUInt32LE(n >>> 0) : o.writeUInt16LE(n); return o; };
const bytes = (d) => (typeof d === 'string' ? enc.encode(d) : d instanceof Uint8Array ? d : enc.encode(JSON.stringify(d, null, 2)));
/** jar({ path: text | bytes | object }) -> bytes of a zip; opts.store: not packed, opts.zip64, opts.before: bytes in front, opts.comment */
export function jar(files, { store = false, zip64 = false, before = new Uint8Array(0), comment = '', extra = Buffer.from([0xfe, 0xca, 0, 0]) } = {}) {
  const parts = [before], central = []; let at = 0;
  for (const [path, d] of Object.entries(files)) {
    const data = bytes(d), name = enc.encode(path), pack = store || path.endsWith('.jar') || !data.length ? data : zlib.deflateRawSync(data), method = pack === data ? 0 : 8, crc = zlib.crc32(data);
    // extra: Java's own mark, as real jars have it, only in the file's own header
    parts.push(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), le(20, 2), le(0x800, 2), le(method, 2), le(0, 4), le(crc, 4), le(pack.length, 4), le(data.length, 4), le(name.length, 2), le(extra.length, 2), name, extra, pack]));
    const big = zip64 ? Buffer.concat([le(1, 2), le(24, 2), le(data.length, 8), le(pack.length, 8), le(at, 8)]) : Buffer.alloc(0), n = zip64 ? 0xffffffff : 0;
    central.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), le(20, 2), le(20, 2), le(0x800, 2), le(method, 2), le(0, 4), le(crc, 4), le(n || pack.length, 4), le(n || data.length, 4), le(name.length, 2), le(big.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(n || at, 4), name, big]));
    at += parts[parts.length - 1].length;
  }
  const c = Buffer.concat(central), count = central.length;
  if (zip64) c.end64 = Buffer.concat([Buffer.from('PK\x06\x06', 'latin1'), le(44, 8), le(45, 2), le(45, 2), le(0, 4), le(0, 4), le(count, 8), le(count, 8), le(c.length, 8), le(at, 8), Buffer.from('PK\x06\x07', 'latin1'), le(0, 4), le(at + c.length, 8), le(1, 4)]);
  const f = zip64 ? 0xffffffff : 0;
  parts.push(c, c.end64 || new Uint8Array(0), Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), le(0, 4), le(zip64 ? 0xffff : count, 2), le(zip64 ? 0xffff : count, 2), le(f || c.length, 4), le(f || at, 4), le(comment.length, 2), Buffer.from(comment, 'latin1')]));
  return new Uint8Array(Buffer.concat(parts));
}
/** A class file: classFile({ name: 'a/b/C', major: 52, annotations: [{ type: 'net/x/Mod', values: { modid: 'x', flag: true, list: ['a'] } }] }) */
export function classFile({ name = 'a/B', major = 52, annotations = [], fields = 0, methods = 0 } = {}) {
  const pool = [], be2 = (n) => Buffer.from([n >> 8, n & 255]), be4 = (n) => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const add = (b) => { pool.push(b); return pool.length; }, utf = (s) => add(Buffer.concat([Buffer.from([1]), be2(Buffer.byteLength(s)), Buffer.from(s)])), cls = (s) => add(Buffer.concat([Buffer.from([7]), be2(utf(s))])), int = (n) => add(Buffer.concat([Buffer.from([3]), be4(n)]));
  add(Buffer.concat([Buffer.from([5]), be4(0), be4(7)])); pool.push(null); // a long takes two places
  const me = cls(name), sup = cls('java/lang/Object');
  const value = (v) => (typeof v === 'boolean' ? Buffer.concat([Buffer.from('Z'), be2(int(v ? 1 : 0))]) : Array.isArray(v) ? Buffer.concat([Buffer.from('['), be2(v.length), ...v.map(value)]) : Buffer.concat([Buffer.from('s'), be2(utf(v))]));
  const an = annotations.map((a) => Buffer.concat([be2(utf(`L${a.type};`)), be2(Object.keys(a.values).length), ...Object.entries(a.values).flatMap(([k, v]) => [be2(utf(k)), value(v)])]));
  const body = Buffer.concat([be2(an.length), ...an]), attr = an.length ? Buffer.concat([be2(utf('RuntimeVisibleAnnotations')), be4(body.length), body]) : null;
  const src = Buffer.concat([be2(utf('SourceFile')), be4(2), be2(utf('B.java'))]);
  // fields and methods as compilers write them, each with attributes of its own
  const code = Buffer.concat([be2(utf('Code')), be4(13), Buffer.alloc(13)]), sig = Buffer.concat([be2(utf('Signature')), be4(2), be2(me)]), n1 = be2(utf('f')), d1 = be2(utf('I'));
  const members = (n) => Buffer.concat([be2(n), ...Array.from({ length: n }, () => Buffer.concat([be2(1), n1, d1, be2(2), code, sig]))]);
  const f = members(fields), m = members(methods);
  const cp = Buffer.concat(pool.filter(Boolean));
  return new Uint8Array(Buffer.concat([Buffer.from([0xca, 0xfe, 0xba, 0xbe]), be2(0), be2(major), be2(pool.length + 1), cp, be2(0x21), be2(me), be2(sup), be2(1), be2(sup), f, m, be2(attr ? 2 : 1), src, attr || Buffer.alloc(0)]));
}
/** A source that counts what is read from it, with nothing in front of the end but zeros. */
export function counted(data) {
  const s = { size: data.length, bytes: 0, reads: 0, read: async (a, b) => { s.reads++; s.bytes += Math.max(0, Math.min(b, data.length) - a); return data.slice(a, Math.min(b, data.length)); } };
  return s;
}
