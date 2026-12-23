import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, data, memory } from './harness.mjs';
const { Loaders, Versions, Net } = load('js/net.js', 'js/versions.js', 'js/loaders.js');
const list = Versions.parse(data('versions.json')), at = (id) => list.find((v) => v.id === id) || assert.fail(`no ${id}`);
const promos = { homepage: 'https://files.minecraftforge.net/', promos: { '1.20.1-latest': '47.4.32', '1.20.1-recommended': '47.4.10', '1.12.2-recommended': '14.23.5.2859' } };
const FILES = { 'net/minecraftforge/forge/maven-metadata.xml': 'maven-forge.xml', 'net/neoforged/neoforge/maven-metadata.xml': 'maven-neoforge.xml', 'net/neoforged/forge/maven-metadata.xml': 'maven-neoforge-old.xml', 'fabric-loader/maven-metadata.xml': 'maven-fabric.xml', 'quilt-loader/maven-metadata.xml': 'maven-quilt.xml' };
/** The loaders' servers, with the real lists; `down` are parts of addresses that do not answer. */
const net = (down = []) => ({
  text: async (u) => { if (down.some((d) => u.includes(d))) throw new Net.Error('off', u, { offline: true }); const f = Object.keys(FILES).find((k) => u.endsWith(k)); return f ? data(FILES[f]) : assert.fail(`asked for ${u}`); },
  json: async (u) => { if (down.some((d) => u.includes(d))) throw new Net.Error('off', u, { offline: true }); assert.match(u, /promotions_slim\.json$/); return promos; },
});
const lists = await Loaders.load(net(), memory());
const ids = (id, l = lists) => Loaders.forVersion(at(id), l).map((x) => x.id);
const builds = (id, loader, l = lists) => (Loaders.forVersion(at(id), l).find((x) => x.id === loader) || { builds: [] }).builds.map((b) => b.version);

test('each version gets the loaders that exist for it', () => {
  assert.deepEqual(ids('26.4.1'), ['fabric', 'neoforge', 'forge', 'quilt']);
  assert.deepEqual(ids('1.20.1'), ['fabric', 'neoforge', 'forge', 'quilt']);
  assert.deepEqual(ids('1.12.2'), ['forge', 'liteloader', 'legacy-fabric', 'ornithe']);
  assert.deepEqual(ids('1.7.10'), ['forge', 'liteloader', 'legacy-fabric', 'ornithe', 'nilloader']);
  assert.deepEqual(ids('1.13.2'), ['legacy-fabric', 'ornithe', 'rift']);
  assert.deepEqual(ids('b1.7.3'), ['babric', 'ornithe', 'modloader', 'nilloader']);
  assert.deepEqual(ids('18w43b'), ['fabric', 'quilt']);
  assert.deepEqual(ids('18w43a'), []);
  assert.deepEqual(ids('rd-132211'), []);
});

test('every loader has a name, and the order is that of their use today', () => {
  assert.deepEqual(Loaders.ALL.map((l) => l.id), ['fabric', 'neoforge', 'forge', 'quilt', 'liteloader', 'legacy-fabric', 'babric', 'ornithe', 'rift', 'modloader', 'nilloader']);
  for (const l of Loaders.ALL) assert.ok(l.name && l.name !== l.id, l.id);
});

test('Forge: the builds of a version, newest first by number, not by text', () => {
  assert.deepEqual(builds('1.20.1', 'forge'), ['47.4.32', '47.4.18', '47.4.10', '47.4.4', '47.4.3', '47.1.3', '47.1.0']);
  assert.ok(builds('1.7.10', 'forge').includes('10.13.4.1614'));
  assert.ok(!builds('1.7.10', 'forge').some((b) => /1\.7\.10|pre/.test(b)), 'the game version is not part of the build');
  assert.deepEqual(builds('1.7.10-pre4', 'forge').slice(0, 1).map((b) => /^10\.12\.2/.test(b)), [true]);
});

