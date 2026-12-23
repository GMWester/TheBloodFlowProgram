// BloodFlow.java in the SDK (src/sdk/bloodflow.js): what a module sees of a program it runs.
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

/** The SDK in a frame; `inApp: false`: the page is open in a browser, without BloodFlow around it. */
function inFrame(inApp = true) {
  const posted = [], nothing = () => {}, heard = [];
  const element = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { add: nothing, remove: nothing, toggle: nothing }, setAttribute: nothing, removeAttribute: nothing, addEventListener: nothing, appendChild: nothing };
  const window = { addEventListener: (t, f) => t === 'message' && heard.push(f), matchMedia: () => ({ matches: false, addEventListener: nothing }) };
  window.parent = inApp ? { postMessage: (m) => posted.push(m) } : window;
  const context = { window, document: { ...element, documentElement: element, head: element, body: element, readyState: 'complete', querySelector: () => null, createElement: () => ({ ...element }) }, location: new URL('http://x/index.html'),
    navigator: { userAgent: '' }, localStorage: { getItem: () => null, setItem: nothing }, setTimeout: nothing, clearTimeout: nothing, console, TextEncoder, URL, Blob, ArrayBuffer, Uint8Array, Uint16Array, Promise, Map, Set };
  vm.runInNewContext(readFileSync(new URL('../../src/sdk/bloodflow.js', import.meta.url), 'utf8'), context);
  const app = (data) => heard.forEach((f) => f({ source: window.parent, data: { bloodflow: 1, ...data } }));
  const last = (method) => posted.filter((m) => m.method === method).at(-1);
  return { BloodFlow: window.BloodFlow, posted, last, app, reply: (m, body) => app({ id: m.id, ...body }) };
}
const settle = () => new Promise((ok) => setImmediate(ok));
const plain = (v) => JSON.parse(JSON.stringify(v));

test('a program: its lines, text for it, its end', async () => {
  const f = inFrame(), lines = [];
  const starting = f.BloodFlow.java.run({ java: 21, args: ['-jar', 'x.jar'], cwd: 'server', onOutput: (l) => lines.push(...l) });
  await settle();
  const m = f.last('java.run'), { key } = m.params;
  assert.deepEqual([m.params.java, plain(m.params.args), m.params.cwd], [21, ['-jar', 'x.jar'], 'server']);
  f.app({ event: 'java.output', data: { key, lines: ['before the reply'] } });
  f.reply(m, { result: null });
  const p = await starting;
  f.app({ event: 'java.output', data: { key, lines: ['a', 'b'] } });
  p.write('stop\n').catch(() => {});
  await settle();
  assert.deepEqual(plain(f.last('java.write').params), { key, text: 'stop\n' });
  p.stop();
  await settle();
  assert.equal(f.last('java.stop').params.key, key);
  f.app({ event: 'java.ended', data: { key, code: 143, stopped: true } });
  assert.deepEqual(plain(await p.exit), { code: 143, stopped: true });
  assert.deepEqual(lines, ['before the reply', 'a', 'b']);
});

test('an end that comes before the reply is not lost', async () => {
  const f = inFrame(), starting = f.BloodFlow.java.run({ java: 21, args: [], cwd: 'x' });
  await settle();
  const m = f.last('java.run');
  f.app({ event: 'java.ended', data: { key: m.params.key, code: 1, stopped: false } });
  f.reply(m, { result: null });
  assert.deepEqual(plain(await (await starting).exit), { code: 1, stopped: false });
});

test('two programs do not get each other\'s lines', async () => {
  const f = inFrame(), got = { a: [], b: [] };
  f.BloodFlow.java.run({ java: 21, args: [], cwd: 'a', onOutput: (l) => got.a.push(...l) }).catch(() => {});
  await settle();
  const a = f.last('java.run').params.key;
  f.BloodFlow.java.run({ java: 21, args: [], cwd: 'b', onOutput: (l) => got.b.push(...l) }).catch(() => {});
  await settle();
  const b = f.last('java.run').params.key;
  assert.notEqual(a, b);
  f.app({ event: 'java.output', data: { key: b, lines: ['for b'] } });
  f.app({ event: 'java.output', data: { key: a, lines: ['for a'] } });
  assert.deepEqual(got, { a: ['for a'], b: ['for b'] });
});

test('a program that may not start', async () => {
  const f = inFrame(), starting = f.BloodFlow.java.run({ java: 21, args: [], cwd: 'x' });
  await settle();
  f.reply(f.last('java.run'), { error: 'BloodCraft may not run programs: you have not allowed it' });
  await assert.rejects(starting, /not allowed/);
});

test('installing tells how far it is', async () => {
  const f = inFrame(), seen = [];
  const done = f.BloodFlow.java.install(21, (p) => seen.push([p.received, p.total]));
  await settle();
  f.app({ event: 'java.progress', data: { major: 17, received: 1, total: 2 } });
  f.app({ event: 'java.progress', data: { major: 21, received: 5, total: 10 } });
  f.reply(f.last('java.install'), { result: { state: 'ready', major: 21 } });
  assert.equal((await done).state, 'ready');
  f.app({ event: 'java.progress', data: { major: 21, received: 6, total: 10 } });
  assert.deepEqual(seen, [[5, 10]], 'only this Java, and only until it is there');
});

test('outside BloodFlow', async () => {
  const { BloodFlow } = inFrame(false);
  const st = await BloodFlow.java.status(21);
  assert.equal(st.state, 'impossible');
  assert.match(st.reason, /BloodFlow/);
  await assert.rejects(BloodFlow.java.run({ java: 21, args: [], cwd: 'x' }), /BloodFlow/);
  await assert.rejects(BloodFlow.java.install(21), /BloodFlow/);
});

test('files: checked downloads and moving', async () => {
  const f = inFrame();
  f.BloodFlow.files.download('mods/a.jar', 'https://x/a.jar', { sha1: 'ab' }).catch(() => {});
  f.BloodFlow.files.move('mods/a.jar', 'off/a.jar').catch(() => {});
  await settle();
  assert.equal(f.last('files.download').params.sha1, 'ab');
  assert.deepEqual(plain(f.last('files.move').params), { from: 'mods/a.jar', to: 'off/a.jar' });
});
