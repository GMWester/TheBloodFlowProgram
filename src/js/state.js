// App-wide state: settings (persisted by the backend), installed modules, registry.
import { invoke } from './api.js';
import { PALETTES, paletteForScope } from './theme.js';

export const DEFAULT_SETTINGS = {
  // scopes: per-area colours, see theme.js (modules, module:<id>, widgets, widgets:<id>)
  theme: { mode: 'system', custom: { ...PALETTES.dark }, scopes: {} },
  modules: { autoShortcut: true, autoUpdate: false, registryUrl: '' },
  updates: { checkOnStart: true },
  // nav: 'auto' (corner button on phones/tablets and narrow windows), 'sidebar' or 'corner'
  ui: { nav: 'auto', corner: 'top-left' },
  // Widgets placed on the in-app board: [{ module, widget }]
  widgets: { board: [] },
  // App icon style: 'dark', 'light', 'oled' or 'clear' (see-through)
  appIcon: 'dark',
  // files.register: tell Windows/Linux which files BloodFlow opens (null = default: yes,
  // except portable copies); files.defaults: extension -> module id that opens it
  files: { register: null, defaults: {} },
};

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) out[k] = k in base ? merge(base[k], v) : v;
  return out;
}

const listeners = new Set();
export const state = {
  info: null,
  settings: structuredClone(DEFAULT_SETTINGS),
  installed: [],
  registry: null,       // array once loaded
  registryError: null,
  registryLoading: false,
  progress: {},         // id -> {stage, received, total}
  shortcuts: {},        // id -> [paths]
  shortcutSupport: { supported: false, kind: 'none' },
  widgetSupport: { desktop: false, native: false, nativeKind: 'none' },
  iconSupport: { supported: false, kind: 'none', transparent: false },
  update: null,
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function notify(what) {
  for (const fn of listeners) fn(what);
}

export async function loadSettings() {
  const saved = await invoke('settings_load');
  const fresh = !saved || Object.keys(saved).length === 0;
  state.settings = merge(structuredClone(DEFAULT_SETTINGS), saved || {});
  // Portable copies leave no traces by default: no shortcuts unless switched on.
  if (fresh && state.info?.portable) state.settings.modules.autoShortcut = false;
  return state.settings;
}

let saveTimer = null;
export function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => invoke('settings_save', { settings: state.settings }).catch(console.error), 150);
  notify('settings');
}

export async function refreshInstalled() {
  state.installed = await invoke('modules_installed');
  notify('installed');
  return state.installed;
}

export async function refreshShortcuts() {
  try { state.shortcuts = await invoke('shortcut_list'); } catch { state.shortcuts = {}; }
  notify('shortcuts');
}

export function registryUrl() {
  return state.settings.modules.registryUrl?.trim() || null;
}

export async function refreshRegistry() {
  state.registryLoading = true;
  state.registryError = null;
  notify('registry');
  try {
    state.registry = await invoke('registry_fetch', { url: registryUrl() });
  } catch (e) {
    state.registryError = typeof e === 'string' ? e : e?.message || String(e);
  } finally {
    state.registryLoading = false;
    notify('registry');
  }
  return state.registry;
}

export function installedById(id) {
  return state.installed.find((m) => m.id === id);
}

export function cmpVersion(a, b) {
  const pa = String(a || '0').replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

export function updatesAvailable() {
  if (!state.registry) return [];
  return state.registry.filter((r) => {
    const local = installedById(r.id);
    return local && r.version && r.compatible && cmpVersion(r.version, local.version) > 0;
  });
}

export function moduleUrl(id, path = '') {
  return `${state.info.moduleBaseUrl}/${id}/${path}`;
}

export function moduleIconUrl(m) {
  return moduleUrl(m.id, m.icon || 'icon.svg');
}

/** Every widget offered by the installed modules: [{ module, widget, spec }]. */
export function availableWidgets() {
  const out = [];
  for (const m of state.installed) for (const w of m.widgets || []) out.push({ module: m, widget: w });
  return out;
}

export function widgetSpec(moduleId, widgetId) {
  const m = installedById(moduleId);
  const w = m?.widgets?.find((x) => x.id === widgetId);
  return m && w ? { module: m, widget: w } : null;
}

export function navMode() {
  const pref = state.settings.ui?.nav || 'auto';
  if (pref === 'sidebar' || pref === 'corner') return pref;
  return state.info?.mobile || window.innerWidth < 820 ? 'corner' : 'sidebar';
}

/** Resolved palette for a colour scope: 'app', 'modules', 'module:<id>', 'widgets', 'widgets:<id>'. */
export function paletteOf(scope) {
  return paletteForScope(state.settings.theme, scope);
}
