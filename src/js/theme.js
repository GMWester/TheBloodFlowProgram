// Themes: system, light, dark (neutral grey), OLED (true black) and custom colours.
// The resolved palette is applied to the app and sent to open modules.

export const PALETTES = {
  light: { bg: '#f2f2f3', surface: '#ffffff', surface2: '#e7e7ea', text: '#161616', muted: '#5b5b63', border: '#d5d5da', accent: '#9a0202', accent2: '#e85d00' },
  dark: { bg: '#262626', surface: '#2f2f2f', surface2: '#3a3a3a', text: '#ececec', muted: '#a8a8a8', border: '#474747', accent: '#9a0202', accent2: '#ff6b00' },
  oled: { bg: '#000000', surface: '#000000', surface2: '#151515', text: '#f2f2f2', muted: '#9d9d9d', border: '#2a2a2a', accent: '#9a0202', accent2: '#ff6b00' },
};

export const THEME_MODES = [
  { id: 'system', label: 'Match system' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'oled', label: 'OLED black' },
  { id: 'custom', label: 'Custom' },
];

export const CUSTOM_FIELDS = [
  ['bg', 'Background'],
  ['surface', 'Panels and cards'],
  ['surface2', 'Hover and raised'],
  ['text', 'Text'],
  ['muted', 'Secondary text'],
  ['border', 'Lines'],
  ['accent', 'Accent'],
  ['accent2', 'Highlight and focus'],
];

const HEX = /^#([0-9a-f]{6})$/i;
export const isHex = (v) => typeof v === 'string' && HEX.test(v);

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function toHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}
function mix(a, b, t) {
  const A = rgb(a), B = rgb(b);
  return toHex(A.map((v, i) => v + (B[i] - v) * t));
}
export function luminance(hex) {
  const c = rgb(hex).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Fill gaps and derive helper colours so any custom palette stays readable. */
export function resolvePalette(base, mode) {
  const p = { ...PALETTES.dark, ...Object.fromEntries(Object.entries(base || {}).filter(([, v]) => isHex(v))) };
  const scheme = luminance(p.bg) > 0.35 ? 'light' : 'dark';
  // Accent as text must stay legible on the background.
  let accentText = p.accent;
  for (let i = 0; i < 10 && contrast(accentText, p.bg) < 4.5; i++) {
    accentText = mix(accentText, scheme === 'dark' ? '#ffffff' : '#000000', 0.18);
  }
  const onAccent = contrast('#ffffff', p.accent) >= contrast('#000000', p.accent) ? '#ffffff' : '#000000';
  return {
    ...p,
    accentText,
    onAccent,
    danger: scheme === 'dark' ? '#ff5a52' : '#c4141a',
    success: scheme === 'dark' ? '#46c07a' : '#1f8a4c',
    scheme,
    mode,
  };
}

// ---------------------------------------------------------------- colour scopes
// The app has one palette. Modules and widgets can each follow it or get their own:
//   app -> modules -> module:<id>
//   app -> widgets -> widgets:<id>   (the widgets of one module)
// A scope config is { base: 'inherit' | 'light' | 'dark' | 'oled', colors: { key: '#rrggbb' | '=otherKey' } }.
// A missing colour follows the parent scope; '=bg' keeps it identical to another colour.

export function scopeParent(scope) {
  if (scope === 'modules' || scope === 'widgets') return 'app';
  if (scope.startsWith('module:')) return 'modules';
  if (scope.startsWith('widgets:')) return 'widgets';
  return null;
}

export function applyColors(base, colors) {
  const out = { ...base };
  for (const [k] of CUSTOM_FIELDS) if (isHex(colors?.[k])) out[k] = colors[k];
  // Links ('=key') may point at other links; a few passes settle chains.
  for (let pass = 0; pass < 4; pass++) {
    for (const [k] of CUSTOM_FIELDS) {
      const v = colors?.[k];
      if (typeof v === 'string' && v.startsWith('=') && out[v.slice(1)]) out[k] = out[v.slice(1)];
    }
  }
  return out;
}

function appRaw(theme) {
  const mode = theme?.mode || 'system';
  if (mode === 'custom') return applyColors(PALETTES.dark, theme.custom || {});
  if (mode === 'system') return { ...(matchMedia('(prefers-color-scheme: dark)').matches ? PALETTES.dark : PALETTES.light) };
  return { ...(PALETTES[mode] || PALETTES.dark) };
}

/** Unresolved colours of a scope (the 8 editable keys). */
export function scopeRaw(theme, scope) {
  if (!scope || scope === 'app') return appRaw(theme);
  const parent = scopeRaw(theme, scopeParent(scope));
  const cfg = theme?.scopes?.[scope];
  if (!cfg) return parent;
  const base = cfg.base && PALETTES[cfg.base] ? { ...PALETTES[cfg.base] } : parent;
  return applyColors(base, cfg.colors || {});
}

export function paletteForScope(theme, scope = 'app') {
  const own = scope === 'app' ? theme?.mode || 'system' : theme?.scopes?.[scope] ? 'custom' : theme?.mode || 'system';
  return resolvePalette(scopeRaw(theme, scope), own);
}

export function paletteFor(themeSettings) {
  return paletteForScope(themeSettings, 'app');
}

/** CSS custom properties for a palette (used on :root and on widget cards). */
export function paletteVars(p) {
  return {
    '--bg': p.bg, '--surface': p.surface, '--surface-2': p.surface2, '--text': p.text, '--muted': p.muted,
    '--border': p.border, '--accent': p.accent, '--accent-text': p.accentText, '--on-accent': p.onAccent,
    '--accent-2': p.accent2, '--danger': p.danger, '--success': p.success,
  };
}

export function applyPalette(p) {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(paletteVars(p))) root.style.setProperty(k, v);
  root.style.colorScheme = p.scheme;
  root.dataset.theme = p.mode;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', p.scheme);
}

export function onSystemSchemeChange(fn) {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', fn);
}
