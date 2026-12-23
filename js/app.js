/*!
 * BloodCraft app: holds the setup and the mod list, opens files, and keeps the check up to date. The
 * pages (js/ui-*.js) listen to it. Licensed GPL-2.0-only.
 *
 *   App.on(what, fn)   'setup' | 'list' | 'findings' | 'reading' ({ done, total } | null) | 'settings' | 'lists' | 'reports' | 'tab'
 *   App.changeSetup({ game, loader, build })   the rest is chosen to fit; every mod looks for its file
 *   App.openSources([source])                  jars, modpacks, crash reports, in any mix
 *   App.openFolder(folder document)            a mods folder as a pack
 */
(function (root) {
  'use strict';
  const U = root.UI, BF = root.BloodFlow, { Net, Versions, Loaders, Sites, Source, Zip, Jar, ModList, Packs, Check, Crash, Fix } = root;
  const A = root.App = { setup: null, versions: [], versionsAt: 0, lists: null, findings: [], reports: [], settings: {}, tab: 'mods', mobile: false, trouble: '', pack: null };
  const $ = (id) => document.getElementById(id);
  const watchers = {};
  A.on = (what, fn) => { (watchers[what] = watchers[what] || []).push(fn); };
  A.emit = (what, x) => (watchers[what] || []).forEach((fn) => fn(x));
  let quiet = 0;
  A.say = (text) => { $('status').textContent = text || ''; clearTimeout(quiet); quiet = setTimeout(() => { $('status').textContent = ''; }, 15000); };
  A.toast = (text, bad) => { A.say(text); BF.toast(text, { kind: bad ? 'error' : 'info' }); };
  const hostOf = (url) => { try { return new URL(url).hostname; } catch (e) { return String(url); } };

  // ---------------------------------------------------------------- what the parts below need from the app
  let count = 0, era = null; // era: whether files are read for a version up to 1.12.2, while a pack is opened
  /** A file fetched by the app, for servers a page may not read from. */
  async function whole(url, headers) {
    const name = `tmp/${Date.now().toString(36)}-${++count}.bin`;
    try {
      const r = await BF.files.download(name, url, { headers });
      if (r.status !== 200) throw new Net.Error(`${hostOf(url)} answered with error ${r.status}`, url, { status: r.status });
      return new Uint8Array(await BF.files.read(name, 'arrayBuffer'));
    } finally { BF.files.remove(name).catch(() => { /* gone already */ }); }
  }
  async function download(url) {
    let r;
    try { r = await root.fetch(url); } catch (e) {
      if (BF.inApp) return whole(url, {});
      throw new Error(`No connection to ${hostOf(url)}`);
    }
    if (!r.ok) throw new Error(`${hostOf(url)} answered with error ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }
  const memory = new Map(); // outside the app
  const keep = {
    put: (name, bytes) => (BF.inApp ? BF.files.write(name, bytes) : Promise.resolve(void memory.set(name, bytes))),
    remove: (name) => (BF.inApp ? BF.files.remove(name) : Promise.resolve(void memory.delete(name))),
    async source(name) {
      if (!BF.inApp) return memory.has(name) ? Source.ofBytes(name, memory.get(name)) : null;
      const f = (await BF.files.list(name.split('/')[0])).find((x) => x.name === name); // it lists folders, not single files
      return f ? Source.ofDoc({ name, size: f.bytes, url: BF.files.url(name) }) : null;
    },
  };
  A.key = () => String(A.settings.curseforgeKey || root.Key || '').trim();

  A.init = async function () {
    const ctx = await BF.ready();
    A.mobile = !!(ctx && ctx.app && ctx.app.mobile);
    A.settings = await BF.settings.all();
    BF.settings.onChange((s) => { const before = A.key(); A.settings = s; A.emit('settings'); if (A.key() !== before && A.setup) A.list.setSetup(A.setup); });
    A.store = { get: (k) => BF.storage.get(k), set: (k, v) => BF.storage.set(k, v) };
    A.net = Net.create({ fetch: (url, o) => root.fetch(url, o), app: BF.inApp ? (url, o) => BF.net.fetch(url, o) : undefined, whole: BF.inApp ? whole : undefined });
    A.sites = Sites.create({ net: A.net, key: A.key });
    const open = async (file) => Object.assign(await A.net.range(file.url, { size: file.size }), { remote: true });
    const describe = (source, name) => Jar.describe(source, name, { old: era === null ? Check.ancient(A.setup ? A.setup.game : '1.12.2') : era, deep: !source.remote });
    A.reach = { sites: A.sites, open, describe };
    A.list = ModList.create({ sites: A.sites, store: A.store, keep, describe, open, download });
    A.fix = Fix.create(Object.assign({ list: A.list, builds: () => (A.loader() || { builds: [] }).builds, setBuild: (build) => A.changeSetup({ build }) }, A.reach));
    if (BF.inApp) BF.files.remove('tmp').catch(() => { /* there is none */ });
    A.list.onChange(listChanged);
  };

  // ---------------------------------------------------------------- the setup
  A.entry = (id) => A.versions.find((v) => v.id === id);
  A.loaders = (game) => { const e = A.entry(game); return e && A.lists ? Loaders.forVersion(e, A.lists) : []; };
  A.loader = () => (A.setup ? A.loaders(A.setup.game).find((l) => l.id === A.setup.loader) : null);
  A.loaderName = (id) => (Loaders.ALL.find((l) => l.id === id) || { name: '' }).name;
  A.text = () => (A.setup ? A.setup.game + (A.setup.loader ? ` with ${A.loaderName(A.setup.loader)}` : '') : '');
  A.releases = () => A.versions.filter((v) => v.type === 'release').map((v) => v.id);

  /** A whole setup from what is known: the loader and build that fit are added. said: what had to be changed. */
  function complete(next) {
    const now = A.setup || {}, game = next.game || now.game, entry = A.entry(game), loaders = A.loaders(game), known = loaders.length > 0;
    let loader = next.loader !== undefined ? next.loader : now.loader, said = '';
    if (loader && known && !loaders.some((l) => l.id === loader) && !next.sure) {
      const other = loaders[0].id;
      said = `There is no ${A.loaderName(loader)} for ${game}; ${A.loaderName(other)} is chosen instead`;
      loader = other;
    }
    const same = game === now.game && loader === now.loader, l = loaders.find((x) => x.id === loader);
    const build = next.build !== undefined ? next.build : same && now.build ? now.build : l ? Loaders.best(l) : null;
    const java = entry ? Versions.javaByTime(entry) : now.java || 21;
    return { said, setup: { game, normal: Versions.normal(game, A.versions), loader: loader || '', build: loader ? build || null : null, java } };
  }
  /** The Java of the version by its own file: new ones may need another than the table knows. */
  async function preciseJava(setup) {
    const entry = A.entry(setup.game);
    if (!entry) return;
    try {
      const { value } = await Net.kept(A.store, 'java-' + entry.id, async () => Versions.javaOf(await A.net.json(entry.url)), 30 * 86400e3);
      if (value && A.setup && A.setup.game === entry.id && A.setup.java !== value) { A.setup = Object.assign({}, A.setup, { java: value }); A.emit('setup'); await A.list.setSetup(A.setup); }
    } catch (e) { /* the table is right for all versions up to now */ }
  }
  A.changeSetup = async function (next) {
    const { said, setup } = complete(next);
    A.setup = setup;
    if (said) A.toast(said);
    A.emit('setup');
    preciseJava(setup);
    await A.list.setSetup(setup);
  };

  A.loadLists = async function () {
    A.trouble = '';
    try {
      const v = await Net.kept(A.store, 'versions', async () => Versions.parse(await A.net.json(Versions.URL)), 3600e3);
      A.versions = v.value; A.versionsAt = v.error ? v.at : 0;
    } catch (e) { A.trouble = e.message; }
    A.lists = await Loaders.load(A.net, A.store);
    A.emit('lists');
  };

  // ---------------------------------------------------------------- the check follows the list
  const tried = new Set(), mark = (e) => `${e.key} ${e.file.sha1} ${e.file.url}`;
  let timer = 0, reading = false, stopped = false;
  function listChanged() {
    A.emit('list');
    clearTimeout(timer);
    timer = setTimeout(() => { A.list.save().catch((e) => A.say(`The list could not be kept: ${e.message}`)); if (A.pending()) A.read(); else judge(); }, 250);
  }
  const files = () => A.list.entries().filter((e) => e.file).map((e) => ({ key: e.key, name: e.name, project: e.project, about: e.about, games: e.file.games, loaders: e.file.loaders }));
  A.files = files;
  /** Only when nothing is waiting to be read: a file whose turn has not come is not missing. */
  A.failed = '';
  function judge() {
    if (!A.setup || A.pending()) return;
    const none = A.list.entries().filter((e) => e.state === 'none').map((e) => ({ level: 'warn', kind: 'nofile', keys: [e.key], how: 'declared', text: `${e.name} has no file for ${A.text()}, so it will not be there`, fix: { action: 'remove', key: e.key } }));
    const blind = A.blind().map((e) => ({ name: e.name, slug: e.project ? e.project.slug : '', unknown: !(e.project && e.project.slug) }));
    A.failed = '';
    try { A.findings = (A.setup.loader ? Check.partial(Check.run(A.setup, files()), blind) : []).concat(none); } catch (e) { console.error(e); A.findings = none; A.failed = e.message; }
    A.emit('findings');
  }
  const unread = () => A.list.entries().filter((e) => e.file && !e.about && (e.file.url || e.held));
  /** The mods nobody has looked into, for whatever reason; one without a file for the setup is a finding of its own. */
  A.blind = () => A.list.entries().filter((e) => !e.about && e.state !== 'none');
  /** Whether something is still to be looked up or looked into. */
  A.pending = () => reading || A.list.entries().some((e) => e.state === 'looking') || (!stopped && unread().some((e) => !tried.has(mark(e))));
  A.stopReading = () => { stopped = true; };
  /** Looks into the files nobody has looked into yet; again: also into those that failed. */
  A.read = async function (again) {
    if (again) { tried.clear(); stopped = false; }
    if (reading || stopped) return;
    reading = true;
    try {
      while (!stopped) {
        const todo = new Set(unread().filter((e) => !tried.has(mark(e))));
        if (!todo.size) break;
        todo.forEach((e) => tried.add(mark(e)));
        await A.list.describeAll({ only: (e) => todo.has(e), onProgress: (done, total) => A.emit('reading', { done, total }), stop: () => stopped });
      }
    } finally { reading = false; A.emit('reading', null); judge(); }
  };
  A.stopped = () => stopped;
  /** Once more: what could not be looked up, then what could not be looked into. */
  A.again = async function () { stopped = false; tried.clear(); if (A.list.entries().some((e) => e.state === 'failed')) await A.list.setSetup(A.setup); await A.read(true); };

  // ---------------------------------------------------------------- files from the user
  const KINDS = [['pack', /\.(mrpack|zip)$/i], ['jar', /\.(jar|litemod)$/i], ['log', /\.(txt|log)$/i]];
  A.openSources = async function (sources) {
    await A.started;
    const by = { pack: [], jar: [], log: [], other: [] };
    for (const s of sources) by[(KINDS.find(([, re]) => re.test(s.name)) || ['other'])[0]].push(s);
    if (by.pack.length) {
      const [first, ...rest] = by.pack;
      await A.openPack(first.name.replace(/\.(mrpack|zip)$/i, ''), async () => Packs.read(await Zip.open(first), first.name));
      if (rest.length) A.toast(`One modpack at a time: ${U.some(rest.map((s) => s.name), 2)} not opened`);
    }
    if (by.jar.length) await addJars(by.jar);
    if (by.log.length) { const s = by.log[0]; A.reports = [{ name: s.name, text: async () => new TextDecoder().decode(await s.read(Math.max(0, s.size - (24 << 20)), s.size)) }]; A.emit('reports'); A.show('check'); }
    if (by.other.length) A.toast(`${U.some(by.other.map((s) => s.name), 2)}: BloodCraft opens mods, modpacks and crash reports`, true);
  };

  async function addJars(sources) {
    const mine = [];
    let taken = 0;
    for (const s of sources) if (await A.list.offer(s)) taken++; else mine.push(s); // a file that was being waited for
    if (!mine.length) { A.toast(`${U.count(taken, 'file')} taken`); return; }
    const bar = mine.length > 1 ? U.progress('Adding your files') : null;
    let r;
    try { r = await A.list.addFiles(mine, bar ? { onProgress: (n, of) => bar.set(n, of, `${n} of ${of}`), stop: bar.stopped } : {}); } finally { if (bar) bar.close(); }
    const said = [];
    if (r.added.length) said.push(r.added.length === 1 ? `${r.added[0].name} is in the list` : `${U.count(r.added.length + taken, 'file')} added`);
    if (r.replaced.length) said.push(`in place of the ${U.some(r.replaced, 2)} that was there`);
    if (said.length) A.toast(said.join(', '));
    if (r.refused.length) A.toast(`Not added: ${U.some(r.refused.map((x) => `${x.name} (${x.why})`), 2)}`, true);
    if (r.added.length) A.show('mods', 'list');
  }

  A.openFolder = async function (folder) {
    await A.started;
    const items = (await BF.files.folder.list(folder)).filter((f) => !f.folder);
    await A.openPack(folder.name, async () => Packs.ofFiles(folder.name, items.map((f) => Source.ofDoc(f))));
  };

  /** Which pack the list came from, null for none; whole: it held more than mods. */
  A.from = (pack) => { A.pack = pack; A.store.set('pack', pack); };

  /** Puts a pack in the place of the list and checks it. */
  A.openPack = async function (name, load) {
    const n = A.list.entries().length;
    if (n && !await U.ask(`Open ${name}`, `The mods of this pack take the place of the ${U.count(n, 'mod')} in your list.`, [{ label: 'Open it', value: true, primary: true }, { label: 'Keep my list', value: false }])) return;
    const bar = U.progress(`Opening ${name}`);
    let said = '';
    try {
      const pack = await load();
      era = pack.game ? Check.ancient(pack.game) : true;
      if (pack.jars.length) bar.set(0, pack.jars.length, 'Looking into its files');
      const r = await A.list.open(pack, (abouts) => {
        const guess = pack.game && pack.loader ? {} : Packs.guess(abouts, A.releases()), game = pack.game || guess.game, loader = pack.loader || guess.loader;
        if (!pack.game || !pack.loader) said = game && loader ? `It does not say what it is made for; by its mods that is ${game} with ${A.loaderName(loader)}. ` : 'It does not say what it is made for: choose the version and the loader above. ';
        return complete({ game: game || undefined, loader: loader || undefined, build: pack.build || undefined, sure: true }).setup;
      }, { onProgress: (done, total) => bar.set(done, total, `Looked into ${done} of ${total} files`), stop: bar.stopped });
      if (!r) { A.toast('Stopped: your list is as it was'); return; }
      A.setup = A.list.setup();
      A.reports = pack.reports.map((x) => ({ name: x.name, text: async () => new TextDecoder().decode(await pack.read(x)) }));
      A.from({ name: pack.name, whole: pack.kind !== 'folder' });
      stopped = false;
      A.emit('setup'); A.emit('reports');
      preciseJava(A.setup);
      if (r.left.length) said += `Left out: ${U.count(r.left.length, 'mod')} only for servers. `;
      A.toast(`${pack.name}: ${U.count(A.list.entries().length, 'mod')} for ${A.text()}. ${said}`.trim());
      A.show('check');
    } catch (e) { A.toast(`${name} could not be opened: ${e.message}`, true); } finally { era = null; bar.close(); }
  };

  A.pickFiles = async function (accept) {
    const docs = await BF.files.pick({ accept: accept || ['.jar', '.litemod', '.mrpack', '.zip', '.txt', '.log'], multiple: !accept, title: 'Add to BloodCraft' });
    if (docs && docs.length) await A.openSources(docs.map((d) => Source.ofDoc(d)));
  };
  A.pickFolder = async function () {
    const [folder] = (await BF.files.pick({ folder: true, title: 'Choose a mods folder' })) || [];
    if (folder) await A.openFolder(folder).catch((e) => A.toast(e.message, true));
  };

  // ---------------------------------------------------------------- pages
  const TABS = ['mods', 'perf', 'check'];
  A.show = function (tab, part) {
    A.tab = tab;
    for (const t of TABS) { const on = t === tab, b = $('tab-' + t); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $('page-' + t).hidden = !on; }
    if (part) A.emit('part', part);
    $('main').scrollTop = 0;
    A.emit('tab', tab);
  };
  A.crash = (text) => Crash.read(text);
})(typeof self !== 'undefined' ? self : globalThis);
