// js/repair-zip.js: ZIP archives and everything built on them (Word, Excel, PowerPoint,
// OpenDocument, EPUB, APK, JAR …). Every entry that survived is kept byte for byte and checked
// against its CRC-32; the table of contents is written again. Results are tested with Info-ZIP's
// `unzip -t` (it unpacks every entry and checks its CRC) and Python's zipfile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { load, bytesOf, concat } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js', 'js/repair-zip.js');
const { RepairZip: Z, RepairKinds: K } = globalThis;

const DIR = mkdtempSync(join(tmpdir(), 'bre-zip-'));
const SRC = join(DIR, 'src');
const sha = (b) => createHash('sha256').update(b).digest('hex');
function put(name, bytes) { const p = join(SRC, name); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, bytes); return bytes; }
const pattern = (n, s) => new Uint8Array(n).map((_, i) => (i * s + (i >> 7) + ((i * i) >> 11)) & 255);
function noise(n, seed) { const o = new Uint8Array(n); let x = seed >>> 0 || 1; for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }
const FILES = {
  'a.txt': put('a.txt', bytesOf('A line of text that compresses well, number '.repeat(1500))),
  'b.bin': put('b.bin', pattern(300000, 7)),
  'c.raw': put('c.raw', noise(100000, 3)),
  'ünïcode.txt': put('ünïcode.txt', bytesOf('names in UTF-8\n'.repeat(20))),
};
put('docx/[Content_Types].xml', bytesOf('<Types>' + 'x'.repeat(2000) + '</Types>'));
put('docx/word/document.xml', bytesOf('<w:document>' + 'text '.repeat(8000) + '</w:document>'));
put('docx/word/media/image1.png', noise(60000, 9));
put('odt/mimetype', bytesOf('application/vnd.oasis.opendocument.text'));
put('odt/content.xml', bytesOf('<office:document-content>' + 'para '.repeat(6000) + '</office:document-content>'));
put('odt/META-INF/manifest.xml', bytesOf('<manifest/>'));
put('odt/Pictures/p.png', noise(30000, 5));
for (let i = 0; i < 5; i++) put('big/part' + i + '.raw', noise(4 << 20, 11 + i));

const PY = String.raw`
import zipfile, sys, os
d = sys.argv[1]; s = os.path.join(d, 'src')
def add(z, arc, path, method=zipfile.ZIP_DEFLATED, z64=False):
    with open(os.path.join(s, path), 'rb') as f: data = f.read()
    info = zipfile.ZipInfo(arc, (2024, 5, 17, 12, 30, 0)); info.compress_type = method
    with z.open(info, 'w', force_zip64=z64) as w: w.write(data)
basic = [('a.txt', zipfile.ZIP_DEFLATED), ('b.bin', zipfile.ZIP_DEFLATED), ('c.raw', zipfile.ZIP_STORED), ('ünïcode.txt', zipfile.ZIP_DEFLATED)]
with zipfile.ZipFile(os.path.join(d, 'basic.zip'), 'w') as z:
    for n, m in basic: add(z, n, n, m)
    z.comment = b'an archive comment'
class Pipe:
    def __init__(self, f): self.f = f
    def write(self, b): return self.f.write(b)
    def flush(self): self.f.flush()
with open(os.path.join(d, 'dd.zip'), 'wb') as raw:
    with zipfile.ZipFile(Pipe(raw), 'w') as z:
        for n, m in basic: add(z, n, n, m)
with zipfile.ZipFile(os.path.join(d, 'z64.zip'), 'w') as z:
    for n, m in basic[:3]: add(z, n, n, m, True)
with zipfile.ZipFile(os.path.join(d, 'docx.zip'), 'w') as z:
    add(z, '[Content_Types].xml', 'docx/[Content_Types].xml'); add(z, 'word/document.xml', 'docx/word/document.xml'); add(z, 'word/media/image1.png', 'docx/word/media/image1.png', zipfile.ZIP_STORED)
with zipfile.ZipFile(os.path.join(d, 'odt.zip'), 'w') as z:
    add(z, 'mimetype', 'odt/mimetype', zipfile.ZIP_STORED); add(z, 'content.xml', 'odt/content.xml'); add(z, 'META-INF/manifest.xml', 'odt/META-INF/manifest.xml'); add(z, 'Pictures/p.png', 'odt/Pictures/p.png', zipfile.ZIP_STORED)
with zipfile.ZipFile(os.path.join(d, 'big.zip'), 'w') as z:
    for i in range(5): add(z, 'part%d.raw' % i, 'big/part%d.raw' % i, zipfile.ZIP_STORED)
with zipfile.ZipFile(os.path.join(d, 'many.zip'), 'w', zipfile.ZIP_STORED) as z:
    for i in range(70000): z.writestr(zipfile.ZipInfo('f/%05d.txt' % i, (2024, 1, 1, 0, 0, 0)), b'x%d' % i)
`;
execFileSync('python3', ['-I', '-c', PY, DIR]);
execFileSync('zip', ['-q', '-P', 'secret', join(DIR, 'locked.zip'), 'a.txt', 'b.bin', 'c.raw'], { cwd: SRC });
const zipOf = (n) => new Uint8Array(readFileSync(join(DIR, n)));

