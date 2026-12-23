/*!
 * BloodCraft mod files: what a jar says about itself: who it is, what it needs, what it cannot stand.
 * Reads the descriptions of Fabric, Quilt, Forge (old and new), NeoForge, LiteLoader, Rift and
 * ModLoader, also of the jars inside a jar. Uses js/zip.js, js/toml.js, js/classfile.js. GPL-2.0-only.
 *
 *   Jar.describe(source, name, { old, deep }) -> Promise<ModFile>; never rejects
 *     old (on unless false): also look for what Forge up to 1.12.2 reads, which is in the classes
 *     deep (on unless false): in all of them, else only in those that by their names may be the main one
 *   ModFile = { name, size, kind: 'mod' | 'library' | 'other' | 'broken', why, loaders, java, mods, inside: [ModFile],
 *               language, languageSpec (what a Forge mod is written for), brings (a language itself),
 *               core (an old core mod), shallow (what it needs and its exact version are not known), mixins: [names], packages: [as short as can be] }
 *   Mod  = { id, name, version, loader, side: 'both' | 'client' | 'server', needs: [Need], breaks: [Need], provides: [{ id, version }],
 *            old (Forge only: what Forge up to 1.12.2 reads, or from 1.13 on) }
 *   Need = { id, spec, style: 'fabric' | 'maven', optional, side } or, in breaks, { id, spec, style, soft, reason }
 */
