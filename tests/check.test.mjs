import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Check } = load('js/ranges.js', 'js/net.js', 'js/loaders.js', 'js/known.js', 'js/check.js');
const FABRIC = { game: '1.21.1', normal: '1.21.1', loader: 'fabric', build: '0.16.10', java: 21 };
const FORGE = { game: '1.20.1', normal: '1.20.1', loader: 'forge', build: '47.4.10', java: 17 };
const NEO = { game: '1.21.1', normal: '1.21.1', loader: 'neoforge', build: '21.1.268', java: 21 };
const need = (style) => (id, spec, more) => ({ id, spec, style, optional: false, side: 'both', ...more });
const f = need('fabric'), m = need('maven');
/** A file as Jar.describe gives it, with one mod in it. */
function mod(id, loader, { needs = [], breaks = [], provides = [], version = '1.0', inside = [], name = id[0].toUpperCase() + id.slice(1), side = 'both', ...more } = {}) {
  return { key: 'k:' + id, games: [], loaders: [loader], about: { name: `${id}.jar`, kind: 'mod', loaders: [loader], java: 17, inside, language: /forge/.test(loader) ? 'javafml' : '', languageSpec: '', brings: false, core: false, packages: [], mods: [{ id, name, version, loader, side, needs, breaks: breaks.map((b) => ({ soft: false, ...b })), provides }], ...more } };
}
const run = (setup, ...files) => Check.run(setup, files);
const short = (list) => list.map((x) => `${x.level} ${x.kind} ${x.keys.map((k) => k.slice(2)).join('+')} ${x.how}`);

test('a list that fits together gives no finding at all', () => {
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { needs: [f('b', '>=1.0'), f('minecraft', '>=1.21 <1.21.2'), f('fabricloader', '>=0.15'), f('java', '>=21'), f('mixinextras', '*')], breaks: [{ id: 'c', spec: '<2', style: 'fabric' }] }), mod('b', 'fabric'), mod('c', 'fabric', { version: '2.1' })), []);
  assert.deepEqual(run(FORGE, mod('a', 'forge', { needs: [m('forge', '[47.1.3,)'), m('minecraft', '[1.20.1,1.21)'), m('jei', '[15,)', { optional: true })], languageSpec: '[47,)' })), []);
  assert.deepEqual(run(FABRIC), []);
});

test('a mild conflict with a mod in the folder does not keep a jar inside another mod from being loaded', () => {
  const lib = mod('lib', 'fabric').about, soft = mod('soft', 'fabric', { breaks: [{ id: 'lib', spec: '*', style: 'fabric', soft: true }] });
  assert.deepEqual(short(run(FABRIC, mod('a', 'fabric', { inside: [lib], needs: [f('lib', '*')] }), soft)), ['warn breaks soft+a declared'], 'loaded, and worth a look');
});

test('MixinExtras comes with the loader, in a version nobody knows here: an older one inside a mod proves nothing', () => {
  const old = mod('mixinextras', 'fabric', { version: '0.5.4' }).about, wants = f('mixinextras', '>=0.5.5');
  assert.deepEqual(run(FABRIC, mod('lithium', 'fabric', { needs: [wants] }), mod('fix', 'fabric', { inside: [old] })), []);
  const lib = mod('lib', 'fabric', { needs: [wants] }).about;
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { needs: [f('lib', '*')], inside: [lib] }), mod('fix', 'fabric', { inside: [old] })), [], 'nor for a jar inside another mod');
  assert.deepEqual(short(run(FABRIC, mod('a', 'fabric', { inside: [lib] }), mod('fix', 'fabric', { inside: [old] }), mod('c', 'fabric', { needs: [f('lib', '>=2')] }))), ['stop needs c+a declared'], 'that jar is loaded, only too old for the other one');
});

