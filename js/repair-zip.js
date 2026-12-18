/*!
 * BloodReEncoder repair: ZIP archives and everything built on them (Word, Excel, PowerPoint,
 * OpenDocument, EPUB, APK, JAR, comic books …). Every entry that survived is kept byte for byte
 * (its header, data and data descriptor) and checked against its CRC-32; the table of contents
 * (central directory) is written again. Locked entries are kept as they are, never unlocked.
 * Licensed GPL-2.0-only.
 *
 *   RepairZip.scan(file, { verify, at, onProgress }) -> Promise<Scan>
 *     Scan = { entries: [Entry], cd: { found, ok, count, comment }, junk, skipped, problems }
 *   RepairZip.look(file, kind)          -> Promise<{ problems, note }>
 *   RepairZip.repair(file, kind, opts)  -> Promise<{ status, parts, fixed, lost, notes, check, error }>
 *     file = { name, size, read(from, to) -> Promise<Uint8Array>, slice?(from, to) -> Blob }
 */
(function (root) {
  'use strict';
  var Z = {}, PIECE = 4 << 20, MAX = 0xffffffff;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function u64(b, o) { return u32(b, o) + u32(b, o + 4) * 4294967296; }
  function sig(b, o, c, d) { return b[o] === 0x50 && b[o + 1] === 0x4b && b[o + 2] === c && b[o + 3] === d; }
  function same(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
  function nameOf(bytes, flags) {
    try { return new TextDecoder('utf-8', { fatal: !(flags & 0x800) }).decode(bytes); } catch (e) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; }
  }
  /** A writer of little-endian fields. */
  function Out(n) { var b = new Uint8Array(n), p = 0; return {
    b: b, w16: function (v) { b[p++] = v & 255; b[p++] = (v >>> 8) & 255; },
    w32: function (v) { b[p++] = v & 255; b[p++] = (v >>> 8) & 255; b[p++] = (v >>> 16) & 255; b[p++] = (v >>> 24) & 255; },
    w64: function (v) { var hi = Math.floor(v / 4294967296); this.w32(v - hi * 4294967296); this.w32(hi); },
    put: function (a) { b.set(a, p); p += a.length; }
  }; }
  /** The zip64 values in an extra field: the ones whose 32-bit field is full, in this order. */
  function zip64(extra, want) {
    for (var i = 0; i + 4 <= extra.length;) {
      var id = u16(extra, i), n = u16(extra, i + 2), p = i + 4, out = {};
      if (id === 1) {
        for (var k = 0; k < want.length; k++) { if (p + 8 > i + 4 + n) break; out[want[k]] = u64(extra, p); p += 8; }
        return out;
      }
      i += 4 + n;
    }
    return {};
  }
  function withoutZip64(extra) {
    var parts = [], i = 0;
    while (i + 4 <= extra.length) { var n = u16(extra, i + 2); if (u16(extra, i) !== 1) parts.push(extra.subarray(i, Math.min(extra.length, i + 4 + n))); i += 4 + n; }
    var len = 0; parts.forEach(function (p) { len += p.length; });
    var o = new Uint8Array(len), at = 0;
    parts.forEach(function (p) { o.set(p, at); at += p.length; });
    return o;
  }
  /** Small reads through a 1 MB window, so walking many headers costs one read per MB. */
  function Window(file) {
    var from = -1, buf = null;
    return function (a, n) {
      if (buf && a >= from && a + n <= from + buf.length) return Promise.resolve(buf.subarray(a - from, a - from + n));
      if (n > PIECE) return file.read(a, Math.min(file.size, a + n));
      return file.read(a, Math.min(file.size, a + Math.max(n, 1 << 20))).then(function (b) { from = a; buf = b; return b.subarray(0, Math.min(n, b.length)); });
    };
  }
  /** A local header that looks real (resyncing after damage must not stop on data that only looks like one). */
  function plausible(h) {
    var need = u16(h, 4), method = u16(h, 8), n = u16(h, 26);
    return need <= 100 && (method <= 20 || method === 93 || method === 95 || method === 96 || method === 97 || method === 98 || method === 99) && n > 0 && n <= 1024;
  }

  // ------------------------------------------------------------------ reading
  Z.scan = function (file, opts) {
    opts = opts || {};
    var F = root.Flate, get = Window(file), size = file.size, at = opts.at || 0;
    var s = { entries: [], cd: { found: false, ok: false, count: 0, comment: null }, junk: at, skipped: 0, problems: [] };
    var progress = opts.onProgress || function () {};

    function end() {
      var tailLen = Math.min(size, 65557 + 20), base = size - tailLen;
      return file.read(base, size).then(function (t) {
        for (var i = t.length - 22; i >= 0; i--) {
          if (!sig(t, i, 5, 6)) continue;
          var clen = u16(t, i + 20);
          if (i + 22 + clen > t.length) continue;
          var e = { pos: base + i, count: u16(t, i + 10), cdSize: u32(t, i + 12), cdOff: u32(t, i + 16), comment: t.slice(i + 22, i + 22 + clen), recPos: base + i };
          var L = i - 20;
          if (L >= 0 && sig(t, L, 6, 7)) {
            var stated = u64(t, L + 8), guess = base + L - 56;
            return file.read(stated, stated + 56).then(function (r) {
              if (sig(r, 0, 6, 6)) return r;
              return guess >= 0 ? file.read(guess, guess + 56) : r;
            }).then(function (r) {
              if (sig(r, 0, 6, 6)) { e.count = u64(r, 32); e.cdSize = u64(r, 40); e.cdOff = u64(r, 48); e.recPos = base + L - 56; }
              return e;
            });
          }
          return e;
        }
        return null;
      });
    }
    /** The table of contents: its records in order, or null when it cannot be read whole. */
    function table(e) {
      var shift = e.recPos - e.cdSize - e.cdOff, pos = e.cdOff + shift, stop = pos + e.cdSize, list = [];
      if (shift < 0 || pos < 0) return Promise.resolve({ list: null, shift: 0, partial: [] });
      function next() {
        if (list.length >= e.count) return Promise.resolve({ list: pos === stop ? list : null, shift: shift, partial: list });
        if (pos + 46 > stop) return Promise.resolve({ list: null, shift: shift, partial: list });
        return get(pos, 46).then(function (h) {
          if (h.length < 46 || !sig(h, 0, 1, 2)) return { list: null, shift: shift, partial: list };
          var n = u16(h, 28), m = u16(h, 30), k = u16(h, 32);
          return get(pos + 46, n + m + k).then(function (v) {
            var en = { made: u16(h, 4), need: u16(h, 6), flags: u16(h, 8), method: u16(h, 10), time: u16(h, 12), date: u16(h, 14), crc: u32(h, 16),
              csize: u32(h, 20), usize: u32(h, 24), iattr: u16(h, 36), eattr: u32(h, 38), start: u32(h, 42),
              nameBytes: v.slice(0, n), extra: v.slice(n, n + m), comment: v.slice(n + m, n + m + k), fromTable: true };
            var want = [];
            if (en.usize === MAX) want.push('usize');
            if (en.csize === MAX) want.push('csize');
            if (en.start === MAX) want.push('start');
            if (want.length) { var z = zip64(en.extra, want); for (var w in z) en[w] = z[w]; }
            en.start += shift;
            en.name = nameOf(en.nameBytes, en.flags);
            list.push(en);
            pos += 46 + n + m + k;
            return next();
          });
        });
      }
      return next();
    }
    /** Checks a table entry against its local header: where its data and its end are. */
    function local(en) {
      if (en.start + 30 > size) { en.problem = 'cut off'; return Promise.resolve(); }
      return get(en.start, 30).then(function (h) {
        if (!sig(h, 0, 3, 4) || u16(h, 8) !== en.method) { en.problem = 'damaged'; return null; }
        var n = u16(h, 26), m = u16(h, 28);
        return get(en.start + 30, n + m).then(function (v) {
          if (!same(v.subarray(0, n), en.nameBytes)) { en.problem = 'damaged'; return null; }
          en.localExtra = v.slice(n, n + m);
          en.dataStart = en.start + 30 + n + m;
          en.dataEnd = en.dataStart + en.csize;
          if (en.dataEnd > size) { en.problem = 'cut off'; return null; }
          en.end = en.dataEnd;
          if (!(en.flags & 8)) return null;
          var big = !!zip64(en.localExtra, ['usize']).usize || en.csize >= MAX || en.usize >= MAX;
          return get(en.dataEnd, 24).then(function (d) {
            var len = (sig(d, 0, 7, 8) ? 4 : 0) + (big ? 20 : 12);
            if (en.dataEnd + len > size) { en.problem = 'cut off'; return; }
            en.end = en.dataEnd + len;
          });
        });
      });
    }
    /** No table of contents: the entries one after another, as they are in the file. */
    function walk(known) {
      var pos = at;
      function lost(en, why) { en.problem = why; s.entries.push(en); }
      function next() {
        progress(pos / size);
        if (pos + 4 > size) return Promise.resolve();
        return get(pos, 30).then(function (h) {
          if (sig(h, 0, 1, 2) || sig(h, 0, 5, 6) || sig(h, 0, 6, 6)) return null;
          if (!sig(h, 0, 3, 4) || h.length < 30 || !plausible(h)) return h.length < 30 && sig(h, 0, 3, 4) ? null : resync(pos + 1);
          var en = { flags: u16(h, 6), need: u16(h, 4), method: u16(h, 8), time: u16(h, 10), date: u16(h, 12), crc: u32(h, 14), csize: u32(h, 18), usize: u32(h, 22), start: pos, made: 20, iattr: 0, eattr: 0, comment: new Uint8Array(0) };
          var n = u16(h, 26), m = u16(h, 28);
          return get(pos + 30, n + m).then(function (v) {
            en.nameBytes = v.slice(0, n);
            en.name = nameOf(en.nameBytes, en.flags);
            en.localExtra = en.extra = v.slice(n, n + m);
            en.dataStart = pos + 30 + n + m;
            var t = known[en.name];
            if (t) { en.made = t.made; en.iattr = t.iattr; en.eattr = t.eattr; en.comment = t.comment; en.extra = t.extra; }
            if (en.dataStart > size) { lost(en, 'cut off'); return null; }
            var z = zip64(en.localExtra, ['usize', 'csize']), big = z.usize !== undefined;
            if (en.usize === MAX && z.usize !== undefined) en.usize = z.usize;
            if (en.csize === MAX && z.csize !== undefined) en.csize = z.csize;
            if (!(en.flags & 8)) {
              en.dataEnd = en.end = en.dataStart + en.csize;
              if (en.dataEnd > size) { lost(en, 'cut off'); return null; }
              s.entries.push(en);
              pos = en.end;
              return next();
            }
            // sizes after the data: deflate says where it ends, the descriptor follows (locked
            // data cannot be unpacked: its descriptor is found by its size instead)
            if (en.method === 8 && !(en.flags & 1)) {
              return F.inflateRange(file, en.dataStart, {}).then(function (r) {
                if (!r.ok && r.error === 'cut off') { lost(en, 'cut off'); return null; }
                if (!r.ok) { lost(en, 'damaged'); return resync(en.dataStart); }
                en.dataEnd = r.end;
                return get(r.end, 24).then(function (d) {
                  var o = sig(d, 0, 7, 8) ? 4 : 0, cs = r.end - en.dataStart;
                  var size64 = u64(d, o + 4) === cs, len = o + (size64 || big ? 20 : 12);
                  if (d.length < len) { lost(en, 'cut off'); return null; }
                  en.crc = u32(d, o);
                  en.csize = cs;
                  en.usize = size64 || big ? u64(d, o + 12) : u32(d, o + 8);
                  en.end = r.end + len;
                  en.checked = true;
                  en.ok = r.crc === en.crc && r.size === en.usize;
                  if (!en.ok) en.problem = 'damaged';
                  s.entries.push(en);
                  pos = en.end;
                  return next();
                });
              });
            }
            return descriptor(en.dataStart).then(function (p) {
              if (p < 0) { lost(en, 'cut off'); return null; }
              return get(p, 24).then(function (d) {
                en.crc = u32(d, 4); en.csize = p - en.dataStart; en.usize = big ? u64(d, 16) : u32(d, 12);
                en.dataEnd = p; en.end = p + (big ? 24 : 16);
                s.entries.push(en);
                pos = en.end;
                return next();
              });
            });
          });
        });
      }
      /** Stored data with its sizes after it: the descriptor whose size is the distance to it. */
      function descriptor(from) {
        var p = from;
        function more() {
          if (p >= size) return Promise.resolve(-1);
          return file.read(p, Math.min(size, p + PIECE + 24)).then(function (b) {
            for (var i = 0; i + 16 <= b.length; i++) if (sig(b, i, 7, 8) && (u32(b, i + 8) === p + i - from || u64(b, i + 8) === p + i - from)) return p + i;
            p += PIECE;
            return more();
          });
        }
        return more();
      }
      /** After damage: the next local header that looks real. */
      function resync(from) {
        var p = from;
        function more() {
          if (p + 30 > size) { s.skipped += size - from; return Promise.resolve(); }
          return file.read(p, Math.min(size, p + PIECE + 30)).then(function (b) {
            for (var i = 0; i + 30 <= b.length; i++) {
              if (sig(b, i, 3, 4) && plausible(b.subarray(i, i + 30))) { s.skipped += p + i - from; pos = p + i; return next(); }
            }
            p += PIECE;
            return more();
          });
        }
        return more();
      }
      return next();
    }
    /** Every entry's data against its CRC-32 (deflate unpacked; locked and unknown methods kept as they are). */
    function verify() {
      var list = s.entries.filter(function (en) { return !en.problem && !en.checked; }), i = 0;
      function next() {
        if (i >= list.length) return Promise.resolve();
        var en = list[i++];
        progress(en.start / size);
        if (en.flags & 1) { en.locked = true; return next(); }
        var job;
        if (en.method === 8) job = F.inflateRange(file, en.dataStart, { to: en.dataEnd }).then(function (r) { return r.ok && r.crc === en.crc && r.size === en.usize; });
        else if (en.method === 0) job = F.crcRange(file, en.dataStart, en.dataEnd).then(function (r) { return r.crc === en.crc && r.size === en.usize; });
        else { en.unchecked = true; return next(); }
        return job.then(function (ok) { en.checked = true; en.ok = ok; if (!ok) en.problem = 'damaged'; return next(); });
      }
      return next();
    }

    return end().then(function (e) {
      if (!e) return null;
      s.cd.found = true;
      s.cd.comment = e.comment;
      s.cd.count = e.count;
      return table(e).then(function (t) {
        if (t.shift > 0) s.junk = t.shift;
        if (!t.list) { s.partial = t.partial; return null; }
        s.cd.ok = true;
        return t.list;
      });
    }).then(function (list) {
      if (list) {
        list.sort(function (a, b) { return a.start - b.start; });
        s.entries = list;
        var j = 0;
        var check = function () {
          if (j >= list.length) return Promise.resolve();
          var en = list[j++];
          // a quick look reads the first and last 64 local headers only
          if (!opts.verify && j > 64 && j <= list.length - 64) { en.end = en.start; return check(); }
          return local(en).then(check);
        };
        return check();
      }
      var known = {};
      (s.partial || []).forEach(function (t) { known[t.name] = t; });
      if (!opts.verify && !s.cd.found) return null;
      if (!opts.verify) return null;
      return walk(known);
    }).then(function () {
      return opts.verify ? verify() : null;
    }).then(function () {
      progress(-1);
      s.entries.forEach(function (en) { if (!en.problem && opts.verify && en.checked) en.ok = true; });
      if (!s.cd.found) s.problems.push('its table of contents is missing (the file was cut off)');
      else if (!s.cd.ok) s.problems.push('its table of contents is damaged');
      var bad = s.entries.filter(function (en) { return en.problem; }).length;
      if (bad) s.problems.push(bad + (bad === 1 ? ' entry is' : ' entries are') + ' damaged or cut off');
      if (s.junk) s.problems.push(s.junk + ' bytes of junk come before the start');
      return s;
    });
  };

  // ------------------------------------------------------------------ writing
  function tableRecord(en, offset) {
    var needU = en.usize >= MAX, needC = en.csize >= MAX, needO = offset >= MAX, z = (needU ? 8 : 0) + (needC ? 8 : 0) + (needO ? 8 : 0);
    var extra = withoutZip64(en.extra || new Uint8Array(0)), n = en.nameBytes.length, m = extra.length + (z ? 4 + z : 0), k = en.comment.length;
    var o = Out(46 + n + m + k);
    o.w32(0x02014b50); o.w16(en.made || 20); o.w16(z ? Math.max(45, en.need) : en.need); o.w16(en.flags); o.w16(en.method); o.w16(en.time); o.w16(en.date);
    o.w32(en.crc); o.w32(needC ? MAX : en.csize); o.w32(needU ? MAX : en.usize); o.w16(n); o.w16(m); o.w16(k); o.w16(0); o.w16(en.iattr || 0); o.w32(en.eattr || 0); o.w32(needO ? MAX : offset);
    o.put(en.nameBytes); o.put(extra);
    if (z) { o.w16(1); o.w16(z); if (needU) o.w64(en.usize); if (needC) o.w64(en.csize); if (needO) o.w64(offset); }
    o.put(en.comment);
    return o.b;
  }
  function endRecords(count, cdSize, cdOff, comment) {
    var big = count >= 0xffff || cdSize >= MAX || cdOff >= MAX, parts = [];
    if (big) {
      var r = Out(56 + 20);
      r.w32(0x06064b50); r.w64(44); r.w16(45); r.w16(45); r.w32(0); r.w32(0); r.w64(count); r.w64(count); r.w64(cdSize); r.w64(cdOff);
      r.w32(0x07064b50); r.w32(0); r.w64(cdOff + cdSize); r.w32(1);
      parts.push(r.b);
    }
    var e = Out(22 + comment.length);
    e.w32(0x06054b50); e.w16(0); e.w16(0); e.w16(Math.min(count, 0xffff)); e.w16(Math.min(count, 0xffff)); e.w32(Math.min(cdSize, MAX)); e.w32(Math.min(cdOff, MAX)); e.w16(comment.length); e.put(comment);
    parts.push(e.b);
    return parts;
  }
  /** The bytes from..to of the original: a slice when it is a File, else read in pieces. */
  function pieces(file, from, to, out) {
    if (file.slice) { out.push(file.slice(from, to)); return Promise.resolve(); }
    var p = from;
    function more() {
      if (p >= to) return Promise.resolve();
      var b = Math.min(to, p + PIECE);
      return file.read(p, b).then(function (c) { out.push(c); p = b; return more(); });
    }
    return more();
  }
  function blobFile(blob) {
    return { size: blob.size, read: function (a, b) { return blob.slice(a, b).arrayBuffer().then(function (x) { return new Uint8Array(x); }); }, slice: function (a, b) { return blob.slice(a, b); } };
  }

  var MAIN = { docx: ['word/document.xml', 'Word'], xlsx: ['xl/workbook.xml', 'Excel'], pptx: ['ppt/presentation.xml', 'PowerPoint'], odt: ['content.xml', 'LibreOffice'], ods: ['content.xml', 'LibreOffice'],
    odp: ['content.xml', 'LibreOffice'], odg: ['content.xml', 'LibreOffice'], epub: ['META-INF/container.xml', 'e-book readers'] };
  function lostLines(list) {
    var out = list.slice(0, 20).map(function (en) {
      return en.problem === 'cut off' ? en.name + ' was cut off and was left out' : en.name + ' was damaged (it does not match its checksum) and was left out';
    });
    if (list.length > 20) out.push('and ' + (list.length - 20) + ' more entries');
    return out;
  }
  function notesOf(entries) {
    var notes = [], locked = entries.filter(function (en) { return en.locked && !en.problem; }).length, odd = entries.filter(function (en) { return en.unchecked && !en.problem; }).length;
    if (locked) notes.push(locked + (locked === 1 ? ' entry is' : ' entries are') + ' locked with a password: their contents could not be checked and were kept as they were');
    if (odd) notes.push(odd + (odd === 1 ? ' entry is' : ' entries are') + ' packed in a way this repair cannot unpack: they were kept as they were, unchecked');
    return notes;
  }

  Z.look = function (file, kind) {
    return Z.scan(file, { verify: false, at: kind && kind.at }).then(function (s) {
      return { problems: s.problems, note: s.problems.length ? '' : 'Its table of contents is whole; Repair also reads every entry against its checksum' };
    });
  };

  Z.repair = function (file, kind, opts) {
    opts = opts || {};
    kind = kind || {};
    var stage = opts.onStage || function () {};
    stage('Reading every entry against its checksum');
    return Z.scan(file, { verify: true, at: kind.at, onProgress: opts.onProgress }).then(function (s) {
      var count = s.entries.length;
      var damaged = s.entries.filter(function (en) { return en.problem; });
      if (s.cd.ok && !damaged.length && !s.junk) {
        return { status: 'fine', fixed: [], lost: [], notes: notesOf(s.entries), check: count === 1 ? 'its only entry is complete and matches its checksum' : count ? 'every one of its ' + count + ' entries is complete and matches its checksum' : 'it holds no entries' };
      }
      var kept = s.entries.filter(function (en) { return !en.problem; });
      if (!kept.length) return { status: 'failed', fixed: [], lost: lostLines(damaged), notes: [], check: '', error: 'No entry of this archive survived' };
      stage('Writing the archive again');
      var parts = [], offsets = [], at = 0;
      return kept.reduce(function (p, en) {
        return p.then(function () { offsets.push(at); at += en.end - en.start; return pieces(file, en.start, en.end, parts); });
      }, Promise.resolve()).then(function () {
        var cdOff = at, cdSize = 0;
        kept.forEach(function (en, i) { var r = tableRecord(en, offsets[i]); parts.push(r); cdSize += r.length; });
        endRecords(kept.length, cdSize, cdOff, s.cd.comment || new Uint8Array(0)).forEach(function (r) { parts.push(r); });
        var fixed = [], lost = lostLines(damaged), notes = notesOf(kept);
        if (!s.cd.found) fixed.push('its table of contents was missing (the file was cut off); it was written again from the ' + kept.length + (kept.length === 1 ? ' entry' : ' entries') + ' that survived');
        else if (!s.cd.ok) fixed.push('its table of contents was damaged; it was written again from the entries themselves');
        else if (damaged.length) fixed.push('its table of contents was written again without the damaged ' + (damaged.length === 1 ? 'entry' : 'entries'));
        if (s.junk) fixed.push(s.junk + ' bytes of junk before the start were removed');
        if (s.skipped) fixed.push(s.skipped + ' bytes of damaged data were skipped');
        var main = MAIN[kind.id];
        if (main && !kept.some(function (en) { return en.name === main[0]; })) notes.push('the main part (' + main[0] + ') was lost, so ' + main[1] + ' cannot open the repaired file; the parts that survived are in it');
        if (kind.id === 'apk') notes.push('Android installs an app only when it is signed: sign the repaired app again before installing it');
        stage('Checking the result');
        var blob = new Blob(parts);
        return Z.scan(blobFile(blob), { verify: true }).then(function (c) {
          var bad = c.entries.filter(function (en) { return en.problem; }).length;
          if (!c.cd.ok || bad || c.entries.length !== kept.length) return { status: 'failed', fixed: fixed, lost: lost, notes: notes, check: '', error: 'The rebuilt archive does not read back as it should (' + (c.problems[0] || 'entries differ') + ')' };
          return { status: 'repaired', parts: [blob], fixed: fixed, lost: lost, notes: notes, check: kept.length === 1 ? 'its only entry reads back and matches its checksum' : 'every one of its ' + kept.length + ' entries reads back and matches its checksum' };
        });
      });
    });
  };

  root.RepairZip = Z;
})(typeof self !== 'undefined' ? self : this);
