/*!
 * BloodExtractor archives: ZIP (and everything built on it: EPUB, DOCX/XLSX/PPTX, ODT, JAR, APK …),
 * TAR (plain, .gz, .xz), single .gz/.xz files and ZIM (Kiwix offline libraries such as
 * Wikipedia). Only what is needed is read, so very big archives open quickly. Licensed GPL-2.0-only.
 *
 *   Archive.sniff(head, name) -> 'zip' | 'tar' | 'gz' | 'xz' | 'zim' | 'bfza' | null
 *   Archive.useZstd(load) where load() -> Promise<{ unpack(data, size, dict) }>: zstd for Blood Flow Zip
 *     Archives (lib/zstd.js and lib/bfza.dict, loaded by the page when the first one opens)
 *   Archive.open(reader, { name }) -> Promise<archive>
 *     archive = { kind, name, count, info, entries (all of them; not for ZIM), list(from, n), find(path),
 *                 search(prefix, n), read(entry) -> Promise<Uint8Array> }
 *     entry = { index, path, name, size, packed, method, time (ms), dir, link, mime, title, namespace,
 *               redirect, note (why it cannot be read, when it cannot) }
 *   Archive.zip(files, { level }) -> Blob   files = [{ path, data (Uint8Array | Blob), time }]
 *   Archive.tar(files) -> Blob
 */