test('a mod for another loader', () => {
  const r = run(FABRIC, mod('create', 'forge'));
  assert.deepEqual(short(r), ['warn loader create declared'], 'the loader leaves it out, that is no crash');
  assert.match(r[0].text, /Create .*Forge.*Fabric leaves it out/);
  assert.equal(r[0].fix.action, 'other');
  assert.deepEqual(run({ ...FABRIC, loader: 'quilt', build: '0.29.2' }, mod('a', 'fabric', { needs: [f('fabricloader', '>=0.99')] })), [], 'Quilt runs Fabric mods and stands in for its loader');
  assert.deepEqual(run({ ...FORGE, loader: 'neoforge', build: '47.1.106' }, mod('a', 'forge', { needs: [m('forge', '[47.1.3,)')] })), [], 'NeoForge 1.20.1 runs Forge mods and stands in for Forge');
  assert.deepEqual(short(run(NEO, mod('a', 'forge', { needs: [m('forge', '[51,)')] }))), ['warn loader a declared'], 'one finding, not a second one about Forge missing');
});

test('Fabric mods on Forge are fine with Sinytra Connector, whose ids have _ for -', () => {
  const connector = { ...mod('x', 'forge'), key: 'k:connector' }; connector.about = { ...connector.about, kind: 'library', mods: [], loaders: [], inside: [mod('connectormod', 'forge').about] };
  const fab = mod('a', 'fabric', { needs: [f('fabricloader', '>=0.15'), f('fabric-api', '*'), f('cloth-config', '*'), f('minecraft', '1.20.1')] });
  assert.deepEqual(run(FORGE, connector, fab, mod('cloth_config', 'forge')), []);
  assert.deepEqual(short(run(FORGE, connector, fab)), ['stop missing a declared']);
});

test('a file for several loaders counts as the one for this loader', () => {
  const both = mod('a', 'fabric', { needs: [f('fabricloader', '>=0.15')] }); both.about.loaders = ['fabric', 'neoforge']; both.about.mods.push({ ...both.about.mods[0], loader: 'neoforge', needs: [m('neoforge', '[21.1,)')] });
  assert.deepEqual([run(FABRIC, both), run(NEO, both)], [[], []]);
});

test('the wrong version of the game', () => {
  const r = run(FABRIC, mod('a', 'fabric', { needs: [f('minecraft', ['1.20', '1.20.1'])] }));
  assert.deepEqual(short(r), ['stop game a declared']);
  assert.match(r[0].text, /1\.20 or 1\.20\.1.*1\.21\.1/);
  assert.deepEqual(short(run(FORGE, mod('a', 'forge', { needs: [m('minecraft', '[1.19.2]')] }))), ['stop game a declared']);
  assert.deepEqual(run({ ...FABRIC, game: '24w14a', normal: '1.20.5-alpha.24.14.a' }, mod('a', 'fabric', { needs: [f('minecraft', '>=1.20.5-')] })), []);
});

test('only the page says which versions a mod is for: a warning', () => {
  const a = mod('old', 'forge'); a.games = ['1.12.2', '1.12'];
  assert.deepEqual(short(run(FORGE, a)), ['warn game old declared']);
  assert.deepEqual(run({ ...FORGE, game: '1.12', normal: '1.12' }, a), []);
  const b = mod('b', 'forge', { needs: [m('minecraft', '[1.20,1.21)')] }); b.games = ['1.20'];
  assert.deepEqual(run(FORGE, b), [], 'what the mod itself says counts more');
});

test('Java too old, by what the mod says or by its classes', () => {
  const r = run({ ...FORGE }, mod('a', 'forge', { java: 21 }), mod('b', 'forge', { needs: [f('java', '>=21')] }), mod('c', 'forge'));
  assert.deepEqual(short(r), ['stop java b declared', 'warn java a files']);
  assert.match(r[1].text, /Java 21.*Java 17/);
  assert.deepEqual(short(run(FORGE, mod('a', 'forge', { java: 21, needs: [f('java', '>=21')] }))), ['stop java a declared'], 'once');
});

