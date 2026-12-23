/*! BloodCraft page "Check": what does not fit together, with a way out of it, and crash reports. Licensed GPL-2.0-only. */
(function (root) {
  'use strict';
  const U = root.UI, A = root.App, BF = root.BloodFlow, { Crash } = root, el = U.el, $ = (id) => document.getElementById(id);
  const HOW = { declared: 'The mods say so themselves.', files: 'Found in the files.', known: 'Known to BloodCraft; the mods do not say it.' };
  const nameOf = (key) => { const e = A.list.entries().find((x) => x.key === key); return e ? e.name : ''; };
  const fileOf = (key) => { const e = A.list.entries().find((x) => x.key === key); return e && e.file ? e.file.name : nameOf(key); };
  const code = (f) => `${f.kind} ${f.keys.join(' ')} ${f.text}`;

  // ---------------------------------------------------------------- doing what a finding proposes
  const doing = new Set(), failed = new Map(); // by the finding
  async function run(f) {
    const id = code(f);
    doing.add(id); failed.delete(id); draw();
    try { A.toast(await A.fix.run(f)); } catch (e) { failed.set(id, e); A.say(e.message); } finally { doing.delete(id); draw(); }
  }
  const LABEL = { other: 'Look for a file that fits', version: 'Take a version that fits', build: 'Take a build that fits' };
  function buttons(f) {
    const id = code(f), fix = f.fix, out = [], bad = failed.get(id);
    if (doing.has(id)) return el('div', { class: 'actions' }, el('button', { type: 'button', class: 'bf-btn small', 'aria-disabled': 'true', 'data-k': 'f ' + id, text: 'Working…' }));
    if (fix && LABEL[fix.action]) out.push(el('button', { type: 'button', class: 'bf-btn small', 'data-k': 'f ' + id, text: LABEL[fix.action], onclick: () => run(f) }));
    if (fix && fix.action === 'add') out.push(el('button', { type: 'button', class: 'bf-btn small', 'data-k': 'f ' + id, text: `Add ${fix.id}`, onclick: () => run(f) }));
    const first = fix && fix.action === 'remove' ? fix.key : null;
    for (const key of (first ? [first] : []).concat(f.keys.filter((k) => k !== first)).slice(0, 2)) if (nameOf(key)) out.push(el('button', { type: 'button', class: 'bf-btn small', 'data-k': `r ${id} ${key}`, text: `Remove ${f.kind === 'twice' ? fileOf(key) : nameOf(key)}`, onclick: () => run(Object.assign({}, f, { fix: { action: 'remove', key } })) }));
    return [bad && el('p', { class: 'small' }, `${bad.message}. `, bad.search && el('button', { type: 'button', class: 'link', text: `Search for "${bad.search}"`, onclick: () => root.UiMods.search(bad.search) })), el('div', { class: 'actions' }, out)];
  }
  const finding = (f) => el('div', { class: `finding ${f.level}` }, el('p', { text: /[.!?]$/.test(f.text) ? f.text : f.text + '.' }), el('p', { class: 'muted small', text: HOW[f.how] || '' }), buttons(f));

  // ---------------------------------------------------------------- the verdict
  let progress = null;
  function draw() {
    const all = A.list.entries(), looked = all.filter((e) => e.about).length, stops = A.findings.filter((f) => f.level === 'stop'), warns = A.findings.filter((f) => f.level !== 'stop');
    const badge = $('n-check');
    badge.hidden = !A.findings.length; badge.textContent = String(A.findings.length); badge.className = stops.length ? 'stop' : '';
    badge.setAttribute('aria-label', `${stops.length} that stop the game, ${warns.length} worth a look`);
    if (A.tab !== 'check') return;
    const busy = !!progress || A.pending();
    $('reading').hidden = !busy;
    if (progress) { $('read-bar').max = progress.total; $('read-bar').value = progress.done; $('read-text').textContent = `Looking into the mods: ${progress.done} of ${progress.total}`; }
    const v = $('verdict'), plain = A.setup && !A.setup.loader;
    if (!all.length) U.fill(v, el('h2', { text: 'Nothing to check yet' }), el('p', { class: 'muted', text: 'Add mods, or open a modpack: BloodCraft looks into every file and says what does not fit together.' }), el('div', { class: 'actions', style: 'margin-top:.6rem' }, el('button', { type: 'button', class: 'bf-btn small', text: 'Open a modpack', onclick: () => A.pickFiles().catch((e) => A.toast(e.message, true)) })));
    else if (plain) U.fill(v, el('h2', { text: 'Plain Minecraft runs no mods' }), el('p', { class: 'muted', text: 'Choose a loader above to check the list with it.' }));
    else {
      const still = A.blind(), why = Array.from(new Set(still.map((e) => e.note).filter(Boolean))), key = still.some((e) => e.state === 'failed') && !A.key();
      if (A.failed && !busy) { U.fill(v, el('h2', { class: 'bad', text: 'The check broke off' }), el('p', { class: 'small', text: `Something in these mods is more than BloodCraft can handle: ${A.failed}` })); U.fill($('findings')); if (report) drawReport(); return; }
      const head = busy ? 'Checking…' : stops.length ? `${U.count(stops.length, 'problem')} will stop the game` : warns.length ? 'Nothing here stops the game' : still.length ? 'Nothing found so far' : 'Nothing speaks against this setup';
      const text = `Looked into ${looked === all.length ? `all ${U.count(all.length, 'mod')}` : `${looked} of ${U.count(all.length, 'mod')}`}: version of the game, loader and its build, Java, what the mods need and what they do not get along with, doubled and damaged files.`;
      U.fill(v, el('h2', { class: busy ? '' : stops.length ? 'bad' : !warns.length && !still.length ? 'good' : '' }, !busy && !stops.length && !warns.length && !still.length && U.icon('check'), head), el('p', { class: 'muted small', text: `${text}${!stops.length && !busy ? ' What only shows while playing cannot be seen this way.' : ''}` }),
        !busy && still.length > 0 && el('p', { class: 'small' }, A.stopped() ? 'Stopped, so what is missing cannot be said yet. ' : `${U.some(still.map((e) => e.name), 3)} could not be looked into${why.length ? ` (${why[0]})` : ''}. `, key && !A.stopped() ? el('button', { type: 'button', class: 'link', text: 'Enter one', onclick: () => BF.settings.open() }) : el('button', { type: 'button', class: 'link', text: A.stopped() ? 'Go on' : 'Try again', onclick: () => A.again() })));
    }
    U.rows($('findings'), plain || busy ? [] : [stops.length > 0 && el('div', { class: 'findings' }, el('h3', { text: 'Will not start' }), stops.map(finding)), warns.length > 0 && el('div', { class: 'findings' }, el('h3', { text: 'Worth a look' }), warns.map(finding))]);
    if (report) drawReport();
  }

  // ---------------------------------------------------------------- crash reports
  let report = null, name = '', chosen = 0;
  function take(text, called) { report = Crash.read(text); name = called; drawReport(); }
  async function open(i) { chosen = i; const r = A.reports[i]; if (r) try { take(await r.text(), r.name); } catch (e) { A.toast(`${r.name} cannot be read: ${e.message}`, true); } }
  function drawReport() {
    const r = report, box = $('crash-result'), hits = Crash.match(r, A.files()), many = A.reports.length > 1 && el('label', { class: 'field' }, el('span', { text: 'The pack holds several' }), el('select', { onchange: (e) => open(Number(e.target.value)) }, A.reports.map((x, i) => el('option', { value: String(i), selected: i === chosen, text: x.name }))));
    if (!r.kind) { U.fill(box, many, el('p', { text: `There is no crash in ${name || 'this text'}.` })); return; }
    const known = new Set(); for (const f of A.files()) if (f.about) for (const m of f.about.mods) known.add(m.id.toLowerCase());
    const strangers = Array.from(new Set(r.suspects.filter((s) => s.sure && s.id && !known.has(s.id.toLowerCase())).map((s) => s.id)));
    const other = A.setup && ((r.game && r.game !== A.setup.game) || (r.loader && A.setup.loader && r.loader !== A.setup.loader));
    const blame = (h) => { const f = { kind: 'crash', keys: [h.key], text: nameOf(h.key), fix: { action: 'remove', key: h.key } }; return el('div', { class: `finding ${h.sure ? 'stop' : 'warn'}` }, el('p', {}, el('strong', { text: nameOf(h.key) }), `: ${h.why}`), el('p', { class: 'line', text: h.line }), buttons(f)); };
    const lacks = (m) => ({ kind: 'missing', keys: hits.map((h) => h.key), text: m.id, fix: { action: 'add', id: m.id, specs: [] } });
    U.fill(box, many, el('div', { class: 'findings' },
      el('p', { class: 'small muted', text: name ? `From ${name}` : '' }),
      r.cause && el('p', { class: 'line', text: r.cause }),
      other && el('p', { class: 'small', text: `It comes from ${[r.game, r.loader && A.loaderName(r.loader)].filter(Boolean).join(' with ')}, your setup is ${A.text()}.` }),
      r.needsJava > 0 && el('p', { text: `It was started with Java ${r.java}, but something in it needs Java ${r.needsJava}. Choose Java ${r.needsJava} in your launcher.` }),
      r.memory && el('p', {}, 'The game ran out of memory. ', el('button', { type: 'button', class: 'link', text: 'See how much it should get', onclick: () => A.show('perf') })),
      hits.length > 0 && el('h3', { text: hits[0].sure ? 'To blame' : 'Most likely' }), hits.slice(0, 6).map(blame),
      r.missing.map((m) => el('div', { class: 'finding stop' }, el('p', { text: `${m.id} is missing; ${nameOfId(m.by)} needs it${m.spec && !/^any/.test(m.spec) ? ` (${m.spec})` : ''}` }), !known.has(m.id.toLowerCase()) && buttons(lacks(m)))),
      strangers.length > 0 && el('p', { class: 'small', text: `It also names ${U.some(strangers, 4)}, which is not in your list.` }),
      !hits.length && !strangers.length && !r.missing.length && !r.memory && !r.needsJava && el('p', { text: A.list.entries().length ? 'It points to none of your mods.' : 'It names no mod. Add the mods of this game to the list, and BloodCraft can tell whose code it is.' }),
      r.absent.length > 0 && el('p', { class: 'small muted', text: `Nobody has ${U.some(r.absent.slice(0, 2), 2)}: the mod it belongs to is missing, or there in another version.` })));
  }
  const nameOfId = (id) => { for (const f of A.files()) if (f.about) { const m = f.about.mods.find((x) => x.id.toLowerCase() === String(id).toLowerCase()); if (m) return m.name; } return id; };
  function paste() {
    const area = el('textarea', { 'aria-label': 'Crash report or log', spellcheck: 'false', placeholder: 'Paste the crash report or the log here' });
    const p = U.panel({ title: 'Paste a crash report', body: [area, el('div', { class: 'actions' }, el('button', { type: 'button', class: 'bf-btn primary', text: 'Look into it', onclick: () => { const t = area.value; if (!t.trim()) { area.focus(); return; } p.close(); A.reports = []; take(t, ''); } }))] });
  }

  root.UiCheck = { init() {
    $('read-stop').addEventListener('click', () => A.stopReading());
    $('crash-file').addEventListener('click', () => A.pickFiles(['.txt', '.log']).catch((e) => A.toast(e.message, true)));
    $('crash-paste').addEventListener('click', paste);
    let drawing = 0;
    const soon = () => { if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; draw(); }); };
    for (const what of ['findings', 'list', 'setup', 'tab']) A.on(what, soon);
    A.on('reading', (p) => { progress = p; soon(); });
    A.on('reports', () => { report = null; U.fill($('crash-result')); if (A.reports.length) { A.reports.sort((a, b) => (/^crash-/.test(b.name) ? 1 : 0) - (/^crash-/.test(a.name) ? 1 : 0) || (a.name < b.name ? 1 : -1)); open(0); } });
  } };
})(typeof self !== 'undefined' ? self : globalThis);
