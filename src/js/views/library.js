// Library: modules available to download, with install / update / remove.
import { h, icon, formatBytes } from '../ui.js';
import { state, refreshRegistry, installedById, cmpVersion, updatesAvailable } from '../state.js';
import { installModule, removeModule, updateAll, isBusy } from '../actions.js';

let query = '';

export function renderLibrary(root) {
  if (!state.registry && !state.registryLoading && !state.registryError) refreshRegistry();

  const page = h('div', { class: 'page' });
  const updates = updatesAvailable();
  page.append(
    h('div', { class: 'page-head' },
      h('div', {},
        h('h1', {}, 'Library'),
        h('p', {}, 'Every module is optional. Install one and it appears on your Modules page.')),
      h('div', { class: 'row' },
        updates.length ? h('button', { class: 'btn primary', onclick: () => updateAll(updates) }, icon('i-reload'), updates.length === 1 ? 'Update 1 module' : `Update ${updates.length} modules`) : null,
        h('button', { class: 'btn', onclick: () => refreshRegistry(), disabled: state.registryLoading }, icon('i-reload'), state.registryLoading ? 'Checking' : 'Check again'))));

  if (state.registryError && !state.registry) {
    page.append(h('div', { class: 'notice' },
      h('p', {}, h('strong', {}, 'The module library could not be reached.')),
      h('p', { class: 'muted' }, state.registryError),
      h('p', { class: 'muted' }, 'Check your internet connection, then choose Check again.')));
    root.replaceChildren(page);
    return;
  }
  if (!state.registry) {
    page.append(h('div', { class: 'row muted' }, h('div', { class: 'progress indeterminate' }, h('i')), 'Loading the library'));
    root.replaceChildren(page);
    return;
  }

  const input = h('input', {
    class: 'input', type: 'search', placeholder: 'Search modules', value: query, 'aria-label': 'Search modules',
    oninput: (e) => { query = e.target.value; drawList(); },
  });
  page.append(h('div', { class: 'lib-tools' }, h('label', { class: 'search' }, icon('i-search'), input)));
  const list = h('ul', { class: 'lib-list' });
  page.append(list);

  function drawList() {
    const q = query.trim().toLowerCase();
    const items = state.registry.filter((r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || r.id.includes(q));
    list.replaceChildren(...items.map(row));
    if (!items.length) list.append(h('li', { class: 'lib-item' }, h('span'), h('p', { class: 'muted' }, q ? `No module matches “${query}”.` : 'The library is empty right now.')));
  }
  drawList();
  root.replaceChildren(page);
  if (query) { input.focus(); input.setSelectionRange(query.length, query.length); }
}

function row(r) {
  const local = installedById(r.id);
  const newer = local && r.version && cmpVersion(r.version, local.version) > 0;
  const prog = state.progress[r.id];
  let actions;
  if (prog || isBusy(r.id)) {
    const pct = prog?.total ? Math.round((prog.received / prog.total) * 100) : null;
    actions = h('div', { class: 'row muted small' },
      h('div', { class: 'progress' + (pct === null ? ' indeterminate' : '') }, h('i', { style: pct === null ? '' : `width:${pct}%` })),
      prog?.stage === 'extract' ? 'Installing' : prog?.received ? formatBytes(prog.received) : 'Starting');
  } else if (r.error && !r.version) {
    actions = h('span', { class: 'small muted' }, 'Unavailable');
  } else if (!r.compatible) {
    actions = h('span', { class: 'small muted' }, `Needs app ${r.manifest?.minAppVersion}`);
  } else if (!local) {
    actions = h('button', { class: 'btn primary', onclick: () => installModule(r) }, 'Install');
  } else {
    actions = [
      newer ? h('button', { class: 'btn primary', onclick: () => installModule(r) }, 'Update') : null,
      h('a', { class: 'btn', href: `#/run/${r.id}` }, 'Open'),
      h('button', { class: 'icon-btn', 'aria-label': `Remove ${r.name}`, title: 'Remove', onclick: () => removeModule(local) }, icon('i-trash')),
    ];
  }
  return h('li', { class: 'lib-item' },
    h('img', { src: r.iconUrl, alt: '', loading: 'lazy', onerror: (e) => { e.target.src = 'assets/logo.svg'; } }),
    h('div', {},
      h('h3', {}, r.name),
      r.description ? h('p', { class: 'desc' }, r.description) : null,
      r.manifest?.permissions?.includes('java') ? h('p', { class: 'ver' }, 'Can run programs (Java) on this computer, after asking you') : null,
      h('p', { class: 'ver' },
        local ? (newer ? h('span', {}, `Installed ${local.version}, `, h('strong', {}, `${r.version} available`)) : `Installed ${local.version}`) : r.version ? `Version ${r.version}` : r.error || '')),
    h('div', { class: 'lib-actions' }, actions));
}
