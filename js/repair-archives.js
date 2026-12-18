/*!
 * BloodReEncoder repair: .gz (also .tar.gz) and .tar archives. A cut-off or damaged one keeps
 * everything up to the damage, written out as a proper file: a .tar keeps its complete files byte
 * for byte and gets its end marker; a .gz is unpacked as far as it can be and packed again (a
 * .tar inside it is ended properly too). Licensed GPL-2.0-only.
 *
 *   RepairArchives.gzip = { look(file, kind), repair(file, kind, opts) }
 *   RepairArchives.tar  = { look(file, kind), repair(file, kind, opts) }
 *   RepairArchives.tarWalker() -> { push(chunk), result() -> { members, keep, endMarker, damaged, cut } }
 *     (tar headers followed through a stream, for what a .gz holds)
 */
(function (root) {
  'use strict';
  var A = {}, PIECE = 4 << 20;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function read(file, from, n) { return file.read(from, Math.min(file.size, from + n)); }
  function mb(n) { return (n / 1048576).toFixed(n < 10485760 ? 1 : 0); }
  function utf8(b) { try { return new TextDecoder().decode(b); } catch (e) { return str(b, 0, b.length); } }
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
  function blobFile(blob, name) {
    return { name: name, size: blob.size, read: function (a, b) { return blob.slice(a, b).arrayBuffer().then(function (x) { return new Uint8Array(x); }); }, slice: function (a, b) { return blob.slice(a, b); } };
  }

  // ------------------------------------------------------------------ tar headers
  function zeros(b, o, n) { for (var i = 0; i < n; i++) if (b[o + i]) return false; return true; }
  function sumOk(b, o) {
    var want = parseInt(str(b, o + 148, 8).replace(/\0.*$/, '').trim(), 8);
    if (!(want >= 0)) return false;
    var s = 0, t = 0;
    for (var i = 0; i < 512; i++) { var c = i >= 148 && i < 156 ? 32 : b[o + i]; s += c; t += c > 127 ? c - 256 : c; }
    return s === want || t === want;
  }
  function header(b, o) {
    var size;
    if (b[o + 124] & 0x80) { size = 0; for (var i = 125; i < 136; i++) size = size * 256 + b[o + i]; }
    else size = parseInt(str(b, o + 124, 12).replace(/\0.*$/, '').trim() || '0', 8) || 0;
    var name = str(b, o, 100).replace(/\0.*$/, ''), prefix = str(b, o + 257, 5) === 'ustar' ? str(b, o + 345, 155).replace(/\0.*$/, '') : '';
    return { name: utf8(Uint8Array.from((prefix ? prefix + '/' : '') + name, function (c) { return c.charCodeAt(0); })), size: size, type: String.fromCharCode(b[o + 156] || 48), blocks: Math.ceil(size / 512) };
  }
  /** Long names: GNU 'L' holds the next one's name, a PAX 'x' record its path. */
  function longName(type, data) {
    if (type === 'L') return utf8(data).replace(/\0.*$/, '');
    var m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(utf8(data));
    return m ? m[1] : null;
  }
  var PREFIX = { x: 1, L: 1, K: 1 };
  function headers(n) { return n === 1 ? 'its only file has a correct header' : 'every one of its ' + n + ' files has a correct header'; }

  /** tar headers followed through a stream of bytes (what a .gz holds). */
  A.tarWalker = function () {
    var pos = 0, hb = new Uint8Array(512), hn = 0, skip = 0, cur = null, keep = 0, members = [], endMarker = false, damaged = false, stop = false, nextName = null, grab = null;
    function push(chunk) {
      var i = 0;
      while (i < chunk.length && !stop) {
        if (skip > 0) {
          var k = Math.min(skip, chunk.length - i);
          if (grab && grab.length < 65536) { var g = chunk.subarray(i, i + Math.min(k, 65536 - grab.length)); var ng = new Uint8Array(grab.length + g.length); ng.set(grab); ng.set(g, grab.length); grab = ng; }
          i += k; pos += k; skip -= k;
          if (!skip) done();
          continue;
        }
        var t = Math.min(512 - hn, chunk.length - i);
        hb.set(chunk.subarray(i, i + t), hn);
        hn += t; i += t; pos += t;
        if (hn < 512) continue;
        hn = 0;
        if (zeros(hb, 0, 512)) { endMarker = true; stop = true; break; }
        if (!sumOk(hb, 0)) { damaged = true; stop = true; break; }
        var h = header(hb, 0);
        cur = { name: nextName || h.name, type: h.type, start: pos - 512 };
        if (!PREFIX[h.type]) nextName = null;
        grab = PREFIX[h.type] && h.type !== 'K' ? new Uint8Array(0) : null;
        skip = h.blocks * 512;
        if (!skip) done();
      }
    }
    function done() {
      cur.end = pos;
      if (PREFIX[cur.type]) { if (grab) nextName = longName(cur.type, grab) || nextName; }
      else { members.push(cur); keep = pos; }
      grab = null;
      cur = null;
    }
    function result() {
      return { members: members, keep: keep, endMarker: endMarker, damaged: damaged, cut: !endMarker && !damaged && (cur || hn) ? (cur && !PREFIX[cur.type] ? cur.name : nextName || null) : null, partial: !!(cur || hn) };
    }
    return { push: push, result: result };
  };

  /** A tar file's members, its headers read through a 1 MB window and its data skipped. */
  function walkTar(file) {
    var from = -1, buf = null, pos = 0, members = [], lostRuns = 0, cut = null, endMarker = false, nextName = null;
    function get(a, n) {
      if (buf && a >= from && a + n <= from + buf.length) return Promise.resolve(buf.subarray(a - from, a - from + n));
      return read(file, a, Math.max(n, 1 << 20)).then(function (b) { from = a; buf = b; return b.subarray(0, Math.min(n, b.length)); });
    }
    var pend = [];
    function next() {
      if (pos + 512 > file.size) { if (pos < file.size || pend.length) cut = cut || (pend.length ? nextName : null); return Promise.resolve(); }
      return get(pos, 512).then(function (h) {
        if (zeros(h, 0, 512)) { endMarker = true; return null; }
        if (!sumOk(h, 0)) return resync(pos + 512);
        var x = header(h, 0), m = { name: nextName || x.name, type: x.type, start: pos, end: pos + 512 + x.blocks * 512 };
        if (m.end > file.size) { cut = PREFIX[x.type] ? nextName : m.name; return null; }
        if (PREFIX[x.type]) {
          pend.push(m);
          pos = m.end;
          if (x.type === 'K') return next();
          return get(m.start + 512, Math.min(x.size, 65536)).then(function (d) { nextName = longName(x.type, d) || nextName; return next(); });
        }
        m.start = pend.length ? pend[0].start : m.start;
        pend = [];
        nextName = null;
        members.push(m);
        pos = m.end;
        return next();
      });
    }
    /** A damaged header: the next block whose checksum is right, a whole file further on. */
    function resync(p) {
      lostRuns++;
      pend = []; nextName = null;
      function more() {
        if (p + 512 > file.size) return Promise.resolve();
        return read(file, p, PIECE).then(function (b) {
          for (var i = 0; i + 512 <= b.length; i += 512) {
            if (zeros(b, i, 512)) { pos = p + i; return next(); }
            if (sumOk(b, i)) { pos = p + i; return next(); }
          }
          p += b.length - (b.length % 512);
          return more();
        });
      }
      return more();
    }
    return next().then(function () { return { members: members, lostRuns: lostRuns, cut: cut, endMarker: endMarker }; });
  }

  A.tar = {
    look: function (file) {
      return walkTar(file).then(function (w) {
        var p = [];
        if (w.cut) p.push('it is cut off: ' + w.cut + ' is incomplete');
        if (w.lostRuns) p.push(w.lostRuns + (w.lostRuns === 1 ? ' file has a damaged header' : ' files have damaged headers'));
        if (!w.cut && !w.endMarker) p.push('its end marker is missing');
        return { problems: p, note: p.length ? '' : 'Every file has a correct header' };
      });
    },
    repair: function (file, kind, opts) {
      opts = opts || {};
      (opts.onStage || function () {})('Reading every file\'s header');
      return walkTar(file).then(function (w) {
        var count = w.members.length;
        if (!w.cut && !w.lostRuns && w.endMarker) return { status: 'fine', fixed: [], lost: [], notes: [], check: headers(count) };
        if (!count) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'No file of this archive survived' };
        var parts = [], fixed = [], lost = [];
        return w.members.reduce(function (p, m) { return p.then(function () { return pieces(file, m.start, m.end, parts); }); }, Promise.resolve()).then(function () {
          parts.push(new Uint8Array(1024));
          if (w.cut) { fixed.push('it was cut off; the ' + count + ' complete ' + (count === 1 ? 'file was' : 'files were') + ' kept and it has a proper end now'); lost.push(w.cut + ' was cut off and was left out'); }
          else if (!w.endMarker) fixed.push('the end marker was missing; it was added');
          if (w.lostRuns) lost.push(w.lostRuns + (w.lostRuns === 1 ? ' file was' : ' files were') + ' lost where the archive was damaged');
          var blob = new Blob(parts);
          return walkTar(blobFile(blob)).then(function (c) {
            if (c.cut || c.lostRuns || !c.endMarker || c.members.length !== count) return { status: 'failed', fixed: fixed, lost: lost, notes: [], check: '', error: 'The rebuilt archive does not read back as it should' };
            return { status: 'repaired', parts: [blob], ext: kind && kind.ext, fixed: fixed, lost: lost, notes: [], check: headers(count) };
          });
        });
      });
    }
  };

  // ------------------------------------------------------------------ gzip
  function gzHeader(b) {
    if (b.length < 10 || b[0] !== 0x1f || b[1] !== 0x8b || b[2] !== 8) return null;
    var flg = b[3], p = 10, name = null;
    if (flg & 4) { if (p + 2 > b.length) return null; p += 2 + u16(b, p); }
    if (flg & 8) { var s = p; while (p < b.length && b[p]) p++; name = str(b, s, p - s); p++; }
    if (flg & 16) { while (p < b.length && b[p]) p++; p++; }
    if (flg & 2) p += 2;
    return p > b.length ? null : { len: p, name: name, mtime: u32(b, 4) };
  }
  /**
   * Every member, unpacked: { members, total, problem: null | 'cut off' | 'damaged' | 'checksum' |
   * 'junk', junk, first (its header), tar (the walker's result when it holds a tar) }.
   */
  function unpack(file, onData, progress) {
    var pos = 0, out = { members: 0, total: 0, problem: null, junk: 0, first: null, tar: null }, walker = null, seen = 0;
    function data(c) {
      if (seen < 512) {
        var need = 512 - seen, head = out._h || (out._h = new Uint8Array(512));
        head.set(c.subarray(0, Math.min(need, c.length)), seen);
        seen += Math.min(need, c.length);
        if (seen >= 512 && str(head, 257, 5) === 'ustar') { walker = A.tarWalker(); walker.push(head); if (c.length > need) walker.push(c.subarray(need)); }
      } else if (walker) walker.push(c);
      out.total += c.length;
      if (onData) onData(c);
      if (progress) progress();
    }
    function rest(from) {
      // zeros after the last member are padding; anything else is junk
      var p = from;
      function more() {
        if (p >= file.size) return Promise.resolve();
        return read(file, p, PIECE).then(function (b) {
          for (var i = 0; i < b.length; i++) if (b[i]) { out.problem = 'junk'; out.junk = file.size - p - i; return null; }
          p += b.length;
          return more();
        });
      }
      return more();
    }
    function next() {
      if (pos >= file.size) return Promise.resolve();
      return read(file, pos, 65536).then(function (h) {
        var hd = gzHeader(h);
        if (!hd) {
          if (!out.members) { out.problem = 'damaged'; return null; }
          return rest(pos);
        }
        if (!out.first) out.first = hd;
        return root.Flate.inflateRange(file, pos + hd.len, { onData: data }).then(function (r) {
          if (!r.ok) { out.problem = r.error; return null; }
          return read(file, r.end, 8).then(function (t) {
            if (t.length < 8) { out.problem = 'cut off'; return null; }
            if (u32(t, 0) !== r.crc || u32(t, 4) !== r.size % 4294967296) { out.problem = 'checksum'; return null; }
            out.members++;
            pos = r.end + 8;
            return next();
          });
        });
      });
    }
    return next().then(function () {
      if (out._h && seen < 512 && str(out._h, 257, 5) === 'ustar') { walker = A.tarWalker(); walker.push(out._h.subarray(0, seen)); }
      out.tar = walker ? walker.result() : null;
      delete out._h;
      return out;
    });
  }

  A.gzip = {
    look: function (file) {
      if (file.size > 64 << 20) return Promise.resolve({ problems: [], note: 'Repair checks it by unpacking it to the end' });
      return unpack(file).then(function (u) {
        var p = [];
        if (u.problem === 'cut off') p.push('it is cut off: it unpacks only to ' + mb(u.total) + ' MB');
        else if (u.problem === 'damaged') p.push('it is damaged after ' + mb(u.total) + ' MB');
        else if (u.problem === 'checksum') p.push('what it holds does not match its checksum');
        else if (u.problem === 'junk') p.push(u.junk + ' bytes of junk come after the end');
        return { problems: p, note: p.length ? '' : 'Unpacks to the end and matches its checksum' };
      });
    },
    repair: function (file, kind, opts) {
      opts = opts || {};
      var stage = opts.onStage || function () {}, progress = opts.onProgress || function () {};
      var ext = /\.tar\.gz$/i.test(file.name || '') ? 'tar.gz' : (kind && kind.ext) || 'gz';
      stage('Unpacking it to the end');
      return unpack(file, null, null).then(function (u) {
        if (!u.problem) return { status: 'fine', fixed: [], lost: [], notes: [], check: 'unpacks to the end and matches its checksum' };
        if (u.problem === 'checksum') return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'It unpacks to the end, but what it holds does not match its checksum: some of it is damaged, and where cannot be told; it was not changed' };
        if (u.problem === 'junk') {
          var parts0 = [];
          return pieces(file, 0, file.size - u.junk, parts0).then(function () {
            return { status: 'repaired', parts: parts0, ext: ext, fixed: [u.junk + ' bytes of junk after the end were removed'], lost: [], notes: [], check: 'unpacks to the end and matches its checksum' };
          });
        }
        var tar = u.tar, keep = tar ? tar.keep : u.total;
        if (!keep) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'Nothing could be unpacked from it' };
        // unpack again and pack what is kept
        stage('Packing what could be unpacked again');
        var parts = [], written = 0, head = u.first || {};
        var gz = new root.fflate.Gzip({ level: 6, mtime: head.mtime ? head.mtime * 1000 : 0, filename: head.name || undefined }, function (c) { parts.push(c); });
        return unpack(file, function (c) {
          if (written >= keep) return;
          var take = c.length > keep - written ? c.subarray(0, keep - written) : c;
          written += take.length;
          gz.push(take, false);
          progress(written / keep);
        }).then(function () {
          gz.push(tar ? new Uint8Array(1024) : new Uint8Array(0), true);
          var blob = new Blob(parts), fixed = [], lost = [], notes = [];
          fixed.push(u.problem === 'cut off'
            ? 'it was cut off; the ' + mb(keep) + ' MB that could be unpacked were packed again as a proper .' + ext
            : 'it was damaged after ' + mb(u.total) + ' MB; everything before the damage was packed again as a proper .' + ext);
          if (u.problem === 'damaged') notes.push('the last part before the damage may not be exactly as it was');
          if (tar && tar.cut) lost.push(tar.cut + ' was cut off and was left out');
          stage('Checking the result');
          return unpack(blobFile(blob)).then(function (c) {
            var t = c.tar, count = tar ? tar.members.length : 0;
            if (c.problem || c.total !== keep + (tar ? 1024 : 0) || (tar && (!t || t.members.length !== count || !t.endMarker))) {
              return { status: 'failed', fixed: fixed, lost: lost, notes: notes, check: '', error: 'The rebuilt archive does not unpack as it should' };
            }
            return { status: 'repaired', parts: [blob], ext: ext, fixed: fixed, lost: lost, notes: notes,
              check: 'unpacks to the end and matches its checksum' + (tar ? '; ' + headers(count) : '') };
          });
        });
      });
    }
  };

  root.RepairArchives = A;
})(typeof self !== 'undefined' ? self : this);
