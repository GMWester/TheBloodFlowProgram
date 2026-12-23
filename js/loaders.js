/*!
 * BloodCraft mod loaders: which ones exist for a version of the game, and their builds, from the
 * loaders' own lists. Licensed GPL-2.0-only.
 *
 *   Loaders.ALL                          [{ id, name, note }]; the ids are Modrinth's names
 *   Loaders.load(net, store, { now })    -> Promise<lists>; every list is kept for use without a network.
 *                                        lists.missing: loaders whose list could not be had at all
 *   Loaders.forVersion(entry, lists)     -> [{ id, name, builds: [{ version, stable, recommended }] }], newest build first;
 *                                        loaders for old versions come without builds
 *   Loaders.best(loader)                 -> the build to take, or null
 *   Loaders.runs(setup, mod, game)       whether a setup with one loader runs mods made for another
 */
(function (root) {
  'use strict';
  const L = {}, HOURS = 3600e3;
  L.ALL = [
    { id: 'fabric', name: 'Fabric' }, { id: 'neoforge', name: 'NeoForge' }, { id: 'forge', name: 'Forge' }, { id: 'quilt', name: 'Quilt' },
    { id: 'liteloader', name: 'LiteLoader', note: 'for small client mods, often together with Forge' },
    { id: 'legacy-fabric', name: 'Legacy Fabric', note: 'Fabric for 1.3 to 1.13.2' }, { id: 'babric', name: 'Babric', note: 'Fabric for Beta 1.7.3' },
    { id: 'ornithe', name: 'Ornithe', note: 'Fabric and Quilt for old versions' }, { id: 'rift', name: 'Rift', note: 'for 1.13' },
    { id: 'modloader', name: "Risugami's ModLoader", note: 'the first one' }, { id: 'nilloader', name: 'NilLoader', note: 'for very old versions' },
  ];

  // From when to when (release times of the first and the last version). Checked against the files Modrinth has
  // for each of them on 2026-12-23, and LiteLoader against Prism Launcher's list of its releases.
  const span = (from, to) => ({ from: Date.parse(from), to: Date.parse(to) });
  const OLD = {
    'legacy-fabric': span('2012-07-31T22:00:00Z', '2018-10-22T11:41:07Z'),   // 1.3.1 to 1.13.2
    babric: span('2011-07-07T22:00:00Z', '2011-07-07T22:00:00Z'),            // b1.7.3
    ornithe: span('2010-07-22T22:00:00Z', '2018-10-22T11:41:07Z'),           // a1.0.11 to 1.13.2, then Fabric itself
    rift: span('2018-07-18T15:11:46Z', '2018-10-22T11:41:07Z'),              // 1.13 to 1.13.2
    modloader: span('2010-06-15T22:00:00Z', '2013-09-19T15:52:37Z'),         // Infdev 2010-06-18 to 1.6.4
    nilloader: span('2011-07-07T22:00:00Z', '2014-05-14T17:29:23Z'),         // b1.7.3 to 1.7.10
  };
  const LITELOADER = ['1.6.2', '1.6.4', '1.7.2', '1.7.10', '1.8', '1.8.9', '1.9', '1.9.4', '1.10', '1.10.2', '1.11', '1.11.2', '1.12', '1.12.1', '1.12.2'];
  const FABRIC_FROM = Date.parse('2018-10-24T15:02:30Z'); // 18w43b, the first version Fabric was made for

  const versions = (xml) => { const out = [], re = /<version>([^<]+)<\/version>/g; let m; while ((m = re.exec(xml))) out.push(m[1].trim()); if (!out.length) throw new Error('This is no list of versions'); return out; };
  /** Builds by number: 47.4.32 is newer than 47.4.4, 26.4.1.5 than 26.4.1.5-beta. */
  function newer(a, b) {
    const p = a.split(/[-+]/)[0].split('.').map(Number), q = b.split(/[-+]/)[0].split('.').map(Number);
    for (let i = 0; i < Math.max(p.length, q.length); i++) { const c = (q[i] || 0) - (p[i] || 0); if (c) return c; }
    const pa = /-/.test(a), pb = /-/.test(b);
    if (pa !== pb) return pa ? 1 : -1;
    const n = (s) => Number((/[-+]\D*(\d+)/.exec(s) || [0, 0])[1]);
    return n(b) - n(a);
  }
  const byGame = (pairs) => { const out = {}; for (const [game, build] of pairs) (out[game] = out[game] || []).push(build); for (const g in out) out[g].sort(newer); return out; };

  // '1.20.1-47.4.32', '1.7.10-10.13.4.1614-1.7.10', '1.7.10_pre4-10.12.2.1149-prerelease'
  const forgeGame = (v) => { const p = v.split('-'); return p.length > 1 && [p[0].replace('_', '-'), p[1]]; };
  // '21.1.268' is for 1.21.1, '26.4.1.5-beta' for 26.4.1, '26.1.0.0-alpha.1+snapshot-1' for 26.1-snapshot-1, '0.25w14craftmine.5-beta'
  function neoGame(v) {
    let m;
    if ((m = /^0\.(\d+w\d+[a-z_]+)\./.exec(v))) return [m[1], v];
    if ((m = /^(\d+)\.(\d+)\.(\d+)\.\d+(?:-[^+]*)?(?:\+(.+))?$/.exec(v))) return [m[1] + '.' + m[2] + (m[3] === '0' ? '' : '.' + m[3]) + (m[4] ? '-' + m[4] : ''), v];
    if ((m = /^(\d+)\.(\d+)\.\d+(?:-.*)?$/.exec(v))) return ['1.' + m[1] + (m[2] === '0' ? '' : '.' + m[2]), v];
    return null;
  }

  const FABRIC = 'https://maven.fabricmc.net/net/fabricmc/fabric-loader/maven-metadata.xml';
  const QUILT = 'https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-loader/maven-metadata.xml';
  const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml';
  const PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
  const NEO = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
  const NEO_OLD = 'https://maven.neoforged.net/releases/net/neoforged/forge/maven-metadata.xml'; // 1.20.1 only
  const SOURCES = {
    fabric: async (net) => versions(await net.text(FABRIC)).sort(newer),
    quilt: async (net) => versions(await net.text(QUILT)).sort(newer),
    forge: async (net) => byGame(versions(await net.text(FORGE)).map(forgeGame).filter(Boolean)),
    neoforge: async (net) => {
      const [now, old] = await Promise.all([net.text(NEO), net.text(NEO_OLD)]);
      return Object.assign(byGame(versions(now).map(neoGame).filter(Boolean)), byGame(versions(old).map(forgeGame).filter(Boolean)));
    },
    promos: async (net) => (await net.json(PROMOS)).promos,
  };

  L.load = async function (net, store, opts) {
    const lists = { missing: [], at: 0 };
    await Promise.all(Object.keys(SOURCES).map(async (id) => {
      try {
        const got = await root.Net.kept(store, 'loader-' + id, () => SOURCES[id](net), 6 * HOURS, opts);
        lists[id] = got.value;
        if (!lists.at || got.at < lists.at) lists.at = got.at;
      } catch (e) { /* named below; without the recommendations the newest build is taken */ }
    }));
    lists.missing = L.ALL.map((l) => l.id).filter((id) => SOURCES[id] && !lists[id]);
    return lists;
  };

  const stable = (v) => !/-|alpha|beta/i.test(v);
  L.forVersion = function (entry, lists) {
    const recommended = lists.promos && lists.promos[entry.id + '-recommended'];
    const list = (vs) => vs.map((version) => ({ version, stable: stable(version), recommended: false }));
    const out = [];
    for (const l of L.ALL) {
      let builds = null;
      if (l.id === 'fabric' || l.id === 'quilt') { if (lists[l.id] && entry.time >= FABRIC_FROM) builds = list(lists[l.id]); }
      else if (l.id === 'forge' || l.id === 'neoforge') { const b = lists[l.id] && lists[l.id][entry.id]; if (b) builds = list(b); }
      else if (l.id === 'liteloader') { if (LITELOADER.includes(entry.id)) builds = []; }
      else if (entry.time >= OLD[l.id].from && entry.time <= OLD[l.id].to) builds = [];
      if (!builds) continue;
      if (l.id === 'forge' && recommended) for (const b of builds) b.recommended = b.version === recommended;
      out.push({ id: l.id, name: l.name, note: l.note || '', builds });
    }
    return out;
  };

  L.best = function (loader) {
    const b = (loader && loader.builds) || [], hit = b.find((x) => x.recommended) || b.find((x) => x.stable) || b[0];
    return hit ? hit.version : null;
  };

  // Legacy Fabric, Babric and Ornithe read Fabric's format; NeoForge and Forge were still one for 1.20.1
  const ALSO = { quilt: ['fabric'], 'legacy-fabric': ['fabric'], babric: ['fabric'], ornithe: ['fabric'] };
  L.runs = function (setup, mod, game) {
    if (setup === mod || (ALSO[setup] || []).includes(mod)) return true;
    return game === '1.20.1' && /^(neo)?forge$/.test(setup) && /^(neo)?forge$/.test(mod);
  };

  root.Loaders = L;
})(typeof self !== 'undefined' ? self : globalThis);
