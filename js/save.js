/*!
 * BloodExtractor saving: one or many files (the parts of a cut file, a joined file, what was taken
 * out of a file) written into one folder, piece by piece, where the app can (BloodFlow 1.2.8's
 * files.folder.write): the folder set with Save to, or one the user picks. Elsewhere one save
 * dialog per file. Licensed GPL-2.0-only.
 *
 *   Save.many(files, opts) -> Promise<{ saved: [name], folder: name | null, cancelled, stopped,
 *                                       partial, failed, error, skipped: [{ name, error }] }>
 *     files = [{ name, size, write(put) -> Promise }]   put(bytes) -> Promise
 *             write may make the file when its turn comes: when it cannot, before anything of it was
 *             put, it rejects with an error that has skip: true, and the saving goes on with the next
 *             a name may start with subfolders ('x.bin parts/x.bin.001'): they are made in the
 *             folder; a save dialog gets the bare name
 *     opts  = { folder (a folder document: written into without asking), title,
 *               confirm(existingNames) -> Promise<bool>, warn(text), saveable(blob) -> data,
 *               types(name) -> [{ name, extensions }], onFile(bareName, index, count),
 *               stop() -> true to stop (checked before every file and every piece) }
 *     partial: the file left unfinished in the folder when it was stopped; failed, error: the file
 *     that could not be written once others had been (the saving stops there)
 *   Save.pieces(reader, from, to, put) -> Promise   reader's bytes from..to, 8 MB at a time
 *   Save.canWrite() -> bool   files can be written into a folder here
 *   Save.folder(opts) -> Promise<doc | null>   opts.folder, or one picked now (null: cancelled)
 *   Save.subfolder(folder, name, holds(list) -> bool) -> Promise<name>   name, or the first
 *     "name (n)" whose listing holds nothing in the way (a folder not there yet holds nothing)
 */
