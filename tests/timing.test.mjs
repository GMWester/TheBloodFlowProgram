// Lining up sound and subtitles (js/timing.js) with the module's own FFmpeg: pieces cut exactly,
// speed changes, subtitles re-timed, lengths measured; checked with the system's ffprobe/ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { load, make, save, probe, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/ebml.js', 'lib/bmmf.js', 'js/engine.js', 'js/media.js', 'js/make.js', 'js/timing.js');
const { Timing, Media, Engine, Make, BMMF } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };

// 5 s of B-frame video (as real files have) and 8 s of sound
const VIDEO = make('mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=5', '-c:v', 'libx264', '-preset', 'medium', '-bf', '3', '-g', '50']);
const SOUND = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=8:sample_rate=48000', '-c:a', 'aac']);
const near = (a, b, d, what) => assert.ok(Math.abs(a - b) <= d, `${what}: ${a} is not ${b} ± ${d}`);
function frames(bytes, ext, spec) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', save(bytes, ext), '-map', '0:' + spec, '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.stdout.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim());
}
async function ff(args, files, out) {
  const r = await engine.run(args, files, { read: [out] });
  assert.equal(r.code, 0, r.log.slice(-600));
  return r.files[out];
}
const sound = { name: 's.mka', stream: 0, type: 'audio', codec: 'aac', rate: 48000, sampleFmt: 'fltp' };

test('layout: keep and cut', () => {
  const keep = Timing.layout({ length: 5, excess: 'keep', tracks: [{ start: -2, speed: 1, length: 8 }] });
  assert.equal(keep.shift, 2);
  assert.deepEqual([keep.tracks[0].outStart, keep.tracks[0].from, keep.tracks[0].take], [0, 0, null]);
  const cut = Timing.layout({ length: 5, excess: 'cut', tracks: [{ start: -2, speed: 1, length: 8 }] });
  assert.equal(cut.shift, 0);
  const t = cut.tracks[0];
  assert.deepEqual([t.outStart, t.from, t.take, t.before, t.after, t.dropped], [0, 2, 5, 2, 1, false]);
  const inside = Timing.layout({ length: 5, excess: 'cut', tracks: [{ start: 1, speed: 1, length: 3 }] }).tracks[0];
  assert.deepEqual([inside.from, inside.take], [0, null], 'nothing to cut: no piece needed');
  assert.equal(Timing.needsPiece({ speed: 1 }, inside), false);
});

test('a track outside the video is left out', () => {
  const l = Timing.layout({ length: 5, excess: 'cut', tracks: [{ start: 6, speed: 1, length: 8 }, { start: -9, speed: 1, length: 8 }] });
  assert.deepEqual(l.tracks.map((t) => t.dropped), [true, true]);
});

test('a copied piece is exact and the video keeps every frame', async () => {
  const t = Timing.layout({ length: 5, excess: 'cut', tracks: [{ start: -2, speed: 1, length: 8 }] }).tracks[0];
  const piece = await ff(Timing.pieceArgs(sound, t, { container: 'mkv', out: 'p.mka' }), { 's.mka': SOUND }, 'p.mka');
  near(+probe(piece, 'mka').format.duration, 5, 0.03, 'piece length');
  const m = Media.merge({ inputs: ['v.mp4', 'p.mka'], container: 'mkv', out: 'o.mkv', chaptersFrom: -1, metadataFrom: -1, attachments: [],
    tracks: [{ input: 0, stream: 0, type: 'video', codec: 'h264', flags: {} }, { input: 1, stream: 0, type: 'audio', codec: 'aac', flags: {}, delay: t.outStart }] });
  const out = await ff(m.args, { 'v.mp4': VIDEO, 'p.mka': piece }, 'o.mkv');
  assert.deepEqual(frames(out, 'mkv', 'v:0'), frames(VIDEO, 'mp4', 'v:0'), 'every video frame (125)');
  near(+probe(out, 'mkv').format.duration, 5, 0.05, 'file length');
});

