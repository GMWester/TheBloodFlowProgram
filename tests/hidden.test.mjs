// Videos hidden behind tiny pictures (js/repair-hidden.js, the same file as BloodReEncoder's):
// streaming sites put a 1x1 PNG in front of every piece of a video, so FFmpeg alone sees a picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, concat, moduleFFmpeg } from './harness.mjs';

load('js/engine.js', 'js/media.js', 'js/repair-hidden.js');
const { RepairHidden, Media, Engine } = globalThis;
const engine = { run: (a, f, o) => moduleFFmpeg(a, f, o || {}), lastError: Engine.lastError };

const PNG1 = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const TS = make('ts', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-b:a', '64k']);
const parts = [];
for (let at = 0; at < TS.length; at += 200 * 188) parts.push(PNG1, TS.subarray(at, Math.min(TS.length, at + 200 * 188)));
const file = concat(...parts);

test('a video hidden behind tiny pictures is found and comes out whole', async () => {
  const seen = Media.parse((await engine.run(['-hide_banner', '-i', 'x.mp4'], { 'x.mp4': file })).log);
  assert.deepEqual(seen.streams.map((s) => s.codec), ['png'], 'FFmpeg alone sees only the picture');
  const found = RepairHidden.find(file.subarray(0, 1 << 20));
  assert.deepEqual([found.picture, found.media, found.at], ['PNG', 'ts', 70]);
  const c = await RepairHidden.clean({ size: file.length, read: (a, b) => Promise.resolve(file.slice(a, b)) }, found);
  const clean = new Uint8Array(await c.blob.arrayBuffer());
  assert.ok(Buffer.from(clean).equals(Buffer.from(TS)), 'the stream exactly');
  const info = Media.parse((await engine.run(['-hide_banner', '-i', 'x.ts'], { 'x.ts': clean })).log);
  assert.deepEqual(info.streams.map((s) => s.type), ['video', 'audio']);
});
