// Repairing MP4, MOV and M4A files (js/repair-mp4.js): every test damages a good file the way
// real files get damaged, checks that a strict player (the system's ffmpeg, which reads files
// the way VLC does) rejects or mis-reads it, and that the repaired file plays without a single
// complaint, with the same pictures as the good file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, playErrors, frameHashes, probe, concat, bytesOf, setU32, u32 } from './harness.mjs';
import { find, children, chunkOffsets, sampleSizes, trackOf, insertAt, rename } from './mp4util.mjs';

load('js/repair-mp4.js');
const { RepairMP4 } = globalThis;

/** What the module hands the repair: a reader over the file. */
export function readerOf(bytes) {
  const blob = new Blob([bytes]);
  return { size: bytes.length, read: (a, b) => Promise.resolve(bytes.subarray(a, b)), slice: (a, b) => blob.slice(a, b) };
}
/** The repaired file's bytes. */
export async function output(r) { return new Uint8Array(await new Blob(r.parts).arrayBuffer()); }

const CLIP = ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-b:a', '64k'];
const atEnd = make('mp4', CLIP);                                  // ftyp, free, mdat, moov (cameras and phones)
const atFront = make('mp4', [...CLIP, '-movflags', '+faststart']); // ftyp, moov, free, mdat (web files)
const goodFrames = frameHashes(atEnd, 'mp4');

function copy(b) { return new Uint8Array(b); }
function top(b, type) { return children(b).find((x) => x.type === type); }

async function repaired(bytes, ext = 'mp4') {
  const r = await RepairMP4.repair(readerOf(bytes), { name: 'video.' + ext });
  assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed }));
  const out = await output(r);
  assert.equal(playErrors(out, ext), '', 'the repaired file plays without errors');
  return { r, out };
}

