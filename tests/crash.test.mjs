import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, data } from './harness.mjs';
const { Crash } = load('js/crash.js');
const T = '\t';
/** A crash report as the game writes it. */
const report = (trace, more = '', head = 'Description: Exception in server tick loop') => `---- Minecraft Crash Report ----
// Why did you do that?

Time: 2025-03-01 12:00:00
${head}

${trace}


A detailed walkthrough of the error, its code path and all known details is as follows:
---------------------------------------------------------------------------------------

-- Head --
Thread: Render thread
Stacktrace:
${T}at net.minecraft.client.main.Main.main(Main.java:182) ~[forge-47.2.0.jar:?] {re:classloading}
${more}
-- System Details --
Details:
${T}Minecraft Version: 1.20.1
${T}Java Version: 17.0.8, Microsoft
${T}Memory: 512 bytes (0 MiB) / 4294967296 bytes (4096 MiB) up to 4294967296 bytes (4096 MiB)
`;
const file = (key, ids, { name = `${key}.jar`, mixins = [], packages = [], inside = [] } = {}) => ({ key, about: { name, kind: 'mod', loaders: [], mods: ids.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) })), mixins, packages, inside } });
const who = (text, ...files) => Crash.match(Crash.read(text), files).map((s) => `${s.key} ${s.sure}`);

test('Fabric refuses mods (a real log): every one it names, with what it lacks', () => {
  const r = Crash.read(data('crash-fabric-incompatible.txt'));
  assert.deepEqual([r.kind, r.game, r.loader], ['incompatible', '1.21.1', 'fabric']);
  assert.deepEqual(r.suspects.map((s) => [s.id, s.sure]), [['c2me', true], ['terralith', true]]);
  assert.deepEqual(r.missing, [{ id: 'lithostitched', by: 'terralith', spec: 'version 1.7.7 or later' }]);
  assert.match(r.suspects[0].line, /requires/);
  assert.deepEqual(Crash.match(r, [file('A', ['terralith']), file('B', ['c2me']), file('C', ['create'])]).map((s) => s.key), ['B', 'A']);
});

test('Forge and NeoForge name what is missing or wrong', () => {
  const text = `[12:00:00] [main/ERROR] [ne.mi.fm.lo.ModSorter/LOADING]: Missing or unsupported mandatory dependencies:\n${T}Mod ID: 'terrablender', Requested by: 'biomesoplenty', Expected range: '[3.0.1.7,)', Actual version: '[MISSING]'\n${T}Mod ID: 'forge', Requested by: 'create', Expected range: '[47.1.3,)', Actual version: '47.1.0'\n[12:00:01] [main/INFO]: next`;
  const r = Crash.read(text);
  assert.deepEqual([r.kind, r.missing], ['incompatible', [{ id: 'terrablender', by: 'biomesoplenty', spec: '[3.0.1.7,)' }]]);
  assert.deepEqual(r.suspects.map((s) => [s.id, s.sure]), [['biomesoplenty', true], ['create', true]]);
  assert.equal(r.loader, 'forge');
});

test('Forge 1.17 and newer: the file is named behind each line; the mod nearest to the error comes first', () => {
  const text = report(`java.lang.NullPointerException: Cannot invoke "x" because "y" is null\n${T}at java.util.Objects.requireNonNull(Objects.java:233) ~[?:?] {re:mixin}\n${T}at net.minecraft.world.level.Level.m_46(Level.java:12) ~[client-1.20.1-20230612.114412-srg.jar%23342!/:?] {re:mixin}\n${T}at com.simibubi.create.foo.Bar.tick(Bar.java:55) ~[create-1.20.1-0.5.1.f.jar%23182!/:0.5.1.f] {re:classloading}\n${T}at com.jozufozu.flywheel.F.x(F.java:1) ~[flywheel-forge-1.20.1-0.6.9.jar%23183!/:0.6.9] {re:classloading}\n${T}at net.minecraftforge.eventbus.EventBus.post(EventBus.java:315) ~[eventbus-6.0.5.jar%2352!/:?] {}`);
  const r = Crash.read(text);
  assert.deepEqual([r.kind, r.game, r.java, r.loader, r.cause], ['report', '1.20.1', 17, 'forge', 'java.lang.NullPointerException: Cannot invoke "x" because "y" is null']);
  assert.deepEqual(who(text, file('fly', ['flywheel'], { name: 'flywheel-forge-1.20.1-0.6.9.jar' }), file('cre', ['create'], { name: 'create-1.20.1-0.5.1.f.jar' }), file('jei', ['jei'])), ['cre false', 'fly false']);
});

