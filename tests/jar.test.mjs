import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { load } from './harness.mjs';
import { jar, classFile, counted } from './make.mjs';
const { Jar, Zip } = load('lib/fflate.js', 'js/zip.js', 'js/toml.js', 'js/classfile.js', 'js/jar.js');
const of = (files, name = 'mod.jar', opts) => Jar.describe(Zip.source(jar(files)), name, opts);
const need = (m, id) => m.needs.find((n) => n.id === id);
const MANIFEST = (more) => `Manifest-Version: 1.0\r\n${more}\r\n`;

test('a Fabric mod: what it needs, what it breaks, what it stands in for', async () => {
  const f = await of({ 'fabric.mod.json': { schemaVersion: 1, id: 'sodium', version: '0.8.15+mc1.21.1', name: 'Sodium', environment: 'client', mixins: ['a.mixins.json', { config: 'b.mixins.json', environment: 'client' }],
    depends: { minecraft: ['1.21', '1.21.1'], fabricloader: '>=0.16.0', java: '>=21' }, breaks: { embeddium: '*', iris: '<1.8.13' }, conflicts: { optifine: '*' }, provides: ['indium'], recommends: { nice: '*' } }, 'net/caffeinemc/mods/sodium/A.class': classFile({ major: 65 }) }, 'sodium.jar');
  assert.deepEqual([f.name, f.kind, f.loaders, f.java, f.mixins], ['sodium.jar', 'mod', ['fabric'], 21, ['a.mixins.json', 'b.mixins.json']]);
  const m = f.mods[0];
  assert.deepEqual([m.id, m.name, m.version, m.loader, m.side], ['sodium', 'Sodium', '0.8.15+mc1.21.1', 'fabric', 'client']);
  assert.deepEqual(m.needs, [{ id: 'minecraft', spec: ['1.21', '1.21.1'], style: 'fabric', optional: false, side: 'both' }, { id: 'fabricloader', spec: '>=0.16.0', style: 'fabric', optional: false, side: 'both' }, { id: 'java', spec: '>=21', style: 'fabric', optional: false, side: 'both' }]);
  assert.deepEqual(m.breaks, [{ id: 'embeddium', spec: '*', style: 'fabric', soft: false }, { id: 'iris', spec: '<1.8.13', style: 'fabric', soft: false }, { id: 'optifine', spec: '*', style: 'fabric', soft: true }]);
  assert.deepEqual(m.provides, [{ id: 'indium', version: '0.8.15+mc1.21.1' }]);
  assert.deepEqual(f.packages, ['net/caffeinemc/mods/sodium']);
});

test('jars inside jars, two deep', async () => {
  const inner = jar({ 'fabric.mod.json': { schemaVersion: 1, id: 'deep', version: '3' } });
  const middle = jar({ 'fabric.mod.json': { schemaVersion: 1, id: 'fabric-api-base', version: '0.4.42', jars: [{ file: 'META-INF/jars/deep.jar' }] }, 'META-INF/jars/deep.jar': inner });
  const f = await of({ 'fabric.mod.json': { schemaVersion: 1, id: 'top', version: '1', jars: [{ file: 'META-INF/jars/base.jar' }, { file: 'META-INF/jars/gone.jar' }] }, 'META-INF/jars/base.jar': middle });
  assert.deepEqual(f.inside.map((x) => [x.name, x.mods[0].id, x.inside.map((y) => y.mods[0].id)]), [['base.jar', 'fabric-api-base', ['deep']]]);
});

test('jars packed inside without a list of them are read too (Sinytra Connector)', async () => {
  const f = await of({ 'META-INF/MANIFEST.MF': MANIFEST('Embedded-Dependencies-Mod: META-INF/jarjar/C-mod.jar'), 'org/x/Service.class': classFile(), 'META-INF/jarjar/C-mod.jar': jar({ 'META-INF/mods.toml': '[[mods]]\nmodId="connectormod"' }) });
  assert.deepEqual([f.kind, f.inside.map((i) => i.mods[0].id)], ['library', ['connectormod']]);
});