test('the loader too old', () => {
  assert.deepEqual(short(run({ ...FORGE, loader: 'neoforge', build: '47.1.106' }, mod('a', 'forge', { needs: [m('forge', '[47.2,)')] }))), ['stop build a declared'], 'NeoForge 1.20.1 counts as Forge with its own number');
  assert.deepEqual(short(run(FABRIC, mod('a', 'fabric', { needs: [f('fabricloader', '>=0.17')] }))), ['stop build a declared']);
  const r = run({ ...FORGE, build: '47.1.0' }, mod('a', 'forge', { needs: [m('forge', '[47.1.3,)')] }), mod('b', 'forge', { languageSpec: '[48,)' }));
  assert.deepEqual(short(r), ['stop build a declared', 'stop build b declared']);
  assert.match(r[0].text, /Forge 47\.1\.3 or newer.*47\.1\.0/);
  assert.equal(r[0].fix.action, 'build');
  assert.deepEqual(run({ ...FABRIC, build: null }, mod('a', 'fabric', { needs: [f('fabricloader', '>=9')] })), [], 'nobody knows the build: nothing is claimed');
  assert.deepEqual(run(NEO, mod('a', 'neoforge', { languageSpec: '[4,)' })), [], 'NeoForge counts its languages differently');
});

test('something required is missing: one finding for all who need it', () => {
  const r = run(FABRIC, mod('a', 'fabric', { needs: [f('cloth-config', '>=11')] }), mod('b', 'fabric', { needs: [f('cloth-config', '*')] }), mod('c', 'fabric', { needs: [f('nice', '*', { optional: true })] }));
  assert.deepEqual(short(r), ['stop missing a+b declared']);
  assert.match(r[0].text, /cloth-config.*A.*B/);
  assert.deepEqual(r[0].fix, { action: 'add', id: 'cloth-config', specs: [{ spec: '>=11', style: 'fabric' }, { spec: '*', style: 'fabric' }] });
});

test('the parts of Fabric API are one thing, and "fabric" is the same', () => {
  const r = run(FABRIC, mod('a', 'fabric', { needs: [f('fabric-networking-api-v1', '*'), f('fabric-lifecycle-events-v1', '>=2')] }), mod('b', 'fabric', { needs: [f('fabric', '*')] }));
  assert.deepEqual([short(r), r[0].fix.id], [['stop missing a+b declared'], 'fabric-api']);
  assert.match(r[0].text, /Fabric API/);
  assert.deepEqual(run(FABRIC, mod('b', 'fabric', { needs: [f('fabric', '*')] }), mod('fabric-api', 'fabric', { inside: [mod('fabric-networking-api-v1', 'fabric').about] }), mod('a', 'fabric', { needs: [f('fabric-networking-api-v1', '*')] })), []);
});

test('needs are met by jars inside other jars, however deep, and by what a mod stands in for', () => {
  const deep = mod('lib', 'fabric', { inside: [mod('core', 'fabric', { version: '3.0' }).about] }).about;
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { inside: [deep] }), mod('b', 'fabric', { needs: [f('core', '>=3'), f('indium', '*')] }), mod('sodium', 'fabric', { provides: [{ id: 'indium', version: '0.8' }] })), []);
});

test('Fabric takes a jar inside another one only when it fits: variants for other versions are no problem', () => {
  const glue = (game, version) => mod('optiglue', 'fabric', { version, needs: [f('minecraft', game), f('java', '>=21')], java: 21 }).about;
  const gui = mod('optigui', 'fabric', { needs: [f('optiglue', '*')], inside: [glue('>=1.18 <1.18.2', '1'), glue('>=1.21 <1.21.2', '2'), glue('>=26.1', '3')] });
  assert.deepEqual(run(FABRIC, gui), []);
  assert.deepEqual(run(FABRIC, mod('libjf', 'fabric', { inside: [mod('unsafe', 'fabric', { breaks: [{ id: 'fabricloader', spec: '*', style: 'fabric' }] }).about, mod('extra', 'fabric', { needs: [f('gone', '*')] }).about] })), []);
});

