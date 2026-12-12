// BloodTranslate: Wiktionary language packs from Universal Translator's data releases
// (one SQLite file per language or group of small languages, per Wiktionary edition).
// A pack is downloaded once (resumable), unpacked into 8 MB pieces and then read offline,
// page by page. From Universal Translator (lib/data/packs.dart). GPL-2.0-only.
import { Gunzip } from '../vendor/fflate.js';
import { io, readRange, fileSize, crc32 } from './io.js';
import { Db } from './sqldb.js';
import { Languages } from './langs.js';

export const CONFIG = {
  repo: 'GMWester/Universal-transator',
  dataTag: 'data',
  editions: ['en', 'de', 'fr', 'es', 'ru', 'zh', 'ja', 'ko', 'pl', 'pt', 'nl', 'it', 'tr', 'el', 'cs', 'th', 'ku', 'ms', 'vi', 'id'],
};
const CHUNK = 8 * 1024 * 1024;
const dataUrl = (ed, file) => `https://github.com/${CONFIG.repo}/releases/download/${CONFIG.dataTag}-${ed}/${file}`;
const pad = (n) => String(n).padStart(4, '0');
const chunkName = (id, n) => `packs/${id}/${pad(n)}.bin`;

export const Packs = {
  manifests: new Map(), // edition -> [pack]
  installed: {}, // packId -> { edition, langs: {code: name}, size, sha, chunks, chunkSize }
  active: new Map(), // packId -> { phase, received, total, error }
  failed: new Map(),
  open: new Map(), // packId -> Promise<Db>
  listeners: new Set(),

  emit() { for (const f of this.listeners) f(); },

  async init() {
    this.installed = (await io.get('installed', {})) || {};
    for (const ed of CONFIG.editions) {
      const m = await io.get(`manifest-${ed}`, null);
      if (m) this.parseManifest(ed, m);
    }
    this.registerLanguages();
    io.onProgress((p) => {
      for (const [id, st] of this.active) {
        if (st.file === p.name) { st.received = p.received; st.total = p.total || st.total; this.emitSoon(); }
      }
    });
  },

  emitSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.emit(); }, 160);
  },

  parseManifest(ed, j) {
    this.manifests.set(ed, (j.packs || []).map((p) => ({
      edition: ed, file: p.file, id: p.file.replace('.sqlite.gz', ''), size: p.size || 0, unpacked: p.unpacked || 0, sha256: p.sha256 || '',
      langs: Object.fromEntries(Object.entries(p.langs || {}).map(([k, v]) => [k, v.n || k])),
      entries: Object.fromEntries(Object.entries(p.langs || {}).map(([k, v]) => [k, v.e || 0])),
    })));
  },

  registerLanguages() {
    const names = {};
    for (const v of Object.values(this.installed)) Object.assign(names, v.langs);
    for (const p of this.manifests.get('en') || []) Object.assign(names, p.langs);
    Languages.addFromPacks(names);
  },

  /** Fetches the pack list of an edition from the data release. */
  async refresh(ed) {
    const j = await io.fetchJson(dataUrl(ed, `manifest-${ed}.json`));
    await io.set(`manifest-${ed}`, j);
    this.parseManifest(ed, j);
    this.registerLanguages();
    this.emit();
  },

  isInstalled(id) { return !!this.installed[id]; },
  installedLanguages(ed = 'en') {
    const out = new Set();
    for (const v of Object.values(this.installed)) if (v.edition === ed) for (const k of Object.keys(v.langs)) out.add(k);
    return out;
  },
  packFor(ed, lang) { return (this.manifests.get(ed) || []).find((p) => lang in p.langs) || null; },
  isOutdated(p) {
    const inst = this.installed[p.id];
    if (!inst) return false;
    return inst.sha ? inst.sha !== p.sha256 : inst.size !== p.unpacked;
  },
  outdated(ed) { const out = []; for (const [e, list] of this.manifests) if (!ed || e === ed) for (const p of list) if (this.isOutdated(p)) out.push(p); return out; },
  get installedBytes() { return Object.values(this.installed).reduce((n, v) => n + (v.size || 0), 0); },

  async saveInstalled() { await io.set('installed', this.installed); },

  /** Downloads and unpacks one pack, up to 3 tries. Never throws. */
  async install(p) {
    if (this.active.has(p.id)) return false;
    const gz = `dl/${p.file}`;
    const st = { phase: 'download', file: gz, received: 0, total: p.size, cancelled: false };
    this.active.set(p.id, st);
    this.failed.delete(p.id);
    this.emit();
    let lastError = null;
    for (let attempt = 1; attempt <= 3 && !st.cancelled; attempt++) {
      try {
        st.phase = 'download';
        const r = await io.download(gz, dataUrl(p.edition, p.file), { resume: true });
        if (st.cancelled) break;
        if (!r || (r.status !== 200 && r.status !== 206)) throw new Error(`HTTP ${r ? r.status : '?'}`);
        st.phase = 'unpack';
        st.received = 0;
        st.total = p.unpacked || 0;
        this.emit();
        await this.close(p.id);
        await io.remove(`packs/${p.id}`).catch(() => {});
        const info = await unpack(gz, p.id, p.unpacked, (n) => { st.received = n; this.emitSoon(); }, () => st.cancelled);
        await io.remove(gz).catch(() => {});
        this.installed[p.id] = { edition: p.edition, langs: p.langs, size: info.size, sha: p.sha256, chunks: info.chunks, chunkSize: CHUNK };
        await this.saveInstalled();
        this.active.delete(p.id);
        this.registerLanguages();
        this.emit();
        return true;
      } catch (e) {
        lastError = e;
        if (st.cancelled) break;
        if (attempt < 3) await new Promise((res) => setTimeout(res, attempt * 3000));
      }
    }
    this.active.delete(p.id);
    if (st.cancelled) await io.remove(gz).catch(() => {});
    if (!st.cancelled && lastError) this.failed.set(p.id, friendly(lastError));
    this.emit();
    return false;
  },

  /** Several packs, three at a time; one failing never stops the others. */
  async installAll(list) {
    const queue = list.filter((p) => !this.isInstalled(p.id) || this.isOutdated(p));
    this.bulk = { total: queue.length, done: 0, failed: 0, running: true };
    this.emit();
    const worker = async () => {
      while (this.bulk.running && queue.length) {
        const p = queue.shift();
        if (await this.install(p)) this.bulk.done++; else if (this.failed.has(p.id)) this.bulk.failed++;
        this.emit();
      }
    };
    try { await Promise.all([worker(), worker(), worker()]); } finally { this.bulk.running = false; this.emit(); }
  },

  cancel(id) {
    const st = this.active.get(id);
    if (!st) return;
    st.cancelled = true;
    io.cancelDownload(st.file).catch(() => {});
  },
  cancelAll() { if (this.bulk) this.bulk.running = false; for (const id of [...this.active.keys()]) this.cancel(id); },

  async remove(id) {
    await this.close(id);
    await io.remove(`packs/${id}`).catch(() => {});
    delete this.installed[id];
    await this.saveInstalled();
    this.emit();
  },

  async close(id) {
    const d = this.open.get(id);
    this.open.delete(id);
    if (d) await (await d.catch(() => null))?.close().catch(() => {});
  },

  /** The open database of the installed pack holding a language in an edition. */
  dbFor(lang, ed = 'en') {
    for (const [id, v] of Object.entries(this.installed)) {
      if (v.edition === ed && lang in v.langs) return this.db(id);
    }
    return null;
  },
  db(id) {
    if (!this.open.has(id)) {
      const v = this.installed[id];
      const file = { size: v.size, chunkSize: v.chunkSize || CHUNK, read: (c, a, b) => readRange(chunkName(id, c), a, b) };
      const p = Db.open(`pack-${id}`, file);
      p.catch(() => this.open.delete(id));
      this.open.set(id, p);
    }
    return this.open.get(id);
  },
};