test('a Forge mod: its needs in Maven ranges, its version from the manifest', async () => {
  const f = await of({ 'META-INF/MANIFEST.MF': MANIFEST('Implementation-Version: 18.0.0.592\r\nMixinConfigs: bop.mixins.json, bop.forge.mixins.json'), 'META-INF/mods.toml': `modLoader="javafml"\nloaderVersion="[45,)"\n[[mods]]\n    modId="biomesoplenty"\n    version="\${file.jarVersion}"\n    displayName="Biomes O' Plenty"\n[[dependencies.biomesoplenty]]\nmodId="forge"\nmandatory=true\nversionRange="[45.0.9,)"\nside="BOTH"\n[[dependencies.biomesoplenty]]\nmodId="jei"\nmandatory=false\nversionRange="[15,)"\nside="CLIENT"\n` });
  assert.deepEqual([f.kind, f.loaders, f.language, f.languageSpec, f.mixins], ['mod', ['forge'], 'javafml', '[45,)', ['bop.mixins.json', 'bop.forge.mixins.json']]);
  const m = f.mods[0];
  assert.deepEqual([m.id, m.name, m.version, m.loader, m.side], ['biomesoplenty', "Biomes O' Plenty", '18.0.0.592', 'forge', 'both']);
  assert.deepEqual(m.needs, [{ id: 'forge', spec: '[45.0.9,)', style: 'maven', optional: false, side: 'both' }, { id: 'jei', spec: '[15,)', style: 'maven', optional: true, side: 'client' }]);
});

