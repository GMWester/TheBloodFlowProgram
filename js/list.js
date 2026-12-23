/*!
 * BloodCraft mod list: the mods of the setup, each with the file that fits it. Brings what a mod
 * requires, looks for other files when the setup changes, and takes loose jars. Licensed GPL-2.0-only.
 *
 *   ModList.create({ sites, store, keep, describe, open, download }) -> list
 *       store = { get, set }; keep = { put(name, bytes), source(name) -> source | null, remove(name) } for loose jars
 *       describe(source, name) -> ModFile; open(file) -> source (reads only parts); download(url, file) -> bytes
 *   list.setSetup({ game, loader, ... })   for another game or loader every mod from a site looks for its file for it
 *   list.open(pack (js/packs.js), decide(abouts of the jars in it) -> setup, { onProgress(done, total), stop() }) ->
 *       { left: [names of mods only for servers] } | null when stopped   the list becomes the pack, with the very files it names
 *   list.add(project), list.addFile({ name, size, read }) -> { entry, replaced: name | null }, list.remove(key), list.clear()
 *   list.addFiles([source], { onProgress, stop }) -> { added: [Entry], replaced: [names], refused: [{ name, why }] }
 *   list.renew(key) -> Entry   looks for its newest file for the setup; list.swap(key, file, about)   takes that file
 *   list.entries() -> [Entry] = { key, name, from: 'modrinth' | 'curseforge' | 'file', project, file, about: ModFile | null,
 *                     because: key of the mod that brought it | null, state: 'ok' | 'looking' | 'none' | 'failed', note,
 *                     asIs: from a pack: the file it names, even when the same mod is in it twice }
 *   list.describeAll({ onProgress(done, total), stop(), only(entry) }) -> false when it was stopped
 *   list.fetch(key) -> Blob, refused when it is not the file the site described
 *   list.waiting() -> [{ key, name, page, sha1, size }]   files only the user can get; list.offer(source) -> taken or not
 *   list.names() -> Map key -> the name to save the file under: each once, none that leaves the folder
 *   list.save(), list.restore() -> setup | null, list.onChange(fn) -> stop
 */
