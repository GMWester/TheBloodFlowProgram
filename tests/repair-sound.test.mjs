// Repairing the headers of sound files (js/repair-sound.js): recordings that were interrupted
// leave sizes of 0 or 0xFFFFFFFF; tags with wrong sizes hide the first frames of an MP3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { load, make, save, playErrors, frameHashes, probe, concat, bytesOf } from './harness.mjs';

load('js/repair-sound.js');
const { RepairSound } = globalThis;

const wav = make('wav', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-ac', '2', '-c:a', 'pcm_s16le']);
const aiff = make('aiff', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-ac', '2', '-c:a', 'pcm_s16be']);
const mp3 = make('mp3', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', '-b:a', '128k', '-id3v2_version', '3', '-metadata', 'title=Test']);
const good = frameHashes(wav, 'wav', 'a:0');

function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
function setLe32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
function dataAt(b) { let p = 12; while (p + 8 <= b.length) { const id = String.fromCharCode(...b.subarray(p, p + 4)); if (id === 'data') return p; p += 8 + le32(b, p + 4) + (le32(b, p + 4) & 1); } return -1; }
function waveFrames(bytes) {
  const f = save(bytes, 'wav');
  const r = spawnSync('python3', ['-c', 'import sys, wave\nprint(wave.open(sys.argv[1]).getnframes())', f], { encoding: 'utf8' });
  return r.status === 0 ? +r.stdout.trim() : -1;
}
function ok(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error })); return r; }

test('a WAV recording that was interrupted (sizes of 0)', () => {
  const b = new Uint8Array(wav), d = dataAt(b);
  setLe32(b, 4, 0); setLe32(b, d + 4, 0);
  // FFmpeg plays it anyway; readers that trust the header (Python's wave, many players) hear nothing
  assert.ok(waveFrames(b) <= 0, 'no sound, or not readable at all');
  const r = ok(RepairSound.repair(b, { name: 'rec.wav' }));
  assert.equal(waveFrames(r.bytes), 88200);
  assert.equal(playErrors(r.bytes, 'wav'), '');
  assert.deepEqual(frameHashes(r.bytes, 'wav', 'a:0'), good);
});

test('a WAV whose sizes say 4 GB, with an information chunk after the sound', () => {
  const list = concat(bytesOf('LIST'), new Uint8Array([12, 0, 0, 0]), bytesOf('INFOISFT'), new Uint8Array(4));
  const b = concat(wav, list), d = dataAt(b);
  setLe32(b, 4, 0xffffffff); setLe32(b, d + 4, 0xffffffff);
  const r = ok(RepairSound.repair(b, { name: 'rec.wav' }));
  assert.equal(playErrors(r.bytes, 'wav'), '');
  assert.deepEqual(frameHashes(r.bytes, 'wav', 'a:0'), good, 'the information chunk is not played as sound');
});

test('a WAV cut off in the middle of a sample', () => {
  const b = wav.slice(0, wav.length - 3);
  const r = ok(RepairSound.repair(b, { name: 'rec.wav' }));
  assert.equal(playErrors(r.bytes, 'wav'), '');
  const info = probe(r.bytes, 'wav');
  assert.ok(+info.format.duration > 1.99, info.format.duration);
  assert.equal((le32(r.bytes, dataAt(r.bytes) + 4)) % 4, 0, 'whole samples of both channels');
});

test('an AIFF whose sizes and frame count are wrong', () => {
  const b = new Uint8Array(aiff);
  // FORM size and the SSND size to 0, COMM's frame count to 1
  b.set([0, 0, 0, 0], 4);
  let p = 12;
  while (p + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(p, p + 4)), len = (b[p + 4] << 24 | b[p + 5] << 16 | b[p + 6] << 8 | b[p + 7]) >>> 0;
    if (id === 'COMM') b.set([0, 0, 0, 1], p + 10);
    if (id === 'SSND') { b.set([0, 0, 0, 0], p + 4); break; }
    p += 8 + len + (len & 1);
  }
  const r = ok(RepairSound.repair(b, { name: 'rec.aiff' }));
  assert.equal(playErrors(r.bytes, 'aiff'), '');
  assert.deepEqual(frameHashes(r.bytes, 'aiff', 'a:0'), frameHashes(aiff, 'aiff', 'a:0'));
});

test('an MP3 whose tag gives a wrong size hides the first frames', () => {
  const b = new Uint8Array(mp3);
  assert.equal(String.fromCharCode(...b.subarray(0, 3)), 'ID3');
  b.set([0x00, 0x7f, 0x7f, 0x7f], 6); // syncsafe size far beyond the tag
  assert.notEqual(playErrors(b, 'mp3'), '');
  const r = ok(RepairSound.repair(b, { name: 'song.mp3' }));
  assert.equal(playErrors(r.bytes, 'mp3'), '');
  assert.deepEqual(frameHashes(r.bytes, 'mp3', 'a:0'), frameHashes(mp3, 'mp3', 'a:0'));
});

test('good sound files need nothing', () => {
  assert.equal(RepairSound.repair(wav, { name: 'a.wav' }).status, 'fine');
  assert.equal(RepairSound.repair(aiff, { name: 'a.aiff' }).status, 'fine');
  assert.equal(RepairSound.repair(mp3, { name: 'a.mp3' }).status, 'fine');
});
