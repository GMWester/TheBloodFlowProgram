/*!
 * BloodReEncoder repair of pictures: JPEG, PNG, GIF, BMP and WebP files that programs refuse or
 * show half of. Everything that survived stays exactly as it was (no new compression): cut-off
 * pictures keep their whole rows (JPEG: whole rows of blocks, found by decoding the compressed
 * data block by block), broken information blocks are dropped, missing tables, ends and
 * checksums are put back. Licensed GPL-2.0-only.
 *
 *   RepairPictures.repair(bytes, { name }) -> { status: 'repaired' | 'fine' | 'failed', bytes,
 *       ext, fixed: [text], lost: [text], error }
 */
(function (root) {
  'use strict';
  var R = {};

  function u16(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
  function le16(b, o) { return b[o] | (b[o + 1] << 8); }
  function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function sle32(b, o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24); }
  function setLe32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
  function setBe32(b, o, v) { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function cat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  function eq(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b, from, to) { var c = 0xffffffff; for (var i = from; i < to; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

  /** Where a known picture starts in the first 64 KB: { kind, at }. */
  function sniff(b) {
    var n = Math.min(b.length - 8, 65536);
    for (var i = 0; i < n; i++) {
      var c = b[i];
      if (c === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff) return { kind: 'jpeg', at: i };
      if (c === 0x89 && b[i + 1] === 0x50 && b[i + 2] === 0x4e && b[i + 3] === 0x47 && b[i + 4] === 0x0d && b[i + 5] === 0x0a) return { kind: 'png', at: i };
      if (c === 0x47 && str(b, i, 4) === 'GIF8') return { kind: 'gif', at: i };
      if (c === 0x52 && str(b, i, 4) === 'RIFF' && str(b, i + 8, 4) === 'WEBP') return { kind: 'webp', at: i };
      if (i === 0 && c === 0x42 && b[1] === 0x4d && b.length > 26 && [12, 40, 52, 56, 64, 108, 124].indexOf(le32(b, 14)) >= 0) return { kind: 'bmp', at: 0 };
    }
    return null;
  }

  R.repair = function (bytes, opts) {
    opts = opts || {};
    var fixed = [], lost = [], b = bytes, changed = false;
    try {
      var BF = root.BFDoc, un = BF && BF.unlist ? BF.unlist(b) : null;
      if (un) { b = un; changed = true; fixed.push('the file had been saved as a text list of numbers (BloodFlow 1.2.1 on Android) and was turned back into its bytes'); }
      var s = sniff(b);
      if (!s) return { status: 'failed', error: 'This is not a picture this repair knows (JPEG, PNG, GIF, BMP, WebP)', fixed: fixed, lost: lost };
      if (s.at > 0) { b = b.subarray(s.at); changed = true; fixed.push(s.at + ' bytes of junk before the picture were removed'); }
      var r = { jpeg: jpeg, png: png, gif: gif, bmp: bmp, webp: webp }[s.kind](b, fixed, lost);
      if (r && r.error) return { status: 'failed', error: r.error, fixed: fixed, lost: lost, ext: s.kind === 'jpeg' ? 'jpg' : s.kind };
      if (r) { b = r; changed = true; }
      var ext = s.kind === 'jpeg' ? 'jpg' : s.kind;
      if (!changed) return { status: 'fine', fixed: [], lost: [], ext: ext };
      return { status: 'repaired', bytes: b === bytes ? b.slice() : b, ext: ext, fixed: fixed, lost: lost };
    } catch (e) {
      return { status: 'failed', error: String(e && e.message || e), fixed: fixed, lost: lost };
    }
  };

  // ================================================================== JPEG
  // The standard Huffman tables (ITU T.81 annex K.3): motion JPEG frames often leave them out.
  var STD = [
    { cls: 0, id: 0, bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    { cls: 0, id: 1, bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    { cls: 1, id: 0, bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], vals: [0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] },
    { cls: 1, id: 1, bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], vals: [0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa] }
  ];
  function dhtSegment(tables) {
    var parts = [];
    tables.forEach(function (t) { parts.push(new Uint8Array([(t.cls << 4) | t.id]), new Uint8Array(t.bits), new Uint8Array(t.vals)); });
    var body = cat(parts);
    return cat([new Uint8Array([0xff, 0xc4, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  }
  /** A decoding table from code lengths: lookup by (length, code). */
  function huff(bits, vals) {
    var maxcode = new Int32Array(18), valptr = new Int32Array(17), mincode = new Int32Array(17), code = 0, k = 0;
    for (var l = 1; l <= 16; l++) {
      valptr[l] = k; mincode[l] = code;
      code += bits[l - 1]; k += bits[l - 1];
      maxcode[l] = bits[l - 1] ? code - 1 : -1;
      code <<= 1;
    }
    maxcode[17] = 0x7fffffff;
    return { maxcode: maxcode, valptr: valptr, mincode: mincode, vals: vals };
  }
  var MARKER_OK = /^(c[0-9a-f]|d[b-f]|e[0-9a-f]|fe)$/; // segments that may follow (not SOI/EOI/RST)

  /** The segments of a JPEG, tolerantly: broken information blocks are left out. */
  function jpegParts(b, fixed) {
    var segs = [], p = 2, n = b.length;
    while (p < n) {
      if (b[p] !== 0xff) {
        // the segment before had a wrong length: find the next segment and drop the broken one
        var q = p;
        while (q + 1 < n && !(b[q] === 0xff && MARKER_OK.test(b[q + 1].toString(16).padStart(2, '0')) && b[q + 1] !== 0xff)) q++;
        var prev = segs[segs.length - 1];
        if (prev && prev.marker >= 0xe0 && prev.marker <= 0xfe) { segs.pop(); fixed.push('a broken information block (APP' + (prev.marker - 0xe0) + ') was removed'); }
        else fixed.push((q - p) + ' broken bytes between the picture\'s parts were left out');
        p = q;
        if (p + 1 >= n) break;
        continue;
      }
      while (p + 1 < n && b[p + 1] === 0xff) p++;
      if (p + 1 >= n) break;
      var m = b[p + 1];
      if (m === 0xd9) { segs.push({ marker: m, start: p, end: p + 2 }); return { segs: segs, eoi: p, end: p + 2 }; }
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
      if (p + 4 > n) return { segs: segs, cut: true, end: p };
      var len = u16(b, p + 2);
      // an information block whose length runs into the picture data: its real end is the next marker
      if (m >= 0xe0 && m <= 0xfe && (p + 2 + len > n || b[p + 2 + len] !== 0xff)) {
        var r = p + 4;
        while (r + 1 < n && !(b[r] === 0xff && /^(db|c4|c0|c1|c2|dd|da|e[0-9a-f]|fe)$/.test(b[r + 1].toString(16)))) r++;
        if (r + 1 < n) { fixed.push('a broken information block (' + (m === 0xfe ? 'comment' : 'APP' + (m - 0xe0)) + ') was removed'); p = r; continue; }
      }
      if (p + 2 + len > n) return { segs: segs, cut: true, end: p };
      var seg = { marker: m, start: p, end: p + 2 + len };
      segs.push(seg);
      if (m === 0xda) {
        // the compressed data runs to the next marker that is not a restart marker or stuffing
        var e = seg.end;
        while (e + 1 < n && !(b[e] === 0xff && b[e + 1] !== 0 && !(b[e + 1] >= 0xd0 && b[e + 1] <= 0xd7))) e++;
        seg.data = [seg.end, e + 1 >= n ? n : e];
        if (e + 1 >= n) return { segs: segs, cut: true, end: n };
        p = e;
        continue;
      }
      p = seg.end;
    }
    return { segs: segs, cut: true, end: n };
  }

  function sofInfo(b, seg) {
    var o = seg.start + 4, nc = b[o + 5], comps = [], hmax = 1, vmax = 1;
    for (var i = 0; i < nc; i++) {
      var c = { id: b[o + 6 + i * 3], h: b[o + 7 + i * 3] >> 4, v: b[o + 7 + i * 3] & 15, tq: b[o + 8 + i * 3] };
      hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v);
      comps.push(c);
    }
    return { type: seg.marker, height: u16(b, o + 1), width: u16(b, o + 3), comps: comps, hmax: hmax, vmax: vmax, heightAt: seg.start + 5 };
  }

  /**
   * Decodes the compressed data of a sequential (or first DC progressive) scan block by block and
   * returns where each whole row of blocks ends: [{ byte, bits }] (bits still unread in that byte).
   */
  function scanRows(b, data, frame, scan, tables, restart, dcOnly) {
    // bits come from the bytes up to the next marker; past it (or past the end) zeros are made up
    // (`pad` of them), which never count as picture data
    var pos = data[0], end = data[1], acc = 0, cnt = 0, pad = 0;
    function fill() {
      while (cnt <= 24) {
        var v = 0;
        if (pos < end && !(b[pos] === 0xff && b[pos + 1] !== 0)) { v = b[pos]; pos += v === 0xff ? 2 : 1; } else pad++;
        acc = ((acc << 8) | v) >>> 0; cnt += 8;
      }
    }
    function bit() { if (!cnt) fill(); cnt--; if (cnt < pad * 8) throw new Error('end'); return (acc >>> cnt) & 1; }
    function receive(s) { var v = 0; for (var i = 0; i < s; i++) v = (v << 1) | bit(); return v; }
    function decode(t) {
      var code = bit(), l = 1;
      while (l <= 16 && code > t.maxcode[l]) { code = (code << 1) | bit(); l++; }
      if (l > 16) throw new Error('bad code');
      return t.vals[t.valptr[l] + code - t.mincode[l]];
    }
    var comps = scan.comps.map(function (sc) {
      var fc = frame.comps.filter(function (c) { return c.id === sc.id; })[0];
      if (!fc) throw new Error('scan component missing');
      var dc = tables[0][sc.td], ac = tables[1][sc.ta];
      if (!dc || (!dcOnly && !ac)) throw new Error('no table');
      return { h: scan.comps.length > 1 ? fc.h : 1, v: scan.comps.length > 1 ? fc.v : 1, dc: dc, ac: ac };
    });
    var mcux, mcuy;
    if (scan.comps.length > 1) { mcux = Math.ceil(frame.width / (8 * frame.hmax)); mcuy = Math.ceil(frame.height / (8 * frame.vmax)); }
    else {
      var fc0 = frame.comps.filter(function (c) { return c.id === scan.comps[0].id; })[0];
      mcux = Math.ceil(Math.ceil(frame.width * fc0.h / frame.hmax) / 8); mcuy = Math.ceil(Math.ceil(frame.height * fc0.v / frame.vmax) / 8);
    }
    var rows = [], total = mcux * mcuy, m = 0, rst = 0;
    function where() {
      // the byte holding the next unread bit, and how many bits of it are unread
      var unread = cnt - pad * 8, p = pos;
      if (unread < 0) return null;
      // walk back over bytes not yet consumed (each was 8 bits; 0xFF 0x00 counts as one)
      while (unread >= 8) { p--; if (b[p] === 0 && b[p - 1] === 0xff) p--; unread -= 8; }
      if (!unread) return { byte: p, bits: 0 };
      p--; if (b[p] === 0 && b[p - 1] === 0xff) p--;
      return { byte: p, bits: unread };
    }
    try {
      for (m = 0; m < total; m++) {
        if (restart && m > 0 && m % restart === 0) {
          // byte-align and expect RSTn
          cnt = 0; acc = 0; pad = 0;
          if (!(b[pos] === 0xff && b[pos + 1] === 0xd0 + (rst & 7))) throw new Error('restart');
          pos += 2; rst++;
          comps.forEach(function (c) { c.pred = 0; });
        }
        for (var ci = 0; ci < comps.length; ci++) {
          var c = comps[ci];
          for (var k = 0; k < c.h * c.v; k++) {
            var s = decode(c.dc);
            if (s > 11) throw new Error('bad dc');
            if (s) receive(s);
            if (dcOnly) continue;
            for (var z = 1; z < 64;) {
              var rs = decode(c.ac), r = rs >> 4, sz = rs & 15;
              if (!sz) { if (r === 15) { z += 16; continue; } break; }
              z += r;
              if (z > 63) throw new Error('bad ac');
              receive(sz); z++;
            }
          }
        }
        if ((m + 1) % mcux === 0) {
          var at = where();
          if (!at) break;
          rows.push(at);
        }
      }
    } catch (e) { /* the data ends or breaks here: the rows before are whole */ }
    // a row only counts when its bits were really in the file (not the zeros past the end)
    while (rows.length && rows[rows.length - 1].byte > end) rows.pop();
    return { rows: rows, mcuRows: mcuy, mcuH: scan.comps.length > 1 ? 8 * frame.vmax : 8 * (frame.vmax / (frame.comps.filter(function (c) { return c.id === scan.comps[0].id; })[0].v)), complete: m >= total, broke: m < total };
  }

  function jpeg(b, fixed, lost) {
    var parsed = jpegParts(b, fixed), segs = parsed.segs, tables = [[], []], frame = null, restart = 0, scans = [];
    var needStd = false, insertAt = -1;
    segs.forEach(function (s, i) {
      if (s.marker === 0xc4) {
        var o = s.start + 4;
        while (o < s.end) {
          var tc = b[o] >> 4, th = b[o] & 15, bits = Array.prototype.slice.call(b, o + 1, o + 17), n = bits.reduce(function (a, x) { return a + x; }, 0);
          tables[tc & 1][th] = huff(bits, b.subarray(o + 17, o + 17 + n));
          o += 17 + n;
        }
      } else if (s.marker === 0xdd) restart = u16(b, s.start + 4);
      else if (s.marker >= 0xc0 && s.marker <= 0xcf && s.marker !== 0xc4 && s.marker !== 0xc8 && s.marker !== 0xcc) frame = sofInfo(b, s);
      else if (s.marker === 0xda) {
        var o2 = s.start + 4, ns = b[o2], comps = [];
        for (var k = 0; k < ns; k++) comps.push({ id: b[o2 + 1 + k * 2], td: b[o2 + 2 + k * 2] >> 4, ta: b[o2 + 2 + k * 2] & 15 });
        var sc = { seg: s, index: i, comps: comps, ss: b[o2 + 1 + ns * 2], se: b[o2 + 2 + ns * 2], ah: b[o2 + 3 + ns * 2] >> 4, al: b[o2 + 3 + ns * 2] & 15, tables: [tables[0].slice(), tables[1].slice()], restart: restart };
        var miss = comps.some(function (c) { return !sc.tables[0][c.td] || (frame && frame.type !== 0xc2 && !sc.tables[1][c.ta]); });
        if (miss && (!frame || frame.type === 0xc0 || frame.type === 0xc1)) {
          needStd = true; if (insertAt < 0) insertAt = i;
          STD.forEach(function (t) { if (!tables[t.cls][t.id]) tables[t.cls][t.id] = huff(t.bits, t.vals); });
          sc.tables = [tables[0].slice(), tables[1].slice()];
        }
        scans.push(sc);
      }
    });
    if (!frame) return { error: 'The picture\'s size and colours (its frame header) are missing' };
    if (!scans.length) return { error: 'There is no picture data in this JPEG' };
    if (frame.type >= 0xc9 && frame.type !== 0xcc) return parsed.cut ? { error: 'Arithmetic-coded JPEGs cannot be repaired here' } : null;
    if (needStd) fixed.push('the Huffman tables were missing (a frame from a camera video); the standard ones were put in');
    var out = [b.subarray(0, 2)], last = segs.length - 1;
    var cutAt = null, newHeight = 0;
    if (parsed.cut) {
      var lastScan = scans[scans.length - 1], progressive = frame.type === 0xc2 || frame.type === 0xc6 || frame.type === 0xca;
      if (progressive && scans.length > 1) {
        // the picture is whole after the first scans: keep the scans that are complete
        lost.push('the last parts of this progressive JPEG were missing; the picture is whole but a little less sharp');
        last = lastScan.index - 1;
        while (last >= 0 && segs[last].marker !== 0xda) last--;
      } else {
        var dcOnly = progressive;
        var sr = scanRows(b, lastScan.seg.data, frame, lastScan, lastScan.tables, lastScan.restart, dcOnly);
        if (!sr.rows.length) return { error: 'Not even one row of the picture is in the file' };
        var rowsKept = sr.rows.length;
        if (rowsKept < sr.mcuRows) {
          cutAt = sr.rows[rowsKept - 1];
          newHeight = Math.min(frame.height, rowsKept * sr.mcuH);
          lost.push('the picture was cut off: the bottom ' + (frame.height - newHeight) + ' of ' + frame.height + ' rows were missing, the ' + newHeight + ' rows that survived are kept exactly');
        } else {
          cutAt = sr.rows[rowsKept - 1];
          fixed.push('the end of the picture was missing');
        }
        last = lastScan.index;
      }
    } else if (parsed.eoi === undefined) fixed.push('the end of the picture was missing');
    // the segments kept, the standard tables in front of the first scan that needs them
    for (var i = 0; i <= last; i++) {
      var s = segs[i];
      if (s.marker === 0xd9) continue;
      if (i === insertAt) out.push(dhtSegment(STD));
      var seg = b.slice(s.start, s.end);
      if (newHeight && s.start <= frame.heightAt && frame.heightAt < s.end) { seg[frame.heightAt - s.start] = newHeight >> 8; seg[frame.heightAt - s.start + 1] = newHeight & 255; }
      out.push(seg);
      if (s.marker === 0xda) {
        if (i === last && cutAt) {
          var keep = b.slice(s.data[0], cutAt.byte + (cutAt.bits ? 1 : 0));
          if (cutAt.bits) {
            // the unread bits of the last byte become 1s (the JPEG padding), with stuffing after 0xFF
            keep[keep.length - 1] |= (1 << cutAt.bits) - 1;
            if (keep[keep.length - 1] === 0xff) keep = cat([keep, new Uint8Array([0])]);
          }
          out.push(keep);
        } else out.push(b.subarray(s.data[0], s.data[1]));
      }
    }
    out.push(new Uint8Array([0xff, 0xd9]));
    var res = cat(out);
    if (!parsed.cut && parsed.eoi !== undefined && !needStd && eq(res, b.subarray(0, parsed.end))) {
      return fixed.length ? res : null;
    }
    if (!parsed.cut && parsed.eoi !== undefined && !needStd && !fixed.length) return null;
    // keep whatever followed the end (motion photos keep their video there)
    if (!parsed.cut && parsed.end < b.length) res = cat([res, b.subarray(parsed.end)]);
    return res;
  }

  // ================================================================== PNG
  var PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  var KNOWN = /^(IHDR|PLTE|IDAT|IEND|tRNS|gAMA|cHRM|sRGB|iCCP|tEXt|zTXt|iTXt|bKGD|pHYs|sBIT|sPLT|hIST|tIME|acTL|fcTL|fdAT|eXIf|cICP|mDCv|cLLi|oFFs|pCAL|sCAL|sTER|dSIG|bfHd|bfDt|caBX|orNT|vpAg)$/;
  function chunk(type, data) {
    var out = new Uint8Array(12 + data.length);
    setBe32(out, 0, data.length);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    setBe32(out, 8 + data.length, crc32(out, 4, 8 + data.length));
    return out;
  }
  function png(b, fixed, lost) {
    var p = 8, n = b.length, list = [], badCrc = 0, junk = 0, cut = false, iend = false;
    while (p + 8 <= n) {
      var len = u32(b, p), type = str(b, p + 4, 4);
      if (!/^[A-Za-z]{4}$/.test(type) || len > 0x7fffffff) {
        // junk: find the next chunk we know
        var q = p + 1;
        while (q + 8 <= n && !(KNOWN.test(str(b, q + 4, 4)) && u32(b, q) <= n - q)) q++;
        if (q + 8 > n) { junk += n - p; p = n; break; }
        junk += q - p; p = q; continue;
      }
      if (p + 12 + len > n) {
        cut = true;
        if (type === 'IDAT') list.push({ type: type, data: b.subarray(p + 8, Math.min(n, p + 8 + len)), partial: true });
        p = n; break;
      }
      var data = b.subarray(p + 8, p + 8 + len);
      if (crc32(b, p + 4, p + 8 + len) !== u32(b, p + 8 + len)) badCrc++;
      if (type === 'IEND') { iend = true; p += 12 + len; break; }
      if (/^[A-Z]/.test(type) && !KNOWN.test(type)) fixed.push('an unknown essential part (' + type + ') was left out');
      else list.push({ type: type, data: data });
      p += 12 + len;
    }
    var ihdr = list.filter(function (c) { return c.type === 'IHDR'; })[0];
    if (!ihdr || ihdr.data.length < 13) return { error: 'The picture\'s header (IHDR) is missing' };
    var w = u32(ihdr.data, 0), h = u32(ihdr.data, 4), depth = ihdr.data[8], ctype = ihdr.data[9], interlace = ihdr.data[12];
    var spp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype] || 1, rowBytes = Math.ceil(w * spp * depth / 8);
    var idat = cat(list.filter(function (c) { return c.type === 'IDAT'; }).map(function (c) { return c.data; }));
    var raw = inflateAll(idat), want = interlace ? passBytes(w, h, spp, depth) : h * (rowBytes + 1);
    var whole = raw.complete && raw.data.length >= want;
    if (badCrc) fixed.push(badCrc + ' checksum' + (badCrc > 1 ? 's were' : ' was') + ' wrong');
    if (junk) fixed.push(junk + ' bytes of junk between the parts of the picture were left out');
    if (!iend && !cut) fixed.push('the end of the picture (IEND) was missing');
    var newIdat = null, newH = h;
    if (!whole) {
      if (interlace) {
        if (raw.data.length < want) return { error: 'This interlaced PNG is cut off; it cannot be repaired here' };
      } else {
        var rows = Math.min(h, Math.floor(raw.data.length / (rowBytes + 1)));
        for (var r = 0; r < rows; r++) if (raw.data[r * (rowBytes + 1)] > 4) { rows = r; break; }
        if (!rows) return { error: 'Not even one row of the picture is in the file' };
        if (rows < h) { newH = rows; lost.push('the picture was cut off: the bottom ' + (h - rows) + ' of ' + h + ' rows were missing, the ' + rows + ' rows that survived are kept exactly'); }
        else fixed.push('the compressed picture data was damaged at its end');
        newIdat = root.fflate.zlibSync(raw.data.subarray(0, rows * (rowBytes + 1)), { level: 9 });
      }
    }
    if (!fixed.length && !lost.length && !cut && iend) return null;
    var parts = [new Uint8Array(PNG_SIG)], idatDone = false;
    list.forEach(function (c) {
      if (c.type === 'IHDR') { var d = c.data.slice(); setBe32(d, 4, newH); parts.push(chunk('IHDR', d)); return; }
      if (c.type === 'IDAT') {
        if (newIdat) { if (!idatDone) parts.push(chunk('IDAT', newIdat)); idatDone = true; return; }
        if (c.partial) return;
        parts.push(chunk('IDAT', c.data)); return;
      }
      parts.push(chunk(c.type, c.data));
    });
    parts.push(chunk('IEND', new Uint8Array(0)));
    return cat(parts);
  }
  /** The bytes of all seven passes of an interlaced picture. */
  function passBytes(w, h, spp, depth) {
    var P = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]], t = 0;
    P.forEach(function (q) { var pw = Math.ceil((w - q[0]) / q[2]), ph = Math.ceil((h - q[1]) / q[3]); if (pw > 0 && ph > 0) t += ph * (Math.ceil(pw * spp * depth / 8) + 1); });
    return t;
  }
  /** As much of a zlib stream as can be read: { data, complete }. */
  function inflateAll(z) {
    var F = root.fflate;
    try { return { data: F.unzlibSync(z), complete: true }; } catch (e) { /* damaged or cut off */ }
    var parts = [], ok = true;
    try {
      var inf = new F.Inflate(function (chunk) { parts.push(chunk); });
      var body = z.subarray(2), step = 1024;
      for (var i = 0; i < body.length; i += step) inf.push(body.subarray(i, Math.min(body.length, i + step)), false);
    } catch (e2) { ok = false; }
    return { data: cat(parts), complete: false, ok: ok };
  }

  // ================================================================== GIF
  function gif(b, fixed, lost) {
    if (b.length < 13) return { error: 'The GIF is cut off before its first picture' };
    var p = 13, flags = b[10];
    if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1));
    var frameStarts = [], lastGood = p, frames = 0, n = b.length, cut = false, trailer = false;
    while (p < n) {
      var c = b[p];
      if (c === 0x3b) { trailer = true; break; }
      if (c === 0x21) {
        var q = p + 2;
        while (q < n && b[q]) q += b[q] + 1;
        if (q >= n) { cut = true; break; }
        if (b[p + 1] === 0xf9) frameStarts.push(p);
        p = q + 1; continue;
      }
      if (c === 0x2c) {
        if (p + 10 > n) { cut = true; break; }
        var start = frameStarts.length && frameStarts[frameStarts.length - 1] > lastGood - 1 ? frameStarts[frameStarts.length - 1] : p;
        var lf = b[p + 9], q2 = p + 10;
        if (lf & 0x80) q2 += 3 * (1 << ((lf & 7) + 1));
        q2++; // LZW minimum code size
        while (q2 < n && b[q2]) q2 += b[q2] + 1;
        if (q2 >= n) { cut = true; lastGood = Math.min(lastGood, start); break; }
        frames++;
        p = q2 + 1; lastGood = p; continue;
      }
      // junk after the last frame
      break;
    }
    if (trailer && !cut) return null;
    if (!frames) return { error: 'Not even one whole frame of this GIF is in the file' };
    if (cut) lost.push('the GIF was cut off: the frame that was being stored is left out; ' + frames + ' whole frame' + (frames > 1 ? 's' : '') + ' kept');
    else fixed.push('the end of the GIF was missing');
    return cat([b.subarray(0, lastGood), new Uint8Array([0x3b])]);
  }

  // ================================================================== BMP
  function bmp(b, fixed, lost) {
    var dib = le32(b, 14), os2 = dib === 12;
    var w = os2 ? le16(b, 18) : sle32(b, 18), h = os2 ? le16(b, 20) : sle32(b, 22), planes = le16(b, os2 ? 22 : 26), bpp = le16(b, os2 ? 24 : 28);
    var comp = os2 ? 0 : le32(b, 30), used = os2 ? 0 : le32(b, 46);
    if (!w || !h || [1, 2, 4, 8, 16, 24, 32].indexOf(bpp) < 0) return { error: 'The BMP header is damaged' };
    var masks = (comp === 3 || comp === 6) && dib === 40 ? (comp === 6 ? 16 : 12) : 0;
    var pal = bpp <= 8 ? (used || (1 << bpp)) : (used || 0);
    var off = 14 + dib + masks + pal * (os2 ? 3 : 4), given = le32(b, 10);
    var rowSize = Math.floor((bpp * Math.abs(w) + 31) / 32) * 4, rows = Math.abs(h);
    var out = b.slice();
    if (given !== off && given >= 14 + dib && given < b.length && (comp !== 0 || b.length - given >= rowSize)) off = given; // a gap the writer left on purpose
    if (le32(out, 10) !== off) { setLe32(out, 10, off); fixed.push('the position of the pixels in the header was wrong'); }
    if (planes !== 1) { out[os2 ? 22 : 26] = 1; out[os2 ? 23 : 27] = 0; fixed.push('the header said ' + planes + ' planes'); }
    if (comp === 0 || comp === 3 || comp === 6) {
      var have = Math.floor((b.length - off) / rowSize);
      if (have < rows) {
        if (have <= 0) return { error: 'Not even one row of the picture is in the file' };
        lost.push('the picture was cut off: ' + (rows - have) + ' of ' + rows + ' rows were missing (' + (h > 0 ? 'the top' : 'the bottom') + '); the ' + have + ' rows that survived are kept exactly');
        out = out.slice(0, off + have * rowSize);
        if (!os2) setLe32(out, 22, h > 0 ? have : -have); else { out[20] = have & 255; out[21] = have >> 8; }
        rows = have;
      } else if (b.length > off + rows * rowSize) out = out.slice(0, off + rows * rowSize + (b.length - off - rows * rowSize));
      if (!os2 && le32(out, 34) !== rows * rowSize && le32(out, 34) !== 0) { setLe32(out, 34, rows * rowSize); fixed.push('the picture size in the header was wrong'); }
    }
    if (le32(out, 2) !== out.length) { setLe32(out, 2, out.length); fixed.push('the file size in the header was wrong'); }
    return fixed.length || lost.length ? out : null;
  }

  // ================================================================== WebP
  function webp(b, fixed, lost) {
    var p = 12, n = b.length, chunks = [], cut = false;
    while (p + 8 <= n) {
      var id = str(b, p, 4), len = le32(b, p + 4);
      if (!/^[A-Z0-9 ]{4}$/i.test(id)) break;
      if (p + 8 + len > n) { cut = true; chunks.push({ id: id, at: p, len: len, partial: true }); break; }
      chunks.push({ id: id, at: p, len: len });
      p += 8 + len + (len & 1);
    }
    if (cut) {
      var anim = chunks.some(function (c) { return c.id === 'ANMF' && !c.partial; });
      if (!anim) return { error: 'The picture data of this WebP is cut off; it cannot be repaired here' };
      lost.push('the animation was cut off: the frame that was being stored is left out');
      chunks.pop();
      p = chunks[chunks.length - 1].at + 8 + chunks[chunks.length - 1].len;
      p += p & 1;
    }
    var end = Math.min(n, p), out = b.slice(0, end);
    if (le32(out, 4) !== end - 8) { setLe32(out, 4, end - 8); fixed.push('the size in the file\'s container was wrong'); }
    return fixed.length || lost.length ? out : null;
  }

  R.sniff = sniff;

  /**
   * Whether a picture found after other bytes has a whole header there (not a chance match of its
   * first bytes): a PNG's IHDR with its checksum, a JPEG's chain of marker segments, a GIF's screen
   * and first block, a WebP's first chunk.
   */
  R.headerOk = function (b, at, kind) {
    if (kind === 'png') return u32(b, at + 8) === 13 && str(b, at + 12, 4) === 'IHDR' && at + 33 <= b.length && crc32(b, at + 12, at + 29) === u32(b, at + 29);
    if (kind === 'gif') {
      if (!/^GIF8[79]a$/.test(str(b, at, 6)) || !le16(b, at + 6) || !le16(b, at + 8)) return false;
      var p = at + 13 + (b[at + 10] & 0x80 ? 3 * (1 << ((b[at + 10] & 7) + 1)) : 0);
      return p < b.length && (b[p] === 0x21 || b[p] === 0x2c || b[p] === 0x3b);
    }
    if (kind === 'webp') return /^VP8[ LX]$/.test(str(b, at + 12, 4));
    if (kind === 'jpeg') {
      var o = at + 2, segs = 0, frame = false;
      while (o + 4 <= b.length && segs < 64) {
        if (b[o] !== 0xff) return false;
        var m = b[o + 1];
        if (m === 0xff) { o++; continue; }
        if (!(m === 0xc4 || m === 0xdb || m === 0xdd || m === 0xfe || (m >= 0xc0 && m <= 0xcf) || (m >= 0xe0 && m <= 0xef) || m === 0xda)) return false;
        var len = u16(b, o + 2);
        if (len < 2) return false;
        segs++;
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) frame = true;
        if (m === 0xda) return frame && segs >= 3;
        o += 2 + len;
      }
      return segs >= 3;
    }
    return false;
  };

  /**
   * Where the picture that starts at the beginning of `b` ends (b.length when it runs to the end:
   * cut off, or damaged so that its end cannot be found).
   */
  R.end = function (b, kind) {
    var n = b.length, p;
    if (kind === 'png') {
      p = 8;
      while (p + 12 <= n) {
        var len = u32(b, p), type = str(b, p + 4, 4);
        if (!/^[A-Za-z]{4}$/.test(type) || p + 12 + len > n) break;
        if (type === 'IEND') return p + 12;
        p += 12 + len;
      }
      // damage inside: the end marker, with its fixed checksum, wherever it is
      for (var q = p; q + 8 <= n; q++) if (b[q] === 0x49 && str(b, q, 4) === 'IEND' && u32(b, q + 4) === 0xae426082) return q + 8;
      return n;
    }
    if (kind === 'jpeg') {
      p = 2;
      while (p + 4 <= n) {
        if (b[p] !== 0xff) break;
        var m = b[p + 1];
        if (m === 0xff) { p++; continue; }
        if (m === 0xd9) return p + 2;
        if (m === 0xda) {
          // the coded picture: markers inside it are escaped, the next real one ends the scan
          p += 2 + u16(b, p + 2);
          while (p + 1 < n && !(b[p] === 0xff && b[p + 1] !== 0 && (b[p + 1] < 0xd0 || b[p + 1] > 0xd7))) p++;
          continue;
        }
        p += 2 + u16(b, p + 2);
      }
      return n;
    }
    if (kind === 'gif') {
      p = 13 + (b[10] & 0x80 ? 3 * (1 << ((b[10] & 7) + 1)) : 0);
      while (p < n) {
        if (b[p] === 0x3b) return p + 1;
        if (b[p] === 0x21) p += 2;
        else if (b[p] === 0x2c) { p += 10 + (b[p + 9] & 0x80 ? 3 * (1 << ((b[p + 9] & 7) + 1)) : 0) + 1; }
        else return n;
        while (p < n && b[p]) p += b[p] + 1;
        p++;
      }
      return n;
    }
    if (kind === 'webp') return Math.min(n, 8 + le32(b, 4));
    if (kind === 'bmp') return Math.min(n, le32(b, 2) || n);
    return n;
  };
  root.RepairPictures = R;
})(typeof self !== 'undefined' ? self : this);