test('a Forge mod only for players; quoted yes and no; a manifest line cut in two', async () => {
  const f = await of({ 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\r\nImplementation-Version: 1.2.3-this-is-a-very-long-version-that-does-not\r\n -fit\r\n\r\nName: x\r\nImplementation-Version: 9\r\n', 'META-INF/mods.toml': 'clientSideOnly=true\n[[mods]]\nmodId="look"\nversion="${file.jarVersion}"\n[[dependencies.look]]\nmodId="a"\nmandatory="false"\n[[dependencies.look]]\nmodId="b"\nmandatory="true"' });
  assert.deepEqual([f.mods[0].side, f.mods[0].version, f.mods[0].needs.map((n) => [n.id, n.optional])], ['client', '1.2.3-this-is-a-very-long-version-that-does-not-fit', [['a', true], ['b', false]]]);
});

test('a file with two mods in it, and a NeoForge one that says what it cannot stand', async () => {
  const two = await of({ 'META-INF/mods.toml': '[[mods]]\nmodId="embeddium"\nversion="0.3.31"\n[[mods]]\nmodId = "rubidium"\nversion = "0.7.1"\n[[dependencies.embeddium]]\nmodId="oculus"\nmandatory=false\nversionRange="(1.6.15,)"' });
  assert.deepEqual(two.mods.map((m) => [m.id, m.needs.length]), [['embeddium', 1], ['rubidium', 0]]);
  const neo = await of({ 'META-INF/neoforge.mods.toml': 'modLoader="javafml"\nloaderVersion="[4,)"\n[[mods]]\nmodId="sodium"\nversion="0.8.15"\nprovides=["indium"]\n[[mixins]]\nconfig="s.mixins.json"\n[[dependencies.sodium]]\nmodId="neoforge"\ntype="required"\nversionRange="[21.1.262,)"\n[[dependencies.sodium]]\nmodId="embeddium"\ntype="incompatible"\nreason="Cannot be used together."\nversionRange="[0.0.1,)"\n[[dependencies.sodium]]\nmodId="old"\ntype="discouraged"\n[[dependencies.sodium]]\nmodId="maybe"\ntype="optional"\nversionRange="[2,)"' });
  assert.deepEqual([neo.loaders, neo.mixins], [['neoforge'], ['s.mixins.json']]);
  const m = neo.mods[0];
  assert.deepEqual(m.needs.map((n) => [n.id, n.optional]), [['neoforge', false], ['maybe', true]]);
  assert.deepEqual(m.breaks, [{ id: 'embeddium', spec: '[0.0.1,)', style: 'maven', soft: false, reason: 'Cannot be used together.' }, { id: 'old', spec: '', style: 'maven', soft: true }]);
  assert.deepEqual(m.provides, [{ id: 'indium', version: '0.8.15' }]);
});

test('mods.toml that asks for neoforge is a NeoForge mod (1.20.2 to 1.20.4), jars of the jar-in-jar list are read', async () => {
  const f = await of({ 'META-INF/mods.toml': '[[mods]]\nmodId="x"\n[[dependencies.x]]\nmodId="neoforge"\ntype="required"\nversionRange="[20.4,)"', 'META-INF/jarjar/metadata.json': { jars: [{ identifier: { group: 'g', artifact: 'lib' }, version: { range: '[1,)', artifactVersion: '1.2' }, path: 'META-INF/jarjar/lib.jar' }] }, 'META-INF/jarjar/lib.jar': jar({ 'META-INF/mods.toml': '[[mods]]\nmodId="lib"\nversion="1.2"' }) });
  assert.deepEqual([f.loaders, f.inside.map((i) => i.mods[0].id)], [['neoforge'], ['lib']]);
});

test('mods.toml that asks for both, forge and neoforge, stays a Forge mod', async () => {
  const f = await of({ 'META-INF/mods.toml': '[[mods]]\nmodId="x"\n[[dependencies.x]]\nmodId="neoforge"\ntype="optional"\n[[dependencies.x]]\nmodId="forge"\nmandatory=true' });
  assert.deepEqual([f.loaders, f.mods[0].loader], [['forge'], 'forge']);
});

test('one file for several loaders keeps what it says for each', async () => {
  const f = await of({ 'fabric.mod.json': { schemaVersion: 1, id: 'both', version: '1', depends: { minecraft: '1.21.1' } }, 'META-INF/neoforge.mods.toml': '[[mods]]\nmodId="both"\nversion="1"\n[[dependencies.both]]\nmodId="minecraft"\ntype="required"\nversionRange="[1.21,1.22)"' });
  assert.deepEqual(f.loaders, ['fabric', 'neoforge']);
  assert.deepEqual(f.mods.map((m) => [m.loader, need(m, 'minecraft').style]), [['fabric', 'fabric'], ['neoforge', 'maven']]);
});

test('Fabric and Quilt descriptions in one file; a Fabric mod only for servers', async () => {
  const f = await of({ 'quilt.mod.json': { quilt_loader: { id: 'x', version: '1' } }, 'fabric.mod.json': { schemaVersion: 1, id: 'x', version: '1', environment: 'server' } });
  assert.deepEqual([f.loaders, f.mods.map((m) => [m.loader, m.side])], [['fabric', 'quilt'], [['quilt', 'both'], ['fabric', 'server']]]);
});

test('Quilt: its own description, where a bare version means "or a later one"', async () => {
  const f = await of({ 'quilt.mod.json': { schema_version: 1, quilt_loader: { group: 'org.x', id: 'qsl_base', version: '7.7.0', metadata: { name: 'QSL' }, depends: ['org.x:one', { id: 'two', versions: '1.2.0' }, { id: 'three', versions: ['>=1', '2.0'], optional: true }, { id: 'four', versions: { all: ['>=1.0', '<2.0'] } }], breaks: [{ id: 'five', versions: '<3', reason: 'No.' }], provides: ['six', { id: 'g:seven', version: '9' }], jars: [] }, minecraft: { environment: 'dedicated_server' } } });
  assert.deepEqual([f.loaders, f.mods.length], [['quilt'], 1]);
  const m = f.mods[0];
  assert.deepEqual([m.id, m.name, m.side], ['qsl_base', 'QSL', 'server']);
  assert.deepEqual(m.needs.map((n) => [n.id, n.spec, n.optional]), [['one', '*', false], ['two', '^1.2.0', false], ['three', ['>=1', '^2.0'], true], ['four', '>=1.0 <2.0', false]]);
  assert.deepEqual(m.breaks, [{ id: 'five', spec: '<3', style: 'fabric', soft: false, reason: 'No.' }]);
  assert.deepEqual(m.provides, [{ id: 'six', version: '7.7.0' }, { id: 'seven', version: '9' }]);
});

test('old Forge mods: mcmod.info, and what the class itself says', async () => {
  const info = [{ modid: 'entityculling', name: 'EntityCulling', version: '1.6.3', mcversion: '1.12.2', dependencies: [] }];
  const plain = await of({ 'mcmod.info': info, 'META-INF/MANIFEST.MF': MANIFEST('FMLCorePlugin: dev.x.Loader\r\nForceLoadAsMod: true') });
  assert.deepEqual([plain.kind, plain.loaders, plain.core, plain.mods.map((m) => [m.id, m.version, m.loader])], ['mod', ['forge'], true, [['entityculling', '1.6.3', 'forge']]]);
  const said = { modid: 'thaum', name: 'Thaum', version: '6.1', dependencies: 'required-after:Forge@[14.23.5.2768,);required-after:baubles@[1.5.2,);after:jei@[4.12,);required-after-client:look;required-after:*', acceptedMinecraftVersions: '[1.12,1.13)', clientSideOnly: false };
  const f = await of({ 'mcmod.info': '[{"modid": "thaum", "name": "Thaum", "version": "${version}", "description": "a\nb"}]', 'com/x/Thaum.class': classFile({ name: 'com/x/Thaum', annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: said }] }), 'com/x/Other.class': classFile({ name: 'com/x/Other' }) });
  const m = f.mods[0];
  assert.deepEqual([f.mods.length, m.id, m.version, m.side, f.java], [1, 'thaum', '6.1', 'both', 8]);
  assert.deepEqual(m.needs, [{ id: 'forge', spec: '[14.23.5.2768,)', style: 'maven', optional: false, side: 'both' }, { id: 'baubles', spec: '[1.5.2,)', style: 'maven', optional: false, side: 'both' }, { id: 'look', spec: '', style: 'maven', optional: false, side: 'client' }, { id: 'minecraft', spec: '[1.12,1.13)', style: 'maven', optional: false, side: 'both' }]);
  const veryOld = await of({ 'a/M.class': classFile({ major: 50, annotations: [{ type: 'cpw/mods/fml/common/Mod', values: { modid: 'old', version: '@VERSION@', clientSideOnly: true } }] }) });
  assert.deepEqual([veryOld.kind, veryOld.loaders, veryOld.mods.map((x) => [x.id, x.version, x.side])], ['mod', ['forge'], [['old', '', 'client']]]);
});

