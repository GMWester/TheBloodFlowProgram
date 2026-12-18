// Any file through js/repair.js: what it is comes first (before the media detection), documents
// and archives go to their own repairs, kinds without one are checked and left alone, programs
// under another name and pages saved instead of a download are explained, and media still go to
// the media repair.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, make, playErrors, bytesOf, concat, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/bfdoc.js', 'js/engine.js', 'js/repair-mp4.js', 'js/repair-pictures.js', 'js/repair-sound.js', 'js/repair-hidden.js',
  'js/flate.js', 'js/repair-kinds.js', 'js/repair-zip.js', 'js/repair-archives.js', 'js/repair-text.js', 'js/repair-pdf.js', 'js/repair.js');
const { Repair, Engine, fflate } = globalThis;

const engine = {
  run: async (args, files, opts) => {
    const mem = {};
    for (const [k, v] of Object.entries(files || {})) mem[k] = v instanceof Uint8Array ? v : v.blob ? new Uint8Array(await v.blob.arrayBuffer()) : v;
    const o = Object.assign({}, opts || {});
    if (o.onProgress) o.onProgressRaw = (p) => { const t = +p.out_time_us || +p.out_time_ms || 0; o.onProgress(o.duration > 0 ? Math.max(0, Math.min(1, t / 1e6 / o.duration)) : -1, p); };
    return moduleFFmpeg(args, mem, o);
  },
  parseInfo: Engine.parseInfo,
  lastError: Engine.lastError,
};
function fileOf(bytes, name) {
  const blob = new Blob([bytes]);
  return { name, size: bytes.length, read: (a, b) => Promise.resolve(bytes.subarray(a, Math.min(b, bytes.length))), slice: (a, b) => blob.slice(a, b), input: bytes };
}
async function run(bytes, name) {
  const r = await Repair.run(fileOf(bytes, name), { engine, deep: true, reencode: true });
  if (r.blob) r.bytes = new Uint8Array(await r.blob.arrayBuffer());
  return r;
}
const look = (bytes, name) => Repair.look(fileOf(bytes, name), { engine });
function repaired(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed, lost: r.lost })); return r; }

