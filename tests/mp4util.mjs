// Finding and changing boxes of well-formed MP4 test files, to damage them on purpose.
// Licensed GPL-2.0-only.
import { u32, setU32, ascii, concat } from './harness.mjs';

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'udta', 'mvex', 'moof', 'traf']);

/** Boxes directly inside [start, end): [{ type, start, size, hdr }]. */
export function children(b, start = 0, end = b.length) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = u32(b, p), hdr = 8;
    if (size === 1) { size = u32(b, p + 8) * 4294967296 + u32(b, p + 12); hdr = 16; }
    else if (size === 0) size = end - p;
    out.push({ type: ascii(b, p + 4, 4), start: p, size, hdr });
    if (size < 8) break;
    p += size;
  }
  return out;
}

/**
 * A box by path, e.g. find(b, 'moov/trak[1]/mdia/minf/stbl/stco'); stsd entries with
 * 'stsd/avc1' (their children start 78 bytes into a visual entry, 28 into a sound entry).
 */
export function find(b, path) {
  let start = 0, end = b.length, box = null;
  for (const part of path.split('/')) {
    const m = /^(.{4})(?:\[(\d+)\])?$/.exec(part);
    const type = m[1], index = +(m[2] || 0);
    let list;
    if (box && box.type === 'stsd') list = children(b, box.start + box.hdr + 8, box.start + box.size);
    else if (box && /^(avc1|avc3|hvc1|hev1|mp4v|encv)$/.test(box.type)) list = children(b, box.start + 8 + 78, box.start + box.size);
    else if (box && /^(mp4a|enca)$/.test(box.type)) list = children(b, box.start + 8 + 28, box.start + box.size);
    else list = children(b, start, end);
    box = list.filter((x) => x.type === type)[index];
    if (!box) return null;
    start = box.start + box.hdr;
    end = box.start + box.size;
    if (!CONTAINERS.has(type) && type !== 'stsd') { /* leaf: its payload is [start, end) */ }
  }
  return box;
}

/** Chunk offsets of a track (stco or co64). */
export function chunkOffsets(b, trak = 0) {
  const stco = find(b, `moov/trak[${trak}]/mdia/minf/stbl/stco`);
  if (stco) {
    const n = u32(b, stco.start + 12), out = [];
    for (let i = 0; i < n; i++) out.push(u32(b, stco.start + 16 + i * 4));
    return { box: stco, offsets: out };
  }
  const co64 = find(b, `moov/trak[${trak}]/mdia/minf/stbl/co64`);
  const n = u32(b, co64.start + 12), out = [];
  for (let i = 0; i < n; i++) out.push(u32(b, co64.start + 16 + i * 8) * 4294967296 + u32(b, co64.start + 20 + i * 8));
  return { box: co64, offsets: out };
}

/** Sample sizes of a track. */
export function sampleSizes(b, trak = 0) {
  const stsz = find(b, `moov/trak[${trak}]/mdia/minf/stbl/stsz`);
  const fixed = u32(b, stsz.start + 12), n = u32(b, stsz.start + 16), out = [];
  for (let i = 0; i < n; i++) out.push(fixed || u32(b, stsz.start + 20 + i * 4));
  return out;
}

/** Track handler type ('vide', 'soun', ...). */
export function handler(b, trak) { const h = find(b, `moov/trak[${trak}]/mdia/hdlr`); return ascii(b, h.start + 16, 4); }

/** Index of the first track with this handler. */
export function trackOf(b, kind) {
  for (let i = 0; i < 16; i++) { if (!find(b, `moov/trak[${i}]`)) return -1; if (handler(b, i) === kind) return i; }
  return -1;
}

/** Bytes with `insert` put at `at` (nothing else changed: offsets now point at the wrong place). */
export function insertAt(b, at, insert) { return concat(b.subarray(0, at), insert, b.subarray(at)); }

/** Renames a box in place. */
export function rename(b, box, type) { for (let i = 0; i < 4; i++) b[box.start + 4 + i] = type.charCodeAt(i); }

export { u32, setU32, ascii };
