// BloodTranslate: lookup keys, gzip data and small helpers. GPL-2.0-only.
import { gunzipSync, unzlibSync } from '../vendor/fflate.js';

const STRIP = new Set([0x0301, 0x0300, 0x0341, 0x0340, 0x030f, 0x0311]);
const ASCII = /^[\x00-\x7f]*$/;

/**
 * Lookup key of the dictionaries. Must match norm() in Universal Translator's
 * tools/build_wiktionary.py: NFKD, lower case, no acute/grave/stress accents, NFC, one space.
 */
export function normKey(s) {
  const t = String(s).trim().toLowerCase();
  if (ASCII.test(t)) return t.replace(/\s+/g, ' ');
  let b = '';
  for (const ch of t.normalize('NFKD')) if (!STRIP.has(ch.codePointAt(0))) b += ch;
  return b.normalize('NFC').replace(/\s+/g, ' ');
}

const folds = new Map();
/** Lower-case, accent-insensitive key for searching language names (memoized). */
export function foldKey(s) {
  let r = folds.get(s);
  if (r !== undefined) return r;
  r = ASCII.test(s) ? s.toLowerCase() : s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  if (folds.size > 60000) folds.clear();
  folds.set(s, r);
  return r;
}

const assets = new Map();
/** A bundled .json.gz file of the module (data/...). */
export function gzJson(path) {
  if (!assets.has(path)) {
    assets.set(path, (async () => {
      const r = await fetch(new URL(`../${path}`, import.meta.url));
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(await r.arrayBuffer()))));
    })());
    assets.get(path).catch(() => assets.delete(path));
  }
  return assets.get(path);
}

/** A zlib-compressed JSON blob (dictionary entries). */
export const zlibJson = (blob) => JSON.parse(new TextDecoder().decode(unzlibSync(blob)));

export function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
