// Matroska reading and writing (lib/ebml.js) and the .bmmf format (lib/bmmf.js): every packet,
// track, attachment, chapter and tag of a rich MKV goes through them unchanged, checked with the
// system's ffmpeg (packet hashes with -c copy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { load, make, tmp, save, probe } from './harness.mjs';

load('lib/fflate.js', 'lib/ebml.js', 'lib/bmmf.js');
const { Matroska, BMMF } = globalThis;

const FONT = '/usr/share/fonts/truetype/crosextra/Caladea-Regular.ttf';
const srt = tmp('srt'), ass = tmp('ass'), meta = tmp('txt');
writeFileSync(srt, '1\n00:00:00,500 --> 00:00:01,500\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nWorld\n');
writeFileSync(ass, '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Caladea,24,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.50,0:00:01.50,Default,,0,0,0,,こんにちは\nDialogue: 0,0:00:02.00,0:00:02.80,Default,,0,0,0,,{\\b1}さようなら\n');
writeFileSync(meta, ';FFMETADATA1\ntitle=Rich test\nartist=BloodFlow\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=Start\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=3000\ntitle=End\n');
const rich = make('mkv', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3',
  '-i', srt, '-i', ass, '-i', meta, '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3', '-map', '4', '-map_metadata', '5', '-map_chapters', '5',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a:0', 'aac', '-c:a:1', 'libopus', '-c:s:0', 'srt', '-c:s:1', 'ass',
  '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Main', '-metadata:s:a:1', 'language=deu', '-metadata:s:a:1', 'title=Director', '-disposition:a:1', 'comment',
  '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=jpn', '-disposition:s:1', 'forced', '-attach', FONT, '-metadata:s:t', 'mimetype=font/ttf']);

function readerOf(bytes) { return { size: bytes.length, read: (a, b) => Promise.resolve(bytes.subarray(a, b)), readSync: (a, b) => bytes.subarray(a, b) }; }
/** ffmpeg's hash of every packet (data, times, flags) of every stream, read without decoding. */
function packetHashes(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', f, '-map', '0', '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.stderr.trim(), '', 'ffmpeg reads it without errors');
  return r.stdout.split('\n').filter((l) => l && l[0] !== '#');
}
function packetsPerStream(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,nb_read_packets', '-of', 'csv=p=0', f], { encoding: 'utf8' });
  // attachments (fonts) are streams without packets
  return r.stdout.trim().split('\n').map((l) => l.split(',')).filter((x) => x[0] !== 'attachment').map((x) => +x[1]);
}

test('Matroska.read finds every track, packet, attachment, chapter and tag', async () => {
  const m = await Matroska.read(readerOf(rich));
  assert.deepEqual(m.tracks.map((t) => t.type), ['video', 'audio', 'audio', 'subtitle', 'subtitle']);
  assert.deepEqual(m.tracks.map((t) => t.codecId), ['V_MPEG4/ISO/AVC', 'A_AAC', 'A_OPUS', 'S_TEXT/UTF8', 'S_TEXT/ASS']);
  const a2 = m.tracks[2];
  assert.equal(a2.language, 'deu'); assert.equal(a2.name, 'Director'); assert.equal(a2.flags.commentary, true);
  assert.equal(m.tracks[4].flags.forced, true);
  assert.equal(m.tracks[0].video.width, 320);
  assert.equal(m.tracks[1].audio.channels, 1);
  assert.equal(m.attachments.length, 1);
  assert.equal(m.attachments[0].name, 'Caladea-Regular.ttf');
  assert.deepEqual(m.attachments[0].data, new Uint8Array(readFileSync(FONT)));
  assert.deepEqual(m.chapters.editions[0].chapters.map((c) => [c.title, c.start, c.end]), [['Start', 0, 1.5], ['End', 1.5, 3]]);
  assert.equal(m.info.title, 'Rich test');
  assert.equal(m.tags.find((t) => !t.target).values.ARTIST, 'BloodFlow');
  const counts = m.tracks.map((t) => 0);
  for await (const p of Matroska.packets(readerOf(rich), m)) counts[p.track]++;
  assert.deepEqual(counts, packetsPerStream(rich, 'mkv'));
});