/** Every entry of a ZIP as Python reads it: { name: sha256 } (throws when it cannot). */
const LIST = String.raw`
import zipfile, sys, json, hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
    pw = sys.argv[2].encode() if len(sys.argv) > 2 else None
    print(json.dumps({i.filename: hashlib.sha256(z.read(i, pwd=pw)).hexdigest() for i in z.infolist()}))
`;
let n = 0;
function save(bytes) { const p = join(DIR, 'out' + (++n) + '.zip'); writeFileSync(p, bytes); return p; }
function entries(bytes, pw) { return JSON.parse(execFileSync('python3', ['-I', '-c', LIST, save(bytes), ...(pw ? [pw] : [])], { encoding: 'utf8', maxBuffer: 1 << 26 })); }
/** Info-ZIP's test of every entry: '' when it finds nothing wrong. */
function unzipT(bytes, pw) {
  const r = spawnSync('unzip', ['-tq', ...(pw ? ['-P', pw] : []), save(bytes)], { encoding: 'utf8' });
  return r.status === 0 && /No errors detected/.test(r.stdout) ? '' : (r.stdout + r.stderr).trim().slice(0, 400);
}
function fileOf(bytes, name, opts = {}) {
  const f = { name, size: bytes.length, read: (a, b) => {
    if (opts.limit && b - a > opts.limit) throw new Error('read ' + (b - a) + ' bytes at once');
    return Promise.resolve(bytes.slice(a, Math.min(b, bytes.length)));
  } };
  if (!opts.noSlice) { const blob = new Blob([bytes]); f.slice = (a, b) => blob.slice(a, b); }
  return f;
}
async function repair(bytes, name, opts) {
  const f = fileOf(bytes, name, opts);
  const r = await Z.repair(f, K.identify(bytes.subarray(0, 1 << 20), name), {});
  if (r.parts) r.bytes = new Uint8Array(await new Blob(r.parts).arrayBuffer());
  return r;
}
function repaired(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed, lost: r.lost })); return r; }
/** Where an entry's data starts and ends in a ZIP, read from its own table of contents. */
function where(bytes, name) {
  const r = JSON.parse(execFileSync('python3', ['-I', '-c', String.raw`
import zipfile, sys, json
with zipfile.ZipFile(sys.argv[1]) as z:
    i = z.getinfo(sys.argv[2]); print(json.dumps([i.header_offset, i.compress_size]))`, save(bytes), name], { encoding: 'utf8' }));
  return { local: r[0], data: r[0] + 30 + bytes[r[0] + 26] + (bytes[r[0] + 27] << 8) + bytes[r[0] + 28] + (bytes[r[0] + 29] << 8), csize: r[1] };
}
const ALL = Object.fromEntries(Object.entries(FILES).map(([k, v]) => [k, sha(v)]));

test('a whole ZIP is fine', async () => {
  const r = await repair(zipOf('basic.zip'), 'basic.zip');
  assert.equal(r.status, 'fine', JSON.stringify(r));
  assert.match(r.check, /every one of its 4 entries is complete and matches its checksum/);
});

test('a ZIP cut off at 70 % keeps every entry before the cut', async () => {
  const whole = zipOf('basic.zip');
  const cutAt = where(whole, 'c.raw').data + 5000;
  const r = repaired(await repair(whole.slice(0, cutAt), 'basic.zip'));
  assert.equal(unzipT(r.bytes), '');
  assert.deepEqual(entries(r.bytes), { 'a.txt': ALL['a.txt'], 'b.bin': ALL['b.bin'] });
  assert.ok(r.lost.some((t) => /c\.raw was cut off/.test(t)), r.lost.join('|'));
  assert.ok(r.fixed.some((t) => /table of contents was missing/.test(t)), r.fixed.join('|'));
});

test('a ZIP with data descriptors and no table of contents is rebuilt', async () => {
  const whole = zipOf('dd.zip');
  assert.equal(whole[6] & 8, 8, 'the fixture has its sizes after the data');
  const r = repaired(await repair(whole.slice(0, whole.length - 60), 'dd.zip'));
  assert.equal(unzipT(r.bytes), '');
  assert.deepEqual(entries(r.bytes), ALL);
});

