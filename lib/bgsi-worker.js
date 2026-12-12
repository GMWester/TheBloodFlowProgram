/*!
 * bgsi worker: opens and saves BloodGraphics documents away from the page, so that big
 * converted pictures (millions of shapes) never stop the page from answering while they are
 * unpacked or packed. Used through BGSI.loadAsync and BGSI.saveAsync. Licensed GPL-2.0-only.
 */
/* global importScripts */
importScripts('fflate.js', 'lzma.js', 'geom.js', 'bfdoc.js', 'smooth.js', 'bgsi.js');
(function () {
  'use strict';
  var B = self.BGSI, BF = self.BFDoc;

  /** The buffers of every typed array in a value (sent without copying). */
  function buffers(v, out, seen) {
    if (!v || typeof v !== 'object') return out;
    if (ArrayBuffer.isView(v)) { if (out.indexOf(v.buffer) < 0) out.push(v.buffer); return out; }
    if (seen.indexOf(v) >= 0) return out;
    seen.push(v);
    if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) buffers(v[i], out, seen); return out; }
    for (var k in v) buffers(v[k], out, seen);
    return out;
  }
  /** Byte arrays can carry a mime type, which posting would drop: wrapped here, unwrapped on the page. */
  function wrapMime(v, seen) {
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || seen.indexOf(v) >= 0) return v;
    seen.push(v);
    var keys = Array.isArray(v) ? v.map(function (_, i) { return i; }) : Object.keys(v);
    keys.forEach(function (k) {
      var x = v[k];
      if (x instanceof Uint8Array && x.mime) v[k] = { __bfMime: x.mime, bytes: x };
      else wrapMime(x, seen);
    });
    return v;
  }

  // (lzma.js answers messages of its own in a worker: this handler replaces it)
  self.onmessage = function (e) {
    var d = e.data || {};
    try {
      if (d.op === 'open') {
        var o = B.load(d.bytes);
        // smooth pictures: their grids are made here too (the slow part of opening them)
        var grids = [];
        if (o.doc && o.doc.layers) B.forEachItem(o.doc, function (it) {
          if (it.type !== 'smooth' || !it.sm) return;
          var g = self.BSmooth.decode(it.sm), far = new Uint32Array(g.far.size * 2), fi = 0;
          g.far.forEach(function (v, k) { far[fi++] = k; far[fi++] = v; });
          grids.push({ ring: g.ring, split: g.split, far: far });
        });
        var res = { format: o.format, doc: wrapMime(o.doc, []), header: o.header, version: o.version, upgraded: o.upgraded, newer: o.newer,
          notes: o.notes, container: o.container, repaired: o.repaired, bytes: o.bytes || null, grids: grids.length ? grids : null };
        self.postMessage({ id: d.id, ok: true, result: res }, buffers(res, [], []));
      } else if (d.op === 'encode') {
        var bytes = BF.encode('bgsi', d.doc, d.opts || {});
        self.postMessage({ id: d.id, ok: true, result: bytes }, [bytes.buffer]);
      } else if (d.op === 'thumb') {
        if (typeof OffscreenCanvas === 'undefined') { self.postMessage({ id: d.id, ok: false, fallback: true, error: 'no canvas in workers here' }); return; }
        var t = B.load(d.bytes).doc, W = t.canvas.width, H = t.canvas.height, k = Math.min(1, (d.size || 256) / Math.max(W, H));
        var w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)), c = new OffscreenCanvas(w, h), x = c.getContext('2d');
        if (!x) { self.postMessage({ id: d.id, ok: false, fallback: true, error: 'no 2D canvas in workers here' }); return; }
        x.scale(k, k);
        x.beginPath(); x.rect(0, 0, W, H); x.clip();
        B.render(x, t, { scale: k });
        var img = x.getImageData(0, 0, w, h);
        self.postMessage({ id: d.id, ok: true, result: { width: w, height: h, data: img.data } }, [img.data.buffer]);
      } else if (d.op === 'ping') {
        self.postMessage({ id: d.id, ok: true, result: 'pong' });
      } else {
        self.postMessage({ id: d.id, ok: false, error: 'Unknown request ' + d.op });
      }
    } catch (err) {
      self.postMessage({ id: d.id, ok: false, error: String((err && err.message) || err) });
    }
  };
})();
