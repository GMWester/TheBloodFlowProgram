// js/repair-archives.js: .gz (also .tar.gz) and .tar archives. A cut-off or damaged one keeps
// everything up to the damage, written out as a proper file; results are checked with the
// system's gzip and tar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, concat } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js', 'js/repair-archives.js');
const { RepairArchives: A, RepairKinds: K } = globalThis;

const DIR = mkdtempSync(join(tmpdir(), 'bre-arc-'));
const SRC = join(DIR, 'src');
mkdirSync(SRC);
function pattern(n, s) { const o = new Uint8Array(n); let x = s; for (let i = 0; i < n; i++) { if ((i & 63) === 0) x = (x * 1103515245 + 12345) >>> 0; o[i] = (i * s + (x >>> 24)) & 255; } return o; }
function noise(n, seed) { const o = new Uint8Array(n); let x = seed >>> 0 || 1; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }
const NAMES = ['f1.bin', 'f2.bin', 'f3.bin', 'f4.bin', 'f5.bin'];
const SIZES = [40000, 300000, 2000000, 700000, 120000];
const DATA = {};
NAMES.forEach((n, i) => { DATA[n] = pattern(SIZES[i], 3 + 2 * i); writeFileSync(join(SRC, n), DATA[n]); });
mkdirSync(join(SRC, 'big'));
for (let i = 0; i < 5; i++) writeFileSync(join(SRC, 'big', 'n' + i + '.raw'), noise(4 << 20, 7 + i));
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: DIR, maxBuffer: 1 << 28 });
sh('tar', ['-cf', 'all.tar', '-C', SRC, ...NAMES]);
sh('sh', ['-c', 'gzip -c all.tar > all.tar.gz && gzip -c src/f3.bin > f3.bin.gz && gzip -c src/f1.bin > f1.gz && gzip -c src/f2.bin > f2.gz && cat f1.gz f2.gz > two.gz']);
sh('tar', ['-cf', 'big.tar', '-C', join(SRC, 'big'), 'n0.raw', 'n1.raw', 'n2.raw', 'n3.raw', 'n4.raw']);
sh('sh', ['-c', 'gzip -1 -c big.tar > big.tar.gz']);
const bytes = (n) => new Uint8Array(readFileSync(join(DIR, n)));