test('a size of the media data that is too small (moov not found)', async () => {
  const b = copy(atEnd), m = top(b, 'mdat');
  setU32(b, m.start, Math.floor(m.size / 2));
  assert.match(playErrors(b, 'mp4'), /moov atom not found/);
  const { r, out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
  assert.ok(r.fixed.length > 0);
});

test('a media data size of 0 before the table of contents', async () => {
  const b = copy(atEnd), m = top(b, 'mdat');
  setU32(b, m.start, 0);
  assert.match(playErrors(b, 'mp4'), /moov atom not found/);
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('a media data size larger than the file', async () => {
  const b = copy(atEnd), m = top(b, 'mdat');
  setU32(b, m.start, m.size * 3);
  assert.match(playErrors(b, 'mp4'), /moov atom not found/);
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('junk before the start of the file', async () => {
  const junk = new Uint8Array(1024).map((_, i) => (i * 37) & 255);
  const b = concat(junk, atEnd);
  assert.match(playErrors(b, 'mp4'), /moov atom not found/);
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('the pictures and sound moved, the table of contents not updated (an inserted box)', async () => {
  const moov = top(atFront, 'moov');
  const pad = concat(new Uint8Array([0, 0, 7, 208]), bytesOf('free'), new Uint8Array(1992));
  const b = insertAt(atFront, moov.start + moov.size, pad);
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { r, out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
  assert.ok(r.fixed.some((t) => /moved|offset|position/i.test(t)), r.fixed.join('; '));
});

test('a cut-off download keeps everything up to the cut', async () => {
  const b = atFront.slice(0, Math.floor(atFront.length * 0.6));
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { r, out } = await repaired(b);
  const frames = frameHashes(out, 'mp4');
  assert.ok(frames.length >= goodFrames.length * 0.45 && frames.length < goodFrames.length, frames.length + ' frames');
  assert.deepEqual(frames, goodFrames.slice(0, frames.length));
  assert.ok(r.lost.length > 0, 'says what was lost');
});

test('tracks marked as switched off are switched on (VLC skips them)', async () => {
  const b = copy(atEnd);
  for (let i = 0; i < 2; i++) { const t = find(b, `moov/trak[${i}]/tkhd`); b[t.start + 11] = 0; }
  const { out } = await RepairMP4.repair(readerOf(b), { name: 'v.mp4' }).then(async (r) => ({ r, out: await output(r) }));
  for (let i = 0; i < 2; i++) { const t = find(out, `moov/trak[${i}]/tkhd`); assert.equal(out[t.start + 11] & 1, 1, 'track ' + i + ' enabled'); }
  assert.equal(playErrors(out, 'mp4'), '');
});

/** Video samples with Annex B start codes in place of their 4-byte lengths (some recorders). */
function startCodes(src) {
  const b = copy(src), v = trackOf(b, 'vide');
  const sizes = sampleSizes(b, v), { offsets } = chunkOffsets(b, v);
  const stsc = find(b, `moov/trak[${v}]/mdia/minf/stbl/stsc`), n = u32(b, stsc.start + 12), runs = [];
  for (let i = 0; i < n; i++) runs.push([u32(b, stsc.start + 16 + i * 12), u32(b, stsc.start + 20 + i * 12)]);
  let s = 0;
  for (let c = 0; c < offsets.length; c++) {
    let per = runs[0][1];
    for (const [first, k] of runs) if (c + 1 >= first) per = k;
    let p = offsets[c];
    for (let j = 0; j < per && s < sizes.length; j++, s++) {
      const end = p + sizes[s];
      let q = p;
      while (q < end) { const len = u32(b, q); setU32(b, q, 1); q += 4 + len; }
      p = end;
    }
  }
  return b;
}

test('start codes in place of lengths in the video (Windows plays it, others do not)', async () => {
  const b = startCodes(atEnd);
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { r, out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
  assert.ok(r.fixed.some((t) => /start code/i.test(t)), r.fixed.join('; '));
});

test('a wrong length size in the codec description', async () => {
  const b = copy(atEnd), v = trackOf(b, 'vide'), c = find(b, `moov/trak[${v}]/mdia/minf/stbl/stsd/avc1/avcC`);
  b[c.start + 8 + 4] = 0xfd; // lengthSizeMinusOne 1 (2-byte lengths) while the data uses 4
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('no codec description, parameter sets only inside the video', async () => {
  const src = make('mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-x264-params', 'repeat-headers=1']);
  const good = frameHashes(src, 'mp4');
  const b = copy(src), c = find(b, 'moov/trak[0]/mdia/minf/stbl/stsd/avc1/avcC');
  rename(b, c, 'free');
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { r, out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), good);
  assert.ok(r.fixed.some((t) => /codec description|parameter/i.test(t)), r.fixed.join('; '));
});

test('a time scale of 0 and frames without durations', async () => {
  const b = copy(atEnd), v = trackOf(b, 'vide');
  const mdhd = find(b, `moov/trak[${v}]/mdia/mdhd`);
  setU32(b, mdhd.start + 20, 0);
  const stts = find(b, `moov/trak[${v}]/mdia/minf/stbl/stts`), n = u32(b, stts.start + 12);
  for (let i = 0; i < n; i++) setU32(b, stts.start + 20 + i * 8, 0);
  const { out } = await repaired(b);
  const info = probe(out, 'mp4'), vs = info.streams.find((s) => s.codec_type === 'video');
  assert.ok(Math.abs(+vs.duration - 3) < 0.5, 'video lasts about 3 s: ' + vs.duration);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('an information box that runs past the end of the table of contents', async () => {
  const meta = concat(new Uint8Array([0, 0, 0, 40]), bytesOf('udta'), new Uint8Array([0, 0, 0x7f, 0xff]), bytesOf('meta'), new Uint8Array(24));
  const src = copy(atEnd), moov = top(src, 'moov');
  const b = concat(src.subarray(0, moov.start), new Uint8Array(4), src.subarray(moov.start + 4), meta);
  setU32(b, moov.start, moov.size + meta.length);
  const { r, out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
  assert.ok(r.fixed.some((t) => /udta/.test(t)), r.fixed.join('; '));
  const udtas = (x) => children(x, top(x, 'moov').start + 8, top(x, 'moov').start + top(x, 'moov').size).filter((c) => c.type === 'udta').length;
  assert.equal(udtas(out), udtas(atEnd), 'only the good file\'s own information box is left');
});

test('an edit list that points past the end of the track', async () => {
  const b = copy(atEnd), v = trackOf(b, 'vide'), elst = find(b, `moov/trak[${v}]/edts/elst`);
  assert.ok(elst, 'the test file has an edit list');
  setU32(b, elst.start + 20, 0x7ffffff0); // media time far beyond the track
  const before = frameHashes(b, 'mp4');
  assert.notEqual(before.length, goodFrames.length, 'players lose the pictures');
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('more sample sizes than stored samples (tables that do not agree)', async () => {
  const b = copy(atEnd), v = trackOf(b, 'vide'), stsz = find(b, `moov/trak[${v}]/mdia/minf/stbl/stsz`);
  const n = u32(b, stsz.start + 16);
  setU32(b, stsz.start + 16, n + 500);
  assert.notEqual(playErrors(b, 'mp4'), '');
  const { out } = await repaired(b);
  assert.deepEqual(frameHashes(out, 'mp4'), goodFrames);
});

test('a sound-only M4A with a wrong media data size', async () => {
  const m4a = make('m4a', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'aac', '-b:a', '64k']);
  const good = frameHashes(m4a, 'm4a', 'a:0');
  const b = copy(m4a), m = top(b, 'mdat');
  setU32(b, m.start, 12);
  assert.notEqual(playErrors(b, 'm4a'), '');
  const { out } = await repaired(b, 'm4a');
  assert.deepEqual(frameHashes(out, 'm4a', 'a:0'), good);
});

test('a QuickTime movie stays a QuickTime movie', async () => {
  const mov = make('mov', CLIP);
  const good = frameHashes(mov, 'mov');
  const b = copy(mov), m = top(b, 'mdat');
  setU32(b, m.start, 0);
  const { out } = await repaired(b, 'mov');
  assert.deepEqual(frameHashes(out, 'mov'), good);
  assert.equal(String.fromCharCode(...out.subarray(8, 12)), 'qt  ');
});

test('with no type box (ftyp) of its own, the brand comes from what is inside, never from the name', async () => {
  const brand = (out) => String.fromCharCode(...out.subarray(8, 12));
  const m4a = make('m4a', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'aac', '-b:a', '64k']);
  // QuickTime says so in its handlers ("mhlr"); MP4 leaves that field empty; sound alone is an M4A
  for (const [src, own, want] of [[make('mov', CLIP), 'mov', 'qt  '], [atEnd, 'mp4', 'isom'], [m4a, 'm4a', 'M4A ']]) {
    for (const name of ['mp4', 'mov', 'm4a', 'dat']) {
      const b = copy(src);
      rename(b, top(b, 'ftyp'), 'free');
      setU32(b, top(b, 'mdat').start, 0);
      const r = await RepairMP4.repair(readerOf(b), { name: 'video.' + name });
      assert.equal(r.status, 'repaired', own + ' named .' + name + ': ' + JSON.stringify({ error: r.error, fixed: r.fixed }));
      const out = await output(r);
      assert.equal(brand(out), want, own + ' named .' + name);
      assert.equal(playErrors(out, own), '');
    }
  }
});

test('a sound file: lengths of samples and position checks still work with several chunks', async () => {
  const b = copy(atEnd);
  const { offsets } = chunkOffsets(b, trackOf(b, 'soun'));
  assert.ok(offsets.length > 1);
  const r = await RepairMP4.repair(readerOf(b), { name: 'video.mp4' });
  assert.equal(r.status, 'fine', 'a good file needs nothing: ' + (r.fixed || []).join('; '));
});

test('protected (DRM) files are not touched', async () => {
  const b = copy(atEnd), v = trackOf(b, 'vide'), e = find(b, `moov/trak[${v}]/mdia/minf/stbl/stsd/avc1`);
  rename(b, e, 'encv');
  const r = await RepairMP4.repair(readerOf(b), { name: 'video.mp4' });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /protect|DRM/i);
});
