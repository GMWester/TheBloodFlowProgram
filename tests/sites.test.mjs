import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, data } from './harness.mjs';
const { Sites, Net } = load('js/net.js', 'js/sites.js');
const FABRIC = { game: '1.21.1', loader: 'fabric' };
/** The two sites: asked[] gets what they were asked, `down` are hosts that do not answer. */
function world({ key = 'KEY', down = [], mr = {}, cf = {} } = {}) {
  const asked = [];
  const net = { json: async (url, o = {}) => {
    const u = new URL(url), q = Object.fromEntries(u.searchParams); asked.push({ host: u.host, path: u.pathname, q, method: o.method || 'GET', body: o.body && JSON.parse(o.body), headers: o.headers || {} });
    if (down.includes(u.host)) throw new Net.Error(`No connection to ${u.host}`, url, { offline: true });
    const from = u.host === 'api.modrinth.com' ? { '/v2/search': 'modrinth-search.json', '/v2/projects': 'modrinth-projects.json', '/v2/version_files': 'modrinth-hashes.json', '/v2/versions': 'modrinth-versions.json' } : { '/v1/mods/search': 'curseforge-search.json' };
    const own = (u.host === 'api.modrinth.com' ? mr : cf)[u.pathname];
    if (own) return typeof own === 'function' ? own(q, asked[asked.length - 1]) : own;
    if (/^\/v2\/project\/[^/]+\/version$/.test(u.pathname)) return data('modrinth-versions.json');
    if (/^\/v1\/mods\/\d+\/files$/.test(u.pathname)) return data('curseforge-files.json');
    return data(from[u.pathname] || assert.fail(`asked for ${url}`));
  } };
  return { asked, sites: Sites.create({ net, key: () => key }) };
}

test('Modrinth is searched for the setup, most used first', async () => {
  const { sites, asked } = world({ key: '' }), r = await sites.search({ ...FABRIC, filter: 'performance' });
  assert.equal(asked.length, 1, 'CurseForge is not asked without a key');
  assert.deepEqual([asked[0].host, asked[0].path, asked[0].q.index, asked[0].q.offset], ['api.modrinth.com', '/v2/search', 'downloads', '0']);
  assert.deepEqual(JSON.parse(asked[0].q.facets), [['project_type:mod'], ['versions:1.21.1'], ['categories:fabric'], ['categories:optimization']]);
  const real = data('modrinth-search.json');
  assert.equal(r.total, real.total_hits);
  assert.deepEqual(r.items[0], { site: 'modrinth', id: 'AANobbMI', slug: 'sodium', name: 'Sodium', author: 'jellysquid3', summary: real.hits[0].description, icon: real.hits[0].icon_url, downloads: real.hits[0].downloads, page: 'https://modrinth.com/mod/sodium', side: 'client', source: '' });
  assert.deepEqual(r.notes, []);
});

test('words are searched by how well they fit, and world mods have their own category', async () => {
  const { sites, asked } = world({ key: '' });
  await sites.search({ ...FABRIC, text: 'sodium extra', filter: 'world' });
  assert.deepEqual([asked[0].q.query, asked[0].q.index], ['sodium extra', 'relevance']);
  assert.deepEqual(JSON.parse(asked[0].q.facets)[3], ['categories:worldgen']);
});

test('a loader that also runs mods of another one finds those too', async () => {
  const facets = async (game, loader) => { const { sites, asked } = world(); await sites.search({ game, loader }); return [JSON.parse(asked.find((a) => a.host === 'api.modrinth.com').q.facets)[2], (asked.find((a) => a.host !== 'api.modrinth.com') || { q: {} }).q.modLoaderTypes]; };
  assert.deepEqual(await facets('1.20.1', 'quilt'), [['categories:quilt', 'categories:fabric'], '[5,4]']);
  assert.deepEqual(await facets('1.20.1', 'neoforge'), [['categories:neoforge', 'categories:forge'], '[6,1]']);
  assert.deepEqual(await facets('1.21.1', 'neoforge'), [['categories:neoforge'], '[6]']);
  assert.deepEqual(await facets('b1.7.3', 'babric'), [['categories:babric', 'categories:fabric'], '[4]']);
  assert.deepEqual(await facets('b1.7.3', 'modloader'), [['categories:modloader'], undefined], 'CurseForge knows no such loader and is not asked');
});

