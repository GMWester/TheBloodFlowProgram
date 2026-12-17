// The whole repair (js/repair.js) with the module's own FFmpeg: containers rebuilt without
// re-encoding, damage inside the pictures and sound found by decoding everything, damaged
// streams re-encoded, wrong names put right, and every result checked by a strict player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { load, make, save, playErrors, frameHashes, probe, concat, bytesOf, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/bfdoc.js', 'js/engine.js', 'js/repair-mp4.js', 'js/repair-pictures.js', 'js/repair-sound.js', 'js/repair.js');
const { Repair, Engine } = globalThis;

/** The module's FFmpeg behind the Engine interface (Blobs read into memory here). */
const engine = {
  run: async (args, files, opts) => {
    const mem = {};
    for (const [k, v] of Object.entries(files || {})) mem[k] = v instanceof Uint8Array ? v : v.blob ? new Uint8Array(await v.blob.arrayBuffer()) : v;
    const o = Object.assign({}, opts || {});
    // like js/engine.js: progress as a fraction of the duration, with FFmpeg's own block
    if (o.onProgress) o.onProgressRaw = (p) => { const t = +p.out_time_us || +p.out_time_ms || 0; o.onProgress(o.duration > 0 ? Math.max(0, Math.min(1, t / 1e6 / o.duration)) : -1, p); };
    return moduleFFmpeg(args, mem, o);
  },
  parseInfo: Engine.parseInfo,
  lastError: Engine.lastError,
};
function fileOf(bytes, name) {
  const blob = new Blob([bytes]);
  return { name, size: bytes.length, read: (a, b) => Promise.resolve(bytes.subarray(a, b)), slice: (a, b) => blob.slice(a, b), input: bytes };
}
async function run(bytes, name, opts = {}) {
  const r = await Repair.run(fileOf(bytes, name), { engine, deep: true, reencode: true, ...opts });
  if (r.blob) r.bytes = new Uint8Array(await r.blob.arrayBuffer());
  return r;
}
/** How long the sound really is when decoded (44.1 kHz mono 16-bit). */
function decodedSeconds(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', f, '-ac', '1', '-ar', '44100', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  return r.stdout.length / 2 / 44100;
}
function repaired(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed, check: r.check })); return r; }

const AV = ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3'];

test('a cut-off MKV is rebuilt without re-encoding', async () => {
  const mkv = make('mkv', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'flac']);
  const good = frameHashes(mkv, 'mkv');
  const cut = mkv.slice(0, Math.floor(mkv.length * 0.6));
  assert.notEqual(playErrors(cut, 'mkv'), '');
  const r = repaired(await run(cut, 'clip.mkv'));
  assert.equal(playErrors(r.bytes, 'mkv'), '');
  const frames = frameHashes(r.bytes, 'mkv');
  assert.ok(frames.length > good.length * 0.3 && frames.length < good.length);
  assert.deepEqual(frames, good.slice(0, frames.length), 'the pictures that survived are the same ones');
  assert.match(r.name, /^clip \(repaired\)\.mkv$/);
});

