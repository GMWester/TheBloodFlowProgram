// What the SDK (src/sdk/bloodflow.js) posts to the app when a module saves bytes.
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

/** The SDK inside a module's frame, and everything it posts to the app. */
function inFrame() {
  const posted = [], nothing = () => {};
  const element = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { add: nothing, remove: nothing, toggle: nothing }, setAttribute: nothing, addEventListener: nothing, appendChild: nothing };
  const window = { parent: { postMessage: (m) => posted.push(m) }, addEventListener: nothing, matchMedia: () => ({ matches: false, addEventListener: nothing }) };
  const context = { window, document: { ...element, documentElement: element, head: element, body: element, readyState: 'complete', querySelector: () => null, createElement: () => ({ ...element }) }, location: new URL('http://x/index.html'),
    navigator: { userAgent: '' }, localStorage: { getItem: () => null, setItem: nothing }, setTimeout: nothing, clearTimeout: nothing, console, TextEncoder, URL, Blob, ArrayBuffer, Uint8Array, Uint16Array, Promise, Map, Set };
  vm.runInNewContext(readFileSync(new URL('../../src/sdk/bloodflow.js', import.meta.url), 'utf8'), context);
  return { BloodFlow: window.BloodFlow, posted };
}
const settle = () => new Promise((ok) => setImmediate(ok));
const sent = (posted, method) => posted.filter((m) => m.method === method).map((m) => m.params.data);

test('a piece of a big array is posted on its own, not with everything behind it', async () => {
  const { BloodFlow, posted } = inFrame(), big = new Uint8Array(1000).map((_, i) => i & 255), piece = big.subarray(100, 110);
  BloodFlow.files.folder.write({ token: 't' }, 'a.bin', piece, { append: true });
  BloodFlow.files.write('b.bin', piece);
  await settle();
  for (const method of ['files.folderWrite', 'files.write']) {
    const [data] = sent(posted, method);
    assert.deepEqual([...data], [100, 101, 102, 103, 104, 105, 106, 107, 108, 109], method);
    assert.equal(data.buffer.byteLength, 10, method + ': postMessage copies the whole array behind a view');
  }
});

test('bytes that are a whole array are posted as they are', async () => {
  const { BloodFlow, posted } = inFrame(), whole = new Uint8Array([1, 2, 3]);
  BloodFlow.files.write('a.bin', whole);
  BloodFlow.files.write('b.bin', whole.buffer);
  BloodFlow.files.write('c.bin', new Uint16Array([513]));
  await settle();
  const [a, b, c] = sent(posted, 'files.write');
  assert.equal(a.buffer, whole.buffer, 'no extra copy');
  assert.deepEqual([[...b], [...c]], [[1, 2, 3], [1, 2]]);
});
