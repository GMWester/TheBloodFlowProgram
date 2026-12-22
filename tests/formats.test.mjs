// The sound formats BloodExtractor takes out and writes (js/media.js, js/take.js, js/ffmpeg-fix.js), with the
// module's own FFmpeg; every result is decoded by the system's ffmpeg and compared with what went in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, make, save, moduleFFmpeg, ROOT } from './harness.mjs';

load('js/ffmpeg-fix.js');
const { FFmpegFix } = globalThis;

/** Sound made by one expression per channel ("0.2*sin(55*2*PI*t)"). */
const sound = (ext, exprs, { layout, rate = 48000, seconds = 2, enc = ['-c:a', 'pcm_s24le'] }) =>
  make(ext, ['-f', 'lavfi', '-i', `aevalsrc=${exprs.join('|')}:c=${layout}:s=${rate}:d=${seconds}`, ...enc]);
const tone = (freq, level = 0.2) => `${level}*sin(${freq}*2*PI*t)`;
/** What a file decodes to: every sample of every channel, one after another. */
function decode(bytes, ext) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', save(bytes, ext), '-map', '0:a:0', '-f', 'f64le', '-c:a', 'pcm_f64le', '-'], { maxBuffer: 1 << 29 });
  return new Float64Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.length & ~7)));
}
/** How loud one tone is in channel c of n, over one second from the middle of half a second on. */
function level(x, n, c, freq, rate = 48000) {
  let re = 0, im = 0;
  const from = rate >> 1;
  for (let i = 0; i < rate; i++) { const v = x[(from + i) * n + c], w = 2 * Math.PI * freq * i / rate; re += v * Math.cos(w); im += v * Math.sin(w); }
  return 2 * Math.hypot(re, im) / rate;
}
const DTS = ['-c:a', 'dca', '-strict', '-2', '-b:a', '1509k', '-f', 'dts'];

test('the fix sets the one missing entry of the DTS channel table, once', () => {
  const wasm = new Uint8Array(readFileSync(join(ROOT, 'lib/ffmpeg/ffmpeg-core.wasm'))), before = wasm.slice(), changed = [];
  assert.equal(FFmpegFix.dtsBass(wasm), true);
  for (let i = 0; i < wasm.length; i++) if (wasm[i] !== before[i]) changed.push(i);
  assert.equal(changed.length, 1);
  assert.equal(wasm[changed[0]], 3, 'the bass channel');
  assert.equal(FFmpegFix.dtsBass(wasm), false, 'nothing left to do');
  // a build whose table is somewhere else
  const moved = new Uint8Array(before.length + 5);
  moved.set(before, 5);
  assert.equal(FFmpegFix.dtsBass(moved), true);
  assert.equal(moved[changed[0] + 5], 3);
});

test('the bass channel of DTS 5.1 holds its own sound and nothing of the right surround', async () => {
  const src = sound('wav', ['0', '0', '0', tone(40), '0', tone(60, 0.5)], { layout: '5.1(side)' });
  const r = await moduleFFmpeg(['-hide_banner', '-i', 'in.wav', ...DTS, '-y', 'o.dts'], { 'in.wav': src }, { read: ['o.dts'] });
  const x = decode(r.files['o.dts'], 'dts');
  assert.ok(level(x, 6, 3, 40) > 0.15, 'its own 40 Hz: ' + level(x, 6, 3, 40).toFixed(4) + ' of 0.2');
  assert.ok(level(x, 6, 3, 60) < 0.002, 'the 60 Hz of the right surround in it: ' + level(x, 6, 3, 60).toFixed(4));
});
