// BloodTranslate: module files and storage through the BloodFlow SDK. GPL-2.0-only.
export const io = {
  url: (name) => window.BloodFlow.files.url(name),
  download: (name, url, opts) => window.BloodFlow.files.download(name, url, opts),
  cancelDownload: (name) => (window.BloodFlow.files.cancelDownload ? window.BloodFlow.files.cancelDownload(name) : Promise.resolve()),
  write: (name, data) => window.BloodFlow.files.write(name, data),
  remove: (name) => window.BloodFlow.files.remove(name),
  list: (prefix) => window.BloodFlow.files.list(prefix),
  usage: () => window.BloodFlow.files.usage(),
  onProgress: (fn) => window.BloodFlow.files.onProgress(fn),
  get: (key, fallback) => window.BloodFlow.storage.get(key, fallback),
  set: (key, value) => window.BloodFlow.storage.set(key, value),
  async fetchJson(url) {
    const r = await window.BloodFlow.net.fetch(url, { headers: { Accept: 'application/json' } });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    return typeof r.json === 'function' ? r.json() : JSON.parse(r.body);
  },
};

/** Bytes [start, end) of one of the module's files (the app answers ranges of up to 8 MB). */
export async function readRange(name, start, end) {
  const r = await fetch(io.url(name), { headers: { Range: `bytes=${start}-${end - 1}` }, cache: 'no-store' });
  if (r.status === 206) return r.arrayBuffer();
  if (r.status === 200) return (await r.arrayBuffer()).slice(start, end);
  throw new Error(`${name}: HTTP ${r.status}`);
}

/** The size of one of the module's files, from the answer to a one-byte range. */
export async function fileSize(name) {
  const r = await fetch(io.url(name), { headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const m = /\/(\d+)\s*$/.exec(r.headers.get('Content-Range') || '');
  if (m) return +m[1];
  return +(r.headers.get('Content-Length') || 0) || (await r.arrayBuffer()).byteLength;
}

/** A whole file into one buffer, read 8 MB at a time (for models of a few hundred MB). */
export async function readAll(name, onProgress) {
  const size = await fileSize(name), out = new Uint8Array(size), STEP = 8 * 1024 * 1024;
  for (let pos = 0; pos < size; pos += STEP) {
    out.set(new Uint8Array(await readRange(name, pos, Math.min(size, pos + STEP))), pos);
    if (onProgress) onProgress(Math.min(size, pos + STEP), size);
  }
  return out;
}

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
export function crc32(crc, buf) {
  let c = ~crc;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