(function (root) {
  'use strict';
  var A = {}, FF = root.fflate;
  function le16(b, o) { return b[o] | (b[o + 1] << 8); }
  function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function le64(b, o) { return le32(b, o) + le32(b, o + 4) * 4294967296; }
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function utf8(b) { return new TextDecoder().decode(b); }
  function latin(b) { var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
  function cat(parts) { var n = 0, i; for (i = 0; i < parts.length; i++) n += parts[i].length; var o = new Uint8Array(n), p = 0; for (i = 0; i < parts.length; i++) { o.set(parts[i], p); p += parts[i].length; } return o; }
  function baseName(p) { var s = p.replace(/\/+$/, ''); return s.slice(s.lastIndexOf('/') + 1); }

  A.sniff = function (h, name) {
    var n = String(name || '').toLowerCase();
    if (h.length >= 8 && h[0] === 0x89 && str(h, 1, 4) === 'BFZA' && h[5] === 0x0d && h[6] === 0x0a && h[7] === 0x1a) return 'bfza';
    if (h.length >= 4 && le32(h, 0) === 72173914) return 'zim';
    if (h[0] === 0x50 && h[1] === 0x4b && (h[2] === 3 || h[2] === 5 || h[2] === 7) && (h[3] === 4 || h[3] === 6 || h[3] === 8)) return 'zip';
    if (h[0] === 0x1f && h[1] === 0x8b) return 'gz';
    if (h[0] === 0xfd && str(h, 1, 5) === '7zXZ\0') return 'xz';
    if (h.length >= 263 && (str(h, 257, 5) === 'ustar')) return 'tar';
    if (/\.tar$/.test(n) && h.length >= 512) return 'tar';
    // self-extracting and other ZIPs with something in front: the end of the central directory decides
    if (/\.(zip|jar|apk|aab|xpi|epub|docx|xlsx|pptx|odt|ods|odp|cbz|ipa|appx|vsix|nupkg|whl|kmz|3mf)$/.test(n)) return 'zip';
    return null;
  };

  A.open = function (rd, opts) {
    opts = opts || {};
    return rd.read(0, Math.min(rd.size, 512)).then(function (h) {
      var kind = A.sniff(h, opts.name);
      if (kind === 'zip') return zip(rd, opts);
      if (kind === 'zim') return zim(rd, opts);
      if (kind === 'tar') return tar(rd, opts, null);
      if (kind === 'gz' || kind === 'xz') return packed(rd, opts, kind);
      if (kind === 'bfza') return bfza(rd, opts);
      throw new Error('This is not an archive this module knows (ZIP, TAR, GZ, XZ, ZIM, BFZA)');
    });
  };

  function simple(kind, name, entries, read, info) {
    entries.forEach(function (e, i) { e.index = i; if (!e.name) e.name = baseName(e.path); });
    return {
      kind: kind, name: name, count: entries.length, entries: entries, info: info || {},
      list: function (from, n) { return Promise.resolve(entries.slice(from, from + n)); },
      find: function (path) { return Promise.resolve(entries.filter(function (e) { return e.path === path; })[0] || null); },
      search: function (q, n) { q = q.toLowerCase(); return Promise.resolve(entries.filter(function (e) { return e.path.toLowerCase().indexOf(q) >= 0; }).slice(0, n || 200)); },
      read: read
    };
  }

  // ------------------------------------------------------------------ Blood Flow Zip Archive (.bfza)
  var zstdLoad = null;
  A.useZstd = function (load) { zstdLoad = load; };
  /** BloodZip's archives through lib/bfza.js: listed from the index (or the frames of a cut-off one),
   *  every file checked against its checksum as it is read. */
  function bfza(rd, opts) {
    if (!zstdLoad || !root.BFZA) return Promise.reject(new Error('Blood Flow Zip Archives need zstd, which is not loaded here'));
    return Promise.resolve(zstdLoad()).then(function (z) {
      return root.BFZA.open(rd, { unpack: z.unpack });
    }).then(function (a) {
      var inner = [];
      var entries = a.entries.map(function (e, i) {
        inner[i] = e;
        var dir = e.kind === 'folder';
        return { path: dir ? e.path.replace(/\/?$/, '/') : e.path, size: dir ? 0 : e.size, packed: null, method: 'zstd', time: e.modified || 0, dir: dir,
          note: e.lost ? 'missing: the archive was cut off or damaged where it was' : undefined };
      });
      return simple('bfza', opts.name, entries, function (entry) { return a.read(inner[entry.index]); },
        { setting: a.info.setting, made: a.info.made, files: a.info.files, problems: a.problems.slice() });
    });
  }

  // ------------------------------------------------------------------ ZIP
  var ZIP_METHODS = { 0: 'stored', 8: 'deflate', 9: 'deflate64', 12: 'bzip2', 14: 'LZMA', 93: 'zstd', 95: 'xz', 98: 'PPMd', 99: 'AES' };
  function zip(rd, opts) {
    // ZIP volumes (.z01 … .zip read as one): every offset counts from the start of its volume
    var disks = opts.disks || null, cdDisk = 0;
    function at(disk, off) {
      if (!disks) return off;
      if (disks[disk] === undefined) throw new Error('Volume ' + (disk + 1) + ' of this ZIP is missing');
      return disks[disk] + off;
    }
    var tailLen = Math.min(rd.size, 65557 + 20);
    return rd.read(rd.size - tailLen, rd.size).then(function (t) {
      var e = -1;
      for (var i = t.length - 22; i >= 0; i--) if (t[i] === 0x50 && t[i + 1] === 0x4b && t[i + 2] === 5 && t[i + 3] === 6) { e = i; break; }
      if (e < 0) throw new Error('The end of this ZIP is missing (cut off?)');
      var count = le16(t, e + 10), cdSize = le32(t, e + 12), cdOff = le32(t, e + 16), base = rd.size - tailLen;
      cdDisk = le16(t, e + 6);
      if (!disks && le16(t, e + 4) > 0) throw new Error('This is the last volume of a split ZIP (.z01 … .zip): add the other volumes');
      // ZIP64: the locator in front of the end record points to the real numbers
      var loc = e - 20;
      var z64 = loc >= 0 && t[loc] === 0x50 && t[loc + 1] === 0x4b && t[loc + 2] === 6 && t[loc + 3] === 7 ? le64(t, loc + 8) : -1;
      var z64At = z64 >= 0 ? at(le32(t, loc + 4), z64) : -1;
      return (z64At >= 0 ? rd.read(z64At, z64At + 56).then(function (r) { count = le64(r, 32); cdSize = le64(r, 40); cdOff = le64(r, 48); cdDisk = le32(r, 20); }) : Promise.resolve()).then(function () {
        // data in front of the ZIP (self-extracting archives) moves every offset
        var shift = disks ? at(cdDisk, 0) : (z64 >= 0 ? 0 : base + e - cdSize - cdOff);
        if (shift < 0) shift = 0;
        return rd.read(cdOff + shift, cdOff + shift + cdSize).then(function (cd) {
          var list = [], p = 0;
          for (var k = 0; k < count && p + 46 <= cd.length; k++) {
            if (le32(cd, p) !== 0x02014b50) break;
            var flags = le16(cd, p + 8), method = le16(cd, p + 10), dt = le16(cd, p + 12), dd = le16(cd, p + 14);
            var packedSize = le32(cd, p + 20), size = le32(cd, p + 24), nl = le16(cd, p + 28), xl = le16(cd, p + 30), cl = le16(cd, p + 32), local = le32(cd, p + 42), disk = le16(cd, p + 34);
            var nameB = cd.subarray(p + 46, p + 46 + nl), x = cd.subarray(p + 46 + nl, p + 46 + nl + xl);
            var path = flags & 0x800 ? utf8(nameB) : (/^[\x00-\x7f]*$/.test(latin(nameB)) ? latin(nameB) : utf8(nameB));
            // ZIP64 extra field: the sizes and offset that did not fit
            for (var q = 0; q + 4 <= x.length;) {
              var id = le16(x, q), ln = le16(x, q + 2), r = q + 4;
              if (id === 1) {
                if (size === 0xffffffff) { size = le64(x, r); r += 8; }
                if (packedSize === 0xffffffff) { packedSize = le64(x, r); r += 8; }
                if (local === 0xffffffff) { local = le64(x, r); r += 8; }
                if (disk === 0xffff) { disk = le32(x, r); r += 4; }
              } else if (id === 0x7075 && x[r] === 1) path = utf8(x.subarray(r + 5, q + 4 + ln));
              q += 4 + ln;
            }
            var time = new Date(1980 + (dd >> 9), ((dd >> 5) & 15) - 1, dd & 31, dt >> 11, (dt >> 5) & 63, (dt & 31) * 2).getTime();
            var en = { path: path, size: size, packed: packedSize, method: method, time: time, dir: /\/$/.test(path), local: disks ? at(disk, local) : local + shift, flags: flags };
            if (flags & 1) en.note = 'protected by a password';
            else if (!/^(0|8|14|93|95)$/.test(String(method))) en.note = (ZIP_METHODS[method] || 'method ' + method) + ' compression cannot be read here';
            list.push(en);
            p += 46 + nl + xl + cl;
          }
          return simple('zip', opts.name, list, function (en) {
            if (en.note) return Promise.reject(new Error(en.path + ': ' + en.note));
            return rd.read(en.local, en.local + 30).then(function (h) {
              if (le32(h, 0) !== 0x04034b50) throw new Error(en.path + ': the entry is damaged');
              var at = en.local + 30 + le16(h, 26) + le16(h, 28);
              return rd.read(at, at + en.packed);
            }).then(function (d) { return unzipData(en, d); });
          }, { comment: '' });
        });
      });
    });
  }
  function unzipData(en, d) {
    if (en.method === 0) return d.slice();
    if (en.method === 8) return FF.inflateSync(d, { out: new Uint8Array(en.size) });
    if (en.method === 93) return root.fzstd.decompress(d);
    if (en.method === 95) return root.XZ.decompress(d);
    if (en.method === 14) {
      // version (2), properties size (2), properties (5), then raw LZMA
      var ps = le16(d, 2), props = d.subarray(4, 4 + ps), alone = new Uint8Array(13 + d.length - 4 - ps);
      alone.set(props.subarray(0, 5));
      for (var i = 0; i < 8; i++) alone[5 + i] = Math.floor(en.size / Math.pow(256, i)) & 255;
      alone.set(d.subarray(4 + ps), 13);
      return root.XZ.lzma(alone);
    }
    throw new Error(en.path + ': cannot be read here');
  }

  // ------------------------------------------------------------------ TAR (and gzip / xz)
  function octal(b, o, n) { var s = str(b, o, n).replace(/\0.*$/, '').trim(); if (b[o] & 0x80) { var v = 0; for (var i = 1; i < n; i++) v = v * 256 + b[o + i]; return v; } return s ? parseInt(s, 8) : 0; }
  /** Parses TAR headers from whole bytes (the archive or what a .tar.gz unpacks to). */
  function tarEntries(b) {
    var list = [], p = 0, longName = null, longLink = null, pax = {}, gpax = {};
    while (p + 512 <= b.length) {
      var h = b.subarray(p, p + 512);
      if (h.every(function (x) { return !x; })) break;
      var type = String.fromCharCode(h[156] || 48), size = octal(h, 124, 12), data = p + 512;
      var name = utf8(h.subarray(0, 100)).replace(/\0.*$/, ''), prefix = str(h, 257, 5) === 'ustar' ? utf8(h.subarray(345, 500)).replace(/\0.*$/, '') : '';
      var link = utf8(h.subarray(157, 257)).replace(/\0.*$/, '');
      var next = data + Math.ceil(size / 512) * 512;
      if (type === 'L') { longName = utf8(b.subarray(data, data + size)).replace(/\0+$/, ''); p = next; continue; }
      if (type === 'K') { longLink = utf8(b.subarray(data, data + size)).replace(/\0+$/, ''); p = next; continue; }
      if (type === 'x' || type === 'g') {
        var text = utf8(b.subarray(data, data + size)), into = type === 'x' ? pax : gpax, q = 0;
        while (q < text.length) {
          var sp = text.indexOf(' ', q), len = parseInt(text.slice(q, sp), 10);
          if (!(len > 0)) break;
          var rec = text.slice(sp + 1, q + len - 1), eqi = rec.indexOf('=');
          into[rec.slice(0, eqi)] = rec.slice(eqi + 1);
          q += len;
        }
        p = next; continue;
      }
      var path = pax.path || gpax.path || longName || (prefix ? prefix + '/' + name : name);
      if (pax.size) size = +pax.size;
      var en = { path: type === '5' && !/\/$/.test(path) ? path : path, size: size, packed: size, method: 0, time: Math.round(+(pax.mtime || octal(h, 136, 12)) * 1000),
        dir: type === '5', at: data, type: type };
      if (type === '2' || type === '1') { en.link = pax.linkpath || longLink || link; en.size = 0; }
      if (en.dir) en.path = en.path.replace(/\/$/, '');
      if (!/^[0-7\x00]$|^[25]$/.test(type) && type !== '1' && type !== '2') en.note = 'a special file (' + type + ')';
      list.push(en);
      p = data + Math.ceil(size / 512) * 512;
      longName = longLink = null; pax = {};
    }
    return list;
  }
  function tar(rd, opts, bytes) {
    var get = bytes ? Promise.resolve(bytes) : rd.read(0, rd.size);
    return get.then(function (b) {
      var list = tarEntries(b);
      return simple('tar', opts.name, list, function (en) {
        if (en.dir || en.link) return Promise.resolve(new Uint8Array(0));
        return Promise.resolve(b.slice(en.at, en.at + en.size));
      });
    });
  }
  function packed(rd, opts, kind) {
    return rd.read(0, rd.size).then(function (b) {
      var data = kind === 'gz' ? FF.gunzipSync(b) : root.XZ.decompress(b);
      if (data.length >= 263 && str(data, 257, 5) === 'ustar') return tar(null, opts, data);
      var name = String(opts.name || 'file').replace(/\.(gz|xz|tgz|txz)$/i, '');
      if (kind === 'gz' && b[3] & 8) { var e = 10; if (b[3] & 4) e += 2 + le16(b, 10); var z = b.indexOf(0, e); if (z > e) name = latin(b.subarray(e, z)); }
      return simple(kind, opts.name, [{ path: name, size: data.length, packed: b.length, method: kind === 'gz' ? 8 : 95, time: kind === 'gz' ? le32(b, 4) * 1000 : 0, dir: false }], function () { return Promise.resolve(data); });
    });
  }

  // ------------------------------------------------------------------ ZIM
  // openZIM: header, MIME types, pointer lists (sorted by path), directory entries, clusters of blobs
  // compressed with nothing (1), zlib (2), bzip2 (3, not here), xz (4) or zstd (5).
  function zim(rd, opts) {
    return rd.read(0, 80).then(function (h) {
      var Z = { major: le16(h, 4), minor: le16(h, 6), count: le32(h, 24), clusters: le32(h, 28), urlPtr: le64(h, 32), titlePtr: le64(h, 40), clusterPtr: le64(h, 48),
        mimePos: le64(h, 56), main: le32(h, 64), checksum: le64(h, 72) };
      return rd.read(Z.mimePos, Math.min(rd.size, Z.mimePos + 65536)).then(function (mb) {
        var mimes = [], p = 0;
        for (;;) { var z = mb.indexOf(0, p); if (z < 0 || z === p) break; mimes.push(latin(mb.subarray(p, z))); p = z + 1; }
        Z.mimes = mimes;
        var cache = new Map(), clusterCache = [];
        /** Directory entries i..i+n-1 (by path order), read together. */
        function dirents(i, n) {
          n = Math.max(0, Math.min(n, Z.count - i));
          if (!n) return Promise.resolve([]);
          return rd.read(Z.urlPtr + i * 8, Z.urlPtr + (i + n) * 8).then(function (pb) {
            var pos = [], lo = Infinity, hi = 0;
            for (var k = 0; k < n; k++) { var v = le64(pb, k * 8); pos.push(v); lo = Math.min(lo, v); hi = Math.max(hi, v); }
            // entries next to each other are read in one go; far apart ones one by one
            if (hi - lo < 4 << 20) return rd.read(lo, Math.min(rd.size, hi + 4096)).then(function (block) { return pos.map(function (v, k) { return dirent(block, v - lo, i + k); }); });
            return Promise.all(pos.map(function (v, k) { return rd.read(v, Math.min(rd.size, v + 4096)).then(function (b) { return dirent(b, 0, i + k); }); }));
          });
        }
        function dirent(b, o, index) {
          if (cache.has(index)) return cache.get(index);
          var mime = le16(b, o), plen = b[o + 2], ns = String.fromCharCode(b[o + 3]), e = { index: index, namespace: ns };
          var q;
          if (mime === 0xffff) { e.redirect = le32(b, o + 8); q = o + 12; } else { e.cluster = le32(b, o + 8); e.blob = le32(b, o + 12); q = o + 16; e.mime = Z.mimes[mime] || 'application/octet-stream'; }
          var z1 = b.indexOf(0, q), url = utf8(b.subarray(q, z1)), z2 = b.indexOf(0, z1 + 1), title = utf8(b.subarray(z1 + 1, z2));
          e.url = url; e.path = ns + '/' + url; e.title = title || url; e.name = baseName(url) || url;
          if (mime === 0xfffe || mime === 0xfffd) e.note = 'a deleted or old link entry';
          cache.set(index, e);
          if (cache.size > 200000) cache.clear();
          return e;
        }
        function at(i) { return dirents(i, 1).then(function (l) { return l[0]; }); }
        /** Binary search by path in the pointer list (sorted by namespace + path). */
        function lowerBound(path) {
          var lo = 0, hi = Z.count;
          function step() {
            if (lo >= hi) return Promise.resolve(lo);
            var mid = (lo + hi) >> 1;
            return at(mid).then(function (e) { if (e.path < path) lo = mid + 1; else hi = mid; return step(); });
          }
          return step();
        }
        function clusterBounds(ci) {
          return rd.read(Z.clusterPtr + ci * 8, Z.clusterPtr + ci * 8 + 16).then(function (b) {
            var start = le64(b, 0), end = ci + 1 < Z.clusters ? le64(b, 8) : Z.checksum || rd.size;
            return { start: start, end: end };
          });
        }
        function blob(ci, bi) {
          for (var k = 0; k < clusterCache.length; k++) if (clusterCache[k].ci === ci) return Promise.resolve(clusterCache[k].pick(bi));
          return clusterBounds(ci).then(function (cb) {
            return rd.read(cb.start, cb.start + 1).then(function (f) {
              var comp = f[0] & 15, ext = (f[0] & 16) ? 8 : 4;
              if (comp === 1 || comp === 0) {
                // stored: read only the offsets and the one blob
                return rd.read(cb.start + 1, cb.start + 1 + ext).then(function (first) {
                  var n = (ext === 8 ? le64(first, 0) : le32(first, 0)) / ext;
                  return rd.read(cb.start + 1 + bi * ext, cb.start + 1 + (bi + 2) * ext).then(function (ob) {
                    var a = ext === 8 ? le64(ob, 0) : le32(ob, 0), b2 = ext === 8 ? le64(ob, 8) : le32(ob, 4);
                    if (bi + 1 >= n + 0 && bi >= n - 1) { /* last offset */ }
                    return rd.read(cb.start + 1 + a, cb.start + 1 + b2);
                  });
                });
              }
              return rd.read(cb.start + 1, cb.end).then(function (data) {
                var raw;
                if (comp === 5) raw = root.fzstd.decompress(data);
                else if (comp === 4) raw = root.XZ.decompress(data);
                else if (comp === 2) raw = FF.unzlibSync(data);
                else throw new Error('This ZIM uses ' + (comp === 3 ? 'bzip2' : 'compression ' + comp) + ', which cannot be read here');
                var pick = function (i) {
                  var a = ext === 8 ? le64(raw, i * 8) : le32(raw, i * 4), b2 = ext === 8 ? le64(raw, (i + 1) * 8) : le32(raw, (i + 1) * 4);
                  return raw.subarray(a, b2);
                };
                clusterCache.push({ ci: ci, pick: pick });
                if (clusterCache.length > 4) clusterCache.shift();
                return pick(bi);
              });
            });
          });
        }
        /** Where blob bi of cluster ci lies in the file, when the cluster is not compressed (else null). */
        function blobSpan(ci, bi) {
          return clusterBounds(ci).then(function (cb) {
            return rd.read(cb.start, cb.start + 1).then(function (f) {
              var comp = f[0] & 15, ext = (f[0] & 16) ? 8 : 4;
              if (comp !== 0 && comp !== 1) return null;
              return rd.read(cb.start + 1 + bi * ext, cb.start + 1 + (bi + 2) * ext).then(function (ob) {
                var a = ext === 8 ? le64(ob, 0) : le32(ob, 0), b2 = ext === 8 ? le64(ob, 8) : le32(ob, 4);
                return { start: cb.start + 1 + a, end: cb.start + 1 + b2 };
              });
            });
          });
        }
        // titles: libraries since ZIM 6.1 list their articles by title in X/listing/titleOrdered/v1,
        // older ones list every entry by namespace and title from the header
        var titleList = null;
        function titles() {
          if (titleList) return titleList;
          titleList = arch.find('X/listing/titleOrdered/v1').then(function (e) {
            if (!e || e.cluster === undefined) return null;
            return blobSpan(e.cluster, e.blob).then(function (sp) {
              if (sp) return { count: (sp.end - sp.start) / 4, at: sp.start, ns: false };
              return read(e).then(function (b) { return { count: b.length / 4, mem: b, ns: false }; });
            });
          }).then(function (t) {
            if (t) return t;
            if (Z.titlePtr > 0 && Z.titlePtr + Z.count * 4 <= rd.size) return { count: Z.count, at: Z.titlePtr, ns: true };
            return null;
          }).catch(function () { return null; });
          return titleList;
        }
        function titleIndexes(t, i, n) {
          n = Math.max(0, Math.min(n, t.count - i));
          var get = t.mem ? Promise.resolve(t.mem.subarray(i * 4, (i + n) * 4)) : rd.read(t.at + i * 4, t.at + (i + n) * 4);
          return get.then(function (b) { var out = []; for (var k = 0; k < n; k++) out.push(le32(b, k * 4)); return out; });
        }
        /** Entries whose title starts with prefix (in namespace ns for the old list). */
        function byTitle(t, ns, prefix, n) {
          var lo = 0, hi = t.count;
          var before = function (e) { return t.ns ? (e.namespace < ns || (e.namespace === ns && e.title < prefix)) : e.title < prefix; };
          function step() {
            if (lo >= hi) return Promise.resolve(lo);
            var mid = (lo + hi) >> 1;
            return titleIndexes(t, mid, 1).then(function (ix) { return at(ix[0]); }).then(function (e) { if (before(e)) lo = mid + 1; else hi = mid; return step(); });
          }
          return step().then(function (first) {
            return titleIndexes(t, first, n).then(function (ix) {
              var out = [];
              return ix.reduce(function (p, i) {
                return p.then(function (stop) {
                  if (stop) return true;
                  return at(i).then(function (e) {
                    if ((t.ns && e.namespace !== ns) || e.title.indexOf(prefix) !== 0) return true;
                    out.push(e); return false;
                  });
                });
              }, Promise.resolve(false)).then(function () { return out; });
            });
          });
        }
        function read(e) {
          var hops = 0;
          function go(x) {
            if (x.redirect !== undefined) { if (++hops > 16) throw new Error('Too many redirects'); return at(x.redirect).then(go); }
            return blob(x.cluster, x.blob).then(function (b) { return b.slice(); });
          }
          return go(e);
        }
        var arch = {
          kind: 'zim', name: opts.name, count: Z.count, info: { version: Z.major + '.' + Z.minor, mainIndex: Z.main === 0xffffffff ? null : Z.main, newNamespaces: Z.major >= 6 && Z.minor >= 1 },
          list: dirents, read: read, _titles: function () { return titles(); },
          find: function (path) { return lowerBound(path).then(function (i) { return i < Z.count ? at(i).then(function (e) { return e.path === path ? e : null; }) : null; }); },
          /**
           * Entries for what someone typed: a path with its namespace ("C/wiki/Paris") is looked up
           * as a path; anything else by title and by name (as typed, capitalised, with spaces or
           * underscores), and in libraries of up to 100,000 entries also anywhere in a path or title.
           */
          search: function (q, n) {
            n = n || 200;
            q = String(q || '').trim();
            var found = [], seen = new Set();
            function take(l) { l.forEach(function (e) { if (found.length < n && !seen.has(e.index)) { seen.add(e.index); found.push(e); } }); }
            function byPath(prefix) {
              return lowerBound(prefix).then(function (i) { return dirents(i, Math.min(n, 1000)).then(function (l) { take(l.filter(function (e) { return e.path.indexOf(prefix) === 0; })); }); });
            }
            if (!q) return Promise.resolve([]);
            if (/^[A-Z\-]\//.test(q)) return byPath(q).then(function () { return found; });
            var cap = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
            var uniq = function (l) { return l.filter(function (x, i) { return x && l.indexOf(x) === i; }); };
            var spaced = q.replace(/_/g, ' '), joined = q.replace(/ /g, '_');
            var tv = uniq([q, cap(q), spaced, cap(spaced)]), pv = uniq([q, cap(q), joined, cap(joined)]);
            var steps = [];
            steps.push(function () {
              return titles().then(function (t) {
                if (!t) return null;
                var nss = t.ns ? (arch.info.newNamespaces ? ['C'] : ['A', 'I', 'C']) : [null];
                return tv.reduce(function (p, v) { return p.then(function () { return nss.reduce(function (p2, ns) { return p2.then(function () { if (found.length < n) return byTitle(t, ns, v, Math.min(n, 300)).then(take); }); }, Promise.resolve()); }); }, Promise.resolve());
              });
            });
            ['C', 'A', 'I', '-'].forEach(function (ns) { pv.forEach(function (v) { steps.push(function () { if (found.length < n) return byPath(ns + '/' + v); }); }); });
            steps.push(function () {
              if (found.length >= n || Z.count > 100000) return null;
              var lq = q.toLowerCase(), lj = joined.toLowerCase(), i = 0;
              function page() {
                if (i >= Z.count || found.length >= n) return Promise.resolve();
                return dirents(i, 2000).then(function (l) {
                  i += 2000;
                  take(l.filter(function (e) { var p = e.path.toLowerCase(); return p.indexOf(lq) >= 0 || p.indexOf(lj) >= 0 || e.title.toLowerCase().indexOf(lq) >= 0; }));
                  return page();
                });
              }
              return page();
            });
            return steps.reduce(function (p, f) { return p.then(f); }, Promise.resolve()).then(function () { return found; });
          }
        };
        // the library's own description (M/Title, M/Language …)
        var keys = ['Title', 'Description', 'Language', 'Creator', 'Publisher', 'Date', 'Name', 'Flavour', 'Tags', 'Source', 'Counter'];
        return keys.reduce(function (pr, k) {
          return pr.then(function () {
            return arch.find('M/' + k).then(function (e) { if (e) return read(e).then(function (b) { arch.info[k.toLowerCase()] = utf8(b); }); });
          });
        }, Promise.resolve()).then(function () { return arch; });
      });
    });
  }

  // ------------------------------------------------------------------ packing
  /** A ZIP of files, written piece by piece into a Blob (pictures and videos stored, the rest deflated). */
  A.zip = function (files, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var parts = [], z = new FF.Zip(function (err, chunk, final) { if (err) { reject(err); return; } parts.push(new Blob([chunk])); if (final) resolve(new Blob(parts, { type: 'application/zip' })); });
      files.reduce(function (p, f) {
        return p.then(function () {
          var store = opts.level === 0 || /\.(jpe?g|png|gif|webp|avif|jxl|mp4|mkv|webm|mov|mp3|m4a|aac|opus|ogg|flac|zip|gz|xz|zst|7z|rar|bmmf|zim)$/i.test(f.path);
          var e = store ? new FF.ZipPassThrough(f.path) : new FF.ZipDeflate(f.path, { level: opts.level || 6 });
          if (f.time) e.mtime = f.time;
          z.add(e);
          var data = f.data;
          if (data instanceof Uint8Array) { e.push(data, true); return null; }
          var at = 0, STEP = 8 << 20;
          if (!data.size) { e.push(new Uint8Array(0), true); return null; }
          var next = function () { return data.slice(at, at + STEP).arrayBuffer().then(function (ab) { at += ab.byteLength; e.push(new Uint8Array(ab), at >= data.size); return at < data.size ? next() : null; }); };
          return next();
        });
      }, Promise.resolve()).then(function () { z.end(); }, reject);
    });
  };
  /** A plain TAR (ustar; long names as pax records). */
  A.tar = function (files) {
    var parts = [];
    function header(name, size, type, time) {
      var h = new Uint8Array(512), enc = new TextEncoder();
      var put = function (s, o, n) { var b = enc.encode(s); h.set(b.subarray(0, n), o); };
      var oct = function (v, o, n) { put(v.toString(8).padStart(n - 1, '0'), o, n - 1); };
      put(name.length > 99 ? name.slice(0, 99) : name, 0, 100);
      oct(type === '5' ? 493 : 420, 100, 8); oct(0, 108, 8); oct(0, 116, 8); oct(size, 124, 12); oct(Math.floor((time || Date.now()) / 1000), 136, 12);
      h.fill(32, 148, 156); h[156] = type.charCodeAt(0); put('ustar', 257, 6); put('00', 263, 2);
      var sum = 0; for (var i = 0; i < 512; i++) sum += h[i];
      put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
      return h;
    }
    return files.reduce(function (p, f) {
      return p.then(function () { return f.data instanceof Uint8Array ? f.data : f.data.arrayBuffer().then(function (ab) { return new Uint8Array(ab); }); }).then(function (data) {
        var name = f.path;
        if (new TextEncoder().encode(name).length > 99) {
          var rec = ' path=' + name + '\n', len = rec.length + 2;
          len = new TextEncoder().encode(String(len) + rec).length;
          len = new TextEncoder().encode(String(len) + rec).length;
          var paxData = new TextEncoder().encode(len + rec);
          parts.push(header('PaxHeader', paxData.length, 'x', f.time), paxData, new Uint8Array((512 - paxData.length % 512) % 512));
        }
        parts.push(header(name, data.length, f.dir ? '5' : '0', f.time), data, new Uint8Array((512 - data.length % 512) % 512));
      });
    }, Promise.resolve()).then(function () { parts.push(new Uint8Array(1024)); return new Blob(parts, { type: 'application/x-tar' }); });
  };

  A._internal = { tarEntries: tarEntries };
  root.Archive = A;
})(typeof self !== 'undefined' ? self : this);
