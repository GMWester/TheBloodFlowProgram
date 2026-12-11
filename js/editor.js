/*!
 * BloodGraphics editor core: the open document, layers, selection, undo/redo and the
 * operations that tools and panels use. Licensed GPL-2.0-only.
 *
 * Changes go through transactions: E.begin(label), E.touch(object) before changing it (once
 * per object), then E.commit(). Undo puts every touched object back in place (the objects keep
 * their identity, so references stay valid). Typed arrays (mosaics) are never changed in
 * place, so they are shared instead of copied.
 */
(function (root) {
  'use strict';
  var B = root.BGSI, G = root.BGeom;
  var E = {
    // root: the whole drawing (saved, exported); doc: the part being edited (the root, or a
    // zoom frame deep inside it, see BGView's infinite zoom)
    root: null, doc: null, name: 'Untitled', file: null, dirty: false, layerId: null, selection: [],
    style: B.defaultStyle(), keyEdit: null, pose: false, preview: {}
  };
  var listeners = {};
  E.on = function (ev, fn) {
    (listeners[ev] = listeners[ev] || []).push(fn);
    return function () { listeners[ev] = (listeners[ev] || []).filter(function (f) { return f !== fn; }); };
  };
  E.emit = function (ev, a, b) {
    (listeners[ev] || []).slice().forEach(function (fn) { try { fn(a, b); } catch (e) { if (root.console) console.error(e); } });
  };

  // ------------------------------------------------------------------ history
  var undoStack = [], redoStack = [], tx = null, LIMIT = 200;
  var SHALLOW = { items: 1, children: 1, layers: 1 };
  function isObj(v) { return v !== null && typeof v === 'object' && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) && !(typeof Path2D !== 'undefined' && v instanceof Path2D); }
  function snap(v, key) {
    if (!isObj(v)) return v;
    if (Array.isArray(v)) return SHALLOW[key] ? v.slice() : v.map(function (x) { return snap(x); });
    var o = {};
    for (var k in v) if (k.indexOf('__') !== 0) o[k] = snap(v[k], k);
    return o;
  }
  function propsOf(obj) { return Array.isArray(obj) ? { __arr: obj.slice() } : snap(obj); }
  function apply(obj, props) {
    if (props.__arr) { obj.length = 0; Array.prototype.push.apply(obj, props.__arr); return; }
    Object.keys(obj).forEach(function (k) { if (k.indexOf('__') !== 0 && !(k in props)) delete obj[k]; });
    for (var k in props) {
      if (SHALLOW[k] && Array.isArray(obj[k]) && Array.isArray(props[k])) { obj[k].length = 0; Array.prototype.push.apply(obj[k], props[k]); }
      else obj[k] = snap(props[k], k);
    }
  }
  E.begin = function (label) {
    if (tx) E.commit();
    tx = { label: label || 'Edit', entries: new Map() };
  };
  /** Remember an object before changing it (inside a transaction). */
  E.touch = function (obj) {
    if (!obj) return obj;
    if (!tx) E.begin('Edit');
    if (!tx.entries.has(obj)) tx.entries.set(obj, propsOf(obj));
    return obj;
  };
  E.inTransaction = function () { return !!tx; };
  E.commit = function () {
    if (!tx) return;
    var t = tx;
    tx = null;
    if (!t.entries.size) return;
    undoStack.push(t);
    if (undoStack.length > LIMIT) undoStack.shift();
    redoStack.length = 0;
    E.changed(t.label);
  };
  /** Put everything touched in this transaction back. */
  E.cancel = function () {
    if (!tx) return;
    var t = tx;
    tx = null;
    t.entries.forEach(function (p, obj) { apply(obj, p); });
    E.changed('cancel');
  };
  function swap(rec) {
    var other = new Map();
    rec.entries.forEach(function (p, obj) { other.set(obj, propsOf(obj)); });
    rec.entries.forEach(function (p, obj) { apply(obj, p); });
    return { label: rec.label, entries: other };
  }
  E.undo = function () {
    if (tx) E.commit();
    var r = undoStack.pop();
    if (!r) return false;
    redoStack.push(swap(r));
    afterHistory('Undo ' + r.label);
    return true;
  };
  E.redo = function () {
    if (tx) E.commit();
    var r = redoStack.pop();
    if (!r) return false;
    undoStack.push(swap(r));
    afterHistory('Redo ' + r.label);
    return true;
  };
  E.canUndo = function () { return undoStack.length > 0 || !!tx; };
  E.canRedo = function () { return redoStack.length > 0; };
  E.undoLabel = function () { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; };
  E.redoLabel = function () { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; };
  function afterHistory(label) {
    E.selection = E.selection.filter(function (it) { return !!E.parentOf(it); });
    if (!B.findLayer(E.doc, E.layerId)) E.layerId = null;
    E.changed(label);
    E.emit('select');
  }
  E.clearHistory = function () { undoStack.length = 0; redoStack.length = 0; tx = null; };

  /** Something changed: redraw, mark unsaved. `live` changes (during a drag) skip panel updates. */
  E.changed = function (what) {
    if (!E.doc) return;
    B.touch(E.doc);
    if (what !== 'view') E.dirty = true;
    E.emit('change', what);
  };
  /** Forget cached drawing data of an item changed in place. */
  E.dirtyItem = function (it) {
    if (it && it.subs) { try { delete it.subs.__p2d; } catch (e) { /* frozen */ } }
  };

  // ------------------------------------------------------------------ documents
  E.setDoc = function (doc, name, file) {
    E.doc = E.root = B.normalize ? B.normalize(doc) : doc;
    E.name = name || (doc.meta && doc.meta.title) || 'Untitled';
    E.file = file || null;
    E.dirty = false;
    E.selection = [];
    E.layerId = null;
    E.keyEdit = null;
    E.pose = false;
    E.preview = {};
    E.clearHistory();
    var first = E.vectorLayers()[0];
    E.layerId = first ? first.id : null;
    E.emit('doc');
    E.emit('select');
    E.emit('change', 'doc');
  };

  /**
   * Edit another part of the drawing (a zoom frame, or back out of one). The undo history stays:
   * it holds the objects themselves, wherever they are. The drawing layer that goes with the
   * active one is chosen (made from it, or of the same name).
   */
  E.enterDoc = function (doc) {
    if (tx) E.commit();
    var prev = E.activeLayer();
    E.doc = doc;
    E.selection = [];
    E.keyEdit = null;
    var v = E.vectorLayers(), pick = null;
    if (prev) pick = v.filter(function (l) { return l.mirror === prev.id; })[0] || v.filter(function (l) { return l.id === prev.mirror; })[0] || v.filter(function (l) { return l.name === prev.name; })[0];
    E.layerId = (pick || v[v.length - 1] || { id: null }).id;
    E.emit('layers');
    E.emit('select');
    E.emit('frame');
    E.emit('change', 'view');
  };

  // ------------------------------------------------------------------ layers
  /** All layers, top of the stack first: [{ layer, depth, parent }] */
  E.layerList = function () {
    var out = [];
    (function walk(list, depth, parent) {
      for (var i = list.length - 1; i >= 0; i--) {
        var l = list[i];
        out.push({ layer: l, depth: depth, parent: parent });
        if (l.children && !l.collapsed) walk(l.children, depth + 1, l);
      }
    })(E.doc ? E.doc.layers : [], 0, null);
    return out;
  };
  E.vectorLayers = function () {
    var out = [];
    (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); if (l.type === 'vector') out.push(l); }); })(E.doc ? E.doc.layers : []);
    return out;
  };
  E.layersOfType = function (type) {
    var out = [];
    (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); if (l.type === type) out.push(l); }); })(E.doc ? E.doc.layers : []);
    return out;
  };
  E.activeLayer = function () { return (E.layerId && B.findLayer(E.doc, E.layerId)) || null; };
  /** The layer new drawing goes into: the active vector layer (made if there is none). */
  E.drawLayer = function () {
    var l = E.activeLayer();
    if (l && l.type === 'vector') return l;
    var v = E.vectorLayers();
    if (v.length) { E.layerId = v[v.length - 1].id; E.emit('layers'); return v[v.length - 1]; }
    return E.addLayer('vector');
  };
  /** The active layer of a kind (guides, symmetry, skeleton), made if there is none. */
  E.layerFor = function (type, name) {
    var l = E.activeLayer();
    if (l && l.type === type) return l;
    var list = E.layersOfType(type);
    if (list.length) return list[list.length - 1];
    return E.addLayer(type, name, true);
  };
  function ownerList(l) {
    var found = null;
    (function walk(list, parent) {
      list.forEach(function (x) { if (x === l) found = { list: list, parent: parent }; if (x.children) walk(x.children, x); });
    })(E.doc.layers, null);
    return found;
  }
  E.addLayer = function (type, name, keepActive) {
    var names = { vector: 'Layer', guides: 'Rulers', symmetry: 'Symmetry', skeleton: 'Skeleton', group: 'Group' };
    var count = E.layersOfType(type).length + 1;
    var l = B.newLayer(type, name || names[type] + ' ' + count);
    if (type === 'group') { l.children = []; delete l.items; }
    var act = E.activeLayer(), at = act ? ownerList(act) : null;
    var list = at ? at.list : E.doc.layers, idx = at ? list.indexOf(act) + 1 : list.length;
    E.touch(at && at.parent ? at.parent : E.doc);
    list.splice(idx, 0, l);
    if (!keepActive || !act) E.layerId = l.id;
    E.emit('layers');
    return l;
  };
  E.removeLayer = function (l) {
    var at = ownerList(l);
    if (!at) return;
    E.touch(at.parent || E.doc);
    at.list.splice(at.list.indexOf(l), 1);
    E.selection = E.selection.filter(function (it) { return !!E.parentOf(it); });
    // vector layers that used an axis of this layer lose their symmetry
    if (l.type === 'symmetry') E.vectorLayers().forEach(function (v) { if (v.sym && !B.findAxis(E.doc, v.sym)) { E.touch(v); delete v.sym; } });
    if (E.layerId === l.id) { var v = E.vectorLayers(); E.layerId = v.length ? v[v.length - 1].id : null; }
    E.emit('layers'); E.emit('select');
  };
  /** Move a layer up (+1) or down (-1) among its siblings. */
  E.moveLayer = function (l, dir) {
    var at = ownerList(l);
    if (!at) return;
    var i = at.list.indexOf(l), j = i + dir;
    if (j < 0 || j >= at.list.length) return;
    E.touch(at.parent || E.doc);
    at.list.splice(i, 1);
    at.list.splice(j, 0, l);
    E.emit('layers');
  };
  E.setLayer = function (l, key, value) {
    E.touch(l);
    if (value === undefined) delete l[key]; else l[key] = value;
    E.emit('layers');
  };

  // ------------------------------------------------------------------ items
  /** Where an item lives: { owner (layer or group), list, index, layer } or null. */
  E.parentOf = function (it) {
    var found = null;
    (function walkLayers(list) {
      (list || []).forEach(function (l) {
        if (found) return;
        if (l.children) walkLayers(l.children);
        if (!l.items) return;
        (function walk(items, owner) {
          for (var i = 0; i < items.length && !found; i++) {
            if (items[i] === it) { found = { owner: owner, list: items, index: i, layer: l }; return; }
            if (items[i].type === 'group' && items[i].items) walk(items[i].items, items[i]);
          }
        })(l.items, l);
      });
    })(E.doc ? E.doc.layers : []);
    return found;
  };
  E.layerOf = function (it) { var p = E.parentOf(it); return p ? p.layer : null; };
  E.addItem = function (it, layer) {
    layer = layer || E.drawLayer();
    if (it.id === undefined) it.id = B.nextId(E.doc);
    if (it.visible === undefined) it.visible = true;
    E.touch(layer);
    layer.items.push(it);
    return it;
  };
  E.removeItems = function (items) {
    items.slice().forEach(function (it) {
      var p = E.parentOf(it);
      if (!p) return;
      E.touch(p.owner);
      p.list.splice(p.list.indexOf(it), 1);
    });
    E.selection = E.selection.filter(function (it) { return items.indexOf(it) < 0; });
    E.emit('select');
  };

  // ------------------------------------------------------------------ selection
  E.select = function (items, mode) {
    items = (items || []).filter(Boolean);
    if (mode === 'add') items.forEach(function (it) { if (E.selection.indexOf(it) < 0) E.selection.push(it); });
    else if (mode === 'toggle') items.forEach(function (it) { var i = E.selection.indexOf(it); if (i < 0) E.selection.push(it); else E.selection.splice(i, 1); });
    else E.selection = items.slice();
    if (E.selection.length) { var l = E.layerOf(E.selection[E.selection.length - 1]); if (l) E.layerId = l.id; }
    E.emit('select');
  };
  E.selectAll = function () {
    var l = E.activeLayer();
    var list = l && l.type === 'vector' ? l.items : [];
    E.select(list.filter(function (it) { return it.visible !== false && !it.locked; }));
  };
  E.deselect = function () { E.select([]); };

  /** Bounds of items in document space (after shape keys and bones). */
  E.itemBounds = function (it) {
    var rc = { values: E.channelValues(), boneCache: {}, poses: null };
    if (it.type === 'mosaic' || it.type === 'smooth') {
      var mb = it.type === 'mosaic' ? B.mosaicBounds(it.m) : { x0: 0, y0: 0, x1: it.sm.w, y1: it.sm.h }, tf = it.tf || G.I(), b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      [[mb.x0, mb.y0], [mb.x1, mb.y0], [mb.x0, mb.y1], [mb.x1, mb.y1]].forEach(function (c) { var q = G.apply(tf, c[0], c[1]); b.x0 = Math.min(b.x0, q.x); b.y0 = Math.min(b.y0, q.y); b.x1 = Math.max(b.x1, q.x); b.y1 = Math.max(b.y1, q.y); });
      return b;
    }
    if (it.type === 'group') {
      var gb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      (it.items || []).forEach(function (c) {
        var cb = E.itemBounds(c), m = it.tf || G.I();
        [[cb.x0, cb.y0], [cb.x1, cb.y0], [cb.x0, cb.y1], [cb.x1, cb.y1]].forEach(function (p) { if (!isFinite(p[0])) return; var q = G.apply(m, p[0], p[1]); gb.x0 = Math.min(gb.x0, q.x); gb.y0 = Math.min(gb.y0, q.y); gb.x1 = Math.max(gb.x1, q.x); gb.y1 = Math.max(gb.y1, q.y); });
      });
      return gb;
    }
    if (it.type === 'text') {
      var size = it.size || 32, lines = String(it.text || '').split('\n'), lh = (it.lineHeight || 1.25) * size;
      var w = Math.max.apply(null, lines.map(function (s) { return s.length; })) * size * 0.56;
      var x0 = (it.x || 0) - (it.align === 'center' ? w / 2 : it.align === 'right' ? w : 0), y0 = (it.y || 0) - size * 0.85;
      var tb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, tt = it.tf || G.I();
      [[x0, y0], [x0 + w, y0], [x0, y0 + lh * (lines.length - 1) + size * 1.1], [x0 + w, y0 + lh * (lines.length - 1) + size * 1.1]].forEach(function (p) { var q = G.apply(tt, p[0], p[1]); tb.x0 = Math.min(tb.x0, q.x); tb.y0 = Math.min(tb.y0, q.y); tb.x1 = Math.max(tb.x1, q.x); tb.y1 = Math.max(tb.y1, q.y); });
      return tb;
    }
    var r = B.resolve(E.doc, it, rc);
    var bb = r.subs.length ? G.pathBounds(r.subs, r.tf) : { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    var sw = it.style && it.style.stroke && it.style.width ? it.style.width / 2 : 0;
    return { x0: bb.x0 - sw, y0: bb.y0 - sw, x1: bb.x1 + sw, y1: bb.y1 + sw };
  };
  E.selectionBounds = function (items) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    (items || E.selection).forEach(function (it) {
      var ib = E.itemBounds(it);
      if (!isFinite(ib.x0)) return;
      b.x0 = Math.min(b.x0, ib.x0); b.y0 = Math.min(b.y0, ib.y0); b.x1 = Math.max(b.x1, ib.x1); b.y1 = Math.max(b.y1, ib.y1);
    });
    return isFinite(b.x0) ? b : null;
  };

  // ------------------------------------------------------------------ operations on the selection
  /** Apply a document-space matrix to items (moves, scales, rotates, flips). */
  E.transformItems = function (items, m) {
    items.forEach(function (it) {
      E.touch(it);
      it.tf = G.mul(m, it.tf || G.I());
      if (G.isIdentity(it.tf)) delete it.tf;
    });
  };
  E.moveSelection = function (dx, dy, label) {
    if (!E.selection.length) return;
    E.begin(label || 'Move');
    E.transformItems(E.selection, G.translate(dx, dy));
    E.commit();
  };
  E.deleteSelection = function () {
    if (!E.selection.length) return;
    E.begin('Delete');
    E.removeItems(E.selection);
    E.commit();
  };
  function cloneItem(it) {
    var c = snap(it);
    if (it.type === 'mosaic') c.m = it.m; // shared, never changed in place
    if (it.type === 'smooth') c.sm = it.sm;
    c.id = B.nextId(E.doc);
    if (c.items) c.items = c.items.map(cloneItem);
    return c;
  }
  E.cloneItem = cloneItem;
  E.duplicate = function (offset) {
    if (!E.selection.length) return;
    E.begin('Duplicate');
    var copies = E.selection.map(function (it) {
      var p = E.parentOf(it), c = cloneItem(it);
      if (offset) c.tf = G.mul(G.translate(offset, offset), c.tf || G.I());
      E.touch(p.owner);
      p.list.splice(p.list.indexOf(it) + 1, 0, c);
      return c;
    });
    E.commit();
    E.select(copies);
  };
  /** Bring forward (+1) / backward (-1) / to front ('top') / to back ('bottom'). */
  E.arrange = function (how) {
    if (!E.selection.length) return;
    E.begin('Arrange');
    var sel = E.selection.slice();
    var order = how === 1 || how === 'top' ? sel.slice().reverse() : sel;
    order.forEach(function (it) {
      var p = E.parentOf(it);
      if (!p) return;
      E.touch(p.owner);
      var i = p.list.indexOf(it);
      p.list.splice(i, 1);
      var j = how === 'top' ? p.list.length : how === 'bottom' ? 0 : Math.max(0, Math.min(p.list.length, i + how));
      p.list.splice(j, 0, it);
    });
    E.commit();
  };
  E.group = function () {
    if (E.selection.length < 1) return;
    E.begin('Group');
    var first = E.parentOf(E.selection[0]);
    var ordered = E.selection.slice().sort(function (a, b) { var pa = E.parentOf(a), pb = E.parentOf(b); return (pa ? pa.index : 0) - (pb ? pb.index : 0); });
    var idx = first.list.indexOf(E.selection[0]);
    E.removeItems(ordered);
    var g = { id: B.nextId(E.doc), type: 'group', name: 'Group', visible: true, items: ordered };
    E.touch(first.owner);
    first.list.splice(Math.min(idx, first.list.length), 0, g);
    E.commit();
    E.select([g]);
  };
  E.ungroup = function () {
    var out = [];
    E.begin('Ungroup');
    E.selection.slice().forEach(function (g) {
      if (g.type !== 'group') { out.push(g); return; }
      var p = E.parentOf(g);
      E.touch(p.owner);
      var i = p.list.indexOf(g);
      p.list.splice(i, 1);
      (g.items || []).forEach(function (c, k) {
        if (g.tf) { E.touch(c); c.tf = G.mul(g.tf, c.tf || G.I()); }
        p.list.splice(i + k, 0, c);
        out.push(c);
      });
    });
    E.commit();
    E.select(out);
  };
  E.flip = function (axis) {
    var b = E.selectionBounds();
    if (!b) return;
    var cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    E.begin(axis === 'x' ? 'Flip horizontally' : 'Flip vertically');
    E.transformItems(E.selection, axis === 'x' ? G.scale(-1, 1, cx, cy) : G.scale(1, -1, cx, cy));
    E.commit();
  };
  E.rotate = function (deg) {
    var b = E.selectionBounds();
    if (!b) return;
    E.begin('Rotate');
    E.transformItems(E.selection, G.rotate(deg * Math.PI / 180, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2));
    E.commit();
  };
  /** Align to each other (or to the canvas with one item): left/center/right/top/middle/bottom. */
  E.align = function (how) {
    if (!E.selection.length) return;
    var ref = E.selection.length > 1 ? E.selectionBounds() : { x0: 0, y0: 0, x1: E.doc.canvas.width, y1: E.doc.canvas.height };
    E.begin('Align');
    E.selection.forEach(function (it) {
      var b = E.itemBounds(it), dx = 0, dy = 0;
      if (how === 'left') dx = ref.x0 - b.x0;
      if (how === 'center') dx = (ref.x0 + ref.x1) / 2 - (b.x0 + b.x1) / 2;
      if (how === 'right') dx = ref.x1 - b.x1;
      if (how === 'top') dy = ref.y0 - b.y0;
      if (how === 'middle') dy = (ref.y0 + ref.y1) / 2 - (b.y0 + b.y1) / 2;
      if (how === 'bottom') dy = ref.y1 - b.y1;
      if (dx || dy) E.transformItems([it], G.translate(dx, dy));
    });
    E.commit();
  };
  E.distribute = function (axis) {
    if (E.selection.length < 3) return;
    var items = E.selection.map(function (it) { return { it: it, b: E.itemBounds(it) }; });
    var key = axis === 'x' ? function (o) { return (o.b.x0 + o.b.x1) / 2; } : function (o) { return (o.b.y0 + o.b.y1) / 2; };
    items.sort(function (a, b) { return key(a) - key(b); });
    var first = key(items[0]), last = key(items[items.length - 1]), step = (last - first) / (items.length - 1);
    E.begin('Distribute');
    items.forEach(function (o, i) {
      var d = first + step * i - key(o);
      if (d) E.transformItems([o.it], axis === 'x' ? G.translate(d, 0) : G.translate(0, d));
    });
    E.commit();
  };
  /** Turn shapes into editable paths. */
  E.toPath = function (items) {
    var out = [];
    E.begin('To path');
    (items || E.selection).forEach(function (it) {
      if (it.type === 'path' || it.type === 'group' || it.type === 'text' || it.type === 'mosaic' || it.type === 'smooth') { out.push(it); return; }
      var p = E.parentOf(it), np = B.toPath(it);
      E.touch(p.owner);
      p.list[p.list.indexOf(it)] = np;
      out.push(np);
    });
    E.commit();
    if (!items) E.select(out);
    return out;
  };
  /** Break a converted picture into separate shapes (one path per colour). */
  E.explode = function () {
    var out = [];
    E.begin('Break apart');
    E.selection.slice().forEach(function (it) {
      if (it.type !== 'mosaic') { out.push(it); return; }
      var p = E.parentOf(it), parts = B.explodeMosaic(E.doc, it);
      E.touch(p.owner);
      p.list.splice.apply(p.list, [p.list.indexOf(it), 1].concat(parts));
      out = out.concat(parts);
    });
    E.commit();
    E.select(out);
  };
  /** Set style properties on the selection (and remember them for new shapes). */
  E.applyStyle = function (patch, label) {
    Object.assign(E.style, patch);
    var targets = [];
    (function collect(list) { list.forEach(function (it) { if (it.type === 'group') collect(it.items || []); else if (it.type !== 'mosaic' && it.type !== 'smooth') targets.push(it); }); })(E.selection);
    if (!targets.length) { E.emit('style'); return; }
    E.begin(label || 'Style');
    targets.forEach(function (it) {
      E.touch(it);
      it.style = Object.assign({}, it.style || B.defaultStyle(), patch);
    });
    E.commit();
    E.emit('style');
  };
  E.setItem = function (it, patch, label) {
    E.begin(label || 'Edit');
    E.touch(it);
    for (var k in patch) { if (patch[k] === undefined) delete it[k]; else it[k] = patch[k]; }
    E.dirtyItem(it);
    E.commit();
  };

  // ------------------------------------------------------------------ clipboard
  var clip = null;
  E.copy = function () {
    if (!E.selection.length) return false;
    clip = E.selection.map(function (it) { var c = snap(it); if (it.type === 'mosaic') c.m = it.m; if (it.type === 'smooth') c.sm = it.sm; return c; });
    try {
      var tmp = B.newDoc({ widthPx: E.doc.canvas.width, heightPx: E.doc.canvas.height, background: null });
      tmp.layers[0].items = clip.map(function (c) { return Object.assign({}, c); });
      if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(B.toSVG(tmp)).catch(function () { /* not allowed */ });
    } catch (e) { /* ignore */ }
    return true;
  };
  E.cut = function () { if (E.copy()) E.deleteSelection(); };
  E.paste = function (fromText) {
    var items = null;
    if (fromText && /<svg[\s>]/i.test(fromText)) {
      try { var r = B.fromSVG(fromText); items = []; r.doc.layers.forEach(function (l) { (l.items || []).forEach(function (it) { items.push(it); }); }); } catch (e) { items = null; }
    }
    if (!items && clip) items = clip.map(function (c) { var x = snap(c); if (c.type === 'mosaic') x.m = c.m; if (c.type === 'smooth') x.sm = c.sm; return x; });
    if (!items || !items.length) return false;
    E.begin('Paste');
    var layer = E.drawLayer();
    var added = items.map(function (it) {
      (function renum(x) { x.id = B.nextId(E.doc); (x.items || []).forEach(renum); })(it);
      if (!fromText) it.tf = G.mul(G.translate(10, 10), it.tf || G.I());
      return E.addItem(it, layer);
    });
    E.commit();
    E.select(added);
    return true;
  };

  // ------------------------------------------------------------------ shape keys
  E.channelValues = function () {
    var v = {};
    (E.doc.channels || []).forEach(function (c) { v[c.name] = c.value || 0; });
    for (var k in E.preview) v[k] = E.preview[k];
    if (E.keyEdit) { for (var k2 in v) v[k2] = 0; v[E.keyEdit] = 1; }
    return v;
  };
  E.addChannel = function (name) {
    var base = name || 'Key', n = 1, names = (E.doc.channels || []).map(function (c) { return c.name; });
    var nm = base;
    while (names.indexOf(nm) >= 0) nm = base + ' ' + (++n);
    E.begin('Add shape key');
    E.touch(E.doc);
    E.doc.channels = (E.doc.channels || []).slice();
    E.doc.channels.push({ name: nm, value: 0, min: 0, max: 1 });
    E.commit();
    E.emit('keys');
    return nm;
  };
  /** Rename or remove (newName null) a channel everywhere it is used. */
  E.renameChannel = function (name, newName) {
    E.begin(newName ? 'Rename shape key' : 'Delete shape key');
    E.touch(E.doc);
    E.doc.channels = (E.doc.channels || []).filter(function (c) { return newName || c.name !== name; }).map(function (c) { return c.name === name ? Object.assign({}, c, { name: newName }) : c; });
    (function walk(list) {
      (list || []).forEach(function (l) {
        if (l.children) walk(l.children);
        (function items(arr) {
          (arr || []).forEach(function (it) {
            if (it.items) items(it.items);
            if (!it.keys || !it.keys.some(function (k) { return k.ch === name; })) return;
            E.touch(it);
            it.keys = it.keys.filter(function (k) { return newName || k.ch !== name; }).map(function (k) { return k.ch === name ? Object.assign({}, k, { ch: newName }) : k; });
            if (!it.keys.length) delete it.keys;
          });
        })(l.items);
      });
    })(E.doc.layers);
    if (E.keyEdit === name) E.keyEdit = newName || null;
    E.commit();
    E.emit('keys');
  };
  /** The nodes of a path as they look with shape key `ch` fully on (flat list of copies). */
  E.keyNodes = function (it, ch) {
    var flat = [];
    (it.subs || []).forEach(function (s) { s.nodes.forEach(function (n) { flat.push(G.cloneNode(n)); }); });
    var key = (it.keys || []).filter(function (k) { return k.ch === ch; })[0];
    if (key) (key.nodes || []).forEach(function (d) {
      var n = flat[d[0]];
      if (!n) return;
      n.x += d[1]; n.y += d[2]; n.ix += d[1] + (d[3] || 0); n.iy += d[2] + (d[4] || 0); n.ox += d[1] + (d[5] || 0); n.oy += d[2] + (d[6] || 0);
    });
    return flat;
  };
  /** Store edited key nodes as differences from the path's own nodes. */
  E.setKeyNodes = function (it, ch, flat) {
    var base = [], rows = [];
    (it.subs || []).forEach(function (s) { s.nodes.forEach(function (n) { base.push(n); }); });
    base.forEach(function (n, i) {
      var k = flat[i];
      if (!k) return;
      var dx = k.x - n.x, dy = k.y - n.y;
      var r = [i, dx, dy, (k.ix - n.ix) - dx, (k.iy - n.iy) - dy, (k.ox - n.ox) - dx, (k.oy - n.oy) - dy];
      if (r.slice(1).some(function (v) { return Math.abs(v) > 1e-9; })) rows.push(r);
    });
    E.touch(it);
    var keys = (it.keys || []).filter(function (k) { return k.ch !== ch; });
    var old = (it.keys || []).filter(function (k) { return k.ch === ch; })[0];
    if (rows.length || (old && old.style)) keys.push(Object.assign({}, old || {}, { ch: ch, nodes: rows }));
    if (keys.length) it.keys = keys; else delete it.keys;
  };

  // ------------------------------------------------------------------ bones
  E.allBones = function () {
    var out = [];
    E.layersOfType('skeleton').forEach(function (l) { (l.bones || []).forEach(function (b) { out.push({ bone: b, layer: l }); }); });
    return out;
  };
  /** Bind items to one bone (they move with it). */
  E.bindToBone = function (items, layer, bone) {
    E.begin('Bind to bone');
    items.forEach(function (it) { E.touch(it); it.bind = { layer: layer.id, bone: bone.id }; });
    E.commit();
  };
  /**
   * Bind paths smoothly: every node follows its two nearest bones, weighted by distance (in
   * the rest pose), so joints bend instead of breaking.
   */
  E.bindAuto = function (items, layer) {
    var bones = layer.bones || [];
    if (!bones.length) return;
    var paths = E.toPath(items.filter(function (it) { return it.type !== 'group' && it.type !== 'text' && it.type !== 'mosaic' && it.type !== 'smooth'; }));
    E.begin('Bind to skeleton');
    paths.forEach(function (it) {
      E.touch(it);
      var weights = [];
      (it.subs || []).forEach(function (s) {
        s.nodes.forEach(function (n) {
          var p = G.apply(it.tf || G.I(), n.x, n.y);
          var ds = bones.map(function (b) {
            var ex = b.x + Math.cos(b.angle || 0) * (b.length || 0), ey = b.y + Math.sin(b.angle || 0) * (b.length || 0);
            return { id: b.id, d: G.nearestOnSegment(p.x, p.y, b.x, b.y, ex, ey).d };
          }).sort(function (a, b) { return a.d - b.d; }).slice(0, 2);
          var w0 = 1 / Math.max(1, ds[0].d * ds[0].d), w1 = ds[1] ? 1 / Math.max(1, ds[1].d * ds[1].d) : 0, sum = w0 + w1;
          weights.push(ds[1] ? [ds[0].id, w0 / sum, ds[1].id, w1 / sum] : [ds[0].id, 1]);
        });
      });
      it.bind = { layer: layer.id, weights: weights };
    });
    E.commit();
  };
  E.unbind = function (items) {
    E.begin('Unbind');
    items.forEach(function (it) { if (it.bind) { E.touch(it); delete it.bind; } });
    E.commit();
  };
  E.resetPose = function () {
    E.begin('Reset pose');
    E.allBones().forEach(function (o) { if (o.bone.pose) { E.touch(o.bone); delete o.bone.pose; } });
    E.commit();
  };

  root.BGEditor = E;
})(typeof self !== 'undefined' ? self : this);
