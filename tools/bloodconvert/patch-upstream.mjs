// Prepares a checkout of https://github.com/p2r3/convert for BloodFlow. Kept small, so that
// upstream updates keep building:
// - FFmpeg: upstream builds FFmpeg 9 with WebAssembly threads, which only run in cross-origin
//   isolated pages. BloodFlow's module frames are not isolated (Android's web view never can be),
//   and since FFmpeg 6 the ffmpeg command line cannot be built without threads. So BloodConvert
//   builds FFmpeg 5.1, the last line that can, with upstream's build script, libraries and
//   patches, minus threads (ffmpeg-5.1/). x264's source is checked by its commit rather than by the
//   bytes of an archive GitLab makes again now and then (x264-source.mjs).
// - The converter's checks for isolation, and the service worker that adds it (mini-coi.js),
//   are taken out.
// Essential edits fail loudly when upstream changed what they patch, so a broken patch never
// publishes a broken module; optional ones only warn.
// usage: node patch-upstream.mjs <upstream checkout>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fixX264 } from './x264-source.mjs';

const root = process.argv[2];
if (!root) { console.error('usage: node patch-upstream.mjs <upstream checkout>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const done = [], warnings = [];
const warn = (msg) => { warnings.push(msg); console.warn(`warning: ${msg}`); };

function edit(rel, fn) {
  const p = path.join(root, rel), before = fs.readFileSync(p, 'utf8'), after = fn(before);
  if (after !== before) { fs.writeFileSync(p, after); done.push(rel); }
}
/** Replaces the first match of a regular expression, or fails. */
function must(s, re, to, what) {
  if (!re.test(s)) throw new Error(`${what}: upstream changed, could not find ${re}`);
  return s.replace(re, to);
}
/** Replaces the first match of a regular expression, or warns. */
function may(s, re, to, what) {
  if (!re.test(s)) { warn(`${what}: not found (${re}), left as it is`); return s; }
  return s.replace(re, to);
}

// ====== FFmpeg 5.1 instead of upstream's ======

const source = JSON.parse(fs.readFileSync(path.join(here, 'ffmpeg-5.1', 'source.json'), 'utf8'));
let sha256 = source.sha256;
if (!sha256) {
  const res = await fetch(source.url);
  if (!res.ok) throw new Error(`FFmpeg ${source.version}: ${res.status} for ${source.url}`);
  sha256 = crypto.createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');
  warn(`FFmpeg ${source.version} tarball has sha256 ${sha256}; put it in tools/bloodconvert/ffmpeg-5.1/source.json`);
}

edit('recipe/requirements.config.ts', (s) => {
  const start = s.search(/name:\s*"ffmpeg",/);
  if (start < 0) throw new Error('recipe/requirements.config.ts: no ffmpeg requirement');
  const end = s.indexOf('\n  },', start);
  let entry = s.slice(start, end);
  if (!/prebuild:\s*"build\.sh"/.test(entry)) throw new Error('recipe/requirements.config.ts: ffmpeg is no longer built by build.sh');
  entry = must(entry, /url:\s*"[^"]*"/, `url: "${source.url}"`, 'ffmpeg url');
  entry = must(entry, /hash:\s*\[[^\]]*\]/, `hash: ["sha256", "${sha256}"]`, 'ffmpeg hash');
  entry = must(entry, /patches:\s*\[([^\]]*)\]/, (_, list) => {
    const patches = (list.match(/"[^"]+"/g) ?? []).map((p) => p.slice(1, -1));
    // upstream's other patches apply to 5.1 as they are; its Makefile rule does not
    if (!patches.includes('make.patch')) throw new Error('ffmpeg patches: make.patch is gone, check what replaced it');
    const ours = [...patches.filter((p) => p !== 'make.patch'), 'bloodflow-5.1.patch'];
    return `patches: [${ours.map((p) => JSON.stringify(p)).join(', ')}]`;
  }, 'ffmpeg patches');
  return s.slice(0, start) + entry + s.slice(end);
});
fs.copyFileSync(path.join(here, 'ffmpeg-5.1', 'bloodflow.patch'), path.join(root, 'recipe/ffmpeg/bloodflow-5.1.patch'));
done.push('recipe/ffmpeg/bloodflow-5.1.patch');

const configureFn = `# BloodFlow: FFmpeg 5.1 without threads, GPL-2.0-or-later (BloodReEncoder, GPL-2.0-only,
# uses the same build). Left out: options this FFmpeg does not know (libraries newer than it),
# x265 (needs threads), and the Apache-2.0 AMR encoders with --enable-version3 (they would make
# FFmpeg GPL-3.0; FFmpeg still reads AMR with its own decoders).
bf_ffmpeg_configure() {
    # libraries built with meson's threads dependency (dav1d) list -pthread for linking, which
    # would turn on shared memory: FFmpeg links them without it
    for bf_pc in "$PREFIX"/lib/pkgconfig/*.pc "$PREFIX"/share/pkgconfig/*.pc; do
        if [ -f "$bf_pc" ]; then
            sed -i -e 's/[[:space:]]-pthread\\b//g' -e 's/[[:space:]]-lpthread\\b//g' "$bf_pc"
        fi
    done
    # POSIX sh (the recipe runs build.sh with sh): each option is taken from the front of "$@"
    # and put back at the end when it stays
    bf_help=$(./configure --help)
    bf_n=$#
    while [ "$bf_n" -gt 0 ]; do
        bf_opt=$1
        shift
        bf_n=$((bf_n - 1))
        case "$bf_opt" in
            --enable-*|--disable-*)
                bf_name=\${bf_opt#--*able-}
                bf_name=\${bf_name%%=*}
                case " libx265 libopencore-amrnb libopencore-amrwb libvo-amrwbenc version3 " in
                    *" $bf_name "*) echo "BloodFlow: leaving out $bf_opt"; continue ;;
                esac
                if ! printf '%s\\n' "$bf_help" | grep -qE -- "--(enable|disable)-\${bf_name}([^a-z0-9_-]|\\$)"; then
                    echo "BloodFlow: leaving out $bf_opt (FFmpeg $(cat RELEASE 2>/dev/null) does not have it)"
                    continue
                fi ;;
        esac
        set -- "$@" "$bf_opt"
    done
    emconfigure ./configure --disable-pthreads "$@"
}

`;

const removedBlocks = [];
edit('recipe/ffmpeg/build.sh', (s) => {
  // comments that talk about -pthread, then the flag itself
  s = s.replace(/^([ \t]*)#.*-pthread\b.*$/gm, '$1# BloodFlow: built without threads, see tools/bloodconvert/ffmpeg-5.1 in BloodFlow');
  s = s.replace(/[ \t]+-pthread\b/g, '');
  s = s.replace(/[ \t]+-s(PROXY_TO_PTHREAD|DEFAULT_PTHREAD_STACK_SIZE|PTHREAD_POOL_SIZE(_STRICT)?|USE_PTHREADS|SHARED_MEMORY|WASM_WORKERS)(=\S+)?/g, '');
  const left = s.split('\n').filter((l) => !/^\s*#/.test(l) && /(^|[\s"'])-pthread\b|-s\w*PTHREAD|SHARED_MEMORY/.test(l));
  if (left.length) throw new Error(`recipe/ffmpeg/build.sh: still asks for threads:\n${left.join('\n')}`);
  s = must(s, /emconfigure \.\/configure( \\\n\s*--target-os=none)/, (_, rest) => configureFn + 'bf_ffmpeg_configure' + rest, 'FFmpeg configure');
  // not built: libraries that need threads (x265), that FFmpeg 5.1 does not have (vvenc), or that
  // would make FFmpeg GPL-3.0 (opencore-amr, vo-amrwbenc: Apache-2.0)
  for (const name of ['x265', 'vvenc', 'opencore-amr', 'vo-amrwbenc']) {
    const re = new RegExp(`\\(\\n[ \\t]*cd "\\$REQUIREMENTS_DIR/${name}"[^()]*?\\n\\)\\n\\n?`);
    if (re.test(s)) { s = s.replace(re, ''); removedBlocks.push(name); }
    else warn(`build.sh: no ${name} block to leave out`);
  }
  // libraries that start threads of their own: told not to (FFmpeg also gives every codec one thread)
  const own = [
    ['vpx', '--target=generic-gnu', ' --disable-multithread'],
    ['x264', '--disable-cli', ' --disable-thread'],
    ['aom', '-DAOM_TARGET_CPU=generic', ' -DCONFIG_MULTITHREAD=0'],
    ['webp', '-DWEBP_ENABLE_SIMD=OFF', ' -DWEBP_USE_THREAD=OFF'],
  ];
  for (const [name, anchor, flag] of own) {
    const esc = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = may(s, new RegExp(`(cd "\\$REQUIREMENTS_DIR/${name}"[^()]*?${esc})`), `$1${flag}`, `build.sh ${name} threads`);
  }
  return s;
});

edit('recipe/ffmpeg/requirements.config.ts', (s) => {
  for (const name of removedBlocks) {
    const re = new RegExp(`\\n  \\{\\s*name:\\s*"${name}",[\\s\\S]*?\\n  \\},`);
    if (re.test(s)) s = s.replace(re, '');
    else warn(`recipe/ffmpeg/requirements.config.ts: no ${name} entry`);
  }
  return s;
});
if ((await fixX264(root, { warn })).changed) done.push('recipe/ffmpeg/requirements.config.ts (x264 archive)');

// ====== no isolation needed ======

edit('src/handlers/FFmpeg.ts', (s) => {
  s = s.replace(/if \(!(?:globalThis|self|window)\.crossOriginIsolated\)\s*throw [^;]*;/g,
    '// BloodFlow: FFmpeg 5.1 runs without threads, so it needs no cross-origin isolation');
  if (/crossOriginIsolated|SharedArrayBuffer/.test(s)) throw new Error('src/handlers/FFmpeg.ts: still checks for isolation in a way this patch does not know');
  return s;
});

// ====== several files: one conversion each ======
// Upstream's FFmpeg handler joins every file it is given into one output (made for turning a
// sequence of pictures into a video). Several videos or sounds then came out as one joined file,
// and every input sat in one FFmpeg's memory at once, which crashed BloodConvert with big files.
// Each file is converted on its own instead, unless still pictures become a video or animation.

edit('src/handlers/FFmpeg.ts', (s) => must(s,
  /(async doConvert\([^)]*\)\s*:\s*Promise<FileData\[\]>\s*\{\n)([ \t]*)return this\.doConvertWithArgs\(inputFiles, inputFormat, outputFormat, undefined, ctx\);/,
  (all, head, indent) => `${head}${indent}// BloodFlow: one conversion per file, unless still pictures become frames of a video or an animation
${indent}const stills = inputFormat.mime === "image/png" || inputFormat.mime === "image/jpeg";
${indent}const outCategories = Array.isArray(outputFormat.category) ? outputFormat.category : [outputFormat.category];
${indent}const moving = outCategories.includes(Category.VIDEO) || ["image/gif", "image/apng", "image/webp"].includes(outputFormat.mime);
${indent}if (inputFiles.length > 1 && !(stills && moving)) {
${indent}  const out: FileData[] = [];
${indent}  for (const [i, file] of inputFiles.entries()) {
${indent}    ctx?.log(\`File \${i + 1} of \${inputFiles.length}: \${file.name}\`);
${indent}    out.push(...(await this.doConvertWithArgs([file], inputFormat, outputFormat, undefined, ctx)));
${indent}  }
${indent}  return out;
${indent}}
${indent}return this.doConvertWithArgs(inputFiles, inputFormat, outputFormat, undefined, ctx);`,
  'src/handlers/FFmpeg.ts: one conversion per file'));

// ====== Blood Media Multi Files ======
// BloodFlow's own format (BloodExtractor): a handler between .bmmf and Matroska, so .bmmf converts
// to and from everything the converter does with Matroska. The scripts in bmmf/lib are copies of
// BloodExtractor's lib/ebml.js, lib/bmmf.js and lib/xz.js (keep them the same).

{
  const dir = path.join(root, 'src/handlers/bmmf');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['ebml.js', 'xz.js', 'bmmf.js']) fs.copyFileSync(path.join(here, 'bmmf', 'lib', f), path.join(dir, f));
  fs.copyFileSync(path.join(here, 'bmmf', 'fflate.ts'), path.join(dir, 'fflate.ts'));
  fs.copyFileSync(path.join(here, 'bmmf', 'handler.ts'), path.join(root, 'src/handlers/bmmf.ts'));
  done.push('src/handlers/bmmf.ts (new)');
}
edit('src/handlers/index.ts', (s) => must(s, /\n(\} as const;)/, '\n  bmmf: {},\n$1', 'src/handlers/index.ts: the .bmmf handler'));

const warning = 'src/ui/components/BrowserWarningButton/index.tsx';
if (fs.existsSync(path.join(root, warning))) {
  edit(warning, (s) => may(s, /\n[ \t]*if \(!globalThis\.crossOriginIsolated\)\s*warnings\.push\(\{[^}]*\}\);/, '', 'browser warning about multithreading'));
}

edit('index.html', (s) => may(s, /[ \t]*<script src="\.\/mini-coi\.js"><\/script>\n?/, '', 'mini-coi.js script'));

console.log(`patched for BloodFlow: ${done.join(', ')}`);
if (warnings.length) console.log(`${warnings.length} warning(s), see above`);
