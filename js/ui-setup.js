/*! BloodCraft page, top: the setup as a sentence whose values open a list to choose from. Licensed GPL-2.0-only. */
(function (root) {
  'use strict';
  const U = root.UI, A = root.App, el = U.el, $ = (id) => document.getElementById(id);
  const GROUPS = [['release', 'Releases'], ['snapshot', 'Snapshots'], ['beta', 'Betas'], ['alpha', 'Alphas']], MOST = 300;
  let group = 'release';

  function render() {
    const s = A.setup;
    $('pick-game').textContent = s ? s.game : 'version';
    $('word-with').textContent = s && !s.loader ? 'without' : 'with';
    $('pick-loader').textContent = !s ? 'loader' : s.loader ? A.loaderName(s.loader) : 'mods';
    $('pick-build').hidden = !(s && s.build);
    $('pick-build').textContent = (s && s.build) || '';
  }
  const choice = (o) => el('li', {}, el('button', { type: 'button', class: 'choice', 'aria-current': o.now ? 'true' : null, onclick: o.go }, el('span', { class: 'n', text: o.name }), el('span', { class: 'm', text: o.more }), o.text && el('span', { class: 'd', text: o.text })));
  const toCurrent = (box) => { const c = box.querySelector('[aria-current]'); if (c) c.scrollIntoView({ block: 'center' }); };
  const nothing = () => [el('p', { text: `The list could not be loaded. ${A.trouble}` }), el('div', { class: 'actions' }, el('button', { type: 'button', class: 'bf-btn', text: 'Try again', onclick: async (e) => { e.target.disabled = true; await A.loadLists(); if (!A.setup && A.versions.length) await A.changeSetup({ game: A.releases()[0], loader: 'fabric' }); A.say(A.trouble); } }))];

  function pickGame() {
    const list = el('ul', { class: 'rows' }), q = el('input', { type: 'search', placeholder: 'Search a version', 'aria-label': 'Search a version', autocomplete: 'off', spellcheck: 'false' }), chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Which versions' }), note = el('p', { class: 'muted small' });
    const p = U.panel({ title: 'Minecraft version', body: A.versions.length ? [el('label', { class: 'search' }, U.icon('search'), q), chips, list, note] : nothing() });
    if (!A.versions.length) return;
    const chosen = A.setup && A.entry(A.setup.game);
    group = chosen ? chosen.type : 'release';
    function draw() {
      const text = q.value.trim().toLowerCase(), fits = (v) => (v.id.toLowerCase() === text ? 0 : v.id.toLowerCase().startsWith(text) ? 1 : 2);
      const hits = A.versions.filter((v) => (text ? v.id.toLowerCase().includes(text) : v.type === group));
      if (text) hits.sort((a, b) => fits(a) - fits(b) || b.time - a.time);
      U.fill(chips, text ? null : GROUPS.map(([id, name]) => el('button', { type: 'button', 'aria-pressed': String(id === group), onclick: () => { group = id; draw(); } }, name, el('b', { text: ' ' + A.versions.filter((v) => v.type === id).length }))));
      U.fill(list, hits.slice(0, text ? MOST : 2000).map((v) => choice({ name: v.id, more: U.date(v.time), now: A.setup && v.id === A.setup.game, go: () => { p.close(); A.changeSetup({ game: v.id }); } })));
      note.textContent = !hits.length ? `No version of Minecraft has "${q.value.trim()}" in its name.` : A.versionsAt ? `Without a network: this list is from ${U.date(A.versionsAt)}.` : '';
      if (!text) toCurrent(list);
    }
    q.addEventListener('input', draw);
    q.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; e.preventDefault(); const one = list.querySelector('button'); if (one && q.value.trim()) one.click(); });
    draw();
  }

  function pickLoader() {
    if (!A.setup || !A.lists) return;
    const all = A.loaders(A.setup.game), list = el('ul', { class: 'rows' }), missing = A.lists.missing.map(A.loaderName);
    const p = U.panel({ title: `Mod loader for ${A.setup.game}`, body: [list, missing.length > 0 && el('p', { class: 'muted small' }, `The list of ${U.some(missing, 4)} could not be loaded. `, el('button', { type: 'button', class: 'link', text: 'Try again', onclick: async () => { p.close(); await A.loadLists(); pickLoader(); } }))] });
    const take = (id) => () => { p.close(); A.changeSetup({ loader: id }); };
    U.fill(list, all.map((l) => choice({ name: l.name, more: l.builds.length ? root.Loaders.best(l) : '', text: l.note, now: l.id === A.setup.loader, go: take(l.id) })),
      choice({ name: 'No loader', more: '', text: 'Plain Minecraft, for its JVM flags only', now: !A.setup.loader, go: take('') }));
    toCurrent(list);
  }

  function pickBuild() {
    const l = A.loader(), list = el('ul', { class: 'rows' });
    if (!l) return;
    const p = U.panel({ title: `${l.name} for ${A.setup.game}`, body: list }), best = root.Loaders.best(l);
    U.fill(list, l.builds.map((b) => choice({ name: b.version, more: b.recommended ? 'recommended' : !b.stable ? 'test version' : b.version === best ? 'newest' : '', now: b.version === A.setup.build, go: () => { p.close(); A.changeSetup({ build: b.version }); } })));
    toCurrent(list);
  }

  root.UiSetup = { init() {
    $('pick-game').addEventListener('click', pickGame);
    $('pick-loader').addEventListener('click', pickLoader);
    $('pick-build').addEventListener('click', pickBuild);
    A.on('setup', render);
    render();
  } };
})(typeof self !== 'undefined' ? self : globalThis);
