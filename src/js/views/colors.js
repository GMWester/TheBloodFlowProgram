// Colour editors: the app's custom palette and per-area palettes for modules and widgets.
// Every area follows its parent until the user changes it, and any single colour can
// follow the parent, have its own value, or stay identical to another colour.
import { h, toast } from '../ui.js';
import { state, saveSettings } from '../state.js';
import { PALETTES, CUSTOM_FIELDS, THEME_MODES, isHex, scopeRaw, scopeParent, resolvePalette, contrast } from '../theme.js';

const label = (key) => CUSTOM_FIELDS.find(([k]) => k === key)?.[1] || key;

export function scopeName(scope) {
  if (scope === 'app') return 'the app';
  if (scope === 'modules') return 'all modules';
  if (scope === 'widgets') return 'all widgets';
  const id = scope.split(':')[1];
  const m = state.installed.find((x) => x.id === id);
  const name = m?.name || id;
  return scope.startsWith('module:') ? name : `${name} widgets`;
}

function cfgFor(scope) {
  const t = state.settings.theme;
  if (scope === 'app') return { colors: (t.custom ||= {}) };
  t.scopes ||= {};
  return t.scopes[scope] || { base: 'inherit', colors: {} };
}

function store(scope, cfg) {
  const t = state.settings.theme;
  if (scope === 'app') { t.custom = cfg.colors; return; }
  const empty = (!cfg.base || cfg.base === 'inherit') && !Object.keys(cfg.colors || {}).length;
  if (empty) delete t.scopes[scope];
  else t.scopes[scope] = cfg;
}

function miniPreview(p) {
  return h('div', { class: 'preview', style: `background:${p.bg};height:3.75rem` },
    h('div', { class: 'p-rail', style: `background:${p.surface};border-right:1px solid ${p.border}` },
      h('i', { style: `background:${p.accent};width:70%` }), h('i', { style: `background:${p.muted};width:85%;opacity:.6` })),
    h('div', { class: 'p-main', style: 'grid-template-columns:1fr' },
      h('i', { style: `background:${p.surface};border-color:${p.border};--dot:${p.accent2};display:flex;align-items:center;color:${p.text};font-size:11px;font-weight:600;padding-left:4px` }, 'Aa')));
}

/** Editor for one colour scope. onChange() re-applies themes everywhere. */
export function colourEditor(scope, onChange) {
  const root = h('div', { class: 'custom-editor' });
  const draw = () => {
    const theme = state.settings.theme;
    const cfg = cfgFor(scope);
    const resolved = scopeRaw(theme, scope);
    const parentName = scope === 'app' ? null : scopeName(scopeParent(scope));
    const commit = (next) => { store(scope, next); saveSettings(); onChange(); draw(); };

    const baseRow = scope === 'app'
      ? h('div', { class: 'row' },
          h('span', { class: 'small muted' }, 'Start from'),
          ...['light', 'dark', 'oled'].map((m) => h('button', { class: 'btn', onclick: () => commit({ colors: { ...PALETTES[m] } }) }, THEME_MODES.find((t) => t.id === m).label)))
      : h('div', { class: 'row' },
          h('label', { class: 'small muted', for: `base-${scope}` }, 'Start from'),
          h('select', {
            class: 'input', id: `base-${scope}`, style: 'max-width:16rem',
            onchange: (e) => commit({ ...cfg, base: e.target.value }),
          }, [['inherit', `Same as ${parentName}`], ['light', 'Light'], ['dark', 'Dark'], ['oled', 'OLED black']].map(([v, t]) => h('option', { value: v, selected: (cfg.base || 'inherit') === v || null }, t))));

    const rows = CUSTOM_FIELDS.map(([key, text]) => {
      const raw = cfg.colors?.[key];
      const mode = isHex(raw) ? 'own' : typeof raw === 'string' && raw.startsWith('=') ? raw : scope === 'app' ? 'own' : 'inherit';
      const color = h('input', { type: 'color', value: resolved[key], 'aria-label': text, disabled: mode !== 'own' || null });
      color.addEventListener('input', () => {
        cfg.colors = { ...(cfg.colors || {}), [key]: color.value };
        store(scope, cfg);
        saveSettings();
        onChange();
      });
      color.addEventListener('change', draw);
      const options = [
        ...(scope === 'app' ? [] : [['inherit', `Same as ${parentName}`]]),
        ['own', 'Own colour'],
        ...CUSTOM_FIELDS.filter(([k]) => k !== key).map(([k, t]) => [`=${k}`, `Same as ${t.toLowerCase()}`]),
      ];
      const select = h('select', {
        class: 'input', 'aria-label': `${text} source`,
        onchange: (e) => {
          const v = e.target.value;
          const colors = { ...(cfg.colors || {}) };
          if (v === 'inherit') delete colors[key];
          else if (v === 'own') colors[key] = resolved[key];
          else colors[key] = v;
          commit({ ...cfg, colors });
        },
      }, options.map(([v, t]) => h('option', { value: v, selected: v === mode || null }, t)));
      return h('div', { class: 'swatch colour-row' }, color, h('span', {}, text), select);
    });

    const p = resolvePalette(resolved, 'custom');
    const ratio = contrast(p.text, p.bg);
    root.replaceChildren(
      baseRow,
      h('div', { class: 'swatches colour-rows' }, rows),
      h('div', { class: 'row', style: 'align-items:flex-start' },
        h('div', { style: 'width:9rem' }, miniPreview(p)),
        h('div', { class: 'small', style: 'flex:1;display:grid;gap:0.5rem' },
          ratio < 4.5 ? h('p', { style: 'color:var(--danger)' }, `Text contrast is ${ratio.toFixed(1)}:1. Aim for at least 4.5:1 so text stays readable.`) : h('p', { class: 'muted' }, `Text contrast ${ratio.toFixed(1)}:1.`),
          scope === 'app' ? null : h('div', {}, h('button', { class: 'btn quiet', onclick: () => commit({ base: 'inherit', colors: {} }) }, `Reset to ${parentName}`)))));
  };
  draw();
  return root;
}

