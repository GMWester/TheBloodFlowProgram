// Which program belongs to which module frame (src/js/programs.js).
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Programs, Consent } from '../../src/js/programs.js';

const A = { name: 'a' }, B = { name: 'b' };
function make() {
  const told = [];
  return { told, p: new Programs((entry, event, data) => told.push([entry.name, event, data])) };
}

test('what a program prints goes to the frame that started it, under the name the frame gave it', () => {
  const { p, told } = make();
  p.started(1, A, 'k1');
  p.started(2, B, 'k1');
  p.hear(2, 'java.output', { lines: ['x'] });
  p.hear(1, 'java.output', { lines: ['y'] });
  assert.deepEqual(told, [['b', 'java.output', { lines: ['x'], key: 'k1' }], ['a', 'java.output', { lines: ['y'], key: 'k1' }]]);
  assert.deepEqual([p.of(A, 'k1'), p.of(B, 'k1'), p.of(A, 'k2')], [1, 2, null]);
});

test('what comes before its number is known is kept, in order', () => {
  const { p, told } = make();
  p.hear(7, 'java.output', { lines: ['first'] });
  p.hear(7, 'java.output', { lines: ['second'] });
  p.hear(7, 'java.ended', { code: 0, stopped: false });
  assert.deepEqual(told, []);
  p.started(7, A, 'k');
  assert.deepEqual(told.map((t) => [t[1], t[2].lines?.[0] ?? t[2].code]), [['java.output', 'first'], ['java.output', 'second'], ['java.ended', 0]]);
  assert.equal(p.count(A), 0, 'it has ended already');
  assert.equal(p.of(A, 'k'), null);
});

test('a frame that is gone gives its programs back once and hears no more', () => {
  const { p, told } = make();
  p.started(1, A, 'k1');
  p.started(2, A, 'k2');
  p.started(3, B, 'k1');
  assert.deepEqual([p.count(A), p.count(B)], [2, 1]);
  assert.deepEqual(p.take(A), [1, 2]);
  assert.deepEqual(p.take(A), []);
  p.hear(1, 'java.output', { lines: ['late'] });
  p.hear(1, 'java.ended', { code: 1, stopped: true });
  p.hear(2, 'java.ended', { code: 1, stopped: true });
  p.hear(3, 'java.output', { lines: ['on'] });
  assert.deepEqual(told.map((t) => t[0]), ['b']);
  assert.equal(p.kept(), 0, 'nothing of it is kept');
});

test('a program that starts after its frame is gone is forgotten, too', () => {
  const { p, told } = make();
  p.hear(4, 'java.output', { lines: ['x'] });
  p.forget(4);
  p.hear(4, 'java.output', { lines: ['y'] });
  p.hear(4, 'java.ended', { code: 1, stopped: true });
  assert.deepEqual([told.length, p.kept()], [0, 0]);
});

/** A Consent whose question the test answers; `clock.now` in ms. */
function consent({ already = false } = {}) {
  const asked = [], given = [], clock = { now: 1000 };
  const c = new Consent({ allowed: async () => already, allow: async (id) => given.push(id), ask: (m, signal) => new Promise((ok) => { asked.push({ name: m.name, answer: ok }); signal.addEventListener('abort', () => ok(false)); }), now: () => clock.now });
  return { c, asked, given, clock };
}
const M = { id: 'bloodcraft', name: 'BloodCraft' };
const settle = () => new Promise((ok) => setImmediate(ok));

test('allowed once: no question', async () => {
  const { c, asked } = consent({ already: true });
  await c.get(M, new AbortController().signal);
  assert.equal(asked.length, 0);
});

test('two wishes at the same time are one question', async () => {
  const { c, asked, given } = consent(), { signal } = new AbortController();
  const both = [c.get(M, signal), c.get(M, signal)];
  await settle();
  assert.equal(asked.length, 1);
  asked[0].answer(true);
  await Promise.all(both);
  assert.ok(given.length >= 1 && given.every((id) => id === 'bloodcraft'));
});

test('after a No the module cannot ask again at once: time to leave it', async () => {
  const { c, asked, given, clock } = consent(), { signal } = new AbortController();
  const first = c.get(M, signal);
  await settle();
  asked[0].answer(false);
  await assert.rejects(first, /BloodCraft may not run programs: you have not allowed it/);
  clock.now += 2900;
  await assert.rejects(c.get(M, signal), /not allowed/);
  assert.equal(asked.length, 1);
  clock.now += 200;
  const later = c.get(M, signal);
  await settle();
  assert.equal(asked.length, 2, 'a while later it may');
  asked[1].answer(true);
  await later;
  assert.deepEqual(given, ['bloodcraft']);
});

test('a module that is closed asks nothing and gets nothing', async () => {
  const { c, asked, given } = consent(), gone = new AbortController();
  const at = c.get(M, gone.signal);
  gone.abort(); // while BloodFlow looks up whether it may
  await assert.rejects(at, /BloodCraft was closed/);
  assert.equal(asked.length, 0);
  const open = new AbortController(), during = c.get(M, open.signal);
  await settle();
  open.abort();
  await assert.rejects(during, /BloodCraft was closed/);
  assert.deepEqual(given, []);
  const again = c.get(M, new AbortController().signal); // opened anew: that was no No
  await settle();
  assert.equal(asked.length, 2);
  asked[1].answer(true);
  await again;
});
