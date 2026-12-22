// What a track can become (js/media.js), and the DTS mistake in FFmpeg (js/ffmpeg-fix.js). The conversions
// themselves are in conversions.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, moduleFFmpeg, sound, tone, decode, level, ROOT } from './harness.mjs';

load('js/ffmpeg-fix.js', 'js/engine.js', 'js/media.js');
const { FFmpegFix, Media, Engine } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };
/** An open file, as js/app.js keeps it. */
async function open(bytes, ext) {
  const ffName = 'in.' + ext, r = await engine.run(['-hide_banner', '-i', ffName], { [ffName]: bytes });
  return { ffName, ffInput: bytes, info: Media.parse(r.log) };
}
/** A stream as Media.parse gives it, for the questions that need no file. */
const snd = (codec, channels = 'stereo', more = {}) => ({ index: 0, type: 'audio', codec, channels, rate: 48000, disposition: {}, metadata: {}, ...more });
const vid = (codec, more = {}) => ({ index: 0, type: 'video', codec, disposition: {}, metadata: {}, ...more });
const sub = (codec) => ({ index: 0, type: 'subtitle', codec, disposition: {}, metadata: {} });
const ids = (s) => Media.choices(s).map((c) => c.id);

const DTS = ['-c:a', 'dca', '-strict', '-2', '-b:a', '1509k', '-f', 'dts'];

test('the fix sets the one missing entry of the DTS channel table, once', () => {
  const wasm = new Uint8Array(readFileSync(join(ROOT, 'lib/ffmpeg/ffmpeg-core.wasm'))), before = wasm.slice(), changed = [];
  assert.equal(FFmpegFix.dtsBass(wasm), true);
  for (let i = 0; i < wasm.length; i++) if (wasm[i] !== before[i]) changed.push(i);
  assert.equal(changed.length, 1);
  assert.equal(wasm[changed[0]], 3, 'the bass channel');
  assert.equal(FFmpegFix.dtsBass(wasm), false, 'nothing left to do');
  // a build whose table is somewhere else
  const moved = new Uint8Array(before.length + 5);
  moved.set(before, 5);
  assert.equal(FFmpegFix.dtsBass(moved), true);
  assert.equal(moved[changed[0] + 5], 3);
});

test('the bass channel of DTS 5.1 holds its own sound and nothing of the right surround', async () => {
  const src = sound('wav', ['0', '0', '0', tone(40), '0', tone(60, 0.5)], { layout: '5.1(side)' });
  const r = await moduleFFmpeg(['-hide_banner', '-i', 'in.wav', ...DTS, '-y', 'o.dts'], { 'in.wav': src }, { read: ['o.dts'] });
  const x = decode(r.files['o.dts'], 'dts');
  assert.ok(level(x, 6, 3, 40) > 0.15, 'its own 40 Hz: ' + level(x, 6, 3, 40).toFixed(4) + ' of 0.2');
  assert.ok(level(x, 6, 3, 60) < 0.002, 'the 60 Hz of the right surround in it: ' + level(x, 6, 3, 60).toFixed(4));
});

test('the depth of sound is known, also for 24 bits', async () => {
  const two = [tone(300), tone(400)], enc = (c, ...more) => ({ layout: 'stereo', seconds: 0.3, enc: ['-c:a', c, ...more] });
  const bits = async (ext, o) => (await open(sound(ext, two, o), ext)).info.streams[0];
  assert.equal((await bits('wav', enc('pcm_s24le'))).bits, 24);
  assert.equal((await bits('wav', enc('pcm_s24le'))).sampleFmt, 's32');
  assert.equal((await bits('flac', enc('flac', '-sample_fmt', 's32'))).bits, 24);
  assert.equal((await bits('thd', enc('truehd', '-strict', '-2', '-f', 'truehd'))).bits, 24);
  assert.equal((await bits('wav', enc('pcm_s16le'))).bits, 16);
  assert.equal((await bits('wav', enc('pcm_s32le'))).bits, 32);
  const ac3 = await bits('ac3', enc('ac3'));
  assert.equal(ac3.bits, undefined);
  assert.equal(ac3.sampleFmt, 'fltp');
});

test('how many channels a layout has', () => {
  const n = (channels) => Media.channelCount({ channels });
  assert.deepEqual(['mono', 'stereo', '2.1', 'quad', 'quad(side)', '5.1(side)', '7.1', '7.1(wide)', '9 channels', undefined].map(n), [1, 2, 3, 4, 4, 6, 8, 8, 9, 0]);
});

test('what a WAV has to be to lose nothing', () => {
  const w = (codec, sampleFmt, bits) => Media.wavCodec({ codec, sampleFmt, bits });
  assert.equal(w('flac', 's32', 24), 'pcm_s24le');
  assert.equal(w('flac', 's16', 16), 'pcm_s16le');
  assert.equal(w('pcm_s24be', 's32', 24), 'pcm_s24le');
  assert.equal(w('pcm_s32be', 's32', 32), 'pcm_s32le');
  assert.equal(w('pcm_u8', 'u8', 8), 'pcm_u8');
  assert.equal(w('pcm_f32be', 'flt'), 'pcm_f32le');
  assert.equal(w('wavpack', 'fltp'), 'pcm_f32le');
  assert.equal(w('truehd', 's32', 24), 'pcm_s24le');
  assert.equal(w('dts', 's32p', 24), 'pcm_s24le', 'DTS-HD Master Audio');
  assert.equal(w('dts', 'fltp'), 'pcm_s16le', 'plain DTS was compressed with loss');
  assert.equal(w('ac3', 'fltp'), 'pcm_s16le');
});

