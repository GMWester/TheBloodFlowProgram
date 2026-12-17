// Blood Media Multi Files in BloodReEncoder: repaired when they were never finished or have
// damaged parts, converted to other formats (FFmpeg reads the Matroska stream they hold), and
// made (lossless FFV1 and FLAC by default), checked frame for frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, save, playErrors, frameHashes, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/bfdoc.js', 'lib/ebml.js', 'lib/bmmf.js', 'js/engine.js', 'js/formats.js', 'js/media.js', 'js/repair-mp4.js', 'js/repair-pictures.js', 'js/repair-sound.js', 'js/repair.js');
const { Repair, Engine, BMMF, Media } = globalThis;
const engine = {
  run: async (args, files, opts) => {
    const mem = {};
    for (const [k, v] of Object.entries(files || {})) mem[k] = v instanceof Uint8Array ? v : v.blob ? new Uint8Array(await v.blob.arrayBuffer()) : v;
    const o = Object.assign({}, opts || {});
    if (o.onProgress) o.onProgressRaw = (p) => { const t = +p.out_time_us || +p.out_time_ms || 0; o.onProgress(o.duration > 0 ? Math.max(0, Math.min(1, t / 1e6 / o.duration)) : -1, p); };
    return moduleFFmpeg(args, mem, o);
  },
  parseInfo: Engine.parseInfo, lastError: Engine.lastError, probe: Engine.probe, frame: Engine.frame
};
globalThis.Engine.run = engine.run; // js/media.js runs FFmpeg through the Engine
const rd = (b) => ({ size: b.length, read: (x, y) => Promise.resolve(b.subarray(x, y)), readSync: (x, y) => b.subarray(x, y) });
const fileOf = (bytes, name) => ({ name, size: bytes.length, read: (a, b) => Promise.resolve(bytes.subarray(a, b)), slice: (a, b) => new Blob([bytes.subarray(a, b)]), input: bytes });
const mkv = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10', '-c:a', 'flac']);
const bmmfP = BMMF.fromMatroska(rd(mkv), { clusterSeconds: 0.4 });

test('a .bmmf that was never finished is written again with its index and end', async () => {
  const bm = await bmmfP, cut = bm.slice(0, Math.floor(bm.length * 0.7));
  const look = await Repair.look(fileOf(cut, 'rec.bmmf'), { engine });
  assert.equal(look.verdict, 'damaged', JSON.stringify(look));
  const r = await Repair.run(fileOf(cut, 'rec.bmmf'), { engine, deep: true, reencode: true });
  assert.equal(r.status, 'repaired', JSON.stringify(r));
  assert.equal(r.ext, 'bmmf');
  assert.ok(r.fixed.some((t) => /never finished/.test(t)), r.fixed.join('; '));
  const out = new Uint8Array(await r.blob.arrayBuffer()), f = await BMMF.read(rd(out));
  assert.equal(f.complete, true);
  assert.deepEqual((await BMMF.verify(rd(out))).damaged, []);
  const v = await BMMF.matroskaView(rd(out));
  assert.equal(playErrors(v.readSync(0, v.size), 'mkv'), '');
});
test('a damaged part is left out, a sound .bmmf is fine as it is', async () => {
  const bm = await bmmfP, f0 = await BMMF.read(rd(bm)), dam = bm.slice();
  dam[f0.clusters[2].at + 50] ^= 0x55;
  const r = await Repair.run(fileOf(dam, 'x.bmmf'), { engine });
  assert.equal(r.status, 'repaired');
  assert.ok(r.lost.some((t) => /1 damaged part/.test(t)), r.lost.join('; '));
  const fine = await Repair.run(fileOf(bm, 'ok.bmmf'), { engine });
  assert.equal(fine.status, 'fine', JSON.stringify(fine));
  assert.equal((await Repair.look(fileOf(bm, 'ok.bmmf'), { engine })).verdict, 'ok');
});
test('a .bmmf converts like any video (FFmpeg reads its Matroska stream)', async () => {
  const bm = await bmmfP, v = await BMMF.matroskaView(rd(bm)), view = v.readSync(0, v.size);
  const item = { name: 'clip.bmmf', input: view, kind: 'video', bmmf: true, info: Engine.parseInfo((await engine.run(['-hide_banner', '-i', 'input.mkv'], { 'input.mkv': view })).log) };
  assert.equal(globalThis.Formats ? globalThis.Formats.ffName(item) : 'input.mkv', 'input.mkv');
  const res = await Media.convert(item, 'mp4', { quality: 80, lossless: false, fo: {}, mo: {} });
  assert.equal(playErrors(res.bytes, 'mp4'), '');
});
test('a lossless .bmmf is made from a video, frame for frame the same', async () => {
  const src = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']);
  const info = Engine.parseInfo((await engine.run(['-hide_banner', '-i', 'input.mkv'], { 'input.mkv': src })).log);
  const item = { name: 'clip.mkv', input: src, kind: 'video', info };
  const res = await Media.convert(item, 'bmmf', { quality: 80, lossless: true, fo: {}, mo: {} });
  assert.ok(BMMF.sniff(res.bytes), 'a .bmmf');
  const f = await BMMF.read(rd(res.bytes));
  // FFmpeg 5.1 keeps FFV1 in Matroska's Video for Windows form; later ones name it V_FFV1
  assert.match(f.tracks[0].codecId, /^(V_FFV1|V_MS\/VFW\/FOURCC)$/);
  assert.equal(f.tracks[1].codecId, 'A_FLAC');
  // every frame the same, compared in one pixel format (the module's own check, as after a conversion)
  const chk = await Media.check(res, item, 'bmmf', { lossless: true, fo: {}, mo: {} });
  assert.match(chk.text, /identical/, chk.text);
  // and what the .bmmf holds decodes to exactly what the module's check read
  const v = await BMMF.matroskaView(rd(res.bytes));
  assert.deepEqual(frameHashes(v.readSync(0, v.size), 'mkv'), frameHashes(res.mkv, 'mkv'));
});
