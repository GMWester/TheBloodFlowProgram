// js/save.js: one folder choice for many files, written piece by piece (BloodFlow 1.2.8's
// files.folder.write); one save dialog per file where the app cannot write into a folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

load('js/save.js');
const { Save } = globalThis;
const MB = 1 << 20;

/**
 * BloodFlow's file functions as the tests need them; what was called is kept in `log`.
 * `existing`: names at the top of the folder, or { subfolder: [names] } ('' is the top; a name
 * ending in / is a folder). Listing a subfolder that is not there fails, as in the app.
 */
function fakeApp({ folderWrite = true, existing = [], failWrites = false } = {}) {
  const log = { writes: [], dialogs: [], picks: 0, lists: [] };
  const files = {
    pick: (o) => { log.picks++; assert.equal(o.folder, true); return Promise.resolve([{ token: 'f1', name: 'Parts', folder: true }]); },
    saveAs: (data, o) => { log.dialogs.push([o.name, data.size !== undefined ? data.size : data.byteLength]); return Promise.resolve({ name: o.name }); },
    folder: {
      list: (doc, path) => {
        log.lists.push(path || '');
        const names = Array.isArray(existing) ? (path ? null : existing) : existing[path || ''];
        if (!names) return Promise.reject(new Error('Cannot open ' + path));
        return Promise.resolve(names.map((n) => ({ name: n.replace(/\/$/, ''), path: n, folder: /\/$/.test(n) })));
      },
    },
  };
  if (folderWrite) files.folder.write = (doc, path, data, o) => {
    if (failWrites === true) return Promise.reject(new Error('BloodFlow cannot write into this folder'));
    if (failWrites === path) return Promise.reject(new Error('A folder has that name'));
    log.writes.push([path, data.length, !!(o && o.append)]);
    return Promise.resolve({ name: path });
  };
  globalThis.BloodFlow = { inApp: true, files };
  return log;
}
/** A 20 MB source that refuses reads of more than 8 MB. */
function bigSource(n) {
  return { size: n, read: (a, b) => { if (b - a > 8 * MB) throw new Error('read ' + (b - a) + ' bytes at once'); return Promise.resolve(new Uint8Array(b - a).fill(a & 255)); } };
}
const two = () => {
  const src = bigSource(20 * MB);
  return ['X.001', 'X.002'].map((name) => ({ name, size: src.size, write: (put) => Save.pieces(src, 0, src.size, put) }));
};

test('many writes every file into the picked folder, piece by piece', async () => {
  const log = fakeApp();
  const r = await Save.many(two(), { title: 'Folder for the parts', confirm: () => Promise.resolve(true) });
  assert.deepEqual(r.saved, ['X.001', 'X.002']);
  assert.equal(r.folder, 'Parts');
  assert.equal(log.picks, 1);
  assert.deepEqual(log.writes, [['X.001', 8 * MB, false], ['X.001', 8 * MB, true], ['X.001', 4 * MB, true], ['X.002', 8 * MB, false], ['X.002', 8 * MB, true], ['X.002', 4 * MB, true]]);
  assert.deepEqual(log.dialogs, []);
});

test('existing names are asked about, and nothing is written on no', async () => {
  const log = fakeApp({ existing: ['X.001', 'other.txt'] });
  let asked = null;
  const r = await Save.many(two(), { confirm: (names) => { asked = names; return Promise.resolve(false); } });
  assert.deepEqual(asked, ['X.001']);
  assert.equal(r.cancelled, true);
  assert.deepEqual(log.writes, []);
});

test('without folder.write every file gets its own dialog', async () => {
  const log = fakeApp({ folderWrite: false });
  const r = await Save.many(two(), {});
  assert.deepEqual(r.saved, ['X.001', 'X.002']);
  assert.deepEqual(log.dialogs, [['X.001', 20 * MB], ['X.002', 20 * MB]]);
  assert.equal(log.picks, 0);
});

test('outside the app every file gets its own dialog (folder.write there only says no)', async () => {
  const log = fakeApp();
  globalThis.BloodFlow.inApp = false;
  const r = await Save.many(two(), {});
  assert.deepEqual(log.dialogs.map((d) => d[0]), ['X.001', 'X.002']);
  assert.equal(log.picks, 0);
  assert.deepEqual(r.saved, ['X.001', 'X.002']);
});

test('a folder that cannot be written falls back to dialogs for the rest', async () => {
  const log = fakeApp({ failWrites: true });
  const warned = [];
  const r = await Save.many(two(), { confirm: () => Promise.resolve(true), warn: (t) => warned.push(t) });
  assert.deepEqual(r.saved, ['X.001', 'X.002']);
  assert.deepEqual(log.dialogs.map((d) => d[0]), ['X.001', 'X.002']);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /cannot write into this folder/);
});

