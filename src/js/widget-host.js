// Desktop widget window: hosts one module widget in a small borderless window.
import { invoke, listen } from './api.js';
import { state, moduleUrl } from './state.js';
import { paletteForScope, applyPalette } from './theme.js';
import { attach, refreshThemes } from './bridge.js';
import { toast, errorText } from './ui.js';

const ctx = window.__BLOODFLOW_WIDGET__ || {};
let palette = null;

function theme(settings) {
  // Desktop widgets use the widget colours of their module.
  palette = paletteForScope(settings?.theme || {}, `widgets:${ctx.module}`);
  applyPalette(palette);
  refreshThemes();
}

async function boot() {
  state.info = await invoke('app_info');
  theme(await invoke('settings_load'));
  await listen('settings-changed', (s) => theme(s));

  const mods = await invoke('modules_installed');
  const m = mods.find((x) => x.id === ctx.module);
  const w = m?.widgets?.find((x) => x.id === ctx.widget);
  const body = document.getElementById('wh-body');
  document.getElementById('wh-title').textContent = m && w ? `${m.name}: ${w.name}` : 'Widget';
  document.getElementById('wh-close').addEventListener('click', () => invoke('widget_desktop_close', { label: ctx.label }));
  document.getElementById('wh-open').addEventListener('click', () => invoke('open_module_in_main', { id: ctx.module }));

  const layerBtn = document.getElementById('wh-layer');
  const records = await invoke('widget_desktop_list');
  let layer = records[ctx.label]?.layer || 'bottom';
  const drawLayer = () => {
    layerBtn.setAttribute('aria-pressed', String(layer === 'top'));
    layerBtn.title = layer === 'top' ? 'Stop keeping above other windows' : 'Keep above other windows';
  };
  drawLayer();
  layerBtn.addEventListener('click', async () => {
    layer = layer === 'top' ? 'bottom' : 'top';
    try { await invoke('widget_desktop_layer', { label: ctx.label, layer }); drawLayer(); } catch (e) { toast(errorText(e), 'error'); }
  });

  if (!m || !w) {
    body.innerHTML = '<div class="wh-missing">This widget is no longer installed. Remove it with ×.</div>';
    return;
  }
  const frame = document.createElement('iframe');
  frame.title = `${m.name}: ${w.name}`;
  frame.sandbox = 'allow-scripts allow-same-origin';
  frame.src = moduleUrl(m.id, w.entry);
  attach(frame, m, {
    palette: () => palette,
    widget: { id: w.id, name: w.name, size: w.size, surface: 'desktop' },
    openModule: (id) => invoke('open_module_in_main', { id }),
    openSettings: (id) => invoke('navigate_main', { route: `#/settings/${id}` }),
  });
  body.append(frame);
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('wh-body').textContent = 'Widget could not start: ' + (e?.message || e);
});
