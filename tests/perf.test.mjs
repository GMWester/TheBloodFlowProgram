import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Perf, Known, Check, Sites } = load('js/ranges.js', 'js/net.js', 'js/loaders.js', 'js/known.js', 'js/check.js', 'js/sites.js', 'js/perf.js');
const NEW = { game: '1.21.1', normal: '1.21.1', loader: 'fabric', build: '0.16.10', java: 21 };
const spot = (slug) => Known.roles.flatMap((r) => r.mods).find((m) => m.slug === slug);
/** Something found on the site, as Perf.find gives it. */
function hit(slug, { needs = [], breaks = [], version = '1' } = {}) {
  const m = spot(slug), name = slug[0].toUpperCase() + slug.slice(1);
  return { project: { site: 'modrinth', id: m.project, slug, name }, file: { name: slug + '.jar', games: ['1.21.1'], loaders: ['fabric'] },
    about: { name: slug + '.jar', kind: 'mod', loaders: ['fabric'], java: 17, inside: [], packages: [], mods: [{ id: m.id, name, version, loader: 'fabric', side: 'both', needs, breaks: breaks.map((id) => ({ id, spec: '*', style: 'fabric' })), provides: [] }] } };
}
const check = (files) => Check.run(NEW, files);
const brief = (r) => ({ take: r.take.map((x) => x.project.slug), there: r.there.map((x) => x.name), left: r.left.map((x) => `${x.project.slug}: ${x.why}`) });

test('one mod for each job, the best one that has a file', () => {
  const r = Perf.set([hit('embeddium'), hit('sodium'), hit('ferrite-core'), hit('lithium')], { check });
  assert.deepEqual(brief(r), { take: ['sodium', 'lithium', 'ferrite-core'], there: [], left: ['embeddium: Does the same as Sodium'] });
  assert.ok(r.take.every((x) => x.what.length > 5 && x.role && x.file));
  assert.deepEqual(brief(Perf.set([hit('embeddium')], { check })).take, ['embeddium']);
  assert.deepEqual(brief(Perf.set([], { check })), { take: [], there: [], left: [] });
});

test('one that does not go with those before it is left out, with the reason, and the next one gets its turn', () => {
  const r = Perf.set([hit('sodium'), hit('better-block-entities', { breaks: ['sodium'] }), hit('ebe')], { check });
  assert.deepEqual(brief(r).take, ['sodium', 'ebe']);
  assert.match(brief(r).left[0], /^better-block-entities: .*does not work together with Sodium/);
});

test('mild conflicts count too: the set has to go together', () => {
  const soft = hit('ebe'); soft.about.mods[0].breaks = [{ id: 'sodium', spec: '*', style: 'fabric', soft: true }];
  assert.deepEqual(brief(Perf.set([hit('sodium'), soft], { check })).take, ['sodium']);
});

test('a mod is known by its project, also under a new address, and by its address on CurseForge', () => {
  const moved = hit('sodium'); moved.project = { ...moved.project, slug: 'sodium-renamed' };
  assert.deepEqual(brief(Perf.set([moved], { check })).take, ['sodium-renamed']);
  assert.equal(Perf.mark({ site: 'curseforge', id: '394468', slug: 'embeddium' }, [{ key: 's', ...hit('sodium') }]), 'Does the same as Sodium');
});

test('what the list already has counts: its job is done, and the others have to go with it', () => {
  const have = [{ key: 'file:x', ...hit('embeddium') }];
  const r = Perf.set([hit('sodium'), hit('lithium', { breaks: ['embeddium'] }), hit('ferrite-core')], { check, have });
  assert.deepEqual([brief(r).take, brief(r).there], [['ferrite-core'], ['Embeddium']]);
  assert.deepEqual(brief(r).left[0], 'sodium: Does the same as Embeddium');
  assert.equal(r.there[0].key, 'file:x');
  const itself = Perf.set([hit('sodium')], { check, have: [{ key: 'modrinth:s', ...hit('sodium') }] });
  assert.deepEqual(brief(itself), { take: [], there: ['Sodium'], left: [] }, 'a mod is not left out because of itself');
});

test('a mod in the list is known by its page too, whatever id its file has, and before the file was looked into', () => {
  const other = hit('krypton-fnp'); other.about.mods[0].id = 'krypton_old_name';
  const have = [{ key: 'modrinth:k', about: other.about, project: other.project, name: 'Krypton' }, { key: 'modrinth:s', about: null, project: hit('sodium').project, name: 'Sodium' }];
  const r = Perf.set([hit('krypton-fnp'), hit('sodium'), hit('embeddium')], { check, have });
  assert.deepEqual(brief(r), { take: [], there: ['Sodium', 'Krypton'], left: ['embeddium: Does the same as Sodium'] });
  assert.equal(Perf.mark({ slug: 'embeddium', id: 'x' }, have), 'Does the same as Sodium');
  const app = [{ key: 'modrinth:s', ...hit('sodium'), file: undefined, name: 'Sodium', games: ['1.21.1'], loaders: ['fabric'] }];
  assert.deepEqual(brief(Perf.set([hit('lithium'), hit('ebe', { breaks: ['sodium'] })], { check, have: app })).take, ['lithium'], 'what the app hands over is checked against as well');
  const cf = [{ key: 'curseforge:1', about: null, project: { site: 'curseforge', id: '1', slug: 'x', also: hit('sodium').project }, name: 'Sodium' }];
  assert.deepEqual(brief(Perf.set([hit('sodium')], { check, have: cf })).take, [], 'also when it is on both sites');
});

