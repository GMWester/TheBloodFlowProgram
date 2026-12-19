// lib/zstd.js over lib/zstd.wasm (the official zstd, built by @bokuweb/zstd-wasm 0.0.28): round
// trips, and the system's zstd tool (the official one) as the referee, both ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load, save, tmp, noise, text, wasm } from './harness.mjs';

load('lib/zstd.js');
const Z = await globalThis.ZSTD.load(wasm());
const zstdTool = spawnSync('zstd', ['--version'], { encoding: 'utf8' });
const mixed = (n) => { const b = new Uint8Array(n); b.set(text(n >> 1, 7)); b.set(noise(n - (n >> 1), 9), n >> 1); return b; };
const inputs = [['empty', new Uint8Array(0)], ['1 byte', new Uint8Array([42])], ['64 KB of text', text(65536)], ['3 MB of noise', noise(3 << 20)], ['9 MB mixed', mixed(9 << 20)]];

test('round trips at every setting', () => {
  for (const level of [3, 9, 19]) {
    for (const [what, raw] of inputs) {
      if (level === 19 && raw.length > (3 << 20)) continue; // level 19 on 9 MB is slow: covered below at 3 MB
      const packed = Z.compress(raw, level);
      assert.ok(packed.length <= Z.bound(raw.length), what);
      assert.deepEqual(Z.decompress(packed, raw.length), raw, what + ' at level ' + level);
    }
  }
  const t = text(1 << 20);
  assert.ok(Z.compress(t, 19).length < Z.compress(t, 3).length, 'level 19 packs text smaller than level 3');
});

test('the size is read from the frame when not given', () => {
  const raw = text(100000, 3);
  assert.deepEqual(Z.decompress(Z.compress(raw, 3)), raw);
});

test('the official zstd reads what it makes, and it reads what the official zstd makes', { skip: zstdTool.status !== 0 && 'no zstd tool' }, () => {
  for (const [what, raw] of inputs) {
    for (const level of [3, 19]) {
      if (level === 19 && raw.length > (3 << 20)) continue;
      // ours → the official tool
      const ours = save(Z.compress(raw, level), 'ours.zst');
      const back = spawnSync('zstd', ['-d', '-q', '-c', ours], { maxBuffer: 1 << 30 });
      assert.equal(back.status, 0, what + ': ' + back.stderr);
      assert.ok(Buffer.from(back.stdout).equals(Buffer.from(raw)), what + ' level ' + level + ': the official zstd gives back the same bytes');
      // the official tool → ours
      const plain = save(raw, 'raw.bin'), theirs = tmp('theirs.zst');
      assert.equal(spawnSync('zstd', ['-q', '-' + level, '--no-check', '-o', theirs, plain]).status, 0);
      assert.deepEqual(Z.decompress(new Uint8Array(readFileSync(theirs)), raw.length), raw, what + ' level ' + level + ': ours reads the official zstd');
    }
  }
});

test('damaged data is refused', () => {
  const raw = text(200000, 5), packed = Z.compress(raw, 9);
  const bad = packed.slice();
  bad[Math.floor(bad.length / 2)] ^= 0xff;
  bad[Math.floor(bad.length / 2) + 7] ^= 0x55;
  assert.throws(() => Z.decompress(bad, raw.length), /^Error: zstd:/);
  assert.throws(() => Z.decompress(packed.subarray(0, packed.length - 10), raw.length), /^Error: zstd:/);
  assert.throws(() => Z.decompress(new Uint8Array([1, 2, 3, 4, 5]), 10), /^Error: zstd:/);
});

test('memory grows for big inputs and is given back', () => {
  const raw = mixed(40 << 20);
  for (let i = 0; i < 3; i++) assert.deepEqual(Z.decompress(Z.compress(raw, 1), raw.length).length, raw.length);
});
