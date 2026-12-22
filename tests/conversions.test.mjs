// Sound taken out in every format (js/media.js, js/take.js) with the module's own FFmpeg: every result is
// decoded by the system's ffmpeg and compared with what went in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { load, make, save, probe, playErrors, moduleFFmpeg, sound, tone, decode, level } from './harness.mjs';

load('lib/fflate.js', 'lib/ebml.js', 'lib/bmmf.js', 'js/engine.js', 'js/media.js', 'js/take.js', 'js/make.js');
const { Media, Take, Make, Engine } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };
/** An open file, as js/app.js keeps it. */
async function open(bytes, ext) {
  const ffName = 'in.' + ext, r = await engine.run(['-hide_banner', '-i', ffName], { [ffName]: bytes });
  return { ffName, ffInput: bytes, info: Media.parse(r.log) };
}
/** One stream taken out, as the page does it. */
const take = (file, choice, i = 0) => Take.stream(engine, file, file.info.streams[i], choice);
/** One hash of every sample, at a depth that holds them all. */
function samples(bytes, ext, pcm = 'pcm_s24le') {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', save(bytes, ext), '-map', '0:a:0', '-c:a', pcm, '-f', 'md5', '-'], { encoding: 'utf8' });
  return /MD5=([0-9a-f]{32})/.exec(r.stdout)?.[1] || 'not readable: ' + r.stderr;
}
const tones = (n, l) => Array.from({ length: n }, (_, i) => tone(300 + 110 * i, l));
const dB = (x) => 20 * Math.log10(x);
const DTS = ['-c:a', 'dca', '-strict', '-2', '-b:a', '1509k', '-f', 'dts'];

// ------------------------------------------------------------------ every choice works
const HARD = {
  'AC-3 5.1(side)': ['ac3', 6, { layout: '5.1(side)', enc: ['-c:a', 'ac3', '-b:a', '448k'] }],
  'DTS 5.1(side)': ['dts', 6, { layout: '5.1(side)', enc: DTS }],
  '24-bit WAV 7.1': ['wav', 8, { layout: '7.1' }],
  'WAV 5.1 at 44.1 kHz': ['wav', 6, { layout: '5.1', rate: 44100 }],
  '8-bit WAV, mono, 8 kHz': ['wav', 1, { layout: 'mono', rate: 8000, enc: ['-c:a', 'pcm_u8'] }],
  '24-bit WAV, stereo, 96 kHz': ['wav', 2, { layout: 'stereo', rate: 96000 }],
  'FLAC 2.1': ['flac', 3, { layout: '2.1', enc: ['-c:a', 'flac'] }],
};
const CODEC = { flac: 'flac', wav: 'pcm', thd: 'truehd', ac3: 'ac3', eac3: 'eac3', ec3: 'eac3', dts: 'dts', mp3: 'mp3', m4a: 'aac', opus: 'opus', ogg: 'vorbis' };
for (const [name, [ext, n, o]] of Object.entries(HARD)) {
  test('every choice for ' + name + ' gives a file that plays', async () => {
    const f = await open(sound(ext, tones(n), { seconds: 0.5, ...o }), ext), s = f.info.streams[0], bad = [];
    for (const c of Media.choices(s)) {
      try {
        const b = await take(f, c.id), p = probe(b, c.ext).streams[0], want = CODEC[c.type] && !/^same/.test(c.id) ? CODEC[c.type] : /^pcm/.test(s.codec) ? 'pcm' : s.codec;
        assert.equal(p.codec_name.replace(/^pcm_.*/, 'pcm'), want);
        assert.equal(playErrors(b, c.ext), '', 'plays without errors');
        const seconds = decode(b, c.ext).length / p.channels / +p.sample_rate;
        assert.ok(seconds > 0.45 && seconds < 0.75, 'half a second of sound: ' + seconds);
        // MP3 has two channels at most; TrueHD, Opus and Ogg have no 2.1: it goes into 5.1, bass in its place
        const has = c.mixed ? 6 : c.type === 'mp3' ? Math.min(2, n) : c.type === 'thd' && n === 1 ? 2 : n === 3 && /^(thd|opus|ogg)$/.test(c.type) ? 6 : n === 3 && c.type === 'dts' ? p.channels : n;
        assert.equal(p.channels, has, 'channels');
      } catch (e) { bad.push(c.id + ': ' + String(e.message).split('\n')[0]); }
    }
    assert.deepEqual(bad, []);
  });
}

