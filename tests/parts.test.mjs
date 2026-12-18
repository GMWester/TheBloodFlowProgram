// js/parts.js: part sets recognised by their names, cuts planned by number or size, part names,
// a reader across parts, and ZIP volumes (.z01 … .zip) joined into one ordinary ZIP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { load, concat } from './harness.mjs';

load('js/parts.js');
const { Parts: P } = globalThis;

const it = (name, size) => ({ name, size });
const names = (set) => set.parts.map((p) => p.name);
function bytesPart(b) { return { size: b.length, reads: 0, read(a, c) { this.reads++; return Promise.resolve(b.slice(a, c)); } }; }

test('group recognises numbered sets', () => {
  const g = P.group([it('film.mkv.002', 10), it('film.mkv.001', 10), it('notes.txt', 5), it('film.mkv.003', 4)]);
  assert.equal(g.sets.length, 1);
  const s = g.sets[0];
  assert.equal(s.name, 'film.mkv');
  assert.equal(s.kind, 'numbered');
  assert.deepEqual(names(s), ['film.mkv.001', 'film.mkv.002', 'film.mkv.003']);
  assert.equal(s.complete, true);
  assert.equal(s.uneven, false);
  assert.equal(s.lastFull, false);
  assert.deepEqual(g.rest.map((x) => x.name), ['notes.txt']);

  const gap = P.group([it('a.7z.001', 9), it('a.7z.003', 2)]).sets[0];
  assert.equal(gap.complete, false);
  assert.deepEqual(gap.missing, ['part 2']);

  const lone = P.group([it('b.rar.001', 9)]).sets[0];
  assert.equal(lone.complete, false);
  assert.deepEqual(lone.missing, ['the other parts']);

  assert.equal(P.group([it('x.tar.gz.001', 5), it('x.tar.gz.002', 1)]).sets[0].name, 'x.tar.gz');
  const mixed = P.group([it('p.001', 5), it('p.0002', 1)]);
  assert.ok(!mixed.sets.some((s) => s.parts.length === 2), 'parts with 3 and 4 digits are not one set');
});

test('group recognises ZIP volumes', () => {
  const s = P.group([it('v.zip', 3), it('v.z02', 10), it('v.z01', 10)]).sets[0];
  assert.equal(s.kind, 'zip');
  assert.equal(s.name, 'v.zip');
  assert.deepEqual(names(s), ['v.z01', 'v.z02', 'v.zip']);
  assert.equal(s.complete, true);
  const gap = P.group([it('v.zip', 3), it('v.z01', 10), it('v.z03', 10)]).sets[0];
  assert.deepEqual(gap.missing, ['v.z02']);
  const noEnd = P.group([it('w.z01', 10), it('w.z02', 10)]).sets[0];
  assert.equal(noEnd.complete, false);
  assert.deepEqual(noEnd.missing, ['w.zip']);
  // a lone ZIP is just a ZIP
  assert.equal(P.group([it('plain.zip', 10)]).sets.length, 0);
});

test('gaps are said as ranges, however long', () => {
  assert.deepEqual(P.group([it('photo.2024', 5)]).sets[0].missing, ['parts 1–2023']);
  assert.deepEqual(P.group([it('s.001', 5), it('s.004', 5), it('s.006', 1)]).sets[0].missing, ['parts 2–3', 'part 5']);
});

test('uneven parts and a last part as big as the others are flagged', () => {
  assert.equal(P.group([it('u.001', 10), it('u.002', 9), it('u.003', 4)]).sets[0].uneven, true);
  assert.equal(P.group([it('f.001', 10), it('f.002', 10), it('f.003', 10)]).sets[0].lastFull, true);
});

test('plan cuts by size or by number', () => {
  const MB = 1 << 20;
  let p = P.plan(100e6, { partSize: 25 * MB });
  assert.equal(p.count, 4);
  assert.equal(p.text, '4 parts: 3 of 25 MB and 1 of 20.4 MB');
  p = P.plan(75 * MB, { partSize: 25 * MB });
  assert.equal(p.text, '3 parts of 25 MB');
  p = P.plan(10, { count: 4 });
  assert.equal(p.count, 4);
  assert.equal(p.partSize, 3);
  p = P.plan(5, { partSize: 10 });
  assert.equal(p.count, 1);
  assert.match(p.text, /It is already smaller than 10 bytes: there is nothing to cut/);
  assert.throws(() => P.plan(1e9, { partSize: 1000 }), /9999/);
  assert.throws(() => P.plan(0, { count: 2 }));
  assert.throws(() => P.plan(100, { count: 1 }));
});

