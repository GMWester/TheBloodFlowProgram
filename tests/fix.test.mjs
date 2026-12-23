import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Fix, Known } = load('js/ranges.js', 'js/net.js', 'js/loaders.js', 'js/sites.js', 'js/known.js', 'js/fix.js');
const SETUP = { game: '1.21.1', normal: '1.21.1', loader: 'fabric', build: '0.16.10' };
/** A world of mods: projects = { slug: { id (the mod's), versions: ['2', '1'] (newest first), name } }; a list that remembers what was done. */
function world(projects, entries = [], { builds = [], extra = {} } = {}) {
  const done = [], asked = [];
  const P = (slug) => ({ site: 'modrinth', id: 'P-' + slug, slug, name: projects[slug].name || slug });
  const F = (slug, v, i) => ({ site: 'modrinth', project: 'P-' + slug, id: `${slug}@${v}`, name: `${slug}-${v}.jar`, version: v, channel: projects[slug].beta === v ? 'beta' : 'release', time: 100 - i, url: `https://x/${slug}@${v}`, loaders: ['fabric'], games: ['1.21.1'], needs: [], sha1: slug + v });
  const sites = {
    modrinth: { on: () => true, async projects(ids) { asked.push('projects ' + ids.join()); return Object.keys(projects).filter((s) => ids.includes(s) || ids.includes('P-' + s)).map(P); }, async files(id) { const s = id.slice(2); return projects[s].versions.map((v, i) => F(s, v, i)); } },
    curseforge: { on: () => false },
    async search(q) { asked.push('search ' + q.text); return { items: Object.keys(projects).filter((s) => projects[s].found && q.text.split(' ').some((w) => projects[s].found.includes(w))).map(P) }; },
  };
  const list = {
    entries: () => entries, setup: () => SETUP,
    remove(key) { done.push('remove ' + key); },
    async add(project) { done.push('add ' + project.slug); const e = { key: 'modrinth:' + project.id, name: project.name, project, file: F(project.slug, projects[project.slug].versions[0], 0) }; entries.push(e); return e; },
    async swap(key, file) { done.push(`swap ${key} ${file.name}`); },
    async renew(key) { const e = entries.find((x) => x.key === key); done.push('renew ' + key); Object.assign(e, extra.renewed || {}); return e; },
  };
  const describe = async (src, name) => { const [slug, v] = src.split('/').pop().split('@'); asked.push('read ' + name); if (projects[slug].broken) throw new Error('x'); return { name, mods: [{ id: projects[slug].id, name: slug, version: v, provides: projects[slug].provides || [] }], inside: projects[slug].inside || [] }; };
  const fix = Fix.create({ list, sites, open: async (f) => f.url, describe, builds: () => builds.map((version) => ({ version })), setBuild: async (v) => { done.push('build ' + v); } });
  return { fix, done, asked };
}
const any = [{ spec: '*', style: 'fabric' }], at = (spec) => [{ spec, style: 'fabric' }];
const entry = (key, more = {}) => ({ key, name: key.toUpperCase(), project: null, file: { name: key + '.jar', needs: [], site: 'modrinth' }, ...more });

test('take one out', async () => {
  const w = world({}, [entry('a')]);
  assert.match(await w.fix.run({ keys: ['a'], fix: { action: 'remove', key: 'a' } }), /^A /);
  assert.deepEqual(w.done, ['remove a']);
});

test('what is missing: the page of the mod that wants it names it', async () => {
  const wants = entry('big', { file: { name: 'big.jar', site: 'modrinth', needs: [{ project: 'P-strange-name', kind: 'required' }, { project: 'P-other', kind: 'optional' }] } });
  const w = world({ 'strange-name': { id: 'libx', versions: ['1'] }, other: { id: 'other', versions: ['1'] } }, [wants]);
  assert.match(await w.fix.run({ keys: ['big'], fix: { action: 'add', id: 'libx', specs: any } }), /strange-name/);
  assert.deepEqual([w.done, w.asked[0]], [['add strange-name'], 'projects P-strange-name']);
});

