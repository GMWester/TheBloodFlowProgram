// Files opened from outside a module: double-clicked in the file manager, "Open with",
// shared from another app, or handed from one module to another. The app picks the
// module that handles the file type and gives it the document (token + URL).
import { invoke, listen, inTauri } from './api.js';
import { state, saveSettings } from './state.js';
import { toast, confirmDialog } from './ui.js';

const queues = new Map(); // module id -> [{ docs, how }]
const deliverers = new Set(); // fn(moduleId, docs, how) -> true when a running frame took them

/** Documents saved as "name.bgsi.png" (phones show their picture) are BloodFlow documents. */
const PNG_WRAPPED = ['bgsi', 'bgmm', 'bmproj'];

export function extOf(name) {
  const n = String(name || '').split(/[\\/]/).pop().toLowerCase();
  const w = n.match(/.\.([a-z]+)\.png$/);
  if (w && PNG_WRAPPED.includes(w[1])) return w[1];
  const i = n.lastIndexOf('.');
  return i > 0 ? n.slice(i + 1) : '';
}

// The same groups the backend uses (src-tauri/src/mime.rs), for files without a known kind.
const KINDS = {
  image: 'png apng jpg jpeg jpe jfif gif webp bmp dib ico cur svg svgz avif heic heif hif jxl jxr wdp hdp tif tiff tga psd qoi dds exr hdr pbm pgm ppm pnm pam pfm pcx xbm xpm jp2 j2k jpf jpx sgi rgb ras dng cr2 cr3 crw nef nrw arw srf sr2 orf rw2 raf srw pef erf 3fr kdc mrw x3f iiq raw bgsi',
  video: 'mp4 m4v mov qt webm mkv avi wmv asf flv f4v ogv mpg mpeg mpe m1v m2v ts m2ts mts 3gp 3g2 vob mxf divx rm rmvb dv y4m ivf h264 h265 hevc av1 mjpeg mjpg',
  audio: 'mp3 wav wave ogg oga opus flac aac m4a m4b wma aif aiff aifc mid midi amr ac3 eac3 ec3 ape wv mka caf au snd spx dts thd tta',
  model: 'glb gltf vrm obj mtl stl ply fbx dae 3ds 3mf amf blend usdz usd usda usdc wrl vrml x3d off lwo md2 pcd vtk vtp xyz vox kmz ifc step stp gcode bvh pmx pmd bgmm',
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([k, list]) => list.split(' ').map((e) => [e, k])));
export const kindOfExt = (ext) => KIND_OF.get(ext) || '';

/** The module that shows every kind of file; plain opening goes there first. */
export const GALLERY = 'bleedinggallery';

function mimeMatches(pattern, mime) {
  if (!pattern || !mime) return false;
  if (pattern === '*/*') return true;
  if (pattern.endsWith('/*')) return mime.startsWith(pattern.slice(0, -1));
  return pattern === mime;
}

/**
 * Modules that can open a document, best first: [{ module, role, own }].
 * Order: the user's choice for the extension or the kind of file (Settings), then
 * BleedingGallery for plain opening (it hands files on to the other modules), then modules
 * whose role matches, then the module that owns the file type.
 */
export function handlersFor(doc, preferRole = 'viewer') {
  const ext = extOf(doc.name);
  const kind = doc.kind || kindOfExt(ext);
  const kindMime = kind ? `${kind}/` : '';
  const out = [];
  for (const m of state.installed) {
    const own = (m.fileTypes || []).find((t) => (t.extensions || []).includes(ext));
    if (own) { out.push({ module: m, role: own.role || 'editor', own: true }); continue; }
    const o = m.opens;
    if (o && ((o.extensions || []).includes(ext) || (o.mime || []).some((p) => mimeMatches(p, doc.mime) || (kindMime && p === `${kindMime}*`)))) {
      out.push({ module: m, role: o.role || 'editor', own: false });
    }
  }
  const defaults = state.settings.files?.defaults || {};
  const preferred = defaults[ext] || (kind ? defaults[`kind:${kind}`] : null);
  const score = (h) => (h.module.id === preferred ? 1000 : 0)
    + (preferRole === 'viewer' && h.module.id === GALLERY ? 100 : 0)
    + (h.role === preferRole ? 10 : 0) + (h.own ? 1 : 0);
  return out.sort((a, b) => score(b) - score(a));
}

