/*!
 * BloodCraft modpacks: Modrinth's .mrpack, CurseForge's zip, instances of Prism Launcher and MultiMC,
 * and any zip with mods in it. Only the lists inside are read, the mods when they are looked at.
 * Uses js/zip.js, js/ranges.js. Licensed GPL-2.0-only.
 *
 *   Packs.read(zip, fileName) -> Promise<{ kind: 'mrpack' | 'curseforge' | 'instance' | 'folder', name,
 *       game, loader, build (null when the pack does not say), files, jars: [{ name, path }], reports: [{ name, path }], read(jar or report) -> bytes }>
 *     files = [{ path, name, url, host, sha1, sha512, size, side: 'both' | 'client' | 'server', project, file }]   mods to download;
 *             url null: from a place (host) the format does not allow
 *   Packs.ofFiles(name, [source]) -> the same for a folder of files     Packs.served(file) -> whether Modrinth serves it
 *   Packs.guess([ModFile], releases (newest first)) -> { game, loader }   what most of the mods are made for
 *   Packs.make({ name, game, loader, build, entries: [{ name, url, sha1, sha512, size, side, data }] }) -> Promise<Blob>, a .mrpack;
 *       what Modrinth does not serve is packed in (data: Uint8Array | Blob)
 */
(function (root) {
  'use strict';
  // where the files of a .mrpack may come from (Modrinth's description of the format)
  const HOSTS = ['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com'];
  const where = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname : ''; } catch (e) { return ''; } };
  const P = {}, MODRINTH = /^https:\/\/cdn\.modrinth\.com\//;
  const PRISM = { 'net.minecraftforge': 'forge', 'net.neoforged': 'neoforge', 'net.fabricmc.fabric-loader': 'fabric', 'org.quiltmc.quilt-loader': 'quilt', 'com.mumfrey.liteloader': 'liteloader' };
  const INDEX = { forge: 'forge', neoforge: 'neoforge', 'fabric-loader': 'fabric', 'quilt-loader': 'quilt' };
  const str = (v) => (v === undefined || v === null ? '' : String(v));
  const base = (p) => p.split('/').pop();
  const json = (t) => { try { return JSON.parse(str(t)); } catch (e) { return null; } };
  /** 'forge-47.2.0', 'neoforge-21.1.5', 'neoforge-1.20.1-47.1.106' -> [loader, build] */
  function named(id) { const m = /^(forge|neoforge|fabric|quilt)-(?:\d+\.\d+(?:\.\d+)?-(?=\d))?(.+)$/.exec(str(id)); return m ? [m[1], m[2]] : [null, null]; }

  P.read = async function (zip, fileName) {
    const at = (re) => zip.entries.find((e) => re.test(e.path)), entries = zip.entries.filter((e) => !e.dir);
    const p = { kind: 'folder', name: str(fileName).replace(/\.(mrpack|zip)$/i, '') || 'Modpack', game: null, loader: null, build: null, files: [], jars: [], reports: [], read: (x) => zip.read(x.entry) };
    const item = (e) => ({ name: base(e.path), path: e.path, entry: e });
    /** The jars right in the mods folders given, or in a folder there named after the game's version (old Forge). */
    const jars = (folders) => { p.jars = entries.filter((e) => /\.(jar|litemod)$/i.test(e.path) && folders.some((f) => e.path.startsWith(f) && (!e.path.slice(f.length).includes('/') || /^1\.\d+(\.\d+)?\/[^/]+$/.test(e.path.slice(f.length))))).map(item); };
    p.reports = entries.filter((e) => /(^|\/)crash-reports\/[^/]+\.txt$|(^|\/)logs\/latest\.log$/.test(e.path)).map(item);

    const index = at(/^modrinth\.index\.json$/), manifest = at(/^manifest\.json$/), mmc = at(/^([^/]+\/)?mmc-pack\.json$/);
    if (index) {
      const j = json(await zip.text(index.path)) || {}, d = j.dependencies || {}, k = Object.keys(INDEX).find((x) => d[x]);
      Object.assign(p, { kind: 'mrpack', name: str(j.name) || p.name, game: d.minecraft || null, loader: k ? INDEX[k] : null, build: k ? str(d[k]) : null });
      for (const f of Array.isArray(j.files) ? j.files : []) {
        const path = str(f && f.path).replace(/\\/g, '/'), env = (f && f.env) || {};
        if (!/^mods\/[^/]+\.(jar|litemod)$/i.test(path)) continue;
        const from = (Array.isArray(f.downloads) ? f.downloads : []).map(str), url = from.find((u) => HOSTS.includes(where(u))) || null;
        p.files.push({ path, name: base(path), url, host: url ? '' : where(from[0]) || 'nowhere', sha1: str(f.hashes && f.hashes.sha1).toLowerCase(), sha512: str(f.hashes && f.hashes.sha512).toLowerCase(), size: Number(f.fileSize) || 0,
          side: env.server === 'unsupported' ? 'client' : env.client === 'unsupported' ? 'server' : 'both', project: null, file: null });
      }
      jars(['overrides/mods/', 'client-overrides/mods/']);
      return p;
    }
    if (manifest) {
      const j = json(await zip.text(manifest.path));
      if (j && j.minecraft && j.minecraft.version) {
        const l = (j.minecraft.modLoaders || []), [loader, build] = named((l.find((x) => x.primary) || l[0] || {}).id);
        Object.assign(p, { kind: 'curseforge', name: str(j.name) || p.name, game: str(j.minecraft.version), loader, build });
        p.files = (Array.isArray(j.files) ? j.files : []).filter((f) => f && f.projectID && f.fileID).map((f) => ({ path: '', name: '', url: null, sha1: '', sha512: '', size: 0, side: 'both', project: str(f.projectID), file: str(f.fileID) }));
        jars([`${str(j.overrides) || 'overrides'}/mods/`]);
        return p;
      }
    }
    if (mmc) {
      const j = json(await zip.text(mmc.path)) || {}, dir = mmc.path.slice(0, -'mmc-pack.json'.length), parts = Array.isArray(j.components) ? j.components : [], l = parts.find((c) => PRISM[c.uid]);
      const name = /^name=(.+)$/m.exec(await zip.text(dir + 'instance.cfg') || '');
      Object.assign(p, { kind: 'instance', name: name ? name[1].trim() : dir.replace(/\/$/, '') || p.name, game: str((parts.find((c) => c.uid === 'net.minecraft') || {}).version) || null, loader: l ? PRISM[l.uid] : null, build: l ? str(l.version) || null : null });
      jars([`${dir}.minecraft/mods/`, `${dir}minecraft/mods/`]);
      return p;
    }

    // a folder somebody packed: CurseForge's own instance file, or the libraries of a server, tell what it is for
    const inst = at(/(^|\/)minecraftinstance\.json$/), all = zip.entries.map((e) => e.path).join('\n');
    if (inst) { const j = json(await zip.text(inst.path)) || {}, [loader, build] = named(j.baseModLoader && j.baseModLoader.name); Object.assign(p, { name: str(j.name) || p.name, game: str(j.gameVersion) || null, loader, build }); }
    let m;
    if (!p.loader && (m = /libraries\/net\/neoforged\/neoforge\/([^/\n]+)\//.exec(all))) Object.assign(p, { loader: 'neoforge', build: m[1] });
    else if (!p.loader && (m = /libraries\/net\/(?:minecraftforge|neoforged)\/forge\/([\d.]+)-([^/\n]+)\//.exec(all))) Object.assign(p, { game: m[1], loader: /neoforged\/forge/.test(m[0]) ? 'neoforge' : 'forge', build: m[2] });
    else if (!p.loader && (m = /libraries\/net\/fabricmc\/fabric-loader\/([^/\n]+)\//.exec(all))) Object.assign(p, { loader: 'fabric', build: m[1] });
    else if (!p.loader && (m = /libraries\/org\/quiltmc\/quilt-loader\/([^/\n]+)\//.exec(all))) Object.assign(p, { loader: 'quilt', build: m[1] });
    if (!p.game && (m = /libraries\/net\/minecraft\/server\/(\d+\.\d+(?:\.\d+)?)[-/]/.exec(all))) p.game = m[1];

    const mods = Array.from(new Set(entries.map((e) => /^(?:.*\/)?mods\//.exec(e.path)).filter(Boolean).map((x) => x[0])));
    jars(mods);
    if (!p.jars.length) p.jars = entries.filter((e) => /^[^/]+\.(jar|litemod)$/i.test(e.path)).map(item);
    if (!p.jars.length) throw new Error('There are no mods in this zip');
    return p;
  };

  P.ofFiles = function (name, sources) {
    const jars = sources.filter((s) => /\.(jar|litemod)$/i.test(s.name)).map((s) => ({ name: s.name, path: s.name, source: s }));
    if (!jars.length) throw new Error('There are no mods in this folder');
    return { kind: 'folder', name, game: null, loader: null, build: null, files: [], jars, reports: [], read: (x) => x.source.read(0, x.source.size) };
  };

  P.served = (f) => !!f && MODRINTH.test(str(f.url)) && !!(f.sha1 && f.sha512 && f.size);

  P.guess = function (abouts, releases) {
    const R = root.Ranges, mods = abouts.filter((a) => a && a.mods && a.mods.length), votes = {};
    for (const a of mods) for (const l of a.loaders) votes[l] = (votes[l] || 0) + 1;
    const loader = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || null;
    const says = [];
    for (const a of mods) for (const m of a.mods) if (!loader || m.loader === loader) for (const n of m.needs) if (String(n.id).toLowerCase() === 'minecraft') says.push(n);
    let game = null, most = 0;
    if (says.some((n) => R.say(n.spec, n.style) !== 'any version')) for (const v of releases) {
      const fit = says.filter((n) => (n.style === 'fabric' ? R.fabric(n.spec, v) : R.maven(n.spec, v))).length;
      if (fit > most) { most = fit; game = v; }
    }
    return { game, loader };
  };

  P.make = function (o) {
    const text = (v) => new TextEncoder().encode(JSON.stringify(v, null, 2)), dependencies = { minecraft: o.game };
    const key = Object.keys(INDEX).find((k) => INDEX[k] === o.loader);
    if (key && o.build) dependencies[key] = o.build;
    const files = o.entries.filter(P.served).map((e) => ({
      path: 'mods/' + e.name, hashes: { sha1: e.sha1, sha512: e.sha512 }, downloads: [e.url], fileSize: e.size,
      env: { client: e.side === 'server' ? 'unsupported' : 'required', server: e.side === 'client' ? 'unsupported' : 'required' },
    }));
    return root.Zip.make([{ path: 'modrinth.index.json', data: text({ formatVersion: 1, game: 'minecraft', versionId: '1', name: o.name, files, dependencies }) }]
      .concat(o.entries.filter((e) => !P.served(e)).map((e) => ({ path: 'overrides/mods/' + e.name, data: e.data }))));
  };

  root.Packs = P;
})(typeof self !== 'undefined' ? self : globalThis);
