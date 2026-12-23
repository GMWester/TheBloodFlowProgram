/*! BloodCraft page "Performance": the set of mods that go together, all others, and the JVM flags. Licensed GPL-2.0-only. */
(function (root) {
  'use strict';
  const U = root.UI, A = root.App, BF = root.BloodFlow, { Perf, Check, Flags, Known } = root, el = U.el, $ = (id) => document.getElementById(id);
  const PLAIN = 'Plain Minecraft runs no mods. Choose a loader above to see its performance mods.';

  // ---------------------------------------------------------------- the set
  let turn = 0, found = null, trouble = '', shown = '', adding = '', last = null; // last: the set as it was before "Add all" began
  async function load() {
    const my = ++turn, s = A.setup;
    found = null; trouble = '';
    others(false);
    drawSet();
    if (!s || !s.loader) return;
    try { const r = await Perf.find(A.reach, s); if (my === turn) found = r; } catch (e) { if (my === turn) trouble = e.message; }
    if (my === turn) drawSet();
  }
  function drawSet() {
    const text = $('set-text'), btn = $('set-add'), left = $('set-left');
    btn.hidden = left.hidden = true;
    U.fill($('set'));
    if (!A.setup) { text.textContent = ''; return; }
    if (!A.setup.loader) { text.textContent = PLAIN; return; }
    if (trouble) { U.fill(text, `${trouble}. `, el('button', { type: 'button', class: 'link', text: 'Try again', onclick: load })); return; }
    if (!found) { text.textContent = `Looking for the best ones for ${A.text()}…`; return; }
    if (!found.length) { text.textContent = `BloodCraft knows no performance mod for ${A.text()}. The sites may have some, below.`; return; }
    const r = (adding && last) || (last = Perf.set(found, { check: (files) => Check.run(A.setup, files), have: A.files() }));
    text.textContent = `One mod for each job, the best one there is for ${A.text()}, checked against each other and against your list.`;
    U.rows($('set'), Known.roles.map(({ role }) => {
      const t = r.take.find((x) => x.role === role), h = r.there.find((x) => x.role === role);
      if (t) return root.UiMods.row(t.project, t.what);
      if (!h) return null;
      const e = A.list.entries().find((x) => x.key === h.key);
      return e && e.project ? root.UiMods.row(e.project, h.what) : el('li', { class: 'row plain' }, el('div', { class: 't' }, el('div', { class: 'n' }, h.name, ' ', el('span', { class: 'm', text: 'your own file' })), el('div', { class: 'd', text: h.what })));
    }));
    btn.hidden = !r.take.length && !adding;
    btn.setAttribute('aria-disabled', String(!!adding));
    btn.textContent = adding || `Add ${r.take.length === 1 ? 'it' : `all ${r.take.length}`}`;
    btn.onclick = () => { if (!adding) addAll(r.take.map((x) => x.project)); };
    left.hidden = !r.left.length;
    left.firstElementChild.textContent = `${U.count(r.left.length, 'other')} left out`;
    U.fill(left.lastElementChild, r.left.map((x) => el('li', {}, el('strong', { text: x.project.name }), `: ${x.why}`)));
  }
  async function addAll(projects) {
    let done = 0;
    const say = () => { adding = $('set-add').textContent = `Adding ${done} of ${projects.length}`; $('set-add').setAttribute('aria-disabled', 'true'); };
    say();
    const failed = [];
    await Promise.all(projects.map(async (p) => { const e = await A.list.add(p); if (e.state !== 'ok') failed.push(p.name); done++; say(); }));
    adding = '';
    drawSet();
    A.toast(failed.length ? `Added, except ${U.some(failed, 3)}` : `${U.count(projects.length, 'performance mod')} added`, failed.length > 0);
  }

  // ---------------------------------------------------------------- all performance mods of the sites
  let items = [], next = null, page = 0, say = '';
  async function others(more) {
    const my = ++page, s = A.setup;
    if (!more) { items = []; next = null; }
    say = s && s.loader ? 'Loading…' : '';
    drawOthers();
    if (!s || !s.loader) return;
    try {
      const r = await A.sites.search({ text: '', game: s.game, loader: s.loader, filter: 'performance', from: more ? next : undefined });
      if (my !== page) return;
      items = items.concat(r.items.filter((p) => !items.some((x) => x.site === p.site && x.id === p.id)));
      next = r.more ? r.next : null;
      say = items.length ? `${r.total.toLocaleString('en')} for ${A.text()}, most used first` : `None for ${A.text()}`;
    } catch (e) { if (my !== page) return; say = e.message; }
    drawOthers();
  }
  function drawOthers() {
    $('others-text').textContent = say;
    U.rows($('others'), items.map((p) => root.UiMods.row(p)));
    $('others-more').hidden = !next;
  }

  // ---------------------------------------------------------------- JVM flags
  const GB = [2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128], CORES = [1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32];
  const own = navigator.hardwareConcurrency || 4, ram = navigator.deviceMemory && navigator.deviceMemory < 8 ? navigator.deviceMemory : 16;
  let want = { memory: GB.includes(ram) ? ram : 4, cores: own, side: 'client' };
  function drawFlags() {
    if (!A.setup) return;
    const r = Flags.make({ java: A.setup.java, side: want.side, memory: want.memory * 1024, cores: want.cores, mods: A.list.entries().length, game: A.setup.normal });
    $('f-say').textContent = `Minecraft ${A.setup.game} runs with Java ${A.setup.java}. This ${want.side === 'server' ? 'server' : 'setup'} gets ${(r.heap / 1024).toFixed(1).replace('.0', '')} GB of memory.`;
    U.fill($('f-line'), r.flags.map((f, i) => [i ? ' ' : '', el('span', { text: f.flag })]));
    U.fill($('f-notes'), r.notes.map((t) => el('li', { text: t })), want.side === 'client' && el('li', { class: 'muted', text: `If your launcher has a field of its own for memory (Prism Launcher, CurseForge), enter ${r.heap} MB there and leave out -Xms and -Xmx.` }));
    U.fill($('f-list'), r.flags.map((f) => [el('dt', { text: f.flag }), el('dd', { text: f.why })]));
  }
  async function copy() {
    const text = $('f-line').textContent.trim();
    try { await navigator.clipboard.writeText(text); } catch (e) {
      const t = el('textarea', { style: 'position:fixed;top:0;opacity:0' }); t.value = text; document.body.append(t); t.select();
      const ok = document.execCommand('copy'); t.remove();
      if (!ok) { A.toast('Select the line and copy it by hand', true); return; }
    }
    A.toast('JVM flags copied');
  }
  function fields() {
    const options = (list, has, name) => Array.from(new Set(list.concat(has))).sort((a, b) => a - b).map((n) => el('option', { value: String(n), selected: n === has, text: name(n) }));
    U.fill($('f-memory'), options(GB, want.memory, (n) => `${n} GB`)); U.fill($('f-cores'), options(CORES, want.cores, String));
    $('f-side').value = want.side;
  }

  root.UiPerf = { init() {
    A.store.get('flags').then((s) => { if (s) want = Object.assign(want, s); fields(); drawFlags(); });
    fields();
    for (const [id, k] of [['f-memory', 'memory'], ['f-cores', 'cores'], ['f-side', 'side']]) $(id).addEventListener('change', () => { want[k] = k === 'side' ? $(id).value : Number($(id).value); A.store.set('flags', want); drawFlags(); });
    $('f-copy').addEventListener('click', copy);
    $('others-more').addEventListener('click', () => others(true));
    const look = () => { const now = A.text(); if (A.tab === 'perf' && now && now !== shown) { shown = now; load(); } };
    A.on('tab', look);
    A.on('setup', () => { drawFlags(); look(); });
    let drawing = 0;
    const again = () => { if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; drawFlags(); if (A.tab === 'perf') { drawSet(); drawOthers(); } }); };
    A.on('list', again); A.on('findings', again);
  } };
})(typeof self !== 'undefined' ? self : globalThis);
