// The Blood Flow Zip Archive (lib/bfza.js, FORMAT-bfza.md): what goes in comes back exactly,
// blocks are shared and spanned, copies are stored once, cut-off and damaged archives say what
// is missing, and names never leave the folder they are taken out into.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, noise, text, wasm } from './harness.mjs';

load('lib/zstd.js', 'lib/bfza.js');
const Z = await globalThis.ZSTD.load(wasm());
const { BFZA } = globalThis;
const MiB = 1 << 20;
const D = Z.dictionary(new Uint8Array(readFileSync(new URL('../lib/bfza.dict', import.meta.url))));
const pack = (raw, level, dict) => Promise.resolve(Z.compress(raw, level, dict ? D : undefined));
const unpack = (data, size, dict) => Z.decompress(data, size, dict ? D : undefined);

function file(path, bytes, extra = {}) {
  const e = { path, kind: 'file', size: bytes.length, modified: 0, mode: 0, reads: 0, biggest: 0, ...extra };
  e.read = (a, b) => { e.reads++; e.biggest = Math.max(e.biggest, b - a); return Promise.resolve(bytes.subarray(a, b)); };
  e.bytes = bytes;
  return e;
}
const folder = (path) => ({ path, kind: 'folder', size: 0, modified: 0, mode: 0 });
function concat(chunks) { let n = 0; for (const c of chunks) n += c.length; const o = new Uint8Array(n); let p = 0; for (const c of chunks) { o.set(c, p); p += c.length; } return o; }
async function make(entries, opts = {}) {
  const chunks = [];
  const r = await BFZA.make(entries, { setting: 'fast', pack, sink: (b) => { chunks.push(b.slice()); return Promise.resolve(); }, ...opts });
  return { r, bytes: concat(chunks) };
}
function readerOf(bytes, log) {
  return { size: bytes.length, read: (a, b) => { if (log) log.push(b - a); return Promise.resolve(bytes.subarray(a, Math.min(b, bytes.length))); } };
}
const open = (bytes, log) => BFZA.open(readerOf(bytes, log), { unpack });
const named = (a, path) => a.entries.find((e) => e.path === path);
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216;
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

test('files and folders come back exactly', async () => {
  const items = [
    folder('docs'), folder('docs/empty folder'),
    file('docs/read me.txt', text(5000), { modified: 1700000000000, mode: 0o644 }),
    file('Fotos/Ünïcødé 写真.bin', noise(3000)),
    file('empty.txt', new Uint8Array(0)),
  ];
  const { r, bytes } = await make(items);
  assert.deepEqual([r.files, r.folders], [3, 2]);
  const a = await open(bytes);
  assert.deepEqual(a.problems, []);
  assert.deepEqual(a.entries.map((e) => e.path + ':' + e.kind + ':' + e.size).sort(), ['Fotos/Ünïcødé 写真.bin:file:3000', 'docs/empty folder:folder:0', 'docs/read me.txt:file:5000', 'docs:folder:0', 'empty.txt:file:0']);
  for (const f of items.filter((x) => x.kind === 'file')) assert.deepEqual(await a.read(named(a, f.path)), f.bytes, f.path);
  assert.equal(named(a, 'docs/read me.txt').modified, 1700000000000);
  assert.equal(named(a, 'docs/read me.txt').mode, 0o644);
  assert.deepEqual([a.info.files, a.info.folders, a.info.size, a.info.setting, a.info.level], [3, 2, 8000, 'fast', 3]);
});

test('small files share a block and a big one spans several', async () => {
  const small = Array.from({ length: 10 }, (_, i) => file('notes/n' + i + '.txt', text(10000, i + 1)));
  const big = file('video.bin', noise(10 * MiB));
  const { bytes } = await make([big, ...small]);
  const a = await open(bytes);
  assert.equal(a.blocks.length, 3, '10.1 MiB in 4 MiB blocks');
  for (const s of small) assert.ok(named(a, s.path).offset < 4 * MiB, 'the text files come first and share block 0');
  assert.deepEqual(await a.read(named(a, 'video.bin')), big.bytes);
});

test('identical files are stored once', async () => {
  const same = noise(100000, 7);
  const items = [file('a.bin', same), file('copy/a again.bin', same.slice()), file('b.bin', noise(100000, 8))];
  const { r, bytes } = await make(items);
  assert.equal(r.dupes, 1);
  const a = await open(bytes);
  assert.equal(named(a, 'copy/a again.bin').offset, named(a, 'a.bin').offset);
  assert.equal(a.info.raw, 200000, 'two files of data in the raw stream');
  for (const f of items) assert.deepEqual(await a.read(named(a, f.path)), f.bytes, f.path);
});