test('CurseForge is asked with the key, and only it gets the key', async () => {
  const { sites, asked } = world(), r = await sites.search({ ...FABRIC, text: 'x', filter: 'performance' });
  const cf = asked.find((a) => a.host === 'api.curseforge.com'), mr = asked.find((a) => a.host === 'api.modrinth.com');
  assert.equal(cf.headers['x-api-key'], 'KEY');
  assert.ok(!JSON.stringify(mr).includes('KEY') && !JSON.stringify(cf.q).includes('KEY'));
  assert.deepEqual([cf.path, cf.q.gameId, cf.q.classId, cf.q.gameVersion, cf.q.modLoaderTypes, cf.q.categoryIds, cf.q.searchFilter, cf.q.sortOrder], ['/v1/mods/search', '432', '6', '1.21.1', '[4]', '[6814]', 'x', 'desc']);
  assert.deepEqual(r.items.find((p) => p.name === 'Only Here'), { site: 'curseforge', id: '400000', slug: 'only-here', name: 'Only Here', author: '', summary: 'x', icon: '', downloads: 500, page: 'https://www.curseforge.com/minecraft/mc-mods/only-here', side: '', source: '' });
});

test('a mod on both sites is one entry, with the downloads of both', async () => {
  const r = await world().sites.search(FABRIC), s = r.items.filter((p) => p.name === 'Sodium');
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].site, s[0].also.site, s[0].also.id, s[0].downloads], ['modrinth', 'curseforge', '394468', data('modrinth-search.json').hits[0].downloads + 90000000]);
  assert.equal(r.items[0].name, 'Sodium');
  for (let i = 1; i < r.items.length; i++) assert.ok(r.items[i - 1].downloads >= r.items[i].downloads);
});

test('the same name by somebody else stays a mod of its own', async () => {
  const other = data('curseforge-search.json'); Object.assign(other.data[0], { authors: [{ name: 'someone' }], slug: 'sodium-2', links: { websiteUrl: 'https://x', sourceUrl: 'https://github.com/someone/else' } });
  const r = await world({ cf: { '/v1/mods/search': other } }).sites.search(FABRIC);
  assert.equal(r.items.filter((p) => p.name === 'Sodium').length, 2);
});

test('when two entries are one mod', () => {
  const p = (site, id, name, more) => ({ site, id, name, slug: id, author: '', source: '', ...more });
  const yes = [[p('modrinth', 'a', 'Entity Culling'), p('curseforge', '9', 'EntityCulling', { slug: 'a' })], [p('modrinth', 'a', 'X', { author: 'Tr7zw' }), p('curseforge', '9', 'x', { author: 'tr7zw' })], [p('modrinth', 'a', 'X', { source: 'https://github.com/A/x.git' }), p('curseforge', '9', 'X', { source: 'http://www.github.com/a/X/' })], [p('modrinth', 'a', 'Old Name'), p('modrinth', 'a', 'New Name')]];
  const no = [[p('modrinth', 'a', 'X'), p('curseforge', '9', 'X')], [p('modrinth', 'a', 'X', { author: 'me' }), p('curseforge', '9', 'Y', { author: 'me', slug: 'a' })], [p('modrinth', 'a', 'X', { author: 'me' }), p('modrinth', 'b', 'X', { author: 'me' })]];
  for (const [a, b] of yes) assert.equal(Sites.same(a, b), true, `${a.name} and ${b.name}`);
  for (const [a, b] of no) assert.equal(Sites.same(a, b), false, `${a.name} and ${b.name}`);
});

