/*!
 * BloodExtractor: takes files apart (every part of a video or sound file, every file in an
 * archive or ZIM library) and puts parts together into new files, including the lossless
 * Blood Media Multi File (.bmmf). Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var Md = root.Media, A = root.Archive, E = root.Engine, Src = root.Source, MK = root.Matroska, BM = root.BMMF, Mk = root.Make, Tm = root.Timing, Pt = root.Parts, Sv = root.Save, Tk = root.Take, G = root.Group;
  // Blood Flow Zip Archives (BloodZip): zstd and BloodFlow's dictionary, fetched when the first one opens
  var zstdOnce = null;
  A.useZstd(function () {
    if (!zstdOnce) {
      var base = new URL('.', location.href).href;
      zstdOnce = Promise.all([root.ZSTD.load(base + 'lib/zstd.wasm'), fetch(base + 'lib/bfza.dict').then(function (r) { if (!r.ok) throw new Error('lib/bfza.dict could not be loaded'); return r.arrayBuffer(); })])
        .then(function (r) {
          var z = r[0], dict = z.dictionary(new Uint8Array(r[1]));
          return { unpack: function (data, size, d) { return z.decompress(data, size, d ? dict : undefined); } };
        });
      zstdOnce.catch(function () { zstdOnce = null; });
    }
    return zstdOnce;
  });
  var VERSION = '1.4.0';
  var $ = function (id) { return document.getElementById(id); };
  // cur: the file that is shown, or the group (all files of one type)
  var files = [], groups = [], cur = null, seq = 0, busy = false, stopped = false, tray = [], chaptersFrom = -1;
  var opts = { format: 'bmmf', chapters: 'ogm', tags: 'json', excess: 'cut', saveTo: null };
  /** The folder set with Save to (a folder document, found again at start), or null: ask each time. */
  var saveFolder = null, appInfo = {};
  // any file: archives and media are taken apart, part files joined, and anything can be cut
  var ACCEPT = ['*/*'];
  var FONT = /\.(ttf|otf|ttc|woff2?)$/i;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function icon(name) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s; }
  function kb(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function status(t) { $('status').textContent = t; }
  function toast(t, err) { if (root.BloodFlow && BloodFlow.toast) BloodFlow.toast(t, err ? { kind: 'error' } : undefined); else status(t); }
  function baseName(n) { return String(n || 'file').replace(/\.[^.\/]+$/, '') || 'file'; }
  function latin(b) { return String.fromCharCode.apply(null, b); }
  function extOf(n) { var m = /\.([a-z0-9]+)$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; }
  function safe(s) { return String(s || '').replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, '_').trim() || 'part'; }
  function fmtTime(s) { if (!(s > 0)) return ''; var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = Math.floor(s % 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); }
  function setBusy(b) { busy = b; $('btn-stop').hidden = !b; document.querySelectorAll('[data-busy]').forEach(function (x) { x.disabled = b; }); trayButtons(); }

  // ------------------------------------------------------------------ opening
  function readerOf(f) {
    var src = f.src;
    return { size: f.size, read: function (a, b) { return Src.range(src, a, Math.min(b, f.size)); } };
  }
  // ------------------------------------------------------------------ parts
  /** Every part file added (name.ext.001 …, ZIP volumes .z01 …), grouped into one card per set. */
  var pool = [];
  var PART = /\.(\d{3,4}|z\d{2,})$/i;
  function gather() {
    // a .zip opened on its own that ends a set of volumes joins that set
    var zips = files.filter(function (f) { return !f.set && /\.zip$/i.test(f.name) && pool.some(function (p) { return /\.z\d{2,}$/i.test(p.name) && baseName(p.name).toLowerCase() === baseName(f.name).toLowerCase(); }); });
    zips.forEach(function (f) { closeFile(f); pool.push({ name: f.name, size: f.size, src: f.src }); });
    Pt.group(pool).sets.forEach(function (set) {
      var f = files.filter(function (x) { return x.set && x.name === set.name; })[0];
      if (f && f.set.complete) return;
      var size = 0;
      set.parts.forEach(function (p) { size += p.size; });
      if (!f) {
        f = { id: ++seq, name: set.name, size: size, li: el('li') };
        files.push(f);
        $('file-list').appendChild(f.li);
      }
      f.set = set; f.size = size; f.kind = 'parts'; f.src = null;
      if (set.complete) {
        f.src = Src.ofParts(set.name, set.parts.map(function (p) { return p.src; }));
        if (set.kind === 'zip') { var at = 0; f.disks = set.parts.map(function (p) { var d = at; at += p.size; return d; }); }
        f.kind = 'opening';
        openFile(f);
      }
      drawCard(f);
      if (!cur || cur === f) select(f);
    });
  }
  function addSource(src) {
    if (PART.test(src.name)) { pool.push({ name: src.name, size: src.size, src: src }); return Promise.resolve(); }
    var f = { id: ++seq, name: src.name, size: src.size, src: src, kind: 'opening', li: el('li') };
    files.push(f);
    $('file-list').appendChild(f.li);
    drawCard(f);
    if (!cur) select(f);
    return openFile(f);
  }
  function openFile(f) {
    f.parts = null;
    return open(f).then(function () { drawCard(f); regroup(); if (cur === f) show(f); fillChapters(); }, function (e) {
      // a file of a kind that cannot be taken apart is no error: it can still be cut into parts
      f.kind = e && e.plain ? 'plain' : 'error'; f.error = e.message || String(e); drawCard(f); regroup(); if (cur === f) show(f);
    });
  }
  function open(f) {
    return Src.head(f.src, 65536).then(function (head) {
      f.ext = extOf(f.name);
      // 7z and RAR (joined from parts) are saved whole: their unpackers' licences do not fit BloodFlow
      var sig7 = latin(head.subarray(0, 7));
      if (f.set && (/^7z\xbc\xaf\x27\x1c/.test(sig7) || /^Rar!\x1a\x07/.test(sig7))) { f.kind = 'whole'; f.wholeKind = /^7z/.test(sig7) ? '7Z' : 'RAR'; return null; }
      if (BM.sniff(head)) return openBmmf(f);
      // a video hidden behind tiny pictures (streaming sites do that): opened without them
      var hid = root.RepairHidden && root.RepairHidden.find(head);
      if (hid) return unhide(f, hid).then(function () { return Src.head(f.src, 65536); }).then(function (h) { return openMedia(f, h); });
      var ak = A.sniff(head, f.name);
      if (ak) {
        f.kind = 'archive';
        return A.open(readerOf(f), { name: f.name, disks: f.disks }).then(function (a) { f.archive = a; f.sel = new Set(); });
      }
      if (FONT.test(f.name)) { f.kind = 'font'; return null; }
      return openMedia(f, head);
    });
  }
  /** The video without the pictures in front of its pieces, as the file's new source (kept exactly). */
  function unhide(f, hid) {
    status('Taking ' + f.name + ' out from behind its pictures');
    var rd = readerOf(f), src = f.src;
    if (src.file) rd.slice = function (a, b) { return src.file.slice(a, b); };
    else if (src.bytes) rd.slice = function (a, b) { return new Blob([src.bytes.subarray(a, b)]); };
    return root.RepairHidden.clean(rd, hid).then(function (c) {
      f.hidden = { picture: hid.picture, width: hid.width, height: hid.height, pictures: c.pictures };
      f.src = Src.ofFile(new File([c.blob], f.name));
      f.size = c.blob.size;
      f.ext = { ts: 'ts', mp4: 'mp4', mkv: 'mkv', flv: 'flv' }[hid.media] || f.ext;
      status('Ready');
    });
  }
  function hiddenText(h) {
    var size = h.width && h.height ? ' (' + h.width + '×' + h.height + ')' : '';
    return (h.pictures > 1 ? 'Hidden behind tiny ' + h.picture + ' pictures' + size + ', one in front of each of its ' + h.pictures + ' pieces' : 'Hidden behind a tiny ' + h.picture + ' picture' + size) +
      ' (streaming sites do that; other players see only a picture): BloodExtractor looked past ' + (h.pictures > 1 ? 'them' : 'it');
  }
  function ffName(f, ext) { return 'in' + f.id + '.' + (ext || f.ext || 'bin'); }
  function probe(f) {
    var files0 = {}; files0[f.ffName] = f.ffInput;
    return E.run(['-hide_banner', '-i', f.ffName], files0).then(function (r) { return Md.parse(r.log); });
  }
  function openMedia(f, head) {
    f.ffName = ffName(f); f.ffInput = Src.input(f.src);
    return probe(f).then(function (info) {
      if (!info.streams.length) { var e = new Error('This is not a file BloodExtractor can take apart'); e.plain = true; throw e; }
      f.kind = 'media'; f.info = info;
      // Matroska files: attachments and chapters with all their details, straight from the file
      if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
        return MK.read(readerOf(f)).then(function (m) { f.mk = m; }, function () { /* FFmpeg's view is enough */ });
      }
    });
  }
  function openBmmf(f) {
    var rd = readerOf(f);
    return BM.read(rd).then(function (b) {
      f.bmmf = b;
      // the picture's kind is its ending, wanted before it is taken out
      return b.poster ? BM.poster(rd, b).then(function (x) { f.posterMime = x.mime; }, function () { /* named .png then */ }) : null;
    }).then(function () {
      return BM.matroskaLayout(rd);
    }).then(function (lay) {
      f.kind = 'media';
      f.ffName = ffName(f, 'mkv');
      var input = Src.input(f.src);
      f.ffInput = input instanceof Uint8Array ? { bmmf: lay, blob: new Blob([input]) } : Object.assign({ bmmf: lay }, input);
      return probe(f).then(function (info) {
        f.info = info;
        f.mk = { attachments: f.bmmf.attachments.map(function (a, i) { return { name: a.name, mime: a.mime, description: a.description, size: a.size, bmmf: i }; }) };
      });
    });
  }

  // ------------------------------------------------------------------ the file list
  function kindIcon(f) { return f.kind === 'archive' ? (f.archive && f.archive.kind === 'zim' ? 'book' : 'box') : f.kind === 'font' ? 'font' : f.kind === 'media' ? (f.info && f.info.streams.some(function (s) { return s.type === 'video' && !s.cover; }) ? 'film' : f.info && f.info.streams.some(function (s) { return s.type === 'audio'; }) ? 'sound' : 'subs') : 'file'; }
  function kindText(f) {
    var t = kindOnly(f);
    return f.set && f.set.complete ? t + ' · ' + f.set.parts.length + ' parts' : t;
  }
  function kindOnly(f) {
    if (f.kind === 'parts') {
      var m = f.set.missing;
      return 'Part' + (f.set.parts.length > 1 ? 's ' : ' ') + 'of ' + f.name + ' · ' + m.join(', ') + (m.length === 1 && !/^(the other|parts )/.test(m[0]) ? ' is missing' : ' are missing');
    }
    if (f.kind === 'whole') return f.wholeKind + ' · ' + kb(f.size);
    if (f.kind === 'plain') return (extOf(f.name).toUpperCase() || 'File') + ' · ' + kb(f.size);
    if (f.kind === 'opening') return 'Opening…';
    if (f.kind === 'error') return f.error;
    if (f.kind === 'font') return 'Font · ' + kb(f.size);
    if (f.kind === 'archive') return f.archive.kind.toUpperCase() + ' · ' + f.archive.count.toLocaleString() + ' entries · ' + kb(f.size);
    if (f.kind === 'media') { var n = Md.listed(f.info).length; return (f.bmmf ? 'BMMF' : (f.ext || f.info.container.split(',')[0]).toUpperCase()) + ' · ' + n + ' part' + (n === 1 ? '' : 's') + (f.info.duration ? ' · ' + fmtTime(f.info.duration) : '') + ' · ' + kb(f.size); }
    return kb(f.size);
  }
  function drawCard(f) {
    var li = f.li;
    li.textContent = '';
    li.className = 'fcard' + (cur === f ? ' on' : '');
    li.appendChild(icon(kindIcon(f)));
    var t = el('div');
    t.appendChild(el('div', 'n', f.name)).title = f.name;
    t.appendChild(el('div', 'k' + (f.kind === 'error' ? ' err' : ''), kindText(f)));
    li.appendChild(t);
    var rm = el('button', 'iconbtn');
    rm.title = 'Close'; rm.setAttribute('aria-label', 'Close ' + f.name);
    rm.appendChild(icon('x'));
    rm.onclick = function (e) { e.stopPropagation(); closeFile(f); };
    li.appendChild(rm);
    li.onclick = function () { select(f); };
    li.tabIndex = 0;
    li.onkeydown = function (e) { if (e.key === 'Enter') select(f); };
  }
  function select(x) { cur = x; files.forEach(drawCard); groups.forEach(drawGroup); show(x); }
  function closeFile(f) {
    if (f.set) pool = pool.filter(function (p) { return f.set.parts.indexOf(p) < 0; });
    files = files.filter(function (x) { return x !== f; });
    tray = tray.filter(function (t) { return t.file !== f; });
    f.li.remove();
    if (cur === f) { cur = files[0] || null; if (cur) select(cur); else show(null); }
    regroup();
    drawTray(); fillChapters();
  }

  // ------------------------------------------------------------------ groups: all files of one type
  function groupOf(f) { return groups.filter(function (g) { return g.files.indexOf(f) >= 0; })[0] || null; }
  /** "all 12 MKV files", "both ZIP files" */
  function allOf(g) { return (g.files.length === 2 ? 'both ' : 'all ' + g.files.length + ' ') + g.type + ' files'; }
  function upper(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  /** The cards for the types two or more open files share. What was ticked and chosen stays when files come and go. */
  function regroup() {
    groups = G.of(files).map(function (n) {
      var g = groups.filter(function (x) { return x.type === n.type && x.kind === n.kind; })[0] || { group: true, type: n.type, kind: n.kind, li: el('li'), files: [], rows: null, result: null };
      if (g.files.length !== n.files.length || n.files.some(function (f, i) { return g.files[i] !== f; })) {
        g.files = n.files; g.result = null;
        if (g.kind === 'media') g.rows = G.rows(g.files, partsOf, g.rows);
      }
      return g;
    });
    var ul = $('group-list');
    ul.textContent = '';
    ul.hidden = !groups.length;
    groups.forEach(function (g) { drawGroup(g); ul.appendChild(g.li); });
    if (!cur || !cur.group) return;
    // a group ends when only one of its files is left: that one is shown
    if (groups.indexOf(cur) < 0) select(cur.files.filter(function (f) { return files.indexOf(f) >= 0; })[0] || files[0] || null); else show(cur);
  }
  function drawGroup(g) {
    var li = g.li, t = el('div');
    li.textContent = '';
    li.className = 'fcard group' + (cur === g ? ' on' : '');
    li.appendChild(icon('stack'));
    t.appendChild(el('div', 'n', upper(allOf(g))));
    t.appendChild(el('div', 'k', g.kind === 'archive' ? 'Take everything out at once' : 'Take the same out of each'));
    li.appendChild(t);
    li.onclick = function () { select(g); };
    li.tabIndex = 0;
    li.onkeydown = function (e) { if (e.key === 'Enter') select(g); };
  }

  // ------------------------------------------------------------------ what is inside
  function show(f) {
    var c = $('content');
    $('empty').hidden = !!f;
    c.hidden = !f;
    c.textContent = '';
    if (!f) return;
    if (f.group) { groupView(f, c); return; }
    var head = el('div', 'vhead');
    head.appendChild(el('h2', '', f.name));
    if (f.set) {
      var jb = el('button', 'bf-btn small', 'Join');
      jb.id = 'btn-join'; jb.title = 'Save the parts joined as one file';
      jb.disabled = busy || !f.set.complete;
      jb.onclick = function () { join(f); };
      head.appendChild(jb);
    }
    if (f.src && f.kind !== 'opening') {
      var cb = el('button', 'bf-btn small', 'Cut into parts');
      cb.id = 'btn-cut'; cb.title = 'Save this file cut into parts';
      cb.disabled = busy;
      cb.onclick = function () { cutDialog(f); };
      head.appendChild(cb);
    }
    c.appendChild(head);
    c.appendChild(el('div', 'vmeta', kindText(f)));
    if (f.set) partsBar(f, c);
    if (f.kind === 'parts' || f.kind === 'whole') return;
    if (f.kind === 'plain') { c.appendChild(el('p', 'muted', 'BloodExtractor cannot take this kind of file apart, but it can be cut into parts: press Cut into parts.')); return; }
    if (f.kind === 'opening') return;
    if (f.kind === 'error') { c.appendChild(el('p', 'muted', 'This file cannot be taken apart: ' + f.error)); return; }
    if (f.kind === 'font') { fontView(f, c); return; }
    if (f.kind === 'archive') { archiveView(f, c); return; }
    mediaView(f, c);
  }
  function fontView(f, c) {
    c.appendChild(el('p', 'muted', 'A font. Put it together with a video, for subtitles that use it (Matroska and .bmmf keep fonts).'));
    var b = el('button', 'bf-btn');
    b.appendChild(icon('plus')); b.appendChild(el('span', '', 'Add to Put together'));
    b.onclick = function () { addToTray({ kind: 'attachment', file: f, name: f.name, mime: /otf$/i.test(f.name) ? 'font/otf' : 'font/ttf' }); };
    c.appendChild(b);
  }

  function ticker(on, label, changed) {
    var cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = !!on; cb.setAttribute('aria-label', label);
    cb.onchange = function () { changed(cb.checked); };
    return cb;
  }
  function chooser(choices, value, label, changed) {
    var sel = document.createElement('select');
    choices.forEach(function (c) { var o = el('option', '', c.label); o.value = c.id; sel.appendChild(o); });
    sel.value = value;
    sel.setAttribute('aria-label', label);
    sel.onchange = function () { changed(sel.value); };
    return sel;
  }
  function details(text, flags) {
    var d = el('div', 'd', text || '');
    if (flags && flags.length) { var fl = el('span', 'flags'); flags.forEach(function (x) { fl.appendChild(el('span', 'flag', x)); }); d.appendChild(document.createTextNode(' ')); d.appendChild(fl); }
    return d;
  }
  function partRow(part) {
    var li = el('li', 'part'), t = el('div');
    li.appendChild(ticker(part.on, 'Take out ' + part.title, function (on) { part.on = on; }));
    li.appendChild(icon(part.icon));
    t.appendChild(el('div', 't', part.title));
    t.appendChild(details(part.detail, part.flags));
    li.appendChild(t);
    li.appendChild(chooser(part.choices, part.choice, 'Format for ' + part.title, function (id) { part.choice = id; if (part.remember) { opts[part.remember] = id; save(); } }));
    var add = el('button', 'iconbtn add');
    add.title = 'Add to Put together'; add.setAttribute('aria-label', 'Add ' + part.title + ' to Put together');
    add.appendChild(icon('plus'));
    add.disabled = !part.tray;
    add.onclick = function () { if (part.tray) part.tray(); };
    li.appendChild(add);
    return li;
  }
  /** One part of all files of a group: ticked once, its type chosen once. */
  function groupRow(row, changed) {
    var li = el('li', 'part'), t = el('div'), note = el('div', 'd note', G.note(row));
    li.appendChild(ticker(row.on, 'Take out ' + row.title, function (on) { row.on = on; changed(); }));
    li.appendChild(icon(row.icon));
    t.appendChild(el('div', 't', row.title));
    t.appendChild(details(row.detail, row.flags));
    t.appendChild(note);
    li.appendChild(t);
    li.appendChild(chooser(row.choices, row.choice, 'Format for ' + row.title, function (id) { row.choice = id; note.textContent = G.note(row); changed(); }));
    li.appendChild(el('span'));
    return li;
  }
  var CONTAINERS = { 'matroska,webm': 'Matroska', 'mov,mp4,m4a,3gp,3g2,mj2': 'MP4 / QuickTime', avi: 'AVI', wav: 'WAV', mp3: 'MP3', flac: 'FLAC', ogg: 'Ogg', mpegts: 'MPEG transport stream', mpeg: 'MPEG program stream', flv: 'Flash video', asf: 'Windows Media', aiff: 'AIFF', webvtt: 'WebVTT subtitles', srt: 'SRT subtitles', ass: 'ASS subtitles', aac: 'AAC (ADTS)', w64: 'Wave64', caf: 'Core Audio', ape: "Monkey's Audio", wv: 'WavPack', tta: 'TTA', nut: 'NUT', mxf: 'MXF', ivf: 'IVF', h264: 'Bare H.264', hevc: 'Bare HEVC', sup: 'Blu-ray subtitles (.sup)' };
  function containerName(c, ext) {
    if (c === 'matroska,webm') return ext === 'webm' ? 'WebM' : ext === 'mka' ? 'Matroska sound' : ext === 'mks' ? 'Matroska subtitles' : 'Matroska';
    if (c === 'mov,mp4,m4a,3gp,3g2,mj2') return ext === 'mov' ? 'QuickTime' : ext === 'm4a' ? 'MP4 sound (.m4a)' : /^3g/.test(ext) ? '3GP' : 'MP4';
    return CONTAINERS[c] || c;
  }
  /** What a file has, as rows: made once, so ticks and formats stay while other files are looked at. */
  function partsOf(f) {
    if (f.parts) return f.parts;
    var info = f.info, parts = f.parts = [], b = f.bmmf;
    Md.listed(info).forEach(function (s) {
      var t = Md.describe(s), flags = Object.keys(s.disposition).filter(function (k) { return k !== 'attachedPic'; }).map(function (k) { return k.replace(/[A-Z]/g, function (x) { return ' ' + x.toLowerCase(); }); });
      parts.push({ kind: 'stream', s: s, title: t.title, detail: t.detail, flags: flags, icon: s.type === 'video' ? (s.cover ? 'pic' : 'film') : s.type === 'audio' ? 'sound' : s.type === 'subtitle' ? 'subs' : 'file',
        choices: Md.choices(s), on: s.type !== 'data', tray: s.cover || s.type === 'data' ? null : function () { addTrack(f, s); } });
    });
    var atts = f.mk && f.mk.attachments && f.mk.attachments.length ? f.mk.attachments.map(function (a, i) { return { a: a, i: i }; }) : info.streams.filter(function (s) { return s.type === 'attachment'; }).map(function (s) { return { s: s }; });
    atts.forEach(function (x) {
      var name = x.a ? x.a.name : x.s.filename, mime = x.a ? x.a.mime : x.s.mimetype;
      parts.push({ kind: 'attachment', att: x, name: name, mime: mime, title: (FONT.test(name) || /font/.test(mime || '') ? 'Font: ' : 'Attachment: ') + name, detail: mime + (x.a && x.a.size ? ' · ' + kb(x.a.size) : ''),
        icon: FONT.test(name) || /font/.test(mime || '') ? 'font' : /^image\//.test(mime || '') ? 'pic' : 'file', choices: [{ id: 'file', label: 'The file as it is' }], on: true,
        tray: function () { addToTray({ kind: 'attachment', file: f, name: name, mime: mime, att: x }); } });
    });
    if (b && b.poster) parts.push({ kind: 'poster', title: 'Poster picture', detail: kb(b.poster.size), icon: 'pic', choices: [{ id: 'pic', label: 'The picture as it is' }], on: true });
    if (info.chapters.length) parts.push({ kind: 'chapters', title: 'Chapters (' + info.chapters.length + ')', detail: info.chapters.slice(0, 4).map(function (x) { return x.title || fmtTime(x.start); }).join(' · ') + (info.chapters.length > 4 ? ' …' : ''), icon: 'list',
      choices: [{ id: 'ogm', label: 'Text (.txt, OGM style)' }, { id: 'xml', label: 'Matroska chapters (.xml)' }, { id: 'ffmetadata', label: 'FFmpeg metadata (.txt)' }, { id: 'cue', label: 'Cue sheet (.cue)' }, { id: 'json', label: 'JSON' }],
      choice: opts.chapters, remember: 'chapters', on: true, tray: function () { chaptersFrom = files.indexOf(f); fillChapters(); openTray(); toast('The new file gets the chapters of ' + f.name); } });
    var tagKeys = Object.keys(info.metadata);
    if (tagKeys.length || info.streams.some(function (s) { return Object.keys(s.metadata).length; })) parts.push({ kind: 'tags', title: 'Tags and information', detail: tagKeys.slice(0, 5).join(', '), icon: 'list',
      choices: [{ id: 'json', label: 'JSON (.json)' }, { id: 'txt', label: 'Text (.txt)' }], choice: opts.tags, remember: 'tags', on: false });
    parts.forEach(function (p) { if (!p.choices.some(function (c) { return c.id === p.choice; })) p.choice = p.choices[0].id; });
    return parts;
  }
  function mediaView(f, c) {
    var info = f.info, dl = el('dl', 'info'), b = f.bmmf, parts = partsOf(f), g = groupOf(f);
    var add = function (k, v) { if (!v) return; dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); };
    add('Title', (b && b.title) || info.metadata.title);
    add('Kind', b ? 'Blood Media Multi File (' + b.kind + '), version ' + b.version + (b.complete ? '' : ' — not finished (a recording that stopped): everything up to there is readable') : containerName(info.container, f.ext));
    add('Length', fmtTime(info.duration));
    if (f.hidden) add('Note', hiddenText(f.hidden));
    Object.keys(info.metadata).forEach(function (k) { if (!/^(title|encoder|major_brand|minor_version|compatible_brands|creation_time|ENCODER)$/i.test(k)) add(k, info.metadata[k]); });
    if (dl.children.length) c.appendChild(dl);
    var ul = el('ul', 'parts');
    parts.forEach(function (p) { ul.appendChild(partRow(p)); });
    c.appendChild(ul);
    var acts = el('div', 'actions');
    var go = el('button', 'bf-btn primary');
    go.appendChild(icon('out')); go.appendChild(el('span', '', 'Take out the ticked parts'));
    go.setAttribute('data-busy', '1'); go.disabled = busy;
    go.onclick = function () { takeOut(f, parts.filter(function (p) { return p.on; })); };
    acts.appendChild(go);
    if (g) acts.appendChild(groupButton('The same from ' + allOf(g), function () { G.adopt(g.rows, f); select(g); }));
    var addAll = el('button', 'bf-btn');
    addAll.appendChild(icon('plus')); addAll.appendChild(el('span', '', 'Add every track to Put together'));
    addAll.onclick = function () {
      info.streams.forEach(function (s) { if ((s.type === 'video' && !s.cover) || s.type === 'audio' || s.type === 'subtitle') addTrack(f, s, true); });
      parts.forEach(function (p) { if (p.kind === 'attachment' && p.tray) addToTray({ kind: 'attachment', file: f, name: p.name, mime: p.mime, att: p.att }, true); });
      // and its chapters, unless chapters of another file were chosen
      if (info.chapters.length && chaptersFrom < 0) { chaptersFrom = files.indexOf(f); fillChapters(); }
      openTray();
    };
    acts.appendChild(addAll);
    c.appendChild(acts);
  }
  function groupButton(text, act) {
    var b = el('button', 'bf-btn');
    b.appendChild(icon('stack')); b.appendChild(el('span', '', text));
    b.onclick = act;
    return b;
  }

  /** All files of one type: what they have in common, chosen once. */
  function groupView(g, c) {
    var n = g.files.length, head = el('div', 'vhead'), where = el('p', 'muted small'), go = el('button', 'bf-btn primary');
    head.appendChild(el('h2', '', upper(allOf(g))));
    c.appendChild(head);
    c.appendChild(el('div', 'vmeta', kb(g.files.reduce(function (t, f) { return t + f.size; }, 0)) + (g.kind === 'archive' ? '' : ' · ' + g.files.slice(0, 4).map(function (f) { return f.name; }).join(', ') + (n > 4 ? ' …' : ''))));
    go.appendChild(icon('out'));
    go.setAttribute('data-busy', '1'); go.disabled = busy;
    if (g.kind === 'archive') {
      var list = el('ul', 'glist'), left = 0;
      g.files.forEach(function (f) {
        list.appendChild(el('li', '', f.name + ' · ' + f.archive.count.toLocaleString() + (f.archive.count === 1 ? ' entry · ' : ' entries · ') + kb(f.size)));
        left += f.archive.entries.filter(function (e) { return e.note; }).length;
      });
      c.appendChild(list);
      go.appendChild(el('span', '', 'Take everything out of ' + allOf(g)));
      go.onclick = function () { unpackGroup(g); };
      where.textContent = 'Each archive gets a folder of its own.' + (left ? ' ' + left.toLocaleString() + (left === 1 ? ' entry' : ' entries') + ' cannot be read here and will be left out.' : '');
    } else {
      c.appendChild(el('p', 'muted small', 'Choose once: every file gives the same file types. What already is the type you choose stays as it is, the rest is converted.'));
      var ul = el('ul', 'parts'), tell = function () {
        var p = G.plan(g, g.rows, NAMES), k = p.jobs.length;
        where.textContent = !k ? 'Tick the parts to take out.' : k.toLocaleString() + (k === 1 ? ' file' : ' files') + (p.together ? ', all in one folder: “' + p.together + '”.' : ', in a folder for every ' + g.type + ' file.');
      };
      g.rows.forEach(function (row) { ul.appendChild(groupRow(row, tell)); });
      c.appendChild(ul);
      go.appendChild(el('span', '', 'Take out of ' + allOf(g)));
      go.onclick = function () { takeGroup(g); };
      tell();
    }
    var acts = el('div', 'actions');
    acts.appendChild(go);
    c.appendChild(acts); c.appendChild(where);
    if (g.result) {
      var res = el('div', 'gresult' + (g.result.bad ? ' bad' : '')), lines = g.result.lines, ol = el('ul');
      res.setAttribute('role', 'status');
      res.appendChild(el('div', '', g.result.text));
      lines.slice(0, 50).forEach(function (t) { ol.appendChild(el('li', '', t)); });
      if (lines.length > 50) ol.appendChild(el('li', '', '… and ' + (lines.length - 50).toLocaleString() + ' more'));
      if (lines.length) res.appendChild(ol);
      c.appendChild(res);
    }
  }

  // ------------------------------------------------------------------ taking parts out
  function partName(f, p) {
    var b = baseName(f.name);
    if (p.kind === 'attachment') return safe(p.name);
    if (p.kind === 'poster') return b + '.poster.' + ({ 'image/jpeg': 'jpg', 'image/webp': 'webp' }[f.posterMime] || 'png');
    if (p.kind === 'chapters') return b + '.chapters.' + ({ xml: 'xml', cue: 'cue', json: 'json' }[p.choice] || 'txt');
    if (p.kind === 'tags') return b + '.tags.' + p.choice;
    var s = p.s, ch = Md.choices(s).filter(function (x) { return x.id === p.choice; })[0];
    var what = s.type === 'video' ? (s.cover ? 'cover' : 'video') : s.type === 'audio' ? 'sound' : s.type === 'subtitle' ? 'subtitles' : 'part';
    var same = f.info.streams.filter(function (x) { return x.type === s.type; }).length > 1;
    return b + '.' + what + (same ? '-' + (s.index + 1) : '') + (s.language ? '-' + s.language : '') + (s.title && same ? '-' + safe(s.title).slice(0, 30) : '') + '.' + (ch ? ch.ext : 'bin');
  }
  /** One part, as bytes or a Blob; say(0..1 or -1, 'checking' or nothing) hears how far it is. */
  function partBlob(f, p, say) {
    if (p.kind === 'chapters') return Promise.resolve(new Blob([Md.chaptersAs(Object.assign({ name: f.name }, f.info), p.choice)], { type: 'text/plain' }));
    if (p.kind === 'tags') {
      var all = { file: f.info.metadata, chapters: f.info.chapters, streams: f.info.streams.map(function (s) { return { index: s.index, type: s.type, codec: s.codec, language: s.language, title: s.title, disposition: s.disposition, metadata: s.metadata }; }) };
      var text = p.choice === 'json' ? JSON.stringify(all, null, 2) : Object.keys(f.info.metadata).map(function (k) { return k + ': ' + f.info.metadata[k]; }).join('\n');
      return Promise.resolve(new Blob([text + '\n'], { type: 'text/plain' }));
    }
    if (p.kind === 'poster') return BM.poster(readerOf(f), f.bmmf).then(function (x) { return new Blob([x.data], { type: x.mime }); });
    if (p.kind === 'attachment') return attachmentBytes(f, p.att).then(function (d) { return new Blob([d], { type: p.mime }); });
    return Tk.stream(E, f, p.s, p.choice, say);
  }
  function attachmentBytes(f, x) {
    if (x.a && x.a.data) return Promise.resolve(x.a.data);
    if (x.a && x.a.bmmf !== undefined) return BM.attachment(readerOf(f), f.bmmf, x.a.bmmf);
    // FFmpeg writes attachments it knows of with -dump_attachment
    var fl = {}, out = 'att.bin';
    fl[f.ffName] = f.ffInput;
    return E.run(['-hide_banner', '-dump_attachment:' + x.s.index, out, '-i', f.ffName], fl, { read: [out] }).then(function (r) {
      if (!r.files[out]) throw new Error('The attachment could not be read');
      return r.files[out];
    });
  }
  function blobReader(b) { return { read: function (x, y) { return b.slice(x, y).arrayBuffer().then(function (a) { return new Uint8Array(a); }); } }; }
  function bytesReader(d) { var u = d instanceof Uint8Array ? d : new Uint8Array(d); return { size: u.length, read: function (x, y) { return Promise.resolve(u.subarray(x, y)); } }; }
  /** Files made here, saved: into the Save to folder (in `sub`, a folder of their own, when given), else with a dialog. */
  function saveBlobs(list, zipName, sub) {
    if (!list.length) return Promise.resolve();
    var folder = intoFolder();
    if (folder) {
      var dir = sub ? safe(sub) + '/' : '';
      return Sv.many(list.map(function (o) { return { name: dir + o.name, size: o.blob.size, write: function (put) { return Sv.pieces(blobReader(o.blob), 0, o.blob.size, put); } }; }), saveOpts(null, { folder: folder }))
        .then(function (r) { savedText(r, list.length === 1 ? list[0].name : list.length + ' files', sub); });
    }
    return saveDialog(list, zipName).then(function (name) { if (name) toast('Saved ' + name); status(name ? 'Saved ' + name : 'Not saved'); });
  }
  /** One save dialog: for the file, or for a ZIP of several. -> the name it got, null when nothing was saved */
  function saveDialog(list, zipName) {
    var one = list.length === 1;
    var p = one ? Promise.resolve({ name: bare(list[0].name), blob: list[0].blob }) : A.zip(list.map(function (x) { return { path: x.name, data: x.blob }; })).then(function (z) { return { name: zipName, blob: z }; });
    return p.then(function (o) { return saveable(o.blob).then(function (data) { return BloodFlow.files.saveAs(data, { name: o.name, types: [{ name: one ? 'File' : 'ZIP archive', extensions: [extOf(o.name) || 'bin'] }] }); }); })
      .then(function (d) { return d ? d.name : null; });
  }
  function saveable(blob) {
    // apps before 1.2.1 take bytes, not Blobs (an app not known yet counts as old)
    var p = String(appInfo.version || '0').split('.').map(Number), old = BloodFlow.inApp && (p[0] < 1 || (p[0] === 1 && (p[1] < 2 || (p[1] === 2 && (p[2] || 0) < 1))));
    return old ? blob.arrayBuffer() : Promise.resolve(blob);
  }
  var BIG = 64 << 20;
  /** Gives the memory of a big array back now and not at some later clean-up, where the browser can. */
  function release(u) { try { if (u.buffer.transfer) u.buffer.transfer(0); } catch (e) { /* later then */ } }
  /**
   * Takes things out one after another: each is made when its turn comes, saved, and let go before the next, so that
   * big files never add up in memory. One that cannot be made does not stop the others.
   * jobs = [{ path (folder/name), title (while it is made), label (what to call it afterwards), make(say) -> Promise<Blob or bytes>,
   *          own (the bytes are nobody else's: they may be thrown away once saved) }]
   * o = { ask (the title of the folder dialog; without one, things go into the Save to folder or through save dialogs),
   *       zip (its name where no folder can be written), flat (no folders inside it) }
   * Resolves as Save.many does, `saved` and `skipped` with the paths; `as`: the one file it went into with a dialog.
   */
  function takeAll(jobs, o) {
    var folder = folderOk() ? intoFolder() : null;
    function make(job) {
      status('Taking out ' + job.title);
      return job.make(function (x, stage) { status('Taking out ' + job.title + (stage ? ' · ' + stage : '') + (x >= 0 ? ' · ' + Math.round(x * 100) + '%' : '')); }).then(function (b) {
        // a big part was in FFmpeg's memory too: given back before the next one (a new FFmpeg starts in half a second)
        if ((b instanceof Blob ? b.size : b.length) > BIG) E.rest();
        return b;
      });
    }
    if (folder || (o.ask && folderOk())) {
      return Sv.folder(saveOpts(o.ask, { folder: folder })).then(function (dir) {
        if (!dir) return { saved: [], cancelled: true, skipped: [] };
        return Sv.many(jobs.map(function (job) {
          return { name: job.path, size: 0, write: function (put) {
            return make(job).then(function (b) {
              var r = b instanceof Blob ? Object.assign(blobReader(b), { size: b.size }) : bytesReader(b);
              return Sv.pieces(r, 0, r.size, put).then(function () { if (job.own && b.length > BIG) release(b); });
            },
              function (e) { throw Object.assign(new Error(e && e.message || String(e)), { skip: true }); });
          } };
        }), saveOpts(null, { folder: dir, onFile: null }));
      });
    }
    var out = [], skipped = [];
    return jobs.reduce(function (p, job) {
      return p.then(function () {
        if (stopped) return null;
        return make(job).then(function (b) { out.push({ path: job.path, name: o.flat ? bare(job.path) : job.path, blob: b instanceof Blob ? b : new Blob([b]) }); },
          function (e) { if (!stopped) skipped.push({ name: job.path, error: e && e.message || String(e) }); });
      });
    }, Promise.resolve()).then(function () {
      if (stopped) return { saved: [], stopped: true, cancelled: true, skipped: skipped };
      if (!out.length) return { saved: [], cancelled: false, skipped: skipped };
      status('Saving');
      return saveDialog(out, o.zip).then(function (name) { return { saved: name ? out.map(function (x) { return x.path; }) : [], as: name, cancelled: !name, skipped: skipped }; });
    });
  }
  function takeOut(f, parts) {
    if (busy || !parts.length) { if (!parts.length) toast('Tick the parts to take out'); return; }
    var dir = safe(outFolder(f)) + '/', used = {};
    setBusy(true); stopped = false;
    takeAll(parts.map(function (p, k) {
      return { path: dir + G.free(used, partName(f, p), true), title: p.title + (parts.length > 1 ? ' (' + (k + 1) + ' of ' + parts.length + ')' : ''), label: p.title, own: p.kind === 'stream', make: function (say) { return partBlob(f, p, say); } };
    }), { zip: baseName(f.name) + ' (parts).zip', flat: true }).then(function (r) {
      savedText(r, r.as || (r.saved.length === 1 ? bare(r.saved[0]) : r.saved.length + ' files'), outFolder(f));
    }).catch(failed).then(function () { setBusy(false); });
  }

  // ------------------------------------------------------------------ taking the same out of many files
  var NAMES = { name: partName, folder: function (f) { return safe(outFolder(f)); } };
  function takeGroup(g) {
    if (busy) return;
    var plan = G.plan(g, g.rows, NAMES), n = g.files.length;
    if (!plan.jobs.length) { toast('Tick the parts to take out'); return; }
    runGroup(g, plan.jobs.map(function (j) {
      return { path: j.path, label: j.file.name + ' · ' + j.title, title: j.file.name + ' (' + (g.files.indexOf(j.file) + 1) + ' of ' + n + '): ' + j.title, note: j.note, own: j.part.kind === 'stream', make: function (say) { return partBlob(j.file, j.part, say); } };
    }), { zip: (plan.together || n + ' ' + g.type + ' files (parts)') + '.zip', flat: !!plan.together, sub: plan.together });
  }
  function unpackGroup(g) {
    if (busy) return;
    var folders = {}, jobs = [], n = g.files.length;
    g.files.forEach(function (f, k) {
      var a = f.archive, dir = G.free(folders, safe(outFolder(f))) + '/';
      a.entries.forEach(function (e) {
        if (!e.dir && !e.note) jobs.push({ path: dir + entryName(a, e), label: f.name + ' · ' + e.path, title: f.name + ' (' + (k + 1) + ' of ' + n + '): ' + e.path, make: function () { return a.read(e); } });
      });
    });
    if (!jobs.length) { toast('There is nothing in them that can be taken out'); return; }
    runGroup(g, jobs, { zip: n + ' ' + g.type + ' files (taken out).zip' });
  }
  /** Runs a group's jobs and says in its view what became of them. */
  function runGroup(g, jobs, o) {
    setBusy(true); stopped = false; g.result = null;
    if (cur === g) show(g);
    takeAll(jobs, Object.assign({ ask: 'Folder for what comes out of ' + allOf(g) }, o)).then(function (r) {
      var labels = {}, text = savedText(r, r.saved.length.toLocaleString() + (r.saved.length === 1 ? ' file' : ' files') + (r.as ? ' as ' + r.as : ''), o.sub, true);
      jobs.forEach(function (j) { labels[j.path] = j.label; });
      var lines = r.skipped.map(function (x) { return labels[x.name] + ': ' + x.error; });
      jobs.forEach(function (j) { if (j.note && r.saved.indexOf(j.path) >= 0) lines.push(j.label + ' ' + j.note); });
      g.result = { text: text, lines: lines, bad: !!(r.failed || r.skipped.length) };
    }).catch(failed).then(function () { setBusy(false); if (cur === g) show(g); });
  }
  /** The folder of its own for what is taken out of a file: its name without the extension. */
  function outFolder(f) { var b = baseName(f.name); return b === f.name ? f.name + ' files' : b; }

  // ------------------------------------------------------------------ parts: join and cut
  function partsBar(f, c) {
    var set = f.set, box = el('div', 'partsbar');
    box.appendChild(el('div', 'muted small', 'Made of ' + set.parts.length + ' part' + (set.parts.length === 1 ? '' : 's') + ': ' + set.parts.map(function (p) { return p.name; }).join(', ')));
    if (!set.complete) {
      var add = el('button', 'bf-btn small', set.missing[0] === 'the other parts' ? 'Add the other parts' : 'Add the missing parts');
      add.onclick = function () { BloodFlow.files.pick({ accept: ['*/*'], multiple: true, title: 'The other parts of ' + f.name }).then(addDocs).catch(function (e) { toast(e.message || String(e), true); }); };
      box.appendChild(add);
    }
    if (set.uneven) box.appendChild(el('div', 'warn small', 'The parts differ in size: one of them may be damaged or from another file'));
    if (set.lastFull) box.appendChild(el('div', 'warn small', 'The last part is as big as the others: more parts may be missing'));
    if (f.kind === 'whole') box.appendChild(el('div', 'muted small', 'Joined, it is saved whole: what is inside a ' + f.wholeKind + ' archive cannot be opened in BloodFlow (the ' + f.wholeKind + ' unpacker\'s licence does not fit BloodFlow\'s GPL)'));
    c.appendChild(box);
  }
  function bare(n) { return String(n).split('/').pop(); }
  /** The folders every name is in ('' when one of them is at the top). */
  function commonDir(names) {
    var dirs = names.map(function (n) { return String(n).split('/').slice(0, -1); }), out = [];
    for (var i = 0; dirs.every(function (d) { return i < d.length && d[i] === dirs[0][i]; }); i++) out.push(dirs[0][i]);
    return out.join('/');
  }
  function saveOpts(title, extra) {
    return Object.assign({
      title: title || 'Folder to save in',
      confirm: function (names) {
        var b = names.map(bare), top = commonDir(names);
        return Promise.resolve(root.confirm((b.length === 1 ? b[0] + ' is' : b.length + ' files (' + b.slice(0, 3).join(', ') + (b.length > 3 ? ' …' : '') + ') are') + ' already in ' + (top ? '“' + top + '”' : 'that folder') + '. Replace?'));
      },
      warn: function (t) { toast(t, true); },
      saveable: saveable,
      types: function (name) { return [{ name: 'File', extensions: [extOf(name) || 'bin'] }]; },
      onFile: function (name, i, n) { status('Saving ' + name + (n > 1 ? ' (' + (i + 1).toLocaleString() + ' of ' + n.toLocaleString() + ')' : '')); },
      stop: function () { return stopped; }
    }, extra || {});
  }
  /** What became of a save, in the status line (and a toast): where it went, or why it stopped. -> the text
   *  (listed: what could not be taken out is listed elsewhere, one by one) */
  function savedText(r, what, sub, listed) {
    var where = r.folder ? ' in ' + r.folder + (sub ? ' › ' + safe(sub) : '') : '', lost = r.skipped || [], t;
    if (r.stopped) t = 'Stopped' + (r.saved.length ? ' after saving ' + r.saved.length.toLocaleString() + where : '') + (r.partial ? '; ' + bare(r.partial) + ' is not finished' : '');
    else if (r.failed) t = (r.saved.length ? 'Saved ' + r.saved.length.toLocaleString() + where + ', then ' : '') + bare(r.failed) + ' could not be saved: ' + r.error;
    else if (r.cancelled && !r.saved.length) t = 'Not saved';
    else if (!r.saved.length && lost.length) t = 'Nothing could be taken out' + (listed ? '' : ': ' + bare(lost[0].name) + ': ' + lost[0].error);
    else t = 'Saved ' + what + where + (lost.length ? '; ' + lost.length.toLocaleString() + ' could not be taken out' + (lost.length === 1 && !listed ? ': ' + bare(lost[0].name) + ': ' + lost[0].error : '') : '');
    status(t);
    if (t !== 'Not saved') toast(t, !!(r.failed || lost.length));
    return t;
  }
  function failed(e) { toast(e.message || String(e), true); status(e.message || String(e)); }
  /** The parts saved joined as one file (ZIP volumes as one ordinary ZIP). */
  function join(f) {
    var set = f.set;
    if (busy || !set.complete) return;
    setBusy(true); stopped = false;
    var rd = readerOf(f);
    var file = set.kind === 'zip' ? Pt.zipJoin(rd, f.disks).then(function (j) {
      return { name: set.name, size: j.copyTo - j.skip + j.tail.length, write: function (put) { return Sv.pieces(rd, j.skip, j.copyTo, put).then(function () { return put(j.tail); }); } };
    }) : Promise.resolve({ name: set.name, size: f.size, write: function (put) { return Sv.pieces(rd, 0, f.size, put); } });
    file.then(function (x) { return Sv.many([x], saveOpts('Folder for ' + set.name, { folder: intoFolder() })); })
      .then(function (r) { savedText(r, set.name); }, failed)
      .then(function () { setBusy(false); if (cur) show(cur); });
  }
  var cutFile = null;
  function cutChoice() {
    if ($('cut-by-count').checked) return { count: Math.floor(+$('cut-count').value) };
    var v = $('cut-size').value;
    if (v !== 'own') return { partSize: +v };
    return { partSize: Math.floor(+$('cut-own').value * { KB: 1024, MB: 1048576, GB: 1073741824 }[$('cut-unit').value]) };
  }
  function cutText() {
    var byCount = $('cut-by-count').checked, t, ok = false;
    $('cut-count').disabled = !byCount;
    $('cut-size').disabled = byCount;
    $('cut-own-row').hidden = byCount || $('cut-size').value !== 'own';
    var n = +$('cut-count').value;
    if (byCount && !(n >= 2 && n <= 999 && n === Math.floor(n))) t = 'Choose between 2 and 999 parts';
    else try { var p = Pt.plan(cutFile.size, cutChoice()); t = p.text; ok = p.count > 1; } catch (e) { t = e.message; }
    $('cut-text').textContent = t;
    $('cut-go').disabled = !ok;
  }
  function cutDialog(f) {
    cutFile = f;
    $('cut-name').textContent = f.name + ' · ' + kb(f.size);
    cutText();
    $('cut').showModal();
  }
  /** The file saved as parts name.001, .002 … (each read and written 8 MB at a time). */
  function cut() {
    var f = cutFile, plan;
    if ($('cut-go').disabled) return;
    try { plan = Pt.plan(f.size, cutChoice()); } catch (e) { toast(e.message, true); return; }
    if (plan.count < 2) return;
    $('cut').close();
    var rd = readerOf(f), names = Pt.names(f.name, plan.count);
    var list = function (dir) {
      return names.map(function (n, k) {
        var from = k * plan.partSize, to = Math.min(f.size, from + plan.partSize);
        return { name: dir + n, size: to - from, write: function (put) { return Sv.pieces(rd, from, to, put); } };
      });
    };
    // in a folder the parts get a folder of their own, a fresh one when an earlier cut left parts
    // there (an old name.003 beside two new parts would be joined with them)
    var mine = new RegExp('^' + f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.\\d{3,4}$', 'i');
    var holds = function (l) { return l.some(function (e) { return !e.folder && mine.test(e.name); }); };
    var sub = null;
    setBusy(true); stopped = false;
    var go = Sv.canWrite() ? Sv.folder(saveOpts('Folder for the parts of ' + f.name, { folder: intoFolder() })).then(function (folder) {
      if (!folder) return { saved: [], folder: null, cancelled: true };
      return Sv.subfolder(folder, safe(f.name) + ' parts', holds).then(function (s) { sub = s; return Sv.many(list(s + '/'), saveOpts(null, { folder: folder })); });
    }) : Sv.many(list(''), saveOpts(null));
    go.then(function (r) { savedText(r, r.saved.length + ' part' + (r.saved.length === 1 ? '' : 's'), sub); }, failed)
      .then(function () { setBusy(false); if (cur) show(cur); });
  }

  // ------------------------------------------------------------------ archives
  var ROW = 34;
  var MIME_EXT = { 'text/html': 'html', 'text/css': 'css', 'application/javascript': 'js', 'text/javascript': 'js', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif', 'application/pdf': 'pdf', 'text/plain': 'txt', 'application/json': 'json', 'font/woff2': 'woff2', 'audio/mpeg': 'mp3', 'video/webm': 'webm', 'video/mp4': 'mp4' };
  function entryName(a, e) {
    var p = e.path;
    if (a.kind === 'zim' && e.mime && MIME_EXT[e.mime] && !new RegExp('\\.' + MIME_EXT[e.mime] + '$', 'i').test(p)) p += '.' + MIME_EXT[e.mime];
    // a path never climbs out of the folder it is saved into
    return p.split('/').filter(function (x) { return x && x !== '.'; }).map(function (x) { return x === '..' ? '_' : safe(x); }).join('/') || 'entry';
  }
  function archiveView(f, c) {
    var a = f.archive, dl = el('dl', 'info'), add = function (k, v) { if (v) { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', String(v))); } };
    if (a.kind === 'zim') {
      add('Library', a.info.title); add('About', a.info.description); add('Language', a.info.language); add('Made by', a.info.creator); add('Published by', a.info.publisher); add('Date', a.info.date);
      add('Entries', a.count.toLocaleString()); add('ZIM version', a.info.version);
    } else {
      add('Entries', a.count.toLocaleString());
      add('Unpacked', kb(a.entries.reduce(function (t, e) { return t + (e.size || 0); }, 0)));
      if (a.kind === 'bfza') {
        add('Made with', 'BloodZip' + ({ fast: ', Fast', balanced: ', Balanced', smallest: ', Smallest' }[a.info.setting] || ''));
        if (a.info.made) add('Made', new Date(a.info.made).toLocaleString());
        if (a.info.problems.length) add('Problems', a.info.problems.join('; '));
      }
      var bad = a.entries.filter(function (e) { return e.note; }).length;
      if (bad) add('Cannot be read here', bad + ' (' + a.entries.filter(function (e) { return e.note; })[0].note + ')');
    }
    c.appendChild(dl);
    var sr = el('div', 'searchrow'), q = document.createElement('input');
    q.type = 'search'; q.className = 'search'; q.placeholder = a.kind === 'zim' ? 'Find by title, name or path' : 'Find by name';
    q.setAttribute('aria-label', 'Find entries');
    sr.appendChild(q);
    var selInfo = el('span', 'muted small');
    sr.appendChild(selInfo);
    c.appendChild(sr);
    var rows = el('div', 'rows');
    c.appendChild(rows);
    var acts = el('div', 'actions');
    var outSel = el('button', 'bf-btn primary'); outSel.appendChild(icon('out')); outSel.appendChild(el('span', '', 'Take out the ticked entries')); outSel.setAttribute('data-busy', '1');
    var outAll = el('button', 'bf-btn'); outAll.appendChild(icon('out')); outAll.appendChild(el('span', '', a.kind === 'zim' ? 'Take out everything shown' : intoFolder() ? 'Take out everything' : 'Take out everything (.zip)')); outAll.setAttribute('data-busy', '1');
    acts.appendChild(outSel); acts.appendChild(outAll);
    if (groupOf(f)) acts.appendChild(groupButton('Everything from ' + allOf(groupOf(f)), function () { select(groupOf(f)); }));
    if (a.kind !== 'zim') {
      var re = el('button', 'bf-btn'); re.appendChild(icon('box')); re.appendChild(el('span', '', 'Pack again as TAR')); re.setAttribute('data-busy', '1');
      re.onclick = function () { packAll(f, 'tar'); };
      acts.appendChild(re);
    }
    c.appendChild(acts);
    // the entries shown: all of them (in pages for ZIM) or what the search found
    var shown = { list: null, total: a.count }, pages = {};
    function getRows(from, n) {
      if (shown.list) return Promise.resolve(shown.list.slice(from, from + n));
      var p0 = Math.floor(from / 200), p1 = Math.floor((from + n - 1) / 200), need = [];
      for (var p = p0; p <= p1; p++) if (!pages[p]) need.push(p);
      return Promise.all(need.map(function (p) { return a.list(p * 200, 200).then(function (l) { pages[p] = l; }); })).then(function () {
        var out = [];
        for (var i = from; i < Math.min(from + n, shown.total); i++) { var pg = pages[Math.floor(i / 200)]; if (pg) out.push(pg[i % 200]); }
        return out;
      });
    }
    function counts() { selInfo.textContent = f.sel.size ? f.sel.size.toLocaleString() + ' ticked' : ''; }
    var drawTimer = 0;
    function drawRows() {
      var view = $('view'), top = Math.max(0, view.scrollTop - rows.offsetTop), h = view.clientHeight;
      var first = Math.max(0, Math.floor(top / ROW) - 5), n = Math.ceil(h / ROW) + 10;
      rows.style.height = Math.max(ROW, shown.total * ROW) + 'px';
      getRows(first, n).then(function (list) {
        rows.textContent = '';
        list.forEach(function (e, k) {
          if (!e) return;
          var r = el('div', 'row' + (e.dir ? ' dir' : ''));
          r.style.top = (first + k) * ROW + 'px';
          var cb = document.createElement('input');
          cb.type = 'checkbox'; cb.checked = f.sel.has(e.index); cb.disabled = !!(e.dir || e.note); cb.setAttribute('aria-label', 'Tick ' + e.path);
          cb.onchange = function () { if (cb.checked) f.sel.add(e.index); else f.sel.delete(e.index); counts(); };
          r.appendChild(cb);
          var p = el('div', 'p', e.path + (e.link ? ' → ' + e.link : '') + (e.title && e.title !== e.url && a.kind === 'zim' ? ' — ' + e.title : ''));
          p.title = e.path;
          r.appendChild(p);
          r.appendChild(el('div', 's' + (e.note ? ' note' : ''), e.note ? e.note : e.redirect !== undefined ? 'redirect' : e.dir || e.size === undefined ? '' : kb(e.size)));
          r.appendChild(el('div', 'm', e.time ? new Date(e.time).toLocaleDateString() : e.redirect === undefined ? (e.mime || '') : ''));
          rows.appendChild(r);
        });
      });
    }
    $('view').onscroll = function () { clearTimeout(drawTimer); drawTimer = setTimeout(drawRows, 30); };
    var qt = 0;
    q.oninput = function () {
      clearTimeout(qt);
      qt = setTimeout(function () {
        var v = q.value.trim();
        if (!v) { shown.list = null; shown.total = a.count; drawRows(); return; }
        a.search(v, 5000).then(function (l) { shown.list = l; shown.total = l.length; drawRows(); });
      }, 200);
    };
    outSel.onclick = function () { extractEntries(f, Array.from(f.sel)); };
    outAll.onclick = function () {
      if (shown.list) { extractEntries(f, shown.list.filter(function (e) { return !e.dir && !e.note; }).map(function (e) { return e.index; })); return; }
      if (a.kind === 'zim' && a.count > 20000 && !confirm('This library has ' + a.count.toLocaleString() + ' entries. Taking out everything makes a very large .zip and takes a long time. Go on?')) return;
      var idx = [];
      for (var i = 0; i < a.count; i++) idx.push(i);
      extractEntries(f, idx);
    };
    counts();
    setTimeout(drawRows, 0);
  }
  function entriesAt(a, idx) {
    if (a.entries) return Promise.resolve(idx.map(function (i) { return a.entries[i]; }));
    // ZIM: in runs of neighbours
    idx = idx.slice().sort(function (x, y) { return x - y; });
    var out = [], i = 0;
    function next() {
      if (i >= idx.length) return Promise.resolve(out);
      var s = idx[i], e = s;
      while (i + 1 < idx.length && idx[i + 1] === e + 1 && e - s < 199) { i++; e++; }
      i++;
      return a.list(s, e - s + 1).then(function (l) { out = out.concat(l); return next(); });
    }
    return next();
  }
  function extractEntries(f, idx) {
    if (busy) return;
    if (!idx.length) { toast('Tick the entries to take out'); return; }
    var a = f.archive, folder = intoFolder();
    setBusy(true); stopped = false;
    entriesAt(a, idx).then(function (list) {
      list = list.filter(function (e) { return e && !e.dir && !e.note && !(a.kind === 'zim' && e.redirect !== undefined && list.length > 1); });
      if (folder) {
        // straight into the Save to folder, one entry at a time (nothing is gathered in memory)
        var dir = safe(outFolder(f)) + '/';
        return Sv.many(list.map(function (e) {
          return { name: dir + entryName(a, e), size: e.size || 0, write: function (put) { return a.read(e).then(function (d) { var r = bytesReader(d); return Sv.pieces(r, 0, r.size, put); }); } };
        }), saveOpts(null, { folder: folder })).then(function (r) { savedText(r, r.saved.length.toLocaleString() + (r.saved.length === 1 ? ' entry' : ' entries'), outFolder(f)); });
      }
      var out = [], k = 0;
      return list.reduce(function (p, e) {
        return p.then(function () {
          if (stopped) return;
          if (++k % 25 === 0 || list.length < 50) status('Taking out ' + k.toLocaleString() + ' of ' + list.length.toLocaleString() + ': ' + e.path);
          return a.read(e).then(function (d) { out.push({ name: entryName(a, e), blob: new Blob([d], { type: e.mime || '' }), time: e.time }); });
        });
      }, Promise.resolve()).then(function () {
        if (stopped) { status('Stopped'); return; }
        if (out.length === 1) out[0].name = out[0].name.split('/').pop();
        return saveBlobs(out, baseName(f.name) + ' (taken out).zip');
      });
    }).catch(failed).then(function () { setBusy(false); });
  }
  function packAll(f, kind) {
    if (busy) return;
    var a = f.archive;
    setBusy(true);
    var list = a.entries.filter(function (e) { return !e.note && !e.link; }), files0 = [];
    list.reduce(function (p, e) {
      return p.then(function () { if (e.dir) { files0.push({ path: e.path.replace(/\/?$/, '/'), data: new Uint8Array(0), dir: true, time: e.time }); return; } return a.read(e).then(function (d) { files0.push({ path: e.path, data: d, time: e.time }); }); });
    }, Promise.resolve()).then(function () {
      return kind === 'tar' ? A.tar(files0.filter(function (x) { return !x.dir || true; })) : A.zip(files0.filter(function (x) { return !x.dir; }));
    }).then(function (blob) {
      return saveBlobs([{ name: baseName(f.name).replace(/\.tar$/i, '') + '.' + kind, blob: blob }]);
    }).catch(failed).then(function () { setBusy(false); });
  }

  // ------------------------------------------------------------------ putting together
  function save() { if (root.BloodFlow && BloodFlow.storage) BloodFlow.storage.set('options', opts).catch(function () { /* not kept */ }); }
  function addTrack(f, s, quiet) {
    if (tray.some(function (t) { return t.kind === 'track' && t.file === f && t.stream === s; })) { if (!quiet) toast('That part is in Put together already'); return; }
    var d = s.disposition || {};
    addToTray({ kind: 'track', file: f, stream: s, title: s.title || '', language: s.language || '', delay: 0, speed: 1, keepPitch: false,
      flags: { default: !!d.default, forced: !!d.forced, comment: !!d.comment, hearingImpaired: !!d.hearingImpaired, visualImpaired: !!d.visualImpaired, original: !!d.original, lyrics: !!d.lyrics } }, quiet);
  }
  function addToTray(item, quiet) {
    if (item.kind === 'attachment' && tray.some(function (t) { return t.kind === 'attachment' && t.file === item.file && t.name === item.name; })) { if (!quiet) toast('That part is in Put together already'); return; }
    tray.push(item);
    drawTray();
    if (!quiet) { openTray(); toast('Added to Put together'); }
  }
  function openTray() { $('tray').hidden = false; $('btn-tray').setAttribute('aria-pressed', 'true'); }
  function fillChapters() {
    var sel = $('t-chapters'), v = String(chaptersFrom);
    sel.textContent = '';
    var none = el('option', '', 'None'); none.value = '-1'; sel.appendChild(none);
    files.forEach(function (f, i) { if (f.kind === 'media' && f.info.chapters.length) { var o = el('option', '', f.name + ' (' + f.info.chapters.length + ')'); o.value = String(i); sel.appendChild(o); } });
    sel.value = v;
    if (sel.value !== v) { sel.value = '-1'; chaptersFrom = -1; }
  }
  function trayButtons() { $('btn-merge').disabled = busy || !tray.some(function (t) { return t.kind === 'track'; }); }
  /** The video the others are lined up against: the first video track (not a cover picture). */
  function refVideo() { return tray.filter(function (t) { return t.kind === 'track' && t.stream.type === 'video' && !t.stream.cover; })[0] || null; }
  function drawTray() {
    var ol = $('tray-list');
    ol.textContent = '';
    $('tray-count').hidden = !tray.length;
    $('tray-count').textContent = String(tray.length);
    $('tray-hint').hidden = tray.length > 0;
    var ref = refVideo();
    $('t-excess-field').hidden = !ref;
    tray.forEach(function (t, i) {
      var li = el('li', 'titem'), top = el('div', 'top2');
      var name = t.kind === 'track' ? Md.describe(t.stream).title + ' — ' + t.file.name : (/font/.test(t.mime || '') || FONT.test(t.name) ? 'Font: ' : 'Attachment: ') + t.name;
      top.appendChild(icon(t.kind === 'track' ? (t.stream.type === 'video' ? 'film' : t.stream.type === 'audio' ? 'sound' : 'subs') : 'font'));
      top.appendChild(el('span', 't', name));
      [['up', -1], ['down', 1]].forEach(function (d) {
        var b = el('button', 'iconbtn'); b.title = d[0] === 'up' ? 'Earlier' : 'Later'; b.appendChild(icon(d[0]));
        b.disabled = (d[1] < 0 && !i) || (d[1] > 0 && i === tray.length - 1);
        b.onclick = function () { var j = i + d[1]; var x = tray[i]; tray[i] = tray[j]; tray[j] = x; drawTray(); };
        top.appendChild(b);
      });
      var rm = el('button', 'iconbtn'); rm.title = 'Remove'; rm.appendChild(icon('x'));
      rm.onclick = function () { tray.splice(i, 1); drawTray(); };
      top.appendChild(rm);
      li.appendChild(top);
      if (t.kind === 'track') {
        var g = el('div', 'grid');
        var ti = document.createElement('input'); ti.type = 'text'; ti.value = t.title; ti.placeholder = 'Name'; ti.setAttribute('aria-label', 'Name of the track');
        ti.oninput = function () { t.title = ti.value; };
        var la = document.createElement('input'); la.type = 'text'; la.value = t.language; la.placeholder = 'Language'; la.setAttribute('aria-label', 'Language (eng, deu, jpn …)'); la.maxLength = 12;
        la.oninput = function () { t.language = la.value.trim(); };
        g.appendChild(ti); g.appendChild(la);
        li.appendChild(g);
        var ch = el('div', 'checks'), FL = [['default', 'Default'], ['forced', 'Forced'], ['comment', 'Commentary'], ['hearingImpaired', 'For the hard of hearing'], ['visualImpaired', 'Audio description'], ['original', 'Original language']];
        var asB = $('t-format').value === 'bmmf';
        // roles only a .bmmf keeps: subtitles that are a song's words, the part of the music a sound track is
        if (asB && t.stream.type === 'subtitle') FL.push(['lyrics', 'Lyrics']);
        FL.forEach(function (x) {
          var l = el('label'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!t.flags[x[0]];
          cb.onchange = function () { t.flags[x[0]] = cb.checked; };
          l.appendChild(cb); l.appendChild(document.createTextNode(x[1])); ch.appendChild(l);
        });
        // sound and subtitles start where they are lined up against the video; other videos keep a delay
        var timed = t.stream.type === 'audio' || t.stream.type === 'subtitle';
        if (timed || t !== ref) {
          var dl = el('label'), dv = document.createElement('input');
          dv.type = 'text'; dv.inputMode = 'decimal'; dv.className = timed ? 'start' : 'delay'; dv.value = t.delay ? String(t.delay) : ''; dv.placeholder = '0'; dv.style.width = '4.5rem';
          dv.onchange = function () { var v = parseFloat(dv.value.replace(',', '.').replace(/\s/g, '')); t.delay = isFinite(v) ? v : 0; };
          dl.appendChild(document.createTextNode(timed ? 'Start (s) ' : 'Delay (s) ')); dl.appendChild(dv); ch.appendChild(dl);
        }
        // moved and sped up or slowed down while watching and listening (js/lineup.js)
        if (timed && ref) {
          var lb = el('button', 'bf-btn lineup'); lb.type = 'button'; lb.setAttribute('data-busy', ''); lb.disabled = busy;
          lb.appendChild(icon('lineup')); lb.appendChild(el('span', '', 'Line up'));
          lb.onclick = function () {
            root.LineUp.open({ engine: E, dialog: $('lineup'),
              video: { file: ref.file, stream: ref.stream, title: Md.describe(ref.stream).title + ' — ' + ref.file.name },
              track: { file: t.file, stream: t.stream, title: (t.title || Md.describe(t.stream).title) + ' — ' + t.file.name, start: t.delay || 0, speed: t.speed || 1, keepPitch: !!t.keepPitch } })
              .then(function (r) { if (r) { t.delay = r.start; t.speed = r.speed; t.keepPitch = r.keepPitch; drawTray(); } });
          };
          ch.appendChild(lb);
          if ((t.speed || 1) !== 1) ch.appendChild(el('span', 'muted small', 'Speed ' + +((t.speed || 1) * 100).toFixed(3) + ' %' + (t.keepPitch && t.stream.type === 'audio' ? ', pitch kept' : '')));
        }
        if (asB && t.stream.type === 'audio') {
          var sl = el('label'), ss = document.createElement('select');
          [['', 'All of it'], ['vocals', 'Vocals'], ['instrumental', 'Instrumental'], ['drums', 'Drums'], ['bass', 'Bass'], ['other', 'Another part']].forEach(function (o) {
            var op = el('option', '', o[1]); op.value = o[0]; ss.appendChild(op);
          });
          ss.value = t.stem || ''; ss.setAttribute('aria-label', 'Which part of the music this is');
          ss.onchange = function () { t.stem = ss.value; };
          sl.appendChild(document.createTextNode('Music part ')); sl.appendChild(ss); ch.appendChild(sl);
        }
        li.appendChild(ch);
      }
      ol.appendChild(li);
    });
    formatNote();
    trayButtons();
  }
  function formatNote() {
    var f = $('t-format').value, n = '';
    if (f === 'bmmf') n = 'Everything is kept exactly; uncompressed or lossless pictures and sound are packed as small as they can be without losing anything. Fonts, chapters, names and languages are kept.';
    if (f === 'mp4') n = 'Sound MP4 cannot hold (WAV, TrueHD, FLAC …) becomes AAC; subtitles become MP4 text subtitles; fonts are left out.';
    if (f === 'mov') n = 'Sound QuickTime cannot hold (TrueHD, FLAC, Opus …) becomes ALAC, without loss; subtitles become MP4 text subtitles; fonts are left out.';
    if (f === 'webm') n = 'Only VP8, VP9 or AV1 video can go in; sound becomes Opus (Opus and Vorbis stay as they are), subtitles become WebVTT; fonts are left out.';
    if (f === 'mkv') n = 'Every kind of part fits: several sound and subtitle tracks, fonts, chapters.';
    $('t-format-note').textContent = n;
  }
  function merge() {
    if (busy) return;
    var tracks = tray.filter(function (t) { return t.kind === 'track'; });
    if (!tracks.length) { toast('Add at least one video, sound or subtitle track'); return; }
    var format = $('t-format').value, ffFiles = {}, infos = [], plan = null, prep = null;
    var items = tracks.map(function (t) { return { file: t.file, stream: t.stream, title: t.title, language: t.language, flags: t.flags, stem: t.stem || '', start: t.delay || 0, speed: t.speed || 1, keepPitch: !!t.keepPitch }; });
    var res = $('t-result');
    res.className = 'result'; res.textContent = '';
    var prog = el('progress'); prog.max = 1; res.appendChild(prog);
    var line = el('div', 'muted', 'Getting the parts ready');
    res.appendChild(line);
    setBusy(true); stopped = false; lastResult = null;
    var atts = tray.filter(function (t) { return t.kind === 'attachment'; });
    // where every part goes, what is cut or kept, and the pieces that need it (js/timing.js)
    Tm.prepare(E, items, { container: format, excess: refVideo() ? $('t-excess').value : 'keep', chapters: chaptersFrom >= 0 && files[chaptersFrom] ? files[chaptersFrom] : null }).then(function (p) {
      prep = p; ffFiles = p.files; infos = p.infos;
      plan = { inputs: p.inputs, container: format === 'bmmf' ? 'mkv' : format, out: 'out.' + (format === 'bmmf' ? 'mkv' : format), title: $('t-title').value.trim() || undefined,
        tracks: p.tracks, attachments: [], chaptersFrom: p.chaptersFrom, chaptersDelay: p.chaptersDelay, metadataFrom: p.metadataFrom };
      if (!plan.tracks.length) throw new Error('every part is outside the video');
      // players start with the default tracks: when none of a kind is marked, the first video and the first sound are
      ['video', 'audio'].forEach(function (type) {
        var list = plan.tracks.filter(function (t) { return t.type === type; });
        if (list.length && !list.some(function (t) { return t.flags.default; })) list[0].flags = Object.assign({}, list[0].flags, { default: true });
      });
    }).then(function () {
      return atts.reduce(function (p, t, k) {
        return p.then(function () {
          var bytes = t.att ? attachmentBytes(t.file, t.att) : Src.bytes(t.file.src);
          return bytes.then(function (d) { var n = 'att' + k + '.' + (extOf(t.name) || 'bin'); ffFiles[n] = d instanceof Uint8Array ? d : new Uint8Array(d); plan.attachments.push({ name: n, filename: t.name, mime: t.mime || 'application/octet-stream' }); });
        });
      }, Promise.resolve());
    }).then(function () {
      var dur = Math.max.apply(null, tracks.map(function (t) { return t.file.info.duration || 0; }));
      var onProgress = function (x) { if (x >= 0) prog.value = x; else prog.removeAttribute('value'); };
      if (format === 'bmmf') {
        var roles = {};
        plan.tracks.forEach(function (t, k) {
          var r = {};
          if (t.type === 'subtitle' && t.flags.lyrics) r.lyrics = true;
          if (t.type === 'audio' && t.stem) r.stem = t.stem;
          if (Object.keys(r).length) roles[k] = r;
        });
        return Mk.bmmf({ engine: E, inputs: ffFiles, plan: plan, infos: infos, roles: roles, duration: dur, onProgress: onProgress, onStage: function (t) { line.textContent = t; status(t); } }).then(function (r) {
          return { blob: new Blob([r.bytes], { type: 'application/x-bmmf' }), name: (plan.title ? safe(plan.title) : baseName(tracks[0].file.name)) + '.bmmf', report: prep.report.concat(r.report) };
        });
      }
      var m = Md.merge(plan);
      line.textContent = 'Putting the parts together';
      return E.run(m.args, ffFiles, { read: [m.out], duration: dur, onProgress: onProgress }).then(function (r) {
        var b = r.files[m.out];
        if (r.code !== 0 || !b || !b.length) throw new Error(E.lastError(r.log) || 'FFmpeg could not put these parts together');
        var report = prep.report.slice();
        if (atts.length && format !== 'mkv') report.push('Fonts and other attachments are left out: ' + format.toUpperCase() + ' cannot hold them');
        return { blob: new Blob([b]), name: (plan.title ? safe(plan.title) : baseName(tracks[0].file.name)) + ' (together).' + format, report: report };
      });
    }).then(function (o) {
      setBusy(false);
      res.textContent = '';
      res.className = 'result ok';
      res.appendChild(el('div', '', '→ ' + o.name + ' · ' + kb(o.blob.size)));
      if (o.report.length) { var ul = el('ul'); o.report.forEach(function (t) { ul.appendChild(el('li', '', t)); }); res.appendChild(ul); }
      var sv = el('button', 'bf-btn'); sv.appendChild(icon('out')); sv.appendChild(el('span', '', 'Save'));
      sv.setAttribute('data-busy', '1');
      sv.onclick = function () {
        if (busy) return;
        setBusy(true); stopped = false;
        saveBlobs([{ name: o.name, blob: o.blob }]).catch(failed).then(function () { setBusy(false); });
      };
      res.appendChild(sv);
      status('Ready: ' + o.name);
      lastResult = o;
    }).catch(function (e) {
      setBusy(false);
      res.className = 'result bad';
      res.textContent = stopped ? 'Stopped' : 'Not put together: ' + (e.message || e);
    });
  }
  var lastResult = null;

  // ------------------------------------------------------------------ Save to
  function folderOk() { return Sv.canWrite() && appInfo.platform !== 'ios'; }
  function intoFolder() { return saveFolder && Sv.canWrite() ? saveFolder : null; }
  function drawSaveTo() {
    var ok = folderOk();
    $('saveto-label').textContent = 'Save to: ' + (saveFolder ? saveFolder.name : 'ask each time');
    $('btn-saveto').title = saveFolder ? 'Saving into ' + (saveFolder.path || saveFolder.name) : 'Where BloodExtractor saves';
    $('saveto-now').textContent = saveFolder ? 'Into ' + (saveFolder.path || saveFolder.name) : 'Asks each time';
    $('saveto-pick').disabled = !ok;
    $('saveto-ask').disabled = !saveFolder;
    $('saveto-why').hidden = ok;
    $('saveto-why').textContent = appInfo.platform === 'ios' ? 'Folders cannot be chosen on iPhone and iPad: each file gets its own save dialog.'
      : 'Saving into a folder needs BloodFlow 1.2.8 or later: here each file gets its own save dialog.';
  }
  /** Set (or with null clear) the Save to folder; the app keeps it for the next start. */
  function setSaveTo(doc) {
    var old = saveFolder;
    saveFolder = doc;
    opts.saveTo = doc ? { name: doc.name, path: doc.path || null } : null;
    save();
    drawSaveTo();
    if (cur && !busy) show(cur);
    var same = old && doc && old.path && old.path === doc.path;
    return (old && !same ? BloodFlow.files.forget(old).catch(function () { /* already let go */ }) : Promise.resolve())
      .then(function () { return doc ? BloodFlow.files.remember(doc).catch(function () { /* kept for this run only */ }) : null; });
  }
  function pickSaveTo() {
    BloodFlow.files.pick({ folder: true, multiple: false, title: 'Folder BloodExtractor saves into' })
      .then(function (list) { if (list && list[0]) return setSaveTo(list[0]); })
      .catch(function (e) { toast(e.message || String(e), true); });
  }
  /** At start: the folder set last time, among the folders the app kept for BloodExtractor. */
  function findSaveTo() {
    var want = opts.saveTo;
    if (!want || !folderOk() || !BloodFlow.files.remembered) return Promise.resolve();
    return BloodFlow.files.remembered().then(function (list) {
      var d = (list || []).filter(function (x) { return x.folder && (want.path ? x.path === want.path : x.name === want.name); })[0];
      if (d) { saveFolder = d; drawSaveTo(); if (cur && !busy) show(cur); return; }
      opts.saveTo = null; save(); drawSaveTo();
      status('The folder set with Save to (' + want.name + ') is not there any more: BloodExtractor asks again');
    }).catch(function () { /* asks each time */ });
  }

  // ------------------------------------------------------------------ start
  function addDocs(docs) { return (docs || []).reduce(function (p, d) { return p.then(function () { return addSource(Src.ofDoc(d)); }); }, Promise.resolve()).then(gather); }
  function addFiles(list) { return Array.prototype.reduce.call(list || [], function (p, f) { return p.then(function () { return addSource(Src.ofFile(f)); }); }, Promise.resolve()).then(gather); }
  function setup() {
    $('btn-add').onclick = function () { BloodFlow.files.pick({ accept: ACCEPT, multiple: true, title: 'Files to take apart, join or cut' }).then(addDocs).catch(function (e) { toast(e.message || String(e), true); }); };
    ['cut-by-size', 'cut-by-count', 'cut-size', 'cut-unit'].forEach(function (id) { $(id).onchange = cutText; });
    ['cut-count', 'cut-own'].forEach(function (id) { $(id).oninput = cutText; });
    $('cut-go').onclick = cut;
    $('cut-cancel').onclick = function () { $('cut').close(); };
    $('btn-stop').onclick = function () { stopped = true; E.cancel(); status('Stopped'); };
    $('btn-saveto').onclick = function () { drawSaveTo(); $('saveto').showModal(); };
    $('saveto-pick').onclick = pickSaveTo;
    $('saveto-ask').onclick = function () { setSaveTo(null); };
    $('saveto-close').onclick = function () { $('saveto').close(); };
    drawSaveTo();
    $('btn-tray').onclick = function () { var open = $('tray').hidden; $('tray').hidden = !open; $('btn-tray').setAttribute('aria-pressed', String(open)); };
    $('tray-close').onclick = function () { $('tray').hidden = true; $('btn-tray').setAttribute('aria-pressed', 'false'); };
    $('t-format').value = opts.format;
    $('t-format').onchange = function () { opts.format = this.value; save(); drawTray(); };
    $('t-chapters').onchange = function () { chaptersFrom = +this.value; };
    $('t-excess').value = opts.excess === 'keep' ? 'keep' : 'cut';
    $('t-excess').onchange = function () { opts.excess = this.value; save(); };
    $('btn-merge').onclick = merge;
    var drop = $('drop');
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('drop'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('drop'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('drop'); addFiles(e.dataTransfer && e.dataTransfer.files); });
    if (BloodFlow.files && BloodFlow.files.onOpen) BloodFlow.files.onOpen(addDocs);
    drawTray(); formatNote();
  }
  root.__bloodextractor = { files: function () { return files; }, groups: function () { return groups; }, tray: function () { return tray; }, add: function (name, bytes) { return addSource(Src.ofBytes(name, bytes)); }, addFiles: addFiles,
    select: function (i) { select(files[i]); }, takeOut: takeOut, merge: merge, busy: function () { return busy; }, result: function () { return lastResult; }, saveFolder: function () { return saveFolder; }, version: VERSION };

  BloodFlow.ready().then(function () {
    return Promise.all([
      Promise.resolve(BloodFlow.storage.get('options', null)).then(function (o) { if (o) Object.assign(opts, o); }),
      Promise.resolve(BloodFlow.app ? BloodFlow.app() : null).then(function (a) { appInfo = a || {}; }, function () { /* unknown */ })
    ]);
  }).catch(function () { /* defaults */ }).then(function () { setup(); return findSaveTo(); });
})(typeof self !== 'undefined' ? self : this);
