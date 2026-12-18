/*!
 * BloodReEncoder sources: where an added file's bytes are, read only when needed. Videos and
 * sound are handed to FFmpeg as a reference (it reads them piece by piece in its worker), so the
 * page never holds whole copies of them. Licensed GPL-2.0-only.
 *
 *   Source.ofDoc(doc)            a BloodFlow document (opened, picked, shared)
 *   Source.ofFile(file)          a dropped File (or any Blob with a name)
 *   Source.ofBytes(name, bytes)  bytes already in memory
 *   Source.ofParts(name, srcs)   a file cut into parts, read across them in order
 *   Source.head(src, n)          -> Promise<Uint8Array> the first n bytes (fewer for short files)
 *   Source.bytes(src)            -> Promise<Uint8Array> the whole file
 *   Source.range(src, from, to)  -> Promise<Uint8Array>
 *   Source.input(src)            what Engine.run takes: Uint8Array | { blob } | { url, size } |
 *                                { parts: [{ blob } | { url, size }] }
 */
(function (root) {
  'use strict';
  var S = {};
  function abs(u) { try { return new URL(u, root.location && root.location.href).href; } catch (e) { return u; } }

  S.ofDoc = function (doc) { return { name: doc.name, size: doc.size || 0, doc: doc, url: abs(doc.stream || doc.url), fetchUrl: abs(doc.url) }; };
  S.ofFile = function (file) { return { name: file.name || 'file', size: file.size, file: file }; };
  S.ofBytes = function (name, bytes) { return { name: name, size: bytes.length, bytes: bytes }; };
  S.ofParts = function (name, srcs) { var n = 0; srcs.forEach(function (s) { n += s.size; }); return { name: name, size: n, parts: srcs }; };

  /** The first n bytes, without reading the rest (a document's address answers ranges). */
  S.head = function (src, n) { return S.range(src, 0, Math.min(n, src.size || n)); };

  S.range = function (src, from, to) {
    if (src.parts) {
      // the parts that hold from..to, each asked only for its share
      to = Math.min(to, src.size);
      var jobs = [], at = 0;
      src.parts.forEach(function (p) {
        var s = at, e = at + p.size;
        at = e;
        if (e > from && s < to) jobs.push(S.range(p, Math.max(from, s) - s, Math.min(to, e) - s));
      });
      return Promise.all(jobs).then(function (bs) {
        if (bs.length === 1) return bs[0];
        var all = new Uint8Array(Math.max(0, to - from)), o = 0;
        bs.forEach(function (b) { all.set(b, o); o += b.length; });
        return all;
      });
    }
    if (src.bytes) return Promise.resolve(src.bytes.subarray(from, Math.min(to, src.bytes.length)));
    if (src.file) return src.file.slice(from, to).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    return fetch(src.fetchUrl, { headers: { Range: 'bytes=' + from + '-' + (to - 1) } }).then(function (r) {
      if (r.status === 206) return r.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
      if (!r.ok && r.status !== 0) throw new Error('Cannot read ' + src.name + ' (' + r.status + ')');
      // no ranges: read up to `to` and stop the download there
      var reader = r.body.getReader(), parts = [], got = 0;
      var pump = function () {
        return reader.read().then(function (x) {
          if (x.done || got >= to) { reader.cancel().catch(function () { /* stopped */ }); return; }
          parts.push(x.value); got += x.value.length;
          return pump();
        });
      };
      return pump().then(function () {
        var all = new Uint8Array(got), o = 0;
        parts.forEach(function (p) { all.set(p, o); o += p.length; });
        return all.subarray(from, Math.min(to, got));
      });
    });
  };

  S.bytes = function (src) {
    if (src.parts) return S.range(src, 0, src.size);
    if (src.bytes) return Promise.resolve(src.bytes);
    if (src.file) return src.file.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    return fetch(src.fetchUrl).then(function (r) {
      if (!r.ok && r.status !== 0) throw new Error('Cannot read ' + src.name + ' (' + r.status + ')');
      return r.arrayBuffer();
    }).then(function (ab) { return new Uint8Array(ab); });
  };

  S.input = function (src) {
    if (src.parts) return { parts: src.parts.map(function (p) { var i = S.input(p); return i instanceof Uint8Array ? { blob: new Blob([i]) } : i; }) };
    if (src.bytes) return src.bytes;
    if (src.file) return { blob: src.file };
    return { url: src.url, size: src.size };
  };

  root.Source = S;
})(typeof self !== 'undefined' ? self : this);
