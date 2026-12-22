// Test helpers for BloodReEncoder's repair code. Licensed GPL-2.0-only.
// Needs Node 20+, and ffmpeg and ffprobe on PATH (they make the test files and act as a strict
// player that checks the results). The module's own FFmpeg (lib/ffmpeg) runs here too.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Runs module scripts (plain scripts that attach to `self`) in this Node process. */
export function load(...files) {
  globalThis.self = globalThis;
  for (const f of files) vm.runInThisContext(readFileSync(join(ROOT, f), 'utf8'), { filename: f });
  return globalThis;
}

const TMP = mkdtempSync(join(tmpdir(), 'bre-test-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* gone */ } });
let n = 0;
export function tmp(ext) { return join(TMP, 'f' + (++n) + (ext ? '.' + ext : '')); }

/** Runs the system's ffmpeg; throws with its messages when it fails. */
export function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + r.stderr.split('\n').slice(-6).join('\n'));
  return r.stderr;
}

/** A test file made by the system's ffmpeg: make('mp4', [...input and codec arguments]). */
export function make(ext, args) {
  const out = tmp(ext);
  ffmpeg([...args, out]);
  return new Uint8Array(readFileSync(out));
}

export function save(bytes, ext) { const f = tmp(ext); writeFileSync(f, bytes); return f; }

/**
 * What a strict player says when it reads the whole file: the system's ffmpeg decodes every
 * stream; '' means it read everything without a single complaint.
 */
export function playErrors(bytes, ext, extra = []) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', ...extra, '-i', f, '-map', '0', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return (r.stderr + (r.status !== 0 ? '\nexit ' + r.status : '')).trim();
}

/** ffprobe's view of a file: { format, streams } (throws when ffprobe cannot open it). */
export function probe(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffprobe cannot open it: ' + r.stderr.trim());
  return JSON.parse(r.stdout);
}

/** MD5 of every decoded frame/packet of the first video (or audio) stream, as the system's ffmpeg sees it. */
export function frameHashes(bytes, ext, stream = 'v:0') {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-i', f, '-map', '0:' + stream, '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return r.stdout.split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim());
}

/** Decoded pixels of a picture as the system's ffmpeg reads it (RGBA). */
export function pixels(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
  return { data: new Uint8Array(r.stdout), errors: r.stderr.toString().trim() };
}

/**
 * The module's FFmpeg (lib/ffmpeg, the build users get) with the same contract as js/engine.js's
 * Engine.run: run(args, files, { read, dirs }) -> { code, log, files }.
 */
let wasmMod = null;
export async function moduleFFmpeg(args, files = {}, opts = {}) {
  const dir = join(ROOT, 'lib/ffmpeg/');
  const { default: FFmpeg } = await import(join(dir, 'ffmpeg-core.js'));
  if (!wasmMod) {
    // as js/ffmpeg-worker.js loads it, with the one mistake put right
    load('js/ffmpeg-fix.js');
    const bytes = readFileSync(join(dir, 'ffmpeg-core.wasm'));
    globalThis.FFmpegFix.dtsBass(bytes);
    wasmMod = await WebAssembly.compile(bytes);
  }
  let log = '';
  let ff = null, prog = {};
  // { blob } as the worker takes it: here read whole
  const given = {};
  for (const [name, f] of Object.entries(files)) given[name] = f && f.blob ? new Uint8Array(await f.blob.arrayBuffer()) : f;
  const keepExit = process.exitCode;
  const code = await new Promise((resolve, reject) => {
    FFmpeg({
      instantiateWasm(imports, ok) { WebAssembly.instantiate(wasmMod, imports).then((i) => ok(i, wasmMod), reject); return {}; },
      // -progress pipe:1 writes key=value blocks ending with progress=...: handed over like the worker does
      print(s) {
        const m = /^(\w+)=(.*)$/.exec(s);
        if (!m) { log += s + '\n'; return; }
        prog[m[1]] = m[2];
        if (m[1] === 'progress') { if (opts.onProgressRaw) opts.onProgressRaw(prog); prog = {}; }
      },
      printErr(s) { log += s + '\n'; },
      stdin() { return null; },
      onExit(c) { resolve(c); }, onAbort(r) { reject(new Error('FFmpeg stopped: ' + r)); },
    }).then((m) => {
      ff = m;
      for (const [name, bytes] of Object.entries(given)) m.FS.writeFile(name, bytes);
      // inputs read in pieces: { size, read(from, to) -> bytes } (js/lazyfile.js)
      for (const [name, src] of Object.entries(opts.mount || {})) opts.LazyFile.mount(m.FS, name, src);
      for (const d of opts.dirs || []) { try { m.FS.mkdir(d); } catch (e) { /* there */ } }
      // callMain puts the program name in front of the array it gets: give it a copy
      try { m.callMain(args.slice()); } catch (e) { if (!(e && e.name === 'ExitStatus')) reject(e); }
    }, reject);
  });
  // under Node, the FFmpeg build sets process.exitCode whenever it exits: it is not the tests' exit code
  process.exitCode = keepExit;
  const out = {};
  for (const name of opts.read || []) { try { out[name] = ff.FS.readFile(name); } catch (e) { /* not written */ } }
  return { code, log, files: out };
}

/** An Engine object for the module's scripts, backed by moduleFFmpeg. */
export const nodeEngine = {
  run: (args, files, opts) => moduleFFmpeg(args, files, opts || {}),
  cancel() {},
  available: () => Promise.resolve(true),
};

/** Sound made by one expression per channel ("0.2*sin(55*2*PI*t)"), 24 bits unless told otherwise. */
export const sound = (ext, exprs, { layout, rate = 48000, seconds = 2, enc = ['-c:a', 'pcm_s24le'] }) =>
  make(ext, ['-f', 'lavfi', '-i', `aevalsrc=${exprs.join('|')}:c=${layout}:s=${rate}:d=${seconds}`, ...enc]);
export const tone = (freq, level = 0.2) => `${level}*sin(${freq}*2*PI*t)`;
/** What a file's sound decodes to: every sample of every channel, one after another. */
export function decode(bytes, ext) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', save(bytes, ext), '-map', '0:a:0', '-f', 'f64le', '-c:a', 'pcm_f64le', '-'], { maxBuffer: 1 << 29 });
  return new Float64Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.length & ~7)));
}
/** How loud one tone is in channel c of n, over one second that starts half a second in. */
export function level(x, n, c, freq, rate = 48000) {
  let re = 0, im = 0;
  const from = rate >> 1;
  for (let i = 0; i < rate; i++) { const v = x[(from + i) * n + c], w = 2 * Math.PI * freq * i / rate; re += v * Math.cos(w); im += v * Math.sin(w); }
  return 2 * Math.hypot(re, im) / rate;
}

export function bytesOf(s) { return new TextEncoder().encode(s); }
export function ascii(b, at, len) { return String.fromCharCode(...b.subarray(at, at + len)); }
export function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
export function setU32(b, o, v) { b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
