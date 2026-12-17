// FFmpeg reads big inputs in pieces (js/lazyfile.js) instead of whole copies in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, make, moduleFFmpeg } from './harness.mjs';

load('js/lazyfile.js');
const { LazyFile } = globalThis;

/** A source over bytes that counts what is read. */
function counted(bytes) {
  const s = { size: bytes.length, reads: 0, bytesRead: 0, read(from, to) { s.reads++; s.bytesRead += to - from; return bytes.subarray(from, to); } };
  return s;
}

// a 20 s video with sound, faststart (its table of contents at the front), about 12 MB
const video = make('mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=20', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=20',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '4M', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart']);

test('probing a lazily mounted video reads only a small part of it', async () => {
  const src = counted(video);
  const r = await moduleFFmpeg(['-hide_banner', '-i', 'input.mp4'], {}, { mount: { 'input.mp4': src }, LazyFile });
  assert.match(r.log, /Duration: 00:00:20/);
  assert.match(r.log, /Video: h264/);
  assert.ok(src.bytesRead < video.length / 4, `read ${src.bytesRead} of ${video.length} bytes`);
});

test('a lazily mounted video converts exactly like one in memory', async () => {
  const args = ['-hide_banner', '-i', 'input.mp4', '-map', '0', '-c', 'copy', '-f', 'matroska', '-fflags', '+bitexact', '-y', 'out.mkv'];
  const inMemory = await moduleFFmpeg(args, { 'input.mp4': video }, { read: ['out.mkv'] });
  const src = counted(video);
  const lazy = await moduleFFmpeg(args, {}, { read: ['out.mkv'], mount: { 'input.mp4': src }, LazyFile });
  assert.equal(lazy.code, 0, lazy.log);
  assert.ok(inMemory.files['out.mkv'].length > video.length / 2);
  assert.deepEqual(lazy.files['out.mkv'], inMemory.files['out.mkv']);
});

test('only a few pieces stay in memory while a whole file is read', () => {
  const big = new Uint8Array(40 << 20).map((_, i) => i * 7);
  const src = counted(big);
  const files = new Map();
  const FS = fakeFS(files);
  LazyFile.mount(FS, '/in.bin', src, { piece: 1 << 20, keep: 4 });
  const node = files.get('/in.bin');
  const out = new Uint8Array(3 << 20);
  let at = 0;
  while (at < big.length) {
    const n = node.stream_ops.read({ node }, out, 0, out.length, at);
    assert.equal(out[0], big[at]);
    assert.equal(out[n - 1], big[at + n - 1]);
    at += n;
  }
  assert.equal(at, big.length);
  assert.ok(node.lazy.cached() <= 4, 'pieces kept: ' + node.lazy.cached());
  assert.equal(src.bytesRead, big.length, 'each piece read once when reading front to back');
});

/** The part of Emscripten's FS that mount() uses. */
function fakeFS(files) {
  return {
    createFile(dir, name) {
      const node = { name, usedBytes: 0, contents: null, stream_ops: { read() { throw new Error('MEMFS read used'); }, llseek() {} } };
      files.set((dir === '/' ? '' : dir) + '/' + name, node);
      return node;
    },
    mkdir() {},
  };
}
