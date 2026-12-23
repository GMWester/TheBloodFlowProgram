/*!
 * BloodCraft hashes: SHA-1, by which Modrinth and CurseForge know their files. Written out, because
 * the pages of some web views have no crypto.subtle. Licensed GPL-2.0-only.
 *
 *   Hash.sha1(bytes) -> 40 hex digits
 *   Hash.sha1Of({ size, read(from, to) }, onProgress(done, total)) -> Promise, 8 MB at a time
 */
(function (root) {
  'use strict';
  const PIECE = 8 << 20;

  class Sha1 {
    constructor() { this.h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]); this.w = new Int32Array(80); this.rest = new Uint8Array(64); this.kept = 0; this.length = 0; }
    block(b, o) {
      const w = this.w, h = this.h;
      for (let i = 0; i < 16; i++, o += 4) w[i] = (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
      for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
      let a = h[0], c = h[1], d = h[2], e = h[3], f = h[4];
      for (let i = 0; i < 80; i++) {
        const k = i < 20 ? ((c & d) | (~c & e)) + 0x5a827999 : i < 40 ? (c ^ d ^ e) + 0x6ed9eba1 : i < 60 ? ((c & d) | (c & e) | (d & e)) - 0x70e44324 : (c ^ d ^ e) - 0x359d3e2a;
        const t = (((a << 5) | (a >>> 27)) + k + f + w[i]) | 0;
        f = e; e = d; d = (c << 30) | (c >>> 2); c = a; a = t;
      }
      h[0] += a; h[1] += c; h[2] += d; h[3] += e; h[4] += f;
    }
    update(b) {
      let o = 0;
      this.length += b.length;
      if (this.kept) {
        o = 64 - this.kept; // only the end comes after a piece that is no multiple of 64 bytes, and it is long enough
        this.rest.set(b.subarray(0, o), this.kept);
        this.block(this.rest, 0); this.kept = 0;
      }
      for (; o + 64 <= b.length; o += 64) this.block(b, o);
      this.rest.set(b.subarray(o)); this.kept = b.length - o;
      return this;
    }
    hex() {
      const bits = this.length * 8, pad = new Uint8Array((this.kept < 56 ? 56 : 120) - this.kept + 8), v = new DataView(pad.buffer);
      pad[0] = 0x80; v.setUint32(pad.length - 8, Math.floor(bits / 4294967296)); v.setUint32(pad.length - 4, bits >>> 0);
      this.update(pad);
      return Array.from(this.h, (x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
    }
  }

  root.Hash = {
    sha1: (bytes) => new Sha1().update(bytes).hex(),
    async sha1Of(source, onProgress) {
      const s = new Sha1();
      for (let at = 0; at < source.size; at += PIECE) {
        const to = Math.min(source.size, at + PIECE);
        s.update(await source.read(at, to));
        if (onProgress) onProgress(to, source.size);
      }
      return s.hex();
    },
  };
})(typeof self !== 'undefined' ? self : globalThis);
