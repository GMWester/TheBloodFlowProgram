/*!
 * BloodReEncoder repair of MP4, MOV, M4A, M4V and 3GP files. Licensed GPL-2.0-only.
 *
 * Players that are strict about the file's structure (VLC, FFmpeg, most editors and phones) give
 * up on files that tolerant ones (Windows Media Player) play: a wrong size of the media data, a
 * table of contents hidden behind it, pictures and sound that moved, start codes where lengths
 * belong, switched-off tracks, broken edit lists, tables that do not agree. This reads the file
 * the tolerant way, checks the table of contents against the actual bytes, and writes a clean,
 * standard file (table of contents first) with the pictures and sound copied untouched.
 *
 *   RepairMP4.repair(reader, { name }) -> Promise<{ status, parts, size, fixed, lost, notes, error, code }>
 *     reader = { size, read(from, to) -> Promise<Uint8Array>, slice?(from, to) -> Blob }
 *     status 'repaired' (parts: Uint8Array/Blob pieces of the new file), 'fine' (nothing wrong),
 *     'damaged' (with opts.look: what is wrong, nothing written),
 *     'fragmented' (fragmented MP4: rebuilt by FFmpeg instead), 'failed' (error; code 'nomoov'
 *     when the table of contents is missing, 'drm' for protected files)
 */
