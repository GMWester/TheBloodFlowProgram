/*!
 * BloodReEncoder repair: text files lose the zero bytes a crash left in them (at the end of a
 * file that was being saved, or in the middle of a log). Text never holds zero bytes, except
 * UTF-16, whose characters keep theirs: there only whole zero characters go. Everything else is
 * kept exactly. Licensed GPL-2.0-only.
 *
 *   RepairText.look(file, kind)          -> Promise<{ problems, note }>
 *   RepairText.repair(file, kind, opts)  -> Promise<{ status, parts, fixed, lost, notes, check, error }>
 */
(function (root) {
  'use strict';
  var T = {}, PIECE = 4 << 20, LOOK_ALL = 64 << 20;

  /** Runs of zeros: [[from, to]], read in pieces (whole zero characters in UTF-16). */
  function zeroRuns(file, kind, from, progress) {
    var unit = kind && /^utf-16/.test(kind.encoding || '') ? 2 : 1, runs = [], start = -1, p = from || 0;
    function more() {
      if (p >= file.size) { if (start >= 0) runs.push([start, file.size]); return Promise.resolve(runs); }
      var to = Math.min(file.size, p + PIECE);
      return file.read(p, to).then(function (b) {
        for (var i = 0; i + unit <= b.length; i += unit) {
          var z = unit === 1 ? !b[i] : !b[i] && !b[i + 1];
          if (z) { if (start < 0) start = p + i; } else if (start >= 0) { runs.push([start, p + i]); start = -1; }
        }
        p = to;
        if (progress) progress(p / file.size);
        return more();
      });
    }
    return more();
  }
  function split(runs, size) {
    var end = 0, middle = 0;
    runs.forEach(function (r) { if (r[1] === size) end += r[1] - r[0]; else middle += r[1] - r[0]; });
    return { end: end, middle: middle };
  }
  function kindCheck(file, kind) { return root.RepairKinds ? root.RepairKinds.check(file, kind) : Promise.resolve([]); }

  T.look = function (file, kind) {
    // a big file: only its end is looked at here (Repair reads all of it)
    var from = file.size > LOOK_ALL ? file.size - (1 << 20) : 0;
    return zeroRuns(file, kind, from - (from % 2)).then(function (runs) {
      var s = split(runs, file.size), p = [];
      if (s.end) p.push('it ends with ' + s.end + ' zero bytes (left by a crash while saving)');
      if (s.middle && !from) p.push('it has ' + s.middle + ' zero bytes in the middle');
      return kindCheck(file, kind).then(function (more) {
        p = p.concat(more);
        return { problems: p, note: p.length ? '' : from ? 'Its end reads as text; Repair reads all of it' : 'Reads as text from start to end' };
      });
    });
  };

  T.repair = function (file, kind, opts) {
    opts = opts || {};
    (opts.onStage || function () {})('Reading it from start to end');
    return zeroRuns(file, kind, 0, opts.onProgress).then(function (runs) {
      return kindCheck(file, kind).then(function (problems) {
        if (!runs.length) {
          if (problems.length) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'It looks damaged: ' + problems.join('; ') + '. Text that was cut off cannot be completed; it was not changed' };
          return { status: 'fine', fixed: [], lost: [], notes: [], check: 'reads as text from start to end' };
        }
        var s = split(runs, file.size), parts = [], at = 0, fixed = [];
        var keep = [];
        runs.forEach(function (r) { if (r[0] > at) keep.push([at, r[0]]); at = r[1]; });
        if (at < file.size) keep.push([at, file.size]);
        if (!keep.length) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'The file holds nothing but zeros: its contents were lost, so nothing can be recovered' };
        return keep.reduce(function (p, r) {
          return p.then(function () {
            if (file.slice) { parts.push(file.slice(r[0], r[1])); return null; }
            var q = r[0];
            function more() { if (q >= r[1]) return Promise.resolve(); var e = Math.min(r[1], q + PIECE); return file.read(q, e).then(function (c) { parts.push(c); q = e; return more(); }); }
            return more();
          });
        }, Promise.resolve()).then(function () {
          if (s.end) fixed.push(s.end + ' zero bytes at the end (left by a crash while saving) were removed');
          if (s.middle) fixed.push(s.middle + ' zero bytes in the middle (left by a crash) were removed');
          var blob = new Blob(parts);
          var out = { size: blob.size, read: function (a, b) { return blob.slice(a, b).arrayBuffer().then(function (x) { return new Uint8Array(x); }); } };
          return zeroRuns(out, kind, 0).then(function (left) {
            if (left.length) return { status: 'failed', fixed: fixed, lost: [], notes: [], check: '', error: 'The result still holds zero bytes' };
            // the kind's own check (a JSON file's brackets) judges the text without the zeros
            return kindCheck(out, kind).then(function (after) {
              return { status: 'repaired', parts: [blob], ext: kind && kind.ext, fixed: fixed, lost: [], notes: after, check: 'reads as text from start to end' };
            });
          });
        });
      });
    });
  };

  root.RepairText = T;
})(typeof self !== 'undefined' ? self : this);
