// Test helpers for BloodZip. Licensed GPL-2.0-only.
// Needs Node 20+; the zstd tests also use the system's zstd tool (the official one) as a referee.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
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

const TMP = mkdtempSync(join(tmpdir(), 'bloodzip-test-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* gone */ } });
let n = 0;
export function tmp(name) { return join(TMP, (++n) + '-' + (name || 'f')); }
export function save(bytes, name) { const f = tmp(name); writeFileSync(f, bytes); return f; }

/** Deterministic noise (incompressible) and text-like data (compressible). */
export function noise(n, seed = 1) {
  const b = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255; }
  return b;
}
export function text(n, seed = 1) {
  const words = ['blood', 'flow', 'zip', 'archive', 'block', 'frame', 'the', 'and', 'of', 'file', 'part', 'data', '\n'];
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1, o = 0;
  while (o < n) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    const w = words[x % words.length] + (x & 1 ? ' ' : '');
    for (let i = 0; i < w.length && o < n; i++) out[o++] = w.charCodeAt(i);
  }
  return out;
}
export function wasm() { return readFileSync(join(ROOT, 'lib/zstd.wasm')); }
