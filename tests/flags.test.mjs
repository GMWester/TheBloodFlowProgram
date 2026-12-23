import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';
const { Flags } = load('js/flags.js');
const GB = 1024, make = (o) => Flags.make({ java: 21, side: 'client', memory: 16 * GB, cores: 8, mods: 0, game: '1.21.1', ...o });
const all = (r) => r.flags.map((x) => x.flag), has = (r, f) => all(r).includes(f), starts = (r, f) => all(r).some((x) => x.startsWith(f));

test('memory: as much as the setup is glad of, at most half of the computer\'s for playing, three quarters for a server', () => {
  const heap = (o) => make({ cores: 4, ...o }).heap / GB;
  assert.equal(heap({ mods: 0 }), 4);
  assert.equal(heap({ mods: 60 }), 5);
  assert.equal(heap({ mods: 60, memory: 8 * GB }), 4);
  assert.equal(heap({ mods: 60, memory: 4 * GB }), 2);
  assert.equal(heap({ mods: 60, memory: 1 * GB }), 1, 'never under 1 GB');
  assert.equal(heap({ mods: 400, memory: 64 * GB }), 10, 'more would only make cleaning up longer');
  assert.equal(heap({ mods: 60, memory: 8 * GB, side: 'server' }), 6);
  assert.equal(heap({ mods: 0, game: '1.12.2', java: 8 }), 2);
  assert.equal(heap({ mods: 150, game: '1.12.2', java: 8 }), 5);
  assert.equal(heap({ mods: 500, memory: 64 * GB, game: '1.12.2', java: 8 }), 8, 'old versions never need the ten');
  assert.equal(heap({ mods: 0, game: '1.0.0-beta.7.3', java: 8 }), 2);
  assert.equal(heap({ mods: 0, game: '26.1.2', java: 25 }), 4);
  assert.equal(heap({ mods: 7, memory: 9000 }), 4, 'in steps of half a gigabyte');
});

test('the first flags say how much memory, in the way Java reads it', () => {
  assert.deepEqual(all(make({ cores: 4, mods: 30, memory: 9 * GB })).slice(0, 2), ['-Xms2G', '-Xmx4608M']);
  assert.deepEqual(all(make({ cores: 4, memory: 1 * GB })).slice(0, 2), ['-Xms1G', '-Xmx1G']);
  assert.deepEqual(all(make({ side: 'server', memory: 8 * GB, cores: 4 })).slice(0, 2), ['-Xms6G', '-Xmx6G'], 'a server takes all of it at once');
});

test('ZGC only with Java 21, eight cores and six gigabytes', () => {
  const big = { memory: 32 * GB, cores: 8 };
  assert.ok(has(make(big), '-XX:+UseZGC'));
  assert.equal(make(big).heap, 6 * GB, 'with room for it even a small setup gets the six');
  assert.ok(!has(make({ ...big, cores: 7 }), '-XX:+UseZGC'));
  assert.ok(!has(make({ ...big, java: 17, game: '1.20.1' }), '-XX:+UseZGC'));
  assert.ok(!has(make({ cores: 8, memory: 12 * GB }), '-XX:+UseZGC'), 'not when six would leave the computer short');
  assert.ok(has(make({ cores: 8, memory: 12 * GB, mods: 150 }), '-XX:+UseZGC'));
  for (const o of [big, { cores: 4 }, { java: 8, game: '1.12.2' }]) assert.equal(all(make(o)).filter((f) => /Use(Z|G1|Parallel|Serial|Shenandoah)GC$/.test(f)).length, 1, 'one collector, never two');
  for (const f of all(make(big))) assert.ok(!/G1|InitiatingHeap|MaxGCPause|Survivor|Tenuring|ExplicitGCInvokes/.test(f), f + ' means nothing to ZGC');
});