(function (root) {
  'use strict';
  const J = {}, WHOLE = 64 << 20, TEXT = 4 << 20, INSIDE = 300; // a description of 4 MB, 300 jars inside each other: more is no mod
  const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
  const str = (v) => (v === undefined || v === null ? '' : String(v));

  /** JSON as mods have it: with comments, line ends inside texts and commas too many. null: hopeless. */
  function json(text) {
    const s = str(text).replace(/^\uFEFF/, '');
    try { return JSON.parse(s); } catch (e) { /* mended below */ }
    let out = '';
    for (let i = 0, inside = false; i < s.length; i++) {
      const c = s[i];
      if (inside) {
        if (c === '\\') { out += c + (s[i + 1] || ''); i++; } else if (c === '"') { inside = false; out += c; } else out += c < ' ' ? (c === '\n' ? '\\n' : c === '\t' ? '\\t' : '') : c;
      } else if (c === '"') { inside = true; out += c; }
      else if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; }
      else if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 1; if (i <= 0) break; }
      else out += c;
    }
    try { return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1')); } catch (e) { return null; }
  }
  J.json = json;

  /** The main part of META-INF/MANIFEST.MF; long lines go on after a line end and a blank. */
  function manifest(text) {
    const out = {};
    for (const l of str(text).replace(/\r\n?/g, '\n').split('\n\n')[0].replace(/\n /g, '').split('\n')) { const i = l.indexOf(':'); if (i > 0) out[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    return out;
  }
  const isVersion = (v) => !!v && !/^[@$]|\$\{|%/.test(v);

  // ------------------------------------------------------------------ Fabric and Quilt
  function fabric(j, loader) {
    if (Array.isArray(j)) j = j[0];
    if (!j || typeof j !== 'object' || !j.id) return null;
    const version = str(j.version), side = j.environment === 'client' || j.environment === 'server' ? j.environment : 'both';
    const ranges = (o, more) => Object.keys(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).map((id) => Object.assign({ id, spec: o[id], style: 'fabric' }, more));
    return {
      id: str(j.id), name: str(j.name) || str(j.id), version, loader, side,
      needs: ranges(j.depends, { optional: false, side: 'both' }),
      breaks: ranges(j.breaks, { soft: false }).concat(ranges(j.conflicts, { soft: true })),
      provides: list(j.provides).map((p) => ({ id: str(p), version })),
    };
  }
  const plainId = (id) => str(id).split(':').pop();
  /** Quilt: a version without a sign means that one or a later one of the same line. */
  function quiltSpec(v) {
    if (v === undefined || v === null) return '*';
    if (typeof v === 'object' && !Array.isArray(v)) return v.all ? list(v.all).map(quiltSpec).join(' ') : v.any ? list(v.any).map(quiltSpec) : '*';
    if (Array.isArray(v)) return v.map(quiltSpec);
    return /^\d/.test(String(v).trim()) ? '^' + String(v).trim() : String(v).trim();
  }
  function quilt(j) {
    const q = j && j.quilt_loader;
    if (!q || !q.id) return null;
    const env = j.minecraft && j.minecraft.environment, version = str(q.version);
    const flat = (l) => list(l).reduce((a, d) => a.concat(Array.isArray(d) ? d : [d]), []); // a list in the list: any of them will do
    return {
      id: str(q.id), name: str(q.metadata && q.metadata.name) || str(q.id), version, loader: 'quilt', side: env === 'client' ? 'client' : env === 'dedicated_server' ? 'server' : 'both',
      needs: flat(q.depends).map((d) => (typeof d === 'string' ? { id: d } : d)).filter((d) => d && d.id).map((d) => ({ id: plainId(d.id), spec: quiltSpec(d.versions), style: 'fabric', optional: !!d.optional || !!d.unless, side: 'both' })),
      breaks: flat(q.breaks).map((d) => (typeof d === 'string' ? { id: d } : d)).filter((d) => d && d.id && !d.unless).map((d) => { const b = { id: plainId(d.id), spec: quiltSpec(d.versions), style: 'fabric', soft: false }; if (d.reason) b.reason = str(d.reason); return b; }),
      provides: list(q.provides).map((p) => (typeof p === 'string' ? { id: plainId(p), version } : { id: plainId(p.id), version: str(p.version) || version })),
    };
  }

  // ------------------------------------------------------------------ Forge from 1.13 on, and NeoForge
  const SIDE = { CLIENT: 'client', SERVER: 'server' };
  function forge(t, loader, jarVersion) {
    const side = t.clientSideOnly === true ? 'client' : 'both';
    return list(t.mods).filter((m) => m && m.modId).map((m) => {
      const id = str(m.modId), version = isVersion(str(m.version)) ? str(m.version) : isVersion(jarVersion) && /jarVersion/.test(str(m.version)) ? jarVersion : '';
      const deps = list(t.dependencies && !Array.isArray(t.dependencies) ? t.dependencies[id] : []).filter((d) => d && d.modId);
      const kind = (d) => (d.type ? str(d.type).toLowerCase() : d.mandatory === true || d.mandatory === 'true' ? 'required' : 'optional');
      const needs = [], breaks = [];
      for (const d of deps) {
        const base = { id: str(d.modId), spec: str(d.versionRange), style: 'maven' }, k = kind(d);
        if (k === 'incompatible' || k === 'discouraged') { const b = Object.assign(base, { soft: k === 'discouraged' }); if (d.reason) b.reason = str(d.reason); breaks.push(b); }
        else needs.push(Object.assign(base, { optional: k !== 'required', side: SIDE[str(d.side).toUpperCase()] || 'both' }));
      }
      return { id, name: str(m.displayName) || id, version, loader, side, needs, breaks, provides: list(m.provides).map((p) => ({ id: str(p), version })) };
    });
  }

  // ------------------------------------------------------------------ Forge up to 1.12.2
  const OLD_MOD = ['net/minecraftforge/fml/common/Mod', 'cpw/mods/fml/common/Mod'];
  /** 'required-after:Forge@[14.23,);after:jei' -> what is really required */
  function oldNeeds(text) {
    const out = [];
    for (const part of str(text).split(';')) {
      const m = /^\s*required(?:-(?:before|after))?(-client|-server)?:([^@\s]+)(?:@(.*))?$/.exec(part);
      if (m && m[2] !== '*') out.push({ id: m[2].toLowerCase(), spec: str(m[3]).trim(), style: 'maven', optional: false, side: m[1] ? m[1].slice(1) : 'both' });
    }
    return out;
  }
  function oldMod(a, info) {
    const v = a.values || {}, id = str(v.modid) || str(info && info.modid), of = info || {};
    const needs = oldNeeds(v.dependencies);
    if (v.acceptedMinecraftVersions) needs.push({ id: 'minecraft', spec: str(v.acceptedMinecraftVersions), style: 'maven', optional: false, side: 'both' });
    return {
      id, name: str(v.name) || str(of.name) || id, version: [str(v.version), str(of.version)].find(isVersion) || '', loader: 'forge',
      side: v.clientSideOnly === true ? 'client' : v.serverSideOnly === true ? 'server' : 'both', needs, breaks: [], provides: [],
    };
  }
  const infoList = (j) => list(Array.isArray(j) ? j : j && (j.modList || j.modlist) ? j.modList || j.modlist : j).filter((m) => m && m.modid);

  async function oldForge(z, classes) {
    const found = [], text = new TextDecoder('latin1');
    for (const e of classes) {
      let b;
      try { b = await z.read(e); } catch (x) { continue; }
      if (!/L(?:net\/minecraftforge|cpw\/mods)\/fml\/common\/Mod;/.test(text.decode(b))) continue;
      const c = root.ClassFile.read(b), a = c && c.annotations.find((x) => OLD_MOD.includes(x.type));
      if (a && a.values.modid) found.push({ a, major: c.major });
    }
    return found;
  }

  /** The classes that are probably the main one, by their names: BiomesOPlenty, ThaumcraftMod, ModFoo, CoreBar. */
  function mainOnes(classes, infos) {
    const flat = (s) => str(s).toLowerCase().replace(/[^a-z0-9]/g, ''), names = infos.reduce((a, m) => a.concat(flat(m.modid), flat(m.name)), []).filter(Boolean);
    const score = (e) => { const n = flat(e.path.split('/').pop().slice(0, -6)); return names.some((x) => n === x) ? 3 : names.some((x) => n === 'mod' + x || n === x + 'mod' || n.startsWith(x)) ? 2 : /mod|core/.test(n) ? 1 : 0; };
    return classes.filter((e) => !e.path.includes('$')).map((e) => [score(e), e]).filter(([n]) => n > 0).sort(([a, x], [b, y]) => b - a || x.path.length - y.path.length).slice(0, 12).map(([, e]) => e);
  }

  // ------------------------------------------------------------------ one file
  /** The packages of a file, as short as they can be: com/big for com/big/a, com/big/b ... */
  function packages(entries) {
    const tree = { kids: new Map(), own: false };
    for (const e of entries) {
      if (!e.path.endsWith('.class') || e.path.startsWith('META-INF/')) continue;
      const dirs = e.path.split('/').slice(0, -1);
      let n = tree;
      for (const d of dirs) { if (!n.kids.has(d)) n.kids.set(d, { kids: new Map(), own: false }); n = n.kids.get(d); }
      n.own = true;
    }
    const out = [];
    (function walk(n, path) {
      if (path.length && (n.own || (path.length > 1 && n.kids.size > 1))) { out.push(path.join('/')); return; }
      for (const [d, k] of n.kids) walk(k, path.concat(d));
    })(tree, []);
    return out.slice(0, 60);
  }

  async function inside(z, paths, opts) {
    const out = [];
    for (const p of paths) {
      const e = z.find(p);
      if (!e || opts.room.left-- <= 0) continue;
      try { out.push(await describe(root.Zip.source(await z.read(e)), p.split('/').pop(), Object.assign({}, opts, { depth: opts.depth + 1 }))); } catch (x) { /* a damaged part: the rest still counts */ }
    }
    return out;
  }

  J.describe = async function (source, name, opts) {
    try { return await describe(source, name, Object.assign({ old: true, deep: true, depth: 0 }, opts, { room: { left: INSIDE } })); } catch (e) {
      return { name, size: source.size, kind: 'broken', why: 'This file cannot be read', loaders: [], java: 0, mods: [], inside: [], language: '', languageSpec: '', brings: false, core: false, shallow: false, mixins: [], packages: [] };
    }
  };
  async function describe(source, name, opts) {
    const f = { name, size: source.size, kind: 'library', why: '', loaders: [], java: 0, mods: [], inside: [], language: '', languageSpec: '', brings: false, core: false, shallow: false, mixins: [], packages: [] };
    let z;
    try { z = await root.Zip.open(source); } catch (e) { return Object.assign(f, { kind: 'broken', why: str(e && e.message) }); }
    const has = (p) => !!z.find(p), text = async (p) => { try { return await z.text(p, TEXT); } catch (e) { return null; } };
    let failed = '', jars = [], entry = '';
    const lost = (p) => { failed = failed || `Its description (${p}) cannot be read`; };

    if (has('quilt.mod.json')) {
      const j = json(await text('quilt.mod.json')), m = quilt(j);
      if (m) { f.mods.push(m); f.loaders.push('quilt'); jars = jars.concat(list(j.quilt_loader.jars).map(str)); f.mixins.push(...list(j.mixin).map((x) => str(x && x.config ? x.config : x))); } else lost('quilt.mod.json');
    }
    if (has('fabric.mod.json')) {
      const raw = json(await text('fabric.mod.json')), j = Array.isArray(raw) ? raw[0] : raw, m = fabric(j, 'fabric');
      if (m) {
        f.mods.push(m); f.loaders.unshift('fabric');
        jars = jars.concat(list(j.jars).map((x) => str(x && x.file)));
        f.mixins.push(...list(j.mixins).map((x) => str(x && x.config ? x.config : x)));
        const main = j.entrypoints && list(j.entrypoints.main || j.entrypoints.client)[0];
        entry = str(main && main.value ? main.value : main).split('::')[0].replace(/\./g, '/') + '.class';
      } else lost('fabric.mod.json');
    }
    const mf = has('META-INF/MANIFEST.MF') ? manifest(await text('META-INF/MANIFEST.MF')) : {};
    f.core = !!mf.FMLCorePlugin;
    f.mixins.push(...str(mf.MixinConfigs).split(',').map((s) => s.trim()).filter(Boolean));
    for (const [path, loader] of [['META-INF/mods.toml', 'forge'], ['META-INF/neoforge.mods.toml', 'neoforge']]) {
      if (!has(path)) continue;
      const t = root.TOML.parse(await text(path) || '');
      let mods = forge(t, loader, str(mf['Implementation-Version']));
      if (!mods.length) { lost(path); continue; }
      let of = loader;
      // 1.20.2 to 1.20.4: NeoForge still used Forge's file name
      if (loader === 'forge' && !has('META-INF/neoforge.mods.toml') && mods.some((m) => m.needs.some((n) => n.id === 'neoforge')) && !mods.some((m) => m.needs.some((n) => n.id === 'forge'))) { of = 'neoforge'; mods = mods.map((m) => Object.assign(m, { loader: of })); }
      if (of === 'forge') for (const m of mods) m.old = false;
      f.mods.push(...mods); f.loaders.push(of);
      f.language = str(t.modLoader); f.languageSpec = str(t.loaderVersion);
      f.mixins.push(...list(t.mixins).map((x) => str(x && x.config)).filter(Boolean));
    }
    if (has('META-INF/jarjar/metadata.json')) { const j = json(await text('META-INF/jarjar/metadata.json')); jars = jars.concat(list(j && j.jars).map((x) => str(x && x.path))); }
    else jars = jars.concat(z.entries.map((e) => e.path).filter((p) => /^META-INF\/jarjar\/[^/]+\.jar$/.test(p)));
    f.brings = mf.FMLModType === 'LANGPROVIDER' || z.entries.some((e) => /^META-INF\/services\/(net\.minecraftforge\.forgespi|net\.neoforged\.neoforgespi)\.language\./.test(e.path));

    const classes = z.entries.filter((e) => !e.dir && e.path.endsWith('.class') && !e.path.startsWith('META-INF/') && !/(module|package)-info\.class$/.test(e.path));
    const other = has('fabric.mod.json') || has('quilt.mod.json');
    if (has('mcmod.info') || (!other && (opts.old || !f.mods.length))) {
      const infoText = has('mcmod.info') ? await text('mcmod.info') : null, infos = infoList(json(infoText));
      if (infoText !== null && !infos.length && !json(infoText)) lost('mcmod.info');
      let found = [];
      const ids = infos.concat(f.mods.map((m) => ({ modid: m.id, name: m.name })));
      if (!opts.old || other) { /* its mcmod.info is enough to tell that it is old */ } else if (opts.deep && classes.length) {
        // every class is looked at: the whole file at once is quicker than thousands of small reads
        const all = source.size <= WHOLE ? await root.Zip.open(root.Zip.source(await source.read(0, source.size))) : z;
        found = await oldForge(all, classes);
      } else if (ids.length) { for (const e of mainOnes(classes, ids)) { found = await oldForge(z, [e]); if (found.length) break; } }
      f.shallow = !opts.deep && infos.length > 0 && !found.length;
      const before = found.length ? found.map((x) => oldMod(x.a, infos.find((m) => m.modid === x.a.values.modid) || (found.length === 1 ? infos[0] : null))) : infos.map((m) => oldMod({}, m));
      if (before.length) {
        if (found.length && !f.mods.length) f.java = found[0].major - 44;
        for (const m of before) m.old = true;
        f.mods.push(...before);
        if (!f.loaders.includes('forge')) f.loaders.push('forge');
      }
      if (has('litemod.json')) { const j = json(await text('litemod.json')) || {}, n = str(j.name) || name.replace(/\.litemod$/i, ''); f.mods.push({ id: n.toLowerCase().replace(/\s+/g, ''), name: n, version: str(j.version), loader: 'liteloader', side: 'client', needs: [], breaks: [], provides: [] }); f.loaders.push('liteloader'); }
      if (has('riftmod.json')) { const j = json(await text('riftmod.json')); if (j && j.id) { f.mods.push({ id: str(j.id), name: str(j.name) || str(j.id), version: str(j.version), loader: 'rift', side: 'both', needs: [], breaks: [], provides: [] }); f.loaders.push('rift'); } else lost('riftmod.json'); }
      if (!f.mods.length) for (const e of classes) { const m = /^(mod_[^/$]+)\.class$/.exec(e.path); if (m) { f.mods.push({ id: m[1], name: m[1].slice(4), version: '', loader: 'modloader', side: 'both', needs: [], breaks: [], provides: [] }); if (!f.loaders.length) f.loaders.push('modloader'); } }
    }

    f.packages = packages(classes);
    if (!f.java) {
      // the class that starts the mod (others may be there for newer Javas), else the smallest of the biggest package
      const own = f.packages.map((p) => classes.filter((e) => e.path.startsWith(p + '/'))).sort((a, b) => b.length - a.length)[0] || classes;
      const e = z.find(entry) || (own.length ? own.reduce((a, b) => (b.packed < a.packed ? b : a)) : null);
      if (e) try { const c = root.ClassFile.read(await z.read(e)); if (c) f.java = Math.max(0, c.major - 44); } catch (x) { /* not known then */ }
    }
    if (opts.depth < 4) f.inside = await inside(z, Array.from(new Set(jars.filter(Boolean))), opts);

    if (f.mods.length) f.kind = 'mod';
    else if (failed) Object.assign(f, { kind: 'broken', why: failed });
    else if (!classes.length && !f.inside.length) Object.assign(f, { kind: 'other', why: has('pack.mcmeta') ? (z.entries.some((e) => e.path.startsWith('data/')) && !z.entries.some((e) => e.path.startsWith('assets/')) ? 'This is a data pack, not a mod' : 'This is a resource pack, not a mod') : 'There is no mod in this file' });
    return f;
  }

  root.Jar = J;
})(typeof self !== 'undefined' ? self : globalThis);