test('a file for old and new Forge keeps both descriptions apart', async () => {
  const f = await of({ 'META-INF/mods.toml': 'loaderVersion="[28,)"\n[[mods]]\nmodId="c"\nversion="1"', 'mcmod.info': [{ modid: 'c', version: '1' }], 'a/C.class': classFile({ annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'c', dependencies: 'required:baubles' } }] }) });
  assert.deepEqual([f.loaders, f.mods.map((m) => [m.id, m.old, m.needs.length])], [['forge'], [['c', false, 0], ['c', true, 1]]]);
  assert.equal((await of({ 'mcmod.info': [{ modid: 'c' }] })).mods[0].old, true);
});

test('what old Forge reads is looked for in the classes only when the setup is that old', async () => {
  const files = { 'META-INF/mods.toml': '[[mods]]\nmodId="obfuscate"\nversion="0.4"', 'com/x/Obfuscate.class': classFile({ annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'obfuscate', version: '0.4.2' } }] }) };
  assert.deepEqual((await of(files)).mods.map((m) => [m.version, m.old]), [['0.4', false], ['0.4.2', true]]);
  assert.deepEqual((await of(files, 'o.jar', { deep: false })).mods.map((m) => [m.version, m.old]), [['0.4', false], ['0.4.2', true]], 'found by its name');
  assert.deepEqual((await of(files, 'o.jar', { old: false })).mods.map((m) => [m.version, m.old]), [['0.4', false]]);
  const lib = counted(jar({ 'big.bin': new Uint8Array(crypto.randomBytes(1e6)), 'org/lib/A.class': classFile() }));
  assert.equal((await Jar.describe(lib, 'lib.jar', { old: false })).kind, 'library');
  assert.ok(lib.bytes < 2e5, `${lib.bytes} bytes for a library`);
});