// ------------------------------------------------------------------ nothing is lost where nothing has to be
test('TrueHD from stereo and 5.1 is the same sound, sample for sample', async () => {
  for (const [n, layout] of [[2, 'stereo'], [5, '5.0'], [6, '5.1'], [6, '5.1(side)']]) {
    const src = sound('wav', tones(n), { layout, seconds: 1 }), f = await open(src, 'wav');
    assert.equal(samples(await take(f, 'to-thd'), 'thd'), samples(src, 'wav'), layout);
  }
});
test('TrueHD from mono has the same sound on both sides, sample for sample', async () => {
  const src = sound('wav', ['0.5*sin(330*2*PI*t)+0.02*random(0)'], { layout: 'mono', seconds: 1 });
  const a = decode(src, 'wav'), b = decode(await take(await open(src, 'wav'), 'to-thd'), 'thd');
  assert.ok(b.length >= a.length * 2);
  let off = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[2 * i] || a[i] !== b[2 * i + 1]) off++;
  assert.equal(off, 0);
});
test('2.1 keeps its channels where they were in the formats that only have 5.1', async () => {
  const f = await open(sound('wav', [tone(300), tone(400), tone(50)], { layout: '2.1', seconds: 2 }), 'wav');
  for (const [id, ext] of [['to-thd', 'thd'], ['to-opus', 'opus'], ['to-ogg', 'ogg']]) {
    const b = decode(await take(f, id), ext);
    // (Ogg makes a pure tone in the bass channel a little louder)
    for (const [c, hz] of [[0, 300], [1, 400], [3, 50]]) assert.ok(Math.abs(level(b, 6, c, hz) - 0.2) < 0.04, id + ' channel ' + c + ': ' + level(b, 6, c, hz).toFixed(4));
    assert.ok(level(b, 6, 2, 300) < 1e-3 && level(b, 6, 4, 300) < 1e-3, id + ': nothing in the others');
  }
});
test('a very short sound is checked too, although FFmpeg does not recognise so small a TrueHD by itself', async () => {
  const f = await open(sound('wav', [tone(300, 0.1)], { layout: 'mono', rate: 22050, seconds: 0.3 }), 'wav');
  assert.ok((await take(f, 'to-thd')).length > 1000);
});
test('while a TrueHD is checked, that is what is said', async () => {
  const f = await open(sound('wav', tones(2), { layout: 'stereo', seconds: 0.5 }), 'wav'), heard = [];
  const telling = { lastError: engine.lastError, run: (a, files, o) => { if (o.onProgress) o.onProgress(0.5); return engine.run(a, files, o); } };
  await Take.stream(telling, f, f.info.streams[0], 'to-thd', (x, stage) => heard.push([x, stage || '']));
  assert.deepEqual(heard, [[0.5, ''], [0.5, 'checking']]);
});
test('a TrueHD that is not the same sound is refused', async () => {
  const f = await open(sound('wav', tones(2), { layout: 'stereo', seconds: 0.5 }), 'wav');
  const other = await take(await open(sound('wav', tones(2, 0.1), { layout: 'stereo', seconds: 0.5 }), 'wav'), 'to-thd');
  const swapped = { lastError: engine.lastError, run: (a, files, o) => engine.run(a, files, o).then((r) => { if (r.files['out.thd']) r.files['out.thd'] = other; return r; }) };
  await assert.rejects(Take.stream(swapped, f, f.info.streams[0], 'to-thd'), /different from the original/);
});
test('WAV keeps the depth of the original', async () => {
  const flac = sound('flac', tones(2), { layout: 'stereo', seconds: 0.5, enc: ['-c:a', 'flac', '-sample_fmt', 's32'] }), wav = await take(await open(flac, 'flac'), 'to-wav');
  assert.equal(probe(wav, 'wav').streams[0].codec_name, 'pcm_s24le');
  assert.equal(samples(wav, 'wav'), samples(flac, 'flac'));
  const ac3 = sound('ac3', tones(2), { layout: 'stereo', seconds: 0.5, enc: ['-c:a', 'ac3'] });
  assert.equal(probe(await take(await open(ac3, 'ac3'), 'to-wav'), 'wav').streams[0].codec_name, 'pcm_s16le', '16 bits for sound compressed with loss');
});
test('uncompressed sound of every kind comes out as a .wav with the same samples', async () => {
  const o = { layout: 'stereo', seconds: 0.5 };
  for (const [ext, pcm, enc] of [['aiff', 'pcm_s24le', ['-c:a', 'pcm_s24be']], ['mov', 'pcm_f32le', ['-c:a', 'pcm_f32be']], ['mov', 'pcm_s16le', ['-c:a', 'pcm_s16be']], ['m2ts', 'pcm_s24le', ['-c:a', 'pcm_bluray', '-sample_fmt', 's32']],
    ['ts', 'pcm_s16le', ['-c:a', 's302m', '-strict', '-2', '-sample_fmt', 's16']], ['wav', 'pcm_s24le', ['-c:a', 'pcm_s24le']]]) {
    const src = sound(ext, tones(2), { ...o, enc }), f = await open(src, ext);
    for (const id of ['same', 'mka']) assert.equal(samples(await take(f, id), id === 'same' ? 'wav' : 'mka', pcm), samples(src, ext, pcm), enc[1] + ' ' + id);
  }
});
test('E-AC-3 as .ec3 is the same file as .eac3', async () => {
  const f = await open(sound('eac3', tones(6), { layout: '5.1', seconds: 0.5, enc: ['-c:a', 'eac3'] }), 'eac3');
  assert.deepEqual(await take(f, 'same-ec3'), await take(f, 'same'));
});

