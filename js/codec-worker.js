/*!
 * BloodImageryConvert codec worker: JPEG XL (libjxl) and JPEG XR (jxrlib) compiled to WebAssembly,
 * plus exact PNG, run away from the page so it keeps answering while big pictures are
 * encoded. Licensed GPL-2.0-only.
 *
 * Messages: { id, op, ... } -> { id, ok, result } | { id, ok: false, error }
 *   encode-jxl { img: {width, height, data}, alpha, lossless, distance, effort } -> Uint8Array
 *   decode-jxl { bytes } -> { width, height, data, alpha, frames }
 *   encode-jxr { img, alpha, lossless, quality } -> Uint8Array
 *   decode-jxr { bytes } -> { width, height, data, alpha }
 *   encode-png { img, alpha } -> Uint8Array
 */
/* global importScripts, JXLModule, JXRModule */
(function () {
  'use strict';
  var jxl = null, jxr = null, png = false;
  function loadJxl() {
    if (!jxl) { importScripts('../lib/jxl.js'); jxl = JXLModule(); }
    return jxl;
  }
  function loadJxr() {
    if (!jxr) { importScripts('../lib/jxr.js'); jxr = JXRModule(); }
    return jxr;
  }
  function loadPng() {
    if (!png) { importScripts('../lib/fflate.js', '../lib/bfdoc.js'); png = true; }
  }
  /** Copy bytes into the module's memory: { ptr, free() }. */
  function put(M, bytes, malloc) {
    var p = malloc(bytes.length);
    if (!p) throw new Error('Out of memory');
    M.HEAPU8.set(bytes, p);
    return p;
  }
  /** RGBA without alpha where every pixel is opaque (smaller files, and JPEG XR's RGB path). */
  function opaque(data) {
    for (var i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
    return true;
  }

  function encodeJxl(M, d) {
    var img = d.img, px = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length);
    var alpha = d.alpha === false || opaque(px) ? 0 : 1;
    var p = put(M, px, M._jxl_malloc), lp = M._jxl_malloc(8);
    var out = M._jxl_encode(p, img.width, img.height, alpha, d.lossless ? 1 : 0, d.distance || 1, d.effort || 7, lp);
    M._jxl_free(p);
    var len = M.HEAP32[lp >> 2];
    M._jxl_free(lp);
    if (!out) throw new Error(M.UTF8ToString(M._jxl_last_error()) || 'JPEG XL encoding failed');
    var bytes = M.HEAPU8.slice(out, out + len);
    M._jxl_free(out);
    return bytes;
  }
  function decodeJxl(M, bytes) {
    var p = put(M, bytes, M._jxl_malloc), ip = M._jxl_malloc(32);
    var out = M._jxl_decode(p, bytes.length, ip);
    M._jxl_free(p);
    var info = Array.prototype.slice.call(M.HEAP32.subarray(ip >> 2, (ip >> 2) + 5));
    M._jxl_free(ip);
    if (!out) throw new Error(M.UTF8ToString(M._jxl_last_error()) || 'This JPEG XL file cannot be read');
    var data = new Uint8ClampedArray(M.HEAPU8.slice(out, out + info[0] * info[1] * 4).buffer);
    M._jxl_free(out);
    return { width: info[0], height: info[1], data: data, alpha: !!info[2], frames: info[4] };
  }
  function encodeJxr(M, d) {
    var img = d.img, px = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.length);
    var alpha = d.alpha === false || opaque(px) ? 0 : 1;
    var p = put(M, px, M._jxr_malloc), lp = M._jxr_malloc(4);
    var out = M._jxr_encode(p, img.width, img.height, alpha, d.lossless ? 1 : Math.max(0.01, Math.min(0.99, d.quality || 0.8)), lp);
    var len = M.HEAP32[lp >> 2];
    M._jxr_free(p); M._jxr_free(lp);
    if (!out) throw new Error('JPEG XR encoding failed (' + M._jxr_last_error() + ')');
    var bytes = M.HEAPU8.slice(out, out + len);
    M._jxr_free(out);
    return bytes;
  }
  function decodeJxr(M, bytes) {
    var p = put(M, bytes, M._jxr_malloc), ip = M._jxr_malloc(16);
    var out = M._jxr_decode(p, bytes.length, ip);
    var info = Array.prototype.slice.call(M.HEAP32.subarray(ip >> 2, (ip >> 2) + 4));
    M._jxr_free(p); M._jxr_free(ip);
    if (!out) throw new Error('This JPEG XR file cannot be read (' + M._jxr_last_error() + ')');
    var data = new Uint8ClampedArray(M.HEAPU8.slice(out, out + info[0] * info[1] * 4).buffer);
    M._jxr_free(out);
    return { width: info[0], height: info[1], data: data, alpha: !!info[2] };
  }

  self.onmessage = function (e) {
    var d = e.data || {};
    var reply = function (result) {
      var transfer = [];
      if (result && result.buffer instanceof ArrayBuffer) transfer.push(result.buffer);
      else if (result && result.data && result.data.buffer instanceof ArrayBuffer) transfer.push(result.data.buffer);
      self.postMessage({ id: d.id, ok: true, result: result }, transfer);
    };
    var fail = function (err) { self.postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) }); };
    try {
      if (d.op === 'encode-jxl') loadJxl().then(function (M) { reply(encodeJxl(M, d)); }).catch(fail);
      else if (d.op === 'decode-jxl') loadJxl().then(function (M) { reply(decodeJxl(M, d.bytes)); }).catch(fail);
      else if (d.op === 'encode-jxr') loadJxr().then(function (M) { reply(encodeJxr(M, d)); }).catch(fail);
      else if (d.op === 'decode-jxr') loadJxr().then(function (M) { reply(decodeJxr(M, d.bytes)); }).catch(fail);
      else if (d.op === 'encode-png') {
        loadPng();
        var img = d.img;
        if (d.alpha === false) { var c = new Uint8ClampedArray(img.data); for (var i = 3; i < c.length; i += 4) c[i] = 255; img = { width: img.width, height: img.height, data: c }; }
        reply(self.BFDoc.encodePng(img, { lossless: true }));
      } else fail(new Error('Unknown request ' + d.op));
    } catch (err) { fail(err); }
  };
})();
