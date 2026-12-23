import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Ranges } = load('js/ranges.js');
const takes = (style, spec, yes, no) => {
  for (const v of yes) assert.equal(Ranges[style](spec, v), true, `${JSON.stringify(spec)} takes ${v}`);
  for (const v of no) assert.equal(Ranges[style](spec, v), false, `${JSON.stringify(spec)} does not take ${v}`);
};
const sorted = (style, versions) => { for (let i = 1; i < versions.length; i++) { assert.equal(Ranges[style](versions[i - 1], versions[i]), -1, `${versions[i - 1]} < ${versions[i]}`); assert.equal(Ranges[style](versions[i], versions[i - 1]), 1); } };

test('Fabric: a list of ranges means any of them, spaces mean all of them', () => {
  takes('fabric', ['>=1.21', '<1.21.2'], ['1.20', '1.21.4', '1.21.1'], []);
  takes('fabric', '>=1.21 <1.21.2', ['1.21', '1.21.1'], ['1.20.6', '1.21.2']);
  takes('fabric', ['1.21', '1.21.1'], ['1.21', '1.21.1'], ['1.21.2', '1.20']);
  takes('fabric', ['<=1.20', '>1.21 <1.22'], ['1.19', '1.20', '1.21.5'], ['1.21', '1.20.1', '1.22']);
});

test('Fabric: exact, tilde, caret, x and star', () => {
  takes('fabric', '1.20.1', ['1.20.1', '1.20.1+build.5'], ['1.20', '1.20.10']);
  takes('fabric', '=1.20.1', ['1.20.1'], ['1.20.2']);
  takes('fabric', '1.20', ['1.20', '1.20.0'], ['1.20.1']);
  takes('fabric', '~1.20.1', ['1.20.1', '1.20.6'], ['1.20', '1.21', '1.19.4']);
  takes('fabric', '~1.20', ['1.20', '1.20.6'], ['1.21']);
  takes('fabric', '^1.2.3', ['1.2.3', '1.9.0'], ['1.2.2', '2.0.0']);
  takes('fabric', '1.20.x', ['1.20', '1.20.4'], ['1.21', '1.19.4']);
  takes('fabric', '1.x', ['1.0', '1.99.3'], ['2.0', '26.1']);
  takes('fabric', '*', ['1', 'anything at all', '0.1-beta'], []);
  takes('fabric', '', ['1.0'], []);
});

test('Fabric: versions before a release come before it, and a trailing minus means the very first of them', () => {
  takes('fabric', '<1.8.13', ['1.8.13-beta.1', '1.8.12'], ['1.8.13', '1.8.14-beta.1']);
  takes('fabric', '<1.21-', ['1.20.6'], ['1.21-alpha.24.18.a', '1.21']);
  takes('fabric', '>=1.21-', ['1.21-alpha.24.18.a', '1.21', '1.21.1'], ['1.20.6']);
  takes('fabric', '>=1.21-beta.2', ['1.21-beta.2', '1.21-beta.10', '1.21-rc.1', '1.21'], ['1.21-beta.1', '1.21-alpha.9']);
  sorted('compareFabric', ['1.20.5-alpha.23.51.a', '1.20.5-alpha.24.3.a', '1.20.5-alpha.24.14.a', '1.20.5-beta.1', '1.20.5-rc.1', '1.20.5', '1.20.6', '1.21', '1.21.1', '26.1']);
  sorted('compareFabric', ['1.0-1', '1.0-2', '1.0-10', '1.0-a', '1.0-a.b', '1.0']);
  for (const [a, b] of [['1.0', '1.0.0'], ['1.2.3+a', '1.2.3+b'], ['6.0.1', '6.0.1.0']]) assert.equal(Ranges.compareFabric(a, b), 0, `${a} = ${b}`);
});

test('Fabric: real ranges from real mods', () => {
  takes('fabric', '<=1.21-4.5', ['1.20.1-4.5', '1.21-4.5'], ['1.21-4.6', '1.21.1-4.6']);
  takes('fabric', '<3.0.22-1.21', ['3.0.21', '3.0.22-1.20'], ['3.0.22', '3.0.22-1.21']);
  takes('fabric', '>1.21.11', ['26.1', '26.4-beta.3', '26.4.1'], ['1.21.11', '1.21.10']);
  takes('fabric', '>=0.92.2+1.20.1', ['0.92.2+1.20.1', '0.92.6+1.20.1', '0.116.19+1.21.1'], ['0.91.0+1.20.1']);
});

