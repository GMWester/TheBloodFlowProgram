// Message bridge between the app and module frames (the open module and any widgets).
// Modules use /_sdk/bloodflow.js, which speaks this protocol:
//   module -> app : { bloodflow: 1, id, method, params }
//   app -> module : { bloodflow: 1, id, result } | { bloodflow: 1, id, error }
//   app -> module : { bloodflow: 1, event, data }   events: theme, storage
// The module id comes from the frame the app opened, never from the message,
// so a module can only read and write its own storage.
import { invoke, listen, listenHere } from './api.js';
import { state } from './state.js';
import { toast, confirmDialog } from './ui.js';
import { Programs } from './programs.js';
import * as geo from './location.js';
import { takeQueued, openDocs, handlersFor } from './docs.js';

const frames = new Set(); // { frame, manifest, widget, palette(), onClose, onTitle, openModule, onPrograms, watches, closed }

/**
 * Register a frame. Returns a function that unregisters it (and stops its GPS watches and programs);
 * its `stopPrograms` only stops the programs.
 */
export function attach(frame, manifest, hooks = {}) {
  const entry = { frame, manifest, ...hooks, watches: new Map(), closed: new AbortController() };
  frames.add(entry);
  const detach = () => {
    for (const stop of entry.watches.values()) Promise.resolve(stop).then((fn) => fn && fn());
    entry.watches.clear();
    frames.delete(entry);
    entry.closed.abort();
    stopPrograms(entry);
  };
  detach.stopPrograms = () => stopPrograms(entry);
  return detach;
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

// ---- programs a module runs (BloodFlow.java, computers): each ends with the page that started it
const programs = new Programs((entry, event, data) => {
  post(entry, { event, data });
  if (event === 'java.ended') entry.onPrograms?.(programs.count(entry));
});
listenHere('java-output', (p) => programs.hear(p.run, 'java.output', { lines: p.lines }));
listenHere('java-ended', (p) => programs.hear(p.run, 'java.ended', { code: p.code, stopped: p.stopped }));
listenHere('java-progress', (p) => { for (const e of frames) if (e.manifest.permissions?.includes('java')) post(e, { event: 'java.progress', data: p }); });
invoke('java_stop_window').catch(() => {}); // what an earlier load of this window's page left running

/** Stops every program of a frame. While the page is there it still hears how they ended. */
function stopPrograms(entry) {
  const stay = frames.has(entry) && entry.ready;
  for (const run of stay ? programs.all(entry) : programs.take(entry)) invoke('java_stop', { run }).catch(() => {});
}

const asking = new Map(); // module id -> the question that is open
/** Goes on once the user has allowed the module to run programs (asked once, and never after it closed). */
async function mayRunPrograms(m, e) {
  need(m, 'java');
  if (e.widget) throw new Error('Widgets cannot run programs: open the module');
  if (await invoke('java_allowed', { id: m.id })) return;
  if (!asking.has(m.id)) {
    asking.set(m.id, confirmDialog({
      title: `Let ${m.name} run programs?`,
      body: 'It wants to start Java programs on this computer, such as a Minecraft server with the mods you chose. They can do anything you can do, for example read and change your files. Allow this only if you trust the module and the mods.',
      confirm: 'Allow', cancel: "Don't allow", signal: e.closed.signal,
    }).finally(() => asking.delete(m.id)));
  }
  const { ok } = await asking.get(m.id);
  if (!ok) throw new Error(`${m.name} may not run programs: you have not allowed it`);
  if (e.closed.signal.aborted) throw new Error(`${m.name} was closed`);
  await invoke('java_allow', { id: m.id, allow: true });
}

let watchSeq = 0;

listen('module-storage-changed', (change) => {
  for (const e of frames) if (e.manifest.id === change.id) post(e, { event: 'storage', data: { key: change.key, value: change.value } });
});

/** Hand documents to a running module view (not widgets). True when one took them. */
export function deliverDocs(moduleId, docs, how = {}) {
  let taken = false;
  for (const e of frames) {
    if (e.manifest.id === moduleId && !e.widget && e.ready) { post(e, { event: 'files.open', data: docs, how }); taken = true; }
  }
  return taken;
}

function need(m, permission) {
  if (!(m.permissions || []).includes(permission)) {
    throw new Error(`${m.name} must list "${permission}" under permissions in manifest.json`);
  }
}

function toBytes(d) {
  return typeof d === 'string' ? new TextEncoder().encode(d)
    : d instanceof ArrayBuffer ? new Uint8Array(d)
    : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
    : new TextEncoder().encode(JSON.stringify(d));
}

const enc = (v) => encodeURIComponent(String(v));

function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return Promise.resolve(bytes.toBase64());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => reject(r.error || new Error('Cannot read the file data'));
    r.readAsDataURL(new Blob([bytes]));
  });
}

