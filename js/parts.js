/*!
 * BloodExtractor parts: files cut into parts (name.ext.001, .002 …, as 7-Zip names them) and ZIP
 * volumes (.z01 … .zip) found among added files, cuts planned by number or by size, and a reader
 * that reads across the parts in order, so what is inside opens without joining first.
 * Licensed GPL-2.0-only.
 *
 *   Parts.group(items) -> { sets: [{ name, kind: 'numbered' | 'zip', parts, complete, missing,
 *       uneven, lastFull }], rest }                          items = [{ name, size, … }]
 *   Parts.plan(size, { count } | { partSize }) -> { count, partSize, last, text }
 *   Parts.names(name, count) -> ['name.001', …]
 *   Parts.reader(parts) -> { size, read(from, to) -> Promise<Uint8Array> }   parts = [{ size, read }]
 *   Parts.zipJoin(reader, disks) -> Promise<{ skip, copyTo, tail }>: ZIP volumes as one ZIP (write
 *       the reader's bytes skip..copyTo, then tail: a table of contents with offsets in one file)
 *   Parts.text(bytes) -> '25 MB'
 */
(function (root) {
  'use strict';
  var P = {}, NUM = /^(.*)\.(\d{3,4})$/, VOL = /^(.*)\.z(\d{2,})$/i, ZIP = /^(.*)\.zip$/i, MAX = 0xffffffff;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function u64(b, o) { return u32(b, o) + u32(b, o + 4) * 4294967296; }
  function put16(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; }
  function put32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
  function put64(b, o, v) { var hi = Math.floor(v / 4294967296); put32(b, o, v - hi * 4294967296); put32(b, o + 4, hi); }
  function sig(b, o, c, d) { return b[o] === 0x50 && b[o + 1] === 0x4b && b[o + 2] === c && b[o + 3] === d; }
  function cat(list) { var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length; var o = new Uint8Array(n), p = 0; for (i = 0; i < list.length; i++) { o.set(list[i], p); p += list[i].length; } return o; }

  P.text = function (n) {
    if (n < 1024) return n + (n === 1 ? ' byte' : ' bytes');
    var units = [['GB', 1073741824], ['MB', 1048576], ['KB', 1024]];
    for (var i = 0; i < units.length; i++) {
      if (n >= units[i][1]) return String(Math.round(n / units[i][1] * 10) / 10) + ' ' + units[i][0];
    }
    return n + ' bytes';
  };

  // ------------------------------------------------------------------ sets
  function flags(set) {
    var p = set.parts;
    set.uneven = false;
    for (var i = 1; i < p.length - 1; i++) if (p[i].size !== p[0].size) set.uneven = true;
    set.lastFull = p.length >= 2 && !set.uneven && p[p.length - 1].size === p[0].size;
    return set;
  }
  P.group = function (items) {
    var numbered = {}, vols = {}, zips = {}, order = [], rest = [];
    items.forEach(function (x) {
      var m = NUM.exec(x.name), v = VOL.exec(x.name), z = ZIP.exec(x.name), key;
      if (m) {
        key = 'n|' + m[1] + '|' + m[2].length;
        if (!numbered[key]) { numbered[key] = { base: m[1], list: [] }; order.push(key); }
        numbered[key].list.push({ n: +m[2], item: x });
      } else if (v) {
        key = 'z|' + v[1].toLowerCase();
        if (!vols[key]) { vols[key] = { base: v[1], list: [] }; order.push(key); }
        vols[key].list.push({ n: +v[2], item: x });
      } else {
        if (z) zips[z[1].toLowerCase()] = x;
        rest.push(x);
      }
    });
    var sets = [];
    order.forEach(function (key) {
      var g = numbered[key] || vols[key], list = g.list.slice().sort(function (a, b) { return a.n - b.n; }), missing = [], seen = {};
      list = list.filter(function (e) { if (seen[e.n]) return false; seen[e.n] = 1; return true; });
      var max = list.length ? list[list.length - 1].n : 0;
      if (numbered[key]) {
        // gaps as ranges, however long ("parts 1–2023", "part 5")
        for (var n = 1; n < max; n++) {
          if (seen[n]) continue;
          var e = n;
          while (e + 1 < max && !seen[e + 1]) e++;
          missing.push(e > n ? 'parts ' + n + '–' + e : 'part ' + n);
          n = e;
        }
        if (list.length === 1 && list[0].n === 1) missing.push('the other parts');
        sets.push(flags({ name: g.base, kind: 'numbered', parts: list.map(function (e) { return e.item; }), missing: missing, complete: !missing.length }));
        return;
      }
      var digits = Math.max(2, String(max).length);
      for (var k = 1; k < max; k++) if (!seen[k]) missing.push(g.base + '.z' + String(k).padStart(digits, '0'));
      var last = zips[g.base.toLowerCase()];
      if (last) rest.splice(rest.indexOf(last), 1); else missing.push(g.base + '.zip');
      var parts = list.map(function (e) { return e.item; });
      if (last) parts.push(last);
      sets.push(flags({ name: g.base + '.zip', kind: 'zip', parts: parts, missing: missing, complete: !missing.length }));
    });
    return { sets: sets, rest: rest };
  };

  // ------------------------------------------------------------------ cutting
  P.plan = function (size, o) {
    if (!(size > 0)) throw new Error('The file is empty: there is nothing to cut');
    var count, partSize;
    if (o && o.count !== undefined) {
      if (!(o.count >= 2)) throw new Error('Choose at least 2 parts');
      partSize = Math.ceil(size / o.count);
    } else {
      partSize = Math.floor(o && o.partSize);
      if (!(partSize >= 1)) throw new Error('Choose how big each part may be');
    }
    count = Math.ceil(size / partSize);
    if (count > 9999) throw new Error('That would make ' + count + ' parts: at most 9999 can be made');
    var last = size - (count - 1) * partSize;
    var text = count === 1 ? 'It is already smaller than ' + P.text(partSize) + ': there is nothing to cut'
      : last === partSize ? count + ' parts of ' + P.text(partSize)
        : count + ' parts: ' + (count - 1) + ' of ' + P.text(partSize) + ' and 1 of ' + P.text(last);
    return { count: count, partSize: partSize, last: last, text: text };
  };
  P.names = function (name, count) {
    var d = Math.max(3, String(count).length), out = [];
    for (var i = 1; i <= count; i++) out.push(name + '.' + String(i).padStart(d, '0'));
    return out;
  };

  // ------------------------------------------------------------------ reading across parts
  P.reader = function (parts) {
    var starts = [], size = 0;
    parts.forEach(function (p) { starts.push(size); size += p.size; });
    return {
      size: size,
      read: function (from, to) {
        to = Math.min(to, size);
        if (!(from < to)) return Promise.resolve(new Uint8Array(0));
        var jobs = [];
        for (var i = 0; i < parts.length; i++) {
          var s = starts[i], e = s + parts[i].size;
          if (e <= from || s >= to) continue;
          jobs.push(parts[i].read(Math.max(from, s) - s, Math.min(to, e) - s));
        }
        return Promise.all(jobs).then(function (bs) { return bs.length === 1 ? bs[0] : cat(bs); });
      }
    };
  };

  // ------------------------------------------------------------------ ZIP volumes
  /** The zip64 extra field of a central record: where each value is (the ones whose field is full, in order). */
  function zip64Fields(rec, extraAt, extraLen, usize, csize, off, disk) {
    for (var i = extraAt; i + 4 <= extraAt + extraLen;) {
      var id = u16(rec, i), n = u16(rec, i + 2);
      if (id === 1) {
        var p = i + 4, out = {};
        if (usize === MAX) { out.usize = p; p += 8; }
        if (csize === MAX) { out.csize = p; p += 8; }
        if (off === MAX) { out.off = p; p += 8; }
        if (disk === 0xffff) { out.disk = p; }
        return out;
      }
      i += 4 + n;
    }
    return {};
  }
  P.zipJoin = function (r, disks) {
    var size = r.size, tailLen = Math.min(size, 65557 + 20), base = size - tailLen, skip = 0;
    var cdAbs, cdSize, count, zip64 = false;
    return r.read(0, 4).then(function (m) {
      // split archives start with a marker (PK 07 08, or PK 30 30 from old tools)
      if (sig(m, 0, 7, 8) || sig(m, 0, 0x30, 0x30)) skip = 4;
      return r.read(base, size);
    }).then(function (t) {
      for (var i = t.length - 22; i >= 0; i--) {
        if (!sig(t, i, 5, 6) || i + 22 + u16(t, i + 20) > t.length) continue;
        var cdDisk = u16(t, i + 6);
        count = u16(t, i + 10); cdSize = u32(t, i + 12); var cdOff = u32(t, i + 16);
        if (i >= 20 && sig(t, i - 20, 6, 7)) {
          zip64 = true;
          var at = disks[u32(t, i - 16)] + u64(t, i - 12);
          return r.read(at, at + 56).then(function (z) {
            if (!sig(z, 0, 6, 6)) throw new Error('The ZIP64 end record of these volumes cannot be read');
            cdDisk = u32(z, 20); count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
            cdAbs = disks[cdDisk] + cdOff;
            return r.read(cdAbs, cdAbs + cdSize);
          });
        }
        if (disks[cdDisk] === undefined) throw new Error('The volume with the table of contents is missing');
        cdAbs = disks[cdDisk] + cdOff;
        return r.read(cdAbs, cdAbs + cdSize);
      }
      throw new Error('The end of these ZIP volumes cannot be found: is the last one (.zip) the right file?');
    }).then(function (cd) {
      var recs = [], p = 0, newCdAt = cdAbs - skip;
      for (var k = 0; k < count; k++) {
        if (p + 46 > cd.length || !sig(cd, p, 1, 2)) throw new Error('The table of contents of these ZIP volumes is damaged');
        var n = u16(cd, p + 28), m = u16(cd, p + 30), c = u16(cd, p + 32), len = 46 + n + m + c;
        var rec = cd.slice(p, p + len), usize = u32(rec, 24), csize = u32(rec, 20), off = u32(rec, 42), disk = u16(rec, 34);
        var z = zip64Fields(rec, 46 + n, m, usize, csize, off, disk);
        var d = z.disk !== undefined ? u32(rec, z.disk) : disk, o = z.off !== undefined ? u64(rec, z.off) : off;
        if (disks[d] === undefined) throw new Error('A volume these entries need is missing');
        var abs = disks[d] + o - skip;
        if (z.disk !== undefined) put32(rec, z.disk, 0); else put16(rec, 34, 0);
        if (z.off !== undefined) put64(rec, z.off, abs);
        else if (abs < MAX) put32(rec, 42, abs);
        else {
          // the offset no longer fits: the record gets a zip64 field for it
          var add = new Uint8Array(12);
          put16(add, 0, 1); put16(add, 2, 8); put64(add, 4, abs);
          rec = cat([rec.subarray(0, 46 + n + m), add, rec.subarray(46 + n + m)]);
          put16(rec, 30, m + 12); put32(rec, 42, MAX); put16(rec, 6, Math.max(45, u16(rec, 6)));
          zip64 = true;
        }
        recs.push(rec);
        p += len;
      }
      var table = cat(recs), big = zip64 || count >= 0xffff || table.length >= MAX || newCdAt >= MAX, end = [];
      if (big) {
        var z64 = new Uint8Array(76);
        put32(z64, 0, 0x06064b50); put64(z64, 4, 44); put16(z64, 12, 45); put16(z64, 14, 45); put32(z64, 16, 0); put32(z64, 20, 0);
        put64(z64, 24, count); put64(z64, 32, count); put64(z64, 40, table.length); put64(z64, 48, newCdAt);
        put32(z64, 56, 0x07064b50); put32(z64, 60, 0); put64(z64, 64, newCdAt + table.length); put32(z64, 72, 1);
        end.push(z64);
      }
      var e = new Uint8Array(22);
      put32(e, 0, 0x06054b50);
      put16(e, 8, Math.min(count, 0xffff)); put16(e, 10, Math.min(count, 0xffff));
      put32(e, 12, Math.min(table.length, MAX)); put32(e, 16, big && newCdAt >= MAX ? MAX : newCdAt);
      end.push(e);
      return { skip: skip, copyTo: cdAbs, tail: cat([table].concat(end)) };
    });
  };

  root.Parts = P;
})(typeof self !== 'undefined' ? self : this);
