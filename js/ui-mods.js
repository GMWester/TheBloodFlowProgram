/*! BloodCraft page "Mods": the search over the sites, the list, and saving it. Licensed GPL-2.0-only. */
(function (root) {
  'use strict';
  const U = root.UI, A = root.App, BF = root.BloodFlow, { Save, Source, Perf } = root, el = U.el, $ = (id) => document.getElementById(id);
  const SITE = { modrinth: 'Modrinth', curseforge: 'CurseForge' };

  // ---------------------------------------------------------------- a mod of a site, as a line
  const inList = (p) => A.list.entries().find((e) => { for (let x = e.project; x; x = x.also) if ((x.site === p.site && x.id === p.id) || (p.also && x.site === p.also.site && x.id === p.also.id)) return true; return false; });
  const links = (p) => { const out = []; for (let x = p; x; x = x.also) out.push(x); return out; };
  const web = (url) => /^https:\/\//.test(url || '');
  function picture(p) {
    const box = el('span', { class: 'pic' }, U.icon('block'));
    if (web(p.icon)) box.append(el('img', { src: p.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', width: '40', height: '40', onerror: (e) => e.target.remove() }));
    return box;
  }
  const busy = new Set();
  function button(p) {
    const e = inList(p), key = 'p ' + p.site + p.id;
    if (busy.has(key)) return el('button', { type: 'button', class: 'bf-btn small', 'aria-disabled': 'true', 'data-k': key, text: 'Adding…' });
    if (e) return el('button', { type: 'button', class: 'bf-btn small in', 'data-k': key, 'aria-label': `Remove ${p.name}`, text: 'Remove', onclick: () => { A.list.remove(e.key); } });
    return el('button', { type: 'button', class: 'bf-btn small', 'data-k': key, 'aria-label': `Add ${p.name}`, text: 'Add', onclick: () => add(p) });
  }
  async function add(p) {
    const key = 'p ' + p.site + p.id;
    busy.add(key); A.emit('list');
    try {
      const e = await A.list.add(p), more = A.list.entries().filter((x) => x.because === e.key).length;
      if (e.state === 'ok') A.say(`${p.name} is in the list${more ? `, with ${U.count(more, 'mod')} it needs` : ''}`); else A.toast(`${p.name}: ${e.note}`, true);
    } finally { busy.delete(key); A.emit('list'); }
  }
  /** One mod of a site; what: a line of its own instead of its description. */
  function row(p, what) {
    const e = inList(p), mark = e ? '' : Perf.mark(p, A.files());
    return el('li', { class: 'row' }, picture(p),
      el('div', { class: 't' }, el('div', { class: 'n' }, el('button', { type: 'button', class: 'link', text: p.name, title: `Open its page on ${SITE[p.site]}`, onclick: () => BF.openUrl(p.page) }), ' ',
        el('span', { class: 'm' }, [p.author && `by ${p.author}, `, p.downloads ? `${U.num(p.downloads)} downloads, ` : '', links(p).map((x) => SITE[x.site]).join(' and ')].filter(Boolean).join('')))),
      el('div', { class: 'do' }, button(p)),
      el('div', { class: 't' }, el('div', { class: 'd', text: what || p.summary }), mark && el('div', { class: 'w', text: mark })));
  }

  // ---------------------------------------------------------------- searching
  let filter = 'all', turn = 0, timer = 0, items = [], next = null, state = '';
  async function search(more) {
    const my = ++turn, text = $('q').value.trim(), s = A.setup;
    if (!s || !s.loader) { items = []; next = null; state = s ? 'Plain Minecraft runs no mods. Choose a loader above to look for some.' : ''; drawResults(); return; }
    if (!more) { items = []; next = null; }
    state = 'Searching…';
    drawResults();
    let r = null;
    try { r = await A.sites.search({ text, game: s.game, loader: s.loader, filter, from: more ? next : undefined }); } catch (e) { if (my !== turn) return; state = e; drawResults(); return; }
    if (my !== turn) return;
    items = items.concat(r.items.filter((p) => !items.some((x) => x.site === p.site && x.id === p.id)));
    next = r.more ? r.next : null;
    state = !items.length ? `Nothing found${text ? ` for "${text}"` : ''} for ${A.text()}.` : `${U.count(r.total, 'mod')} for ${A.text()}${r.notes.length ? `. ${r.notes.map((n) => `${SITE[n.site]} is missing: ${n.text}`).join('. ')}` : ''}.`;
    drawResults();
  }
  function drawResults() {
    const bad = state instanceof Error;
    U.fill($('found'), bad ? [`${state.message}. Your list still works. `, el('button', { type: 'button', class: 'link', text: 'Search again', onclick: () => search() })] : state,
      !bad && A.setup && A.setup.loader && !A.key() && state !== 'Searching…' ? [' Mods that are only on CurseForge are missing here: it answers apps only with a key. ', el('button', { type: 'button', class: 'link', text: 'Enter one', onclick: () => BF.settings.open() })] : null);
    U.rows($('results'), items.map((p) => row(p)));
    $('more').hidden = !next;
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => search(), 350); };

  // ---------------------------------------------------------------- the list
  const COMES = { file: 'your own file' };
  function line(e) {
    const p = e.project, by = e.because && A.list.entries().find((x) => x.key === e.because), stops = A.findings.some((f) => f.level === 'stop' && f.keys.includes(e.key));
    const more = [e.file ? e.file.name : '', e.file && e.file.channel !== 'release' ? `${e.file.channel} version` : '', by ? `needed by ${by.name}` : '', !p ? COMES.file : ''].filter(Boolean).join(', ');
    return el('li', { class: 'row plain' + (e.state === 'none' || e.state === 'failed' ? ' off' : '') },
      el('div', { class: 't' }, el('div', { class: 'n' }, p ? el('button', { type: 'button', class: 'link', text: e.name, title: `Open its page on ${SITE[p.site]}`, onclick: () => BF.openUrl(p.page) }) : e.name),
        el('div', { class: 'm', text: e.state === 'looking' ? 'Looking for its file…' : more }),
        e.note && el('div', { class: 'w' }, e.note, e.state === 'failed' && [' ', el('button', { type: 'button', class: 'link', text: 'Look again', onclick: () => A.list.setSetup(A.setup) })]),
        stops && el('div', { class: 'w' }, el('button', { type: 'button', class: 'link', text: 'Stops the game: see Check', onclick: () => A.show('check') }))),
      el('button', { type: 'button', class: 'iconbtn', 'data-k': 'x ' + e.key, 'aria-label': `Remove ${e.name}`, title: 'Remove', onclick: () => { A.list.remove(e.key); } }, U.icon('x')));
  }
  let drawing = 0;
  /** Many changes come at once while files are looked up: drawn once per picture. */
  function drawSoon() { if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; drawList(); drawResults(); }); }
  function drawList() {
    const all = A.list.entries(), n = all.length, bytes = all.reduce((t, e) => t + (e.file ? e.file.size : 0), 0), byName = (a, b) => a.name.localeCompare(b.name);
    const own = all.filter((e) => !e.because).sort(byName), brought = all.filter((e) => e.because).sort(byName);
    for (const id of ['n-mods', 'n-list']) { $(id).textContent = String(n); $(id).hidden = !n; }
    $('total').textContent = n ? `${U.count(n, 'mod')}, ${U.size(bytes)}` : '';
    $('empty').hidden = n > 0; $('clear').hidden = !n; $('save').disabled = !all.some((e) => e.file);
    U.rows($('list'), [own.map(line), brought.length > 0 && el('li', { class: 'sub', text: 'Brought along, because others need them' }), brought.map(line)]);
    drawWaiting();
  }

  // ---------------------------------------------------------------- files only the user can get
  let watching = null;
  function drawWaiting() {
    const w = A.list.waiting(), box = $('waiting'), canWatch = BF.inApp && !A.mobile;
    box.hidden = !w.length;
    if (!w.length) { if (watching) { watching = null; A.toast('All files are here'); } return; }
    U.fill(box, el('p', {}, el('strong', { text: U.count(w.length, 'file') }), ` can only be downloaded on ${w.length === 1 ? 'its page' : 'their pages'}, because the authors want it so: ${U.some(w.map((x) => x.name), 3)}.`),
      watching ? el('p', { class: 'muted', role: 'status', text: `Watching ${watching.name}: a file that arrives there is taken at once.` }) : el('p', { class: 'muted', text: canWatch ? 'Open the pages and press download there; BloodCraft takes the files from your Downloads folder.' : 'Open the pages, press download there, then add the files here.' }),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'bf-btn small primary', text: w.length === 1 ? 'Open the page' : 'Open the pages', onclick: async () => { for (const x of w) await BF.openUrl(x.page); if (canWatch) watch(); } }),
        canWatch && (watching ? [el('button', { type: 'button', class: 'bf-btn small', text: 'Another folder', onclick: async () => { await BF.files.forget(watching).catch(() => { /* not kept */ }); await A.store.set('downloads', ''); watching = null; watch(); } }), el('button', { type: 'button', class: 'bf-btn small', text: 'Stop watching', onclick: () => { watching = null; drawWaiting(); } })] : el('button', { type: 'button', class: 'bf-btn small', text: 'Watch my Downloads folder', onclick: () => watch() })), el('button', { type: 'button', class: 'bf-btn small', text: 'Add files', onclick: () => A.pickFiles() })));
  }
  /** Looks into the Downloads folder every two seconds until every file is there. */
  async function watch() {
    if (watching) return;
    const kept = await A.store.get('downloads'), folders = await BF.files.remembered().catch(() => []);
    let folder = kept && folders.find((f) => f.folder && f.name === kept);
    if (!folder) {
      [folder] = (await BF.files.pick({ folder: true, title: 'Choose your Downloads folder' })) || [];
      if (!folder) { drawWaiting(); return; }
      await BF.files.remember(folder).catch(() => { /* asked again next time */ });
      await A.store.set('downloads', folder.name);
    }
    const me = watching = folder, seen = new Set();
    drawWaiting();
    while (watching === me && A.list.waiting().length) {
      const sizes = new Set(A.list.waiting().map((x) => x.size));
      let items = [];
      try { items = await BF.files.folder.list(folder); } catch (e) { watching = null; A.toast(`${folder.name} cannot be read: ${e.message}`, true); break; }
      for (const f of items) { const k = `${f.name} ${f.size} ${f.modified}`; if (f.folder || !sizes.has(f.size) || seen.has(k)) continue; seen.add(k); try { if (await A.list.offer(Source.ofDoc(f))) A.say(`${f.name} is here`); } catch (e) { seen.delete(k); /* still being written */ } }
      if (A.list.waiting().length) await new Promise((r) => setTimeout(r, 2000));
    }
    drawWaiting();
  }

  // ---------------------------------------------------------------- saving
  const canWrite = () => BF.inApp && !!(BF.files.folder && BF.files.folder.write) && !A.mobile;
  const packName = () => (A.pack && A.pack.name) || `My ${A.setup.game} mods`, fileName = () => packName().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100);
  function savePanel() {
    const w = A.list.waiting().length, none = A.list.entries().filter((e) => !e.file || e.state === 'none').length;
    const way = (name, text, go) => el('li', {}, el('button', { type: 'button', class: 'choice', onclick: () => { p.close(); go().catch((e) => A.toast(`Saving failed: ${e.message}`, true)); } }, el('span', { class: 'n', text: name }), el('span'), el('span', { class: 'd', text })));
    const p = U.panel({ title: 'Save the mods', body: [el('ul', { class: 'rows' }, canWrite() && way('Into a folder', 'For your launcher: choose the mods folder of the game.', toFolder), way('As a zip', 'All jar files in one file.', toZip), root.Packs && A.setup.build && ['fabric', 'quilt', 'forge', 'neoforge'].includes(A.setup.loader) && way('As a modpack (.mrpack)', 'For the Modrinth App, Prism Launcher and others. It holds links instead of files, so it is small.', toPack)),
      A.pack && A.pack.whole && el('p', { class: 'small', text: `Only the mods are saved, not the settings, resource packs and shaders of ${A.pack.name}.` }), w > 0 && el('p', { class: 'small', text: `${U.count(w, 'file')} can only be downloaded on the mods' pages and will be missing.` }), none > 0 && el('p', { class: 'small', text: `${U.count(none, 'mod')} without a file for this setup will be missing.` })] });
  }
  async function work(title, go) {
    const bar = U.progress(title);
    try { return await go({ onProgress: (n, of) => bar.set(n, of, `${n} of ${of} files`), stop: bar.stopped }); } finally { bar.close(); }
  }
  function tell(r, where) {
    if (r.stopped) { A.toast(`Stopped after ${U.count(r.saved.length, 'file')}`); return; }
    A.toast(`${U.count(r.saved.length, 'mod')} saved ${where}`);
    if (r.failed.length) U.panel({ title: `${U.count(r.failed.length, 'file')} missing`, body: el('ul', { class: 'bare' }, r.failed.map((f) => el('li', {}, el('strong', { text: f.name }), `: ${f.why}`))) });
  }
  async function toFolder() {
    const [folder] = (await BF.files.pick({ folder: true, title: 'Choose the mods folder' })) || [];
    if (!folder) return;
    const names = new Set(A.list.names().values()), there = (await BF.files.folder.list(folder).catch(() => [])).filter((f) => !f.folder && /\.(jar|litemod)$/i.test(f.name));
    const same = there.filter((f) => names.has(f.name)).length, others = there.length - same;
    if (there.length && !await U.ask(`Save into ${folder.name}`, [others ? `There are ${U.count(others, 'other mod')} in this folder. They stay, and the game will load them too. ` : '', same ? `${U.count(same, 'file')} of the same name will be replaced.` : ''].join(''), [{ label: 'Save here', value: true, primary: true }, { label: 'Cancel', value: false }])) return;
    tell(await work('Saving the mods', (o) => Save.each(A.list, async (name, blob) => { await BF.files.folder.write(folder, name, blob); }, o)), `into ${folder.name}`);
  }
  async function toZip() {
    const r = await work('Fetching the mods', (o) => Save.zip(A.list, o));
    if (r.stopped) { tell(r); return; }
    if (await BF.files.saveAs(r.blob, { name: `${fileName()}.zip`, types: [{ name: 'Zip archive', extensions: ['zip'] }] })) tell(r, 'as a zip');
  }
  async function toPack() {
    const r = await work('Making the modpack', (o) => Save.mrpack(A.list, Object.assign({ name: packName(), setup: A.setup }, o)));
    if (r.stopped) { tell(r); return; }
    if (await BF.files.saveAs(r.blob, { name: `${fileName()}.mrpack`, types: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }] })) tell(r, 'as a modpack');
  }

  // ---------------------------------------------------------------- wiring
  function part(which) {
    $('page-mods').setAttribute('data-show', which);
    $('show-find').setAttribute('aria-pressed', String(which === 'find')); $('show-list').setAttribute('aria-pressed', String(which === 'list'));
  }
  root.UiMods = { row, add, inList, search(text) { $('q').value = text; filter = 'all'; press(); part('find'); A.show('mods'); search(); }, init() {
    part('find');
    $('show-find').addEventListener('click', () => part('find')); $('show-list').addEventListener('click', () => part('list'));
    $('q').addEventListener('input', soon);
    $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); search(); } });
    $('filters').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.getAttribute('data-filter'); press(); search(); });
    $('more').addEventListener('click', () => search(true));
    $('add-files').addEventListener('click', () => A.pickFiles().catch((e) => A.toast(e.message, true)));
    $('add-folder').addEventListener('click', () => A.pickFolder().catch((e) => A.toast(e.message, true)));
    $('add-folder').hidden = !BF.inApp || A.mobile;
    $('drop-hint').hidden = A.mobile;
    $('save').addEventListener('click', savePanel);
    $('clear').addEventListener('click', async () => { if (await U.ask('Empty the list', `All ${U.count(A.list.entries().length, 'mod')} are taken out.`, [{ label: 'Empty it', value: true, primary: true }, { label: 'Keep them', value: false }])) { A.from(null); A.list.clear(); } });
    let was = '';
    A.on('setup', () => { const now = A.text(); if (now !== was) { was = now; search(); } drawSoon(); });
    A.on('settings', () => search());
    A.on('list', drawSoon); A.on('findings', drawSoon); A.on('part', part);
    drawList();
  } };
  function press() { for (const b of $('filters').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.getAttribute('data-filter') === filter)); }
})(typeof self !== 'undefined' ? self : globalThis);
