/*!
 * BloodCraft mod sites: Modrinth and CurseForge, asked in the same way and answering in the same
 * shapes. CurseForge answers only with a key (see js/key.js and the module's setting); the key goes to
 * CurseForge and nowhere else. Licensed GPL-2.0-only.
 *
 *   Sites.create({ net, key: () => string }) -> sites
 *   sites.search({ text, game, loader, filter: 'all' | 'world' | 'performance', from }) ->
 *       Promise<{ total, items: [Project], notes: [{ site, text }], more, next }>   both sites at once; next: give it as `from`
 *   sites.modrinth, sites.curseforge (each with on()):
 *       files(projectId, { game, loader }) -> [SiteFile], newest first      projects(ids) -> [Project]      filesById(ids) -> [SiteFile]
 *   sites.modrinth.having(ids, { game, loader }) -> [Project]   those of them that may have a file for it, most used first
 *   sites.modrinth.byHash([sha1]) -> Map sha1 -> SiteFile                   sites.curseforge.byFingerprint([number]) -> Map
 *   sites.elsewhere([SiteFile]) -> Map SiteFile -> url    the same file on Modrinth, for files CurseForge gives no address for
 *   Sites.best([SiteFile], loader) -> the newest made for that very loader, else for one it runs as well
 *   Sites.newest([SiteFile]) -> the newest release, else beta, else alpha      Sites.same(a, b)   whether two Projects are one mod
 *   Sites.fingerprint(bytes) -> CurseForge's number for a file
 *   Project  = { site, id, slug, name, author, summary, icon, downloads, page, side: 'both' | 'client' | 'server' | '', source, also: Project }
 *   SiteFile = { site, project, id, name, version, channel: 'release' | 'beta' | 'alpha', time, url | null, size, sha1, sha512,
 *                needs: [{ project, file, kind: 'required' | 'optional' | 'incompatible' | 'inside' }], games, loaders, page }
 */
