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

const frames = new Set(); // { frame, manifest, widget, palette(), onClose, onTitle, openModule }

/** Register a frame. Returns a function that unregisters it. */
export function attach(frame, manifest, hooks = {}) {
  const entry = { frame, manifest, ...hooks };
  frames.add(entry);
  return () => frames.delete(entry);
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
