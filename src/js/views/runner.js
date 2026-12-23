// Runs one module. The iframe is created when the module opens and removed when
// it closes, so a module uses no memory or CPU while it is not on screen.
import { h, icon, showMenu, toast, confirmDialog } from '../ui.js';
import { state, moduleUrl, moduleIconUrl, installedById } from '../state.js';
import { attach } from '../bridge.js';
import { createShortcut, removeModule, shortcutLabel } from '../actions.js';
import { setContextActions } from '../drawer.js';
import { widgetPlacementItems } from './modules.js';
import { onDeliver } from '../docs.js';
import { deliverDocs } from '../bridge.js';

/** Browser features a module frame may use: camera, microphone and screen capture only when
 * its manifest asks for them. */
export function frameAllow(m) {
  const p = m.permissions || [];
  // motion sensors: the compass (deviceorientationabsolute) and device orientation in modules (app 1.2.3+)
  return ['clipboard-read', 'clipboard-write', 'fullscreen', 'autoplay', 'geolocation', 'screen-wake-lock', 'web-share', 'accelerometer', 'gyroscope', 'magnetometer',
    ...(p.includes('camera') ? ['camera'] : []),
    ...(p.includes('microphone') ? ['microphone'] : []),
    ...(p.includes('screen') ? ['display-capture'] : [])].join('; ');
}

// Documents for the module that is on screen go straight to it.
onDeliver((moduleId, docs, how) => current?.id === moduleId && deliverDocs(moduleId, docs, how));

let current = null; // { id, view, frame, detach, running, stop }

export function isRunning(id) {
  return current?.id === id;
}

/** The module on screen in this window, or null. */
export function runningId() {
  return current?.id || null;
}

export function openModule(root, id, { palette }) {
  const m = installedById(id);
  if (!m) {
    toast('That module is not installed. Install it from the library.', 'error');
    location.replace('#/library');
    return;
  }
  if (current?.id === id && current.view.isConnected) return; // already open
  closeModule();
  document.body.classList.add('in-module');

  const title = h('span', { class: 'title' }, m.name);
  const frame = h('iframe', {
    class: 'module-frame',
    title: m.name,
    src: moduleUrl(m.id, m.entry || 'index.html'),
    sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock',
    allow: frameAllow(m),
  });
  // Programs the module runs (BloodFlow.java): the bar says so and can stop them.
  const stop = () => detach.stopPrograms();
  const running = h('button', { class: 'btn quiet running', hidden: true, title: `Stop the program ${m.name} runs`, onclick: stop }, h('i', { class: 'dot' }), 'Running', icon('i-stop'));
  const back = () => (history.length > 1 ? history.back() : location.replace('#/modules'));
  const reload = () => { frame.src = moduleUrl(m.id, m.entry || 'index.html'); };
  const moreItems = () => [
    ...(current?.running ? [{ label: 'Stop the running program', icon: 'i-stop', action: stop }] : []),
    ...(m.settings?.length ? [{ label: 'Settings', icon: 'i-gear', action: () => (location.hash = `#/settings/${m.id}`) }] : []),
    ...(m.widgets || []).flatMap((w) => widgetPlacementItems(m, w)),
    ...(state.shortcutSupport.supported ? [{ label: shortcutLabel(), icon: 'i-pin', action: () => createShortcut(m.id) }] : []),
  ];
  const view = h('div', { class: 'module-view' },
    h('div', { class: 'module-bar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Back to modules', onclick: back }, icon('i-back')),
      h('img', { src: moduleIconUrl(m), alt: '' }),
      title,
      running,
      h('button', { class: 'icon-btn', 'aria-label': 'Reload module', title: 'Reload', onclick: reload }, icon('i-reload')),
      h('button', {
        class: 'icon-btn', 'aria-label': 'Module options',
        onclick: (e) => showMenu(e.currentTarget, [
          ...moreItems(),
          { label: `Version ${m.version}`, icon: 'i-check', action: () => toast(`${m.name} ${m.version}${m.author ? ' by ' + m.author : ''}`) },
          'sep',
          { label: 'Remove module', icon: 'i-trash', danger: true, action: async () => { if (await removeModule(m)) location.replace('#/modules'); } },
        ]),
      }, icon('i-more'))),
    frame);
  const detach = attach(frame, m, {
    palette,
    onClose: back,
    onTitle: (t) => { title.textContent = t || m.name; },
    openModule: () => null,
    openSettings: (mid) => { location.hash = `#/settings/${mid}`; },
    onPrograms: (n) => { running.hidden = !n; if (current?.frame === frame) { current.running = n; setContextActions(ctx); } },
  });
  // In compact navigation the module bar is hidden; its actions move to the drawer.
  const ctx = () => {
    const list = [
      { label: 'Back to modules', icon: 'i-back', action: () => (location.hash = '#/modules') },
      { label: `Reload ${m.name}`, icon: 'i-reload', action: reload },
      ...moreItems(),
    ];
    list.title = m.name;
    return list;
  };
  setContextActions(ctx);
  root.replaceChildren(view);
  current = { id, view, frame, detach, running: 0, name: m.name };
}

let asked = false;
/**
 * Before the page shows something else: a module whose program still runs is not left without asking.
 * Resolves whether to go on; false also while the question is open.
 */
export async function mayLeave() {
  if (asked) return false;
  if (!current?.running) return true;
  asked = true;
  const { id, name } = current;
  const { ok } = await confirmDialog({ title: `Close ${name}?`, body: 'The program it runs will be stopped.', confirm: 'Close', cancel: 'Stay' });
  asked = false;
  if (!ok && current?.id === id) location.replace(`#/run/${id}`);
  return ok;
}

/** Whether the question of `mayLeave` is open: nothing else may take the module off the page now. */
export const leaving = () => asked;

export function closeModule() {
  if (!current) return;
  current.detach();
  setContextActions(null);
  // Blank the frame first so the module's scripts, timers and media stop at once.
  try { current.frame.src = 'about:blank'; } catch { /* ignore */ }
  current.view.remove();
  current = null;
  document.body.classList.remove('in-module');
}
