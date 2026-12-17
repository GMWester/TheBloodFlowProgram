// Recordings as .bmmf (js/bmmfrec.js): MP4, MOV and WebM files turned into .bmmf keep every coded
// packet; the copies made for playing hold the same packets; voices are lossless FLAC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
for (const f of ['lib/fflate.js', 'lib/ebml.js', 'lib/bmmf.js', 'lib/mp4-muxer.js', 'lib/webm-muxer.js', 'js/flac.js', 'js/bmmfrec.js']) vm.runInThisContext(readFileSync(join(ROOT, f), 'utf8'), { filename: f });
const { BMRec, BMMF, FLAC } = globalThis;
const TMP = mkdtempSync(join(tmpdir(), 'bm-bmmf-'));
process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const tmp = (ext) => join(TMP, 'f' + (++n) + '.' + ext);
function make(ext, args) { const f = tmp(ext); const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args, f]); assert.equal(r.status, 0, r.stderr.toString()); return new Uint8Array(readFileSync(f)); }
function save(bytes, ext) { const f = tmp(ext); writeFileSync(f, bytes); return f; }
/** size and hash of every packet of a stream, read without decoding */
function packets(bytes, ext, spec) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', save(bytes, ext), '-map', '0:' + spec, '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.stderr.trim(), '', 'ffmpeg reads it without complaint');
  return r.stdout.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').slice(4, 6).map((x) => x.trim()).join(','));
}
function decodesClean(bytes, ext) { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', save(bytes, ext), '-f', 'null', '-'], { encoding: 'utf8' }); return r.stderr.trim(); }
function view(bm) { return BMMF.matroskaView({ size: bm.length, read: (a, b) => Promise.resolve(bm.subarray(a, b)), readSync: (a, b) => bm.subarray(a, b) }).then((v) => v.readSync(0, v.size)); }

const sources = {
  'mp4 (x264 with B-frames, AAC)': ['mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']],
  'mov (QuickTime, H.264, AAC)': ['mov', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']],
  'webm (VP8, Opus)': ['webm', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '500k', '-c:a', 'libopus']],
  'mp4 (H.264, Opus)': ['mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=550:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'libopus']]
};
for (const [name, [ext, args]] of Object.entries(sources)) {
  test(name + ' -> .bmmf keeps every packet, and its copy for playing has them too', async () => {
    const src = make(ext, args);
    const bm = await BMRec.toBmmf(src, { title: 'Screen' });
    assert.ok(BMMF.sniff(bm), 'a .bmmf');
    const mkv = await view(bm);
    for (const s of ['v:0', 'a:0']) assert.deepEqual(packets(mkv, 'mkv', s), packets(src, ext, s), s + ' in the .bmmf');
    const info = await BMRec.info(bm);
    assert.ok(info.duration > 2.5 && info.width === 320 && info.hasAudio, JSON.stringify(info));
    const play = await BMRec.playable(bm);
    const pb = new Uint8Array(await play.blob.arrayBuffer());
    const pext = play.mime === 'video/webm' ? 'webm' : 'mp4';
    assert.equal(decodesClean(pb, pext), '', 'the copy for playing decodes without errors');
    for (const s of ['v:0', 'a:0']) assert.deepEqual(packets(pb, pext, s), packets(src, ext, s), s + ' in the copy for playing');
  });
}

test('a voice as FLAC in a .bmmf: lossless, and played from a .flac copy', async () => {
  const rate = 48000, len = rate * 2, voice = new Float32Array(len);
  for (let i = 0; i < len; i++) voice[i] = 0.3 * Math.sin(2 * Math.PI * 200 * i / rate) * Math.sin(Math.PI * i / len);
  const enc = FLAC.encoder({ rate, channels: 2, bits: 24 }), frames = [];
  for (let at = 0; at < len; at += 4800) frames.push(...enc.push([voice.subarray(at, at + 4800), voice.subarray(at, at + 4800)]));
  frames.push(...enc.flush());
  // as BMRec.FlacRecorder.finish does
  let at = 0;
  const pk = frames.map((f, k) => { const n2 = k < frames.length - 1 ? 4096 : enc.samples - at; const p = { track: 0, time: Math.round(at / rate * 1000), duration: Math.max(1, Math.round(n2 / rate * 1000)), key: true, data: f }; at += n2; return p; });
  const bm = BMRec.write([{ number: 1, uid: 7, type: 'audio', codecId: 'A_FLAC', codecPrivate: enc.header(), flags: {}, audio: { rate, channels: 2, bitDepth: 24 } }], pk, { duration: len / rate });
  const info = await BMRec.info(bm);
  assert.equal(info.kind, 'sound');
  const play = await BMRec.playable(bm);
  assert.equal(play.mime, 'audio/flac');
  const f = save(new Uint8Array(await play.blob.arrayBuffer()), 'flac');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-f', 's32le', '-'], { maxBuffer: 1 << 28 });
  assert.equal(r.stderr.toString().trim(), '');
  const got = new Int32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 4);
  assert.equal(got.length, len * 2);
  for (let i = 0; i < len; i += 997) assert.equal(got[i * 2] / 256, Math.max(-8388608, Math.min(8388607, Math.round(voice[i] * 8388608))));
  // the .bmmf's own Matroska view decodes too
  assert.equal(decodesClean(await view(bm), 'mka'), '');
});

test('the collector turns WebCodecs-like chunks into a .bmmf', async () => {
  const src = make('mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac']);
  const tr = BMRec._mp4Tracks(src), v = tr.find((t) => t.type === 'video'), a = tr.find((t) => t.type === 'audio');
  const c = BMRec.collector({ video: { codec: 'avc', width: 160, height: 120 }, audio: { codec: 'aac', rate: 44100, channels: 1 } });
  const chunk = (s, t, us, dur, type) => ({ byteLength: s.size, copyTo: (d) => d.set(src.subarray(s.offset, s.offset + s.size)), timestamp: us, duration: dur, type });
  const all = [];
  v.samples.forEach((s, i) => all.push([0, chunk(s, v, Math.round(s.pts / v.timescale * 1e6), Math.round(s.dur / v.timescale * 1e6), s.key ? 'key' : 'delta'), i === 0 ? { decoderConfig: { description: v.codecPrivate } } : undefined]));
  a.samples.forEach((s, i) => all.push([1, chunk(s, a, Math.round(s.pts / a.timescale * 1e6), Math.round(s.dur / a.timescale * 1e6), 'key'), i === 0 ? { decoderConfig: { description: a.codecPrivate } } : undefined]));
  all.sort((x, y) => x[1].timestamp - y[1].timestamp).forEach(([k, ch, m]) => (k ? c.addAudioChunk(ch, m) : c.addVideoChunk(ch, m)));
  const bm = c.finalize();
  const mkv = await view(bm);
  assert.deepEqual(packets(mkv, 'mkv', 'v:0'), packets(src, 'mp4', 'v:0'));
  assert.deepEqual(packets(mkv, 'mkv', 'a:0'), packets(src, 'mp4', 'a:0'));
  assert.equal(decodesClean(mkv, 'mkv'), '');
});
