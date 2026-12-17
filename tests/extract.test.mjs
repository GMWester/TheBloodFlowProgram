// Taking media files apart and putting them together (js/media.js, js/make.js) with the
// module's own FFmpeg; the results are checked with the system's ffprobe/ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { load, make, tmp, save, probe, moduleFFmpeg } from './harness.mjs';

load('lib/fflate.js', 'lib/ebml.js', 'lib/bmmf.js', 'js/engine.js', 'js/media.js', 'js/make.js');
const { Media, Make, BMMF, Engine } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };

const FONT = '/usr/share/fonts/truetype/crosextra/Caladea-Regular.ttf';
const srtFile = tmp('srt');
writeFileSync(srtFile, '1\n00:00:00,500 --> 00:00:01,500\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nWorld\n');
const rich = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3',
  '-i', srtFile, '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a:0', 'aac', '-c:a:1', 'libopus', '-c:s', 'srt',
  '-metadata:s:a:1', 'language=deu', '-metadata:s:a:1', 'title=Director', '-disposition:a:1', 'comment', '-metadata:s:s:0', 'language=eng', '-attach', FONT, '-metadata:s:t', 'mimetype=font/ttf',
  '-metadata', 'title=Rich']);
const srtBytes = new Uint8Array(readFileSync(srtFile));

/** One hash of everything a stream decodes to, however it is cut into frames. */
function wholeHash(bytes, ext, spec, fmt) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', f, '-map', '0:' + spec].concat(fmt || [], ['-f', 'md5', '-']), { encoding: 'utf8' });
  return /MD5=([0-9a-f]{32})/.exec(r.stdout)[1];
}
async function info(bytes, name) { const r = await engine.run(['-hide_banner', '-i', name], { [name]: bytes }); return Media.parse(r.log); }
async function extract(bytes, s, choice, ext) {
  const out = 'out.' + ext, r = await engine.run(Media.extract(s, choice, 'in.mkv', out), { 'in.mkv': bytes }, { read: [out] });
  assert.equal(r.code, 0, r.log.slice(-500));
  return r.files[out];
}
function decodedHashes(bytes, ext, spec, fmt) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', f, '-map', '0:' + spec].concat(fmt || [], ['-f', 'framemd5', '-']), { encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.stdout.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim());
}

test('Media.parse sees every part', async () => {
  const i = await info(rich, 'in.mkv');
  assert.deepEqual(i.streams.map((s) => s.type), ['video', 'audio', 'audio', 'subtitle', 'attachment']);
  assert.equal(i.streams[0].width, 320);
  assert.equal(i.streams[0].pixfmt, 'yuv420p');
  assert.equal(i.streams[2].language, 'deu');
  assert.equal(i.streams[2].title, 'Director');
  assert.equal(i.streams[2].disposition.comment, true);
  assert.equal(i.streams[4].filename, 'Caladea-Regular.ttf');
  assert.equal(i.metadata.title, 'Rich');
  assert.ok(Math.abs(i.duration - 3) < 0.1);
});

test('the parts come out in the formats chosen', async () => {
  const i = await info(rich, 'in.mkv'), [v, a1, a2, s] = i.streams;
  const opus = await extract(rich, a2, 'same', 'opus');
  const po = probe(opus, 'opus');
  assert.equal(po.streams[0].codec_name, 'opus');
  assert.equal(po.streams.length, 1);
  const m4a = await extract(rich, a1, 'same', 'm4a');
  assert.equal(probe(m4a, 'm4a').streams[0].codec_name, 'aac');
  const srt = new TextDecoder().decode(await extract(rich, s, 'srt', 'srt'));
  // the file's own timeline (FFmpeg moved everything 23 ms later for the AAC encoder's delay)
  const native = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', save(rich, 'mkv'), '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' }).stdout;
  assert.equal(srt, native);
  assert.match(srt, /Hello[\s\S]*World/);
  const vtt = new TextDecoder().decode(await extract(rich, s, 'vtt', 'vtt'));
  assert.match(vtt, /^WEBVTT/);
  const ass = new TextDecoder().decode(await extract(rich, s, 'ass', 'ass'));
  assert.match(ass, /Dialogue: .*World/);
  assert.equal(Media.srtToText(srt), 'Hello\n\nWorld\n');
  const raw = await extract(rich, v, 'raw', 'h264');
  assert.deepEqual([raw[0], raw[1], raw[2], raw[3]], [0, 0, 0, 1], 'Annex B');
  const mkv = await extract(rich, v, 'mkv', 'mkv');
  assert.deepEqual(decodedHashes(mkv, 'mkv', 'v:0'), decodedHashes(rich, 'mkv', 'v:0'), 'the video is the same, frame for frame');
  const wav = await extract(rich, a1, 'to-wav', 'wav');
  assert.equal(probe(wav, 'wav').streams[0].codec_name, 'pcm_s16le');
});