test('the cause behind the error counts more than the error itself', () => {
  const text = report(`java.lang.RuntimeException: outer\n${T}at org.outer.mod.A.b(A.java:1) ~[?:?]\nCaused by: java.lang.IllegalStateException: inner\n${T}at dev.inner.C.d(C.java:2) ~[?:?]\n${T}... 9 more`);
  assert.equal(Crash.read(text).cause, 'java.lang.IllegalStateException: inner');
  assert.deepEqual(who(text, file('out', ['outer'], { packages: ['org/outer/mod'] }), file('in', ['inner'], { packages: ['dev/inner'] })), ['in false', 'out false']);
});

test('Fabric: classes are matched to the mods they are in, also inside other jars', () => {
  const text = report(`java.lang.NoSuchMethodError: 'void net.minecraft.class_1.method_2()'\n${T}at knot//me.jellysquid.mods.sodium.client.X.y(X.java:3)\n${T}at knot//net.minecraft.class_310.method_1(class_310.java:9)\n${T}at knot//net.fabricmc.loader.impl.launch.knot.KnotClient.main(KnotClient.java:23)`);
  assert.deepEqual(who(text, file('pack', ['big'], { inside: [file('x', ['sodium'], { packages: ['me/jellysquid/mods/sodium'] }).about] }), file('loader', ['fabric-loader'], { packages: ['net/fabricmc/loader'] })), ['pack false']);
});

test('mixins: the mod named in the message, in a method name, or by its config file', () => {
  const a = report(`org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: An unexpected critical error was encountered\n${T}at x.y.Z.a(Z.java:1)\nCaused by: org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [sodium.mixins.json:features.World from mod sodium] from phase [DEFAULT] in config [sodium.mixins.json] FAILED during APPLY`);
  assert.deepEqual(who(a, file('s', ['sodium']), file('i', ['iris'])), ['s true']);
  const b = report(`java.lang.NullPointerException: x\n${T}at net.minecraft.class_1937.handler$zza000$fabric-item-api-v1$onTick(class_1937.java:500)\n${T}at net.minecraft.class_1937.redirect$bbm000$lithium$fast(class_1937.java:510)`);
  assert.deepEqual(who(b, file('l', ['lithium']), file('f', ['fabric-api'], { inside: [file('x', ['fabric-item-api-v1']).about] })), ['f false', 'l false']);
  const c = '[Render thread/ERROR]: Mixin apply failed create.mixins.json:ContraptionMixin -> net.minecraft.world.level.Level: org.spongepowered.asm.mixin.injection.throwables.InvalidInjectionException Critical injection failure';
  assert.deepEqual(who(c, file('c', ['create'], { mixins: ['create.mixins.json'] }), file('d', ['d'])), ['c true']);
});

test('what the report itself says about mods', () => {
  const forge = report('net.minecraftforge.fml.ModLoadingException: Create (create) encountered an error during the common_setup event phase', `-- MOD create --\nDetails:\n${T}Mod File: /C:/Users/x/mods/create-1.20.1-0.5.1.f.jar\n${T}Failure message: Create (create) has failed to load correctly\n${T}${T}§7java.lang.NoClassDefFoundError: com/jozufozu/flywheel/api/Thing\n${T}Mod Version: 0.5.1.f\n`);
  assert.deepEqual(who(forge, file('c', ['create'], { name: 'create-1.20.1-0.5.1.f.jar' })), ['c true']);
  const entry = 'java.lang.RuntimeException: Could not execute entrypoint stage \'main\' due to errors, provided by \'badmod\' at \'com.bad.Main\'!';
  assert.deepEqual(who(entry, file('b', ['badmod'])), ['b true']);
  const suspected = report('java.lang.RuntimeException: x', `Suspected Mods:\n${T}Distant Horizons (distanthorizons), Version: 2.0\n${T}${T}at TRANSFORMER/distanthorizons@2.0/com.seibel.X.y(X.java:1)\n`);
  assert.deepEqual(who(suspected, file('d', ['distanthorizons']), file('e', ['e'])), ['d false']);
});

