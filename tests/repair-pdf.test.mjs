// js/repair-pdf.js: a PDF's index of objects (cross-reference table or stream) is rebuilt when it
// is missing or wrong, a cut-off PDF keeps every complete object and gets a proper end, and a lost
// catalog and page list are made again. Poppler (pdfinfo, pdftotext) is the strict reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, bytesOf, concat } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js', 'js/repair-pdf.js');
const { RepairPDF: P, RepairKinds: K, fflate } = globalThis;

const DIR = mkdtempSync(join(tmpdir(), 'bre-pdf-'));
const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const text = (b) => String.fromCharCode(...b);
const find = (b, s, from = 0) => Buffer.from(b).indexOf(Buffer.from(latin(s)), from);

/**
 * A 3-page PDF. Each page's object comes right before its text, then the page list, the catalog
 * and the document's details (as many writers put them: last). With objstm, the font, pages, page
 * list and catalog are packed in an object stream and the index is an xref stream.
 */
function makePdf({ objstm = false } = {}) {
  const parts = [latin('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')];
  let at = parts[0].length;
  const off = {}, packed = [];
  const add = (n, body) => { const b = latin(`${n} 0 obj\n${body}\nendobj\n`); off[n] = at; parts.push(b); at += b.length; };
  const addStream = (n, dict, data) => {
    const head = latin(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`), tail = latin('\nendstream\nendobj\n');
    off[n] = at; parts.push(head, data, tail); at += head.length + data.length + tail.length;
  };
  const obj = (n, body) => objstm ? packed.push([n, body]) : add(n, body);
  obj(1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let i = 0; i < 3; i++) {
    obj(2 + 2 * i, `<< /Type /Page /Parent 8 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents ${3 + 2 * i} 0 R >>`);
    addStream(3 + 2 * i, '/Filter /FlateDecode', fflate.zlibSync(latin(`BT /F1 24 Tf 72 700 Td (Page ${i + 1} says hello number ${i + 1}) Tj ET`)));
  }
  obj(8, '<< /Type /Pages /Kids [2 0 R 4 0 R 6 0 R] /Count 3 >>');
  obj(9, '<< /Type /Catalog /Pages 8 0 R >>');
  add(10, '<< /Producer (BloodReEncoder test) /Title (Three pages) >>');
  const ID = '/ID [<0123456789ABCDEF0123456789ABCDEF> <0123456789ABCDEF0123456789ABCDEF>]';
  if (!objstm) {
    const xref = at;
    let t = 'xref\n0 11\n0000000000 65535 f\r\n';
    for (let n = 1; n <= 10; n++) t += String(off[n]).padStart(10, '0') + ' 00000 n\r\n';
    t += `trailer\n<< /Size 11 /Root 9 0 R /Info 10 0 R ${ID} >>\nstartxref\n${xref}\n%%EOF\n`;
    parts.push(latin(t));
    return concat(...parts);
  }
  // the object stream (11): "num offset" pairs, then the objects
  let head = '', body = '';
  for (const [n, b] of packed) { head += `${n} ${body.length} `; body += b + '\n'; }
  const data = fflate.zlibSync(latin(head + body));
  addStream(11, `/Type /ObjStm /N ${packed.length} /First ${head.length} /Filter /FlateDecode`, data);
  // the xref stream (12): type, offset or object stream, generation or index
  const rows = [];
  const row = (t, a, b) => rows.push(t, (a >>> 24) & 255, (a >>> 16) & 255, (a >>> 8) & 255, a & 255, (b >> 8) & 255, b & 255);
  const where = Object.fromEntries(packed.map(([n], i) => [n, i]));
  off[12] = at;
  for (let n = 0; n <= 12; n++) {
    if (n === 0) row(0, 0, 65535);
    else if (n in where) row(2, 11, where[n]);
    else row(1, off[n], 0);
  }
  addStream(12, `/Type /XRef /Size 13 /W [1 4 2] /Root 9 0 R /Info 10 0 R ${ID} /Filter /FlateDecode`, fflate.zlibSync(Uint8Array.from(rows)));
  parts.push(latin(`startxref\n${off[12]}\n%%EOF\n`));
  return concat(...parts);
}
const A = makePdf(), B = makePdf({ objstm: true });
const LO = (() => {
  const txt = join(DIR, 'letter.txt');
  writeFileSync(txt, 'First page of the letter.\fSecond page, with more words.\n');
  const r = spawnSync('libreoffice', ['--headless', '--convert-to', 'pdf', '--outdir', DIR, txt], { encoding: 'utf8', timeout: 120000 });
  try { return r.status === 0 ? new Uint8Array(readFileSync(join(DIR, 'letter.pdf'))) : null; } catch (e) { return null; }
})();

let n = 0;
function save(b) { const p = join(DIR, 'out' + (++n) + '.pdf'); writeFileSync(p, b); return p; }
/** Poppler's complaints ('' when it reads the PDF without one) and its page count. */
function info(b) {
  const r = spawnSync('pdfinfo', [save(b)], { encoding: 'utf8' });
  return { errors: (r.stderr || '').trim(), pages: +((/Pages:\s+(\d+)/.exec(r.stdout) || [])[1] || 0) };
}
function words(b) { return execFileSync('pdftotext', ['-q', save(b), '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim(); }
function fileOf(b, name) { const blob = new Blob([b]); return { name, size: b.length, read: (a, c) => Promise.resolve(b.slice(a, Math.min(c, b.length))), slice: (a, c) => blob.slice(a, c) }; }
async function run(b, name = 'doc.pdf') {
  const r = await P.repair(fileOf(b, name), K.identify(b.subarray(0, 1 << 20), name), {});
  if (r.parts) r.bytes = new Uint8Array(await new Blob(r.parts).arrayBuffer());
  return r;
}
function repaired(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed, lost: r.lost, notes: r.notes })); return r; }
const PAGES = 'Page 1 says hello number 1 Page 2 says hello number 2 Page 3 says hello number 3';

test('the fixtures are good PDFs', () => {
  for (const b of [A, B, LO].filter(Boolean)) assert.equal(info(b).errors, '');
  assert.equal(words(A), PAGES);
  assert.equal(words(B), PAGES);
});

test('whole PDFs are fine', async () => {
  for (const [b, pages] of [[A, 3], [B, 3], [LO, 2]]) {
    if (!b) continue;
    const r = await run(b);
    assert.equal(r.status, 'fine', JSON.stringify(r));
    assert.match(r.check, new RegExp(`its index points to every one of its \\d+ objects \\(${pages} pages\\)`));
  }
});

/** Where the classic index starts, from its own "xref" line. */
const xrefAt = (b) => { const i = Buffer.from(b).lastIndexOf(Buffer.from('\nxref')); return i + 1; };

test('wrong offsets (bytes added in the middle) are rebuilt', async () => {
  for (const b of [A, LO].filter(Boolean)) {
    const at = find(b, '3 0 obj');
    const moved = concat(b.subarray(0, at), latin(' '.repeat(37)), b.subarray(at));
    // everything after moved, the index too: startxref no longer finds it
    assert.match(P.check(moved).problems.join(), /its index cannot be read/);
    // startxref put right: the index is found, but its offsets point to the wrong places
    const sx = Buffer.from(moved).lastIndexOf(Buffer.from('startxref'));
    const pointed = concat(moved.subarray(0, sx), latin(`startxref\n${xrefAt(moved)}\n%%EOF\n`));
    assert.match(P.check(pointed).problems.join(), /points to the wrong place for \d+ objects/);
    const p2 = repaired(await run(pointed));
    assert.equal(info(p2.bytes).errors, '');
    assert.equal(words(p2.bytes), words(b));
    const r = repaired(await run(moved));
    assert.equal(info(r.bytes).errors, '');
    assert.equal(words(r.bytes), words(b));
    assert.ok(r.fixed.some((t) => /its index of objects was missing or wrong, so some apps could not open it; it was rebuilt from the \d+ objects found/.test(t)), r.fixed.join('|'));
  }
});

test('a PDF without its index is rebuilt', async () => {
  for (const b of [A, LO].filter(Boolean)) {
    const cut = b.slice(0, find(b, 'xref'));
    assert.match(P.check(cut).problems.join(), /index of objects is missing \(the file was cut off\)/);
    const r = repaired(await run(cut));
    assert.equal(info(r.bytes).errors, '');
    assert.equal(words(r.bytes), words(b));
  }
});

test('a PDF with object streams and a broken xref stream is rebuilt with an xref stream', async () => {
  const bad = B.slice();
  const s = find(bad, 'stream', find(bad, '12 0 obj')) + 7;
  bad.fill(0x20, s, s + 30);
  assert.notEqual(info(bad).errors, '');
  const r = repaired(await run(bad));
  assert.equal(info(r.bytes).errors, '');
  assert.equal(words(r.bytes), PAGES);
  assert.ok(find(r.bytes, '/Type /XRef', B.length - 400) > 0, 'an xref stream points into the object stream');
});

test('a cut-off PDF whose catalog was at the end gets a new one', async () => {
  const cut = A.slice(0, find(A, '8 0 obj'));
  const r = repaired(await run(cut));
  const i = info(r.bytes);
  assert.equal(i.errors, '');
  assert.equal(i.pages, 3);
  assert.equal(words(r.bytes), PAGES);
  assert.ok(r.fixed.some((t) => /its catalog and page list were lost; new ones were made from the 3 pages found/.test(t)), r.fixed.join('|'));
  assert.ok(r.notes.some((t) => /pages that took their size or fonts from the lost part may look different/.test(t)), r.notes.join('|'));
});

test('a cut-off PDF keeps what is complete', async () => {
  const s = find(A, 'stream', find(A, '7 0 obj'));
  const r = repaired(await run(A.slice(0, s + 20)));
  const i = info(r.bytes);
  assert.equal(i.errors, '');
  assert.equal(i.pages, 3);
  assert.match(words(r.bytes), /Page 1 says hello number 1 Page 2 says hello number 2/);
  assert.ok(r.lost.some((t) => /cut off/.test(t)), r.lost.join('|'));
  assert.ok(r.fixed.some((t) => /it was cut off: everything that was complete was kept and it has a proper end now/.test(t)), r.fixed.join('|'));
});

test('a PDF cut before any page survived says why nothing can be shown', async () => {
  const r = await run(A.slice(0, find(A, '2 0 obj')));
  assert.equal(r.status, 'failed');
  assert.match(r.error, /No pages could be found in this PDF: the part that held them was cut off \(many programs write the pages last\)/);
});

test('junk before %PDF- is removed', async () => {
  const r = repaired(await run(concat(new Uint8Array(200).fill(0x41), A), 'a.pdf'));
  assert.equal(info(r.bytes).errors, '');
  assert.equal(words(r.bytes), PAGES);
  assert.ok(r.fixed.some((t) => /200 bytes of junk before the start were removed/.test(t)), r.fixed.join('|'));
});

test('a damaged compressed part is said, and the file is not changed when its index is right', async () => {
  const bad = A.slice();
  const s = find(bad, 'stream', find(bad, '5 0 obj')) + 7;
  bad.fill(0xff, s + 4, s + 30);
  const r = await run(bad);
  assert.equal(r.status, 'failed');
  assert.match(r.error, /1 compressed part is damaged and cannot be unpacked/);
});

test('a PDF numbered sparsely (many free numbers) is rebuilt quickly', { timeout: 20000 }, async () => {
  // its objects renumbered far apart: the new index lists 200,000 numbers, nearly all free
  const far = latin(text(A).replace(/(^|\n)9 0 obj/, '$1199999 0 obj').replace('/Root 9 0 R', '/Root 199999 0 R'));
  const cut = far.slice(0, find(far, 'xref'));
  const t0 = Date.now();
  const r = repaired(await run(cut));
  assert.ok(Date.now() - t0 < 2000, 'took ' + (Date.now() - t0) + ' ms');
  assert.equal(info(r.bytes).errors, '');
  assert.equal(words(r.bytes), PAGES);
});

test('look names the problems', async () => {
  const cut = A.slice(0, find(A, 'xref'));
  const l = await P.look(fileOf(cut, 'a.pdf'), K.identify(cut, 'a.pdf'));
  assert.ok(l.problems.some((t) => /index of objects is missing/.test(t)), l.problems.join('|'));
  const w = await P.look(fileOf(A, 'a.pdf'), K.identify(A, 'a.pdf'));
  assert.deepEqual(w.problems, []);
  assert.match(w.note, /Its index points to every object/);
});