test('but when a mod needs the jar inside, what that one lacks counts', () => {
  const lib = mod('lib', 'fabric', { needs: [f('gone', '*')] }).about, a = mod('a', 'fabric', { needs: [f('lib', '*')], inside: [lib] });
  const r = run(FABRIC, a);
  assert.deepEqual([short(r), r[0].fix.id], [['stop missing a declared'], 'gone']);
  const none = run(FABRIC, mod('gui', 'fabric', { needs: [f('glue', '*')], inside: [mod('glue', 'fabric', { needs: [f('minecraft', '<1.20')] }).about] }));
  assert.deepEqual(short(none), ['stop game gui declared']);
});

test('Forge takes every jar inside, with its needs', () => {
  assert.deepEqual(short(run(FORGE, mod('a', 'forge', { inside: [mod('lib', 'forge', { needs: [m('gone', '')] }).about] }))), ['stop missing a declared']);
});

test('Connector knows some mods by another name', () => {
  const connector = mod('connectormod', 'forge'), fab = mod('a', 'fabric', { needs: [f('cloth-config2', '>=5'), f('playeranimator', '*')] });
  assert.deepEqual(run(FORGE, connector, fab, mod('cloth_config', 'forge', { version: '11.1' }), mod('player_animator', 'forge')), []);
});

test('Forge up to 1.12.2 and Forge from 1.13 on read different descriptions of a file', () => {
  const OLD = { game: '1.12.2', normal: '1.12.2', loader: 'forge', build: '14.23.5.2860', java: 8 };
  const both = mod('compat', 'forge', { java: 8, needs: [m('forge', '[47,)')] }); both.about.mods[0].old = false; both.about.languageSpec = '[28,)'; both.about.mods.push({ ...both.about.mods[0], old: true, needs: [m('forge', '[14.23,)')] });
  assert.deepEqual([run(OLD, both), run(FORGE, both)], [[], []]);
  const only = (old) => { const x = mod('x', 'forge', { java: 8 }); x.about.mods[0].old = old; return x; };
  assert.deepEqual([run(OLD, only(true)), run(FORGE, only(false))], [[], []]);
  const r = run(FORGE, only(true));
  assert.deepEqual([short(r), short(run(OLD, only(false)))], [['warn game x declared'], ['warn game x declared']]);
  assert.match(r[0].text, /1\.12\.2/);
});

test('something required is there in the wrong version', () => {
  const r = run(FORGE, mod('create', 'forge', { needs: [m('flywheel', '[1.0.0,2.0)')] }), mod('flywheel', 'forge', { version: '0.6.11' }));
  assert.deepEqual(short(r), ['stop needs create+flywheel declared']);
  assert.match(r[0].text, /Create needs Flywheel 1\.0\.0 or newer, but older than 2\.0.*0\.6\.11/);
  assert.deepEqual(r[0].fix, { action: 'version', key: 'k:flywheel', id: 'flywheel', specs: [{ spec: '[1.0.0,2.0)', style: 'maven' }] });
  assert.deepEqual(run(FORGE, mod('a', 'forge', { needs: [m('b', '[2,)')] }), mod('b', 'forge', { version: '' })), [], 'no version given: nothing is claimed');
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { needs: [f('b', '>=2')], inside: [mod('b', 'fabric', { version: '2.5' }).about] }), mod('b', 'fabric', { version: '1' })).filter((x) => x.kind === 'needs'), [], 'the newer one inside is taken');
});

test('Forge refuses an optional mod in a version it does not want', () => {
  assert.deepEqual(short(run(FORGE, mod('embeddium', 'forge', { needs: [m('oculus', '(1.6.15,)', { optional: true })] }), mod('oculus', 'forge', { version: '1.6.9' }))), ['stop needs embeddium+oculus declared']);
});

test('needs only for servers do not count for playing', () => {
  assert.deepEqual(run(FORGE, mod('a', 'forge', { needs: [m('b', '', { side: 'server' })] })), []);
  assert.deepEqual(short(run(FORGE, mod('a', 'forge', { needs: [m('b', '', { side: 'client' })] }))), ['stop missing a declared']);
});