function friendly(e) {
  const s = String(e && e.message || e);
  if (/no space|ENOSPC|not enough space|errno = (112|28)/i.test(s)) return 'Not enough free disk space';
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

/**
 * Unpacks a downloaded .gz into numbered 8 MB pieces, checking the size and CRC-32 in the
 * gzip trailer. Returns { size, chunks }.
 */
async function unpack(gzName, id, expected, onProgress, cancelled) {
  const total = await fileSize(gzName);
  const trailer = new DataView(await readRange(gzName, total - 8, total));
  const wantCrc = trailer.getUint32(0, true), wantSize = trailer.getUint32(4, true);
  let crc = 0, size = 0, chunks = 0, buf = new Uint8Array(CHUNK), fill = 0;
  const pending = [];
  const g = new Gunzip();
  g.ondata = (d) => { pending.push(d); };
  const drain = async (final) => {
    while (pending.length) {
      let d = pending.shift();
      crc = crc32(crc, d);
      size += d.length;
      while (d.length) {
        const n = Math.min(d.length, CHUNK - fill);
        buf.set(d.subarray(0, n), fill);
        fill += n;
        d = d.subarray(n);
        if (fill === CHUNK) { await io.write(chunkName(id, chunks++), buf); buf = new Uint8Array(CHUNK); fill = 0; }
      }
      onProgress(size);
    }
    if (final && fill) { await io.write(chunkName(id, chunks++), buf.subarray(0, fill)); fill = 0; }
  };
  const STEP = 4 * 1024 * 1024;
  for (let pos = 0; pos < total; pos += STEP) {
    if (cancelled()) throw new Error('cancelled');
    const end = Math.min(total, pos + STEP);
    g.push(new Uint8Array(await readRange(gzName, pos, end)), end === total);
    await drain(end === total);
  }
  if ((size >>> 0) !== wantSize || crc !== wantCrc) throw new Error('The download is damaged (checksum)');
  if (expected && size !== expected) throw new Error('The download is damaged (size)');
  return { size, chunks };
}
