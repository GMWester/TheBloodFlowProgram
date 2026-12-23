/*!
 * BloodCraft saving: the files of the list, one by one into a folder, or as a zip or a modpack.
 * Uses js/zip.js, js/packs.js. Licensed GPL-2.0-only.
 *
 *   Save.each(list, put(name, blob), { onProgress(done, total), stop() }) ->
 *       { saved: [names], failed: [{ name, why }], without: [mods that have no file], stopped }
 *       a file that cannot be had is skipped and named; when put fails, nothing more is tried
 *   Save.zip(list, opts) -> the same with { blob }
 *   Save.mrpack(list, { name, setup, onProgress, stop }) -> the same with { blob }; only what Modrinth does not serve is fetched
 */
(function (root) {
  'use strict';
  const S = {}, AT_ONCE = 4;

  async function each(list, put, { onProgress = () => {}, stop = () => false, only = () => true } = {}) {
    const names = list.names(), all = list.entries(), todo = all.filter((e) => e.file && e.state !== 'none' && only(e)), out = { failed: [], without: all.filter((e) => !e.file || e.state === 'none').map((e) => e.name), stopped: false }, saved = new Set();
    let next = 0, done = 0, broken = null;
    async function worker() {
      while (next < todo.length && !broken) {
        if (stop()) { out.stopped = true; return; }
        const e = todo[next++];
        let blob = null;
        try { blob = await list.fetch(e.key); } catch (x) { out.failed.push({ name: e.name, why: x.message }); }
        if (blob) try { await put(names.get(e.key), blob, e); saved.add(e); } catch (x) { broken = broken || x; return; }
        onProgress(++done, todo.length);
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
    if (broken) throw broken;
    return Object.assign(out, { saved: todo.filter((e) => saved.has(e)).map((e) => names.get(e.key)) });
  }
  S.each = each;

  S.zip = async function (list, opts) {
    const files = new Map(), r = await each(list, async (name, blob) => { files.set(name, blob); }, opts);
    return Object.assign(r, { blob: await root.Zip.make(r.saved.map((name) => ({ path: name, data: files.get(name) }))) });
  };

  S.mrpack = async function (list, opts) {
    const names = list.names(), data = new Map(), served = (e) => root.Packs.served(e.file);
    const r = await each(list, async (name, blob, e) => { data.set(e.key, blob); }, Object.assign({}, opts, { only: (e) => !served(e) }));
    const side = (e) => (e.project && e.project.side) || (e.about && e.about.mods[0] && e.about.mods[0].side) || 'both';
    const entries = list.entries().filter((e) => e.file && e.state !== 'none' && (served(e) || data.has(e.key)))
      .map((e) => ({ name: names.get(e.key), url: e.file.url, sha1: e.file.sha1, sha512: e.file.sha512, size: e.file.size, side: side(e), data: data.get(e.key) }));
    const { game, loader, build } = opts.setup;
    return Object.assign(r, { saved: entries.map((e) => e.name), blob: await root.Packs.make({ name: opts.name, game, loader, build, entries }) });
  };

  root.Save = S;
})(typeof self !== 'undefined' ? self : globalThis);
