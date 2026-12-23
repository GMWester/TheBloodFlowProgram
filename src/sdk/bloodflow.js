/*!
 * BloodFlow Module SDK v1 (documents, media and screen APIs need app 1.2.0)
 * Served by the app at /_sdk/bloodflow.js — load it with
 *   <script src="/_sdk/bloodflow.js"></script>
 * Licensed GPL-2.0-only so modules (GPL-2.0) can use it freely.
 *
 * API (all promise-based unless noted):
 *   BloodFlow.ready()                 -> { module, app, theme }
 *   BloodFlow.inApp                   (bool, sync) running inside the BloodFlow app
 *   BloodFlow.storage.get(key, fallback)
 *   BloodFlow.storage.set(key, value)  JSON-serialisable values only
 *   BloodFlow.storage.remove(key)
 *   BloodFlow.storage.keys()
 *   BloodFlow.storage.clear()
 *   BloodFlow.storage.onChange(fn)    fn({ key, value }) when another view of this module
 *                                     (a widget or the module itself) changes storage;
 *                                     key is null after clear(). Returns an unsubscribe fn.
 *   BloodFlow.widget                  (sync, after ready) null in the full module, or
 *                                     { id, name, size, surface: 'board' | 'desktop' } in a widget
 *   BloodFlow.widgets.update(widgetId, { title, value, subtitle, endsAt, doneText })
 *                                     data for the native Android home-screen widget
 *                                     (no-op elsewhere). endsAt = ms since epoch (countdown).
 *   BloodFlow.openModule()            from a widget: open the full module in the app
 *   BloodFlow.settings.get(key)       value of a setting declared in manifest.json "settings"
 *                                     (the user edits them in the app's Settings page)
 *   BloodFlow.settings.all()          every declared setting with its current value
 *   BloodFlow.settings.onChange(fn)   fn(allSettings) whenever the user changes one
 *   BloodFlow.settings.open()         jump to this module's section in the app's Settings
 *
 * Files (large data kept on disk, e.g. offline maps; removed with the module's data):
 *   BloodFlow.files.download(name, url, { method, body, headers, resume }) -> { status, bytes }
 *                                     resume (app 1.2.2+): an interrupted download continues
 *                                     where it stopped (the server must answer ranges)
 *   BloodFlow.files.cancelDownload(name) (app 1.2.2+) stops a download of that file
 *                                     the app downloads straight to disk (no size limit
 *                                     through the bridge, identifies as BloodFlow)
 *   BloodFlow.files.write(name, data) string, ArrayBuffer or typed array (Blob: app 1.2.1+)
 *   BloodFlow.files.read(name, as)    as = 'text' (default) | 'json' | 'arrayBuffer' | 'blob'
 *   BloodFlow.files.url(name)         (sync) URL to use with fetch(), <img>, <video>, ...
 *   BloodFlow.files.list(prefix)      -> [{ name, bytes, modified }]
 *   BloodFlow.files.move(from, to)    a file or folder, inside this module's files (app 1.3+)
 *   BloodFlow.files.remove(name)      a file, or a whole folder
 *   BloodFlow.files.usage()           -> bytes used by this module's files
 *   BloodFlow.files.onProgress(fn)    fn({ name, received, total }) during downloads
 *   Names: letters, digits, . _ - and / for folders, e.g. "tiles/r1/60_24.json".
 * Documents (the user's own files; app 1.2.0+). A document is
 *   { token, name, mime, kind: 'image'|'video'|'audio'|'model'|'folder'|'', size, modified,
 *     url, stream, writable, folder, path }   url works with fetch(), <img>, <video> (seeking
 *                                     works). For <video>/<audio> use `doc.stream || doc.url`
 *                                     (app 1.2.1+: Linux plays media only from stream, a
 *                                     loopback address; elsewhere stream equals url).
 *   BloodFlow.files.pick({ accept: ['image/*', '.bgsi'], multiple, folder, title }) -> [doc]
 *   BloodFlow.files.saveAs(data, { name: 'Picture.bgsi', types: [{ name, extensions: ['bgsi'] }] })
 *                                     -> doc, or null when the user cancelled
 *   BloodFlow.files.saveTo(doc, data) overwrite a document opened or saved before
 *   BloodFlow.files.onOpen(fn)        fn([doc], how) for files opened with BloodFlow (double-click,
 *                                     Open with, Share), sent by another module, or dropped on
 *                                     the module from the file manager (computers, app 1.2.8+).
 *                                     Files that arrived before the module started are delivered too,
 *                                     one call per handing over. how is {} for plain opening; for one
 *                                     of the module's right-click entries (manifest `menu`, app 1.2.9+)
 *                                     how.menu is the entry's id, folders come as folder documents,
 *                                     and with the entry's `folder: true` every doc has doc.parent:
 *                                     the folder holding it, as if the user had picked it.
 *   BloodFlow.files.openWith(doc, { module, role: 'viewer'|'editor' }) hand a document to
 *                                     another module (or the best one for its type)
 *   BloodFlow.files.handlers(doc)     -> [{ id, name, role }] modules that open it
 *   BloodFlow.files.keep(doc, name)   copy a document into this module's files
 *   BloodFlow.files.share(name)       -> doc for one of this module's files
 *   BloodFlow.files.folder.list(doc, path) / .scan(doc, kinds, limit) -> [{ name, path, url,
 *                                     stream (1.2.1+), folder, size, modified, mime, kind }]
 *   BloodFlow.files.folder.open(doc, path) -> doc for a file in the folder (app 1.2.1+), to use
 *                                     with media.decodeImage, files.openWith or files.saveTo
 *   BloodFlow.files.folder.write(doc, path, data, { append }) -> doc (app 1.2.8+): writes a file
 *                                     into a picked folder (subfolders are made); append adds to
 *                                     its end, so big files go piece by piece. Rejects where the
 *                                     folder cannot be written (iOS, Android without access).
 *   BloodFlow.files.remember(doc) / .remembered() -> [doc] / .forget(doc)   (app 1.2.1+)
 *                                     keep a picked folder or file shared with this module after
 *                                     BloodFlow restarts (desktop; fresh documents each start)
 *   BloodFlow.files.knownFolders()    -> [{ id: 'pictures'|'videos'|..., name, doc, volume }]
 *                                     (needs "media" in manifest permissions). Android with All
 *                                     files access (app 1.2.3+) adds 'recordings', 'appmedia'
 *                                     (Android/media), 'storage' (the whole phone storage) and
 *                                     'volume:<id>' per memory card or USB drive (volume: true)
 * Media (app 1.2.0+):
 *   BloodFlow.media.query({ kinds: ['image','video','audio'], offset, limit, extensions })
 *                                     phone library (Android; needs "media"); rejects with
 *                                     'unsupported' elsewhere. extensions (app 1.2.2+, e.g.
 *                                     ['bgsi','glb']) adds other files: only with "All files" access
 *   BloodFlow.media.access()          (app 1.2.2+) Android: { media: 'granted'|'partial'|'denied',
 *                                     audio, allFiles, allFilesPossible }; null elsewhere
 *   BloodFlow.media.requestAccess({ allFiles, settings }) asks for the library permissions,
 *                                     or opens Android's "All files access" / the app's settings
 *   BloodFlow.media.thumbnail(doc, size) -> data: URL or null (Android library items)
 *   BloodFlow.media.canDecode()       / BloodFlow.media.decodeImage(doc) -> PNG doc, decoded
 *                                     with the system's codecs (HEIC, camera RAW, JPEG XR on Windows)
 * Screen (app 1.2.0+, needs "screen" in permissions; "camera"/"microphone" unlock getUserMedia):
 *   BloodFlow.screen.capabilities()   -> { screenshot, recordWebview, recordNative, audio, note }
 *   BloodFlow.screen.screenshot()     -> PNG doc of the whole screen
 *   BloodFlow.screen.getStream({ audio }) -> MediaStream from getDisplayMedia (record it yourself)
 *   BloodFlow.screen.startRecording({ audio }) / stopRecording() -> video doc (app's recorder)
 * Programs (computers only, app 1.3+; the module lists the "java" permission; BloodFlow asks the user
 *   before the first one, they can do whatever the user can do):
 *   BloodFlow.java.status(major)      -> { state: 'ready'|'missing'|'impossible', version, bytes, own,
 *                                     reason, allowed, memory, cpus }; bytes = size of the download
 *   BloodFlow.java.install(major, onProgress) -> status; once for all modules, onProgress({ received, total })
 *   BloodFlow.java.run({ java: 21, args: ['-jar', 'x.jar'], cwd: 'server', onOutput: function (lines) {} })
 *                                     -> { write(text), stop(), exit: Promise<{ code, stopped }> }
 *                                     cwd = a folder of this module's files. It ends with the module.
 * Network:
 *   BloodFlow.net.fetch(url, { method, body, headers }) -> { status, contentType, body, json() }
 *                                     small requests made by the app (max 16 MB, no CORS limits)
 * Location (GPS on phones, system location on desktops):
 *   BloodFlow.location.available()    -> boolean
 *   BloodFlow.location.get({ highAccuracy, timeout, maximumAge }) -> position
 *   BloodFlow.location.watch(fn, options) -> Promise<stop()>; fn(position, error)
 *   position = { lat, lon, accuracy, altitude, altitudeAccuracy, heading, speed, timestamp }
 *   Watches stop automatically when the module or widget closes.
 * Layout: on phones/tablets the app shows one small menu button in a screen corner over
 *   the module. Give your top bar the class "bf-header" (or bottom bar "bf-footer") and
 *   bloodflow.css pads it so the button never covers it. The CSS variables
 *   --bf-inset-top/-bottom/-left/-right hold the space the button needs (0 when absent).
 *   BloodFlow.theme.current()         (sync) palette object or null
 *   BloodFlow.theme.onChange(fn)      fn(palette); returns an unsubscribe function
 *   BloodFlow.toast(message, { kind: 'info' | 'error' })
 *   BloodFlow.setTitle(text)          changes the title shown in the module bar
 *   BloodFlow.openUrl(url)            opens http(s), mailto and tel links with the system
 *   BloodFlow.close()                 returns to the module list
 *   BloodFlow.app()                   -> { version, platform, arch, mobile, portable }
 * Outside the app (opened directly in a browser for development) storage falls back
 * to localStorage and the default dark palette is used.
 */