test('a WebM without length or index (as browsers record them) gets both', async () => {
  const live = make('webm', [...AV, '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '300k', '-c:a', 'libopus', '-live', '1']);
  assert.ok(!(+probe(live, 'webm').format.duration > 0), 'no length before');
  const r = repaired(await run(live, 'recording.webm'));
  assert.ok(Math.abs(+probe(r.bytes, 'webm').format.duration - 3) < 0.3, 'a length after');
  assert.equal(playErrors(r.bytes, 'webm'), '');
  assert.deepEqual(frameHashes(r.bytes, 'webm'), frameHashes(live, 'webm'));
});

test('an AVI without its index gets one', async () => {
  const avi = make('avi', [...AV, '-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'pcm_s16le']);
  const i = Buffer.from(avi).indexOf('idx1');
  assert.ok(i > 0);
  const b = avi.slice(0, i);
  const r = repaired(await run(b, 'old.avi'));
  assert.ok(Buffer.from(r.bytes).indexOf('idx1') > 0, 'has an index');
  assert.equal(playErrors(r.bytes, 'avi'), '');
  assert.deepEqual(frameHashes(r.bytes, 'avi'), frameHashes(avi, 'avi'));
});

test('junk between the frames of an MP3 is left out', async () => {
  const mp3 = make('mp3', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'libmp3lame', '-b:a', '128k']);
  const at = Math.floor(mp3.length / 2);
  const b = concat(mp3.subarray(0, at), new Uint8Array(3000).map((_, k) => (k * 89 + 7) & 255), mp3.subarray(at));
  assert.notEqual(playErrors(b, 'mp3'), '');
  const r = repaired(await run(b, 'song.mp3'));
  assert.equal(playErrors(r.bytes, 'mp3'), '');
});

test('damaged frames inside a FLAC file are re-encoded losslessly', async () => {
  const flac = make('flac', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3:sample_rate=44100', '-c:a', 'flac']);
  const b = new Uint8Array(flac);
  for (let k = 0; k < 400; k++) b[Math.floor(b.length / 2) + k] ^= 0x5a;
  // players skip the damaged frames without a word: the sound just gets shorter
  assert.ok(decodedSeconds(b, 'flac') < 2.9, 'skips: ' + decodedSeconds(b, 'flac'));
  const r = repaired(await run(b, 'music.flac'));
  assert.equal(playErrors(r.bytes, 'flac'), '');
  assert.ok(Math.abs(decodedSeconds(r.bytes, 'flac') - 3) < 0.05, 'the gap is filled with silence, so the timing stays: ' + decodedSeconds(r.bytes, 'flac'));
  assert.ok(r.fixed.some((t) => /re-encoded|patched/i.test(t)), r.fixed.join('; '));
});

test('damaged pictures inside an MP4 are re-encoded with the gaps patched', async () => {
  const mp4 = make('mp4', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac']);
  const b = new Uint8Array(mp4), mdat = Buffer.from(mp4).indexOf('mdat');
  for (let k = 0; k < 300; k++) b[mdat + 120000 + k] ^= 0x3c;
  assert.notEqual(playErrors(b, 'mp4'), '');
  const r = repaired(await run(b, 'clip.mp4'));
  assert.equal(playErrors(r.bytes, 'mp4'), '');
  assert.equal(frameHashes(r.bytes, 'mp4').length, frameHashes(mp4, 'mp4').length, 'every frame is still there');
});

test('a cut-off fragmented MP4 is rebuilt', async () => {
  const frag = make('mp4', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-movflags', '+frag_keyframe+empty_moov']);
  const cut = frag.slice(0, Math.floor(frag.length * 0.7));
  assert.notEqual(playErrors(cut, 'mp4'), '');
  const r = repaired(await run(cut, 'stream.mp4'));
  assert.equal(playErrors(r.bytes, 'mp4'), '');
});

test('a WebM named .mp4 gets the right name', async () => {
  const webm = make('webm', [...AV, '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus']);
  const r = await run(webm, 'holiday.mp4');
  assert.equal(r.status, 'repaired');
  assert.equal(r.name, 'holiday (repaired).webm');
  assert.ok(r.fixed.some((t) => /named|name/.test(t)), r.fixed.join('; '));
});

test('a good video needs nothing, even when every frame is decoded', async () => {
  const mp4 = make('mp4', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']);
  const r = await run(mp4, 'fine.mp4');
  assert.equal(r.status, 'fine', JSON.stringify(r.fixed));
});

test('a cut-off picture goes through the same repair', async () => {
  const jpg = make('jpg', ['-f', 'lavfi', '-i', 'testsrc2=size=640x480', '-frames:v', '1', '-q:v', '3']);
  const r = repaired(await run(jpg.slice(0, Math.floor(jpg.length * 0.6)), 'photo.jpg'));
  assert.equal(playErrors(r.bytes, 'jpg'), '');
  assert.equal(r.name, 'photo (repaired).jpg');
});

test('a file of nothing but zeros cannot be repaired, and says why', async () => {
  const r = await run(new Uint8Array(100000), 'empty.mp4');
  assert.equal(r.status, 'failed');
  assert.match(r.error, /zeros|empty|nothing/i);
});

test('a quick look says what is wrong without repairing anything', async () => {
  const mp4 = make('mp4', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac']);
  const b = new Uint8Array(mp4), m = Buffer.from(b).indexOf('mdat') - 4;
  b[m] = 0; b[m + 1] = 0; b[m + 2] = 0; b[m + 3] = 0;
  const bad = await Repair.look(fileOf(b, 'clip.mp4'), { engine });
  assert.equal(bad.verdict, 'damaged');
  assert.ok(bad.problems.some((t) => /media data|moov/.test(t)), bad.problems.join('; '));
  const good = await Repair.look(fileOf(mp4, 'clip.mp4'), { engine });
  assert.equal(good.verdict, 'ok', good.problems.join('; '));
  const mkv = make('mkv', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'flac']);
  const cut = await Repair.look(fileOf(mkv.slice(0, mkv.length >> 1), 'clip.mkv'), { engine });
  assert.equal(cut.verdict, 'damaged');
  const named = await Repair.look(fileOf(mkv, 'clip.mp4'), { engine });
  assert.ok(named.problems.some((t) => /named/.test(t)), named.problems.join('; '));
});
