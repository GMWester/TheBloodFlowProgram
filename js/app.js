/*!
 * BloodReEncoder: pictures, animations and videos into any of 35 picture formats, animated
 * GIF/APNG/WebP, 15 video formats or sound, lossless or lossy, one at a time or many at once.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var F = root.Formats, Md = root.Media, E = root.Engine, Src = root.Source, VERSION = '1.6.0';
  F.VERSION = VERSION;
  var $ = function (id) { return document.getElementById(id); };
  var items = [], seq = 0, busy = false, mobile = false, engineOk = null;
  var ACCEPT = ['image/*', 'video/*', 'audio/*', '.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.oga', '.opus', '.wma', '.aif', '.aiff', '.ac3', '.dts', '.mka', '.amr', '.wv', '.caf', '.bmmf', '.bgsi', '.jxl', '.jxr', '.wdp', '.hdp', '.tif', '.tiff', '.tga', '.psd', '.exr', '.hdr', '.qoi', '.pcx', '.pbm', '.pgm', '.ppm', '.pnm', '.pam', '.pfm',
    '.heic', '.heif', '.avif', '.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2', '.raf', '.jp2', '.j2k', '.jpf', '.jpx', '.dds', '.dpx', '.cin', '.sgi', '.rgb', '.ras', '.xwd', '.xbm', '.xpm',
    '.fits', '.fit', '.jls', '.icns', '.ff', '.wbmp', '.mkv', '.webm', '.mp4', '.m4v', '.mov', '.avi', '.wmv', '.flv', '.mpg', '.mpeg', '.ts', '.mts', '.m2ts', '.3gp', '.ogv', '.mxf', '.y4m', '.ivf'];
  // lossless or lossy is chosen per group: pictures default to lossless, moving pictures to lossy
  var opts = { task: 'convert', repair: { deep: true, reencode: true, where: 'copy' }, format: 'jxl', mode: 'lossless', modes: { picture: 'lossless', animation: 'lossy', video: 'lossy', audio: 'lossy' }, quality: 90, vquality: 75, effort: 7, look: 'smooth', scale: 1, alpha: true, background: '#ffffff', check: true, fo: {}, mo: {} };
  var Rp = root.Repair;
  // Blood Flow Zip Archives (BloodZip): zstd and BloodFlow's dictionary, fetched when the first one is repaired
  if (root.RepairBfza) {
    var zstdOnce = null;
    root.RepairBfza.useZstd(function () {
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
  }
  function repairing() { return opts.task === 'repair'; }
  // shapes of drawings (.bgsi): smooth (colours blend, no pixels when zoomed in) or flat colours
  var LOOKS_LOSSLESS = [['smooth', 'Smooth: no pixels when zoomed in'], ['exact', 'Flat colour squares (exact pixels)']];
  var LOOKS_LOSSY = [['smooth', 'Smooth, fine'], ['smoothLight', 'Smooth, smaller file'], ['detailed', 'Flat, 256 colours'], ['balanced', 'Flat, 64 colours'], ['poster', 'Flat, 16 colours']];
  var GROUPS = [['picture', 'Pictures'], ['animation', 'Animations (every frame)'], ['video', 'Video'], ['audio', 'Sound only']];

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function icon(name) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s; }
  function kb(n) { return n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function status(t) { $('status').textContent = t; }
  function toast(t, err) { if (root.BloodFlow && BloodFlow.toast) BloodFlow.toast(t, err ? { kind: 'error' } : undefined); else status(t); }
  function baseName(n) { return String(n || 'picture').replace(/\.(bgsi|bgmm|bmproj)\.png$/i, '').replace(/\.[^.\/]+$/, '') || 'picture'; }
  function allFormats() { return F.FORMATS.concat(Md ? Md.FORMATS : []); }

  // ------------------------------------------------------------------ what an item is
  /** Videos, sound and moving GIF/APNG/WebP go to FFmpeg whole; everything else as pixels. */
  function isMedia(it) {
    if (it.other) return false;
    if (it.kind === 'video' || it.kind === 'audio') return true;
    return !!it.animated;
  }

  // ------------------------------------------------------------------ options
  function fmt() { return F.format(opts.format); }
  function groupMode(f) { return (opts.modes && opts.modes[f.group]) || (f.group === 'picture' ? opts.mode : 'lossy'); }
  function lossless() { var f = fmt(); return f.modes.indexOf('lossy') < 0 || (groupMode(f) === 'lossless' && f.modes.indexOf('lossless') >= 0); }
  /** Pictures and moving pictures keep their own quality (90 suits pictures, 75 video). */
  function quality() { return fmt().media ? opts.vquality || 75 : opts.quality; }
  function fo() { var f = fmt(); return F.optionValues(f, opts.fo[f.id]); }
  function usable(f) {
    if (f.media && engineOk === false) return false;
    if (f.available && !f.available()) return false;
    if (f.engine === 'ffmpeg' && engineOk === false) return false;
    return true;
  }
  function fillFormats() {
    var sel = $('o-format');
    sel.textContent = '';
    GROUPS.forEach(function (g) {
      var list = allFormats().filter(function (f) { return f.group === g[0] && usable(f); });
      if (!list.length) return;
      var og = document.createElement('optgroup');
      og.label = g[1];
      list.forEach(function (f) { var o = el('option', '', f.name); o.value = f.id; og.appendChild(o); });
      sel.appendChild(og);
    });
    sel.value = opts.format;
    if (sel.value !== opts.format) { opts.format = 'jxl'; sel.value = 'jxl'; }
  }
  /** The format's own options, built from its description. */
  function buildExtra() {
    var f = fmt(), box = $('f-extra'), o = fo(), ll = lossless();
    box.textContent = '';
    (f.options || []).forEach(function (op) {
      if (op.when && !op.when(o, ll)) return;
      var store = function (v) { opts.fo[f.id] = Object.assign({}, opts.fo[f.id] || {}); opts.fo[f.id][op.id] = v; saveOptions(); };
      if (op.type === 'check') {
        var lab = el('label', 'check'), cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = o[op.id] !== false; cb.id = 'x-' + op.id;
        cb.onchange = function () { store(cb.checked); };
        lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + op.label));
        box.appendChild(lab);
      } else if (op.type === 'sizes') {
        var field = el('div', 'field'), sizes = el('div', 'sizes');
        field.appendChild(el('span', '', op.label));
        op.choices.forEach(function (s) {
          var l = el('label', 'chip'), c = document.createElement('input');
          c.type = 'checkbox'; c.checked = (o[op.id] || []).indexOf(s) >= 0; c.value = String(s);
          c.onchange = function () {
            var now = Array.prototype.filter.call(sizes.querySelectorAll('input'), function (x) { return x.checked; }).map(function (x) { return +x.value; });
            if (!now.length) { c.checked = true; return; }
            store(now);
          };
          l.appendChild(c); l.appendChild(document.createTextNode(' ' + s));
          sizes.appendChild(l);
        });
        field.appendChild(sizes);
        box.appendChild(field);
      } else {
        var fl = el('label', 'field'), sel = document.createElement('select');
        fl.appendChild(el('span', '', op.label));
        op.choices.forEach(function (c) { var oo = el('option', '', c[1]); oo.value = c[0]; sel.appendChild(oo); });
        sel.value = String(o[op.id]);
        sel.id = 'x-' + op.id;
        sel.onchange = function () { store(sel.value); };
        fl.appendChild(sel);
        box.appendChild(fl);
      }
    });
  }
  /** Size, frame rate, cut, sound... for animations, videos and sound; the frame for pictures. */
  function buildMedia() {
    var f = fmt(), box = $('f-media'), mo = Md ? Md.commonValues(opts.mo) : {};
    box.textContent = '';
    if (!Md) return;
    var anyVideo = items.some(isMedia), anyStill = items.some(function (it) { return !it.other && !isMedia(it); });
    var sel = function (key, label) {
      var C = Md.COMMON[key], fl = el('label', 'field'), s = document.createElement('select');
      fl.appendChild(el('span', '', label || C.label));
      C.choices.forEach(function (c) { var o = el('option', '', c[1]); o.value = c[0]; s.appendChild(o); });
      s.value = String(mo[key]); s.id = 'm-' + key;
      s.onchange = function () { opts.mo = Object.assign({}, opts.mo); opts.mo[key] = s.value; saveOptions(); };
      fl.appendChild(s);
      box.appendChild(fl);
    };
    var text = function (key, label, ph) {
      var fl = el('label', 'field'), i = document.createElement('input');
      fl.appendChild(el('span', '', label));
      i.type = 'text'; i.value = mo[key] || ''; i.placeholder = ph; i.id = 'm-' + key; i.inputMode = 'decimal';
      i.onchange = function () {
        var v = i.value.trim();
        if (v && !isFinite(Md.seconds(v))) { toast('Write a time like 12.5 or 1:05', true); i.value = mo[key] || ''; return; }
        opts.mo = Object.assign({}, opts.mo); opts.mo[key] = v; saveOptions();
      };
      fl.appendChild(i);
      return fl;
    };
    if (f.group === 'picture') {
      if (anyVideo) box.appendChild(text('frameAt', 'Frame of videos at (seconds)', 'first frame'));
      return;
    }
    if (f.group !== 'audio') { sel('vsize'); sel('fps'); }
    var row = el('div', 'row2');
    row.appendChild(text('start', 'From', '0:00'));
    row.appendChild(text('end', 'To', 'the end'));
    box.appendChild(row);
    if (f.group === 'video') {
      if (!f.noAudio) { sel('audio'); if (mo.audio !== 'remove') sel('abr'); }
      if (anyStill) sel('still');
    }
    if (f.group === 'audio') sel('abr');
  }
  function showTask() {
    var rep = repairing();
    document.querySelectorAll('input[name=task]').forEach(function (r) { r.checked = r.value === opts.task; });
    $('convert-opts').hidden = rep;
    $('repair-opts').hidden = !rep;
    $('btn-go-text').textContent = rep ? 'Repair' : 'Convert';
    $('btn-go-icon').setAttribute('href', rep ? '#i-fix' : '#i-go');
    $('r-deep').checked = opts.repair.deep !== false;
    $('r-reencode').checked = opts.repair.reencode !== false;
    $('r-reencode').disabled = opts.repair.deep === false;
    $('r-where').value = opts.repair.where === 'replace' ? 'replace' : 'copy';
    $('r-where-note').textContent = opts.repair.where === 'replace'
      ? 'A repaired file is written over the damaged one once it reads back without errors. No copy of the damaged file is kept. Files dropped into the list cannot be replaced: save those yourself.'
      : '';
  }
  function showOptions() {
    showTask();
    var f = fmt(), both = f.modes.length > 1, ll = lossless(), media = !!f.media;
    $('o-note').textContent = f.note;
    $('f-mode').hidden = !both;
    document.querySelectorAll('input[name=mode]').forEach(function (r) { r.checked = r.value === (ll ? 'lossless' : 'lossy'); });
    $('o-mode-note').textContent = ll
      ? (f.vector ? 'Exact colours: identical to the picture at 1:1, every pixel.' : media ? 'Every frame stays exactly as it is.' : 'Every pixel stays exactly as it is.')
      : (f.vector ? 'Close to the picture: fewer corners or colours, smaller files.' : media ? 'Smaller files; at quality 75 most people see no difference.' : 'Smaller files; at quality 90 most people see no difference.');
    var noQuality = ll || f.vector || f.quality === false || f.group === 'audio' || (f.media && f.vcodec && Md && Md.VC[f.vcodec] && Md.VC[f.vcodec].lossless) || (f.id === 'frames' && fo().frame !== 'jpg');
    $('f-quality').hidden = !!noQuality;
    $('f-effort').hidden = !f.effort;
    $('f-look').hidden = !f.vector;
    if (f.vector) {
      var list = ll ? LOOKS_LOSSLESS : LOOKS_LOSSY, sel = $('o-look');
      sel.textContent = '';
      list.forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; sel.appendChild(op); });
      if (!list.some(function (o) { return o[0] === opts.look; })) opts.look = ll ? (opts.look && opts.look.indexOf('smooth') === 0 ? 'smooth' : 'exact') : (opts.look === 'exact' ? 'detailed' : 'smooth');
    }
    var alphaPossible = media ? f.alpha || (f.vcodec ? Md.VC[f.vcodec].alpha : true) : F.keepsAlpha(f, fo(), true);
    $('f-alpha').hidden = !alphaPossible || f.group === 'audio';
    $('f-bg').hidden = (alphaPossible && opts.alpha) || media;
    $('f-scale').hidden = media;
    $('o-quality').value = quality(); $('o-quality-v').textContent = quality();
    $('o-effort').value = opts.effort; $('o-effort-v').textContent = opts.effort;
    $('o-look').value = opts.look;
    $('o-scale').value = String(opts.scale);
    $('o-alpha').checked = opts.alpha;
    $('o-bg').value = opts.background;
    $('o-check').checked = opts.check;
    $('o-check-note').textContent = media ? 'Check every result (lossless: frame for frame)' : 'Check every result (lossless: pixel for pixel)';
    buildExtra();
    buildMedia();
  }
  function saveOptions() {
    showOptions();
    if (root.BloodFlow && BloodFlow.storage) BloodFlow.storage.set('options', opts).catch(function () { /* not kept */ });
    // results made with other options are stale
    items.forEach(function (it) { if (it.out && it.out.key !== key()) { it.out = null; it.error = null; it.state = ''; draw(it); } else draw(it); });
    buttons();
  }
  function key() {
    if (repairing()) return JSON.stringify(['repair', opts.repair.deep !== false, opts.repair.reencode !== false]);
    var f = fmt(); return JSON.stringify([opts.format, lossless(), quality(), opts.effort, opts.look, opts.scale, opts.alpha, opts.background, fo(), f.group === 'picture' ? Md && Md.commonValues(opts.mo).frameAt : Md && Md.commonValues(opts.mo)]);
  }
  function bindOptions() {
    document.querySelectorAll('input[name=task]').forEach(function (r) {
      r.onchange = function () { if (!r.checked) return; opts.task = r.value; saveOptions(); if (repairing()) lookAll(); };
    });
    $('r-deep').onchange = function () { opts.repair = Object.assign({}, opts.repair, { deep: this.checked }); saveOptions(); };
    $('r-reencode').onchange = function () { opts.repair = Object.assign({}, opts.repair, { reencode: this.checked }); saveOptions(); };
    $('r-where').onchange = function () { opts.repair = Object.assign({}, opts.repair, { where: this.value }); saveOptions(); };
    $('o-format').onchange = function () { opts.format = this.value; saveOptions(); };
    document.querySelectorAll('input[name=mode]').forEach(function (r) {
      r.onchange = function () {
        if (!r.checked) return;
        var f = fmt();
        opts.modes = Object.assign({}, opts.modes);
        opts.modes[f.group] = r.value;
        if (f.group === 'picture') opts.mode = r.value;
        saveOptions();
      };
    });
    $('o-quality').oninput = function () { $('o-quality-v').textContent = this.value; };
    $('o-quality').onchange = function () { if (fmt().media) opts.vquality = +this.value; else opts.quality = +this.value; saveOptions(); };
    $('o-effort').oninput = function () { $('o-effort-v').textContent = this.value; };
    $('o-effort').onchange = function () { opts.effort = +this.value; saveOptions(); };
    $('o-look').onchange = function () { opts.look = this.value; saveOptions(); };
    $('o-scale').onchange = function () { opts.scale = +this.value; saveOptions(); };
    $('o-alpha').onchange = function () { opts.alpha = this.checked; saveOptions(); };
    $('o-bg').onchange = function () { opts.background = this.value; saveOptions(); };
    $('o-check').onchange = function () { opts.check = this.checked; saveOptions(); };
  }

  // ------------------------------------------------------------------ the list
  /** Still to do: no result for the current options (and, repairing, not found to be fine). */
  function todo(it) { return !it.out && !(repairing() && it.fine === key()) && (repairing() || !it.other); }
  function buttons() {
    $('empty').hidden = items.length > 0;
    $('btn-go').disabled = busy || !items.some(todo);
    $('btn-zip').disabled = busy || !items.some(function (it) { return it.out; });
    $('btn-stop').hidden = !busy;
  }
  function outName(it) {
    var f = fmt();
    return baseName(it.name) + '.' + (f.id === 'bgsi' && mobile ? 'bgsi.png' : f.id === 'frames' ? 'frames.zip' : f.ext);
  }
  function metaOf(it) {
    if (it.other) return [(it.look && it.look.label) || it.other.label, kb(it.size)].join(' · ');
    var i = it.info, parts = [(it.kind === 'unknown' ? (F.extOf(it.name) || '?') : it.animated ? it.kind + ' animation' : it.kind).toUpperCase()];
    if (i && i.video && !i.video.cover) parts.push(i.video.width + ' × ' + i.video.height);
    else if (it.dims) parts.push(it.dims);
    if (i && i.duration && isMedia(it)) parts.push(Md.fmtTime(i.duration));
    if (i && i.video && isMedia(it) && !i.animated) parts.push(i.video.codec + (i.video.fps ? ' ' + Math.round(i.video.fps * 100) / 100 + ' fps' : ''));
    if (i && i.audio) parts.push(i.audio.codec);
    parts.push(kb(it.size));
    return parts.filter(Boolean).join(' · ');
  }
  function draw(it) {
    var li = it.li;
    li.textContent = '';
    var th = el('div', 'thumb');
    if (it.thumb) th.appendChild(it.thumb); else th.appendChild(icon(it.other ? 'file' : it.kind === 'video' ? 'film' : it.kind === 'audio' ? 'sound' : 'pic'));
    var info = el('div', 'info');
    info.appendChild(el('div', 'iname', it.name));
    info.appendChild(el('div', 'meta', metaOf(it)));
    if (it.progress !== undefined) { var p = el('progress'); p.max = 1; if (it.progress >= 0) p.value = it.progress; info.appendChild(p); }
    // a quick look at files that seem damaged (Repair mode, and in Convert mode when reading failed)
    if (it.look && it.look.verdict === 'warning' && !it.out) {
      info.appendChild(el('div', 'look', it.look.problems.join(' ')));
    } else if (it.look && it.look.verdict === 'damaged' && !it.out && (repairing() || it.error || it.readError)) {
      info.appendChild(el('div', 'look', 'Looks damaged: ' + it.look.problems.join('; ')));
    } else if (it.look && it.look.verdict === 'ok' && repairing() && !it.out && !it.error && !it.state) {
      info.appendChild(el('div', 'look ok', it.look.note || (opts.repair.deep !== false ? 'Its structure is fine; Repair also checks every frame' : 'No damage found in its structure')));
    } else if (it.look && it.look.verdict === 'unknown' && repairing() && !it.out && !it.error && !it.state) {
      info.appendChild(el('div', 'look', it.look.note || 'What kind of file this is could not be recognised'));
    }
    var unread = it.readError && !it.out && !it.error && !it.state && !(it.look && it.look.verdict === 'damaged');
    var res = el('div', 'result' + (it.error || unread ? ' bad' : it.out ? ' ok' : ''));
    if (it.error) res.textContent = it.error;
    else if (unread) res.textContent = 'Cannot be read as it is (' + it.readError + ')' + (repairing() ? '' : ': it may be damaged, try Repair');
    else if (it.out && it.out.fmt === 'repair') res.textContent = '→ ' + it.out.name + ' · ' + kb(it.out.size) + (it.out.replaced ? ' · replaced the damaged file' : '') + (it.out.check ? ' · ' + it.out.check : '');
    else if (it.out) res.textContent = '→ ' + it.out.name + ' · ' + kb(it.out.size) + ' (' + Math.round(it.out.size / Math.max(1, it.size) * 100) + '% of the original)' + (it.out.check || '');
    else if (it.state) res.textContent = it.state;
    else if (it.other && !repairing()) res.textContent = 'Only Repair works on this kind of file';
    info.appendChild(res);
    if (it.out && it.out.fmt === 'repair') {
      var det = el('ul', 'details');
      (it.out.fixed || []).forEach(function (t) { det.appendChild(el('li', 'fixed', t)); });
      (it.out.lost || []).forEach(function (t) { det.appendChild(el('li', 'lost', t)); });
      (it.out.notes || []).forEach(function (t) { det.appendChild(el('li', 'note', t)); });
      if (det.children.length) info.appendChild(det);
    }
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
    rm.onclick = function () { items = items.filter(function (x) { return x !== it; }); li.remove(); buttons(); showOptions(); };
    acts.appendChild(save); acts.appendChild(rm);
    li.appendChild(th); li.appendChild(info); li.appendChild(acts);
  }
  function thumbOf(img) {
    var s = Math.min(1, 128 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
    var full = document.createElement('canvas');
    full.width = img.width; full.height = img.height;
    full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    var x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(full, 0, 0, c.width, c.height);
    return c;
  }
  /** A small picture and what is in the file, read once when added (then the pixels are let go). */
  var thumbQueue = Promise.resolve();
  /**
   * What the readers need: { name, kind, info, doc, input } for videos and sound (FFmpeg reads
   * them piece by piece), plus the bytes for pictures (read now, let go after use).
   */
  function fileOf(it, wantBytes) {
    return inputOf(it).then(function (input) {
      var f = { name: it.name, kind: it.kind, info: it.info, doc: it.doc, input: input, bmmf: !!it.bmmf };
      if (!wantBytes && (isMedia(it) && !(it.kind === 'webp' && it.animated))) return f;
      return Src.bytes(it.src).then(function (b) { f.bytes = b; return f; });
    });
  }
  /**
   * What FFmpeg reads: the file in pieces, or for a Blood Media Multi File the Matroska stream it
   * holds (its layout worked out once, from the tables of its clusters).
   */
  function inputOf(it) {
    var i = Src.input(it.src);
    if (!it.bmmf) return Promise.resolve(i);
    if (!it.layout) it.layout = root.BMMF.matroskaLayout({ size: it.size, read: function (a, b) { return Src.range(it.src, a, Math.min(b, it.size)); } });
    return it.layout.then(function (lay) { return i instanceof Uint8Array ? { bmmf: lay, blob: new Blob([i]) } : Object.assign({ bmmf: lay }, i); });
  }
  function makeThumb(it) {
    if (it.other) return;
    thumbQueue = thumbQueue.then(function () {
      if (it.kind === 'video' || it.kind === 'audio' || it.animated) {
        if (!E) throw new Error('FFmpeg is missing');
        return inputOf(it).then(function (inp) { return E.probe(F.ffName(it), inp); }).then(function (info) {
          it.info = info;
          // a .bmmf without pictures is sound (a song with its words …)
          if (it.bmmf && !info.video && info.audio) { it.kind = 'audio'; showOptions(); }
          if (it.animated && it.kind === 'webp') info.duration = info.duration || 0;
          draw(it);
          if (!info.video || (it.kind === 'webp' && it.animated)) {
            if (it.kind === 'webp') return fileOf(it, true).then(function (f) { return F.read(f, {}); }).then(function (img) { it.thumb = thumbOf(img); draw(it); });
            return null;
          }
          var at = info.duration > 2 ? Math.min(1, info.duration / 2) : 0;
          return inputOf(it).then(function (inp) { return E.frame(F.ffName(it), inp, { at: at, maxSide: 256 }); }).then(function (img) { it.thumb = thumbOf(img); draw(it); }, function () { /* no picture */ });
        });
      }
      return fileOf(it, true).then(function (f) { return F.read(f, {}); }).then(function (img) {
        it.dims = img.width + ' × ' + img.height + (img.note ? ' (' + img.note + ')' : '');
        it.thumb = thumbOf(img);
        draw(it);
      });
    }).catch(function (e) {
      // the file cannot be read as it is: say so, and look at what is wrong with it
      it.readError = e.message || String(e);
      lookAt(it);
      draw(it); buttons();
    });
  }
  /**
   * An added file keeps only where its bytes are (js/source.js) and its first 64 KB: whole copies
   * of every video in memory made the module crash with several big files at once.
   */
  var HEAD = 65536;
  function itemOf(src, head, whole) {
    var it = { id: ++seq, name: src.name, src: src, size: src.size, doc: src.doc || null, li: el('li', 'item') };
    it.kind = F.kindOf(head, src.name);
    it.bmmf = !!(root.BMMF && root.BMMF.sniff(head));
    it.other = it.bmmf ? null : otherOf(head, src.name, it.kind);
    it.animated = (it.kind === 'gif' || it.kind === 'png' || it.kind === 'webp') && F.animated(whole || head, it.kind);
    items.push(it);
    $('list').appendChild(it.li);
    draw(it);
    buttons();
    makeThumb(it);
    showOptions();
    if (repairing()) lookAt(it);
    return it;
  }
  /**
   * Files that are not pictures, videos or sound this page reads: documents, archives, programs,
   * text … (only Repair works on them). Other pictures (TIFF, PSD …) stay pictures when they can
   * be read here.
   */
  function otherOf(head, name, kind) {
    var id = Rp && Rp.identify ? Rp.identify(head, name) : null;
    if (id && !id.media && id.group !== 'picture') return id;
    if (F.known(kind)) return null;
    if (id && !id.media) return id;
    var e = F.extOf(name);
    return { kind: 'unknown', label: e ? '.' + e + ' file' : 'file', group: 'other', media: false };
  }
  /** Only files Convert cannot use in the list: Repair is the one thing to do with them. */
  function maybeRepair() {
    if (repairing() || !items.length || !items.every(function (it) { return it.other; })) return;
    opts.task = 'repair';
    saveOptions();
    lookAll();
    status('Switched to Repair: only pictures, videos and sound can be converted');
  }
  /** Bytes already in memory (tests, and files handed over whole). */
  function add(name, bytes, doc) {
    var src = Src.ofBytes(name, bytes);
    src.doc = doc || null;
    return itemOf(src, bytes.subarray(0, HEAD), bytes);
  }
  function addSource(src) {
    return Src.head(src, HEAD).then(function (head) {
      // a GIF is animated when it has a second frame, which can be anywhere: read small GIFs whole
      var gif = F.kindOf(head, src.name) === 'gif' && src.size <= 33554432;
      return (gif ? Src.bytes(src) : Promise.resolve(null)).then(function (whole) { return itemOf(src, head, whole); });
    });
  }
  function addDocs(docs) {
    return (docs || []).reduce(function (p, d) {
      return p.then(function () { return addSource(Src.ofDoc(d)); }).catch(function (e) { toast('Could not read ' + d.name + ': ' + (e.message || e), true); });
    }, Promise.resolve()).then(function () { status(items.length + ' file' + (items.length === 1 ? '' : 's')); maybeRepair(); });
  }
  function addFiles(list) {
    return Array.prototype.reduce.call(list || [], function (p, f) {
      return p.then(function () { return addSource(Src.ofFile(f)); }).catch(function (e) { toast('Could not read ' + f.name + ': ' + (e.message || e), true); });
    }, Promise.resolve()).then(maybeRepair);
  }

  // ------------------------------------------------------------------ converting
  function zipOf(files) {
    var z = {};
    Object.keys(files).forEach(function (n) { z[n] = [files[n], { level: 0 }]; });
    return root.fflate.zipSync(z);
  }
  function convertPicture(it, f, k) {
    var img = null, mo = Md ? Md.commonValues(opts.mo) : {};
    return fileOf(it).then(function (file) { return F.read(file, { scale: opts.scale, at: Md ? Md.seconds(mo.frameAt) : 0 }); }).then(function (px) {
      img = px;
      it.state = 'Converting to ' + f.name + (lossless() ? ' (lossless)' : '');
      draw(it);
      return F.write(img, f.id, { lossless: lossless(), quality: quality(), effort: opts.effort, look: opts.look, alpha: opts.alpha, background: opts.background, name: baseName(it.name), fo: opts.fo[f.id],
        onProgress: function (p) { it.progress = p; draw(it); } });
    }).then(function (bytes) {
      var out = { blob: new Blob([bytes]), size: bytes.length, name: outName(it), key: k, fmt: f.id, check: '' };
      if (!opts.check) return out;
      it.state = 'Checking'; draw(it);
      return F.check(bytes, f.id, img, { alpha: opts.alpha, background: opts.background, fo: opts.fo[f.id] }).then(function (r) {
        out.check = r.exact ? ' · identical, pixel for pixel' : ' · ' + (r.size ? 'reads back as ' + r.size : isFinite(r.psnr) ? r.psnr.toFixed(1) + ' dB PSNR' : 'differs');
        if (lossless() && !r.exact && f.id !== 'bgsi' && !(f.exactWhen && !f.exactWhen(fo()))) out.check += ' — not identical!';
        return out;
      }, function () { out.check = ' · (could not be read back here)'; return out; });
    });
  }
  function convertMedia(it, f, k) {
    var stillInput = !isMedia(it) || (it.kind === 'webp' && it.animated && typeof root.ImageDecoder === 'undefined');
    var file = null;
    var pixels = fileOf(it).then(function (fl) { file = fl; return stillInput ? F.read(fl, { scale: opts.scale }) : null; });
    return pixels.then(function (img) {
      it.state = 'Converting to ' + f.name + (lossless() ? ' (lossless)' : '');
      draw(it);
      var o = { quality: quality(), lossless: lossless(), fo: opts.fo[f.id], mo: opts.mo, alpha: opts.alpha, img: img,
        onProgress: function (p) { it.progress = p; draw(it); } };
      var item = { name: it.name, input: file.input, bytes: file.bytes, kind: it.kind, info: it.info, animatedFrames: !stillInput, bmmf: file.bmmf };
      return Md.convert(item, f.id, o).then(function (res) {
        var bytes = res.files ? zipOf(res.files) : res.bytes;
        var out = { blob: new Blob([bytes]), size: bytes.length, name: outName(it), key: k, fmt: f.id, check: res.count ? ' · ' + res.count + ' frames' : '' };
        // the check reads the result from its Blob: the bytes can go (animated WebP is read back here)
        res.blob = out.blob;
        if (f.id !== 'webp-anim') res.bytes = null;
        bytes = null;
        if (!opts.check || res.files) return out;
        it.state = 'Checking'; it.progress = -1; draw(it);
        return Md.check(res, item, f.id, o).then(function (r) {
          out.check = ' · ' + r.text;
          return out;
        }, function (e) { out.check = ' · (could not be played back: ' + (e.message || e) + ')'; return out; });
      });
    });
  }
  function convertOne(it) {
    var f = fmt(), k = key(), t0 = Date.now();
    it.error = null; it.out = null; it.progress = -1; it.state = 'Reading';
    draw(it);
    var job;
    if (f.media) job = convertMedia(it, f, k);
    else job = convertPicture(it, f, k);
    return job.then(function (out) {
      it.out = out; it.progress = undefined; it.state = '';
      out.ms = Date.now() - t0;
      draw(it);
    }, function (e) {
      var msg = String(e.message || e);
      it.progress = undefined; it.state = ''; it.error = 'Not converted: ' + msg;
      if (/moov|invalid data|damaged|corrupt|truncat|end of file|EOF|overread|header|cannot read|could not read|no picture|decode/i.test(msg)) {
        it.error += ' — the file may be damaged: switch to Repair';
        lookAt(it);
      }
      draw(it);
    });
  }

  // ------------------------------------------------------------------ repairing
  /** What js/repair.js reads: the file in ranges, as a Blob slice when it is one, or as FFmpeg's input. */
  function repairFile(it) {
    var src = it.src;
    return {
      name: it.name, size: it.size, input: Src.input(src),
      read: function (a, b) { return Src.range(src, a, Math.min(b, it.size)); },
      slice: src.file ? function (a, b) { return src.file.slice(a, b); } : src.bytes ? function (a, b) { return new Blob([src.bytes.subarray(a, b)]); } : null
    };
  }
  function refreshFrom(it, r) {
    var input = { blob: r.blob }, n = 'repaired.' + r.ext;
    thumbQueue = thumbQueue.then(function () {
      return E.probe(n, input).then(function (info) {
        it.info = info; it.readError = null;
        if (!info.video || info.video.cover) { draw(it); return null; }
        return E.frame(n, input, { at: info.duration > 2 ? 1 : 0, maxSide: 256 }).then(function (img) { it.thumb = thumbOf(img); draw(it); });
      }).catch(function () { /* still nothing to show */ });
    });
  }
  var lookQueue = Promise.resolve();
  function lookAt(it) {
    if (!Rp || it.look || it.looking) return;
    it.looking = true;
    lookQueue = lookQueue.then(function () {
      if (items.indexOf(it) < 0) return null;
      return Rp.look(repairFile(it), { engine: engineOk === false ? null : E }).then(function (l) { it.look = l; draw(it); }, function () { /* no verdict */ });
    }).then(function () { it.looking = false; });
  }
  function lookAll() { items.forEach(lookAt); }
  function repairOne(it) {
    var k = key(), t0 = Date.now();
    it.error = null; it.out = null; it.fine = null; it.progress = -1; it.state = 'Looking at the file';
    draw(it);
    var o = {
      engine: engineOk === false ? null : E, deep: opts.repair.deep !== false, reencode: opts.repair.reencode !== false,
      onStage: function (t) { it.state = t; draw(it); },
      onProgress: function (p) { it.progress = p; draw(it); },
      readPicture: function (f) { return F.read({ name: f.name, bytes: f.bytes }, {}); },
      writePicture: function (px, id) { return F.format(id) ? F.write(px, id, { lossless: true, quality: 95, alpha: true, name: baseName(it.name) }) : Promise.reject(new Error('This format cannot be written here')); }
    };
    return Rp.run(repairFile(it), o).then(function (r) {
      it.progress = undefined; it.state = '';
      it.look = null;
      if (r.status === 'fine') { it.fine = k; it.state = 'No damage found' + (r.check ? ': ' + r.check : ''); draw(it); return; }
      if (r.status === 'failed') { it.error = 'Not repaired: ' + r.error; draw(it); return; }
      it.out = { blob: r.blob, size: r.blob.size, name: r.name, ext: r.ext, key: k, fmt: 'repair', check: r.check, fixed: r.fixed, lost: r.lost, notes: r.notes, ms: Date.now() - t0 };
      draw(it);
      // a file that could not be read before shows what is in it now
      if (it.readError && E && engineOk !== false) refreshFrom(it, r);
      // a repaired file of another kind is never written over the damaged one (its name would lie)
      var sameKind = String(it.name).toLowerCase().slice(-(r.ext.length + 1)) === '.' + String(r.ext).toLowerCase();
      if (opts.repair.where === 'replace' && !sameKind) {
        it.out.notes = (it.out.notes || []).concat(['kept as a copy: its kind changed, so it was not written over the damaged file']);
        draw(it);
      } else if (opts.repair.where === 'replace' && it.doc && it.doc.writable && BloodFlow.files.saveTo && !/errors remain/.test(r.check || '')) {
        it.state = 'Replacing the damaged file'; draw(it);
        return saveable(r.blob).then(function (data) { return BloodFlow.files.saveTo(it.doc, data); }).then(function () {
          it.out.replaced = true; it.state = ''; draw(it);
        }, function (e) { it.state = ''; it.out.notes = (it.out.notes || []).concat(['the damaged file could not be replaced (' + (e.message || e) + '): save the repaired one yourself']); draw(it); });
      }
    }, function (e) {
      it.progress = undefined; it.state = ''; it.error = 'Not repaired: ' + (e.message || e);
      draw(it);
    });
  }
  var stopped = false;
  function convertAll() {
    if (busy) return;
    busy = true; stopped = false; buttons();
    var rep = repairing(), list = items.filter(todo), done = 0, one = rep ? repairOne : convertOne;
    status((rep ? 'Repairing ' : 'Converting ') + list.length + ' file' + (list.length === 1 ? '' : 's') + '…');
    list.reduce(function (p, it) {
      return p.then(function () { if (stopped) return null; return one(it).then(function () { done++; status((rep ? 'Repaired ' : 'Converted ') + done + ' of ' + list.length); }); });
    }, Promise.resolve()).then(function () {
      busy = false; buttons();
      var ok = items.filter(function (it) { return it.out; }).length;
      if (!rep) { status(ok + ' converted · press the save button of a file, or Save all for one .zip file'); return; }
      var fine = items.filter(function (it) { return it.fine === key(); }).length, bad = items.filter(function (it) { return it.error; }).length;
      status(ok + ' repaired' + (fine ? ' · ' + fine + ' had no damage' : '') + (bad ? ' · ' + bad + ' could not be repaired' : '') + (ok ? ' · press the save button of a file, or Save all for one .zip file' : ''));
    });
  }
  function stop() {
    stopped = true;
    if (E) E.cancel();
    status('Stopped');
  }
  function typesOf(f, name) {
    var ext = /\.([a-z0-9]+)$/i.exec(name);
    return [{ name: f.name, extensions: [ext ? ext[1] : f.ext] }];
  }
  /** BloodFlow 1.2.0 wrote a Blob as "{}": hand it bytes there. */
  function saveable(blob) {
    var v = '0';
    try { v = (BloodFlow.app && BloodFlow.app().version) || '0'; } catch (e) { /* unknown */ }
    var p = v.split('.').map(Number), old = BloodFlow.inApp && (p[0] < 1 || (p[0] === 1 && (p[1] < 2 || (p[1] === 2 && (p[2] || 0) < 1))));
    return old ? blob.arrayBuffer() : Promise.resolve(blob);
  }
  function saveOne(it) {
    if (!it.out) return;
    var f = it.out.fmt === 'repair' ? { name: 'Repaired file', ext: it.out.ext } : F.format(it.out.fmt);
    saveable(it.out.blob).then(function (data) {
      return BloodFlow.files.saveAs(data, { name: it.out.name, types: typesOf(f, it.out.name) });
    }).then(function (d) {
      if (d) toast('Saved ' + d.name);
    }).catch(function (e) { toast('Could not save: ' + (e.message || e), true); });
  }
  /**
   * One .zip of every result, written piece by piece into a Blob (the results are compressed
   * already, so they are stored), so big results never need a second whole copy in memory.
   */
  function zipBlob(entries, onProgress) {
    return new Promise(function (resolve, reject) {
      var parts = [], zip = new root.fflate.Zip(function (err, chunk, final) {
        if (err) { reject(err); return; }
        parts.push(new Blob([chunk]));
        if (final) resolve(new Blob(parts, { type: 'application/zip' }));
      });
      var PIECE = 8 << 20;
      entries.reduce(function (p, e, k) {
        return p.then(function () {
          var f = new root.fflate.ZipPassThrough(e.name);
          zip.add(f);
          var at = 0;
          if (!e.blob.size) { f.push(new Uint8Array(0), true); return null; }
          var next = function () {
            return e.blob.slice(at, at + PIECE).arrayBuffer().then(function (ab) {
              at += ab.byteLength;
              f.push(new Uint8Array(ab), at >= e.blob.size);
              if (onProgress) onProgress(k, entries.length);
              return at < e.blob.size ? next() : null;
            });
          };
          return next();
        });
      }, Promise.resolve()).then(function () { zip.end(); }, reject);
    });
  }
  function saveAll() {
    var done = items.filter(function (it) { return it.out; });
    if (!done.length) return;
    var entries = [], used = {};
    done.forEach(function (it) {
      var n = it.out.name, i = 2;
      while (used[n]) { n = it.out.name.replace(/(\.[^.]+(\.png|\.zip)?)$/, ' (' + i++ + ')$1'); }
      used[n] = 1;
      entries.push({ name: n, blob: it.out.blob });
    });
    status('Packing ' + done.length + ' files…');
    zipBlob(entries, function (k, n) { status('Packing ' + (k + 1) + ' of ' + n + '…'); }).then(saveable).then(function (zip) {
      return BloodFlow.files.saveAs(zip, { name: (opts.task === 'repair' ? 'repaired' : 'converted') + '.zip', types: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    }).then(function (d) {
      status(d ? 'Saved ' + done.length + ' files in ' + d.name : 'Not saved');
      if (d) toast('Saved ' + done.length + ' files in ' + d.name);
    }).catch(function (e) { toast('Could not save: ' + (e.message || e), true); });
  }

  // ------------------------------------------------------------------ start
  function setup() {
    fillFormats();
    bindOptions();
    showOptions();
    buttons();
    $('btn-add').onclick = function () {
      BloodFlow.files.pick({ accept: repairing() ? ['*/*'] : ACCEPT, multiple: true, title: repairing() ? 'Files to repair' : 'Pictures, videos and sound to convert' }).then(addDocs).catch(function (e) { toast(e.message || String(e), true); });
    };
    $('btn-go').onclick = convertAll;
    $('btn-stop').onclick = stop;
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
    // FFmpeg starts in the background; its formats show once it answers
    if (E) E.available().then(function (ok) {
      engineOk = ok;
      if (!ok) { fillFormats(); showOptions(); status('Video and some picture formats are not available here: FFmpeg cannot run in this web view'); }
    });
  }
  root.__bloodreencoder = { items: function () { return items; }, opts: opts, add: add, addFiles: addFiles, convertAll: convertAll, convertOne: convertOne, repairOne: repairOne, saveOptions: saveOptions, busy: function () { return busy; }, fillFormats: fillFormats, version: VERSION };

  BloodFlow.ready().then(function () {
    try { mobile = !!(BloodFlow.app && BloodFlow.app().mobile); } catch (e) { mobile = false; }
    return Promise.resolve(BloodFlow.storage.get('options', null)).then(function (o) {
      if (o) Object.assign(opts, o);
      opts.fo = opts.fo || {}; opts.mo = opts.mo || {};
      // options saved by 1.2 had one mode for everything: it was meant for pictures
      opts.modes = Object.assign({ picture: opts.mode || 'lossless', animation: 'lossy', video: 'lossy', audio: 'lossy' }, (o && o.modes) || {});
      opts.repair = Object.assign({ deep: true, reencode: true, where: 'copy' }, (o && o.repair) || {});
      if (opts.task !== 'repair') opts.task = 'convert';
    });
  }).catch(function () { /* defaults */ }).then(setup);
})(typeof self !== 'undefined' ? self : this);