test('with words, the mod of that name comes before a more popular one that only mentions them', async () => {
  const hit = (title, downloads) => ({ ...data('modrinth-search.json').hits[0], project_id: title, slug: title, title, downloads });
  const { sites } = world({ key: '', mr: { '/v2/search': { hits: [hit('Big Pack', 9e9), hit('Lithium Extra', 100), hit('Lithium', 5)], total_hits: 3 } } });
  assert.deepEqual((await sites.search({ ...FABRIC, text: 'lithium' })).items.map((p) => p.name), ['Lithium', 'Lithium Extra', 'Big Pack']);
});

test('further pages go on where each site stopped', async () => {
  const { sites, asked } = world(), r = await sites.search(FABRIC);
  assert.equal(r.more, true);
  await sites.search({ ...FABRIC, from: r.next });
  assert.deepEqual([asked[2].q.offset || asked[3].q.offset, asked[2].q.index === undefined ? asked[2].q : asked.find((a, i) => i > 1 && a.host !== 'api.modrinth.com').q.index], ['20', '20']);
});

test('one site down: the other still answers, and it is said; both down: an error', async () => {
  const a = await world({ down: ['api.curseforge.com'] }).sites.search(FABRIC);
  assert.ok(a.items.length > 0);
  assert.deepEqual(a.notes.map((n) => [n.site, /No connection/.test(n.text)]), [['curseforge', true]]);
  await assert.rejects(world({ down: ['api.curseforge.com', 'api.modrinth.com'] }).sites.search(FABRIC), (e) => e.offline === true);
});

test('files of a Modrinth project for a setup, and the one to take', async () => {
  const { sites, asked } = world(), files = await sites.modrinth.files('YL57xq9U', FABRIC), real = data('modrinth-versions.json');
  assert.deepEqual([asked[0].path, asked[0].q.loaders, asked[0].q.game_versions], ['/v2/project/YL57xq9U/version', '["fabric"]', '["1.21.1"]']);
  const f = files[0], v = real[0], pf = v.files.find((x) => x.primary) || v.files[0];
  assert.deepEqual({ ...f, needs: 0 }, { site: 'modrinth', project: 'YL57xq9U', id: v.id, name: pf.filename, version: v.version_number, channel: 'release', time: Date.parse(v.date_published), url: pf.url, size: pf.size, sha1: pf.hashes.sha1, sha512: pf.hashes.sha512, needs: 0, games: v.game_versions, loaders: v.loaders, page: `https://modrinth.com/project/YL57xq9U/version/${v.id}` });
  assert.deepEqual(f.needs, v.dependencies.map((d) => ({ project: d.project_id || null, file: d.version_id || null, kind: d.dependency_type === 'embedded' ? 'inside' : d.dependency_type })));
  assert.equal(Sites.newest(files).id, real.filter((x) => x.version_type === 'release').sort((a, b) => Date.parse(b.date_published) - Date.parse(a.date_published))[0].id);
});

test('the file to take: newest release, else newest beta, else newest alpha', () => {
  const f = (channel, time) => ({ channel, time, id: channel + time });
  assert.equal(Sites.newest([f('alpha', 9), f('beta', 8), f('release', 1), f('release', 3), f('release', 2)]).id, 'release3');
  assert.equal(Sites.newest([f('alpha', 9), f('beta', 5), f('beta', 8)]).id, 'beta8');
  assert.equal(Sites.newest([f('alpha', 1), f('alpha', 9)]).id, 'alpha9');
  assert.equal(Sites.newest([]), null);
});

