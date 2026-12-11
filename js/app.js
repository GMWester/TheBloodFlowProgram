// BloodGraphics: vector image editor for The BloodFlow Program. Licensed GPL-2.0-only.
// Wires the editor together: tool bar, menu, keyboard shortcuts, zoom, status bar, start-up.
(function (root) {
  'use strict';
  var E = root.BGEditor, V = root.BGView, T = root.BGTools, P = root.BGPanels, IO = root.BGIO, B = root.BGSI, U = root.BGUnits;
  var $ = function (id) { return document.getElementById(id); };
  var h = P.h;
  var App = {};

  // ------------------------------------------------------------------ tools
  var GROUPS = [['select', 'node'], ['pen', 'pencil', 'brush'], ['rect', 'ellipse', 'polygon', 'star', 'line', 'text'], ['ruler', 'symmetry', 'bone'], ['eyedropper', 'hand', 'zoom']];
  function buildToolbar() {
    var bar = $('toolbar');
    bar.textContent = '';
    GROUPS.forEach(function (g, gi) {
      if (gi) bar.appendChild(h('span', { class: 'tsep' }));
      g.forEach(function (id) {
        var t = T.get(id);
        bar.appendChild(h('button', { class: 'iconbtn', 'data-tool': id, title: t.name + ' (' + t.shortcut.toUpperCase() + ')', 'aria-label': t.name, onclick: function () { App.setTool(id); } }, [P.icon(t.icon)]));
      });
    });
  }
  App.setTool = function (id) {
    if (T.closeText) T.closeText();
    V.setTool(T.get(id));
    Array.prototype.forEach.call($('toolbar').querySelectorAll('[data-tool]'), function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === id); });
    P.toolOptions();
    if (id === 'ruler') P.show('rulers');
    else if (id === 'symmetry') P.show('symmetry');
    else if (id === 'bone') P.show('skeleton');
    try { BloodFlow.storage.set('tool', id); } catch (e) { /* ignore */ }
  };
  App.syncButtons = function () {
    $('undo').disabled = !E.canUndo();
    $('redo').disabled = !E.canRedo();
    $('undo').title = E.canUndo() ? 'Undo ' + E.undoLabel() + ' (Ctrl+Z)' : 'Undo';
    $('redo').title = E.canRedo() ? 'Redo ' + E.redoLabel() + ' (Ctrl+Shift+Z)' : 'Redo';
    $('tb-perspective').classList.toggle('on', V.showPerspective);
    $('tb-record').classList.toggle('rec', !!IO.recording);
    $('docname').textContent = (E.dirty ? '• ' : '') + E.name;
    if (root.BloodFlow && BloodFlow.setTitle) BloodFlow.setTitle('BloodGraphics — ' + E.name + (E.dirty ? ' •' : ''));
  };

  // ------------------------------------------------------------------ menu
  var MENU = [
    ['head', 'Drawing'],
    ['New…', function () { IO.newDoc(); }, 'Ctrl+N'], ['Open…', function () { IO.open(); }, 'Ctrl+O'], ['Save', function () { IO.save(); }, 'Ctrl+S'], ['Save as…', function () { IO.save(true); }, 'Ctrl+Shift+S'],
    ['Export…', function () { IO.exportDialog(); }, 'Ctrl+E'],
    ['sep'], ['head', 'Bring in'],
    ['Picture as vector shapes…', function () { IO.importPictureFile(); }], ['Screenshot…', function () { IO.screenshot(); }], ['Camera…', function () { IO.openCamera(); }], ['Record the screen', function () { IO.toggleRecording(); }],
    ['sep'], ['head', 'Edit'],
    ['Undo', function () { E.undo(); }, 'Ctrl+Z'], ['Redo', function () { E.redo(); }, 'Ctrl+Shift+Z'],
    ['Cut', function () { E.cut(); }, 'Ctrl+X'], ['Copy', function () { E.copy(); }, 'Ctrl+C'], ['Paste', function () { E.paste(); }, 'Ctrl+V'], ['Duplicate', function () { E.duplicate(10); }, 'Ctrl+D'],
    ['Delete', function () { E.deleteSelection(); }, 'Del'], ['Select all', function () { E.selectAll(); }, 'Ctrl+A'],
    ['Group', function () { E.group(); }, 'Ctrl+G'], ['Ungroup', function () { E.ungroup(); }, 'Ctrl+Shift+G'],
    ['Bring to front', function () { E.arrange('top'); }, 'Ctrl+Shift+]'], ['Send to back', function () { E.arrange('bottom'); }, 'Ctrl+Shift+['],
    ['sep'], ['head', 'View'],
    ['Fit the page', function () { V.toPage(); }, '0'], ['Actual pixels (1:1)', function () { if (V.path.length) V.toPage(); V.actual(); }, '1'],
    [function () { return (V.deep ? '✓ ' : '') + 'Infinite zoom'; }, function () { V.deep = !V.deep; BloodFlow.storage.set('infiniteZoom', V.deep); if (!V.deep && V.path.length) V.toPage(); BloodFlow.toast(V.deep ? 'Infinite zoom: zoom in as far as you like and draw at every size' : 'Infinite zoom off: zooming stops at 100 000 %'); }],
    ['Outlines only', function () { V.outline = !V.outline; V.draw(); }], ['Side rulers', function () { document.body.classList.toggle('no-rulers'); V.draw(); }],
    ['Lines to vanishing points', function () { V.showPerspective = !V.showPerspective; V.draw(); App.syncButtons(); }],
    ['Grid', function () { E.begin('Grid'); E.touch(E.doc); E.doc.grid = Object.assign({}, E.doc.grid, { show: !(E.doc.grid && E.doc.grid.show), size: (E.doc.grid && E.doc.grid.size) || 10 }); E.commit(); }],
    ['sep'], ['Keyboard shortcuts', function () { showShortcuts(); }]
  ];
  function openMenu() {
    var m = $('menu');
    m.textContent = '';
    MENU.forEach(function (it) {
      if (it[0] === 'sep') { m.appendChild(h('div', { class: 'msep' })); return; }
      if (it[0] === 'head') { m.appendChild(h('div', { class: 'mhead', text: it[1] })); return; }
      m.appendChild(h('button', { onclick: function () { closeMenu(); it[1](); } }, [typeof it[0] === 'function' ? it[0]() : it[0], it[2] ? h('kbd', { text: it[2] }) : null]));
    });
    var r = $('menu-btn').getBoundingClientRect();
    m.style.left = Math.max(4, r.left) + 'px';
    m.style.top = (r.bottom + 4) + 'px';
    m.hidden = false;
    setTimeout(function () { document.addEventListener('pointerdown', outside, true); }, 0);
  }
  function outside(e) { if (!$('menu').contains(e.target)) closeMenu(); }
  function closeMenu() { $('menu').hidden = true; document.removeEventListener('pointerdown', outside, true); }
  function showShortcuts() {
    var rows = T.list.map(function (t) { return [t.shortcut.toUpperCase(), t.name]; }).concat([
      ['Space + drag', 'Move the view'], ['Wheel / pinch', 'Zoom'], ['Shift + wheel', 'Scroll sideways'], ['1 / 0', 'Actual pixels / fit'], ['Arrows', 'Nudge (Shift: 10)'],
      ['Alt while drawing', 'Draw freely (ignore rulers)'], ['Alt + drag', 'Copy while moving'], ['Shift', 'Keep proportions, 15° steps'], ['Enter / Esc', 'Finish a path'], ['Delete', 'Delete']
    ]);
    IO.modal('Keyboard shortcuts', [h('div', { class: 'list' }, rows.map(function (r) { return h('div', { class: 'item' }, [h('strong', { style: 'min-width:7.5rem', text: r[0] }), h('span', { class: 'name', text: r[1] })]); }))], [['ok', 'Close', true]]);
  }

  // ------------------------------------------------------------------ keyboard and clipboard
  function editing(e) { var t = e.target; return t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable); }
  document.addEventListener('keydown', function (e) {
    if (editing(e) || !$('modal').hidden || !$('cam').hidden) return;
    var k = e.key, ctrl = e.ctrlKey || e.metaKey, low = k.toLowerCase();
    if (ctrl) {
      var handled = true;
      if (low === 'z' && !e.shiftKey) E.undo();
      else if ((low === 'z' && e.shiftKey) || low === 'y') E.redo();
      else if (low === 's') IO.save(e.shiftKey);
      else if (low === 'o') IO.open();
      else if (low === 'n') IO.newDoc();
      else if (low === 'e') IO.exportDialog();
      else if (low === 'c') E.copy();
      else if (low === 'x') E.cut();
      else if (low === 'd') E.duplicate(10);
      else if (low === 'a') E.selectAll();
      else if (low === 'g') { if (e.shiftKey) E.ungroup(); else E.group(); }
      else if (k === ']') E.arrange(e.shiftKey ? 'top' : 1);
      else if (k === '[') E.arrange(e.shiftKey ? 'bottom' : -1);
      else if (k === '=' || k === '+') V.zoomBy(1.25);
      else if (k === '-') V.zoomBy(0.8);
      else handled = false; // Ctrl+V arrives as a paste event
      if (handled) e.preventDefault();
      return;
    }
    if (V.tool && V.tool.key && V.tool.key(e)) { e.preventDefault(); return; }
    if (k === 'Delete' || k === 'Backspace') { E.deleteSelection(); e.preventDefault(); return; }
    if (k === 'Escape') { if (E.keyEdit) { E.keyEdit = null; E.emit('keys'); E.changed('view'); } else E.deselect(); return; }
    if (k === '1') { V.actual(); return; }
    if (k === '0') { V.fit(); return; }
    if (k === '+' || k === '=') { V.zoomBy(1.25); return; }
    if (k === '-') { V.zoomBy(0.8); return; }
    if (e.altKey || e.shiftKey) return;
    var t = T.list.filter(function (x) { return x.shortcut === low; })[0];
    if (t) App.setTool(t.id);
  });
  document.addEventListener('paste', function (e) {
    if (editing(e)) return;
    var cd = e.clipboardData;
    if (!cd) return;
    var file = Array.prototype.filter.call(cd.files || [], function (f) { return /^image\//.test(f.type); })[0];
    if (file && file.type !== 'image/svg+xml') { e.preventDefault(); file.arrayBuffer().then(function (ab) { IO.importPicture(new Uint8Array(ab), file.name || 'Pasted picture', null, {}); }); return; }
    var text = cd.getData('text/plain') || cd.getData('image/svg+xml');
    e.preventDefault();
    if (!E.paste(text)) BloodFlow.toast('Nothing to paste');
  });
  // drag and drop (desktop)
  document.addEventListener('dragover', function (e) { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', function () { document.body.classList.remove('drop'); });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    document.body.classList.remove('drop');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    f.arrayBuffer().then(function (ab) {
      var bytes = new Uint8Array(ab), kind = root.BFDoc.sniff(bytes).kind;
      if (kind === 'bfdoc' || kind === 'svg') IO.confirmDiscard().then(function (ok) { if (ok) return IO.openBytes(bytes, f.name); }).catch(function (err) { BloodFlow.toast('Could not open: ' + (err && err.message ? err.message : err), true); });
      else IO.importPicture(bytes, f.name, null, {});
    });
  });

  // ------------------------------------------------------------------ status bar and zoom
  var SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
  /** Zoom in %: plain up to a million, then as a power of ten (deep inside zoom frames). */
  App.zoomText = function () {
    var z = V.totalZoom ? V.totalZoom() : { value: V.cam.s * (root.devicePixelRatio || 1), level: 0 }, pc = z.value * 100;
    if (pc < 1e6 && isFinite(pc)) return Math.round(pc) + '%';
    var e = Math.floor(Math.log10(pc)), m = pc / Math.pow(10, e);
    if (!isFinite(e)) { e = Math.round(Math.log10(V.cam.s * 100) + z.level * Math.log10(4096)); m = 1; }
    return m.toFixed(1) + '×10' + String(e).split('').map(function (c) { return SUP[c] || c; }).join('') + ' %';
  };
  function updateZoom() { $('z-label').textContent = App.zoomText(); }
  E.on('cursor', function (p) {
    if (!E.doc) return;
    if (V.path && V.path.length) { $('pos').textContent = 'zoom level ' + V.path.length; return; }
    var u = E.doc.canvas.unit || 'px', d = U.decimalsAt(u, V.cam.s);
    var n = function (v) { var t = B.fromPx(v, u).toFixed(d); return t.indexOf('.') >= 0 ? t.replace(/\.?0+$/, '') : t; };
    $('pos').textContent = n(p.x) + ', ' + n(p.y) + ' ' + u;
  });
  E.on('view', updateZoom);
  ['change', 'doc', 'saved', 'recording'].forEach(function (ev) { E.on(ev, App.syncButtons); });

  // ------------------------------------------------------------------ start
  function init() {
    V.init($('stage'));
    P.init();
    IO.init();
    buildToolbar();
    $('menu-btn').onclick = function () { if ($('menu').hidden) openMenu(); else closeMenu(); };
    $('undo').onclick = function () { E.undo(); };
    $('redo').onclick = function () { E.redo(); };
    $('save').onclick = function () { IO.save(); };
    $('tb-export').onclick = function () { IO.exportDialog(); };
    $('tb-picture').onclick = function () { IO.importPictureFile(); };
    $('tb-shot').onclick = function () { IO.screenshot(); };
    $('tb-record').onclick = function () { IO.toggleRecording(); };
    $('tb-camera').onclick = function () { IO.openCamera(); };
    $('tb-perspective').onclick = function () { V.showPerspective = !V.showPerspective; V.draw(); App.syncButtons(); P.refresh(); };
    $('panels-btn').onclick = function () { document.body.classList.toggle('panel-open'); };
    $('z-in').onclick = function () { V.zoomBy(1.25); };
    $('z-out').onclick = function () { V.zoomBy(0.8); };
    $('z-fit').onclick = function () { V.fit(); };
    $('z-one').onclick = function () { V.actual(); };
    $('z-label').onclick = function () { V.actual(); };
    $('ruler-unit').onclick = function () {
      if (!E.doc) return;
      var order = U.ORDER, i = order.indexOf(E.doc.canvas.unit || 'px');
      E.begin('Units'); E.touch(E.doc.canvas); E.doc.canvas.unit = order[(i + 1) % order.length]; E.commit();
      BloodFlow.toast('Units: ' + B.UNITS[E.doc.canvas.unit].name);
    };
    root.BGApp = App;
    E.setDoc(B.newDoc({ widthPx: 1920, heightPx: 1080 }), 'Untitled');
    Promise.resolve(BloodFlow.storage.get('tool', 'select')).then(function (t) { App.setTool(T.get(t) ? t : 'select'); }).catch(function () { App.setTool('select'); });
    // infinite zoom (on unless turned off) and widths on the screen (off unless turned on)
    Promise.resolve(BloodFlow.storage.get('infiniteZoom', true)).then(function (v) { V.deep = v !== false; }).catch(function () { /* default */ });
    Promise.resolve(BloodFlow.storage.get('sizeOnScreen', false)).then(function (v) { E.sizeOnScreen = !!v; P.refresh(); }).catch(function () { /* default */ });
    App.syncButtons();
    IO.offerRecovery();
  }
  root.__bloodgraphics = { E: E, V: V, T: T, IO: IO, App: App, doc: function () { return E.doc; } };
  BloodFlow.ready().then(init, init);
  if (BloodFlow.theme && BloodFlow.theme.onChange) BloodFlow.theme.onChange(function () { setTimeout(V.readTheme, 0); });
})(typeof self !== 'undefined' ? self : this);
