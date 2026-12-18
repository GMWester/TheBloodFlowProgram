/*!
 * BloodReEncoder repair: CRC-32 and a streaming inflate that says where a deflate stream ends, so
 * a ZIP entry whose sizes come after its data, or one gzip member after another, can be followed
 * without reading a whole file into memory. Licensed GPL-2.0-only.
 *
 *   Flate.crc32(bytes, crc)                      -> number (continues a running CRC; 0 starts one)
 *   Flate.inflateRange(file, from, opts)         -> Promise<{ ok, end, size, crc, error }>
 *       raw deflate from `from`, read in pieces; ok: the stream ended and `end` is just after its
 *       last byte; error: 'cut off' (the input ran out first) or 'damaged' (it cannot be unpacked).
 *       size and crc cover what was unpacked. opts = { to, piece, onData(chunk), onProgress(at) }
 *   Flate.crcRange(file, from, to, opts)         -> Promise<{ size, crc }> of stored bytes
 *
 *   file = { size, read(from, to) -> Promise<Uint8Array> }
 */
(function (root) {
  'use strict';
  var F = {}, PIECE = 4 << 20;

  var TABLE = (function () {
    var t = new Int32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
    return t;
  })();
  F.crc32 = function (b, crc) {
    var c = ~(crc || 0);
    for (var i = 0, n = b.length; i < n; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };

  /**
   * fflate's streaming Inflate keeps its state in `s`: once the last block's end has been read,
   * s.f is set and s.l (the current block's table) is cleared; `p` holds the input not used yet
   * and s.p the bit where the stream stopped inside its first byte.
   */
  F.inflateRange = function (file, from, opts) {
    opts = opts || {};
    var to = Math.min(opts.to === undefined ? file.size : opts.to, file.size), piece = opts.piece || PIECE;
    var size = 0, crc = 0, at = from, pushed = 0;
    var inf = new root.fflate.Inflate(function (chunk) {
      if (!chunk.length) return;
      size += chunk.length;
      crc = F.crc32(chunk, crc);
      if (opts.onData) opts.onData(chunk);
    });
    function out(ok, end, error) { return { ok: ok, end: end, size: size, crc: crc, error: error || null }; }
    function step() {
      if (at >= to) return Promise.resolve(out(false, at, 'cut off'));
      var b = Math.min(to, at + piece);
      return file.read(at, b).then(function (chunk) {
        if (!chunk.length) return out(false, at, 'cut off');
        try { inf.push(chunk, false); } catch (e) { return out(false, at, 'damaged'); }
        pushed += chunk.length;
        at += chunk.length;
        var s = inf.s;
        if (s.f && !s.l) return out(true, from + pushed - inf.p.length + ((s.p + 7) >> 3));
        if (opts.onProgress) opts.onProgress(at);
        return step();
      });
    }
    return step();
  };

  F.crcRange = function (file, from, to, opts) {
    opts = opts || {};
    var piece = opts.piece || PIECE, crc = 0, size = 0, at = from;
    function step() {
      if (at >= to) return Promise.resolve({ size: size, crc: crc });
      return file.read(at, Math.min(to, at + piece)).then(function (c) {
        if (!c.length) return { size: size, crc: crc };
        crc = F.crc32(c, crc);
        size += c.length;
        at += c.length;
        if (opts.onData) opts.onData(c);
        if (opts.onProgress) opts.onProgress(at);
        return step();
      });
    }
    return step();
  };

  root.Flate = F;
})(typeof self !== 'undefined' ? self : this);
