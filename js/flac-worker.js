/*!
 * BloodMedia: FLAC encoding (js/flac.js) away from the page, for voice recordings.
 *   { op: 'init', o }  { op: 'push', chs: [Float32Array …] } -> { op: 'frames', frames }
 *   { op: 'flush' } -> { op: 'done', frames, header, samples }
 * Licensed GPL-2.0-only.
 */
/* global importScripts, FLAC */
importScripts('flac.js');
var enc = null;
self.onmessage = function (e) {
  var d = e.data || {};
  try {
    if (d.op === 'init') enc = FLAC.encoder(d.o);
    else if (d.op === 'push') {
      var frames = enc.push(d.chs);
      if (frames.length) self.postMessage({ op: 'frames', frames: frames }, frames.map(function (f) { return f.buffer; }));
    } else if (d.op === 'flush') {
      var last = enc.flush(), head = enc.header();
      self.postMessage({ op: 'done', frames: last, header: head, samples: enc.samples }, last.map(function (f) { return f.buffer; }));
    }
  } catch (err) {
    self.postMessage({ op: 'error', message: String(err && err.message || err) });
  }
};