test('an empty file is still made', async () => {
  const log = fakeApp();
  await Save.many([{ name: 'empty.bin', size: 0, write: () => Promise.resolve() }], { confirm: () => Promise.resolve(true) });
  assert.deepEqual(log.writes, [['empty.bin', 0, false]]);
});

// Save to: a folder set once (BloodExtractor's setting), and a folder of its own per cut file
const saved = { token: 'f9', name: 'Saved', folder: true };
const inSub = () => two().map((f, i) => ({ ...f, name: 'x.bin parts/x.bin.00' + (i + 1) }));

test('a set folder is written into without asking', async () => {
  const log = fakeApp();
  const r = await Save.many(two(), { folder: saved });
  assert.equal(log.picks, 0);
  assert.equal(r.folder, 'Saved');
  assert.deepEqual(r.saved, ['X.001', 'X.002']);
  assert.equal(log.writes.length, 6);
});

test("parts go into their subfolder, and that subfolder's names are checked", async () => {
  const log = fakeApp({ existing: { '': ['x.bin parts/'], 'x.bin parts': ['x.bin.002', 'notes.txt', 'x.bin.001/'] } });
  let asked = null;
  const r = await Save.many(inSub(), { folder: saved, confirm: (names) => { asked = names; return Promise.resolve(true); } });
  assert.deepEqual(log.lists, ['x.bin parts']);
  assert.deepEqual(asked, ['x.bin parts/x.bin.002']);
  assert.deepEqual([...new Set(log.writes.map((w) => w[0]))], ['x.bin parts/x.bin.001', 'x.bin parts/x.bin.002']);
  assert.deepEqual(r.saved, ['x.bin parts/x.bin.001', 'x.bin parts/x.bin.002']);
});

test('a subfolder that is not there yet clashes with nothing', async () => {
  const log = fakeApp({ existing: { '': [] } });
  let asked = false;
  const r = await Save.many(inSub(), { folder: saved, confirm: () => { asked = true; return Promise.resolve(false); } });
  assert.equal(asked, false);
  assert.deepEqual(r.saved, ['x.bin parts/x.bin.001', 'x.bin parts/x.bin.002']);
});

test('the dialog fallback drops the subfolder', async () => {
  const log = fakeApp({ folderWrite: false });
  const r = await Save.many(inSub(), {});
  assert.deepEqual(log.dialogs.map((d) => d[0]), ['x.bin.001', 'x.bin.002']);
  assert.deepEqual(r.saved, ['x.bin.001', 'x.bin.002']);
});

test('the file being saved is named without its subfolder', async () => {
  fakeApp();
  const seen = [];
  await Save.many(inSub(), { folder: saved, onFile: (name, i, n) => seen.push([name, i, n]) });
  assert.deepEqual(seen, [['x.bin.001', 0, 2], ['x.bin.002', 1, 2]]);
});

test('Stop ends the saving between pieces and names the file left unfinished', async () => {
  const log = fakeApp();
  const r = await Save.many(two(), { folder: saved, stop: () => log.writes.length >= 2 });
  assert.equal(r.stopped, true);
  assert.equal(r.cancelled, true);
  assert.equal(log.writes.length, 2);
  assert.deepEqual(r.saved, []);
  assert.equal(r.partial, 'X.001');
});

test('Stop before a file through dialogs saves no more files', async () => {
  const log = fakeApp({ folderWrite: false });
  const r = await Save.many(two(), { stop: () => log.dialogs.length >= 1 });
  assert.deepEqual(log.dialogs.map((d) => d[0]), ['X.001']);
  assert.equal(r.stopped, true);
  assert.deepEqual(r.saved, ['X.001']);
});

test('a file that cannot be written after others were stops there and says why', async () => {
  const log = fakeApp({ failWrites: 'X.002' });
  const warned = [];
  const r = await Save.many(two(), { folder: saved, warn: (t) => warned.push(t) });
  assert.deepEqual(r.saved, ['X.001']);
  assert.equal(r.failed, 'X.002');
  assert.equal(r.error, 'A folder has that name');
  assert.equal(r.cancelled, true);
  assert.deepEqual(log.dialogs, []);
  assert.deepEqual(warned, []);
});