test('incompressible blocks are stored, compressible ones packed', async () => {
  const { bytes: n } = await make([file('noise.bin', noise(5 * MiB))]);
  assert.deepEqual((await open(n)).blocks.map((b) => b.method), [0, 0]);
  const { bytes: t } = await make([file('text.txt', text(5 * MiB))]);
  assert.deepEqual((await open(t)).blocks.map((b) => b.method), [1, 1]);
});

test('a file bigger than many blocks streams through', async () => {
  const big = file('big.bin', text(20 * MiB, 3));
  const { bytes } = await make([big]);
  assert.ok(big.biggest <= 4 * MiB, 'never read more than a block at once while packing');
  const log = [], a = await open(bytes, log);
  const sizes = [];
  await a.stream(named(a, 'big.bin'), (piece) => { sizes.push(piece.length); return Promise.resolve(); });
  assert.equal(sizes.reduce((x, y) => x + y, 0), 20 * MiB);
  assert.ok(Math.max(...sizes) <= 4 * MiB, 'one block at a time');
  assert.ok(Math.max(...log) <= 4 * MiB + 64, 'never read more than a block of the archive at once');
});

test('ten thousand tiny files', async () => {
  const items = Array.from({ length: 10000 }, (_, i) => file('t/' + (i % 50) + '/f' + i + '.txt', text(1 + (i % 100), i + 1)));
  const { r, bytes } = await make(items);
  assert.equal(r.files, 10000);
  assert.ok(items.every((f) => f.reads <= 2), 'each file is read at most twice (a copy check, then packing)');
  const a = await open(bytes);
  assert.equal(a.entries.length, 10000);
  for (const i of [0, 1, 4999, 9999]) assert.deepEqual(await a.read(named(a, items[i].path)), items[i].bytes);
});

test('cut off after a block: the complete files are listed and the rest named', async () => {
  const items = Array.from({ length: 6 }, (_, i) => file('part' + i + '.bin', noise(2 * MiB, i + 1)));
  const { bytes } = await make(items);
  const whole = await open(bytes);
  const cut = bytes.subarray(0, whole.blocks[2].frame);
  const a = await open(cut);
  assert.equal(a.info.walked, true);
  assert.ok(a.problems.some((t) => /cut off/.test(t)), a.problems.join('; '));
  const ok = a.entries.filter((e) => !e.lost).map((e) => e.path).sort();
  assert.deepEqual(ok, ['part0.bin', 'part1.bin', 'part2.bin', 'part3.bin']);
  for (const p of ok) assert.deepEqual(await a.read(named(a, p)), items[Number(p[4])].bytes);
  const lost = a.entries.filter((e) => e.lost);
  for (const e of lost) await assert.rejects(a.read(e), /missing|cut off/);
});

test('a damaged block is found', async () => {
  const items = Array.from({ length: 3 }, (_, i) => file('f' + i + '.txt', text(4 * MiB, i + 9)));
  const { bytes } = await make(items);
  const whole = await open(bytes);
  const bad = bytes.slice();
  const b1 = whole.blocks[1];
  bad[b1.frame + 16 + 20 + 1000] ^= 0xff;
  const a = await open(bad);
  const c = await a.check();
  assert.deepEqual(c.bad, [1]);
  assert.equal(c.ok, false);
  await assert.rejects(a.read(named(a, 'f1.txt')), /damaged/);
  assert.deepEqual(await a.read(named(a, 'f0.txt')), items[0].bytes);
});

test('unknown frames are skipped', async () => {
  const items = [file('a.txt', text(30000)), file('b.bin', noise(20000))];
  const { bytes } = await make(items);
  const whole = await open(bytes);
  const xtra = BFZA.frame('XTRA', new Uint8Array([1, 2, 3, 4, 5]));
  // the frames without their index and trailer, with an unknown frame after the header
  const walked = concat([bytes.subarray(0, 64), xtra, bytes.subarray(64, whole.info.index)]);
  const a = await open(walked);
  assert.equal(a.info.walked, true);
  for (const f of items) assert.deepEqual(await a.read(named(a, f.path)), f.bytes);
});

test('unsafe names are refused when making and when reading', async () => {
  for (const p of ['../x', '/x', 'a/../../x', '', 'C:/x', 'a\\..\\..\\x', '.']) assert.equal(BFZA.safePath(p), null, JSON.stringify(p));
  assert.equal(BFZA.safePath('a//b/./c'), 'a/b/c');
  await assert.rejects(make([file('../evil.txt', text(10))]), /cannot be stored/);
  // an archive made elsewhere with a name that climbs out
  const records = BFZA.records([{ kind: 'file', path: '../../evil.txt', size: 3, offset: 0, crc: 0, modified: 0, mode: 0 }]);
  const raw = new Uint8Array([97, 98, 99]);
  const blck = new Uint8Array(20 + 3);
  blck.set(BFZA.u64(0), 0); new DataView(blck.buffer).setUint32(8, 3, true); new DataView(blck.buffer).setUint32(12, BFZA.crc32(raw), true); blck[16] = 0; blck.set(raw, 20);
  const ents = new Uint8Array(8 + records.length); ents[0] = 0; new DataView(ents.buffer).setUint32(4, records.length, true); ents.set(records, 8);
  const crafted = concat([BFZA.header({ setting: 'fast' }), BFZA.frame('ENTS', ents), BFZA.frame('BLCK', blck)]);
  const a = await open(crafted);
  assert.equal(a.entries.length, 0);
  assert.ok(a.problems.some((t) => /unsafe name/.test(t)), a.problems.join('; '));
});