test('a sound track is offered every type, and not converted to what it is', () => {
  assert.deepEqual(ids(snd('eac3', '5.1(side)')), ['same', 'same-ec3', 'mka', 'to-flac', 'to-wav', 'to-thd', 'to-ac3', 'to-dts', 'to-mp3', 'to-m4a', 'to-opus', 'to-ogg']);
  assert.deepEqual(Media.choices(snd('eac3')).slice(0, 2).map((c) => [c.ext, c.type, c.keep]), [['eac3', 'eac3', true], ['ec3', 'ec3', true]]);
  assert.deepEqual(ids(snd('ac3')), ['same', 'mka', 'to-flac', 'to-wav', 'to-thd', 'to-eac3', 'to-ec3', 'to-dts', 'to-mp3', 'to-m4a', 'to-opus', 'to-ogg']);
  assert.ok(!ids(snd('pcm_s24be')).includes('to-wav'));
  assert.ok(!ids(snd('truehd')).includes('to-thd'));
  assert.ok(!ids(snd('dts')).includes('to-dts'));
  assert.ok(ids(snd('alac')).includes('to-m4a'), 'ALAC in .m4a is not AAC');
  for (const c of Media.choices(snd('aac')).filter((x) => /^to-/.test(x.id))) { assert.ok(!c.keep); assert.equal(c.id, 'to-' + c.type); }
});

test('sound with more channels than a writer takes: the choice says so', () => {
  const label = (s, id) => Media.choices(s).find((c) => c.id === id).label, eight = snd('pcm_s24le', '7.1', { bits: 24, sampleFmt: 's32' });
  for (const id of ['to-ac3', 'to-eac3', 'to-ec3', 'to-dts', 'to-thd']) assert.match(label(eight, id), /mixed down to 5\.1$/, id);
  assert.doesNotMatch(label(eight, 'to-thd'), /lossless/);
  assert.doesNotMatch(label(eight, 'to-flac'), /mixed/);
  assert.match(label(snd('pcm_s24le', '5.1', { bits: 24 }), 'to-thd'), /\.thd, lossless\)$/);
  assert.doesNotMatch(label(snd('pcm_s16le', 'stereo', { bits: 16, rate: 22050 }), 'to-thd'), /lossless/, 'TrueHD has no 22.05 kHz');
});

test('the choice that gives a stream a type', () => {
  assert.equal(Media.choiceFor(snd('ac3'), 'ac3'), 'same');
  assert.equal(Media.choiceFor(snd('aac'), 'ac3'), 'to-ac3');
  assert.equal(Media.choiceFor(snd('eac3'), 'ec3'), 'same-ec3');
  assert.equal(Media.choiceFor(snd('aac'), 'ec3'), 'to-ec3');
  assert.equal(Media.choiceFor(snd('alac'), 'm4a'), 'to-m4a');
  assert.equal(Media.choiceFor(snd('mp2'), 'asis'), 'same');
  assert.equal(Media.choiceFor(vid('h264'), 'mp4'), 'mp4');
  assert.equal(Media.choiceFor(vid('vp8'), 'mp4'), 'to-h264');
  assert.equal(Media.choiceFor(vid('h264'), 'webm'), 'to-vp9');
  assert.equal(Media.choiceFor(vid('png', { cover: true }), 'jpg'), 'pic-jpg');
  assert.equal(Media.choiceFor(vid('mjpeg', { cover: true }), 'jpg'), 'pic');
  assert.equal(Media.choiceFor(sub('ass'), 'srt'), 'srt');
  assert.equal(Media.choiceFor(sub('hdmv_pgs_subtitle'), 'srt'), null);
});

test('the types several streams can all be saved as', () => {
  const t = (...s) => Media.typesFor(s), has = (l, id) => l.some((x) => x.id === id);
  assert.deepEqual(t(snd('ac3'), snd('eac3'))[0], { id: 'asis', label: 'Each as it is (.ac3, .eac3)' });
  assert.ok(has(t(snd('ac3'), snd('eac3')), 'ac3') && has(t(snd('ac3'), snd('eac3')), 'eac3'));
  assert.equal(t(snd('ac3'), snd('ac3'))[0].label, 'Sound as it is (.ac3)');
  assert.ok(!has(t(snd('ac3'), snd('ac3')), 'ac3'), 'that is what they are');
  assert.ok(has(t(snd('eac3')), 'ec3'));
  assert.deepEqual(t(snd('aac'), snd('mp3')).map((x) => x.id), ['asis', 'mka', 'flac', 'wav', 'thd', 'ac3', 'eac3', 'ec3', 'dts', 'mp3', 'm4a', 'opus', 'ogg']);
  assert.deepEqual(t(vid('h264'), vid('vp8')).map((x) => x.id), ['mkv', 'mp4', 'webm', 'raw', 'h264', 'vp9', 'ffv1', 'gif', 'frame']);
  assert.ok(!has(t(vid('h264'), vid('mpeg4')), 'raw'), 'no bare stream for one of them');
  assert.deepEqual(t(sub('subrip'), sub('hdmv_pgs_subtitle')).map((x) => x.id), ['asis', 'srt', 'ass', 'vtt', 'txt']);
  assert.equal(t(sub('subrip'), sub('hdmv_pgs_subtitle'))[0].label, 'Each as it is (.srt, .sup)');
  assert.deepEqual(t(sub('hdmv_pgs_subtitle')).map((x) => x.id), ['asis', 'mks']);
  assert.deepEqual(t(vid('mjpeg', { cover: true }), vid('png', { cover: true })).map((x) => x.id), ['asis', 'png', 'jpg']);
});