test('chapters as text in the usual forms', () => {
  const i = { name: 'x.mkv', chapters: [{ start: 0, end: 61.5, title: 'One' }, { start: 61.5, end: 120, title: 'Two & three' }] };
  assert.equal(Media.chaptersAs(i, 'ogm'), 'CHAPTER01=00:00:00.000\nCHAPTER01NAME=One\nCHAPTER02=00:01:01.500\nCHAPTER02NAME=Two & three\n');
  assert.match(Media.chaptersAs(i, 'xml'), /<ChapterString>Two &amp; three<\/ChapterString>/);
  assert.match(Media.chaptersAs(i, 'ffmetadata'), /\[CHAPTER\]\nTIMEBASE=1\/1000\nSTART=61500\nEND=120000\ntitle=Two & three/);
  assert.match(Media.chaptersAs(i, 'cue'), /TRACK 02 AUDIO\n {4}TITLE "Two & three"\n {4}INDEX 01 01:01:37/);
});

test('parts of several files put together, with names, languages and flags', async () => {
  const i = await info(rich, 'a.mkv');
  const plan = { inputs: ['a.mkv', 'subs.srt'], container: 'mkv', out: 'out.mkv', chaptersFrom: -1, metadataFrom: -1, title: 'Together',
    tracks: [{ input: 0, stream: 0, type: 'video', codec: 'h264', title: 'Picture', language: 'und', flags: { default: true } },
      { input: 0, stream: 2, type: 'audio', codec: 'opus', title: 'Commentary', language: 'deu', flags: { comment: true } },
      { input: 1, stream: 0, type: 'subtitle', codec: 'subrip', title: 'English', language: 'eng', flags: { forced: true }, delay: 1 }],
    attachments: [{ name: 'font.ttf', filename: 'Caladea-Regular.ttf', mime: 'font/ttf' }] };
  const m = Media.merge(plan);
  const r = await engine.run(m.args, { 'a.mkv': rich, 'subs.srt': srtBytes, 'font.ttf': new Uint8Array(readFileSync(FONT)) }, { read: ['out.mkv'] });
  assert.equal(r.code, 0, r.log.slice(-800));
  const p = probe(r.files['out.mkv'], 'mkv');
  assert.deepEqual(p.streams.map((s) => s.codec_type), ['video', 'audio', 'subtitle', 'attachment']);
  assert.equal(p.streams[1].tags.title, 'Commentary');
  assert.equal(p.streams[1].tags.language, 'deu');
  assert.equal(p.streams[1].disposition.comment, 1);
  assert.equal(p.streams[2].disposition.forced, 1);
  assert.equal(p.format.tags.title, 'Together');
  const subs = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', save(r.files['out.mkv'], 'mkv'), '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' }).stdout;
  const first = /00:00:(\d\d),(\d{3}) -->/.exec(subs);
  // 0.5 s + the 1 s delay, within the other file's own start offset (a few ms)
  assert.ok(first && Math.abs(+first[1] + first[2] / 1000 - 1.5) < 0.05, 'the subtitles are 1 s later: ' + subs.split('\n')[1]);
  // and as MP4: subtitles become mov_text
  const r2 = await engine.run(Media.merge(Object.assign({}, plan, { container: 'mp4', out: 'out.mp4' })).args, { 'a.mkv': rich, 'subs.srt': srtBytes, 'font.ttf': new Uint8Array(readFileSync(FONT)) }, { read: ['out.mp4'] });
  assert.equal(r2.code, 0, r2.log.slice(-800));
  assert.deepEqual(probe(r2.files['out.mp4'], 'mp4').streams.map((s) => s.codec_name), ['h264', 'opus', 'mov_text']);
});

