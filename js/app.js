/*!
 * BloodImageryConvert: turn pictures into JPEG XL, JPEG XR, PNG, WebP, JPEG or BloodGraphics drawings,
 * lossless or lossy, one at a time or many at once. Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var F = root.Formats, VERSION = '1.1.1';
  F.VERSION = VERSION;
  var $ = function (id) { return document.getElementById(id); };
  var items = [], seq = 0, busy = false, mobile = false;
  var ACCEPT = ['image/*', '.bgsi', '.jxl', '.jxr', '.wdp', '.hdp', '.tif', '.tiff', '.tga', '.psd', '.exr', '.hdr', '.qoi', '.pcx', '.pbm', '.pgm', '.ppm', '.pnm', '.pam', '.pfm', '.heic', '.heif', '.avif', '.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2', '.raf'];
  var opts = { format: 'jxl', mode: 'lossless', quality: 90, effort: 7, look: 'smooth', scale: 1, alpha: true, background: '#ffffff', check: true };
  // shapes of drawings (.bgsi): smooth (colours blend, no pixels when zoomed in) or flat colours
  var LOOKS_LOSSLESS = [['smooth', 'Smooth: no pixels when zoomed in'], ['exact', 'Flat colour squares (exact pixels)']];
  var LOOKS_LOSSY = [['smooth', 'Smooth, fine'], ['smoothLight', 'Smooth, smaller file'], ['detailed', 'Flat, 256 colours'], ['balanced', 'Flat, 64 colours'], ['poster', 'Flat, 16 colours']];

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function icon(name) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s; }
  function kb(n) { return n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function status(t) { $('status').textContent = t; }
  function toast(t, err) { if (root.BloodFlow && BloodFlow.toast) BloodFlow.toast(t, err ? { kind: 'error' } : undefined); else status(t); }
  function baseName(n) { return String(n || 'picture').replace(/\.(bgsi|bgmm|bmproj)\.png$/i, '').replace(/\.[^.\/]+$/, '') || 'picture'; }

  // ------------------------------------------------------------------ options
  function fmt() { return F.format(opts.format); }
  function lossless() { var f = fmt(); return f.modes.indexOf('lossy') < 0 || (opts.mode === 'lossless' && f.modes.indexOf('lossless') >= 0); }
  function fillFormats() {
    var sel = $('o-format');
    sel.textContent = '';
    F.FORMATS.forEach(function (f) {
      if (f.available && !f.available()) return;
      var o = el('option', '', f.name);
      o.value = f.id;
      sel.appendChild(o);
    });
    sel.value = opts.format;
    if (sel.value !== opts.format) { opts.format = 'jxl'; sel.value = 'jxl'; }
  }
  function showOptions() {
    var f = fmt(), both = f.modes.length > 1, ll = lossless();
    $('o-note').textContent = f.note;
    $('f-mode').hidden = !both;
    document.querySelectorAll('input[name=mode]').forEach(function (r) { r.checked = r.value === (ll ? 'lossless' : 'lossy'); });
    $('o-mode-note').textContent = ll
      ? (f.vector ? 'Exact colours: identical to the picture at 1:1, every pixel.' : 'Every pixel stays exactly as it is.')
      : (f.vector ? 'Close to the picture: fewer corners or colours, smaller files.' : 'Smaller files; at quality 90 most people see no difference.');
    $('f-quality').hidden = ll || f.vector;
    $('f-effort').hidden = !f.effort;
    $('f-look').hidden = !f.vector;
    if (f.vector) {
      var list = ll ? LOOKS_LOSSLESS : LOOKS_LOSSY, sel = $('o-look');
      sel.textContent = '';
      list.forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; sel.appendChild(op); });
      if (!list.some(function (o) { return o[0] === opts.look; })) opts.look = ll ? (opts.look && opts.look.indexOf('smooth') === 0 ? 'smooth' : 'exact') : (opts.look === 'exact' ? 'detailed' : 'smooth');
    }
    $('f-alpha').hidden = !f.alpha;
    $('f-bg').hidden = f.alpha && opts.alpha;
    $('o-quality').value = opts.quality; $('o-quality-v').textContent = opts.quality;
    $('o-effort').value = opts.effort; $('o-effort-v').textContent = opts.effort;
    $('o-look').value = opts.look;
    $('o-scale').value = String(opts.scale);
    $('o-alpha').checked = opts.alpha;
    $('o-bg').value = opts.background;
    $('o-check').checked = opts.check;
  }
  function saveOptions() {
    showOptions();
    if (root.BloodFlow && BloodFlow.storage) BloodFlow.storage.set('options', opts).catch(function () { /* not kept */ });
    // results made with other options are stale
    items.forEach(function (it) { if (it.out && it.out.key !== key()) { it.out = null; draw(it); } });
    buttons();
  }
  function key() { return JSON.stringify([opts.format, lossless(), opts.quality, opts.effort, opts.look, opts.scale, opts.alpha, opts.background]); }
  function bindOptions() {
    $('o-format').onchange = function () { opts.format = this.value; saveOptions(); };
    document.querySelectorAll('input[name=mode]').forEach(function (r) { r.onchange = function () { if (r.checked) { opts.mode = r.value; saveOptions(); } }; });
    $('o-quality').oninput = function () { $('o-quality-v').textContent = this.value; };
    $('o-quality').onchange = function () { opts.quality = +this.value; saveOptions(); };
    $('o-effort').oninput = function () { $('o-effort-v').textContent = this.value; };
    $('o-effort').onchange = function () { opts.effort = +this.value; saveOptions(); };
    $('o-look').onchange = function () { opts.look = this.value; saveOptions(); };
    $('o-scale').onchange = function () { opts.scale = +this.value; saveOptions(); };
    $('o-alpha').onchange = function () { opts.alpha = this.checked; saveOptions(); };
    $('o-bg').onchange = function () { opts.background = this.value; saveOptions(); };
    $('o-check').onchange = function () { opts.check = this.checked; saveOptions(); };
  }

  // ------------------------------------------------------------------ the list
  function buttons() {
    $('empty').hidden = items.length > 0;
    $('btn-go').disabled = busy || !items.some(function (it) { return !it.out; });
    $('btn-zip').disabled = busy || !items.some(function (it) { return it.out; });
  }
  function outName(it) {
    var f = fmt();
    return baseName(it.name) + '.' + (f.id === 'bgsi' && mobile ? 'bgsi.png' : f.ext);
  }
  function draw(it) {
    var li = it.li;
    li.textContent = '';
    var th = el('div', 'thumb');
    if (it.thumb) th.appendChild(it.thumb); else th.appendChild(icon('pic'));
    var info = el('div', 'info');
    info.appendChild(el('div', 'iname', it.name));
    info.appendChild(el('div', 'meta', [F.kindOf(it.bytes, it.name).toUpperCase(), it.dims, kb(it.bytes.length)].filter(Boolean).join(' · ')));
    if (it.progress !== undefined) { var p = el('progress'); p.max = 1; if (it.progress >= 0) p.value = it.progress; info.appendChild(p); }
    var res = el('div', 'result' + (it.error ? ' bad' : it.out ? ' ok' : ''));
    if (it.error) res.textContent = it.error;
    else if (it.out) res.textContent = '→ ' + it.out.name + ' · ' + kb(it.out.bytes.length) + ' (' + Math.round(it.out.bytes.length / it.bytes.length * 100) + '% of the original)' + (it.out.check || '');
    else if (it.state) res.textContent = it.state;
    info.appendChild(res);
    var acts = el('div', 'acts');
    var save = el('button', 'iconbtn');
    save.title = 'Save'; save.setAttribute('aria-label', 'Save ' + it.name);
    save.appendChild(icon('save'));
    save.disabled = !it.out;
    save.onclick = function () { saveOne(it); };
    var rm = el('button', 'iconbtn');
    rm.title = 'Remove'; rm.setAttribute('aria-label', 'Remove ' + it.name);
    rm.appendChild(icon('x'));
    rm.disabled = it.progress !== undefined;
    rm.onclick = function () { items = items.filter(function (x) { return x !== it; }); li.remove(); buttons(); };
    acts.appendChild(save); acts.appendChild(rm);
    li.appendChild(th); li.appendChild(info); li.appendChild(acts);
  }
  /** A small picture and the size, read once when added (then the pixels are let go). */
  var thumbQueue = Promise.resolve();
  function makeThumb(it) {
    thumbQueue = thumbQueue.then(function () {
      return F.read(it, {}).then(function (img) {
        it.dims = img.width + ' × ' + img.height + (img.note ? ' (' + img.note + ')' : '');
        var s = Math.min(1, 128 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
        var full = document.createElement('canvas');
        full.width = img.width; full.height = img.height;
        full.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
        var x = c.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(full, 0, 0, c.width, c.height);
        it.thumb = c;
        draw(it);
      }, function (e) { it.error = e.message || String(e); draw(it); buttons(); });
    });
  }
  function add(name, bytes, doc) {
    var it = { id: ++seq, name: name, bytes: bytes, doc: doc || null, li: el('li', 'item') };
    items.push(it);
    $('list').appendChild(it.li);
    draw(it);
    buttons();
    makeThumb(it);
    return it;
  }
  function addDocs(docs) {
    return (docs || []).reduce(function (p, d) {
      return p.then(function () {
        return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { add(d.name, new Uint8Array(ab), d); });
      }).catch(function (e) { toast('Could not read ' + d.name + ': ' + (e.message || e), true); });
    }, Promise.resolve()).then(function () { status(items.length + ' picture' + (items.length === 1 ? '' : 's')); });
  }
  function addFiles(list) {
    return Array.prototype.reduce.call(list || [], function (p, f) {
      return p.then(function () { return f.arrayBuffer(); }).then(function (ab) { add(f.name, new Uint8Array(ab), null); });
    }, Promise.resolve());
  }

  // ------------------------------------------------------------------ converting
  function convertOne(it) {
    var f = fmt(), k = key(), t0 = Date.now(), img = null;
    it.error = null; it.out = null; it.progress = -1; it.state = 'Reading';
    draw(it);
    return F.read(it, { scale: opts.scale }).then(function (px) {
      img = px;
      it.state = 'Converting to ' + f.name + (lossless() ? ' (lossless)' : '');
      draw(it);
      return F.write(img, f.id, { lossless: lossless(), quality: opts.quality, effort: opts.effort, look: opts.look, alpha: opts.alpha, background: opts.background, name: baseName(it.name),
        onProgress: function (p) { it.progress = p; draw(it); } });
    }).then(function (bytes) {
      var out = { bytes: bytes, name: outName(it), key: k, fmt: f.id, check: '' };
      if (!opts.check) return out;
      it.state = 'Checking'; draw(it);
      return F.check(bytes, f.id, img, { alpha: opts.alpha, background: opts.background }).then(function (r) {
        out.check = r.exact ? ' · identical, pixel for pixel' : ' · ' + (isFinite(r.psnr) ? r.psnr.toFixed(1) + ' dB PSNR' : 'differs');
        if (lossless() && !r.exact && f.id !== 'bgsi') out.check += ' — not identical!';
        return out;
      }, function () { out.check = ' · (could not be read back here)'; return out; });
    }).then(function (out) {
      it.out = out; it.progress = undefined; it.state = '';
      out.ms = Date.now() - t0;
      draw(it);
    }, function (e) {
      it.progress = undefined; it.state = ''; it.error = 'Not converted: ' + (e.message || e);
      draw(it);
    });
  }
  function convertAll() {
    if (busy) return;
    busy = true; buttons();
    var todo = items.filter(function (it) { return !it.out; }), done = 0;
    status('Converting ' + todo.length + ' picture' + (todo.length === 1 ? '' : 's') + '…');
    todo.reduce(function (p, it) {
      return p.then(function () { return convertOne(it); }).then(function () { done++; status('Converted ' + done + ' of ' + todo.length); });
    }, Promise.resolve()).then(function () {
      busy = false; buttons();
      var ok = items.filter(function (it) { return it.out; }).length;
      status(ok + ' converted · press the save button of a picture, or Save all for one .zip file');
    });
  }
  function typesOf(f) { return [{ name: f.name, extensions: [f.id === 'bgsi' && mobile ? 'png' : f.ext] }]; }
  function saveOne(it) {
    if (!it.out) return;
    var f = F.format(it.out.fmt);
    BloodFlow.files.saveAs(it.out.bytes, { name: it.out.name, types: typesOf(f) }).then(function (d) {
      if (d) toast('Saved ' + d.name);
    }).catch(function (e) { toast('Could not save: ' + (e.message || e), true); });
  }
  function saveAll() {
    var done = items.filter(function (it) { return it.out; });
    if (!done.length) return;
    var files = {}, used = {};
    done.forEach(function (it) {
      var n = it.out.name, i = 2;
      while (used[n]) { n = it.out.name.replace(/(\.[^.]+(\.png)?)$/, ' (' + i++ + ')$1'); }
      used[n] = 1;
      files[n] = [it.out.bytes, { level: 0 }]; // the pictures are compressed already
    });
    var zip = root.fflate.zipSync(files);
    BloodFlow.files.saveAs(zip, { name: 'converted pictures.zip', types: [{ name: 'ZIP archive', extensions: ['zip'] }] }).then(function (d) {
      if (d) toast('Saved ' + done.length + ' pictures in ' + d.name);
    }).catch(function (e) { toast('Could not save: ' + (e.message || e), true); });
  }

  // ------------------------------------------------------------------ start
  function setup() {
    fillFormats();
    bindOptions();
    showOptions();
    buttons();
    $('btn-add').onclick = function () {
      BloodFlow.files.pick({ accept: ACCEPT, multiple: true, title: 'Pictures to convert' }).then(addDocs).catch(function (e) { toast(e.message || String(e), true); });
    };
    $('btn-go').onclick = convertAll;
    $('btn-zip').onclick = saveAll;
    var drop = $('drop');
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('drop'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('drop'); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('drop');
      addFiles(e.dataTransfer && e.dataTransfer.files);
    });
    if (BloodFlow.files && BloodFlow.files.onOpen) BloodFlow.files.onOpen(function (docs) { addDocs(docs); });
  }
  root.__bloodimageryconvert = { items: function () { return items; }, opts: opts, add: add, convertAll: convertAll, convertOne: convertOne, saveOptions: saveOptions, busy: function () { return busy; } };

  BloodFlow.ready().then(function () {
    try { mobile = !!(BloodFlow.app && BloodFlow.app().mobile); } catch (e) { mobile = false; }
    return Promise.resolve(BloodFlow.storage.get('options', null)).then(function (o) { if (o) Object.assign(opts, o); });
  }).catch(function () { /* defaults */ }).then(setup);
})(typeof self !== 'undefined' ? self : this);