test('names keep double extensions and grow to 4 digits', () => {
  assert.deepEqual(P.names('my file.tar.gz', 3), ['my file.tar.gz.001', 'my file.tar.gz.002', 'my file.tar.gz.003']);
  const many = P.names('a', 1200);
  assert.equal(many[0], 'a.0001');
  assert.equal(many[1199], 'a.1200');
});

test('reader reads across parts and asks each part only for what it needs', async () => {
  const all = Uint8Array.from({ length: 15 }, (_, i) => i + 1);
  const parts = [bytesPart(all.slice(0, 5)), bytesPart(all.slice(5, 12)), bytesPart(all.slice(12))];
  const r = P.reader(parts);
  assert.equal(r.size, 15);
  assert.deepEqual(await r.read(3, 14), all.slice(3, 14));
  parts.forEach((p) => { p.reads = 0; });
  assert.deepEqual(await r.read(6, 9), all.slice(6, 9));
  assert.deepEqual(parts.map((p) => p.reads), [0, 1, 0]);
});

test('cut and join give the file back', async () => {
  const all = new Uint8Array(1 << 20).map((_, i) => (i * 31 + (i >> 9)) & 255);
  const plan = P.plan(all.length, { partSize: 300 * 1024 });
  const pieces = [];
  for (let k = 0; k < plan.count; k++) pieces.push(bytesPart(all.slice(k * plan.partSize, Math.min(all.length, (k + 1) * plan.partSize))));
  assert.equal(pieces.length, 4);
  assert.deepEqual(await P.reader(pieces).read(0, all.length), all);
});

test('ZIP volumes join into one ordinary ZIP (also with zip64)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bx-vol-'));
  // noise: it does not pack, so the archive needs several 64 KB volumes
  let x = 12345;
  writeFileSync(join(dir, 'a.bin'), new Uint8Array(300000).map(() => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x & 255; }));
  writeFileSync(join(dir, 'b.bin'), new Uint8Array(100000));
  writeFileSync(join(dir, 'c.txt'), Array.from({ length: 20000 }, (_, i) => String(i)).join('\n'));
  const LIST = 'import zipfile,sys,json,hashlib\nwith zipfile.ZipFile(sys.argv[1]) as z: print(json.dumps({i.filename: hashlib.sha256(z.read(i)).hexdigest() for i in z.infolist()}))';
  for (const extra of [[], ['-fz']]) {
    const tag = extra.length ? 'v64' : 'vol';
    execFileSync('zip', ['-q', '-s', '64k', ...extra, tag + '.zip', 'a.bin', 'b.bin', 'c.txt'], { cwd: dir });
    const vols = [];
    for (let k = 1; ; k++) { try { vols.push(new Uint8Array(readFileSync(join(dir, tag + '.z' + String(k).padStart(2, '0'))))); } catch (e) { break; } }
    vols.push(new Uint8Array(readFileSync(join(dir, tag + '.zip'))));
    assert.ok(vols.length >= 4, tag + ': ' + vols.length + ' volumes');
    const parts = vols.map(bytesPart), disks = [];
    let at = 0;
    for (const v of vols) { disks.push(at); at += v.length; }
    const r = P.reader(parts);
    const j = await P.zipJoin(r, disks);
    assert.equal(j.skip, 4, 'the volume marker is left out');
    const joined = concat(await r.read(j.skip, j.copyTo), j.tail);
    const out = join(dir, tag + '-joined.zip');
    writeFileSync(out, joined);
    const t = spawnSync('unzip', ['-tq', out], { encoding: 'utf8' });
    assert.equal(t.status, 0, tag + ': ' + t.stdout + t.stderr);
    // every entry as the files themselves (Python 3.13 rejects Info-ZIP's own joined file as "overlapped")
    const got = JSON.parse(execFileSync('python3', ['-I', '-c', LIST, out], { encoding: 'utf8' }));
    const want = Object.fromEntries(['a.bin', 'b.bin', 'c.txt'].map((f) => [f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')]));
    assert.deepEqual(got, want, tag + ': every entry is the file it was made from');
  }
});

test('text says sizes the way the page does', () => {
  assert.equal(P.text(25 << 20), '25 MB');
  assert.equal(P.text(12.4 * (1 << 20)), '12.4 MB');
  assert.equal(P.text(4 * (1 << 30)), '4 GB');
  assert.equal(P.text(512 * 1024), '512 KB');
  assert.equal(P.text(10), '10 bytes');
});