test('files of a CurseForge project: only for this setup, and only those there are', async () => {
  const { sites, asked } = world(), files = await sites.curseforge.files('394468', FABRIC);
  assert.deepEqual([asked[0].path, asked[0].q.gameVersion], ['/v1/mods/394468/files', '1.21.1']);
  assert.deepEqual(files.map((f) => [f.id, f.channel, f.url && f.url.slice(0, 26), f.sha1, f.loaders]), [['5000002', 'beta', null, 'b'.repeat(40), ['fabric']], ['5000001', 'release', 'https://edge.forgecdn.net/', 'a'.repeat(40), ['fabric', 'quilt']]]);
  const f = files[1];
  assert.deepEqual(f.needs, [{ project: '306612', file: null, kind: 'required' }, { project: '11', file: null, kind: 'optional' }, { project: '12', file: null, kind: 'incompatible' }, { project: '13', file: null, kind: 'inside' }, { project: '14', file: null, kind: 'optional' }, { project: '15', file: null, kind: 'inside' }]);
  assert.deepEqual([f.name, f.size, f.time], ['sodium-fabric-0.6.0+mc1.21.1.jar', 1200000, Date.parse('2024-10-20T10:00:00Z')]);
});

test('files for another version of the game are left out, whatever the site sends', async () => {
  const other = { data: [{ ...data('curseforge-files.json').data[0], gameVersions: ['1.20.1', 'Fabric'] }] };
  assert.deepEqual(await world({ cf: { '/v1/mods/1/files': other } }).sites.curseforge.files('1', FABRIC), []);
});

test('old files on CurseForge name no loader: they are Forge\'s', async () => {
  const old = { data: [{ ...data('curseforge-files.json').data[0], gameVersions: ['1.12.2'] }] }, ask = (loader) => world({ cf: { '/v1/mods/1/files': old } }).sites.curseforge.files('1', { game: '1.12.2', loader });
  assert.deepEqual([(await ask('forge')).length, (await ask('legacy-fabric')).length, (await ask('liteloader')).length], [1, 0, 0]);
});

test('projects and hashes are asked for in one go', async () => {
  const { sites, asked } = world(), real = data('modrinth-hashes.json'), sha1 = Object.keys(real)[0];
  const p = await sites.modrinth.projects(['sodium', 'P7dR8mSH']);
  assert.deepEqual([asked[0].path, asked[0].q.ids, p.map((x) => x.name), p[0].side, p[0].source], ['/v2/projects', '["sodium","P7dR8mSH"]', ['Sodium', 'Fabric API'], 'client', 'https://github.com/CaffeineMC/sodium']);
  const m = await sites.modrinth.byHash([sha1.toUpperCase(), '0'.repeat(40)]);
  assert.deepEqual([asked[1].method, asked[1].path, asked[1].body], ['POST', '/v2/version_files', { hashes: [sha1, '0'.repeat(40)], algorithm: 'sha1' }]);
  assert.deepEqual([m.size, m.get(sha1).project, m.get(sha1).sha1], [1, 'YL57xq9U', sha1]);
  assert.deepEqual(await sites.modrinth.projects([]), []);
  assert.equal((await sites.modrinth.byHash([])).size, 0);
  assert.equal(asked.length, 2, 'nothing is asked for nothing');
});

test('long lists are asked for in pieces a server takes', async () => {
  const { sites, asked } = world({ mr: { '/v2/projects': [], '/v2/version_files': {} } });
  await sites.modrinth.projects(Array.from({ length: 250 }, (_, i) => 'p' + i));
  assert.deepEqual(asked.map((a) => JSON.parse(a.q.ids).length), [100, 100, 50]);
});

test('what CurseForge gives no address for is taken from Modrinth when the very same file is there', async () => {
  const real = data('modrinth-hashes.json'), sha1 = Object.keys(real)[0], { sites } = world();
  const a = { site: 'curseforge', url: null, sha1 }, b = { site: 'curseforge', url: null, sha1: 'f'.repeat(40) }, c = { site: 'curseforge', url: 'https://x', sha1 };
  const m = await sites.elsewhere([a, b, c]);
  assert.deepEqual([m.size, m.get(a)], [1, real[sha1].files.find((f) => f.hashes.sha1 === sha1).url]);
});