test('else its address is tried: the known one, its id, and its id with dashes', async () => {
  assert.equal(Known.slugs['cloth-config2'], 'cloth-config');
  const a = world({ 'cloth-config': { id: 'cloth-config2', versions: ['1'] } }, [entry('m')]);
  await a.fix.run({ keys: ['m'], fix: { action: 'add', id: 'cloth-config2', specs: any } });
  assert.deepEqual(a.done, ['add cloth-config']);
  const b = world({ 'some-lib': { id: 'some_lib', versions: ['1'] } }, [entry('m')]);
  await b.fix.run({ keys: ['m'], fix: { action: 'add', id: 'some_lib', specs: any } });
  assert.deepEqual(b.done, ['add some-lib']);
});

test('ids written as one word: "puzzleslib" is tried as "puzzles-lib", and searched as two words', async () => {
  const a = world({ 'puzzles-lib': { id: 'puzzleslib', versions: ['1'] } }, [entry('m')]);
  await a.fix.run({ keys: ['m'], fix: { action: 'add', id: 'puzzleslib', specs: any } });
  assert.deepEqual([a.done, a.asked[0]], [['add puzzles-lib'], 'projects puzzleslib,puzzles-lib']);
  const b = world({ odd: { id: 'yungsapi', versions: ['1'], found: 'yungs' } }, [entry('m')]);
  await b.fix.run({ keys: ['m'], fix: { action: 'add', id: 'yungsapi', specs: any } });
  assert.ok(b.asked.includes('search yungs api'));
});

test('else it is searched; only a mod that really has the id is taken', async () => {
  const w = world({ 'some-lib': { id: 'other', versions: ['1'] }, 'lib-for-some': { id: 'some_lib', versions: ['1'], found: 'some lib' }, broken: { id: 'some_lib', versions: ['1'], broken: true, found: 'some' } }, [entry('m')]);
  await w.fix.run({ keys: ['m'], fix: { action: 'add', id: 'some_lib', specs: any } });
  assert.deepEqual(w.done, ['add lib-for-some']);
  assert.ok(w.asked.includes('search some lib'));
  const provides = world({ jade: { id: 'jade', versions: ['1'], provides: [{ id: 'waila', version: '1' }], found: 'waila' } }, [entry('m')]);
  await provides.fix.run({ keys: ['m'], fix: { action: 'add', id: 'waila', specs: any } });
  assert.deepEqual(provides.done, ['add jade'], 'or stands in for it');
});

test('looking for a mod: not among those already there, not on a site that does not answer, not twice, and also inside other jars', async () => {
  const need = (project) => ({ project, kind: 'required' }), there = entry('t', { project: { site: 'modrinth', id: 'P-there', name: 'T' } });
  const a = world({ there: { id: 'there', versions: ['1'] }, libx: { id: 'libx', versions: ['1'] } }, [entry('m', { file: { name: 'm.jar', site: 'modrinth', needs: [need('P-there'), need('P-libx')] } }), there]);
  await a.fix.run({ keys: ['m'], fix: { action: 'add', id: 'libx', specs: any } });
  assert.equal(a.asked[0], 'projects P-libx');
  const b = world({ api: { id: 'api', versions: ['1'], inside: [{ mods: [{ id: 'part-v1', version: '4', provides: [] }], inside: [] }], found: 'part' } }, [entry('m')]);
  await b.fix.run({ keys: ['m'], fix: { action: 'add', id: 'part-v1', specs: at('>=3') } });
  assert.deepEqual(b.done, ['add api']);
  const c = world({ odd: { id: 'other', versions: ['1'], found: 'odd' } }, [entry('m')]);
  await assert.rejects(c.fix.run({ keys: ['m'], fix: { action: 'add', id: 'odd', specs: any } }), /was found/);
  assert.equal(c.asked.filter((x) => x === 'read odd-1.jar').length, 1, 'found by its address and by the search, read once');
  const d = world({ lib: { id: 'lib', versions: ['2', '1'] } }, [entry('m'), entry('l', { project: { site: 'curseforge', id: '5', name: 'Lib', also: { site: 'modrinth', id: 'P-lib', name: 'Lib' } } })]);
  await d.fix.run({ keys: ['m', 'l'], fix: { action: 'version', key: 'l', id: 'lib', specs: at('<2') } });
  assert.deepEqual(d.done, ['swap l lib-1.jar'], 'CurseForge without a key is passed over');
});

test('not found: said, with words to look for by hand', async () => {
  const w = world({}, [entry('m')]);
  await assert.rejects(w.fix.run({ keys: ['m'], fix: { action: 'add', id: 'secret_lib', specs: any } }), (e) => /secret_lib/.test(e.message) && e.search === 'secret lib');
  assert.deepEqual(w.done, []);
});