(function (root) {
  'use strict';
  const NO_KEY = 'CurseForge answers only with a key', AT_ONCE = 8, held = (sha1) => `mods/${sha1}.jar`;

  function create(o) {
    let entries = [], setup = null, turn = 0, order = 0;
    const watchers = new Set(), { sites, store, keep, describe, download } = o;
    const open = o.open || (async (file) => { const b = await download(file.url, file); return { size: b.length, read: async (x, y) => b.slice(x, y) }; });
    const changed = () => watchers.forEach((fn) => fn());
    const isHeld = (e) => !!(e.file && e.held === e.file.sha1);
    const usable = (site) => sites[site].on();

    function entry(more) { return Object.assign({ key: '', name: '', from: 'file', project: null, file: null, about: null, because: null, state: 'ok', note: '', held: '', asIs: false, wants: '', order: ++order }, more); }
    const of = (project, because) => entry({ key: `${project.site}:${project.id}`, name: project.name, from: project.site, project, because, state: 'looking' });
    const is = (p, site, id) => !!p && ((p.site === site && p.id === id) || is(p.also, site, id));
    const has = (project) => entries.find((e) => e.project && (is(e.project, project.site, project.id) || root.Sites.same(e.project, project)));
    /** Whether an entry is what a file of that site asks for. */
    const covers = (e, need, site) => (need.project ? is(e.project, site, need.project) : !!e.file && e.file.site === site && e.file.id === need.file);
    const required = (e) => (e.file ? e.file.needs.filter((n) => n.kind === 'required' && (n.project || n.file)) : []);

    // ---------------------------------------------------------------- finding files
    const pick = (files) => root.Sites.best(files, setup.loader);
    async function look(e, my) {
      if (!setup.loader) { Object.assign(e, { file: null, about: null, state: 'none', note: 'Plain Minecraft runs no mods: choose a loader' }); return; }
      e.state = 'looking'; e.note = '';
      changed();
      let file = null, trouble = null, asked = false;
      for (let p = e.project; p && !file; p = p.also) {
        if (!usable(p.site)) continue;
        asked = true;
        try { file = pick(await sites[p.site].files(p.id, setup)); } catch (x) { trouble = trouble || x; }
        if (my !== turn) return;
      }
      if (file && !file.url) { try { const m = await sites.elsewhere([file]); if (m.has(file)) file = Object.assign({}, file, { url: m.get(file) }); } catch (x) { /* then only the user can get it */ } }
      if (my !== turn || !entries.includes(e)) return;
      if (!asked) trouble = new Error(NO_KEY);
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

    /** What a CurseForge pack names only by numbers. */
    async function byNumber(some, my) {
      const all = (more) => some.forEach((e) => Object.assign(e, more));
      if (!some.length) return;
      if (!usable('curseforge')) { all({ state: 'failed', note: NO_KEY }); return; }
      try {
        const files = await sites.curseforge.filesById(some.map((e) => e.wants)), projects = await sites.curseforge.projects(Array.from(new Set(some.map((e) => e.project.id))));
        const blocked = files.filter((f) => !f.url), others = blocked.length ? await sites.elsewhere(blocked).catch(() => new Map()) : new Map();
        if (my !== turn) return;
        for (const e of some) {
          const f = files.find((x) => x.id === e.wants), p = projects.find((x) => x.id === e.project.id);
          if (p) Object.assign(e, { project: p, name: p.name });
          if (f) Object.assign(e, { file: others.has(f) ? Object.assign({}, f, { url: others.get(f) }) : f, state: 'ok', note: '' });
          else Object.assign(e, { state: 'none', note: 'CurseForge has this file no more' });
        }
      } catch (x) { all({ state: 'failed', note: x.message }); }
    }
    /** A file no site is known for. */
    const own = (f, about) => entry({
      key: 'file:' + f.sha1, name: (about && about.mods[0] && about.mods[0].name) || f.name, about,
      file: { site: '', project: null, id: '', name: f.name, version: about && about.mods[0] ? about.mods[0].version : '', channel: 'release', time: 0, url: f.url || null, size: f.size, sha1: f.sha1, sha512: f.sha512 || '', needs: [], games: [], loaders: about ? about.loaders : [], page: '' },
    });
    const forget = (sha1) => Promise.resolve(keep.remove(held(sha1))).catch(() => { /* removed with the module's data one day */ });

    // ---------------------------------------------------------------- one mod once
    const idOf = (e) => (e.about && e.about.mods.length ? e.about.mods[0].id.toLowerCase() : '');
    function drop(old, instead) {
      entries = entries.filter((e) => e !== old);
      if (old.held && !entries.some((e) => e.held === old.held)) forget(old.held);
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
        const same = setup && setup.game === next.game && setup.loader === next.loader, my = ++turn;
        setup = next;
        const numbers = same ? entries.filter((e) => e.wants && !e.file) : [];
        if (!same) {
          for (const e of entries) if (e.project) Object.assign(e, { asIs: false, wants: '' });
          entries = entries.filter((e) => !e.project || has(e.project) === e); // one that a pack had twice
        }
        await byNumber(numbers, my);
        await Promise.all(entries.filter((e) => e.project && !numbers.includes(e) && !(same && e.state === 'ok')).map((e) => look(e, my)));
        for (const e of entries.slice()) if (my === turn && !e.asIs) await bring(e, my);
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
        const r = await list.addFiles([source]);
        if (r.refused.length) throw new Error(r.refused[0].why);
        return { entry: r.added[0], replaced: r.replaced[0] || null };
      },

      async addFiles(sources, { onProgress = () => {}, stop = () => false } = {}) {
        const out = { added: [], replaced: [], refused: [] }, fresh = [], my = turn, cf = sites.curseforge.on();
        let done = 0;
        for (const source of sources) {
          if (stop()) break;
          try {
            const sha1 = await root.Hash.sha1Of(source), there = entries.find((e) => e.file && e.file.sha1 === sha1);
            const about = there && there.about ? there.about : await describe(source, source.name);
            if (about.kind === 'other' || about.kind === 'broken') throw new Error(about.why || 'This is no mod');
            if (!fresh.some((f) => f.sha1 === sha1)) {
              const bytes = await source.read(0, source.size);
              await keep.put(held(sha1), bytes);
              if (there) { Object.assign(there, { held: sha1, about }); out.added.push(there); } else fresh.push({ name: source.name, size: source.size, sha1, about, number: cf ? root.Sites.fingerprint(bytes) : 0 });
            }
          } catch (x) { out.refused.push({ name: source.name, why: x.message }); }
          onProgress(++done, sources.length);
        }
        const files = new Map(), projects = new Map();
        try {
          if (fresh.length) for (const [sha1, file] of await sites.modrinth.byHash(fresh.map((f) => f.sha1))) files.set(sha1, file);
          const rest = cf ? fresh.filter((f) => !files.has(f.sha1)) : [];
          if (rest.length) { const by = await sites.curseforge.byFingerprint(rest.map((f) => f.number)); for (const f of rest) if (by.get(f.number)) files.set(f.sha1, by.get(f.number)); }
          for (const site of ['modrinth', 'curseforge']) {
            const ids = Array.from(new Set(Array.from(files.values()).filter((f) => f.site === site).map((f) => f.project)));
            if (ids.length) for (const p of await sites[site].projects(ids)) projects.set(`${site}:${p.id}`, p);
          }
        } catch (x) { /* without a network they are simply the user's own files */ }
        for (const f of fresh) {
          const file = files.get(f.sha1), project = file && projects.get(`${file.site}:${file.project}`);
          const e = Object.assign(project ? Object.assign(of(project, null), { file, about: f.about, state: 'ok' }) : own(f, f.about), { held: f.sha1 });
          entries.push(e);
          const old = settle(e);
          if (old) { out.replaced.push(old.name); out.added = out.added.filter((x) => x !== old); }
          out.added.push(e);
        }
        changed();
        for (const e of out.added) if (my === turn) await bring(e, my);
        return out;
      },

      async renew(key) {
        const e = entries.find((x) => x.key === key), my = turn;
        if (!e || !e.project) throw new Error('This is a file of your own: only you can bring another one');
        Object.assign(e, { asIs: false, wants: '' });
        await look(e, my);
        if (my === turn) await bring(e, my);
        tidy();
        changed();
        return e;
      },
      async swap(key, file, about) {
        const e = entries.find((x) => x.key === key);
        if (!e) return;
        Object.assign(e, { file, about, asIs: false, wants: '', state: 'ok', note: '' });
        await bring(e, turn);
        tidy();
        changed();
      },

      remove(key) {
        const e = entries.find((x) => x.key === key);
        if (!e) return;
        entries = entries.filter((x) => x !== e);
        if (e.held && !entries.some((x) => x.held === e.held)) forget(e.held);
        tidy();
        changed();
      },

      clear() {
        const gone = new Set(entries.map((e) => e.held).filter(Boolean));
        entries = []; turn++;
        gone.forEach(forget);
        changed();
      },

      async open(pack, decide, { onProgress = () => {}, stop = () => false } = {}) {
        const my = ++turn, Hash = root.Hash, inside = [], files = pack.files.filter((f) => f.side !== 'server');
        for (const j of pack.jars) {
          if (stop() || my !== turn) return null;
          let b = null, why = '';
          try { b = await pack.read(j); } catch (x) { why = x.message; }
          const source = b && { size: b.length, read: async (x, y) => b.slice(x, y) };
          if (b) inside.push({ jar: j, name: j.name, size: b.length, sha1: await Hash.sha1Of(source), about: await describe(source, j.name) });
          else inside.push({ name: j.name, path: j.path, size: 0, sha1: '', about: { name: j.name, size: 0, kind: 'broken', why, loaders: [], mods: [], inside: [], mixins: [], packages: [] } });
          onProgress(inside.length, pack.jars.length);
        }
        const next = await decide(inside.map((x) => x.about)), all = files.filter((f) => f.sha1).concat(inside);
        let known = new Map(), projects = [];
        try {
          if (all.length) known = await sites.modrinth.byHash(Array.from(new Set(all.map((f) => f.sha1))));
          if (known.size) projects = await sites.modrinth.projects(Array.from(new Set(Array.from(known.values()).map((f) => f.project))));
        } catch (x) { /* without a network the pack's own names have to do */ }
        const fresh = [], took = [];
        for (const f of files.concat(inside)) {
          const file = f.sha1 && known.get(f.sha1), project = file && projects.find((p) => p.id === file.project);
          const e = f.project ? entry({ key: `curseforge:${f.project}`, name: `CurseForge mod ${f.project}`, from: 'curseforge', wants: f.file, project: { site: 'curseforge', id: f.project, slug: '', name: '', author: '', summary: '', icon: '', downloads: 0, page: `https://www.curseforge.com/projects/${f.project}`, side: '', source: '' } })
            : project ? Object.assign(of(project, null), { file, about: f.about || null, state: 'ok' }) : own(f, f.about || null);
          e.asIs = true;
          if (!f.sha1 && !f.project) e.key = 'file:' + f.path; // damaged: it has no sum to go by
          if (f.host && !project) e.note = `The pack takes it from ${f.host}; BloodCraft does not load files from there`;
          for (let n = 2, key = e.key; fresh.some((x) => x.key === e.key); n++) e.key = `${key}#${n}`;
          if (f.jar && !project) try { await keep.put(held(f.sha1), await pack.read(f.jar)); e.held = f.sha1; took.push(f.sha1); } catch (x) { e.note = 'This file could not be kept: there is no room for it'; }
          fresh.push(e);
        }
        await byNumber(fresh.filter((e) => e.wants), my);
        if (stop() || my !== turn) { took.filter((s) => !entries.some((e) => e.held === s)).forEach(forget); return null; }
        const before = entries.filter((e) => e.held && !took.includes(e.held));
        entries = fresh; setup = next;
        before.forEach((e) => forget(e.held));
        changed();
        return { left: pack.files.filter((f) => f.side === 'server').map((f) => f.name) };
      },

      async describeAll({ onProgress = () => {}, stop = () => false, only = () => true }) {
        const todo = entries.filter((e) => e.file && !e.about && (isHeld(e) || e.file.url) && only(e)), total = todo.length;
        let done = 0, next = 0;
        async function worker() {
          while (next < todo.length && !stop()) {
            const e = todo[next++], file = e.file;
            try {
              const about = await describe(isHeld(e) ? await keep.source(held(e.held)) : await open(file), file.name);
              if (e.file === file) { Object.assign(e, { about }, e.unread ? { note: '', unread: false } : {}); settle(e); }
            } catch (x) { if (e.file === file) Object.assign(e, { note: x.message, unread: true }); }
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
        if (!e.file.url && !e.project) throw new Error(`${e.file.name} is not here any more; add it again`);
        if (!e.file.url) throw new Error(`${e.file.name} can only be downloaded in the browser`);
        const bytes = await download(e.file.url, e.file);
        if (e.file.sha1 && root.Hash.sha1(bytes) !== e.file.sha1) throw new Error(`What was downloaded is not the file ${e.name} should be`);
        return new Blob([bytes]);
      },

      waiting: () => entries.filter((e) => e.project && e.file && !e.file.url && !isHeld(e)).map((e) => ({ key: e.key, name: e.file.name, page: `${e.project.page}/download/${e.file.id}`, size: e.file.size, sha1: e.file.sha1 })),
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

      names() {
        const out = new Map(), used = new Set();
        for (const e of entries) {
          let [, stem, end] = /^(.*?)(\.jar|\.litemod)?$/i.exec(String(e.file ? e.file.name : e.name).split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_'));
          stem = stem.replace(/^\.+|[. ]+$/g, '') || 'mod';
          if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = '_' + stem;
          let name = stem + (end || '.jar');
          for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem} (${n})${end || '.jar'}`;
          used.add(name.toLowerCase());
          out.set(e.key, name);
        }
        return out;
      },

      save: () => store.set('list', { setup, entries: entries.map((e) => ({ key: e.key, name: e.name, from: e.from, project: e.project, file: e.file, because: e.because, held: e.held, asIs: e.asIs, wants: e.wants })) }),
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