test('a conflict is claimed only when the version is known, or any version will do', () => {
  const b = (version) => mod('b', 'fabric', { version }), a = (spec) => mod('a', 'fabric', { breaks: [{ id: 'b', spec, style: 'fabric' }] });
  assert.deepEqual(run(FABRIC, a('<2'), b('')), []);
  assert.deepEqual(short(run(FABRIC, a('*'), b(''))), ['stop breaks a+b declared']);
});

test('a jar inside Fabric mods is not left out for a server\'s needs or a mild conflict', () => {
  const lib = (more) => mod('lib', 'fabric', more).about, a = (inside) => [mod('a', 'fabric', { needs: [f('lib', '*')], inside: [inside] }), mod('b', 'fabric')];
  assert.deepEqual(run(FABRIC, ...a(lib({ needs: [f('gone', '*', { side: 'server' })] }))), []);
  assert.deepEqual(run(FABRIC, ...a(lib({ breaks: [{ id: 'b', spec: '*', style: 'fabric', soft: true }] }))), []);
});

test('declared conflicts: once for two mods, hard ones stop, soft ones warn', () => {
  const r = run(NEO, mod('sodium', 'neoforge', { version: '0.8', breaks: [{ id: 'embeddium', spec: '[0.0.1,)', style: 'maven', reason: 'Remove Embeddium.' }] }), mod('embeddium', 'neoforge', { version: '1.0', breaks: [{ id: 'sodium', spec: '', style: 'maven' }] }));
  assert.deepEqual(short(r), ['stop breaks sodium+embeddium declared']);
  assert.match(r[0].text, /Sodium.*Embeddium.*Remove Embeddium\./);
  assert.deepEqual(short(run(FABRIC, mod('a', 'fabric', { breaks: [{ id: 'b', spec: '<2', style: 'fabric', soft: true }] }), mod('b', 'fabric', { version: '1.9' }))), ['warn breaks a+b declared']);
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { breaks: [{ id: 'b', spec: '<2', style: 'fabric' }] }), mod('b', 'fabric', { version: '2.0' })), []);
  assert.deepEqual(run(FABRIC, mod('a', 'fabric', { breaks: [{ id: 'x', spec: '*', style: 'fabric' }], provides: [{ id: 'x', version: '1' }] })), [], 'not with itself');
});

test('a conflict with a version of the game or the loader', () => {
  assert.deepEqual(short(run(FABRIC, mod('a', 'fabric', { breaks: [{ id: 'minecraft', spec: '<1.21.2', style: 'fabric' }, { id: 'fabricloader', spec: '<0.16.11', style: 'fabric' }] }))), ['stop game a declared', 'stop build a declared']);
});

test('NeoForge 1.21.1 takes mods for 1.21, and Forge 1.12.2 those for 1.12', () => {
  for (const spec of ['[1.21,1.21.1)', '[1.21, 1.21.1)', '[1.21]', '[1.21.1]']) assert.deepEqual(run(NEO, mod('jei', 'neoforge', { needs: [m('minecraft', spec)] })), [], spec);
  assert.deepEqual(short(run(NEO, mod('a', 'neoforge', { needs: [m('minecraft', '[1.21.2,)')] }))), ['stop game a declared']);
  assert.deepEqual(run(NEO, mod('a', 'neoforge', { needs: [m('neoforge', '[21.0.100,21.1)')] })), [], 'and those for NeoForge 21.0');
  assert.deepEqual(short(run(NEO, mod('a', 'neoforge', { needs: [m('neoforge', '[21.1.300,)')] }))), ['stop build a declared']);
  assert.deepEqual(short(run({ ...NEO, game: '1.21.3', normal: '1.21.3', build: '21.3.1' }, mod('a', 'neoforge', { needs: [m('minecraft', '[1.21,1.21.1)')] }))), ['stop game a declared']);
  const OLD = { game: '1.12.2', normal: '1.12.2', loader: 'forge', build: '14.23.5.2860', java: 8 }, a = (spec) => mod('a', 'forge', { java: 8, needs: [m('minecraft', spec)] });
  for (const spec of ['[1.12]', '[1.12.1]', '[1.12,1.12.1]']) assert.deepEqual(run(OLD, a(spec)), [], spec);
  assert.deepEqual(short(run(OLD, a('[1.11.2]'))), ['stop game a declared']);
});

