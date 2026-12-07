#!/usr/bin/env node
// Zip a module folder for side-loading (Settings > Modules > Install a module from a file or link).
//   node scripts/pack-module.mjs <module folder> [out.zip]
// Uses the system `zip` (Linux/macOS) or PowerShell Compress-Archive (Windows).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = resolve(process.argv[2] || '.');
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const out = resolve(process.argv[3] || `${m.id}-${m.version}.zip`);
if (process.platform === 'win32') {
  execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}\\*' -DestinationPath '${out}' -Force`], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-qr', '-X', out, '.', '-x', '.git/*', '.github/*'], { cwd: dir, stdio: 'inherit' });
}
console.log(`Packed ${out}`);
