/*!
 * BloodCraft versions: every version of Mojang's list, how Fabric writes it for comparing, and the
 * Java it needs. Licensed GPL-2.0-only.
 *
 *   Versions.URL                    Mojang's list of all versions
 *   Versions.parse(manifest)        -> [{ id, type: 'release' | 'snapshot' | 'beta' | 'alpha', time (ms), url }],
 *                                   newest first; throws when it is no such list
 *   Versions.normal(id, list)       -> the version as Fabric Loader writes it ('24w14a' is 1.20.5-alpha.24.14.a)
 *   Versions.javaByTime(entry)      -> the Java the game needs: 8, 16, 17, 21 or 25
 *   Versions.javaOf(details)        -> the same from the version's own file, 0 when it does not say
 */
(function (root) {
  'use strict';
  const V = {};
  V.URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
  const TYPES = { release: 'release', snapshot: 'snapshot', old_beta: 'beta', old_alpha: 'alpha' };

  V.parse = function (manifest) {
    const from = manifest && Array.isArray(manifest.versions) ? manifest.versions : [];
    const list = from.filter((v) => v && v.id && v.url).map((v) => ({
      id: String(v.id), type: TYPES[v.type] || 'snapshot', time: Date.parse(v.releaseTime) || 0, url: String(v.url),
    }));
    if (!list.length) throw new Error('This is not Mojang\'s version list');
    return list.sort((a, b) => b.time - a.time);
  };

  // The versions a new Java came with (from the versions' own files, 2026-12-23)
  const JAVA = [['2025-12-16T12:42:29Z', 25], ['2024-04-03T11:49:39Z', 21], ['2021-11-16T17:04:48Z', 17], ['2021-05-12T11:19:15Z', 16]]
    .map(([t, java]) => [Date.parse(t), java]);
  V.javaByTime = function (entry) {
    const hit = JAVA.find(([t]) => entry.time >= t);
    return hit ? hit[1] : 8;
  };
  V.javaOf = function (details) { return (details && details.javaVersion && Number(details.javaVersion.majorVersion)) || 0; };

  // 1.17's first snapshots came out before 1.16.5
  const LEADS_TO = { '20w45a': '1.17', '20w46a': '1.17', '20w48a': '1.17', '20w49a': '1.17', '20w51a': '1.17' };
  /** The release a weekly snapshot leads to: the first one after it. */
  function target(id, list) {
    if (LEADS_TO[id]) return LEADS_TO[id];
    const me = list.find((v) => v.id === id);
    if (!me) return null;
    let next = null;
    for (const v of list) if (v.type === 'release' && v.time > me.time) next = v; // newest first: the last hit is the nearest
    if (next) return next.id;
    const newest = list.find((v) => v.type === 'release');
    if (!newest) return null;
    const n = newest.id.split('.').map(Number);
    n[2] = (n[2] || 0) + 1;
    return n.join('.');
  }
  /** Whether a release is 1.16 or older, whose previews Fabric counts as release candidates. */
  function upTo116(release) { const n = release.split('.').map(Number); return n[0] === 1 && n[1] <= 16; }

  // April Fools versions: names of their own in Fabric Loader (McVersionLookup)
  const SPECIAL = {
    '3D Shareware v1.34': '1.14-alpha.19.13.shareware', '20w14infinite': '1.16-alpha.20.13.inf', '22w13oneblockatatime': '1.19-alpha.22.13.oneblockatatime',
    '23w13a_or_b': '1.20-alpha.23.13.ab', '24w14potato': '1.20.5-alpha.24.12.potato', '25w14craftmine': '1.21.6-alpha.25.14.craftmine',
  };

  V.normal = function (id, list) {
    let m;
    if (SPECIAL[id]) return SPECIAL[id];
    if (/^\d+(\.\d+)+$/.test(id)) return id;
    if ((m = /^(\d+(?:\.\d+)+)-snapshot-(\d+)$/.exec(id))) return m[1] + '-alpha.' + m[2];
    if ((m = /^(\d+(?:\.\d+)+)(?:-rc-?| Release Candidate )(\d+)$/i.exec(id))) return m[1] + '-rc.' + (m[1] === '1.16' ? 8 + Number(m[2]) : m[2]);
    if ((m = /^(\d+(?:\.\d+)+)(?:-pre-?| Pre-release )(\d+)$/i.exec(id))) return m[1] + (upTo116(m[1]) ? '-rc.' : '-beta.') + m[2];
    if ((m = /^(\d+)w0?(\d+)([a-z])$/.exec(id))) {
      const to = target(id, list);
      return to ? to + '-alpha.' + m[1] + '.' + m[2] + '.' + m[3] : id;
    }
    if ((m = /^b1\.(.+)$/.exec(id))) return '1.0.0-beta.' + m[1];
    if ((m = /^a[01]\.(.+)$/.exec(id))) return '1.0.0-alpha.' + m[1];
    return id;
  };

  root.Versions = V;
})(typeof self !== 'undefined' ? self : globalThis);
