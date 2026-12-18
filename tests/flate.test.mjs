// js/flate.js: CRC-32 and a streaming inflate that says where a deflate stream ends (ZIP entries
// with their sizes after the data, gzip members one after another).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, bytesOf, concat } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js');
const { Flate, fflate } = globalThis;

/** A file read in ranges, as the repairs get it. */
function fileOf(bytes) {
  return { name: 'x', size: bytes.length, read: (a, b) => Promise.resolve(bytes.slice(a, Math.min(b, bytes.length))) };
}
const ORIGINAL = new Uint8Array(300000).map((_, i) => (i * 7 + (i >> 9) + ((i * i) >> 13)) & 255);

test('crc32 of "123456789" is 0xCBF43926, and it continues over pieces', () => {
  const b = bytesOf('123456789');
  assert.equal(Flate.crc32(b), 0xcbf43926);
  assert.equal(Flate.crc32(b.subarray(4), Flate.crc32(b.subarray(0, 4))), 0xcbf43926);
  assert.equal(Flate.crc32(new Uint8Array(0)), 0);
});

test('the end of a deflate stream is found at every level and piece size', async () => {
  const tail = new Uint8Array(37).fill(0x5a);
  for (const level of [0, 1, 6, 9]) {
    const def = fflate.deflateSync(ORIGINAL, { level });
    const all = concat(new Uint8Array(11), def, tail);
    for (const piece of [1, 4096, 4 << 20]) {
      if (piece === 1 && level === 0) continue; // 300 000 one-byte reads say nothing more
      const r = await Flate.inflateRange(fileOf(all), 11, { piece });
      assert.equal(r.ok, true, `level ${level}, pieces of ${piece}: ${r.error}`);
      assert.equal(r.end, 11 + def.length, `level ${level}, pieces of ${piece}`);
      assert.equal(r.size, ORIGINAL.length);
      assert.equal(r.crc, Flate.crc32(ORIGINAL));
    }
  }
});

test('a cut-off stream says cut off', async () => {
  const def = fflate.deflateSync(ORIGINAL, { level: 6 });
  const r = await Flate.inflateRange(fileOf(def.slice(0, Math.floor(def.length * 0.6))), 0, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, 'cut off');
  assert.ok(r.size > 0);
});

test('a damaged stream says damaged, or unpacks to something that fails its checksum', async () => {
  // damage inside a block often still decodes: then only the size and CRC tell (callers compare them)
  const def = fflate.deflateSync(ORIGINAL, { level: 6 });
  const bad = def.slice();
  bad.fill(0xff, Math.floor(bad.length / 2), Math.floor(bad.length / 2) + 64);
  const r = await Flate.inflateRange(fileOf(bad), 0, {});
  assert.ok(!r.ok || r.crc !== Flate.crc32(ORIGINAL) || r.size !== ORIGINAL.length, JSON.stringify(r));
  // a block of a type that does not exist cannot be unpacked at all
  const r1 = await Flate.inflateRange(fileOf(new Uint8Array([0x07, 1, 2, 3, 4])), 0, {});
  assert.equal(r1.ok, false);
  assert.equal(r1.error, 'damaged');
  // a stream that ends where it should not is damaged too
  const odd = concat(fflate.deflateSync(ORIGINAL.subarray(0, 1000)), new Uint8Array(10));
  const r2 = await Flate.inflateRange(fileOf(odd), 0, { to: 5 });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'cut off', 'the end it may read is before the end of the stream');
});

test('onData gets exactly the inflated bytes', async () => {
  const def = fflate.deflateSync(ORIGINAL, { level: 9 });
  const parts = [];
  const r = await Flate.inflateRange(fileOf(def), 0, { piece: 7000, onData: (c) => parts.push(c.slice()) });
  assert.equal(r.ok, true);
  assert.deepEqual(concat(...parts), ORIGINAL);
});

test('crcRange reads stored data in pieces', async () => {
  const all = concat(new Uint8Array(5), ORIGINAL, new Uint8Array(9));
  const r = await Flate.crcRange(fileOf(all), 5, 5 + ORIGINAL.length, { piece: 65536 });
  assert.equal(r.size, ORIGINAL.length);
  assert.equal(r.crc, Flate.crc32(ORIGINAL));
});