test('a class nobody has: the library it belongs to is missing', () => {
  const r = Crash.read(report(`java.lang.NoClassDefFoundError: com/jozufozu/flywheel/api/Thing\n${T}at com.simibubi.create.Create.<init>(Create.java:9) ~[?:?]\nCaused by: java.lang.ClassNotFoundException: com.jozufozu.flywheel.api.Thing\n${T}... 4 more`));
  assert.deepEqual(r.absent, ['com/jozufozu/flywheel/api/Thing']);
  assert.equal(Crash.read(report('java.lang.NoClassDefFoundError: Could not initialize class net.minecraft.world.item.Items')).absent.length, 0, 'that one is there, it only failed');
});

test('too little memory, and Java too old', () => {
  const m = Crash.read(report(`java.lang.OutOfMemoryError: Java heap space\n${T}at com.x.Y.z(Y.java:1)`));
  assert.deepEqual([m.memory, m.java, m.needsJava], [true, 17, 0]);
  const j = Crash.read('Exception in thread "main" java.lang.UnsupportedClassVersionError: com/x/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0');
  assert.deepEqual([j.kind, j.needsJava, j.java], ['log', 21, 17]);
});

test('a crash in the game itself accuses nobody', () => {
  const text = report(`java.lang.IllegalStateException: Exception reading\n${T}at net.minecraft.client.Minecraft.run(Minecraft.java:700) ~[client.jar:?]\n${T}at com.mojang.blaze3d.systems.RenderSystem.x(RenderSystem.java:1) ~[client.jar:?]\n${T}at org.lwjgl.glfw.GLFW.y(GLFW.java:1) ~[lwjgl.jar:?]\n${T}at com.google.common.A.b(A.java:1)`);
  assert.deepEqual([Crash.read(text).kind, who(text, file('a', ['a'], { packages: ['a/b'] }))], ['report', []]);
});

test('old Forge: the table of mods knows the file', () => {
  const text = report(`java.lang.NullPointerException: x\n${T}at thaumcraft.common.A.b(A.java:1) ~[A.class:?]`, '', 'Description: Ticking player').replace('Minecraft Version: 1.20.1', 'Minecraft Version: 1.12.2') + `${T}FML: MCP 9.42 Powered by Forge 14.23.5.2860 20 mods loaded, 20 mods active\n${T}States: 'U' = Unloaded\n${T}| State  | ID         | Version  | Source                   | Signature |\n${T}|:------ |:---------- |:-------- |:------------------------ |:--------- |\n${T}| LCHIJA | thaumcraft | 6.1.BETA26 | Thaumcraft-1.12.2-6.1.BETA26.jar | None |\n`;
  const r = Crash.read(text);
  assert.deepEqual([r.loader, r.game, r.mods], ['forge', '1.12.2', [{ id: 'thaumcraft', version: '6.1.BETA26', file: 'Thaumcraft-1.12.2-6.1.BETA26.jar' }]]);
  assert.deepEqual(who(text, file('t', ['Thaumcraft'], { packages: ['thaumcraft'] })), ['t false']);
});

test('text that is no crash', () => {
  for (const t of ['', 'hello', '[12:00] [main/INFO]: Loading Minecraft 1.21.1 with Fabric Loader 0.16.10\n[12:01] [main/INFO]: Done']) assert.equal(Crash.read(t).kind, null);
});

