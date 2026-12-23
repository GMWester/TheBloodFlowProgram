// The BloodFlow Program — UI entry point.
import { invoke, listen, inTauri } from './api.js';
import { state, subscribe, loadSettings, adoptSettings, refreshInstalled, refreshInstalledIfChanged, refreshRegistry, refreshShortcuts, updatesAvailable, navMode, paletteOf } from './state.js';
import { applyPalette, onSystemSchemeChange } from './theme.js';
import { refreshThemes, setLayout } from './bridge.js';
import { renderModules, releaseBoard, restyleBoard } from './views/modules.js';
import { renderLibrary } from './views/library.js';
import { renderSettings } from './views/settings.js';
import { openModule, closeModule, runningId, mayLeave, leaving } from './views/runner.js';
import { checkForAppUpdate } from './updates.js';
import { updateAll } from './actions.js';
import { toast, closeMenu } from './ui.js';
import { closeDrawer, isDrawerOpen, setCornerDot } from './drawer.js';
import { initDocs } from './docs.js';
import { initDrop } from './drop.js';

const stage = document.getElementById('stage');

function syncNativeWidgets() {
  if (!state.widgetSupport.native) return;
  // Home-screen widgets use the widget colours; each module's widgets may differ.
  const palette = { ...paletteOf('widgets'), modules: Object.fromEntries(state.installed.map((m) => [m.id, paletteOf(`widgets:${m.id}`)])) };
  invoke('widget_native_sync', { palette }).catch(console.error);
}

function applyTheme() {
  const app = paletteOf('app');
  applyPalette(app);
  if (state.info?.platform === 'android') invoke('system_bars_style', { dark: app.scheme === 'dark' }).catch(() => {});
  refreshThemes();
  restyleBoard();
  syncNativeWidgets();
}

function applyNav() {
  const corner = navMode() === 'corner';
  document.body.classList.toggle('nav-corner', corner);
  document.body.dataset.corner = state.settings.ui?.corner || 'top-left';
  setLayout({ compact: corner, corner: document.body.dataset.corner });
  if (!corner && isDrawerOpen()) closeDrawer();
}

function route() {
  const hash = location.hash || '#/modules';
  const [, name, arg] = hash.match(/^#\/([a-z]+)(?:\/([a-z0-9-]+))?/) || [];
  return { name: name || 'modules', arg };
}
window.__bfRoute = route;

function render() {
  if (leaving()) return;
  closeMenu();
  const r = route();
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === r.name || (r.name === 'run' && a.dataset.nav === 'modules');
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  if (r.name !== 'modules') releaseBoard();
  if (r.name === 'run' && r.arg) {
    openModule(stage, r.arg, { palette: () => paletteOf(`module:${r.arg}`) });
    return;
  }
  closeModule();
  if (r.name === 'library') renderLibrary(stage);
  else if (r.name === 'settings') renderSettings(stage, { applyTheme, applyNav, focusModule: r.arg });
  else renderModules(stage);
  if (r.name !== 'modules') stage.scrollTop = 0;
}

function drawChrome() {
  const n = updatesAvailable().length;
  const badge = document.getElementById('update-badge');
  badge.hidden = !n;
  badge.textContent = n;
  setCornerDot(n > 0);
  const i = state.info;
  document.getElementById('rail-foot').textContent = `Version ${i.version}${i.portable ? ', portable' : ''}`;
}

async function openPending() {
  const id = await invoke('take_launch_module').catch(() => null);
  if (id) { location.hash = `#/run/${id}`; return; }
  const r = await invoke('take_pending_route').catch(() => null);
  if (r) location.hash = r;
}

// The app never zooms as a page (pinching and Ctrl + scrolling belong to modules).
window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(t, (e) => e.preventDefault(), { passive: false, capture: true });
}

async function boot() {
  state.info = await invoke('app_info');
  // Android: status/navigation bar sizes (the native side also keeps them updated).
  if (state.info.platform === 'android') invoke('system_insets').catch(() => {});
  await loadSettings();
  document.body.classList.toggle('mobile', !!state.info.mobile);
  document.body.classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
  try { state.widgetSupport = await invoke('widget_support'); } catch { /* none */ }
  try { state.iconSupport = await invoke('app_icon_support'); } catch { /* none */ }
  applyTheme();
  applyNav();
  onSystemSchemeChange(() => state.settings.theme.mode === 'system' && applyTheme());
  window.addEventListener('resize', () => { if ((state.settings.ui?.nav || 'auto') === 'auto') applyNav(); });
  document.body.classList.add('beat');

  try { state.shortcutSupport = await invoke('shortcut_support'); } catch { /* none */ }
  await Promise.all([refreshInstalled(), refreshShortcuts()]);
  syncNativeWidgets();

  // Views that are not running a module re-render when data changes.
  subscribe((what) => {
    drawChrome();
    if (what === 'installed') syncNativeWidgets();
    if (what === 'settings' || what === 'update' || what === 'shortcuts') return;
    if (route().name !== 'run') render();
  });
  window.addEventListener('hashchange', async () => {
    const r = route(), id = runningId();
    if (!id || (r.name === 'run' && r.arg === id) || await mayLeave()) render();
  });
  drawChrome();
  render();
  // Computers: files from outside go to an idle window or a new one (src-tauri/src/windows.rs), so
  // every window says whether it runs a module; and it follows what the other windows change.
  const reportBusy = () => invoke('window_busy', { busy: route().name === 'run' }).catch(() => {});
  reportBusy();
  window.addEventListener('hashchange', reportBusy);
  window.addEventListener('focus', () => { refreshInstalledIfChanged().catch(() => {}); });
  await listen('settings-changed', (s) => { if (adoptSettings(s)) { applyTheme(); applyNav(); drawChrome(); } });

  await listen('module-progress', (p) => {
    if (state.progress[p.id]) { state.progress[p.id] = p; if (route().name === 'library') render(); }
  });
  await listen('launch-module', () => openPending());
  await listen('navigate', () => openPending());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) openPending(); });
  await openPending();
  // Files opened with BloodFlow (double-click, Open with, Share) go to their module.
  await initDocs();
  // Files dragged from the file manager onto this window (computers).
  await initDrop();

  // Background work after first paint.
  setTimeout(async () => {
    await refreshRegistry();
    drawChrome();
    const ups = updatesAvailable();
    if (ups.length && state.settings.modules.autoUpdate) await updateAll(ups);
    if (inTauri && state.settings.updates.checkOnStart) {
      const u = await checkForAppUpdate();
      if (u?.available) toast(`BloodFlow ${u.latest} is available. Open Settings to update.`);
    }
  }, 600);
}

boot().catch((e) => {
  console.error(e);
  stage.textContent = 'BloodFlow could not start: ' + (e?.message || e);
});