test('the language of Forge has only Forge\'s first number as its version', () => {
  assert.deepEqual(run(FORGE, mod('a', 'forge', { languageSpec: '[47]' })), []);
  assert.deepEqual(short(run(FORGE, mod('a', 'forge', { languageSpec: '[46]' }))), ['stop build a declared']);
});

test('Fabric leaves a mod out when another one takes its place', () => {
  const indium = mod('indium', 'fabric', { version: '1.0.35', needs: [f('minecraft', '~1.20.1'), f('sodium', '0.5.11')] }), sodium = mod('sodium', 'fabric', { version: '0.8', provides: [{ id: 'indium', version: '0.8' }] });
  const r = run(FABRIC, indium, sodium);
  assert.deepEqual(short(r), ['warn twice indium+sodium files']);
  assert.match(r[0].text, /Indium.*Sodium/);
  assert.deepEqual(r[0].fix, { action: 'remove', key: 'k:indium' });
  assert.deepEqual(short(run(FABRIC, indium)), ['stop game indium declared', 'stop missing indium declared'], 'alone it does not work');
  assert.deepEqual(run(FABRIC, mod('x', 'fabric'), mod('y', 'fabric', { provides: [{ id: 'x', version: '1' }] })), [], 'both fit: nothing to say');
  const old = mod('x', 'fabric', { version: '1', needs: [f('minecraft', '1.20')] }), now = { ...mod('x', 'fabric', { version: '2' }), key: 'k:x2' };
  assert.deepEqual([short(run(FABRIC, old, now)), run(FABRIC, old, now)[0].fix.key], [['warn twice x+x2 files'], 'k:x']);
});

test('a version nobody looked at closely is not held against a mod', () => {
  const bop = mod('biomesoplenty', 'forge', { version: '7.0.1' }); bop.about.shallow = true;
  assert.deepEqual(run(FORGE, mod('a', 'forge', { needs: [m('biomesoplenty', '[7.0.1.2422,)')] }), bop), []);
});

test('the same mod twice', () => {
  const two = () => [mod('jei', 'forge', { version: '15.2' }), { ...mod('jei', 'forge', { version: '15.3' }), key: 'k:jei2' }], r = run(FORGE, ...two());
  assert.deepEqual(short(r), ['warn twice jei+jei2 files']);
  assert.match(r[0].text, /15\.2.*15\.3/);
  assert.deepEqual(r[0].fix, { action: 'remove', key: 'k:jei' }, 'the older one goes');
  const both = (key) => { const x = { ...mod('embeddium', 'forge'), key }; x.about = { ...x.about, mods: [x.about.mods[0], { ...x.about.mods[0], id: 'rubidium', name: 'Rubidium' }] }; return x; };
  assert.equal(run(FORGE, both('k:1'), both('k:2')).length, 1, 'two mods in each file are still one finding');
  assert.deepEqual(short(run({ ...FORGE, game: '1.12.2', normal: '1.12.2', build: '14.23.5.2860', java: 8 }, ...two().map((x) => ({ ...x, about: { ...x.about, java: 8 } })))), ['stop twice jei+jei2 files'], 'old Forge stops');
});

test('a language nobody brings', () => {
  const k = mod('k', 'forge', { language: 'kotlinforforge', languageSpec: '[4,)' }), kff = { ...mod('x', 'forge'), key: 'k:kff' }; kff.about = { ...kff.about, kind: 'library', mods: [], brings: true };
  const r = run(FORGE, k);
  assert.deepEqual([short(r), r[0].fix.id], [['stop missing k declared'], 'kotlinforforge']);
  assert.deepEqual(run(FORGE, k, kff), []);
  assert.deepEqual(run(FORGE, k, mod('z', 'forge', { inside: [kff.about] })), []);
  assert.deepEqual(run(FORGE, kff, k, mod('z', 'forge')), [], 'wherever it stands in the list');
});

