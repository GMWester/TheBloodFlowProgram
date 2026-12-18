/*!
 * BloodExtractor saving: one or many files (the parts of a cut file, a joined file) written into
 * one folder the user picks, piece by piece, where the app can (BloodFlow 1.2.8's
 * files.folder.write); elsewhere one save dialog per file. Licensed GPL-2.0-only.
 *
 *   Save.many(files, opts) -> Promise<{ saved: [name], folder: name | null, cancelled }>
 *     files = [{ name, size, write(put) -> Promise }]   put(bytes) -> Promise
 *     opts  = { title, confirm(existingNames) -> Promise<bool>, warn(text), saveable(blob) -> data,
 *               types(name) -> [{ name, extensions }], onFile(name, index, count) }
 *   Save.pieces(reader, from, to, put) -> Promise   reader's bytes from..to, 8 MB at a time
 */
(function (root) {
  'use strict';
  var S = {}, PIECE = 8 << 20;

  S.pieces = function (reader, from, to, put) {
    var at = from;
    function next() {
      if (at >= to) return Promise.resolve();
      var b = Math.min(to, at + PIECE);
      return reader.read(at, b).then(function (bytes) { at = b; return put(bytes); }).then(next);
    }
    return next();
  };

  function canWrite() { var B = root.BloodFlow, f = B && B.files; return !!(B && B.inApp && f && f.folder && f.folder.write); }

  /** Each file through its own save dialog (the bytes gathered into a Blob, one file at a time). */
  function dialogs(files, opts, saved) {
    var BF = root.BloodFlow;
    return files.reduce(function (p, f, i) {
      return p.then(function (stop) {
        if (stop) return true;
        if (opts.onFile) opts.onFile(f.name, i, files.length);
        var chunks = [];
        return f.write(function (bytes) { chunks.push(bytes); return Promise.resolve(); }).then(function () {
          var blob = new Blob(chunks);
          chunks = null;
          return Promise.resolve(opts.saveable ? opts.saveable(blob) : blob);
        }).then(function (data) {
          return BF.files.saveAs(data, { name: f.name, types: opts.types ? opts.types(f.name) : [] });
        }).then(function (d) {
          if (!d) return true;
          saved.push(f.name);
          return false;
        });
      });
    }, Promise.resolve(false)).then(function (stopped) { return { saved: saved, folder: null, cancelled: !!stopped }; });
  }

  S.many = function (files, opts) {
    opts = opts || {};
    var BF = root.BloodFlow, saved = [];
    if (!canWrite()) return dialogs(files, opts, saved);
    return BF.files.pick({ folder: true, multiple: false, title: opts.title || 'Folder to save in' }).then(function (picked) {
      var folder = picked && picked[0];
      if (!folder) return { saved: [], folder: null, cancelled: true };
      return Promise.resolve(BF.files.folder.list(folder)).then(function (list) {
        var there = {};
        (list || []).forEach(function (e) { if (!e.folder) there[e.name] = 1; });
        var clash = files.filter(function (f) { return there[f.name]; }).map(function (f) { return f.name; });
        return clash.length ? Promise.resolve(opts.confirm ? opts.confirm(clash) : false) : true;
      }, function () { return true; }).then(function (ok) {
        if (!ok) return { saved: [], folder: folder.name, cancelled: true };
        var i = 0;
        function next() {
          if (i >= files.length) return Promise.resolve({ saved: saved, folder: folder.name, cancelled: false });
          var f = files[i], first = true;
          if (opts.onFile) opts.onFile(f.name, i, files.length);
          return f.write(function (bytes) {
            var append = !first;
            first = false;
            return BF.files.folder.write(folder, f.name, bytes, { append: append });
          }).then(function () {
            // an empty file is made all the same
            return first ? BF.files.folder.write(folder, f.name, new Uint8Array(0), { append: false }) : null;
          }).then(function () {
            saved.push(f.name);
            i++;
            return next();
          }, function (e) {
            // the folder cannot be written: this file and the rest go through dialogs
            if (opts.warn) opts.warn((e && e.message || String(e)) + ': saving each file with its own dialog instead');
            return dialogs(files.slice(i), opts, saved);
          });
        }
        return next();
      });
    });
  };

  root.Save = S;
})(typeof self !== 'undefined' ? self : this);
