// Blood Flow Zip Archives (.bfza, BloodZip's format) in js/archive.js: listed from their index, read
// with zstd and BloodFlow's dictionary, whole or in parts, and what a cut-off one still holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, ROOT } from './harness.mjs';

load('lib/fflate.js', 'lib/fzstd.js', 'lib/xz.js', 'lib/zstd.js', 'lib/bfza.js', 'js/archive.js', 'js/source.js', 'js/parts.js');
const { Archive: A, BFZA, ZSTD, Parts: P, Source: S } = globalThis;
const Z = await ZSTD.load(new Uint8Array(readFileSync(join(ROOT, 'lib/zstd.wasm'))));
const D = Z.dictionary(new Uint8Array(readFileSync(join(ROOT, 'lib/bfza.dict'))));
A.useZstd(() => Promise.resolve({ unpack: (data, size, dict) => Z.decompress(data, size, dict ? D : undefined) }));

const enc = (s) => new TextEncoder().encode(s);
function noise(n, seed) { const o = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }
const GPL = 'This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; version 2 of the License.\n';
async function make(files, folders = [], opts = {}) {
  const chunks = [];
  const entries = folders.map((p) => ({ path: p, kind: 'folder' })).concat(Object.entries(files).map(([path, b]) => ({ path, kind: 'file', size: b.length, modified: 1700000000000, mode: 0, read: (x, y) => Promise.resolve(b.subarray(x, y)) })));
  await BFZA.make(entries, { setting: 'balanced', pack: (raw, level, dict) => Z.compress(raw, level, dict ? D : undefined), sink: (b) => { chunks.push(b.slice()); return Promise.resolve(); }, ...opts });
  const out = new Uint8Array(chunks.reduce((t, c) => t + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
const readerOf = (b) => ({ size: b.length, read: (x, y) => Promise.resolve(b.subarray(x, Math.min(y, b.length))) });

test('sniffs a .bfza by its first bytes', () => {
  const head = new Uint8Array(64);
  head.set([0x89, 0x42, 0x46, 0x5a, 0x41, 0x0d, 0x0a, 0x1a]);
  assert.equal(A.sniff(head, 'anything.bin'), 'bfza');
});

test('opens a .bfza and reads every file exactly, with its folders', async () => {
  const files = { 'readme.txt': enc(GPL.repeat(20)), 'docs/a.json': enc('{"key":"value","n":1}\n'.repeat(2500)), 'docs/deep/b.bin': noise(300000, 7) };
  const bytes = await make(files, ['docs', 'docs/deep', 'empty']);
  const a = await A.open(readerOf(bytes), { name: 'pack.bfza' });
  assert.equal(a.kind, 'bfza');
  assert.deepEqual(a.entries.filter((e) => e.dir).map((e) => e.path).sort(), ['docs/', 'docs/deep/', 'empty/']);
  const fileEntries = a.entries.filter((e) => !e.dir);
  assert.deepEqual(fileEntries.map((e) => e.path).sort(), Object.keys(files).sort());
  for (const e of fileEntries) assert.deepEqual(await a.read(e), files[e.path], e.path);
  assert.equal(fileEntries.find((e) => e.path === 'docs/deep/b.bin').name, 'b.bin');
  assert.equal(a.info.setting, 'balanced');
  assert.deepEqual(a.info.problems, []);
});

test('small files packed with BloodFlow\'s dictionary read back', async () => {
  const files = { 'LICENSE': enc(GPL.repeat(8)), 'notes.txt': enc(GPL.slice(0, 120)) };
  const bytes = await make(files);
  const raw = await BFZA.open(readerOf(bytes), { unpack: (d, s, dict) => Z.decompress(d, s, dict ? D : undefined) });
  assert.ok(raw.blocks.some((b) => b.method === 2), 'the dictionary was used');
  const a = await A.open(readerOf(bytes), { name: 'small.bfza' });
  for (const e of a.entries) assert.deepEqual(await a.read(e), files[e.path], e.path);
});

test('a .bfza in parts opens through a part set, in any order', async () => {
  const files = { 'a.txt': enc('hello '.repeat(20000)), 'sub/b.bin': noise(200000, 3) };
  const bytes = await make(files, ['sub']);
  const third = Math.ceil(bytes.length / 3);
  const parts = [2, 0, 1].map((k) => S.ofBytes('pack.bfza.00' + (k + 1), bytes.slice(k * third, Math.min(bytes.length, (k + 1) * third))));
  const set = P.group(parts).sets[0];
  assert.equal(set.name, 'pack.bfza');
  const src = S.ofParts(set.name, set.parts);
  const a = await A.open({ size: src.size, read: (x, y) => S.range(src, x, Math.min(y, src.size)) }, { name: set.name });
  assert.equal(a.kind, 'bfza');
  for (const e of a.entries.filter((x) => !x.dir)) assert.deepEqual(await a.read(e), files[e.path], e.path);
});

test('a cut-off .bfza lists its complete files and notes the missing ones', async () => {
  const files = {};
  for (let i = 0; i < 8; i++) files['f' + i + '.bin'] = noise(200000, 100 + i);
  const whole = await make(files, [], { block: 65536 });
  const a = await A.open(readerOf(whole.slice(0, Math.floor(whole.length * 0.55))), { name: 'cut.bfza' });
  assert.ok(a.info.problems.some((p) => /cut off/.test(p)), a.info.problems.join('; '));
  const lost = a.entries.filter((e) => e.note), whole2 = a.entries.filter((e) => !e.note && !e.dir);
  assert.ok(lost.length > 0 && whole2.length > 0);
  assert.match(lost[0].note, /missing/);
  for (const e of whole2) assert.deepEqual(await a.read(e), files[e.path], e.path);
});

test('the message for a file it does not know names BFZA among the kinds', async () => {
  await assert.rejects(A.open(readerOf(new Uint8Array(600)), { name: 'x.qqq' }), /BFZA/);
});
