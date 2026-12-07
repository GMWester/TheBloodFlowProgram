#!/usr/bin/env node
// Start a new module from module-template/.
//   node scripts/new-module.mjs <id> "<Name>" [target folder]
// Example: node scripts/new-module.mjs bloodtimer "BloodTimer" ../bloodtimer
import { cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const [id, name, target = id] = process.argv.slice(2);
if (!id || !name) {
  console.error('Usage: node scripts/new-module.mjs <id> "<Name>" [target folder]');
  process.exit(1);
}
if (!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(id)) {
  console.error('id: 2-48 chars, lowercase letters, digits and dashes');
  process.exit(1);
}
if (!/blood|bleed/i.test(name)) {
  console.error('Module names must contain "Blood" or "Bleed".');
  process.exit(1);
}
const out = resolve(target);
if (existsSync(out)) {
  console.error(`${out} already exists`);
  process.exit(1);
}
cpSync(join(here, '..', 'module-template'), out, { recursive: true });
const mf = join(out, 'manifest.json');
const manifest = JSON.parse(readFileSync(mf, 'utf8'));
Object.assign(manifest, { id, name, version: '1.0.0' });
writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
for (const f of ['index.html', 'README.md']) {
  const p = join(out, f);
  writeFileSync(p, readFileSync(p, 'utf8').replaceAll('BloodTemplate', name).replaceAll('bloodtemplate', id));
}
execFileSync(process.execPath, [join(here, 'module-icon.mjs'), join(out, 'glyph.svg'), join(out, 'icon.svg'), '--title', name], { stdio: 'inherit' });
console.log(`\nCreated ${out}\nNext: edit glyph.svg + run module-icon.mjs, build the module, then validate-module.mjs.`);
