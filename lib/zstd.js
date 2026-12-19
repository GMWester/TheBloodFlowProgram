/*!
 * zstd for BloodFlow: the official zstd library compiled to WebAssembly (lib/zstd.wasm, built by
 * @bokuweb/zstd-wasm 0.0.28 from zstd's own source; zstd is BSD-3-Clause, the build MIT, see
 * THIRD_PARTY.md), with this small glue of our own. The same file in pages, workers (importScripts)
 * and Node. Licensed GPL-2.0-only.
 *
 *   ZSTD.load(wasm) -> Promise<Zstd>     wasm: the module's bytes (ArrayBuffer | Uint8Array) or its address
 *   Zstd.compress(bytes, level, dict?) -> Uint8Array   one zstd frame (the content size in its header)
 *   Zstd.decompress(bytes, rawSize?, dict?) -> Uint8Array  rawSize: the size it must have (else the frame's)
 *   Zstd.dictionary(bytes) -> dict   a zstd dictionary, put into zstd's memory once (then reused)
 *   Zstd.bound(n) -> the largest a frame of n bytes can be
 *   ZSTD.dictId(bytes) -> the dictionary a zstd frame was packed with, or a dictionary's own id (0: none)
 * Errors are thrown as Error('zstd: …').
 */
(function (root) {
  'use strict';
  var Z = {};
  var MAX = 2147483648; // the module's address space

  /** The build's minified names (from its own glue): what each export and import is. */
  function instantiate(bytes) {
    var mem = null;
    var imports = { a: {
      // emscripten_set_timeout: zstd sets no timers
      a: function () { return 0; },
      // emscripten_resize_heap: grow the memory to at least the size asked for
      b: function (want) {
        want >>>= 0;
        if (want > MAX) return 0;
        var have = mem.buffer.byteLength, size = Math.min(MAX, Math.max(want, Math.ceil(have * 1.25 / 65536) * 65536));
        try { mem.grow(Math.ceil((size - have) / 65536)); return 1; } catch (e) {
          try { mem.grow(Math.ceil((want - have) / 65536)); return 1; } catch (e2) { return 0; }
        }
      },
      // proc_exit and abort
      c: function (code) { throw new Error('zstd: exited (' + code + ')'); },
      d: function () { /* nothing to do */ },
      e: function () { throw new Error('zstd: aborted (out of memory?)'); }
    } };
    return WebAssembly.instantiate(bytes, imports).then(function (r) {
      var x = r.instance.exports;
      mem = x.f;
      x.g(); // the C runtime's constructors
      return api(x, function () { return mem; });
    });
  }

  function api(x, memory) {
    var isError = x.h, bound = x.i, compress = x.m, contentSize = x.p, decompress = x.r, malloc = x.s, free = x.t;
    var compressDict = x.l, decompressDict = x.q, cctx = 0, dctx = 0;
    function heap() { return new Uint8Array(memory().buffer); }
    function put(bytes) {
      var p = malloc(bytes.length || 1);
      if (!p) throw new Error('zstd: out of memory');
      heap().set(bytes, p);
      return p;
    }
    return {
      bound: function (n) { return bound(n) >>> 0; },
      dictionary: function (bytes) {
        var p = put(bytes);
        return { ptr: p, size: bytes.length, id: Z.dictId(bytes) };
      },
      compress: function (bytes, level, dict) {
        var cap = bound(bytes.length) >>> 0, sp = put(bytes), dp = malloc(cap);
        try {
          if (!dp) throw new Error('zstd: out of memory');
          if (dict && !cctx && !(cctx = x.j())) throw new Error('zstd: out of memory');
          var r = dict ? compressDict(cctx, dp, cap, sp, bytes.length, dict.ptr, dict.size, level | 0) : compress(dp, cap, sp, bytes.length, level | 0);
          if (isError(r)) throw new Error('zstd: the data could not be packed');
          return heap().slice(dp, dp + (r >>> 0));
        } finally { free(sp); if (dp) free(dp); }
      },
      decompress: function (bytes, rawSize, dict) {
        var sp = put(bytes), dp = 0;
        try {
          var size = rawSize;
          if (size == null) {
            var s = Number(contentSize(sp, bytes.length));
            if (!(s >= 0)) throw new Error('zstd: ' + (s === -1 ? 'the size is not in the frame' : 'not a zstd frame'));
            size = s;
          }
          if (size > MAX - 65536) throw new Error('zstd: too big for one piece');
          dp = malloc(size || 1);
          if (!dp) throw new Error('zstd: out of memory');
          if (dict && !dctx && !(dctx = x.n())) throw new Error('zstd: out of memory');
          var r = dict ? decompressDict(dctx, dp, size, sp, bytes.length, dict.ptr, dict.size) : decompress(dp, size, sp, bytes.length);
          if (isError(r)) throw new Error('zstd: the data is damaged');
          if ((r >>> 0) !== size) throw new Error('zstd: the data is damaged (' + (r >>> 0) + ' bytes, not ' + size + ')');
          return heap().slice(dp, dp + size);
        } finally { free(sp); if (dp) free(dp); }
      }
    };
  }

  /** The dictionary id in a zstd frame's header, or in a zstd dictionary itself (0 when there is none). */
  Z.dictId = function (b) {
    function le(o, n) { var v = 0; for (var i = n - 1; i >= 0; i--) v = v * 256 + b[o + i]; return v; }
    if (b.length >= 8 && b[0] === 0x37 && b[1] === 0xa4 && b[2] === 0x30 && b[3] === 0xec) return le(4, 4);
    if (b.length < 6 || b[0] !== 0x28 || b[1] !== 0xb5 || b[2] !== 0x2f || b[3] !== 0xfd) return 0;
    var fhd = b[4], size = [0, 1, 2, 4][fhd & 3], at = 5 + (fhd & 0x20 ? 0 : 1);
    return size && b.length >= at + size ? le(at, size) : 0;
  };

  Z.load = function (wasm) {
    var bytes = typeof wasm === 'string'
      ? fetch(wasm).then(function (r) { if (!r.ok) throw new Error('zstd: ' + wasm + ' could not be loaded'); return r.arrayBuffer(); })
      : Promise.resolve(wasm);
    return bytes.then(instantiate);
  };

  root.ZSTD = Z;
})(typeof self !== 'undefined' ? self : this);
