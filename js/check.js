/*!
 * BloodCraft check: which mods of a list do not fit the setup or each other, from what their files say.
 * Uses js/ranges.js, js/loaders.js, js/known.js. Licensed GPL-2.0-only.
 *
 *   Check.run(setup, files) -> [Finding], the worst first
 *     setup = { game, normal (Versions.normal), loader, build | null, java }
 *     files = [{ key, about: ModFile (js/jar.js) | null, games, loaders }]   games: what the mod's page says
 *   Check.partial(findings, unread = [{ name, slug, unknown }]) -> those that hold although some files were not looked
 *           into; unknown: nobody can say which mod it is
 *   Check.ancient(game)   whether it is 1.12.2 or older, when Forge read other descriptions
 *   Finding = { level: 'stop' (it will not start) | 'warn', kind, keys, text, how: 'declared' | 'files' | 'known', fix }
 *     kind: loader, game, java, build, missing, needs, twice, breaks, known, broken, nomod
 *     fix:  { action: 'other' } a file for this setup; { action: 'add', id, specs }; { action: 'version', key, id, specs };
 *           { action: 'remove', key }; { action: 'java', java }; { action: 'build', specs, not: specs it must not meet }; null
 */
(function (root) {
  'use strict';
  const C = {}, ORDER = ['broken', 'loader', 'game', 'java', 'build', 'missing', 'needs', 'breaks', 'known', 'twice', 'nomod'];
  const NAMES = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', liteloader: 'LiteLoader', rift: 'Rift', modloader: "Risugami's ModLoader", 'legacy-fabric': 'Legacy Fabric', babric: 'Babric', ornithe: 'Ornithe', nilloader: 'NilLoader' };
  const LANGUAGES = ['', 'javafml', 'lowcodefml', 'minecraft'];
  const list = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);
  const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const ancient = (game) => /^(1\.([0-9]|1[0-2])(\.|$|-)|[abc]\d|inf|rd|1\d?w)/.test(game); // up to 1.12.2

  C.ancient = ancient;
  C.partial = function (findings, unread) {
    if (!unread.length) return findings;
    const blind = unread.length > 10 || unread.some((u) => u.unknown); // then any of them may be what is missing
    const known = root.Known.slugs, names = new Set(unread.flatMap((u) => [flat(u.name), flat(u.slug || '')]).filter(Boolean));
    const connector = unread.some((u) => /connector/i.test(u.name + (u.slug || '')));
    return findings.filter((f) => (f.kind === 'missing' ? !blind && !names.has(flat(f.fix.id)) && !names.has(flat(known[String(f.fix.id).toLowerCase()] || '')) : f.kind === 'loader' ? !blind && !connector : true));
  };
  C.run = function (setup, files) {
    const R = root.Ranges, out = [], old = ancient(setup.game), read = files.filter((f) => f.about);
    const meets = (n, version) => (n.style === 'fabric' ? R.fabric(n.spec, version) : R.maven(n.spec, version));
    /** The game's version, with the exceptions Forge and NeoForge make for small updates. */
    function game(n) {
      if (n.style === 'fabric') return meets(n, setup.normal);
      if (meets(n, setup.game)) return true;
      if (setup.loader === 'neoforge' && setup.game === '1.21.1') return meets(n, '1.21');
      return setup.loader === 'forge' && /^1\.12\.[12]$/.test(setup.game) && /^\[1\.12(\.1)?\]$|^\[1\.12,1\.12\.1\]$/.test(String(n.spec).replace(/\s/g, ''));
    }
    const say = (n) => { const t = R.say(n.spec, n.style); return t === 'any version' ? '' : ' ' + t; };
    const find = (level, kind, keys, text, how, fix) => out.push({ level, kind, keys, text, how, fix: fix || null });
    const each = (about, fn) => { fn(about); (about.inside || []).forEach((i) => each(i, fn)); };
    const loaderName = NAMES[setup.loader] || setup.loader;

    // Sinytra Connector runs Fabric mods on Forge and NeoForge; ids there have _ for -
    const forgeLike = /forge$/.test(setup.loader);
    let connector = false;
    if (forgeLike) for (const f of read) each(f.about, (a) => { if (a.mods.some((m) => m.id === 'connector' || m.id === 'connectormod')) connector = true; });
    const norm = (id) => { const l = String(id).toLowerCase(); if (!connector) return l; const k = l.replace(/-/g, '_'); return root.Known.connector[k] || k; };
    const runs = (loader) => root.Loaders.runs(setup.loader, loader, setup.game) || (connector && loader === 'fabric');
    /** The mods of a file that this loader sees: those made for it, else those it runs as well. */
    const seen = (a) => { const own = a.mods.filter((m) => m.loader === setup.loader); return own.length ? own : a.mods.filter((m) => runs(m.loader)); };
    const active = (a) => seen(a).filter((m) => m.old === undefined || m.old === old);

    // ---------------------------------------------------------------- what is there
    const present = new Map(); // id -> [{ version, file, name, top }]
    const add = (id, version, file, name, top) => { const k = norm(id); if (!present.has(k)) present.set(k, []); present.get(k).push({ version, file, name, top }); };
    const live = [];  // { file, mod, about, top }: what is loaded in any case
    let spare = [];   // the same for jars inside Fabric and Quilt mods: loaded only when they fit
    let languages = false;
    for (const f of read) {
      const a = f.about, title = a.name;
      if (a.kind === 'broken') { find('stop', 'broken', [f.key], `${title}: ${a.why || 'the file is damaged'}`, 'files', { action: 'remove', key: f.key }); continue; }
      if (a.kind === 'other') { find('warn', 'nomod', [f.key], `${title}: ${a.why}`, 'files', { action: 'remove', key: f.key }); continue; }
      for (const p of a.packages || []) if (root.Known.byPackage[p] && !a.mods.length) { add(root.Known.byPackage[p], '', f, 'OptiFine', true); break; }
      each(a, (x) => { languages = languages || x.brings; });
      if (a.mods.length && !active(a).length) {
        const other = { action: 'other', key: f.key };
        if (old && a.core) continue; // it says who it is in its code only
        if (seen(a).length) find('warn', 'game', [f.key], `${a.mods[0].name} is made for ${old ? 'Minecraft 1.13 or newer' : 'Minecraft up to 1.12.2'}; ${loaderName} leaves it out`, 'declared', other);
        else find('warn', 'loader', [f.key], `${a.mods[0].name} is made for ${list(Array.from(new Set(a.mods.map((m) => NAMES[m.loader] || m.loader))))}; ${loaderName} leaves it out`, 'declared', other);
        continue;
      }
      each(a, (x) => {
        for (const m of active(x)) {
          const l = { file: f, mod: m, about: x, top: x === a };
          if (!l.top && (m.loader === 'fabric' || m.loader === 'quilt')) { spare.push(l); continue; }
          live.push(l);
          add(m.id, x.shallow ? '' : m.version, f, m.name, l.top);
          for (const p of m.provides) add(p.id, p.version, f, m.name, false);
        }
      });
    }
    // ---------------------------------------------------------------- what the setup itself brings: version, '' when nobody knows it
    const build = setup.build || '', own = { minecraft: null, java: String(setup.java), mixinextras: '', fml: '', mcp: '', fabricloader: '', 'fabric-loader': '' };
    if (setup.loader === 'quilt') own.quilt_loader = build; else if (!forgeLike) own.fabricloader = own['fabric-loader'] = build;
    if (setup.loader === 'forge') own.forge = own.minecraftforge = build;
    if (setup.loader === 'neoforge') { own.neoforge = build; if (setup.game === '1.20.1') own.forge = build; }
    const fabricPart = (id) => /^fabric(-api|-[a-z0-9-]+-v\d+|_api|_[a-z0-9_]+_v\d+)?$/.test(id) || id === 'fabric-api-base';

    // ---------------------------------------------------------------- jars inside Fabric mods: which of them fit
    const idsOf = (m) => [{ id: m.id, version: m.version }].concat(m.provides);
    const byId = (set) => { const m = new Map(); for (const l of set) for (const x of idsOf(l.mod)) { const k = norm(x.id); if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); } return m; };
    /** Whether a demand is met: by the setup, by what is there anyway, or by one of these jars (byId). */
    function met(n, more) {
      const id = String(n.id).toLowerCase();
      if (id === 'minecraft') return game(n);
      if (own[id] === '') return true;
      const k = norm(id), there = (present.get(k) || []).concat(more.get(k) || []);
      if (!there.length) return own[id] !== undefined ? meets(n, own[id]) : id === 'fabric' ? met({ id: 'fabric-api', spec: n.spec, style: n.style }, more) : !!n.optional;
      return there.some((t) => !t.version || meets(n, t.version));
    }
    const hits = (b, id, version) => norm(b.id) === norm(id) && (!version || meets(b, version));
    const refused = new Map(); // what the mods in the folder do not go with: id -> [demand]
    for (const t of live) if (t.top) for (const b of t.mod.breaks) if (!b.soft) { const k = norm(b.id); if (refused.has(k)) refused.get(k).push(b); else refused.set(k, [b]); }
    const fits = (l, more) => l.mod.needs.every((n) => n.side === 'server' || met(n, more))
      && !l.mod.breaks.some((b) => !b.soft && (b.id === 'minecraft' ? meets(b, setup.normal) : own[b.id] ? meets(b, own[b.id]) : (present.get(norm(b.id)) || []).some((t) => t.top && t.file !== l.file && hits(b, b.id, t.version))))
      && !idsOf(l.mod).some((x) => (refused.get(norm(x.id)) || []).some((b) => hits(b, x.id, x.version)));
    const all = spare;
    for (;;) { const more = byId(spare), left = spare.filter((l) => fits(l, more)); if (left.length === spare.length) break; spare = left; }
    const lost = all.filter((l) => !spare.includes(l));
    for (const l of spare) for (const x of idsOf(l.mod)) add(x.id, x.version, l.file, l.mod.name, false);
    // Fabric API was once called "fabric"
    for (const [a, b] of [['fabric', 'fabric-api'], ['fabric-api', 'fabric']]) if (!present.has(norm(a)) && present.has(norm(b))) present.set(norm(a), present.get(norm(b)));

    // Fabric and Quilt need only one mod of an id: one that does not fit is left out when another takes its place
    const pushed = new Set();
    for (const l of live.filter((x) => x.top && (x.mod.loader === 'fabric' || x.mod.loader === 'quilt'))) {
      const good = (x) => x.mod.needs.every((n) => n.side === 'server' || met(n, new Map()));
      const other = live.find((x) => x.top && x.file !== l.file && !pushed.has(x) && idsOf(x.mod).some((y) => norm(y.id) === norm(l.mod.id)) && good(x));
      if (!other || good(l)) continue;
      pushed.add(l);
      find('warn', 'twice', [l.file.key, other.file.key], `${l.mod.name} ${l.mod.version} is left out: ${other.mod.name} ${other.mod.version} takes its place`, 'files', { action: 'remove', key: l.file.key });
    }
    for (const l of pushed) { live.splice(live.indexOf(l), 1); const p = present.get(norm(l.mod.id)); present.set(norm(l.mod.id), p.filter((t) => t.file !== l.file)); }

    // ---------------------------------------------------------------- needs
    const missing = new Map(), said = new Set();
    const badGame = new Set(), badJava = new Set();
    const judged = new Set();
    function judge(l) {
      if (judged.has(l)) return;
      judged.add(l);
      const { file, mod, top, about } = l, who = mod.name || mod.id;
      let knowsGame = false;
      for (const n of mod.needs) {
        if (n.side === 'server') continue;
        const id = String(n.id).toLowerCase();
        if (id === 'minecraft') {
          knowsGame = true;
          if (!game(n) && !badGame.has(file)) { badGame.add(file); find('stop', 'game', [file.key], `${who} is for Minecraft${say(n)}, not for ${setup.game}`, 'declared', { action: 'other', key: file.key }); }
          continue;
        }
        if (id === 'java') {
          if (!meets(n, own.java) && !badJava.has(file)) { badJava.add(file); find('stop', 'java', [file.key], `${who} needs Java${say(n)}; Minecraft ${setup.game} starts with Java ${setup.java}`, 'declared', { action: 'java', java: about.java || 0 }); }
          continue;
        }
        if (own[id] === '') continue; // the loader brings it, and the newest one wins
        const there = present.get(norm(id));
        if (!there && own[id] !== undefined) {
          // NeoForge's own table: on 1.21.1 what was made for 1.21 is taken too
          if (id === 'neoforge' && setup.game === '1.21.1' && meets(n, '21.0.166')) continue;
          if (!meets(n, own[id])) find('stop', 'build', [file.key], `${who} needs ${loaderName}${say(n)}; the setup has ${own[id]}`, 'declared', { action: 'build', specs: [{ spec: n.spec, style: n.style }] });
          continue;
        }
        if (!there) {
          if (n.optional || (connector && fabricPart(id))) continue;
          // it is packed inside a mod, but cannot be loaded: then what that jar lacks is the trouble
          const packed = lost.filter((x) => idsOf(x.mod).some((y) => norm(y.id) === norm(id) && (!y.version || meets(n, y.version))));
          if (packed.length) { judge(packed[0]); continue; }
          if (old && read.some((x) => (x.about.core || x.about.kind === 'library') && flat(x.about.name).startsWith(flat(id)))) continue;
          const what = !forgeLike && fabricPart(id) ? 'fabric-api' : id;
          if (!missing.has(what)) missing.set(what, { id: what === id ? String(n.id) : what, by: new Map(), specs: [] });
          const x = missing.get(what);
          x.by.set(file.key, x.by.get(file.key) || (top ? who : file.about.mods.length ? file.about.mods[0].name : file.about.name));
          x.specs.push({ spec: n.spec, style: n.style });
          continue;
        }
        if (there.some((t) => !t.version || meets(n, t.version))) continue;
        const t = there.find((x) => x.top) || there[0];
        if (t.file === file || said.has(file.key + '>' + t.file.key)) continue;
        said.add(file.key + '>' + t.file.key);
        find('stop', 'needs', [file.key, t.file.key], `${who} needs ${t.name}${say(n)}; the list has ${t.version}`, 'declared', { action: 'version', key: t.file.key, id, specs: [{ spec: n.spec, style: n.style }] });
      }
      // what a Forge mod is written in: the numbers of javafml are Forge's own
      if (top && forgeLike && about.language && mod.old !== true && mod.loader !== 'fabric') {
        if (!LANGUAGES.includes(about.language)) {
          if (!languages) { const k = 'language ' + about.language; if (!missing.has(k)) missing.set(k, { id: about.language, by: new Map(), specs: [] }); missing.get(k).by.set(file.key, who); }
        } else if (setup.loader === 'forge' && about.language === 'javafml' && build && !R.maven(about.languageSpec, build.split('.')[0])) find('stop', 'build', [file.key], `${who} needs Forge ${R.say(about.languageSpec, 'maven')}; the setup has ${build}`, 'declared', { action: 'build', specs: [{ spec: about.languageSpec, style: 'maven' }] });
      }
      if (top && about.java > setup.java && !badJava.has(file) && !mod.needs.some((n) => n.id === 'java')) { badJava.add(file); find('warn', 'java', [file.key], `${who} is made for Java ${about.java}; Minecraft ${setup.game} starts with Java ${setup.java}`, 'files', { action: 'java', java: about.java }); }
      if (top && !knowsGame && !badGame.has(file) && file.games && file.games.length && !file.games.includes(setup.game)) { badGame.add(file); find('warn', 'game', [file.key], `${who} is for Minecraft ${list(file.games.slice(0, 4))} by its page, not for ${setup.game}`, 'declared', { action: 'other', key: file.key }); }
    }
    live.forEach(judge);
    for (const x of missing.values()) {
      const names = Array.from(new Set(x.by.values())), shown = names.length > 5 ? names.slice(0, 4).concat(`${names.length - 4} more`) : names;
      find('stop', 'missing', Array.from(x.by.keys()), `${x.id === 'fabric-api' ? 'Fabric API' : x.id} is missing; ${list(shown)} ${names.length > 1 ? 'need' : 'needs'} it`, 'declared', { action: 'add', id: x.id, specs: x.specs });
    }

    // ---------------------------------------------------------------- conflicts
    const pair = (a, b) => [a, b].sort().join('|'), fought = new Set();
    for (const { file, mod } of live) for (const b of mod.breaks) {
      const id = String(b.id).toLowerCase(), level = b.soft ? 'warn' : 'stop', why = b.reason ? ` ${b.reason}` : '';
      if (id === 'minecraft') { if (meets(b, b.style === 'fabric' ? setup.normal : setup.game)) find(level, 'game', [file.key], `${mod.name} does not work with Minecraft ${setup.game}.${why}`, 'declared', { action: 'other', key: file.key }); continue; }
      const there = (present.get(norm(id)) || []).filter((t) => t.file !== file);
      if (!there.length && own[id]) { if (meets(b, own[id])) find(level, 'build', [file.key], `${mod.name} does not work with ${loaderName} ${own[id]}.${why}`, 'declared', { action: 'build', specs: [], not: [{ spec: b.spec, style: b.style }] }); continue; }
      for (const t of there) {
        const k = pair(file.key, t.file.key);
        if (fought.has(k) || !(t.version ? meets(b, t.version) : R.say(b.spec, b.style) === 'any version')) continue;
        fought.add(k);
        find(level, 'breaks', [file.key, t.file.key], `${mod.name} does not work together with ${t.name}${t.version ? ' ' + t.version : ''}.${why}`, 'declared', { action: 'choose' });
      }
    }
    for (const c of root.Known.conflicts) {
      const there = c.mods.map((id) => (present.get(norm(id)) || []).find((t) => t.top)).filter(Boolean).filter((t, i, all) => all.findIndex((x) => x.file === t.file) === i);
      if (there.every((t, i) => there.every((u, j) => i === j || fought.has(pair(t.file.key, u.file.key))))) continue;
      find(c.stop ? 'stop' : 'warn', 'known', there.map((t) => t.file.key), `${list(there.map((t) => t.name))}: ${c.text}`, 'known', { action: 'choose' });
    }

    // ---------------------------------------------------------------- the same mod twice
    const first = new Map(), doubled = new Set();
    for (const { file, mod, top } of live) {
      if (!top) continue;
      const k = norm(mod.id), twin = first.get(k);
      if (!twin) { first.set(k, { file, mod }); continue; }
      if (twin.file === file || doubled.has(pair(twin.file.key, file.key))) continue;
      doubled.add(pair(twin.file.key, file.key));
      const c = mod.loader === 'fabric' || mod.loader === 'quilt' ? R.compareFabric(twin.mod.version, mod.version) : R.compareMaven(twin.mod.version, mod.version);
      find(old ? 'stop' : 'warn', 'twice', [twin.file.key, file.key], `${mod.name} is there twice: ${twin.mod.version || twin.file.about.name} and ${mod.version || file.about.name}`, 'files', { action: 'remove', key: c > 0 ? file.key : twin.file.key });
    }
    return out.map((x, i) => [x, i]).sort(([a, i], [b, j]) => (a.level === b.level ? 0 : a.level === 'stop' ? -1 : 1) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || i - j).map(([x]) => x);
  };

  root.Check = C;
})(typeof self !== 'undefined' ? self : globalThis);