(function (root) {
  'use strict';
  var R = {};

  // ------------------------------------------------------------------ bytes
  function u16(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
  function s32(b, o) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }
  function u64(b, o) { return u32(b, o) * 4294967296 + u32(b, o + 4); }
  function s64(b, o) { var hi = s32(b, o); return hi * 4294967296 + u32(b, o + 4); }
  function str4(b, o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); }
  function okType(b, o) {
    for (var i = 0; i < 4; i++) { var c = b[o + i]; if (!(c >= 0x20 && c <= 0x7e) && c !== 0xa9) return false; }
    return true;
  }
  function cat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  function be32(v) { return new Uint8Array([(v / 16777216) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }
  function be16(v) { return new Uint8Array([(v >>> 8) & 255, v & 255]); }
  function be64(v) { var hi = Math.floor(v / 4294967296), lo = v - hi * 4294967296; return cat([be32(hi), be32(lo)]); }
  function ascii(s) { var o = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) o[i] = s.charCodeAt(i) & 255; return o; }
  /** A box: 32-bit size, type, payload pieces. */
  function box(type, parts) { var p = cat(parts || []); return cat([be32(p.length + 8), ascii(type), p]); }
  function fullBox(type, version, flags, parts) { return box(type, [new Uint8Array([version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255])].concat(parts || [])); }
  function setU32(b, o, v) { b[o] = (v / 16777216) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function setU64(b, o, v) { var hi = Math.floor(v / 4294967296); setU32(b, o, hi); setU32(b, o + 4, v - hi * 4294967296); }

  // ------------------------------------------------------------------ boxes
  var TOP = /^(ftyp|styp|moov|mdat|free|skip|wide|uuid|moof|mfra|meta|pdin|sidx|ssix|emsg|prft|pnot|PICT|udta|junk|JUNK|abst|afra|mvex)$/;
  var CONTAINER = /^(moov|trak|mdia|minf|stbl|edts|dinf|mvex|tref|udta)$/;

  /** A box header at o inside [o, end): { type, size, hdr } or null when it cannot be one. */
  function header(b, o, end) {
    if (o + 8 > end) return null;
    var size = u32(b, o), hdr = 8;
    if (!okType(b, o + 4)) return null;
    if (size === 1) { if (o + 16 > end) return null; size = u64(b, o + 8); hdr = 16; } else if (size === 0) size = end - o;
    if (size < hdr) return null;
    return { type: str4(b, o + 4), start: o, size: size, hdr: hdr };
  }
  /**
   * The boxes inside [start, end) of bytes already read, tolerantly: a box running past its
   * parent is cut to it (over: true); the walk stops at bytes that cannot be a box (bad: true).
   */
  function boxesIn(b, start, end) {
    var out = [], o = start;
    while (o + 8 <= end) {
      var h = header(b, o, end);
      if (!h) { out.bad = o; break; }
      if (o + h.size > end) { h.over = o + h.size - end; h.size = end - o; }
      h.end = o + h.size;
      out.push(h);
      o = h.end;
    }
    if (o < end && out.bad === undefined && end - o >= 1) out.rest = end - o;
    return out;
  }
  function child(b, parent, type) { var l = boxesIn(b, parent.start + parent.hdr, parent.end); for (var i = 0; i < l.length; i++) if (l[i].type === type) return l[i]; return null; }
  function children(b, parent) { return boxesIn(b, parent.start + parent.hdr, parent.end); }
  /** A box is sound when everything inside it parses (containers to the leaves we know). */
  function sound(b, bx, depth) {
    if (bx.over) return false;
    if (!CONTAINER.test(bx.type) || depth > 8) return true;
    var l = children(b, bx);
    if (l.bad !== undefined) return false;
    for (var i = 0; i < l.length; i++) if (!sound(b, l[i], depth + 1)) return false;
    return true;
  }

  // ------------------------------------------------------------------ reading the file
  /** Bytes [from, to) of the file, read in one go. */
  function readAt(rd, from, to) { return rd.read(Math.max(0, from), Math.min(rd.size, to)); }

  /** Top-level boxes from `start`, stopping where the file stops making sense. */
  function walkTop(rd, start) {
    var list = [], o = start, problems = [];
    function next() {
      if (o + 8 > rd.size) return Promise.resolve();
      return readAt(rd, o, o + 16).then(function (h) {
        var size = u32(h, 0), type = okType(h, 4) ? str4(h, 4) : null, hdr = 8;
        if (size === 1 && h.length >= 16) { size = u64(h, 8); hdr = 16; }
        if (!type || !TOP.test(type) || (size !== 0 && size < hdr)) { problems.push({ at: o, what: 'garbage' }); return; }
        var zero = size === 0;
        if (zero) size = rd.size - o;
        var bx = { type: type, start: o, size: size, hdr: hdr, end: o + size, zero: zero };
        if (bx.end > rd.size) { bx.past = bx.end - rd.size; bx.end = rd.size; bx.size = rd.size - o; }
        list.push(bx);
        o = bx.end;
        if (bx.past) return;
        return next();
      });
    }
    return next().then(function () { return { boxes: list, problems: problems, end: o }; });
  }

  /** Where the file really starts (a box we know), and how much junk is in front of it. */
  function findStart(rd) {
    var n = Math.min(rd.size, 4 << 20);
    return readAt(rd, 0, n).then(function (b) {
      var h = header(b, 0, b.length);
      if (h && TOP.test(h.type)) return 0;
      for (var i = 4; i + 8 <= b.length; i++) {
        if (b[i] === 0x66 && str4(b, i) === 'ftyp') { var s = u32(b, i - 4); if (s >= 8 && s <= 4096) return i - 4; }
      }
      for (var j = 4; j + 8 <= b.length; j++) {
        var t = str4(b, j);
        if ((t === 'moov' || t === 'mdat' || t === 'wide') && u32(b, j - 4) >= 8) return j - 4;
      }
      return 0;
    });
  }

  /** Every place in the file where a table of contents could start (the whole file is searched). */
  function moovCandidates(rd) {
    var STEP = 4 << 20, hits = [], at = 0;
    function more() {
      if (at >= rd.size) return Promise.resolve(hits);
      var from = at, to = Math.min(rd.size, at + STEP + 8);
      return readAt(rd, from, to).then(function (b) {
        for (var i = 4; i + 4 <= b.length; i++) {
          if (b[i] === 0x6d && b[i + 1] === 0x6f && b[i + 2] === 0x6f && b[i + 3] === 0x76) {
            var size = u32(b, i - 4), start = from + i - 4;
            if (size >= 16 && start + size <= rd.size && hits.indexOf(start) < 0) hits.push(start);
          }
        }
        at += STEP;
        return more();
      });
    }
    return more();
  }

  // ------------------------------------------------------------------ the table of contents
  var VISUAL = /^(avc1|avc2|avc3|avc4|hvc1|hev1|dvh1|dvhe|mp4v|av01|vp08|vp09|s263|h263|mjp2|jpeg|mjpa|mjpb|apch|apcn|apcs|apco|ap4h|ap4x|AVdn|AVdh|dvc |dvcp|dv5n|dv5p|dvhp|dvhq|dvh5|dvh6|xdv.|raw |rle |png |SVQ1|SVQ3|cvid|smc |rpza|8BPS|mx3n|mx5n|ai1.|ai5.|H264|h264|x264|AVC1|DIVX|XVID|FMP4|encv|.{4})$/;
  /** The sample entries of a stsd box. */
  function entries(b, stsd) {
    var list = boxesIn(b, stsd.start + stsd.hdr + 8, stsd.end);
    return list.map(function (e) { return { type: e.type, bytes: b.slice(e.start, e.end), over: !!e.over }; });
  }
  /** Children of a visual sample entry (after its 78 fixed bytes), e.g. avcC. */
  function entryKids(e, visual) {
    var at = 8 + (visual ? 78 : 28);
    if (!visual && e.bytes.length >= 10) { var ver = u16(e.bytes, 16); if (ver === 1) at += 16; else if (ver === 2) at += 36; }
    return { at: at, list: boxesIn(e.bytes, at, e.bytes.length) };
  }
  function kid(e, visual, type) { var k = entryKids(e, visual).list; for (var i = 0; i < k.length; i++) if (k[i].type === type) return k[i]; return null; }

  function parseTrack(b, trak, idx) {
    var t = { index: idx, raw: trak, keep: [] };
    var tkhd = child(b, trak, 'tkhd'), mdia = child(b, trak, 'mdia');
    if (!tkhd || !mdia) return null;
    t.tkhd = b.slice(tkhd.start, tkhd.end);
    var edts = child(b, trak, 'edts'), elst = edts && child(b, edts, 'elst');
    if (elst) {
      var ev = b[elst.start + 8], n = u32(b, elst.start + 12), list = [], o = elst.start + 16, okE = true;
      for (var i = 0; i < n; i++) {
        if (o + (ev ? 20 : 12) > elst.end) { okE = false; break; }
        if (ev) { list.push({ dur: u64(b, o), time: s64(b, o + 8), rate: u16(b, o + 16), frac: u16(b, o + 18) }); o += 20; } else { list.push({ dur: u32(b, o), time: s32(b, o + 4), rate: u16(b, o + 8), frac: u16(b, o + 10) }); o += 12; }
      }
      t.elst = { version: ev, list: list, ok: okE };
    }
    var mdhd = child(b, mdia, 'mdhd'), hdlr = child(b, mdia, 'hdlr'), minf = child(b, mdia, 'minf');
    if (!mdhd || !minf) return null;
    t.mdhd = b.slice(mdhd.start, mdhd.end);
    var mv = t.mdhd[8];
    t.timescale = mv ? u32(t.mdhd, 28) : u32(t.mdhd, 20);
    t.hdlr = hdlr ? b.slice(hdlr.start, hdlr.end) : null;
    t.handler = hdlr ? str4(b, hdlr.start + 16) : '';
    var mk = children(b, minf);
    mk.forEach(function (x) { if (/^(vmhd|smhd|sthd|nmhd|gmhd|hmhd)$/.test(x.type)) t.mhd = b.slice(x.start, x.end); if (x.type === 'dinf' && sound(b, x, 0)) t.dinf = b.slice(x.start, x.end); });
    var stbl = child(b, minf, 'stbl');
    if (!stbl) return null;
    var sk = children(b, stbl), by = {};
    sk.forEach(function (x) { if (!by[x.type]) by[x.type] = x; });
    if (!by.stsd || !(by.stsz || by.stz2) || !(by.stco || by.co64) || !by.stsc) return null;
    t.entries = entries(b, by.stsd);
    if (!t.entries.length) return null;
    if (!t.handler) t.handler = VISUAL.test(t.entries[0].type) && /^(avc|hvc|hev|mp4v|av01|vp0)/.test(t.entries[0].type) ? 'vide' : 'soun';
    // decode times
    t.stts = [];
    if (by.stts) { var sn = u32(b, by.stts.start + 12), so = by.stts.start + 16; for (var a = 0; a < sn && so + 8 <= by.stts.end; a++, so += 8) t.stts.push([u32(b, so), u32(b, so + 4)]); }
    if (by.ctts) { t.cttsVersion = b[by.ctts.start + 8]; t.ctts = []; var cn = u32(b, by.ctts.start + 12), co = by.ctts.start + 16; for (var c2 = 0; c2 < cn && co + 8 <= by.ctts.end; c2++, co += 8) t.ctts.push([u32(b, co), s32(b, co + 4)]); }
    if (by.stss) { t.stss = []; var kn = u32(b, by.stss.start + 12), ko = by.stss.start + 16; for (var k = 0; k < kn && ko + 4 <= by.stss.end; k++, ko += 4) t.stss.push(u32(b, ko)); }
    t.stsc = []; var rn = u32(b, by.stsc.start + 12), ro = by.stsc.start + 16;
    for (var r = 0; r < rn && ro + 12 <= by.stsc.end; r++, ro += 12) t.stsc.push([u32(b, ro), u32(b, ro + 4), u32(b, ro + 8)]);
    if (by.stsz) {
      var fixed = u32(b, by.stsz.start + 12), zn = u32(b, by.stsz.start + 16);
      t.sizesListed = zn;
      var have = fixed ? zn : Math.min(zn, Math.floor((by.stsz.end - by.stsz.start - 20) / 4));
      t.sizes = new Uint32Array(have);
      for (var z = 0; z < have; z++) t.sizes[z] = fixed || u32(b, by.stsz.start + 20 + z * 4);
    } else {
      var fs = b[by.stz2.start + 15], n2 = u32(b, by.stz2.start + 16);
      t.sizesListed = n2; t.sizes = new Uint32Array(n2);
      for (var y = 0; y < n2; y++) t.sizes[y] = fs === 16 ? u16(b, by.stz2.start + 20 + y * 2) : fs === 8 ? b[by.stz2.start + 20 + y] : (b[by.stz2.start + 20 + (y >> 1)] >> ((y & 1) ? 0 : 4)) & 15;
    }
    var off = by.stco || by.co64, big = !by.stco, on = u32(b, off.start + 12), oh = Math.min(on, Math.floor((off.end - off.start - 16) / (big ? 8 : 4)));
    t.chunks = new Float64Array(oh);
    for (var q = 0; q < oh; q++) t.chunks[q] = big ? u64(b, off.start + 16 + q * 8) : u32(b, off.start + 16 + q * 4);
    t.chunksListed = on;
    ['sdtp', 'sgpd', 'sbgp', 'cslg', 'stps', 'subs', 'saiz', 'saio', 'senc'].forEach(function (k2) { if (by[k2]) t.keep.push({ type: k2, bytes: b.slice(by[k2].start, by[k2].end) }); });
    ['tref', 'udta', 'meta'].forEach(function (k3) { var x = child(b, trak, k3); if (x && sound(b, x, 0)) t.keep.push({ type: k3, trak: true, bytes: b.slice(x.start, x.end) }); });
    return t;
  }

  function parseMoov(b) {
    var moov = { start: 0, hdr: 8, end: b.length, size: b.length, type: 'moov' };
    var hdr = header(b, 0, b.length);
    if (hdr) moov.hdr = hdr.hdr;
    var kids = children(b, moov), out = { tracks: [], keep: [], issues: [] };
    if (kids.bad !== undefined) out.issues.push('cut');
    kids.forEach(function (k, i) {
      if (k.over) out.issues.push('over:' + k.type);
      if (k.type === 'mvhd') out.mvhd = b.slice(k.start, k.end);
      else if (k.type === 'trak') { var t = parseTrack(b, k, i); if (t) out.tracks.push(t); else out.issues.push('trak'); }
      else if (k.type === 'mvex') out.fragmented = true;
      else if (/^(udta|meta|iods)$/.test(k.type)) { if (sound(b, k, 0)) out.keep.push(b.slice(k.start, k.end)); else out.issues.push('drop:' + k.type); }
    });
    return out;
  }

  // ------------------------------------------------------------------ samples
  /** Every sample of a track: offset, size, duration, composition offset, sync, entry index. */
  function expand(t) {
    var n = t.sizes.length, off = new Float64Array(n), sdi = new Uint16Array(n), s = 0, runs = t.stsc;
    for (var c = 0; c < t.chunks.length && s < n; c++) {
      var per = 1, d = 1;
      for (var r = 0; r < runs.length; r++) if (c + 1 >= runs[r][0]) { per = runs[r][1]; d = runs[r][2]; } else break;
      var o = t.chunks[c];
      for (var j = 0; j < per && s < n; j++, s++) { off[s] = o; sdi[s] = d; o += t.sizes[s]; }
    }
    t.unplaced = n - s; // listed sizes no chunk holds
    n = s;
    var dur = new Uint32Array(n), k = 0;
    for (var a = 0; a < t.stts.length && k < n; a++) for (var a2 = 0; a2 < t.stts[a][0] && k < n; a2++) dur[k++] = t.stts[a][1];
    t.durMissing = n - k;
    for (; k < n; k++) dur[k] = 0;
    var cts = null;
    if (t.ctts) {
      cts = new Int32Array(n); k = 0;
      for (var b2 = 0; b2 < t.ctts.length && k < n; b2++) for (var b3 = 0; b3 < t.ctts[b2][0] && k < n; b3++) cts[k++] = t.ctts[b2][1];
    }
    var sync = new Uint8Array(n);
    if (t.stss) t.stss.forEach(function (x) { if (x >= 1 && x <= n) sync[x - 1] = 1; }); else sync.fill(1);
    t.s = { n: n, off: off, size: t.sizes.subarray(0, n), dur: dur, cts: cts, sync: sync, sdi: sdi };
  }

  // ------------------------------------------------------------------ what is inside a sample
  function codecOf(t) {
    var e = t.entries[0], ty = e.type;
    if (/^(encv|enca|encs|enct|encm)$/.test(ty) || kid(e, t.handler === 'vide', 'sinf')) return 'drm';
    if (/^(avc[1-4]|H264|h264|x264|AVC1)$/.test(ty)) return 'avc';
    if (/^(hvc1|hev1|dvh1|dvhe)$/.test(ty)) return 'hevc';
    if (ty === 'av01') return 'av1';
    if (ty === 'mp4v') return 'mp4v';
    if (/^(jpeg|mjpa|mjpb)$/.test(ty)) return 'jpeg';
    if (/^ap(ch|cn|cs|co|4h|4x)$/.test(ty)) return 'prores';
    return '';
  }
  function nalOk(codec, b, o) {
    if (b[o] & 0x80) return false;
    if (codec === 'avc') { var t = b[o] & 31; return t >= 1 && t <= 23; }
    var h = (b[o] >> 1) & 63; return h <= 47 && (b[o + 1] & 7) !== 0;
  }
  /** Do these bytes (the start of a sample of `total` bytes) hold length-prefixed NAL units? */
  function chainOk(codec, b, L, total) {
    var p = 0, n = 0, lim = Math.min(b.length, total);
    while (p < lim) {
      if (p + L > lim) return p + L > total ? false : n > 0;
      var len = L === 4 ? u32(b, p) : L === 2 ? u16(b, p) : L === 3 ? (b[p] << 16 | b[p + 1] << 8 | b[p + 2]) : b[p];
      if (!len || p + L + len > total) return false;
      if (p + L < lim && !nalOk(codec, b, p + L)) return false;
      p += L + len; n++;
    }
    return n > 0 && (p === total || p >= lim);
  }
  function annexB(b) { return b.length > 4 && b[0] === 0 && b[1] === 0 && (b[2] === 1 || (b[2] === 0 && b[3] === 1)); }
  function leb128(b, p) { var v = 0; for (var i = 0; i < 8; i++) { var x = b[p + i]; v += (x & 127) * Math.pow(2, 7 * i); if (!(x & 128)) return { v: v, n: i + 1 }; } return null; }
  /** Is this the start of a sample of this codec? */
  function sampleOk(t, b, total) {
    switch (t.codec) {
      case 'avc': case 'hevc': return annexB(b) ? 'annexb' : chainOk(t.codec, b, t.lenSize, total);
      case 'av1': {
        var p = 0, n = 0;
        while (p < Math.min(b.length, total)) {
          var h = b[p], ty = (h >> 3) & 15;
          if ((h & 0x80) || !(h & 2) || !((ty >= 1 && ty <= 8) || ty === 15)) return false;
          var ext = (h & 4) ? 1 : 0, sz = leb128(b, p + 1 + ext);
          if (!sz) return n > 0;
          p += 1 + ext + sz.n + sz.v; n++;
        }
        return n > 0 && p <= total + 0 && (p === total || b.length < total);
      }
      case 'mp4v': return b[0] === 0 && b[1] === 0 && b[2] === 1;
      case 'jpeg': return b[0] === 0xff && b[1] === 0xd8;
      case 'prores': return b.length >= 8 && str4(b, 4) === 'icpf';
    }
    return null;
  }
  /** NAL length size and parameter sets from the codec description (avcC, hvcC). */
  function codecConfig(t) {
    var v = t.handler === 'vide', e = t.entries[0];
    t.lenSize = 4;
    if (t.codec === 'avc') { var c = kid(e, v, 'avcC'); t.config = c; if (c && c.size > 12) t.lenSize = (e.bytes[c.start + 8 + 4] & 3) + 1; }
    if (t.codec === 'hevc') { var h = kid(e, v, 'hvcC'); t.config = h; if (h && h.size > 30) t.lenSize = (e.bytes[h.start + 8 + 21] & 3) + 1; }
  }

  /** Spread-out samples to check: the first ones, the last ones and some in between. */
  function probeSet(t, eof, count) {
    var n = t.s.n, set = [], step = Math.max(1, Math.floor(n / count));
    for (var i = 0; i < n && set.length < count; i += step) if (t.s.off[i] + t.s.size[i] <= eof && t.s.size[i] > 8) set.push(i);
    for (var j = n - 1; j >= 0 && j >= n - 3; j--) if (set.indexOf(j) < 0 && t.s.off[j] + t.s.size[j] <= eof && t.s.size[j] > 8) set.push(j);
    return set;
  }
  function sampleHead(rd, off, size) { return readAt(rd, off, off + Math.min(size, 65536)); }

  /** How many of the samples checked look right at their offsets (+ delta), and how. */
  function score(rd, t, set, delta) {
    var good = 0, annex = 0, tried = 0;
    return set.reduce(function (p, i) {
      return p.then(function () {
        var off = t.s.off[i] + delta;
        if (off < 0 || off + t.s.size[i] > rd.size) { tried++; return; }
        return sampleHead(rd, off, t.s.size[i]).then(function (b) {
          tried++;
          var r = sampleOk(t, b, t.s.size[i]);
          if (r === 'annexb') { annex++; good++; } else if (r) good++;
        });
      });
    }, Promise.resolve()).then(function () { return { good: good, annex: annex, tried: tried }; });
  }

  /**
   * The distance the pictures moved from where the table of contents says, found from one sample:
   * the nearest places (outwards from where it should be) where the whole sample fits exactly,
   * each confirmed on the other samples.
   */
  function findShift(rd, t, set) {
    var first = set.filter(function (i) { return t.s.size[i] >= 32; })[0];
    if (first === undefined) return Promise.resolve(null);
    var off = t.s.off[first], size = t.s.size[first], W = 8 << 20, need = Math.min(size, 1 << 20);
    var from = Math.max(0, off - W), to = Math.min(rd.size, off + W + need);
    return readAt(rd, from, to).then(function (win) {
      var cands = [], nal = t.codec === 'avc' || t.codec === 'hevc', L = t.lenSize;
      var fits = function (p) {
        if (p < 0 || p + need > win.length) return false;
        if (nal) {
          // quick look at the first length and NAL header before walking the whole sample
          var len = L === 4 ? u32(win, p) : L === 2 ? u16(win, p) : win[p];
          if (!len || len + L > size || !nalOk(t.codec, win, p + L)) return false;
          return chainOk(t.codec, win.subarray(p, p + need), L, size);
        }
        return !!sampleOk(t, win.subarray(p, p + need), size);
      };
      for (var k = 1; k <= W && cands.length < 16; k++) {
        if (fits(off + k - from)) cands.push(k);
        if (cands.length < 16 && fits(off - k - from)) cands.push(-k);
      }
      var best = null;
      return cands.reduce(function (pr, d) {
        return pr.then(function () {
          if (best) return;
          return score(rd, t, set, d).then(function (sc) { if (sc.good >= Math.max(2, sc.tried * 0.8)) best = d; });
        });
      }, Promise.resolve()).then(function () { return best; });
    });
  }

  // ------------------------------------------------------------------ codec descriptions
  /** NAL units of a sample (length-prefixed or Annex B). */
  function nals(b, L, annex) {
    var out = [], p = 0;
    if (annex) {
      var starts = [];
      for (var i = 0; i + 2 < b.length; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) { starts.push(i + 3); i += 2; }
      for (var k = 0; k < starts.length; k++) {
        var s = starts[k], e = k + 1 < starts.length ? starts[k + 1] - 3 : b.length;
        while (e > s && b[e - 1] === 0) e--; // the zero byte of a 4-byte start code, trailing zeros
        if (e > s) out.push(b.subarray(s, e));
      }
      return out;
    }
    while (p + L <= b.length) {
      var len = L === 4 ? u32(b, p) : L === 2 ? u16(b, p) : b[p];
      if (!len || p + L + len > b.length) break;
      out.push(b.subarray(p + L, p + L + len));
      p += L + len;
    }
    return out;
  }
  function toLengths(b) {
    var list = nals(b, 4, true), parts = [];
    list.forEach(function (n) { parts.push(be32(n.length), n); });
    return cat(parts);
  }
  function avcC(sps, pps) {
    var s = sps[0], parts = [new Uint8Array([1, s[1], s[2], s[3], 0xff, 0xe0 | sps.length])];
    sps.forEach(function (x) { parts.push(be16(x.length), x); });
    parts.push(new Uint8Array([pps.length]));
    pps.forEach(function (x) { parts.push(be16(x.length), x); });
    return box('avcC', [cat(parts)]);
  }
  /** Bits of a NAL unit without its emulation prevention bytes. */
  function rbsp(n) { var out = [], z = 0; for (var i = 0; i < n.length; i++) { if (z >= 2 && n[i] === 3) { z = 0; continue; } out.push(n[i]); z = n[i] === 0 ? z + 1 : 0; } return new Uint8Array(out); }
  function bits(b) {
    var pos = 0;
    var r = { u: function (n) { var v = 0; for (var i = 0; i < n; i++) { v = v * 2 + ((b[pos >> 3] >> (7 - (pos & 7))) & 1); pos++; } return v; },
      ue: function () { var z = 0; while (pos < b.length * 8 && !r.u(1)) z++; return Math.pow(2, z) - 1 + r.u(z); }, skip: function (n) { pos += n; } };
    return r;
  }
  function hvcC(vps, sps, pps) {
    var s = bits(rbsp(sps[0]).subarray(2)), maxSub;
    s.u(4); maxSub = s.u(3); s.u(1);
    var ps = s.u(2), tier = s.u(1), prof = s.u(5), compat = s.u(32), cons = [];
    for (var i = 0; i < 6; i++) cons.push(s.u(8));
    var level = s.u(8), subP = [], subL = [];
    for (var j = 0; j < maxSub; j++) { subP.push(s.u(1)); subL.push(s.u(1)); }
    if (maxSub > 0) for (var k = maxSub; k < 8; k++) s.u(2);
    for (var m = 0; m < maxSub; m++) { if (subP[m]) s.skip(88); if (subL[m]) s.skip(8); }
    s.ue();
    var chroma = s.ue();
    if (chroma === 3) s.u(1);
    s.ue(); s.ue();
    if (s.u(1)) { s.ue(); s.ue(); s.ue(); s.ue(); }
    var bl = s.ue(), bc = s.ue();
    var head = new Uint8Array([1, (ps << 6) | (tier << 5) | prof, (compat / 16777216) & 255, (compat >> 16) & 255, (compat >> 8) & 255, compat & 255].concat(cons, [level, 0xf0, 0x00, 0xfc, 0xfc | chroma, 0xf8 | bl, 0xf8 | bc, 0, 0, (1 << 3) | (1 << 2) | 3]));
    var arrays = [[32, vps], [33, sps], [34, pps]].filter(function (a) { return a[1].length; });
    var parts = [head, new Uint8Array([arrays.length])];
    arrays.forEach(function (a) {
      parts.push(new Uint8Array([0x80 | a[0]]), be16(a[1].length));
      a[1].forEach(function (x) { parts.push(be16(x.length), x); });
    });
    return box('hvcC', [cat(parts)]);
  }
  /** A visual sample entry with its codec description replaced (or added), and its type changed. */
  function withConfig(e, cfg, type) {
    var k = entryKids(e, true), parts = [e.bytes.slice(8, k.at)], done = false;
    k.list.forEach(function (x) {
      if (x.type === cfg.type || (x.type === 'avcC' && cfg.type === 'avcC') || (x.type === 'hvcC' && cfg.type === 'hvcC')) { if (!done) parts.push(cfg.bytes); done = true; }
      else parts.push(e.bytes.slice(x.start, x.end));
    });
    if (!done) parts.splice(1, 0, cfg.bytes);
    var b = box(type || e.type, parts);
    return { type: type || e.type, bytes: b };
  }

  // ------------------------------------------------------------------ the repair
  R.repair = function (rd, opts) {
    opts = opts || {};
    var fixed = [], lost = [], notes = [];
    var start = 0, top = null, moovBytes = null, ftyp = null, mdats = [];
    function fail(msg, code) { return { status: 'failed', error: msg, code: code || '', fixed: fixed, lost: lost, notes: notes }; }

    return findStart(rd).then(function (s) {
      start = s;
      if (start > 0) fixed.push(start + ' bytes of junk before the start of the file were removed');
      return walkTop(rd, start);
    }).then(function (w) {
      top = w;
      w.boxes.forEach(function (bx) { if (bx.type === 'mdat') mdats.push(bx); });
      var ft = w.boxes.filter(function (x) { return x.type === 'ftyp'; })[0];
      var mv = w.boxes.filter(function (x) { return x.type === 'moov' && !x.past; })[0];
      var reads = [];
      if (ft && ft.size <= 4096) reads.push(readAt(rd, ft.start, ft.end).then(function (b) { ftyp = b; }));
      if (mv) reads.push(readAt(rd, mv.start, mv.end).then(function (b) { moovBytes = b; }));
      return Promise.all(reads).then(function () {
        var walkOk = !w.problems.length && !w.boxes.some(function (x) { return x.past || (x.zero && x.end < rd.size); }) && w.end >= rd.size;
        if (moovBytes) {
          var pm = parseMoov(moovBytes);
          if (pm.tracks.length) return { moov: pm, clean: walkOk };
        }
        // the table of contents is not where the boxes say: search the whole file for it
        return moovCandidates(rd).then(function (hits) {
          var best = null;
          return hits.reduce(function (p, at) {
            return p.then(function () {
              return readAt(rd, at, at + 16).then(function (h) {
                var size = u32(h, 0);
                if (size === 1) size = u64(h, 8);
                if (size < 16 || at + size > rd.size || size > 512 << 20) return;
                return readAt(rd, at, at + size).then(function (b) {
                  var pm = parseMoov(b);
                  var samples = pm.tracks.reduce(function (a, t) { return a + t.sizes.length; }, 0);
                  if (pm.tracks.length && pm.mvhd && (!best || samples >= best.samples)) best = { moov: pm, samples: samples, at: at, bytes: b };
                });
              });
            });
          }, Promise.resolve()).then(function () {
            if (!best) return null;
            moovBytes = best.bytes;
            if (!mdats.length || w.problems.length || mdats.some(function (m) { return m.zero || m.past; })) fixed.push('the size of the media data was wrong, which hid the table of contents (moov)');
            return { moov: best.moov, clean: false };
          });
        });
      });
    }).then(function (found) {
      if (!found) {
        var frag = top.boxes.some(function (x) { return x.type === 'moof'; });
        if (frag) return { status: 'fragmented', fixed: fixed, lost: lost, notes: notes };
        return fail('The table of contents (moov) is missing: the recording was cut off before it was written. A working video from the same camera or app is needed to rebuild it.', 'nomoov');
      }
      var m = found.moov;
      if (m.fragmented || top.boxes.some(function (x) { return x.type === 'moof'; })) return { status: 'fragmented', fixed: fixed, lost: lost, notes: notes };
      if (!found.clean && !fixed.length) {
        if (top.boxes.some(function (x) { return x.type === 'mdat' && (x.past || x.zero); })) fixed.push('the size of the media data was wrong');
        else if (top.problems.length) fixed.push('broken bytes between the parts of the file were left out');
      }
      m.issues.forEach(function (i) {
        if (/^drop:/.test(i)) fixed.push('a broken information box (' + i.slice(5) + ') was removed');
        else if (/^over:/.test(i)) fixed.push('a box (' + i.slice(5) + ') ran past the end of the table of contents');
        else if (i === 'cut') fixed.push('broken bytes at the end of the table of contents were left out');
      });
      return fix(rd, m, start).then(function (plan) {
        if (plan.error) return fail(plan.error, plan.code);
        if (!fixed.length && !plan.changed) return { status: 'fine', fixed: [], lost: [], notes: notes };
        if (opts.look) return { status: 'damaged', fixed: fixed, lost: lost, notes: notes };
        return write(rd, m, plan, ftyp).then(function (out) {
          m.tracks.forEach(function (t) { if (t.configRebuilt) fixed.push('the video had no codec description; it was rebuilt from the parameter sets inside the video'); });
          return { status: 'repaired', parts: out.parts, size: out.size, fixed: fixed, lost: lost, notes: notes };
        });
      });
    }).catch(function (e) { return fail(String(e && e.message || e)); });

    // ---------------------------------------------------------------- checking every track
    function fix(rd2, m, base) {
      var plan = { changed: false }, eof = rd2.size;
      m.tracks.forEach(function (t) {
        expand(t);
        t.codec = codecOf(t);
        if (t.codec === 'drm') plan.error = 'This file is protected (DRM): only players with its licence can play it, and it cannot be repaired here.';
        codecConfig(t);
      });
      if (plan.error) { plan.code = 'drm'; return Promise.resolve(plan); }
      var video = m.tracks.filter(function (t) { return t.handler === 'vide' && t.s.n && t.codec; })[0];
      var shift = 0;
      return Promise.resolve().then(function () {
        if (!video) return;
        // where the pictures are: as the table says, from the real start, or moved
        var set = probeSet(video, eof, 16);
        return score(rd2, video, set, 0).then(function (sc) {
          if (sc.good >= sc.tried * 0.8 && sc.tried) return sc;
          return (base ? score(rd2, video, set, base) : Promise.resolve({ good: 0, tried: 1 })).then(function (sb) {
            if (sb.good >= sb.tried * 0.8 && sb.tried) { shift = base; return sb; }
            // other NAL length sizes in the description?
            if (video.codec === 'avc' || video.codec === 'hevc') {
              var tries = [4, 2, 1, 3].filter(function (L) { return L !== video.lenSize; }), hit = null, keep = video.lenSize;
              return tries.reduce(function (p, L) {
                return p.then(function () {
                  if (hit) return;
                  video.lenSize = L;
                  return score(rd2, video, set, 0).then(function (s2) { if (s2.good >= s2.tried * 0.8 && s2.tried && !s2.annex) hit = L; });
                });
              }, Promise.resolve()).then(function () {
                if (hit) { video.lenFix = hit; plan.changed = true; fixed.push('the codec description gave the wrong length size for the video (' + keep + ' instead of ' + hit + ' bytes)'); return { good: 1, tried: 1 }; }
                video.lenSize = keep;
                return findShift(rd2, video, set).then(function (d) {
                  if (d !== null && d !== undefined) { shift = d; return { good: 1, tried: 1 }; }
                  notes.push('the video\'s pictures could not all be found where the table of contents says');
                  return sc;
                });
              });
            }
            return findShift(rd2, video, set).then(function (d) { if (d !== null && d !== undefined) shift = d; return sc; });
          });
        }).then(function (sc) {
          return score(rd2, video, probeSet(video, eof, 16), shift).then(function (s3) {
            if (s3.annex && s3.annex >= s3.tried * 0.5) { video.annexb = true; plan.changed = true; fixed.push('the video had start codes where lengths belong (only some players accept that)'); }
            return sc;
          });
        });
      }).then(function () {
        if (shift) {
          plan.changed = true;
          fixed.push('the pictures and sound were ' + Math.abs(shift) + ' bytes ' + (shift > 0 ? 'later' : 'earlier') + ' than the table of contents says (they moved)');
          m.tracks.forEach(function (t) { for (var i = 0; i < t.s.n; i++) t.s.off[i] += shift; });
        } else if (!video) {
          // sound only: the samples should lie in the media data
          var md = mdats[0];
          if (md) {
            var data0 = md.start + md.hdr, all = m.tracks.filter(function (t) { return t.s.n; });
            var outside = all.some(function (t) { return t.s.off[0] < data0 || t.s.off[0] >= md.end; });
            var first = Math.min.apply(null, all.map(function (t) { return t.s.off[0]; }));
            if (outside && first !== data0 && data0 - first + first >= 0) {
              var d2 = data0 - first;
              if (all.every(function (t) { return t.s.off[0] + d2 >= data0; })) { all.forEach(function (t) { for (var i = 0; i < t.s.n; i++) t.s.off[i] += d2; }); plan.changed = true; fixed.push('the sound was ' + Math.abs(d2) + ' bytes from where the table of contents says (it moved)'); }
            }
          }
        }
        m.tracks.forEach(function (t) { checkTrack(t, m, eof, plan); });
        ['vide', 'soun'].forEach(function (h) {
          var list = m.tracks.filter(function (t) { return t.handler === h && t.s.n > 0; });
          if (list.length && !list.some(function (t) { return t.enabled; })) {
            list[0].turnOn = true;
            plan.changed = true;
            fixed.push('the ' + (h === 'vide' ? 'video' : 'sound') + ' track was switched off, so many players skipped it');
          }
        });
        return plan;
      });
    }

    function seconds(x, ts) { return ts ? x / ts : 0; }
    function checkTrack(t, m, eof, plan) {
      var s = t.s, name = t.handler === 'vide' ? 'video' : t.handler === 'soun' ? 'sound' : 'track ' + (t.index + 1);
      if (t.unplaced > 0) { plan.changed = true; fixed.push('the ' + name + '\'s tables listed ' + t.unplaced + ' samples that are not stored'); }
      if (t.sizesListed > t.sizes.length) { plan.changed = true; fixed.push('the ' + name + '\'s table of sample sizes claimed ' + (t.sizesListed - t.sizes.length) + ' more samples than it holds'); }
      if (t.chunksListed > t.chunks.length) { plan.changed = true; fixed.push('the ' + name + '\'s table of positions claimed ' + (t.chunksListed - t.chunks.length) + ' more entries than it holds'); }
      // samples past the end of the file: everything from the first one is gone
      var keep = s.n;
      for (var i = 0; i < s.n; i++) if (s.off[i] < 0 || s.off[i] + s.size[i] > eof) { keep = i; break; }
      // time scale and durations
      var mv = t.mdhd[8], tsAt = mv ? 28 : 20;
      if (!t.timescale) {
        t.timescale = guessScale(t, m);
        setU32(t.mdhd, tsAt, t.timescale);
        plan.changed = true;
        fixed.push('the ' + name + ' had no time scale');
      }
      var zero = 0, nonzero = [];
      for (var d = 0; d < s.n; d++) if (s.dur[d]) nonzero.push(s.dur[d]); else zero++;
      if (zero > 1 || t.durMissing > 0) {
        nonzero.sort(function (a, b) { return a - b; });
        var med = nonzero.length ? nonzero[nonzero.length >> 1] : guessDelta(t, m);
        var fill = 0;
        for (var z = 0; z < s.n; z++) if (!s.dur[z] && (z < s.n - 1 || zero === s.n)) { s.dur[z] = med; fill++; }
        if (fill > 1) { plan.changed = true; fixed.push('the ' + name + '\'s frames had no durations (' + fill + ' filled in)'); }
      }
      if (keep < s.n) {
        var all = 0, kept = 0;
        for (var k = 0; k < s.n; k++) { all += s.dur[k]; if (k < keep) kept += s.dur[k]; }
        plan.changed = true;
        lost.push('the last ' + fmtS(seconds(all - kept, t.timescale)) + ' of ' + name + ' (' + (s.n - keep) + ' of ' + s.n + ' samples) were not in the file');
        s.n = keep;
      }
      // the codec description
      if (t.codec === 'avc' || t.codec === 'hevc') {
        var hasCfg = !!t.config;
        if (!hasCfg) { t.needConfig = true; plan.changed = true; }
        if (t.lenFix) t.lenSize = t.lenFix;
      }
      // a track nobody plays: switch it on when no other track of its kind is on
      var flags = (t.tkhd[9] << 16) | (t.tkhd[10] << 8) | t.tkhd[11];
      t.enabled = !!(flags & 1);
      // edit lists that point outside the track
      if (t.elst) {
        var media = 0;
        for (var e = 0; e < s.n; e++) media += s.dur[e];
        var bad = !t.elst.ok || t.elst.list.some(function (x) { return x.time < -1 || x.time >= media; }) || t.elst.list.every(function (x) { return x.time === -1; });
        if (bad) { t.elst = null; plan.changed = true; fixed.push('the ' + name + '\'s edit list pointed outside the track and was removed'); }
      }
      if (s.cts) {
        var neg = false;
        for (var c = 0; c < s.n; c++) if (s.cts[c] < -100000000 || s.cts[c] > 100000000) { neg = true; break; }
        if (neg) { s.cts = null; plan.changed = true; fixed.push('the ' + name + '\'s picture order times were impossible and were left out'); }
      }
      if (!t.hdlr) plan.changed = true;
    }
    function guessScale(t, m) {
      if (t.handler === 'soun') { var e = t.entries[0].bytes; var rate = u32(e, 32) / 65536; if (rate >= 1000) return Math.round(rate); return 48000; }
      return 90000;
    }
    function guessDelta(t, m) {
      if (t.handler === 'soun') return 1024;
      // frames over the length the track header or the movie gives, else 25 per second
      var mvts = m.mvhd ? (m.mvhd[8] ? u32(m.mvhd, 28) : u32(m.mvhd, 20)) : 0, tv = t.tkhd[8];
      var dur = tv ? u64(t.tkhd, 36) : u32(t.tkhd, 28), secs = mvts ? dur / mvts : 0;
      var fps = secs > 0 && t.s.n > 1 ? t.s.n / secs : 25;
      if (!(fps > 0.5 && fps < 1000)) fps = 25;
      return Math.max(1, Math.round(t.timescale / fps));
    }
    function fmtS(x) { return x >= 60 ? Math.floor(x / 60) + ' min ' + Math.round(x % 60) + ' s' : (Math.round(x * 10) / 10) + ' s'; }
  };

  // ------------------------------------------------------------------ writing the new file
  function write(rd, m, plan, ftypIn) {
    var tracks = m.tracks.filter(function (t) { return t.s.n > 0; });
    // every sample in the order the file had them, with its new bytes when they change
    var all = [];
    tracks.forEach(function (t, ti) { for (var i = 0; i < t.s.n; i++) all.push(ti * 4294967296 + i); });
    all.sort(function (a, b) {
      var ta = tracks[Math.floor(a / 4294967296)], tb = tracks[Math.floor(b / 4294967296)];
      var oa = ta.s.off[a % 4294967296], ob = tb.s.off[b % 4294967296];
      return oa - ob || a - b;
    });
    var jobs = [];
    // samples whose bytes change are read now (start codes, missing parameter sets)
    var changes = tracks.map(function (t) { return t.annexb || t.needConfig ? t : null; });
    return Promise.resolve().then(function () {
      return changes.reduce(function (p, t) {
        if (!t) return p;
        return p.then(function () { return rewriteTrack(rd, t); });
      }, Promise.resolve());
    }).then(function () {
      var unfixable = tracks.filter(function (t) { return t.needConfig && !t.newConfig; });
      if (unfixable.length) throw new Error('The video has no codec description and no parameter sets to rebuild it from');
      // chunks: runs of samples of one track (and one description) next to each other
      var chunkOf = tracks.map(function () { return { offsets: [], per: [], sdi: [] }; });
      var dataSize = 0, runs = [], cur = null;
      all.forEach(function (key) {
        var ti = Math.floor(key / 4294967296), i = key % 4294967296, t = tracks[ti];
        var size = t.newBytes ? t.newBytes[i].length : t.s.size[i];
        var c = chunkOf[ti], last = c.last;
        if (cur && cur.ti === ti && last && last.sdi === t.s.sdi[i] && cur.n < 1024) { cur.n++; c.per[c.per.length - 1]++; }
        else { cur = { ti: ti, n: 1 }; c.offsets.push(dataSize); c.per.push(1); c.sdi.push(t.s.sdi[i]); c.last = { sdi: t.s.sdi[i] }; }
        if (t.newBytes) runs.push({ bytes: t.newBytes[i] });
        else {
          var o = t.s.off[i], r = runs[runs.length - 1];
          if (r && !r.bytes && r.end === o) r.end = o + size; else runs.push({ start: o, end: o + size });
        }
        if (t.newBytes) t.s.size[i] = size;
        dataSize += size;
      });
      var ftyp = ftypIn || ftypFor(m, tracks);
      var big = dataSize + 16 > 4294967295;
      // the table of contents first; its size is needed for the offsets, so build it twice
      var moov0 = buildMoov(m, tracks, chunkOf, 0, big);
      var base = ftyp.length + moov0.length + (big ? 16 : 8);
      var moov = buildMoov(m, tracks, chunkOf, base, big);
      if (moov.length !== moov0.length) { base = ftyp.length + moov.length + (big ? 16 : 8); moov = buildMoov(m, tracks, chunkOf, base, big); }
      var mdatHead = big ? cat([be32(1), ascii('mdat'), be64(dataSize + 16)]) : cat([be32(dataSize + 8), ascii('mdat')]);
      var parts = [ftyp, moov, mdatHead];
      return runs.reduce(function (p, r) {
        return p.then(function () {
          if (r.bytes) { parts.push(r.bytes); return; }
          if (rd.slice) { parts.push(rd.slice(r.start, r.end)); return; }
          return readAt(rd, r.start, r.end).then(function (b) { parts.push(b.slice()); });
        });
      }, Promise.resolve()).then(function () { return { parts: parts, size: ftyp.length + moov.length + mdatHead.length + dataSize }; });
    });
  }

  /** Reads every sample of a track that needs new bytes (start codes to lengths) and its parameter sets. */
  function rewriteTrack(rd, t) {
    var out = new Array(t.s.n), sps = [], pps = [], vps = [], seen = {};
    var i = 0;
    function next() {
      if (i >= t.s.n) return Promise.resolve();
      var o = t.s.off[i], size = t.s.size[i], idx = i;
      return readAt(rd, o, o + size).then(function (b) {
        var bytes = t.annexb && annexB(b) ? toLengths(b) : b.slice();
        out[idx] = bytes;
        if (t.needConfig && sps.length < 4) {
          nals(bytes, 4, false).forEach(function (n) {
            var type = t.codec === 'avc' ? n[0] & 31 : (n[0] >> 1) & 63, key = type + ':' + n.length + ':' + n[n.length - 1];
            if (seen[key]) return;
            seen[key] = 1;
            if (t.codec === 'avc') { if (type === 7) sps.push(n.slice()); else if (type === 8) pps.push(n.slice()); }
            else if (type === 32) vps.push(n.slice()); else if (type === 33) sps.push(n.slice()); else if (type === 34) pps.push(n.slice());
          });
        }
        i++;
        return next();
      });
    }
    return next().then(function () {
      t.newBytes = out;
      if (t.annexb) t.lenSize = 4;
      if (t.needConfig && sps.length && pps.length) {
        var cfg = t.codec === 'avc' ? avcC(sps, pps) : hvcC(vps, sps, pps);
        t.newConfig = cfg;
        t.entries = t.entries.map(function (e, k) { return k === 0 ? withConfig(e, { type: t.codec === 'avc' ? 'avcC' : 'hvcC', bytes: cfg }, t.codec === 'avc' ? 'avc1' : 'hvc1') : e; });
        t.configRebuilt = true;
      }
    });
  }

  /**
   * The type box for a file that has none, from what is inside it (never from its name): QuickTime
   * says so in its handlers ("mhlr", a field MP4 leaves empty); sound alone is an M4A.
   */
  function ftypFor(m, tracks) {
    if (m.tracks.some(function (t) { return t.hdlr && t.hdlr.length >= 16 && str4(t.hdlr, 12) === 'mhlr'; })) return box('ftyp', [ascii('qt  '), be32(0), ascii('qt  ')]);
    var video = tracks.some(function (t) { return t.handler === 'vide'; }), sound = tracks.some(function (t) { return t.handler === 'soun'; });
    if (sound && !video) return box('ftyp', [ascii('M4A '), be32(0), ascii('M4A '), ascii('mp42'), ascii('isom')]);
    return box('ftyp', [ascii('isom'), be32(512), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41')]);
  }

  /** Run-length lists [[count, value]] of an array. */
  function rle(arr, n) {
    var out = [], i = 0;
    while (i < n) { var v = arr[i], k = 1; while (i + k < n && arr[i + k] === v) k++; out.push([k, v]); i += k; }
    return out;
  }
  function u32s(list) { var b = new Uint8Array(list.length * 4); for (var i = 0; i < list.length; i++) setU32(b, i * 4, list[i] >>> 0); return b; }

  function buildMoov(m, tracks, chunkOf, base, big) {
    var mvts = m.mvhd ? (m.mvhd[8] ? u32(m.mvhd, 28) : u32(m.mvhd, 20)) : 1000;
    if (!mvts) mvts = 1000;
    var traks = [], longest = 0;
    tracks.forEach(function (t, ti) {
      var s = t.s, media = 0;
      for (var i = 0; i < s.n; i++) media += s.dur[i];
      var movieDur = t.elst ? t.elst.list.reduce(function (a, e) { return a + e.dur; }, 0) : Math.round(media * mvts / t.timescale);
      if (!t.elst || !movieDur) movieDur = Math.round(media * mvts / t.timescale);
      longest = Math.max(longest, movieDur);
      // tkhd: on, with its length
      var tk = t.tkhd.slice(), tv = tk[8];
      if (t.turnOn) tk[11] |= 3;
      if (tv) setU64(tk, 36, movieDur); else setU32(tk, 28, movieDur);
      var md = t.mdhd.slice(), mdv = md[8];
      if (mdv) setU64(md, 32, media); else setU32(md, 24, media);
      var stbl = [];
      var ents = t.entries.map(function (e) {
        if (t.lenFix && (t.codec === 'avc' || t.codec === 'hevc') && !t.configRebuilt) {
          var c = kid(e, true, t.codec === 'avc' ? 'avcC' : 'hvcC');
          if (c) { var nb = e.bytes.slice(); var at = c.start + 8 + (t.codec === 'avc' ? 4 : 21); nb[at] = (nb[at] & 0xfc) | (t.lenSize - 1); return nb; }
        }
        if (t.annexb && !t.configRebuilt && (t.codec === 'avc' || t.codec === 'hevc')) {
          var c2 = kid(e, true, t.codec === 'avc' ? 'avcC' : 'hvcC');
          if (c2) { var nb2 = e.bytes.slice(); var at2 = c2.start + 8 + (t.codec === 'avc' ? 4 : 21); nb2[at2] = (nb2[at2] & 0xfc) | 3; return nb2; }
        }
        return e.bytes;
      });
      stbl.push(fullBox('stsd', 0, 0, [be32(ents.length)].concat(ents)));
      var stts = rle(s.dur, s.n), sttsB = [];
      stts.forEach(function (r) { sttsB.push(r[0], r[1]); });
      stbl.push(fullBox('stts', 0, 0, [be32(stts.length), u32s(sttsB)]));
      if (s.cts) {
        var neg = false;
        for (var c3 = 0; c3 < s.n; c3++) if (s.cts[c3] < 0) { neg = true; break; }
        var ct = rle(s.cts, s.n), ctB = [];
        ct.forEach(function (r) { ctB.push(r[0], r[1] >>> 0); });
        stbl.push(fullBox('ctts', neg ? 1 : (t.cttsVersion || 0), 0, [be32(ct.length), u32s(ctB)]));
      }
      var syncs = [], allSync = true;
      for (var k = 0; k < s.n; k++) if (s.sync[k]) syncs.push(k + 1); else allSync = false;
      if (!allSync) stbl.push(fullBox('stss', 0, 0, [be32(syncs.length), u32s(syncs)]));
      var c = chunkOf[ti], stsc = [], last = null;
      for (var j = 0; j < c.per.length; j++) {
        if (!last || last[1] !== c.per[j] || last[2] !== c.sdi[j]) { last = [j + 1, c.per[j], c.sdi[j]]; stsc.push(last); }
      }
      var stscB = [];
      stsc.forEach(function (r) { stscB.push(r[0], r[1], r[2]); });
      stbl.push(fullBox('stsc', 0, 0, [be32(stsc.length), u32s(stscB)]));
      var sizes = [];
      for (var z = 0; z < s.n; z++) sizes.push(s.size[z]);
      stbl.push(fullBox('stsz', 0, 0, [be32(0), be32(s.n), u32s(sizes)]));
      if (big) { var co = []; c.offsets.forEach(function (o) { co.push(be64(base + o)); }); stbl.push(fullBox('co64', 0, 0, [be32(c.offsets.length)].concat(co))); }
      else stbl.push(fullBox('stco', 0, 0, [be32(c.offsets.length), u32s(c.offsets.map(function (o) { return base + o; }))]));
      // tables per sample stay only when the samples are the same ones
      if (s.n === t.sizes.length && !t.unplaced) t.keep.filter(function (x) { return !x.trak; }).forEach(function (x) { stbl.push(x.bytes); });
      var minf = [t.mhd || (t.handler === 'soun' ? fullBox('smhd', 0, 0, [new Uint8Array(4)]) : t.handler === 'vide' ? fullBox('vmhd', 0, 1, [new Uint8Array(8)]) : fullBox('nmhd', 0, 0, [])),
        t.dinf || box('dinf', [fullBox('dref', 0, 0, [be32(1), fullBox('url ', 0, 1, [])])]), box('stbl', stbl)];
      var hdlr = t.hdlr || fullBox('hdlr', 0, 0, [be32(0), ascii(t.handler || 'vide'), new Uint8Array(12), ascii(t.handler === 'soun' ? 'SoundHandler' : 'VideoHandler'), new Uint8Array(1)]);
      var parts = [tk];
      if (t.elst) {
        var ev = t.elst.list.some(function (e) { return e.dur > 4294967295 || e.time > 2147483647; }) ? 1 : 0, eb = [];
        t.elst.list.forEach(function (e) {
          if (ev) eb.push(be64(e.dur), be64(e.time < 0 ? 18446744073709552000 + e.time : e.time), be16(e.rate), be16(e.frac));
          else eb.push(be32(e.dur), be32(e.time >>> 0), be16(e.rate), be16(e.frac));
        });
        parts.push(box('edts', [fullBox('elst', ev, 0, [be32(t.elst.list.length)].concat(eb))]));
      }
      t.keep.filter(function (x) { return x.trak && x.type === 'tref'; }).forEach(function (x) { parts.push(x.bytes); });
      parts.push(box('mdia', [md, hdlr, box('minf', minf)]));
      t.keep.filter(function (x) { return x.trak && x.type !== 'tref'; }).forEach(function (x) { parts.push(x.bytes); });
      traks.push(box('trak', parts));
    });
    var mvhd;
    if (m.mvhd) {
      mvhd = m.mvhd.slice();
      if (mvhd[8]) { if (!u32(mvhd, 28)) setU32(mvhd, 28, mvts); setU64(mvhd, 32, longest); } else { if (!u32(mvhd, 20)) setU32(mvhd, 20, mvts); setU32(mvhd, 24, longest); }
    } else {
      var maxId = 0;
      tracks.forEach(function (t) { var id = t.tkhd[8] ? u32(t.tkhd, 28) : u32(t.tkhd, 20); maxId = Math.max(maxId, id); });
      mvhd = fullBox('mvhd', 0, 0, [be32(0), be32(0), be32(mvts), be32(longest), be32(0x10000), be16(0x100), new Uint8Array(10),
        u32s([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]), new Uint8Array(24), be32(maxId + 1)]);
    }
    return box('moov', [mvhd].concat(traks, m.keep));
  }

  R._internal = { boxesIn: boxesIn, chainOk: chainOk, toLengths: toLengths, hvcC: hvcC, avcC: avcC };
  root.RepairMP4 = R;
})(typeof self !== 'undefined' ? self : this);
