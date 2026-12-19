/*!
 * BloodZip: makes and opens Blood Flow Zip Archives (.bfza, FORMAT-bfza.md). Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var Src = root.Source, Sv = root.Save, BFZA = root.BFZA, ZSTD = root.ZSTD, Pool = root.Pool;
  var VERSION = '1.0.0';
  var MiB = 1048576, PIECE = 8 * MiB, STOP = { stop: true };
  var BASE = new URL('.', location.href).href;
  var $ = function (id) { return document.getElementById(id); };
  var files = [], folders = [], seq = 0, busy = false, stopped = false, appInfo = {};
  var opts = { setting: 'balanced', cut: 'off', cutSize: '26214400', cutOwn: 50, cutUnit: 'MB', cutCount: 2 };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function icon(name) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s; }
  function kb(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' bytes'; }
  function status(t) { $('status').textContent = t; }
  function toast(t, err) { if (root.BloodFlow && BloodFlow.toast && BloodFlow.inApp) BloodFlow.toast(t, err ? { kind: 'error' } : undefined); else status(t); }
  function failed(e) { var t = (e && e.message || String(e)).replace(/^(bfza|zstd): /, ''); toast(t, true); status(t); }
  function setBusy(b) { busy = b; $('btn-stop').hidden = !b; document.querySelectorAll('[data-busy]').forEach(function (x) { x.disabled = b; }); }
  function save() { if (root.BloodFlow && BloodFlow.storage) BloodFlow.storage.set('options', opts).catch(function () { /* not kept */ }); }
  function concat(parts, n) { var out = new Uint8Array(n), o = 0; for (var i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; } return out; }
  function pad(k) { return String(k).padStart(k > 999 ? 4 : 3, '0'); }
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function cleanName(v) { return String(v || '').replace(/\.bfza$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^[.\s]+|\s+$/g, ''); }
  function baseName(n) { return String(n || '').replace(/\.[^.\/]+$/, '') || n; }
  function blobReader(b) { return { size: b.size, read: function (x, y) { return b.slice(x, y).arrayBuffer().then(function (a) { return new Uint8Array(a); }); } }; }
  function readerOf(src) { return { size: src.size, read: function (a, b) { return Src.range(src, a, Math.min(b, src.size)); } }; }

  // ------------------------------------------------------------------ zstd in this page (checking, opening)
  var mainZ = null;
  function zstd() {
    if (!mainZ) {
      mainZ = Promise.all([ZSTD.load(BASE + 'lib/zstd.wasm'), fetch(BASE + 'lib/bfza.dict').then(function (r) { if (!r.ok) throw new Error('lib/bfza.dict could not be loaded'); return r.arrayBuffer(); })])
        .then(function (r) { return { z: r[0], dict: r[0].dictionary(new Uint8Array(r[1])) }; });
    }
    return mainZ;
  }
  function unpackWith(s) { return function (data, size, dict) { return s.z.decompress(data, size, dict ? s.dict : undefined); }; }

  // ------------------------------------------------------------------ what can be done here
  function folderPicking() { var B = root.BloodFlow; return !!(B && B.inApp && appInfo.platform !== 'ios' && B.files && B.files.folder && B.files.folder.list); }
  function folderSaving() { return Sv.canWrite() && appInfo.platform !== 'ios'; }

  // ------------------------------------------------------------------ the files to pack
  function taken(p) {
    var l = p.toLowerCase();
    return files.some(function (f) { return f.path.toLowerCase() === l; }) || folders.some(function (f) { return f.toLowerCase() === l; });
  }
  /** The same name twice: the second becomes "name (2).ext". */
  function uniquePath(p) {
    if (!taken(p)) return p;
    var m = /^(.*?)(\.[^./]*)?$/.exec(p), n = 2;
    while (taken(m[1] + ' (' + n + ')' + (m[2] || ''))) n++;
    return m[1] + ' (' + n + ')' + (m[2] || '');
  }
  function addFile(path, size, modified, src) { files.push({ id: ++seq, path: uniquePath(path), size: size || 0, modified: modified || 0, src: src }); }
  function addDocs(docs) {
    (docs || []).forEach(function (d) { addFile(d.name, d.size, (d.modified || 0) * 1000, Src.ofDoc(d)); });
    named();
    draw();
  }
  function addFiles(list) {
    Array.prototype.forEach.call(list || [], function (f) { addFile(f.name, f.size, f.lastModified, Src.ofFile(f)); });
    named();
    draw();
  }
  function named() { if (!$('name').value && (folders.length || files.length)) $('name').value = folders.length ? folders[0].split('/')[0] : files.length === 1 ? baseName(files[0].path) : 'Archive'; }
  /** A folder with everything in it, through every subfolder. */
  async function addFolder() {
    if (!folderPicking()) return;
    var picked = await BloodFlow.files.pick({ folder: true, multiple: false, title: 'Folder to add' });
    var f = picked && picked[0];
    if (!f) return;
    var top = uniquePath(f.name), n = 0;
    folders.push(top);
    status('Reading ' + f.name + ' …');
    async function walk(rel) {
      var list = await BloodFlow.files.folder.list(f, rel || undefined);
      for (var i = 0; i < list.length; i++) {
        var e = list[i], r = (rel ? rel + '/' : '') + e.name;
        if (e.folder) { folders.push(top + '/' + r); await walk(r); }
        else { files.push({ id: ++seq, path: top + '/' + r, size: e.size || 0, modified: (e.modified || 0) * 1000, src: Src.ofDoc({ name: e.name, size: e.size || 0, url: e.url, stream: e.stream }) }); n++; }
      }
    }
    await walk('');
    status(n + ' file' + (n === 1 ? '' : 's') + ' added from ' + f.name);
    named();
    draw();
  }
  function draw() {
    var any = files.length || folders.length;
    $('empty').hidden = !!any || !$('archive').hidden;
    $('make').hidden = !any;
    var ul = $('items');
    ul.textContent = '';
    files.slice(0, 1500).forEach(function (f) {
      var li = el('li');
      li.appendChild(icon('file'));
      var p = el('span', 'p', f.path);
      p.title = f.path;
      li.appendChild(p);
      li.appendChild(el('span', 's', kb(f.size)));
      var rm = el('button', 'iconbtn');
      rm.title = 'Leave out'; rm.setAttribute('aria-label', 'Leave out ' + f.path);
      rm.appendChild(icon('x'));
      rm.onclick = function () { if (busy) return; files = files.filter(function (x) { return x !== f; }); draw(); };
      li.appendChild(rm);
      ul.appendChild(li);
    });
    if (files.length > 1500) ul.appendChild(el('li', 'muted small', '… and ' + (files.length - 1500).toLocaleString() + ' more'));
    var total = files.reduce(function (t, f) { return t + f.size; }, 0);
    $('total').textContent = files.length.toLocaleString() + ' file' + (files.length === 1 ? '' : 's') + (folders.length ? ' in ' + folders.length.toLocaleString() + ' folder' + (folders.length === 1 ? '' : 's') : '') + ' · ' + kb(total);
    drawCut();
  }
  function drawCut() {
    var c = $('cut').value;
    $('cut-size-row').hidden = c !== 'size';
    $('cut-own-row').hidden = c !== 'size' || $('cut-size').value !== 'own';
    $('cut-count-row').hidden = c !== 'count';
    $('where').textContent = folderSaving()
      ? 'It is written into a folder you choose' + (c === 'off' ? '' : ' (the parts into a folder of their own inside it)') + ', then every block is read back and checked.'
      : 'It is checked, then saved through a save dialog' + (c === 'off' ? '' : ' for each part') + ' (BloodFlow 1.2.8 writes it into a folder instead, on computers and Android).';
  }
  function readOpts() {
    opts.setting = $('setting').value; opts.cut = $('cut').value; opts.cutSize = $('cut-size').value;
    opts.cutOwn = +$('cut-own').value || opts.cutOwn; opts.cutUnit = $('cut-unit').value; opts.cutCount = Math.floor(+$('cut-count').value) || opts.cutCount;
    save();
  }
  function cutChoice() {
    var c = $('cut').value;
    if (c === 'size') {
      var v = $('cut-size').value;
      return { by: 'size', size: v === 'own' ? Math.floor(+$('cut-own').value * { KB: 1024, MB: MiB, GB: 1024 * MiB }[$('cut-unit').value]) : +v };
    }
    if (c === 'count') return { by: 'count', count: +$('cut-count').value };
    return { by: 'off' };
  }

  // ------------------------------------------------------------------ where the archive goes
  /** Appends into a file in a folder (8 MB at a time); with a part size, into parts one after another. */
  function folderWriter(folder, pathOf, partSize) {
    var part = 1, inPart = 0, buf = [], len = 0, fresh = true, names = [pathOf(1)];
    async function flush() {
      var data = concat(buf, len);
      buf = []; len = 0;
      await BloodFlow.files.folder.write(folder, pathOf(part), data, { append: !fresh });
      fresh = false;
    }
    return {
      names: function () { return names.slice(); },
      current: function () { return pathOf(part); },
      write: async function (bytes) {
        if (stopped) throw STOP;
        var o = 0;
        while (o < bytes.length) {
          if (partSize && inPart === partSize) { if (len || fresh) await flush(); part++; inPart = 0; fresh = true; names.push(pathOf(part)); }
          var take = partSize ? Math.min(partSize - inPart, bytes.length - o) : bytes.length - o;
          buf.push(bytes.slice(o, o + take)); len += take; inPart += take; o += take;
          if (len >= PIECE) await flush();
        }
      },
      close: async function () { if (len || fresh) await flush(); }
    };
  }
  /** The archive in the module's own storage, 8 MB per file (for cutting it into a number of parts). */
  function stagingWriter() {
    var buf = [], len = 0, chunks = [], n = 0;
    async function flush() {
      if (!len) return;
      var name = 'making/' + String(++n).padStart(6, '0'), data = concat(buf, len);
      buf = []; len = 0;
      await BloodFlow.files.write(name, data);
      chunks.push({ name: name, size: data.length });
    }
    return {
      write: async function (b) { if (stopped) throw STOP; buf.push(b.slice()); len += b.length; if (len >= PIECE) await flush(); },
      close: async function () { await flush(); return chunks; }
    };
  }
  async function readerFor(folder, names) {
    var docs = [];
    for (var i = 0; i < names.length; i++) docs.push(await BloodFlow.files.folder.open(folder, names[i]));
    var srcs = docs.map(Src.ofDoc);
    return readerOf(srcs.length === 1 ? srcs[0] : Src.ofParts(names[0], srcs));
  }
  async function there(folder, name) {
    var list = await Promise.resolve(BloodFlow.files.folder.list(folder)).catch(function () { return []; });
    return (list || []).some(function (e) { return !e.folder && e.name === name; });
  }
  function saveOpts() {
    return {
      title: 'Folder to save in',
      confirm: function (names) { return Promise.resolve(root.confirm((names.length === 1 ? names[0] + ' is' : names.length + ' files are') + ' already there. Replace?')); },
      warn: function (t) { toast(t, true); },
      types: function (n) { return [{ name: 'Blood Flow Zip Archive', extensions: [/\.bfza$/i.test(n) ? 'bfza' : n.split('.').pop()] }]; },
      onFile: function (n, i, count) { status('Saving ' + n + (count > 1 ? ' (' + (i + 1) + ' of ' + count + ')' : '')); },
      stop: function () { return stopped; }
    };
  }
  /** { write(bytes), unfinished(), finish(summary) -> { label, reader, save? } }, or null when no folder was chosen. */
  async function target(name, cut) {
    var file = name + '.bfza';
    if (folderSaving()) {
      var folder = await Sv.folder({ title: 'Folder to save ' + file + ' in' });
      if (!folder) return null;
      if (cut.by === 'off') {
        if (await there(folder, file) && !root.confirm(file + ' is already in that folder. Replace?')) return null;
        var w = folderWriter(folder, function () { return file; }, 0);
        return { write: w.write, unfinished: w.current, finish: async function () { await w.close(); return { label: file, reader: await readerFor(folder, [file]) }; } };
      }
      // parts: a folder of their own, a fresh one when an earlier archive left parts there
      var mine = new RegExp('^' + escapeRe(file) + '\\.\\d{3,4}$', 'i');
      var sub = await Sv.subfolder(folder, file + ' parts', function (l) { return l.some(function (e) { return !e.folder && mine.test(e.name); }); });
      var partPath = function (k) { return sub + '/' + file + '.' + pad(k); };
      var label = function (names) { return file + ' in ' + names.length + ' parts (in “' + sub + '”)'; };
      if (cut.by === 'size') {
        var pw = folderWriter(folder, partPath, cut.size);
        return { write: pw.write, unfinished: pw.current, finish: async function () { await pw.close(); var names = pw.names(); return { label: label(names), reader: await readerFor(folder, names) }; } };
      }
      // a number of parts: staged in the module's storage, then cut exactly
      var unstage = function () { return Promise.resolve(BloodFlow.files.remove('making')).catch(function () { /* nothing there */ }); };
      await unstage();
      var st = stagingWriter();
      return { write: st.write, unfinished: function () { return file; }, cleanup: unstage, finish: async function () {
        var chunks = await st.close(), total = chunks.reduce(function (t, c) { return t + c.size; }, 0);
        var cw = folderWriter(folder, partPath, Math.ceil(total / cut.count));
        for (var i = 0; i < chunks.length; i++) {
          if (stopped) throw STOP;
          status('Cutting into ' + cut.count + ' parts (' + Math.round(i / chunks.length * 100) + ' %)');
          var r = await fetch(BloodFlow.files.url(chunks[i].name));
          await cw.write(new Uint8Array(await r.arrayBuffer()));
        }
        await cw.close();
        await unstage();
        var names = cw.names();
        return { label: label(names), reader: await readerFor(folder, names) };
      } };
    }
    // no folders here: gathered (16 MB at a time into blobs, which the browser may keep on disk), checked, then saved through a dialog per file
    var pend = [], pendLen = 0, blobs = [];
    return {
      write: function (b) {
        if (stopped) return Promise.reject(STOP);
        pend.push(b.slice()); pendLen += b.length;
        if (pendLen >= 2 * PIECE) { blobs.push(new Blob(pend)); pend = []; pendLen = 0; }
        return Promise.resolve();
      },
      unfinished: function () { return file; },
      finish: async function () {
        var blob = new Blob(blobs.concat(pend));
        blobs = pend = null;
        var each = cut.by === 'size' ? cut.size : cut.by === 'count' ? Math.ceil(blob.size / cut.count) : blob.size, parts = [];
        for (var at = 0; at < blob.size; at += each) parts.push(blob.slice(at, Math.min(blob.size, at + each)));
        var names = cut.by === 'off' ? [file] : parts.map(function (p, k) { return file + '.' + pad(k + 1); });
        return {
          label: names.length === 1 ? names[0] : file + ' in ' + names.length + ' parts', reader: blobReader(blob),
          save: function () { return Sv.many(parts.map(function (p, k) { return { name: names[k], size: p.size, write: function (put) { return Sv.pieces(blobReader(p), 0, p.size, put); } }; }), saveOpts()); }
        };
      }
    };
  }

  // ------------------------------------------------------------------ making
  function smaller(size, packed) {
    var pct = size ? Math.round((1 - packed / size) * 100) : 0;
    return pct >= 1 ? pct + ' % smaller' : pct <= -1 ? -pct + ' % bigger' : 'about the same size';
  }
  async function make() {
    if (busy || !(files.length || folders.length)) return;
    var name = cleanName($('name').value) || 'Archive', setting = $('setting').value, cut = cutChoice();
    $('name').value = name;
    if (cut.by === 'size' && !(cut.size >= 1024)) { toast('Choose a part size of at least 1 KB', true); return; }
    if (cut.by === 'count' && !(cut.count >= 2 && cut.count <= 999 && cut.count === Math.floor(cut.count))) { toast('Choose between 2 and 999 parts', true); return; }
    setBusy(true); stopped = false;
    var result = $('result'), pool = null, out = null;
    result.textContent = ''; result.className = 'result';
    try {
      var s = await zstd();
      out = await target(name, cut);
      if (!out) { status('Not made'); return; }
      var size = Pool.size({ cores: navigator.hardwareConcurrency || 1, mobile: !!appInfo.mobile, setting: setting });
      pool = Pool.create({ size: size, worker: BASE + 'js/pack-worker.js', wasm: BASE + 'lib/zstd.wasm', dict: BASE + 'lib/bfza.dict' });
      var entries = folders.map(function (p) { return { path: p, kind: 'folder' }; }).concat(files.map(function (f) {
        return { path: f.path, kind: 'file', size: f.size, modified: f.modified, mode: 0, read: function (a, b) { return Src.range(f.src, a, b); } };
      }));
      var t0 = Date.now(), bar = $('progress');
      bar.hidden = false; bar.value = 0;
      status('Packing on ' + size + ' core' + (size === 1 ? '' : 's') + ' …');
      var r = await BFZA.make(entries, { setting: setting, pack: pool.pack, parallel: size, sink: out.write, onProgress: function (p) {
        var secs = (Date.now() - t0) / 1000, share = p.total ? p.done / p.total : 1;
        bar.value = share;
        $('make-text').textContent = Math.round(share * 100) + ' %' + (secs > 0.3 ? ' · ' + kb(p.done / secs) + '/s' : '') + (p.done ? ' · ' + smaller(p.done, p.written) + ' so far' : '');
      } });
      pool.close(); pool = null;
      status('Writing the last pieces …');
      var made = await out.finish(r);
      var a = await BFZA.open(made.reader, { unpack: unpackWith(s) });
      var c = await a.check(function (p) { bar.value = p.done / p.total; status('Checking block ' + p.done + ' of ' + p.total); });
      if (!c.ok) throw new Error('it did not read back: ' + a.problems.concat(c.bad.map(function (b) { return 'block ' + (b + 1) + ' is damaged'; })).join('; '));
      if (made.save) {
        var sv = await made.save();
        if (sv.cancelled && !sv.saved.length) { status('Not saved'); result.textContent = 'Not saved'; return; }
      }
      var t = (made.save ? 'Saved ' : 'Made ') + made.label + ': ' + r.files.toLocaleString() + ' file' + (r.files === 1 ? '' : 's') + ', ' + kb(r.size) + ' → ' + kb(r.packed) +
        ', ' + smaller(r.size, r.packed) + (r.size && r.packed > r.size * 0.97 ? ' (the files were packed already)' : '') +
        (r.dupes ? ', ' + r.dupes + ' cop' + (r.dupes === 1 ? 'y' : 'ies') + ' stored once' : '') + '; read back and checked';
      result.textContent = t; result.className = 'result ok';
      status(t);
      toast(t);
    } catch (e) {
      if (pool) pool.close();
      if (out && out.cleanup) out.cleanup();
      var msg = e === STOP || stopped ? 'Stopped' + (out ? ': ' + out.unfinished() + ' is not finished' : '') : (e && e.message || String(e)).replace(/^(bfza|zstd): /, '');
      result.textContent = msg; result.className = 'result bad';
      status(msg);
    } finally {
      $('progress').hidden = true;
      $('make-text').textContent = '';
      setBusy(false);
    }
  }

  // ------------------------------------------------------------------ start
  function setup() {
    $('btn-add').onclick = function () { BloodFlow.files.pick({ accept: ['*/*'], multiple: true, title: 'Files to pack' }).then(addDocs).catch(failed); };
    var canFolder = folderPicking();
    $('btn-folder').disabled = !canFolder;
    $('btn-folder').title = canFolder ? 'Add a folder with everything in it' : 'Adding folders needs the BloodFlow app on a computer or Android';
    $('btn-folder').onclick = function () { addFolder().catch(failed); };
    $('btn-open').onclick = function () { toast('Opening archives comes with the next step'); };
    $('btn-make').onclick = make;
    $('btn-stop').onclick = function () { stopped = true; status('Stopping …'); };
    $('btn-clear').onclick = function () { if (busy) return; files = []; folders = []; $('name').value = ''; draw(); };
    $('setting').value = opts.setting; $('cut').value = opts.cut; $('cut-size').value = opts.cutSize;
    $('cut-own').value = opts.cutOwn; $('cut-unit').value = opts.cutUnit; $('cut-count').value = opts.cutCount;
    ['setting', 'cut', 'cut-size', 'cut-unit'].forEach(function (id) { $(id).onchange = function () { readOpts(); drawCut(); }; });
    ['cut-own', 'cut-count'].forEach(function (id) { $(id).oninput = readOpts; });
    var drop = $('drop');
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('drop'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('drop'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('drop'); addFiles(e.dataTransfer && e.dataTransfer.files); });
    if (BloodFlow.files && BloodFlow.files.onOpen) BloodFlow.files.onOpen(addDocs);
    draw();
  }
  root.__bloodzip = {
    items: function () { return files.map(function (f) { return { path: f.path, size: f.size }; }); },
    folders: function () { return folders.slice(); },
    busy: function () { return busy; },
    version: VERSION
  };

  BloodFlow.ready().then(function () {
    return Promise.all([
      Promise.resolve(BloodFlow.storage.get('options', null)).then(function (o) { if (o) Object.assign(opts, o); }),
      Promise.resolve(BloodFlow.app ? BloodFlow.app() : null).then(function (a) { appInfo = a || {}; }, function () { /* unknown */ })
    ]);
  }).catch(function () { /* defaults */ }).then(setup);
})(typeof self !== 'undefined' ? self : this);