test('the version that is wanted, not simply the newest', async () => {
  const w = world({ lib: { id: 'lib', versions: ['3', '2', '1'] } }, [entry('m')]);
  await w.fix.run({ keys: ['m'], fix: { action: 'add', id: 'lib', specs: [...at('>=2'), ...at('<3')] } });
  assert.deepEqual(w.done, ['add lib', 'swap modrinth:P-lib lib-2.jar']);
  const v = world({ lib: { id: 'lib', versions: ['3', '2', '1'], beta: '2' } }, [entry('m'), entry('l', { project: { site: 'modrinth', id: 'P-lib', name: 'Lib' } })]);
  assert.match(await v.fix.run({ keys: ['m', 'l'], fix: { action: 'version', key: 'l', id: 'lib', specs: at('<3') } }), /lib-1\.jar/, 'a release before a beta');
  assert.deepEqual(v.done, ['swap l lib-1.jar']);
  await assert.rejects(v.fix.run({ keys: ['m', 'l'], fix: { action: 'version', key: 'l', id: 'lib', specs: at('>=9') } }), /L has no file .*version 9/);
  await assert.rejects(world({}, [entry('m'), entry('own')]).fix.run({ keys: ['m', 'own'], fix: { action: 'version', key: 'own', id: 'own', specs: any } }), /file of your own/);
});

test('a file for this setup: for a mod of a site, and for a file of the user\'s own when a site has the mod', async () => {
  const site = { project: { site: 'modrinth', id: 'P-a', name: 'A' } };
  const ok = world({}, [entry('a', site)], { extra: { renewed: { state: 'ok', file: { name: 'a-new.jar' } } } });
  assert.match(await ok.fix.run({ keys: ['a'], fix: { action: 'other', key: 'a' } }), /a-new\.jar/);
  const none = world({}, [entry('a', site)], { extra: { renewed: { state: 'none', file: null } } });
  await assert.rejects(none.fix.run({ keys: ['a'], fix: { action: 'other', key: 'a' } }), /A has no file for 1\.21\.1/);
  const down = world({}, [entry('a', site)], { extra: { renewed: { state: 'failed', note: 'No connection to x' } } });
  await assert.rejects(down.fix.run({ keys: ['a'], fix: { action: 'other', key: 'a' } }), /^Error: No connection to x$/);
  const same = world({}, [entry('a', site)], { extra: { renewed: { state: 'ok' } } });
  await assert.rejects(same.fix.run({ keys: ['a'], fix: { action: 'other', key: 'a' } }), /no other file/, 'the site calls it right, the file does not');
  const mine = world({ mymod: { id: 'mymod', versions: ['5'] } }, [entry('x', { about: { mods: [{ id: 'mymod' }] } })]);
  await mine.fix.run({ keys: ['x'], fix: { action: 'other', key: 'x' } });
  assert.deepEqual(mine.done, ['remove x', 'add mymod']);
  const unknown = world({}, [entry('x', { about: { mods: [{ id: 'nobody' }] } })]);
  await assert.rejects(unknown.fix.run({ keys: ['x'], fix: { action: 'other', key: 'x' } }), /X/);
  assert.deepEqual(unknown.done, [], 'the own file stays');
});

test('another build of the loader: the newest that everyone takes', async () => {
  const w = world({}, [], { builds: ['47.4.1', '47.3.0', '47.2.0', '47.1.0'] });
  assert.match(await w.fix.run({ keys: ['a'], fix: { action: 'build', specs: [{ spec: '[47.2.0,47.4)', style: 'maven' }] } }), /47\.3\.0/);
  assert.deepEqual(w.done, ['build 47.3.0']);
  await assert.rejects(w.fix.run({ keys: ['a'], fix: { action: 'build', specs: [{ spec: '[48,)', style: 'maven' }] } }), /no build/i);
  await w.fix.run({ keys: ['a'], fix: { action: 'build', specs: [], not: [{ spec: '[47.3,)', style: 'maven' }] } });
  assert.equal(w.done[1], 'build 47.2.0', 'one that is not refused');
});

test('Java cannot be changed here', async () => {
  await assert.rejects(world({}).fix.run({ keys: ['a'], fix: { action: 'java', java: 21 } }), /Java 21/);
  await assert.rejects(world({}).fix.run({ keys: ['a'], fix: null }), Error);
});