test('a speed change lasts length / speed and starts where it should', async () => {
  const v = Timing.SPEEDS.find((s) => s.id === 'pal-film').v;
  near(v, 23.976 / 25, 0.0001, '25 -> 23.976');
  for (const keepPitch of [false, true]) {
    const t = Timing.layout({ length: 5, excess: 'keep', tracks: [{ start: 1.5, speed: v, length: 8 }] }).tracks[0];
    const piece = await ff(Timing.pieceArgs(Object.assign({}, sound, { speed: v, keepPitch }), t, { container: 'mkv', out: 'p.mka' }), { 's.mka': SOUND }, 'p.mka');
    const m = Media.merge({ inputs: ['v.mp4', 'p.mka'], container: 'mkv', out: 'o.mkv', chaptersFrom: -1, metadataFrom: -1, attachments: [],
      tracks: [{ input: 0, stream: 0, type: 'video', codec: 'h264', flags: {} }, { input: 1, stream: 0, type: 'audio', codec: 'flac', flags: {}, delay: t.outStart }] });
    const p = probe(await ff(m.args, { 'v.mp4': VIDEO, 'p.mka': piece }, 'o.mkv'), 'mkv'), a = p.streams[1];
    near(+a.start_time, 1.5, 0.01, 'start, keep pitch ' + keepPitch);
    near(+p.format.duration - 1.5, 8 / v, 0.03, 'length, keep pitch ' + keepPitch);
    assert.equal(a.codec_name, 'flac');
  }
});

test('speed changes for every container, also 5.1', async () => {
  const six = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=2:sample_rate=48000', '-af', 'pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0', '-c:a', 'aac']);
  const want = { bmmf: 'flac', mkv: 'flac', mp4: 'aac', mov: 'alac', webm: 'opus' };
  for (const container of Object.keys(want)) {
    const p = await ff(Timing.pieceArgs(Object.assign({}, sound, { speed: 25 / 24 }), { from: 0, take: null }, { container, out: 'p.mka' }), { 's.mka': six }, 'p.mka');
    const s = probe(p, 'mka').streams[0];
    assert.deepEqual([s.codec_name, s.channels], [want[container], 6], container);
  }
});

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:04,000 --> 00:00:05,000\nWorld\n';
test('subtitles re-timed: start, speed, cut and keep', () => {
  const o = { start: -2, speed: 0.5, shift: 0, length: 5 };
  assert.equal(Timing.retime(SRT, 'srt', Object.assign({ excess: 'cut' }, o)).trim(), '1\n00:00:00,000 --> 00:00:02,000\nHello');
  assert.equal(Timing.retime(SRT, 'srt', Object.assign({ excess: 'keep' }, o)).trim(), '1\n00:00:00,000 --> 00:00:02,000\nHello\n\n2\n00:00:06,000 --> 00:00:08,000\nWorld');
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello, you\nDialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,World\n';
  const a = Timing.retime(ass, 'ass', Object.assign({ excess: 'cut' }, o));
  assert.match(a, /^Dialogue: 0,0:00:00\.00,0:00:02\.00,Default,,0,0,0,,Hello, you$/m);
  assert.doesNotMatch(a, /World/);
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:start\nHello\n\n00:00:04.000 --> 00:00:05.000\nWorld\n';
  const w = Timing.retime(vtt, 'vtt', Object.assign({ excess: 'cut' }, o));
  assert.match(w, /^00:00:00\.000 --> 00:00:02\.000 align:start$/m);
  assert.doesNotMatch(w, /World/);
  assert.equal(Timing.textKind('subrip'), 'srt');
  assert.equal(Timing.textKind('ass'), 'ass');
  assert.equal(Timing.textKind('webvtt'), 'vtt');
  assert.equal(Timing.textKind('hdmv_pgs_subtitle'), null);
});

