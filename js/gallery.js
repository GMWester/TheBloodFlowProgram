/*!
 * BleedingGallery: photos, videos, music, 3D models and drawings from the phone's library,
 * standard folders and folders you add, in one grid grouped by month. Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var GA = { sources: [], items: [], shown: [], filter: 'all', query: '', sort: 'new', size: 150 };
  var $ = function (id) { return document.getElementById(id); };
  function toast(t, err) { BloodFlow.toast(t, err ? { kind: 'error' } : undefined); }
  GA.toast = toast;

  // ------------------------------------------------------------------ kinds
  var WEB_IMAGE = { png: 1, apng: 1, jpg: 1, jpeg: 1, jpe: 1, jfif: 1, gif: 1, webp: 1, bmp: 1, dib: 1, ico: 1, cur: 1, svg: 1, avif: 1 };
  /** File extension; "Drawing.bgsi.png" (saved so phones show the picture) counts as bgsi. */
  GA.ext = function (name) {
    var n = String(name || '').toLowerCase();
    var w = /.\.(bgsi|bgmm|bmproj)\.png$/.exec(n);
    if (w) return w[1];
    var m = /\.([^.\/\\]+)$/.exec(n);
    return m ? m[1] : '';
  };
  /** photo | video | audio | model | drawing */
  var VIDEO_EXT = { mp4: 1, m4v: 1, mov: 1, qt: 1, webm: 1, mkv: 1, avi: 1, ogv: 1, '3gp': 1, '3g2': 1, wmv: 1, asf: 1, flv: 1, f4v: 1, mpg: 1, mpeg: 1, mpe: 1, m1v: 1, m2v: 1, ts: 1, m2ts: 1, mts: 1, vob: 1, divx: 1, mxf: 1,
    rm: 1, rmvb: 1, dv: 1, ivf: 1, y4m: 1, nut: 1, bik: 1, smk: 1, wtv: 1, gxf: 1, h264: 1, h265: 1, hevc: 1, mjpeg: 1, mjpg: 1 };
  var AUDIO_EXT = { mp3: 1, m4a: 1, aac: 1, ogg: 1, oga: 1, opus: 1, wav: 1, flac: 1, weba: 1, wma: 1, aif: 1, aiff: 1, amr: 1, caf: 1, mid: 1, midi: 1, ac3: 1, eac3: 1, ec3: 1, dts: 1, thd: 1, mlp: 1, mka: 1, wv: 1, ape: 1, tta: 1, ra: 1, w64: 1, dsf: 1, xwma: 1, spx: 1, au: 1 };
  GA.AUDIO_EXT = AUDIO_EXT;
  // videos and sound that BloodFlow before 1.2.4 does not know as such by name: asked for by extension
  var EXTRA_MEDIA = ['ec3', 'thd', 'mlp', 'weba', 'ra', 'w64', 'dsf', 'xwma', 'nut', 'bik', 'smk', 'wtv', 'gxf', 'bmmf'];
  // subtitle and lyrics files: not shown, but offered with the videos and music named like them
  var SUBTITLE_EXT = { srt: 1, ass: 1, ssa: 1, vtt: 1, lrc: 1 };
  GA.SUBTITLE_EXT = SUBTITLE_EXT;
  GA.kindOf = function (it) {
    var e = it.ext;
    if (e === 'bmproj') return 'project';
    // Blood Media Multi Files: videos, or sound (with lyrics …) that BloodFlow's own player shows
    if (e === 'bmmf') return 'video';
    if (e === 'bgsi' || e === 'svg' || e === 'svgz') return 'drawing';
    if (e === 'bgmm' || it.kind === 'model' || (root.Model3D && root.Model3D.handles(e))) return 'model';
    // a kind that is not a medium (text/vnd.trolltech.linguist for .ts …) does not count
    var media = it.kind === 'image' || it.kind === 'video' || it.kind === 'audio' || it.kind === 'model';
    if (it.kind === 'video' || (!media && VIDEO_EXT[e])) return 'video';
    if (it.kind === 'audio' || (!media && AUDIO_EXT[e])) return 'audio';
    return 'photo';
  };
  /** Files the gallery can show (not material libraries and other 3D formats it cannot read). */
  GA.showable = function (it) { return it.type !== 'model' || it.ext === 'bgmm' || !root.Model3D || root.Model3D.handles(it.ext); };
  GA.webImage = function (ext) { return !!WEB_IMAGE[ext]; };
  /**
   * Address for <video> and <audio>. BloodFlow 1.2.1+ gives one the system's player can read
   * (on Linux a loopback address). With 1.2.0 on Linux the player cannot read the app's own
   * addresses: `fallback` then loads the whole file into memory instead (up to 1.5 GB).
   */
  GA.mediaUrl = function (it) { return it.stream || it.url; };
  GA.mediaFallback = function (it) {
    if (it.stream || /^(blob|data|https?):/.test(it.url) || it.size > 1.5e9) return Promise.reject(new Error('cannot play'));
    if (!it.blobUrl) {
      it.blobUrl = fetch(it.url).then(function (r) { if (!r.ok) throw new Error('read'); return r.blob(); }).then(function (b) { return URL.createObjectURL(b); });
      inMemory.push(it);
      // only the last few stay in memory
      while (inMemory.length > 2) { var old = inMemory.shift(), p = old.blobUrl; old.blobUrl = null; p.then(function (u) { setTimeout(function () { URL.revokeObjectURL(u); }, 60000); }, function () { /* never loaded */ }); }
    }
    return it.blobUrl;
  };
  var inMemory = [];

  // ------------------------------------------------------------------ sources
  function addSource(s) {
    if (GA.sources.some(function (x) { return x.id === s.id; })) return null;
    s.items = s.items || [];
    GA.sources.push(s);
    return s;
  }
  function itemFromFolder(src, f) {
    var ext = GA.ext(f.name);
    var it = { id: src.id + ':' + f.path, src: src, name: f.name, path: f.path, url: f.url, stream: f.stream, size: f.size || 0, time: (f.modified || 0) * 1000, ext: ext, kind: f.kind };
    it.type = GA.kindOf(it);
    return it;
  }
  function itemFromDoc(src, d, extra) {
    var ext = GA.ext(d.name);
    var it = { id: src.id + ':' + d.token, src: src, doc: d, name: d.name, url: d.url, stream: d.stream, size: d.size || 0, time: ((extra && extra.taken) || d.modified || 0) * 1000, ext: ext, kind: d.kind, width: extra && extra.width, height: extra && extra.height, duration: extra && extra.duration, folder: extra && extra.folder };
    it.type = GA.kindOf(it);
    return it;
  }
  /** Scan one source: folders (recursively), the phone's library, or picked files. */
  GA.scan = function (src) {
    src.loading = true;
    src.scanned = true;
    GA.render();
    var p;
    if (src.kind === 'folder') {
      // sound files BloodFlow does not count as audio by their name come along by extension
      p = BloodFlow.files.folder.scan(src.doc, ['image', 'video', 'audio', 'model'].concat(EXTRA_MEDIA, Object.keys(SUBTITLE_EXT)), 60000).then(function (list) {
        var files = list.filter(function (f) { return !f.folder; });
        src.subtitles = files.filter(function (f) { return SUBTITLE_EXT[GA.ext(f.name)]; });
        src.items = files.filter(function (f) { return !SUBTITLE_EXT[GA.ext(f.name)]; }).map(function (f) { return itemFromFolder(src, f); }).filter(GA.showable);
      });
    } else if (src.kind === 'library') {
      src.items = [];
      // other files (drawings, 3D models, projects) come along with "All files" access (app 1.2.2+)
      var others = ['bgsi', 'bgmm', 'bmproj'].concat(EXTRA_MEDIA).concat(root.Model3D && root.Model3D.FORMATS ? root.Model3D.FORMATS.filter(function (e) { return e !== 'bgmm'; }) : []);
      var page = function (offset) {
        return BloodFlow.media.query({ kinds: ['image', 'video', 'audio'], offset: offset, limit: 500, extensions: others }).then(function (list) {
          // each entry is the document itself with width, height, duration, folder and taken added
          list.forEach(function (m) { if (!m) return; var it = itemFromDoc(src, m.doc || m, m); if (GA.showable(it)) src.items.push(it); });
          if (list.length === 500 && offset < 100000) { GA.collect(); return page(offset + 500); }
        });
      };
      p = page(0).then(GA.checkAccess, function (e) { return GA.checkAccess().then(function () { throw e; }); });
    } else p = Promise.resolve();
    return p.then(function () { src.loading = false; src.error = null; GA.collect(); }, function (e) { src.loading = false; src.error = e.message || String(e); GA.collect(); });
  };
  GA.loadSources = function () {
    var tasks = [];
    var app = BloodFlow.app ? BloodFlow.app() : Promise.resolve({});
    return Promise.resolve(app).then(function (info) {
      GA.platform = info && info.platform;
      if (info && info.platform === 'android' && BloodFlow.media && BloodFlow.media.query) {
        var lib = addSource({ id: 'library', name: 'Photos and videos', kind: 'library', icon: 'i-phone' });
        if (lib) tasks.push(GA.scan(lib));
      }
      var known = BloodFlow.files.knownFolders ? BloodFlow.files.knownFolders().catch(function () { return []; }) : Promise.resolve([]);
      var remembered = BloodFlow.files.remembered ? BloodFlow.files.remembered().catch(function () { return []; }) : Promise.resolve([]);
      return Promise.all([known, remembered]);
    }).then(function (r) {
      var hidden = (GA.settings && GA.settings.hidden) || [];
      r[0].forEach(function (k) {
        if (hidden.indexOf(k.id) >= 0) return;
        // standard folders are looked through at once; whole drives (the phone's storage, memory
        // cards, USB drives) and app media (app 1.2.3+, All files access) when they are chosen
        var auto = ['pictures', 'videos', 'music', 'desktop', 'downloads', 'documents', 'camera', 'recordings'].indexOf(k.id) >= 0;
        var drive = k.volume || k.id === 'storage' || /^volume:/.test(k.id) || k.id === 'appmedia';
        if (!auto && !drive) return;
        var icon = drive ? 'i-drive' : k.id === 'videos' ? 'i-video' : k.id === 'music' || k.id === 'recordings' ? 'i-music' : 'i-folder';
        var s = addSource({ id: 'known:' + k.id, name: k.name, kind: 'folder', doc: k.doc, icon: icon, known: true, lazy: drive });
        if (s && !s.lazy) tasks.push(GA.scan(s));
      });
      r[1].forEach(function (d) {
        if (!d.folder) return;
        var s = addSource({ id: 'folder:' + d.path, name: d.name, kind: 'folder', doc: d, icon: 'i-folder', removable: true });
        if (s) tasks.push(GA.scan(s));
      });
      GA.render();
      return Promise.all(tasks);
    });
  };
  // ------------------------------------------------------------------ what the phone lets us see
  /** Android: tell what BloodFlow may not see, with a button that asks for it. */
  GA.checkAccess = function () {
    if (GA.platform !== 'android' || !BloodFlow.media.access) return Promise.resolve();
    return BloodFlow.media.access().then(function (a) { GA.access = a; renderNotice(); }, function () { /* app 1.2.1 */ });
  };
  function renderNotice() {
    var box = $('notice'), a = GA.access;
    if (!box) return;
    box.textContent = '';
    var lib = GA.sources.filter(function (s) { return s.kind === 'library'; })[0];
    var text = null, button = null, ask = null, dismiss = null;
    if (a && a.media === 'denied' && !a.audio) {
      text = 'BloodFlow may not see your photos, videos and music yet.';
      button = 'Allow';
      ask = {};
    } else if (a && a.media === 'partial') {
      text = 'BloodFlow sees only the photos and videos you picked.';
      button = 'Allow all';
      ask = {};
    } else if (a && a.allFilesPossible && !a.allFiles && !GA.noAllFiles) {
      text = 'Drawings, 3D models and other files outside the photo library show up with "All files" access.';
      button = 'Allow All files access';
      ask = { allFiles: true };
      dismiss = true;
    } else if (lib && lib.error) {
      text = 'The photo library could not be read: ' + lib.error;
      button = 'Try again';
      ask = {};
    }
    box.hidden = !text;
    if (!text) return;
    var p = document.createElement('span');
    p.textContent = text;
    box.appendChild(p);
    var b = document.createElement('button');
    b.className = 'bf-btn primary';
    b.textContent = button;
    b.onclick = function () {
      b.disabled = true;
      var before = a;
      BloodFlow.media.requestAccess(ask).then(function (now) {
        // Android stops asking after two refusals: its settings page is the way then
        if (now && !ask.allFiles && now.media === 'denied' && !now.audio && before && before.media === 'denied') return BloodFlow.media.requestAccess({ settings: true });
        return now;
      }).then(function () { b.disabled = false; if (lib) return GA.scan(lib); return GA.checkAccess(); }).catch(function (e) { b.disabled = false; toast(e.message || String(e), true); });
    };
    box.appendChild(b);
    if (dismiss) {
      var x = document.createElement('button');
      x.className = 'bf-btn';
      x.textContent = 'Not now';
      x.onclick = function () { GA.noAllFiles = true; BloodFlow.storage.set('noAllFiles', true); renderNotice(); };
      box.appendChild(x);
    }
  }

  /** Why a folder could not be read, in words (Android forbids some folders to every app). */
  GA.whyNot = function (src) {
    var e = String(src.error || ''), path = (src.doc && src.doc.path) || '';
    if (/\/Android\/(data|obb)(\/|$)/.test(path)) return 'Android does not let any app read the Android/data and Android/obb folders.';
    if (GA.platform === 'android' && /denied|permission|os error 13|EACCES/i.test(e)) {
      return GA.access && !GA.access.allFiles ? 'Android lets BloodFlow read this folder only with "All files" access: allow it above, then choose the folder again.' : 'Android does not let BloodFlow read this folder.';
    }
    return 'This folder could not be read: ' + e;
  };
  /** Add a folder (remembered after restarts when BloodFlow can). */
  GA.addFolder = function () {
    // Android: a folder can only be read with "All files" access; ask for it first
    var first = Promise.resolve();
    if (GA.platform === 'android' && GA.access && GA.access.allFilesPossible && !GA.access.allFiles && BloodFlow.media.requestAccess) {
      toast('To read a whole folder, BloodFlow needs "All files" access. Allow it on the page that opens, then come back.');
      first = BloodFlow.media.requestAccess({ allFiles: true }).then(function (a) { if (a) GA.access = a; }).catch(function () { /* choose anyway */ });
    }
    return first.then(function () { return BloodFlow.files.pick({ folder: true, title: 'Add a folder to the gallery' }); }).then(function (list) {
      if (!list || !list[0]) return;
      var d = list[0];
      var s = addSource({ id: 'folder:' + (d.path || d.token), name: d.name, kind: 'folder', doc: d, icon: 'i-folder', removable: true });
      if (!s) { toast('That folder is already in the gallery'); return; }
      if (BloodFlow.files.remember) BloodFlow.files.remember(d).catch(function () { /* this session only */ });
      GA.source = s.id;
      return GA.scan(s);
    }).catch(function (e) { toast(e.message || String(e), true); });
  };
  GA.removeSource = function (s) {
    GA.sources = GA.sources.filter(function (x) { return x !== s; });
    if (s.doc && BloodFlow.files.forget) BloodFlow.files.forget(s.doc).catch(function () { /* nothing kept */ });
    if (GA.source === s.id) GA.source = null;
    GA.collect();
  };
  /** Files picked or opened with BloodFlow (this session). */
  GA.addFiles = function (docs, open) {
    var s = GA.sources.filter(function (x) { return x.id === 'opened'; })[0] || addSource({ id: 'opened', name: 'Opened files', kind: 'files', icon: 'i-file' });
    var added = [];
    docs.forEach(function (d) {
      if (s.items.some(function (it) { return it.doc && it.doc.token === d.token; })) return;
      var it = itemFromDoc(s, d);
      if (!GA.showable(it)) return;
      s.items.push(it);
      added.push(it);
    });
    GA.collect();
    if (open && added.length) root.Viewer.open(GA.shown.indexOf(added[0]) >= 0 ? GA.shown.indexOf(added[0]) : 0, GA.shown.indexOf(added[0]) >= 0 ? null : added);
  };
  GA.openFiles = function () {
    return BloodFlow.files.pick({ multiple: true, title: 'Open pictures, videos, music or 3D models' }).then(function (list) { if (list && list.length) GA.addFiles(list, true); }).catch(function (e) { toast(e.message || String(e), true); });
  };

  // ------------------------------------------------------------------ collecting, filtering
  GA.collect = function () {
    var all = [], seen = new Set();
    GA.sources.forEach(function (s) {
      if (GA.source && GA.source !== s.id) return;
      s.items.forEach(function (it) {
        // the same file found in two places (the library and a folder) is shown once
        var key = it.name + '|' + it.size;
        if (it.size && seen.has(key)) return;
        seen.add(key);
        all.push(it);
      });
    });
    GA.items = all;
    GA.apply();
  };
  GA.apply = function () {
    var q = GA.query.trim().toLowerCase(), f = GA.filter;
    var list = GA.items.filter(function (it) {
      if (f !== 'all' && it.type !== f && !(f === 'video' && it.type === 'project')) return false;
      if (q && it.name.toLowerCase().indexOf(q) < 0 && String(it.path || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var by = { new: function (a, b) { return b.time - a.time || a.name.localeCompare(b.name); }, old: function (a, b) { return a.time - b.time || a.name.localeCompare(b.name); }, name: function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); }, size: function (a, b) { return b.size - a.size; } }[GA.sort];
    list.sort(by);
    GA.shown = list;
    GA.render();
  };

  // ------------------------------------------------------------------ grid (only visible rows are drawn)
  var rows = [], rowH = 0, cols = 1, pool = new Map();
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthOf(t) { if (!t) return 'Unknown date'; var d = new Date(t); return MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }
  function layoutRows() {
    var wrap = $('grid-wrap'), w = wrap.clientWidth - 16;
    var size = GA.size, gap = 6;
    cols = Math.max(2, Math.floor((w + gap) / (size + gap)));
    var tile = Math.floor((w - gap * (cols - 1)) / cols);
    GA.tile = tile;
    rowH = tile + gap;
    rows = [];
    var y = 0, group = null, row = null;
    GA.shown.forEach(function (it, i) {
      var g = GA.sort === 'new' || GA.sort === 'old' ? monthOf(it.time) : '';
      if (g !== group) {
        group = g;
        if (g) { rows.push({ y: y, h: 40, head: g }); y += 40; }
        row = null;
      }
      if (!row || row.items.length >= cols) { row = { y: y, h: rowH, items: [] }; rows.push(row); y += rowH; }
      row.items.push(i);
    });
    $('grid').style.height = (y + 20) + 'px';
  }
  GA.render = function () {
    renderSources();
    var empty = !GA.shown.length;
    $('empty').hidden = !empty;
    if (empty) {
      var loading = GA.sources.some(function (s) { return s.loading; });
      var cur = GA.source && GA.sources.filter(function (x) { return x.id === GA.source; })[0];
      $('empty-text').textContent = cur && cur.error ? GA.whyNot(cur) : loading ? 'Looking for photos, videos, music and 3D models…' : GA.items.length ? 'Nothing matches.' : GA.access && GA.access.media === 'denied' && !GA.access.audio ? 'BloodFlow may not see your photos yet: use Allow above.' : 'No pictures here yet. Add a folder or open files.';
    }
    layoutRows();
    pool.forEach(function (el) { el.remove(); });
    pool.clear();
    drawVisible();
    var counts = { photo: 0, video: 0, audio: 0, model: 0, drawing: 0, project: 0 };
    GA.items.forEach(function (it) { counts[it.type]++; });
    $('status').textContent = GA.shown.length + ' shown · ' + counts.photo + ' photos, ' + counts.video + ' videos, ' + counts.audio + ' music, ' + counts.model + ' 3D, ' + counts.drawing + ' drawings' + (counts.project ? ', ' + counts.project + ' video projects' : '') + (GA.sources.some(function (s) { return s.loading; }) ? ' · scanning…' : '');
    renderNotice();
  };
  function drawVisible() {
    var wrap = $('grid-wrap'), top = wrap.scrollTop - 400, bottom = wrap.scrollTop + wrap.clientHeight + 400;
    var keep = new Set();
    rows.forEach(function (r, ri) {
      if (r.y + r.h < top || r.y > bottom) return;
      var key = 'r' + ri;
      keep.add(key);
      if (pool.has(key)) return;
      var el = document.createElement('div');
      el.className = r.head ? 'ghead' : 'grid-row';
      el.style.top = r.y + 'px';
      if (r.head) el.textContent = r.head;
      else {
        el.style.height = (rowH - 6) + 'px';
        r.items.forEach(function (i) { el.appendChild(tile(GA.shown[i], i)); });
      }
      $('grid').appendChild(el);
      pool.set(key, el);
    });
    pool.forEach(function (el, key) { if (!keep.has(key)) { el.remove(); pool.delete(key); } });
  }
  var BADGE = { video: 'i-play', audio: 'i-music', model: 'i-cube', drawing: 'i-pen', project: 'i-film' };
  function tile(it, i) {
    var t = document.createElement('button');
    t.className = 'tile t-' + it.type;
    t.style.width = t.style.height = GA.tile + 'px';
    t.title = it.name;
    t.onclick = function () { root.Viewer.open(i); };
    var img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    t.appendChild(img);
    if (BADGE[it.type]) {
      var b = document.createElement('span');
      b.className = 'badge';
      b.innerHTML = '<svg class="ic"><use href="#' + BADGE[it.type] + '"/></svg>' + (it.duration ? '<em>' + duration(it.duration) + '</em>' : '');
      t.appendChild(b);
    }
    var label = document.createElement('span');
    label.className = 'tname';
    label.textContent = it.name;
    t.appendChild(label);
    root.Thumbs.fill(it, img, t);
    return t;
  }
  function duration(s) { s = Math.round(s); var m = Math.floor(s / 60); return m + ':' + ('0' + (s % 60)).slice(-2); }
  GA.duration = duration;

  // ------------------------------------------------------------------ sources sidebar
  function renderSources() {
    var el = $('sources');
    el.textContent = '';
    var mk = function (id, name, icon, count, active, extra) {
      var b = document.createElement('div');
      b.className = 'src' + (active ? ' on' : '');
      b.innerHTML = '<svg class="ic"><use href="#' + icon + '"/></svg><span class="sname"></span><span class="count"></span>';
      b.querySelector('.sname').textContent = name;
      b.querySelector('.count').textContent = count === null ? '…' : count;
      b.onclick = function (e) {
        if (e.target.closest('.rm')) return;
        GA.source = id;
        document.body.classList.remove('sources-open');
        var src = GA.sources.filter(function (x) { return x.id === id; })[0];
        if (src && src.lazy && !src.scanned && !src.loading) GA.scan(src);
        GA.collect();
      };
      if (extra) b.appendChild(extra);
      el.appendChild(b);
    };
    var total = 0;
    GA.sources.forEach(function (s) { total += s.items.length; });
    mk(null, 'Everything', 'i-grid', total, !GA.source);
    GA.sources.forEach(function (s) {
      var rm = null;
      if (s.removable) {
        rm = document.createElement('button');
        rm.className = 'rm iconbtn';
        rm.title = 'Remove from the gallery';
        rm.innerHTML = '<svg class="ic"><use href="#i-x"/></svg>';
        rm.onclick = function () { GA.removeSource(s); };
      }
      mk(s.id, s.name + (s.error ? ' (cannot read)' : ''), s.icon || 'i-folder', s.loading && !s.items.length ? null : s.lazy && !s.scanned ? '' : s.items.length, GA.source === s.id, rm);
    });
  }

  // ------------------------------------------------------------------ start
  GA.init = function () {
    $('grid-wrap').addEventListener('scroll', function () { requestAnimationFrame(drawVisible); }, { passive: true });
    root.addEventListener('resize', function () { clearTimeout(GA.rt); GA.rt = setTimeout(GA.render, 120); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
      b.onclick = function () {
        GA.filter = b.getAttribute('data-filter');
        Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (x) { x.classList.toggle('on', x === b); });
        GA.apply();
      };
    });
    $('search').oninput = function () { GA.query = this.value; clearTimeout(GA.qt); GA.qt = setTimeout(GA.apply, 150); };
    $('sort').onchange = function () { GA.sort = this.value; GA.apply(); };
    $('btn-add').onclick = GA.addFolder;
    $('btn-open').onclick = GA.openFiles;
    $('btn-src').onclick = function () { document.body.classList.toggle('sources-open'); };
    $('btn-refresh').onclick = function () { GA.sources.forEach(function (s) { if (s.kind !== 'files') GA.scan(s); }); };
    $('zoom-tiles').oninput = function () { GA.size = +this.value; BloodFlow.storage.set('tileSize', GA.size); GA.render(); };
    BloodFlow.files.onOpen(function (docs) { if (docs && docs.length) GA.addFiles(docs, true); });
    return Promise.all([BloodFlow.storage.get('tileSize', 150), BloodFlow.storage.get('noAllFiles', false)]).then(function (r) {
      GA.size = +r[0] || 150; $('zoom-tiles').value = GA.size;
      GA.noAllFiles = !!r[1];
    }).then(GA.loadSources);
  };
  root.Gallery = GA;
})(typeof self !== 'undefined' ? self : this);
