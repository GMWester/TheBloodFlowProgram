// Which program belongs to which module frame (src/js/programs.js).
// Run: node --test tests/unit/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Programs } from '../../src/js/programs.js';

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
