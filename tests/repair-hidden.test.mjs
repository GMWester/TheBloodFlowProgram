// Videos hidden behind tiny pictures (js/repair-hidden.js): the pictures are found and taken out,
// and what is left is the video exactly, byte for byte, however the file is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, concat } from './harness.mjs';
import { children } from './mp4util.mjs';

load('js/repair-hidden.js');
const { RepairHidden } = globalThis;

const AV = ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3'];
const PNG1 = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const GIF = make('gif', ['-f', 'lavfi', '-i', 'testsrc2=size=8x8', '-frames:v', '1']);
const TS = make('ts', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-b:a', '64k']);

/** A reader like a BloodFlow document's: ranges only, no slices. */
function docReader(bytes) { return { size: bytes.length, read: (a, b) => Promise.resolve(bytes.slice(a, Math.min(b, bytes.length))) }; }
async function cleaned(bytes, opts) {
  const found = RepairHidden.find(bytes.subarray(0, 1 << 20));
  assert.ok(found, 'found');
  const c = await RepairHidden.clean(docReader(bytes), found, opts);
  return { found, c, bytes: new Uint8Array(await c.blob.arrayBuffer()) };
}

test('a transport stream behind pictures comes out byte for byte, read in small windows', async () => {
  const parts = [];
  let n = 0;
  for (let at = 0; at < TS.length; at += 37 * 188) { parts.push(n % 3 === 2 ? GIF : PNG1, TS.subarray(at, Math.min(TS.length, at + 37 * 188))); n++; }
  for (const window of [3000, 7001, 1 << 20]) {
    const { found, c, bytes } = await cleaned(concat(...parts), { window, look: 2048 });
    assert.deepEqual([found.picture, found.width, found.height, found.media, found.at], ['PNG', 1, 1, 'ts', PNG1.length]);
    assert.equal(c.pictures, n, 'window ' + window);
    assert.deepEqual(c.kinds, ['PNG', 'GIF']);
    assert.ok(Buffer.from(bytes).equals(Buffer.from(TS)), 'window ' + window + ': the stream exactly');
  }
});

test('a fragmented MP4 behind pictures comes out byte for byte', async () => {
  const frag = make('mp4', [...AV, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof']);
  const parts = [];
  for (const bx of children(frag)) { if (bx.type === 'ftyp' || bx.type === 'moof') parts.push(PNG1); parts.push(frag.subarray(bx.start, bx.start + bx.size)); }
  const { found, c, bytes } = await cleaned(concat(...parts), { window: 5000, look: 2048 });
  assert.equal(found.media, 'mp4');
  assert.equal(c.pictures, children(frag).filter((b) => b.type === 'moof').length + 1);
  assert.ok(Buffer.from(bytes).equals(Buffer.from(frag)), 'the MP4 exactly');
});

test('pictures are pictures: nothing found in a real picture, or in a picture with junk after it', () => {
  const png = make('png', ['-f', 'lavfi', '-i', 'testsrc2=size=64x48', '-frames:v', '1']);
  const jpg = make('jpg', ['-f', 'lavfi', '-i', 'testsrc2=size=64x48', '-frames:v', '1']);
  for (const b of [png, jpg, GIF, concat(png, new Uint8Array(4000).fill(0x47))]) assert.equal(RepairHidden.find(b), null);
});

test('only the start of a picture in front: the video is found further on', async () => {
  const { found, bytes } = await cleaned(concat(PNG1.subarray(0, 33), TS));
  assert.equal(found.media, 'ts');
  assert.ok(Buffer.from(bytes).equals(Buffer.from(TS)));
});
