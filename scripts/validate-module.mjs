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
  // permissions: features the module asks for (shown to users; camera/microphone/screen also
  // unlock those browser features in the module frame)
  const PERMS = ['network', 'location', 'camera', 'microphone', 'screen', 'media', 'files', 'java'];
  if (manifest.permissions !== undefined) {
    if (!Array.isArray(manifest.permissions)) fail('permissions must be an array');
    else for (const p of manifest.permissions) if (!PERMS.includes(p)) warn(`permission "${p}" is unknown (known: ${PERMS.join(', ')})`);
  }
  // fileTypes: [{ id, name, extensions: ['bgsi'], mime, icon, role: editor|viewer, preview: 'png' }]
  const extOk = (e) => /^[a-z0-9]{1,16}$/.test(e || '');
  if (manifest.fileTypes !== undefined) {
    if (!Array.isArray(manifest.fileTypes)) fail('fileTypes must be an array');
    else for (const t of manifest.fileTypes) {
      const where = `file type "${t?.id}"`;
      if (!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(t?.id || '')) fail(`${where}: id must be 2-48 lowercase letters, digits or dashes`);
      if (!t?.name) fail(`${where}: name is required`);
      if (!Array.isArray(t?.extensions) || !t.extensions.length || !t.extensions.every(extOk)) fail(`${where}: extensions must be lowercase letters/digits without the dot`);
      if (t?.role && !['editor', 'viewer'].includes(t.role)) fail(`${where}: role must be editor or viewer`);
      if (t?.icon !== undefined && (!safe(t.icon) || !existsSync(join(dir, t.icon)))) fail(`${where}: icon ${t.icon} does not exist`);
      if (t?.preview !== undefined && t.preview !== 'png') fail(`${where}: preview must be "png" (the file is a PNG picture with the document inside)`);
    }
  }
  if (manifest.opens !== undefined) {
    const o = manifest.opens;
    if (typeof o !== 'object' || Array.isArray(o)) fail('opens must be an object { role, mime: [...], extensions: [...] }');
    else {
      if (o.role && !['editor', 'viewer'].includes(o.role)) fail('opens.role must be editor or viewer');
      if (o.mime !== undefined && !(Array.isArray(o.mime) && o.mime.every((m) => m === '*/*' || /^[a-z]+\/[a-z0-9.+*-]+$/i.test(m)))) fail('opens.mime must be MIME types like image/*, video/mp4 or */* (every file)');
      if (o.extensions !== undefined && !(Array.isArray(o.extensions) && o.extensions.every(extOk))) fail('opens.extensions must be lowercase letters/digits without the dot');
    }
  }
  // menu (app 1.2.9+): right-click entries [{ id, title, on: ['files', 'folders'], extensions: ['bfza', 'bfza.001'], folder }]
  if (manifest.menu !== undefined) {
    const m = manifest.menu;
    if (!Array.isArray(m)) fail('menu must be an array of at most 8 right-click entries');
    else {
      if (m.length > 8) fail('menu must be an array of at most 8 right-click entries');
      if (m.length && !(Array.isArray(manifest.permissions) && manifest.permissions.includes('files'))) fail('menu: a module with right-click entries must list the "files" permission');
      const ids = new Set();
      const titleOk = (t) => typeof t === 'string' && [...t.trim()].length >= 1 && [...t.trim()].length <= 60 && !t.trim().startsWith('.') && !/[\/\\"%$`<>|*?:&\u0000-\u001f\u007f-\u009f]/.test(t);
      const endOk = (e) => /^[a-z0-9]{1,16}(\.[a-z0-9]{1,16})?$/.test(e || '');
      for (const e of m) {
        const where = `right-click entry "${e?.id}"`;
        if (!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(e?.id || '')) fail(`${where}: id must be 2-48 lowercase letters, digits or dashes`);
        if (ids.has(e?.id)) fail(`${where}: id is used twice`);
        ids.add(e?.id);
        if (!titleOk(e?.title)) fail(`${where}: title must be 1-60 characters, not start with a dot, and leave out / \\ " % $ \` < > | * ? : & and control characters`);
        const on = e?.on;
        if (!Array.isArray(on) || !on.length || !on.every((k) => k === 'files' || k === 'folders')) fail(`${where}: on must list files, folders or both`);
        if (e?.extensions !== undefined) {
          if (!Array.isArray(e.extensions) || !e.extensions.every(endOk)) fail(`${where}: extensions must be endings like bfza or bfza.001 (lowercase letters and digits)`);
          if (!(Array.isArray(on) && on.every((k) => k === 'files'))) fail(`${where}: extensions are for entries on files only`);
        }
        if (e?.folder !== undefined && typeof e.folder !== 'boolean') fail(`${where}: folder must be true or false`);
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
