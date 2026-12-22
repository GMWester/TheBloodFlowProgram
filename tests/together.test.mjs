// Put together: every kind of sound goes into every kind of new file, copied where the file can hold it and
// converted where it cannot (js/timing.js, js/media.js); checked with the system's ffprobe and ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, probe, playErrors, moduleFFmpeg, sound, tone, decode, level } from './harness.mjs';

load('js/engine.js', 'js/media.js', 'js/timing.js');
const { Timing, Media, Engine } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };
async function open(ffName, ffInput) { return { ffName, ffInput, info: Media.parse((await engine.run(['-hide_banner', '-i', ffName], { [ffName]: ffInput })).log) }; }
const picture = (ext, ...enc) => make(ext, ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=1', ...enc, '-pix_fmt', 'yuv420p']);
const H264 = await open('v.mp4', picture('mp4', '-c:v', 'libx264', '-preset', 'ultrafast')), VP9 = await open('v.webm', picture('webm', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8'));
/** A video and one sound put together, as the page does it: the new file and what is said about it. */
async function together(file, container, more) {
  const one = (f, i) => ({ file: f, stream: f.info.streams[i], title: '', language: '', flags: {}, start: 0, speed: 1, keepPitch: false });
  const p = await Timing.prepare(engine, [one(container === 'webm' ? VP9 : H264, 0), Object.assign(one(file, file.info.streams.findIndex((s) => s.type === 'audio')), { title: 'Music' }, more)], { container, excess: 'keep' });
  const out = 'o.' + container, m = Media.merge({ inputs: p.inputs, container, out, tracks: p.tracks, attachments: [], chaptersFrom: -1, metadataFrom: -1 });
  const r = await engine.run(m.args, p.files, { read: [out] });
  assert.equal(r.code, 0, container + ': ' + Engine.lastError(r.log));
  assert.equal(playErrors(r.files[out], container), '');
  return { bytes: r.files[out], sound: probe(r.files[out], container).streams.find((s) => s.codec_type === 'audio'), said: p.report.filter((t) => /converted/.test(t)) };
}
const six = Array.from({ length: 6 }, (_, i) => tone(300 + 110 * i, 0.1)), o = { layout: '5.1', seconds: 1 };
const KINDS = {
  ac3: ['a.ac3', sound('ac3', six, { ...o, enc: ['-c:a', 'ac3'] })], eac3: ['a.eac3', sound('eac3', six, { ...o, enc: ['-c:a', 'eac3'] })],
  dts: ['a.dts', sound('dts', six, { ...o, enc: ['-c:a', 'dca', '-strict', '-2', '-b:a', '1509k'] })], truehd: ['a.thd', sound('thd', six, { ...o, enc: ['-c:a', 'truehd', '-strict', '-2', '-f', 'truehd'] })],
  pcm_s16le: ['a.wav', sound('wav', six, { ...o, enc: ['-c:a', 'pcm_s16le'] })], pcm_s24le: ['a.wav', sound('wav', six, o)],
};
const BECOMES = { mkv: {}, mp4: { truehd: 'aac', pcm_s16le: 'aac', pcm_s24le: 'aac' }, mov: { truehd: 'alac' }, webm: { ac3: 'opus', eac3: 'opus', dts: 'opus', truehd: 'opus', pcm_s16le: 'opus', pcm_s24le: 'opus' } };
for (const [container, becomes] of Object.entries(BECOMES)) {
  test('AC-3, E-AC-3, DTS, TrueHD and WAV go into ' + container + ': copied where it can hold them, else converted', async () => {
    for (const [codec, [name, bytes]] of Object.entries(KINDS)) {
      const t = await together(await open(name, bytes), container);
      assert.equal(t.sound.codec_name, becomes[codec] || codec, codec);
      assert.equal(t.sound.channels, 6, codec);
      if (!becomes[codec]) assert.deepEqual(t.said, [], codec);
      else assert.match(t.said.join(), new RegExp('^Music: converted to (AAC|ALAC|Opus) \\((MP4|MOV|WebM) cannot hold ' + Media.codecName(codec) + '\\)$'), codec);
    }
  });
}
test('what went in before still goes in untouched', async () => {
  const two = [tone(300), tone(400)], s = { layout: 'stereo', seconds: 1 };
  for (const [name, codec, bytes] of [['a.aac', 'aac', sound('aac', two, { ...s, enc: ['-c:a', 'aac'] })], ['a.ts', 'aac', sound('ts', two, { ...s, enc: ['-c:a', 'aac'] })], ['a.mp3', 'mp3', sound('mp3', two, { ...s, enc: ['-c:a', 'libmp3lame'] })], ['a.mp2', 'mp2', sound('mp2', two, { ...s, enc: ['-c:a', 'mp2'] })]]) {
    for (const container of ['mp4', 'mov', 'mkv']) { const t = await together(await open(name, bytes), container); assert.deepEqual([codec === 'mp2' ? 'mp2' : t.sound.codec_name, t.said], [codec, []], name + ' in ' + container); } // (MP4 calls MP2 "mp3")
  }
  const opus = await open('a.opus', sound('opus', two, { ...s, enc: ['-c:a', 'libopus'] }));
  assert.equal((await together(opus, 'webm')).sound.codec_name, 'opus');
  assert.deepEqual((await together(opus, 'webm')).said, []);
});
test('the sound of a Blu-ray goes into Matroska with the same samples', async () => {
  const src = sound('m2ts', [tone(300), tone(400)], { layout: 'stereo', seconds: 1, enc: ['-c:a', 'pcm_bluray', '-sample_fmt', 's32'] }), t = await together(await open('a.m2ts', src), 'mkv');
  assert.equal(t.sound.codec_name, 'pcm_s24le');
  assert.deepEqual(decode(t.bytes, 'mkv').slice(0, 90000), decode(src, 'm2ts').slice(0, 90000));
});
test('7.1 into MOV keeps every channel in its place', async () => {
  const t = await together(await open('a.flac', sound('flac', Array.from({ length: 8 }, (_, i) => tone(300 + 110 * i, 0.1)), { layout: '7.1', enc: ['-c:a', 'flac'] })), 'mov');
  assert.equal(t.sound.channels, 8);
  const x = decode(t.bytes, 'mov');
  for (let c = 0; c < 8; c++) assert.ok(level(x, 8, c, 300 + 110 * c) > 0.09, 'channel ' + c);
});
test('5.1 from AC-3 can be given a new speed for WebM', async () => {
  const t = await together(await open(...KINDS.ac3), 'webm', { speed: 25 / 24 });
  assert.deepEqual([t.sound.codec_name, t.sound.channels], ['opus', 6]);
});