/** A running module view registers here to receive documents while it is open. */
export function onDeliver(fn) {
  deliverers.add(fn);
  return () => deliverers.delete(fn);
}

/** Documents waiting for a module that is starting (read by the bridge's init): [{ docs, how }]. */
export function takeQueued(moduleId) {
  const q = queues.get(moduleId) || [];
  queues.delete(moduleId);
  return q;
}

/** `how`: { menu: entry id } for a right-click entry (app 1.2.9), {} for plain opening. */
function deliver(moduleId, docs, how = {}) {
  for (const fn of deliverers) if (fn(moduleId, docs, how)) return;
  queues.set(moduleId, [...(queues.get(moduleId) || []), { docs, how }]);
  if (!location.hash.startsWith(`#/run/${moduleId}`)) location.hash = `#/run/${moduleId}`;
}

/**
 * Open documents in the right module. `module` forces one; otherwise the best handler
 * for each file is used (viewers first for plain opening, editors for editing).
 */
export function openDocs(docs, { module = null, role = 'viewer', how = {} } = {}) {
  const groups = new Map();
  const missing = [];
  for (const doc of docs || []) {
    let target = module && state.installed.find((m) => m.id === module);
    if (!target) target = handlersFor(doc, role)[0]?.module;
    if (!target) { missing.push(doc); continue; }
    groups.set(target.id, [...(groups.get(target.id) || []), doc]);
  }
  for (const [id, list] of groups) deliver(id, list, how);
  if (missing.length) {
    const exts = [...new Set(missing.map((d) => '.' + (extOf(d.name) || '?')))].join(', ');
    toast(`No installed module opens ${exts} files yet. Look in the Library.`, 'error');
    if (!groups.size) location.hash = '#/library';
  }
  return [...groups.keys()];
}

/** Remember which module opens an extension (or "kind:image" ...) by default. */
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

/*
 * Android: files another app handed over that no installed module opens. Samsung's My Files
 * offers BloodFlow for every file whose type it does not know (it gives no type and no name in
 * the address), so these are not copied; the user can pass them on to another app instead.
 */
let unhandledBusy = Promise.resolve();
async function takeUnhandled() {
  const list = await invoke('doc_take_unhandled').catch(() => []);
  for (const u of list || []) unhandledBusy = unhandledBusy.then(() => askElsewhere(u));
}
async function askElsewhere(u) {
  const ext = extOf(u.name);
  const { ok } = await confirmDialog({
    title: `BloodFlow cannot open “${u.name}”`,
    body: `None of your installed modules opens ${ext ? '.' + ext : 'these'} files. Open it with another app? (Modules for more kinds of files are in the Library.)`,
    confirm: 'Open with another app',
  });
  if (ok) await invoke('doc_view_elsewhere', { uri: u.uri, mime: u.mime || null }).catch((e) => toast(String(e && e.message || e), 'error'));
}

/**
 * A right-click entry chosen in the file manager (src-tauri/src/menus.rs): its module gets the items
 * with how.menu, and docs carry `parent` (their folder) when the entry asks for it.
 */
function menuBatch(b) {
  const docs = b?.docs || [];
  if (b?.notice) toast(b.notice, docs.length ? 'info' : 'error');
  if (!docs.length) return;
  if (!state.installed.some((m) => m.id === b.module)) {
    toast(`The module “${b.module}” is not installed, so its right-click entry does nothing.`, 'error');
    return;
  }
  openDocs(docs, { module: b.module, how: { menu: b.menu } });
}
async function takeMenu() {
  const list = await invoke('menu_take').catch(() => []);
  for (const b of list || []) menuBatch(b);
}

export async function initDocs() {
  // in a plain browser (UI development) the browser check hands batches over directly
  if (!inTauri) window.__bfMenu = menuBatch;
  await listen('menu-opened', () => takeMenu());
  await listen('docs-opened', () => takeOpened());
  await listen('docs-unhandled', () => takeUnhandled());
  await takeOpened();
  await takeMenu();
  await takeUnhandled();
}
