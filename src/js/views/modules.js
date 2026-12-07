// Home: the widget board and the modules installed on this device.
import { h, icon, logoMark, showMenu, toast, errorText } from '../ui.js';
import { invoke } from '../api.js';
import { state, moduleIconUrl, moduleUrl, updatesAvailable, availableWidgets, widgetSpec, saveSettings, paletteOf } from '../state.js';
import { paletteVars } from '../theme.js';
import { removeModule, createShortcut, removeShortcut, shortcutLabel, installModule } from '../actions.js';
import { attach } from '../bridge.js';

// Widget iframes live in a slot that is only rebuilt when the board changes, so
// unrelated updates (a download finishing, a badge) do not reload them.
let slots = null; // { page, head, board, tilesHead, tiles }
let boardSig = '';
let boardFrames = []; // detach functions

/** Widget cards take the widget colours (Settings > Appearance > Colours for modules and widgets). */
function styleCard(card, moduleId) {
  for (const [k, v] of Object.entries(paletteVars(paletteOf(`widgets:${moduleId}`)))) card.style.setProperty(k, v);
}

export function restyleBoard() {
  document.querySelectorAll('.widget[data-module]').forEach((c) => styleCard(c, c.dataset.module));
}

/** Unload every widget on the board (called when leaving the home page). */
export function releaseBoard() {
  for (const d of boardFrames) d();
  boardFrames = [];
  boardSig = '';
  slots = null;
}

function boardEntries() {
  return (state.settings.widgets.board || []).map((b) => ({ ...b, spec: widgetSpec(b.module, b.widget) })).filter((b) => b.spec);
}

export function addToBoard(module, widget) {
  const board = state.settings.widgets.board;
  if (board.some((b) => b.module === module && b.widget === widget)) {
    toast('That widget is already on your board');
    return;
  }
  board.unshift({ module, widget });
  saveSettings();
  if (location.hash.startsWith('#/run/') || location.hash.startsWith('#/settings') || location.hash.startsWith('#/library')) location.hash = '#/modules';
  else rerender();
  toast('Widget added');
}

function removeFromBoard(module, widget) {
  state.settings.widgets.board = state.settings.widgets.board.filter((b) => !(b.module === module && b.widget === widget));
  saveSettings();
  rerender();
}

let rerender = () => {};