// File bytes for a command. Desktop webviews pass them as they are. Android has no request
// bodies for the app's scheme: Tauri would turn the bytes into a JSON list of numbers there,
// so they go as base64 parts of a few MB (upload_part) and the command gets x-bf-upload.
async function sendBytes(cmd, data, headers) {
  const bytes = toBytes(data);
  if (state.info?.platform !== 'android') return invoke(cmd, bytes, { headers });
  const id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9-]/g, '');
  const PART = 3 << 20;
  let at = 0;
  do {
    await invoke('upload_part', await base64(bytes.subarray(at, at + PART)), { headers: { 'x-bf-upload': id, 'x-bf-encoding': 'base64' } });
    at += PART;
  } while (at < bytes.length);
  return invoke(cmd, '', { headers: { ...headers, 'x-bf-upload': id } });
}

function appInfo() {
  const i = state.info;
  return { version: i.version, platform: i.platform, arch: i.arch, mobile: i.mobile, portable: i.portable };
}

const handlers = {
  async init(m, p, e) {
    const storage = await invoke('module_storage_read', { id: m.id });
    e.ready = false;
    stopPrograms(e); // loaded anew: the page knows nothing of what it ran before
    e.onPrograms?.(0);
    e.ready = true;
    e.page = (e.page || 0) + 1;
    const opened = e.widget ? [] : takeQueued(m.id); // [{ docs, how }]
    return { module: m, app: appInfo(), theme: e.palette(), storage, widget: e.widget || null, layout: e.widget ? { compact: false } : layout, opened };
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
    method: p.method || null, body: p.body ?? null, headers: p.headers || null, resume: !!p.resume, sha1: p.sha1 || null,
  }),
  'files.cancelDownload': (m, p) => invoke('module_file_download_cancel', { id: m.id, name: String(p.name) }),
  'files.write': (m, p) => sendBytes('module_file_write', p.data, { 'x-bf-module': m.id, 'x-bf-name': enc(p.name) }),
  // ---- documents: files the user picks, saves, or opens from outside (BloodFlow.files.pick ...)
  'files.pick': (m, p) => invoke('doc_pick', { options: { accept: p.accept || [], multiple: !!p.multiple, folder: !!p.folder, title: p.title || null } }),
  'files.saveAs': (m, p) => sendBytes('doc_save', p.data, { 'x-bf-name': enc(p.name || 'Untitled'), 'x-bf-types': enc(JSON.stringify(p.types || [])) }),
  'files.saveTo': (m, p) => sendBytes('doc_write', p.data, { 'x-bf-token': String(p.token) }),
  'files.doc': (m, p) => invoke('doc_info', { token: String(p.token) }),
  'files.folderList': (m, p) => invoke('doc_folder_list', { token: String(p.token), path: p.path || null }),
  'files.folderScan': (m, p) => invoke('doc_folder_scan', { token: String(p.token), kinds: p.kinds || [], limit: p.limit || null }),
  'files.folderOpen': (m, p) => invoke('doc_folder_open', { token: String(p.token), path: String(p.path || '') }),
  'files.folderWrite': (m, p) => sendBytes('doc_folder_write', p.data, { 'x-bf-token': String(p.token), 'x-bf-path': encodeURIComponent(String(p.path || '')), 'x-bf-append': p.append ? '1' : '0' }),
  'files.remember': (m, p) => invoke('doc_remember', { id: m.id, token: String(p.token) }),
  'files.remembered': (m) => invoke('doc_remembered', { id: m.id }),
  'files.forget': (m, p) => invoke('doc_forget', { id: m.id, token: String(p.token) }),
  'files.knownFolders': (m) => { need(m, 'media'); return invoke('doc_known_folders'); },
  'files.share': (m, p) => invoke('doc_from_module_file', { id: m.id, name: String(p.name) }),
  'files.keep': (m, p) => invoke('doc_copy_to_module', { token: String(p.token), id: m.id, name: String(p.name) }),
  'files.handlers': async (m, p) => {
    const doc = p.doc || await invoke('doc_info', { token: String(p.token) });
    return doc ? handlersFor(doc, p.role || 'editor').map((h) => ({ id: h.module.id, name: h.module.name, role: h.role })) : [];
  },
  'files.openWith': async (m, p) => {
    const doc = await invoke('doc_info', { token: String(p.token) });
    if (!doc) throw new Error('This document is no longer open');
    return openDocs([doc], { module: p.module || null, role: p.role || 'editor' }).length > 0;
  },
  // ---- media library and system codecs
  'media.query': (m, p) => { need(m, 'media'); return invoke('media_query', { kinds: p.kinds || [], offset: p.offset || 0, limit: p.limit || 200, extensions: p.extensions || [] }); },
  'media.access': (m) => { need(m, 'media'); return invoke('media_access'); },
  'media.requestAccess': (m, p) => { need(m, 'media'); return invoke('media_request_access', { allFiles: !!p.allFiles, settings: !!p.settings }); },
  'media.thumbnail': (m, p) => invoke('media_thumbnail', { token: String(p.token), size: p.size || 256 }),
  'media.decodeImage': (m, p) => invoke('image_decode_os', { token: String(p.token) }),
  'media.canDecode': () => invoke('image_decode_os_supported'),
  // ---- screenshots and screen recording
  'screen.capabilities': () => invoke('screen_capabilities'),
  'screen.screenshot': (m) => { need(m, 'screen'); return invoke('screen_screenshot'); },
  'screen.recordStart': (m, p) => { need(m, 'screen'); return invoke('screen_record_start', { audio: !!p.audio }); },
  'screen.recordStop': (m) => { need(m, 'screen'); return invoke('screen_record_stop'); },
  'screen.recording': () => invoke('screen_recording'),
  'app.modules': () => state.installed.map((x) => ({ id: x.id, name: x.name, version: x.version, fileTypes: x.fileTypes || [], opens: x.opens || null })),
  'files.list': (m, p) => invoke('module_file_list', { id: m.id, prefix: p.prefix || null }),
  'files.remove': (m, p) => invoke('module_file_remove', { id: m.id, name: String(p.name) }),
  'files.move': (m, p) => invoke('module_file_move', { id: m.id, from: String(p.from), to: String(p.to) }),
  'files.usage': (m) => invoke('module_file_usage', { id: m.id }),
  // ---- net: small web requests made by the app (no CORS limits, identifies as BloodFlow)
  'net.fetch': (m, p) => invoke('module_http', { url: String(p.url), method: p.method || null, body: p.body ?? null, headers: p.headers || null }),
  // ---- programs
  'java.status': async (m, p) => {
    need(m, 'java');
    const [status, allowed] = await Promise.all([invoke('java_status', { major: Number(p.major) }), invoke('java_allowed', { id: m.id })]);
    return { ...status, allowed };
  },
  'java.install': async (m, p, e) => { await mayRunPrograms(m, e); return invoke('java_install', { major: Number(p.major) }); },
  'java.run': async (m, p, e) => {
    const page = e.page;
    await mayRunPrograms(m, e);
    const run = await invoke('java_run', { id: m.id, java: Number(p.java), args: (p.args || []).map(String), cwd: String(p.cwd || '') });
    if (!frames.has(e) || e.page !== page) { // closed or loaded anew meanwhile
      programs.forget(run);
      await invoke('java_stop', { run });
      throw new Error(`${m.name} was closed`);
    }
    programs.started(run, e, String(p.key));
    e.onPrograms?.(programs.count(e));
    return null;
  },
  'java.write': (m, p, e) => {
    const run = programs.of(e, String(p.key));
    if (run === null) throw new Error('The program has ended');
    return invoke('java_write', { run, text: String(p.text) });
  },
  'java.stop': (m, p, e) => { const run = programs.of(e, String(p.key)); return run === null ? null : invoke('java_stop', { run }); },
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