test('a log of many megabytes is read quickly', () => {
  const line = `[12:00:00] [Render thread/INFO]: ${'x'.repeat(100)}\n`, big = line.repeat(200000) + report(`java.lang.RuntimeException: end\n${T}at dev.inner.C.d(C.java:2)`), t = Date.now();
  assert.deepEqual(who(big, file('in', ['inner'], { packages: ['dev/inner'] })), ['in false']);
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});

// ---------------------------------------------------------------- the loaders' own sentences, as their sources write them
test('Forge and NeoForge in a crash report: requires, only supports, incompatible, twice', () => {
  const say = (m) => Crash.read(report('net.minecraftforge.fml.LoadingFailedException: Loading errors encountered: [', `-- MOD x --\nDetails:\n${T}Failure message: ${m}\n${T}Mod Version: 1\n`));
  const a = say(`Mod §ebiomesoplenty§r requires §6terrablender§r §o3.0.1.7 or above§r\n§7Currently, §6terrablender§r§7 is §onot installed`);
  assert.deepEqual([a.kind, a.missing, a.suspects.some((s) => s.id === 'biomesoplenty' && s.sure)], ['incompatible', [{ id: 'terrablender', by: 'biomesoplenty', spec: '3.0.1.7 or above' }], true]);
  const b = say(`Mod §ecreate§r requires §6forge§r §o47.1.3 or above§r\n§7Currently, §6forge§r§7 is §o47.1.0`);
  assert.deepEqual([b.missing, b.suspects.some((s) => s.id === 'create' && s.sure)], [[], true], 'there, in the wrong version');
  const c = say(`Mod §eoculus§r only supports §3embeddium§r §o0.3 or above§r\n§7Currently, §3embeddium§r§7 is §o0.2`);
  assert.deepEqual([c.kind, c.missing, c.suspects.some((s) => s.id === 'oculus' && s.sure)], ['incompatible', [], true]);
  const d = say(`Mod §erubidium§r is §cincompatible§r with §3embeddium§r §oany§r\n§7Currently, §3embeddium§r§7 is §o0.3§r`);
  assert.deepEqual(d.suspects.filter((s) => s.sure).map((s) => s.id).slice(0, 2), ['rubidium', 'embeddium']);
  assert.deepEqual(who(`x\n${T}Failure message: Mod §ejei§r is present in multiple files: jei-1.jar, jei-2.jar`, file('1', ['jei'], { name: 'jei-1.jar' }), file('2', ['jei'], { name: 'jei-2.jar' })), ['1 true', '2 true']);
  assert.ok(!JSON.stringify(d).includes('§'));
});

test('NeoForge writes incompatible mods into the log', () => {
  const r = Crash.read(`[12:00:00] [main/ERROR] [ne.ne.fm.lo.ModSorter/LOADING]: Incompatibilities between mods:\n${T}Mod 'sodium' is incompatible with 'embeddium', versions: '[0,)'; Version found: '1.0.11'\n${T}Mod 'jade' discourages 'wthit', versions: '[0,)'; Version found: '1'`);
  assert.deepEqual([r.kind, r.loader, r.suspects.map((s) => [s.id, s.sure])], ['incompatible', 'neoforge', [['sodium', true], ['embeddium', true]]]);
});

test('files the loader cannot use', () => {
  for (const s of ['is a Fabric mod and cannot be loaded', 'is for an older version of Forge and cannot be loaded', 'is not a valid mod file', 'is not a jar file', 'is an incompatible version of OptiFine', 'is for Minecraft Forge or an older version of NeoForge, and cannot be loaded', "has an unrecognized FML mod-type: 'X'"]) {
    const r = Crash.read(`-- System Details --\n${T}Failure message: File C:\\Users\\x\\mods\\my mod-1.jar ${s}`);
    assert.deepEqual([r.kind, r.suspects.map((x) => [x.file, x.sure])], ['incompatible', [['my mod-1.jar', true]]], s);
  }
});