(function (root) {
  'use strict';
  var S = {}, PIECE = 8 << 20;

  S.pieces = function (reader, from, to, put) {
    var at = from;
    function next() {
      if (at >= to) return Promise.resolve();
      var b = Math.min(to, at + PIECE);
      return reader.read(at, b).then(function (bytes) {
        at = b;
        // apps before 1.2.9 post it as it is, which copies the whole array behind a view: a piece goes on its own
        return put(bytes.byteLength < bytes.buffer.byteLength ? bytes.slice() : bytes);
      }).then(next);
    }
    return next();
  };

  function canWrite() { var B = root.BloodFlow, f = B && B.files; return !!(B && B.inApp && f && f.folder && f.folder.write); }
  S.canWrite = canWrite;

  function bare(name) { return String(name).split('/').pop(); }
  function dirOf(name) { var i = String(name).lastIndexOf('/'); return i < 0 ? '' : name.slice(0, i); }
  var STOP = { stop: true };

  /** Each file through its own save dialog (the bytes gathered into a Blob, one file at a time). */
  function dialogs(files, opts, saved, skipped) {
    var BF = root.BloodFlow;
    return files.reduce(function (p, f, i) {
      return p.then(function (end) {
        if (end) return end;
        if (opts.stop && opts.stop()) return 'stopped';
        var name = bare(f.name);
        if (opts.onFile) opts.onFile(name, i, files.length);
        var chunks = [];
        return f.write(function (bytes) { chunks.push(bytes); return Promise.resolve(); }).then(function () {
          var blob = new Blob(chunks);
          chunks = null;
          return Promise.resolve(opts.saveable ? opts.saveable(blob) : blob);
        }).then(function (data) {
          return BF.files.saveAs(data, { name: name, types: opts.types ? opts.types(name) : [] });
        }).then(function (d) {
          if (!d) return 'cancelled';
          saved.push(name);
          return null;
        }, function (e) {
          if (opts.stop && opts.stop()) return 'stopped';
          if (!e || !e.skip) throw e;
          skipped.push({ name: f.name, error: e.message });
          return null;
        });
      });
    }, Promise.resolve(null)).then(function (end) { return { saved: saved, folder: null, cancelled: !!end, stopped: end === 'stopped', skipped: skipped }; });
  }

  /** The names among `files` already in the folder (each subfolder involved is listed once). */
  function clashes(BF, folder, files) {
    var dirs = [];
    files.forEach(function (f) { var d = dirOf(f.name); if (dirs.indexOf(d) < 0) dirs.push(d); });
    var there = {};
    return Promise.all(dirs.map(function (d) {
      return Promise.resolve(BF.files.folder.list(folder, d || undefined)).then(function (list) {
        (list || []).forEach(function (e) { if (!e.folder) there[(d ? d + '/' : '') + e.name] = 1; });
      }, function () { /* not there yet: nothing in it */ });
    })).then(function () {
      return files.filter(function (f) { return there[f.name]; }).map(function (f) { return f.name; });
    });
  }

  /** The folder set (opts.folder), or one the user picks now; null when they cancel. */
  S.folder = function (opts) {
    opts = opts || {};
    if (opts.folder) return Promise.resolve(opts.folder);
    return root.BloodFlow.files.pick({ folder: true, multiple: false, title: opts.title || 'Folder to save in' }).then(function (list) { return (list && list[0]) || null; });
  };

  /** `name`, or the first of "name (2)", "name (3)" … whose listing `holds` nothing in the way. */
  S.subfolder = function (folder, name, holds) {
    var BF = root.BloodFlow;
    function tryN(n) {
      var sub = n < 2 ? name : name + ' (' + n + ')';
      if (n > 99) return Promise.resolve(sub);
      return Promise.resolve(BF.files.folder.list(folder, sub)).then(function (list) { return holds(list || []) ? tryN(n + 1) : sub; }, function () { return sub; });
    }
    return tryN(1);
  };

  S.many = function (files, opts) {
    opts = opts || {};
    var BF = root.BloodFlow, saved = [], skipped = [];
    if (!canWrite()) return dialogs(files, opts, saved, skipped);
    return S.folder(opts).then(function (folder) {
      if (!folder) return { saved: [], folder: null, cancelled: true, skipped: skipped };
      return clashes(BF, folder, files).then(function (clash) {
        return clash.length ? Promise.resolve(opts.confirm ? opts.confirm(clash) : false) : true;
      }).then(function (ok) {
        if (!ok) return { saved: [], folder: folder.name, cancelled: true, skipped: skipped };
        var i = 0;
        function done(extra) { return Object.assign({ saved: saved, folder: folder.name, cancelled: false, skipped: skipped }, extra || {}); }
        function next() {
          if (i >= files.length) return Promise.resolve(done());
          if (opts.stop && opts.stop()) return Promise.resolve(done({ cancelled: true, stopped: true }));
          var f = files[i], first = true;
          if (opts.onFile) opts.onFile(bare(f.name), i, files.length);
          return f.write(function (bytes) {
            if (opts.stop && opts.stop()) return Promise.reject(STOP);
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
            // whatever went wrong once it was to stop is the stopping
            if (e === STOP || (opts.stop && opts.stop())) return done({ cancelled: true, stopped: true, partial: first ? null : f.name });
            var why = e && e.message || String(e);
            if (e && e.skip && first) { skipped.push({ name: f.name, error: why }); i++; return next(); }
            // after files went in, the folder works: this one is in the way (a folder of its name, a
            // name the system refuses, a full drive), and the saving stops there
            if (saved.length) return done({ cancelled: true, failed: f.name, error: why });
            // the folder cannot be written: this file and the rest go through dialogs
            if (opts.warn) opts.warn(why + ': saving each file with its own dialog instead');
            return dialogs(files.slice(i), opts, saved, skipped);
          });
        }
        return next();
      });
    });
  };

  root.Save = S;
})(typeof self !== 'undefined' ? self : this);
