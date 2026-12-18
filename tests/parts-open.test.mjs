// What is inside a part set opens like any file: archives (also ZIP volumes, whose offsets count
// per volume), and media through FFmpeg reading across the parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, make, bytesOf, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/fzstd.js', 'lib/xz.js', 'js/archive.js', 'js/source.js', 'js/lazyfile.js', 'js/parts.js');
const { Archive: A, Source: S, LazyFile: L, Parts: P, fflate } = globalThis;

/** Bytes cut into parts of `size`, each a Source of its own. */
function cut(bytes, size, name) {
  const plan = P.plan(bytes.length, { partSize: size }), names = P.names(name, plan.count);
  return names.map((n, k) => S.ofBytes(n, bytes.slice(k * plan.partSize, Math.min(bytes.length, (k + 1) * plan.partSize))));
}
const readerOf = (src) => ({ size: src.size, read: (a, b) => S.range(src, a, Math.min(b, src.size)) });
function noise(n, seed) { const o = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }

test('a ZIP in .001 parts opens and its entries read back', async () => {
  const files = { 'a.txt': bytesOf('hello '.repeat(5000)), 'sub/b.bin': noise(40000, 3), 'c.json': bytesOf('{"x":1}') };
  const zip = fflate.zipSync(files);
  const set = S.ofParts('pack.zip', cut(zip, Math.ceil(zip.length / 3), 'pack.zip'));
  assert.equal(set.parts.length, 3);
  const a = await A.open(readerOf(set), { name: 'pack.zip' });
  assert.equal(a.count, 3);
  for (const e of a.entries) assert.deepEqual(await a.read(e), files[e.path], e.path);
});

test('ZIP volumes open with their volumes as disks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bx-vols-'));
  const want = { 'a.bin': noise(300000, 7), 'b.txt': bytesOf(Array.from({ length: 20000 }, (_, i) => String(i)).join('\n')) };
  for (const [n, b] of Object.entries(want)) writeFileSync(join(dir, n), b);
  execFileSync('zip', ['-q', '-s', '64k', 'vol.zip', 'a.bin', 'b.txt'], { cwd: dir });
  const srcs = [];
  for (let k = 1; ; k++) { try { const n = 'vol.z' + String(k).padStart(2, '0'); srcs.push(S.ofBytes(n, new Uint8Array(readFileSync(join(dir, n))))); } catch (e) { break; } }
  srcs.push(S.ofBytes('vol.zip', new Uint8Array(readFileSync(join(dir, 'vol.zip')))));
  const disks = [];
  let at = 0;
  for (const s of srcs) { disks.push(at); at += s.size; }
  const a = await A.open(readerOf(S.ofParts('vol.zip', srcs)), { name: 'vol.zip', disks });
  assert.equal(a.count, 2);
  for (const e of a.entries) assert.deepEqual(await a.read(e), want[e.path], e.path);
});

test('the last volume of a split ZIP opened alone asks for the others', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bx-last-'));
  writeFileSync(join(dir, 'a.bin'), noise(200000, 3));
  execFileSync('zip', ['-q', '-s', '64k', 'v.zip', 'a.bin'], { cwd: dir });
  const last = S.ofBytes('v.zip', new Uint8Array(readFileSync(join(dir, 'v.zip'))));
  await assert.rejects(A.open(readerOf(last), { name: 'v.zip' }), /the last volume of a split ZIP \(\.z01 … \.zip\): add the other volumes/);
});

test('a TAR in parts opens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bx-tar-'));
  writeFileSync(join(dir, 'x.bin'), noise(70000, 5));
  writeFileSync(join(dir, 'y.txt'), 'some text\n'.repeat(500));
  execFileSync('tar', ['-cf', 't.tar', 'x.bin', 'y.txt'], { cwd: dir });
  const tar = new Uint8Array(readFileSync(join(dir, 't.tar')));
  const a = await A.open(readerOf(S.ofParts('t.tar', cut(tar, Math.ceil(tar.length / 2), 't.tar'))), { name: 't.tar' });
  assert.deepEqual(a.entries.map((e) => e.path).sort(), ['x.bin', 'y.txt']);
  const x = a.entries.find((e) => e.path === 'x.bin');
  assert.deepEqual(await a.read(x), noise(70000, 5));
});

test('partsSource reads across parts synchronously', () => {
  const all = Uint8Array.from({ length: 10 }, (_, i) => 10 + i);
  const src = (b) => ({ size: b.length, read: (a, c) => b.slice(a, c) });
  const p = L.partsSource([src(all.slice(0, 4)), src(all.slice(4, 8)), src(all.slice(8))]);
  assert.equal(p.size, 10);
  assert.deepEqual(p.read(2, 9), all.slice(2, 9));
  assert.deepEqual(p.read(5, 6), all.slice(5, 6));
});

test('Source.input of a set lists its parts', () => {
  const set = S.ofParts('x', [S.ofBytes('x.001', new Uint8Array(3)), S.ofBytes('x.002', new Uint8Array(2))]);
  assert.equal(set.size, 5);
  const i = S.input(set);
  assert.equal(i.parts.length, 2);
  assert.ok(i.parts.every((p) => p.blob instanceof Blob));
});

test('a video cut in parts reads like the whole video in FFmpeg', async () => {
  const mkv = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'flac']);
  const parts = cut(mkv, Math.ceil(mkv.length / 3), 'clip.mkv').map((s) => ({ size: s.size, read: (a, b) => s.bytes.slice(a, b) }));
  const args = ['-hide_banner', '-v', 'error', '-i', 'in.mkv', '-map', '0', '-f', 'framemd5', 'out.txt'];
  const whole = await moduleFFmpeg(args, { 'in.mkv': mkv }, { read: ['out.txt'] });
  const split = await moduleFFmpeg(args, {}, { read: ['out.txt'], mount: { 'in.mkv': L.partsSource(parts) }, LazyFile: L });
  assert.equal(split.code, 0, split.log);
  assert.ok(whole.files['out.txt'].length > 1000);
  assert.deepEqual(split.files['out.txt'], whole.files['out.txt'], 'every frame and sound packet the same');
});
