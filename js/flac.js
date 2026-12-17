/*!
 * BloodMedia FLAC encoder: lossless sound for voice recordings (kept in .bmmf files). Linear
 * prediction (orders 1-12, from the autocorrelation of a Tukey-windowed block, quantised
 * coefficients) and fixed predictors (orders 0-4), each tried and the smallest kept; mid/side and
 * left/right/side stereo; partitioned Rice residuals (5-bit parameters) with the partition order and
 * parameters chosen per block; constant and verbatim blocks where they are smaller.
 * Licensed GPL-2.0-only.
 *
 *   var f = FLAC.encoder({ rate: 48000, channels: 2, bits: 24, block: 4096 })
 *   f.push([Float32Array per channel]) -> [frame bytes …]   whole blocks as they fill
 *   f.flush() -> [frame bytes]                               the rest
 *   f.header() -> "fLaC" + STREAMINFO (Matroska's CodecPrivate; a .flac file starts with it)
 *   f.samples, f.blockSamples (samples in each frame, in order)
 */
(function (root) {
  'use strict';
  var F = {};

  // ------------------------------------------------------------------ bits
  function Bits(cap) { this.b = new Uint8Array(cap || 65536); this.n = 0; this.acc = 0; this.k = 0; }
  Bits.prototype.room = function (bytes) {
    if (this.n + bytes <= this.b.length) return;
    var nb = new Uint8Array(Math.max(this.b.length * 2, this.n + bytes + 4096)); nb.set(this.b.subarray(0, this.n)); this.b = nb;
  };
  /** The low `bits` bits of v (0 <= v < 2^bits, bits <= 32). */
  Bits.prototype.put = function (v, bits) {
    if (bits > 24) { this.put(Math.floor(v / 65536), bits - 16); this.put(v % 65536, 16); return; }
    if (bits <= 0) return;
    this.room(4);
    this.acc = (this.acc << bits) | v; this.k += bits;
    while (this.k >= 8) { this.k -= 8; this.b[this.n++] = (this.acc >>> this.k) & 255; }
    this.acc &= (1 << this.k) - 1;
  };
  /** q zeros, then a one. */
  Bits.prototype.unary = function (q) { while (q >= 24) { this.put(0, 24); q -= 24; } this.put(1, q + 1); };
  Bits.prototype.align = function () { if (this.k) this.put(0, 8 - this.k); };
  Bits.prototype.bytes = function () { return this.b.slice(0, this.n); };
  function signed(v, bits) { return v < 0 ? v + Math.pow(2, bits) : v; }

  // ------------------------------------------------------------------ checksums
  var CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
  (function () {
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255;
      CRC8[i] = c;
      var d = i << 8;
      for (var j = 0; j < 8; j++) d = (d & 0x8000) ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff;
      CRC16[i] = d;
    }
  })();
  function crc8(b, from, to) { var c = 0; for (var i = from; i < to; i++) c = CRC8[c ^ b[i]]; return c; }
  function crc16(b, from, to) { var c = 0; for (var i = from; i < to; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]]; return c; }

  // ------------------------------------------------------------------ residuals
  /** Fixed predictor residual of order k, zig-zagged (as Rice codes them). Float64 for 25-bit sides. */
  function residual(x, n, k) {
    var z = new Float64Array(n - k), i, e;
    for (i = k; i < n; i++) {
      e = k === 0 ? x[i] : k === 1 ? x[i] - x[i - 1] : k === 2 ? x[i] - 2 * x[i - 1] + x[i - 2] : k === 3 ? x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3] : x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
      z[i - k] = e >= 0 ? 2 * e : -2 * e - 1;
    }
    return z;
  }
  var MAXPO = 8;
  /** Rice parameter for `cnt` values summing to `sum`, and the estimated bits. */
  function rice(sum, cnt) {
    if (cnt <= 0) return { k: 0, bits: 0 };
    var k = sum > cnt ? Math.min(30, Math.max(0, Math.floor(Math.log2(sum / cnt)))) : 0, best = null;
    for (var t = Math.max(0, k - 1); t <= Math.min(30, k + 1); t++) {
      var bits = cnt * (t + 1) + Math.floor(sum / Math.pow(2, t));
      if (!best || bits < best.bits) best = { k: t, bits: bits };
    }
    return best;
  }
  /** The partitioning with the fewest bits: { order, params, bits }. */
  function planRice(z, n, order) {
    // sums of the finest partitions, the coarser ones from them
    var po = MAXPO;
    while (po > 0 && (n % (1 << po) || (n >> po) <= order)) po--;
    var parts = 1 << po, len = n >> po, sums = new Float64Array(parts), counts = new Int32Array(parts), at = 0;
    for (var p = 0; p < parts; p++) {
      var cnt = p === 0 ? len - order : len, s = 0;
      for (var i = 0; i < cnt; i++) s += z[at + i];
      sums[p] = s; counts[p] = cnt; at += cnt;
    }
    var best = null;
    for (var o = po; o >= 0; o--) {
      var params = [], bits = 4;
      for (var q = 0; q < sums.length; q++) { var r = rice(sums[q], counts[q]); params.push(r.k); bits += 5 + r.bits; }
      if (!best || bits < best.bits) best = { order: o, params: params, bits: bits };
      if (o) {
        var ns = new Float64Array(sums.length / 2), nc = new Int32Array(sums.length / 2);
        for (var m = 0; m < ns.length; m++) { ns[m] = sums[2 * m] + sums[2 * m + 1]; nc[m] = counts[2 * m] + counts[2 * m + 1]; }
        sums = ns; counts = nc;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ linear prediction
  var MAX_LPC = 12, PRECISION = 15;
  /** Linear prediction coefficients of every order up to max (Levinson-Durbin on a windowed block). */
  function lpcSets(x, n, max) {
    var w = new Float64Array(n), edge = Math.floor(n * 0.25);
    for (var i = 0; i < n; i++) {
      // Tukey window (0.5): flat in the middle, cosine edges
      var t = i < edge ? 0.5 * (1 - Math.cos(Math.PI * i / edge)) : i >= n - edge ? 0.5 * (1 - Math.cos(Math.PI * (n - 1 - i) / edge)) : 1;
      w[i] = x[i] * t;
    }
    var R = new Float64Array(max + 1);
    for (var lag = 0; lag <= max; lag++) { var acc = 0; for (var j = lag; j < n; j++) acc += w[j] * w[j - lag]; R[lag] = acc; }
    if (!(R[0] > 0)) return [];
    var sets = [], a = new Float64Array(max + 1), err = R[0];
    for (var m = 1; m <= max; m++) {
      var k = R[m];
      for (var q = 1; q < m; q++) k -= a[q] * R[m - q];
      k /= err;
      if (!isFinite(k)) break;
      var prev = a.slice();
      a[m] = k;
      for (var r = 1; r < m; r++) a[r] = prev[r] - k * prev[m - r];
      err *= (1 - k * k);
      sets.push(Array.prototype.slice.call(a, 1, m + 1));
      if (!(err > 0)) break;
    }
    return sets;
  }
  /** Coefficients quantised to `prec` bits with a shift: { q, shift }. */
  function quantise(c, prec) {
    var max = 0;
    c.forEach(function (v) { max = Math.max(max, Math.abs(v)); });
    if (!(max > 0)) return null;
    var lim = Math.pow(2, prec - 1) - 1, shift = prec - 1 - (Math.floor(Math.log2(max)) + 1);
    shift = Math.max(0, Math.min(15, shift));
    var q = [], e = 0;
    for (var i = 0; i < c.length; i++) {
      e += c[i] * Math.pow(2, shift);
      var v = Math.round(e);
      v = Math.max(-lim - 1, Math.min(lim, v));
      q.push(v); e -= v;
    }
    return { q: q, shift: shift };
  }
  /** The residual of a quantised predictor, zig-zagged; null when a value does not fit 32 bits. */
  function lpcResidual(x, n, q, shift) {
    var order = q.length, z = new Float64Array(n - order), div = Math.pow(2, shift);
    for (var i = order; i < n; i++) {
      var sum = 0;
      for (var j = 0; j < order; j++) sum += q[j] * x[i - 1 - j];
      var e = x[i] - Math.floor(sum / div);
      if (e > 2147483647 || e < -2147483648) return null;
      z[i - order] = e >= 0 ? 2 * e : -2 * e - 1;
    }
    return z;
  }

  // ------------------------------------------------------------------ subframes
  /** The smallest subframe for samples x (bps bits each): { type, order, z, rice, bits, q, shift }. */
  function planSubframe(x, n, bps) {
    var same = true;
    for (var i = 1; i < n; i++) if (x[i] !== x[0]) { same = false; break; }
    if (same) return { type: 'constant', bits: 8 + bps };
    var best = { type: 'verbatim', bits: 8 + bps * n };
    for (var k = 0; k <= 4 && k < n; k++) {
      var z = residual(x, n, k), r = planRice(z, n, k);
      var bits = 8 + bps * k + 2 + r.bits;
      if (bits < best.bits) best = { type: 'fixed', order: k, z: z, rice: r, bits: bits };
    }
    if (n > 32) {
      var xf = new Float64Array(n);
      for (var t = 0; t < n; t++) xf[t] = x[t];
      lpcSets(xf, n, Math.min(MAX_LPC, n - 1)).forEach(function (c) {
        var qq = quantise(c, PRECISION);
        if (!qq) return;
        var z2 = lpcResidual(x, n, qq.q, qq.shift);
        if (!z2) return;
        var order = qq.q.length, r2 = planRice(z2, n, order);
        var bits2 = 8 + bps * order + 4 + 5 + PRECISION * order + 2 + r2.bits;
        if (bits2 < best.bits) best = { type: 'lpc', order: order, z: z2, rice: r2, bits: bits2, q: qq.q, shift: qq.shift };
      });
    }
    return best;
  }
  function writeSubframe(w, x, n, bps, plan) {
    if (plan.type === 'constant') { w.put(0, 8); w.put(signed(x[0], bps), bps); return; }
    if (plan.type === 'verbatim') { w.put(2, 8); for (var i = 0; i < n; i++) w.put(signed(x[i], bps), bps); return; }
    if (plan.type === 'lpc') {
      w.put(0x40 | ((plan.order - 1) << 1), 8); // 1xxxxx0: linear prediction of order xxxxx + 1
      for (var j0 = 0; j0 < plan.order; j0++) w.put(signed(x[j0], bps), bps);
      w.put(PRECISION - 1, 4);
      w.put(plan.shift, 5);
      plan.q.forEach(function (v) { w.put(signed(v, PRECISION), PRECISION); });
    } else {
      w.put(0x10 | (plan.order << 1), 8); // 001xxx0: fixed predictor of order xxx, no wasted bits
      for (var j = 0; j < plan.order; j++) w.put(signed(x[j], bps), bps);
    }
    var r = plan.rice, z = plan.z, parts = 1 << r.order, len = n >> r.order, from = 0;
    w.put(1, 2); // RICE2: 5-bit parameters
    w.put(r.order, 4);
    for (var p = 0; p < parts; p++) {
      var cnt = p === 0 ? len - plan.order : len, k = r.params[p], pow = Math.pow(2, k);
      w.put(k, 5);
      for (var q = from; q < from + cnt; q++) {
        var v = z[q], hi = Math.floor(v / pow);
        w.unary(hi);
        if (k) w.put(v - hi * pow, k);
      }
      from += cnt;
    }
  }

  // ------------------------------------------------------------------ frames
  var RATE_CODE = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };
  var BPS_CODE = { 8: 1, 12: 2, 16: 4, 20: 5, 24: 6 };
  /** A frame number in FLAC's UTF-8-like form. */
  function frameNumber(w, v) {
    if (v < 0x80) { w.put(v, 8); return; }
    var n = v < 0x800 ? 2 : v < 0x10000 ? 3 : v < 0x200000 ? 4 : v < 0x4000000 ? 5 : 6, rest = [];
    for (var i = 1; i < n; i++) { rest.unshift(0x80 | (v & 0x3f)); v = Math.floor(v / 64); }
    w.put(((0xff00 >> n) & 0xff) | v, 8);
    rest.forEach(function (b) { w.put(b, 8); });
  }
  F.encoder = function (o) {
    var rate = o.rate || 48000, nch = o.channels || 2, bps = o.bits || 24, block = o.block || 4096, frameNo = 0;
    var buf = [], fill = 0, scale = Math.pow(2, bps - 1), minFrame = 0, maxFrame = 0;
    for (var c = 0; c < nch; c++) buf.push(new Int32Array(block));
    var enc = { samples: 0, blockSamples: [], rate: rate, channels: nch, bits: bps, block: block };
    function toInt(v) { var s = Math.round(v * scale); return s >= scale ? scale - 1 : s < -scale ? -scale : s; }
    function frame(n) {
      var chans = buf.map(function (b) { return b.subarray(0, n); }), mode = nch === 2 ? 1 : nch - 1;
      var plans = chans.map(function (x) { return planSubframe(x, n, bps); }), best = plans[0].bits + (plans[1] ? plans[1].bits : 0), sideAt = -1;
      if (nch === 2) {
        // left/side, side/right, mid/side: whichever is smallest
        var L = chans[0], R = chans[1], side = new Int32Array(n), mid = new Int32Array(n);
        for (var i = 0; i < n; i++) { side[i] = L[i] - R[i]; mid[i] = (L[i] + R[i]) >> 1; }
        var ps = planSubframe(side, n, bps + 1), pm = planSubframe(mid, n, bps), indep = plans;
        [[8, [indep[0], ps], [L, side], 1], [9, [ps, indep[1]], [side, R], 0], [10, [pm, ps], [mid, side], 1]].forEach(function (cd) {
          var b = cd[1][0].bits + cd[1][1].bits;
          if (b < best) { best = b; mode = cd[0]; plans = cd[1]; chans = cd[2]; sideAt = cd[3]; }
        });
      } else if (nch > 2) mode = nch - 1;
      var w = new Bits(Math.ceil(best / 8) + 64);
      w.put(0xfff8, 16); // sync, fixed block size
      var bcode = n === 4096 ? 12 : n === 1152 ? 3 : n <= 256 ? 6 : 7;
      w.put(bcode, 4);
      w.put(RATE_CODE[rate] || 0, 4);
      w.put(mode, 4);
      w.put(BPS_CODE[bps] || 0, 3);
      w.put(0, 1);
      frameNumber(w, frameNo++);
      if (bcode === 6) w.put(n - 1, 8); else if (bcode === 7) w.put(n - 1, 16);
      w.put(crc8(w.b, 0, w.n), 8);
      chans.forEach(function (x, k) { writeSubframe(w, x, n, bps + (k === sideAt ? 1 : 0), plans[k]); });
      w.align();
      w.put(crc16(w.b, 0, w.n), 16);
      var out = w.bytes();
      minFrame = minFrame ? Math.min(minFrame, out.length) : out.length;
      maxFrame = Math.max(maxFrame, out.length);
      enc.samples += n;
      enc.blockSamples.push(n);
      return out;
    }
    enc.push = function (channels) {
      var out = [], n = channels[0].length, at = 0;
      while (at < n) {
        var take = Math.min(block - fill, n - at);
        for (var c2 = 0; c2 < nch; c2++) { var src = channels[Math.min(c2, channels.length - 1)], dst = buf[c2]; for (var i = 0; i < take; i++) dst[fill + i] = toInt(src[at + i]); }
        fill += take; at += take;
        if (fill === block) { out.push(frame(block)); fill = 0; }
      }
      return out;
    };
    enc.flush = function () { if (!fill) return []; var f = frame(fill); fill = 0; return [f]; };
    enc.streamInfo = function () {
      var w = new Bits(64);
      w.put(block, 16); w.put(block, 16);
      w.put(minFrame, 24); w.put(maxFrame, 24);
      w.put(rate, 20); w.put(nch - 1, 3); w.put(bps - 1, 5);
      w.put(Math.floor(enc.samples / 4294967296), 4); w.put(enc.samples % 4294967296, 32);
      for (var i = 0; i < 16; i++) w.put(0, 8); // no MD5
      return w.bytes();
    };
    enc.header = function () {
      var si = enc.streamInfo(), out = new Uint8Array(8 + si.length);
      out.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, si.length], 0);
      out.set(si, 8);
      return out;
    };
    return enc;
  };
  root.FLAC = F;
})(typeof self !== 'undefined' ? self : this);
