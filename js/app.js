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
  function setBusy(b) { busy = b; $('btn-stop').hidden = !b; document.querySelectorAll('[data-busy]').forEach(function (x) { x.disabled = b; }); if (cur) updateTicked(); if (!b) setTimeout(nextWaiting, 0); }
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
    leaveArchive();
    named();
    draw();
  }
  function named() { if (!$('name').value && (folders.length || files.length)) $('name').value = folders.length ? folders[0].split('/')[0] : files.length === 1 ? baseName(files[0].path) : 'Archive'; }
  /** A folder with everything in it, through every subfolder. */
  async function addFolder() {
    if (!folderPicking()) return;
    var picked = await BloodFlow.files.pick({ folder: true, multiple: false, title: 'Folder to add' });
    if (picked && picked[0]) await addFolderDoc(picked[0]);
  }
  /** A folder document (picked, or handed over by the app): listed with everything inside. */
  async function addFolderDoc(f) {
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
    leaveArchive();
    named();
    draw();
  }
  function draw() {
    var any = files.length || folders.length;
    $('empty').hidden = !!any || !!cur;
    $('make').hidden = !any || !!cur;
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
  /** { write(bytes), unfinished(), finish(summary) -> { label, reader, save? } }, or null when no folder was chosen.
   *  folder0: the folder to write into without asking (a right-click entry's folder). */
  async function target(name, cut, folder0) {
    var file = name + '.bfza';
    if (folderSaving()) {
      var folder = folder0 || await Sv.folder({ title: 'Folder to save ' + file + ' in' });
      if (!folder) return null;
      if (cut.by === 'off') {
        if (!folder0 && await there(folder, file) && !root.confirm(file + ' is already in that folder. Replace?')) return null;
        var w = folderWriter(folder, function () { return file; }, 0);
        var label = file + (folder0 ? ' in “' + folder.name + '”' : '');
        return { write: w.write, unfinished: w.current, finish: async function () { await w.close(); return { label: label, reader: await readerFor(folder, [file]) }; } };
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
  /** over: { folder, name, setting, cut } to make it without asking (Make an archive here); a click passes an event. */
  async function make(over) {
    over = over && over.folder ? over : null;
    if (busy || !(files.length || folders.length)) return;
    var name = over ? over.name : cleanName($('name').value) || 'Archive', setting = over ? over.setting : $('setting').value, cut = over ? over.cut : cutChoice();
    $('name').value = name;
    if (cut.by === 'size' && !(cut.size >= 1024)) { toast('Choose a part size of at least 1 KB', true); return; }
    if (cut.by === 'count' && !(cut.count >= 2 && cut.count <= 999 && cut.count === Math.floor(cut.count))) { toast('Choose between 2 and 999 parts', true); return; }
    setBusy(true); stopped = false;
    var result = $('result'), pool = null, out = null;
    result.textContent = ''; result.className = 'result';
    try {
      var s = await zstd();
      out = await target(name, cut, over && over.folder);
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

  // ------------------------------------------------------------------ opening archives
  var cur = null, others = [], ROWS = 3000;
  function parentOf(p) { var i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
  function leaf(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function byName(a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); }
  function settingName(s) { return { fast: 'Fast', balanced: 'Balanced', smallest: 'Smallest' }[s] || 'own setting'; }
  function leaveArchive() { cur = null; others = []; $('archive').hidden = true; }

  /** Archives among handed-over files: .bfza files, and .bfza.001 … parts gathered into sets; the rest is for packing. */
  function sortOut(items) {
    var g = Parts.group(items), archives = [], rest = [];
    g.sets.forEach(function (set) {
      if (set.kind === 'numbered' && /\.bfza$/i.test(set.name)) archives.push({ name: set.name, parts: set.parts, missing: set.missing });
      else rest = rest.concat(set.parts);
    });
    g.rest.forEach(function (x) {
      if (/\.bfza$/i.test(x.name)) archives.push({ name: x.name, parts: [x], missing: [], single: true });
      else rest.push(x);
    });
    return { archives: archives, rest: rest };
  }
  function partsNote(arch) {
    if (!arch.missing || !arch.missing.length) return null;
    if (arch.missing.indexOf('the other parts') >= 0) return 'Only part 1 of ' + arch.name + ' is here: open it together with its other parts (' + arch.name + '.002 …) to see everything.';
    return arch.name + ' is missing ' + arch.missing.join(', ') + ': what comes after a missing part cannot be read.';
  }
  function itemsOfDocs(docs) {
    return (docs || []).map(function (d) { return d.folder ? { folderDoc: d, name: d.name } : { name: d.name, size: d.size || 0, modified: (d.modified || 0) * 1000, src: Src.ofDoc(d), doc: d }; });
  }
  /** Files handed to BloodZip (opened with BloodFlow, picked with Open archive, dropped): archives open, the rest is listed for packing. */
  async function handOver(items, how) {
    var r = sortOut(items.filter(function (x) { return !x.folderDoc; }));
    for (var i = 0; i < items.length; i++) if (items[i].folderDoc) await addFolderDoc(items[i].folderDoc);
    if (r.rest.length) {
      r.rest.forEach(function (x) { addFile(x.name, x.size, x.modified, x.src); });
      leaveArchive();
      named();
      draw();
    }
    if (!r.archives.length) return null;
    var first = r.archives[0];
    try {
      await openArchive(first, how);
      others = r.archives.slice(1);
      drawMore();
      return cur;
    } catch (e) {
      var note = partsNote(first);
      failed(new Error(first.name + ': ' + (e && e.message || String(e)).replace(/^(bfza|zstd): /, '') + (note ? '. ' + note : '')));
      return null;
    }
  }
  /** Opens an archive (one file, or the parts of one in order) in the archive view. */
  async function openArchive(arch, how) {
    var s = await zstd();
    var srcs = arch.parts.map(function (p) { return p.src; });
    var src = arch.single ? srcs[0] : Src.ofParts(arch.name, srcs);
    var a = await BFZA.open(readerOf(src), { unpack: unpackWith(s) });
    var note = partsNote(arch), cutOff = a.problems.some(function (t) { return /cut off/.test(t); });
    // shown as sentences; "cut off" already says the end is missing
    var problems = (note ? [note] : []).concat(a.problems.filter(function (t) { return !(cutOff && /trailer\) is missing/.test(t)); }).map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); }));
    cur = { arch: arch, name: arch.name, a: a, src: src, parts: arch.single ? 0 : arch.parts.length, problems: problems,
      tick: new Set(), open: new Set(), tree: tree(a.entries), how: how || {} };
    if (a.entries.length <= 300) cur.tree.dirs.forEach(function (d) { cur.open.add(d); });
    $('search').value = '';
    $('arch-result').textContent = '';
    $('arch-result').className = 'result';
    showArchive();
    status(arch.name + ' is open');
    return cur;
  }
  /** Folders of an archive: kids(folder) -> { dirs: [paths], files: [entries] }. */
  function tree(entries) {
    var kids = new Map();
    function node(p) {
      var k = kids.get(p);
      if (!k) { k = { dirs: [], files: [] }; kids.set(p, k); if (p) node(parentOf(p)).dirs.push(p); }
      return k;
    }
    node('');
    entries.forEach(function (e) { if (e.kind === 'folder') node(e.path); else node(parentOf(e.path)).files.push(e); });
    kids.forEach(function (k) { k.dirs.sort(byName); k.files.sort(function (x, y) { return byName(x.path, y.path); }); });
    return { kids: kids, dirs: Array.from(kids.keys()).filter(Boolean) };
  }
  function folderStats() {
    var m = new Map();
    cur.a.entries.forEach(function (e) {
      if (e.kind !== 'file') return;
      for (var d = parentOf(e.path); d; d = parentOf(d)) {
        var st = m.get(d);
        if (!st) { st = { files: 0, size: 0, ok: 0, ticked: 0 }; m.set(d, st); }
        st.files++; st.size += e.size;
        if (!e.lost) st.ok++;
        if (cur.tick.has(e.path)) st.ticked++;
      }
    });
    return m;
  }
  function tickUnder(dir, on) {
    cur.a.entries.forEach(function (e) {
      if (e.kind === 'file' && !e.lost && e.path.indexOf(dir + '/') === 0) { if (on) cur.tick.add(e.path); else cur.tick.delete(e.path); }
    });
  }
  function updateTicked() {
    var n = cur ? cur.tick.size : 0, b = $('btn-ticked');
    b.disabled = busy || !n;
    b.querySelector('span').textContent = n ? 'Take out ' + n.toLocaleString() + ' ticked' : 'Take out ticked';
  }
  function archInfo() {
    var i = cur.a.info;
    return i.files.toLocaleString() + ' file' + (i.files === 1 ? '' : 's') + (i.folders ? ' in ' + i.folders.toLocaleString() + ' folder' + (i.folders === 1 ? '' : 's') : '') +
      ' · ' + kb(i.size) + ' packed into ' + kb(i.packed) + (i.size ? ' (' + smaller(i.size, i.packed) + ')' : '') + ' · ' + settingName(i.setting) +
      (cur.parts ? ' · ' + cur.parts + ' parts' : '') + (i.made ? ' · made ' + new Date(i.made).toLocaleString() : '');
  }
  function showArchive() {
    $('empty').hidden = true;
    $('make').hidden = true;
    $('archive').hidden = false;
    $('arch-name').textContent = cur.name;
    $('arch-info').textContent = archInfo();
    var pr = $('arch-problems');
    pr.textContent = '';
    cur.problems.forEach(function (t) { pr.appendChild(el('p', '', t)); });
    pr.hidden = !cur.problems.length;
    drawMore();
    drawTree();
  }
  function drawMore() {
    var m = $('arch-more');
    m.textContent = '';
    m.hidden = !others.length;
    if (!others.length) return;
    m.appendChild(el('span', 'muted', 'Also handed over:'));
    others.forEach(function (x, i) {
      var b = el('button', 'bf-btn small', x.name);
      b.onclick = function () {
        if (busy) return;
        var next = others.splice(i, 1)[0];
        if (cur) others.unshift(cur.arch);
        openArchive(next, {}).catch(failed);
      };
      m.appendChild(b);
    });
  }
  function drawTree() {
    var ul = $('tree'), q = $('search').value.trim().toLowerCase(), rows = 0, stats = folderStats();
    ul.textContent = '';
    function note(t) { var li = el('li'); li.appendChild(el('span', 'note', t)); li.style.display = 'block'; ul.appendChild(li); }
    function box(checked, disabled, label) {
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = checked; cb.disabled = disabled; cb.setAttribute('aria-label', label);
      return cb;
    }
    function fileRow(e, depth, full) {
      var li = el('li', e.lost ? 'lost' : '');
      li.dataset.path = e.path;
      li.style.setProperty('--d', depth);
      li.appendChild(el('span'));
      var cb = box(cur.tick.has(e.path), e.lost, 'Tick ' + e.path);
      cb.onchange = function () { if (cb.checked) cur.tick.add(e.path); else cur.tick.delete(e.path); updateTicked(); };
      li.appendChild(cb);
      li.appendChild(icon('file'));
      var n = el('span', 'n', full ? e.path : leaf(e.path));
      n.title = e.path;
      li.appendChild(n);
      li.appendChild(e.lost ? el('span', 'tag', 'missing') : el('span', 's', kb(e.size)));
      li.appendChild(el('span', 'd', e.modified ? new Date(e.modified).toLocaleDateString() : ''));
      return li;
    }
    function dirRow(p, depth) {
      var st = stats.get(p) || { files: 0, size: 0, ok: 0, ticked: 0 }, open = cur.open.has(p);
      var li = el('li', 'dir' + (open ? ' open' : ''));
      li.dataset.path = p;
      li.dataset.kind = 'folder';
      li.style.setProperty('--d', depth);
      var tw = el('button', 'tw');
      tw.appendChild(icon('chev'));
      tw.setAttribute('aria-label', (open ? 'Close ' : 'Open ') + p);
      tw.onclick = function () { if (cur.open.has(p)) cur.open.delete(p); else cur.open.add(p); drawTree(); };
      li.appendChild(tw);
      var cb = box(st.ok > 0 && st.ticked === st.ok, !st.ok, 'Tick everything in ' + p);
      cb.indeterminate = st.ticked > 0 && st.ticked < st.ok;
      cb.onchange = function () { tickUnder(p, cb.checked); drawTree(); };
      li.appendChild(cb);
      li.appendChild(icon('folder'));
      var n = el('span', 'n', leaf(p));
      n.title = p;
      li.appendChild(n);
      li.appendChild(el('span', 's', st.files ? st.files.toLocaleString() + ' file' + (st.files === 1 ? '' : 's') + ' · ' + kb(st.size) : 'empty'));
      li.appendChild(el('span', 'd', ''));
      return li;
    }
    if (q) {
      var hits = cur.a.entries.filter(function (e) { return e.kind === 'file' && e.path.toLowerCase().indexOf(q) >= 0; });
      hits.slice(0, ROWS).forEach(function (e) { ul.appendChild(fileRow(e, 0, true)); });
      if (!hits.length) note('No file name holds “' + $('search').value.trim() + '”');
      else if (hits.length > ROWS) note('… and ' + (hits.length - ROWS).toLocaleString() + ' more: type more of the name');
    } else {
      (function walk(dir, depth) {
        var k = cur.tree.kids.get(dir);
        k.dirs.forEach(function (d) {
          if (rows >= ROWS) return;
          ul.appendChild(dirRow(d, depth));
          rows++;
          if (cur.open.has(d)) walk(d, depth + 1);
        });
        k.files.forEach(function (e) { if (rows < ROWS) { ul.appendChild(fileRow(e, depth)); rows++; } });
      })('', 0);
      if (rows >= ROWS) note('Only the first ' + ROWS.toLocaleString() + ' rows are shown: close folders or search to find the rest');
      if (!cur.a.entries.length) note('The archive is empty');
    }
    updateTicked();
  }

  // ------------------------------------------------------------------ right-click entries (BloodFlow 1.2.9)
  /** Names in a folder (files and folders, any case). */
  async function namesIn(folder) {
    var list = await Promise.resolve(BloodFlow.files.folder.list(folder)).catch(function () { return []; });
    return new Set((list || []).map(function (e) { return e.name.toLowerCase(); }));
  }
  /** "name", or the first "name (n)" not taken, where `taken(candidate)` says whether it is. */
  function firstFree(base, taken) {
    for (var k = 1; ; k++) { var n = k === 1 ? base : base + ' (' + k + ')'; if (!taken(n)) return n; }
  }
  /** The other parts of an archive in parts, from the folder the first one is in. */
  async function withParts(items, parent) {
    var NUM = /^(.*\.bfza)\.(\d{3,4})$/i, bases = [];
    items.forEach(function (x) { var m = NUM.exec(x.name); if (m && bases.indexOf(m[1].toLowerCase()) < 0) bases.push(m[1].toLowerCase()); });
    if (!parent || !bases.length) return items;
    var have = new Set(items.map(function (x) { return x.name.toLowerCase(); })), out = items.slice();
    var list = await Promise.resolve(BloodFlow.files.folder.list(parent)).catch(function () { return []; });
    for (var i = 0; i < (list || []).length; i++) {
      var e = list[i], m = NUM.exec(e.name);
      if (e.folder || !m || have.has(e.name.toLowerCase()) || bases.indexOf(m[1].toLowerCase()) < 0) continue;
      var d = await BloodFlow.files.folder.open(parent, e.name);
      out.push({ name: d.name, size: d.size || 0, modified: (d.modified || 0) * 1000, src: Src.ofDoc(d), doc: d });
    }
    return out;
  }
  var lastAdd = 0;
  /** A right-click entry: Add to an archive…, Make an archive here, Open, Extract here, Extract to a folder. */
  async function fromMenu(docs, menu) {
    var parent = (docs[0] && docs[0].parent) || null;
    if (menu === 'add' || menu === 'make-here') {
      // a fresh list, unless this continues the same selection (Windows hands a big one over in turns)
      if (menu === 'make-here' || Date.now() - lastAdd > 10000) { files = []; folders = []; $('name').value = ''; }
      if (menu === 'add') lastAdd = Date.now();
      leaveArchive();
      for (var i = 0; i < docs.length; i++) {
        var d = docs[i];
        if (d.folder) await addFolderDoc(d);
        else addFile(d.name, d.size, (d.modified || 0) * 1000, Src.ofDoc(d));
      }
      named();
      draw();
      if (menu === 'add') return null;
      // named after the one item, or after the folder holding several; beside them, "(2)" when taken
      var one = docs.length === 1 ? docs[0] : null;
      var base = cleanName(one ? (one.folder ? one.name : baseName(one.name)) : parent ? parent.name : 'Archive') || 'Archive';
      if (!parent || !folderSaving()) { $('name').value = base; return make(); }
      var taken = await namesIn(parent);
      var name = firstFree(base, function (n) { return taken.has((n + '.bfza').toLowerCase()); });
      $('name').value = name;
      return make({ folder: parent, name: name, setting: opts.setting, cut: { by: 'off' } });
    }
    var r = sortOut(await withParts(itemsOfDocs(docs.filter(function (d) { return !d.folder; })), parent));
    if (!r.archives.length) { toast('Only BloodZip archives (.bfza) can be opened or extracted', true); return null; }
    if (menu === 'open') {
      await openArchive(r.archives[0], {});
      others = r.archives.slice(1);
      drawMore();
      return cur;
    }
    for (var k = 0; k < r.archives.length; k++) {
      var arch = r.archives[k];
      try { await openArchive(arch, {}); } catch (e) { failed(new Error(arch.name + ': ' + (e && e.message || e))); continue; }
      var sub = '';
      if (menu === 'extract-folder' && parent) {
        var names = await namesIn(parent);
        sub = firstFree(cleanName(arch.name.replace(/\.bfza$/i, '')) || 'Archive', function (n) { return names.has(n.toLowerCase()); });
      }
      var res = await takeOut(cur.a.entries, { folder: parent || undefined, sub: sub });
      if (!res || res.cancelled || res.error) break;
    }
    return cur;
  }
  /** Files handed over: a right-click entry (how.menu), or plain opening. While BloodZip is working (or
   *  still taking the last ones in) they wait their turn instead of changing what is on screen. */
  var waiting = [], handling = false;
  function onOpened(docs, how) {
    if (busy || handling) {
      waiting.push([docs, how]);
      status('Waiting until the job in hand is done');
      return Promise.resolve(null);
    }
    handling = true;
    var p = how && how.menu ? fromMenu(docs || [], how.menu) : handOver(itemsOfDocs(docs), how || {});
    return Promise.resolve(p).finally(function () { handling = false; nextWaiting(); });
  }
  function nextWaiting() {
    if (busy || handling || !waiting.length) return;
    var w = waiting.shift();
    Promise.resolve(onOpened(w[0], w[1])).catch(failed);
  }

  /** A question with buttons in the page: resolves with the chosen key ('cancel' for Esc). */
  function ask(text, choices) {
    return new Promise(function (resolve) {
      var d = $('ask'), box = $('ask-buttons');
      $('ask-text').textContent = text;
      box.textContent = '';
      choices.forEach(function (c, i) {
        var b = el('button', 'bf-btn' + (i === 0 ? ' primary' : ''), c[1]);
        b.onclick = function () { d.close(); resolve(c[0]); };
        box.appendChild(b);
      });
      d.oncancel = function () { resolve('cancel'); };
      d.showModal();
    });
  }
  /** "dir/name (2).ext": the first such name not taken. */
  function freeName(path, taken) {
    var dir = parentOf(path), m = /^(.+?)(\.[^.]*)?$/.exec(leaf(path)), base = m[1], ext = m[2] || '';
    for (var k = 2; ; k++) {
      var p = (dir ? dir + '/' : '') + base + ' (' + k + ')' + ext;
      if (!taken.has(p)) return p;
    }
  }
  /** The files among `paths` already in the folder (each subfolder involved is listed once). */
  async function existing(folder, paths) {
    var dirs = [], there = new Set();
    paths.forEach(function (p) { var d = parentOf(p); if (dirs.indexOf(d) < 0) dirs.push(d); });
    await Promise.all(dirs.map(function (d) {
      return Promise.resolve(BloodFlow.files.folder.list(folder, d || undefined)).then(function (list) {
        (list || []).forEach(function (e) { if (!e.folder) there.add((d ? d + '/' : '') + e.name); });
      }, function () { /* not there yet: nothing in it */ });
    }));
    return there;
  }
  /** One file of the archive into a folder, 8 MB at a time. */
  async function writeEntry(a, e, folder, path, tick) {
    var buf = [], len = 0, fresh = true;
    async function flush() {
      var d = concat(buf, len);
      buf = []; len = 0;
      await BloodFlow.files.folder.write(folder, path, d, { append: !fresh });
      fresh = false;
    }
    await a.stream(e, async function (piece) {
      if (stopped) throw STOP;
      buf.push(piece.slice()); len += piece.length; tick(piece.length);
      if (len >= PIECE) await flush();
    });
    if (len || fresh) await flush();
  }
  async function intoFolder(a, want, opts, tick) {
    var folder = opts.folder || await Sv.folder({ title: 'Folder to take the files out into' });
    if (!folder) return { cancelled: true };
    var pre = opts.sub ? opts.sub + '/' : '', there = await existing(folder, want.map(function (e) { return pre + e.path; }));
    var clash = want.filter(function (e) { return there.has(pre + e.path); }), how = 'replace';
    if (clash.length) {
      how = await ask((clash.length === 1 ? leaf(clash[0].path) + ' is' : clash.length.toLocaleString() + ' files are') + ' already in “' + folder.name + (opts.sub ? '/' + opts.sub : '') + '”.',
        [['replace', 'Replace'], ['both', 'Keep both'], ['skip', 'Skip'], ['cancel', 'Cancel']]);
      if (how === 'cancel') return { cancelled: true };
    }
    var taken = new Set(there), n = 0, bytes = 0, skipped = 0;
    for (var i = 0; i < want.length; i++) {
      var e = want[i], path = pre + e.path;
      if (stopped) throw STOP;
      if (there.has(path) && how === 'skip') { skipped++; tick(e.size); continue; }
      if (there.has(path) && how === 'both') path = freeName(path, taken);
      taken.add(path);
      cur.writing = path;
      status('Taking out ' + e.path + (want.length > 1 ? ' (' + (i + 1).toLocaleString() + ' of ' + want.length.toLocaleString() + ')' : ''));
      await writeEntry(a, e, folder, path, tick);
      n++; bytes += e.size;
    }
    return { files: n, bytes: bytes, skipped: skipped, where: '“' + folder.name + (opts.sub ? '/' + opts.sub : '') + '”' };
  }
  /** Outside the app: one file through a save dialog, several in one .zip (stored: they are packed already). */
  async function asDownload(a, want, tick) {
    var types = function (n) { var x = n.indexOf('.') > 0 ? n.split('.').pop() : ''; return x ? [{ name: x.toUpperCase() + ' file', extensions: [x] }] : []; };
    if (want.length === 1) {
      var e = want[0];
      var r = await Sv.many([{ name: leaf(e.path), size: e.size, write: function (put) { return a.stream(e, function (p) { tick(p.length); return put(p.slice()); }); } }],
        { types: types, stop: function () { return stopped; }, warn: function (t) { toast(t, true); } });
      return r.cancelled && !r.saved.length ? { cancelled: true } : { files: 1, bytes: e.size, skipped: 0, where: '' };
    }
    var out = [], err = null, bytes = 0;
    var zip = new fflate.Zip(function (x, data) { if (x) err = x; else out.push(data); });
    var empty = cur.tree.dirs.filter(function (d) { var k = cur.tree.kids.get(d); return !k.dirs.length && !k.files.length; });
    for (var i = 0; i < want.length; i++) {
      var f = want[i];
      if (stopped) throw STOP;
      if (f.size >= 0xffffffff) throw new Error(f.path + ' is 4 GB or bigger, more than a .zip made here can carry: take it out on its own');
      var z = new fflate.ZipPassThrough(f.path);
      if (f.modified > 315532800000) z.mtime = new Date(f.modified);
      zip.add(z);
      status('Taking out ' + f.path + ' (' + (i + 1).toLocaleString() + ' of ' + want.length.toLocaleString() + ')');
      await a.stream(f, function (p) { tick(p.length); z.push(p.slice(), false); return Promise.resolve(); });
      z.push(new Uint8Array(0), true);
      bytes += f.size;
      if (err) throw err;
    }
    if (want.length === cur.a.info.files) empty.forEach(function (d) { var z = new fflate.ZipPassThrough(d + '/'); zip.add(z); z.push(new Uint8Array(0), true); });
    zip.end();
    if (err) throw err;
    var name = cur.name.replace(/\.bfza$/i, '') + '.zip', blob = new Blob(out);
    out = null;
    status('Saving ' + name);
    var d = await BloodFlow.files.saveAs(blob, { name: name, types: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    return d ? { files: want.length, bytes: bytes, skipped: 0, where: 'as ' + name } : { cancelled: true };
  }
  /** Takes files out of the open archive: into a folder (asking about names already there), or as downloads. */
  async function takeOut(list, opts) {
    opts = opts || {};
    if (busy || !cur) return null;
    var a = cur.a, want = list.filter(function (e) { return e.kind === 'file' && !e.lost; }), missing = list.filter(function (e) { return e.kind === 'file' && e.lost; }).length;
    var result = $('arch-result'), bar = $('arch-progress');
    if (!want.length) { toast(missing ? 'Those files are missing from the archive: nothing can be taken out' : 'Tick the files to take out', true); return null; }
    setBusy(true); stopped = false; cur.writing = null;
    result.textContent = ''; result.className = 'result';
    var total = want.reduce(function (t, e) { return t + e.size; }, 0), done = 0, t0 = Date.now(), res = null;
    bar.hidden = false; bar.value = 0;
    function tick(n) {
      done += n;
      bar.value = total ? done / total : 1;
    }
    try {
      res = folderSaving() ? await intoFolder(a, want, opts, tick) : await asDownload(a, want, tick);
      if (res.cancelled) { result.textContent = 'Nothing was taken out'; status('Nothing was taken out'); return res; }
      var secs = (Date.now() - t0) / 1000;
      var t = 'Took out ' + res.files.toLocaleString() + ' file' + (res.files === 1 ? '' : 's') + ' (' + kb(res.bytes) + ')' + (res.where ? ' ' + (/^as /.test(res.where) ? res.where : 'into ' + res.where) : '') +
        (res.skipped ? '; ' + res.skipped.toLocaleString() + ' already there ' + (res.skipped === 1 ? 'was' : 'were') + ' skipped' : '') +
        (missing ? '; ' + missing.toLocaleString() + ' missing file' + (missing === 1 ? ' was' : 's were') + ' left out' : '') + (secs > 2 ? ' in ' + Math.round(secs) + ' s' : '');
      result.textContent = t; result.className = 'result ok';
      status(t);
      return res;
    } catch (e) {
      var msg = e === STOP || stopped ? 'Stopped' + (cur && cur.writing ? ': ' + cur.writing + ' is not finished' : '') : (e && e.message || String(e)).replace(/^(bfza|zstd): /, '');
      result.textContent = msg; result.className = 'result bad';
      status(msg);
      return { error: msg };
    } finally {
      bar.hidden = true;
      setBusy(false);
    }
  }
  /** Reads every block back and compares it with its checksum; names the files in damaged blocks. */
  async function checkIt() {
    if (busy || !cur) return null;
    var a = cur.a, result = $('arch-result'), bar = $('arch-progress');
    setBusy(true); stopped = false;
    result.textContent = ''; result.className = 'result';
    bar.hidden = false; bar.value = 0;
    try {
      var c = await a.check(function (p) { bar.value = p.done / p.total; status('Checking block ' + p.done.toLocaleString() + ' of ' + p.total.toLocaleString()); });
      var t;
      if (c.ok) {
        t = 'Every block is fine: ' + a.blocks.length.toLocaleString() + ' block' + (a.blocks.length === 1 ? '' : 's') + ', ' + kb(a.info.raw) + ' unpacked and compared with their checksums';
        result.className = 'result ok';
      } else {
        var says = [];
        if (c.bad.length) {
          var hit = [];
          c.bad.forEach(function (n) {
            var b = a.blocks[n];
            a.entries.forEach(function (e) { if (e.kind === 'file' && e.size && e.offset < b.raw + b.size && e.offset + e.size > b.raw && hit.indexOf(e.path) < 0) hit.push(e.path); });
          });
          says.push((c.bad.length === 1 ? 'Block ' + (c.bad[0] + 1) + ' is' : c.bad.length + ' blocks are') + ' damaged' +
            (hit.length ? ': ' + hit.slice(0, 12).join(', ') + (hit.length > 12 ? ' and ' + (hit.length - 12) + ' more' : '') + (hit.length === 1 ? ' is' : ' are') + ' affected' : ''));
        } else says.push('The blocks that are there are fine');
        t = says.concat(cur.problems).join('. ');
        result.className = 'result bad';
      }
      result.textContent = t;
      status(t);
      return c;
    } catch (e) {
      failed(e);
      return null;
    } finally {
      bar.hidden = true;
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
    $('btn-open').onclick = function () {
      if (busy) return;
      BloodFlow.files.pick({ accept: ['*/*'], multiple: true, title: 'Archive to open (with all its parts, if it has them)' }).then(function (docs) { if (docs && docs.length) return handOver(itemsOfDocs(docs), {}); }).catch(failed);
    };
    $('btn-close').onclick = function () { if (busy) return; leaveArchive(); draw(); };
    $('search').oninput = function () { if (cur) drawTree(); };
    $('btn-check').onclick = function () { checkIt(); };
    $('btn-all').onclick = function () { if (cur) takeOut(cur.a.entries); };
    $('btn-ticked').onclick = function () { if (cur) takeOut(cur.a.entries.filter(function (e) { return cur.tick.has(e.path); })); };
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
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('drop');
      if (busy) return;
      var list = Array.prototype.map.call((e.dataTransfer && e.dataTransfer.files) || [], function (f) { return { name: f.name, size: f.size, modified: f.lastModified, src: Src.ofFile(f) }; });
      handOver(list, {}).catch(failed);
    });
    if (BloodFlow.files && BloodFlow.files.onOpen) BloodFlow.files.onOpen(function (docs, how) { Promise.resolve(onOpened(docs, how)).catch(failed); });
    draw();
  }
  root.__bloodzip = {
    items: function () { return files.map(function (f) { return { path: f.path, size: f.size }; }); },
    folders: function () { return folders.slice(); },
    archive: function () {
      if (!cur) return null;
      return { name: cur.name, parts: cur.parts, problems: cur.problems.slice(),
        files: cur.a.entries.filter(function (e) { return e.kind === 'file'; }).map(function (e) { return { path: e.path, size: e.size, lost: !!e.lost }; }),
        folders: cur.a.entries.filter(function (e) { return e.kind === 'folder'; }).map(function (e) { return e.path; }) };
    },
    deliver: function (docs, how) { return onOpened(docs, how); },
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
