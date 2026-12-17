// The FLAC encoder (js/flac.js): what the system's ffmpeg decodes is sample for sample what went in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
vm.runInThisContext(readFileSync(join(ROOT, 'js/flac.js'), 'utf8'), { filename: 'js/flac.js' });
const { FLAC } = globalThis;
const TMP = mkdtempSync(join(tmpdir(), 'bm-flac-'));
process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));
let n = 0;

/** Encode channels (Float32Array each) and decode the file with ffmpeg: { ints (interleaved), file bytes }. */
function roundTrip(chs, o) {
  const f = FLAC.encoder(o), frames = [];
  for (let at = 0; at < chs[0].length; at += 1000) frames.push(...f.push(chs.map((c) => c.subarray(at, at + 1000))));
  frames.push(...f.flush());
  const total = frames.reduce((s, x) => s + x.length, 0), bytes = new Uint8Array(f.header().length + total);
  let p = 0; bytes.set(f.header(), 0); p = f.header().length;
  for (const x of frames) { bytes.set(x, p); p += x.length; }
  const file = join(TMP, 'f' + (++n) + '.flac');
  writeFileSync(file, bytes);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's32le', '-c:a', 'pcm_s32le', '-'], { maxBuffer: 1 << 28 });
  assert.equal(r.stderr.toString().trim(), '', 'ffmpeg decodes it without complaint');
  const got = new Int32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 4);
  return { got, bytes, enc: f };
}
function expected(chs, bits) {
  const scale = 2 ** (bits - 1), out = new Int32Array(chs[0].length * chs.length);
  for (let i = 0; i < chs[0].length; i++) for (let c = 0; c < chs.length; c++) {
    let s = Math.round(chs[c][i] * scale); s = s >= scale ? scale - 1 : s < -scale ? -scale : s;
    out[i * chs.length + c] = s * 2 ** (32 - bits); // ffmpeg gives 32-bit samples
  }
  return out;
}
function signals(len, rate) {
  const sine = new Float32Array(len), noise = new Float32Array(len), voice = new Float32Array(len), square = new Float32Array(len), silence = new Float32Array(len);
  let seed = 1;
  for (let i = 0; i < len; i++) {
    sine[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / rate);
    seed = (seed * 1103515245 + 12345) >>> 0; noise[i] = (seed / 4294967296 - 0.5) * 1.6;
    voice[i] = 0.3 * Math.sin(2 * Math.PI * 180 * i / rate) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * i / rate)) + 0.05 * Math.sin(2 * Math.PI * 1800 * i / rate);
    square[i] = (i >> 6) & 1 ? 1 : -1; // full scale both ways (clipped at the top)
  }
  return { sine, noise, voice, square, silence };
}

for (const bits of [24, 16]) {
  test('stereo ' + bits + '-bit: silence, a sine, a voice on both sides, noise and full scale come back exactly', () => {
    const s = signals(20000, 48000);
    for (const [name, chs] of Object.entries({ silence: [s.silence, s.silence], sine: [s.sine, s.sine], voice: [s.voice, s.voice], mixed: [s.voice, s.noise], noise: [s.noise, s.sine], square: [s.square, s.square] })) {
      const { got } = roundTrip(chs, { rate: 48000, channels: 2, bits });
      assert.deepEqual(got, expected(chs, bits), name);
    }
  });
}
test('mono, odd lengths and 44.1 kHz', () => {
  const s = signals(12345, 44100);
  const { got } = roundTrip([s.voice], { rate: 44100, channels: 1, bits: 24 });
  assert.deepEqual(got, expected([s.voice], 24));
  const short = roundTrip([s.sine.subarray(0, 100)], { rate: 44100, channels: 1, bits: 16 });
  assert.deepEqual(short.got, expected([s.sine.subarray(0, 100)], 16));
});
test('a voice on both channels packs to a fraction of its size', () => {
  const s = signals(48000 * 3, 48000);
  const { bytes } = roundTrip([s.voice, s.voice], { rate: 48000, channels: 2, bits: 24 });
  const pcm = 48000 * 3 * 2 * 3;
  assert.ok(bytes.length < pcm * 0.25, bytes.length + ' of ' + pcm);
});
