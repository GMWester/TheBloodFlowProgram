/*!
 * BloodReEncoder repair of sound file headers: WAV (also RF64/BW64) and AIFF recordings that were
 * interrupted before their sizes were written, and MP3 tags whose size hides the first frames.
 * The sound itself is not touched. Licensed GPL-2.0-only.
 *
 *   RepairSound.repair(bytes, { name }) -> { status: 'repaired' | 'fine' | 'failed', bytes, ext,
 *       fixed, lost, error }
 *   RepairSound.kind(bytes) -> 'wav' | 'aiff' | 'mp3' | null
 */
(function (root) {
  'use strict';
  var R = {};
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function le16(b, o) { return b[o] | (b[o + 1] << 8); }
  function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216; }
  function be16(b, o) { return (b[o] << 8) | b[o + 1]; }
  function be32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
  function setLe32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
  function setBe32(b, o, v) { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function setLe64(b, o, v) { var hi = Math.floor(v / 4294967296); setLe32(b, o, v - hi * 4294967296); setLe32(b, o + 4, hi); }

  R.kind = function (b) {
    if (b.length < 12) return null;
    var id = str(b, 0, 4), form = str(b, 8, 4);
    if ((id === 'RIFF' || id === 'RF64' || id === 'BW64') && form === 'WAVE') return 'wav';
    if (id === 'FORM' && (form === 'AIFF' || form === 'AIFC')) return 'aiff';
    if (id.slice(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && frameLen(b, 0) > 0)) return 'mp3';
    return null;
  };

  R.repair = function (bytes, opts) {
    var fixed = [], lost = [], kind = R.kind(bytes), out = null;
    try {
      if (kind === 'wav') out = wav(bytes, fixed, lost);
      else if (kind === 'aiff') out = aiff(bytes, fixed, lost);
      else if (kind === 'mp3') out = mp3(bytes, fixed, lost);
      else return { status: 'failed', error: 'Not a WAV, AIFF or MP3 file', fixed: fixed, lost: lost };
    } catch (e) { return { status: 'failed', error: String(e && e.message || e), fixed: fixed, lost: lost }; }
    if (out && out.error) return { status: 'failed', error: out.error, fixed: fixed, lost: lost, ext: kind };
    if (!out) return { status: 'fine', fixed: [], lost: [], ext: kind };
    return { status: 'repaired', bytes: out, ext: kind === 'aiff' ? (/\.aifc$/i.test(opts && opts.name || '') ? 'aifc' : 'aiff') : kind, fixed: fixed, lost: lost };
  };

  var WAV_IDS = /^(fmt |data|LIST|id3 |ID3 |smpl|cue |bext|junk|JUNK|acid|inst|iXML|_PMX|fact|PEAK|cart|ds64|plst|labl|note|ltxt|axml|umid|levl|chna|FLLR|minf|elm1|regn|ovwf|DISP|afsp)$/;
  /** Where the chunks that follow the sound start, when they run exactly to the end of the file. */
  function tailChunks(b, from, keepOdd) {
    var lo = Math.max(from, b.length - (4 << 20));
    for (var p = b.length - 8; p >= lo; p--) {
      if (!WAV_IDS.test(str(b, p, 4)) || str(b, p, 4) === 'data') continue;
      var q = p, ok = true;
      while (q < b.length) {
        if (q + 8 > b.length || !WAV_IDS.test(str(b, q, 4))) { ok = false; break; }
        var n = le32(b, q + 4);
        q += 8 + n + (n & 1 && !keepOdd ? 1 : 0);
      }
      if (ok && (q === b.length || q === b.length + 1)) return p;
    }
    return -1;
  }

  function wav(b, fixed, lost) {
    var out = b.slice(), p = 12, fmt = null, data = -1, ds64 = -1, rf = str(b, 0, 4) !== 'RIFF';
    while (p + 8 <= b.length) {
      var id = str(b, p, 4), n = le32(b, p + 4);
      if (id === 'ds64') ds64 = p;
      if (id === 'fmt ') fmt = { tag: le16(b, p + 8), ch: le16(b, p + 10), rate: le32(b, p + 12), align: le16(b, p + 20), bits: le16(b, p + 22) };
      if (id === 'data') { data = p; break; }
      if (!WAV_IDS.test(id) && !/^[\x20-\x7e]{4}$/.test(id)) return { error: 'The WAV file is damaged before its sound' };
      p += 8 + n + (n & 1);
    }
    if (!fmt) return { error: 'The WAV file has no format description: the kind of sound cannot be known' };
    if (data < 0) return { error: 'The WAV file holds no sound' };
    var start = data + 8, given = le32(b, data + 4), end;
    var align = fmt.align || Math.max(1, fmt.ch * Math.ceil(fmt.bits / 8));
    if (fmt.tag === 1 || fmt.tag === 3 || fmt.tag === 0xfffe) { var a2 = fmt.ch * Math.ceil(fmt.bits / 8); if (a2 && a2 !== align) { align = a2; out[data - 0] = out[data]; } }
    var bogus = rf ? given === 0xffffffff && ds64 >= 0 ? false : !given : (!given || given === 0xffffffff || start + given > b.length);
    if (rf && ds64 >= 0) bogus = false;
    if (bogus) {
      var tail = tailChunks(b, start);
      end = tail >= 0 ? tail : b.length;
      fixed.push('the size of the sound was not written (the recording was interrupted)');
    } else end = Math.min(b.length, start + given);
    var size = end - start, whole = size - size % align;
    if (whole < size && (bogus || start + given > b.length)) {
      lost.push('the last ' + (size - whole) + ' bytes were part of an unfinished sample and were left out');
    }
    if (bogus || whole !== given) {
      if (whole !== given && !bogus) fixed.push('the size of the sound was wrong');
      var after = end < b.length ? b.subarray(end) : new Uint8Array(0);
      out = new Uint8Array(start + whole + (whole & 1) + after.length);
      out.set(b.subarray(0, start + whole));
      out.set(after, start + whole + (whole & 1));
      if (!rf || whole <= 0xfffffffe) setLe32(out, data + 4, whole);
    }
    if (rf && ds64 >= 0) { setLe64(out, ds64 + 8, out.length - 8); setLe64(out, ds64 + 16, whole); }
    else if (le32(out, 4) !== out.length - 8) { setLe32(out, 4, out.length - 8); if (!bogus) fixed.push('the file size in the header was wrong'); }
    return fixed.length || lost.length ? out : null;
  }

  function aiff(b, fixed, lost) {
    var p = 12, comm = -1, ssnd = -1, aifc = str(b, 8, 4) === 'AIFC';
    while (p + 8 <= b.length) {
      var id = str(b, p, 4), n = be32(b, p + 4);
      if (id === 'COMM') comm = p;
      if (id === 'SSND') { ssnd = p; break; }
      p += 8 + n + (n & 1);
    }
    if (comm < 0) return { error: 'The AIFF file has no format description' };
    if (ssnd < 0) return { error: 'The AIFF file holds no sound' };
    var ch = be16(b, comm + 8), bits = be16(b, comm + 14), comp = aifc ? str(b, comm + 26, 4) : 'NONE';
    if (!/^(NONE|sowt|twos|raw |in24|in32|fl32|fl64|FL32|FL64)$/.test(comp)) return null;
    if (comp === 'fl32' || comp === 'FL32') bits = 32; else if (comp === 'fl64' || comp === 'FL64') bits = 64;
    var frame = ch * Math.ceil(bits / 8), given = be32(b, ssnd + 4), off = be32(b, ssnd + 8);
    var bogus = !given || ssnd + 8 + given > b.length;
    var end = bogus ? b.length : ssnd + 8 + given;
    var sound = end - (ssnd + 16 + off), frames = Math.floor(sound / frame), out = b.slice(0, ssnd + 16 + off + frames * frame + (end < b.length ? 0 : 0));
    if (end < b.length) out = concat2(out, b.subarray(end));
    if (bogus) fixed.push('the size of the sound was not written (the recording was interrupted)');
    var ssize = 8 + off + frames * frame;
    if (be32(out, ssnd + 4) !== ssize) { setBe32(out, ssnd + 4, ssize); if (!bogus) fixed.push('the size of the sound was wrong'); }
    if (be32(out, comm + 10) !== frames) { setBe32(out, comm + 10, frames); fixed.push('the number of sound frames in the header was wrong'); }
    if (be32(out, 4) !== out.length - 8) { setBe32(out, 4, out.length - 8); if (!fixed.length) fixed.push('the file size in the header was wrong'); }
    return fixed.length ? out : null;
  }
  function concat2(a, c) { var o = new Uint8Array(a.length + c.length); o.set(a); o.set(c, a.length); return o; }

  // ---------------------------------------------------------------- MP3
  var BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
  var BR1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], BR2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
  var SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  /** The length of the MPEG audio frame at o, or 0 when no frame starts there. */
  function frameLen(b, o) {
    if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return 0;
    var ver = (b[o + 1] >> 3) & 3, layer = (b[o + 1] >> 1) & 3, bri = b[o + 2] >> 4, sri = (b[o + 2] >> 2) & 3, pad = (b[o + 2] >> 1) & 1;
    if (ver === 1 || !layer || bri === 0 || bri === 15 || sri === 3) return 0;
    var sr = SR[ver][sri], v1 = ver === 3;
    if (layer === 3) return Math.floor((12 * (v1 ? BR1[bri] : BR[2][bri] * 1) * 1000 / sr + pad) * 4); // layer I
    var kbps = v1 ? (layer === 2 ? BR2[bri] : BR[1][bri]) : BR[2][bri];
    var coef = layer === 1 && !v1 ? 72 : 144;
    return Math.floor(coef * kbps * 1000 / sr) + pad;
  }
  /** The first place where three MPEG audio frames follow each other. */
  function firstFrames(b, from) {
    for (var p = from; p + 4 < b.length; p++) {
      if (b[p] !== 0xff) continue;
      var a = frameLen(b, p);
      if (!a) continue;
      var c = frameLen(b, p + a);
      if (!c) continue;
      if (frameLen(b, p + a + c) || p + a + c >= b.length) return p;
    }
    return -1;
  }
  function mp3(b, fixed, lost) {
    if (str(b, 0, 3) !== 'ID3') return null;
    var syncsafe = b[6] < 128 && b[7] < 128 && b[8] < 128 && b[9] < 128;
    var size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9], end = 10 + size + ((b[5] & 0x10) ? 10 : 0);
    var after = end < b.length ? b[end] : -1;
    var okEnd = syncsafe && end <= b.length && (after === 0xff && frameLen(b, end) > 0 || str(b, end, 3) === 'ID3' || after === 0 && firstFrames(b, end) === end + nz(b, end));
    if (okEnd) return null;
    var first = firstFrames(b, 10);
    if (first < 0) return { error: 'No sound frames were found after the MP3\'s tag' };
    var out = b.slice(), real = first - 10;
    if (real < 268435456) {
      out[6] = (real >> 21) & 127; out[7] = (real >> 14) & 127; out[8] = (real >> 7) & 127; out[9] = real & 127;
      out[5] &= ~0x10; // no footer
      fixed.push('the size of the MP3\'s tag (ID3) was wrong and hid the start of the sound');
    } else { out = b.slice(first); fixed.push('a broken tag (ID3) was removed'); }
    return out;
  }
  /** Zero padding after a tag. */
  function nz(b, o) { var k = 0; while (o + k < b.length && b[o + k] === 0) k++; return k; }

  root.RepairSound = R;
})(typeof self !== 'undefined' ? self : this);