(function () {
  'use strict';
  if (window.BloodFlow) return;

  var inApp = window.parent !== window;
  var seq = 0;
  var pending = {};
  var themeListeners = [];
  var storageListeners = [];
  var settingsListeners = [];
  var progressListeners = [];
  var openListeners = [];
  var openedQueue = []; // [{ docs, how }], one per handing over
  /** What the app hands over at the start: [{ docs, how }] (app 1.2.9), or documents (older apps). */
  function batchesOf(list) {
    if (list.every(function (x) { return x && Array.isArray(x.docs); })) return list.map(function (b) { return { docs: b.docs, how: b.how || {} }; });
    return [{ docs: list, how: {} }];
  }
  var locationWatchers = {};
  var programs = {}; // key -> { lines, ended }: programs this page runs
  var programSeq = 0;
  var javaProgress = [];
  var SETTINGS_KEY = '__settings';
  var cache = {};
  var ctx = null;
  var palette = null;
  var DEV_PALETTE = {
    bg: '#262626', surface: '#2f2f2f', surface2: '#3a3a3a', text: '#ececec', muted: '#a8a8a8', border: '#474747',
    accent: '#9a0202', accentText: '#ff6a5c', onAccent: '#ffffff', accent2: '#ff6b00', danger: '#ff5a52', success: '#46c07a',
    scheme: 'dark', mode: 'dark'
  };

  // Picking files, saving and screen capture wait for the user: those calls get long timeouts.
  var LONG = { 'files.pick': 3600000, 'files.download': 21600000, 'screen.screenshot': 120000, 'screen.recordStart': 300000, 'screen.recordStop': 120000,
    'java.status': 60000, 'java.install': 7200000, 'java.run': 3600000 };
  function call(method, params, timeout) {
    if (!inApp) return Promise.reject(new Error('Not running inside BloodFlow'));
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      window.parent.postMessage({ bloodflow: 1, id: id, method: method, params: params || {} }, '*');
      setTimeout(function () {
        if (pending[id]) { delete pending[id]; reject(new Error('BloodFlow: ' + method + ' timed out')); }
      }, timeout || LONG[method] || 30000);
    });
  }

  // The page never zooms: pinching and Ctrl + scrolling belong to the module (pictures,
  // drawings, maps), so the whole module cannot be zoomed by accident.
  (function noPageZoom() {
    var st = document.createElement('style');
    st.textContent = 'html{touch-action:pan-x pan-y;-webkit-text-size-adjust:100%;text-size-adjust:100%}';
    (document.head || document.documentElement).appendChild(st);
    window.addEventListener('wheel', function (e) { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
      document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false, capture: true });
    });
  })();

  function applyTheme(p) {
    if (!p) return;
    palette = p;
    var root = document.documentElement;
    var map = {
      '--bf-bg': p.bg, '--bf-surface': p.surface, '--bf-surface-2': p.surface2, '--bf-text': p.text,
      '--bf-muted': p.muted, '--bf-border': p.border, '--bf-accent': p.accent, '--bf-accent-text': p.accentText,
      '--bf-on-accent': p.onAccent, '--bf-accent-2': p.accent2, '--bf-danger': p.danger, '--bf-success': p.success
    };
    for (var k in map) if (map[k]) root.style.setProperty(k, map[k]);
    root.style.colorScheme = p.scheme || 'dark';
    root.setAttribute('data-bf-theme', p.mode || p.scheme || 'dark');
    root.setAttribute('data-bf-scheme', p.scheme || 'dark');
    themeListeners.slice().forEach(function (fn) { try { fn(p); } catch (e) { console.error(e); } });
  }

  function applyLayout(l) {
    var root = document.documentElement;
    var c = (l && l.compact && l.corner) || '';
    var size = '3.5rem';
    root.style.setProperty('--bf-inset-top', c.indexOf('top') === 0 ? size : '0px');
    root.style.setProperty('--bf-inset-bottom', c.indexOf('bottom') === 0 ? size : '0px');
    root.style.setProperty('--bf-inset-left', /left$/.test(c) ? size : '0px');
    root.style.setProperty('--bf-inset-right', /right$/.test(c) ? size : '0px');
    if (c) root.setAttribute('data-bf-corner', c); else root.removeAttribute('data-bf-corner');
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var msg = e.data;
    if (!msg || msg.bloodflow !== 1) return;
    if (msg.id && pending[msg.id]) {
      var p = pending[msg.id];
      delete pending[msg.id];
      if (msg.error) p.reject(new Error(msg.error)); else p.resolve(msg.result);
      return;
    }
    if (msg.event === 'theme') applyTheme(msg.data);
    if (msg.event === 'layout') applyLayout(msg.data);
    if (msg.event === 'files.open' && msg.data) {
      var how = msg.how || {};
      if (openListeners.length) openListeners.slice().forEach(function (fn) { try { fn(msg.data, how); } catch (e) { console.error(e); } });
      else openedQueue.push({ docs: msg.data, how: how });
    }
    if (msg.event === 'files.progress') {
      progressListeners.slice().forEach(function (fn) { try { fn(msg.data); } catch (e) { console.error(e); } });
    }
    if (msg.event === 'java.output' && msg.data && programs[msg.data.key]) {
      try { programs[msg.data.key].lines(msg.data.lines); } catch (e) { console.error(e); }
    }
    if (msg.event === 'java.ended' && msg.data && programs[msg.data.key]) {
      var ended = programs[msg.data.key].ended;
      delete programs[msg.data.key];
      ended({ code: msg.data.code, stopped: !!msg.data.stopped });
    }
    if (msg.event === 'java.progress' && msg.data) {
      javaProgress.slice().forEach(function (fn) { try { fn(msg.data); } catch (e) { console.error(e); } });
    }
    if (msg.event === 'location' && msg.data && locationWatchers[msg.data.watch]) {
      try { locationWatchers[msg.data.watch](msg.data.position, msg.data.error); } catch (e) { console.error(e); }
    }
    if (msg.event === 'storage' && msg.data) {
      var d = msg.data;
      if (d.key === null || d.key === undefined) cache = {};
      else if (d.value === null || d.value === undefined) delete cache[d.key];
      else cache[d.key] = d.value;
      if (d.key === SETTINGS_KEY || d.key === null || d.key === undefined) {
        var all = settingsAll();
        settingsListeners.slice().forEach(function (fn) { try { fn(all); } catch (e) { console.error(e); } });
        if (d.key === SETTINGS_KEY) return;
      }
      storageListeners.slice().forEach(function (fn) { try { fn({ key: d.key, value: clone(d.value) }); } catch (e) { console.error(e); } });
    }
  });

  var LS = 'bloodflow-dev:' + location.pathname.split('/')[1] + ':';
  function devStorage() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf(LS) === 0) out[k.slice(LS.length)] = JSON.parse(localStorage.getItem(k));
      }
    } catch (e) { /* storage unavailable */ }
    return out;
  }

  var devWidget = (location.search.match(/[?&]widget=([a-z0-9-]+)/) || [])[1];
  var readyPromise = (inApp ? call('init') : Promise.resolve({
    module: { id: 'dev', name: document.title || 'Module', version: '0.0.0' },
    app: { version: 'dev', platform: 'browser', arch: '', mobile: false, portable: false },
    theme: DEV_PALETTE,
    storage: devStorage(),
    widget: devWidget ? { id: devWidget, name: devWidget, size: 'small', surface: 'board' } : null
  })).then(function (c) {
    ctx = c;
    cache = c.storage || {};
    if (c.opened && c.opened.length) openedQueue = openedQueue.concat(batchesOf(c.opened));
    window.BloodFlow.widget = c.widget || null;
    if (c.widget) document.documentElement.setAttribute('data-bf-widget', c.widget.surface || 'board');
    applyTheme(c.theme);
    applyLayout(c.layout);
    return { module: c.module, app: c.app, theme: c.theme, widget: c.widget || null };
  });

  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

  function tokenOf(doc) { return doc && typeof doc === 'object' ? doc.token : String(doc || ''); }

  /** Blob, ArrayBuffer, typed array or string -> Uint8Array (strings as UTF-8). */
  function toPayload(data) {
    if (typeof Blob !== 'undefined' && data instanceof Blob) return data.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    if (typeof data === 'string') return Promise.resolve(new TextEncoder().encode(data));
    if (data instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) {
      // postMessage copies the whole array behind a view: a piece of a big one goes on its own
      var u = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      return Promise.resolve(u.byteLength < data.buffer.byteLength ? u.slice() : u);
    }
    return Promise.resolve(new TextEncoder().encode(JSON.stringify(data)));
  }

  // Development (opened directly in a browser): <input type=file> and a download link.
  function devPick(opts) {
    return new Promise(function (resolve) {
      var input = document.createElement('input');
      input.type = 'file';
      input.multiple = !!opts.multiple;
      if (opts.accept && opts.accept.length) input.accept = opts.accept.map(function (a) { return a.indexOf('/') < 0 && a[0] !== '.' ? '.' + a : a; }).join(',');
      input.onchange = function () {
        resolve(Array.prototype.map.call(input.files, function (f) {
          return { token: 'dev-' + Math.random().toString(36).slice(2), name: f.name, mime: f.type, kind: (f.type.split('/')[0] || ''), size: f.size, modified: Math.floor(f.lastModified / 1000), url: URL.createObjectURL(f), writable: false, folder: false, path: null };
        }));
      };
      input.click();
    });
  }
  function devSave(bytes, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes]));
    a.download = name || 'download';
    a.click();
    return Promise.resolve({ token: 'dev-saved', name: a.download, url: a.href, writable: false });
  }

  function settingsAll() {
    var out = {};
    var decl = (ctx && ctx.module && ctx.module.settings) || [];
    var saved = cache[SETTINGS_KEY] || {};
    decl.forEach(function (d) { if (d && d.key) out[d.key] = Object.prototype.hasOwnProperty.call(saved, d.key) ? saved[d.key] : d['default']; });
    return clone(out);
  }

  var storage = {
    get: function (key, fallback) {
      return readyPromise.then(function () {
        return Object.prototype.hasOwnProperty.call(cache, key) ? clone(cache[key]) : fallback;
      });
    },
    set: function (key, value) {
      return readyPromise.then(function () {
        var v = clone(value);
        cache[key] = v;
        if (!inApp) { localStorage.setItem(LS + key, JSON.stringify(v)); return; }
        return call('storage.set', { key: key, value: v });
      });
    },
    remove: function (key) {
      return readyPromise.then(function () {
        delete cache[key];
        if (!inApp) { localStorage.removeItem(LS + key); return; }
        return call('storage.remove', { key: key });
      });
    },
    keys: function () { return readyPromise.then(function () { return Object.keys(cache).filter(function (k) { return k !== SETTINGS_KEY; }); }); },
    clear: function () {
      return readyPromise.then(function () {
        Object.keys(cache).forEach(function (k) { if (!inApp) localStorage.removeItem(LS + k); });
        cache = {};
        if (inApp) return call('storage.clear');
      });
    },
    onChange: function (fn) {
      storageListeners.push(fn);
      return function () { storageListeners = storageListeners.filter(function (f) { return f !== fn; }); };
    }
  };

  window.BloodFlow = {
    version: 1,
    inApp: inApp,
    ready: function () { return readyPromise; },
    storage: storage,
    theme: {
      current: function () { return palette; },
      onChange: function (fn) {
        themeListeners.push(fn);
        return function () { themeListeners = themeListeners.filter(function (f) { return f !== fn; }); };
      }
    },
    toast: function (message, opts) {
      if (!inApp) { console.log('[toast]', message); return Promise.resolve(); }
      return call('ui.toast', { message: String(message), kind: (opts && opts.kind) || 'info' });
    },
    setTitle: function (title) {
      if (!inApp) { document.title = title; return Promise.resolve(); }
      return call('ui.setTitle', { title: String(title) });
    },
    openUrl: function (url) {
      if (!inApp) { window.open(url, '_blank', 'noopener'); return Promise.resolve(); }
      return call('app.openUrl', { url: String(url) });
    },
    close: function () { return inApp ? call('ui.close') : Promise.resolve(); },
    widget: null,
    widgets: {
      update: function (widgetId, data) {
        if (!inApp) return Promise.resolve();
        return call('widgets.update', { widget: String(widgetId), data: data || {} });
      }
    },
    openModule: function () { return inApp ? call('ui.openModule') : Promise.resolve(); },
    java: {
      status: function (major) {
        if (!inApp) return Promise.resolve({ state: 'impossible', major: major, version: null, bytes: null, own: false, reason: 'Programs need BloodFlow on a computer', allowed: false, memory: 0, cpus: 0 });
        return call('java.status', { major: major });
      },
      install: function (major, onProgress) {
        var hear = function (p) { if (p.major === major && onProgress) onProgress({ received: p.received, total: p.total }); };
        var off = function () { javaProgress = javaProgress.filter(function (f) { return f !== hear; }); };
        javaProgress.push(hear);
        return call('java.install', { major: major }).then(function (r) { off(); return r; }, function (e) { off(); throw e; });
      },
      run: function (opts) {
        opts = opts || {};
        var key = 'p' + (++programSeq), over = false;
        var exit = new Promise(function (resolve) {
          programs[key] = { lines: function (l) { if (opts.onOutput) opts.onOutput(l); }, ended: function (e) { over = true; resolve(e); } };
        });
        return call('java.run', { key: key, java: opts.java, args: (opts.args || []).map(String), cwd: opts.cwd || 'java' }).then(function () {
          return {
            write: function (text) { return over ? Promise.reject(new Error('The program has ended')) : call('java.write', { key: key, text: String(text) }); },
            stop: function () { return over ? Promise.resolve() : call('java.stop', { key: key }); },
            exit: exit
          };
        }, function (e) { delete programs[key]; throw e; });
      }
    },
    files: {
      url: function (name) {
        var id = (ctx && ctx.module && ctx.module.id) || location.pathname.split('/')[1];
        return '/' + id + '/~files/' + String(name).split('/').map(encodeURIComponent).join('/');
      },
      download: function (name, url, opts) {
        opts = opts || {};
        return call('files.download', { name: name, url: url, method: opts.method, body: opts.body, headers: opts.headers, resume: !!opts.resume, sha1: opts.sha1 || null });
      },
      cancelDownload: function (name) { return call('files.cancelDownload', { name: name }); },
      write: function (name, data) { return toPayload(data).then(function (bytes) { return call('files.write', { name: name, data: bytes }); }); },
      read: function (name, as) {
        return fetch(window.BloodFlow.files.url(name) + '?t=' + Date.now()).then(function (r) {
          if (!r.ok) throw new Error('File not found: ' + name);
          if (as === 'json') return r.json();
          if (as === 'arrayBuffer') return r.arrayBuffer();
          if (as === 'blob') return r.blob();
          return r.text();
        });
      },
      list: function (prefix) { return call('files.list', { prefix: prefix || null }); },
      move: function (from, to) { return call('files.move', { from: from, to: to }); },
      remove: function (name) { return call('files.remove', { name: name }); },
      usage: function () { return call('files.usage'); },
      onProgress: function (fn) {
        progressListeners.push(fn);
        return function () { progressListeners = progressListeners.filter(function (f) { return f !== fn; }); };
      },
      pick: function (opts) {
        opts = opts || {};
        if (!inApp) return devPick(opts);
        return call('files.pick', { accept: opts.accept || [], multiple: !!opts.multiple, folder: !!opts.folder, title: opts.title });
      },
      saveAs: function (data, opts) {
        opts = opts || {};
        return toPayload(data).then(function (bytes) {
          if (!inApp) return devSave(bytes, opts.name);
          return call('files.saveAs', { data: bytes, name: opts.name || 'Untitled', types: opts.types || [] }, 600000);
        });
      },
      saveTo: function (doc, data) {
        return toPayload(data).then(function (bytes) { return call('files.saveTo', { token: tokenOf(doc), data: bytes }, 600000); });
      },
      onOpen: function (fn) {
        openListeners.push(fn);
        readyPromise.then(function () {
          if (openedQueue.length) { var q = openedQueue; openedQueue = []; q.forEach(function (b) { try { fn(b.docs, b.how); } catch (e) { console.error(e); } }); }
        });
        return function () { openListeners = openListeners.filter(function (f) { return f !== fn; }); };
      },
      openWith: function (doc, opts) {
        opts = opts || {};
        return call('files.openWith', { token: tokenOf(doc), module: opts.module || null, role: opts.role || 'editor' });
      },
      handlers: function (doc) { return call('files.handlers', { token: tokenOf(doc), doc: typeof doc === 'object' ? doc : null }); },
      doc: function (token) { return call('files.doc', { token: tokenOf(token) }); },
      keep: function (doc, name) { return call('files.keep', { token: tokenOf(doc), name: name }); },
      share: function (name) { return call('files.share', { name: name }); },
      knownFolders: function () { return call('files.knownFolders'); },
      folder: {
        list: function (doc, path) { return call('files.folderList', { token: tokenOf(doc), path: path || null }); },
        scan: function (doc, kinds, limit) { return call('files.folderScan', { token: tokenOf(doc), kinds: kinds || [], limit: limit || null }, 300000); },
        open: function (doc, path) { return call('files.folderOpen', { token: tokenOf(doc), path: path }); },
        write: function (doc, path, data, opts) {
          if (!inApp) return Promise.reject(new Error('Not running inside BloodFlow'));
          return toPayload(data).then(function (bytes) { return call('files.folderWrite', { token: tokenOf(doc), path: path, data: bytes, append: !!(opts && opts.append) }, 600000); });
        }
      },
      remember: function (doc) { return call('files.remember', { token: tokenOf(doc) }); },
      remembered: function () { return inApp ? call('files.remembered', {}) : Promise.resolve([]); },
      forget: function (doc) { return call('files.forget', { token: tokenOf(doc) }); }
    },
    media: {
      query: function (opts) { opts = opts || {}; return call('media.query', { kinds: opts.kinds || [], offset: opts.offset || 0, limit: opts.limit || 200, extensions: opts.extensions || [] }, 300000); },
      access: function () { return call('media.access'); },
      requestAccess: function (opts) { opts = opts || {}; return call('media.requestAccess', { allFiles: !!opts.allFiles, settings: !!opts.settings }, 600000); },
      thumbnail: function (doc, size) { return call('media.thumbnail', { token: tokenOf(doc), size: size || 256 }); },
      canDecode: function () { return inApp ? call('media.canDecode') : Promise.resolve(false); },
      decodeImage: function (doc) { return call('media.decodeImage', { token: tokenOf(doc) }, 300000); }
    },
    screen: {
      capabilities: function () {
        if (!inApp) return Promise.resolve({ screenshot: false, recordWebview: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia), recordNative: false, audio: true, note: '' });
        return call('screen.capabilities');
      },
      screenshot: function () { return call('screen.screenshot', {}, 120000); },
      getStream: function (opts) {
        opts = opts || {};
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return Promise.reject(new Error('Screen sharing is not available here'));
        return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: opts.frameRate || 30 }, audio: !!opts.audio });
      },
      startRecording: function (opts) { return call('screen.recordStart', { audio: !!(opts && opts.audio) }, 300000); },
      stopRecording: function () { return call('screen.recordStop', {}, 120000); },
      recording: function () { return inApp ? call('screen.recording') : Promise.resolve(false); }
    },
    net: {
      fetch: function (url, opts) {
        opts = opts || {};
        if (!inApp) {
          return fetch(url, { method: opts.method || 'GET', body: opts.body, headers: opts.headers }).then(function (r) {
            return r.text().then(function (t) { return { status: r.status, contentType: r.headers.get('content-type') || '', body: t, json: function () { return JSON.parse(t); } }; });
          });
        }
        return call('net.fetch', { url: url, method: opts.method, body: opts.body, headers: opts.headers }).then(function (r) {
          r.json = function () { return JSON.parse(r.body); };
          return r;
        });
      }
    },
    location: {
      available: function () {
        return inApp ? call('location.available') : Promise.resolve(!!navigator.geolocation);
      },
      get: function (opts) {
        if (inApp) return call('location.get', opts || {});
        return new Promise(function (res, rej) {
          navigator.geolocation.getCurrentPosition(function (p) {
            res({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, heading: p.coords.heading, speed: p.coords.speed, timestamp: p.timestamp });
          }, function (e) { rej(new Error(e.message)); }, { enableHighAccuracy: true });
        });
      },
      watch: function (fn, opts) {
        if (!inApp) {
          var wid = navigator.geolocation.watchPosition(function (p) {
            fn({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, heading: p.coords.heading, speed: p.coords.speed, timestamp: p.timestamp }, null);
          }, function (e) { fn(null, e.message); }, { enableHighAccuracy: true });
          return Promise.resolve(function () { navigator.geolocation.clearWatch(wid); });
        }
        return call('location.watch', opts || {}).then(function (id) {
          locationWatchers[id] = fn;
          return function () { delete locationWatchers[id]; return call('location.clear', { watch: id }); };
        });
      }
    },
    settings: {
      get: function (key) { return readyPromise.then(function () { return settingsAll()[key]; }); },
      all: function () { return readyPromise.then(settingsAll); },
      onChange: function (fn) {
        settingsListeners.push(fn);
        return function () { settingsListeners = settingsListeners.filter(function (f) { return f !== fn; }); };
      },
      open: function () { return inApp ? call('ui.openSettings') : Promise.resolve(); }
    },
    app: function () { return readyPromise.then(function () { return ctx.app; }); }
  };
})();
