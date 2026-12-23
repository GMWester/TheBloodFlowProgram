import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, memory } from './harness.mjs';
const { ModList, Hash } = load('lib/fflate.js', 'js/hash.js', 'js/net.js', 'js/loaders.js', 'js/sites.js', 'js/list.js');
const NEW = { game: '1.21.1', loader: 'fabric' }, OLD = { game: '1.20.1', loader: 'forge' };
const bytesOf = (s) => new TextEncoder().encode(s), sha = (s) => Hash.sha1(bytesOf(s));
const loose = (name, text) => ({ name, size: bytesOf(text).length, read: async (a, b) => bytesOf(text).slice(a, b) });

/** Two small sites. shelf: { id: { name, needs: [ids], games: ['1.21.1 fabric'], site, blocked, also } }; a file's bytes are "<id>@<game> <loader>". */
function shop(shelf, { gate } = {}) {
  const asked = [], site = (p) => p.site || 'modrinth';
  const project = (id) => { const p = shelf[id]; const o = { site: site(p), id, slug: id, name: p.name || id, author: 'me', summary: '', icon: '', downloads: 1, page: `https://x/${id}`, side: 'both', source: '' }; if (p.also) o.also = project(p.also); return o; };
  const file = (id, q) => { const text = `${id}@${q.game} ${q.loader}`; return { site: site(shelf[id]), project: id, id: `f-${id}-${q.game}`, name: `${id}-${q.game}.jar`, version: '1', channel: 'release', time: 1, url: shelf[id].blocked ? null : `https://cdn/${encodeURIComponent(text)}`, size: bytesOf(text).length, sha1: sha(text), needs: ((shelf[id].needsOn || {})[`${q.game} ${q.loader}`] || shelf[id].needs || []).map((n) => (n.startsWith('?') ? { project: n.slice(1), file: null, kind: 'optional' } : n.startsWith('#') ? { project: null, file: n.slice(1), kind: 'required' } : { project: n, file: null, kind: 'required' })), games: [q.game], loaders: [q.loader], page: '' }; };
  const has = (id, q) => (shelf[id].games || ['1.21.1 fabric', '1.20.1 forge']).includes(`${q.game} ${q.loader}`);
  const one = (s) => ({ on: () => true, async files(id, q) { asked.push(`${s} files ${id} ${q.game}`); if (gate) await gate(id, q); if (shelf[id].down) throw new Error('No connection to x'); return shelf[id].both ? [{ ...file(id, { game: q.game, loader: 'fabric' }), time: 9 }, file(id, q)] : has(id, q) ? [file(id, q)] : []; }, async projects(ids) { asked.push(`${s} projects ${ids.join()}`); return ids.filter((i) => shelf[i] && site(shelf[i]) === s).map(project); }, async filesById(ids) { return ids.map((i) => file(i.split('-')[1], { game: '1.21.1', loader: 'fabric' })); },
    async byHash(hashes) { const m = new Map(); for (const id in shelf) if (site(shelf[id]) === 'modrinth' || shelf[id].alsoOnModrinth) for (const g of ['1.21.1 fabric', '1.20.1 forge']) { const [game, loader] = g.split(' '), f = file(id, { game, loader }); if (hashes.includes(f.sha1)) m.set(f.sha1, { ...f, site: 'modrinth', url: f.url || `https://mr/${encodeURIComponent(`${id}@${g}`)}` }); } return m; }, async byFingerprint() { return new Map(); } });
  const sites = { modrinth: one('modrinth'), curseforge: one('curseforge') };
  sites.elsewhere = async (files) => { const m = new Map(), f = await sites.modrinth.byHash(files.map((x) => x.sha1)); for (const x of files) if (!x.url && f.get(x.sha1)) m.set(x, f.get(x.sha1).url); return m; };
  return { sites, asked, project };
}
/** What the app does for the list: describing, keeping files, downloading. */
function hands(over = {}) {
  const kept = new Map(), described = [];
  return { kept, described, store: memory(), keep: { put: async (n, b) => { kept.set(n, b); }, source: async (n) => { const b = kept.get(n); return b ? { size: b.length, read: async (x, y) => b.slice(x, y) } : null; }, remove: async (n) => { kept.delete(n); } },
    describe: async (src, name) => { const t = new TextDecoder().decode(await src.read(0, src.size)), id = /^[\w-]+/.exec(t)[0]; described.push(name); return { name, kind: 'mod', loaders: ['fabric'], mods: [{ id, name: id, version: '1', loader: 'fabric', side: 'both', needs: [], breaks: [], provides: [] }], inside: [] }; },
    download: async (url) => bytesOf(decodeURIComponent(url.split('/').pop())), ...over };
}
async function make(shelf, opts = {}) {
  const s = shop(shelf, opts), h = hands(opts.hands), list = ModList.create({ sites: s.sites, ...h });
  await list.setSetup(opts.setup || NEW);
  return { list, ...s, ...h, names: () => list.entries().map((e) => e.name).sort(), at: (n) => list.entries().find((e) => e.name === n) };
}