test('files that are broken or no mods', () => {
  const file = (key, kind, why) => ({ key: 'k:' + key, games: [], loaders: [], about: { name: key + '.jar', kind, why, loaders: [], mods: [], inside: [], packages: [], java: 0 } });
  const r = run(FABRIC, file('cut', 'broken', 'The file is cut short'), file('pack', 'other', 'This is a resource pack, not a mod'), file('lib', 'library', ''));
  assert.deepEqual(short(r), ['stop broken cut files', 'warn nomod pack files']);
  assert.match(r[0].text, /cut\.jar.*cut short/);
});

test('conflicts the module knows, which the mods do not declare', () => {
  const optifine = { ...mod('x', 'forge'), key: 'k:optifine' }; optifine.about = { ...optifine.about, name: 'OptiFine_1.20.1_HD_U_I6.jar', kind: 'library', mods: [], loaders: [], packages: ['net/optifine', 'optifine'] };
  const r = run(FORGE, optifine, mod('embeddium', 'forge'));
  assert.deepEqual(short(r), ['stop known optifine+embeddium known']);
  assert.match(r[0].text, /OptiFine.*Embeddium/);
  assert.deepEqual(short(run(FABRIC, mod('sodium', 'fabric', { breaks: [{ id: 'embeddium', spec: '*', style: 'fabric' }] }), mod('embeddium', 'fabric'))), ['stop breaks sodium+embeddium declared'], 'what they declare themselves is not said twice');
  assert.deepEqual(run(FORGE, optifine), []);
});

test('the worst comes first, and the order does not depend on that of the files', () => {
  const files = [mod('w', 'fabric', { breaks: [{ id: 'z', spec: '*', style: 'fabric', soft: true }] }), mod('z', 'fabric'), mod('g', 'fabric', { needs: [f('minecraft', '1.0')] }), mod('b', 'forge')];
  const a = short(run(FABRIC, ...files)), b = short(run(FABRIC, ...files.slice().reverse()));
  assert.deepEqual(a.map((x) => x.split(' ')[0]), ['stop', 'warn', 'warn']);
  assert.deepEqual(a.map((x) => x.split(' ')[1]), b.map((x) => x.split(' ')[1]));
});

test('within one level the kinds have a fixed order', () => {
  const r = run(FABRIC, mod('a', 'fabric', { needs: [f('gone', '*')] }), mod('b', 'fabric', { needs: [f('minecraft', '1.0')] }), mod('c', 'fabric', { needs: [f('java', '>=99')] }));
  assert.deepEqual(r.map((x) => x.kind), ['game', 'java', 'missing']);
});

test('files not read yet are left out rather than guessed about', () => {
  assert.deepEqual(run(FABRIC, { key: 'k:a', games: [], loaders: [], about: null }), []);
});

test('old core mods say who they are only in their code: a file of that name is enough', () => {
  const OLD = { game: '1.12.2', normal: '1.12.2', loader: 'forge', build: '14.23.5.2860', java: 8 }, gun = mod('gun', 'forge', { java: 8, needs: [m('obfuscate', '[0.4,)')] });
  const core = mod('obfuscate', 'forge', { java: 8, core: true }); core.about.name = 'obfuscate-0.4.2-1.12.2.jar'; core.about.mods[0].old = false;
  assert.deepEqual(run(OLD, gun, core), [], 'one that also has a description for new Forge');
  const bare = { ...core, about: { ...core.about, mods: [], loaders: [], kind: 'library' } };
  assert.deepEqual(run(OLD, gun, bare), [], 'one without any');
  assert.deepEqual(short(run(OLD, gun, { ...bare, about: { ...bare.about, name: 'something.jar' } })), ['stop missing gun declared']);
});