test('CurseForge by fingerprint, by file number and by project number', async () => {
  const file = data('curseforge-files.json').data[0], mod = data('curseforge-search.json').data[0];
  const { sites, asked } = world({ cf: { '/v1/fingerprints/432': { data: { exactMatches: [{ id: 394468, file }] } }, '/v1/mods/files': { data: [file] }, '/v1/mods': { data: [mod] } } });
  const m = await sites.curseforge.byFingerprint([1234567890, 5]);
  assert.deepEqual([asked[0].method, asked[0].body, m.get(1234567890).id, m.size], ['POST', { fingerprints: [1234567890, 5] }, '5000001', 1]);
  assert.deepEqual((await sites.curseforge.filesById(['5000001'])).map((f) => f.project), ['394468']);
  assert.deepEqual([asked[1].body, (await sites.curseforge.projects(['394468']))[0].name, asked[2].body], [{ fileIds: [5000001] }, 'Sodium', { modIds: [394468] }]);
  assert.equal(sites.curseforge.on(), true);
  assert.equal(world({ key: '' }).sites.curseforge.on(), false);
});

test('the fingerprint is the one CurseForge computes', () => {
  // MurmurHash2 as published, over the bytes without blanks, tabs and line ends, seed 1; here in BigInt, apart from the module's
  const reference = (all) => {
    const b = [...all].filter((x) => ![9, 10, 13, 32].includes(x)), M = 0x5bd1e995n, F = 0xffffffffn; let h = (1n ^ BigInt(b.length)) & F, i = 0;
    for (; b.length - i >= 4; i += 4) { let k = BigInt(b[i]) | (BigInt(b[i + 1]) << 8n) | (BigInt(b[i + 2]) << 16n) | (BigInt(b[i + 3]) << 24n); k = (k * M) & F; k ^= k >> 24n; k = (k * M) & F; h = (h * M) & F; h ^= k; }
    const left = b.length - i; if (left >= 3) h ^= BigInt(b[i + 2]) << 16n; if (left >= 2) h ^= BigInt(b[i + 1]) << 8n; if (left >= 1) { h ^= BigInt(b[i]); h = (h * M) & F; }
    h ^= h >> 13n; h = (h * M) & F; h ^= h >> 15n; return Number(h);
  };
  for (const n of [0, 1, 2, 3, 4, 5, 7, 8, 100, 1001]) { const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) % 256); assert.equal(Sites.fingerprint(b), reference(b), `${n} bytes`); }
  const t = new TextEncoder(); assert.equal(Sites.fingerprint(t.encode('Hello World\n')), Sites.fingerprint(t.encode('HelloWorld')));
});

test('which of many projects may have a file for the setup: one question', async () => {
  const { sites, asked } = world({ key: '' }), ids = Array.from({ length: 45 }, (_, i) => 'id' + i), r = await sites.modrinth.having(ids, { game: '1.21.1', loader: 'quilt' });
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].path, asked[0].q.index, asked[0].q.limit], ['/v2/search', 'downloads', '100']);
  assert.deepEqual(JSON.parse(asked[0].q.facets), [['project_type:mod'], ['versions:1.21.1'], ['categories:quilt', 'categories:fabric'], ids.map((i) => 'project_id:' + i)]);
  assert.deepEqual(r.map((p) => p.id), data('modrinth-search.json').hits.map((h) => h.project_id));
  assert.deepEqual(await sites.modrinth.having([], FABRIC), []);
  assert.equal(asked.length, 1, 'nothing to ask');
});

test('the best file: for the very loader before one it runs as well, a release before a beta', () => {
  const f = (id, loaders, time, channel = 'release') => ({ id, loaders, time, channel });
  assert.equal(Sites.best([f('q', ['quilt'], 1), f('f', ['fabric'], 9)], 'quilt').id, 'q');
  assert.equal(Sites.best([f('f', ['fabric'], 9), f('g', ['fabric'], 10, 'beta')], 'quilt').id, 'f');
  assert.equal(Sites.best([], 'quilt'), null);
});