test('a damaged entry in the middle is left out and named', async () => {
  const whole = zipOf('basic.zip');
  const bad = whole.slice();
  const b = where(whole, 'b.bin');
  for (let i = 0; i < 32; i++) bad[b.data + Math.floor(b.csize / 2) + i] ^= 0xa5;
  const r = repaired(await repair(bad, 'basic.zip'));
  assert.equal(unzipT(r.bytes), '');
  const e = entries(r.bytes);
  assert.equal(e['b.bin'], undefined);
  assert.equal(e['a.txt'], ALL['a.txt']);
  assert.equal(e['c.raw'], ALL['c.raw']);
  assert.ok(r.lost.some((t) => /b\.bin was damaged/.test(t)), r.lost.join('|'));
});

test('junk in front is removed', async () => {
  const junk = new Uint8Array(1000).map((_, i) => (i * 29) & 255);
  const r = repaired(await repair(concat(junk, zipOf('basic.zip')), 'a.zip'));
  assert.equal(unzipT(r.bytes), '');
  assert.deepEqual(entries(r.bytes), ALL);
  assert.ok(r.fixed.some((t) => /1000 bytes of junk before the start were removed/.test(t)), r.fixed.join('|'));
});

test('zip64 entries are read, and zip64 records written when they are needed', async () => {
  const z = zipOf('z64.zip');
  // (no UTF-8 name here: UnZip 6.0 warns about those in zip64 entries even in the original)
  const r = repaired(await repair(z.slice(0, z.length - 100), 'z64.zip'));
  assert.equal(unzipT(r.bytes), '');
  assert.deepEqual(entries(r.bytes), { 'a.txt': ALL['a.txt'], 'b.bin': ALL['b.bin'], 'c.raw': ALL['c.raw'] });
  // 70,000 entries do not fit the old end record: the rebuilt one needs zip64 records
  const many = zipOf('many.zip');
  const m = repaired(await repair(many.slice(0, many.length - 3000000), 'many.zip'));
  assert.equal(unzipT(m.bytes), '');
  // only the table of contents was cut: every entry survived, and 70,000 needs zip64 end records
  assert.equal(Object.keys(entries(m.bytes)).length, 70000);
  const tail = m.bytes.subarray(m.bytes.length - 200);
  assert.ok(Buffer.from(tail).includes(Buffer.from([0x50, 0x4b, 6, 6])), 'a zip64 end record');
  assert.ok(m.fixed.some((t) => /written again from the 70000 entries/.test(t)), m.fixed.join('|'));
});

test('locked entries are kept, unchecked', async () => {
  const z = zipOf('locked.zip');
  const r = repaired(await repair(z.slice(0, z.length - 40), 'locked.zip'));
  assert.ok(r.notes.some((t) => /3 entries are locked with a password/.test(t)), r.notes.join('|'));
  assert.equal(unzipT(r.bytes, 'secret'), '');
  assert.deepEqual(entries(r.bytes, 'secret'), { 'a.txt': ALL['a.txt'], 'b.bin': ALL['b.bin'], 'c.raw': ALL['c.raw'] });
});

test('an OpenDocument file keeps mimetype first and stored', async () => {
  const z = zipOf('odt.zip');
  const r = repaired(await repair(z.slice(0, where(z, 'Pictures/p.png').data + 100), 'letter.odt'));
  assert.equal(String.fromCharCode(...r.bytes.subarray(30, 38)), 'mimetype');
  assert.equal(r.bytes[8] | (r.bytes[9] << 8), 0, 'stored');
  assert.equal(unzipT(r.bytes), '');
  assert.ok(r.lost.some((t) => /Pictures\/p\.png was cut off/.test(t)));
});

test('the main part lost is said', async () => {
  const z = zipOf('docx.zip');
  const bad = z.slice();
  const d = where(z, 'word/document.xml');
  for (let i = 0; i < 64; i++) bad[d.data + 40 + i] ^= 0x5a;
  const r = repaired(await repair(bad, 'report.docx'));
  assert.equal(unzipT(r.bytes), '');
  assert.ok(r.notes.some((t) => /main part \(word\/document\.xml\) was lost, so Word cannot open/.test(t)), r.notes.join('|'));
});

test('works without slice, reading pieces of at most 8 MB', async () => {
  const z = zipOf('big.zip');
  assert.ok(z.length > 20e6);
  const r = repaired(await repair(z.slice(0, z.length - (6 << 20)), 'big.zip', { noSlice: true, limit: 8 << 20 }));
  assert.equal(unzipT(r.bytes), '');
  assert.equal(Object.keys(entries(r.bytes)).length, 3);
});

test('look: a cut-off ZIP and a whole one', async () => {
  const z = zipOf('basic.zip');
  const cut = z.slice(0, Math.floor(z.length * 0.7));
  const l = await Z.look(fileOf(cut, 'basic.zip'), K.identify(cut, 'basic.zip'));
  assert.ok(l.problems.some((t) => /table of contents is missing/.test(t)), l.problems.join('|'));
  const w = await Z.look(fileOf(z, 'basic.zip'), K.identify(z, 'basic.zip'));
  assert.deepEqual(w.problems, []);
  assert.match(w.note, /table of contents is whole/);
});
