/*!
 * BloodCraft mod list: the mods of the setup, each with the file that fits it. Brings what a mod
 * requires, looks for other files when the setup changes, and takes loose jars. Licensed GPL-2.0-only.
 *
 *   ModList.create({ sites, store, keep, describe, open, download }) -> list
 *       store = { get, set }; keep = { put(name, bytes), source(name) -> source | null, remove(name) } for loose jars
 *       describe(source, name) -> ModFile; open(file) -> source (reads only parts); download(url, file) -> bytes
 *   list.setSetup({ game, loader, ... })   every mod from a site looks for its file for it
 *   list.add(project), list.addFile({ name, size, read }) -> { entry, replaced: name | null }, list.remove(key)
 *   list.entries() -> [Entry] = { key, name, from: 'modrinth' | 'curseforge' | 'file', project, file, about: ModFile | null,
 *                     because: key of the mod that brought it | null, state: 'ok' | 'looking' | 'none' | 'failed', note }
 *   list.describeAll({ onProgress(done, total), stop() }) -> false when it was stopped
 *   list.fetch(key) -> Blob, refused when it is not the file the site described
 *   list.waiting() -> [{ key, name, page, sha1, size }]   files only the user can get; list.offer(source) -> taken or not
 *   list.save(), list.restore() -> setup | null, list.onChange(fn) -> stop
 */
