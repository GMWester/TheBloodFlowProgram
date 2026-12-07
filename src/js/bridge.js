// Message bridge between the app and module frames (the open module and any widgets).
// Modules use /_sdk/bloodflow.js, which speaks this protocol:
//   module -> app : { bloodflow: 1, id, method, params }
//   app -> module : { bloodflow: 1, id, result } | { bloodflow: 1, id, error }
//   app -> module : { bloodflow: 1, event, data }   events: theme, storage
// The module id comes from the frame the app opened, never from the message,
// so a module can only read and write its own storage.
import { invoke, listen } from './api.js';
import { state } from './state.js';
import { toast } from './ui.js';
import * as geo from './location.js';

const frames = new Set(); // { frame, manifest, widget, palette(), onClose, onTitle, openModule, watches }

/** Register a frame. Returns a function that unregisters it (and stops its GPS watches). */
export function attach(frame, manifest, hooks = {}) {
  const entry = { frame, manifest, ...hooks, watches: new Map() };
  frames.add(entry);
  return () => {
    for (const stop of entry.watches.values()) Promise.resolve(stop).then((fn) => fn && fn());
    entry.watches.clear();
    frames.delete(entry);
  };
}

function post(entry, body) {
  try { entry.frame.contentWindow?.postMessage({ bloodflow: 1, ...body }, '*'); } catch { /* frame gone */ }
}

/** Send every frame its own palette (modules and widgets can have separate colours). */
export function refreshThemes() {
  for (const e of frames) post(e, { event: 'theme', data: e.palette() });
}

// Where the compact-navigation menu button sits, so a module can keep its header clear of it.
let layout = { compact: false, corner: 'top-left' };
export function setLayout(next) {
  layout = { ...next };
  for (const e of frames) if (!e.widget) post(e, { event: 'layout', data: layout });
}

listen('module-file-progress', (p) => {
  for (const e of frames) if (e.manifest.id === p.id) post(e, { event: 'files.progress', data: p });
});

let watchSeq = 0;

listen('module-storage-changed', (change) => {
  for (const e of frames) if (e.manifest.id === change.id) post(e, { event: 'storage', data: { key: change.key, value: change.value } });
});

function appInfo() {
  const i = state.info;
  return { version: i.version, platform: i.platform, arch: i.arch, mobile: i.mobile, portable: i.portable };
}

const handlers = {
  async init(m, p, e) {
    const storage = await invoke('module_storage_read', { id: m.id });
    return { module: m, app: appInfo(), theme: e.palette(), storage, widget: e.widget || null, layout: e.widget ? { compact: false } : layout };
  },
  'storage.set': (m, p) => invoke('module_storage_write', { id: m.id, key: String(p.key), value: p.value === undefined ? null : p.value }),
  'storage.remove': (m, p) => invoke('module_storage_write', { id: m.id, key: String(p.key), value: null }),
  'storage.clear': (m) => invoke('module_storage_clear', { id: m.id }),
  'storage.all': (m) => invoke('module_storage_read', { id: m.id }),
  'ui.toast': (m, p) => { toast(String(p.message ?? '').slice(0, 300), p.kind === 'error' ? 'error' : 'info'); return null; },
  'ui.setTitle': (m, p, e) => { e.onTitle?.(String(p.title ?? '').slice(0, 80)); return null; },
  'ui.close': (m, p, e) => { e.onClose?.(); return null; },
  'ui.openModule': (m, p, e) => (e.openModule ? e.openModule(m.id) : null),
  'ui.openSettings': (m, p, e) => (e.openSettings ? e.openSettings(m.id) : null),
  'widgets.update': (m, p) => {
    if (!m.widgets?.some((w) => w.id === p.widget)) throw new Error(`Unknown widget ${p.widget}`);
    return invoke('widget_native_set', { module: m.id, widget: String(p.widget), data: p.data || {} });
  },
  'app.openUrl': (m, p) => invoke('open_url', { url: String(p.url) }),
  // ---- files: large data on disk, read back with fetch(<module>/~files/<name>)
  'files.download': (m, p) => invoke('module_file_download', {
    id: m.id, name: String(p.name), url: String(p.url),
    method: p.method || null, body: p.body ?? null, headers: p.headers || null,
  }),
  'files.write': (m, p) => {
    const d = p.data;
    const bytes = typeof d === 'string' ? new TextEncoder().encode(d)
      : d instanceof ArrayBuffer ? new Uint8Array(d)
      : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
      : new TextEncoder().encode(JSON.stringify(d));
    return invoke('module_file_write', bytes, { headers: { 'x-bf-module': m.id, 'x-bf-name': encodeURIComponent(String(p.name)) } });
  },
  'files.list': (m, p) => invoke('module_file_list', { id: m.id, prefix: p.prefix || null }),
  'files.remove': (m, p) => invoke('module_file_remove', { id: m.id, name: String(p.name) }),
  'files.usage': (m) => invoke('module_file_usage', { id: m.id }),
  // ---- net: small web requests made by the app (no CORS limits, identifies as BloodFlow)
  'net.fetch': (m, p) => invoke('module_http', { url: String(p.url), method: p.method || null, body: p.body ?? null, headers: p.headers || null }),
  // ---- location
  'location.available': () => geo.available(),
  'location.get': (m, p) => geo.getPosition(p),
  'location.watch': async (m, p, e) => {
    const id = ++watchSeq;
    const stop = geo.watchPosition(p, (position, error) => post(e, { event: 'location', data: { watch: id, position, error: error || null } }));
    e.watches.set(id, stop.catch((err) => { post(e, { event: 'location', data: { watch: id, position: null, error: err.message || String(err) } }); return null; }));
    await stop.catch(() => null);
    return id;
  },
  'location.clear': (m, p, e) => {
    const stop = e.watches.get(p.watch);
    e.watches.delete(p.watch);
    if (stop) Promise.resolve(stop).then((fn) => fn && fn());
    return null;
  },
  'app.info': () => appInfo(),
};

window.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || msg.bloodflow !== 1 || typeof msg.method !== 'string') return;
  let entry = null;
  for (const e of frames) if (e.frame.contentWindow === ev.source) { entry = e; break; }
  if (!entry) return;
  const reply = (body) => ev.source.postMessage({ bloodflow: 1, id: msg.id, ...body }, '*');
  const fn = handlers[msg.method];
  if (!fn) return reply({ error: `Unknown method ${msg.method}` });
  try {
    const result = await fn(entry.manifest, msg.params || {}, entry);
    reply({ result: result ?? null });
  } catch (err) {
    reply({ error: typeof err === 'string' ? err : err?.message || String(err) });
  }
});