test('mods that fail while they load, in every wording', () => {
  for (const s of ['has failed to load correctly', 'has class loading errors', 'encountered an error during the common_setup event phase', 'encountered an error while dispatching the net.neoforged.fml.event.X event', 'encountered an error processing deferred work', 'is missing a feature it requires to run'])
    assert.deepEqual(who(`${T}Failure message: Some Mod (Two) (some_mod) ${s}\n${T}${T}java.lang.RuntimeException: x`, file('s', ['some_mod']), file('t', ['two'])), ['s true'], s);
});

test('Quilt names mods and files, not ids', () => {
  const text = `---- Quilt Loader: Crash Report ----\nDate/Time: 2025/03/01 12:00:00.0000 [UTC]\nQuilt Loader Version: 0.29.2\n\n-- Error 1 --\n\nSodium Extra requires version [0.5.0, ∞) of sodium, which is missing!\n\nSodium Extra is loaded from <mods>/sodium-extra-0.5.4.jar\n\n-- Error 2 --\n\nIris requires version [0.6.0, ∞) of indium, but only wrong versions are present:\n\n- version 0.1 from <mods>/indium-0.1.jar\n\nIris is loaded from <mods>/iris-1.7.jar\n\n-- Error 3 --\n\nLithium breaks all versions of phosphor, which is present!\n\n- <mods>/lithium-0.11.jar\n\n---- end of report ----`;
  const r = Crash.read(text);
  assert.deepEqual([r.kind, r.loader, r.missing], ['incompatible', 'quilt', [{ id: 'sodium', by: 'Sodium Extra', spec: 'version [0.5.0, ∞)' }]]);
  assert.deepEqual(who(text, ...['sodium-extra-0.5.4', 'indium-0.1', 'iris-1.7', 'lithium-0.11'].map((n) => file(n, [n.split('-')[0] + 'x'], { name: n + '.jar' }))), ['sodium-extra-0.5.4 true', 'iris-1.7 true', 'lithium-0.11 true']);
  assert.deepEqual(r.suspects.map((s) => s.line.split(' ')[0]), ['Sodium', 'Iris', 'Lithium']);
  assert.deepEqual(who('---- Quilt Loader: Crash Report ----\n\nDuplicate mandatory mod ids [a]\n- <mods>/a-1.jar\n- <mods>/a-2.jar!/META-INF/jars/in.jar\n', file('1', ['a'], { name: 'a-1.jar' }), file('2', ['a'], { name: 'a-2.jar' })), ['1 true', '2 true']);
  assert.match(Crash.read('Quilt Loader\nDuplicate mandatory mod ids [a]\n- <mods>/a-1.jar').suspects[0].why, /twice/);
});

test('Fabric: what is only recommended is no error', () => {
  const r = Crash.read(`net.fabricmc.loader.impl.FormattedException: x\n${T} - Mod 'A' (a) 1 recommends any version of b, which is missing!\n${T} - Mod 'C' (c) 1 is incompatible with any version of mod 'D' (d), yet a conflicting version is present: 1!`);
  assert.deepEqual([r.suspects.map((s) => s.id), r.missing], [['c'], []]);
});

test('Forge 1.13 to 1.16: the mod is named behind each line', () => {
  assert.deepEqual(who(report(`java.lang.NullPointerException: x\n${T}at com.simibubi.create.X.y(X.java:1) ~[create:mc1.16.5_v0.3.2] {re:classloading}\n${T}at net.minecraft.world.World.z(World.java:1) ~[?:?] {re:mixin}`), file('c', ['create'])), ['c false']);
});

test('old Java, Windows line ends, and a mixin of nobody', () => {
  assert.equal(Crash.read(report('java.lang.RuntimeException: x').replace('Java Version: 17.0.8', 'Java Version: 1.8.0_51')).java, 8);
  const r = Crash.read(report(`java.lang.IllegalStateException: end\n${T}at dev.inner.C.d(C.java:2)`).replace(/\n/g, '\r\n'));
  assert.deepEqual([r.cause, r.suspects.map((s) => s.class)], ['java.lang.IllegalStateException: end', ['dev/inner/C']]);
  assert.deepEqual(Crash.read('org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [x.json:Y from mod (unknown)] in config [x.json] FAILED during APPLY').suspects.map((s) => s.id || s.config), ['x.json']);
});

