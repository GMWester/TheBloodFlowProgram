// The parts that read files: hash, zip, TOML, class files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { load } from './harness.mjs';
import { jar, classFile, counted } from './make.mjs';
const { Hash, Zip, TOML, ClassFile } = load('lib/fflate.js', 'js/hash.js', 'js/zip.js', 'js/toml.js', 'js/classfile.js');
const text = (b) => new TextDecoder().decode(b), node = (b) => crypto.createHash('sha1').update(b).digest('hex');

test('SHA-1 as everyone computes it, at every length around its blocks and in pieces', async () => {
  for (const n of [0, 1, 3, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) { const b = crypto.randomBytes(n); assert.equal(Hash.sha1(new Uint8Array(b)), node(b), `${n} bytes`); }
  const big = new Uint8Array(crypto.randomBytes(20e6)), seen = [], src = counted(big);
  assert.equal(await Hash.sha1Of(src, (d, t) => seen.push([d, t])), node(big));
  assert.equal(src.reads, 3);
  assert.deepEqual(seen[seen.length - 1], [20e6, 20e6]);
});

test('a zip is opened from its end, and only the file asked for is read', async () => {
  const src = counted(jar({ 'big.bin': new Uint8Array(crypto.randomBytes(3e6)), 'fabric.mod.json': '{"id":"x"}', 'dir/a.txt': 'hello '.repeat(100) }));
  const z = await Zip.open(src);
  assert.deepEqual(z.entries.map((e) => [e.path, e.size, e.dir]), [['big.bin', 3e6, false], ['fabric.mod.json', 10, false], ['dir/a.txt', 600, false]]);
  assert.equal(await z.text('fabric.mod.json'), '{"id":"x"}');
  assert.equal(text(await z.read(z.find('dir/a.txt'))), 'hello '.repeat(100));
  assert.equal(z.find('nothing'), null);
  assert.equal(await z.text('nothing'), null);
  assert.ok(src.bytes < 140000, `read ${src.bytes} of ${src.size} bytes`);
});

test('zips with 64-bit numbers, a comment, or a program in front', async () => {
  for (const [what, opts] of [['64 bit', { zip64: true }], ['comment', { comment: 'made by hand '.repeat(400) }], ['the longest comment there can be', { comment: 'x'.repeat(65535) }], ['a comment that looks like an end', { comment: 'PK\x05\x06' + 'x'.repeat(30) }], ['a long header', { extra: Buffer.concat([Buffer.from([1, 9, 0, 4]), Buffer.alloc(1024)]) }], ['in front', { before: new Uint8Array(1000).fill(7) }], ['not packed', { store: true }]]) {
    const z = await Zip.open(Zip.source(jar({ 'a.txt': 'one', 'b/c.txt': 'two' }, opts)));
    assert.deepEqual([await z.text('a.txt'), await z.text('b/c.txt')], ['one', 'two'], what);
  }
});

test('what is no zip, or one cut short, says so', async () => {
  const whole = jar({ 'a.txt': 'x'.repeat(5000), 'b.txt': 'y' });
  for (const [what, b] of [['empty', new Uint8Array(0)], ['text', new TextEncoder().encode('404 not found')], ['cut', whole.slice(0, whole.length - 30)]]) await assert.rejects(Zip.open(Zip.source(b)), /not a zip|cut short/, what);
  const hole = whole.slice(); hole.fill(0, 0, 60);
  await assert.rejects((await Zip.open(Zip.source(hole))).text('a.txt'), /damaged/);
});

test('a file that is not as long as the list says is damaged, not silently short', async () => {
  const at = (b, name) => { const s = Buffer.from(b).lastIndexOf(name) - 46; return new DataView(b.buffer, b.byteOffset + s); }; // its place in the list at the end
  const packed = jar({ 'a.txt': 'hello '.repeat(50) }); at(packed, 'a.txt').setUint32(24, 400, true);
  await assert.rejects((await Zip.open(Zip.source(packed))).text('a.txt'), /damaged/);
  const plain = jar({ 'b.txt': 'hello' }, { store: true }); at(plain, 'b.txt').setUint32(20, 5000, true); at(plain, 'b.txt').setUint32(24, 5000, true);
  await assert.rejects((await Zip.open(Zip.source(plain))).text('b.txt'), /damaged/);
});

test('a zip made here is read by the same rules, files as they are', async () => {
  const blob = await Zip.make([{ path: 'mods/a.jar', data: new Uint8Array([1, 2, 3]) }, { path: 'modrinth.index.json', data: new TextEncoder().encode('{}') }, { path: 'ü/ß.txt', data: new Uint8Array(0) }]);
  const z = await Zip.open(Zip.source(blob));
  assert.deepEqual(z.entries.map((e) => e.path), ['mods/a.jar', 'modrinth.index.json', 'ü/ß.txt']);
  assert.deepEqual([...await z.read(z.find('mods/a.jar'))], [1, 2, 3]);
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(v.getUint32(14, true), zlib.crc32(new Uint8Array([1, 2, 3])), 'the checksum other programs look at');
});

test('TOML as mods.toml files use it', () => {
  const t = TOML.parse(`# comment
modLoader="javafml" #mandatory
loaderVersion = '[47,)'
clientSideOnly=true
[[mods]] # first
\tmodId = "a"
    version="\${file.jarVersion}"
description='''
Two "lines"
here'''
provides = ["indium", 'b' ,
  "c"] # more
[[mods]]
modId="b"
desc = """one \\
   two\\n"three" """
[modproperties.a]
"fabric-renderer-api-v1:contains_renderer" = true
nested.key = 5
[[dependencies.a]]
modId="forge"
mandatory=true
versionRange="[47.1.3,)"
[[dependencies.a]]
modId="minecraft"
[[dependencies."b"]]
modId="jei"
number = 1_000
point = { x = 1.5, y = "z" }
`);
  assert.deepEqual([t.modLoader, t.loaderVersion, t.clientSideOnly], ['javafml', '[47,)', true]);
  assert.deepEqual(t.mods, [{ modId: 'a', version: '${file.jarVersion}', description: 'Two "lines"\nhere', provides: ['indium', 'b', 'c'] }, { modId: 'b', desc: 'one two\n"three" ' }]);
  assert.deepEqual(t.modproperties, { a: { 'fabric-renderer-api-v1:contains_renderer': true, nested: { key: 5 } } });
  assert.deepEqual(t.dependencies.a, [{ modId: 'forge', mandatory: true, versionRange: '[47.1.3,)' }, { modId: 'minecraft' }]);
  assert.deepEqual(t.dependencies.b, [{ modId: 'jei', number: 1000, point: { x: 1.5, y: 'z' } }]);
});

test('TOML: a table named after a list belongs to its last entry', () => {
  assert.deepEqual(TOML.parse('[[a]]\nx=1\n[[a]]\nx=2\n[a.b]\ny=3'), { a: [{ x: 1 }, { x: 2, b: { y: 3 } }] });
});

test('TOML with mistakes: the broken line is left out, the rest stays', () => {
  const t = TOML.parse('modLoader="javafml"\r\nthis is nonsense\r\n= 5\r\n[[mods]]\r\nmodId="a"\r\nversion=${global.version}\r\nauthors="open end\r\ndisplayName="A"\r\n[broken\r\n[[dependencies.a]]\r\nmodId="b"\r\n');
  assert.equal(t.modLoader, 'javafml');
  assert.equal(t.mods[0].modId, 'a');
  assert.equal(t.mods[0].version, '${global.version}');
  assert.equal(t.mods[0].displayName, 'A');
  assert.deepEqual(t.dependencies.a, [{ modId: 'b' }]);
  assert.deepEqual(TOML.parse(''), {});
  assert.deepEqual(TOML.parse('\uFEFFa=1'), { a: 1 });
  assert.equal({}.polluted, undefined);
  TOML.parse('[__proto__]\npolluted=1\n[constructor.prototype]\npolluted=1');
  assert.equal({}.polluted, undefined, 'a file cannot change every object');
});

test('class files with fields and methods, as real ones have them', () => {
  for (const [fields, methods] of [[1, 0], [0, 1], [3, 5]]) {
    const c = ClassFile.read(classFile({ name: 'a/B', major: 65, fields, methods, annotations: [{ type: 'x/Mod', values: { modid: 'y' } }] }));
    assert.deepEqual([c && c.major, c && c.annotations], [65, [{ type: 'x/Mod', values: { modid: 'y' } }]], `${fields} fields, ${methods} methods`);
  }
});

test('class files: the Java they were made for, their name and their annotations', () => {
  const c = ClassFile.read(classFile({ name: 'com/x/Main', major: 61, annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'x', clientSideOnly: true, list: ['a', 'b'] } }, { type: 'java/lang/Deprecated', values: {} }] }));
  assert.deepEqual([c.major, c.name], [61, 'com/x/Main']);
  assert.deepEqual(c.annotations, [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'x', clientSideOnly: true, list: ['a', 'b'] } }, { type: 'java/lang/Deprecated', values: {} }]);
  assert.deepEqual(ClassFile.read(classFile({ major: 52 })).annotations, []);
  for (const wrong of [new Uint8Array(0), new Uint8Array([1, 2, 3, 4, 5]), classFile({ annotations: [{ type: 'a', values: { b: 'c' } }] }).slice(0, 60)]) assert.equal(ClassFile.read(wrong), null);
});

test('a small file that claims to be huge is refused before any room is made for it', async () => {
  const b = jar({ 'a.txt': 'x'.repeat(5000), 'b.txt': 'fine' }), v = new DataView(b.buffer, b.byteOffset);
  for (let i = b.length - 60; i > 0; i--) if (v.getUint32(i, true) === 0x02014b50 && v.getUint16(i + 28, true) === 5 && b[i + 46] === 97) v.setUint32(i + 24, 400e6, true); // a.txt's size in the list
  const z = await Zip.open(Zip.source(b)), before = process.memoryUsage().arrayBuffers;
  await assert.rejects(z.read(z.find('a.txt')), /a\.txt is damaged/);
  assert.ok(process.memoryUsage().arrayBuffers - before < 50e6);
  const huge = z.find('a.txt'); huge.size = 3e9; await assert.rejects(z.read(huge), /a\.txt is too big/);
  assert.equal(await z.text('b.txt'), 'fine');
  await assert.rejects(z.text('b.txt', 3), /b\.txt is too big/, 'texts have a limit of their own');
});