test('without looking deep only the descriptions are read, not every class', async () => {
  const files = { 'big.bin': new Uint8Array(crypto.randomBytes(1e6)), 'mcmod.info': [{ modid: 'x', version: '1' }] }; for (let i = 0; i < 50; i++) files[`a/C${i}.class`] = classFile({ name: `a/C${i}` });
  const src = counted(jar(files, { store: true })), f = await Jar.describe(src, 'x.jar', { deep: false });
  assert.equal(f.mods[0].id, 'x');
  assert.ok(src.reads <= 6 && src.bytes < 2e5, `${src.reads} reads, ${src.bytes} bytes`);
});

test('not looking deep, the main class of an old mod is still found by its name', async () => {
  const files = { 'big.bin': new Uint8Array(crypto.randomBytes(1e6)), 'mcmod.info': [{ modid: 'biomesoplenty', name: "Biomes O' Plenty", version: '7.0.1' }], 'biomesoplenty/core/BiomesOPlenty.class': classFile({ name: 'biomesoplenty/core/BiomesOPlenty', annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'biomesoplenty', version: '7.0.1.2445' } }] }) };
  for (let i = 0; i < 300; i++) files[`biomesoplenty/a/C${i}.class`] = classFile({ name: `C${i}` });
  const src = counted(jar(files)), f = await Jar.describe(src, 'bop.jar', { deep: false });
  assert.deepEqual([f.mods[0].version, f.shallow], ['7.0.1.2445', false]);
  assert.ok(src.bytes < 3e5, `${src.bytes} bytes`);
  delete files['biomesoplenty/core/BiomesOPlenty.class'];
  const g = await Jar.describe(counted(jar(files)), 'bop.jar', { deep: false });
  assert.deepEqual([g.mods[0].version, g.shallow], ['7.0.1', true]);
});

test('the other kinds of the old days', async () => {
  assert.deepEqual((await of({ 'litemod.json': { name: 'VoxelMap', version: '1.9', mcversion: '1.12.2' } }, 'v.litemod')).mods.map((m) => [m.id, m.loader, m.side]), [['voxelmap', 'liteloader', 'client']]);
  assert.deepEqual((await of({ 'riftmod.json': { id: 'halflogs', name: 'HalfLogs' } })).mods.map((m) => [m.id, m.loader]), [['halflogs', 'rift']]);
  assert.deepEqual((await of({ 'mod_TooMany.class': classFile({ major: 49 }), 'mod_TooMany$1.class': classFile() })).mods.map((m) => [m.id, m.loader]), [['mod_TooMany', 'modloader']]);
});

test('descriptions with mistakes in them are still read', async () => {
  const f = await of({ 'fabric.mod.json': '\uFEFF{\n// a comment\n"schemaVersion": 1, "id": "sloppy", "version": "1.0", "description": "line one\nline two", "depends": {"minecraft": ">=1.20",},\n}' });
  assert.deepEqual([f.kind, f.mods[0].id, f.mods[0].needs.length], ['mod', 'sloppy', 1]);
  const lost = await of({ 'fabric.mod.json': '{"id": ' }, 'lost-1.0.jar');
  assert.deepEqual([lost.kind, lost.mods, /cannot be read/.test(lost.why)], ['broken', [], true]);
  const half = await of({ 'fabric.mod.json': '{"id": ', 'META-INF/mods.toml': '[[mods]]\nmodId="ok"' });
  assert.deepEqual([half.kind, half.mods.map((m) => m.id)], ['mod', ['ok']]);
});

test('what is no mod: a library, a resource pack, a damaged file', async () => {
  assert.deepEqual([(await of({ 'org/lib/A.class': classFile() })).kind, (await of({ 'org/lib/A.class': classFile() })).mods], ['library', []]);
  const pack = await of({ 'pack.mcmeta': { pack: { pack_format: 15 } }, 'assets/minecraft/textures/x.png': 'x' }, 'pack.zip');
  assert.deepEqual([pack.kind, /resource pack/.test(pack.why)], ['other', true]);
  const cut = jar({ 'a.txt': 'x'.repeat(9999) }), bad = await Jar.describe(Zip.source(cut.slice(0, 50)), 'cut.jar');
  assert.deepEqual([bad.kind, bad.name, /zip|cut/.test(bad.why)], ['broken', 'cut.jar', true]);
  const wrap = await of({ 'META-INF/jarjar/metadata.json': { jars: [{ path: 'META-INF/jarjar/a.jar' }] }, 'META-INF/jarjar/a.jar': jar({ 'x/A.class': classFile() }) }, 'kotlinforforge-5.12.0-all.jar');
  assert.equal(wrap.kind, 'library', 'a file that only holds others');
});