test('each Java gets only flags it knows and does not already do by itself', () => {
  const big = { memory: 32 * GB };
  for (const [java, generational, compact, refs] of [[8, false, false, true], [16, false, false, true], [17, false, false, false], [21, true, false, false], [22, true, false, false], [23, false, false, false], [24, false, false, false], [25, false, true, false]]) {
    const r = make({ ...big, java }), g1 = make({ java, cores: 2 });
    assert.equal(has(r, '-XX:+ZGenerational'), generational, `ZGenerational on ${java}`);
    assert.equal(has(r, '-XX:+UseCompactObjectHeaders'), compact, `compact headers on ${java}`);
    assert.equal(has(g1, '-XX:+UseCompactObjectHeaders'), compact, `compact headers with G1 on ${java}`);
    assert.equal(has(g1, '-XX:+ParallelRefProcEnabled'), refs, `ParallelRefProcEnabled on ${java}`);
  }
});

test('every flag has a reason, none is there twice, and the line is all of them', () => {
  for (const o of [{}, { cores: 4 }, { side: 'server' }, { side: 'server', cores: 2, java: 8, game: '1.7.10' }, { java: 25, game: '26.1.2', memory: 64 * GB, cores: 16 }]) {
    const r = make(o), names = all(r).map((f) => f.replace(/=.*$/, '').replace(/^(-Xm[sx])\d.*$/, '$1').replace(/^-XX:[+-]/, '-XX:'));
    for (const x of r.flags) assert.ok(x.why.length > 15 && !/undefined|NaN/.test(x.why + x.flag), x.flag);
    assert.equal(new Set(names).size, names.length, names.join(' '));
    assert.equal(r.line, all(r).join(' '));
    const unlock = all(r).indexOf('-XX:+UnlockExperimentalVMOptions'), first = all(r).findIndex((f) => /G1(Max)?NewSizePercent/.test(f));
    assert.ok(first < 0 || (unlock >= 0 && unlock < first), 'unlocked before it is used');
  }
});

test('playing aims for short pauses, a server for steady work', () => {
  const play = make({ cores: 4 }), server = make({ cores: 4, side: 'server' });
  assert.ok(has(play, '-XX:MaxGCPauseMillis=50') && has(play, '-XX:+ExplicitGCInvokesConcurrent') && !has(play, '-XX:+AlwaysPreTouch'));
  assert.ok(has(server, '-XX:MaxGCPauseMillis=200') && has(server, '-XX:+DisableExplicitGC') && has(server, '-XX:+AlwaysPreTouch') && !has(server, '-XX:+ExplicitGCInvokesConcurrent'));
});

test('what cannot be had is said: too little memory, and that more is not better', () => {
  assert.match(make({ memory: 8 * GB, mods: 200 }).notes.join(' '), /8 GB.*4 GB/);
  assert.match(make({ memory: 8 * GB, mods: 200, side: 'server' }).notes.join(' '), /6 GB/);
  assert.match(make({ memory: 64 * GB, cores: 4 }).notes.join(' '), /more/i);
  assert.deepEqual(make({ memory: 12 * GB, cores: 4 }).notes, []);
});

test('servers of versions with the Log4Shell hole', () => {
  const s = (game, java) => make({ side: 'server', game, java });
  assert.ok(has(s('1.17.1', 16), '-Dlog4j2.formatMsgNoLookups=true') && has(s('1.18', 17), '-Dlog4j2.formatMsgNoLookups=true'));
  for (const g of ['1.18.1', '1.21.1', '26.1.2']) { assert.ok(!starts(s(g, 21), '-Dlog4j2')); assert.ok(!/Log4Shell/.test(s(g, 21).notes.join())); }
  for (const g of ['1.7.10', '1.12.2', '1.16.5']) { assert.ok(!starts(s(g, 8), '-Dlog4j2')); assert.match(s(g, 8).notes.join(), /Log4Shell/); }
  assert.ok(!/Log4Shell/.test(s('1.6.4', 8).notes.join()), 'older ones have no Log4j 2');
  assert.ok(!/log4j/i.test(JSON.stringify(make({ game: '1.17.1', java: 16 }))), 'for playing the launchers have closed it');
});

test('odd input still gives a line Java can use', () => {
  const r = Flags.make({ java: undefined, side: 'client', memory: NaN, cores: undefined, mods: undefined, game: '' });
  assert.ok(has(r, '-XX:+ParallelRefProcEnabled'), 'as for Java 8, which every other one understands');
  assert.ok(r.heap >= 1024 && /^-Xms\d+[GM] -Xmx\d+[GM] -XX/.test(r.line) && !/NaN|undefined/.test(JSON.stringify(r)));
});
