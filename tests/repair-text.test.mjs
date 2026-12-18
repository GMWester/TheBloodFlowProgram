// js/repair-text.js: text files lose the zero bytes a crash left in them (at the end while saving,
// or in the middle of a log); UTF-16 keeps the zeros that belong to its characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, bytesOf, concat } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js', 'js/repair-text.js');
const { RepairText: T, RepairKinds: K } = globalThis;

function fileOf(b, name, opts = {}) {
  const f = { name, size: b.length, read: (a, c) => {
    if (opts.limit && c - a > opts.limit) throw new Error('read ' + (c - a) + ' bytes at once');
    return Promise.resolve(b.slice(a, Math.min(c, b.length)));
  } };
  if (!opts.noSlice) { const blob = new Blob([b]); f.slice = (a, c) => blob.slice(a, c); }
  return f;
}
async function run(b, name, opts) {
  const r = await T.repair(fileOf(b, name, opts), K.identify(b.subarray(0, 1 << 20), name), {});
  if (r.parts) r.bytes = new Uint8Array(await new Blob(r.parts).arrayBuffer());
  return r;
}
function utf16le(s) { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { o[2 * i] = s.charCodeAt(i) & 255; o[2 * i + 1] = s.charCodeAt(i) >> 8; } return o; }
const TEXT = bytesOf(('Ärger mit Umlauten und 😀 Emoji, line ' + 'x'.repeat(20) + '\n').repeat(80)).subarray(0, 5000);

test('zeros at the end are removed', async () => {
  const r = await run(concat(TEXT, new Uint8Array(4096)), 'notes.txt');
  assert.equal(r.status, 'repaired');
  assert.deepEqual(r.bytes, TEXT);
  assert.ok(r.fixed.some((t) => /4096 zero bytes at the end \(left by a crash while saving\) were removed/.test(t)), r.fixed.join('|'));
  assert.match(r.check, /reads as text from start to end/);
});

test('zero runs in the middle of a log are removed', async () => {
  const a = bytesOf('first part of the log\n'.repeat(100)), b = bytesOf('after the restart\n'.repeat(100));
  const r = await run(concat(a, new Uint8Array(1500), b), 'app.log');
  assert.equal(r.status, 'repaired');
  assert.deepEqual(r.bytes, concat(a, b));
  assert.ok(r.fixed.some((t) => /1500 zero bytes in the middle \(left by a crash\) were removed/.test(t)), r.fixed.join('|'));
});

test('UTF-16 text keeps its own zero bytes', async () => {
  const text = concat(new Uint8Array([0xff, 0xfe]), utf16le('Hello, UTF-16 text\r\n'.repeat(30)));
  const r = await run(concat(text, new Uint8Array(64)), 'u16.txt');
  assert.equal(r.status, 'repaired');
  assert.deepEqual(r.bytes, text);
  assert.equal(r.bytes.length % 2, 0);
});

test('clean text is fine', async () => {
  const r = await run(TEXT, 'clean.txt');
  assert.equal(r.status, 'fine');
  assert.match(r.check, /reads as text from start to end/);
});

test('a cut-off JSON file is checked, not changed', async () => {
  const r = await run(bytesOf('{"a":[1,2'), 'a.json');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /never closed/);
  assert.match(r.error, /cannot be completed; it was not changed/);
});

test('a JSON file with zeros in the middle is judged without them', async () => {
  const r = await run(concat(bytesOf('{"a": [1, 2,'), new Uint8Array(20), bytesOf(' 3]}')), 'b.json');
  assert.equal(r.status, 'repaired');
  assert.deepEqual(r.notes, []);
});

test('a 20 MB text works without slice, reading at most 8 MB at once', async () => {
  const big = new Uint8Array(20 << 20);
  for (let i = 0; i < big.length; i++) big[i] = 97 + (i % 26);
  for (let i = 99; i < big.length; i += 100) big[i] = 10;
  const r = await run(concat(big, new Uint8Array(3000)), 'big.log', { noSlice: true, limit: 8 << 20 });
  assert.equal(r.status, 'repaired');
  assert.equal(r.bytes.length, big.length);
  assert.deepEqual(r.bytes.subarray(big.length - 300), big.subarray(big.length - 300));
});

test('look: zeros at the end and in the middle', async () => {
  const b = concat(TEXT, new Uint8Array(100), TEXT, new Uint8Array(4096));
  const l = await T.look(fileOf(b, 'x.txt'), K.identify(b, 'x.txt'));
  assert.ok(l.problems.some((t) => /it ends with 4096 zero bytes/.test(t)), l.problems.join('|'));
  assert.ok(l.problems.some((t) => /it has 100 zero bytes in the middle/.test(t)), l.problems.join('|'));
  const w = await T.look(fileOf(TEXT, 'x.txt'), K.identify(TEXT, 'x.txt'));
  assert.deepEqual(w.problems, []);
  assert.match(w.note, /Reads as text from start to end/);
});