export async function putOnDesktop(module, widget) {
  try {
    await invoke('widget_desktop_open', { module, widget });
    toast('Widget placed on your desktop. Drag its top edge to move it.');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export async function pinToHomeScreen(module, widget) {
  try {
    const shown = await invoke('widget_native_pin', { module, widget });
    if (!shown) toast('Long-press your home screen, choose Widgets, then BloodFlow module.');
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export function widgetPlacementItems(m, w) {
  const items = [{ label: `Add “${w.name}” to the board`, icon: 'i-widget', action: () => addToBoard(m.id, w.id) }];
  if (state.widgetSupport.desktop) items.push({ label: `Put “${w.name}” on the desktop`, icon: 'i-desktop', action: () => putOnDesktop(m.id, w.id) });
  if (state.widgetSupport.native && w.native?.android?.type) items.push({ label: `Add “${w.name}” to the home screen`, icon: 'i-pin', action: () => pinToHomeScreen(m.id, w.id) });
  return items;
}

function widgetCard(entry) {
  const { module: m, widget: w } = entry.spec;
  const frame = h('iframe', {
    title: `${m.name}: ${w.name}`,
    src: moduleUrl(m.id, w.entry),
    sandbox: 'allow-scripts allow-same-origin',
    loading: 'lazy',
  });
  boardFrames.push(attach(frame, m, {
    palette: () => paletteOf(`widgets:${m.id}`),
    widget: { id: w.id, name: w.name, size: w.size, surface: 'board' },
    openModule: (id) => { location.hash = `#/run/${id}`; },
    openSettings: (id) => { location.hash = `#/settings/${id}`; },
  }));
  const menu = h('button', {
    class: 'icon-btn widget-menu',
    'aria-label': `Options for the ${w.name} widget`,
    onclick: (e) => {
      const items = [{ label: `Open ${m.name}`, icon: 'i-grid', action: () => (location.hash = `#/run/${m.id}`) }];
      if (state.widgetSupport.desktop) items.push({ label: 'Put on the desktop', icon: 'i-desktop', action: () => putOnDesktop(m.id, w.id) });
      if (state.widgetSupport.native && w.native?.android?.type) items.push({ label: 'Add to the home screen', icon: 'i-pin', action: () => pinToHomeScreen(m.id, w.id) });
      items.push('sep', { label: 'Remove from board', icon: 'i-trash', danger: true, action: () => removeFromBoard(m.id, w.id) });
      showMenu(e.currentTarget, items);
    },
  }, icon('i-more'));
  const card = h('div', { class: `widget ${w.size || 'small'}`, 'data-module': m.id }, frame, menu);
  styleCard(card, m.id);
  return card;
}

function addWidgetMenu(anchor) {
  const all = availableWidgets();
  const items = all.map(({ module: m, widget: w }) => ({ label: `${m.name}: ${w.name}`, icon: 'i-widget', action: () => addToBoard(m.id, w.id) }));
  showMenu(anchor, items);
}

export function renderModules(root) {
  rerender = () => renderModules(root);
  const mods = state.installed;

  if (!mods.length) {
    releaseBoard();
    root.replaceChildren(
      h('div', { class: 'page' },
        h('div', { class: 'empty' },
          logoMark('mark'),
          h('h2', {}, 'No modules yet'),
          h('p', {}, 'BloodFlow starts empty on purpose. Modules add the tools you choose, and each one only loads while you have it open.'),
          h('a', { class: 'btn primary', href: '#/library' }, icon('i-library'), 'Browse the library'))));
    return;
  }

  if (!slots || !slots.page.isConnected) {
    releaseBoard();
    slots = { head: h('div'), board: h('div'), tilesHead: h('div'), tiles: h('div') };
    slots.page = h('div', { class: 'page' }, slots.head, slots.board, slots.tilesHead, slots.tiles);
    root.replaceChildren(slots.page);
  }

  // ---- head
  const updates = updatesAvailable();
  const widgetsAvailable = availableWidgets().length > 0;
  slots.head.replaceChildren(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', {}, 'Modules'),
        h('p', {}, mods.length === 1 ? '1 module on this device.' : `${mods.length} modules on this device.`)),
      h('div', { class: 'row' },
        widgetsAvailable ? h('button', { class: 'btn', onclick: (e) => addWidgetMenu(e.currentTarget) }, icon('i-widget'), 'Add widget') : null,
        updates.length
          ? h('a', { class: 'btn', href: '#/library' }, icon('i-reload'), updates.length === 1 ? '1 update ready' : `${updates.length} updates ready`)
          : h('a', { class: 'btn', href: '#/library' }, icon('i-library'), 'Get more modules'))));

  // ---- widget board (rebuilt only when it changes)
  const entries = boardEntries();
  const sig = JSON.stringify(entries.map((e) => [e.module, e.widget, e.spec.module.version]));
  if (sig !== boardSig) {
    for (const d of boardFrames) d();
    boardFrames = [];
    boardSig = sig;
    slots.board.replaceChildren(...(entries.length
      ? [h('div', { class: 'board-head' }, h('h2', {}, 'Widgets')), h('div', { class: 'board' }, entries.map(widgetCard))]
      : []));
  }
  slots.tilesHead.replaceChildren(entries.length ? h('div', { class: 'tiles-head' }, h('h2', {}, 'Your modules')) : '');

  // ---- module tiles
  const grid = h('div', { class: 'tiles' });
  for (const m of mods) {
    const remote = updates.find((u) => u.id === m.id);
    const menuBtn = h('button', {
      class: 'icon-btn tile-menu',
      'aria-label': `Options for ${m.name}`,
      onclick: (e) => {
        e.stopPropagation();
        const items = [{ label: 'Open', icon: 'i-grid', action: () => (location.hash = `#/run/${m.id}`) }];
        if (remote) items.push({ label: `Update to ${remote.version}`, icon: 'i-reload', action: () => installModule(remote) });
        for (const w of m.widgets || []) items.push(...widgetPlacementItems(m, w));
        if (m.settings?.length) items.push({ label: 'Settings', icon: 'i-gear', action: () => (location.hash = `#/settings/${m.id}`) });
        if (state.shortcutSupport.supported) {
          items.push(state.shortcuts[m.id]?.length && state.shortcutSupport.kind === 'desktop'
            ? { label: 'Remove shortcut', icon: 'i-pin', action: () => removeShortcut(m.id) }
            : { label: shortcutLabel(), icon: 'i-pin', action: () => createShortcut(m.id) });
        }
        items.push('sep', { label: 'Remove module', icon: 'i-trash', danger: true, action: () => removeModule(m) });
        showMenu(e.currentTarget, items);
      },
    }, icon('i-more'));
    grid.append(
      h('div', {
        class: 'tile',
        role: 'link',
        tabindex: '0',
        'aria-label': `Open ${m.name}`,
        onclick: () => (location.hash = `#/run/${m.id}`),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = `#/run/${m.id}`; } },
      },
      h('img', { src: moduleIconUrl(m), alt: '', loading: 'lazy' }),
      h('span', { class: 'tile-name' }, m.name),
      h('span', { class: 'tile-meta' }, remote ? `${m.version}, update ready` : m.version),
      menuBtn));
  }
  slots.tiles.replaceChildren(grid);
}
