import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Save, Zip } = load('lib/fflate.js', 'js/zip.js', 'js/ranges.js', 'js/packs.js', 'js/save.js');
const E = (name, more = {}) => ({ key: 'k:' + name, name, state: 'ok', about: null, project: { side: 'both' }, file: { name: name + '.jar', url: 'https://cdn.modrinth.com/' + name, sha1: '1'.repeat(40), sha512: '2'.repeat(128), size: 3 }, ...more });
/** A list as js/list.js: fetch gives "<name>!", or fails. */
function listOf(entries, { bad = [], slow } = {}) {
  const fetched = []; let now = 0, most = 0;
  return { fetched, most: () => most, entries: () => entries, names: () => new Map(entries.map((e) => [e.key, e.file ? e.file.name : e.name])), async fetch(key) { now++; most = Math.max(most, now); if (slow) await new Promise((r) => setTimeout(r, 2)); now--; const e = entries.find((x) => x.key === key); fetched.push(e.name); if (bad.includes(e.name)) throw new Error('No connection to x'); return new Blob([e.name + '!']); } };
}

test('every mod with a file is saved, a few at a time; what fails is named and the rest goes on', async () => {
  const l = listOf([E('a'), E('none', { file: null, state: 'none' }), E('b'), E('c'), E('d'), E('e'), E('f')], { bad: ['b'], slow: true }), put = [], steps = [];
  const r = await Save.each(l, async (name, blob) => { put.push(name + '=' + await blob.text()); }, { onProgress: (n, of) => steps.push(`${n}/${of}`) });
  assert.deepEqual(put.sort(), ['a.jar=a!', 'c.jar=c!', 'd.jar=d!', 'e.jar=e!', 'f.jar=f!']);
  assert.deepEqual(r, { saved: ['a.jar', 'c.jar', 'd.jar', 'e.jar', 'f.jar'], failed: [{ name: 'b', why: 'No connection to x' }], without: ['none'], stopped: false });
  assert.equal(steps[steps.length - 1], '6/6');
  assert.ok(l.most() > 1 && l.most() <= 4, `${l.most()} at once`);
});

test('saving can be stopped', async () => {
  const l = listOf(Array.from({ length: 20 }, (_, i) => E('m' + i)), { slow: true }); let n = 0;
  const r = await Save.each(l, async () => { n++; }, { stop: () => n >= 4 });
  assert.ok(r.stopped && r.saved.length >= 4 && r.saved.length < 12, String(r.saved.length));
});

test('when a file cannot be written the rest is not tried: the folder is full or closed', async () => {
  const l = listOf(Array.from({ length: 12 }, (_, i) => E('m' + i)), { slow: true });
  await assert.rejects(Save.each(l, async () => { throw new Error('No space left'); }), /No space left/);
  assert.ok(l.fetched.length <= 4, `${l.fetched.length} fetched`);
  const one = listOf(Array.from({ length: 12 }, (_, i) => E('m' + i)), { slow: true });
  await assert.rejects(Save.each(one, async (name) => { if (name === 'm0.jar') throw new Error('The folder is gone'); }), /folder is gone/);
  assert.ok(one.fetched.length <= 8, `${one.fetched.length} fetched, also when only one could not be written`);
});

test('as a zip: all jars side by side', async () => {
  const r = await Save.zip(listOf([E('a'), E('b')], { bad: ['b'] })), z = await Zip.open(Zip.source(r.blob));
  assert.deepEqual([z.entries.map((e) => e.path), await z.text('a.jar'), r.failed.map((x) => x.name)], [['a.jar'], 'a!', ['b']]);
});

test('as a modpack: only what Modrinth does not serve is fetched', async () => {
  const l = listOf([E('a', { project: { side: 'client' } }), E('cf', { file: { name: 'cf.jar', url: 'https://edge.forgecdn.net/x', sha1: '3'.repeat(40), sha512: '', size: 3 } }), E('mine', { project: null, about: { mods: [{ side: 'server' }] }, file: { name: 'mine.jar', url: null, sha1: '4'.repeat(40), sha512: '', size: 3 } })]);
  const r = await Save.mrpack(l, { name: 'My pack', setup: { game: '1.21.1', loader: 'fabric', build: '0.16.10' } }), z = await Zip.open(Zip.source(r.blob)), ix = JSON.parse(await z.text('modrinth.index.json'));
  assert.deepEqual(l.fetched.sort(), ['cf', 'mine']);
  assert.deepEqual([ix.name, ix.dependencies, ix.files.map((f) => [f.path, f.env.server])], ['My pack', { minecraft: '1.21.1', 'fabric-loader': '0.16.10' }, [['mods/a.jar', 'unsupported']]]);
  assert.equal(await z.text('overrides/mods/mine.jar'), 'mine!');
  const lost = await Save.mrpack(listOf([E('a'), E('mine', { file: { name: 'mine.jar', url: null, sha1: '4'.repeat(40), sha512: '', size: 3 } })], { bad: ['mine'] }), { name: 'x', setup: { game: '1.21.1', loader: 'fabric', build: '1' } });
  assert.deepEqual([lost.saved, lost.failed.map((x) => x.name), (await Zip.open(Zip.source(lost.blob))).entries.length], [['a.jar'], ['mine'], 1], 'what could not be fetched is left out and named');
});