function fileOf(b, name, opts = {}) {
  const f = { name, size: b.length, read: (a, c) => {
    if (opts.limit && c - a > opts.limit) throw new Error('read ' + (c - a) + ' bytes at once');
    return Promise.resolve(b.slice(a, Math.min(c, b.length)));
  } };
  if (!opts.noSlice) { const blob = new Blob([b]); f.slice = (a, c) => blob.slice(a, c); }
  return f;
}
async function run(which, b, name, opts) {
  const r = await A[which].repair(fileOf(b, name, opts), K.identify(b.subarray(0, 1 << 20), name), {});
  if (r.parts) r.bytes = new Uint8Array(await new Blob(r.parts).arrayBuffer());
  return r;
}
function repaired(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed, lost: r.lost })); return r; }
let n = 0;
function save(b, ext) { const p = join(DIR, 'out' + (++n) + '.' + ext); writeFileSync(p, b); return p; }
/** The system tool's verdict: '' when it reads the file without a complaint. */
function ok(cmd, args) { const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 }); return r.status === 0 ? '' : (r.stderr || r.stdout || 'exit ' + r.status).trim().slice(0, 300); }
function listTar(p, z) { return execFileSync('tar', [z ? '-tzf' : '-tf', p], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
function extract(p, z) {
  const d = join(DIR, 'x' + (++n));
  mkdirSync(d);
  execFileSync('tar', [z ? '-xzf' : '-xf', p, '-C', d]);
  return (name) => new Uint8Array(readFileSync(join(d, name)));
}
/** Where a member's header starts in a tar. */
function headerAt(tar, name) {
  for (let p = 0; p + 512 <= tar.length;) {
    const nm = String.fromCharCode(...tar.subarray(p, p + 100)).replace(/\0.*$/, '');
    const size = parseInt(String.fromCharCode(...tar.subarray(p + 124, p + 136)).replace(/\0.*$/, '').trim(), 8) || 0;
    if (nm === name) return p;
    p += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error('no ' + name);
}

test('a whole .tar.gz and .tar are fine', async () => {
  const g = await run('gzip', bytes('all.tar.gz'), 'all.tar.gz');
  assert.equal(g.status, 'fine', JSON.stringify(g));
  assert.match(g.check, /unpacks to the end and matches its checksum/);
  const t = await run('tar', bytes('all.tar'), 'all.tar');
  assert.equal(t.status, 'fine', JSON.stringify(t));
  assert.match(t.check, /every one of its 5 files has a correct header/);
});

test('a .gz cut off at 60 % keeps what could be unpacked', async () => {
  const g = bytes('f3.bin.gz');
  const r = repaired(await run('gzip', g.slice(0, Math.floor(g.length * 0.6)), 'f3.bin.gz'));
  const p = save(r.bytes, 'gz');
  assert.equal(ok('gzip', ['-t', p]), '');
  const out = new Uint8Array(execFileSync('gzip', ['-dc', p], { maxBuffer: 1 << 28 }));
  assert.ok(out.length > DATA['f3.bin'].length * 0.5 && out.length < DATA['f3.bin'].length, String(out.length));
  assert.deepEqual(out, DATA['f3.bin'].subarray(0, out.length), 'what is kept is exactly the start');
  assert.ok(r.fixed.some((t) => /it was cut off; the [\d.]+ MB that could be unpacked were packed again as a proper \.gz/.test(t)), r.fixed.join('|'));
  assert.equal(r.ext, 'gz');
});

test('a .tar.gz cut off ends with a proper tar', async () => {
  const g = bytes('all.tar.gz');
  const r = repaired(await run('gzip', g.slice(0, Math.floor(g.length * 0.6)), 'all.tar.gz'));
  assert.equal(r.ext, 'tar.gz');
  const p = save(r.bytes, 'tar.gz');
  assert.equal(ok('tar', ['-tzf', p]), '');
  const names = listTar(p, true);
  assert.ok(names.length >= 2 && names.length < 5, names.join(','));
  assert.deepEqual(names, NAMES.slice(0, names.length));
  const get = extract(p, true);
  for (const nm of names) assert.deepEqual(get(nm), DATA[nm], nm);
  assert.ok(r.lost.some((t) => t === NAMES[names.length] + ' was cut off and was left out'), r.lost.join('|'));
});

test('a .tar cut off keeps every complete file', async () => {
  const t = bytes('all.tar');
  const r = repaired(await run('tar', t.slice(0, Math.floor(t.length * 0.6)), 'all.tar'));
  const p = save(r.bytes, 'tar');
  assert.equal(ok('tar', ['-tf', p]), '');
  const names = listTar(p);
  assert.deepEqual(names, ['f1.bin', 'f2.bin']);
  const get = extract(p);
  for (const nm of names) assert.deepEqual(get(nm), DATA[nm], nm);
  assert.ok(r.lost.some((x) => x === 'f3.bin was cut off and was left out'), r.lost.join('|'));
  assert.ok(r.fixed.some((x) => /it was cut off; the 2 complete files were kept and it has a proper end now/.test(x)), r.fixed.join('|'));
});

test('a damaged tar header in the middle is skipped', async () => {
  const t = bytes('all.tar').slice();
  const h = headerAt(t, 'f3.bin');
  for (let i = 0; i < 160; i++) t[h + i] = (i * 37 + 11) & 255;
  const r = repaired(await run('tar', t, 'all.tar'));
  const p = save(r.bytes, 'tar');
  assert.equal(ok('tar', ['-tf', p]), '');
  assert.deepEqual(listTar(p), ['f1.bin', 'f2.bin', 'f4.bin', 'f5.bin']);
  const get = extract(p);
  for (const nm of ['f1.bin', 'f2.bin', 'f4.bin', 'f5.bin']) assert.deepEqual(get(nm), DATA[nm], nm);
  assert.ok(r.lost.some((x) => /1 file was lost where the archive was damaged/.test(x)), r.lost.join('|'));
});

test('two gzip members are read one after the other', async () => {
  const r = await run('gzip', bytes('two.gz'), 'two.gz');
  assert.equal(r.status, 'fine', JSON.stringify(r));
});

test('junk after the end of a .gz is taken off; zeros are padding', async () => {
  const g = bytes('f1.gz');
  const r = repaired(await run('gzip', concat(g, new Uint8Array(300).fill(0x41)), 'f1.gz'));
  assert.deepEqual(r.bytes, g);
  assert.ok(r.fixed.some((t) => /300 bytes of junk after the end were removed/.test(t)), r.fixed.join('|'));
  const z = await run('gzip', concat(g, new Uint8Array(4096)), 'f1.gz');
  assert.equal(z.status, 'fine', JSON.stringify(z));
});

test('a .gz whose checksum does not match is not changed', async () => {
  const g = bytes('f3.bin.gz').slice();
  g[g.length - 7] ^= 0xff;
  const r = await run('gzip', g, 'f3.bin.gz');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /does not match its checksum/);
});

test('works without slice, reading pieces of at most 8 MB', async () => {
  const t = bytes('big.tar');
  assert.ok(t.length > 20e6);
  const r = repaired(await run('tar', t.slice(0, t.length - (6 << 20)), 'big.tar', { noSlice: true, limit: 8 << 20 }));
  assert.equal(ok('tar', ['-tf', save(r.bytes, 'tar')]), '');
  const g = bytes('big.tar.gz');
  const z = repaired(await run('gzip', g.slice(0, g.length - (6 << 20)), 'big.tar.gz', { noSlice: true, limit: 8 << 20 }));
  const p = save(z.bytes, 'tar.gz');
  assert.equal(ok('tar', ['-tzf', p]), '');
  assert.deepEqual(listTar(p, true), ['n0.raw', 'n1.raw', 'n2.raw']);
});

test('look: problems in words, and a note when whole', async () => {
  const g = bytes('f3.bin.gz');
  const cut = g.slice(0, Math.floor(g.length * 0.6));
  const l = await A.gzip.look(fileOf(cut, 'f3.bin.gz'), K.identify(cut, 'f3.bin.gz'));
  assert.ok(l.problems.some((x) => /it is cut off/.test(x)), l.problems.join('|'));
  const w = await A.gzip.look(fileOf(g, 'f3.bin.gz'), K.identify(g, 'f3.bin.gz'));
  assert.deepEqual(w.problems, []);
  assert.match(w.note, /Unpacks to the end and matches its checksum/);
  const t = bytes('all.tar');
  const tl = await A.tar.look(fileOf(t.slice(0, 900000), 'all.tar'), K.identify(t, 'all.tar'));
  assert.ok(tl.problems.some((x) => /it is cut off: f3\.bin is incomplete/.test(x)), tl.problems.join('|'));
});
