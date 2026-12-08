// Files opened from outside a module: double-clicked in the file manager, "Open with",
// shared from another app, or handed from one module to another. The app picks the
// module that handles the file type and gives it the document (token + URL).
import { invoke, listen } from './api.js';
import { state, saveSettings } from './state.js';
import { toast } from './ui.js';

const queues = new Map(); // module id -> [doc]
const deliverers = new Set(); // fn(moduleId, docs) -> true when a running frame took them

export function extOf(name) {
  const n = String(name || '').split(/[\\/]/).pop();
  const i = n.lastIndexOf('.');
  return i > 0 ? n.slice(i + 1).toLowerCase() : '';
}

function mimeMatches(pattern, mime) {
  if (!pattern || !mime) return false;
  if (pattern === '*/*') return true;
  if (pattern.endsWith('/*')) return mime.startsWith(pattern.slice(0, -1));
  return pattern === mime;
}

/** Modules that can open a document, best first: [{ module, role, own }]. */
export function handlersFor(doc, preferRole = 'viewer') {
  const ext = extOf(doc.name);
  const kindMime = doc.kind ? `${doc.kind}/` : '';
  const out = [];
  for (const m of state.installed) {
    const own = (m.fileTypes || []).find((t) => (t.extensions || []).includes(ext));
    if (own) { out.push({ module: m, role: own.role || 'editor', own: true }); continue; }
    const o = m.opens;
    if (o && ((o.extensions || []).includes(ext) || (o.mime || []).some((p) => mimeMatches(p, doc.mime) || (kindMime && p === `${kindMime}*`)))) {
      out.push({ module: m, role: o.role || 'editor', own: false });
    }
  }
  const preferred = state.settings.files?.defaults?.[ext];
  const score = (h) => (h.module.id === preferred ? 100 : 0) + (h.role === preferRole ? 10 : 0) + (h.own ? 1 : 0);
  return out.sort((a, b) => score(b) - score(a));
}

/** A running module view registers here to receive documents while it is open. */
export function onDeliver(fn) {
  deliverers.add(fn);
  return () => deliverers.delete(fn);
}

/** Documents waiting for a module that is starting (read by the bridge's init). */
export function takeQueued(moduleId) {
  const q = queues.get(moduleId) || [];
  queues.delete(moduleId);
  return q;
}

function deliver(moduleId, docs) {
  for (const fn of deliverers) if (fn(moduleId, docs)) return;
  queues.set(moduleId, [...(queues.get(moduleId) || []), ...docs]);
  if (!location.hash.startsWith(`#/run/${moduleId}`)) location.hash = `#/run/${moduleId}`;
}

/**
 * Open documents in the right module. `module` forces one; otherwise the best handler
 * for each file is used (viewers first for plain opening, editors for editing).
 */
export function openDocs(docs, { module = null, role = 'viewer' } = {}) {
  const groups = new Map();
  const missing = [];
  for (const doc of docs || []) {
    let target = module && state.installed.find((m) => m.id === module);
    if (!target) target = handlersFor(doc, role)[0]?.module;
    if (!target) { missing.push(doc); continue; }
    groups.set(target.id, [...(groups.get(target.id) || []), doc]);
  }
  for (const [id, list] of groups) deliver(id, list);
  if (missing.length) {
    const exts = [...new Set(missing.map((d) => '.' + (extOf(d.name) || '?')))].join(', ');
    toast(`No installed module opens ${exts} files yet. Look in the Library.`, 'error');
    if (!groups.size) location.hash = '#/library';
  }
  return [...groups.keys()];
}

/** Remember which module opens an extension by default. */
export function setDefaultHandler(ext, moduleId) {
  state.settings.files = state.settings.files || {};
  state.settings.files.defaults = { ...(state.settings.files.defaults || {}), [ext]: moduleId };
  if (!moduleId) delete state.settings.files.defaults[ext];
  saveSettings();
}

// The backend queues opened files until the UI takes them, so nothing is lost while the
// window starts and nothing is opened twice.
// Identifies this page load to the backend (a reloaded window gets recent files again).
const PAGE = Math.random().toString(36).slice(2) + Date.now().toString(36);
async function takeOpened() {
  const pending = await invoke('doc_take_opened', { page: PAGE }).catch(() => []);
  if (pending?.length) openDocs(pending);
}

export async function initDocs() {
  await listen('docs-opened', () => takeOpened());
  await takeOpened();
}
