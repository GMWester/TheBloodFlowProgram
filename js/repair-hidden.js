/*!
 * BloodReEncoder repair: videos hidden behind pictures. Streaming sites put a tiny picture (often
 * a 1x1 PNG) in front of every piece of a video, so that the pieces pass for pictures; downloaders
 * that join the pieces keep the pictures. Players that go by the first bytes then see only a
 * picture, and the pictures between the pieces break the video for the players that look past the
 * first one. Licensed GPL-2.0-only.
 *
 *   RepairHidden.find(head) -> null | { picture: 'PNG' | 'JPEG' | 'GIF' | 'BMP' | 'WebP', width,
 *       height, media: 'ts' | 'mp4' | 'mkv' | 'flv', at }
 *     a picture at the very start with a video right behind it (from byte `at`)
 *   RepairHidden.clean(reader, found, { onProgress }) -> Promise<{ blob, pictures, kinds, junk, ranges }>
 *     the video without the pictures: every transport stream packet, or every MP4 box, kept exactly;
 *     whatever lies between them (the pictures) left out. reader = { size, read(from, to), slice? }
 */
(function (root) {
  'use strict';
  var H = {};
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
  function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }

  // ------------------------------------------------------------------ where a picture ends
  function pngEnd(b, p) {
    var w = 0, h = 0;
    p += 8;
    while (p + 12 <= b.length) {
      var len = u32(b, p), type = str(b, p + 4, 4);
      if (!/^[A-Za-z]{4}$/.test(type) || len > 0x7fffffff) return { end: -1 };
      if (type === 'IHDR') { w = u32(b, p + 8); h = u32(b, p + 12); }
      p += 12 + len;
      if (type === 'IEND') return { end: p, width: w, height: h };
    }
    return { end: -1, width: w, height: h };
  }
  function jpegEnd(b, p) {
    var w = 0, h = 0;
    p += 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) return { end: -1 };
      var m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xd9) return { end: p + 2, width: w, height: h };
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
      var len = (b[p + 2] << 8) | b[p + 3];
      if (len < 2) return { end: -1 };
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = (b[p + 5] << 8) | b[p + 6]; w = (b[p + 7] << 8) | b[p + 8]; }
      p += 2 + len;
      // after the start of the scan: compressed data up to the next marker (0xff00 and restarts are part of it)
      if (m === 0xda) while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
    }
    return { end: -1 };
  }
  function gifEnd(b, p) {
    var w = b[p + 6] | (b[p + 7] << 8), h = b[p + 8] | (b[p + 9] << 8), flags = b[p + 10];
    p += 13;
    if (flags & 0x80) p += 3 * (1 << ((flags & 7) + 1));
    while (p < b.length) {
      var c = b[p];
      if (c === 0x3b) return { end: p + 1, width: w, height: h };
      if (c === 0x21) { p += 2; while (p < b.length && b[p]) p += b[p] + 1; p++; continue; }
      if (c === 0x2c) {
        var f = b[p + 9];
        p += 10;
        if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
        p++;
        while (p < b.length && b[p]) p += b[p] + 1;
        p++;
        continue;
      }
      return { end: -1 };
    }
    return { end: -1 };
  }
  /** A picture that starts at p: { kind, end (-1 when its end is not in b), width, height }. */
  function pictureAt(b, p) {
    var r = null, kind = null;
    if (b[p] === 0x89 && str(b, p + 1, 3) === 'PNG' && b[p + 4] === 0x0d && b[p + 5] === 0x0a) { kind = 'PNG'; r = pngEnd(b, p); }
    else if (b[p] === 0xff && b[p + 1] === 0xd8 && b[p + 2] === 0xff) { kind = 'JPEG'; r = jpegEnd(b, p); }
    else if (str(b, p, 4) === 'GIF8' && (b[p + 4] === 0x37 || b[p + 4] === 0x39) && b[p + 5] === 0x61) { kind = 'GIF'; r = gifEnd(b, p); }
    else if (b[p] === 0x42 && b[p + 1] === 0x4d && [12, 40, 52, 56, 64, 108, 124].indexOf(le32(b, p + 14)) >= 0) {
      var s = le32(b, p + 2);
      kind = 'BMP'; r = { end: s >= 26 ? p + s : -1, width: le32(b, p + 18), height: Math.abs(le32(b, p + 22) | 0) };
    } else if (str(b, p, 4) === 'RIFF' && str(b, p + 8, 4) === 'WEBP') { var n = le32(b, p + 4); kind = 'WebP'; r = { end: p + 8 + n + (n & 1), width: 0, height: 0 }; }
    if (!kind) return null;
    return { kind: kind, end: r.end, width: r.width || 0, height: r.height || 0 };
  }

  // ------------------------------------------------------------------ what follows
  /**
   * A transport stream packet's head at x: its sync byte, and neither of the two codes the standard
   * reserves (no adaptation field and no payload; scrambling '01'). A GIF starts with the sync byte.
   */
  function tsHead(b, x) { return b[x] === 0x47 && (b[x + 3] & 0x30) !== 0 && (b[x + 3] & 0xc0) !== 0x40 && str(b, x, 4) !== 'GIF8'; }
  var TOP = /^(ftyp|styp|moof|moov|mdat|sidx|free|skip|emsg|prft|mfra|uuid|wide|udta|meta|pdin|ssix)$/;
  /** A video container that starts at x, judged from enough of it not to be a coincidence. */
  function mediaAt(b, x) {
    if (tsHead(b, x) && tsHead(b, x + 188) && tsHead(b, x + 376)) return 'ts';
    var sz = u32(b, x), ty = str(b, x + 4, 4);
    if (/^(ftyp|styp|moof|moov|sidx)$/.test(ty) && sz >= 8) return 'mp4';
    if (b[x] === 0x1a && b[x + 1] === 0x45 && b[x + 2] === 0xdf && b[x + 3] === 0xa3) return 'mkv';
    if (str(b, x, 3) === 'FLV' && b[x + 3] === 1) return 'flv';
    return null;
  }

  H.find = function (b) {
    var pic = pictureAt(b, 0);
    if (!pic) return null;
    var found = function (media, at) { return { picture: pic.kind, width: pic.width, height: pic.height, media: media, at: at }; };
    if (pic.end > 0) {
      // right behind the picture (some sites leave a few bytes more)
      for (var x = pic.end; x < Math.min(b.length - 8, pic.end + 1024); x++) { var m = mediaAt(b, x); if (m) return found(m, x); }
      return null;
    }
    // only the start of a picture: the video further on, where enough of it shows it is one
    for (var y = 8; y < Math.min(b.length - 760, 65536); y++) {
      if (tsHead(b, y) && tsHead(b, y + 188) && tsHead(b, y + 376) && tsHead(b, y + 564) && tsHead(b, y + 752)) return found('ts', y);
      if (b[y + 4] === 0x66 && str(b, y + 4, 4) === 'ftyp' && u32(b, y) >= 8 && u32(b, y) <= 4096) return found('mp4', y);
    }
    return null;
  };

  // ------------------------------------------------------------------ taking the pictures out
  var WINDOW_ = 4 << 20, LOOK_ = 1 << 16, RESYNC = /^(ftyp|styp|moof|moov|mdat|sidx|emsg|prft|mfra)$/;
  /**
   * Does a transport stream packet start at k (b holds the file from base)? Its sync byte, and the
   * next two packets' (or a picture right behind it, or the end of the file).
   */
  function tsSyncAt(b, k, base, size) {
    if (!tsHead(b, k)) return false;
    for (var j = 1; j <= 2; j++) {
      var at = k + 188 * j;
      if (base + at >= size) return true;
      if (at + 8 > b.length) return false;
      if (pictureAt(b, at)) return true;
      if (!tsHead(b, at)) return false;
    }
    return true;
  }
  /** Does an MP4 box that pieces of a video start with begin at k? */
  function boxAt(b, k, base, size) {
    var sz = u32(b, k);
    return RESYNC.test(str(b, k + 4, 4)) && (sz >= 8 || sz === 1) && base + k + (sz === 1 ? 16 : sz) <= size;
  }

  /**
   * The ranges of the file that are the video. A transport stream is read packet by packet (every
   * byte is looked at); an MP4 box by box (only the boxes' heads are read).
   */
  function ranges(rd, found, onProgress, o) {
    var WINDOW = (o && o.window) || WINDOW_, LOOK = (o && o.look) || LOOK_;
    var size = rd.size, out = [], pictures = 1, kinds = [found.picture], junk = found.at;
    var p = found.at, run = found.at, ts = found.media === 'ts';
    function close(at) { if (at > run) out.push([run, at]); }
    function note(kind) { pictures++; if (kinds.indexOf(kind) < 0) kinds.push(kind); }
    function step() {
      if (p >= size) { close(size); return Promise.resolve(); }
      if (onProgress) onProgress(p / size);
      return rd.read(p, Math.min(size, p + WINDOW + LOOK)).then(function (b) {
        var base = p, atEnd = base + b.length >= size, lim = atEnd ? b.length : Math.min(b.length, WINDOW);
        while (p - base < lim) {
          var i = p - base;
          if (ts) {
            if (tsHead(b, i)) { p += 188; continue; }
          } else {
            var sz = u32(b, i), ty = str(b, i + 4, 4);
            if (TOP.test(ty) && (sz >= 8 || sz === 1 || sz === 0)) {
              if (sz === 1) sz = u32(b, i + 8) * 4294967296 + u32(b, i + 12);
              if (sz === 0 || base + i + sz > size) sz = size - base - i;
              p += sz;
              if (p - base >= b.length) break; // the box goes on past what was read: read on from its end
              continue;
            }
          }
          // not the video: a picture (or junk) up to where the video goes on
          close(p);
          var pic = pictureAt(b, i), q = -1;
          if (pic && pic.end > 0 && pic.end - i < LOOK) { note(pic.kind); q = pic.end; }
          else if (pic) note(pic.kind);
          var from = q >= 0 ? q : i + 1;
          q = -1;
          for (var k = from; k < b.length - 8; k++) {
            if (ts ? tsSyncAt(b, k, base, size) : boxAt(b, k, base, size)) { q = k; break; }
          }
          if (q < 0) {
            if (atEnd) { junk += size - p; p = size; run = size; break; }
            // the next part is further on than this window: look again from there
            junk += Math.max(0, b.length - 8 - i);
            p = base + Math.max(i + 1, b.length - 8);
            run = p;
            break;
          }
          junk += q - i;
          p = base + q;
          run = p;
        }
        return step();
      });
    }
    return step().then(function () {
      if (onProgress) onProgress(1);
      // the stream's last packet may be cut off: a transport stream keeps whole packets only
      if (ts && out.length) {
        var last = out[out.length - 1], extra = (last[1] - last[0]) % 188;
        if (extra) { last[1] -= extra; junk += extra; if (last[1] <= last[0]) out.pop(); }
      }
      return { ranges: out, pictures: pictures, kinds: kinds, junk: junk };
    });
  }

  H.clean = function (rd, found, opts) {
    opts = opts || {};
    var whole = found.media === 'ts' || found.media === 'mp4';
    var got = whole ? ranges(rd, found, opts.onProgress, opts) : Promise.resolve({ ranges: [[found.at, rd.size]], pictures: 1, kinds: [found.picture], junk: found.at });
    return got.then(function (r) {
      var parts;
      if (rd.slice) parts = Promise.resolve(r.ranges.map(function (x) { return rd.slice(x[0], x[1]); }));
      else {
        // no slices (a document read through its address): the ranges are read, in pieces
        var list = [];
        parts = r.ranges.reduce(function (p, x) {
          return p.then(function () {
            var chain = Promise.resolve();
            for (var a = x[0]; a < x[1]; a += 8 << 20) (function (from, to) { chain = chain.then(function () { return rd.read(from, to).then(function (b) { list.push(b.slice ? b.slice() : b); }); }); })(a, Math.min(x[1], a + (8 << 20)));
            return chain;
          });
        }, Promise.resolve()).then(function () { return list; });
      }
      return parts.then(function (ps) { r.blob = new Blob(ps); return r; });
    });
  };

  H._internal = { pictureAt: pictureAt, mediaAt: mediaAt, ranges: ranges };
  root.RepairHidden = H;
})(typeof self !== 'undefined' ? self : this);
