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
