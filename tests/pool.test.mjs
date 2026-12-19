// js/pool.js: how many workers pack blocks at once (one per core, at most 8, and within memory:
// each worker's zstd memory as measured, plus three blocks in flight; 512 MiB on phones, 1.5 GiB
// on computers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

load('js/pool.js');
const { Pool } = globalThis;

test('one worker per core, at most eight', () => {
  assert.equal(Pool.size({ cores: 4, mobile: true, setting: 'fast' }), 4);
  assert.equal(Pool.size({ cores: 16, mobile: false, setting: 'balanced' }), 8);
  assert.equal(Pool.size({ cores: 1, mobile: false, setting: 'smallest' }), 1);
  assert.equal(Pool.size({ cores: 0, mobile: false, setting: 'fast' }), 1, 'unknown cores: one');
});

test('Smallest needs much more memory per worker', () => {
  assert.equal(Pool.size({ cores: 8, mobile: false, setting: 'smallest' }), 6);
  assert.equal(Pool.size({ cores: 8, mobile: true, setting: 'smallest' }), 2);
  assert.equal(Pool.size({ cores: 8, mobile: true, setting: 'balanced' }), 8);
});