test('adding a mod brings what it requires, once, and in circles too', async () => {
  const w = await make({ a: { needs: ['b', 'c', '?opt'] }, b: { needs: ['c'] }, c: { needs: ['a'] }, opt: {} });
  await w.list.add(w.project('a'));
  assert.deepEqual(w.names(), ['a', 'b', 'c']);
  assert.deepEqual(w.list.entries().map((e) => [e.name, e.state, e.because && w.list.entries().find((x) => x.key === e.because).name]), [['a', 'ok', null], ['b', 'ok', 'a'], ['c', 'ok', 'a']]);
  await w.list.add(w.project('a'));
  assert.equal(w.list.entries().length, 3);
});

test('a requirement that names only a file is found by it', async () => {
  const w = await make({ a: { needs: ['#f-b-1.21.1'] }, b: {} });
  await w.list.add(w.project('a'));
  assert.deepEqual(w.names(), ['a', 'b']);
});

test('removing takes along what nothing else needs; what the user chose stays', async () => {
  const w = await make({ a: { needs: ['lib'] }, b: { needs: ['lib'] }, lib: { needs: ['deep'] }, deep: {}, x: { needs: ['own'] }, own: {} });
  for (const n of ['a', 'b', 'x', 'own']) await w.list.add(w.project(n));
  await w.list.remove(w.at('a').key);
  assert.deepEqual(w.names(), ['b', 'deep', 'lib', 'own', 'x']);
  assert.equal(w.at('lib').because, w.at('b').key, 'now needed by the other one');
  await w.list.remove(w.at('b').key);
  assert.deepEqual(w.names(), ['own', 'x']);
  await w.list.remove(w.at('x').key);
  assert.deepEqual(w.names(), ['own'], 'chosen by hand after it was brought');
});

test('no file for the setup: the mod stays in the list and says so; a site that fails is told apart', async () => {
  const w = await make({ a: { games: ['1.20.1 forge'] }, b: { down: true } });
  await w.list.add(w.project('a')); await w.list.add(w.project('b'));
  assert.deepEqual([w.at('a').state, w.at('b').state], ['none', 'failed']);
  assert.match(w.at('a').note, /1\.21\.1/); assert.match(w.at('b').note, /No connection/);
});

test('a mod without a file on the first site is taken from the other one it is on', async () => {
  const w = await make({ a: { games: [], also: 'a2' }, a2: { site: 'curseforge', name: 'a' } });
  await w.list.add(w.project('a'));
  assert.deepEqual([w.at('a').state, w.at('a').file.site, w.list.entries().length], ['ok', 'curseforge', 1]);
});

test('another setup keeps every mod and looks for its file there', async () => {
  const w = await make({ a: { needs: ['lib'] }, lib: { games: ['1.21.1 fabric'] }, only: { games: ['1.21.1 fabric'] } });
  await w.list.add(w.project('a')); await w.list.add(w.project('only'));
  await w.list.setSetup(OLD);
  assert.deepEqual(w.names(), ['a', 'lib', 'only']);
  assert.deepEqual([w.at('a').file.name, w.at('a').state, w.at('lib').state, w.at('only').state], ['a-1.20.1.jar', 'ok', 'none', 'none']);
  await w.list.setSetup(NEW);
  assert.deepEqual(w.list.entries().map((e) => e.state), ['ok', 'ok', 'ok']);
});

test('a library nothing needs in the new setup goes; a file that changed is read again', async () => {
  const w = await make({ a: { needs: ['lib'], needsOn: { '1.20.1 forge': [] } }, lib: {} });
  await w.list.add(w.project('a')); await w.list.describeAll({});
  await w.list.setSetup(OLD);
  assert.deepEqual(w.names(), ['a']);
  assert.equal(w.at('a').about, null);
  await w.list.describeAll({});
  assert.deepEqual(w.described, ['a-1.21.1.jar', 'lib-1.21.1.jar', 'a-1.20.1.jar']);
});

test('a file made for the loader itself is taken before a newer one for a loader it also runs', async () => {
  const w = await make({ a: { both: true } }, { setup: { game: '1.20.1', loader: 'quilt' } });
  await w.list.add(w.project('a'));
  assert.deepEqual(w.at('a').file.loaders, ['quilt']);
});