test('Matroska.write makes a file ffmpeg reads exactly like the original', async () => {
  const m = await Matroska.read(readerOf(rich));
  const packets = [];
  for await (const p of Matroska.packets(readerOf(rich), m)) packets.push(p);
  const out = Matroska.write(m, packets);
  assert.deepEqual(packetHashes(out, 'mkv'), packetHashes(rich, 'mkv'));
  const info = probe(out, 'mkv');
  assert.equal(info.streams.find((s) => s.codec_type === 'attachment').tags.filename, 'Caladea-Regular.ttf');
  assert.equal(info.format.tags.title, 'Rich test');
});

test('a .bmmf made from the MKV holds everything, smaller, and reads back as the same packets', async () => {
  const bm = await BMMF.fromMatroska(readerOf(rich), { writer: 'tests' });
  assert.equal(String.fromCharCode(...bm.subarray(1, 5)), 'BMMF');
  assert.ok(bm.length < rich.length, bm.length + ' < ' + rich.length);
  const f = await BMMF.read(readerOf(bm));
  assert.equal(f.tracks.length, 5);
  assert.equal(f.tracks[2].flags.commentary, true);
  assert.equal(f.tracks[4].language, 'jpn');
  assert.equal(f.attachments[0].name, 'Caladea-Regular.ttf');
  assert.deepEqual(await BMMF.attachment(readerOf(bm), f, 0), new Uint8Array(readFileSync(FONT)));
  assert.deepEqual(f.chapters.editions[0].chapters.map((c) => c.title), ['Start', 'End']);
  assert.equal(f.title, 'Rich test');
  assert.equal(f.tags.find((t) => !t.target).values.ARTIST, 'BloodFlow');
  // what FFmpeg reads through the virtual Matroska view is packet for packet the original
  const view = await BMMF.matroskaView(readerOf(bm));
  const virtual = view.readSync(0, view.size);
  assert.equal(virtual.length, view.size);
  assert.deepEqual(packetHashes(virtual, 'mkv'), packetHashes(rich, 'mkv'));
});

test('the virtual view can be read in small pieces in any order', async () => {
  const bm = await BMMF.fromMatroska(readerOf(rich), {});
  const view = await BMMF.matroskaView(readerOf(bm));
  const whole = view.readSync(0, view.size);
  for (const [a, n] of [[0, 1], [5, 100], [1000, 4096], [view.size - 77, 77], [12345, 54321]]) {
    assert.deepEqual(view.readSync(a, Math.min(view.size, a + n)), whole.subarray(a, Math.min(view.size, a + n)));
  }
});

test('BMMF.verify finds where a file is damaged', async () => {
  const bm = await BMMF.fromMatroska(readerOf(rich), {});
  assert.deepEqual((await BMMF.verify(readerOf(bm))).damaged, []);
  const b = new Uint8Array(bm);
  b[Math.floor(b.length * 0.6)] ^= 0xff;
  const v = await BMMF.verify(readerOf(b));
  assert.equal(v.damaged.length, 1);
  assert.match(v.damaged[0].what, /pictures and sound|packets|cluster/);
});

test('a sound file with synced lyrics is a .bmmf too', async () => {
  const lrc = tmp('vtt');
  writeFileSync(lrc, 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<00:00:00.000>Hel<00:00:00.500>lo\n\n00:00:01.000 --> 00:00:02.000\nworld\n');
  const song = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-i', lrc, '-map', '0:a', '-map', '1', '-c:a', 'flac', '-c:s', 'webvtt', '-metadata:s:s:0', 'title=Lyrics']);
  const bm = await BMMF.fromMatroska(readerOf(song), { roles: { 1: { lyrics: true } } });
  const f = await BMMF.read(readerOf(bm));
  assert.deepEqual(f.tracks.map((t) => t.type), ['audio', 'subtitle']);
  assert.equal(f.tracks[1].flags.lyrics, true);
  assert.equal(f.kind, 'sound');
  const view = await BMMF.matroskaView(readerOf(bm));
  assert.deepEqual(packetHashes(view.readSync(0, view.size), 'mkv'), packetHashes(song, 'mka'));
});