(function (root) {
  'use strict';
  const S = {}, MR = 'https://api.modrinth.com/v2', CF = 'https://api.curseforge.com/v1', PAGE = 20, PIECE = 100;
  // which other loaders' mods a loader runs as well (Loaders.runs says the same for one mod)
  const alsoRuns = (loader, game) => ({ quilt: ['fabric'], 'legacy-fabric': ['fabric'], babric: ['fabric'], ornithe: ['fabric'], neoforge: game === '1.20.1' ? ['forge'] : [] }[loader] || []);
  const wanted = (q) => [q.loader].concat(alsoRuns(q.loader, q.game));
  const NUMBER = { forge: 1, liteloader: 3, fabric: 4, quilt: 5, neoforge: 6, 'legacy-fabric': 4, babric: 4, ornithe: 4 };
  const str = (v) => (v === undefined || v === null ? '' : String(v));
  const pieces = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
  async function inPieces(list, ask) { const out = []; for (const p of await Promise.all(pieces(list, PIECE).map(ask))) out.push(...p); return out; }

  // ------------------------------------------------------------------ Modrinth
  const sideOf = (client, server) => (server === 'unsupported' ? 'client' : client === 'unsupported' ? 'server' : client || server ? 'both' : '');
  function mrProject(p) {
    const slug = str(p.slug);
    return {
      site: 'modrinth', id: str(p.project_id || p.id), slug, name: str(p.title), author: str(p.author), summary: str(p.description), icon: str(p.icon_url), downloads: Number(p.downloads) || 0,
      page: 'https://modrinth.com/mod/' + (slug || str(p.project_id || p.id)), side: sideOf(p.client_side, p.server_side), source: str(p.source_url),
    };
  }
  const MR_KIND = { embedded: 'inside', required: 'required', optional: 'optional', incompatible: 'incompatible' };
  function mrFile(v, sha1) {
    const files = v.files || [], f = (sha1 && files.find((x) => x.hashes && x.hashes.sha1 === sha1)) || files.find((x) => x.primary) || files[0];
    if (!f) return null;
    return {
      site: 'modrinth', project: str(v.project_id), id: str(v.id), name: str(f.filename), version: str(v.version_number), channel: MR_CHANNEL[v.version_type] || 'release', time: Date.parse(v.date_published) || 0,
      url: f.url || null, size: Number(f.size) || 0, sha1: str(f.hashes && f.hashes.sha1).toLowerCase(), sha512: str(f.hashes && f.hashes.sha512).toLowerCase(),
      needs: (v.dependencies || []).map((d) => ({ project: d.project_id || null, file: d.version_id || null, kind: MR_KIND[d.dependency_type] || 'optional' })),
      games: v.game_versions || [], loaders: v.loaders || [], page: `https://modrinth.com/project/${v.project_id}/version/${v.id}`,
    };
  }
  const MR_CHANNEL = { release: 'release', beta: 'beta', alpha: 'alpha' };
  const byTime = (files) => files.filter(Boolean).sort((a, b) => b.time - a.time);

  function modrinth(net) {
    const ask = (path, q) => net.json(`${MR}${path}?${new URLSearchParams(q)}`);
    return {
      on: () => true,
      async having(ids, q) {
        if (!ids.length) return [];
        const facets = [['project_type:mod'], ['versions:' + q.game], wanted(q).map((l) => 'categories:' + l), ids.map((i) => 'project_id:' + i)];
        return (await ask('/search', { facets: JSON.stringify(facets), index: 'downloads', limit: PIECE })).hits.map(mrProject);
      },
      async search(q, offset) {
        const facets = [['project_type:mod'], ['versions:' + q.game], wanted(q).map((l) => 'categories:' + l)];
        if (q.filter === 'performance') facets.push(['categories:optimization']);
        if (q.filter === 'world') facets.push(['categories:worldgen']);
        const r = await ask('/search', Object.assign(q.text ? { query: q.text } : {}, { facets: JSON.stringify(facets), index: q.text ? 'relevance' : 'downloads', offset, limit: PAGE }));
        return { total: r.total_hits, items: r.hits.map(mrProject) };
      },
      async files(id, q) { return byTime((await ask(`/project/${id}/version`, { loaders: JSON.stringify(wanted(q)), game_versions: JSON.stringify([q.game]) })).map((v) => mrFile(v))); },
      projects: (ids) => inPieces(ids, async (p) => (await ask('/projects', { ids: JSON.stringify(p) })).map(mrProject)),
      filesById: (ids) => inPieces(ids, async (p) => (await ask('/versions', { ids: JSON.stringify(p) })).map((v) => mrFile(v)).filter(Boolean)),
      async byHash(sha1s) {
        const out = new Map(), all = Array.from(new Set(sha1s.filter(Boolean).map((h) => h.toLowerCase())));
        await inPieces(all, async (hashes) => {
          const r = await net.json(`${MR}/version_files`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hashes, algorithm: 'sha1' }) });
          for (const h of Object.keys(r)) { const f = mrFile(r[h], h); if (f) out.set(h, f); }
          return [];
        });
        return out;
      },
    };
  }

  // ------------------------------------------------------------------ CurseForge
  const link = (p, k) => str(p.links && p.links[k]);
  function cfProject(p) {
    return {
      site: 'curseforge', id: str(p.id), slug: str(p.slug), name: str(p.name), author: str(p.authors && p.authors[0] && p.authors[0].name), summary: str(p.summary), icon: str(p.logo && (p.logo.thumbnailUrl || p.logo.url)),
      downloads: Number(p.downloadCount) || 0, page: link(p, 'websiteUrl'), side: '', source: link(p, 'sourceUrl'),
    };
  }
  const CF_LOADERS = { forge: 'forge', fabric: 'fabric', quilt: 'quilt', neoforge: 'neoforge', liteloader: 'liteloader' };
  const CF_KIND = { 1: 'inside', 2: 'optional', 3: 'required', 4: 'optional', 5: 'incompatible', 6: 'inside' };
  function cfFile(f) {
    const tags = (f.gameVersions || []).map(String), sha1 = (f.hashes || []).find((h) => h.algo === 1);
    return {
      site: 'curseforge', project: str(f.modId), id: str(f.id), name: str(f.fileName), version: str(f.displayName), channel: { 1: 'release', 2: 'beta', 3: 'alpha' }[f.releaseType] || 'release', time: Date.parse(f.fileDate) || 0,
      url: f.downloadUrl || null, size: Number(f.fileLength) || 0, sha1: str(sha1 && sha1.value).toLowerCase(), sha512: '',
      needs: (f.dependencies || []).map((d) => ({ project: str(d.modId), file: null, kind: CF_KIND[d.relationType] || 'optional' })),
      games: tags.filter((t) => /^\d/.test(t)), loaders: tags.map((t) => CF_LOADERS[t.toLowerCase()]).filter(Boolean), page: '',
    };
  }
  function curseforge(net, key) {
    const headers = () => ({ 'x-api-key': key(), accept: 'application/json' });
    const ask = async (path, q) => (await net.json(`${CF}${path}?${new URLSearchParams(q)}`, { headers: headers() }));
    const post = async (path, body) => (await net.json(CF + path, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers()), body: JSON.stringify(body) })).data;
    return {
      on: () => !!key(),
      knows: (q) => !!NUMBER[q.loader],
      async search(q, index) {
        const o = { gameId: 432, classId: 6, gameVersion: q.game, modLoaderTypes: JSON.stringify(Array.from(new Set(wanted(q).map((l) => NUMBER[l])))), sortField: 6, sortOrder: 'desc', index, pageSize: PAGE };
        if (q.text) o.searchFilter = q.text;
        if (q.filter === 'performance') o.categoryIds = '[6814]';
        if (q.filter === 'world') o.categoryIds = '[406,407,409,410]'; // world, biomes, structures, dimensions
        const r = await ask('/mods/search', o);
        return { total: (r.pagination && r.pagination.totalCount) || r.data.length, items: r.data.map(cfProject) };
      },
      async files(id, q) {
        const r = await ask(`/mods/${id}/files`, { gameVersion: q.game, pageSize: 50 }), want = wanted(q);
        // old files name no loader: then they are Forge's
        return byTime(r.data.filter((f) => f.isAvailable !== false).map(cfFile).filter((f) => f.games.includes(q.game) && (f.loaders.length ? f.loaders.some((l) => want.includes(l)) : want.includes('forge'))));
      },
      projects: (ids) => inPieces(ids, async (p) => (await post('/mods', { modIds: p.map(Number) })).map(cfProject)),
      filesById: (ids) => inPieces(ids, async (p) => (await post('/mods/files', { fileIds: p.map(Number) })).map(cfFile)),
      async byFingerprint(numbers) {
        const out = new Map();
        await inPieces(numbers, async (fingerprints) => { for (const m of ((await post('/fingerprints/432', { fingerprints })).exactMatches || [])) out.set(m.file.fileFingerprint, cfFile(m.file)); return []; });
        return out;
      },
    };
  }

  // ------------------------------------------------------------------ both
  const plain = (s) => str(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const address = (u) => str(u).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/(\.git)?\/*$/, '');
  S.same = function (a, b) {
    if (a.site === b.site) return a.id === b.id;
    if (plain(a.name) !== plain(b.name)) return false;
    return a.slug === b.slug || (!!a.author && plain(a.author) === plain(b.author)) || (!!a.source && address(a.source) === address(b.source));
  };
  /** How well a name fits the words looked for: the name itself, its beginning, a part of it, or not at all. */
  function fits(name, text) { const n = plain(name), t = plain(text); return !t ? 0 : n === t ? 3 : n.startsWith(t) ? 2 : n.includes(t) ? 1 : 0; }

  S.create = function (opts) {
    const mr = modrinth(opts.net), cf = curseforge(opts.net, opts.key), sites = { modrinth: mr, curseforge: cf };
    sites.search = async function (q) {
      const at = q.from || { modrinth: 0, curseforge: 0 }, who = ['modrinth'].concat(cf.on() && cf.knows(q) ? ['curseforge'] : []), notes = [];
      const got = await Promise.all(who.map((s) => (at[s] === null ? null : sites[s].search(q, at[s]).catch((e) => { notes.push({ site: s, text: e.message, error: e }); return null; }))));
      if (notes.length === who.length) throw notes[0].error;
      const items = [], next = {};
      let total = 0;
      who.forEach((s, i) => {
        const r = got[i];
        next[s] = r && at[s] + PAGE < r.total ? at[s] + PAGE : null;
        if (!r) return;
        total += r.total;
        for (const p of r.items) {
          const twin = items.find((x) => S.same(x, p));
          if (twin) { twin.also = p; twin.downloads += p.downloads; total--; } else items.push(p);
        }
      });
      items.sort((a, b) => fits(b.name, q.text) - fits(a.name, q.text) || b.downloads - a.downloads);
      return { total, items, notes: notes.map((n) => ({ site: n.site, text: n.text })), more: who.some((s) => next[s] !== null), next };
    };
    sites.elsewhere = async function (files) {
      const out = new Map(), without = files.filter((f) => !f.url && f.sha1), found = await mr.byHash(without.map((f) => f.sha1));
      for (const f of without) { const same = found.get(f.sha1); if (same && same.url) out.set(f, same.url); }
      return out;
    };
    return sites;
  };

  S.best = (files, loader) => S.newest(files.filter((f) => f.loaders.includes(loader))) || S.newest(files);
  S.newest = function (files) {
    for (const channel of ['release', 'beta', 'alpha']) { const l = files.filter((f) => f.channel === channel); if (l.length) return l.reduce((a, b) => (b.time > a.time ? b : a)); }
    return null;
  };

  /** MurmurHash2 (seed 1) over the bytes without blanks, tabs and line ends. */
  S.fingerprint = function (bytes) {
    const M = 0x5bd1e995, white = (b) => b === 9 || b === 10 || b === 13 || b === 32;
    let n = 0;
    for (let i = 0; i < bytes.length; i++) if (!white(bytes[i])) n++;
    let h = 1 ^ n, k = 0, have = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (white(b)) continue;
      k |= b << (8 * have);
      if (++have < 4) continue;
      k = Math.imul(k, M); k ^= k >>> 24; k = Math.imul(k, M);
      h = Math.imul(h, M) ^ k; k = 0; have = 0;
    }
    if (have) h = Math.imul(h ^ k, M);
    h ^= h >>> 13; h = Math.imul(h, M); h ^= h >>> 15;
    return h >>> 0;
  };

  root.Sites = S;
})(typeof self !== 'undefined' ? self : globalThis);
