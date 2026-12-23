import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, memory, answer } from './harness.mjs';
const { Net } = load('js/net.js');
const waits = [], wait = async (ms) => { waits.push(ms); };

test('json and text are asked for with method, body and headers', async () => {
  const asked = [], net = Net.create({ wait, fetch: async (u, o) => { asked.push([u, o.method, o.body, o.headers]); return answer({ ok: 1 }); } });
  assert.deepEqual(await net.json('https://a/x', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }), { ok: 1 });
  assert.equal(await net.text('https://a/y'), '{"ok":1}');
  assert.deepEqual(asked, [['https://a/x', 'POST', '{}', { 'content-type': 'application/json' }], ['https://a/y', 'GET', undefined, {}]]);
});

test('inside BloodFlow the app asks, not the page', async () => {
  const net = Net.create({ wait, fetch: () => assert.fail('the page asked'), app: async (u, o) => ({ status: 200, contentType: 'application/json', body: JSON.stringify([u, o.method]) }) });
  assert.deepEqual(await net.json('https://a/x'), ['https://a/x', 'GET']);
});

test('what goes wrong is told apart: no network, an answer with an error, an answer that is no JSON', async () => {
  const net = Net.create({ wait, fetch: async (u) => { if (u.endsWith('off')) throw new TypeError('Failed to fetch'); return u.endsWith('gone') ? answer('no', { status: 404 }) : answer('<html>'); } });
  await assert.rejects(net.json('https://a/off'), (e) => e.offline === true && !e.status && /a/.test(e.message));
  await assert.rejects(net.json('https://a/gone'), (e) => e.status === 404 && !e.offline);
  await assert.rejects(net.json('https://a/page'), (e) => !e.offline && /not understand/.test(e.message));
});

test('a server that says "slow down" is asked again later, at most twice', async () => {
  let n = 0; waits.length = 0;
  const net = Net.create({ wait, fetch: async () => (n++ < 1 ? answer('', { status: 429, headers: { 'x-ratelimit-reset': '7' } }) : answer({ n })) });
  assert.deepEqual(await net.json('https://a/'), { n: 2 });
  assert.deepEqual(waits, [7000]);
  let asked = 0; waits.length = 0;
  const never = Net.create({ wait, fetch: async () => { asked++; return answer('', { status: 429 }); } });
  await assert.rejects(never.json('https://a/'), (e) => e.status === 429);
  assert.equal(asked, 3);
  assert.deepEqual(waits, [5000, 20000]);
});

test('at most six requests run at once, and every one is answered', async () => {
  let now = 0, most = 0;
  const net = Net.create({ wait, fetch: async (u) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--; if (u.endsWith('/7')) throw new TypeError('x'); return answer({ u }); } });
  const all = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => net.json(`https://a/${i}`)));
  assert.equal(most, 6);
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 39);
});

/** A file server as Modrinth's is: exact ranges only, "the last n bytes" is answered with error 501. */
const fileServer = (whole, asked = []) => async (u, o) => {
  const r = o.headers.Range; asked.push(r); const m = /^bytes=(\d+)-(\d+)$/.exec(r);
  if (!m) return answer('', { status: 501 });
  const from = +m[1], to = Math.min(whole.length, +m[2] + 1);
  if (from >= whole.length) return answer('', { status: 416 });
  return answer(whole.slice(from, to), { status: 206, headers: { 'content-range': `bytes ${from}-${to - 1}/${whole.length}` } });
};

test('a part of a file is read without the rest, and the end only once', async () => {
  const whole = Uint8Array.from({ length: 300000 }, (_, i) => i % 251), asked = [];
  const src = await Net.create({ wait, fetch: fileServer(whole, asked) }).range('https://a/big.jar', { size: 300000, headers: { 'x-api-key': 'k' } });
  assert.equal(src.size, 300000);
  assert.deepEqual(await src.read(299000, 299010), whole.slice(299000, 299010));
  assert.deepEqual(await src.read(1000, 1010), whole.slice(1000, 1010));
  assert.deepEqual(asked, ['bytes=234464-299999', 'bytes=1000-1009']);
  assert.deepEqual(await src.read(230000, 240000), whole.slice(230000, 240000), 'across the edge of what is there');
});

test('a file of unknown or wrongly told size: the first answer says how big it is', async () => {
  const whole = Uint8Array.from({ length: 200000 }, (_, i) => i % 241);
  for (const [what, size, want] of [['unknown', undefined, ['bytes=0-65535', 'bytes=134464-199999']], ['too small', 1000, ['bytes=0-999', 'bytes=134464-199999']], ['too big', 900000, ['bytes=834464-899999', 'bytes=0-65535', 'bytes=134464-199999']]]) {
    const asked = [], src = await Net.create({ wait, fetch: fileServer(whole, asked) }).range('https://a/b.jar', { size });
    assert.equal(src.size, 200000, what);
    assert.deepEqual(await src.read(199990, 200000), whole.slice(199990), what);
    assert.deepEqual(asked, want, what);
  }
  const asked = [], tiny = await Net.create({ wait, fetch: fileServer(whole.slice(0, 500), asked) }).range('https://a/t.jar');
  assert.deepEqual([tiny.size, await tiny.read(0, 500), asked], [500, whole.slice(0, 500), ['bytes=0-65535']]);
});

test('a server without ranges, and a file smaller than the end asked for', async () => {
  const small = Uint8Array.from([1, 2, 3, 4]);
  const plain = await Net.create({ wait, fetch: async () => answer(small) }).range('https://a/s.jar');
  assert.equal(plain.size, 4);
  assert.deepEqual(await plain.read(1, 3), Uint8Array.from([2, 3]));
  const all = await Net.create({ wait, fetch: async () => answer(small, { status: 206, headers: { 'content-range': 'bytes 0-3/4' } }) }).range('https://a/s.jar');
  assert.deepEqual(await all.read(0, 4), small);
});

test('where the page may not read a file, the app fetches it', async () => {
  const net = Net.create({ wait, fetch: async () => { throw new TypeError('CORS'); }, whole: async (u, h) => { assert.equal(h['x-api-key'], 'k'); return Uint8Array.from([9, 8, 7]); } });
  const src = await net.range('https://b/c.jar', { headers: { 'x-api-key': 'k' } });
  assert.deepEqual([src.size, await src.read(0, 2)], [3, Uint8Array.from([9, 8])]);
});

test('kept lists: young ones are not asked for again, old ones are, and without a network the old one stays', async () => {
  const store = memory(); let n = 0, clock = 1e12;
  const load1 = async () => { n++; return { n }; }, opts = { now: () => clock };
  assert.deepEqual(await Net.kept(store, 'v', load1, 3600e3, opts), { value: { n: 1 }, from: 'net', at: clock });
  clock += 1000;
  assert.deepEqual(await Net.kept(store, 'v', load1, 3600e3, opts), { value: { n: 1 }, from: 'kept', at: clock - 1000 });
  clock += 7200e3;
  assert.deepEqual((await Net.kept(store, 'v', load1, 3600e3, opts)).value, { n: 2 });
  clock += 7200e3;
  const off = async () => { throw new Error('no network'); }, old = await Net.kept(store, 'v', off, 3600e3, opts);
  assert.deepEqual([old.value, old.from, old.error.message], [{ n: 2 }, 'kept', 'no network']);
  await assert.rejects(Net.kept(memory(), 'v', off, 3600e3, opts), /no network/);
});