const DIR = mkdtempSync(join(tmpdir(), 'bre-files-'));
let n = 0;
function save(b, ext) { const p = join(DIR, 'f' + (++n) + '.' + ext); writeFileSync(p, b); return p; }
function noise(len, seed) { const o = new Uint8Array(len); let x = seed >>> 0 || 1; for (let i = 0; i < len; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; } return o; }
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
function pdf(extra = '') {
  const parts = [latin('%PDF-1.4\n')], off = {};
  let at = parts[0].length;
  const add = (num, body) => { const b = latin(`${num} 0 obj\n${body}\nendobj\n`); off[num] = at; parts.push(b); at += b.length; };
  const content = fflate.zlibSync(latin('BT /F1 24 Tf 72 700 Td (Hello) Tj ET'));
  add(1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const head = latin(`2 0 obj\n<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`), tail = latin('\nendstream\nendobj\n');
  off[2] = at; parts.push(head, content, tail); at += head.length + content.length + tail.length;
  let kids = 3;
  if (extra === 'jpeg') {
    const jpg = make('jpg', ['-f', 'lavfi', '-i', 'testsrc=size=32x32', '-frames:v', '1']);
    const h = latin(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width 32 /Height 32 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
    off[5] = at; parts.push(h, jpg, tail); at += h.length + jpg.length + tail.length;
  }
  add(3, `<< /Type /Page /Parent 4 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 2 0 R >>`);
  add(4, `<< /Type /Pages /Kids [${kids} 0 R] /Count 1 >>`);
  add(6, '<< /Type /Catalog /Pages 4 0 R >>');
  const xref = at, nums = [1, 2, 3, 4, 5, 6];
  let t = 'xref\n0 7\n0000000000 65535 f\r\n';
  for (const k of nums) t += off[k] !== undefined ? String(off[k]).padStart(10, '0') + ' 00000 n\r\n' : '0000000000 00000 f\r\n';
  parts.push(latin(t + `trailer\n<< /Size 7 /Root 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return concat(...parts);
}
/** A Windows program: DOS header, PE header, one section. */
function pe() {
  const b = new Uint8Array(0x400 + 4096), le = (v, at, n) => { for (let i = 0; i < n; i++) b[at + i] = (v >>> (8 * i)) & 255; };
  b.set(latin('MZ'), 0); le(0x80, 60, 4); b.set(latin('PE\0\0'), 0x80); le(0x14c, 0x84, 2); le(1, 0x86, 2); le(224, 0x94, 2); le(0x102, 0x96, 2);
  le(0x10b, 0x98, 2); le(16, 0x98 + 92, 4); const sec = 0x98 + 224; b.set(latin('.text'), sec); le(4096, sec + 16, 4); le(0x400, sec + 20, 4);
  return b;
}
execFileSync('python3', ['-I', '-c', `import sqlite3; c=sqlite3.connect('${join(DIR, 'a.sqlite')}'); c.execute('create table t(a,b)'); c.executemany('insert into t values(?,?)', [(i, 'row %d ' % i * 5) for i in range(3000)]); c.commit(); c.close()`]);
const SQLITE = new Uint8Array(readFileSync(join(DIR, 'a.sqlite')));

test('a cut-off Word document is repaired', async () => {
  const docx = fflate.zipSync({ '[Content_Types].xml': bytesOf('<Types/>'), 'word/document.xml': bytesOf('<w:document>' + 'words '.repeat(20000) + '</w:document>'), 'word/media/image1.png': [noise(80000, 4), { level: 0 }] });
  const r = repaired(await run(docx.slice(0, Math.floor(docx.length * 0.7)), 'report.docx'));
  assert.equal(r.name, 'report (repaired).docx');
  const t = spawnSync('unzip', ['-tq', save(r.bytes, 'docx')], { encoding: 'utf8' });
  assert.equal(t.status, 0, t.stdout + t.stderr);
});

test('a PDF named .docx gets its right name', async () => {
  const b = pdf();
  const r = repaired(await run(b, 'report.docx'));
  assert.equal(r.fixed[0], 'it is a PDF document but was named .docx');
  assert.equal(r.name, 'report (repaired).pdf');
  assert.deepEqual(r.bytes, b);
});

test('an .exe named .pdf is a warning, not renamed', async () => {
  const r = await run(pe(), 'invoice.pdf');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /This is a Windows program \(\.exe\), not a PDF document\. Programs named as documents are a common trick of harmful software: do not open it/);
  const l = await look(pe(), 'invoice.pdf');
  assert.equal(l.verdict, 'warning');
  assert.match(l.problems[0], /common trick of harmful software/);
});

test('a web page saved as .pdf is a failed download', async () => {
  const page = bytesOf('<!DOCTYPE html>\n<html><head><title>Sign in</title></head><body>Please sign in to download.</body></html>');
  const r = await run(page, 'invoice.pdf');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /This is a web page \(HTML\), not a PDF document, so there is nothing to repair: the download saved a page from the website/);
  assert.match(r.error, /The page is titled "Sign in"/);
  const t = await run(bytesOf('404 Not Found\n'), 'movie.mp4');
  assert.match(t.error, /This is text, not .+, so there is nothing to repair\. It starts with "404 Not Found"/);
});

test('a cut-off SQLite database is checked, not changed', async () => {
  const r = await run(SQLITE.slice(0, SQLITE.length - 3 * 4096), 'shop.sqlite');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /It looks damaged: it is cut off: 3 of its \d+ pages are missing\. A SQLite database can be checked here but not repaired; it was not changed/);
});

test('a whole SQLite database is fine', async () => {
  const r = await run(SQLITE, 'shop.sqlite');
  assert.equal(r.status, 'fine');
  assert.match(r.check, /no damage found in its structure \(this kind of file can be checked here, not repaired\)/);
  const l = await look(SQLITE, 'shop.sqlite');
  assert.equal(l.verdict, 'ok');
  assert.equal(l.label, 'SQLite database');
});

test('x.tar.gz cut off is named "x (repaired).tar.gz"', async () => {
  const src = join(DIR, 't');
  mkdirSync(src);
  writeFileSync(join(src, 'a.bin'), noise(300000, 3));
  writeFileSync(join(src, 'b.bin'), noise(300000, 5));
  execFileSync('tar', ['-czf', join(DIR, 'x.tar.gz'), '-C', src, 'a.bin', 'b.bin']);
  const tgz = new Uint8Array(readFileSync(join(DIR, 'x.tar.gz')));
  const r = repaired(await run(tgz.slice(0, Math.floor(tgz.length * 0.75)), 'x.tar.gz'));
  assert.equal(r.name, 'x (repaired).tar.gz');
  assert.equal(execFileSync('tar', ['-tzf', save(r.bytes, 'tar.gz')], { encoding: 'utf8' }).trim(), 'a.bin');
});

test('text with zeros at the end is repaired through Repair.run', async () => {
  const text = bytesOf('dear diary\n'.repeat(200));
  const r = repaired(await run(concat(text, new Uint8Array(2048)), 'diary.txt'));
  assert.deepEqual(r.bytes, text);
  assert.equal(r.name, 'diary (repaired).txt');
});

test('a JSON list of small numbers stays JSON', async () => {
  const b = bytesOf('[1, 2, 3, 250]');
  const r = await run(b, 'data.json');
  assert.equal(r.status, 'fine', JSON.stringify(r));
  const l = await look(b, 'data.json');
  assert.equal(l.label, 'JSON file');
  assert.equal(l.verdict, 'ok');
});

test('an unknown file with a JPEG inside is not turned into the JPEG', async () => {
  const jpg = make('jpg', ['-f', 'lavfi', '-i', 'testsrc=size=64x64', '-frames:v', '1']);
  const r = await run(concat(noise(3072, 77), jpg), 'game.dat');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /What kind of file this is could not be recognised from its contents, so it was not changed/);
});

test('a PDF with a JPEG inside is a PDF', async () => {
  const l = await look(pdf('jpeg'), 'scan.pdf');
  assert.equal(l.label, 'PDF document');
  assert.equal(l.verdict, 'ok', JSON.stringify(l));
});

test('media still go to the media repair', async () => {
  const mkv = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25']);
  const r = repaired(await run(mkv.slice(0, Math.floor(mkv.length * 0.6)), 'clip.mkv'));
  assert.equal(r.name, 'clip (repaired).mkv');
  assert.equal(playErrors(r.bytes, 'mkv'), '');
});