test('the length of a video in a file that starts late', async () => {
  const ts = make('ts', ['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=duration=4', '-c:v', 'libx264', '-preset', 'medium', '-c:a', 'aac']);
  const info = Media.parse((await engine.run(['-hide_banner', '-i', 'v.ts'], { 'v.ts': ts })).log);
  assert.ok(info.start > 1, 'a transport stream starts late: ' + info.start);
  near(await Timing.measure(engine, { ffName: 'v.ts', ffInput: ts, info }, 0), 3, 0.05, 'video length');
});

test('preview window maps to output time', async () => {
  assert.equal(Timing.bufferTime(10, { start: 2, speed: 0.5, from: 4 }), 0);
  const wav = await ff(Timing.previewArgs(Object.assign({}, sound, { speed: 0.5 }), { from: 1, to: 3 }, 'w.wav'), { 's.mka': SOUND }, 'w.wav');
  const s = probe(wav, 'wav').streams[0];
  near(+s.duration, 4, 0.02, 'two seconds at half speed');
  assert.deepEqual([s.codec_name, +s.sample_rate, s.channels], ['pcm_s16le', 48000, 2]);
});

test('a preview clip of the video starts at the spot', async () => {
  const clip = await ff(Timing.clipArgs('v.mp4', 0, 1, 2, 'c.mp4'), { 'v.mp4': VIDEO }, 'c.mp4');
  const p = probe(clip, 'mp4');
  near(+p.format.duration, 2, 0.05, 'clip length');
  assert.deepEqual([p.streams.length, p.streams[0].codec_name, p.streams[0].profile], [1, 'h264', 'Constrained Baseline']);
  const webm = await ff(Timing.clipArgs('v.mp4', 0, 1, 2, 'c.webm', 'vp8'), { 'v.mp4': VIDEO }, 'c.webm');
  const q = probe(webm, 'webm');
  near(+q.format.duration, 2, 0.05, 'VP8 clip length');
  assert.equal(q.streams[0].codec_name, 'vp8');
});

// ------------------------------------------------------------------ Put together with the timing
async function fileOf(name, bytes) { return { ffName: name, ffInput: bytes, info: Media.parse((await engine.run(['-hide_banner', '-i', name], { [name]: bytes })).log) }; }
const item = (file, i, more) => Object.assign({ file, stream: file.info.streams[i], title: '', language: '', flags: {}, start: 0, speed: 1, keepPitch: false }, more || {});
async function together(p, container, extra) {
  const m = Media.merge(Object.assign({ inputs: p.inputs, container, out: 'o.' + container, tracks: p.tracks, attachments: [], chaptersFrom: p.chaptersFrom, chaptersDelay: p.chaptersDelay, metadataFrom: -1 }, extra || {}));
  return ff(m.args, p.files, 'o.' + container);
}

test('cut: sound past the video ends with it', async () => {
  const v = await fileOf('v.mp4', VIDEO), a = await fileOf('s.mka', SOUND);
  const p = await Timing.prepare(engine, [item(v, 0), item(a, 0)], { container: 'mkv', excess: 'cut' });
  const out = await together(p, 'mkv'), q = probe(out, 'mkv');
  near(+q.format.duration, 5, 0.05, 'file length');
  assert.deepEqual(frames(out, 'mkv', 'v:0'), frames(VIDEO, 'mp4', 'v:0'), 'every video frame');
  assert.ok(p.report.some((t) => /3\.0 s past the end of the video cut/.test(t)), p.report.join('; '));
});