test('the header and trailer are what FORMAT-bfza.md says', async () => {
  const id = new Uint8Array(16).map((_, i) => i + 1);
  const { bytes } = await make([file('a.txt', text(1000)), folder('d')], { id, made: 1766000000000 });
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x42, 0x46, 0x5a, 0x41, 0x0d, 0x0a, 0x1a]);
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  assert.deepEqual([v.getUint16(8, true), v.getUint16(10, true), v.getUint32(12, true), v.getUint32(16, true), bytes[20], bytes[21]], [1, 1, 0, 4 * MiB, 0, 3]);
  assert.equal(Number(v.getBigUint64(24, true)), 1766000000000);
  assert.deepEqual([...bytes.subarray(32, 48)], [...id]);
  assert.equal(v.getUint32(60, true), BFZA.crc32(bytes.subarray(0, 60)));
  assert.equal(ascii(bytes, 64, 4), 'ENTS');
  const t = bytes.length - 48;
  assert.equal(ascii(bytes, t, 4), 'ENDS');
  assert.equal(Number(v.getBigUint64(t + 4, true)), 32);
  assert.equal(le32(bytes, t + 12), BFZA.crc32(bytes.subarray(t + 16)));
  assert.equal(ascii(bytes, t + 16, 8), 'BFZAEND1');
  const index = Number(v.getBigUint64(t + 24, true));
  assert.equal(ascii(bytes, index, 4), 'INDX');
  assert.equal(Number(v.getBigUint64(t + 32, true)), bytes.length);
  assert.deepEqual([le32(bytes, t + 40), le32(bytes, t + 44)], [2, 1]);
});

// BloodFlow's dictionary (lib/bfza.dict, id 0x42460001): small blocks and the lists of names
const sources = ['{\n  "name": "my-notes",\n  "version": "1.0.0",\n  "private": true,\n  "scripts": { "build": "node build.mjs", "test": "node --test" },\n  "license": "GPL-2.0-only"\n}\n',
  '# My notes\n\nA few things to remember about the project.\n\n## Setup\n\n1. Install the dependencies.\n2. Run the tests.\n',
  'export function add(a, b) {\n  return a + b;\n}\n\nexport function sum(list) {\n  return list.reduce((t, x) => t + x, 0);\n}\n',
  'body { margin: 0; font-family: system-ui, sans-serif; }\n.card { padding: 1rem; border-radius: 8px; }\n'];
const small = () => sources.map((t, i) => file(['package.json', 'README.md', 'src/math.js', 'style.css'][i], new TextEncoder().encode(t)));

test('a small archive of text is packed with the dictionary and reads back', async () => {
  const items = small();
  const { bytes } = await make(items);
  const a = await open(bytes);
  assert.equal(a.blocks[0].method, 2);
  for (const f of items) assert.deepEqual(await a.read(named(a, f.path)), f.bytes);
  const { bytes: without } = await make(small(), { dictionary: false });
  assert.equal((await open(without)).blocks[0].method, 1);
  assert.ok(bytes.length < without.length * 0.85, `${bytes.length} bytes with the dictionary, ${without.length} without`);
});

test('big blocks are packed without the dictionary', async () => {
  const { bytes } = await make([file('a.txt', text(5 * MiB, 21))]);
  assert.equal((await open(bytes)).blocks[0].method, 1, 'a 4 MiB block gains too little to pack twice');
});

test('a reader without the dictionary says what it needs', async () => {
  const { bytes } = await make(small());
  const a = await BFZA.open(readerOf(bytes), { unpack, dictionary: false });
  assert.ok(a.problems.some((t) => /needs BloodFlow's dictionary/.test(t)), a.problems.join('; '));
  // a block packed with it, when the names can be read: reading the file says why it cannot
  for (const e of a.entries) await assert.rejects(a.read(e), /dictionary/);
});

test('progress is told as the blocks are written', async () => {
  const seen = [];
  await make([file('a.txt', text(9 * MiB))], { onProgress: (p) => seen.push(p) });
  assert.ok(seen.length >= 3);
  const last = seen[seen.length - 1];
  assert.equal(last.done, last.total);
  assert.equal(last.total, 9 * MiB);
  assert.ok(last.written > 0 && last.written < 9 * MiB);
});
