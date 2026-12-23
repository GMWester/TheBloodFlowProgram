/*!
 * BloodCraft performance mods: of the known ones (js/known.js), one for each job, so that they go
 * together and with what is in the list already. Licensed GPL-2.0-only.
 *
 *   Perf.wanted(setup) -> [project ids] worth asking for
 *   Perf.find({ sites, open(file) -> source, describe(source, name) -> ModFile }, setup) ->
 *       Promise<[{ project, file, about | null }]>   those that have a file for the setup
 *   Perf.set(found, { check(files) -> [Finding], have: [{ key, name, about, project, games, loaders }] }) ->
 *       { take: [{ project, file, role, what }], there: [{ key, name, role, what }], left: [{ project, role, why }] }
 *   Perf.mark(project, have) -> why it does not go with the list, '' when nothing speaks against it
 */
(function (root) {
  'use strict';
  const P = {}, AT_ONCE = 6;
  const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const is = (m, project) => m.project === project.id || m.slug === project.slug;
  const spot = (project) => { for (const role of root.Known.roles) for (const mod of role.mods) if (is(mod, project)) return { role, mod }; return null; };
  /** Whether a file of the list is one of these mods, by its page or by the ids in it: then its name, else ''. */
  function holds(f, mods) {
    const m = f.about && f.about.mods.find((x) => mods.some((y) => y.id === String(x.id).toLowerCase()));
    if (m) return m.name || m.id;
    for (let p = f.project; p; p = p.also) if (mods.some((y) => y.slug && is(y, p))) return f.name || p.name;
    return '';
  }

  P.wanted = (setup) => root.Known.roles.flatMap((r) => r.mods).filter((m) => !m.until || root.Ranges.compareMaven(setup.normal, m.until) <= 0).map((m) => m.project);

  P.find = async function (o, setup) {
    const projects = await o.sites.modrinth.having(P.wanted(setup), setup), found = new Map();
    let next = 0;
    async function worker() {
      while (next < projects.length) {
        const project = projects[next++], file = root.Sites.best(await o.sites.modrinth.files(project.id, setup), setup.loader);
        if (!file || !file.url) continue;
        let about = null;
        try { about = await o.describe(await o.open(file), file.name); } catch (x) { /* then only the list's own knowledge counts */ }
        found.set(project, { project, file, about });
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, projects.length) }, worker));
    return projects.filter((p) => found.has(p)).map((p) => found.get(p));
  };

  P.set = function (found, { check, have = [] }) {
    const out = { take: [], there: [], left: [] }, taken = [], known = root.Known.roles.flatMap((r) => r.mods).map((m) => m.id);
    const file = (x) => ({ key: x.project.id, about: x.about, games: x.file.games, loaders: x.file.loaders });
    /** Why a mod cannot join what is there and taken, '' when it can. What it requires the list brings along. */
    function against(x) {
      const f = check(have.concat(taken, [x]).map((y) => (y.project ? file(y) : y))).find((y) => y.keys.includes(x.project.id)
        && (y.kind === 'missing' ? !!y.fix && known.includes(String(y.fix.id).toLowerCase()) : y.level === 'stop' || y.kind === 'breaks' || y.kind === 'known'));
      return f ? f.text : '';
    }
    for (const { role, what, mods } of root.Known.roles) {
      const mine = have.find((f) => holds(f, mods));
      let got = '';
      if (mine) { got = holds(mine, mods); out.there.push({ key: mine.key, name: got, role, what }); }
      for (const m of mods) {
        const x = found.find((y) => is(m, y.project));
        if (!x || (mine && holds(mine, [m]))) continue;
        const why = got ? `Does the same as ${got}` : against(x);
        if (why) { out.left.push({ project: x.project, role, why }); continue; }
        taken.push(x);
        got = x.project.name;
        out.take.push({ project: x.project, file: x.file, role, what });
      }
    }
    return out;
  };

  P.mark = function (project, have) {
    const hit = spot(project);
    if (hit) {
      const f = have.find((x) => holds(x, hit.role.mods) && !holds(x, [hit.mod]));
      if (f) return `Does the same as ${holds(f, hit.role.mods)}`;
    }
    const me = hit ? hit.mod.id : flat(project.slug);
    for (const c of root.Known.conflicts) {
      if (!c.mods.some((id) => flat(id) === flat(me))) continue;
      const others = c.mods.filter((id) => flat(id) !== flat(me)).map((id) => ({ id })), f = have.find((x) => holds(x, others) && !holds(x, [{ id: me }]));
      if (f) return `Does not go with ${holds(f, others)}: ${c.text}`;
    }
    return '';
  };

  root.Perf = P;
})(typeof self !== 'undefined' ? self : globalThis);
