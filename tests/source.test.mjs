import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Source } = load('js/source.js');
const data = new Uint8Array(1000).map((_, i) => i % 251);
/** The app's address of a document: answers ranges, at most `most` bytes at a time (0: no ranges at all). */
function app(most) {
  const asked = [];
  return { asked, fetch: async (url, o) => {
    const m = /bytes=(\d+)-(\d+)/.exec(((o || {}).headers || {}).Range || ''); asked.push(m ? `${m[1]}-${m[2]}` : 'all');
    if (!m || !most) return new Response(data, { status: 200 });
    const a = +m[1], b = Math.min(+m[2] + 1, a + most, data.length); return new Response(data.slice(a, b), { status: 206, headers: { 'content-range': `bytes ${a}-${b - 1}/${data.length}` } });
  } };
}
const doc = { name: 'x.jar', size: 1000, url: 'bfmod://localhost/_doc/t/x.jar' };

test('a document is read in the parts that are asked for', async () => {
  const w = app(5000), s = Source.ofDoc(doc, w.fetch);
  assert.deepEqual([s.name, s.size], ['x.jar', 1000]);
  assert.deepEqual(Array.from(await s.read(10, 14)), [10, 11, 12, 13]);
  assert.deepEqual(w.asked, ['10-13']);
  assert.equal((await s.read(990, 5000)).length, 10, 'not past its end');
  assert.equal((await s.read(5, 5)).length, 0);
});

test('the app gives a limited piece at a time: asked again until all is there', async () => {
  const w = app(300), s = Source.ofDoc(doc, w.fetch);
  assert.deepEqual(await s.read(0, 1000), data);
  assert.deepEqual(w.asked, ['0-999', '300-999', '600-999', '900-999']);
});

test('where ranges are not answered the whole file comes, once', async () => {
  const w = app(0), s = Source.ofDoc(doc, w.fetch);
  assert.deepEqual(Array.from(await s.read(10, 13)), [10, 11, 12]);
  assert.deepEqual(Array.from(await s.read(20, 22)), [20, 21]);
  assert.equal(w.asked.length, 1);
});

test('a file that is gone says which one', async () => {
  await assert.rejects(Source.ofDoc(doc, async () => new Response('', { status: 404 })).read(0, 5), /x\.jar.*404/);
  await assert.rejects(Source.ofDoc(doc, async () => { throw new TypeError('Load failed'); }).read(0, 5), /x\.jar/);
  await assert.rejects(Source.ofDoc(doc, async () => new Response(new Uint8Array(0), { status: 206 })).read(0, 5), /x\.jar/, 'an empty answer does not go on for ever');
});

test('files of the browser, and bytes', async () => {
  const f = Source.ofFile(new File([data], 'y.zip'));
  assert.deepEqual([f.name, f.size, Array.from(await f.read(3, 5))], ['y.zip', 1000, [3, 4]]);
  const b = Source.ofBytes('z', data);
  assert.deepEqual([b.name, b.size, Array.from(await b.read(998, 2000))], ['z', 1000, [data[998], data[999]]]);
});
