#!/usr/bin/env node
// Builds the portable package for one desktop target from an existing `tauri build`.
//   node scripts/make-portable.mjs <rust-target> <label> <version>
// Output: dist/BloodFlow_<version>_<label>_portable.(zip|tar.gz)
// A portable copy keeps all data in a BloodFlowData folder next to it, because of the
// `portable` marker file placed beside the app (see src-tauri/src/paths.rs).
import { mkdirSync, copyFileSync, writeFileSync, readdirSync, existsSync, cpSync, rmSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const [target, label, version] = process.argv.slice(2);
if (!target || !label || !version) {
  console.error('Usage: node scripts/make-portable.mjs <rust-target> <label> <version>');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..');
const release = join(root, 'src-tauri', 'target', target, 'release');
const dist = join(root, 'dist');
const stage = join(dist, 'BloodFlow-portable');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const marker = `This copy of The BloodFlow Program is portable.

Everything it saves (modules, settings, module data) is kept in the
"BloodFlowData" folder next to it, so you can carry it on a USB stick.
Delete this "portable" file to make it use the normal per-user data folder.
`;
const base = `BloodFlow_${version}_${label}_portable`;
const find = (dir, test) => (existsSync(dir) ? readdirSync(dir).filter(test).map((f) => join(dir, f)) : []);

if (target.includes('windows')) {
  copyFileSync(join(release, 'bloodflow.exe'), join(stage, 'BloodFlow.exe'));
  writeFileSync(join(stage, 'portable'), marker);
  writeFileSync(join(stage, 'README.txt'), 'Run BloodFlow.exe. Needs Microsoft Edge WebView2, which Windows 10 and 11 already include.\r\n');
  const out = join(dist, `${base}.zip`);
  execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${stage}\\*' -DestinationPath '${out}' -Force`], { stdio: 'inherit' });
  console.log(out);
} else if (target.includes('apple-darwin')) {
  const app = find(join(release, 'bundle', 'macos'), (f) => f.endsWith('.app'))[0];
  if (!app) throw new Error('No .app bundle found');
  cpSync(app, join(stage, 'BloodFlow.app'), { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(stage, 'portable'), marker);
  const out = join(dist, `${base}.zip`);
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', stage, out], { stdio: 'inherit' });
  console.log(out);
} else {
  // Linux: the AppImage carries its own libraries; armv7 has no AppImage, so ship the binary.
  const appimage = find(join(release, 'bundle', 'appimage'), (f) => f.endsWith('.AppImage'))[0];
  if (appimage) {
    copyFileSync(appimage, join(stage, 'BloodFlow.AppImage'));
    chmodSync(join(stage, 'BloodFlow.AppImage'), 0o755);
  } else {
    copyFileSync(join(release, 'bloodflow'), join(stage, 'bloodflow'));
    chmodSync(join(stage, 'bloodflow'), 0o755);
    writeFileSync(join(stage, 'README.txt'), 'Run ./bloodflow. Needs the WebKitGTK 4.1 runtime: sudo apt install libwebkit2gtk-4.1-0\n');
  }
  writeFileSync(join(stage, 'portable'), marker);
  const out = join(dist, `${base}.tar.gz`);
  execFileSync('tar', ['-czf', out, '-C', dist, 'BloodFlow-portable'], { stdio: 'inherit' });
  console.log(out);
}
rmSync(stage, { recursive: true, force: true });
