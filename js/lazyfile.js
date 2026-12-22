/*!
 * BloodReEncoder lazy files: FFmpeg reads an input piece by piece instead of from a whole copy in
 * memory, so big videos (and many files at once) no longer fill the memory. Licensed GPL-2.0-only.
 *
 *   LazyFile.mount(FS, path, source, { piece, keep })   adds a read-only file to Emscripten's FS
 *       source = { size, read(from, to) -> Uint8Array }   synchronous (FFmpeg runs synchronously)
 *   LazyFile.blobSource(blob)          a File or Blob, read with FileReaderSync (workers)
 *   LazyFile.partsSource([source])     a file cut into parts: the sources read in order as one
 *   LazyFile.urlSource(url, size)      an address answering HTTP Range requests (BloodFlow's
 *                                      document addresses), read with synchronous requests
 * At most `keep` pieces of `piece` bytes are kept (16 × 1 MB by default), the most recently used.
 */
(function (root) {
  'use strict';
  var L = {};

  L.mount = function (FS, path, src, opts) {
    opts = opts || {};
    var PIECE = opts.piece || (1 << 20), KEEP = opts.keep || 16, cache = new Map();
    var cut = path.lastIndexOf('/');
    var dir = cut > 0 ? path.slice(0, cut) : cut === 0 ? '/' : (FS.cwd ? FS.cwd() : '/');
    var name = cut >= 0 ? path.slice(cut + 1) : path;
    var node = FS.createFile(dir, name, {}, true, false);
    function piece(n) {
      var p = cache.get(n);
      if (p) { cache.delete(n); cache.set(n, p); return p; }
      var from = n * PIECE, to = Math.min(src.size, from + PIECE);
      p = src.read(from, to);
      if (!p || p.length !== to - from) throw new Error('Could not read the file (' + (p ? p.length : 0) + ' of ' + (to - from) + ' bytes at ' + from + ')');
      cache.set(n, p);
      if (cache.size > KEEP) cache.delete(cache.keys().next().value);
      return p;
    }
    node.usedBytes = src.size;
    node.contents = null;
    var ops = {};
    Object.keys(node.stream_ops).forEach(function (k) { ops[k] = node.stream_ops[k]; });
    ops.read = function (stream, buffer, offset, length, position) {
      if (position >= src.size) return 0;
      var size = Math.min(src.size - position, length), done = 0;
      while (done < size) {
        var at = position + done, n = Math.floor(at / PIECE), p = piece(n), o = at - n * PIECE;
        var k = Math.min(p.length - o, size - done);
        buffer.set(p.subarray(o, o + k), offset + done);
        done += k;
      }
      return size;
    };
    ops.write = function () { throw new FS.ErrnoError ? new FS.ErrnoError(63) : new Error('read only'); };
    ops.mmap = function () { throw new FS.ErrnoError ? new FS.ErrnoError(43) : new Error('no mmap'); };
    node.stream_ops = ops;
    node.lazy = { cached: function () { return cache.size; } };
    return node;
  };

  L.blobSource = function (blob) {
    var r = new root.FileReaderSync();
    return { size: blob.size, read: function (from, to) { return new Uint8Array(r.readAsArrayBuffer(blob.slice(from, to))); } };
  };

  /** Throws when the address does not answer ranges (the caller then reads the file whole). */
  L.urlSource = function (url, size) {
    var get = function (from, to) {
      var x = new root.XMLHttpRequest();
      x.open('GET', url, false);
      x.responseType = 'arraybuffer';
      x.setRequestHeader('Range', 'bytes=' + from + '-' + (to - 1));
      x.send();
      if (x.status !== 206 || !x.response) throw new Error('no ranges (' + x.status + ')');
      var total = /\/(\d+)\s*$/.exec(x.getResponseHeader('Content-Range') || '');
      if (total) size = +total[1];
      return new Uint8Array(x.response);
    };
    var first = get(0, 1);
    if (!size || first.length !== 1) throw new Error('unknown size');
    return { size: size, read: get };
  };

  L.partsSource = function (list) {
    var starts = [], size = 0;
    list.forEach(function (p) { starts.push(size); size += p.size; });
    return {
      size: size,
      read: function (from, to) {
        to = Math.min(to, size);
        var out = new Uint8Array(Math.max(0, to - from));
        for (var i = 0; i < list.length; i++) {
          var s = starts[i], e = s + list[i].size;
          if (e <= from || s >= to) continue;
          var a = Math.max(from, s), b = Math.min(to, e);
          out.set(list[i].read(a - s, b - s), a - from);
        }
        return out;
      }
    };
  };

  root.LazyFile = L;
})(typeof self !== 'undefined' ? self : this);