test('NeoForge: which version of the game a build is for', () => {
  const has = { '1.20.2': '20.2.93', '1.21': '21.0.167', '1.21.1': '21.1.268', '1.21.10': '21.10.64', '1.21.11': '21.11.48', '26.1': '26.1.0.19-beta', '26.1.2': '26.1.2.130', '26.3': '26.3.0.119', '26.4': '26.4.0.34-beta', '26.4.1': '26.4.1.5-beta', '25w14craftmine': '0.25w14craftmine.5-beta', '26.1-snapshot-1': '26.1.0.0-alpha.1+snapshot-1', '1.20.1': '47.1.106' };
  for (const [game, build] of Object.entries(has)) assert.equal(builds(game, 'neoforge')[0], build, game);
  assert.deepEqual(builds('1.21.1', 'neoforge'), ['21.1.268', '21.1.100', '21.1.9']);
  assert.deepEqual(builds('1.20.1', 'neoforge'), ['47.1.106', '47.1.105', '47.1.5']);
});

test('the build to take: the recommended one, else the newest that is no beta, else the newest', () => {
  const best = (id, loader) => Loaders.best(Loaders.forVersion(at(id), lists).find((l) => l.id === loader));
  assert.equal(best('1.20.1', 'forge'), '47.4.10');
  assert.equal(best('26.4.1', 'fabric'), '0.20.1');
  assert.equal(best('26.4.1', 'neoforge'), '26.4.1.5-beta');
  assert.equal(best('26.3', 'neoforge'), '26.3.0.119');
  assert.match(best('26.4.1', 'quilt'), /^0\.\d+\.\d+$/);
  assert.equal(best('b1.7.3', 'babric'), null, 'old loaders are chosen without a build');
});

test('one server that does not answer takes only its own loader away, and says so', async () => {
  const l = await Loaders.load(net(['minecraftforge.net']), memory());
  assert.deepEqual(ids('1.20.1', l), ['fabric', 'neoforge', 'quilt']);
  assert.deepEqual(l.missing, ['forge']);
  const p = await Loaders.load(net(['promotions']), memory());
  assert.deepEqual(p.missing, []);
  assert.equal(Loaders.best(Loaders.forVersion(at('1.20.1'), p).find((x) => x.id === 'forge')), '47.4.32', 'without the recommendations the newest');
});

test('a release comes before its own betas, and betas go by their number', async () => {
  const xml = ['0.30.0-beta.9', '0.30.0', '0.30.0-beta.10', '0.29.3'].map((v) => `<version>${v}</version>`).join('');
  const l = await Loaders.load({ ...net(), text: async (u) => (u.includes('quilt') ? xml : net().text(u)) }, memory());
  assert.deepEqual(builds('1.20.1', 'quilt', l), ['0.30.0', '0.30.0-beta.10', '0.30.0-beta.9', '0.29.3']);
});

test('a page that is no list (a hotel\'s login, say) does not wipe out the kept one', async () => {
  const store = memory(); await Loaders.load(net(), store);
  const l = await Loaders.load({ text: async () => '<html>Welcome</html>', json: async () => ({}) }, store, { now: () => Date.now() + 1e9 });
  assert.equal(builds('1.20.1', 'forge', l)[0], '47.4.32');
  assert.deepEqual(l.missing, []);
});

test('without any network the kept lists are used; with nothing kept every loader of today is missing', async () => {
  const store = memory();
  await Loaders.load(net(), store);
  const kept = await Loaders.load(net(['https']), store, { now: () => Date.now() + 1e9 });
  assert.deepEqual(ids('1.20.1', kept), ['fabric', 'neoforge', 'forge', 'quilt']);
  const none = await Loaders.load(net(['https']), memory());
  assert.deepEqual(none.missing, ['fabric', 'neoforge', 'forge', 'quilt']);
  assert.deepEqual(ids('1.12.2', none), ['liteloader', 'legacy-fabric', 'ornithe']);
});

test('which loader runs which mods', () => {
  const runs = [['quilt', 'fabric', '1.20.1', true], ['fabric', 'quilt', '1.20.1', false], ['fabric', 'fabric', '26.4.1', true], ['neoforge', 'forge', '1.20.1', true], ['neoforge', 'forge', '1.21.1', false], ['forge', 'neoforge', '1.20.1', true], ['forge', 'neoforge', '1.21.1', false],
    ['forge', 'fabric', '1.20.1', false], ['legacy-fabric', 'fabric', '1.8.9', true], ['babric', 'fabric', 'b1.7.3', true], ['ornithe', 'fabric', '1.8.9', true], ['ornithe', 'legacy-fabric', '1.8.9', false], ['forge', 'liteloader', '1.12.2', false], ['liteloader', 'liteloader', '1.12.2', true]];
  for (const [setup, mod, game, yes] of runs) assert.equal(Loaders.runs(setup, mod, game), yes, `${setup} runs ${mod} on ${game}`);
});
