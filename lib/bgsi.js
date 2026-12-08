/*!
 * bgsi — BloodGraphics Scalable Image documents: model, file format, renderer, SVG.
 * Shared by BloodGraphics, BloodMedia and BleedingGallery. Licensed GPL-2.0-only.
 *
 * Document (all lengths in px at 96 px per inch, so physical units convert exactly):
 * {
 *   meta: { title, author, created, modified },
 *   canvas: { width, height, unit, dpi, background },
 *   view: { zoom, cx, cy }, ticks: { major, minor }, grid: { size, show, snap },
 *   guides: [{ axis: 'x'|'y', pos }],
 *   channels: [{ name, value, min, max }]          shape key sliders shared by objects
 *   layers: [layer]                                 bottom to top
 * }
 * layer = { id, name, type: 'vector'|'skeleton'|'symmetry'|'guides', visible, locked,
 *           opacity, blend, items | bones | axes | rulers, collapsed,
 *           sym: axis id (vector layers: show every item with its symmetric images, see
 *           lib/symmetry.js; exports bake them) }
 * item  = { id, type: 'path'|'rect'|'ellipse'|'polygon'|'star'|'line'|'text'|'group'|'mosaic',
 *           name, visible, locked, tf: [a,b,c,d,e,f], style, ...geometry,
 *           keys: [{ ch, nodes: [[i, dx, dy, dix, diy, dox, doy]], style }],
 *           bind: { layer, bone } | { layer, weights: [[bone, w, bone, w] per node] },
 *           seam: true (converted picture: drawn pixel-exact at 1:1, without hairline gaps
 *           between shapes at other zooms) }
 * mosaic = a converted picture: many coloured shapes stored together in typed arrays, so
 *           screenshots and photos with millions of colours stay small and fast:
 *           { type: 'mosaic', seam: true, w, h (source pixels), m: { colors: Uint32Array RGBA per
 *             shape, shapeLoops: Uint32Array (first loop of each shape + end), loopPts:
 *             Uint32Array (first point of each loop + end), pts: Float32Array [x, y, ...] } }
 *           Every pixel centre of the source lies in a shape of exactly its colour.
 * style = { fill, stroke, width, cap, join, miter, dash, opacity, blend, rule }
 * paint = '#rrggbbaa' | { type: 'linear'|'radial', units: 'box'|'user', x1,y1,x2,y2 | cx,cy,r,fx,fy,
 *           stops: [[offset, color]] }
 */
