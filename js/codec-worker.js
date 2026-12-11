/*!
 * BleedingGallery picture worker: JPEG XL (the decoder of libjxl, BSD-3-Clause) and JPEG XR
 * (jxrlib, BSD-2-Clause) compiled to WebAssembly, decoded away from the page. Each is loaded
 * the first time it is needed. Licensed GPL-2.0-only.
 *
 *   { id, op: 'decode-jxl' | 'decode-jxr', bytes } -> { id, ok, result: { width, height, data, alpha } }
 */
/* global importScripts, JXLDModule, JXRModule */
(function () {
  'use strict';
  var jxl = null, jxr = null;
  function put(M, bytes, malloc) {
    var p = malloc(bytes.length);
    if (!p) throw new Error('Out of memory');
    M.HEAPU8.set(bytes, p);
    return p;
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
    return { width: info[0], height: info[1], data: data, alpha: !!info[2] };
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
    var reply = function (r) { self.postMessage({ id: d.id, ok: true, result: r }, [r.data.buffer]); };
    var fail = function (err) { self.postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) }); };
    try {
      var bytes = new Uint8Array(d.bytes);
      if (d.op === 'decode-jxl') {
        if (!jxl) { importScripts('../lib/jxld.js'); jxl = JXLDModule(); }
        jxl.then(function (M) { reply(decodeJxl(M, bytes)); }).catch(fail);
      } else if (d.op === 'decode-jxr') {
        if (!jxr) { importScripts('../lib/jxr.js'); jxr = JXRModule(); }
        jxr.then(function (M) { reply(decodeJxr(M, bytes)); }).catch(fail);
      } else fail(new Error('Unknown request ' + d.op));
    } catch (err) { fail(err); }
  };
})();
