/*!
 * BloodGraphics panels (layers, style, rulers, symmetry, skeleton, shape keys, document) and
 * the tool options bar. Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var E = root.BGEditor, V = root.BGView, T = root.BGTools, B = root.BGSI, G = root.BGeom, R = root.BGRulers, Sy = root.BGSym, U = root.BGUnits;
  var P = { tab: 'layers' };

  // ------------------------------------------------------------------ DOM helpers
  function h(tag, props, kids) {
    var el = document.createElement(tag);
    props = props || {};
    for (var k in props) {
      var v = props[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    (kids || []).forEach(function (c) { if (c === null || c === undefined || c === false) return; el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  P.h = h;
  function icon(id, cls) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    var u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + id);
    s.appendChild(u);
    return s;
  }
  P.icon = icon;
  function btn(label, onclick, opts) {
    opts = opts || {};
    return h('button', { class: 'bf-btn ' + (opts.cls || ''), title: opts.title || null, onclick: onclick, disabled: opts.disabled || null }, [opts.icon ? icon(opts.icon) : null, opts.icon && !opts.text ? null : label]);
  }
  function iconBtn(id, title, onclick, on) { return h('button', { class: 'iconbtn' + (on ? ' on' : ''), title: title, 'aria-label': title, onclick: onclick }, [icon(id)]); }
  function row(label, control, extra) { return h('label', { class: 'row' }, [h('span', { class: 'lbl', text: label }), control, extra || null]); }
  function section(title, kids, open) { return h('details', { class: 'sec', open: open !== false }, [h('summary', { text: title })].concat(kids)); }
  function select(options, value, onchange) {
    return h('select', { onchange: function () { onchange(this.value); } }, options.map(function (o) { var v = typeof o === 'string' ? o : o[0], t = typeof o === 'string' ? o : o[1]; return h('option', { value: v, selected: String(v) === String(value) || null, text: t }); }));
  }
  function num(value, onchange, opts) {
    opts = opts || {};
    return h('input', { type: 'number', class: 'num', value: value === undefined || value === null ? '' : +(+value).toFixed(opts.dec === undefined ? 2 : opts.dec), step: opts.step || 'any', min: opts.min, max: opts.max, onchange: function () { var v = parseFloat(this.value); if (isFinite(v)) onchange(v); } });
  }
  function unit() { var D = E.root || E.doc; return (D && D.canvas.unit) || 'px'; }
  /** A length in the document's unit (accepts "10 mm", "2in" ...). */
  function len(px, onchange) {
    var u = unit(), dec = u === 'px' || u === 'pt' ? 1 : u === 'mm' ? 2 : 3;
    var inp = h('input', { type: 'text', class: 'num', value: isFinite(px) ? +(B.fromPx(px, u)).toFixed(dec) : '', onchange: function () { var v = U.parse(this.value, u); if (isFinite(v)) onchange(v); } });
    return h('span', { class: 'len' }, [inp, h('em', { text: u })]);
  }
  function range(value, min, max, step, oninput, onchange) {
    return h('input', { type: 'range', min: min, max: max, step: step, value: value, oninput: function () { oninput(parseFloat(this.value)); }, onchange: onchange ? function () { onchange(parseFloat(this.value)); } : null });
  }
  /*
   * Widths "on the screen": the width of new lines and brushes means screen pixels at the zoom
   * they are drawn at (BGTools.pageWidth), so they look the same at every zoom and become as
   * small as wanted far inside (infinite zoom). Kept between visits.
   */
  function setSizeOnScreen(v) { E.sizeOnScreen = !!v; BloodFlow.storage.set('sizeOnScreen', !!v); P.refresh(); }
  function sizeSwitch() {
    return h('div', {}, [check('Width on the screen (keeps its look at every zoom, so lines can be as fine as you zoom in)', !!E.sizeOnScreen, setSizeOnScreen)]);
  }
  function check(label, value, onchange) { return h('label', { class: 'check' }, [h('input', { type: 'checkbox', checked: value, onchange: function () { onchange(this.checked); } }), label]); }
  /** Colour control: swatch (input type=color) + opacity %, for '#rrggbbaa' or null. */
  function colorField(value, onchange, allowNone) {
    var c = value ? B.color(value) : null;
    var rgb = c ? c.slice(0, 7) : '#000000', a = c ? parseInt(c.slice(7, 9), 16) / 255 : 1;
    var none = allowNone ? check('None', !c, function (on) { onchange(on ? null : rgb + 'ff'); }) : null;
    var picker = h('input', { type: 'color', value: rgb, oninput: function () { onchange(this.value + Math.round(a * 255).toString(16).padStart(2, '0'), true); }, onchange: function () { onchange(this.value + Math.round(a * 255).toString(16).padStart(2, '0')); } });
    var alpha = h('input', { type: 'number', class: 'num pct', min: 0, max: 100, value: Math.round(a * 100), title: 'Opacity %', onchange: function () { var v = Math.max(0, Math.min(100, parseFloat(this.value) || 0)) / 100; onchange(rgb + Math.round(v * 255).toString(16).padStart(2, '0')); } });
    var hex = h('input', { type: 'text', class: 'hex', value: c ? c.slice(1, 7) : '', onchange: function () { var v = B.color('#' + this.value.replace('#', '')); if (v) onchange(v.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, '0')); } });
    return h('span', { class: 'color' }, [picker, hex, alpha, h('em', { text: '%' }), none]);
  }
  P.colorField = colorField;

  // ------------------------------------------------------------------ refresh logic
  var body = null, tabs = null, optbar = null, timer = 0;
  P.init = function () {
    body = document.getElementById('tab-body');
    tabs = document.getElementById('tabs');
    optbar = document.getElementById('optbar');
    tabs.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) P.show(b.getAttribute('data-tab')); });
    ['select', 'layers', 'rulers', 'symmetry', 'bones', 'keys', 'style', 'doc', 'frame'].forEach(function (ev) { E.on(ev, P.refresh); });
    E.on('change', function (what) { if (what !== 'live' && what !== 'view') P.refresh(); });
    body.addEventListener('focusout', function () { if (P.deferred) { P.deferred = false; P.refresh(); } });
    P.show(P.tab);
  };
  P.show = function (tab) {
    P.tab = tab;
    Array.prototype.forEach.call(tabs.querySelectorAll('[data-tab]'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
    render();
  };
  P.refresh = function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var a = document.activeElement;
      if (a && body.contains(a) && /INPUT|TEXTAREA/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'range') { P.deferred = true; return; }
      render();
      P.toolOptions();
    }, 40);
  };
  function render() {
    if (!body || !E.doc) return;
    var y = body.scrollTop;
    body.textContent = '';
    var fn = { layers: layersTab, style: styleTab, rulers: rulersTab, symmetry: symmetryTab, skeleton: skeletonTab, keys: keysTab, document: documentTab }[P.tab];
    if (fn) fn(body);
    body.scrollTop = y;
  }

  // ------------------------------------------------------------------ layers
  var LAYER_ICONS = { vector: 'i-layers', guides: 'i-ruler', symmetry: 'i-symmetry', skeleton: 'i-bone', group: 'i-folder' };
  function layersTab(el) {
    var act = E.activeLayer();
    if (V.path && V.path.length) {
      el.appendChild(h('div', { class: 'note deepnote' }, [
        h('span', { text: 'Zoomed in ' + V.path.length + (V.path.length === 1 ? ' level' : ' levels') + ': these layers hold what is drawn at this zoom, inside the layers of the same name outside.' }),
        btn('Back to the page', function () { V.toPage(); })
      ]));
    }
    el.appendChild(h('div', { class: 'bar' }, [
      h('select', { class: 'addlayer', onchange: function () { if (!this.value) return; E.begin('Add layer'); E.addLayer(this.value); E.commit(); this.value = ''; } }, [
        h('option', { value: '', text: '+ New layer' }), h('option', { value: 'vector', text: 'Drawing layer' }), h('option', { value: 'guides', text: 'Rulers layer' }),
        h('option', { value: 'symmetry', text: 'Symmetry layer' }), h('option', { value: 'skeleton', text: 'Skeleton layer' }), h('option', { value: 'group', text: 'Layer group' })]),
      iconBtn('i-up', 'Move layer up', function () { if (act) { E.begin('Move layer'); E.moveLayer(act, 1); E.commit(); } }),
      iconBtn('i-down', 'Move layer down', function () { if (act) { E.begin('Move layer'); E.moveLayer(act, -1); E.commit(); } }),
      iconBtn('i-trash', 'Delete layer', function () { if (act && confirm('Delete the layer "' + act.name + '"?')) { E.begin('Delete layer'); E.removeLayer(act); E.commit(); } })
    ]));
    var list = h('div', { class: 'list layers' });
    E.layerList().forEach(function (o) {
      var l = o.layer;
      var name = h('span', { class: 'name', text: l.name, title: 'Double-click to rename', ondblclick: function () { var n = prompt('Layer name', l.name); if (n) { E.begin('Rename layer'); E.setLayer(l, 'name', n); E.commit(); } } });
      list.appendChild(h('div', { class: 'item' + (l === act ? ' on' : ''), style: 'padding-left:' + (0.4 + o.depth * 1.1) + 'rem', onclick: function (e) { if (e.target.closest('button')) return; E.layerId = l.id; E.emit('layers'); } }, [
        icon(LAYER_ICONS[l.type] || 'i-layers'), name,
        l.sym ? h('span', { class: 'badge', title: 'Symmetry', text: '⟷' }) : null,
        iconBtn(l.visible === false ? 'i-eye-off' : 'i-eye', l.visible === false ? 'Show' : 'Hide', function () { E.begin('Show / hide layer'); E.setLayer(l, 'visible', l.visible === false); E.commit(); }),
        iconBtn(l.locked ? 'i-lock' : 'i-unlock', l.locked ? 'Unlock' : 'Lock', function () { E.begin('Lock layer'); E.setLayer(l, 'locked', !l.locked); E.commit(); })
      ]));
    });
    el.appendChild(list);
    if (act) {
      var props = [
        row('Opacity', range(Math.round((act.opacity === undefined ? 1 : act.opacity) * 100), 0, 100, 1, function (v) { act.opacity = v / 100; E.changed('live'); }, function (v) { E.begin('Layer opacity'); E.touch(act); act.opacity = v / 100; E.commit(); })),
        row('Blend', select(B.BLENDS, act.blend || 'normal', function (v) { E.begin('Layer blend'); E.setLayer(act, 'blend', v); E.commit(); }))
      ];
      if (act.type === 'vector') {
        var axes = [['', 'None']];
        E.layersOfType('symmetry').forEach(function (sl) { (sl.axes || []).forEach(function (a) { axes.push([a.id, (a.name || a.kind) + ' (' + sl.name + ')']); }); });
        props.push(row('Symmetry', select(axes, act.sym || '', function (v) { E.begin('Layer symmetry'); E.setLayer(act, 'sym', v || undefined); E.commit(); })));
      }
      el.appendChild(section('Layer: ' + act.name, props));
      if (act.type === 'vector') el.appendChild(section('Shapes in this layer', [itemsList(act)]));
    }
  }
  function itemsList(layer) {
    var list = h('div', { class: 'list items' });
    var items = layer.items.slice().reverse();
    if (!items.length) list.appendChild(h('p', { class: 'muted small', text: 'Nothing drawn here yet.' }));
    items.slice(0, 400).forEach(function (it) {
      var on = E.selection.indexOf(it) >= 0;
      list.appendChild(h('div', { class: 'item' + (on ? ' on' : ''), onclick: function (e) { if (e.target.closest('button')) return; E.select([it], e.shiftKey || e.ctrlKey || e.metaKey ? 'toggle' : null); } }, [
        h('span', { class: 'name', text: it.name || (it.type === 'mosaic' ? 'Converted picture' : it.type === 'smooth' ? 'Smooth picture' : it.type) }),
        it.keys ? h('span', { class: 'badge', text: 'keys' }) : null, it.bind ? h('span', { class: 'badge', text: 'bones' }) : null,
        iconBtn(it.visible === false ? 'i-eye-off' : 'i-eye', 'Show / hide', function () { E.setItem(it, { visible: it.visible === false ? true : false }, 'Show / hide'); }),
        iconBtn(it.locked ? 'i-lock' : 'i-unlock', 'Lock', function () { E.setItem(it, { locked: it.locked ? undefined : true }, 'Lock'); })
      ]));
    });
    if (items.length > 400) list.appendChild(h('p', { class: 'muted small', text: (items.length - 400) + ' more' }));
    return list;
  }

  // ------------------------------------------------------------------ style + selection
  function styleTab(el) {
    var sel = E.selection, first = sel[0];
    var st = first && first.style ? first.style : E.style;
    var target = sel.length ? 'Selection (' + sel.length + ')' : 'New shapes';
    var fillKind = !st.fill ? 'none' : typeof st.fill === 'string' ? 'color' : st.fill.type;
    var fillCtl = [];
    fillCtl.push(row('Fill', select([['none', 'None'], ['color', 'Colour'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient']], fillKind, function (v) {
      var base = typeof st.fill === 'string' ? st.fill : st.fill && st.fill.stops ? st.fill.stops[0][1] : '#d9d9d9ff';
      if (v === 'none') E.applyStyle({ fill: null }, 'Fill');
      else if (v === 'color') E.applyStyle({ fill: base }, 'Fill');
      else E.applyStyle({ fill: v === 'linear' ? { type: 'linear', units: 'box', x1: 0, y1: 0.5, x2: 1, y2: 0.5, stops: [[0, base], [1, '#1e1e1eff']] } : { type: 'radial', units: 'box', cx: 0.5, cy: 0.5, r: 0.5, stops: [[0, base], [1, '#1e1e1eff']] } }, 'Fill');
    })));
    if (fillKind === 'color') fillCtl.push(row('', colorField(st.fill, function (c, live) { if (live) return; E.applyStyle({ fill: c }, 'Fill colour'); })));
    if (fillKind === 'linear' || fillKind === 'radial') {
      var g = st.fill;
      (g.stops || []).forEach(function (s, i) {
        fillCtl.push(row('Stop ' + (i + 1), colorField(s[1], function (c, live) { if (live) return; var ng = JSON.parse(JSON.stringify(g)); ng.stops[i][1] = c; E.applyStyle({ fill: ng }, 'Gradient'); }), num(s[0] * 100, function (v) { var ng = JSON.parse(JSON.stringify(g)); ng.stops[i][0] = Math.max(0, Math.min(1, v / 100)); E.applyStyle({ fill: ng }, 'Gradient'); }, { dec: 0 })));
      });
      if (fillKind === 'linear') fillCtl.push(row('Angle', num(Math.round(Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180 / Math.PI), function (v) { var a = v * Math.PI / 180, ng = Object.assign({}, g, { x1: 0.5 - Math.cos(a) / 2, y1: 0.5 - Math.sin(a) / 2, x2: 0.5 + Math.cos(a) / 2, y2: 0.5 + Math.sin(a) / 2 }); E.applyStyle({ fill: ng }, 'Gradient'); }, { dec: 0 }), h('em', { text: '°' })));
      fillCtl.push(h('div', { class: 'bar' }, [btn('Add stop', function () { var ng = JSON.parse(JSON.stringify(g)); ng.stops.push([1, ng.stops[ng.stops.length - 1][1]]); E.applyStyle({ fill: ng }, 'Gradient'); }), btn('Remove stop', function () { var ng = JSON.parse(JSON.stringify(g)); if (ng.stops.length > 2) ng.stops.pop(); E.applyStyle({ fill: ng }, 'Gradient'); })]));
    }
    var strokeCtl = [
      row('Stroke', colorField(typeof st.stroke === 'string' ? st.stroke : null, function (c, live) { if (live) return; E.applyStyle({ stroke: c, width: c && !(st.width > 0) ? 2 : st.width }, 'Stroke colour'); }, true)),
      row('Width', len(st.width || 0, function (v) { E.applyStyle({ width: Math.max(0, v) }, 'Stroke width'); })),
      sizeSwitch(),
      row('Ends', select([['butt', 'Flat'], ['round', 'Round'], ['square', 'Square']], st.cap || 'butt', function (v) { E.applyStyle({ cap: v }, 'Stroke ends'); })),
      row('Corners', select([['miter', 'Sharp'], ['round', 'Round'], ['bevel', 'Bevelled']], st.join || 'miter', function (v) { E.applyStyle({ join: v }, 'Stroke corners'); })),
      row('Dashes', select([['', 'Solid'], ['8,6', 'Dashed'], ['2,4', 'Dotted'], ['14,6,2,6', 'Dash-dot']], (st.dash || []).join(','), function (v) { E.applyStyle({ dash: v ? v.split(',').map(Number) : null }, 'Dashes'); }))
    ];
    var more = [
      row('Opacity', range(Math.round((st.opacity === undefined ? 1 : st.opacity) * 100), 0, 100, 1, function () { }, function (v) { E.applyStyle({ opacity: v / 100 }, 'Opacity'); })),
      row('Blend', select(B.BLENDS, st.blend || 'normal', function (v) { E.applyStyle({ blend: v }, 'Blend'); })),
      row('Holes', select([['nonzero', 'Fill overlaps'], ['evenodd', 'Alternate (holes)']], st.rule || 'nonzero', function (v) { E.applyStyle({ rule: v }, 'Fill rule'); }))
    ];
    el.appendChild(h('p', { class: 'muted small', text: target }));
    el.appendChild(section('Fill', fillCtl));
    el.appendChild(section('Stroke', strokeCtl));
    el.appendChild(section('Opacity and blending', more, false));
    if (sel.length) el.appendChild(selectionSection());
    if (sel.length === 1 && first.type === 'text') el.appendChild(textSection(first));
  }
  function selectionSection() {
    var b = E.selectionBounds() || { x0: 0, y0: 0, x1: 0, y1: 0 }, one = E.selection.length === 1 ? E.selection[0] : null;
    var setBox = function (nb) {
      var sx = (nb.x1 - nb.x0) / ((b.x1 - b.x0) || 1), sy = (nb.y1 - nb.y0) / ((b.y1 - b.y0) || 1);
      var m = G.mul(G.translate(nb.x0, nb.y0), G.mul(G.scale(sx, sy), G.translate(-b.x0, -b.y0)));
      E.begin('Position and size'); E.transformItems(E.selection, m); E.commit();
    };
    var kids = [
      row('X', len(b.x0, function (v) { setBox({ x0: v, y0: b.y0, x1: v + b.x1 - b.x0, y1: b.y1 }); }), row('Y', len(b.y0, function (v) { setBox({ x0: b.x0, y0: v, x1: b.x1, y1: v + b.y1 - b.y0 }); }))),
      row('Width', len(b.x1 - b.x0, function (v) { if (v > 0) setBox({ x0: b.x0, y0: b.y0, x1: b.x0 + v, y1: b.y1 }); }), row('Height', len(b.y1 - b.y0, function (v) { if (v > 0) setBox({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y0 + v }); }))),
      h('div', { class: 'bar' }, [
        iconBtn('i-rotate', 'Rotate 90°', function () { E.rotate(90); }), iconBtn('i-flip-h', 'Flip horizontally', function () { E.flip('x'); }), iconBtn('i-flip-v', 'Flip vertically', function () { E.flip('y'); }),
        iconBtn('i-align-left', 'Align left', function () { E.align('left'); }), iconBtn('i-align-center', 'Align centres', function () { E.align('center'); }), iconBtn('i-align-right', 'Align right', function () { E.align('right'); }),
        iconBtn('i-align-top', 'Align tops', function () { E.align('top'); }), iconBtn('i-align-middle', 'Align middles', function () { E.align('middle'); }), iconBtn('i-align-bottom', 'Align bottoms', function () { E.align('bottom'); })
      ]),
      h('div', { class: 'bar' }, [
        btn('Front', function () { E.arrange('top'); }, { title: 'Bring to front' }), btn('Forward', function () { E.arrange(1); }), btn('Backward', function () { E.arrange(-1); }), btn('Back', function () { E.arrange('bottom'); }, { title: 'Send to back' })
      ]),
      h('div', { class: 'bar' }, [
        btn('Group', E.group), btn('Ungroup', E.ungroup), btn('To path', function () { E.toPath(); }), btn('Duplicate', function () { E.duplicate(10); }), btn('Delete', E.deleteSelection, { cls: 'danger' }),
        E.selection.length > 2 ? btn('Spread across', function () { E.distribute('x'); }) : null, E.selection.length > 2 ? btn('Spread down', function () { E.distribute('y'); }) : null,
        E.selection.some(function (it) { return it.type === 'mosaic'; }) ? btn('Break apart', E.explode, { title: 'Separate shapes for each colour (to edit them one by one)' }) : null
      ])
    ];
    if (one) kids.unshift(row('Name', h('input', { type: 'text', value: one.name || '', onchange: function () { E.setItem(one, { name: this.value || undefined }, 'Rename'); } })));
    return section('Selection', kids);
  }
  function textSection(it) {
    return section('Text', [
      h('textarea', { class: 'textval', rows: 3, value: it.text || '', onchange: function () { E.setItem(it, { text: this.value }, 'Edit text'); } }),
      row('Font', select([['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['Archivo, sans-serif', 'Archivo'], ['cursive', 'Handwriting']], it.font || 'sans-serif', function (v) { E.setItem(it, { font: v }, 'Font'); })),
      row('Size', len(it.size || 32, function (v) { if (v > 0) E.setItem(it, { size: v }, 'Text size'); })),
      row('Weight', select([['300', 'Light'], ['400', 'Regular'], ['600', 'Semibold'], ['800', 'Bold']], String(it.weight || 400), function (v) { E.setItem(it, { weight: +v }, 'Weight'); }), check('Italic', it.italic, function (v) { E.setItem(it, { italic: v || undefined }, 'Italic'); })),
      row('Align', select([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], it.align || 'left', function (v) { E.setItem(it, { align: v }, 'Align text'); }))
    ]);
  }

  // ------------------------------------------------------------------ rulers
  var FORMULAS = ['y = sin(x)', 'y = x^2 / 4', 'y = abs(x)', 'y = exp(-x^2) * 3', 'x = y^2 / 4', 'r = 2cos(3θ)', 'r = θ / 2', '(3cos(t), 2sin(2t))'];
  function rulersTab(el) {
    el.appendChild(h('div', { class: 'bar wrap' }, R.KINDS.map(function (k) {
      return btn(k.name, function () { T.opts.rulerKind = k.id; root.BGApp.setTool('ruler'); P.toolOptions(); }, { cls: T.opts.rulerKind === k.id && V.tool && V.tool.id === 'ruler' ? 'primary' : '' });
    })));
    el.appendChild(h('p', { class: 'muted small', text: 'Pick a kind, then drag on the canvas. Drawing tools follow the nearest ruler (hold Alt to draw freely).' }));
    el.appendChild(h('div', { class: 'bar wrap' }, [
      check('Use rulers', V.showRulers, function (v) { V.showRulers = v; V.draw(); }),
      check('Lines from the pointer to vanishing points', V.showPerspective, function (v) { V.showPerspective = v; V.draw(); root.BGApp && root.BGApp.syncButtons(); })
    ]));
    var all = [];
    E.layersOfType('guides').forEach(function (l) { (l.rulers || []).forEach(function (r) { all.push({ r: r, l: l }); }); });
    var list = h('div', { class: 'list' });
    if (!all.length) list.appendChild(h('p', { class: 'muted small', text: 'No rulers yet.' }));
    all.forEach(function (o) {
      var r = o.r;
      list.appendChild(h('div', { class: 'item' + (r === V.selRuler ? ' on' : ''), onclick: function (e) { if (e.target.closest('button')) return; V.selRuler = r; render(); V.draw(); } }, [
        icon('i-ruler'), h('span', { class: 'name', text: r.name || r.kind }), h('span', { class: 'muted small', text: R.describe(r, function (px) { return U.format(px, unit()); }) }),
        iconBtn(r.snap === false ? 'i-magnet-off' : 'i-magnet', r.snap === false ? 'Drawing does not follow this ruler' : 'Drawing follows this ruler', function () { E.begin('Ruler snapping'); E.touch(r); r.snap = r.snap === false; E.commit(); }),
        iconBtn(r.visible === false ? 'i-eye-off' : 'i-eye', 'Show / hide', function () { E.begin('Show ruler'); E.touch(r); r.visible = r.visible === false; E.commit(); }),
        iconBtn('i-trash', 'Delete', function () { T.deleteRuler(r); })
      ]));
    });
    el.appendChild(list);
    var r = V.selRuler;
    if (r && T.rulerLayerOf(r)) el.appendChild(rulerProps(r));
  }
  function setR(r, patch, label) { E.begin(label || 'Edit ruler'); E.touch(r); Object.assign(r, patch); if (r.kind === 'perspective') R.constrainVps(r); E.commit(); E.emit('rulers'); }
  function rulerProps(r) {
    var kids = [row('Name', h('input', { type: 'text', value: r.name || '', onchange: function () { setR(r, { name: this.value }); } }))];
    if (r.kind === 'perspective') {
      kids.push(row('Vanishing points', select([[1, '1 point'], [2, '2 points'], [3, '3 points'], [0, 'All']], r.points, function (v) { setR(r, { points: +v }); })));
      kids.push(check('Lines from the pointer', r.showLines !== false, function (v) { setR(r, { showLines: v }); }));
      kids.push(check('Perspective grid', !!r.grid, function (v) { setR(r, { grid: v }); }));
      if (r.grid) kids.push(row('Grid lines', num(r.density || 24, function (v) { setR(r, { density: Math.max(4, Math.min(180, Math.round(v))) }); }, { dec: 0 })));
      kids.push(h('p', { class: 'muted small', text: 'Drag the horizon ends and the vanishing points. Lines drawn near this ruler go toward the vanishing point that matches their direction (or stay level or upright).' }));
    } else if (r.kind === 'line') {
      kids.push(check('Endless', r.infinite !== false, function (v) { setR(r, { infinite: v }); }));
      kids.push(row('Angle', num(Math.round(Math.atan2(-(r.y2 - r.y1), r.x2 - r.x1) * 1800 / Math.PI) / 10, function (v) { var L = Math.hypot(r.x2 - r.x1, r.y2 - r.y1), a = -v * Math.PI / 180; setR(r, { x2: r.x1 + Math.cos(a) * L, y2: r.y1 + Math.sin(a) * L }); }), h('em', { text: '°' })));
      kids.push(row('Length', len(Math.hypot(r.x2 - r.x1, r.y2 - r.y1), function (v) { var a = Math.atan2(r.y2 - r.y1, r.x2 - r.x1); setR(r, { x2: r.x1 + Math.cos(a) * v, y2: r.y1 + Math.sin(a) * v }); })));
    } else if (r.kind === 'curve') {
      kids.push(row('Bend', range(r.bend || 0, -350, 350, 1, function (v) { r.bend = v; E.changed('live'); }, function (v) { setR(r, { bend: v }, 'Bend'); }), num(r.bend || 0, function (v) { setR(r, { bend: Math.max(-350, Math.min(350, v)) }, 'Bend'); }, { dec: 0 })));
      kids.push(row('Curves faster', select([['even', 'Evenly'], ['start', 'Toward the start'], ['end', 'Toward the end'], ['both', 'Toward both ends'], ['middle', 'In the middle']], r.ease || 'even', function (v) { setR(r, { ease: v }); })));
      if ((r.ease || 'even') !== 'even') kids.push(row('How much', range(Math.round((r.strength === undefined ? 0.5 : r.strength) * 100), 0, 100, 1, function (v) { r.strength = v / 100; E.changed('live'); }, function (v) { setR(r, { strength: v / 100 }); })));
    } else if (r.kind === 'ellipse') {
      kids.push(row('Width', len(r.rx * 2, function (v) { setR(r, { rx: Math.max(1, v / 2) }); })), row('Height', len(r.ry * 2, function (v) { setR(r, { ry: Math.max(1, v / 2) }); })));
      kids.push(row('Turn', num(r.rot || 0, function (v) { setR(r, { rot: v }); }), h('em', { text: '°' })));
    } else if (r.kind === 'formula') {
      var err = R.formulaError(r);
      kids.push(row('Formula', h('input', { type: 'text', class: 'formula', value: r.expr, onchange: function () { setR(r, { expr: this.value }, 'Formula'); } })));
      kids.push(h('div', { class: 'bar wrap' }, FORMULAS.map(function (f) { return h('button', { class: 'chip', text: f, onclick: function () { setR(r, { expr: f }, 'Formula'); } }); })));
      if (err) kids.push(h('p', { class: 'error small', text: err }));
      kids.push(row('1 unit is', len(r.unit, function (v) { if (v > 0) setR(r, { unit: v }); })));
      kids.push(row('From', num(r.min, function (v) { setR(r, { min: v }); })), row('To', num(r.max, function (v) { setR(r, { max: v }); })));
      kids.push(row('Turn', num(r.rot || 0, function (v) { setR(r, { rot: v }); }), h('em', { text: '°' })));
      kids.push(check('Show axes', r.axes !== false, function (v) { setR(r, { axes: v }); }));
      kids.push(h('p', { class: 'muted small', text: 'Like the graphing calculator: y = …, x = …, r = … (polar, θ) or (x(t), y(t)). Functions: sin cos tan sqrt abs exp ln log, constants pi e.' }));
    }
    kids.push(h('div', { class: 'bar' }, [btn('Delete ruler', function () { T.deleteRuler(r); }, { cls: 'danger' })]));
    return section((r.name || r.kind) + ' ruler', kids);
  }

  // ------------------------------------------------------------------ symmetry
  function symmetryTab(el) {
    el.appendChild(h('div', { class: 'bar wrap' }, Sy.KINDS.map(function (k) {
      return btn(k.name, function () { T.opts.symKind = k.id; V.selAxis = null; root.BGApp.setTool('symmetry'); P.toolOptions(); }, { cls: T.opts.symKind === k.id && V.tool && V.tool.id === 'symmetry' ? 'primary' : '' });
    })));
    el.appendChild(h('p', { class: 'muted small', text: 'Pick a kind and draw it on the canvas. The drawing layer then mirrors everything you draw, live.' }));
    var act = E.activeLayer(), axes = [];
    E.layersOfType('symmetry').forEach(function (l) { (l.axes || []).forEach(function (a) { axes.push({ a: a, l: l }); }); });
    if (act && act.type === 'vector') {
      el.appendChild(row('This layer uses', select([['', 'No symmetry']].concat(axes.map(function (o) { return [o.a.id, o.a.name || o.a.kind]; })), act.sym || '', function (v) { E.begin('Layer symmetry'); E.setLayer(act, 'sym', v || undefined); E.commit(); })));
      if (act.sym) el.appendChild(h('div', { class: 'bar' }, [btn('Make the mirrored shapes real', function () {
        E.begin('Bake symmetry');
        var extra = B.symmetryItems(E.doc, act);
        E.touch(act);
        extra.forEach(function (it) { act.items.push(it); });
        delete act.sym;
        E.commit();
        E.emit('layers');
      }, { title: 'Turns the live symmetric images into shapes you can edit one by one' })]));
    }
    var list = h('div', { class: 'list' });
    if (!axes.length) list.appendChild(h('p', { class: 'muted small', text: 'No symmetry axes yet.' }));
    axes.forEach(function (o) {
      var a = o.a;
      list.appendChild(h('div', { class: 'item' + (a === V.selAxis ? ' on' : ''), onclick: function (e) { if (e.target.closest('button')) return; V.selAxis = a; T.opts.symKind = a.kind; render(); V.draw(); } }, [
        icon('i-symmetry'), h('span', { class: 'name', text: a.name || a.kind }),
        iconBtn(a.enabled === false ? 'i-toggle-off' : 'i-toggle-on', a.enabled === false ? 'Turn on' : 'Turn off', function () { E.begin('Symmetry on/off'); E.touch(a); a.enabled = a.enabled === false; E.commit(); }),
        iconBtn(a.visible === false ? 'i-eye-off' : 'i-eye', 'Show / hide the axis', function () { E.begin('Show axis'); E.touch(a); a.visible = a.visible === false; E.commit(); }),
        iconBtn('i-trash', 'Delete', function () { T.deleteAxis(a); })
      ]));
    });
    el.appendChild(list);
    var a = V.selAxis;
    if (a && T.axisLayerOf(a)) el.appendChild(axisProps(a));
  }
  function setA(a, patch, label) { E.begin(label || 'Edit symmetry'); E.touch(a); Object.assign(a, patch); E.commit(); E.emit('symmetry'); }
  function axisProps(a) {
    var kids = [row('Name', h('input', { type: 'text', value: a.name || '', onchange: function () { setA(a, { name: this.value }); } }))];
    if (a.kind === 'mirror') {
      kids.push(h('div', { class: 'bar' }, [
        btn('Upright', function () { var cx = (a.x1 + a.x2) / 2, L = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 2; setA(a, { x1: cx, x2: cx, y1: (a.y1 + a.y2) / 2 - L, y2: (a.y1 + a.y2) / 2 + L }); }),
        btn('Level', function () { var cy = (a.y1 + a.y2) / 2, L = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) / 2; setA(a, { y1: cy, y2: cy, x1: (a.x1 + a.x2) / 2 - L, x2: (a.x1 + a.x2) / 2 + L }); }),
        btn('Centre of the page', function () { var dx = E.doc.canvas.width / 2 - (a.x1 + a.x2) / 2, dy = E.doc.canvas.height / 2 - (a.y1 + a.y2) / 2; setA(a, { x1: a.x1 + dx, x2: a.x2 + dx, y1: a.y1 + dy, y2: a.y2 + dy }); })
      ]));
    } else if (a.kind === 'radial') {
      kids.push(row('Copies', num(a.n, function (v) { setA(a, { n: Math.max(2, Math.min(64, Math.round(v))) }); }, { dec: 0, min: 2, max: 64 })));
      kids.push(check('Mirror too (kaleidoscope)', !!a.mirror, function (v) { setA(a, { mirror: v }); }));
      kids.push(row('Turn', num(a.angle || 0, function (v) { setA(a, { angle: v }); }), h('em', { text: '°' })));
      kids.push(h('div', { class: 'bar' }, [btn('Centre of the page', function () { setA(a, { cx: E.doc.canvas.width / 2, cy: E.doc.canvas.height / 2 }); })]));
    } else {
      var mode = T.opts.symMode;
      var modeBtn = function (id, label, title) { return btn(label, function () { T.opts.symMode = id; V.selAxis = a; root.BGApp.setTool('symmetry'); render(); }, { cls: mode === id && V.tool && V.tool.id === 'symmetry' ? 'primary' : '', title: title }); };
      kids.push(h('div', { class: 'bar wrap' }, [
        modeBtn('joints', 'Add joints', 'Click to add a joint after the selected one. Alt-click (or from a middle joint) starts a split.'),
        modeBtn('left', 'Left point', 'Place the convergence point on one side'),
        modeBtn('right', 'Right point', 'Place the convergence point on the other side'),
        modeBtn('fan', 'Lines to joints', 'Click joints to choose which ones get lines from the convergence points')
      ]));
      kids.push(h('p', { class: 'muted small', text: 'Joints and bones make the mirror axis bend. With a convergence point on each side, what lies between two lines on one side is mirrored between the matching lines on the other side, for symmetry seen in perspective. A split (Alt-click from a joint) makes branches: what you draw along one branch appears along the others, like legs or petals.' }));
      var cv = a.converge || {};
      if (cv.left || cv.right) kids.push(h('div', { class: 'bar' }, [btn('Remove convergence points', function () { setA(a, { converge: { left: null, right: null, joints: [] } }); })]));
      (a.splits || []).forEach(function (sp, i) {
        kids.push(row('Split ' + (i + 1), check('Mirror the branches', sp.mirror !== undefined ? sp.mirror : sp.branches.length === 2, function (v) { E.begin('Split'); E.touch(a); a.splits[i] = Object.assign({}, sp, { mirror: v }); E.commit(); E.emit('symmetry'); }), h('span', { class: 'muted small', text: sp.branches.length + ' branches' })));
      });
      if (T.selJoint) kids.push(h('div', { class: 'bar' }, [btn('Delete selected joint', function () { E.begin('Delete joint'); E.touch(a); Sy.removeJoint(a, T.selJoint); T.selJoint = null; E.commit(); E.emit('symmetry'); }, { cls: 'danger' })]));
    }
    kids.push(h('div', { class: 'bar' }, [btn('Delete axis', function () { T.deleteAxis(a); }, { cls: 'danger' })]));
    return section((a.name || a.kind), kids);
  }

  // ------------------------------------------------------------------ skeleton
  function skeletonTab(el) {
    el.appendChild(h('div', { class: 'bar wrap' }, [
      btn('Add bones', function () { E.pose = false; root.BGApp.setTool('bone'); render(); }, { cls: V.tool && V.tool.id === 'bone' && !E.pose ? 'primary' : '' }),
      btn('Pose', function () { E.pose = true; root.BGApp.setTool('bone'); render(); V.draw(); }, { cls: E.pose ? 'primary' : '', title: 'Turn bones; shapes bound to them follow' }),
      btn('Reset pose', E.resetPose)
    ]));
    el.appendChild(h('p', { class: 'muted small', text: 'Drag to add a bone; drag from the tip of a bone to add the next one. Alt-drag a tip to turn or stretch a bone. In Pose, drag bones to turn them (Shift-drag the first bone to move everything).' }));
    var bones = E.allBones();
    var list = h('div', { class: 'list' });
    if (!bones.length) list.appendChild(h('p', { class: 'muted small', text: 'No bones yet.' }));
    var depth = function (b, l) { var d = 0, byId = {}; (l.bones || []).forEach(function (x) { byId[x.id] = x; }); while (b.parent && byId[b.parent] && d < 32) { b = byId[b.parent]; d++; } return d; };
    bones.forEach(function (o) {
      var b = o.bone;
      list.appendChild(h('div', { class: 'item' + (b === V.selBone ? ' on' : ''), style: 'padding-left:' + (0.4 + depth(b, o.layer) * 1) + 'rem', onclick: function () { V.selBone = b; render(); V.draw(); } }, [
        icon('i-bone'), h('span', { class: 'name', text: b.name || 'Bone', ondblclick: function () { var n = prompt('Bone name', b.name); if (n) { E.begin('Rename bone'); E.touch(b); b.name = n; E.commit(); } } }),
        b.pose && (b.pose.rot || b.pose.tx || b.pose.ty) ? h('span', { class: 'badge', text: 'posed' }) : null
      ]));
    });
    el.appendChild(list);
    var b = V.selBone, sl = null;
    E.layersOfType('skeleton').forEach(function (l) { if ((l.bones || []).indexOf(b) >= 0) sl = l; });
    if (b && sl) {
      var kids = [
        row('Angle', num(Math.round((b.angle || 0) * 1800 / Math.PI) / 10, function (v) { E.begin('Bone'); E.touch(b); b.angle = v * Math.PI / 180; E.commit(); }), h('em', { text: '°' })),
        row('Length', len(b.length || 0, function (v) { E.begin('Bone'); E.touch(b); b.length = Math.max(0, v); E.commit(); })),
        row('Pose turn', num(Math.round(((b.pose && b.pose.rot) || 0) * 1800 / Math.PI) / 10, function (v) { E.begin('Pose'); E.touch(b); b.pose = Object.assign({}, b.pose, { rot: v * Math.PI / 180 }); E.commit(); }), h('em', { text: '°' }))
      ];
      el.appendChild(section(b.name || 'Bone', kids));
    }
    var selItems = E.selection.filter(function (it) { return it.type !== 'mosaic' && it.type !== 'smooth'; });
    var bindKids = [h('p', { class: 'muted small', text: selItems.length ? selItems.length + ' shape(s) selected.' : 'Select shapes to bind them.' })];
    if (selItems.length && sl) bindKids.push(h('div', { class: 'bar wrap' }, [
      b ? btn('Follow the selected bone', function () { E.bindToBone(selItems, sl, b); }, { title: 'The shapes move with this bone as they are' }) : null,
      btn('Bend with the skeleton', function () { E.bindAuto(selItems, sl); }, { title: 'Every point follows its two nearest bones, so shapes bend at the joints' }),
      btn('Unbind', function () { E.unbind(selItems); })
    ]));
    el.appendChild(section('Binding', bindKids));
  }

  // ------------------------------------------------------------------ shape keys
  var anim = null;
  function keysTab(el) {
    var chans = E.doc.channels || [];
    el.appendChild(h('p', { class: 'muted small', text: 'A shape key is a changed version of shapes (a smile, a blink). Each slider blends from the normal shapes (0) to the key (1). Edit a key, then move points of the selected shapes with the Edit points tool. BloodMedia uses keys for animations and VTuber expressions.' }));
    el.appendChild(h('div', { class: 'bar' }, [
      btn('Add shape key', function () { var n = prompt('Name of the shape key', 'Smile'); if (n) E.addChannel(n); }),
      btn(anim ? 'Stop' : 'Play all', function () { toggleAnim(); render(); }, { title: 'Preview every key going on and off' })
    ]));
    var list = h('div', { class: 'list keys' });
    if (!chans.length) list.appendChild(h('p', { class: 'muted small', text: 'No shape keys yet.' }));
    chans.forEach(function (c) {
      var editing = E.keyEdit === c.name;
      list.appendChild(h('div', { class: 'item col' + (editing ? ' on' : '') }, [
        h('div', { class: 'line' }, [
          h('span', { class: 'name', text: c.name, title: 'Double-click to rename', ondblclick: function () { var n = prompt('Shape key name', c.name); if (n && n !== c.name) E.renameChannel(c.name, n); } }),
          h('button', { class: 'bf-btn' + (editing ? ' primary' : ''), text: editing ? 'Done' : 'Edit', onclick: function () {
            E.keyEdit = editing ? null : c.name;
            if (E.keyEdit) root.BGApp.setTool('node');
            E.emit('keys'); E.changed('view');
          } }),
          iconBtn('i-trash', 'Delete', function () { if (confirm('Delete the shape key "' + c.name + '"?')) E.renameChannel(c.name, null); })
        ]),
        range(c.value || 0, c.min === undefined ? 0 : c.min, c.max === undefined ? 1 : c.max, 0.01, function (v) { c.value = v; E.changed('live'); }, function (v) { E.begin('Shape key value'); E.touch(E.doc); E.doc.channels = E.doc.channels.map(function (x) { return x.name === c.name ? Object.assign({}, x, { value: v }) : x; }); E.commit(); })
      ]));
    });
    el.appendChild(list);
    if (E.keyEdit) el.appendChild(h('p', { class: 'note', text: 'Editing "' + E.keyEdit + '": select a shape and move its points. Other keys are hidden meanwhile.' }));
    var with_ = E.selection.filter(function (it) { return it.keys && it.keys.length; });
    if (with_.length) el.appendChild(h('p', { class: 'muted small', text: 'Selected shapes use: ' + with_.map(function (it) { return it.keys.map(function (k) { return k.ch; }).join(', '); }).join('; ') }));
  }
  function toggleAnim() {
    if (anim) { cancelAnimationFrame(anim); anim = null; E.preview = {}; E.changed('view'); return; }
    var t0 = performance.now();
    (function frame(t) {
      var v = (1 - Math.cos((t - t0) / 1000 * Math.PI)) / 2;
      (E.doc.channels || []).forEach(function (c) { E.preview[c.name] = v; });
      V.draw();
      anim = requestAnimationFrame(frame);
    })(t0);
  }

  // ------------------------------------------------------------------ document
  function documentTab(el) {
    var D = E.root || E.doc, c = D.canvas, u = unit();
    var resize = function (w, hh) { E.begin('Page size'); E.touch(c); c.width = Math.max(1, w); c.height = Math.max(1, hh); E.commit(); V.fit(); };
    el.appendChild(section('Page', [
      row('Title', h('input', { type: 'text', value: D.meta.title || '', onchange: function () { E.begin('Title'); E.touch(D.meta); D.meta.title = this.value; E.commit(); } })),
      row('Width', len(c.width, function (v) { resize(v, c.height); })),
      row('Height', len(c.height, function (v) { resize(c.width, v); })),
      row('Units', select(U.ORDER.map(function (k) { return [k, B.UNITS[k].name]; }), u, function (v) { E.begin('Units'); E.touch(c); c.unit = v; E.commit(); V.draw(); })),
      row('Size preset', select([['', 'Choose…']].concat(U.PRESETS.map(function (p, i) { return [String(i), p.name]; })), '', function (v) { if (v === '') return; var p = U.PRESETS[+v]; E.begin('Page size'); E.touch(c); c.unit = p.unit; c.width = B.toPx(p.w, p.unit); c.height = B.toPx(p.h, p.unit); E.commit(); V.fit(); })),
      row('Background', colorField(c.background, function (v, live) { if (live) return; E.begin('Background'); E.touch(c); c.background = v; E.commit(); }, true)),
      row('Resolution', num(c.dpi || 96, function (v) { E.begin('Resolution'); E.touch(c); c.dpi = Math.max(1, v); E.commit(); }, { dec: 0 }), h('em', { text: 'dpi (for exported pictures)' }))
    ]));
    var t = E.doc.ticks || {};
    el.appendChild(section('Side rulers', [
      row('Numbers every', h('input', { type: 'text', class: 'num', value: t.major || '', placeholder: 'auto', onchange: function () { var v = parseFloat(this.value); E.begin('Ruler spacing'); E.touch(E.doc); E.doc.ticks = Object.assign({}, E.doc.ticks, { major: isFinite(v) && v > 0 ? v : 0 }); E.commit(); } }), h('em', { text: u })),
      row('Marks between', h('input', { type: 'text', class: 'num', value: t.minor || '', placeholder: 'auto', onchange: function () { var v = parseInt(this.value, 10); E.begin('Ruler marks'); E.touch(E.doc); E.doc.ticks = Object.assign({}, E.doc.ticks, { minor: isFinite(v) && v > 0 ? v : 0 }); E.commit(); } })),
      h('p', { class: 'muted small', text: 'Drag from a side ruler onto the page to place a guide; drag a guide back onto the ruler to remove it.' }),
      (E.doc.guides || []).length ? btn('Remove all guides', function () { E.begin('Remove guides'); E.touch(E.doc); E.doc.guides = []; E.commit(); }) : null
    ]));
    var g = E.doc.grid || {};
    el.appendChild(section('Grid', [
      row('Spacing', len(g.size || 0, function (v) { E.begin('Grid'); E.touch(E.doc); E.doc.grid = Object.assign({}, g, { size: Math.max(0, v) }); E.commit(); })),
      check('Show the grid', !!g.show, function (v) { E.begin('Grid'); E.touch(E.doc); E.doc.grid = Object.assign({}, g, { show: v, size: g.size || B.toPx(u === 'px' ? 10 : 1, u === 'px' ? 'px' : u === 'in' || u === 'ft' ? 'in' : 'cm') }); E.commit(); }),
      check('Snap to the grid', !!g.snap, function (v) { E.begin('Grid'); E.touch(E.doc); E.doc.grid = Object.assign({}, g, { snap: v, size: g.size || B.toPx(u === 'px' ? 10 : 1, u === 'px' ? 'px' : u === 'in' || u === 'ft' ? 'in' : 'cm') }); E.commit(); })
    ], false));
    var count = 0, pts = 0;
    B.forEachItem(E.doc, function (it) { count++; if (it.type === 'mosaic') pts += it.m.pts.length / 2; if (it.type === 'smooth') pts += it.sm.nv; (it.subs || []).forEach(function (s) { pts += s.nodes.length; }); });
    el.appendChild(h('p', { class: 'muted small', text: count + ' shapes, ' + pts + ' points' }));
  }

  // ------------------------------------------------------------------ tool options bar
  P.toolOptions = function () {
    if (!optbar) return;
    optbar.textContent = '';
    var t = V.tool;
    if (!t) return;
    var kids = [h('strong', { class: 'toolname', text: t.name })];
    var st = E.style;
    var swatches = function () {
      return [
        h('span', { class: 'lbl', text: 'Fill' }), colorField(typeof st.fill === 'string' ? st.fill : null, function (c, live) { if (!live) E.applyStyle({ fill: c }, 'Fill'); }, true),
        h('span', { class: 'lbl', text: 'Stroke' }), colorField(typeof st.stroke === 'string' ? st.stroke : null, function (c, live) { if (!live) E.applyStyle({ stroke: c, width: c && !(st.width > 0) ? 2 : st.width }, 'Stroke'); }, true),
        h('span', { class: 'lbl', text: 'Width' }), len(st.width || 0, function (v) { E.applyStyle({ width: Math.max(0, v) }, 'Stroke width'); }),
        check('On the screen', !!E.sizeOnScreen, setSizeOnScreen)
      ];
    };
    if (t.id === 'node') {
      kids.push(btn('Corner', function () { T.setNodeType(0); }), btn('Smooth', function () { T.setNodeType(1); }), btn('Symmetric', function () { T.setNodeType(2); }), btn('Delete points', T.deleteNodes), btn('Open / close', T.toggleClosed));
      kids.push(h('span', { class: 'muted small', text: E.keyEdit ? 'Editing shape key "' + E.keyEdit + '"' : 'Double-click a line to add a point. Alt-drag a handle to break the curve.' }));
    } else if (t.id === 'pen' || t.id === 'rect' || t.id === 'ellipse' || t.id === 'polygon' || t.id === 'star' || t.id === 'line' || t.id === 'pencil' || t.id === 'brush') {
      kids = kids.concat(swatches());
      if (t.id === 'polygon' || t.id === 'star') kids.push(h('span', { class: 'lbl', text: t.id === 'star' ? 'Points' : 'Sides' }), num(T.opts.sides, function (v) { T.opts.sides = Math.max(3, Math.min(64, Math.round(v))); }, { dec: 0, min: 3, max: 64 }));
      if (t.id === 'star') kids.push(h('span', { class: 'lbl', text: 'Inner' }), num(Math.round(T.opts.inner * 100), function (v) { T.opts.inner = Math.max(0.05, Math.min(0.95, v / 100)); }, { dec: 0 }), h('em', { text: '%' }));
      if (t.id === 'rect') kids.push(h('span', { class: 'lbl', text: 'Corners' }), len(T.opts.radius, function (v) { T.opts.radius = Math.max(0, v); }));
      if (t.id === 'pencil' || t.id === 'brush') kids.push(h('span', { class: 'lbl', text: 'Smoothing' }), range(T.opts.smooth, 0.5, 8, 0.5, function (v) { T.opts.smooth = v; }));
      if (t.id !== 'rect' && t.id !== 'ellipse' && t.id !== 'polygon' && t.id !== 'star') kids.push(h('span', { class: 'muted small', text: t.id === 'pen' ? 'Click for corners, drag for curves, click the first point to close, Enter to finish.' : 'Follows the nearest ruler; hold Alt to draw freely.' }));
    } else if (t.id === 'text') {
      kids.push(select([['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['Archivo, sans-serif', 'Archivo'], ['cursive', 'Handwriting']], T.opts.font, function (v) { T.opts.font = v; }));
      kids.push(h('span', { class: 'lbl', text: 'Size' }), len(T.opts.size, function (v) { T.opts.size = Math.max(1, v); }));
      kids.push(select([['300', 'Light'], ['400', 'Regular'], ['600', 'Semibold'], ['800', 'Bold']], String(T.opts.weight), function (v) { T.opts.weight = +v; }));
      kids.push(h('span', { class: 'lbl', text: 'Colour' }), colorField(T.opts.textColor, function (c, live) {
        if (live || !c) return;
        T.opts.textColor = c;
        var texts = E.selection.filter(function (it) { return it.type === 'text'; });
        if (texts.length) { E.begin('Text colour'); texts.forEach(function (it) { E.touch(it); it.style = Object.assign({}, it.style, { fill: c }); }); E.commit(); }
      }));
    } else if (t.id === 'ruler') {
      kids.push(select(R.KINDS.map(function (k) { return [k.id, k.name]; }), T.opts.rulerKind, function (v) { T.opts.rulerKind = v; }));
      kids.push(check('Lines from the pointer', V.showPerspective, function (v) { V.showPerspective = v; V.draw(); root.BGApp && root.BGApp.syncButtons(); }));
      kids.push(h('span', { class: 'muted small', text: 'Drag to place a ruler; drag its handles to change it. Delete removes the selected ruler.' }));
    } else if (t.id === 'symmetry') {
      kids.push(select(Sy.KINDS.map(function (k) { return [k.id, k.name]; }), T.opts.symKind, function (v) { T.opts.symKind = v; V.selAxis = null; P.toolOptions(); }));
      if (T.opts.symKind === 'skeleton') kids.push(select([['joints', 'Add joints'], ['left', 'Left convergence point'], ['right', 'Right convergence point'], ['fan', 'Lines to joints']], T.opts.symMode, function (v) { T.opts.symMode = v; }));
      kids.push(h('span', { class: 'muted small', text: T.opts.symKind === 'mirror' ? 'Drag a line to mirror across.' : T.opts.symKind === 'radial' ? 'Click the centre.' : 'Click joint after joint; Alt-click to split into branches.' }));
    } else if (t.id === 'bone') {
      kids.push(check('Pose', E.pose, function (v) { E.pose = v; V.draw(); P.refresh(); }), btn('Reset pose', E.resetPose));
    } else if (t.id === 'eyedropper') {
      kids.push(h('span', { class: 'muted small', text: 'Click a shape to take its colours (Shift: give them to the selected shapes too).' }));
    } else if (t.id === 'select') {
      kids.push(h('span', { class: 'muted small', text: 'Drag to move (Alt: copy), handles to resize (Shift: keep proportions) and turn. Double-click to edit points or text.' }));
    }
    kids.forEach(function (k) { optbar.appendChild(k); });
  };

  root.BGPanels = P;
})(typeof self !== 'undefined' ? self : this);