(function (root) {
  'use strict';
  var G = root.BGeom || (typeof require === 'function' ? require('./geom.js') : null);
  var BF = root.BFDoc || (typeof require === 'function' ? require('./bfdoc.js') : null);
  var B = {};
  var K = 0.5522847498; // circle as cubic Béziers

  // ------------------------------------------------------------------ units
  B.UNITS = {
    px: { name: 'Pixels', px: 1 },
    pt: { name: 'Points', px: 96 / 72 },
    pc: { name: 'Picas', px: 16 },
    mm: { name: 'Millimetres', px: 96 / 25.4 },
    cm: { name: 'Centimetres', px: 96 / 2.54 },
    m: { name: 'Metres', px: 9600 / 2.54 },
    in: { name: 'Inches', px: 96 },
    ft: { name: 'Feet', px: 1152 },
    yd: { name: 'Yards', px: 3456 }
  };
  B.toPx = function (v, unit) { return v * (B.UNITS[unit] || B.UNITS.px).px; };
  B.fromPx = function (v, unit) { return v / (B.UNITS[unit] || B.UNITS.px).px; };

  var seq = 0;
  /** Unique text id for layers, bones, joints (few per document). */
  B.uid = function (prefix) { return (prefix || 'o') + Date.now().toString(36) + (seq++).toString(36) + Math.floor(Math.random() * 1296).toString(36); };
  /** Next item id of a document: small whole numbers, stored compactly. */
  B.nextId = function (doc) {
    if (!doc.nextId) {
      var max = 0;
      B.forEachItem(doc, function (it) { if (typeof it.id === 'number' && it.id > max) max = it.id; });
      doc.nextId = max + 1;
    }
    return doc.nextId++;
  };

  B.newDoc = function (o) {
    o = o || {};
    var unit = o.unit || 'px';
    var w = o.widthPx || B.toPx(o.width || 1920, unit), h = o.heightPx || B.toPx(o.height || 1080, unit);
    var now = Math.floor(Date.now() / 1000);
    return {
      meta: { title: o.title || 'Untitled', author: '', created: now, modified: now },
      canvas: { width: w, height: h, unit: unit, dpi: o.dpi || 96, background: o.background === undefined ? '#ffffffff' : o.background },
      view: { zoom: 0, cx: w / 2, cy: h / 2 },
      ticks: { major: o.major || 0, minor: o.minor || 0 },
      grid: { size: 0, show: false, snap: false },
      guides: [],
      channels: [],
      nextId: 1,
      layers: [B.newLayer('vector', 'Layer 1')]
    };
  };

  B.newLayer = function (type, name) {
    var l = { id: B.uid('l'), name: name || 'Layer', type: type || 'vector', visible: true, locked: false, opacity: 1, blend: 'normal' };
    if (l.type === 'vector') l.items = [];
    else if (l.type === 'skeleton') l.bones = [];
    else if (l.type === 'symmetry') l.axes = [];
    else if (l.type === 'guides') l.rulers = [];
    return l;
  };

  B.defaultStyle = function () {
    return { fill: '#d9d9d9ff', stroke: '#1e1e1eff', width: 2, cap: 'round', join: 'round', miter: 4, dash: null, opacity: 1, blend: 'normal', rule: 'nonzero' };
  };

  // ------------------------------------------------------------------ colours
  /** '#rgb', '#rrggbb', '#rrggbbaa', 'rgb()', names... -> '#rrggbbaa' (null for none). */
  B.color = function (c) {
    if (c === null || c === undefined || c === 'none' || c === 'transparent') return null;
    c = String(c).trim();
    var m;
    if ((m = /^#([0-9a-f]{3,4})$/i.exec(c))) { var s = m[1]; return '#' + s[0] + s[0] + s[1] + s[1] + s[2] + s[2] + (s[3] ? s[3] + s[3] : 'ff'); }
    if ((m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c))) return ('#' + m[1] + (m[2] || 'ff')).toLowerCase();
    if ((m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c))) {
      var v = function (x, max) { return x.slice(-1) === '%' ? parseFloat(x) / 100 * max : parseFloat(x); };
      var hx = function (n) { return ('0' + Math.round(Math.max(0, Math.min(255, n))).toString(16)).slice(-2); };
      return '#' + hx(v(m[1], 255)) + hx(v(m[2], 255)) + hx(v(m[3], 255)) + hx(m[4] === undefined ? 255 : v(m[4], 1) * 255);
    }
    if (typeof document !== 'undefined') {
      var ctx = B._cctx || (B._cctx = document.createElement('canvas').getContext('2d'));
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;
      var r = ctx.fillStyle;
      if (r[0] === '#') return r.toLowerCase() + 'ff';
      return B.color(r);
    }
    return '#000000ff';
  };
  B.rgba = function (hex) {
    var h = B.color(hex) || '#00000000';
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), parseInt(h.slice(7, 9), 16) / 255];
  };
  B.css = function (hex) {
    var c = B.rgba(hex);
    return c[3] >= 1 ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + +c[3].toFixed(3) + ')';
  };
  B.mixColor = function (a, b, t) {
    var x = B.rgba(a), y = B.rgba(b), hx = function (n) { return ('0' + Math.round(n).toString(16)).slice(-2); };
    return '#' + hx(x[0] + (y[0] - x[0]) * t) + hx(x[1] + (y[1] - x[1]) * t) + hx(x[2] + (y[2] - x[2]) * t) + hx((x[3] + (y[3] - x[3]) * t) * 255);
  };

  // ------------------------------------------------------------------ geometry of items
  function ellipseNodes(cx, cy, rx, ry) {
    var kx = rx * K, ky = ry * K;
    var n = [
      { x: cx + rx, y: cy, ix: cx + rx, iy: cy - ky, ox: cx + rx, oy: cy + ky, t: 2 },
      { x: cx, y: cy + ry, ix: cx + kx, iy: cy + ry, ox: cx - kx, oy: cy + ry, t: 2 },
      { x: cx - rx, y: cy, ix: cx - rx, iy: cy + ky, ox: cx - rx, oy: cy - ky, t: 2 },
      { x: cx, y: cy - ry, ix: cx - kx, iy: cy - ry, ox: cx + kx, oy: cy - ry, t: 2 }
    ];
    return [{ closed: true, nodes: n }];
  }
  function rectNodes(x, y, w, h, r) {
    r = Math.max(0, Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2));
    if (!r) return [{ closed: true, nodes: [G.node(x, y), G.node(x + w, y), G.node(x + w, y + h), G.node(x, y + h)] }];
    var k = r * (1 - K), nodes = [];
    var add = function (px, py, ix, iy, ox, oy) { nodes.push({ x: px, y: py, ix: ix, iy: iy, ox: ox, oy: oy, t: 1 }); };
    add(x + r, y, x + k, y, x + r, y); add(x + w - r, y, x + w - r, y, x + w - k, y);
    add(x + w, y + r, x + w, y + k, x + w, y + r); add(x + w, y + h - r, x + w, y + h - r, x + w, y + h - k);
    add(x + w - r, y + h, x + w - k, y + h, x + w - r, y + h); add(x + r, y + h, x + r, y + h, x + k, y + h);
    add(x, y + h - r, x, y + h - k, x, y + h - r); add(x, y + r, x, y + r, x, y + k);
    return [{ closed: true, nodes: nodes }];
  }
  function polyNodes(cx, cy, r, sides, inner, rot) {
    var n = [], count = Math.max(3, Math.round(sides || 5)), step = Math.PI * 2 / count;
    for (var i = 0; i < count; i++) {
      var a = (rot || 0) - Math.PI / 2 + i * step;
      n.push(G.node(cx + r * Math.cos(a), cy + r * Math.sin(a)));
      if (inner) { var b = a + step / 2; n.push(G.node(cx + r * inner * Math.cos(b), cy + r * inner * Math.sin(b))); }
    }
    return [{ closed: true, nodes: n }];
  }

  /** The item's own geometry as sub-paths (before shape keys and bones). */
  B.baseGeometry = function (it) {
    switch (it.type) {
      case 'path': return it.subs || [];
      case 'rect': return rectNodes(it.x, it.y, it.w, it.h, it.r);
      case 'ellipse': return ellipseNodes(it.cx, it.cy, it.rx, it.ry);
      case 'polygon': return polyNodes(it.cx, it.cy, it.r, it.sides, 0, it.rot);
      case 'star': return polyNodes(it.cx, it.cy, it.r, it.points || it.sides, it.inner || 0.5, it.rot);
      case 'line': return [{ closed: false, nodes: [G.node(it.x1, it.y1), G.node(it.x2, it.y2)] }];
      default: return [];
    }
  };

  /** Convert a shape to an editable path item (same id). */
  B.toPath = function (it) {
    if (it.type === 'path' || it.type === 'text' || it.type === 'group') return it;
    var p = Object.assign({}, it, { type: 'path', subs: G.clonePath(B.baseGeometry(it)) });
    ['x', 'y', 'w', 'h', 'r', 'cx', 'cy', 'rx', 'ry', 'sides', 'points', 'inner', 'rot', 'x1', 'y1', 'x2', 'y2'].forEach(function (k) { delete p[k]; });
    return p;
  };

  // ------------------------------------------------------------------ skeletons
  function boneRest(b) { return G.mul(G.translate(b.x, b.y), G.rotate(b.angle || 0)); }
  function bonePoseLocal(b) {
    var p = b.pose || {};
    return G.mul(G.mul(G.translate(p.tx || 0, p.ty || 0), G.rotate(p.rot || 0)), G.scale(p.sx === undefined ? 1 : p.sx, p.sy === undefined ? 1 : p.sy));
  }
  /**
   * World matrices of a skeleton layer's bones: { id: { rest, posed, skin } } where skin maps
   * rest positions to posed positions. `poses` optionally overrides bone poses by id.
   */
  B.boneMatrices = function (layer, poses) {
    var out = {}, byId = {};
    (layer.bones || []).forEach(function (b) { byId[b.id] = b; });
    function calc(b, depth) {
      if (out[b.id]) return out[b.id];
      var rest = boneRest(b);
      var pose = poses && poses[b.id] ? bonePoseLocal({ pose: poses[b.id] }) : bonePoseLocal(b);
      var posed;
      var parent = b.parent && byId[b.parent] && depth < 64 ? calc(byId[b.parent], depth + 1) : null;
      if (parent) {
        var local = G.mul(G.inv(parent.rest), rest);
        posed = G.mul(parent.posed, G.mul(local, pose));
      } else {
        posed = G.mul(rest, pose);
      }
      out[b.id] = { rest: rest, posed: posed, skin: G.mul(posed, G.inv(rest)) };
      return out[b.id];
    }
    (layer.bones || []).forEach(function (b) { calc(b, 0); });
    return out;
  };
  B.findLayer = function (doc, id) {
    var found = null;
    (function walk(list) { (list || []).forEach(function (l) { if (l.id === id) found = l; if (l.children) walk(l.children); }); })(doc.layers);
    return found;
  };

  // ------------------------------------------------------------------ shape keys + bones
  function channelValues(doc, override) {
    var v = {};
    (doc.channels || []).forEach(function (c) { v[c.name] = c.value || 0; });
    if (override) for (var k in override) v[k] = override[k];
    return v;
  }

  /**
   * Final geometry of an item in document space plus the transform to draw it with:
   * { subs, tf, style } after shape keys (channel values) and skeleton posing.
   */
  B.resolve = function (doc, it, ctx) {
    ctx = ctx || {};
    if (it.type === 'mosaic') return { subs: [], tf: it.tf || G.I(), style: it.style || {} };
    var subs = B.baseGeometry(it);
    var style = it.style;
    var vals = ctx.values || channelValues(doc, ctx.channels);
    if (it.keys && it.keys.length && (it.type !== 'text')) {
      var active = it.keys.filter(function (k) { return vals[k.ch]; });
      if (active.length) {
        if (it.type !== 'path') subs = G.clonePath(subs); else subs = G.clonePath(subs);
        var flat = [];
        subs.forEach(function (s) { s.nodes.forEach(function (n) { flat.push(n); }); });
        active.forEach(function (k) {
          var w = vals[k.ch];
          (k.nodes || []).forEach(function (d) {
            var n = flat[d[0]];
            if (!n) return;
            n.x += d[1] * w; n.y += d[2] * w;
            n.ix += (d[1] + (d[3] || 0)) * w; n.iy += (d[2] + (d[4] || 0)) * w;
            n.ox += (d[1] + (d[5] || 0)) * w; n.oy += (d[2] + (d[6] || 0)) * w;
          });
          if (k.style) {
            style = Object.assign({}, style);
            if (k.style.opacity !== undefined) style.opacity = (style.opacity === undefined ? 1 : style.opacity) + (k.style.opacity - (it.style.opacity === undefined ? 1 : it.style.opacity)) * w;
            if (typeof k.style.fill === 'string' && typeof it.style.fill === 'string') style.fill = B.mixColor(it.style.fill, k.style.fill, Math.max(0, Math.min(1, w)));
            if (typeof k.style.stroke === 'string' && typeof it.style.stroke === 'string') style.stroke = B.mixColor(it.style.stroke, k.style.stroke, Math.max(0, Math.min(1, w)));
          }
        });
      }
    }
    var tf = it.tf || G.I();
    if (it.bind && ctx.pose !== false) {
      var mats = ctx.boneCache && ctx.boneCache[it.bind.layer];
      if (!mats) {
        var layer = B.findLayer(doc, it.bind.layer);
        mats = layer ? B.boneMatrices(layer, ctx.poses) : null;
        if (ctx.boneCache && mats) ctx.boneCache[it.bind.layer] = mats;
      }
      if (mats) {
        if (it.bind.bone && mats[it.bind.bone]) {
          tf = G.mul(mats[it.bind.bone].skin, tf);
        } else if (it.bind.weights) {
          // Each node follows a weighted mix of bones (in document space).
          var docSubs = G.transformPath(subs, tf), idx = 0, W = it.bind.weights;
          docSubs.forEach(function (s) {
            s.nodes.forEach(function (n) {
              var w = W[idx++];
              if (!w || !w.length) return;
              var pts = [[n.x, n.y], [n.ix, n.iy], [n.ox, n.oy]].map(function (p) {
                var x = 0, y = 0, tot = 0;
                for (var j = 0; j + 1 < w.length; j += 2) {
                  var m = mats[w[j]];
                  if (!m) continue;
                  var q = G.apply(m.skin, p[0], p[1]);
                  x += q.x * w[j + 1]; y += q.y * w[j + 1]; tot += w[j + 1];
                }
                return tot ? [x / tot + p[0] * 0, y / tot] : p;
              });
              n.x = pts[0][0]; n.y = pts[0][1]; n.ix = pts[1][0]; n.iy = pts[1][1]; n.ox = pts[2][0]; n.oy = pts[2][1];
            });
          });
          subs = docSubs;
          tf = G.I();
        }
      }
    }
    return { subs: subs, tf: tf, style: style };
  };

  // ------------------------------------------------------------------ rendering
  function makePaint(ctx, paint, subs, box) {
    if (!paint) return null;
    if (typeof paint === 'string') return B.css(paint);
    var bb = paint.units === 'user' ? null : box || G.pathBounds(subs);
    var mx = function (v) { return bb ? bb.x0 + v * (bb.x1 - bb.x0) : v; };
    var my = function (v) { return bb ? bb.y0 + v * (bb.y1 - bb.y0) : v; };
    var g;
    if (paint.type === 'radial') {
      var r = bb ? paint.r * Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) : paint.r;
      g = ctx.createRadialGradient(mx(paint.fx === undefined ? paint.cx : paint.fx), my(paint.fy === undefined ? paint.cy : paint.fy), 0, mx(paint.cx), my(paint.cy), Math.max(0.001, r));
    } else {
      g = ctx.createLinearGradient(mx(paint.x1), my(paint.y1), mx(paint.x2), my(paint.y2));
    }
    (paint.stops || []).forEach(function (s) { try { g.addColorStop(Math.max(0, Math.min(1, s[0])), B.css(s[1])); } catch (e) { /* bad stop */ } });
    return g;
  }

  var BLENDS = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light', 'soft-light': 'soft-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity' };
  B.BLENDS = Object.keys(BLENDS);

  /** Path2D for sub-paths (cached on the array). */
  B.path2d = function (subs) {
    if (subs.__p2d) return subs.__p2d;
    var p = new Path2D();
    G.tracePath(p, subs);
    try { Object.defineProperty(subs, '__p2d', { value: p, configurable: true, writable: true }); } catch (e) { /* frozen */ }
    return p;
  };

  // ------------------------------------------------------------------ mosaics (converted pictures)
  function packedCss(c) {
    var a = (c & 255) / 255;
    return a >= 1 ? 'rgb(' + (c >>> 24) + ',' + ((c >>> 16) & 255) + ',' + ((c >>> 8) & 255) + ')' : 'rgba(' + (c >>> 24) + ',' + ((c >>> 16) & 255) + ',' + ((c >>> 8) & 255) + ',' + +a.toFixed(3) + ')';
  }
  function packedHex(c) {
    var h = function (n) { return (n < 16 ? '0' : '') + n.toString(16); };
    return '#' + h(c >>> 24) + h((c >>> 16) & 255) + h((c >>> 8) & 255) + h(c & 255);
  }
  B.packedHex = packedHex;
  /** Per-shape bounding boxes [x0, y0, x1, y1, ...] (cached). */
  function mosaicBoxes(m) {
    if (m.__bb) return m.__bb;
    var n = m.colors.length, bb = new Float32Array(n * 4), p = m.pts;
    for (var s = 0; s < n; s++) {
      var a = m.loopPts[m.shapeLoops[s]] * 2, b = m.loopPts[m.shapeLoops[s + 1]] * 2, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (var i = a; i < b; i += 2) { var x = p[i], y = p[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      bb[s * 4] = x0; bb[s * 4 + 1] = y0; bb[s * 4 + 2] = x1; bb[s * 4 + 3] = y1;
    }
    try { Object.defineProperty(m, '__bb', { value: bb, configurable: true, writable: true }); } catch (e) { /* frozen */ }
    return bb;
  }
  /** Bounds of a mosaic in its own space. */
  B.mosaicBounds = function (m) {
    var bb = mosaicBoxes(m), b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (var i = 0; i < bb.length; i += 4) { if (bb[i] < b.x0) b.x0 = bb[i]; if (bb[i + 1] < b.y0) b.y0 = bb[i + 1]; if (bb[i + 2] > b.x1) b.x1 = bb[i + 2]; if (bb[i + 3] > b.y1) b.y1 = bb[i + 3]; }
    return b;
  };
  /** The loops of shape s as point arrays (views into m.pts). */
  B.mosaicLoops = function (m, s) {
    var out = [];
    for (var l = m.shapeLoops[s]; l < m.shapeLoops[s + 1]; l++) out.push(m.pts.subarray(m.loopPts[l] * 2, m.loopPts[l + 1] * 2));
    return out;
  };
  function traceShape(ctx, m, s) {
    var p = m.pts;
    for (var l = m.shapeLoops[s]; l < m.shapeLoops[s + 1]; l++) {
      var a = m.loopPts[l] * 2, b = m.loopPts[l + 1] * 2;
      ctx.moveTo(p[a], p[a + 1]);
      for (var i = a + 2; i < b; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.closePath();
    }
  }
  /** Visible part of the target in the current drawing space (for skipping hidden shapes). */
  function visibleBox(ctx) {
    if (!ctx.getTransform || !ctx.canvas) return null;
    var m = ctx.getTransform(), det = m.a * m.d - m.b * m.c;
    if (!det) return null;
    var W = ctx.canvas.width, H = ctx.canvas.height, b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    [[0, 0], [W, 0], [0, H], [W, H]].forEach(function (c) {
      var x = c[0] - m.e, y = c[1] - m.f, ix = (m.d * x - m.c * y) / det, iy = (-m.b * x + m.a * y) / det;
      if (ix < b.x0) b.x0 = ix; if (ix > b.x1) b.x1 = ix; if (iy < b.y0) b.y0 = iy; if (iy > b.y1) b.y1 = iy;
    });
    return b;
  }
  /** Draw a mosaic as smooth vectors (any zoom). */
  function drawMosaic(ctx, it, rc) {
    var m = it.m;
    if (!m || !m.colors.length) return;
    ctx.save();
    if (it.tf) ctx.transform(it.tf[0], it.tf[1], it.tf[2], it.tf[3], it.tf[4], it.tf[5]);
    var st = it.style || {};
    if (st.opacity !== undefined && st.opacity < 1) ctx.globalAlpha *= Math.max(0, st.opacity);
    if (st.blend && st.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[st.blend] || 'source-over';
    var n = m.colors.length, bb = mosaicBoxes(m), vb = visibleBox(ctx), pad = 2;
    var cache = n <= 20000 && typeof Path2D !== 'undefined' ? (m.__p2d || (m.__p2d = new Array(n))) : null;
    var shown = function (s) { return !vb || !(bb[s * 4 + 2] < vb.x0 - pad || bb[s * 4] > vb.x1 + pad || bb[s * 4 + 3] < vb.y0 - pad || bb[s * 4 + 1] > vb.y1 + pad); };
    var path = function (s) {
      if (cache) { var p = cache[s]; if (!p) { p = new Path2D(); traceShape(p, m, s); cache[s] = p; } return p; }
      ctx.beginPath(); traceShape(ctx, m, s); return null;
    };
    var s, p;
    if (rc && rc.scale && rc.seams !== false) {
      // outlines underneath hide the hairline gaps anti-aliasing leaves between shapes
      ctx.lineWidth = 1.2 / (rc.scale * (it.tf ? G.scaleOf(it.tf) : 1));
      ctx.lineJoin = 'round';
      for (s = 0; s < n; s++) {
        if ((m.colors[s] & 255) !== 255 || !shown(s)) continue;
        ctx.strokeStyle = packedCss(m.colors[s]);
        p = path(s);
        if (p) ctx.stroke(p); else ctx.stroke();
      }
    }
    for (s = 0; s < n; s++) {
      if (!(m.colors[s] & 255) || !shown(s)) continue;
      ctx.fillStyle = packedCss(m.colors[s]);
      p = path(s);
      if (p) ctx.fill(p, 'nonzero'); else ctx.fill('nonzero');
    }
    ctx.restore();
  }

  /** A mosaic item from a converter result (pixel size `scale` document px). */
  B.mosaicFrom = function (doc, res, scale, name) {
    var pts = res.pts;
    if (scale && scale !== 1) { pts = new Float32Array(res.pts.length); for (var i = 0; i < pts.length; i++) pts[i] = res.pts[i] * scale; }
    return { id: B.nextId(doc), type: 'mosaic', name: name || 'Converted picture', visible: true, seam: true, w: res.width, h: res.height,
      m: { colors: res.colors, shapeLoops: res.shapeLoops, loopPts: res.loopPts, pts: pts } };
  };
  /** Separate path items for each shape of a mosaic (to edit them one by one). */
  B.explodeMosaic = function (doc, it) {
    var m = it.m, out = [];
    for (var s = 0; s < m.colors.length; s++) {
      var subs = B.mosaicLoops(m, s).map(function (l) {
        var nodes = [];
        for (var i = 0; i < l.length; i += 2) nodes.push(G.node(l[i], l[i + 1]));
        return { closed: true, nodes: nodes };
      });
      var o = { id: B.nextId(doc), type: 'path', visible: it.visible !== false, seam: true, subs: subs,
        style: { fill: packedHex(m.colors[s]), stroke: null, width: 0, opacity: 1, blend: 'normal', rule: 'nonzero' } };
      if (it.tf) o.tf = it.tf.slice();
      out.push(o);
    }
    return out;
  };

  B.drawItem = function (ctx, doc, it, rc) {
    if (it.visible === false) return;
    if (it.type === 'mosaic') { drawMosaic(ctx, it, rc); return; }
    if (it.type === 'group') {
      ctx.save();
      if (it.tf) ctx.transform(it.tf[0], it.tf[1], it.tf[2], it.tf[3], it.tf[4], it.tf[5]);
      if (it.style && it.style.opacity !== undefined) ctx.globalAlpha *= it.style.opacity;
      (it.items || []).forEach(function (c) { B.drawItem(ctx, doc, c, rc); });
      ctx.restore();
      return;
    }
    var r = B.resolve(doc, it, rc), st = r.style || {};
    ctx.save();
    var tf = r.tf;
    ctx.transform(tf[0], tf[1], tf[2], tf[3], tf[4], tf[5]);
    if (st.opacity !== undefined && st.opacity < 1) ctx.globalAlpha *= Math.max(0, st.opacity);
    if (st.blend && st.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[st.blend] || 'source-over';
    if (it.type === 'text') {
      var size = it.size || 32;
      ctx.font = (it.italic ? 'italic ' : '') + (it.weight || 400) + ' ' + size + 'px ' + (it.font || 'sans-serif');
      ctx.textAlign = it.align || 'left';
      ctx.textBaseline = 'alphabetic';
      var lines = String(it.text || '').split('\n'), lh = (it.lineHeight || 1.25) * size;
      lines.forEach(function (line, i) {
        if (st.fill) { ctx.fillStyle = typeof st.fill === 'string' ? B.css(st.fill) : '#000'; ctx.fillText(line, it.x || 0, (it.y || 0) + i * lh); }
        if (st.stroke && st.width) { ctx.strokeStyle = typeof st.stroke === 'string' ? B.css(st.stroke) : '#000'; ctx.lineWidth = st.width; ctx.strokeText(line, it.x || 0, (it.y || 0) + i * lh); }
      });
      ctx.restore();
      return;
    }
    var subs = r.subs;
    if (!subs.length) { ctx.restore(); return; }
    var p = B.path2d(subs);
    if (st.fill) {
      ctx.fillStyle = makePaint(ctx, st.fill, subs);
      ctx.fill(p, st.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    }
    if (st.stroke && st.width > 0) {
      ctx.strokeStyle = makePaint(ctx, st.stroke, subs);
      ctx.lineWidth = st.width;
      ctx.lineCap = st.cap || 'butt';
      ctx.lineJoin = st.join || 'miter';
      ctx.miterLimit = st.miter || 4;
      if (st.dash && st.dash.length) ctx.setLineDash(st.dash);
      ctx.stroke(p);
    }
    ctx.restore();
  };

  /*
   * Converted pictures are many shapes that share edges. Anti-aliasing leaves faint gaps
   * where two shapes meet on a slant, so first a thin outline of every opaque converted
   * shape is drawn in its own colour; the fills then go on top. Fully covered pixels show
   * only the fill (so pixels stay exact); only the partly covered edge pixels show the
   * outline underneath, which blends the two neighbours instead of the background.
   */
  function drawSeams(ctx, doc, items, rc) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.seam || it.visible === false || !it.style || typeof it.style.fill !== 'string' || B.rgba(it.style.fill)[3] < 1) continue;
      var r = B.resolve(doc, it, rc);
      if (!r.subs.length) continue;
      ctx.save();
      ctx.transform(r.tf[0], r.tf[1], r.tf[2], r.tf[3], r.tf[4], r.tf[5]);
      ctx.strokeStyle = B.css(it.style.fill);
      ctx.lineWidth = 1.2 / (rc.scale * G.scaleOf(r.tf));
      ctx.lineJoin = 'round';
      ctx.stroke(B.path2d(r.subs));
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------ exact pixels at 1:1
  /*
   * A converted picture (items marked seam) keeps every pixel: each pixel's centre lies inside
   * a shape of exactly its colour. Anti-aliased drawing blends colours where an edge crosses a
   * pixel, so at 1:1 (one document px per device pixel, on the pixel grid) these items are
   * drawn by sampling each pixel's centre instead, which gives back the original picture
   * pixel for pixel. At any other zoom they are drawn as smooth vectors.
   */
  B.touch = function (doc) {
    try { Object.defineProperty(doc, '__rev', { value: (doc.__rev || 0) + 1, configurable: true, writable: true }); } catch (e) { /* frozen */ }
  };
  var EXACT_MAX = 4096 * 4096;
  var exactCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function integral(v) { return Math.abs(v - Math.round(v)) < 1e-3; }
  /** Whether a canvas transform puts document pixels exactly on device pixels. */
  B.pixelAligned = function (m) {
    if (!m) return false;
    var a = m.a !== undefined ? m : { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] };
    return Math.abs(a.a - 1) < 1e-4 && Math.abs(a.d - 1) < 1e-4 && Math.abs(a.b) < 1e-6 && Math.abs(a.c) < 1e-6 && integral(a.e) && integral(a.f);
  };
  function exactItem(it) {
    if (!it.seam || (it.type !== 'path' && it.type !== 'mosaic') || (it.keys && it.keys.length) || it.bind) return false;
    var st = it.style || {};
    if (it.type === 'mosaic' ? !it.m || (st.blend && st.blend !== 'normal') : typeof st.fill !== 'string' || (st.stroke && st.width > 0) || (st.blend && st.blend !== 'normal')) return false;
    var tf = it.tf;
    return !tf || (tf[0] === 1 && tf[1] === 0 && tf[2] === 0 && tf[3] === 1 && integral(tf[4]) && integral(tf[5]));
  }

  /**
   * Sample items at pixel centres into RGBA bytes covering the box x0,y0 (document px) of
   * size w x h. Solid fills only; later items go over earlier ones.
   */
  B.sampleItems = function (items, x0, y0, w, h, out) {
    out = out || new Uint8ClampedArray(w * h * 4);
    var r, g, b, a;
    function paint(y, xa, xb) {
      if (a === 255) { for (var o = (y * w + xa) * 4, e = (y * w + xb) * 4; o < e; o += 4) { out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255; } return; }
      var sa = a / 255;
      for (var o2 = (y * w + xa) * 4, e2 = (y * w + xb) * 4; o2 < e2; o2 += 4) {
        var da = out[o2 + 3] / 255, oa = sa + da * (1 - sa);
        if (!da) { out[o2] = r; out[o2 + 1] = g; out[o2 + 2] = b; out[o2 + 3] = a; continue; }
        out[o2] = (r * sa + out[o2] * da * (1 - sa)) / oa; out[o2 + 1] = (g * sa + out[o2 + 1] * da * (1 - sa)) / oa;
        out[o2 + 2] = (b * sa + out[o2 + 2] * da * (1 - sa)) / oa; out[o2 + 3] = oa * 255;
      }
    }
    items.forEach(function (it) {
      if (it.visible === false) return;
      var op = it.style && it.style.opacity !== undefined ? Math.max(0, Math.min(1, it.style.opacity)) : 1;
      var dx = (it.tf ? Math.round(it.tf[4]) : 0) - x0, dy = (it.tf ? Math.round(it.tf[5]) : 0) - y0;
      if (it.type === 'mosaic') {
        var m = it.m, bb = mosaicBoxes(m);
        for (var s = 0; s < m.colors.length; s++) {
          var c = m.colors[s];
          a = Math.round((c & 255) * op);
          if (!a || bb[s * 4 + 2] + dx < 0 || bb[s * 4] + dx > w || bb[s * 4 + 3] + dy < 0 || bb[s * 4 + 1] + dy > h) continue;
          r = c >>> 24; g = (c >>> 16) & 255; b = (c >>> 8) & 255;
          G.scanFill(B.mosaicLoops(m, s), false, w, h, paint, dx, dy);
        }
        return;
      }
      if (!it.subs || !it.subs.length) return;
      var col = B.rgba(it.style.fill);
      a = Math.round(col[3] * op * 255);
      if (!a) return;
      r = col[0]; g = col[1]; b = col[2];
      G.scanFill(G.flattenPath(it.subs, 0.02), it.style.rule === 'evenodd', w, h, paint, dx, dy);
    });
    return out;
  };

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /**
   * A run of exact items drawn from their 1:1 pixels (cached until the document changes):
   * unchanged at 1:1, or scaled down smoothly when zoomed out (`smooth`), which looks the same
   * as drawing every tiny shape and is much faster for big pictures.
   */
  function drawExactRun(ctx, doc, run, m, smooth) {
    var key = run[0], rev = doc.__rev || 0, hit = exactCache && exactCache.get(key);
    if (!hit || hit.rev !== rev || hit.n !== run.length || hit.last !== run[run.length - 1]) {
      var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      run.forEach(function (it) {
        if (it.visible === false) return;
        var bb;
        if (it.type === 'mosaic') {
          if (!it.m || !it.m.colors.length) return;
          bb = B.mosaicBounds(it.m);
          if (it.tf) bb = { x0: bb.x0 + it.tf[4], y0: bb.y0 + it.tf[5], x1: bb.x1 + it.tf[4], y1: bb.y1 + it.tf[5] };
        } else {
          if (!it.subs || !it.subs.length) return;
          bb = G.pathBounds(it.subs, it.tf);
        }
        if (bb.x0 < b.x0) b.x0 = bb.x0; if (bb.y0 < b.y0) b.y0 = bb.y0; if (bb.x1 > b.x1) b.x1 = bb.x1; if (bb.y1 > b.y1) b.y1 = bb.y1;
      });
      if (b.x0 === Infinity) return true;
      var x0 = Math.floor(b.x0), y0 = Math.floor(b.y0), w = Math.ceil(b.x1) - x0, h = Math.ceil(b.y1) - y0;
      if (w * h > EXACT_MAX || w <= 0 || h <= 0) return false;
      var canvas = makeCanvas(w, h), cx = canvas.getContext('2d');
      var img = cx.createImageData(w, h);
      B.sampleItems(run, x0, y0, w, h, img.data);
      cx.putImageData(img, 0, 0);
      hit = { rev: rev, n: run.length, last: run[run.length - 1], canvas: canvas, x0: x0, y0: y0 };
      if (exactCache) exactCache.set(key, hit);
    }
    ctx.save();
    if (smooth) {
      ctx.imageSmoothingEnabled = true;
      try { ctx.imageSmoothingQuality = 'high'; } catch (e) { /* older engines */ }
    } else {
      ctx.setTransform(1, 0, 0, 1, Math.round(m.e), Math.round(m.f));
      ctx.imageSmoothingEnabled = false;
    }
    ctx.drawImage(hit.canvas, hit.x0, hit.y0);
    ctx.restore();
    return true;
  }

  /**
   * Draw a document into a 2D context that already maps document px to the target.
   * rc: { channels: {name: value}, poses, scale (screen px per doc px), layers: filter fn,
   *       background: bool, exact: false to always draw smooth vectors }
   */
  B.render = function (ctx, doc, rc) {
    rc = rc || {};
    rc.values = channelValues(doc, rc.channels);
    rc.boneCache = {};
    var m = rc.exact !== false && ctx.getTransform ? ctx.getTransform() : null;
    var aligned = m && B.pixelAligned(m);
    // zoomed out without rotation: converted pictures come from their pixels, scaled down
    var down = m && !aligned && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && m.a > 0 && m.d > 0 && m.a < 1 && m.d < 1;
    if (rc.background !== false && doc.canvas.background) {
      ctx.fillStyle = B.css(doc.canvas.background);
      ctx.fillRect(0, 0, doc.canvas.width, doc.canvas.height);
    }
    (function drawLayers(list) {
      (list || []).forEach(function (l) {
        if (l.visible === false || (rc.layers && !rc.layers(l))) return;
        if (l.type === 'group') {
          ctx.save();
          if (l.opacity !== undefined && l.opacity < 1) ctx.globalAlpha *= l.opacity;
          drawLayers(l.children);
          ctx.restore();
          return;
        }
        if (l.type !== 'vector') return;
        ctx.save();
        if (l.opacity !== undefined && l.opacity < 1) ctx.globalAlpha *= l.opacity;
        if (l.blend && l.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[l.blend] || 'source-over';
        var items = l.items || [];
        if ((aligned || down) && items.some(exactItem)) {
          // runs of exact items as sampled pixels, everything else as vectors, in order
          var rest = items.filter(function (it) { return !exactItem(it); });
          if (rc.scale && rc.seams !== false) drawSeams(ctx, doc, rest, rc);
          for (var i = 0; i < items.length;) {
            if (!exactItem(items[i])) { B.drawItem(ctx, doc, items[i], rc); i++; continue; }
            var j = i;
            while (j < items.length && exactItem(items[j])) j++;
            var run = items.slice(i, j);
            if (!drawExactRun(ctx, doc, run, m, !aligned)) run.forEach(function (it) { B.drawItem(ctx, doc, it, rc); });
            i = j;
          }
        } else {
          if (rc.scale && rc.seams !== false) drawSeams(ctx, doc, items, rc);
          items.forEach(function (it) { B.drawItem(ctx, doc, it, rc); });
        }
        if (l.sym && rc.symmetry !== false) drawSymmetry(ctx, doc, l, items, rc);
        ctx.restore();
      });
    })(doc.layers);
  };

  // ------------------------------------------------------------------ live symmetry
  /** The symmetry axis with this id (from any symmetry layer), or null. */
  B.findAxis = function (doc, id) {
    var found = null;
    (function walk(list) {
      (list || []).forEach(function (l) {
        if (l.children) walk(l.children);
        if (l.type === 'symmetry') (l.axes || []).forEach(function (a) { if (a.id === id) found = a; });
      });
    })(doc.layers);
    return found;
  };
  var symCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  /** Mapped outlines of an item under a bending axis (cached until the document changes). */
  function symImages(doc, axis, it, rc, mat) {
    var key = (doc.__rev || 0) + '|' + (rc.__valKey || '') + '|' + (mat ? mat.join(',') : '');
    var hit = symCache && symCache.get(it);
    if (hit && hit.key === key && hit.axis === axis) return hit.images;
    var r = B.resolve(doc, it, rc), tf = mat ? G.mul(mat, r.tf) : r.tf;
    var subs = G.transformPath(r.subs, tf);
    var res = subs.length ? root.BGSym.imagesOfSubs(axis, subs, 0.35) : { images: [] };
    var images = (res.images || []).map(function (polys) {
      var p = typeof Path2D !== 'undefined' ? new Path2D() : null, b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      polys.forEach(function (q) {
        var a = q.pts;
        if (p) p.moveTo(a[0], a[1]);
        for (var i = 0; i < a.length; i += 2) {
          if (p && i) p.lineTo(a[i], a[i + 1]);
          if (a[i] < b.x0) b.x0 = a[i]; if (a[i] > b.x1) b.x1 = a[i]; if (a[i + 1] < b.y0) b.y0 = a[i + 1]; if (a[i + 1] > b.y1) b.y1 = a[i + 1];
        }
        if (p && q.closed) p.closePath();
      });
      return { path: p, box: b, polys: polys, style: r.style };
    });
    if (symCache) symCache.set(it, { key: key, axis: axis, images: images });
    return images;
  }
  function drawSymmetry(ctx, doc, l, items, rc) {
    var Sy = root.BGSym, axis = Sy && B.findAxis(doc, l.sym);
    if (!axis || axis.enabled === false) return;
    if (Sy.isLinear(axis)) {
      Sy.matrices(axis).forEach(function (m) {
        ctx.save();
        ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        items.forEach(function (it) { B.drawItem(ctx, doc, it, rc); });
        ctx.restore();
      });
      return;
    }
    if (rc.__valKey === undefined) rc.__valKey = JSON.stringify(rc.values || {});
    (function each(list, mat) {
      list.forEach(function (it) {
        if (it.visible === false || it.type === 'text' || it.type === 'mosaic') return;
        if (it.type === 'group') { each(it.items || [], mat ? G.mul(mat, it.tf || G.I()) : it.tf || null); return; }
        var st = it.style || {};
        symImages(doc, axis, it, rc, mat).forEach(function (img) {
          if (!img.path) return;
          ctx.save();
          if (st.opacity !== undefined && st.opacity < 1) ctx.globalAlpha *= Math.max(0, st.opacity);
          if (st.blend && st.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[st.blend] || 'source-over';
          if (st.fill) { ctx.fillStyle = makePaint(ctx, st.fill, null, img.box); ctx.fill(img.path, st.rule === 'evenodd' ? 'evenodd' : 'nonzero'); }
          if (st.stroke && st.width > 0) {
            ctx.strokeStyle = makePaint(ctx, st.stroke, null, img.box);
            ctx.lineWidth = st.width; ctx.lineCap = st.cap || 'butt'; ctx.lineJoin = st.join || 'miter'; ctx.miterLimit = st.miter || 4;
            if (st.dash && st.dash.length) ctx.setLineDash(st.dash);
            ctx.stroke(img.path);
          }
          ctx.restore();
        });
      });
    })(items, null);
  }

  /**
   * Real items for the symmetric images of a vector layer (exports and "bake"): mirror and
   * radial images keep their curves (transformed copies); bending axes give fitted paths.
   */
  B.symmetryItems = function (doc, l, rc) {
    var Sy = root.BGSym, axis = Sy && l.sym && B.findAxis(doc, l.sym), out = [];
    if (!axis || axis.enabled === false) return out;
    rc = rc || { values: channelValues(doc), boneCache: {} };
    var clone = function (o) { return JSON.parse(JSON.stringify(o, function (k, v) { return k.indexOf('__') === 0 ? undefined : v; })); };
    if (Sy.isLinear(axis)) {
      Sy.matrices(axis).forEach(function (m) {
        (l.items || []).forEach(function (it) {
          if (it.visible === false) return;
          var c = it.type === 'mosaic' ? Object.assign({}, it) : clone(it);
          c.id = B.nextId(doc);
          c.tf = G.mul(m, it.tf || G.I());
          if (c.type === 'group') (function renum(list) { list.forEach(function (x) { x.id = B.nextId(doc); if (x.items) renum(x.items); }); })(c.items || []);
          delete c.keys; delete c.bind;
          out.push(c);
        });
      });
      return out;
    }
    (function each(list, mat) {
      list.forEach(function (it) {
        if (it.visible === false || it.type === 'text' || it.type === 'mosaic') return;
        if (it.type === 'group') { each(it.items || [], mat ? G.mul(mat, it.tf || G.I()) : it.tf || null); return; }
        var r = B.resolve(doc, it, rc), subs = G.transformPath(r.subs, mat ? G.mul(mat, r.tf) : r.tf);
        if (!subs.length) return;
        (Sy.imagesOfSubs(axis, subs, 0.25).images || []).forEach(function (polys) {
          out.push({ id: B.nextId(doc), type: 'path', name: (it.name || 'Shape') + ' (symmetry)', visible: true, style: clone(r.style || {}), subs: Sy.fitImage(polys, 0.25) });
        });
      });
    })(l.items || [], null);
    return out;
  };

  /** A copy of the document with every symmetric image made into real items (for export). */
  B.bakeSymmetry = function (doc) {
    var copy = Object.assign({}, doc);
    copy.layers = (function map(list) {
      return list.map(function (l) {
        if (l.children) return Object.assign({}, l, { children: map(l.children) });
        if (l.type !== 'vector' || !l.sym) return l;
        var extra = B.symmetryItems(doc, l);
        var c = Object.assign({}, l, { items: (l.items || []).concat(extra) });
        delete c.sym;
        return c;
      });
    })(doc.layers || []);
    return copy;
  };

  /**
   * The document as pixels: { width, height, data } at `scale` device px per document px.
   * At scale 1 converted pictures come back exactly (see above). opts: { scale, background }
   */
  B.rasterize = function (doc, opts) {
    opts = opts || {};
    var s = opts.scale || 1, w = Math.max(1, Math.round(doc.canvas.width * s)), h = Math.max(1, Math.round(doc.canvas.height * s));
    var c = makeCanvas(w, h), x = c.getContext('2d');
    x.scale(s, s);
    B.render(x, doc, { scale: s, background: opts.background !== false, exact: opts.exact });
    return x.getImageData(0, 0, w, h);
  };

  B.forEachItem = function (doc, fn) {
    (function walk(list, layer) {
      (list || []).forEach(function (x) {
        if (x.type === 'group' && x.children) return walk(x.children, x);
        if (x.items) (function each(items) { items.forEach(function (it) { fn(it, x); if (it.type === 'group' && it.items) each(it.items); }); })(x.items);
      });
    })(doc.layers);
  };

  /** Bounding box of everything drawn (document space). */
  B.bounds = function (doc) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    var rc = { values: channelValues(doc), boneCache: {} };
    B.forEachItem(doc, function (it) {
      if (it.type === 'group' || it.type === 'text') return;
      if (it.type === 'mosaic') {
        if (!it.m || !it.m.colors.length) return;
        var mb = B.mosaicBounds(it.m), tf = it.tf || G.I();
        [[mb.x0, mb.y0], [mb.x1, mb.y0], [mb.x0, mb.y1], [mb.x1, mb.y1]].forEach(function (c) {
          var q = G.apply(tf, c[0], c[1]);
          b.x0 = Math.min(b.x0, q.x); b.y0 = Math.min(b.y0, q.y); b.x1 = Math.max(b.x1, q.x); b.y1 = Math.max(b.y1, q.y);
        });
        return;
      }
      var r = B.resolve(doc, it, rc);
      if (!r.subs.length) return;
      var bb = G.pathBounds(r.subs, r.tf);
      b.x0 = Math.min(b.x0, bb.x0); b.y0 = Math.min(b.y0, bb.y0); b.x1 = Math.max(b.x1, bb.x1); b.y1 = Math.max(b.y1, bb.y1);
    });
    return b.x0 === Infinity ? { x0: 0, y0: 0, x1: doc.canvas.width, y1: doc.canvas.height } : b;
  };

  // ------------------------------------------------------------------ file format (version 1)
  var QS = [1, 2, 4, 8, 16, 32, 64, 128, 256];

  function eachCoord(doc, fn) {
    B.forEachItem(doc, function (it) {
      if (it.type !== 'path') return;
      (it.subs || []).forEach(function (s) { s.nodes.forEach(function (n) { fn(n.x); fn(n.y); fn(n.ix - n.x); fn(n.iy - n.y); fn(n.ox - n.x); fn(n.oy - n.y); }); });
    });
  }
  /** Coarsest grid (1/Q px) that stores every coordinate exactly (to 1/1000 px), max 1/256. */
  function chooseQ(doc) {
    var need = 0;
    eachCoord(doc, function (v) {
      while (need < QS.length - 1) {
        var q = QS[need], s = v * q;
        if (Math.abs(s - Math.round(s)) < 1e-3 * q) break;
        need++;
      }
    });
    return QS[need];
  }

  /*
   * Version 1 layout. Every item of the document (depth first) becomes one row of a set of
   * columns, so thousands of similar shapes (converted pictures) cost a few bytes each:
   *   type, id (numbers, delta coded), template (style without colours), fill and stroke
   *   (palette indexes, delta coded), flags, sub-path count, transform; rare fields (names,
   *   text, shape sizes, shape keys, bones, gradients) go in a sparse `extra` list.
   * The palette is stored as RGBA bytes, each channel delta coded in palette order.
   * Path nodes: counts (nodes*2 + closed), node flags, anchor (x,y) deltas on a 1/Q px grid,
   * handle offsets (symmetric handles stored once).
   */
  var TYPES = ['path', 'rect', 'ellipse', 'polygon', 'star', 'line', 'text', 'group', 'mosaic'];
  var F_HIDDEN = 1, F_LOCKED = 2, F_SEAM = 4, F_TF = 8, F_EXTRA = 16, F_STRID = 32;
  var COLUMN_KEYS = { id: 1, type: 1, style: 1, visible: 1, locked: 1, seam: 1, tf: 1, subs: 1, items: 1, m: 1 };

  /*
   * Version 2 adds mosaics (converted pictures), each stored as: q (grid 1/q px), col (RGBA
   * bytes per shape, each channel delta coded in shape order), nl (loops per shape), np (points
   * per loop), xy (points on the 1/q grid, each axis delta coded). Documents without mosaics
   * are still readable by version 1 readers.
   */
  function mosaicQ(pts) {
    var need = 0;
    for (var i = 0; i < pts.length && need < QS.length - 1; i++) {
      var v = pts[i];
      while (need < QS.length - 1) {
        var q = QS[need], sc = v * q;
        if (Math.abs(sc - Math.round(sc)) < 1e-4 * q) break;
        need++;
      }
    }
    return QS[need];
  }
  function encMosaic(m) {
    var q = mosaicQ(m.pts), n = m.colors.length, nl = m.loopPts.length - 1, i;
    var col = new Uint8Array(n * 4), p0 = 0, p1 = 0, p2 = 0, p3 = 0;
    for (i = 0; i < n; i++) {
      var c = m.colors[i], c0 = c >>> 24, c1 = (c >>> 16) & 255, c2 = (c >>> 8) & 255, c3 = c & 255;
      col[i * 4] = (c0 - p0) & 255; col[i * 4 + 1] = (c1 - p1) & 255; col[i * 4 + 2] = (c2 - p2) & 255; col[i * 4 + 3] = (c3 - p3) & 255;
      p0 = c0; p1 = c1; p2 = c2; p3 = c3;
    }
    var loops = new Uint32Array(n), pts = new Uint32Array(nl), xy = new Int32Array(m.pts.length);
    for (i = 0; i < n; i++) loops[i] = m.shapeLoops[i + 1] - m.shapeLoops[i];
    for (i = 0; i < nl; i++) pts[i] = m.loopPts[i + 1] - m.loopPts[i];
    for (i = 0; i < xy.length; i++) xy[i] = Math.round(m.pts[i] * q);
    return { q: q, col: BF.stream.bytes(col), nl: BF.stream.uints(loops), np: BF.stream.uints(pts), xy: BF.stream.pairs(xy) };
  }
  function decMosaic(o) {
    var q = o.q || 1, n = o.nl.length, i, colors = new Uint32Array(n), a0 = 0, a1 = 0, a2 = 0, a3 = 0;
    for (i = 0; i < n; i++) {
      a0 = (a0 + o.col[i * 4]) & 255; a1 = (a1 + o.col[i * 4 + 1]) & 255; a2 = (a2 + o.col[i * 4 + 2]) & 255; a3 = (a3 + o.col[i * 4 + 3]) & 255;
      colors[i] = ((a0 << 24) | (a1 << 16) | (a2 << 8) | a3) >>> 0;
    }
    var shapeLoops = new Uint32Array(n + 1), loopPts = new Uint32Array(o.np.length + 1), pts = new Float32Array(o.xy.length);
    for (i = 0; i < n; i++) shapeLoops[i + 1] = shapeLoops[i] + o.nl[i];
    for (i = 0; i < o.np.length; i++) loopPts[i + 1] = loopPts[i] + o.np[i];
    for (i = 0; i < pts.length; i++) pts[i] = o.xy[i] / q;
    return { colors: colors, shapeLoops: shapeLoops, loopPts: loopPts, pts: pts };
  }
  function hasMosaic(doc) {
    var found = false;
    B.forEachItem(doc, function (it) { if (it.type === 'mosaic') found = true; });
    return found;
  }

  function encodeDoc(doc) {
    var Q = chooseQ(doc);
    var palette = [], palIdx = new Map();
    var colorIndex = function (c) {
      var h = B.color(c);
      if (!h) return -1;
      var i = palIdx.get(h);
      if (i === undefined) { i = palette.length; palette.push(h); palIdx.set(h, i); }
      return i;
    };
    var encPaint = function (p) { // gradients: stops point into the palette
      var o = Object.assign({}, p);
      o.stops = (p.stops || []).map(function (s) { return [s[0], colorIndex(s[1])]; });
      return o;
    };
    var templates = [], tplIdx = new Map();
    var template = function (s) {
      var t = {};
      for (var k in s) if (k !== 'fill' && k !== 'stroke' && s[k] !== undefined) t[k] = s[k];
      var key = JSON.stringify(t);
      var i = tplIdx.get(key);
      if (i === undefined) { i = templates.length; templates.push(t); tplIdx.set(key, i); }
      return i;
    };
    var cType = [], cId = [], cTpl = [], cFill = [], cStroke = [], cFlags = [], cNs = [], cTf = [], extras = [];
    var counts = [], flags = [], xy = [], handles = [], mosaics = [];
    function encSubs(subs) {
      (subs || []).forEach(function (s) {
        counts.push(s.nodes.length * 2 + (s.closed ? 1 : 0));
        s.nodes.forEach(function (n) {
          var hi = G.hasIn(n), ho = G.hasOut(n), t = n.t || 0;
          var sym = hi && ho && t === 2 && Math.abs((n.ox - n.x) + (n.ix - n.x)) < 1e-6 && Math.abs((n.oy - n.y) + (n.iy - n.y)) < 1e-6;
          flags.push((hi ? 1 : 0) | (ho && !sym ? 2 : 0) | (t << 2) | (sym ? 16 : 0));
          xy.push(Math.round(n.x * Q), Math.round(n.y * Q));
          if (hi) handles.push(Math.round((n.ix - n.x) * Q), Math.round((n.iy - n.y) * Q));
          if (ho && !sym) handles.push(Math.round((n.ox - n.x) * Q), Math.round((n.oy - n.y) * Q));
        });
      });
    }
    // fill/stroke column: palette index + 1; 0 = none; gradients are -1 and live in extra
    function paintCode(p, extra, key) {
      if (p === null || p === undefined) return 0;
      if (typeof p === 'string') return colorIndex(p) + 1;
      extra[key] = encPaint(p);
      return -1;
    }
    function encItem(it) {
      var extra = {}, f = 0;
      var ti = TYPES.indexOf(it.type);
      cType.push(ti < 0 ? 255 : ti);
      if (ti < 0) extra.type = it.type;
      if (typeof it.id === 'number' && it.id >= 0 && Math.floor(it.id) === it.id) cId.push(it.id);
      else { cId.push(cId.length ? cId[cId.length - 1] : 0); extra.id = it.id; f |= F_STRID; }
      var st = it.style;
      if (st) {
        cTpl.push(template(st) + 1);
        cFill.push(paintCode(st.fill, extra, 'fill'));
        cStroke.push(paintCode(st.stroke, extra, 'stroke'));
      } else { cTpl.push(0); cFill.push(0); cStroke.push(0); }
      if (it.visible === false) f |= F_HIDDEN;
      if (it.locked) f |= F_LOCKED;
      if (it.seam) f |= F_SEAM;
      if (it.tf && !G.isIdentity(it.tf)) { f |= F_TF; for (var j = 0; j < 6; j++) cTf.push(it.tf[j]); }
      if (it.type === 'path') { cNs.push((it.subs || []).length); encSubs(it.subs); }
      if (it.type === 'mosaic') mosaics.push(encMosaic(it.m));
      for (var k in it) {
        if (COLUMN_KEYS[k] || k.indexOf('__') === 0 || it[k] === undefined) continue;
        if (k === 'name' && !it.name) continue;
        if (k === 'keys') {
          extra.keys = it.keys.map(function (key) {
            var e = { ch: key.ch };
            if (key.nodes && key.nodes.length) {
              var idx = [], d = [];
              key.nodes.forEach(function (n) { idx.push(n[0]); for (var q = 1; q < 7; q++) d.push(Math.round((n[q] || 0) * Q)); });
              e.idx = BF.stream.deltas(idx);
              e.d = BF.stream.ints(d);
            }
            if (key.style) {
              e.style = Object.assign({}, key.style);
              if (key.style.fill !== undefined) e.style.fill = typeof key.style.fill === 'string' ? colorIndex(key.style.fill) : key.style.fill;
              if (key.style.stroke !== undefined) e.style.stroke = typeof key.style.stroke === 'string' ? colorIndex(key.style.stroke) : key.style.stroke;
            }
            return e;
          });
        } else if (k === 'bind' && it.bind.weights) {
          var nums = [], ids = [];
          it.bind.weights.forEach(function (w) {
            w = w || [];
            nums.push(w.length / 2);
            for (var q = 0; q < w.length; q += 2) { ids.push(w[q]); nums.push(Math.round(w[q + 1] * 255)); }
          });
          extra.bind = { layer: it.bind.layer, wb: ids, wl: BF.stream.uints(nums) };
        } else extra[k] = it[k];
      }
      if (it.type === 'group') extra.n = (it.items || []).length;
      if (Object.keys(extra).length) { f |= F_EXTRA; extras.push(extra); }
      cFlags.push(f);
      if (it.type === 'group') (it.items || []).forEach(encItem);
    }
    function encLayer(l) {
      var o = {};
      for (var k in l) if (k !== 'items' && k !== 'children' && k.indexOf('__') !== 0) o[k] = l[k];
      if (l.items) { o.n = l.items.length; l.items.forEach(encItem); }
      if (l.children) o.children = l.children.map(encLayer);
      return o;
    }
    var layers = doc.layers.map(encLayer);
    var rest = {};
    for (var key in doc) if (key !== 'layers' && key.indexOf('__') !== 0) rest[key] = doc[key];
    // palette: RGBA bytes, each channel delta coded against the previous colour
    var pal = new Uint8Array(palette.length * 4), prev = [0, 0, 0, 0];
    palette.forEach(function (h, i) {
      for (var c = 0; c < 4; c++) {
        var v = parseInt(h.slice(1 + c * 2, 3 + c * 2), 16);
        pal[i * 4 + c] = (v - prev[c]) & 255;
        prev[c] = v;
      }
    });
    return {
      v: mosaics.length ? 2 : 1, q: Q, doc: rest, layers: layers, tpl: templates, mo: mosaics,
      pal: BF.stream.bytes(pal),
      it: {
        n: cType.length, type: BF.stream.bytes(Uint8Array.from(cType)), id: BF.stream.deltas(cId), tpl: BF.stream.uints(cTpl),
        fill: BF.stream.deltas(cFill), stroke: BF.stream.deltas(cStroke), flags: BF.stream.bytes(Uint8Array.from(cFlags)),
        ns: BF.stream.uints(cNs), tf: BF.stream.doubles(Float64Array.from(cTf)), extra: extras
      },
      geo: { counts: BF.stream.uints(counts), flags: BF.stream.bytes(Uint8Array.from(flags)), xy: BF.stream.pairs(xy), h: BF.stream.ints(handles) }
    };
  }

  function decodeV1(v) {
    var Q = v.q || 1, templates = v.tpl || [];
    var palBytes = v.pal || new Uint8Array(0), palette = [], acc = [0, 0, 0, 0];
    var hx = function (n) { return (n < 16 ? '0' : '') + n.toString(16); };
    for (var i = 0; i + 3 < palBytes.length; i += 4) {
      for (var c = 0; c < 4; c++) acc[c] = (acc[c] + palBytes[i + c]) & 255;
      palette.push('#' + hx(acc[0]) + hx(acc[1]) + hx(acc[2]) + hx(acc[3]));
    }
    var paint = function (p) {
      if (p === null || p === undefined || p === -1) return null;
      if (typeof p === 'number') return palette[p] || null;
      var o = Object.assign({}, p);
      o.stops = (p.stops || []).map(function (s) { return [s[0], palette[s[1]] || '#000000ff']; });
      return o;
    };
    var g = v.geo || {}, counts = g.counts || [], gflags = g.flags || [], xy = g.xy || [], h = g.h || [];
    var ci = 0, ni = 0, hi = 0;
    function decSubs(n) {
      var subs = [];
      for (var s = 0; s < n; s++) {
        var cnt = counts[ci++], len = Math.floor(cnt / 2), nodes = new Array(len);
        for (var k = 0; k < len; k++) {
          var f = gflags[ni], x = xy[ni * 2] / Q, y = xy[ni * 2 + 1] / Q;
          var node = { x: x, y: y, ix: x, iy: y, ox: x, oy: y, t: (f >> 2) & 3 };
          if (f & 1) { node.ix = x + h[hi++] / Q; node.iy = y + h[hi++] / Q; }
          if (f & 2) { node.ox = x + h[hi++] / Q; node.oy = y + h[hi++] / Q; }
          if (f & 16) { node.ox = 2 * x - node.ix; node.oy = 2 * y - node.iy; }
          nodes[k] = node;
          ni++;
        }
        subs.push({ closed: !!(cnt & 1), nodes: nodes });
      }
      return subs;
    }
    var C = v.it || { n: 0 }, row = 0, ei = 0, tfi = 0, nsi = 0, moi = 0, mos = v.mo || [];
    var extras = C.extra || [];
    function decItem() {
      var r = row++, f = C.flags[r], extra = f & F_EXTRA ? extras[ei++] : {};
      var it = { id: f & F_STRID ? extra.id : C.id[r], type: C.type[r] === 255 ? extra.type : TYPES[C.type[r]] };
      var tpl = C.tpl[r];
      if (tpl) {
        it.style = Object.assign({}, templates[tpl - 1]);
        it.style.fill = C.fill[r] === -1 ? paint(extra.fill) : C.fill[r] ? palette[C.fill[r] - 1] : null;
        it.style.stroke = C.stroke[r] === -1 ? paint(extra.stroke) : C.stroke[r] ? palette[C.stroke[r] - 1] : null;
      }
      it.visible = !(f & F_HIDDEN);
      if (f & F_LOCKED) it.locked = true;
      if (f & F_SEAM) it.seam = true;
      if (f & F_TF) { it.tf = Array.prototype.slice.call(C.tf, tfi, tfi + 6); tfi += 6; }
      for (var k in extra) {
        if (k === 'id' || k === 'type' || k === 'fill' || k === 'stroke' || k === 'n') continue;
        if (k === 'keys') {
          it.keys = extra.keys.map(function (e) {
            var key = { ch: e.ch, nodes: [] };
            if (e.idx) for (var i2 = 0; i2 < e.idx.length; i2++) {
              var nrow = [e.idx[i2]];
              for (var j = 0; j < 6; j++) nrow.push(e.d[i2 * 6 + j] / Q);
              key.nodes.push(nrow);
            }
            if (e.style) {
              key.style = Object.assign({}, e.style);
              if (typeof e.style.fill === 'number') key.style.fill = palette[e.style.fill] || null;
              if (typeof e.style.stroke === 'number') key.style.stroke = palette[e.style.stroke] || null;
            }
            return key;
          });
        } else if (k === 'bind' && extra.bind.wl) {
          var nums = extra.bind.wl, ids = extra.bind.wb || [], p = 0, q = 0, weights = [];
          while (p < nums.length) {
            var cnt = nums[p++], w = [];
            for (var m = 0; m < cnt; m++) w.push(ids[q++], nums[p++] / 255);
            weights.push(w);
          }
          it.bind = { layer: extra.bind.layer, weights: weights };
        } else it[k] = extra[k];
      }
      if (it.type === 'path') it.subs = decSubs(C.ns[nsi++]);
      if (it.type === 'mosaic') it.m = decMosaic(mos[moi++]);
      if (it.type === 'group') { it.items = []; for (var c2 = 0; c2 < (extra.n || 0); c2++) it.items.push(decItem()); }
      return it;
    }
    function decLayer(o) {
      var l = {};
      for (var k in o) if (k !== 'n' && k !== 'children') l[k] = o[k];
      if (o.n !== undefined) { l.items = []; for (var j = 0; j < o.n; j++) l.items.push(decItem()); }
      if (o.children) l.children = o.children.map(decLayer);
      return l;
    }
    var doc = Object.assign({}, v.doc);
    doc.layers = (v.layers || []).map(decLayer);
    return normalize(doc);
  }

  /** Fill in anything missing (files from other tools or older versions). */
  function normalize(doc) {
    var base = B.newDoc({ widthPx: (doc.canvas && doc.canvas.width) || 1920, heightPx: (doc.canvas && doc.canvas.height) || 1080 });
    ['meta', 'canvas', 'view', 'ticks', 'grid'].forEach(function (k) { doc[k] = Object.assign({}, base[k], doc[k] || {}); });
    ['guides', 'channels'].forEach(function (k) { if (!Array.isArray(doc[k])) doc[k] = []; });
    if (!Array.isArray(doc.layers) || !doc.layers.length) doc.layers = base.layers;
    return doc;
  }
  B.normalize = normalize;

  B.FORMAT = 'bgsi';
  B.VERSION = 2;
  BF.register('bgsi', {
    current: 2,
    // version 1 readers open documents without mosaics (they are laid out the same way)
    minReader: function (doc) { return hasMosaic(doc) ? 2 : 1; },
    encode: encodeDoc,
    decoders: { 1: decodeV1, 2: decodeV1 },
    upgrades: { 1: function (doc) { return doc; } }
  });

  /** Preview PNG of a document (film strip + BloodFlow badge by default). */
  B.preview = function (doc, opts) {
    opts = opts || {};
    return BF.makePreview(function (ctx, x, y, w, h) {
      var s = Math.min(w / doc.canvas.width, h / doc.canvas.height);
      ctx.save();
      ctx.translate(x + (w - doc.canvas.width * s) / 2, y + (h - doc.canvas.height * s) / 2);
      ctx.scale(s, s);
      ctx.beginPath();
      ctx.rect(0, 0, doc.canvas.width, doc.canvas.height);
      ctx.clip();
      B.render(ctx, doc, { scale: s });
      ctx.restore();
    }, { width: doc.canvas.width, height: doc.canvas.height, size: opts.size || 256, style: opts.style || 'film', badge: opts.badge !== false });
  };

  /** Save a document: Promise<Uint8Array> (.bgsi). opts: { previewSize, previewStyle, module } */
  B.save = function (doc, opts) {
    opts = opts || {};
    doc.meta.modified = Math.floor(Date.now() / 1000);
    var make = opts.previewSize === 0 ? Promise.resolve(null) : B.preview(doc, { size: opts.previewSize, style: opts.previewStyle });
    return make.then(function (png) {
      return BF.encode('bgsi', doc, { preview: png, module: opts.module || null, created: doc.meta.created, modified: doc.meta.modified });
    });
  };
  B.load = function (bytes) { return BF.open(bytes, ['bgsi']); };

  // ------------------------------------------------------------------ SVG export
  function fmt(v) { var s = (Math.round(v * 1000) / 1000).toString(); return s === '-0' ? '0' : s; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function svgColor(c) {
    var h = B.color(c);
    if (!h) return { c: 'none', a: 1 };
    var a = parseInt(h.slice(7, 9), 16) / 255;
    return { c: h.slice(0, 7), a: a };
  }

  /** SVG text for a document (current shape key values and poses are baked in). */
  B.toSVG = function (doc, opts) {
    opts = opts || {};
    if (opts.bake !== false) doc = B.bakeSymmetry(doc);
    var defs = [], gid = 0, out = [];
    var rc = { values: channelValues(doc), boneCache: {}, scale: 1 };
    var u = doc.canvas.unit && doc.canvas.unit !== 'px' ? doc.canvas.unit : null;
    var W = doc.canvas.width, H = doc.canvas.height;
    var wAttr = u ? fmt(B.fromPx(W, u)) + u : fmt(W), hAttr = u ? fmt(B.fromPx(H, u)) + u : fmt(H);
    function paintAttr(name, p, subs) {
      if (!p) return ' ' + name + '="none"';
      if (typeof p === 'string') {
        var c = svgColor(p);
        return ' ' + name + '="' + c.c + '"' + (c.a < 1 ? ' ' + name + '-opacity="' + fmt(c.a) + '"' : '');
      }
      var id = 'g' + (++gid), stops = (p.stops || []).map(function (s) { var c = svgColor(s[1]); return '<stop offset="' + fmt(s[0]) + '" stop-color="' + c.c + '"' + (c.a < 1 ? ' stop-opacity="' + fmt(c.a) + '"' : '') + '/>'; }).join('');
      var units = p.units === 'user' ? ' gradientUnits="userSpaceOnUse"' : '';
      if (p.type === 'radial') defs.push('<radialGradient id="' + id + '"' + units + ' cx="' + fmt(p.cx) + '" cy="' + fmt(p.cy) + '" r="' + fmt(p.r) + '"' + (p.fx !== undefined ? ' fx="' + fmt(p.fx) + '" fy="' + fmt(p.fy) + '"' : '') + '>' + stops + '</radialGradient>');
      else defs.push('<linearGradient id="' + id + '"' + units + ' x1="' + fmt(p.x1) + '" y1="' + fmt(p.y1) + '" x2="' + fmt(p.x2) + '" y2="' + fmt(p.y2) + '">' + stops + '</linearGradient>');
      return ' ' + name + '="url(#' + id + ')"';
    }
    function styleAttrs(st, subs, it) {
      var s = '';
      if (!st) return ' fill="none"';
      s += paintAttr('fill', st.fill, subs);
      if (st.rule === 'evenodd') s += ' fill-rule="evenodd"';
      if (st.stroke && st.width > 0) {
        s += paintAttr('stroke', st.stroke, subs) + ' stroke-width="' + fmt(st.width) + '"';
        if (st.cap && st.cap !== 'butt') s += ' stroke-linecap="' + st.cap + '"';
        if (st.join && st.join !== 'miter') s += ' stroke-linejoin="' + st.join + '"';
        if (st.dash && st.dash.length) s += ' stroke-dasharray="' + st.dash.map(fmt).join(' ') + '"';
      } else if (it && it.seam && typeof st.fill === 'string') {
        if (opts.crisp) s += ' shape-rendering="crispEdges"'; // each pixel takes the shape over its centre: exact at 100%
        else {
          var c = svgColor(st.fill);
          s += ' stroke="' + c.c + '" stroke-width="0.25" stroke-linejoin="round"' + (c.a < 1 ? ' stroke-opacity="' + fmt(c.a) + '"' : '');
        }
      }
      if (st.opacity !== undefined && st.opacity < 1) s += ' opacity="' + fmt(st.opacity) + '"';
      if (st.blend && st.blend !== 'normal') s += ' style="mix-blend-mode:' + st.blend + '"';
      return s;
    }
    function tfAttr(tf) { return tf && !G.isIdentity(tf) ? ' transform="matrix(' + tf.map(fmt).join(' ') + ')"' : ''; }
    function item(it, pad) {
      if (it.visible === false) return;
      if (it.type === 'mosaic') {
        var m = it.m, st = it.style || {};
        if (!m) return;
        var lbl = it.name ? ' id="' + esc(it.id) + '" inkscape:label="' + esc(it.name) + '"' : '';
        out.push(pad + '<g' + lbl + tfAttr(it.tf) + (opts.crisp ? ' shape-rendering="crispEdges"' : ' stroke-width="0.25" stroke-linejoin="round"') + (st.opacity !== undefined && st.opacity < 1 ? ' opacity="' + fmt(st.opacity) + '"' : '') + '>');
        for (var si = 0; si < m.colors.length; si++) {
          var c = svgColor(packedHex(m.colors[si])), d = [];
          B.mosaicLoops(m, si).forEach(function (l) {
            d.push('M' + fmt(l[0]) + ' ' + fmt(l[1]));
            for (var i = 2; i < l.length; i += 2) d.push('L' + fmt(l[i]) + ' ' + fmt(l[i + 1]));
            d.push('Z');
          });
          var paintAttrs = ' fill="' + c.c + '"' + (c.a < 1 ? ' fill-opacity="' + fmt(c.a) + '"' : (opts.crisp ? '' : ' stroke="' + c.c + '"'));
          out.push(pad + '  <path d="' + d.join('') + '"' + paintAttrs + '/>');
        }
        out.push(pad + '</g>');
        return;
      }
      var name = it.name ? ' id="' + esc(it.id) + '" inkscape:label="' + esc(it.name) + '"' : '';
      if (it.type === 'group') {
        out.push(pad + '<g' + name + tfAttr(it.tf) + '>');
        (it.items || []).forEach(function (c) { item(c, pad + '  '); });
        out.push(pad + '</g>');
        return;
      }
      if (it.type === 'text') {
        var lines = String(it.text || '').split('\n'), size = it.size || 32, lh = (it.lineHeight || 1.25) * size;
        var anchor = it.align === 'center' ? 'middle' : it.align === 'right' ? 'end' : 'start';
        out.push(pad + '<text' + name + tfAttr(it.tf) + ' x="' + fmt(it.x || 0) + '" y="' + fmt(it.y || 0) + '" font-family="' + esc(it.font || 'sans-serif') + '" font-size="' + fmt(size) + '"' + (it.weight && it.weight !== 400 ? ' font-weight="' + it.weight + '"' : '') + (it.italic ? ' font-style="italic"' : '') + (anchor !== 'start' ? ' text-anchor="' + anchor + '"' : '') + styleAttrs(it.style, [], it) + '>' +
          lines.map(function (l, i) { return i ? '<tspan x="' + fmt(it.x || 0) + '" dy="' + fmt(lh) + '">' + esc(l) + '</tspan>' : esc(l); }).join('') + '</text>');
        return;
      }
      var r = B.resolve(doc, it, rc);
      if (!r.subs.length) return;
      out.push(pad + '<path' + name + tfAttr(r.tf) + ' d="' + G.toSvgD(r.subs, 3) + '"' + styleAttrs(r.style, r.subs, it) + '/>');
    }
    function layer(l, pad) {
      if (l.type !== 'vector' && l.type !== 'group') return;
      var attrs = ' id="' + esc(l.id) + '" inkscape:groupmode="layer" inkscape:label="' + esc(l.name) + '"' + (l.visible === false ? ' style="display:none"' : '') + (l.opacity !== undefined && l.opacity < 1 ? ' opacity="' + fmt(l.opacity) + '"' : '');
      out.push(pad + '<g' + attrs + '>');
      if (l.children) l.children.forEach(function (c) { layer(c, pad + '  '); });
      (l.items || []).forEach(function (it) { item(it, pad + '  '); });
      out.push(pad + '</g>');
    }
    doc.layers.forEach(function (l) { layer(l, '  '); });
    var bg = doc.canvas.background && opts.background !== false ? '  <rect width="100%" height="100%"' + paintAttr('fill', doc.canvas.background) + '/>\n' : '';
    var meta = opts.embed ? '  <metadata><bloodflow:bgsi xmlns:bloodflow="https://github.com/GMWester/TheBloodFlowProgram">' + opts.embed + '</bloodflow:bgsi></metadata>\n' : '';
    return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="' + wAttr + '" height="' + hAttr + '" viewBox="0 0 ' + fmt(W) + ' ' + fmt(H) + '">\n' +
      (doc.meta && doc.meta.title ? '  <title>' + esc(doc.meta.title) + '</title>\n' : '') + meta +
      (defs.length ? '  <defs>\n    ' + defs.join('\n    ') + '\n  </defs>\n' : '') + bg + out.join('\n') + '\n</svg>\n';
  };

  // ------------------------------------------------------------------ SVG import
  var LEN_UNITS = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };
  function parseLen(v, ref) {
    if (v === null || v === undefined || v === '') return null;
    var m = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|q|%)?\s*$/i.exec(String(v));
    if (!m) return null;
    var n = parseFloat(m[1]), u = (m[2] || 'px').toLowerCase();
    if (u === '%') return ref ? n / 100 * ref : null;
    return n * LEN_UNITS[u];
  }
  function unitOf(v) { var m = /(mm|cm|in|pt|pc)\s*$/i.exec(String(v || '')); return m ? m[1].toLowerCase() : 'px'; }

  /**
   * Read an SVG (text) into a new document. Uses the browser to resolve CSS and transforms.
   * Returns { doc, warnings }.
   */
  B.fromSVG = function (text, opts) {
    opts = opts || {};
    var warnings = [];
    var meta = /<bloodflow:bgsi[^>]*>([A-Za-z0-9+/=\s]+)<\/bloodflow:bgsi>/.exec(text);
    if (meta && opts.useEmbedded !== false) {
      try {
        var raw = atob(meta[1].replace(/\s+/g, ''));
        var bytes = new Uint8Array(raw.length);
        for (var bi = 0; bi < raw.length; bi++) bytes[bi] = raw.charCodeAt(bi);
        return { doc: B.load(bytes).doc, warnings: ['Opened the BloodGraphics data stored inside this SVG.'] };
      } catch (e) { warnings.push('The BloodGraphics data inside this SVG could not be read; using the drawing.'); }
    }
    var parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    var svg = parsed.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || parsed.getElementsByTagName('parsererror').length) throw new Error('This SVG file could not be read');
    var host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:-100000px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden';
    var live = document.importNode(svg, true);
    host.appendChild(live);
    document.body.appendChild(host);
    try {
      var vb = (live.getAttribute('viewBox') || '').split(/[\s,]+/).map(parseFloat);
      var wAttr = live.getAttribute('width'), hAttr = live.getAttribute('height');
      var W = parseLen(wAttr) || (vb.length === 4 ? vb[2] : 300), H = parseLen(hAttr) || (vb.length === 4 ? vb[3] : 150);
      var doc = B.newDoc({ widthPx: W, heightPx: H, background: null, title: opts.title || 'Imported SVG' });
      doc.canvas.unit = unitOf(wAttr);
      var root = live.getCTM ? live.getCTM() : null;
      var rootInv = root ? G.inv([root.a, root.b, root.c, root.d, root.e, root.f]) : G.I();
      // map viewBox to document px
      var vbM = vb.length === 4 && vb[2] && vb[3] ? G.mul(G.scale(W / vb[2], H / vb[3]), G.translate(-vb[0], -vb[1])) : G.I();
      var layer = doc.layers[0];
      layer.name = 'Imported';
      var gradCache = {};
      function gradient(id) {
        if (gradCache[id] !== undefined) return gradCache[id];
        var el = live.querySelector('#' + CSS.escape(id));
        if (!el) return (gradCache[id] = null);
        var chain = [el], seen = 0;
        while (chain[chain.length - 1].getAttribute('href') || chain[chain.length - 1].getAttribute('xlink:href')) {
          var ref = (chain[chain.length - 1].getAttribute('href') || chain[chain.length - 1].getAttribute('xlink:href')).replace(/^#/, '');
          var next = live.querySelector('#' + CSS.escape(ref));
          if (!next || ++seen > 8) break;
          chain.push(next);
        }
        var attr = function (n, d) { for (var i = 0; i < chain.length; i++) { var a = chain[i].getAttribute(n); if (a !== null) return a; } return d; };
        var stopsEl = null;
        for (var j = 0; j < chain.length; j++) if (chain[j].querySelector('stop')) { stopsEl = chain[j]; break; }
        var stops = stopsEl ? Array.prototype.map.call(stopsEl.querySelectorAll('stop'), function (s) {
          var cs = getComputedStyle(s);
          var off = s.getAttribute('offset') || '0';
          var o = off.slice(-1) === '%' ? parseFloat(off) / 100 : parseFloat(off);
          var c = B.color(cs.stopColor || s.getAttribute('stop-color') || '#000');
          var a = parseFloat(cs.stopOpacity || s.getAttribute('stop-opacity') || '1');
          if (c && a < 1) c = c.slice(0, 7) + ('0' + Math.round(parseInt(c.slice(7, 9), 16) * a).toString(16)).slice(-2);
          return [isFinite(o) ? o : 0, c || '#000000ff'];
        }) : [];
        var units = attr('gradientUnits', 'objectBoundingBox') === 'userSpaceOnUse' ? 'user' : 'box';
        var frac = function (v, d) { if (v === null || v === undefined) return d; return String(v).slice(-1) === '%' ? parseFloat(v) / 100 : parseFloat(v); };
        var g = el.nodeName.toLowerCase().indexOf('radial') >= 0
          ? { type: 'radial', units: units, cx: frac(attr('cx'), 0.5), cy: frac(attr('cy'), 0.5), r: frac(attr('r'), 0.5), fx: frac(attr('fx'), frac(attr('cx'), 0.5)), fy: frac(attr('fy'), frac(attr('cy'), 0.5)), stops: stops }
          : { type: 'linear', units: units, x1: frac(attr('x1'), 0), y1: frac(attr('y1'), 0), x2: frac(attr('x2'), 1), y2: frac(attr('y2'), 0), stops: stops };
        if (attr('gradientTransform')) warnings.push('Some gradient transforms were simplified.');
        return (gradCache[id] = g);
      }
      function paint(v, opacity) {
        if (!v || v === 'none') return null;
        var m = /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(v);
        if (m) return gradient(m[1]);
        var c = B.color(v);
        if (c && opacity < 1) c = c.slice(0, 7) + ('0' + Math.round(parseInt(c.slice(7, 9), 16) * opacity).toString(16)).slice(-2);
        return c;
      }
      function styleOf(el) {
        var cs = getComputedStyle(el);
        var sw = parseLen(cs.strokeWidth) || 0;
        var dash = cs.strokeDasharray && cs.strokeDasharray !== 'none' ? cs.strokeDasharray.split(/[\s,]+/).map(function (x) { return parseLen(x) || 0; }) : null;
        return {
          fill: paint(cs.fill, parseFloat(cs.fillOpacity || '1')),
          stroke: paint(cs.stroke, parseFloat(cs.strokeOpacity || '1')),
          width: sw, cap: cs.strokeLinecap || 'butt', join: cs.strokeLinejoin || 'miter', miter: parseFloat(cs.strokeMiterlimit || '4'),
          dash: dash, opacity: parseFloat(cs.opacity || '1'), blend: cs.mixBlendMode && cs.mixBlendMode !== 'normal' ? cs.mixBlendMode : 'normal',
          rule: cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'
        };
      }
      function ctmOf(el) {
        var m = el.getCTM ? el.getCTM() : null;
        var mm = m ? [m.a, m.b, m.c, m.d, m.e, m.f] : G.I();
        return G.mul(vbM, G.mul(rootInv, mm));
      }
      function geomOf(el) {
        var n = el.nodeName.toLowerCase(), a = function (k) { return parseFloat(el.getAttribute(k) || '0'); };
        switch (n) {
          case 'path': return G.parseSvgD(el.getAttribute('d'));
          case 'rect': {
            var rx = parseFloat(el.getAttribute('rx') || el.getAttribute('ry') || '0') || 0;
            return rectNodes(a('x'), a('y'), a('width'), a('height'), rx);
          }
          case 'circle': return ellipseNodes(a('cx'), a('cy'), a('r'), a('r'));
          case 'ellipse': return ellipseNodes(a('cx'), a('cy'), a('rx'), a('ry'));
          case 'line': return [{ closed: false, nodes: [G.node(a('x1'), a('y1')), G.node(a('x2'), a('y2'))] }];
          case 'polyline': case 'polygon': {
            var nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(parseFloat);
            var nodes = [];
            for (var i = 0; i + 1 < nums.length; i += 2) nodes.push(G.node(nums[i], nums[i + 1]));
            return nodes.length ? [{ closed: n === 'polygon', nodes: nodes }] : [];
          }
        }
        return null;
      }
      var skipped = {};
      function walk(el, target) {
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
          var n = c.nodeName.toLowerCase();
          if (['defs', 'title', 'desc', 'metadata', 'style', 'script', 'clippath', 'mask', 'pattern', 'symbol', 'marker', 'lineargradient', 'radialgradient', 'filter'].indexOf(n) >= 0) continue;
          var cs = getComputedStyle(c);
          if (cs.display === 'none') continue;
          if (n === 'g' || n === 'a' || n === 'switch') {
            if (c.getAttribute('inkscape:groupmode') === 'layer' && target === layer.items && el === live) {
              var l = B.newLayer('vector', c.getAttribute('inkscape:label') || c.getAttribute('id') || 'Layer');
              doc.layers.push(l);
              walk(c, l.items);
            } else walk(c, target);
            continue;
          }
          if (n === 'use') {
            var href = (c.getAttribute('href') || c.getAttribute('xlink:href') || '').replace(/^#/, '');
            var ref = href && live.querySelector('#' + CSS.escape(href));
            if (ref) {
              var clone = ref.cloneNode(true);
              clone.removeAttribute('id');
              var gEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
              var tr = (c.getAttribute('transform') || '') + ' translate(' + (c.getAttribute('x') || 0) + ',' + (c.getAttribute('y') || 0) + ')';
              gEl.setAttribute('transform', tr);
              if (clone.nodeName.toLowerCase() === 'symbol') { while (clone.firstChild) gEl.appendChild(clone.firstChild); } else gEl.appendChild(clone);
              c.parentNode.insertBefore(gEl, c.nextSibling);
              walk({ firstElementChild: gEl }, target);
              gEl.remove();
            }
            continue;
          }
          if (n === 'text') {
            var tcs = getComputedStyle(c);
            target.push({
              id: B.nextId(doc), type: 'text', name: '', visible: true, tf: ctmOf(c), text: c.textContent.replace(/\s+/g, ' ').trim(),
              x: parseFloat(c.getAttribute('x') || '0') || 0, y: parseFloat(c.getAttribute('y') || '0') || 0,
              font: tcs.fontFamily || 'sans-serif', size: parseLen(tcs.fontSize) || 16, weight: parseInt(tcs.fontWeight, 10) || 400, italic: tcs.fontStyle === 'italic',
              align: tcs.textAnchor === 'middle' ? 'center' : tcs.textAnchor === 'end' ? 'right' : 'left', style: styleOf(c)
            });
            continue;
          }
          if (n === 'image') { skipped.image = (skipped.image || 0) + 1; continue; }
          var subs = geomOf(c);
          if (!subs) { skipped[n] = (skipped[n] || 0) + 1; continue; }
          if (!subs.length) continue;
          target.push({ id: B.nextId(doc), type: 'path', name: c.getAttribute('inkscape:label') || '', visible: true, tf: ctmOf(c), subs: subs, style: styleOf(c) });
        }
      }
      walk(live, layer.items);
      if (!layer.items.length && doc.layers.length > 1) doc.layers.shift();
      if (skipped.image) warnings.push(skipped.image + ' embedded picture(s) were left out. Convert pictures with Import › Convert a picture.');
      Object.keys(skipped).filter(function (k) { return k !== 'image'; }).forEach(function (k) { warnings.push('Skipped unsupported <' + k + '> elements.'); });
      return { doc: doc, warnings: warnings };
    } finally {
      host.remove();
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = B;
  root.BGSI = B;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