(function (root) {
  'use strict';
  const AT_ONCE = 8, held = (sha1) => `mods/${sha1}.jar`;

  function create(o) {
    let entries = [], setup = null, turn = 0, order = 0;
    const watchers = new Set(), { sites, store, keep, describe, download } = o;
    const open = o.open || (async (file) => { const b = await download(file.url, file); return { size: b.length, read: async (x, y) => b.slice(x, y) }; });
    const changed = () => watchers.forEach((fn) => fn());
    const isHeld = (e) => !!(e.file && e.held === e.file.sha1);
    const usable = (site) => sites[site].on();

    function entry(more) { return Object.assign({ key: '', name: '', from: 'file', project: null, file: null, about: null, because: null, state: 'ok', note: '', held: '', order: ++order }, more); }
    const of = (project, because) => entry({ key: `${project.site}:${project.id}`, name: project.name, from: project.site, project, because, state: 'looking' });
    const is = (p, site, id) => !!p && ((p.site === site && p.id === id) || is(p.also, site, id));
    const has = (project) => entries.find((e) => e.project && (is(e.project, project.site, project.id) || root.Sites.same(e.project, project)));
    /** Whether an entry is what a file of that site asks for. */
    const covers = (e, need, site) => (need.project ? is(e.project, site, need.project) : !!e.file && e.file.site === site && e.file.id === need.file);
    const required = (e) => (e.file ? e.file.needs.filter((n) => n.kind === 'required' && (n.project || n.file)) : []);

    // ---------------------------------------------------------------- finding files
    const pick = (files) => { const S = root.Sites, exact = files.filter((f) => f.loaders.includes(setup.loader)); return S.newest(exact) || S.newest(files); };
    async function look(e, my) {
      e.state = 'looking'; e.note = '';
      changed();
      let file = null, trouble = null;
      for (let p = e.project; p && !file; p = p.also) {
        if (!usable(p.site)) continue;
        try { file = pick(await sites[p.site].files(p.id, setup)); } catch (x) { trouble = trouble || x; }
        if (my !== turn) return;
      }
      if (file && !file.url) { try { const m = await sites.elsewhere([file]); if (m.has(file)) file = Object.assign({}, file, { url: m.get(file) }); } catch (x) { /* then only the user can get it */ } }
      if (my !== turn || !entries.includes(e)) return;
      if (!e.file || !file || e.file.sha1 !== file.sha1) e.about = null;
      e.file = file;
      e.state = file ? 'ok' : trouble ? 'failed' : 'none';
      e.note = file ? '' : trouble ? trouble.message : `No file for ${setup.game} with this loader`;
      changed();
    }
    /** Brings what an entry's file requires, and what that requires. */
    async function bring(e, my) {
      const missing = required(e).filter((n) => !entries.some((x) => covers(x, n, e.file.site)));
      if (!missing.length) return;
      const site = e.file.site, ids = missing.filter((n) => n.project).map((n) => n.project), files = missing.filter((n) => !n.project).map((n) => n.file);
      let projects;
      try {
        if (files.length) ids.push(...(await sites[site].filesById(files)).map((f) => f.project));
        projects = await sites[site].projects(Array.from(new Set(ids)));
      } catch (x) { e.note = `What it requires could not be looked up: ${x.message}`; changed(); return; }
      if (my !== turn || !entries.includes(e)) return;
      const fresh = [];
      for (const p of projects) {
        const there = has(p);
        if (!there) { const n = of(p, e.key); entries.push(n); fresh.push(n); } else if (!is(there.project, p.site, p.id)) there.project = Object.assign({}, there.project, { also: p });
      }
      changed();
      await Promise.all(fresh.map((n) => look(n, my)));
      for (const n of fresh) if (my === turn) await bring(n, my);
    }
    /** Lets go of what was only brought along and is needed by nothing any more. */
    function tidy() {
      const reached = new Set(entries.filter((e) => !e.because)), queue = Array.from(reached);
      while (queue.length) {
        const e = queue.shift();
        for (const n of required(e)) for (const x of entries) if (!reached.has(x) && covers(x, n, e.file.site)) { reached.add(x); queue.push(x); x.because = e.key; }
        // a loose jar names no projects: what came along with the mod it replaced stays
        if (e.from === 'file') for (const x of entries) if (!reached.has(x) && x.because === e.key) { reached.add(x); queue.push(x); }
      }
      entries = entries.filter((e) => reached.has(e));
    }

    // ---------------------------------------------------------------- one mod once
    const idOf = (e) => (e.about && e.about.mods.length ? e.about.mods[0].id.toLowerCase() : '');
    function drop(old, instead) {
      entries = entries.filter((e) => e !== old);
      for (const e of entries) if (e.because === old.key) e.because = instead.key;
    }
    /** The later one of two entries for the same mod stays. */
    function settle(e) {
      const id = idOf(e), twin = entries.find((x) => x !== e && (x.key === e.key || (id && idOf(x) === id)) && !(x.asIs && e.asIs));
      if (!twin) return null;
      const [old, stays] = twin.order < e.order ? [twin, e] : [e, twin];
      drop(old, stays);
      return old;
    }

    const list = {
      entries: () => entries.slice(),
      setup: () => setup,
      onChange(fn) { watchers.add(fn); return () => watchers.delete(fn); },

      async setSetup(next) {
        setup = next;
        const my = ++turn;
        await Promise.all(entries.filter((e) => e.project).map((e) => look(e, my)));
        for (const e of entries.slice()) if (my === turn) await bring(e, my);
        if (my === turn) tidy();
        changed();
      },

      async add(project) {
        const there = has(project), my = turn;
        if (there) { there.because = null; changed(); return there; }
        const e = of(project, null);
        entries.push(e);
        await look(e, my);
        if (my === turn) await bring(e, my);
        return e;
      },

      async addFile(source) {
        const sha1 = await root.Hash.sha1Of(source), there = entries.find((e) => e.file && e.file.sha1 === sha1);
        const about = there && there.about ? there.about : await describe(source, source.name);
        if (about.kind === 'other' || about.kind === 'broken') throw new Error(about.why || 'This is no mod');
        const bytes = await source.read(0, source.size);
        await keep.put(held(sha1), bytes);
        if (there) { there.held = sha1; there.about = about; changed(); return { entry: there, replaced: null }; }
        let file = null, project = null;
        try {
          file = (await sites.modrinth.byHash([sha1])).get(sha1) || null;
          if (!file && sites.curseforge.on()) { const n = root.Sites.fingerprint(bytes); file = (await sites.curseforge.byFingerprint([n])).get(n) || null; }
          if (file) project = (await sites[file.site].projects([file.project]))[0] || null;
        } catch (x) { /* without a network it is simply the user's own file */ }
        const first = about.mods[0], my = turn;
        const e = project ? Object.assign(of(project, null), { file, about, held: sha1, state: 'ok' }) : entry({
          key: 'file:' + sha1, name: (first && first.name) || source.name, about, held: sha1,
          file: { site: '', project: null, id: '', name: source.name, version: first ? first.version : '', channel: 'release', time: 0, url: null, size: source.size, sha1, needs: [], games: [], loaders: about.loaders, page: '' },
        });
        entries.push(e);
        const old = settle(e);
        changed();
        await bring(e, my);
        return { entry: e, replaced: old ? old.name : null };
      },

      remove(key) {
        const e = entries.find((x) => x.key === key);
        if (!e) return;
        entries = entries.filter((x) => x !== e);
        if (e.held) Promise.resolve(keep.remove(held(e.held))).catch(() => { /* removed with the module's data one day */ });
        tidy();
        changed();
      },

      async describeAll({ onProgress = () => {}, stop = () => false }) {
        const todo = entries.filter((e) => e.file && !e.about && (isHeld(e) || e.file.url)), total = todo.length;
        let done = 0, next = 0;
        async function worker() {
          while (next < todo.length && !stop()) {
            const e = todo[next++], file = e.file;
            try {
              const about = await describe(isHeld(e) ? await keep.source(held(e.held)) : await open(file), file.name);
              if (e.file === file) { e.about = about; settle(e); }
            } catch (x) { if (e.file === file) e.note = x.message; }
            onProgress(++done, total);
            changed();
          }
        }
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, total) }, worker));
        return done === total;
      },

      async fetch(key) {
        const e = entries.find((x) => x.key === key);
        if (!e || !e.file) throw new Error('There is no file for this mod');
        const src = isHeld(e) ? await keep.source(held(e.held)) : null;
        if (src) return new Blob([await src.read(0, src.size)]);
        if (!e.file.url) throw new Error(`${e.file.name} can only be downloaded in the browser`);
        const bytes = await download(e.file.url, e.file);
        if (e.file.sha1 && root.Hash.sha1(bytes) !== e.file.sha1) throw new Error(`What was downloaded is not the file ${e.name} should be`);
        return new Blob([bytes]);
      },

      waiting: () => entries.filter((e) => e.file && !e.file.url && !isHeld(e)).map((e) => ({ key: e.key, name: e.file.name, page: `${e.project.page}/download/${e.file.id}`, size: e.file.size, sha1: e.file.sha1 })),
      async offer(source) {
        const some = list.waiting().filter((w) => w.size === source.size);
        if (!some.length) return false;
        const sha1 = await root.Hash.sha1Of(source), hit = some.find((w) => w.sha1 === sha1);
        if (!hit) return false;
        await keep.put(held(sha1), await source.read(0, source.size));
        const e = entries.find((x) => x.key === hit.key);
        if (e) e.held = sha1;
        changed();
        return true;
      },

      save: () => store.set('list', { setup, entries: entries.map((e) => ({ key: e.key, name: e.name, from: e.from, project: e.project, file: e.file, because: e.because, held: e.held, asIs: e.asIs })) }),
      async restore() {
        const s = await store.get('list');
        if (!s || !s.setup) return null;
        setup = s.setup;
        entries = s.entries.map((e) => entry(Object.assign({ state: e.file ? 'ok' : 'none' }, e)));
        changed();
        return setup;
      },
    };
    return list;
  }

  root.ModList = { create };
})(typeof self !== 'undefined' ? self : globalThis);