test('what a mod requires is no reason against it, the list brings it', () => {
  const lib = [{ id: 'cloth-config', spec: '*', style: 'fabric', optional: false, side: 'both' }];
  assert.deepEqual(brief(Perf.set([hit('moreculling', { needs: lib })], { check })).take, ['moreculling']);
  assert.deepEqual(brief(Perf.set([hit('embeddium'), hit('better-block-entities', { needs: [{ ...lib[0], id: 'sodium' }] })], { check })).take, ['embeddium'], 'but not one that would bring in another mod for a job that is taken');
  assert.deepEqual(brief(Perf.set([hit('sodium', { version: '0.6' }), hit('better-block-entities', { needs: [{ ...lib[0], id: 'sodium', spec: '>=0.8' }] })], { check })).take, ['sodium'], 'nor one that wants another version of what is there');
});

test('a mod whose file could not be looked into is still offered', () => {
  assert.deepEqual(brief(Perf.set([{ ...hit('sodium'), about: null }], { check })).take, ['sodium']);
});

test('mods that are not needed any more in newer versions are not asked for', () => {
  const at = (normal) => Perf.wanted({ ...NEW, game: normal, normal });
  assert.ok(at('1.19.3').includes(spot('lazydfu').project) && at('1.16.5').includes(spot('lazydfu').project));
  assert.ok(!at('1.19.4').includes(spot('lazydfu').project) && !at('26.1.2').includes(spot('lazydfu').project));
  assert.ok(at('26.1.2').includes(spot('sodium').project));
});

test('finding them: one question which of them there are, then their files, read in place', async () => {
  const asked = [], P = (slug) => ({ site: 'modrinth', id: spot(slug).project, slug, name: slug }), file = (id, loaders, time) => ({ id, name: id + '.jar', url: 'https://x/' + id, channel: 'release', time, loaders, games: ['1.21.1'], sha1: id });
  const sites = { modrinth: {
    async having(ids, q) { asked.push(`having ${ids.length > 20} ${q.game}`); return [P('sodium'), P('lithium'), P('ferrite-core'), P('krypton')]; },
    async files(id) { asked.push('files'); return id === spot('sodium').project ? [file('s-quilt', ['quilt'], 9), file('s2', ['fabric'], 5), file('s1', ['fabric'], 1)] : id === spot('lithium').project ? [] : [file('k', ['fabric'], 1)].map((f) => ({ ...f, url: id === spot('ferrite-core').project ? null : f.url })); } } };
  const found = await Perf.find({ sites, open: async (f) => f.url, describe: async (src, name) => { if (src.endsWith('/k')) throw new Error('No connection'); return { name, mods: [] }; } }, NEW);
  assert.deepEqual(asked, ['having true 1.21.1', 'files', 'files', 'files', 'files']);
  assert.deepEqual(found.map((x) => [x.project.slug, x.file.id, x.about && x.about.name]), [['sodium', 's2', 's2.jar'], ['krypton', 'k', null]], 'the newest for this loader; one without a file is not there; one that cannot be read has no description');
});

test('marking others: the same job as one in the list, or one it cannot stand', () => {
  const have = [{ key: 's', ...hit('sodium') }];
  assert.equal(Perf.mark({ slug: 'embeddium', id: spot('embeddium').project }, have), 'Does the same as Sodium');
  assert.match(Perf.mark({ slug: 'vulkanmod', id: 'x' }, have), /^Does not go with Sodium/);
  assert.equal(Perf.mark({ slug: 'chunky', id: 'y' }, have), '');
  assert.equal(Perf.mark({ slug: 'sodium', id: spot('sodium').project }, have), '');
  assert.equal(Perf.mark({ slug: 'lithium', id: spot('lithium').project }, have), '');
  const both = hit('rubidium'); both.about.mods.push({ ...both.about.mods[0], id: 'sodium' });
  assert.equal(Perf.mark({ slug: 'rubidium', id: spot('rubidium').project }, [{ key: 'r', ...both }]), '', 'Rubidium calls itself Sodium as well');
});

test('the list itself is in order: each mod once, with a project and an id, each job with a word on what it does', () => {
  const mods = Known.roles.flatMap((r) => r.mods), once = (l) => assert.equal(new Set(l).size, l.length);
  once(mods.map((m) => m.slug)); once(mods.map((m) => m.project)); once(Known.roles.map((r) => r.role));
  for (const m of mods) assert.ok(/^[A-Za-z0-9]{8}$/.test(m.project) && m.id === m.id.toLowerCase(), m.slug);
  for (const r of Known.roles) assert.ok(r.what && r.mods.length, r.role);
  assert.ok(Sites.best);
});

test('when all go together, one look at all of them is enough', () => {
  let looks = 0; const counting = (files) => { looks++; return check(files); };
  assert.deepEqual(brief(Perf.set([hit('sodium'), hit('lithium'), hit('ferrite-core'), hit('embeddium')], { check: counting })).take, ['sodium', 'lithium', 'ferrite-core']);
  assert.equal(looks, 1);
});
