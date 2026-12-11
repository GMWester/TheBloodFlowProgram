/*!
 * BloodGraphics files: new, open, save, export (SVG, PNG, JPEG, WebP, PDF), pictures,
 * screenshots and camera photos turned into vector shapes, screen recording and autosave.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var E = root.BGEditor, V = root.BGView, P = root.BGPanels, B = root.BGSI, G = root.BGeom, U = root.BGUnits, BF = root.BFDoc;
  var h = P.h;
  var IO = { VERSION: '1.3.0' };
  function $(id) { return document.getElementById(id); }
  function toast(t, err) { BloodFlow.toast(t, err ? { kind: 'error' } : undefined); }
  function fail(prefix) { return function (e) { IO.busy(false); toast(prefix + (e && e.message ? e.message : e), true); }; }
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '.' + p(d.getMinutes()) + '.' + p(d.getSeconds());
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ------------------------------------------------------------------ modal + busy
  /** Show a dialog; resolves with the id of the button pressed (or null). */
  IO.modal = function (title, kids, buttons) {
    var m = $('modal'), card = $('modal-card');
    card.textContent = '';
    card.appendChild(h('h3', { text: title }));
    kids.forEach(function (k) { if (k) card.appendChild(k); });
    return new Promise(function (resolve) {
      var close = function (v) { m.hidden = true; document.removeEventListener('keydown', key, true); resolve(v); };
      var key = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
      document.addEventListener('keydown', key, true);
      card.appendChild(h('div', { class: 'actions' }, (buttons || [['ok', 'OK', true]]).map(function (b) {
        return h('button', { class: 'bf-btn' + (b[2] ? ' primary' : ''), text: b[1], onclick: function () { close(b[0]); } });
      })));
      m.hidden = false;
      var f = card.querySelector('input,select,button.primary');
      if (f) setTimeout(function () { f.focus(); }, 0);
    });
  };
  IO.busy = function (on, text, f) {
    $('busy').hidden = !on;
    if (text) $('busy-text').textContent = text;
    $('busy-bar').style.width = Math.round((f || 0) * 100) + '%';
  };
  IO.status = function (t) { $('status').textContent = t; };
  function field(label, el) { return h('label', { class: 'row' }, [h('span', { class: 'lbl', text: label }), el]); }
  function sel(options, value) { return h('select', {}, options.map(function (o) { return h('option', { value: o[0], selected: String(o[0]) === String(value) || null, text: o[1] }); })); }

  /** Ask before throwing away unsaved changes. */
  IO.confirmDiscard = function () {
    if (!E.dirty) return Promise.resolve(true);
    return IO.modal('Save changes?', [h('p', { text: '"' + E.name + '" has changes that are not saved.' })], [['cancel', 'Cancel'], ['discard', 'Don\'t save'], ['save', 'Save', true]]).then(function (v) {
      if (v === 'save') return IO.save().then(function () { return !E.dirty; });
      return v === 'discard';
    });
  };

  // ------------------------------------------------------------------ new
  IO.newDoc = function () {
    return IO.confirmDiscard().then(function (ok) {
      if (!ok) return;
      var preset = sel([['', 'Custom']].concat(U.PRESETS.map(function (p, i) { return [i, p.name]; })), 0);
      var w = h('input', { type: 'text', class: 'num', value: '1920' }), hh = h('input', { type: 'text', class: 'num', value: '1080' });
      var unit = sel(U.ORDER.map(function (k) { return [k, B.UNITS[k].name]; }), 'px');
      var bg = sel([['white', 'White'], ['none', 'Transparent'], ['black', 'Black']], 'white');
      preset.onchange = function () { var p = U.PRESETS[+this.value]; if (!p) return; w.value = p.w; hh.value = p.h; unit.value = p.unit; };
      return IO.modal('New drawing', [field('Size', preset), field('Width', w), field('Height', hh), field('Units', unit), field('Background', bg)], [['cancel', 'Cancel'], ['ok', 'Create', true]]).then(function (v) {
        if (v !== 'ok') return;
        var u = unit.value, W = U.parse(w.value, u), H = U.parse(hh.value, u);
        if (!(W > 0 && H > 0)) { toast('Enter a width and a height', true); return; }
        var d = B.newDoc({ widthPx: W, heightPx: H, unit: u, background: bg.value === 'none' ? null : bg.value === 'black' ? '#000000ff' : '#ffffffff' });
        E.setDoc(d, 'Untitled');
      });
    });
  };

  // ------------------------------------------------------------------ open
  IO.open = function () {
    return IO.confirmDiscard().then(function (ok) {
      if (!ok) return;
      return BloodFlow.files.pick({ accept: ['.bgsi', '.svg', 'image/*'], title: 'Open a drawing or a picture' }).then(function (list) { if (list && list[0]) return IO.openDoc(list[0]); });
    }).catch(fail('Could not open: '));
  };
  IO.openDoc = function (d) {
    IO.busy(true, 'Opening', 0.3);
    return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      return IO.openBytes(new Uint8Array(ab), d.name, d);
    }).then(function () { IO.busy(false); }, function (e) { IO.busy(false); throw e; }).catch(fail('Could not open: '));
  };
  /** "Drawing.bgsi" and "Drawing.bgsi.png" (phones) -> "Drawing". */
  function baseName(n) { return String(n || 'Untitled').replace(/\.(bgsi|bgmm|bmproj)\.png$/i, '').replace(/\.[^.]+$/, ''); }
  IO.baseName = baseName;
  IO.openBytes = function (bytes, name, fileDoc) {
    var kind = BF.sniff(bytes);
    if (kind.kind === 'bfdoc') {
      // unpacked in a worker: big converted pictures do not stop the page
      return B.loadAsync(bytes).then(function (o) {
        if (o.format !== 'bgsi') throw new Error('This is a ' + String(o.format).toUpperCase() + ' document, not BGSI');
        // the drawing's own file is saved back to (also "name.bgsi.png" and a PNG that is a drawing)
        var own = fileDoc && fileDoc.writable && /\.(bgsi|png)$/i.test(name || '') ? fileDoc : null;
        E.setDoc(o.doc, baseName(name), own);
        IO.status('Opened ' + name + (o.notes.length ? ' — ' + o.notes.join(' ') : ''));
        // files damaged by BloodFlow 1.2.1 on Android are written back as they should be
        if (o.repaired && own) BloodFlow.files.saveTo(own, o.bytes).then(function () { toast('Repaired ' + name); }, function () { E.dirty = true; });
        else if (o.repaired) { E.dirty = true; toast('This file was damaged by an older BloodFlow on Android. Save it to keep the repaired drawing.'); }
      });
    }
    if (kind.kind === 'svg') {
      var r = B.fromSVG(new TextDecoder().decode(bytes), { title: name });
      E.setDoc(r.doc, baseName(name));
      IO.status('Imported ' + name + (r.warnings.length ? ' — ' + r.warnings.join(' ') : ''));
      return;
    }
    return IO.importPicture(bytes, name, fileDoc, { newDoc: true });
  };

  // ------------------------------------------------------------------ save
  /** Inside a zoom frame: a picture w × h fitted into what the screen shows (its transform), else null. */
  function framePlace(w, h) {
    if (!(V.path && V.path.length)) return null;
    var b = V.visibleDocBox(), bw = b.x1 - b.x0, bh = b.y1 - b.y0, sc = Math.min(bw * 0.8 / w, bh * 0.8 / h);
    return [sc, 0, 0, sc, b.x0 + (bw - w * sc) / 2, b.y0 + (bh - h * sc) / 2];
  }
  IO.save = function (as) {
    if (!E.root) return Promise.resolve();
    IO.busy(true, 'Saving', 0.4);
    return B.saveAsync(E.root, { module: 'BloodGraphics ' + IO.VERSION }).then(function (bytes) {
      IO.busy(false);
      var write = E.file && E.file.writable && !as ? BloodFlow.files.saveTo(E.file, bytes)
        : IO.pngNames().then(function (png) {
          return BloodFlow.files.saveAs(bytes, png
            ? { name: E.name + '.bgsi.png', types: [{ name: 'BloodGraphics Scalable Image (shown as a picture)', extensions: ['png'] }] }
            : { name: E.name + '.bgsi', types: [{ name: 'BloodGraphics Scalable Image', extensions: ['bgsi'] }] });
        });
      return write.then(function (d) {
        if (!d) return;
        E.file = d;
        E.name = baseName(d.name);
        E.dirty = false;
        E.emit('saved');
        IO.clearAutosave();
        IO.status('Saved ' + d.name + ' (' + Math.round(bytes.length / 1024) + ' KB)');
        toast('Saved ' + d.name);
      });
    }).catch(fail('Could not save: '));
  };

  /**
   * Phones: file managers and galleries only show pictures of files that end in .png, so
   * drawings are saved as "name.bgsi.png" there (setting; BloodFlow knows them by the .bgsi).
   */
  IO.pngNames = function () {
    return Promise.resolve(BloodFlow.app ? BloodFlow.app() : null).then(function (app) {
      var phone = app && (app.platform === 'android' || app.platform === 'ios');
      if (!phone) return false;
      return Promise.resolve(BloodFlow.settings && BloodFlow.settings.get ? BloodFlow.settings.get('pngNames') : true).then(function (v) { return v !== false; }, function () { return true; });
    }).catch(function () { return false; });
  };

  // ------------------------------------------------------------------ pictures -> vectors
  /** Resolution stored in a PNG (pHYs) or JPEG (JFIF), in dots per inch, or 0. */
  IO.pictureDpi = function (b) {
    try {
      if (b[0] === 0x89 && b[1] === 0x50) {
        var list = BF.chunks(b);
        for (var i = 0; i < list.length; i++) if (list[i].type === 'pHYs') {
          var d = list[i].data, x = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
          return d[8] === 1 && x ? x * 0.0254 : 0;
        }
      }
      if (b[0] === 0xff && b[1] === 0xd8) {
        for (var p = 2; p + 4 < b.length && b[p] === 0xff;) {
          var marker = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
          if (marker === 0xe0 && b[p + 4] === 0x4a && b[p + 5] === 0x46 && b[p + 6] === 0x49 && b[p + 7] === 0x46) {
            var units = b[p + 11], xd = (b[p + 12] << 8) | b[p + 13];
            return units === 1 ? xd : units === 2 ? xd * 2.54 : 0;
          }
          if (marker === 0xda) break;
          p += 2 + len;
        }
      }
    } catch (e) { /* unknown */ }
    return 0;
  };
  /** Exact pixel values: PNGs are decoded here, other formats by the browser without colour changes. */
  IO.pixelsOf = function (bytes, fileDoc) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      try { return Promise.resolve(BF.decodePng(bytes)); } catch (e) { /* the browser tries */ }
    }
    var blob = new Blob([bytes]);
    return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(function () { return createImageBitmap(blob); }).then(function (bmp) {
      var c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      var x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, c.width, c.height);
    }).catch(function (err) {
      // HEIC, JPEG XR, camera RAW ...: the system decodes them
      if (!fileDoc || !BloodFlow.media || !BloodFlow.media.decodeImage) throw err;
      return BloodFlow.media.decodeImage(fileDoc).then(function (png) {
        return fetch(png.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { return BF.decodePng(new Uint8Array(ab)); });
      });
    });
  };
  var worker = null, jobId = 0;
  IO.convert = function (img, opts) {
    var id = ++jobId;
    worker = worker || new Worker('js/convert-core.js');
    var data = new Uint8ClampedArray(img.data);
    return new Promise(function (resolve, reject) {
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.id !== id) return;
        if (m.progress !== undefined) { IO.busy(true, null, m.progress); return; }
        if (m.error) reject(new Error(m.error)); else resolve(m.result);
      };
      worker.onerror = function (e) { reject(new Error(e.message || 'The converter stopped')); };
      worker.postMessage({ id: id, width: img.width, height: img.height, data: data, opts: opts }, [data.buffer]);
    });
  };
  function countColors(img) {
    var set = new Set(), d = img.data;
    for (var i = 0; i < d.length; i += 4) { if (d[i + 3]) set.add((d[i] << 24 | d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]) >>> 0); if (set.size > 60000) break; }
    return set.size;
  }
  var LOOKS = {
    exact: { colors: 0, smooth: 0, minArea: 0 }, detailed: { colors: 256, smooth: 1, minArea: 4 }, balanced: { colors: 64, smooth: 1, minArea: 8 },
    poster: { colors: 16, smooth: 2, minArea: 16 }, ink: { colors: 8, smooth: 3, minArea: 32 },
    // smooth pictures (lib/smooth.js): tol = how many colour levels a pixel may move to save corners
    smoothExact: { mode: 'smooth', tol: 0 }, smoothVeryFine: { mode: 'smooth', tol: 2 }, smoothFine: { mode: 'smooth', tol: 4 },
    smoothMedium: { mode: 'smooth', tol: 8 }, smoothLight: { mode: 'smooth', tol: 16 }
  };
  var DETAIL = [['0', 'Exact: identical to the picture at 1:1'], ['2', 'Very fine'], ['4', 'Fine'], ['8', 'Medium (smaller file)'], ['16', 'Light (smallest file)']];
  IO.LOOKS = LOOKS;
  /** Ask how to convert a picture: { mode, colors, smooth, minArea, size, target } or null. */
  function convertOptions(img, dpi, kind) {
    var many = countColors(img);
    var mode = sel([['smooth', 'Smooth: no pixels when zoomed in (colours blend, like the photo)'], ['linked', 'Flat colours: linked pixels (same colours linked at their centres)'], ['squares', 'Flat colours: exact squares']], many > 60000 ? 'smooth' : 'linked');
    var look = sel([['exact', 'Exact colours (identical at 1:1)'], ['detailed', '256 colours'], ['balanced', '64 colours'], ['poster', '16 colours'], ['ink', '8 colours']], many > 60000 ? 'detailed' : 'exact');
    var detail = sel(DETAIL, many > 60000 ? '4' : '0');
    var sizes = [['pixel', 'One page pixel per picture pixel (' + img.width + ' × ' + img.height + ' px)']];
    if (dpi) sizes.unshift(['dpi', 'As the picture says: ' + U.format(B.toPx(img.width / dpi, 'in'), E.doc ? E.doc.canvas.unit || 'mm' : 'mm') + ' wide (' + Math.round(dpi) + ' dpi)']);
    if (E.doc) sizes.push(['fit', 'Fit the page']);
    var size = sel(sizes, sizes[0][0]);
    var target = E.doc ? sel([['layer', 'Add to this drawing as a new layer'], ['new', 'Open as a new drawing']], kind === 'screenshot' ? 'new' : 'layer') : null;
    var note = h('p', { class: 'muted small' });
    var lookRow = field('Colours', look), detailRow = field('Detail', detail);
    var show = function () {
      var smooth = mode.value === 'smooth';
      lookRow.hidden = smooth; detailRow.hidden = !smooth;
      note.textContent = smooth ? 'Triangles whose corners carry the pixels\' colours and blend between them: at 1:1 it looks like the picture, zoomed in the colours flow smoothly instead of showing squares. Less detail merges even areas into bigger triangles (smaller file).'
        : many > 60000 ? 'This picture has more than 60,000 colours (a photo?). Exact colours keep it identical but make a large drawing; Smooth suits photos.' : '';
    };
    mode.onchange = show;
    show();
    return IO.modal('Turn the picture into vector shapes', [field('Shapes', mode), lookRow, detailRow, field('Size', size), target ? field('Where', target) : null, note], [['cancel', 'Cancel'], ['ok', 'Convert', true]]).then(function (v) {
      if (v !== 'ok') return null;
      if (mode.value === 'smooth') return { mode: 'smooth', tol: +detail.value, size: size.value, target: target ? target.value : 'new' };
      return Object.assign({ mode: mode.value, size: size.value, target: target ? target.value : 'new' }, LOOKS[look.value]);
    });
  }
  /**
   * Convert picture bytes (or pixels) into a mosaic item: into a new drawing or as a new layer.
   * opts: { newDoc, quiet (use opts as given), kind: 'picture'|'screenshot'|'photo', look }
   */
  IO.importPicture = function (bytesOrPixels, name, fileDoc, opts) {
    opts = opts || {};
    var isBytes = bytesOrPixels instanceof Uint8Array, dpi = isBytes ? IO.pictureDpi(bytesOrPixels) : 0;
    var start = isBytes ? IO.pixelsOf(bytesOrPixels, fileDoc) : Promise.resolve(bytesOrPixels);
    return start.then(function (img) {
      var ask = opts.quiet ? Promise.resolve(Object.assign({ mode: 'linked', size: 'pixel', target: opts.newDoc || !E.doc ? 'new' : 'layer' }, opts.look || LOOKS.exact)) : convertOptions(img, dpi, opts.kind);
      return ask.then(function (o) {
        if (!o) return;
        if (opts.newDoc && !opts.quiet && o.target === 'layer' && !E.doc) o.target = 'new';
        if (opts.newDoc && E.doc && o.target === 'new' && E.dirty && !opts.confirmed) {
          return IO.confirmDiscard().then(function (ok) { if (ok) return run(img, o); });
        }
        return run(img, o);
      });
    }).catch(fail('This picture could not be read: '));
    function run(img, o) {
      IO.busy(true, opts.kind === 'screenshot' ? 'Converting the screenshot' : 'Converting', 0);
      return IO.convert(img, { mode: o.mode, colors: o.colors, smooth: o.smooth, minArea: o.minArea, tol: o.tol }).then(function (res) {
        IO.busy(false);
        var title = baseName(name), st = res.stats, layerName = opts.kind === 'screenshot' ? 'Screenshot' : opts.kind === 'photo' ? 'Photo' : title;
        if (res.smooth) return placeSmooth(res, o, title, layerName);
        var exact = st.exact && !o.colors && !o.minArea;
        // identical at 1:1: the picture's own pixels are the drawing's pixels (shown at once)
        var seed = function (item) { if (exact && B.seedPixels) B.seedPixels(item.m, img); return item; };
        var scale = 1;
        if (o.size === 'dpi' && dpi) scale = 96 / dpi;
        if (o.target === 'new' || !E.doc) {
          var d = B.newDoc({ widthPx: res.width * scale, heightPx: res.height * scale, background: null, title: title, unit: o.size === 'dpi' ? 'mm' : 'px' });
          d.meta.source = opts.kind || 'picture';
          d.layers[0].name = layerName;
          d.layers[0].items.push(seed(B.mosaicFrom(d, res, scale, layerName)));
          E.setDoc(d, title);
          if (scale === 1) V.actual();
        } else {
          if (o.size === 'fit') scale = Math.min(E.doc.canvas.width / res.width, E.doc.canvas.height / res.height);
          E.begin('Add picture');
          var l = E.addLayer('vector', layerName);
          var it = seed(B.mosaicFrom(E.doc, res, 1, layerName)), fp = framePlace(res.width, res.height);
          if (fp) it.tf = fp; else if (scale !== 1) it.tf = G.scale(scale, scale);
          E.addItem(it, l);
          E.commit();
          E.select([it]);
        }
        IO.status(res.width + ' × ' + res.height + ' px ' + (opts.kind || 'picture') + ' → ' + st.colors + ' colours, ' + st.loops + ' outlines, ' + st.points + ' points' +
          (exact ? ' · identical to the original at 1:1, every pixel checked' : st.exact ? ' · exact to the ' + st.colors + ' colours at 1:1' : ''));
      });
    }
    /** A smooth picture into a new drawing or a new layer. */
    function placeSmooth(res, o, title, layerName) {
      var scale = 1;
      if (o.size === 'dpi' && dpi) scale = 96 / dpi;
      var it;
      if (o.target === 'new' || !E.doc) {
        var d = B.newDoc({ widthPx: res.width * scale, heightPx: res.height * scale, background: null, title: title, unit: o.size === 'dpi' ? 'mm' : 'px' });
        d.meta.source = opts.kind || 'picture';
        d.layers[0].name = layerName;
        it = B.smoothFrom(d, res, scale, layerName);
        d.layers[0].items.push(it);
        E.setDoc(d, title);
        if (scale === 1) V.actual();
      } else {
        if (o.size === 'fit') scale = Math.min(E.doc.canvas.width / res.width, E.doc.canvas.height / res.height);
        E.begin('Add picture');
        var l = E.addLayer('vector', layerName);
        var fp2 = framePlace(res.width, res.height);
        it = B.smoothFrom(E.doc, res, fp2 ? 1 : scale, layerName);
        if (fp2) it.tf = fp2;
        E.addItem(it, l);
        E.commit();
        E.select([it]);
      }
      var st = res.stats, px = res.width * res.height;
      IO.status(res.width + ' × ' + res.height + ' px ' + (opts.kind || 'picture') + ' → smooth shapes: ' + st.corners.toLocaleString() + ' corners (' + Math.round(st.corners / px * 100) + ' % of the pixels)' +
        (st.exact ? ' · identical to the original at 1:1' : ' · detail ' + st.tol));
    }
  };
  IO.importPictureFile = function () {
    return BloodFlow.files.pick({ accept: ['image/*'], title: 'Choose a picture' }).then(function (list) {
      if (!list || !list[0]) return;
      var d = list[0];
      return fetch(d.url).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { return IO.importPicture(new Uint8Array(ab), d.name, d, {}); });
    }).catch(fail(''));
  };

  // ------------------------------------------------------------------ screenshot
  IO.screenshot = function () {
    if (!BloodFlow.screen) { toast('This version of BloodFlow cannot take screenshots', true); return; }
    return BloodFlow.screen.capabilities().then(function (c) {
      if (!c.screenshot) { toast(c.note || 'Screenshots are not available on this device', true); return; }
      var delay = sel([[0, 'Now'], [3, 'In 3 seconds'], [5, 'In 5 seconds'], [10, 'In 10 seconds']], 0);
      var target = E.doc ? sel([['new', 'Open as a new drawing'], ['layer', 'Add to this drawing as a new layer']], 'new') : null;
      var shapes = sel([['exact', 'Flat colours (crisp, identical at 1:1)'], ['smoothExact', 'Smooth: no pixels when zoomed in (identical at 1:1)']], 'exact');
      return IO.modal('Screenshot', [h('p', { class: 'muted', text: 'The whole screen becomes vector shapes with exact colours: identical to the screen, pixel for pixel, at 1:1.' }), field('When', delay), field('Shapes', shapes), target ? field('Where', target) : null,
        h('p', { class: 'muted small', text: 'Use a delay to switch to another window first.' })], [['cancel', 'Cancel'], ['ok', 'Take screenshot', true]]).then(function (v) {
        if (v !== 'ok') return;
        var where = target ? target.value : 'new';
        return countdown(+delay.value).then(function () { return wait(250); }).then(function () {
          IO.status('Taking a screenshot…');
          return BloodFlow.screen.screenshot();
        }).then(function (d) { return fetch(d.url).then(function (r) { return r.arrayBuffer(); }); }).then(function (ab) {
          var px = BF.decodePng(new Uint8Array(ab));
          IO.lastShot = px;
          return IO.importPicture(px, 'Screenshot ' + stamp(), null, { quiet: true, kind: 'screenshot', newDoc: where === 'new', confirmed: false, look: LOOKS[shapes.value] || LOOKS.exact });
        });
      });
    }).catch(fail('Screenshot: '));
  };
  function countdown(seconds) {
    var el = $('count');
    if (!seconds) return Promise.resolve();
    el.hidden = false;
    return new Promise(function (resolve) {
      (function tick(n) {
        if (n <= 0) { el.hidden = true; el.textContent = ''; resolve(); return; }
        el.textContent = String(n);
        setTimeout(function () { tick(n - 1); }, 1000);
      })(seconds);
    });
  }

  // ------------------------------------------------------------------ screen recording
  IO.recording = false;
  IO.toggleRecording = function () {
    if (!BloodFlow.screen) return;
    if (IO.recording) {
      IO.status('Saving the recording…');
      return BloodFlow.screen.stopRecording().then(function (d) {
        IO.recording = false; E.emit('recording');
        IO.status('Recording saved: ' + d.name);
        toast('Recording saved: ' + d.name);
      }).catch(function (e) { IO.recording = false; E.emit('recording'); fail('Recording: ')(e); });
    }
    return BloodFlow.screen.capabilities().then(function (c) {
      if (!c.recordNative) { toast(c.note || 'Screen recording is not available here', true); return; }
      var audio = h('input', { type: 'checkbox', checked: !!c.audio });
      return IO.modal('Record the screen', [h('p', { class: 'muted', text: 'Records the whole screen as a video. Press the record button again to stop.' }), c.audio ? h('label', { class: 'check' }, [audio, 'Record sound']) : null], [['cancel', 'Cancel'], ['ok', 'Start recording', true]]).then(function (v) {
        if (v !== 'ok') return;
        return BloodFlow.screen.startRecording({ audio: c.audio && audio.checked }).then(function () { IO.recording = true; E.emit('recording'); IO.status('Recording the screen…'); });
      });
    }).catch(fail('Recording: '));
  };

  // ------------------------------------------------------------------ camera
  var cam = { stream: null, facing: 'environment', device: '', pworker: null, pbusy: false, pid: 0, open: false };
  function camMsg(t) { $('cam-msg').hidden = !t; $('cam-msg').textContent = t || ''; }
  function stopStream() { if (cam.stream) cam.stream.getTracks().forEach(function (t) { t.stop(); }); cam.stream = null; $('cam-video').srcObject = null; }
  function startStream() {
    stopStream();
    camMsg('Starting the camera…');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camMsg('No camera access here.'); return; }
    var wh = $('cam-res').value.split('x').map(Number), c = { width: { ideal: wh[0] }, height: { ideal: wh[1] } };
    if (cam.device) c.deviceId = { exact: cam.device }; else c.facingMode = { ideal: cam.facing };
    navigator.mediaDevices.getUserMedia({ video: c, audio: false }).then(function (s) {
      if (!cam.open) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      cam.stream = s;
      var v = $('cam-video');
      v.srcObject = s;
      var pp = v.play(); if (pp && pp.catch) pp.catch(function () { /* muted autoplay */ });
      var tr = s.getVideoTracks()[0], set = tr && tr.getSettings ? tr.getSettings() : {};
      v.classList.toggle('mirror', set.facingMode === 'user' || (!set.facingMode && cam.facing === 'user' && !cam.device));
      camMsg('');
      listCameras();
      v.onloadedmetadata = function () { $('cam-info').textContent = v.videoWidth + ' × ' + v.videoHeight; previewLoop(); };
    }).catch(function (e) {
      var n = e && e.name;
      camMsg(n === 'NotAllowedError' ? 'BloodFlow was not allowed to use the camera. Allow it in your system settings and try again.' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'No camera was found.' : 'The camera could not start: ' + (e && e.message || e));
    });
  }
  function listCameras() {
    if (!navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      var cams = list.filter(function (d) { return d.kind === 'videoinput'; }), s = $('cam-dev');
      s.textContent = '';
      s.appendChild(h('option', { value: '', text: 'Default' }));
      cams.forEach(function (d, i) { s.appendChild(h('option', { value: d.deviceId, text: d.label || 'Camera ' + (i + 1) })); });
      s.value = cam.device;
      s.parentNode.hidden = cams.length < 2;
      $('cam-flip').hidden = cams.length < 2;
    });
  }
  function look() { return LOOKS[$('cam-look').value] || LOOKS.balanced; }
  var grab = null;
  function previewLoop() {
    var v = $('cam-video'), pc = $('cam-preview'), px = pc.getContext('2d');
    if (!cam.open || !$('cam-live').checked || cam.pbusy || !cam.stream) { if (!$('cam-live').checked) px.clearRect(0, 0, pc.width, pc.height); return; }
    if (!v.videoWidth) { setTimeout(previewLoop, 150); return; }
    var w = 320, hh = Math.max(1, Math.round(v.videoHeight / v.videoWidth * w));
    grab = grab || document.createElement('canvas');
    grab.width = w; grab.height = hh;
    var g = grab.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, w, hh);
    var img = g.getImageData(0, 0, w, hh), L = look();
    if (L.mode === 'smooth') { px.clearRect(0, 0, pc.width, pc.height); setTimeout(previewLoop, 300); return; } // smooth looks like the photo
    cam.pworker = cam.pworker || new Worker('js/convert-core.js');
    cam.pbusy = true;
    var id = ++cam.pid;
    cam.pworker.onmessage = function (e) {
      var m = e.data;
      if (m.id !== id || m.progress !== undefined) return;
      cam.pbusy = false;
      if (m.result) drawPreview(m.result);
      if (cam.open) setTimeout(previewLoop, 40);
    };
    var area = Math.max(0, Math.round(L.minArea * (w / v.videoWidth) * (w / v.videoWidth)));
    cam.pworker.postMessage({ id: id, width: w, height: hh, data: img.data, opts: { mode: 'linked', colors: L.colors || 128, smooth: L.smooth, minArea: area, check: false } }, [img.data.buffer]);
  }
  function drawPreview(res) {
    var pc = $('cam-preview'), px = pc.getContext('2d'), r = pc.getBoundingClientRect(), d = root.devicePixelRatio || 1;
    pc.width = Math.round(r.width * d); pc.height = Math.round(r.height * d);
    var s = Math.min(pc.width / res.width, pc.height / res.height), ox = (pc.width - res.width * s) / 2, oy = (pc.height - res.height * s) / 2;
    px.setTransform(1, 0, 0, 1, 0, 0);
    px.clearRect(0, 0, pc.width, pc.height);
    if ($('cam-video').classList.contains('mirror')) px.setTransform(-s, 0, 0, s, pc.width - ox, oy); else px.setTransform(s, 0, 0, s, ox, oy);
    for (var k = 0; k < res.colors.length; k++) {
      var p = new Path2D(), pts = res.pts;
      for (var l = res.shapeLoops[k]; l < res.shapeLoops[k + 1]; l++) {
        var a = res.loopPts[l] * 2, b = res.loopPts[l + 1] * 2;
        p.moveTo(pts[a], pts[a + 1]);
        for (var i = a + 2; i < b; i += 2) p.lineTo(pts[i], pts[i + 1]);
        p.closePath();
      }
      px.fillStyle = B.css(B.packedHex(res.colors[k]));
      px.fill(p);
      px.strokeStyle = px.fillStyle; px.lineWidth = 0.6; px.stroke(p);
    }
  }
  IO.openCamera = function () { cam.open = true; $('cam').hidden = false; startStream(); };
  IO.closeCamera = function () { cam.open = false; $('cam').hidden = true; stopStream(); var pc = $('cam-preview'); pc.getContext('2d').clearRect(0, 0, pc.width, pc.height); };
  function setupCamera() {
    $('cam-close').onclick = IO.closeCamera;
    $('cam-dev').onchange = function () { cam.device = this.value; startStream(); };
    $('cam-flip').onclick = function () { cam.device = ''; cam.facing = cam.facing === 'user' ? 'environment' : 'user'; startStream(); };
    $('cam-res').onchange = startStream;
    $('cam-live').onchange = previewLoop;
    $('cam-look').onchange = function () {
      if (this.value === 'exact') toast('Exact keeps every pixel of the photo: identical at 1:1, but large files that draw slowly when zoomed.');
      else if (this.value.indexOf('smooth') === 0) toast('Smooth: the photo as triangles whose colours blend, so zooming in never shows a pixel.');
      previewLoop();
    };
    document.addEventListener('keydown', function (e) { if (cam.open && e.key === 'Escape') IO.closeCamera(); });
    $('cam-shoot').onclick = function () {
      var v = $('cam-video');
      if (!cam.stream || !v.videoWidth) return;
      $('cam-shoot').disabled = true;
      countdownIn($('cam-count'), +$('cam-timer').value).then(function () {
        var c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        var x = c.getContext('2d');
        x.drawImage(v, 0, 0, c.width, c.height);
        var img = x.getImageData(0, 0, c.width, c.height);
        $('cam-flash').classList.add('on');
        setTimeout(function () { $('cam-flash').classList.remove('on'); }, 60);
        $('cam-shoot').disabled = false;
        var where = $('cam-where').value;
        setTimeout(IO.closeCamera, 250);
        return IO.importPicture(img, 'Photo ' + stamp(), null, { quiet: true, kind: 'photo', newDoc: where === 'new' || !E.doc, look: look() });
      }).catch(function (e) { $('cam-shoot').disabled = false; fail('Camera: ')(e); });
    };
  }
  function countdownIn(el, seconds) {
    if (!seconds) return Promise.resolve();
    el.hidden = false;
    return new Promise(function (resolve) {
      (function tick(n) { if (n <= 0) { el.hidden = true; resolve(); return; } el.textContent = String(n); setTimeout(function () { tick(n - 1); }, 1000); })(seconds);
    });
  }

  // ------------------------------------------------------------------ export
  IO.exportDialog = function () {
    if (!E.root) return;
    var deep = V.path && V.path.length;
    var fmt = sel([['png', 'PNG picture'], ['jpeg', 'JPEG picture'], ['webp', 'WebP picture'], ['svg', 'SVG (vector)'], ['pdf', 'PDF (vector)'], ['view', 'PNG of what you see (this zoom)']], deep ? 'view' : IO.lastExport || 'png');
    var dpi = E.root.canvas.dpi || 96;
    var scale = h('input', { type: 'text', class: 'num', value: '1' });
    var info = h('p', { class: 'muted small' });
    var transparent = h('input', { type: 'checkbox', checked: !E.root.canvas.background });
    var crisp = h('input', { type: 'checkbox', checked: E.root.meta && E.root.meta.source === 'screenshot' });
    var rasterRows = h('div', {}, [field('Scale', scale), info, h('label', { class: 'check' }, [transparent, 'Transparent background (PNG, WebP)'])]);
    var svgRows = h('div', {}, [h('label', { class: 'check' }, [crisp, 'Sharp edges (converted pictures show their exact pixels at 100%)'])]);
    var upd = function () {
      var f = fmt.value, s = parseFloat(scale.value) || 1;
      rasterRows.hidden = !(f === 'png' || f === 'jpeg' || f === 'webp');
      svgRows.hidden = f !== 'svg';
      if (f === 'view') { rasterRows.hidden = true; return; }
      info.textContent = Math.round(E.root.canvas.width * s) + ' × ' + Math.round(E.root.canvas.height * s) + ' px' + (dpi !== 96 ? ' · scale ' + (dpi / 96).toFixed(2) + ' gives ' + dpi + ' dpi' : '') + (s === 1 ? ' · converted pictures come out identical' : '');
    };
    fmt.onchange = upd; scale.oninput = upd;
    upd();
    return IO.modal('Export', [field('Format', fmt), rasterRows, svgRows], [['cancel', 'Cancel'], ['ok', 'Export', true]]).then(function (v) {
      if (v !== 'ok') return;
      IO.lastExport = fmt.value;
      return IO.exportAs(fmt.value, { scale: parseFloat(scale.value) || 1, transparent: transparent.checked, crisp: crisp.checked });
    });
  };
  IO.exportAs = function (fmt, o) {
    o = o || {};
    IO.busy(true, 'Exporting', 0.3);
    var make;
    if (fmt === 'svg') make = Promise.resolve({ data: B.toSVG(E.root, { crisp: o.crisp }), ext: 'svg', name: 'SVG picture' });
    else if (fmt === 'pdf') make = Promise.resolve({ data: IO.toPDF(E.root), ext: 'pdf', name: 'PDF document' });
    else if (fmt === 'view') {
      // what the screen shows, at its own pixels (also deep inside zoom frames)
      var px = V.contentPixels();
      make = px ? Promise.resolve({ data: BF.encodePng(px, { lossless: true }), ext: 'png', name: 'PNG picture' }) : Promise.reject(new Error('nothing on the screen'));
    } else make = IO.rasterBytes(fmt, o);
    return make.then(function (out) {
      IO.busy(false);
      return BloodFlow.files.saveAs(out.data, { name: E.name + '.' + out.ext, types: [{ name: out.name, extensions: [out.ext] }] });
    }).then(function (d) { if (d) { toast('Exported ' + d.name); IO.status('Exported ' + d.name); } }).catch(fail('Could not export: '));
  };
  /** The drawing as picture bytes. PNG at scale 1 keeps converted pictures identical. */
  IO.rasterBytes = function (fmt, o) {
    var s = o.scale || 1, doc = E.root;
    var img = B.rasterize(B.bakeSymmetry(Object.assign({}, doc, { canvas: Object.assign({}, doc.canvas, { background: o.transparent && fmt !== 'jpeg' ? null : doc.canvas.background || (fmt === 'jpeg' ? '#ffffffff' : null) }) })), { scale: s });
    if (fmt === 'png') return Promise.resolve({ data: BF.encodePng(img, { lossless: true }), ext: 'png', name: 'PNG picture' });
    var c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(img, 0, 0);
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) {
        if (!b) { reject(new Error('This format is not supported here')); return; }
        b.arrayBuffer().then(function (ab) { resolve({ data: new Uint8Array(ab), ext: fmt === 'jpeg' ? 'jpg' : fmt, name: fmt.toUpperCase() + ' picture' }); });
      }, 'image/' + fmt, 0.92);
    });
  };

  // ------------------------------------------------------------------ PDF
  /** A vector PDF of the drawing (one page, size in points). */
  IO.toPDF = function (src) {
    var doc = B.bakeSymmetry(src), W = doc.canvas.width * 0.75, H = doc.canvas.height * 0.75;
    var out = [], gs = {}, gsN = 0, shades = [], usesFont = false, meshes = [], images = [];
    var f = function (v) { var s = (Math.round(v * 1000) / 1000).toString(); return s === '-0' ? '0' : s; };
    var rgb = function (hex) { var c = B.rgba(hex); return f(c[0] / 255) + ' ' + f(c[1] / 255) + ' ' + f(c[2] / 255); };
    var alphaOf = function (hex) { return B.rgba(hex)[3]; };
    var gstate = function (ca, CA) { var k = f(ca) + '/' + f(CA); if (!gs[k]) gs[k] = { name: 'GS' + (++gsN), ca: ca, CA: CA }; return '/' + gs[k].name + ' gs'; };
    var pathOps = function (subs) {
      var ops = [];
      subs.forEach(function (s) {
        if (!s.nodes.length) return;
        ops.push(f(s.nodes[0].x) + ' ' + f(s.nodes[0].y) + ' m');
        G.segments(s).forEach(function (c) {
          var line = c[1].x === c[0].x && c[1].y === c[0].y && c[2].x === c[3].x && c[2].y === c[3].y;
          ops.push(line ? f(c[3].x) + ' ' + f(c[3].y) + ' l' : f(c[1].x) + ' ' + f(c[1].y) + ' ' + f(c[2].x) + ' ' + f(c[2].y) + ' ' + f(c[3].x) + ' ' + f(c[3].y) + ' c');
        });
        if (s.closed) ops.push('h');
      });
      return ops.join('\n');
    };
    var shading = function (paint, bb) {
      var mx = function (v) { return paint.units === 'user' ? v : bb.x0 + v * (bb.x1 - bb.x0); }, my = function (v) { return paint.units === 'user' ? v : bb.y0 + v * (bb.y1 - bb.y0); };
      var stops = (paint.stops || []).slice().sort(function (a, b) { return a[0] - b[0]; });
      var coords = paint.type === 'radial'
        ? [mx(paint.fx === undefined ? paint.cx : paint.fx), my(paint.fy === undefined ? paint.cy : paint.fy), 0, mx(paint.cx), my(paint.cy), (paint.units === 'user' ? paint.r : paint.r * Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0))]
        : [mx(paint.x1), my(paint.y1), mx(paint.x2), my(paint.y2)];
      shades.push({ type: paint.type === 'radial' ? 3 : 2, coords: coords, stops: stops });
      return '/Sh' + shades.length;
    };
    out.push('0.75 0 0 -0.75 0 ' + f(H) + ' cm');
    if (doc.canvas.background) out.push('q ' + rgb(doc.canvas.background) + ' rg ' + gstate(alphaOf(doc.canvas.background), 1) + ' 0 0 ' + f(doc.canvas.width) + ' ' + f(doc.canvas.height) + ' re f Q');
    var rc = { values: (function () { var v = {}; (doc.channels || []).forEach(function (c) { v[c.name] = c.value || 0; }); return v; })(), boneCache: {} };
    function item(it, opacity) {
      if (it.visible === false) return;
      var st = it.style || {}, op = opacity * (st.opacity === undefined ? 1 : st.opacity);
      if (it.type === 'group') {
        out.push('q');
        if (it.tf) out.push(it.tf.map(f).join(' ') + ' cm');
        (it.items || []).forEach(function (c) { item(c, op); });
        out.push('Q');
        return;
      }
      if (it.type === 'mosaic') {
        var m = it.m;
        out.push('q');
        if (it.tf) out.push(it.tf.map(f).join(' ') + ' cm');
        out.push('0.3 w 1 j');
        for (var s = 0; s < m.colors.length; s++) {
          var hex = B.packedHex(m.colors[s]), a = alphaOf(hex);
          if (!a) continue;
          var ops = [];
          B.mosaicLoops(m, s).forEach(function (l) { ops.push(f(l[0]) + ' ' + f(l[1]) + ' m'); for (var i = 2; i < l.length; i += 2) ops.push(f(l[i]) + ' ' + f(l[i + 1]) + ' l'); ops.push('h'); });
          out.push(rgb(hex) + ' rg ' + rgb(hex) + ' RG ' + gstate(a * op, a * op) + '\n' + ops.join('\n') + (a >= 1 ? ' B' : ' f'));
        }
        out.push('Q');
        return;
      }
      if (it.type === 'smooth') {
        // a smooth picture: PDF's own triangles with blended corners (ShadingType 4), so it
        // stays smooth when zoomed in; very big or see-through ones go in as their picture
        var sm = it.sm, grid = B.smoothGrid(sm);
        out.push('q');
        if (it.tf) out.push(it.tf.map(f).join(' ') + ' cm');
        out.push(gstate(op, op) + ' 0 0 ' + f(sm.w) + ' ' + f(sm.h) + ' re W n');
        if (!sm.alpha && root.BSmooth.count(sm, grid) <= 3000000) {
          meshes.push(sm);
          out.push('/SM' + meshes.length + ' sh');
        } else {
          images.push(sm);
          out.push(f(sm.w) + ' 0 0 ' + f(-sm.h) + ' 0 ' + f(sm.h) + ' cm /Im' + images.length + ' Do');
        }
        out.push('Q');
        return;
      }
      if (it.type === 'text') {
        usesFont = true;
        var fill = typeof st.fill === 'string' ? st.fill : '#000000ff', size = it.size || 32, lh = (it.lineHeight || 1.25) * size;
        out.push('q');
        if (it.tf) out.push(it.tf.map(f).join(' ') + ' cm');
        out.push(rgb(fill) + ' rg ' + gstate(alphaOf(fill) * op, 1));
        String(it.text || '').split('\n').forEach(function (line, i) {
          var t = line.replace(/[\\()]/g, function (c) { return '\\' + c; }).replace(/[^\x20-\x7e]/g, '?');
          var w = line.length * size * 0.5, x = (it.x || 0) - (it.align === 'center' ? w / 2 : it.align === 'right' ? w : 0);
          out.push('BT /F1 ' + f(size) + ' Tf 1 0 0 -1 ' + f(x) + ' ' + f((it.y || 0) + i * lh) + ' Tm (' + t + ') Tj ET');
        });
        out.push('Q');
        return;
      }
      var r = B.resolve(doc, it, rc);
      if (!r.subs.length) return;
      var subs = G.transformPath(r.subs, r.tf), bb = G.pathBounds(subs), path = pathOps(subs), rst = r.style || st;
      var hasStroke = rst.stroke && rst.width > 0;
      out.push('q');
      if (rst.fill) {
        if (typeof rst.fill === 'string') out.push(rgb(rst.fill) + ' rg ' + gstate(alphaOf(rst.fill) * op, hasStroke && typeof rst.stroke === 'string' ? alphaOf(rst.stroke) * op : 1) + '\n' + path + (rst.rule === 'evenodd' ? ' f*' : ' f'));
        else out.push('q ' + gstate(op, 1) + '\n' + path + (rst.rule === 'evenodd' ? ' W* n ' : ' W n ') + shading(rst.fill, bb) + ' sh Q');
      }
      if (hasStroke) {
        var sc = typeof rst.stroke === 'string' ? rst.stroke : (rst.stroke.stops && rst.stroke.stops[0] ? rst.stroke.stops[0][1] : '#000000ff');
        out.push(rgb(sc) + ' RG ' + gstate(1, alphaOf(sc) * op) + ' ' + f(rst.width) + ' w ' + ({ round: 1, square: 2 }[rst.cap] || 0) + ' J ' + ({ round: 1, bevel: 2 }[rst.join] || 0) + ' j ' + f(rst.miter || 4) + ' M' + (rst.dash && rst.dash.length ? ' [' + rst.dash.map(f).join(' ') + '] 0 d' : '') + '\n' + path + ' S');
      }
      out.push('Q');
    }
    (function layers(list, opacity) {
      list.forEach(function (l) {
        if (l.visible === false) return;
        var op = opacity * (l.opacity === undefined ? 1 : l.opacity);
        if (l.children) return layers(l.children, op);
        if (l.type !== 'vector') return;
        (l.items || []).forEach(function (it) { item(it, op); });
      });
    })(doc.layers, 1);
    // assemble the file
    var content = BF.utf8(out.join('\n'));
    var z = root.fflate.zlibSync(content, { level: 9 });
    var objs = [];
    var add = function (s) { objs.push(s); return objs.length; };
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    var res = [];
    var gsDict = Object.keys(gs).map(function (k) { return '/' + gs[k].name + ' << /Type /ExtGState /ca ' + f(gs[k].ca) + ' /CA ' + f(gs[k].CA) + ' >>'; });
    if (gsDict.length) res.push('/ExtGState << ' + gsDict.join(' ') + ' >>');
    add('PAGE');
    add('STREAM');
    var shObjs = shades.map(function (s) {
      var c = function (hex) { var v = B.rgba(hex); return '[' + f(v[0] / 255) + ' ' + f(v[1] / 255) + ' ' + f(v[2] / 255) + ']'; };
      var fns = [], bounds = [], enc = [];
      for (var i = 0; i + 1 < s.stops.length; i++) { fns.push('<< /FunctionType 2 /Domain [0 1] /C0 ' + c(s.stops[i][1]) + ' /C1 ' + c(s.stops[i + 1][1]) + ' /N 1 >>'); if (i) bounds.push(f(s.stops[i][0])); enc.push('0 1'); }
      var fn = fns.length === 1 ? fns[0] : fns.length ? '<< /FunctionType 3 /Domain [0 1] /Functions [' + fns.join(' ') + '] /Bounds [' + bounds.join(' ') + '] /Encode [' + enc.join(' ') + '] >>' : '<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 0 0] /N 1 >>';
      return add('<< /ShadingType ' + s.type + ' /ColorSpace /DeviceRGB /Coords [' + s.coords.map(f).join(' ') + '] /Function ' + fn + ' /Extend [true true] >>');
    });
    // smooth pictures: triangle meshes. Corners lie on the grid of pixel centres (and the middles
    // of pixel squares), so 16-bit coordinates of 1/8 px are exact: v = (x + 0.5) * 8. A triangle
    // that shares a side with the one before stores only its new corner (flags 1 and 2).
    var meshObjs = meshes.map(function (sm) {
      var grid = B.smoothGrid(sm), n = root.BSmooth.count(sm, grid), data = new Uint8Array(n * 3 * 8), o = 0;
      var prev = null; // [ax, ay, bx, by, cx, cy] of the last triangle, in the order the reader keeps
      var put = function (fl, x, y, c) {
        var vx = Math.round((x + 0.5) * 8), vy = Math.round((y + 0.5) * 8);
        data[o] = fl; data[o + 1] = vx >> 8; data[o + 2] = vx & 255; data[o + 3] = vy >> 8; data[o + 4] = vy & 255;
        data[o + 5] = c[0]; data[o + 6] = c[1]; data[o + 7] = c[2];
        o += 8;
      };
      var same = function (ax, ay, bx, by) { return ax === bx && ay === by; };
      root.BSmooth.triangles(sm, grid, function (x0, y0, x1, y1, x2, y2, c0, c1, c2) {
        var P = [[x0, y0, c0], [x1, y1, c1], [x2, y2, c2]];
        if (prev) {
          // f 1: the previous B and C with a new corner; f 2: the previous A and C
          for (var fl = 1; fl <= 2; fl++) {
            var e0x = fl === 1 ? prev[2] : prev[0], e0y = fl === 1 ? prev[3] : prev[1], e1x = prev[4], e1y = prev[5];
            var hit0 = -1, hit1 = -1;
            for (var i = 0; i < 3; i++) { if (same(P[i][0], P[i][1], e0x, e0y)) hit0 = i; else if (same(P[i][0], P[i][1], e1x, e1y)) hit1 = i; }
            if (hit0 >= 0 && hit1 >= 0) {
              var nw = P[3 - hit0 - hit1];
              put(fl, nw[0], nw[1], nw[2]);
              prev = [e0x, e0y, e1x, e1y, nw[0], nw[1]];
              return;
            }
          }
        }
        put(0, x0, y0, c0); put(0, x1, y1, c1); put(0, x2, y2, c2);
        prev = [x0, y0, x1, y1, x2, y2];
      });
      var zz = root.fflate.zlibSync(data.subarray(0, o), { level: 6 });
      return add({ head: '<< /ShadingType 4 /ColorSpace /DeviceRGB /BitsPerCoordinate 16 /BitsPerComponent 8 /BitsPerFlag 8 /Decode [' + [-0.5, 65535 / 8 - 0.5, -0.5, 65535 / 8 - 0.5, 0, 1, 0, 1, 0, 1].map(f).join(' ') + '] /Filter /FlateDecode /Length ' + zz.length + ' >>', data: zz });
    });
    var allSh = shObjs.map(function (n, i) { return '/Sh' + (i + 1) + ' ' + n + ' 0 R'; }).concat(meshObjs.map(function (n, i) { return '/SM' + (i + 1) + ' ' + n + ' 0 R'; }));
    if (allSh.length) res.push('/Shading << ' + allSh.join(' ') + ' >>');
    // smooth pictures as pictures: RGB with their alpha as a soft mask
    var imgObjs = images.map(function (sm) {
      var px = root.BSmooth.pixels(sm, B.smoothGrid(sm)), n = sm.w * sm.h, rgbB = new Uint8Array(n * 3), aB = sm.alpha ? new Uint8Array(n) : null;
      for (var i = 0; i < n; i++) { rgbB[i * 3] = px[i * 4]; rgbB[i * 3 + 1] = px[i * 4 + 1]; rgbB[i * 3 + 2] = px[i * 4 + 2]; if (aB) aB[i] = px[i * 4 + 3]; }
      var mask = aB ? add({ head: '<< /Type /XObject /Subtype /Image /Width ' + sm.w + ' /Height ' + sm.h + ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length LEN >>', data: root.fflate.zlibSync(aB, { level: 6 }) }) : 0;
      var zi = root.fflate.zlibSync(rgbB, { level: 6 });
      return add({ head: '<< /Type /XObject /Subtype /Image /Width ' + sm.w + ' /Height ' + sm.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true' + (mask ? ' /SMask ' + mask + ' 0 R' : '') + ' /Filter /FlateDecode /Length ' + zi.length + ' >>', data: zi });
    });
    if (imgObjs.length) res.push('/XObject << ' + imgObjs.map(function (n, i) { return '/Im' + (i + 1) + ' ' + n + ' 0 R'; }).join(' ') + ' >>');
    if (usesFont) res.push('/Font << /F1 ' + add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>') + ' 0 R >>');
    objs[2] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(W) + ' ' + f(H) + '] /Resources << ' + res.join(' ') + ' >> /Contents 4 0 R >>';
    var parts = [], offsets = [], size = 0;
    var push = function (x) { var b = typeof x === 'string' ? BF.utf8(x) : x; parts.push(b); size += b.length; };
    push('%PDF-1.4\n%âãÏÓ\n');
    objs.forEach(function (o, i) {
      offsets.push(size);
      if (o === 'STREAM') { push((i + 1) + ' 0 obj\n<< /Length ' + z.length + ' /Filter /FlateDecode >>\nstream\n'); push(z); push('\nendstream\nendobj\n'); }
      else if (o && o.data) { push((i + 1) + ' 0 obj\n' + o.head.replace('/Length LEN', '/Length ' + o.data.length) + '\nstream\n'); push(o.data); push('\nendstream\nendobj\n'); }
      else push((i + 1) + ' 0 obj\n' + o + '\nendobj\n');
    });
    var xref = size;
    push('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + offsets.map(function (o) { return ('0000000000' + o).slice(-10) + ' 00000 n \n'; }).join(''));
    push('trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R /Info << /Producer (BloodGraphics ' + IO.VERSION + ') /Title (' + String(doc.meta.title || '').replace(/[\\()]/g, '').replace(/[^\x20-\x7e]/g, '') + ') >> >>\nstartxref\n' + xref + '\n%%EOF\n');
    var all = new Uint8Array(size), p = 0;
    parts.forEach(function (b) { all.set(b, p); p += b.length; });
    return all;
  };

  // ------------------------------------------------------------------ autosave
  var autosaveTimer = 0;
  IO.scheduleAutosave = function () {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(IO.autosave, 15000);
  };
  IO.autosave = function () {
    if (!E.root || !E.dirty) return Promise.resolve();
    // packed in the worker, deflate only (LZMA is slow): typing and drawing go on meanwhile
    return B.saveAsync(E.root, { previewSize: 0, codec: 'deflate', module: 'BloodGraphics ' + IO.VERSION + ' autosave' }).then(function (bytes) {
      return BloodFlow.files.write('autosave.bgsi', bytes).then(function () { return BloodFlow.storage.set('autosave', { name: E.name, time: Date.now() }); });
    }).catch(function () { /* best effort */ });
  };
  IO.clearAutosave = function () {
    clearTimeout(autosaveTimer);
    return Promise.resolve(BloodFlow.storage.remove('autosave')).then(function () { return BloodFlow.files.remove('autosave.bgsi'); }).catch(function () { /* nothing saved */ });
  };
  /** After a crash or a closed window: offer the drawing that was not saved. */
  IO.offerRecovery = function () {
    return Promise.resolve(BloodFlow.storage.get('autosave', null)).then(function (info) {
      if (!info) return false;
      return BloodFlow.files.read('autosave.bgsi', 'arrayBuffer').then(function (ab) {
        var when = new Date(info.time).toLocaleString();
        return IO.modal('Recover your drawing?', [h('p', { text: '"' + info.name + '" was not saved (last change ' + when + ').' })], [['discard', 'Discard'], ['recover', 'Recover', true]]).then(function (v) {
          if (v === 'recover') return B.loadAsync(new Uint8Array(ab)).then(function (o) { E.setDoc(o.doc, info.name); E.dirty = true; IO.status('Recovered ' + info.name); return true; });
          IO.clearAutosave();
          return false;
        });
      }).catch(function () { return false; });
    });
  };

  IO.init = function () {
    setupCamera();
    E.on('change', function (what) { if (what !== 'view' && what !== 'doc') IO.scheduleAutosave(); });
    BloodFlow.files.onOpen(function (docs) {
      if (!docs || !docs[0]) return;
      IO.confirmDiscard().then(function (ok) { if (ok) IO.openDoc(docs[0]); });
    });
    root.addEventListener('beforeunload', function () { if (E.dirty) IO.autosave(); });
  };

  root.BGIO = IO;
})(typeof self !== 'undefined' ? self : this);
