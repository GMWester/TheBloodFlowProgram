#!/usr/bin/env node
// Check a module folder before publishing it.
//   node scripts/validate-module.mjs <module folder>
// Exit code 0 = valid. Mirrors the checks the app runs when installing.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, normalize, isAbsolute } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/validate-module.mjs <module folder>');
  process.exit(1);
}
const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

let manifest = null;
try {
  manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
} catch (e) {
  fail(`manifest.json missing or not valid JSON (${e.message})`);
}

const safe = (p) => typeof p === 'string' && p.length > 0 && !isAbsolute(p) && !normalize(p).split(/[\\/]/).includes('..');

if (manifest) {
  const { id, name, version, entry = 'index.html', icon = 'icon.svg', license, minAppVersion } = manifest;
  if (!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(id || '')) fail('id must be 2-48 chars: lowercase letters, digits, dashes (not at the ends)');
  if (!name || !String(name).trim()) fail('name is required');
  if (name && !/blood|bleed/i.test(name)) fail('name must contain "Blood" or "Bleed" (project naming rule)');
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(version || '')) fail('version must be semantic: MAJOR.MINOR.PATCH');
  if (!safe(entry)) fail('entry must be a relative path inside the module');
  else if (!existsSync(join(dir, entry))) fail(`entry file ${entry} does not exist`);
  if (!safe(icon)) fail('icon must be a relative path inside the module');
  else if (!existsSync(join(dir, icon))) fail(`icon file ${icon} does not exist`);
  else if (!icon.endsWith('.svg')) warn('icon should be an SVG so shortcuts render sharply');
  if (license !== 'GPL-2.0-only' && license !== 'GPL-2.0-or-later') fail('license must be "GPL-2.0-only" or "GPL-2.0-or-later"');
  if (!existsSync(join(dir, 'LICENSE'))) fail('LICENSE file (GNU GPL v2.0 text) is missing');
  if (minAppVersion && !/^\d+\.\d+\.\d+/.test(minAppVersion)) fail('minAppVersion must be semantic');
  if (!manifest.description) warn('description is empty; the library shows it to users');

  // widgets: [{ id, name, entry, size: small|wide|large, native: { android: { type: clock|text|countdown } } }]
  if (manifest.widgets !== undefined) {
    if (!Array.isArray(manifest.widgets)) fail('widgets must be an array');
    else {
      const ids = new Set();
      for (const w of manifest.widgets) {
        const where = `widget "${w?.id}"`;
        if (!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(w?.id || '')) fail(`${where}: id must be 2-48 lowercase letters, digits or dashes`);
        if (ids.has(w?.id)) fail(`${where}: id is used twice`);
        ids.add(w?.id);
        if (!w?.name) fail(`${where}: name is required`);
        if (!safe(w?.entry)) fail(`${where}: entry must be a relative path`);
        else if (!existsSync(join(dir, w.entry))) fail(`${where}: entry file ${w.entry} does not exist`);
        if (w?.size && !['small', 'wide', 'large'].includes(w.size)) fail(`${where}: size must be small, wide or large`);
        const t = w?.native?.android?.type;
        if (t !== undefined && !['clock', 'text', 'countdown', 'image'].includes(t)) fail(`${where}: native.android.type must be clock, text, countdown or image`);
      }
    }
  }

  // settings: [{ key, type: toggle|select|number|text|color, label, description, default, ... }]
  if (manifest.settings !== undefined) {
    if (!Array.isArray(manifest.settings)) fail('settings must be an array');
    else {
      const keys = new Set();
      for (const d of manifest.settings) {
        const where = `setting "${d?.key}"`;
        if (!/^[A-Za-z0-9_.-]{1,48}$/.test(d?.key || '')) fail(`${where}: key must be 1-48 letters, digits, _ . or -`);
        if (keys.has(d?.key)) fail(`${where}: key is used twice`);
        keys.add(d?.key);
        if (!['toggle', 'select', 'number', 'text', 'color'].includes(d?.type)) fail(`${where}: type must be toggle, select, number, text or color`);
        if (!d?.label) fail(`${where}: label is required`);
        if (d?.default === undefined) warn(`${where}: no default value`);
        if (d?.type === 'select' && !(Array.isArray(d.options) && d.options.length)) fail(`${where}: select needs options`);
        if (d?.type === 'select' && Array.isArray(d.options) && d.default !== undefined && !d.options.some((o) => (typeof o === 'object' ? o.value : o) === d.default)) fail(`${where}: default is not one of the options`);
        if (d?.type === 'toggle' && d.default !== undefined && typeof d.default !== 'boolean') fail(`${where}: toggle default must be true or false`);
        if (d?.type === 'number' && d.default !== undefined && typeof d.default !== 'number') fail(`${where}: number default must be a number`);
        if (d?.type === 'color' && d.default !== undefined && !/^#[0-9a-f]{6}$/i.test(d.default)) fail(`${where}: color default must be #rrggbb`);
      }
    }
  }
  if (existsSync(join(dir, entry))) {
    const html = readFileSync(join(dir, entry), 'utf8');
    if (!html.includes('/_sdk/bloodflow.js')) warn('entry does not load /_sdk/bloodflow.js (no storage, theme or toasts)');
    if (/https?:\/\/[^"']+\.(js|css)["']/.test(html)) warn('entry loads scripts/styles from the internet; bundle them so the module works offline');
  }
}

let size = 0;
const walk = (d) => {
  for (const e of readdirSync(d)) {
    if (e === '.git') continue;
    const p = join(d, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p); else size += st.size;
  }
};
if (existsSync(dir)) walk(dir);
if (size > 50 * 1024 * 1024) warn(`module is ${(size / 1048576).toFixed(1)} MB; keep modules small`);

for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`error:   ${e}`);
if (errors.length) {
  console.log(`\n${errors.length} error(s). Fix them before publishing.`);
  process.exit(1);
}
console.log(`OK: ${manifest.name} ${manifest.version} (${(size / 1024).toFixed(0)} KB)`);
