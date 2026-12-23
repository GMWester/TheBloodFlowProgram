import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
import { jar } from './make.mjs';
const { Packs, Zip } = load('lib/fflate.js', 'js/zip.js', 'js/ranges.js', 'js/packs.js');
const read = async (files, name = 'My Pack.zip') => Packs.read(await Zip.open(Zip.source(jar(files))), name);
const J = 'jar bytes', index = (more) => ({ formatVersion: 1, game: 'minecraft', versionId: '3.2', name: 'Nice Pack', dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.10' }, files: [], ...more });
const file = (path, env) => ({ path, hashes: { sha1: 'AB'.repeat(20), sha512: 'c'.repeat(128) }, downloads: ['https://cdn.modrinth.com/' + path], fileSize: 1234, ...(env ? { env } : {}) });

test('a Modrinth pack: version, loader, mods from the index and jars inside', async () => {
  const p = await read({ 'modrinth.index.json': index({ files: [file('mods/a.jar', { client: 'required', server: 'unsupported' }), file('mods/s.jar', { client: 'unsupported', server: 'required' }), file('mods/o.jar', { client: 'optional', server: 'optional' }), file('mods/off.jar.disabled'), file('resourcepacks/x.zip'), file('mods\\win.jar')] }), 'overrides/mods/own.jar': J, 'client-overrides/mods/c.jar': J, 'server-overrides/mods/srv.jar': J, 'overrides/config/a.jar': J, 'overrides/crash-reports/crash-1.txt': 'x', 'overrides/logs/latest.log': 'y' }, 'pack.mrpack');
  assert.deepEqual([p.kind, p.name, p.game, p.loader, p.build], ['mrpack', 'Nice Pack', '1.21.1', 'fabric', '0.16.10']);
  assert.deepEqual(p.files.map((f) => [f.path, f.side]), [['mods/a.jar', 'client'], ['mods/s.jar', 'server'], ['mods/o.jar', 'both'], ['mods/win.jar', 'both']]);
  assert.deepEqual(p.files[0], { path: 'mods/a.jar', name: 'a.jar', url: 'https://cdn.modrinth.com/mods/a.jar', host: '', sha1: 'ab'.repeat(20), sha512: 'c'.repeat(128), size: 1234, side: 'client', project: null, file: null });
  assert.deepEqual(p.jars.map((x) => x.name), ['own.jar', 'c.jar']);
  assert.deepEqual(p.reports.map((x) => x.path), ['overrides/crash-reports/crash-1.txt', 'overrides/logs/latest.log']);
});

test('every loader a Modrinth pack can name', async () => {
  for (const [k, id] of [['forge', 'forge'], ['neoforge', 'neoforge'], ['quilt-loader', 'quilt'], ['fabric-loader', 'fabric']]) { const p = await read({ 'modrinth.index.json': index({ dependencies: { minecraft: '1.20.1', [k]: '1.2.3' } }) }); assert.deepEqual([p.loader, p.build], [id, '1.2.3']); }
  assert.deepEqual((await read({ 'modrinth.index.json': index({ dependencies: { minecraft: '1.20.1' } }) })).loader, null);
});

test('a CurseForge pack: mods as numbers', async () => {
  const p = await read({ 'manifest.json': { minecraft: { version: '1.20.1', modLoaders: [{ id: 'forge-47.2.0', primary: true }] }, manifestType: 'minecraftModpack', name: 'CF Pack', files: [{ projectID: 238222, fileID: 4712868, required: true }, { projectID: 5, fileID: 6, required: false }], overrides: 'stuff' }, 'stuff/mods/own.jar': J, 'overrides/mods/not.jar': J, 'modlist.html': '' });
  assert.deepEqual([p.kind, p.name, p.game, p.loader, p.build], ['curseforge', 'CF Pack', '1.20.1', 'forge', '47.2.0']);
  assert.deepEqual(p.files.map((f) => [f.project, f.file, f.url]), [['238222', '4712868', null], ['5', '6', null]]);
  assert.deepEqual(p.jars.map((x) => x.path), ['stuff/mods/own.jar']);
  assert.deepEqual([(await read({ 'manifest.json': { minecraft: { version: '1.21.1', modLoaders: [{ id: 'neoforge-21.1.5' }] }, manifestType: 'minecraftModpack', files: [] } })).loader, (await read({ 'manifest.json': { minecraft: { version: '1.20.1', modLoaders: [{ id: 'neoforge-1.20.1-47.1.106' }] }, manifestType: 'minecraftModpack', files: [] } })).build], ['neoforge', '47.1.106']);
});

test('a Prism or MultiMC instance, also in a folder of its own', async () => {
  const mmc = { formatVersion: 1, components: [{ uid: 'org.lwjgl3', version: '3' }, { uid: 'net.minecraft', version: '1.20.1' }, { uid: 'net.fabricmc.intermediary', version: '1.20.1' }, { uid: 'net.fabricmc.fabric-loader', version: '0.15.11' }] };
  const p = await read({ 'Inst/mmc-pack.json': mmc, 'Inst/instance.cfg': '[General]\nname=My Instance\n', 'Inst/.minecraft/mods/a.jar': J, 'Inst/.minecraft/mods/sub/b.jar': J, 'Inst/.minecraft/mods/c.jar.disabled': J, 'Inst/.minecraft/crash-reports/crash-2.txt': '', 'Inst/libraries/x.jar': J });
  assert.deepEqual([p.kind, p.name, p.game, p.loader, p.build, p.jars.map((x) => x.name), p.reports.length], ['instance', 'My Instance', '1.20.1', 'fabric', '0.15.11', ['a.jar'], 1]);
  for (const [uid, id] of [['net.minecraftforge', 'forge'], ['net.neoforged', 'neoforge'], ['org.quiltmc.quilt-loader', 'quilt'], ['com.mumfrey.liteloader', 'liteloader']]) assert.equal((await read({ 'mmc-pack.json': { components: [{ uid: 'net.minecraft', version: '1.12.2' }, { uid, version: '1' }] } })).loader, id);
});

test('any zip with jars in it: a mods folder, jars at the top, an old Forge folder for one version', async () => {
  const a = await read({ 'server/mods/a.jar': J, 'server/mods/1.12.2/b.jar': J, 'server/libraries/l.jar': J, 'server/forge-installer.jar': J, 'readme.txt': '' });
  assert.deepEqual([a.kind, a.name, a.game, a.loader, a.jars.map((x) => x.name)], ['folder', 'My Pack', null, null, ['a.jar', 'b.jar']]);
  assert.deepEqual((await read({ 'x.jar': J, 'y.jar': J, 'other/z.txt': '' })).jars.map((x) => x.name), ['x.jar', 'y.jar']);
  assert.equal(new TextDecoder().decode(await a.read(a.jars[0])), J);
  await assert.rejects(read({ 'a.txt': 'x' }), /no mods/);
});

test('an unpacked CurseForge or server folder says what it is made for', async () => {
  const cf = await read({ 'P/minecraftinstance.json': { name: 'P2', gameVersion: '1.19.2', baseModLoader: { name: 'forge-43.3.0' } }, 'P/mods/a.jar': J });
  assert.deepEqual([cf.name, cf.game, cf.loader, cf.build], ['P2', '1.19.2', 'forge', '43.3.0']);
  const srv = await read({ 'libraries/net/neoforged/neoforge/21.1.77/neoforge-21.1.77-server.jar': J, 'libraries/net/minecraft/server/1.21.1-20240808.144430/server.jar': J, 'mods/a.jar': J });
  assert.deepEqual([srv.game, srv.loader, srv.build], ['1.21.1', 'neoforge', '21.1.77']);
  const fg = await read({ 'libraries/net/minecraftforge/forge/1.20.1-47.2.0/unix_args.txt': '', 'mods/a.jar': J });
  assert.deepEqual([fg.game, fg.loader, fg.build], ['1.20.1', 'forge', '47.2.0']);
});

test('a pack that says nothing about its version: what most of its mods are made for', () => {
  const mc = (loader, spec, style = 'fabric') => ({ kind: 'mod', loaders: [].concat(loader), mods: [{ loader: [].concat(loader)[0], needs: spec ? [{ id: 'minecraft', spec, style }] : [] }], inside: [] });
  const releases = ['1.21.4', '1.21.1', '1.21', '1.20.6', '1.20.1', '1.20', '1.19.2'];
  assert.deepEqual(Packs.guess([mc('fabric', '1.20.1'), mc('fabric', '>=1.20'), mc(['fabric', 'quilt'], '~1.20.1'), mc('fabric', '>=1.21')], releases), { game: '1.20.1', loader: 'fabric' });
  assert.deepEqual(Packs.guess([mc('forge', '[1.20.1,1.21)', 'maven'), mc('forge', '[1.20,1.20.2)', 'maven'), mc('fabric', '')], releases), { game: '1.20.1', loader: 'forge' });
  assert.deepEqual(Packs.guess([mc('fabric', '')], releases), { game: null, loader: 'fabric' });
  assert.deepEqual(Packs.guess([], releases), { game: null, loader: null });
  assert.equal(Packs.guess([mc('fabric', '>=1.21')], releases).game, '1.21.4', 'the newest of those that fit equally well');
  assert.deepEqual(Packs.guess([mc('forge', '[1.20.1]', 'maven'), mc('forge', ''), mc('forge', ''), mc('fabric', '1.19.2'), mc('fabric', '1.19.2')], releases), { game: '1.20.1', loader: 'forge' }, 'mods for another loader do not count');
});

test('writing a Modrinth pack, and reading it back', async () => {
  const blob = await Packs.make({ name: 'Mine', game: '1.21.1', loader: 'quilt', build: '0.29.2', entries: [
    { name: 'a.jar', url: 'https://cdn.modrinth.com/data/x/a.jar', sha1: '1'.repeat(40), sha512: '2'.repeat(128), size: 10, side: 'client' },
    { name: 'cf.jar', url: 'https://edge.forgecdn.net/cf.jar', sha1: '3'.repeat(40), sha512: '', size: 9, side: 'both', data: new TextEncoder().encode('from cf') },
    { name: 'elsewhere.jar', url: 'https://example.com/e.jar', sha1: '5'.repeat(40), sha512: '6'.repeat(128), size: 7, side: 'both', data: new TextEncoder().encode('e') },
    { name: 'nohash.jar', url: 'https://cdn.modrinth.com/n.jar', sha1: '7'.repeat(40), sha512: '', size: 7, side: 'both', data: new TextEncoder().encode('n') },
    { name: 'own.jar', url: null, sha1: '4'.repeat(40), sha512: '', size: 8, side: 'both', data: new TextEncoder().encode('my own') }] });
  const z = await Zip.open(Zip.source(blob)), ix = JSON.parse(await z.text('modrinth.index.json')), p = await Packs.read(z, 'x.mrpack');
  assert.deepEqual([ix.formatVersion, ix.game, ix.versionId, ix.dependencies], [1, 'minecraft', '1', { minecraft: '1.21.1', 'quilt-loader': '0.29.2' }]);
  assert.deepEqual(ix.files, [{ path: 'mods/a.jar', hashes: { sha1: '1'.repeat(40), sha512: '2'.repeat(128) }, env: { client: 'required', server: 'unsupported' }, downloads: ['https://cdn.modrinth.com/data/x/a.jar'], fileSize: 10 }]);
  assert.deepEqual(p.jars.map((x) => x.name), ['cf.jar', 'elsewhere.jar', 'nohash.jar', 'own.jar'], 'what Modrinth does not serve is packed in');
  const plain = JSON.parse(await (await Zip.open(Zip.source(await Packs.make({ name: 'x', game: '1.2.5', loader: 'modloader', build: null, entries: [{ name: 's.jar', url: 'https://cdn.modrinth.com/s.jar', sha1: 'a', sha512: 'b', size: 1, side: 'server' }] })))).text('modrinth.index.json'));
  assert.deepEqual([plain.dependencies, plain.files[0].env], [{ minecraft: '1.2.5' }, { client: 'unsupported', server: 'required' }]);
  assert.equal(await z.text('overrides/mods/own.jar'), 'my own');
});

test('paths that would leave the folder are not taken; a mark at the start of a file and LiteLoader\'s mods are no trouble', async () => {
  const p = await read({ 'modrinth.index.json': '\uFEFF' + JSON.stringify(index({ files: [file('mods/../../evil.jar'), file('mods/..\\..\\evil.jar'), file('/mods/abs.jar'), file('mods/ok.jar'), file('mods/x.litemod')] })) });
  assert.deepEqual(p.files.map((f) => f.name), ['ok.jar', 'x.litemod']);
});

test('numbers that are missing in a CurseForge pack, and a Prism instance with a visible folder', async () => {
  assert.deepEqual((await read({ 'manifest.json': { minecraft: { version: '1.20.1', modLoaders: [] }, files: [null, { projectID: 1 }, { fileID: 2 }, { projectID: 3, fileID: 4 }] } })).files.map((f) => f.project), ['3']);
  assert.deepEqual((await read({ 'mmc-pack.json': { components: [] }, 'minecraft/mods/a.jar': J, 'patches/x.jar': J, 'b.jar': J })).jars.map((x) => x.name), ['a.jar']);
});

test('a folder of jars is a pack too', async () => {
  const src = (name, text) => ({ name, size: text.length, read: async (a, b) => new TextEncoder().encode(text).slice(a, b) });
  const p = Packs.ofFiles('mods', [src('a.jar', 'AAA'), src('x.txt', 'no'), src('b.litemod', 'B'), src('c.jar.disabled', 'no'), src('latest.log', 'log')]);
  assert.deepEqual([p.kind, p.name, p.game, p.loader, p.build, p.files], ['folder', 'mods', null, null, null, []]);
  assert.deepEqual(p.jars.map((x) => x.name), ['a.jar', 'b.litemod']);
  assert.equal(new TextDecoder().decode(await p.read(p.jars[0])), 'AAA');
  assert.throws(() => Packs.ofFiles('empty', [src('x.txt', 'no')]), /no mods/);
});

test('downloads only from where the format allows it', async () => {
  const one = (...downloads) => ({ ...file('mods/a.jar'), downloads }), url = async (...d) => (await read({ 'modrinth.index.json': index({ files: [one(...d)] }) })).files[0];
  assert.equal((await url('https://cdn.modrinth.com/x.jar')).url, 'https://cdn.modrinth.com/x.jar');
  for (const h of ['github.com', 'raw.githubusercontent.com', 'gitlab.com']) assert.equal((await url(`https://${h}/x.jar`)).url, `https://${h}/x.jar`);
  for (const bad of ['http://cdn.modrinth.com/x.jar', 'https://evil.example/x.jar', 'http://192.168.0.1/x', 'https://cdn.modrinth.com.evil.example/x', 'file:///etc/passwd', 'nonsense', 7]) assert.equal((await url(bad)).url, null, String(bad));
  assert.equal((await url('https://evil.example/x.jar', 'https://github.com/x.jar')).url, 'https://github.com/x.jar', 'the first that is allowed');
  assert.equal((await url('https://evil.example/x.jar')).host, 'evil.example');
});