test('two mods added at the same moment bring what both need only once', async () => {
  const w = await make({ a: { needs: ['lib'] }, b: { needs: ['lib'] }, lib: {} });
  await Promise.all([w.list.add(w.project('a')), w.list.add(w.project('b'))]);
  assert.deepEqual(w.names(), ['a', 'b', 'lib']);
});

test('an answer for the old setup that comes late never lands in the new one', async () => {
  let open; const late = new Promise((r) => { open = r; });
  const w = await make({ a: {} }, { gate: async (id, q) => { if (q.game === '1.21.1') await late; } });
  const adding = w.list.add(w.project('a'));
  await w.list.setSetup(OLD);
  assert.equal(w.at('a').file.name, 'a-1.20.1.jar');
  open(); await adding;
  assert.equal(w.at('a').file.name, 'a-1.20.1.jar');
});

test('a loose jar a site knows becomes that mod, and is not downloaded again', async () => {
  const w = await make({ a: { needs: ['lib'] }, lib: {} }, { hands: { download: async () => assert.fail('downloaded') } });
  const r = await w.list.addFile(loose('renamed.jar', 'a@1.21.1 fabric'));
  assert.equal(r.entry.name, 'a');
  assert.deepEqual([w.names(), w.at('a').from, w.at('a').state], [['a', 'lib'], 'modrinth', 'ok']);
  assert.equal(new TextDecoder().decode(await (await w.list.fetch(w.at('a').key)).arrayBuffer()), 'a@1.21.1 fabric');
});

test('a loose jar nobody knows is a mod of its own, and stays when the setup changes', async () => {
  const w = await make({ a: {} }, {});
  await w.list.addFile(loose('mine-1.0.jar', 'mine secret'));
  const e = w.list.entries()[0];
  assert.deepEqual([e.from, e.name, e.state, e.project, e.about.mods[0].id, e.file.name, e.file.sha1], ['file', 'mine', 'ok', null, 'mine', 'mine-1.0.jar', sha('mine secret')]);
  await w.list.setSetup(OLD);
  assert.equal(w.at('mine').state, 'ok');
  assert.equal((await w.list.fetch(e.key)).size, 11);
});

test('without a network a loose jar is still taken', async () => {
  const w = await make({}, {}); w.sites.modrinth.byHash = async () => { throw new Error('No connection'); };
  await w.list.addFile(loose('mine.jar', 'mine x'));
  assert.equal(w.at('mine').state, 'ok');
});

test('the same mod a second time, from anywhere, takes the place of the first', async () => {
  const w = await make({ a: {} });
  await w.list.add(w.project('a')); await w.list.describeAll({});
  const r = await w.list.addFile(loose('a-custom.jar', 'a my own build'));
  assert.deepEqual([w.list.entries().length, w.list.entries()[0].from, r.replaced], [1, 'file', 'a']);
  const again = await w.list.addFile(loose('copy of it.jar', 'a my own build'));
  assert.deepEqual([w.list.entries().length, again.replaced], [1, null]);
  await w.list.add(w.project('a')); await w.list.describeAll({});
  assert.deepEqual([w.list.entries().length, w.list.entries()[0].from], [1, 'modrinth'], 'the later choice counts');
});

test('found out only when the files are read: the later choice still counts', async () => {
  const w = await make({ a: {} });
  await w.list.add(w.project('a')); await w.list.addFile(loose('a-custom.jar', 'a my own build'));
  assert.equal(w.list.entries().length, 2);
  await w.list.describeAll({});
  assert.deepEqual(w.list.entries().map((e) => e.from), ['file']);
});

test('somebody\'s own build in place of a mod keeps the libraries that one brought', async () => {
  const w = await make({ a: { needs: ['lib'] }, lib: {}, x: {} });
  await w.list.add(w.project('a')); await w.list.add(w.project('x')); await w.list.describeAll({});
  await w.list.addFile(loose('a-custom.jar', 'a my own build'));
  await w.list.remove(w.at('x').key);
  assert.deepEqual(w.names(), ['a', 'lib']);
  await w.list.remove(w.at('a').key);
  assert.deepEqual(w.names(), []);
});

test('a file that is no mod is refused with the reason', async () => {
  const w = await make({}, { hands: { describe: async (s, name) => ({ name, kind: 'other', why: 'This is a resource pack, not a mod', mods: [], inside: [] }) } });
  await assert.rejects(w.list.addFile(loose('pack.zip', 'x')), /resource pack/);
  assert.equal(w.list.entries().length, 0);
});