/** Picker + editor for the module and widget areas. */
export function scopedColours(onChange) {
  const scopes = [
    ['modules', 'All modules'],
    ...state.installed.map((m) => [`module:${m.id}`, `Module: ${m.name}`]),
    ['widgets', 'All widgets'],
    ...state.installed.filter((m) => m.widgets?.length).map((m) => [`widgets:${m.id}`, `Widgets: ${m.name}`]),
  ];
  let current = scopes[0][0];
  const slot = h('div');
  const custom = (s) => !!state.settings.theme.scopes?.[s];
  const select = h('select', { class: 'input', 'aria-label': 'Area to colour', style: 'max-width:20rem' });
  const fill = () => select.replaceChildren(...scopes.map(([v, t]) => h('option', { value: v, selected: v === current || null }, custom(v) ? `${t} (custom)` : t)));
  select.addEventListener('change', () => { current = select.value; drawEditor(); });
  const drawEditor = () => slot.replaceChildren(colourEditor(current, () => { onChange(); fill(); }));
  fill();
  drawEditor();
  return h('details', { class: 'mod-group' },
    h('summary', {}, h('span', {}, 'Colours for modules and widgets'), h('span', { class: 'count' }, Object.keys(state.settings.theme.scopes || {}).length ? 'customised' : 'same as the app')),
    h('div', { class: 'mod-body', style: 'display:grid;gap:0.875rem;padding-top:0.875rem' },
      h('p', { class: 'small muted' }, 'Each area follows the one above it until you change it: the app, then all modules, then one module. Widgets work the same way, separately from modules. Any colour can follow its parent, use its own value, or match another colour.'),
      select,
      slot));
}

/** Whole colour setup as shareable text. */
export function themeCode() {
  const t = state.settings.theme;
  return JSON.stringify({ custom: t.custom, scopes: t.scopes || {} }, null, 2);
}

export function applyThemeCode(text) {
  const parsed = JSON.parse(text);
  const clean = (colors) => Object.fromEntries(Object.entries(colors || {}).filter(([k, v]) => CUSTOM_FIELDS.some(([f]) => f === k) && (isHex(v) || (typeof v === 'string' && /^=[a-z0-9]+$/i.test(v)))));
  const custom = clean(parsed.custom || parsed);
  if (!Object.keys(custom).length && !parsed.scopes) throw new Error('No colours found');
  const t = state.settings.theme;
  if (Object.keys(custom).length) t.custom = { ...t.custom, ...custom };
  if (parsed.scopes && typeof parsed.scopes === 'object') {
    t.scopes = {};
    for (const [scope, cfg] of Object.entries(parsed.scopes)) {
      if (!/^(modules|widgets|module:[a-z0-9-]+|widgets:[a-z0-9-]+)$/.test(scope)) continue;
      t.scopes[scope] = { base: ['inherit', 'light', 'dark', 'oled'].includes(cfg?.base) ? cfg.base : 'inherit', colors: clean(cfg?.colors) };
    }
  }
  saveSettings();
  toast('Theme applied');
}
