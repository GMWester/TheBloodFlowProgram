/*!
 * BleedingGallery audio worker: decodes a sound file with FFmpeg (lib/ffaudio.js, LGPL-2.1+,
 * compiled to WebAssembly) for formats the web view cannot play (AC-3, E-AC-3, DTS, TrueHD, and
 * these inside MKA/MP4): stereo samples at the sound device's rate, a piece at a time. FFmpeg
 * reads the file synchronously as it needs it: in 512 KB pieces by HTTP ranges (BloodFlow's file
 * addresses answer them), or from a Blob with FileReaderSync. Licensed GPL-2.0-only.
 *
 *   { op: 'open', url | blob, size, rate, track } -> { duration, channels, codec, tracks, via }
 *   { op: 'read', from, seconds } -> { t, pcm (interleaved stereo Float32Array), end }
 */
/* global importScripts, FFAudioModule, FileReaderSync */
(function () {
  'use strict';
  var M = null, src = null, rate = 48000, pos = 0, ended = false;
  function readAt(ptr, n, at) {
    if (!src || at >= src.size) return 0;
    var b = src.read(at, Math.min(n, src.size - at));
    M.HEAPU8.set(b, ptr);
    return b.length;
  }
  function blobSource(b) {
    var r = new FileReaderSync();
    return { size: b.size, via: 'blob', read: function (at, n) { return new Uint8Array(r.readAsArrayBuffer(b.slice(at, at + n))); } };
  }
  /** Reads by HTTP ranges, 512 KB at a time, keeping the last 8 pieces. Throws without ranges. */
  function rangeSource(url, size) {
    var PIECE = 1 << 19, cache = [];
    var get = function (at, n) {
      var x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.responseType = 'arraybuffer';
      x.setRequestHeader('Range', 'bytes=' + at + '-' + (at + n - 1));
      x.send();
      if (x.status !== 206 || !x.response) throw new Error('no ranges (' + x.status + ')');
      var total = /\/(\d+)\s*$/.exec(x.getResponseHeader('Content-Range') || '');
      if (total) size = +total[1];
      return new Uint8Array(x.response);
    };
    cache.push({ at: 0, b: get(0, PIECE) });
    if (!size) throw new Error('unknown size');
    return {
      size: size,
      via: 'ranges',
      read: function (at, n) {
        var c = null;
        for (var i = 0; i < cache.length; i++) if (at >= cache[i].at && at < cache[i].at + cache[i].b.length) { c = cache[i]; break; }
        if (!c) {
          var start = at - at % PIECE;
          c = { at: start, b: get(start, Math.min(PIECE, size - start)) };
          cache.push(c);
          if (cache.length > 8) cache.shift();
        }
        var off = at - c.at;
        return c.b.subarray(off, off + Math.min(n, c.b.length - off));
      }
    };
  }
  function sourceFor(d) {
    if (d.blob) return Promise.resolve(blobSource(d.blob));
    try { return Promise.resolve(rangeSource(d.url, d.size || 0)); } catch (e) { /* no ranges here: the whole file */ }
    return fetch(d.url).then(function (r) { if (!r.ok && r.status !== 0) throw new Error('Cannot read the sound file (' + r.status + ')'); return r.blob(); }).then(blobSource);
  }
  function open(d) {
    return sourceFor(d).then(function (s) {
      src = s;
      rate = d.rate || 48000;
      if (!M) { importScripts('../lib/ffaudio.js'); M = FFAudioModule({ readAt: readAt }); }
      return M;
    }).then(function (mod) {
      M = mod;
      M._ffa_close();
      var r = M._ffa_open(src.size, rate, d.track || 0);
      if (r < 0) throw new Error(r === -5 ? 'This sound format cannot be decoded here' : r === -4 ? 'There is no sound in this file' : 'This sound file cannot be read (' + r + ')');
      var ip = M._ffa_malloc(64);
      M._ffa_info(ip);
      var info = Array.prototype.slice.call(M.HEAPF64.subarray(ip >> 3, (ip >> 3) + 5));
      M._ffa_free(ip);
      pos = 0; ended = false; carry = null;
      return { duration: info[0], channels: info[2], sampleRate: info[1], tracks: info[3], codec: M.UTF8ToString(M._ffa_codec()), via: src.via };
    });
  }
  /**
   * `seconds` of sound from `from`, exact to the sample. FFmpeg decodes whole frames, so what is
   * decoded past the piece is kept for the next one (no gaps between pieces).
   */
  var carry = null, carryT = 0;
  function read(d) {
    var from = Math.max(0, d.from), want = Math.max(1, Math.round(d.seconds * rate));
    if (Math.abs(from - pos) > 0.02 || (ended && !carry)) { M._ffa_seek(Math.max(0, from - 0.3)); carry = null; ended = false; }
    var out = new Float32Array(want * 2), have = 0, first = true;
    // copy frames that start at time t into the piece; returns how many of the n were used
    var place = function (src, t, n) {
      var skip = 0;
      if (first) {
        skip = Math.round((from - t) * rate); // seeking lands a little earlier: drop up to `from`
        if (skip >= n) return n;
        if (skip < 0) { have = Math.min(want, -skip); skip = 0; } // starts later: silence first
        first = false;
      }
      var take = Math.min(n - skip, want - have);
      out.set(src.subarray(skip * 2, (skip + take) * 2), have * 2);
      have += take;
      return skip + take;
    };
    if (carry) {
      var cn = carry.length / 2, cu = place(carry, carryT, cn);
      if (cu < cn) { carry = carry.subarray(cu * 2); carryT += cu / rate; } else carry = null;
    }
    var tp = M._ffa_malloc(8);
    try {
      while (have < want) {
        var n = M._ffa_decode(Math.min(48000, want - have), tp);
        if (n <= 0) { ended = true; break; }
        var t = M.HEAPF64[tp >> 3], at = M._ffa_buffer() >> 2, src = M.HEAPF32.subarray(at, at + n * 2);
        var used = place(src, t, n);
        if (used < n) { carry = src.slice(used * 2); carryT = t + used / rate; }
      }
    } finally { M._ffa_free(tp); }
    pos = from + have / rate;
    return { t: from, pcm: have === want ? out : out.slice(0, have * 2), end: ended && !carry };
  }
  self.onmessage = function (e) {
    var d = e.data || {};
    var reply = function (res) { var tr = res && res.pcm ? [res.pcm.buffer] : []; self.postMessage({ id: d.id, ok: true, result: res }, tr); };
    var fail = function (err) { self.postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) }); };
    try {
      if (d.op === 'open') open(d).then(reply, fail);
      else if (d.op === 'read') reply(read(d));
      else if (d.op === 'close') { if (M) M._ffa_close(); src = null; carry = null; reply({}); }
      else fail(new Error('Unknown request ' + d.op));
    } catch (err) { fail(err); }
  };
})();
