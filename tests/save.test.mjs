// js/save.js: one folder choice for many files, written piece by piece (BloodFlow 1.2.8's
// files.folder.write); one save dialog per file where the app cannot write into a folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

load('js/save.js');
const { Save } = globalThis;
const MB = 1 << 20;

/** BloodFlow's file functions as the tests need them; what was called is kept in `log`. */
function fakeApp({ folderWrite = true, existing = [], failWrites = false } = {}) {
  const log = { writes: [], dialogs: [], picks: 0 };
  const files = {
    pick: (o) => { log.picks++; assert.equal(o.folder, true); return Promise.resolve([{ token: 'f1', name: 'Parts', folder: true }]); },
    saveAs: (data, o) => { log.dialogs.push([o.name, data.size !== undefined ? data.size : data.byteLength]); return Promise.resolve({ name: o.name }); },
    folder: {
      list: () => Promise.resolve(existing.map((n) => ({ name: n, path: n, folder: false }))),
    },
  };
  if (folderWrite) files.folder.write = (doc, path, data, o) => {
    if (failWrites) return Promise.reject(new Error('BloodFlow cannot write into this folder'));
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