test('what is downloaded must be the file the site described', async () => {
  const w = await make({ a: {} }, { hands: { download: async () => bytesOf('something else') } });
  await w.list.add(w.project('a'));
  await assert.rejects(w.list.fetch(w.at('a').key), /not the file/);
});

test('files CurseForge gives no address for: from Modrinth when it is there, else only the user can get them', async () => {
  const w = await make({ a: { site: 'curseforge', blocked: true, alsoOnModrinth: true }, b: { site: 'curseforge', blocked: true }, c: {} });
  for (const n of ['a', 'b', 'c']) await w.list.add(w.project(n));
  assert.match(w.at('a').file.url, /^https:\/\/mr\//);
  assert.deepEqual(w.list.waiting(), [{ key: w.at('b').key, name: 'b-1.21.1.jar', page: 'https://x/b/download/f-b-1.21.1', size: 15, sha1: sha('b@1.21.1 fabric') }]);
  await assert.rejects(w.list.fetch(w.at('b').key), /browser/);
  assert.equal(await w.list.offer(loose('b-1.21.1.jar', 'b@1.21.1 fabriX')), false, 'the right name and size, but another file');
  assert.equal(await w.list.offer(loose('b (1).jar', 'b@1.21.1 fabric')), true);
  assert.deepEqual([w.list.waiting(), (await w.list.fetch(w.at('b').key)).size], [[], 15]);
});

test('describing: every file once, with progress, and it can be stopped', async () => {
  const w = await make({ a: {}, b: {}, c: {}, d: { games: [] } }), seen = [];
  for (const n of ['a', 'b', 'c', 'd']) await w.list.add(w.project(n));
  await w.list.describeAll({ onProgress: (d, t) => seen.push([d, t]) });
  assert.deepEqual([w.described.length, seen[seen.length - 1], w.at('a').about.mods[0].id, w.at('d').about], [3, [3, 3], 'a', null]);
  await w.list.describeAll({});
  assert.equal(w.described.length, 3, 'not twice');
  const v = await make({ a: {}, b: {}, c: {} }); for (const n of ['a', 'b', 'c']) await v.list.add(v.project(n));
  assert.equal(await v.list.describeAll({ stop: () => true }), false);
  assert.equal(v.described.length, 0);
});

test('one file that cannot be read does not end the others', async () => {
  const w = await make({ a: {}, b: {} }, { hands: { open: async (f) => { if (f.project === 'a') throw new Error('server said 500'); return loose(f.name, 'b'); } } });
  await w.list.add(w.project('a')); await w.list.add(w.project('b')); await w.list.describeAll({});
  assert.deepEqual([w.at('a').about, w.at('a').note, w.at('b').about.kind], [null, 'server said 500', 'mod']);
});

test('the list comes back after a restart, without looking anything up', async () => {
  const w = await make({ a: { needs: ['lib'] }, lib: {} });
  await w.list.add(w.project('a')); await w.list.addFile(loose('mine.jar', 'mine x')); await w.list.save();
  const s = shop({ a: {}, lib: {} }), again = ModList.create({ sites: s.sites, ...hands(), store: w.store, keep: w.keep });
  assert.deepEqual(await again.restore(), NEW);
  assert.deepEqual(again.entries().map((e) => [e.name, e.from, e.state, e.file.name, !!e.because]), w.list.entries().map((e) => [e.name, e.from, e.state, e.file.name, !!e.because]));
  assert.deepEqual(s.asked, []);
  assert.equal((await again.fetch(again.entries().find((e) => e.name === 'mine').key)).size, 6);
  assert.equal(await ModList.create({ sites: s.sites, ...hands() }).restore(), null);
});

test('whoever watches the list hears of every change', async () => {
  const w = await make({ a: {} }); let n = 0; const stop = w.list.onChange(() => n++);
  await w.list.add(w.project('a')); assert.ok(n >= 2);
  const before = n; await w.list.remove(w.at('a').key); assert.ok(n > before);
  stop(); const end = n; await w.list.add(w.project('a')); assert.equal(n, end);
});

// ---------------------------------------------------------------- modpacks
/** A pack as js/packs.js gives it: files = SiteFiles or { project, file } numbers, jars = { name: text }. */
function pack(files, jars = {}, more = {}) {
  const f = (x) => ({ path: 'mods/' + (x.name || ''), name: x.name || '', url: x.url || null, sha1: x.sha1 || '', sha512: '', size: x.size || 0, side: x.side || 'both', project: x.number || null, file: x.wants || null });
  return { kind: 'mrpack', name: 'P', game: '1.21.1', loader: 'fabric', build: '0.16.10', files: files.map(f), jars: Object.keys(jars).map((name) => ({ name, path: 'overrides/mods/' + name })), reports: [], read: async (j) => bytesOf(jars[j.name]), ...more };
}
const decide = () => NEW;

test('a modpack is taken over as it is: its own files, not newer ones, and nothing is brought along', async () => {
  const w = await make({ a: { needs: ['b'] }, b: {}, before: {} }, { setup: OLD });
  await w.list.add(w.project('before'));
  const [fa] = await w.sites.modrinth.files('a', NEW), old = { name: 'x.jar', url: 'https://cdn/x%40y', sha1: 'e'.repeat(40), size: 9 };
  w.asked.length = 0;
  const r = await w.list.open(pack([{ ...fa, side: 'client' }, old, { name: 'srv.jar', side: 'server', sha1: 'f'.repeat(40) }], {}), decide);
  assert.deepEqual(r, { left: ['srv.jar'] });
  assert.deepEqual(w.list.setup(), NEW);
  assert.deepEqual(w.list.entries().map((e) => [e.key, e.name, e.from, e.file.name, e.file.url, e.state]), [['modrinth:a', 'a', 'modrinth', 'a-1.21.1.jar', fa.url, 'ok'], ['file:' + 'e'.repeat(40), 'x.jar', 'file', 'x.jar', 'https://cdn/x%40y', 'ok']]);
  assert.deepEqual(w.asked, ['modrinth projects a'], 'one question for all of them, none for newer files');
});

test('jars inside a pack: what Modrinth knows is its mod, the rest is kept', async () => {
  const w = await make({ a: {} }), seen = [];
  await w.list.open(pack([], { 'renamed.jar': 'a@1.21.1 fabric', 'mine.jar': 'mine@1' }), (abouts) => { seen.push(...abouts.map((x) => x.mods[0].id)); return NEW; }, { onProgress: (n, of) => seen.push(`${n}/${of}`) });
  assert.deepEqual(seen, ['1/2', '2/2', 'a', 'mine']);
  assert.deepEqual(w.list.entries().map((e) => [e.key, e.name, e.about.mods[0].id]), [['modrinth:a', 'a', 'a'], [`file:${sha('mine@1')}`, 'mine', 'mine']]);
  assert.deepEqual(Array.from(w.kept.keys()), [`mods/${sha('mine@1')}.jar`]);
  assert.equal(await (await w.list.fetch(`file:${sha('mine@1')}`)).text(), 'mine@1');
  await w.list.open(pack([], {}), decide);
  assert.deepEqual([w.list.entries(), Array.from(w.kept.keys())], [[], []], 'the next pack takes the place of the first');
});

test('the same mod twice in a pack stays twice, each with a key of its own', async () => {
  const w = await make({ a: {} }), [f1] = await w.sites.modrinth.files('a', NEW), [f2] = await w.sites.modrinth.files('a', OLD);
  await w.list.open(pack([f1, f2, f1]), decide);
  await w.list.describeAll({});
  assert.deepEqual(w.list.entries().map((e) => [e.key, e.file.name]), [['modrinth:a', 'a-1.21.1.jar'], ['modrinth:a#2', 'a-1.20.1.jar'], ['modrinth:a#3', 'a-1.21.1.jar']]);
  w.list.remove('modrinth:a#3');
  w.list.remove('modrinth:a#2');
  assert.deepEqual(w.names(), ['a']);
});

test('without a network a pack still opens, with the names of its files', async () => {
  const w = await make({ a: {} }), [fa] = await w.sites.modrinth.files('a', NEW);
  w.sites.modrinth.byHash = async () => { throw new Error('No connection'); };
  await w.list.open(pack([fa], { 'mine.jar': 'mine@1' }), decide);
  assert.deepEqual(w.list.entries().map((e) => [e.name, e.from, e.state]), [['a-1.21.1.jar', 'file', 'ok'], ['mine', 'file', 'ok']]);
});

test('a CurseForge pack: numbers become mods with the key, and say so without it', async () => {
  const w = await make({ a: { site: 'curseforge' }, b: { site: 'curseforge', blocked: true, alsoOnModrinth: true }, c: { site: 'curseforge', blocked: true } });
  w.sites.curseforge.filesById = async (ids) => ids.filter((i) => i !== 'f-gone').map((i) => { const id = i.split('-')[1], text = `${id}@1.21.1 fabric`; return { site: 'curseforge', project: id, id: i, name: `${id}.jar`, url: id === 'a' ? 'https://cf/' + encodeURIComponent(text) : null, size: bytesOf(text).length, sha1: sha(text), needs: [], games: ['1.21.1'], loaders: ['fabric'], page: '' }; });
  const p = pack([{ number: 'a', wants: 'f-a' }, { number: 'b', wants: 'f-b' }, { number: 'c', wants: 'f-c' }, { number: 'gone', wants: 'f-gone' }]);
  w.sites.curseforge.on = () => false;
  await w.list.open(p, decide);
  assert.deepEqual(w.list.entries().map((e) => [e.key, e.name, e.state]), ['a', 'b', 'c', 'gone'].map((i) => [`curseforge:${i}`, `CurseForge mod ${i}`, 'failed']));
  assert.match(w.at('CurseForge mod a').note, /key/);
  assert.equal(w.at('CurseForge mod a').project.page, 'https://www.curseforge.com/projects/a');
  w.sites.curseforge.on = () => true;
  await w.list.save();
  const later = ModList.create({ sites: w.sites, store: w.store, keep: w.keep, describe: w.describe, download: w.download });
  await later.restore();
  w.list = later; w.at = (n) => later.entries().find((e) => e.name === n);
  await w.list.setSetup(NEW); // the key was entered
  assert.deepEqual(w.list.entries().map((e) => [e.name, e.state, !!(e.file && e.file.url)]), [['a', 'ok', true], ['b', 'ok', true], ['c', 'ok', false], ['CurseForge mod gone', 'none', false]]);
  assert.deepEqual(w.list.waiting().map((x) => x.name), ['c.jar']);
});

test('only the build or Java changed: nothing is looked for again', async () => {
  const w = await make({ a: {}, down: { down: true } });
  await w.list.add(w.project('a')); await w.list.add(w.project('down'));
  w.asked.length = 0;
  await w.list.setSetup({ ...NEW, build: '0.17.0' });
  assert.deepEqual([w.asked, w.list.setup().build], [['modrinth files down 1.21.1'], '0.17.0'], 'only what failed before');
  await w.list.setSetup({ ...NEW, loader: 'quilt' });
  assert.equal(w.at('a').state, 'none', 'another loader is another question');
});

test('another version for a pack: every mod looks for its file, and one that was there twice is one', async () => {
  const w = await make({ a: {} }), [f1] = await w.sites.modrinth.files('a', NEW), [f2] = await w.sites.modrinth.files('a', OLD);
  await w.list.open(pack([f2, f1], { 'mine.jar': 'mine@1' }), decide);
  await w.list.setSetup(OLD);
  assert.deepEqual(w.list.entries().map((e) => [e.key, e.file.name]), [['modrinth:a', 'a-1.20.1.jar'], [`file:${sha('mine@1')}`, 'mine.jar']]);
  assert.ok(w.list.entries().every((e) => !e.project || !e.asIs));
});

test('opening a pack can be stopped, and the list stays as it was', async () => {
  const w = await make({ a: {} });
  await w.list.add(w.project('a'));
  assert.equal(await w.list.open(pack([], { 'x.jar': 'x@1', 'y.jar': 'y@1' }), () => assert.fail('not asked'), { stop: () => true }), null);
  assert.deepEqual([w.names(), w.list.setup()], [['a'], NEW]);
});

test('no room to keep a jar: it can be looked at, and saving says what is missing', async () => {
  const w = await make({}, { hands: { keep: { put: async () => { throw new Error('full'); }, source: async () => null, remove: async () => {} } } });
  await w.list.open(pack([], { 'mine.jar': 'mine@1' }), decide);
  const [e] = w.list.entries();
  assert.deepEqual([e.about.mods[0].id, e.held], ['mine', '']);
  assert.match(e.note, /not be kept/);
  assert.deepEqual(w.list.waiting(), []);
  await assert.rejects(w.list.fetch(e.key), /mine\.jar.*add it again/);
});

test('a pack that was opened is there again after a restart', async () => {
  const w = await make({ a: {} }), [f1] = await w.sites.modrinth.files('a', NEW), [f2] = await w.sites.modrinth.files('a', OLD);
  await w.list.open(pack([f1, f2], { 'mine.jar': 'mine@1' }), decide);
  await w.list.save();
  const again = ModList.create({ sites: w.sites, store: w.store, keep: w.keep, describe: w.describe, download: w.download });
  assert.deepEqual(await again.restore(), NEW);
  await again.describeAll({});
  assert.deepEqual(again.entries().map((e) => [e.key, e.about.mods[0].id]), [['modrinth:a', 'a'], ['modrinth:a#2', 'a'], [`file:${sha('mine@1')}`, 'mine']]);
});

test('a pack stays as it is when only the build changes: what its mods require is not brought in', async () => {
  const w = await make({ a: { needs: ['b'] }, b: {} }), [fa] = await w.sites.modrinth.files('a', NEW);
  await w.list.open(pack([fa]), decide);
  await w.list.setSetup({ ...NEW, build: '9' });
  assert.deepEqual(w.names(), ['a']);
});

test('a CurseForge pack without the key, then another version, then the key: the file for that version', async () => {
  const w = await make({ a: { site: 'curseforge' } });
  w.sites.curseforge.filesById = async () => assert.fail('the pack\'s own file is not wanted any more');
  w.sites.curseforge.on = () => false;
  await w.list.open(pack([{ number: 'a', wants: 'f-a' }]), decide);
  await w.list.setSetup(OLD);
  assert.deepEqual(w.list.entries().map((e) => [e.state, /key/.test(e.note)]), [['failed', true]], 'not "no file", nobody was asked');
  w.sites.curseforge.on = () => true;
  await w.list.setSetup(OLD);
  assert.deepEqual(w.list.entries().map((e) => [e.state, e.file.name]), [['ok', 'a-1.20.1.jar']]);
});

test('answers for the numbers of a pack do not land in a later setup', async () => {
  const w = await make({ a: { site: 'curseforge' } }), first = (await w.sites.curseforge.files('a', NEW))[0];
  w.sites.curseforge.on = () => false;
  await w.list.open(pack([{ number: 'a', wants: 'f-a' }]), decide);
  let go; const gate = new Promise((r) => { go = r; });
  w.sites.curseforge.filesById = async () => { await gate; return [{ ...first, id: 'f-a' }]; };
  w.sites.curseforge.on = () => true;
  const one = w.list.setSetup({ ...NEW, build: '2' }), two = w.list.setSetup(OLD);
  go(); await one; await two;
  assert.deepEqual(w.list.entries().map((e) => e.file.name), ['a-1.20.1.jar']);
});

test('stopped at the very end, nothing is left lying around', async () => {
  let stopped = false;
  const w = await make({ a: {} });
  await w.list.add(w.project('a'));
  assert.equal(await w.list.open(pack([], { 'x.jar': 'x@1' }), () => { stopped = true; return OLD; }, { stop: () => stopped }), null);
  assert.deepEqual([w.names(), w.list.setup(), Array.from(w.kept.keys())], [['a'], NEW, []]);
});

test('names for saving: each once, and none that leaves the folder', async () => {
  const w = await make({}), f = (name, n) => ({ name, sha1: String(n).repeat(40), size: 1, url: 'https://x/' + n });
  await w.list.open(pack([f('a.jar', 1), f('A.jar', 2), f('../../b.jar', 3), f('C:\\x\\c?.jar', 4), f('..', 5), f('d', 6), f('con.jar', 7), f('a (2).jar', 8)]), decide);
  assert.deepEqual(Array.from(w.list.names().values()), ['a.jar', 'A (2).jar', 'b.jar', 'c_.jar', 'mod.jar', 'd.jar', '_con.jar', 'a (2) (2).jar']);
  assert.deepEqual(Array.from(w.list.names().keys()), w.list.entries().map((e) => e.key));
});

// ---------------------------------------------------------------- many files at once, and other files for a mod
test('many jars at once: the site is asked once for all of them, and what is no mod is named', async () => {
  const w = await make({ a: { needs: ['lib'] }, b: {}, lib: {} }), steps = [];
  w.asked.length = 0;
  const describe = w.describe;
  const list = ModList.create({ sites: w.sites, store: w.store, keep: w.keep, download: w.download, describe: async (s, n) => (n === 'bad.jar' ? { name: n, kind: 'other', why: 'no mod in it', mods: [], loaders: [], inside: [] } : describe(s, n)) });
  await list.setSetup(NEW);
  w.asked.length = 0;
  const r = await list.addFiles([loose('1.jar', 'a@1.21.1 fabric'), loose('bad.jar', 'x'), loose('2.jar', 'b@1.21.1 fabric'), loose('mine.jar', 'mine@1'), loose('same.jar', 'mine@1')], { onProgress: (n, of) => steps.push(`${n}/${of}`) });
  assert.deepEqual([r.added.map((e) => e.name), r.replaced, r.refused], [['a', 'b', 'mine'], [], [{ name: 'bad.jar', why: 'no mod in it' }]]);
  assert.deepEqual(list.entries().map((e) => e.name).sort(), ['a', 'b', 'lib', 'mine']);
  assert.deepEqual(w.asked.slice(0, 1), ['modrinth projects a,b'], 'one question for all');
  assert.equal(steps[steps.length - 1], '5/5');
});

test('of the same mod twice among the files the later one stays, and that is said', async () => {
  const w = await make({}), r = await w.list.addFiles([loose('m-1.jar', 'mine@1'), loose('m-2.jar', 'mine@2')]);
  assert.deepEqual([w.names(), r.replaced, w.at('mine').file.name], [['mine'], ['mine'], 'm-2.jar']);
});

test('adding many files can be stopped', async () => {
  const w = await make({}); let n = 0;
  await w.list.addFiles([loose('1.jar', 'one@1'), loose('2.jar', 'two@1'), loose('3.jar', 'three@1')], { stop: () => n++ >= 2 });
  assert.deepEqual(w.names(), ['one', 'two']);
});

test('another file for a mod: looked for again, or given', async () => {
  const o = await make({}); const { entry: e0 } = await o.list.addFile(loose('m.jar', 'mine@1'));
  await assert.rejects(o.list.renew(e0.key), /file of your own/);
  const w = await make({ a: { needs: ['b'] }, b: {} }), [old] = await w.sites.modrinth.files('a', OLD);
  await w.list.open(pack([old]), decide);
  const [key] = w.list.entries().map((e) => e.key), e = await w.list.renew(key);
  assert.deepEqual([e.file.name, e.asIs, w.names()], ['a-1.21.1.jar', false, ['a', 'b']], 'now the newest for this setup, with what it requires');
  await w.list.swap(key, old, { name: 'a', kind: 'mod', loaders: [], mods: [{ id: 'a', version: '7' }], inside: [] });
  assert.deepEqual([w.at('a').file.name, w.at('a').about.mods[0].version, w.at('a').state], ['a-1.20.1.jar', '7', 'ok']);
});

test('looking into only some of the mods', async () => {
  const w = await make({ a: {}, b: {} });
  await w.list.add(w.project('a')); await w.list.add(w.project('b'));
  const steps = [];
  await w.list.describeAll({ only: (e) => e.name === 'b', onProgress: (n, of) => steps.push(`${n}/${of}`) });
  assert.deepEqual([w.described, steps], [['b-1.21.1.jar'], ['1/1']]);
});

test('without a loader no site is asked: plain Minecraft runs no mods', async () => {
  const w = await make({ a: {} });
  await w.list.add(w.project('a'));
  w.asked.length = 0;
  await w.list.setSetup({ game: '1.21.1', loader: '' });
  assert.deepEqual([w.asked, w.at('a').state, w.at('a').note], [[], 'none', 'Plain Minecraft runs no mods: choose a loader']);
});

test('emptying the list also gives back the room of its files', async () => {
  const w = await make({ a: {} });
  await w.list.add(w.project('a')); await w.list.addFile(loose('mine.jar', 'mine@1'));
  w.list.clear();
  assert.deepEqual([w.names(), Array.from(w.kept.keys())], [[], []]);
});

test('the file of a mod that another one takes the place of is given back', async () => {
  const w = await make({});
  await w.list.addFile(loose('m-1.jar', 'mine@1')); await w.list.addFile(loose('m-2.jar', 'mine@2'));
  assert.deepEqual(Array.from(w.kept.keys()), [`mods/${sha('mine@2')}.jar`]);
});

test('a damaged jar in a pack is named, the rest of the pack opens', async () => {
  const w = await make({}), p = pack([], { 'good.jar': 'good@1', 'bad.jar': 'x' }), read = p.read;
  p.read = async (j) => { if (j.name === 'bad.jar') throw new Error('mods/bad.jar is damaged'); return read(j); };
  await w.list.open(p, decide);
  assert.deepEqual(w.list.entries().map((e) => [e.name, e.about.kind, e.about.why || '']), [['good', 'mod', ''], ['bad.jar', 'broken', 'mods/bad.jar is damaged']]);
  assert.deepEqual(Array.from(w.kept.keys()), [`mods/${sha('good@1')}.jar`]);
});

test('a file a pack wants from a foreign place is not loaded, and that is said', async () => {
  const w = await make({}), p = pack([{ name: 'odd.jar', sha1: 'e'.repeat(40), size: 9 }]);
  p.files[0].host = 'evil.example';
  await w.list.open(p, decide);
  assert.match(w.list.entries()[0].note, /evil\.example/);
});

test('when a file can be read at the second try, the trouble of the first is forgotten', async () => {
  let down = true; const kept = [];
  const w = await make({ a: {} }, { hands: { download: async (url) => { if (down) throw new Error('No connection'); kept.push(url); return bytesOf(decodeURIComponent(url.split('/').pop())); } } });
  await w.list.add(w.project('a')); await w.list.describeAll({});
  assert.equal(w.at('a').note, 'No connection');
  down = false; await w.list.describeAll({});
  assert.deepEqual([w.at('a').note, !!w.at('a').about], ['', true]);
});