test('Fabric: a version that is no semantic version only fits a star and itself', () => {
  takes('fabric', 'mc1.20-build7', ['mc1.20-build7'], ['mc1.20-build8']);
  takes('fabric', '>=1.0', [], ['build-7', 'v1.2', '${version}']);
  takes('fabric', '<=build-7', ['build-7'], []);
  takes('fabric', '<build-7', [], ['build-7']);
  takes('fabric', '*', ['${version}'], []);
});

test('Maven: brackets, open ends, several ranges', () => {
  takes('maven', '[47.1.3,)', ['47.1.3', '47.4.32', '50.0'], ['47.1.2', '46.9']);
  takes('maven', '[1.20.1]', ['1.20.1'], ['1.20', '1.20.2']);
  takes('maven', '[1.0.0,2.0)', ['1.0.0', '1.9.9', '1.0'], ['2.0', '0.9', '2.0.0']);
  takes('maven', '(1.6.15,)', ['1.6.15.1', '1.7'], ['1.6.15', '1.6.9']);
  takes('maven', '(,1.0]', ['0.1', '1.0'], ['1.0.1']);
  takes('maven', '[1.0,2.0),[3.0,)', ['1.5', '3.0', '4'], ['2.0', '2.9', '0.9']);
  takes('maven', ' [1.20.1, 1.21) ', ['1.20.1', '1.20.6'], ['1.21']);
  takes('maven', '[0.0.0-NOT-COMPATIBLE]', [], ['1.0', '0.5.3', '0.1']);
});

test('Maven: a version without brackets is only a wish, and so are nothing and a star', () => {
  for (const wish of ['1.21.1', '*', '', undefined, null]) takes('maven', wish, ['1.21.1', '1.0', '99'], []);
});

test('Maven: the order of versions', () => {
  sorted('compareMaven', ['1.0-alpha', '1.0-beta', '1.0-milestone', '1.0-rc', '1.0-SNAPSHOT', '1.0', '1.0-sp', '1.0-foo', '1.0-1', '1.0.1']);
  sorted('compareMaven', ['1.0-alpha-1', '1.0-alpha-2', '1.0-alpha-10', '1.0-beta-1']);
  sorted('compareMaven', ['1.9', '1.10', '1.10.1', '2']);
  sorted('compareMaven', ['0.3.9+mc1.20.1', '0.3.31+mc1.20.1', '0.3.31.1+mc1.20.1']);
  sorted('compareMaven', ['1.20.1-0.5.1.f', '1.20.1-0.5.1.i', '1.20.1-6.0.0']);
  for (const [a, b] of [['1.0', '1.0.0'], ['1', '1.0'], ['1.0-ga', '1.0'], ['1.0.RELEASE', '1.0'], ['1.0-cr1', '1.0-rc1'], ['1.0a1', '1.0-alpha-1'], ['1.0', '1.0-0']]) assert.equal(Ranges.compareMaven(a, b), 0, `${a} = ${b}`);
});

test('ranges in words', () => {
  const says = [
    ['fabric', '*', 'any version'], ['fabric', '>=0.16.0', '0.16.0 or newer'], ['fabric', '<1.8.13', 'older than 1.8.13'], ['fabric', '<=1.3.0', '1.3.0 or older'], ['fabric', '>1.21.11', 'newer than 1.21.11'],
    ['fabric', ['1.21', '1.21.1'], '1.21 or 1.21.1'], ['fabric', '>=1.21 <1.21.2', '1.21 or newer, but older than 1.21.2'], ['fabric', '~1.20.1', '1.20.1 or a later 1.20'], ['fabric', '1.20.x', 'any 1.20'], ['fabric', '^2.1', '2.1 or a later 2'],
    ['fabric', '<1.21-', 'older than 1.21'],
    ['maven', '[47.1.3,)', '47.1.3 or newer'], ['maven', '[1.20.1]', '1.20.1'], ['maven', '[1.0.0,2.0)', '1.0.0 or newer, but older than 2.0'], ['maven', '(1.6.15,)', 'newer than 1.6.15'], ['maven', '(,1.0]', '1.0 or older'],
    ['maven', '[1.0,2.0),[3.0,)', '1.0 or newer, but older than 2.0; or 3.0 or newer'], ['maven', '1.21.1', 'any version'], ['maven', '', 'any version'],
  ];
  for (const [style, spec, words] of says) assert.equal(Ranges.say(spec, style), words, JSON.stringify(spec));
});

test('a range nobody can read takes everything rather than accusing a mod', () => {
  takes('maven', '[1.0,', ['1.0', '5'], []);
  takes('maven', '>=1.0', ['0.1', '5'], []);
  takes('fabric', '>=', ['1.0'], []);
});