test('the Java a mod needs is that of its own classes, not of a library packed with it', async () => {
  const files = { 'META-INF/neoforge.mods.toml': '[[mods]]\nmodId="cobblemon"', 'com/bedrockk/molang/A.class': classFile({ major: 55 }), 'com/cobblemon/mod/Tiny.class': classFile({ major: 65 }) };
  for (let i = 0; i < 9; i++) files[`com/cobblemon/mod/C${i}.class`] = classFile({ name: `com/cobblemon/mod/C${i}`, major: 65, methods: 3 });
  assert.equal((await of(files)).java, 21);
});

test('a mod with classes for many Javas needs that of the class it starts with', async () => {
  const files = { 'fabric.mod.json': { schemaVersion: 1, id: 'j', version: '1', entrypoints: { preLaunch: ['x.Pre'], main: [{ adapter: 'kotlin', value: 'x.y.Main::init' }] } }, 'x/y/Main.class': classFile({ major: 52, methods: 4 }), 'x/y/For21.class': classFile({ major: 65 }), 'x/y/For24.class': classFile({ major: 68 }) };
  assert.equal((await of(files)).java, 8);
});

test('who brings a language', async () => {
  const kff = await of({ 'META-INF/MANIFEST.MF': MANIFEST('FMLModType: LIBRARY'), 'META-INF/services/net.minecraftforge.forgespi.language.IModLanguageProvider': 'x.Y' });
  assert.equal(kff.brings, true);
  assert.equal((await of({ 'META-INF/mods.toml': 'modLoader="kotlinforforge"\nloaderVersion="[4,)"\n[[mods]]\nmodId="k"' })).language, 'kotlinforforge');
});

test('from a site only a small part of a big mod is read', async () => {
  const files = { 'assets/big.ogg': new Uint8Array(crypto.randomBytes(20e6)), 'fabric.mod.json': { schemaVersion: 1, id: 'big', version: '1' } };
  for (let i = 0; i < 1500; i++) files[`com/big/pkg${i % 40}/Class${i}.class`] = classFile({ name: 'c' });
  const src = counted(jar(files)), f = await Jar.describe(src, 'big.jar');
  assert.equal(f.mods[0].id, 'big');
  assert.ok(src.bytes < 300000, `read ${src.bytes} of ${src.size} bytes`);
  assert.deepEqual(f.packages, ['com/big'], 'packages are named as short as they can be');
});

test('hostile files do not freeze it: folders without end, jars in jars in jars, a description of many megabytes', async () => {
  const deep = await Jar.describe(Zip.source(jar({ ['a/'.repeat(20000) + 'X.class']: 'x' })), 'deep.jar');
  assert.ok(['broken', 'library'].includes(deep.kind), 'described or refused, never thrown');
  const leaf = jar({ 'fabric.mod.json': { schemaVersion: 1, id: 'leaf', version: '1' } }), many = (inner, n) => jar({ 'fabric.mod.json': { schemaVersion: 1, id: 'm', version: '1', jars: Array.from({ length: n }, (_, i) => ({ file: `j/${i}.jar` })) }, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`j/${i}.jar`, inner])) });
  const a = await Jar.describe(Zip.source(many(many(leaf, 30), 30)), 'many.jar'); let n = 0; (function count(x) { n++; x.inside.forEach(count); })(a);
  assert.ok(n > 250 && n <= 301, `${n} of 931 looked into`);
  const fat = await Jar.describe(Zip.source(jar({ 'fabric.mod.json': `{ "id": "fat", "version": "1", "x": "${'y'.repeat(5 << 20)}" }` })), 'fat.jar');
  assert.deepEqual([fat.kind, /fabric\.mod\.json/.test(fat.why)], ['broken', true]);
});
