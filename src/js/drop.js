// Files dragged from the file manager onto this window (computers, app 1.2.8+). The backend tells
// this window alone what is dragged and, on a drop, the documents it made from the system's paths
// (src-tauri/src/drop.rs). While files are over the window a frame says what a drop does; dropped
// files go to the module on screen (the way files opened with BloodFlow reach it), or open as a
// double-click opens them. The rules are in drop-rules.js.
import { invoke, listenHere, inTauri } from './api.js';
import { handlersFor, openDocs, extOf } from './docs.js';
import { installedById } from './state.js';
import { runningId } from './views/runner.js';
import { h, icon, toast } from './ui.js';
import { planDrop } from './drop-rules.js';

let veil = null;

function current() {
  const id = runningId();
  const m = id && installedById(id);
  return m ? { id: m.id, name: m.name } : null;
}
const opens = (item, id) => handlersFor(item, 'editor').some((x) => x.module.id === id);
function best(item) {
  const m = handlersFor(item, 'viewer')[0]?.module;
  return m ? { id: m.id, name: m.name } : null;
}
const plan = (items) => planDrop(items, { current: current(), opens, best });

function show(p) {
  if (!veil) {
    veil = h('div', { class: 'drop-veil', hidden: true, 'aria-live': 'polite' },
      h('div', { class: 'drop-card' }, icon('i-download', 'icon'), h('div', { class: 'drop-title' }), h('div', { class: 'drop-detail' })));
    document.body.append(veil);
  }
  veil.querySelector('.drop-title').textContent = p.title;
  veil.querySelector('.drop-detail').textContent = p.detail;
  veil.classList.toggle('refuse', p.refuse);
  veil.hidden = false;
}
function hide() { if (veil) veil.hidden = true; }

/** One `files-drag` event: { state: 'enter', files } | { state: 'leave' } | { state: 'drop', docs, folders }. */
export function onDrag(e) {
  if (!e || e.state === 'leave') { hide(); return; }
  if (e.state === 'enter') {
    const p = plan(e.files || []);
    if (p) show(p); else hide();
    return;
  }
  if (e.state !== 'drop') return;
  hide();
  const folders = Array.from({ length: e.folders || 0 }, () => ({ name: '', mime: '', kind: 'folder', folder: true }));
  const p = plan((e.docs || []).concat(folders));
  if (!p) return;
  const cur = current();
  if (p.take.length) openDocs(p.take, { module: cur.id, role: 'editor' });
  if (p.elsewhere.length) {
    // the module on screen stays: the others open as files from outside do (a window of their own)
    if (cur) invoke('doc_open_in_window', { tokens: p.elsewhere.map((d) => d.token) }).catch((err) => toast(String(err?.message || err), 'error'));
    else openDocs(p.elsewhere);
  }
  if (p.none.length) {
    const exts = [...new Set(p.none.map((d) => '.' + (extOf(d.name) || '?')))].join(', ');
    toast(`No installed module opens ${exts} files yet. Look in the Library.`, 'error');
  }
  if (p.folders) toast('Folders are not opened: drop the files inside them');
}

export async function initDrop() {
  // in a plain browser (UI development) there are no drag events from the backend: the browser
  // check calls this window's handler directly
  if (!inTauri) { window.__bfDrop = onDrag; return; }
  await listenHere('files-drag', onDrag);
}
