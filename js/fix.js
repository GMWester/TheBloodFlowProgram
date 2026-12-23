/*!
 * BloodCraft fixes: does what a finding of the check proposes. A mod is only taken when its file really
 * has the id and the version that is wanted. Uses js/ranges.js, js/sites.js, js/known.js.
 * Licensed GPL-2.0-only.
 *
 *   Fix.create({ list, sites, open(file) -> source, describe(source, name) -> ModFile, builds() -> [{ version }], setBuild(version) }) -> fix
 *   fix.run(finding) -> Promise<what was done, as a text>; rejects with the reason when it cannot be done
 *                       (error.search: words to look for the mod by hand)
 *   fix.find(id, specs, keys) -> Promise<{ project, file, about } | null>   the mod with an id: named on the pages
 *                       of the mods that want it, or by its known address, its id as address, a search
 */
(function (root) {
  'use strict';
  const F = {}, LOOK_AT = 12;
  const low = (s) => String(s).toLowerCase();
  /** An id as words: some_lib is "some lib", puzzleslib "puzzles lib". */
  const words = (id) => { const t = String(id).replace(/[_-]+/g, ' ').trim(); return t.includes(' ') ? t : t.replace(/^(.{2,}?)(lib|library|api|core|config|compat|addons?|additions|port)$/i, '$1 $2'); };

  F.create = function ({ list, sites, open, describe, builds, setBuild }) {
    const meets = (specs, version) => (specs || []).every((s) => (s.style === 'fabric' ? root.Ranges.fabric(s.spec, version) : root.Ranges.maven(s.spec, version)));
    const wanted = (specs) => { const t = Array.from(new Set((specs || []).map((s) => root.Ranges.say(s.spec, s.style)).filter((x) => x !== 'any version'))).join(' and '); return t ? ` in version ${t}` : ''; };
    /** The version of the mod with that id in a file, jars inside included; undefined when it is not there. */
    function versionOf(about, id) {
      for (const m of about.mods) { if (low(m.id) === low(id)) return m.version || ''; const p = m.provides.find((x) => low(x.id) === low(id)); if (p) return p.version || ''; }
      for (const i of about.inside || []) { const v = versionOf(i, id); if (v !== undefined) return v; }
      return undefined;
    }
    const entryOf = (key) => { const e = list.entries().find((x) => x.key === key); if (!e) throw new Error('This mod is no longer in the list'); return e; };

    /** The newest file of a project that has the mod in a version everyone takes: releases first, for this very loader first. */
    async function fitting(project, id, specs) {
      const setup = list.setup();
      for (let p = project; p; p = p.also) {
        if (!sites[p.site].on()) continue;
        let left = (await sites[p.site].files(p.id, setup)).filter((f) => f.url);
        for (let n = 0; n < LOOK_AT && left.length; n++) {
          const file = root.Sites.best(left, setup.loader);
          left = left.filter((f) => f !== file);
          let about;
          try { about = await describe(await open(file), file.name); } catch (e) { continue; }
          const v = versionOf(about, id);
          if (v === undefined) break; // this project is another mod
          if (!v || meets(specs, v)) return { project: p, file, about };
        }
      }
      return null;
    }

    async function find(id, specs, keys) {
      const all = list.entries(), there = (site, pid) => all.some((e) => { for (let p = e.project; p; p = p.also) if (p.site === site && p.id === pid) return true; return false; });
      const steps = [
        async () => {
          const by = { modrinth: [], curseforge: [] };
          for (const e of all) if ((keys || []).includes(e.key) && e.file) for (const n of e.file.needs || []) if (n.kind === 'required' && n.project && by[e.file.site] && !there(e.file.site, n.project)) by[e.file.site].push(n.project);
          const out = [];
          for (const site of Object.keys(by)) if (by[site].length && sites[site].on()) out.push(...await sites[site].projects(Array.from(new Set(by[site]))));
          return out;
        },
        async () => {
          const slugs = Array.from(new Set([root.Known.slugs[low(id)], low(id), low(words(id)).replace(/ /g, '-')].filter(Boolean))), got = await sites.modrinth.projects(slugs);
          return slugs.map((s) => got.find((p) => p.slug === s)).filter(Boolean);
        },
        async () => (await sites.search(Object.assign({ text: words(id), filter: 'all' }, list.setup()))).items.slice(0, 5),
      ];
      const tried = new Set();
      for (const step of steps) for (const project of await step()) {
        if (tried.has(project.site + project.id)) continue;
        tried.add(project.site + project.id);
        const hit = await fitting(project, id, specs);
        if (hit) return Object.assign(hit, { project });
      }
      return null;
    }

    async function add(id, specs, keys) {
      const hit = await find(id, specs, keys);
      if (!hit) throw Object.assign(new Error(`No mod with the id "${id}"${wanted(specs)} was found for this setup`), { search: words(id) });
      const e = await list.add(hit.project);
      if (!e.file || e.file.id !== hit.file.id) await list.swap(e.key, hit.file, hit.about);
      return hit;
    }

    async function run(finding) {
      const fix = finding.fix || {}, setup = list.setup();
      if (fix.action === 'remove') { const e = entryOf(fix.key); list.remove(fix.key); return `${e.name} is out of the list`; }
      if (fix.action === 'add') { const hit = await add(fix.id, fix.specs, finding.keys); return `${hit.project.name} is in the list now`; }
      if (fix.action === 'other') {
        const e = entryOf(fix.key), before = e.file && e.file.name;
        if (!e.project) {
          const id = e.about && e.about.mods[0] && e.about.mods[0].id, hit = id ? await find(id, [], []) : null;
          if (!hit) throw Object.assign(new Error(`${e.name} is a file of your own, and no site has it for this setup`), { search: words(id || e.name) });
          list.remove(fix.key);
          await list.add(hit.project);
          return `${hit.project.name} is in the list now, instead of your own file`;
        }
        const now = await list.renew(fix.key);
        if (now.state === 'failed') throw new Error(now.note);
        if (now.state === 'none' || !now.file) throw new Error(`${e.name} has no file for ${setup.game} with this loader`);
        if (now.file.name === before) throw new Error(`${e.name} has no other file for this setup; its page calls this one right`);
        return `${e.name}: took ${now.file.name}`;
      }
      if (fix.action === 'version') {
        const e = entryOf(fix.key);
        if (!e.project) throw new Error(`${e.name} is a file of your own: only you can bring another version`);
        const hit = await fitting(e.project, fix.id, fix.specs);
        if (!hit) throw new Error(`${e.name} has no file for this setup${wanted(fix.specs)}`);
        await list.swap(fix.key, hit.file, hit.about);
        return `${e.name}: took ${hit.file.name}`;
      }
      if (fix.action === 'build') {
        const b = builds().find((x) => meets(fix.specs, x.version) && !(fix.not || []).some((s) => meets([s], x.version)));
        if (!b) throw new Error(`There is no build${wanted(fix.specs) || ' that fits'} for ${setup.game}`);
        await setBuild(b.version);
        return `The setup has build ${b.version} now`;
      }
      if (fix.action === 'java') throw new Error(`Choose Java ${fix.java || ''} for this game in your launcher`.replace('  ', ' '));
      throw new Error('There is nothing BloodCraft can do about this by itself');
    }
    return { run, find };
  };

  root.Fix = F;
})(typeof self !== 'undefined' ? self : globalThis);
