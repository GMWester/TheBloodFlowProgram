// Prepares a checkout of https://github.com/p2r3/convert for BloodFlow:
// BloodFlow's module frames are not cross-origin isolated (and Android's web view never is),
// so FFmpeg is built without threads; the codecs that would make FFmpeg GPL-3.0 (opencore-amr,
// vo-amrwbenc) and the ones that need threads (x265, vvenc) are left out. Fails loudly when
// upstream changed the lines it patches, so a broken patch never publishes a broken module.
// usage: node patch-upstream.mjs <upstream checkout>
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) { console.error('usage: node patch-upstream.mjs <upstream checkout>'); process.exit(2); }
const file = (rel) => path.join(root, rel);
const edits = [];
function edit(rel, fn) {
  const p = file(rel), before = fs.readFileSync(p, 'utf8'), after = fn(before);
  if (after === before) throw new Error(`${rel}: nothing changed`);
  fs.writeFileSync(p, after);
  edits.push(rel);
}
function replaceOnce(s, from, to, where) {
  const i = s.indexOf(from);
  if (i < 0) throw new Error(`${where}: could not find ${JSON.stringify(from).slice(0, 120)}`);
  return s.slice(0, i) + to + s.slice(i + from.length);
}
const DROP = ['opencore-amr', 'vo-amrwbenc', 'x265', 'vvenc'];

edit('recipe/ffmpeg/build.sh', (s) => {
  const w = 'build.sh';
  s = s.replace('# everything linked into ffmpeg has to be built with -pthread', '# BloodFlow: built without threads (module frames are not cross-origin isolated)');
  s = replaceOnce(s, 'export CFLAGS="-O3 -pthread"', 'export CFLAGS="-O3"', w);
  s = replaceOnce(s, 'export LDFLAGS="-O3 -pthread -L$PREFIX/lib"', 'export LDFLAGS="-O3 -L$PREFIX/lib"', w);
  for (const name of DROP) {
    const re = new RegExp(`\\n\\(\\n\\s*cd "\\$REQUIREMENTS_DIR/${name.replace('-', '\\-')}"[\\s\\S]*?\\n\\)\\n`);
    if (!re.test(s)) throw new Error(`${w}: no build block for ${name}`);
    s = s.replace(re, '\n');
  }
  s = replaceOnce(s, '--target=generic-gnu', '--target=generic-gnu --disable-multithread', w);
  s = replaceOnce(s, '--disable-cli \\\n        --disable-asm', '--disable-cli \\\n        --disable-asm --disable-thread', w);
  s = replaceOnce(s, '-DAOM_TARGET_CPU=generic', '-DAOM_TARGET_CPU=generic -DCONFIG_MULTITHREAD=0', w);
  s = replaceOnce(s, ' -sPROXY_TO_PTHREAD', '', w);
  s = replaceOnce(s, ' -sDEFAULT_PTHREAD_STACK_SIZE=2MB', '', w);
  s = replaceOnce(s, '--enable-gpl --enable-version3', '--enable-gpl --disable-pthreads --disable-w32threads --disable-os2threads', w);
  s = replaceOnce(s, ' --enable-libopencore-amrnb --enable-libopencore-amrwb --enable-libvo-amrwbenc', '', w);
  s = replaceOnce(s, ' --enable-libx265', '', w);
  s = replaceOnce(s, ' --enable-libvvenc', '', w);
  const code = s.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').replace(/--disable-pthreads/g, '');
  if (/pthread/i.test(code)) throw new Error(`${w}: still mentions pthread`);
  return s;
});

edit('recipe/ffmpeg/requirements.config.ts', (s) => {
  for (const name of DROP) {
    const re = new RegExp(`\\n\\s*\\{\\s*name:\\s*"${name.replace('-', '\\-')}",[\\s\\S]*?\\n\\s*\\},`);
    if (!re.test(s)) throw new Error(`requirements.config.ts: no entry for ${name}`);
    s = s.replace(re, '');
  }
  return s;
});

edit('src/handlers/FFmpeg.ts', (s) => {
  const w = 'FFmpeg.ts';
  s = replaceOnce(s, 'if (!globalThis.crossOriginIsolated) throw new Error("can\'t run without multithreading!");', '// BloodFlow: single-threaded build, runs without cross-origin isolation', w);
  s = replaceOnce(s, 'const threads = String(Math.min(8, navigator.hardwareConcurrency));', 'const threads = "1"; // BloodFlow: FFmpeg is built without threads', w);
  return s;
});

// the service worker that adds cross-origin isolation headers cannot run in BloodFlow's frames
edit('index.html', (s) => replaceOnce(s, '<script src="./mini-coi.js"></script>', '', 'index.html'));

console.log(`patched for BloodFlow: ${edits.join(', ')}`);