test('a .bmmf from uncompressed video and sound is much smaller and loses nothing', async () => {
  const raw = make('nut', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', '-c:v', 'rawvideo', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le']);
  const i = await info(raw, 'raw.nut');
  const plan = { inputs: ['raw.nut'], chaptersFrom: -1, metadataFrom: -1, tracks: [
    { input: 0, stream: 0, type: 'video', codec: 'rawvideo', title: 'Picture', language: 'und', flags: { default: true } },
    { input: 0, stream: 1, type: 'audio', codec: 'pcm_s16le', title: 'Sound', language: 'eng', flags: { default: true } }] };
  const res = await Make.bmmf({ engine, inputs: { 'raw.nut': raw }, plan, infos: [i], trialSeconds: 1 });
  assert.ok(res.bytes.length < raw.length / 5, res.bytes.length + ' vs ' + raw.length + '\n' + res.report.join('\n'));
  assert.match(res.report[0], /^Picture: rawvideo packed as/, res.report.join('\n'));
  assert.match(res.report[1], /^Sound: pcm_s16le packed as (FLAC|WavPack|TTA)/, res.report.join('\n'));
  const rd = { size: res.bytes.length, read: (a, b) => Promise.resolve(res.bytes.subarray(a, b)), readSync: (a, b) => res.bytes.subarray(a, b) };
  const view = await BMMF.matroskaView(rd), mkv = view.readSync(0, view.size);
  assert.deepEqual(decodedHashes(mkv, 'mkv', 'v:0', ['-pix_fmt', 'yuv420p']), decodedHashes(raw, 'nut', 'v:0', ['-pix_fmt', 'yuv420p']), 'every frame is the same');
  assert.equal(wholeHash(mkv, 'mkv', 'a:0', ['-c:a', 'pcm_s16le']), wholeHash(raw, 'nut', 'a:0', ['-c:a', 'pcm_s16le']), 'every sample is the same');
});

test('sound that is already packed as small as it gets is kept as it is', async () => {
  const flac = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000', '-c:a', 'flac', '-compression_level', '12', '-exact_rice_parameters', '1']);
  const i = await info(flac, 'in.mka');
  const plan = { inputs: ['in.mka'], chaptersFrom: -1, metadataFrom: -1, tracks: [{ input: 0, stream: 0, type: 'audio', codec: 'flac', title: 'Song', language: 'eng', flags: { default: true } }] };
  const res = await Make.bmmf({ engine, inputs: { 'in.mka': flac }, plan, infos: [i], trialSeconds: 1 });
  assert.match(res.report[0], /^Song: kept exactly as it is \(flac, \d+ KB on the sample; no smaller lossless packing found/, res.report.join('\n'));
});

test('a packing that would take too long for the whole stream is not used', async () => {
  const raw = make('wav', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'pcm_s16le']);
  const i = await info(raw, 'in.wav');
  // as if the sound were 200 s long and WavPack packed one second of it in 1.5 s
  const slow = { run: (a, f, o) => engine.run(a, f, o).then((r) => a.includes('wavpack') && a.includes('-t') ? new Promise((ok) => setTimeout(() => ok(r), 1500)) : r), lastError: engine.lastError };
  const plan = { inputs: ['in.wav'], chaptersFrom: -1, metadataFrom: -1, tracks: [{ input: 0, stream: 0, type: 'audio', codec: 'pcm_s16le', title: 'Long', language: 'eng', flags: {} }] };
  const res = await Make.bmmf({ engine: slow, inputs: { 'in.wav': raw }, plan, infos: [Object.assign({}, i, { duration: 200 })], trialSeconds: 1 });
  assert.match(res.report[0], /WavPack \d+ KB \(would take about [3-9] min here, not used\)/, res.report.join('\n'));
  assert.doesNotMatch(res.report[0], /packed as WavPack/);
  assert.match(res.report[0], /packed as (FLAC|TTA)/);
});
