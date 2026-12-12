// BloodTranslate: the neural translation models (NLLB-200, M2M-100) of Universal Translator:
// downloaded once from its "model-<id>" releases (Hugging Face as fallback), then run offline
// with ONNX Runtime Web. GPL-2.0-only.
import { io, readAll } from './io.js';
import { NmtModel } from './nmt.js';
import { Languages } from './langs.js';
import { CONFIG } from './packs.js';

const FILES = { encoder: 'encoder.onnx', decoder: 'decoder.onnx', decoderWithPast: 'decoder_with_past.onnx', tokenizer: 'tokenizer.json', config: 'config.json' };
const REQUIRED = ['encoder', 'decoder', 'tokenizer', 'config'];
const fileOf = (spec, role) => `models/${spec.id}/${FILES[role]}`;

export const Models = {
  specs: [],
  installed: {}, // id -> { roles: [..], bytes }
  active: null, // { id, role, received, total, done, roles, cancelled }
  loaded: null, // { id, model, past }
  loading: null,
  loadError: null,
  listeners: new Set(),
  emit() { for (const f of this.listeners) f(); },

  async init() {
    const cfg = await (await fetch(new URL('../data/app_config.json', import.meta.url))).json();
    this.specs = cfg.translationModels.map((m) => ({ ...m, mirrorUrl: m.githubMirror ? `https://github.com/${CONFIG.repo}/releases/download/model-${m.id}/` : '' }));
    this.installed = (await io.get('models', {})) || {};
    io.onProgress((p) => {
      const a = this.active;
      if (a && p.name === a.file) { a.received = p.received; a.total = p.total || a.total; this.emitSoon(); }
    });
  },
  emitSoon() { if (this.timer) return; this.timer = setTimeout(() => { this.timer = null; this.emit(); }, 200); },

  spec(id) { return this.specs.find((s) => s.id === id) || null; },
  isInstalled(spec) { const i = this.installed[spec.id]; return !!(i && REQUIRED.every((r) => i.roles.includes(r))); },
  installedSpecs() { return this.specs.filter((s) => this.isInstalled(s)); },

  /** Downloads every file of a model (once); the cached decoder is optional. */
  async download(spec) {
    if (this.active) return false;
    const roles = Object.keys(spec.files);
    const a = this.active = { id: spec.id, roles, done: 0, received: 0, total: 0, cancelled: false, error: null };
    this.emit();
    const got = [];
    try {
      for (const role of roles) {
        const urls = [];
        for (const rel of spec.files[role]) {
          if (spec.mirrorUrl) urls.push(spec.mirrorUrl + rel.split('/').pop());
          urls.push(spec.baseUrl + rel);
        }
        let ok = false, last = null;
        for (const url of urls) {
          if (a.cancelled) throw new Error('cancelled');
          a.role = role; a.file = fileOf(spec, role); a.received = 0; a.total = 0;
          this.emit();
          try {
            const r = await io.download(a.file, url, { resume: true });
            if (r && (r.status === 200 || r.status === 206)) { ok = true; break; }
            last = new Error(`HTTP ${r ? r.status : '?'}`);
          } catch (e) { last = e; }
        }
        if (a.cancelled) throw new Error('cancelled');
        if (!ok && role !== 'decoderWithPast') throw last || new Error(`download failed: ${role}`);
        if (ok) got.push(role);
        a.done++;
      }
      this.installed[spec.id] = { roles: got, date: Date.now() };
      await io.set('models', this.installed);
      return true;
    } catch (e) {
      a.error = a.cancelled ? null : String(e.message || e);
      return false;
    } finally {
      const err = a.error;
      this.active = null;
      this.lastError = err;
      this.emit();
    }
  },

  cancel() { const a = this.active; if (!a) return; a.cancelled = true; if (a.file) io.cancelDownload(a.file).catch(() => {}); },

  async remove(spec) {
    if (this.loaded && this.loaded.id === spec.id) await this.unload();
    await io.remove(`models/${spec.id}`).catch(() => {});
    delete this.installed[spec.id];
    await io.set('models', this.installed);
    this.emit();
  },

  async unload() {
    const l = this.loaded;
    this.loaded = null;
    if (l) await l.model.close().catch(() => {});
  },

  /** The loaded model for the chosen id (or the first installed), loading it when needed. */
  async model(preferredId, usePast) {
    const spec = (preferredId && this.isInstalled(this.spec(preferredId) || {}) ? this.spec(preferredId) : null) || this.installedSpecs()[0];
    if (!spec) return null;
    if (this.loaded && this.loaded.id === spec.id && this.loaded.past === !!usePast) return this.loaded.model;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.loadError = null;
      this.emit();
      try {
        await this.unload();
        const ort = await import('../vendor/ort/ort.wasm.min.mjs');
        ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
        ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
        ort.env.wasm.proxy = this.proxy !== false;
        const roles = this.installed[spec.id].roles;
        const read = async (role) => {
          if (!roles.includes(role)) return null;
          if (role === 'decoderWithPast' && !usePast) return null;
          const name = fileOf(spec, role);
          if (role === 'tokenizer' || role === 'config') return new TextDecoder().decode(await readAll(name));
          return readAll(name);
        };
        const model = await NmtModel.load(ort, spec, read, (c) => Languages.get(c), { usePast: !!usePast });
        this.loaded = { id: spec.id, model, past: !!usePast };
        return model;
      } catch (e) {
        this.loadError = String(e && e.message || e);
        return null;
      } finally {
        this.loading = null;
        this.emit();
      }
    })();
    return this.loading;
  },
};
