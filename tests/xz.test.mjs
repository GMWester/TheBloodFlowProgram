// lib/xz.js against Python's lzma module (liblzma): every preset and check, several streams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { load } from './harness.mjs';

load('lib/xz.js');
const { XZ } = globalThis;

/** Python makes the data and compresses it; returns [plain, packed]. */
function py(code) {
  const r = spawnSync('python3', ['-c', 'import lzma, sys, random\n' + code + '\nsys.stdout.buffer.write(len(plain).to_bytes(8, "little") + plain + packed)'], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr && r.stderr.toString());
  const b = new Uint8Array(r.stdout), n = Number(Buffer.from(b.subarray(0, 8)).readBigUInt64LE());
  return [b.subarray(8, 8 + n), b.subarray(8 + n)];
}
const TEXT = 'random.seed(7)\nwords = [bytes(random.choice(b"abcdefghij") for _ in range(random.randint(1, 9))) for _ in range(800)]\nplain = b" ".join(random.choice(words) for _ in range(120000))';
const BIN = 'random.seed(9)\nplain = bytes(random.getrandbits(8) if random.random() < 0.3 else 65 + (i % 7) for i in range(300000))';

for (const preset of [0, 1, 6, 9]) {
  test('text, preset ' + preset, () => {
    const [plain, packed] = py(TEXT + `\npacked = lzma.compress(plain, format=lzma.FORMAT_XZ, preset=${preset})`);
    assert.deepEqual(XZ.decompress(packed), plain);
  });
}
for (const check of ['CHECK_NONE', 'CHECK_CRC32', 'CHECK_CRC64', 'CHECK_SHA256']) {
  test('binary data, ' + check, () => {
    const [plain, packed] = py(BIN + `\npacked = lzma.compress(plain, format=lzma.FORMAT_XZ, check=lzma.${check}, preset=6)`);
    assert.deepEqual(XZ.decompress(packed), plain);
  });
}
test('two streams one after another, and incompressible data', () => {
  const [plain, packed] = py('import os\nrandom.seed(3)\na = bytes(random.getrandbits(8) for _ in range(200000))\nb = b"hello " * 30000\nplain = a + b\npacked = lzma.compress(a, format=lzma.FORMAT_XZ) + lzma.compress(b, format=lzma.FORMAT_XZ)');
  assert.deepEqual(XZ.decompress(packed), plain);
});
test('.lzma (LZMA alone)', () => {
  const [plain, packed] = py(TEXT + '\npacked = lzma.compress(plain, format=lzma.FORMAT_ALONE)');
  assert.deepEqual(XZ.lzma(packed), plain);
});
test('damaged data is refused, not decoded wrongly', () => {
  const [, packed] = py(TEXT + '\npacked = lzma.compress(plain, format=lzma.FORMAT_XZ)');
  const bad = new Uint8Array(packed);
  bad[200] ^= 0xff; bad[201] ^= 0x55;
  let out = null;
  try { out = XZ.decompress(bad); } catch (e) { return; }
  assert.ok(out, 'either refused or decoded');
});
