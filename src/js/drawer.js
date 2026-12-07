// Compact navigation: a small button in a screen corner opens this drawer.
// Used on phones and tablets (and narrow windows) so modules get the whole screen.
import { h, icon, logoMark } from './ui.js';
import { state, moduleIconUrl, updatesAvailable } from './state.js';

const drawer = document.getElementById('drawer');
const backdrop = document.getElementById('drawer-backdrop');
const button = document.getElementById('corner-btn');
let open = false;
let contextActions = () => []; // actions for the module on screen (set by the runner)

export function setContextActions(fn) {
  contextActions = fn || (() => []);
}

export function isDrawerOpen() {
  return open;
}

function hide() {
  open = false;
  drawer.hidden = true;
  backdrop.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  button.focus({ preventScroll: true });
}

/** Close from the UI (backdrop, close button, Escape): also drop the history entry. */
export function closeDrawer() {
  if (!open) return;
  hide();
  if (history.state && history.state.bfDrawer) history.back();
}

function go(hash) {
  hide();
  // Replace the drawer's history entry so Back returns to the previous page.
  history.replaceState(null, '', hash);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function openDrawer(currentRoute) {
  if (open) return;
  render(currentRoute);
  open = true;
  drawer.hidden = false;
  backdrop.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  // A history entry lets the Android back button close the drawer.
  history.pushState({ bfDrawer: true }, '', location.href);
  drawer.querySelector('a, button')?.focus({ preventScroll: true });
}

function link(hash, label, ic, current, extra) {
  return h('a', {
    href: hash,
    'aria-current': current ? 'page' : null,
    onclick: (e) => { e.preventDefault(); go(hash); },
  }, ic, h('span', {}, label), extra || null);
}

function render(route) {
  const ups = updatesAvailable().length;
  const actions = contextActions();
  const parts = [
    h('div', { class: 'drawer-top' },
      logoMark('mark'),
      h('span', { class: 'brand-name' }, 'BloodFlow'),
      h('button', { class: 'icon-btn', 'aria-label': 'Close menu', onclick: closeDrawer }, icon('i-close'))),
    actions.length ? [
      h('h3', {}, actions.title || 'This module'),
      actions.map((a) => h('button', { class: 'item', onclick: () => { closeDrawer(); setTimeout(a.action, 0); } }, icon(a.icon), h('span', {}, a.label))),
      h('hr'),
    ] : null,
    link('#/modules', 'Modules', icon('i-grid'), route.name === 'modules'),
    link('#/library', 'Library', icon('i-library'), route.name === 'library', ups ? h('b', { class: 'badge' }, ups) : null),
    link('#/settings', 'Settings', icon('i-sliders'), route.name === 'settings'),
    state.installed.length ? [
      h('h3', {}, 'Your modules'),
      state.installed.map((m) => link(`#/run/${m.id}`, m.name, h('img', { src: moduleIconUrl(m), alt: '' }), route.name === 'run' && route.arg === m.id)),
    ] : null,
  ];
  drawer.replaceChildren(...parts.flat(Infinity).filter(Boolean));
}

button.addEventListener('click', () => (open ? closeDrawer() : openDrawer(window.__bfRoute ? window.__bfRoute() : { name: 'modules' })));
backdrop.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) closeDrawer(); });
window.addEventListener('popstate', () => {
  // Back button pressed while the drawer is open.
  if (open && !(history.state && history.state.bfDrawer)) hide();
});

export function setCornerDot(on) {
  document.getElementById('corner-dot').hidden = !on;
}