test('ids of old mods are compared without case', () => {
  const S = { game: '1.7.10', normal: '1.7.10', loader: 'forge', build: '10.13.4.1614', java: 8 }, j = { java: 8 };
  assert.deepEqual(run(S, mod('Thaumcraft', 'forge', j), mod('addon', 'forge', { ...j, needs: [m('thaumcraft', ''), m('forge', '[10.13.4.1448,)'), m('fml', '')] })), []);
});

test('up to 1.12.2 is old, everything later is not', () => {
  for (const v of ['1.12.2', '1.7.10', '1.2.5', 'b1.7.3', 'a1.0.4', 'rd-132211', 'inf-20100618', '13w16a', '1.8-pre1', '1.0']) assert.ok(Check.ancient(v), v);
  for (const v of ['1.13', '1.13.2', '1.20.1', '26.1.2', '24w14a', '1.14 Pre-Release 1', '20w45a']) assert.ok(!Check.ancient(v), v);
});

test('while some files could not be looked into, nothing is claimed that one of them may refute', () => {
  const missing = (id) => ({ kind: 'missing', level: 'stop', fix: { action: 'add', id } }), loader = { kind: 'loader', level: 'warn', fix: null }, java = { kind: 'java', level: 'stop', fix: null };
  const all = [missing('architectury'), missing('geckolib'), loader, java], kinds = (l) => l.map((f) => (f.fix ? f.fix.id : f.kind));
  assert.deepEqual(kinds(Check.partial(all, [])), ['architectury', 'geckolib', 'loader', 'java']);
  assert.deepEqual(kinds(Check.partial(all, [{ name: 'Architectury API', slug: 'architectury-api' }])), ['geckolib', 'loader', 'java'], 'the unread file is most likely that mod');
  assert.deepEqual(kinds(Check.partial(all, [{ name: 'GeckoLib', slug: '' }])), ['architectury', 'loader', 'java'], 'that one, not every missing mod');
  assert.deepEqual(kinds(Check.partial([missing('rare_thing')], [{ name: 'GeckoLib', slug: '' }])), ['rare_thing'], 'also one BloodCraft has never heard of');
  assert.deepEqual(kinds(Check.partial(all, [{ name: 'Sinytra Connector', slug: 'connector' }])), ['architectury', 'geckolib', 'java'], 'with it Forge runs Fabric mods');
  assert.deepEqual(kinds(Check.partial(all, Array.from({ length: 12 }, (_, i) => ({ name: 'M' + i, slug: 'm' + i })))), ['java'], 'too much is unknown');
  assert.deepEqual(kinds(Check.partial(all, [{ name: 'my-mods-file.jar', slug: '', unknown: true }])), ['java'], 'a file without a page can be anything');
  assert.deepEqual(kinds(Check.partial(all, [{ name: 'CurseForge mod 12', slug: '', unknown: true }])), ['java'], 'and so can a number');
});

test('a loader build that a mod refuses: the way out is one it does not refuse', () => {
  const r = run(FABRIC, mod('a', 'fabric', { breaks: [{ id: 'fabricloader', spec: '<=0.16.10', style: 'fabric' }] }));
  assert.deepEqual([short(r), r[0].fix], [['stop build a declared'], { action: 'build', specs: [], not: [{ spec: '<=0.16.10', style: 'fabric' }] }]);
});

test('a pack of hundreds of mods with thousands of jars inside is judged in a moment', () => {
  const lib = (i, j) => mod(`lib${(i * 7 + j) % 900}`, 'fabric', { version: `1.${i % 5}.0`, needs: [f('minecraft', '>=1.21'), f(`lib${(i * 7 + j + 1) % 900}`, '>=1.0'), f('fabricloader', '>=0.15')] }).about;
  const files = Array.from({ length: 250 }, (_, i) => mod('m' + i, 'fabric', { needs: [f('minecraft', '~1.21'), f(`lib${(i * 7) % 900}`, '*')], inside: Array.from({ length: 20 }, (_, j) => lib(i, j)) }));
  const t = performance.now(); run(FABRIC, ...files); const ms = performance.now() - t;
  assert.ok(ms < 700, `${Math.round(ms)} ms`);
});