test('keep moves the video, its chapters with it', async () => {
  const meta = save(new TextEncoder().encode(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1000\nEND=4000\ntitle=One\n'), 'txt');
  const withChapters = make('mkv', ['-i', save(VIDEO, 'mp4'), '-i', meta, '-map', '0', '-map_chapters', '1', '-c', 'copy']);
  const v = await fileOf('v.mkv', withChapters), a = await fileOf('s.mka', SOUND);
  const p = await Timing.prepare(engine, [item(v, 0), item(a, 0, { start: -2 })], { container: 'mkv', excess: 'keep', chapters: v });
  const out = await together(p, 'mkv');
  const q = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_chapters', save(out, 'mkv')], { encoding: 'utf8' }).stdout);
  near(+q.streams[0].start_time, 2, 0.01, 'video start');
  near(+q.streams[1].start_time, 0, 0.03, 'sound start');
  near(+q.chapters[0].start_time, 3, 0.01, 'chapter start');
  assert.deepEqual(frames(out, 'mkv', 'v:0'), frames(VIDEO, 'mp4', 'v:0'), 'every video frame');
});

test('.bmmf with a speed-changed track', async () => {
  const v = await fileOf('v.mp4', VIDEO), a = await fileOf('s.mka', SOUND), speed = 25 / 24;
  const p = await Timing.prepare(engine, [item(v, 0), item(a, 0, { speed })], { container: 'bmmf', excess: 'keep' });
  const res = await Make.bmmf({ engine, inputs: p.files, plan: { inputs: p.inputs, tracks: p.tracks, attachments: [], chaptersFrom: -1, metadataFrom: -1 }, infos: p.infos, trialSeconds: 1 });
  const rd = { size: res.bytes.length, read: (x, y) => Promise.resolve(res.bytes.subarray(x, y)), readSync: (x, y) => res.bytes.subarray(x, y) };
  const view = await BMMF.matroskaView(rd), mkv = view.readSync(0, view.size), q = probe(mkv, 'mkv');
  assert.equal(q.streams[1].codec_name, 'flac');
  near(+q.format.duration, 8 / speed, 0.05, 'the sound lasts 8 / speed');
});

test('cues for the preview, from SRT, ASS and WebVTT', () => {
  assert.deepEqual(Timing.cues(SRT, 'srt'), [{ a: 1, b: 2, text: 'Hello' }, { a: 4, b: 5, text: 'World' }]);
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:02.00,Default,,0,0,0,,{\\i1}Hi{\\i0}, you\\Nthere\n';
  assert.deepEqual(Timing.cues(ass, 'ass'), [{ a: 1.5, b: 2, text: 'Hi, you\nthere' }]);
  assert.deepEqual(Timing.cues('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\n<b>Hey</b>\n', 'vtt'), [{ a: 1, b: 2, text: 'Hey' }]);
});

// ------------------------------------------------------------------ final review
test('a track that ends a moment after the video is not cut', async () => {
  const l = Timing.layout({ length: 5, excess: 'cut', tracks: [{ start: 0, speed: 1, length: 5.02 }, { start: -0.01, speed: 1, length: 5 }] });
  assert.equal(l.tracks[0].take, null, 'a few ms past the end: taken whole');
  assert.equal(Timing.needsPiece({ speed: 1 }, l.tracks[0]), false);
  assert.ok(l.tracks[1].from > 0, 'the start is still cut: it keeps the sync');
  const own = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=5.02:sample_rate=48000', '-c:a', 'aac']);
  const v = await fileOf('v.mp4', VIDEO), a = await fileOf('s.mka', own);
  const p = await Timing.prepare(engine, [item(v, 0), item(a, 0)], { container: 'mkv', excess: 'cut' });
  assert.deepEqual(p.report, []);
  assert.equal(p.inputs[p.tracks[1].input], 's.mka', 'the sound as it is, no piece');
});

test('a speed change for WebM from 44.1 kHz sound', async () => {
  const cd = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-c:a', 'flac']);
  const p = await ff(Timing.pieceArgs(Object.assign({}, sound, { codec: 'flac', rate: 44100, sampleFmt: 's16', speed: 25 / 24 }), { from: 0, take: null }, { container: 'webm', out: 'p.mka' }), { 's.mka': cd }, 'p.mka');
  const s = probe(p, 'mka').streams[0];
  assert.deepEqual([s.codec_name, +s.sample_rate], ['opus', 48000]);
  near(+probe(p, 'mka').format.duration, 2 * 24 / 25, 0.03, 'length');
});
