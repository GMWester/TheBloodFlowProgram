import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, data } from './harness.mjs';
const { Versions } = load('js/versions.js');
const manifest = data('versions.json'), list = Versions.parse(manifest);
const at = (id) => list.find((v) => v.id === id);

test('every version of the list is there, newest first, with the kind it is', () => {
  assert.equal(list.length, manifest.versions.length);
  assert.equal(list[0].id, '26.4.1');
  assert.equal(list[list.length - 1].id, 'rd-132211');
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].time >= list[i].time, `${list[i - 1].id} before ${list[i].id}`);
  assert.deepEqual(['26.4.1', '24w14a', 'b1.7.3', 'a1.0.4', 'rd-132211'].map((id) => at(id).type), ['release', 'snapshot', 'beta', 'alpha', 'alpha']);
  assert.match(at('1.20.1').url, /^https:\/\/piston-meta\.mojang\.com\//);
});

test('a list without versions is refused instead of taken for an empty one', () => {
  for (const wrong of [null, {}, { versions: [] }, { versions: 'x' }, [], 'nonsense']) assert.throws(() => Versions.parse(wrong), /version list/);
});

test('versions are written as Fabric writes them for comparing', () => {
  const as = {
    '1.20.1': '1.20.1', '26.4.1': '26.4.1', '1.0': '1.0',
    '26.4-rc-1': '26.4-rc.1', '26.4-pre-3': '26.4-beta.3', '26.1-snapshot-1': '26.1-alpha.1', '1.21.11-rc3': '1.21.11-rc.3',
    '1.14 Pre-Release 1': '1.14-rc.1', '24w14a': '1.20.5-alpha.24.14.a', '23w51a': '1.20.5-alpha.23.51.a',
    '18w43b': '1.14-alpha.18.43.b', '21w03a': '1.17-alpha.21.3.a', '20w45a': '1.17-alpha.20.45.a', '25w41a': '1.21.11-alpha.25.41.a',
    'b1.7.3': '1.0.0-beta.7.3', 'a1.0.4': '1.0.0-alpha.0.4',
  };
  for (const [id, want] of Object.entries(as)) assert.equal(Versions.normal(id, list), want, id);
});

test('previews of 1.16 and older count as release candidates, 1.16\'s own candidates after its eight previews', () => {
  const as = { '1.16-pre1': '1.16-rc.1', '1.16-pre8': '1.16-rc.8', '1.16-rc1': '1.16-rc.9', '1.16.5-rc1': '1.16.5-rc.1', '1.17-pre1': '1.17-beta.1', '1.17-rc2': '1.17-rc.2' };
  for (const [id, want] of Object.entries(as)) assert.equal(Versions.normal(id, list), want, id);
});

test('the April Fools versions have the fixed names Fabric gives them', () => {
  const as = { '25w14craftmine': '1.21.6-alpha.25.14.craftmine', '24w14potato': '1.20.5-alpha.24.12.potato', '23w13a_or_b': '1.20-alpha.23.13.ab',
    '22w13oneblockatatime': '1.19-alpha.22.13.oneblockatatime', '20w14infinite': '1.16-alpha.20.13.inf', '3D Shareware v1.34': '1.14-alpha.19.13.shareware' };
  for (const [id, want] of Object.entries(as)) assert.equal(Versions.normal(id, list), want, id);
});

test('a snapshot newer than every release counts as the next one, and an unknown version stays as it is', () => {
  const newer = [{ id: '27w01a', type: 'snapshot', time: list[0].time + 1e9, url: '' }, ...list];
  assert.equal(Versions.normal('27w01a', newer), '26.4.2-alpha.27.1.a');
  assert.equal(Versions.normal('my own version', list), 'my own version');
});

test('the Java a version needs, by when it came out', () => {
  const need = { 'rd-132211': 8, '1.12.2': 8, '1.16.5': 8, '1.17': 16, '1.17.1': 16, '1.18': 17, '1.20.4': 17, '23w51a': 17, '24w14a': 21, '1.20.5': 21, '1.21.11': 21, '26.1-snapshot-1': 25, '26.4.1': 25 };
  for (const [id, java] of Object.entries(need)) assert.equal(Versions.javaByTime(at(id)), java, id);
  assert.equal(Versions.javaOf({ javaVersion: { component: 'java-runtime-delta', majorVersion: 21 } }), 21);
  assert.equal(Versions.javaOf({}), 0);
});