test('the error of a report is its first one, that of a log its last one with a trace', () => {
  const later = `-- Mod List --\n${T}java.lang.IllegalAccessError: other\n${T}${T}at dev.other.A.b(A.java:1)\n`;
  assert.equal(Crash.read(report(`java.lang.RuntimeException: first\n${T}at dev.inner.C.d(C.java:2)`, later)).cause, 'java.lang.RuntimeException: first');
  assert.equal(Crash.read(`[1] [x/ERROR]: java.lang.RuntimeException: early\n${T}at dev.a.B.c(B.java:1)\nok\njava.lang.IllegalStateException: late\n${T}at dev.b.C.d(C.java:1)\njava.lang.Exception: without a trace\nbye`).cause, 'java.lang.IllegalStateException: late');
});

test('classes of the game that are missing say nothing about a library', () => {
  assert.deepEqual(Crash.read(report(`java.lang.NoClassDefFoundError: net/minecraft/class_5321\n${T}at dev.inner.C.d(C.java:2)\nCaused by: java.lang.ClassNotFoundException: dev.lib.Thing\n${T}... 1 more`)).absent, ['dev/lib/Thing']);
});

test('a package is matched as a whole, the longest first', () => {
  const text = report(`java.lang.RuntimeException: x\n${T}at dev.inner.deep.C.d(C.java:2)`);
  assert.deepEqual(who(text, file('no', ['no'], { packages: ['dev/in'] }), file('short', ['s'], { packages: ['dev/inner'] }), file('long', ['l'], { packages: ['dev/inner/deep'] })), ['long false']);
  assert.deepEqual(who(text, file('no', ['no'], { packages: ['dev/in'] })), []);
});

test('one that the loader names comes before one that only stands in the trace, and stays sure', () => {
  const text = report(`java.lang.RuntimeException: Could not execute entrypoint stage 'main' due to errors, provided by 'late' at 'x.Y'!\n${T}at dev.early.A.b(A.java:1)\n${T}at dev.late.A.b(A.java:1)`);
  assert.deepEqual(who(text, file('early', ['early'], { packages: ['dev/early'] }), file('late', ['late'], { packages: ['dev/late'] })), ['late true', 'early false']);
  const r = { suspects: [{ class: 'dev/late/A', why: 'a', line: '1', sure: false }, { id: 'late', why: 'b', line: '2', sure: true }] };
  assert.deepEqual(Crash.match(r, [file('late', ['late'], { packages: ['dev/late'] })]), [{ key: 'late', why: 'b', line: '2', sure: true }]);
  assert.deepEqual(Crash.match(r, [file('x', ['x'], { packages: ['dev/late'] }), file('late', ['late'])]).map((s) => s.key), ['late', 'x']);
});

test('of an endless log only the start and the end are looked at', () => {
  const junk = 'x'.repeat(1000) + '\n', text = `[main/INFO]: Loading Minecraft 1.21.1 with Fabric Loader 0.16.10\n${junk.repeat(3000)}java.lang.RuntimeException: Could not execute entrypoint stage 'main' due to errors, provided by 'middle' at 'x.Y'!\n${junk.repeat(5000)}java.lang.RuntimeException: Could not execute entrypoint stage 'main' due to errors, provided by 'end' at 'x.Y'!`;
  const r = Crash.read(text);
  assert.deepEqual([r.game, r.suspects.map((s) => s.id)], ['1.21.1', ['end']]);
});

test('lines made to take for ever do not', () => {
  const t = Date.now();
  Crash.read(`java.lang.RuntimeException: x\n\tat ${'/'.repeat(5000)}x\n\tat ${'a/'.repeat(5000)}x`);
  Crash.read(`Quilt Loader\n${'A requires version 1 '.repeat(60000)}\nMod 'x' (${'('.repeat(20000)}`);
  assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`);
});
