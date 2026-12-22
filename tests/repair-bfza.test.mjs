// js/repair-bfza.js: Blood Flow Zip Archives (BloodZip). The look reads frames and checksums only; a
// cut-off or damaged archive is written again from its intact blocks, and the result opens in BloodZip's
// reader with no problems, passes Check and holds exactly the files that were whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, ROOT } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js', 'lib/zstd.js', 'lib/bfza.js', 'js/repair-bfza.js');
const { RepairBfza: R, RepairKinds: K, BFZA, ZSTD } = globalThis;
const Z = await ZSTD.load(new Uint8Array(readFileSync(join(ROOT, 'lib/zstd.wasm'))));
const D = Z.dictionary(new Uint8Array(readFileSync(join(ROOT, 'lib/bfza.dict'))));
const unpack = (data, size, dict) => Z.decompress(data, size, dict ? D : undefined);
let loads = 0;
R.useZstd(() => { loads++; return Promise.resolve({ unpack }); });

function noise(n, seed) { const o = new Uint8Array(n); let x = seed >>> 0 || 1; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }
async function make(files, opts = {}, folders = []) {
  const chunks = [];
  const entries = folders.map((p) => ({ path: p, kind: 'folder' })).concat(Object.entries(files).map(([path, b]) => ({ path, kind: 'file', size: b.length, modified: 1700000000000, mode: 0, read: (x, y) => Promise.resolve(b.subarray(x, y)) })));
  await BFZA.make(entries, { setting: 'balanced', pack: (raw, level, dict) => Z.compress(raw, level, dict ? D : undefined), sink: (b) => { chunks.push(b.slice()); return Promise.resolve(); }, ...opts });
  const out = new Uint8Array(chunks.reduce((t, c) => t + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function fileOf(b, name) {
  const blob = new Blob([b]);
  return { name, size: b.length, read: (a, c) => Promise.resolve(b.slice(a, Math.min(c, b.length))), slice: (a, c) => blob.slice(a, c) };
}
const kindOf = (b, name) => K.identify(b.subarray(0, 1 << 20), name);
async function run(b, name = 'x.bfza') {
  const r = await R.repair(fileOf(b, name), kindOf(b, name), {});
  if (r.parts) r.bytes = new Uint8Array(await new Blob(r.parts).arrayBuffer());
  return r;
}
const readerOf = (b) => ({ size: b.length, read: (x, y) => Promise.resolve(b.subarray(x, Math.min(y, b.length))) });
/** The repaired archive opens with no problems and passes Check; its files by path. */
async function opened(bytes) {
  const a = await BFZA.open(readerOf(bytes), { unpack });
  assert.deepEqual(a.problems, [], 'opens with no problems');
  assert.ok((await a.check()).ok, 'passes Check');
  const out = {};
  for (const e of a.entries) if (e.kind === 'file') out[e.path] = { data: await a.read(e), offset: e.offset };
  return { a, files: out };
}
const MANY = {};
for (let i = 0; i < 8; i++) MANY['f' + i + '.bin'] = noise(200000, 100 + i);
const whole = await make(MANY, { block: 65536 });
const info = await BFZA.open(readerOf(whole), { unpack });
const inBlock = (n) => { const b = info.blocks[n]; return info.entries.filter((e) => e.kind === 'file' && e.offset < b.raw + b.size && e.offset + e.size > b.raw).map((e) => e.path); };

test('identifies a .bfza by its first bytes, whatever its name', () => {
  assert.equal(kindOf(whole, 'holiday.dat').id, 'bfza', 'an ending it does not know is kept, the kind is found all the same');
  const k = kindOf(whole, 'holiday.zip');
  assert.equal(k && k.id, 'bfza');
  assert.equal(k.label, 'Blood Flow Zip Archive');
  assert.equal(k.ext, 'bfza', 'a known but wrong ending is corrected');
  assert.ok(k.wrongName);
  assert.equal(k.repair, 'bfza');
  assert.equal(k.group, 'archive');
});

test('a whole archive is fine', async () => {
  const r = await run(whole);
  assert.equal(r.status, 'fine', JSON.stringify(r));
});

test('a cut-off archive keeps its complete files', async () => {
  const r = await run(whole.slice(0, Math.floor(whole.length * 0.55)));
  assert.equal(r.status, 'repaired', JSON.stringify({ error: r.error, lost: r.lost }));
  assert.equal(r.ext, 'bfza');
  const { files } = await opened(r.bytes);
  const kept = Object.keys(files);
  assert.ok(kept.length >= 3 && kept.length < 8, kept.join(', '));
  for (const p of kept) assert.deepEqual(files[p].data, MANY[p], p);
  assert.ok(r.fixed.some((t) => /cut off/.test(t)), r.fixed.join('; '));
  assert.ok(r.lost.length > 0, 'what is missing is named');
});

test('a damaged block loses only the files in it', async () => {
  const bad = whole.slice();
  bad[info.blocks[3].frame + 16 + 20 + 9] ^= 0x5a;
  const r = await run(bad);
  assert.equal(r.status, 'repaired', JSON.stringify({ error: r.error, lost: r.lost }));
  const { files } = await opened(r.bytes);
  const hit = inBlock(3);
  assert.ok(hit.length > 0);
  for (const p of Object.keys(MANY)) {
    if (hit.includes(p)) assert.ok(!files[p], p + ' was in the damaged block');
    else assert.deepEqual(files[p] && files[p].data, MANY[p], p);
  }
  assert.ok(hit.every((p) => r.lost.join(' ').includes(p)), 'the lost files are named: ' + r.lost.join('; '));
  assert.ok(r.fixed.some((t) => /1 damaged block/.test(t)), r.fixed.join('; '));
});

test('copies stay copies', async () => {
  const same = noise(150000, 9);
  const b = await make({ 'a/one.bin': same, 'b/two.bin': same, 'c.bin': noise(150000, 10) }, { block: 65536 });
  const cutAt = (await BFZA.open(readerOf(b), { unpack })).blocks.at(-1).frame + 40; // inside the last block
  const r = await run(b.slice(0, cutAt));
  assert.equal(r.status, 'repaired', JSON.stringify({ error: r.error, lost: r.lost }));
  const { files } = await opened(r.bytes);
  assert.deepEqual(files['a/one.bin'].data, same);
  assert.deepEqual(files['b/two.bin'].data, same);
  assert.equal(files['a/one.bin'].offset, files['b/two.bin'].offset, 'the copy still points at the same bytes');
});

test('a damaged index and a damaged list of names: those names are lost, the rest kept', async () => {
  const bad = whole.slice();
  bad[info.info.index + 16 + 8 + 3] ^= 0x33; // inside the index
  // the second list of names (ENTS frames sit before their blocks)
  let o = 64, seen = 0, ents = -1;
  const dv = new DataView(bad.buffer);
  while (o + 16 <= bad.length) {
    const type = String.fromCharCode(...bad.subarray(o, o + 4)), len = Number(dv.getBigUint64(o + 4, true));
    if (type === 'ENTS' && ++seen === 2) { ents = o; break; }
    o += 16 + len;
  }
  assert.ok(ents > 0, 'found a second list of names');
  bad[ents + 16 + 9] ^= 0x44;
  const r = await run(bad);
  assert.equal(r.status, 'repaired', JSON.stringify({ error: r.error, lost: r.lost }));
  const { files } = await opened(r.bytes);
  const kept = Object.keys(files);
  assert.ok(kept.length > 0 && kept.length < 8, kept.join(', '));
  for (const p of kept) assert.deepEqual(files[p].data, MANY[p], p);
  assert.ok(r.lost.some((t) => /names/.test(t)), 'files whose names were lost are counted: ' + r.lost.join('; '));
});

test('an archive cut off before any file is whole cannot be repaired, and says so', async () => {
  for (const at of [64, 100, info.blocks[0].frame + 400]) {
    const r = await run(whole.slice(0, at));
    assert.equal(r.status, 'failed', 'cut at ' + at + ': ' + JSON.stringify({ status: r.status, fixed: r.fixed }));
    assert.match(r.error, /No file/);
  }
});

test('damage in the head of a block: reading picks up again after it', async () => {
  const bad = whole.slice();
  for (let i = 0; i < 12; i++) bad[info.blocks[2].frame + i] ^= 0xa5; // its type and its length
  const look = await R.look(fileOf(bad, 'x.bfza'), kindOf(bad, 'x.bfza'));
  assert.ok(look.problems.some((t) => /damaged at byte/.test(t)), look.problems.join('; '));
  const r = await run(bad);
  assert.equal(r.status, 'repaired', JSON.stringify({ error: r.error }));
  const { files } = await opened(r.bytes), hit = inBlock(2);
  for (const p of Object.keys(MANY)) {
    if (hit.includes(p)) assert.ok(!files[p], p + ' was in that block');
    else assert.deepEqual(files[p] && files[p].data, MANY[p], p);
  }
});

test('the look names the problems without unpacking anything', async () => {
  const before = loads;
  const look = (b) => R.look(fileOf(b, 'x.bfza'), kindOf(b, 'x.bfza'));
  assert.equal((await look(whole)).note, 'Every block and the index are whole');
  assert.deepEqual((await look(whole)).problems, []);
  assert.ok((await look(whole.slice(0, Math.floor(whole.length * 0.55)))).problems.some((t) => /cut off/.test(t)));
  const bad = whole.slice();
  bad[info.blocks[3].frame + 16 + 20 + 9] ^= 0x5a;
  assert.ok((await look(bad)).problems.includes('1 block is damaged'), (await look(bad)).problems.join('; '));
  assert.ok((await look(whole.slice(0, info.info.index))).problems.some((t) => /index is missing/.test(t)), 'cut before the index');
  assert.ok((await look(whole.slice(0, whole.length - 48))).problems.some((t) => /end is missing/.test(t)), 'only the end is gone');
  assert.equal(loads, before, 'zstd was never loaded');
});
