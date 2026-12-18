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

test('a recording that stopped before it was finished reads up to its last whole cluster', async () => {
  const bm = await BMMF.fromMatroska(readerOf(rich), { clusterSeconds: 0.5 });
  const whole = await BMMF.read(readerOf(bm));
  assert.equal(whole.complete, true);
  const cut = bm.subarray(0, Math.floor(bm.length * 0.7));
  const f = await BMMF.read(readerOf(cut));
  assert.equal(f.complete, false);
  assert.ok(f.clusters.length > 0 && f.clusters.length < whole.clusters.length, f.clusters.length + ' of ' + whole.clusters.length);
  assert.deepEqual(f.clusters.map((c) => c.at), whole.clusters.slice(0, f.clusters.length).map((c) => c.at));
  const view = await BMMF.matroskaView(readerOf(cut));
  const got = packetHashes(view.readSync(0, view.size), 'mkv');
  assert.ok(got.length > 0 && got.length < packetHashes(rich, 'mkv').length);
});

test('parts and packet flags from newer versions are not misread', async () => {
  const { chunk, clusterTable, pack, W } = BMMF._internal;
  // a packet with a flag this version does not know
  const table = W().u(1).s(0).u(1).u(1).s(0).u(0).u(3).u(3).u(0).s(0).u(1024).u(3).u(0).done();
  const tb = pack(table, 'deflate');
  const payload = new Uint8Array([...W().u(tb.method).u(tb.data.length).done(), ...tb.data, 1, 2, 3]);
  assert.throws(() => clusterTable(payload), /newer packet flags/);
  // a cluster table of a newer layout
  const t2 = pack(W().u(2).s(0).u(0).u(0).done(), 'deflate');
  assert.throws(() => clusterTable(new Uint8Array([...W().u(t2.method).u(t2.data.length).done(), ...t2.data])), /newer cluster layout/);
  // an unknown part in a file without an end: skipped, unless it is marked critical
  const bm = await BMMF.fromMatroska(readerOf(rich), { clusterSeconds: 0.5 });
  const whole = await BMMF.read(readerOf(bm));
  const n = whole.clusters.length - 1, at = whole.clusters[0].at, end = whole.clusters[n].at;
  assert.ok(n >= 2, n + ' clusters');
  const withPart = (critical) => new Uint8Array([...bm.subarray(0, at), ...chunk('ZZZZ', new Uint8Array([1, 2, 3]), { critical }), ...bm.subarray(at, end)]);
  assert.equal((await BMMF.read(readerOf(withPart(false)))).clusters.length, n);
  assert.equal((await BMMF.read(readerOf(withPart(true)))).clusters.length, 0);
});

test('music with its stems: every sound track says which part it is', async () => {
  const song = make('mka', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=110:duration=1', '-map', '0:a', '-map', '1:a', '-c:a', 'flac']);
  const bm = await BMMF.fromMatroska(readerOf(song), { roles: { 0: { stem: 'vocals' }, 1: { stem: 'bass' } } });
  const f = await BMMF.read(readerOf(bm));
  assert.deepEqual(f.tracks.map((t) => t.flags.stem), ['vocals', 'bass']);
  assert.equal(f.kind, 'sound');
});

test('attachments are found whatever size the head packs to', async () => {
  const font = new Uint8Array(readFileSync(FONT)), cover = new Uint8Array(3000).map((_, i) => (i * 7) & 255);
  for (let k = 0; k < 40; k++) {
    const created = new Date(Date.UTC(2026, 0, 1) + k * 1234567).toISOString();
    const w = BMMF.Writer({ title: 'T'.repeat(k), created, timestampScale: 1e6, tracks: [{ number: 1, uid: 1, type: 'audio', codecId: 'A_PCM/INT/LIT', audio: { rate: 8000, channels: 1, bitDepth: 16 } }],
      attachments: [{ name: 'a.ttf', mime: 'font/ttf', data: font }, { name: 'cover.png', mime: 'image/png', data: cover }] }, {});
    const bytes = new Uint8Array([...w.start(), ...w.cluster([{ track: 0, time: 0, key: true, data: new Uint8Array(160) }]), ...w.finish()]);
    const f = await BMMF.read(readerOf(bytes));
    assert.deepEqual(await BMMF.attachment(readerOf(bytes), f, 0), font, 'font, try ' + k);
    assert.deepEqual(await BMMF.attachment(readerOf(bytes), f, 1), cover, 'cover, try ' + k);
  }
});

test('a cut-off or damaged .bmmf is rebuilt from what is readable', async () => {
  const bm = await BMMF.fromMatroska(readerOf(rich), { clusterSeconds: 0.5, roles: { 3: { lyrics: true } } });
  const whole = await BMMF.read(readerOf(bm));
  // cut off: no index, no end
  const cut = bm.slice(0, Math.floor(bm.length * 0.8));
  const r1 = await BMMF.rebuild(readerOf(cut));
  assert.equal(r1.finished, true);
  const f1 = await BMMF.read(readerOf(r1.bytes));
  assert.equal(f1.complete, true);
  assert.ok(f1.clusters.length > 0);
  assert.equal(f1.tracks[3].flags.lyrics, true, 'the roles stay');
  assert.equal(f1.attachments.length, 1, 'the font stays');
  assert.deepEqual((await BMMF.verify(readerOf(r1.bytes))).damaged, []);
  // a damaged cluster in the middle: left out, the rest kept
  const dam = bm.slice();
  const c = whole.clusters[1];
  dam[c.at + 40] ^= 0xff;
  const r2 = await BMMF.rebuild(readerOf(dam));
  assert.equal(r2.dropped, 1);
  const f2 = await BMMF.read(readerOf(r2.bytes));
  assert.equal(f2.clusters.length >= whole.clusters.length - 1, true);
  const v2 = await BMMF.matroskaView(readerOf(r2.bytes));
  packetHashes(v2.readSync(0, v2.size), 'mkv'); // ffmpeg reads it without an error
});

test('LZMA-packed parts read with the XZ decoder where LZMA-JS is not loaded', async () => {
  load('lib/lzma.js', 'lib/xz.js');
  const { LZMA, XZ } = globalThis;
  assert.ok(LZMA && XZ, 'both loaded');
  // what LZMA-JS packs, the XZ decoder unpacks
  const text = new TextEncoder().encode(JSON.stringify({ tracks: Array.from({ length: 40 }, (_, i) => ({ index: i, name: 'Track ' + i, codecId: 'A_FLAC' })) }));
  const packed = LZMA.compress(text, 9), bytes = Uint8Array.from(packed, (x) => x & 255);
  assert.deepEqual(XZ.lzma(bytes), text);
  // a whole .bmmf whose head and attachments LZMA packed, read without LZMA-JS
  const bm = await BMMF.fromMatroska(readerOf(rich), {});
  assert.equal(String.fromCharCode(...bm.subarray(8, 12)), 'HEAD');
  assert.equal(bm[13], 2, 'the head is LZMA-packed (smaller than zlib here)');
  delete globalThis.LZMA;
  try {
    const f = await BMMF.read(readerOf(bm));
    assert.equal(f.tracks.length, 5);
    assert.deepEqual(await BMMF.attachment(readerOf(bm), f, 0), new Uint8Array(readFileSync(FONT)));
  } finally { globalThis.LZMA = LZMA; }
});
