/*!
 * XZ (LZMA2) decompression in plain JavaScript, for BloodExtractor (ZIM archives made before
 * 2020 store their clusters this way, and .xz files). Licensed GPL-2.0-only.
 * Written from the .xz file format and LZMA specifications (tukaani.org).
 *
 *   XZ.decompress(bytes) -> Uint8Array          a whole .xz stream (several streams one after another too)
 *   XZ.lzma2(bytes, dictSize) -> Uint8Array      raw LZMA2 data
 *   XZ.lzma(bytes) -> Uint8Array                 a .lzma ("LZMA alone") file
 */
(function (root) {
  'use strict';
  var X = {};

  // ------------------------------------------------------------------ the LZMA decoder
  function Out(hint) {
    var buf = new Uint8Array(Math.max(1024, hint || 0)), n = 0;
    return {
      get length() { return n; },
      room: function (k) { if (n + k <= buf.length) return; var nb = new Uint8Array(Math.max(buf.length * 2, n + k)); nb.set(buf.subarray(0, n)); buf = nb; },
      byte: function (v) { if (n === buf.length) this.room(1); buf[n++] = v; },
      at: function (back) { return buf[n - back]; },
      copy: function (dist, len) { this.room(len); var s = n - dist; for (var i = 0; i < len; i++) buf[n + i] = buf[s + i]; n += len; },
      bytes: function (b) { this.room(b.length); buf.set(b, n); n += b.length; },
      done: function () { return buf.subarray(0, n); }
    };
  }

  /** LZMA decoder state that LZMA2 keeps between chunks. */
  function Lzma(out) {
    var lc = 0, lp = 0, pb = 0, probs = null, lit = null;
    var state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0;
    var b = null, p = 0, range = 0, code = 0;
    // probability arrays (11-bit probabilities, start at 1024)
    var isMatch, isRep, isRepG0, isRepG1, isRepG2, isRep0Long, posSlot, posSpecial, align, lenDec, repLenDec;
    function arr(n) { var a = new Uint16Array(n); a.fill(1024); return a; }
    function lenCoder() { return { choice: arr(2), low: arr(16 << 3), mid: arr(16 << 3), high: arr(256) }; }
    function resetProbs() {
      isMatch = arr(12 << 4); isRep = arr(12); isRepG0 = arr(12); isRepG1 = arr(12); isRepG2 = arr(12); isRep0Long = arr(12 << 4);
      posSlot = arr(4 << 6); posSpecial = arr(115); align = arr(16); lenDec = lenCoder(); repLenDec = lenCoder();
      lit = arr(0x300 << (lc + lp));
    }
    function init(bytes, start) {
      b = bytes; p = start + 5; range = 0xffffffff; code = 0;
      if (b[start] !== 0) throw new Error('LZMA data is damaged');
      for (var i = 1; i < 5; i++) code = ((code << 8) | b[start + i]) >>> 0;
    }
    function norm() { if (range < 0x1000000) { range = (range << 8) >>> 0; code = ((code << 8) | b[p++]) >>> 0; } }
    function bit(probsArr, i) {
      norm();
      var pr = probsArr[i], bound = (range >>> 11) * pr;
      if (code < bound) { range = bound; probsArr[i] = pr + ((2048 - pr) >>> 5); return 0; }
      range = (range - bound) >>> 0; code = (code - bound) >>> 0; probsArr[i] = pr - (pr >>> 5); return 1;
    }
    function direct(n) { var v = 0; for (var i = 0; i < n; i++) { norm(); range >>>= 1; var t = code >= range ? 1 : 0; if (t) code = (code - range) >>> 0; v = (v << 1) | t; } return v >>> 0; }
    function tree(probsArr, base, bits) { var m = 1; for (var i = 0; i < bits; i++) m = (m << 1) | bit(probsArr, base + m); return m - (1 << bits); }
    function reverse(probsArr, base, bits) { var m = 1, v = 0; for (var i = 0; i < bits; i++) { var x = bit(probsArr, base + m); m = (m << 1) | x; v |= x << i; } return v; }
    function length(L, posState) {
      if (!bit(L.choice, 0)) return tree(L.low, posState << 3, 3);
      if (!bit(L.choice, 1)) return 8 + tree(L.mid, posState << 3, 3);
      return 16 + tree(L.high, 0, 8);
    }
    return {
      setProps: function (props) {
        if (props > 224) throw new Error('LZMA properties are damaged');
        lc = props % 9; props = (props / 9) | 0; lp = props % 5; pb = (props / 5) | 0;
        if (lc + lp > 4) throw new Error('LZMA properties lc + lp > 4');
      },
      resetState: function () { state = 0; rep0 = rep1 = rep2 = rep3 = 0; resetProbs(); },
      /** Decodes `want` bytes from the range-coded data at `start` (bytes is the whole input). */
      decode: function (bytes, start, want) {
        init(bytes, start);
        var end = out.length + want, pbMask = (1 << pb) - 1, lpMask = (1 << lp) - 1;
        while (out.length < end) {
          var pos = out.length, posState = pos & pbMask;
          if (!bit(isMatch, (state << 4) + posState)) {
            // a literal
            var prev = pos > 0 ? out.at(1) : 0, base = 0x300 * (((pos & lpMask) << lc) + (prev >>> (8 - lc))), sym = 1;
            if (state >= 7) {
              var matchByte = out.at(rep0 + 1);
              do {
                var mb = (matchByte >>> 7) & 1; matchByte <<= 1;
                var x = bit(lit, base + ((1 + mb) << 8) + sym);
                sym = (sym << 1) | x;
                if (mb !== x) break;
              } while (sym < 0x100);
            }
            while (sym < 0x100) sym = (sym << 1) | bit(lit, base + sym);
            out.byte(sym & 255);
            state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
            continue;
          }
          var len;
          if (bit(isRep, state)) {
            if (!pos) throw new Error('LZMA data is damaged');
            if (!bit(isRepG0, state)) {
              if (!bit(isRep0Long, (state << 4) + posState)) { state = state < 7 ? 9 : 11; out.byte(out.at(rep0 + 1)); continue; }
            } else {
              var d;
              if (!bit(isRepG1, state)) { d = rep1; } else {
                if (!bit(isRepG2, state)) { d = rep2; } else { d = rep3; rep3 = rep2; }
                rep2 = rep1;
              }
              rep1 = rep0; rep0 = d;
            }
            len = length(repLenDec, posState);
            state = state < 7 ? 8 : 11;
          } else {
            rep3 = rep2; rep2 = rep1; rep1 = rep0;
            len = length(lenDec, posState);
            state = state < 7 ? 7 : 10;
            var slot = tree(posSlot, Math.min(len, 3) << 6, 6);
            if (slot < 4) rep0 = slot;
            else {
              var nd = (slot >>> 1) - 1, dist = ((2 | (slot & 1)) << nd) >>> 0;
              if (slot < 14) dist += reverse(posSpecial, dist - slot - 1, nd);
              else { dist += direct(nd - 4) << 4; dist += reverse(align, 0, 4); }
              rep0 = dist >>> 0;
              if (rep0 === 0xffffffff) break; // end marker
            }
          }
          len += 2;
          if (rep0 >= out.length) throw new Error('LZMA data is damaged (distance)');
          len = Math.min(len, end - out.length);
          out.copy(rep0 + 1, len);
        }
        return p;
      }
    };
  }

  // ------------------------------------------------------------------ LZMA2
  function lzma2(bytes, at, out) {
    var dec = Lzma(out), p = at, needProps = true;
    for (;;) {
      var c = bytes[p++];
      if (c === undefined) throw new Error('LZMA2 data is cut off');
      if (c === 0) return p;
      if (c === 1 || c === 2) {
        var n = ((bytes[p] << 8) | bytes[p + 1]) + 1;
        out.bytes(bytes.subarray(p + 2, p + 2 + n));
        p += 2 + n;
        continue;
      }
      if (c < 0x80) throw new Error('LZMA2 data is damaged');
      var un = (((c & 31) << 16) | (bytes[p] << 8) | bytes[p + 1]) + 1, cs = ((bytes[p + 2] << 8) | bytes[p + 3]) + 1, reset = (c >> 5) & 3;
      p += 4;
      if (reset >= 2) { dec.setProps(bytes[p++]); needProps = false; }
      if (needProps) throw new Error('LZMA2 data is damaged (no properties)');
      if (reset >= 1) dec.resetState();
      dec.decode(bytes, p, un);
      p += cs;
    }
  }
  X.lzma2 = function (bytes) { var out = Out(bytes.length * 4); lzma2(bytes, 0, out); return out.done(); };

  /** .lzma (LZMA alone): props, dictionary size, size (or -1), data. */
  X.lzma = function (bytes) {
    var size = 0;
    for (var i = 0; i < 8; i++) size += bytes[5 + i] * Math.pow(256, i);
    var unknown = bytes.subarray(5, 13).every(function (x) { return x === 255; });
    var out = Out(unknown ? bytes.length * 4 : size), dec = Lzma(out);
    dec.setProps(bytes[0]); dec.resetState();
    dec.decode(bytes, 13, unknown ? Infinity : size);
    return out.done();
  };

  // ------------------------------------------------------------------ the .xz container
  function vli(b, o) { var v = 0, m = 1, i = 0, x; do { x = b[o + i]; v += (x & 127) * m; m *= 128; i++; } while (x & 128 && i < 9); return { v: v, n: i }; }
  X.decompress = function (bytes) {
    var out = Out(bytes.length * 4), p = 0;
    while (p < bytes.length) {
      // padding between streams
      while (p + 4 <= bytes.length && !bytes[p] && !bytes[p + 1] && !bytes[p + 2] && !bytes[p + 3]) p += 4;
      if (p >= bytes.length) break;
      if (!(bytes[p] === 0xfd && bytes[p + 1] === 0x37 && bytes[p + 2] === 0x7a && bytes[p + 3] === 0x58 && bytes[p + 4] === 0x5a && bytes[p + 5] === 0)) {
        if (out.length) break;
        throw new Error('This is not XZ data');
      }
      var check = bytes[p + 7] & 15, checkSize = check === 0 ? 0 : check <= 3 ? 4 : check <= 6 ? 8 : check <= 9 ? 16 : check <= 12 ? 32 : 64;
      if (check === 1) checkSize = 4; else if (check === 4) checkSize = 8; else if (check === 10) checkSize = 32;
      p += 12;
      for (;;) {
        var hs = bytes[p];
        if (hs === 0) break; // the index
        var hEnd = p + (hs + 1) * 4, flags = bytes[p + 1], q = p + 2, nf = (flags & 3) + 1;
        if (flags & 0x40) q += vli(bytes, q).n;
        if (flags & 0x80) q += vli(bytes, q).n;
        var dict = 0, lz2 = false;
        for (var f = 0; f < nf; f++) {
          var id = vli(bytes, q); q += id.n;
          var ps = vli(bytes, q); q += ps.n;
          if (id.v === 0x21) { lz2 = true; dict = bytes[q]; } else throw new Error('XZ filter ' + id.v + ' is not supported here');
          q += ps.v;
        }
        if (!lz2) throw new Error('XZ data without LZMA2');
        var startLen = out.length, end = lzma2(bytes, hEnd, out);
        var comp = end - hEnd;
        p = end + ((4 - (comp & 3)) & 3) + checkSize;
        if (out.length === startLen && end === hEnd + 1) continue;
      }
      // skip the index and the stream footer
      var rec = vli(bytes, p + 1), q2 = p + 1 + rec.n;
      for (var r = 0; r < rec.v; r++) { q2 += vli(bytes, q2).n; q2 += vli(bytes, q2).n; }
      q2 += (4 - ((q2 - p) & 3)) & 3;
      p = q2 + 4 + 12;
    }
    return out.done();
  };

  root.XZ = X;
})(typeof self !== 'undefined' ? self : this);