test('folder: the set one, or one picked (null when the choice is cancelled)', async () => {
  const log = fakeApp();
  assert.equal(await Save.folder({ folder: saved }), saved);
  assert.equal(log.picks, 0);
  assert.equal((await Save.folder({ title: 'Folder for the parts' })).name, 'Parts');
  assert.equal(log.picks, 1);
  globalThis.BloodFlow.files.pick = () => Promise.resolve([]);
  assert.equal(await Save.folder({}), null);
});

test('subfolder: the name, or the first "name (n)" free of what is in the way', async () => {
  fakeApp({ existing: { 'x.bin parts': ['x.bin.001', 'x.bin.002'], 'x.bin parts (2)': ['x.bin.001'], 'x.bin parts (3)': ['notes.txt'] } });
  const holds = (list) => list.some((e) => !e.folder && /^x\.bin\.\d{3,4}$/i.test(e.name));
  assert.equal(await Save.subfolder(saved, 'x.bin parts', holds), 'x.bin parts (3)');
  assert.equal(await Save.subfolder(saved, 'y.bin parts', holds), 'y.bin parts');
});

test('canWrite: only inside the app, with folder.write', () => {
  fakeApp();
  assert.equal(Save.canWrite(), true);
  globalThis.BloodFlow.inApp = false;
  assert.equal(Save.canWrite(), false);
  fakeApp({ folderWrite: false });
  assert.equal(Save.canWrite(), false);
});

// ------------------------------------------------------------------ files that are made when their turn comes
const SKIP = (message) => Promise.reject(Object.assign(new Error(message), { skip: true }));
const small = (name, write) => ({ name, size: 3, write: write || ((put) => put(new Uint8Array(3))) });

test('a file that cannot be made is skipped, and the ones after it are saved', async () => {
  const log = fakeApp();
  const r = await Save.many([small('a/1.ac3'), small('a/2.ac3', () => SKIP('there is nothing in it')), small('b/3.ac3')], {});
  assert.deepEqual(r.saved, ['a/1.ac3', 'b/3.ac3']);
  assert.deepEqual(r.skipped, [{ name: 'a/2.ac3', error: 'there is nothing in it' }]);
  assert.equal(r.failed, undefined);
  assert.equal(r.cancelled, false);
  assert.deepEqual(log.writes.map((w) => w[0]), ['a/1.ac3', 'b/3.ac3'], 'nothing was written for it');
});

test('also the first one, and also with a dialog for each', async () => {
  const log = fakeApp();
  const r = await Save.many([small('1.ac3', () => SKIP('broken')), small('2.ac3')], {});
  assert.deepEqual([r.saved, r.skipped.length, log.dialogs.length], [['2.ac3'], 1, 0], 'no dialogs because of it');
  const dialogs = fakeApp({ folderWrite: false });
  const d = await Save.many([small('1.ac3', () => SKIP('broken')), small('2.ac3')], {});
  assert.deepEqual([d.saved, d.skipped, dialogs.dialogs.map((x) => x[0])], [['2.ac3'], [{ name: '1.ac3', error: 'broken' }], ['2.ac3']]);
});

test('a file that breaks off after some of it was written is a failure, not a skip', async () => {
  fakeApp();
  const r = await Save.many([small('1.ac3'), small('2.ac3', (put) => put(new Uint8Array(3)).then(() => SKIP('broken'))), small('3.ac3')], {});
  assert.deepEqual([r.saved, r.failed, r.error, r.skipped], [['1.ac3'], '2.ac3', 'broken', []]);
});

test('stopping while a file is being made ends as stopped', async () => {
  for (const folderWrite of [true, false]) {
    fakeApp({ folderWrite });
    let stop = false;
    const r = await Save.many([small('1.ac3'), small('2.ac3', () => { stop = true; return Promise.reject(new Error('Stopped')); }), small('3.ac3')], { stop: () => stop });
    assert.deepEqual([r.saved, r.stopped, r.failed, r.partial || null], [['1.ac3'], true, undefined, null], folderWrite ? 'folder' : 'dialogs');
  }
});

test('a piece is handed over on its own, not as a view of everything it was cut from', async () => {
  // the app gets it with postMessage, which copies the whole array behind a view: 20 MB for each of these three
  const whole = new Uint8Array(20 * MB).fill(7), got = [];
  await Save.pieces({ read: (a, b) => Promise.resolve(whole.subarray(a, b)) }, 0, whole.length, (b) => { got.push([b.length, b.buffer.byteLength, b[0]]); return Promise.resolve(); });
  assert.deepEqual(got, [[8 * MB, 8 * MB, 7], [8 * MB, 8 * MB, 7], [4 * MB, 4 * MB, 7]]);
});
