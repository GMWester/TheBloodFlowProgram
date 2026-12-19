/*!
 * A BloodZip packing worker (js/pool.js): zstd with or without BloodFlow's dictionary, one block
 * at a time. Licensed GPL-2.0-only.
 */
importScripts('../lib/zstd.js');
var ready = null;
onmessage = function (e) {
  var m = e.data;
  if (m.init) {
    ready = Promise.all([
      self.ZSTD.load(m.wasm),
      fetch(m.dict).then(function (r) { if (!r.ok) throw new Error('lib/bfza.dict could not be loaded'); return r.arrayBuffer(); })
    ]).then(function (r) { return { z: r[0], dict: r[0].dictionary(new Uint8Array(r[1])) }; });
    return;
  }
  ready.then(function (s) {
    var out = s.z.compress(new Uint8Array(m.raw), m.level, m.dict ? s.dict : undefined);
    postMessage({ id: m.id, data: out.buffer }, [out.buffer]);
  }).catch(function (err) { postMessage({ id: m.id, error: String(err && err.message || err) }); });
};