// ------------------------------------------------------------------ levels
test('the bass channel comes out of DTS as loud as it went in', async () => {
  for (const rate of [48000, 44100]) {
    const bass = [40, 55, 80, 100].map((f) => tone(f, 0.1)).join('+');
    const src = sound('wav', ['0', '0', '0', bass, '0', tone(60, 0.5)], { layout: '5.1', rate }), f = await open(src, 'wav'), out = await take(f, 'to-dts'), x = decode(out, 'dts');
    const off = [40, 55, 80, 100].map((hz) => dB(level(x, 6, 3, hz, rate) / 0.1));
    assert.ok(off.every((v) => Math.abs(v) < 0.3), rate + ' Hz: ' + off.map((v) => v.toFixed(2)).join(', ') + ' dB');
    assert.ok(level(x, 6, 3, 60, rate) < 0.001, 'nothing of the right surround');
    assert.ok(Math.abs(dB(level(x, 6, 5, 60, rate) / 0.5)) < 0.1, 'which is where it was');
    const plain = await moduleFFmpeg(['-hide_banner', '-i', 'in.wav', ...DTS, '-y', 'o.dts'], { 'in.wav': src }, { read: ['o.dts'] });
    assert.equal(x.length, decode(plain.files['o.dts'], 'dts').length, 'and it is no longer than without that');
  }
});
test('7.1 mixed down to 5.1 keeps the level of the front, and the four surrounds share two channels', async () => {
  const f = await open(sound('wav', tones(8), { layout: '7.1' }), 'wav'); // FL FR FC LFE BL BR SL SR at 300 Hz + 110 each
  for (const [id, ext] of [['to-thd', 'thd'], ['to-dts', 'dts'], ['to-ac3', 'ac3'], ['to-eac3', 'eac3']]) {
    const x = decode(await take(f, id), ext), at = (c, i) => dB(level(x, 6, c, 300 + 110 * i) / 0.2);
    for (const c of [0, 1, 2]) assert.ok(Math.abs(at(c, c)) < 0.1, id + ' front ' + c + ': ' + at(c, c).toFixed(2));
    for (const [c, i] of [[4, 4], [4, 6], [5, 5], [5, 7]]) assert.ok(Math.abs(at(c, i) + 3) < 0.15, id + ' surround ' + c + ' from ' + i + ': ' + at(c, i).toFixed(2));
  }
});

