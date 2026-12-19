/*!
 * BloodZip's workers: blocks are packed by zstd in several workers at once (js/pack-worker.js).
 * Licensed GPL-2.0-only.
 *
 *   Pool.size({ cores, mobile, setting }) -> how many workers fit
 *   Pool.create({ size, worker, wasm, dict }) -> { pack(raw, level, dict) -> Promise<Uint8Array>, close() }
 *     worker: the worker script's address; wasm, dict: lib/zstd.wasm's and lib/bfza.dict's
 *     pack does not detach raw (a copy goes to the worker)
 */
(function (root) {
  'use strict';
  var P = {};
  // memory one worker needs, in MiB: zstd's own (measured with lib/zstd.wasm) and three blocks in
  // flight (the block, its copy in the worker, the packed result)
  var COST = { fast: 16 + 3 * 4, balanced: 27 + 3 * 8, smallest: 146 + 3 * 32 };

  P.size = function (o) {
    var budget = o.mobile ? 512 : 1536, cost = COST[o.setting] || COST.balanced;
    return Math.max(1, Math.min(8, o.cores || 1, Math.floor(budget / cost)));
  };

  P.create = function (o) {
    var workers = [], idle = [], queue = [], jobs = {}, seq = 0, broken = null;
    for (var i = 0; i < o.size; i++) {
      var w = new Worker(o.worker);
      w.postMessage({ init: true, wasm: o.wasm, dict: o.dict });
      w.onmessage = done(w);
      w.onerror = function (e) { broken = new Error('A packing worker stopped: ' + (e.message || 'unknown error')); fail(); };
      workers.push(w);
      idle.push(w);
    }
    function done(w) {
      return function (e) {
        var m = e.data, j = jobs[m.id];
        delete jobs[m.id];
        idle.push(w);
        next();
        if (!j) return;
        if (m.error) j.reject(new Error(m.error)); else j.resolve(new Uint8Array(m.data));
      };
    }
    function next() {
      while (idle.length && queue.length) {
        var w = idle.shift(), j = queue.shift();
        jobs[j.id] = j;
        w.postMessage({ id: j.id, raw: j.raw.buffer, level: j.level, dict: j.dict }, [j.raw.buffer]);
      }
    }
    function fail() {
      Object.keys(jobs).forEach(function (k) { jobs[k].reject(broken); delete jobs[k]; });
      queue.splice(0).forEach(function (j) { j.reject(broken); });
    }
    return {
      pack: function (raw, level, dict) {
        if (broken) return Promise.reject(broken);
        return new Promise(function (resolve, reject) {
          queue.push({ id: ++seq, raw: raw.slice(), level: level, dict: !!dict, resolve: resolve, reject: reject });
          next();
        });
      },
      close: function () { workers.forEach(function (w) { w.terminate(); }); workers = []; idle = []; }
    };
  };

  root.Pool = P;
})(typeof self !== 'undefined' ? self : this);
