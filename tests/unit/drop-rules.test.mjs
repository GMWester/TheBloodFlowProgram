// What a drop does (src/js/drop-rules.js): which files the module on screen takes, which open
// elsewhere, which nothing opens, and what the frame over the window says.
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDrop } from '../../src/js/drop-rules.js';

const EX = { id: 'bloodextractor', name: 'BloodExtractor' };
const GA = { id: 'bleedinggallery', name: 'BleedingGallery' };
const file = (name, mime = 'application/octet-stream', kind = '') => ({ name, mime, kind, folder: false });
/** Which module opens what: BloodExtractor every file, BleedingGallery pictures. */
const opens = (item, id) => id === EX.id ? item.name !== 'x.qqq' : id === GA.id && item.kind === 'image';
const best = (item) => (item.kind === 'image' ? GA : item.name === 'x.qqq' ? null : EX);

test('the module on screen takes what it opens', () => {
  const p = planDrop([file('a.mkv', 'video/x-matroska', 'video'), file('b.zip', 'application/zip')], { current: EX, opens, best });
  assert.equal(p.take.length, 2);
  assert.deepEqual([p.elsewhere.length, p.none.length, p.refuse], [0, 0, false]);
  assert.equal(p.title, 'Drop to open in BloodExtractor');
});

test('what it cannot open goes to the module that does', () => {
  const p = planDrop([file('a.png', 'image/png', 'image'), file('pack.zip', 'application/zip')], { current: GA, opens, best });
  assert.deepEqual(p.take.map((f) => f.name), ['a.png']);
  assert.deepEqual(p.elsewhere.map((f) => f.name), ['pack.zip']);
  assert.equal(p.title, 'Drop to open in BleedingGallery');
  assert.ok(p.detail.includes('BleedingGallery cannot open pack.zip: drop to open it with BloodExtractor'), p.detail);
});

test('nothing the module on screen opens: the frame says where they go', () => {
  const p = planDrop([file('pack.zip', 'application/zip')], { current: GA, opens, best });
  assert.equal(p.take.length, 0);
  assert.equal(p.title, 'BleedingGallery cannot open pack.zip: drop to open it with BloodExtractor');
  assert.equal(p.refuse, false);
});

test('nothing opens it', () => {
  const p = planDrop([file('x.qqq')], { current: GA, opens, best });
  assert.deepEqual(p.none.map((f) => f.name), ['x.qqq']);
  assert.equal(p.refuse, true);
  assert.equal(p.title, 'No installed module opens these files');
});

test("on BloodFlow's own pages files open as a double-click opens them", () => {
  const p = planDrop([file('a.zip', 'application/zip'), file('b.7z', 'application/x-7z-compressed')], { current: null, opens, best });
  assert.equal(p.take.length, 0);
  assert.equal(p.elsewhere.length, 2);
  assert.equal(p.title, 'Drop to open with BloodExtractor');
});

test('folders are counted, not opened', () => {
  const p = planDrop([{ name: 'Holiday', mime: '', kind: 'folder', folder: true }, file('a.mkv', 'video/x-matroska', 'video')], { current: EX, opens, best });
  assert.equal(p.folders, 1);
  assert.deepEqual(p.take.map((f) => f.name), ['a.mkv']);
  assert.ok(p.detail.includes('Folders are not opened: drop the files inside them'), p.detail);
  const only = planDrop([{ name: 'Holiday', mime: '', kind: 'folder', folder: true }], { current: EX, opens, best });
  assert.equal(only.refuse, true);
  assert.equal(only.title, 'Folders are not opened: drop the files inside them');
});

test('nothing to drop', () => {
  assert.equal(planDrop([], { current: EX, opens, best }), null);
  assert.equal(planDrop(null, { current: EX, opens, best }), null);
});

test('many files', () => {
  const many = Array.from({ length: 300 }, (_, i) => file('clip' + i + '.mkv', 'video/x-matroska', 'video'));
  const p = planDrop(many, { current: EX, opens, best });
  assert.equal(p.take.length, 300);
  assert.equal(p.title, 'Drop to open 300 files in BloodExtractor');
  const away = planDrop(many.map((f) => ({ ...f, kind: 'image' })), { current: { id: 'bloodcalc', name: 'BloodCalc' }, opens, best });
  assert.equal(away.title, 'BloodCalc cannot open 300 of these files: drop to open them with BleedingGallery');
});