// ------------------------------------------------------------------ the rest
test('a PNG cover can come out as a JPEG', async () => {
  const f = await open(make('flac', ['-f', 'lavfi', '-i', 'sine=duration=0.3', '-f', 'lavfi', '-i', 'color=red:size=64x48:duration=1', '-map', '0', '-map', '1', '-c:v', 'png', '-frames:v', '1', '-disposition:v', 'attached_pic']), 'flac');
  const i = f.info.streams.findIndex((s) => s.cover), p = probe(await take(f, 'pic-jpg', i), 'jpg').streams[0];
  assert.deepEqual([p.codec_name, p.width, p.height], ['mjpeg', 64, 48]);
});
test('a track with nothing in it is an error, not an empty file', async () => {
  const f = await open(sound('wav', [tone(300)], { layout: 'mono', enc: ['-af', 'atrim=end_sample=0', '-c:a', 'pcm_s16le'] }), 'wav');
  for (const id of ['to-ac3', 'to-wav', 'to-thd', 'same']) await assert.rejects(Take.stream(engine, f, f.info.streams[0], id), /nothing in it that could be read/, id);
});
test('the chapters of an MP4 are not listed a second time as a data track', async () => {
  const text = save(new TextEncoder().encode(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=500\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=500\nEND=1000\ntitle=Two\n'), 'txt');
  const f = await open(make('mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=25:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-i', text, '-map', '0', '-map', '1', '-map_chapters', '2', '-c:v', 'libx264', '-c:a', 'aac']), 'mp4');
  assert.deepEqual(f.info.streams.map((s) => s.type), ['video', 'audio', 'data'], 'FFmpeg shows it');
  assert.deepEqual(Media.listed(f.info).map((s) => s.type), ['video', 'audio']);
});
test('a data track comes out as the bytes it is', async () => {
  const data = new TextEncoder().encode('telemetry '.repeat(50));
  const f = await open(make('ts', ['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=25:duration=1', '-f', 'data', '-i', save(data, 'txt'), '-map', '0', '-map', '1', '-c:v', 'mpeg2video', '-c:d', 'copy']), 'ts');
  const i = f.info.streams.findIndex((s) => s.type === 'data'), s = f.info.streams[i];
  assert.ok(Media.listed(f.info).includes(s));
  assert.deepEqual(Media.choices(s).map((c) => [c.id, c.ext, c.keep]), [['data', 'bin', true]]);
  assert.deepEqual(await take(f, 'data', i), data);
  assert.equal(Media.typesFor([s, s])[0].id, 'asis');
});
test('the statistics FFmpeg ends with are not taken for what went wrong', () => {
  const stats = 'video:0kB audio:4kB subtitle:0kB other streams:0kB global headers:0kB muxing overhead: unknown';
  assert.equal(Engine.lastError('[sup @ 0x1] Codec pcm_s24le not supported\n' + stats + '\n'), 'Codec pcm_s24le not supported');
  assert.equal(Engine.lastError(stats + '\n'), '');
});
test('24-bit sound: a packing that keeps only 16 bits is not taken for lossless', async () => {
  const f = await open(sound('wav', tones(2), { layout: 'stereo', seconds: 1 }), 'wav'), was = Media.LOSSLESS_AUDIO;
  Media.LOSSLESS_AUDIO = [{ id: 'flac16', label: 'FLAC, 16 bits', args: ['-c:a', 'flac', '-sample_fmt', 's16'] }, was[0]];
  try {
    const r = await Make._internal.bestLossless(engine, { 'in.wav': f.ffInput }, 'in.wav', f.info.streams[0], 1, null, 1);
    assert.deepEqual(r.results.map((x) => x.same), [false, true]);
  } finally { Media.LOSSLESS_AUDIO = was; }
});
