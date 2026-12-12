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
 * item  = { id, type: 'path'|'rect'|'ellipse'|'polygon'|'star'|'line'|'text'|'group'|'mosaic'|'smooth',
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
 * smooth = a picture as smooth shapes (lib/smooth.js): triangles with corners on pixel centres
 *           whose colours blend inside them, so zooming in never shows a pixel:
 *           { type: 'smooth', w, h (source pixels), sm: { v, w, h, k, tol, alpha, nv, bits, res,
 *             corners } }; drawn from its pixels at 1:1 and below, as triangles above.
 * style = { fill, stroke, width, cap, join, miter, dash, opacity, blend, rule }
 * paint = '#rrggbbaa' | { type: 'linear'|'radial', units: 'box'|'user', x1,y1,x2,y2 | cx,cy,r,fx,fy,
 *           stops: [[offset, color]] }
 */
(function (root) {
  'use strict';
  var G = root.BGeom || (typeof require === 'function' ? require('./geom.js') : null);
  var BF = root.BFDoc || (typeof require === 'function' ? require('./bfdoc.js') : null);
  var SM = root.BSmooth || (typeof require === 'function' ? (function () { try { return require('./smooth.js'); } catch (e) { return null; } })() : null);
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

  // ------------------------------------------------------------------ zoom frames (infinite zoom)
  /*
   * A drawing goes on forever when zoomed in: past a zoom of FRAME_IN, what is drawn goes into a
   * frame, a document of its own whose unit is 1/FRAME of its parent's, placed at the whole
   * parent coordinates (ox, oy): parent point = (ox, oy) + frame point / FRAME. Frames hold
   * frames of their own, so every level keeps small numbers (no precision runs out however
   * deep). doc.frames = [{ ox, oy, doc }]; a frame reaches FRAME_REACH parent units around
   * its place.
   */
  B.FRAME = 4096;
  B.FRAME_REACH = 256;
  /** A new frame at whole parent coordinates, with the parent's drawing layers (empty). */
  B.newFrame = function (parent, ox, oy) {
    var doc = B.newDoc({ widthPx: 1, heightPx: 1, background: null });
    var layers = [];
    (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); else if (l.type === 'vector') layers.push(l); }); })(parent.layers);
    doc.layers = (layers.length ? layers : [B.newLayer('vector', 'Layer 1')]).map(function (l) {
      var c = B.newLayer('vector', l.name);
      ['visible', 'opacity', 'blend'].forEach(function (k) { if (l[k] !== undefined) c[k] = l[k]; });
      c.mirror = l.id; // the parent's layer it goes with
      return c;
    });
    doc.frames = [];
    return { ox: ox, oy: oy, doc: doc };
  };
  /** Does a frame (or anything under it) hold a drawing? */
  B.frameUsed = function (f) {
    var used = false;
    B.forEachItem(f.doc, function () { used = true; });
    return used || (f.doc.frames || []).some(B.frameUsed);
  };
  /** The frame of `doc` whose reach holds the parent point (x, y), nearest first, or null. */
  B.frameAt = function (doc, x, y) {
    var best = null, bd = Infinity;
    (doc.frames || []).forEach(function (f) {
      var d = Math.max(Math.abs(x - f.ox), Math.abs(y - f.oy));
      if (d < B.FRAME_REACH && d < bd) { bd = d; best = f; }
    });
    return best;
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
    if (it.type === 'mosaic' || it.type === 'smooth') return { subs: [], tf: it.tf || G.I(), style: it.style || {} };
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
  // (a mosaic never changes in place: its bounds are worked out once, by its point array)
  var mosaicBoundsCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  B.mosaicBounds = function (m) {
    var key = m && m.pts, c = mosaicBoundsCache && key ? mosaicBoundsCache.get(key) : null;
    if (c) return { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
    var bb = mosaicBoxes(m), b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (var i = 0; i < bb.length; i += 4) { if (bb[i] < b.x0) b.x0 = bb[i]; if (bb[i + 1] < b.y0) b.y0 = bb[i + 1]; if (bb[i + 2] > b.x1) b.x1 = bb[i + 2]; if (bb[i + 3] > b.y1) b.y1 = bb[i + 3]; }
    if (mosaicBoundsCache && key) mosaicBoundsCache.set(key, { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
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
    var cache = n <= 20000 && typeof Path2D !== 'undefined' ? m.__p2d : null;
    if (n <= 20000 && typeof Path2D !== 'undefined' && !cache) {
      cache = new Array(n);
      try { Object.defineProperty(m, '__p2d', { value: cache, configurable: true, writable: true }); } catch (e) { cache = null; }
    }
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
    if (it.type === 'mosaic') { drawMosaicItem(ctx, it, rc || {}); return; }
    if (it.type === 'smooth') { drawSmoothItem(ctx, it, rc || {}); return; }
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
  // (converted pictures, type mosaic, have their own cached pixels: see "big converted pictures")
  function exactItem(it) {
    if (!it.seam || it.type !== 'path' || (it.keys && it.keys.length) || it.bind) return false;
    var st = it.style || {};
    if (typeof st.fill !== 'string' || (st.stroke && st.width > 0) || (st.blend && st.blend !== 'normal')) return false;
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

  // ------------------------------------------------------------------ big converted pictures
  /*
   * A converted picture can have millions of shapes: drawing them all for every frame is far
   * too slow. So each one keeps, in memory only (never in the file):
   *   - its pixels as at 1:1 (each pixel takes the shape over its centre, as above), in tiles,
   *     with half-size, quarter-size … copies for zoomed-out views;
   *   - when zoomed in, its shapes drawn as vectors into tiles at power-of-two zooms (the
   *     pixels, enlarged, show until a tile is ready).
   * This work is done in short slices between frames, so the page never stops answering. A
   * view that passes rc.onRefine is called back whenever more of it is ready; without it
   * (export, print, previews) everything is made at once and drawn in full.
   * The caches belong to the shapes (m.colors), which are never changed in place: edits to the
   * rest of the document, moves and undo keep them.
   */
  var SMALL_MOSAIC = 3000;      // fewer shapes than this: simply drawn
  var RT = 1024;                // pixel tile size
  var VT = 512;                 // vector tile size (device px)
  var MAX_TILES = (root.navigator && root.navigator.deviceMemory && root.navigator.deviceMemory <= 4) ? 40 : 80;
  var SLICE_MS = 8;
  var LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  var mstates = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var active = [];              // pictures with work left
  var frameNo = 0;
  function now() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }

  function stateOf(m) {
    var st = mstates.get(m.colors);
    if (!st) {
      // bounds in one pass over the points (the boxes of every shape are not needed here)
      var P = m.pts, b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      if (m.__bb) b = B.mosaicBounds(m);
      else for (var q = 0; q < P.length; q += 2) { var px = P[q], py = P[q + 1]; if (px < b.x0) b.x0 = px; if (px > b.x1) b.x1 = px; if (py < b.y0) b.y0 = py; if (py > b.y1) b.y1 = py; }
      if (b.x0 === Infinity) b = { x0: 0, y0: 0, x1: 1, y1: 1 };
      var x0 = Math.floor(b.x0), y0 = Math.floor(b.y0);
      st = { m: m, n: m.colors.length, x0: x0, y0: y0, w: Math.max(1, Math.ceil(b.x1) - x0), h: Math.max(1, Math.ceil(b.y1) - y0),
        opaque: true, levels: null, build: null, index: null, tiles: new Map(), want: null, job: null, seen: 0, refine: [], gone: false };
      for (var i = 0; i < st.n; i++) { var a = m.colors[i] & 255; if (a !== 255 && a !== 0) { st.opaque = false; break; } }
      mstates.set(m.colors, st);
    }
    st.m = m;
    return st;
  }

  // ---- pixels of one shape (the same rule as BGeom.scanFill: pixel centres, non-zero winding)
  var FS = { cap: 0, rows: 0, lo: Infinity, hi: -1 }; // lo, hi: rows painted since they were last reset
  function fsGrow(n) {
    if (FS.cap >= n) return;
    var c = Math.max(n, FS.cap * 2, 256);
    FS.cap = c;
    FS.X0 = new Float64Array(c); FS.Y0 = new Float64Array(c); FS.DX = new Float64Array(c); FS.XS = new Float64Array(c);
    FS.DIR = new Int8Array(c); FS.R0 = new Int32Array(c); FS.R1 = new Int32Array(c); FS.ORD = new Int32Array(c); FS.ACT = new Int32Array(c);
  }
  /**
   * Paint shape s of mosaic m into W x H pixels (px32 / px8 views of one buffer); points are
   * moved by (ox, oy), then scaled by S (default 1). Opaque colours are written, others
   * blended over what is there.
   */
  function fillShape(m, s, W, H, ox, oy, px32, px8, S) {
    fillLoops(m, s, null, m.shapeLoops[s], m.shapeLoops[s + 1], W, H, ox, oy, px32, px8, S);
  }
  /** The same with only some loops of shape s: list[a..b) (or loops a..b when list is null). */
  function fillLoops(m, s, list, la, lb, W, H, ox, oy, px32, px8, S) {
    S = S || 1;
    var c = m.colors[s], A = c & 255;
    if (!A) return;
    var R = c >>> 24, Gc = (c >>> 16) & 255, Bc = (c >>> 8) & 255;
    var word = LE ? ((A << 24) | (Bc << 16) | (Gc << 8) | R) >>> 0 : c >>> 0;
    var p = m.pts, lp = m.loopPts, total = 0, li, l;
    for (li = la; li < lb; li++) { l = list ? list[li] : li; total += lp[l + 1] - lp[l]; }
    if (total < 3) return;
    fsGrow(total);
    var X0 = FS.X0, Y0 = FS.Y0, DX = FS.DX, XS = FS.XS, DIR = FS.DIR, R0 = FS.R0, R1 = FS.R1, ORD = FS.ORD, ACT = FS.ACT;
    var e = 0, first = H, last = -1, i;
    for (li = la; li < lb; li++) {
      l = list ? list[li] : li;
      var a = lp[l] * 2, b = lp[l + 1] * 2, n = (b - a) >> 1;
      for (i = 0; i < n; i++) {
        var j = i + 1 === n ? 0 : i + 1;
        var xa = (p[a + i * 2] + ox) * S, ya = (p[a + i * 2 + 1] + oy) * S, xb = (p[a + j * 2] + ox) * S, yb = (p[a + j * 2 + 1] + oy) * S, dir = 1;
        if (ya === yb) continue;
        if (ya > yb) { var t = xa; xa = xb; xb = t; t = ya; ya = yb; yb = t; dir = -1; }
        var r0 = Math.ceil(ya - 0.5), r1 = Math.ceil(yb - 0.5) - 1;
        if (r0 > r1 || r1 < 0 || r0 >= H) continue;
        if (r0 < 0) r0 = 0;
        if (r1 > H - 1) r1 = H - 1;
        X0[e] = xa; Y0[e] = ya; DX[e] = (xb - xa) / (yb - ya); DIR[e] = dir; R0[e] = r0; R1[e] = r1;
        if (r0 < first) first = r0;
        if (r1 > last) last = r1;
        e++;
      }
    }
    if (!e) return;
    if (first < FS.lo) FS.lo = first;
    if (last > FS.hi) FS.hi = last;
    var range = last - first + 2;
    if (FS.rows < range) { FS.rows = Math.max(range, FS.rows * 2, 256); FS.CNT = new Int32Array(FS.rows); }
    var CNT = FS.CNT;
    for (i = 0; i < range; i++) CNT[i] = 0;
    for (i = 0; i < e; i++) CNT[R0[i] - first + 1]++;
    for (i = 1; i < range; i++) CNT[i] += CNT[i - 1];
    for (i = 0; i < e; i++) ORD[CNT[R0[i] - first]++] = i;
    var next = 0, k = 0, sa = A / 255;
    for (var row = first; row <= last; row++) {
      while (next < e && R0[ORD[next]] === row) ACT[k++] = ORD[next++];
      var yc = row + 0.5, mm = 0;
      for (var q = 0; q < k; q++) {
        var ed = ACT[q];
        if (R1[ed] < row) continue;
        ACT[mm++] = ed;
        XS[ed] = X0[ed] + (yc - Y0[ed]) * DX[ed];
      }
      k = mm;
      for (var s2 = 1; s2 < k; s2++) {
        var v = ACT[s2], vx = XS[v], w = s2 - 1;
        while (w >= 0 && XS[ACT[w]] > vx) { ACT[w + 1] = ACT[w]; w--; }
        ACT[w + 1] = v;
      }
      var wind = 0, start = 0, base = row * W;
      for (var cI = 0; cI < k; cI++) {
        var ec = ACT[cI], was = wind !== 0;
        wind += DIR[ec];
        var on = wind !== 0;
        if (!was && on) start = XS[ec];
        else if (was && !on) {
          var xa0 = Math.ceil(start - 0.5), xa1 = Math.ceil(XS[ec] - 0.5);
          if (xa0 < 0) xa0 = 0;
          if (xa1 > W) xa1 = W;
          if (xa1 <= xa0) continue;
          if (A === 255) { for (var o = base + xa0, oe = base + xa1; o < oe; o++) px32[o] = word; continue; }
          for (var o2 = (base + xa0) * 4, e2 = (base + xa1) * 4; o2 < e2; o2 += 4) {
            var da = px8[o2 + 3] / 255, oa = sa + da * (1 - sa);
            if (!da) { px8[o2] = R; px8[o2 + 1] = Gc; px8[o2 + 2] = Bc; px8[o2 + 3] = A; continue; }
            px8[o2] = (R * sa + px8[o2] * da * (1 - sa)) / oa; px8[o2 + 1] = (Gc * sa + px8[o2 + 1] * da * (1 - sa)) / oa;
            px8[o2 + 2] = (Bc * sa + px8[o2 + 2] * da * (1 - sa)) / oa; px8[o2 + 3] = oa * 255;
          }
        }
      }
    }
  }
  B._fillShape = fillShape;

  /** Half-size copy of RGBA pixels (2 x 2 average, weighted by alpha). */
  function halve(src, w, h) {
    var w2 = Math.max(1, Math.ceil(w / 2)), h2 = Math.max(1, Math.ceil(h / 2)), out = new Uint8ClampedArray(w2 * h2 * 4);
    for (var y = 0; y < h2; y++) {
      var ya = y * 2, yb = Math.min(h - 1, ya + 1);
      for (var x = 0; x < w2; x++) {
        var xa = x * 2, xb = Math.min(w - 1, xa + 1);
        var i0 = (ya * w + xa) * 4, i1 = (ya * w + xb) * 4, i2 = (yb * w + xa) * 4, i3 = (yb * w + xb) * 4;
        var a0 = src[i0 + 3], a1 = src[i1 + 3], a2 = src[i2 + 3], a3 = src[i3 + 3], at = a0 + a1 + a2 + a3, o = (y * w2 + x) * 4;
        if (!at) continue;
        out[o] = (src[i0] * a0 + src[i1] * a1 + src[i2] * a2 + src[i3] * a3) / at;
        out[o + 1] = (src[i0 + 1] * a0 + src[i1 + 1] * a1 + src[i2 + 1] * a2 + src[i3 + 1] * a3) / at;
        out[o + 2] = (src[i0 + 2] * a0 + src[i1 + 2] * a1 + src[i2 + 2] * a2 + src[i3 + 2] * a3) / at;
        out[o + 3] = at / 4;
      }
    }
    return { px: out, w: w2, h: h2 };
  }
  B._halve = halve;

  function imageData(px, w, h) {
    if (typeof ImageData !== 'undefined') { try { return new ImageData(px, w, h); } catch (e) { /* older engines */ } }
    var c = makeCanvas(1, 1).getContext('2d').createImageData(w, h);
    c.data.set(px);
    return c;
  }
  /** One level of pixel tiles from RGBA pixels: { s, w, h, tiles: [{ x, y, w, h, img }] }. */
  function cutTiles(px, w, h, s, tiles) {
    var id = imageData(px, w, h), list = tiles || [];
    for (var y = 0, ti = 0; y < h; y += RT) {
      for (var x = 0; x < w; x += RT, ti++) {
        var tw = Math.min(RT, w - x), th = Math.min(RT, h - y), t = list[ti];
        if (!t) { var c = makeCanvas(tw, th); t = list[ti] = { x: x, y: y, w: tw, h: th, img: c, ctx: c.getContext('2d') }; }
        t.ctx.putImageData(id, -x, -y, x, y, tw, th);
      }
    }
    return { s: s, w: w, h: h, tiles: list };
  }
  /** Copy rows y0..y1 of the picture being made into its tiles (shown while it is made). */
  function uploadRows(st, y0, y1) {
    var bd = st.build;
    if (!bd.l0) bd.l0 = { s: 1, w: st.w, h: st.h, tiles: [] };
    var id = bd.id || (bd.id = imageData(bd.px8, st.w, st.h)), list = bd.l0.tiles;
    for (var y = 0, ti = 0; y < st.h; y += RT) {
      for (var x = 0; x < st.w; x += RT, ti++) {
        var tw = Math.min(RT, st.w - x), th = Math.min(RT, st.h - y);
        if (y + th <= y0 || y >= y1) continue;
        var t = list[ti];
        if (!t) { var c = makeCanvas(tw, th); t = list[ti] = { x: x, y: y, w: tw, h: th, img: c, ctx: c.getContext('2d') }; }
        var a = Math.max(y0, y), b = Math.min(y1, y + th);
        t.ctx.putImageData(id, -x, -y, x, a, tw, b - a);
      }
    }
  }

  // ---- making the pixels, a slice at a time
  function startBuild(st) {
    if (st.kind === 'smooth') {
      // a smooth picture's grid holds its pixels already: only the smaller copies are made
      var px = SM.pixels(st.sm, rtOf(st));
      if (st.sm.alpha) for (var i = 3; i < px.length; i += 4) if (!px[i]) { px[i - 3] = 0; px[i - 2] = 0; px[i - 1] = 0; }
      st.build = { next: st.n, px8: px, px32: new Uint32Array(px.buffer), low: st.h, high: 0, at: 0, l0: null, id: null, levels: null, phase: 0 };
      if (active.indexOf(st) < 0) active.push(st);
      return;
    }
    var buf = new ArrayBuffer(st.w * st.h * 4);
    st.build = { next: 0, px8: new Uint8ClampedArray(buf), px32: new Uint32Array(buf), low: st.h, high: 0, at: 0, l0: null, id: null, levels: null, phase: 0 };
    if (active.indexOf(st) < 0) active.push(st);
  }
  /** Work on the pixels until `until` (ms clock); true when they are done. */
  function stepBuild(st, until) {
    var bd = st.build, m = st.m, n = st.n, W = st.w, H = st.h, ox = -st.x0, oy = -st.y0;
    if (bd.phase === 0) {
      var s = bd.next;
      FS.lo = Infinity; FS.hi = -1;
      while (s < n) {
        fillShape(m, s, W, H, ox, oy, bd.px32, bd.px8);
        s++;
        if ((s & 255) === 0 && now() > until) break;
      }
      if (FS.hi >= 0) { if (FS.lo < bd.low) bd.low = FS.lo; if (FS.hi + 1 > bd.high) bd.high = FS.hi + 1; }
      bd.next = s;
      if (s < n) return false;
      bd.phase = 1;
      bd.levels = [cutTiles(bd.px8, W, H, 1, bd.l0 && bd.l0.tiles.length ? bd.l0.tiles : null)];
      bd.cur = { px: bd.px8, w: W, h: H };
    }
    // half-size copies down to about 256 px
    while (Math.max(bd.cur.w, bd.cur.h) > 256) {
      var hv = halve(bd.cur.px, bd.cur.w, bd.cur.h);
      bd.levels.push(cutTiles(hv.px, hv.w, hv.h, bd.levels[bd.levels.length - 1].s / 2));
      bd.cur = hv;
      if (now() > until) return false;
    }
    st.levels = bd.levels;
    st.build = null;
    return true;
  }
  /** The pixels of a picture now (made at once if needed): false when it has no area. */
  function ensureLevels(st) {
    if (st.levels) return true;
    if (!st.build) startBuild(st);
    while (!stepBuild(st, Infinity)) { /* until done */ }
    return true;
  }

  // ---- where the loops are: a grid of cells listing the loops over each (made in slices)
  /*
   * By loop, not by shape: one shape (one exact colour) can be spread over the whole picture,
   * while its loops are small. A tile draws only the loops over it; leaving out the others
   * does not change what is filled inside the tile (a loop only counts inside its own box).
   */
  function loopBox(P, lp, l, out) {
    var a = lp[l] * 2, b = lp[l + 1] * 2, x0 = P[a], y0 = P[a + 1], x1 = x0, y1 = y0;
    for (var i = a + 2; i < b; i += 2) { var x = P[i], y = P[i + 1]; if (x < x0) x0 = x; else if (x > x1) x1 = x; if (y < y0) y0 = y; else if (y > y1) y1 = y; }
    out[0] = x0; out[1] = y0; out[2] = x1; out[3] = y1;
  }
  function startIndex(st) {
    var C = 32, cols = Math.max(1, Math.ceil(st.w / C)), rows = Math.max(1, Math.ceil(st.h / C)), m = st.m, L = m.loopPts.length - 1;
    var owner = new Uint32Array(L);
    for (var s = 0; s < st.n; s++) for (var l = m.shapeLoops[s]; l < m.shapeLoops[s + 1]; l++) owner[l] = s;
    st.ixb = { C: C, cols: cols, rows: rows, L: L, owner: owner, start: new Uint32Array(cols * rows + 1), list: null, fill: null, l: 0, phase: 0 };
  }
  /** Work on the index until `until`; true when st.index is ready. */
  function stepIndex(st, until) {
    if (st.kind === 'smooth') { st.index = {}; st.ixb = null; return true; } // (its mesh is its own index)
    if (!st.ixb) { startIndex(st); if (until !== undefined && now() > until) return false; }
    var b = st.ixb, P = st.m.pts, lp = st.m.loopPts, C = b.C, cols = b.cols, rows = b.rows, x0 = st.x0, y0 = st.y0, L = b.L, bx = [0, 0, 0, 0], l, cx, cy;
    while (b.phase < 2) {
      for (l = b.l; l < L; l++) {
        loopBox(P, lp, l, bx);
        var a0 = Math.floor((bx[0] - x0) / C), a1 = Math.floor((bx[2] - x0) / C), b0 = Math.floor((bx[1] - y0) / C), b1 = Math.floor((bx[3] - y0) / C);
        if (a0 < 0) a0 = 0; if (a1 > cols - 1) a1 = cols - 1; if (b0 < 0) b0 = 0; if (b1 > rows - 1) b1 = rows - 1;
        if (b.phase === 0) { for (cy = b0; cy <= b1; cy++) for (cx = a0; cx <= a1; cx++) b.start[cy * cols + cx + 1]++; }
        else { for (cy = b0; cy <= b1; cy++) for (cx = a0; cx <= a1; cx++) b.list[b.fill[cy * cols + cx]++] = l; }
        if ((l & 8191) === 8191 && until !== undefined && now() > until) { b.l = l + 1; return false; }
      }
      b.l = 0;
      if (b.phase === 0) {
        for (var i = 1; i <= cols * rows; i++) b.start[i] += b.start[i - 1];
        b.fill = b.start.slice(0, cols * rows);
        b.list = new Uint32Array(b.start[cols * rows]);
      }
      b.phase++;
    }
    st.index = { C: C, cols: cols, rows: rows, start: b.start, list: b.list, owner: b.owner, stamp: new Uint32Array(L), mark: 0 };
    st.ixb = null;
    return true;
  }
  function buildIndex(st) { stepIndex(st); }
  /**
   * The loops over the box (mosaic space), grouped by shape in drawing order:
   * { shapes, from (per shape: its first entry in loops; one more at the end), loops }.
   */
  function shapesIn(st, x0, y0, x1, y1) {
    if (!st.index) buildIndex(st);
    var ix = st.index, C = ix.C, P = st.m.pts, lp = st.m.loopPts, found = [], bx = [0, 0, 0, 0];
    var a0 = Math.max(0, Math.floor((x0 - st.x0) / C)), a1 = Math.min(ix.cols - 1, Math.floor((x1 - st.x0) / C));
    var b0 = Math.max(0, Math.floor((y0 - st.y0) / C)), b1 = Math.min(ix.rows - 1, Math.floor((y1 - st.y0) / C));
    var mark = ++ix.mark;
    if (mark >= 4294967295) { ix.stamp.fill(0); mark = ix.mark = 1; }
    for (var cy = b0; cy <= b1; cy++) {
      for (var cx = a0; cx <= a1; cx++) {
        var c = cy * ix.cols + cx;
        for (var k = ix.start[c]; k < ix.start[c + 1]; k++) {
          var l = ix.list[k];
          if (ix.stamp[l] === mark) continue;
          ix.stamp[l] = mark;
          loopBox(P, lp, l, bx);
          if (bx[2] < x0 || bx[0] > x1 || bx[3] < y0 || bx[1] > y1) continue;
          found.push(l);
        }
      }
    }
    var loops = Uint32Array.from(found);
    loops.sort(); // loops of a shape are stored together, shapes in order: this groups them
    var shapes = [], from = [];
    for (var i = 0; i < loops.length; i++) {
      var sh = ix.owner[loops[i]];
      if (!shapes.length || shapes[shapes.length - 1] !== sh) { shapes.push(sh); from.push(i); }
    }
    from.push(loops.length);
    return { shapes: shapes, from: from, loops: loops, count: shapes.length };
  }

  // ---- vector tiles
  function tileKey(z, tx, ty) { return z + ':' + tx + ':' + ty; }
  var allTiles = [];            // every cached tile, for the memory limit
  function keepTile(st, t) {
    st.tiles.set(tileKey(t.z, t.tx, t.ty), t);
    t.st = st;
    allTiles.push(t);
    if (allTiles.length > MAX_TILES) {
      allTiles.sort(function (a, b) { return a.used - b.used; });
      while (allTiles.length > MAX_TILES) { var o = allTiles.shift(); o.st.tiles.delete(tileKey(o.z, o.tx, o.ty)); }
    }
  }
  /*
   * A tile with many loops (zoomed in a little on a detailed photo) is drawn here in the
   * script: each shape is filled at twice the tile's resolution (sample points, no blending
   * at the edges: shapes that share an edge never both take a point and never leave a gap),
   * then halved, which smooths the edges. That is several times faster than the canvas for
   * thousands of tiny loops. Tiles with fewer loops are drawn with the canvas (finest edges).
   */
  var SOFT_MIN = 1500;
  /** Start drawing a tile: the shapes over it, then the canvas or the samples. */
  function startTile(st, z, tx, ty) {
    var span = VT / z, mx0 = st.x0 + tx * span, my0 = st.y0 + ty * span, pad = 2 / z;
    if (st.kind === 'smooth') {
      var sbuf = new Uint8ClampedArray(VT * VT * 4);
      return { z: z, tx: tx, ty: ty, img: null, used: frameNo, mx0: mx0, my0: my0, sbuf: sbuf, render: SM.render(st.sm, rtOf(st), z, mx0, my0, VT, VT, sbuf) };
    }
    var list = shapesIn(st, mx0 - pad, my0 - pad, mx0 + span + pad, my0 + span + pad);
    var job = { z: z, tx: tx, ty: ty, img: null, ctx: null, list: list, i: 0, pass: 1, used: frameNo, mx0: mx0, my0: my0 };
    if (list.loops.length >= (B.softMin === undefined ? SOFT_MIN : B.softMin)) {
      var size = VT * 2, buf = new ArrayBuffer(size * size * 4);
      job.soft = { size: size, px8: new Uint8ClampedArray(buf), px32: new Uint32Array(buf) };
      return job;
    }
    var c = makeCanvas(VT, VT), x = c.getContext('2d');
    x.setTransform(z, 0, 0, z, -mx0 * z, -my0 * z);
    // the smooth edges leave hairline gaps where shapes meet: their own pixels underneath fill
    // those (opaque pictures); see-through ones get outlines like the plain drawing
    var under = st.opaque && st.levels;
    if (under) {
      x.imageSmoothingEnabled = false;
      st.levels[0].tiles.forEach(function (t) {
        var ax = st.x0 + t.x, ay = st.y0 + t.y;
        if (ax > mx0 + span || ax + t.w < mx0 || ay > my0 + span || ay + t.h < my0) return;
        x.drawImage(t.img, ax, ay, t.w, t.h);
      });
    }
    job.img = c; job.ctx = x; job.pass = under ? 1 : 0;
    return job;
  }
  function traceLoops(ctx, m, loops, a, b) {
    var p = m.pts;
    for (var i = a; i < b; i++) {
      var l = loops[i], s = m.loopPts[l] * 2, e = m.loopPts[l + 1] * 2;
      ctx.moveTo(p[s], p[s + 1]);
      for (var k = s + 2; k < e; k += 2) ctx.lineTo(p[k], p[k + 1]);
      ctx.closePath();
    }
  }
  function stepTile(st, job, until) {
    if (job.render) {
      if (!job.render.step(until)) return false;
      var sc = makeCanvas(VT, VT);
      sc.getContext('2d').putImageData(imageData(job.sbuf, VT, VT), 0, 0);
      job.img = sc; job.render = null; job.sbuf = null;
      return true;
    }
    var m = st.m, list = job.list, n = list.count, sh = list.shapes, fr = list.from, lo = list.loops, s, i;
    if (job.soft) {
      var sf = job.soft, S = job.z * 2;
      for (i = job.i; i < n; i++) {
        fillLoops(m, sh[i], lo, fr[i], fr[i + 1], sf.size, sf.size, -job.mx0, -job.my0, sf.px32, sf.px8, S);
        if ((i & 255) === 255 && now() > until) { job.i = i + 1; return false; }
      }
      var hv = halve(sf.px8, sf.size, sf.size), c = makeCanvas(VT, VT);
      c.getContext('2d').putImageData(imageData(hv.px, hv.w, hv.h), 0, 0);
      job.img = c; job.soft = null; job.list = null;
      return true;
    }
    var x = job.ctx;
    if (job.pass === 0) { // outlines under the fills
      x.lineWidth = 1.2 / job.z;
      x.lineJoin = 'round';
      for (i = job.i; i < n; i++) {
        s = sh[i];
        if ((m.colors[s] & 255) === 255) { x.strokeStyle = packedCss(m.colors[s]); x.beginPath(); traceLoops(x, m, lo, fr[i], fr[i + 1]); x.stroke(); }
        if ((i & 63) === 63 && now() > until) { job.i = i + 1; return false; }
      }
      job.pass = 1; job.i = 0;
    }
    for (i = job.i; i < n; i++) {
      s = sh[i];
      if (m.colors[s] & 255) { x.fillStyle = packedCss(m.colors[s]); x.beginPath(); traceLoops(x, m, lo, fr[i], fr[i + 1]); x.fill('nonzero'); }
      if (((i & 63) === 63 || fr[i + 1] - fr[i] > 64) && now() > until) { job.i = i + 1; return false; }
    }
    job.ctx = null; job.list = null;
    return true;
  }

  // ---- the slices
  var refineQueue = [], refineTimer = 0;
  function notify(st) {
    st.refine.forEach(function (fn) { if (refineQueue.indexOf(fn) < 0) refineQueue.push(fn); });
    if (refineTimer || !refineQueue.length) return;
    var go = function () { refineTimer = 0; var q = refineQueue; refineQueue = []; q.forEach(function (fn) { try { fn(); } catch (e) { /* the view is gone */ } }); };
    refineTimer = root.requestAnimationFrame ? root.requestAnimationFrame(go) : setTimeout(go, 16);
  }
  var slicePending = false, channel = null;
  function schedule() {
    if (slicePending) return;
    slicePending = true;
    if (typeof MessageChannel !== 'undefined') {
      if (!channel) { channel = new MessageChannel(); channel.port1.onmessage = runSlice; }
      channel.port2.postMessage(0);
    } else setTimeout(runSlice, 0);
  }
  function hasWork(st) { return !!(st.build || st.job || st.ixb || (st.want && st.want.list.length)); }
  function runSlice() {
    if (B.debug) { var d0 = now(); runSlice2(); B.debug.push(['slice', Math.round(now() - d0), B.debug.phase]); return; }
    runSlice2();
  }
  function runSlice2() {
    slicePending = false;
    var t0 = now(), until = t0 + SLICE_MS;
    active = active.filter(function (st) { return !st.gone && hasWork(st); });
    // the most recently drawn picture first; pictures not drawn for a while after it wait, and
    // after half a minute give back the memory of their unfinished work
    var list = workList();
    active.forEach(function (st) {
      if (list.indexOf(st) < 0 && list.length && list[0].seen - st.seen > 30000) { st.build = null; st.job = null; st.ixb = null; st.want = null; }
    });
    for (var i = 0; i < list.length && now() < until; i++) {
      var st = list[i];
      if (st.build) {
        if (B.debug) B.debug.phase = 'build' + st.build.phase;
        if (stepBuild(st, until)) notify(st);
        else if (st.build && st.build.phase === 0 && st.build.high > st.build.low && now() - (st.build.at || 0) > 120) {
          // show what is made so far
          uploadRows(st, st.build.low, st.build.high);
          st.build.low = st.h; st.build.high = 0; st.build.at = now();
          notify(st);
        }
        continue;
      }
      while (now() < until) {
        if (!st.job) {
          var w = st.want;
          if (!w || !w.list.length) break;
          if (B.debug) B.debug.phase = 'index';
          if (!st.index && !stepIndex(st, until)) break;
          var next = w.list.shift();
          if (st.tiles.has(tileKey(w.z, next[0], next[1]))) continue;
          st.job = startTile(st, w.z, next[0], next[1]);
        }
        if (B.debug) B.debug.phase = 'tile ' + (st.job.soft ? 'soft' : 'canvas') + ' z' + st.job.z + ' n' + (st.job.list ? st.job.list.count : '-');
        if (stepTile(st, st.job, until)) { keepTile(st, st.job); st.job = null; notify(st); }
      }
    }
    if (workList().length) schedule();
  }
  function workList() {
    var list = active.filter(function (st) { return !st.gone && hasWork(st); }).sort(function (a, b) { return b.seen - a.seen; });
    var newest = list.length ? list[0].seen : 0;
    return list.filter(function (st) { return newest - st.seen < 1500; });
  }

  // ---- drawing
  /** Largest stretch of a transform (device px per unit). */
  function stretch(M) { return Math.max(Math.hypot(M.a, M.b), Math.hypot(M.c, M.d)); }
  function axisAligned(M) { return Math.abs(M.b) < 1e-9 && Math.abs(M.c) < 1e-9 && M.a > 0 && M.d > 0; }
  /** Draw an image over the box x0..x1, y0..y1 (mosaic space) without seams between neighbours. */
  function putTile(ctx, M, img, x0, y0, x1, y1, smooth, sx, sy, sw, sh) {
    if (axisAligned(M)) {
      var X0 = Math.round(M.a * x0 + M.e), Y0 = Math.round(M.d * y0 + M.f), X1 = Math.round(M.a * x1 + M.e), Y1 = Math.round(M.d * y1 + M.f);
      if (X1 <= X0 || Y1 <= Y0) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = smooth;
      if (sw) ctx.drawImage(img, sx, sy, sw, sh, X0, Y0, X1 - X0, Y1 - Y0);
      else ctx.drawImage(img, X0, Y0, X1 - X0, Y1 - Y0);
      return;
    }
    ctx.setTransform(M.a, M.b, M.c, M.d, M.e, M.f);
    ctx.imageSmoothingEnabled = true;
    var e = 0.6 / stretch(M); // a little overlap hides the seams of turned tiles
    if (sw) ctx.drawImage(img, sx, sy, sw, sh, x0, y0, x1 - x0 + e, y1 - y0 + e);
    else ctx.drawImage(img, x0, y0, x1 - x0 + e, y1 - y0 + e);
  }
  function drawLevel(ctx, st, M, lv, vb, smooth) {
    var f = 1 / lv.s;
    for (var i = 0; i < lv.tiles.length; i++) {
      var t = lv.tiles[i];
      if (!t) continue;
      var x0 = st.x0 + t.x * f, y0 = st.y0 + t.y * f, x1 = st.x0 + Math.min(st.w, (t.x + t.w) * f), y1 = st.y0 + Math.min(st.h, (t.y + t.h) * f);
      if (vb && (x1 < vb.x0 || x0 > vb.x1 || y1 < vb.y0 || y0 > vb.y1)) continue;
      putTile(ctx, M, t.img, x0, y0, x1, y1, smooth);
    }
  }
  /** The pixels, at the level that suits the zoom k (device px per mosaic px). */
  function drawPixels(ctx, st, M, k, vb, exact) {
    var levels = st.levels;
    if (!levels) { if (st.build && st.build.l0) drawLevel(ctx, st, M, st.build.l0, vb, !exact); return; }
    var i = 0;
    while (i + 1 < levels.length && levels[i + 1].s >= k * 0.999) i++;
    try { ctx.imageSmoothingQuality = k < 1 ? 'high' : 'low'; } catch (e) { /* older engines */ }
    drawLevel(ctx, st, M, levels[i], vb, !exact);
  }
  /** Level-0 pixels over the box x0..x1, y0..y1 only (smoothly enlarged). */
  function drawPixelsIn(ctx, st, M, x0, y0, x1, y1) {
    var lv = st.levels ? st.levels[0] : st.build && st.build.l0;
    if (!lv) return;
    for (var i = 0; i < lv.tiles.length; i++) {
      var t = lv.tiles[i];
      if (!t) continue;
      var ax = st.x0 + t.x, ay = st.y0 + t.y;
      var ix0 = Math.max(x0, ax), iy0 = Math.max(y0, ay), ix1 = Math.min(x1, ax + t.w), iy1 = Math.min(y1, ay + t.h);
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      putTile(ctx, M, t.img, ix0, iy0, ix1, iy1, true, ix0 - ax, iy0 - ay, ix1 - ix0, iy1 - iy0);
    }
  }
  /**
   * Zoomed in: every tile place is drawn once (so see-through pictures and opacity stay right):
   * its vector tile, or else the half-zoom tile, the double-zoom tiles, or the pixels enlarged.
   * Returns the tile places still to be made.
   */
  function drawZoomed(ctx, st, M, z, vb) {
    var span = VT / z, cols = Math.ceil(st.w / span), rows = Math.ceil(st.h / span), missing = [];
    var tx0 = Math.max(0, Math.floor((vb.x0 - st.x0) / span)), tx1 = Math.min(cols - 1, Math.floor((vb.x1 - st.x0) / span));
    var ty0 = Math.max(0, Math.floor((vb.y0 - st.y0) / span)), ty1 = Math.min(rows - 1, Math.floor((vb.y1 - st.y0) / span));
    var X1 = st.x0 + st.w, Y1 = st.y0 + st.h;
    for (var ty = ty0; ty <= ty1; ty++) {
      for (var tx = tx0; tx <= tx1; tx++) {
        var x0 = st.x0 + tx * span, y0 = st.y0 + ty * span, x1 = Math.min(X1, x0 + span), y1 = Math.min(Y1, y0 + span);
        var t = st.tiles.get(tileKey(z, tx, ty));
        if (t) { t.used = frameNo; putTile(ctx, M, t.img, x0, y0, x1, y1, true, 0, 0, (x1 - x0) * z, (y1 - y0) * z); continue; }
        missing.push([tx, ty]);
        var p = z > 2 && st.tiles.get(tileKey(z / 2, tx >> 1, ty >> 1));
        if (p) {
          var h = z / 2, px0 = st.x0 + (tx >> 1) * span * 2, py0 = st.y0 + (ty >> 1) * span * 2;
          p.used = frameNo;
          putTile(ctx, M, p.img, x0, y0, x1, y1, true, (x0 - px0) * h, (y0 - py0) * h, (x1 - x0) * h, (y1 - y0) * h);
          continue;
        }
        var kids = [], all = true, hs = span / 2;
        for (var j = 0; j < 2 && all; j++) {
          for (var i = 0; i < 2; i++) {
            var cx0 = x0 + i * hs, cy0 = y0 + j * hs;
            if (cx0 >= X1 || cy0 >= Y1) continue;
            var c = st.tiles.get(tileKey(z * 2, tx * 2 + i, ty * 2 + j));
            if (!c) { all = false; break; }
            kids.push([c, cx0, cy0, Math.min(X1, cx0 + hs), Math.min(Y1, cy0 + hs)]);
          }
        }
        if (all && kids.length) {
          kids.forEach(function (q) { q[0].used = frameNo; putTile(ctx, M, q[0].img, q[1], q[2], q[3], q[4], true, 0, 0, (q[3] - q[1]) * z * 2, (q[4] - q[2]) * z * 2); });
          continue;
        }
        drawPixelsIn(ctx, st, M, x0, y0, x1, y1);
      }
    }
    return missing;
  }

  /**
   * Small drawings (thumbnails, file previews) without making the full-size pixels: the shapes
   * are sampled straight at about twice the size needed (kept for the next small drawing).
   */
  function drawSmall(ctx, st, M, k, box) {
    var S = 1;
    while (S / 2 >= k * 2 && S > 1 / 64) S /= 2;
    var sm = st.small;
    if (st.kind === 'smooth' && (!sm || sm.S !== S)) {
      var r = SM.small(st.sm, rtOf(st), S), sc = makeCanvas(r.w, r.h);
      sc.getContext('2d').putImageData(imageData(r.px, r.w, r.h), 0, 0);
      sm = st.small = { S: 1 / r.f, img: sc, w: r.w, h: r.h };
      S = sm.S;
    }
    if (!sm || sm.S !== S) {
      var w = Math.max(1, Math.ceil(st.w * S)), h = Math.max(1, Math.ceil(st.h * S)), buf = new ArrayBuffer(w * h * 4);
      var px8 = new Uint8ClampedArray(buf), px32 = new Uint32Array(buf);
      for (var s = 0; s < st.n; s++) fillShape(st.m, s, w, h, -st.x0, -st.y0, px32, px8, S);
      var c = makeCanvas(w, h);
      c.getContext('2d').putImageData(imageData(px8, w, h), 0, 0);
      sm = st.small = { S: S, img: c, w: w, h: h };
    }
    try { ctx.imageSmoothingQuality = 'high'; } catch (e) { /* older engines */ }
    putTile(ctx, M, sm.img, st.x0, st.y0, st.x0 + sm.w / S, st.y0 + sm.h / S, true);
  }

  /** Draw a converted picture (see above). */
  function drawMosaicItem(ctx, it, rc) {
    var m = it.m;
    if (!m || !m.colors || !m.colors.length) return;
    if (!mstates || !ctx.getTransform || rc.fast === false) { drawMosaic(ctx, it, rc); return; }
    ctx.save();
    if (it.tf) ctx.transform(it.tf[0], it.tf[1], it.tf[2], it.tf[3], it.tf[4], it.tf[5]);
    var M = ctx.getTransform(), k = stretch(M), small = m.colors.length < SMALL_MOSAIC;
    // zoomed in: all the vectors at once for exports and small pictures, tiles for big ones in views
    if (k > 1.0001 && (!rc.onRefine || small)) { ctx.restore(); drawMosaic(ctx, it, rc); return; }
    var sty = it.style || {};
    if (sty.opacity !== undefined && sty.opacity < 1) ctx.globalAlpha *= Math.max(0, sty.opacity);
    if (sty.blend && sty.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[sty.blend] || 'source-over';
    var st = stateOf(m), vb = visibleBox(ctx);
    st.seen = now();
    st.gone = false;
    frameNo++;
    if (rc.onRefine && st.refine.indexOf(rc.onRefine) < 0) { st.refine.push(rc.onRefine); if (st.refine.length > 4) st.refine.shift(); }
    var box = { x0: st.x0, y0: st.y0, x1: st.x0 + st.w, y1: st.y0 + st.h };
    if (vb) box = { x0: Math.max(box.x0, vb.x0), y0: Math.max(box.y0, vb.y0), x1: Math.min(box.x1, vb.x1), y1: Math.min(box.y1, vb.y1) };
    if (box.x1 <= box.x0 || box.y1 <= box.y0) { ctx.restore(); return; }
    if (!st.levels && !rc.onRefine && k < 0.5 && !small) { drawSmall(ctx, st, M, k, box); ctx.restore(); return; } // thumbnails, previews
    if (!st.levels) {
      if (!rc.onRefine || st.n < 60000) ensureLevels(st); // (quick for smaller pictures: no half-made frame)
      else if (!st.build) startBuild(st);
    }
    var exact = rc.exact !== false && Math.abs(k - 1) < 1e-4 && B.pixelAligned(M);
    if (k <= 1.0001) {
      drawPixels(ctx, st, M, k, box, exact);
    } else {
      var z = 2;
      while (z < k * 0.999 && z < 4096) z *= 2;
      var missing = drawZoomed(ctx, st, M, z, box);
      // nearest the middle of the view first
      var span = VT / z, cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
      missing.sort(function (a, b) {
        var da = Math.hypot(st.x0 + (a[0] + 0.5) * span - cx, st.y0 + (a[1] + 0.5) * span - cy), db = Math.hypot(st.x0 + (b[0] + 0.5) * span - cx, st.y0 + (b[1] + 0.5) * span - cy);
        return da - db;
      });
      if (st.job && (st.job.z !== z || !missing.some(function (t) { return t[0] === st.job.tx && t[1] === st.job.ty; }))) st.job = null; // no longer wanted
      if (st.job) missing = missing.filter(function (t) { return t[0] !== st.job.tx || t[1] !== st.job.ty; });
      st.want = { z: z, list: missing };
      if (missing.length && active.indexOf(st) < 0) active.push(st);
    }
    ctx.restore();
    if (hasWork(st)) schedule();
  }

  // ---- pictures as smooth shapes (lib/smooth.js)
  var sstates = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var rts = typeof WeakMap !== 'undefined' ? new WeakMap() : null; // sm -> its grid (made from the file once)
  function rtOf(st) {
    if (!st.rt) { st.rt = rts.get(st.sm.bits); if (!st.rt) { st.rt = SM.decode(st.sm); rts.set(st.sm.bits, st.rt); } }
    return st.rt;
  }
  function smoothState(sm) {
    var st = sstates.get(sm.bits);
    if (!st) {
      st = { kind: 'smooth', sm: sm, rt: null, n: 1, x0: 0, y0: 0, w: sm.w, h: sm.h, opaque: !sm.alpha, levels: null, build: null, index: {},
        tiles: new Map(), want: null, job: null, seen: 0, refine: [], gone: false };
      sstates.set(sm.bits, st);
    }
    st.sm = sm;
    return st;
  }
  /** Give a smooth picture its grid when it is already known (made by the converter or a worker). */
  B.attachSmooth = function (sm, rt) {
    if (!rts || !sm || !rt || !rt.ring) return;
    if (rt.far && !(rt.far instanceof Map)) { var f = new Map(), a = rt.far; for (var i = 0; i + 1 < a.length; i += 2) f.set(a[i], a[i + 1]); rt.far = f; }
    if (!rt.far) rt.far = new Map();
    rts.set(sm.bits, rt);
  };
  /** The grid of a smooth picture, made now if needed. */
  B.smoothGrid = function (sm) { return rtOf(smoothState(sm)); };
  /** A smooth picture item from a converter result { width, height, sm, rt }. */
  B.smoothFrom = function (doc, res, scale, name) {
    if (res.rt) B.attachSmooth(res.sm, res.rt);
    var it = { id: B.nextId(doc), type: 'smooth', name: name || 'Smooth picture', visible: true, w: res.width, h: res.height, sm: res.sm };
    if (scale && scale !== 1) it.tf = G.scale(scale, scale);
    return it;
  };
  /** Colour at a point of a smooth picture (its own px), as '#rrggbbaa', or null outside. */
  B.smoothColorAt = function (sm, x, y) {
    if (x < 0 || y < 0 || x >= sm.w || y >= sm.h) return null;
    var rt = B.smoothGrid(sm), o = ((Math.floor(y) + 1) * (sm.w + 2) + Math.floor(x) + 1) * 4, r = rt.ring, hx = function (n) { return (n < 16 ? '0' : '') + n.toString(16); };
    return '#' + hx(r[o]) + hx(r[o + 1]) + hx(r[o + 2]) + hx(r[o + 3]);
  };
  /** Exports and other drawings without a live view, zoomed in: the triangles at the zoom, at once. */
  function drawSmoothDirect(ctx, st, M, k, box) {
    var x0 = Math.max(0, Math.floor(box.x0)), y0 = Math.max(0, Math.floor(box.y0)), x1 = Math.min(st.w, Math.ceil(box.x1)), y1 = Math.min(st.h, Math.ceil(box.y1));
    if (x1 <= x0 || y1 <= y0) return;
    var z = Math.min(k, 64), step = Math.max(1, Math.floor(2048 / z)); // pieces of up to 2048 device px
    for (var py = y0; py < y1; py += step) {
      for (var px = x0; px < x1; px += step) {
        var pw = Math.min(step, x1 - px), ph = Math.min(step, y1 - py), W = Math.ceil(pw * z), H = Math.ceil(ph * z);
        var buf = new Uint8ClampedArray(W * H * 4);
        SM.render(st.sm, rtOf(st), z, px, py, W, H, buf).step(Infinity);
        var c = makeCanvas(W, H);
        c.getContext('2d').putImageData(imageData(buf, W, H), 0, 0);
        putTile(ctx, M, c, px, py, px + W / z, py + H / z, true);
      }
    }
  }
  /** Draw a smooth picture: its pixels up to 1:1, its triangles (in tiles for live views) above. */
  function drawSmoothItem(ctx, it, rc) {
    var sm = it.sm;
    if (!sm || !SM || !sstates || !ctx.getTransform) return;
    ctx.save();
    if (it.tf) ctx.transform(it.tf[0], it.tf[1], it.tf[2], it.tf[3], it.tf[4], it.tf[5]);
    var M = ctx.getTransform(), k = stretch(M);
    var sty = it.style || {};
    if (sty.opacity !== undefined && sty.opacity < 1) ctx.globalAlpha *= Math.max(0, sty.opacity);
    if (sty.blend && sty.blend !== 'normal') ctx.globalCompositeOperation = BLENDS[sty.blend] || 'source-over';
    var st = smoothState(sm), vb = visibleBox(ctx);
    st.seen = now();
    st.gone = false;
    frameNo++;
    if (rc.onRefine && st.refine.indexOf(rc.onRefine) < 0) { st.refine.push(rc.onRefine); if (st.refine.length > 4) st.refine.shift(); }
    var box = { x0: 0, y0: 0, x1: st.w, y1: st.h };
    if (vb) box = { x0: Math.max(box.x0, vb.x0), y0: Math.max(box.y0, vb.y0), x1: Math.min(box.x1, vb.x1), y1: Math.min(box.y1, vb.y1) };
    if (box.x1 <= box.x0 || box.y1 <= box.y0) { ctx.restore(); return; }
    if (!st.levels && !rc.onRefine && k < 0.5) { drawSmall(ctx, st, M, k, box); ctx.restore(); return; } // thumbnails, previews
    if (k > 1.0001 && !rc.onRefine) { drawSmoothDirect(ctx, st, M, k, box); ctx.restore(); return; }
    if (!st.levels) ensureLevels(st);
    var exact = rc.exact !== false && Math.abs(k - 1) < 1e-4 && B.pixelAligned(M);
    if (k <= 1.0001) drawPixels(ctx, st, M, k, box, exact);
    else {
      var z = 2;
      while (z < k * 0.999 && z < 4096) z *= 2;
      var missing = drawZoomed(ctx, st, M, z, box);
      var span = VT / z, cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
      missing.sort(function (a, b) {
        var da = Math.hypot((a[0] + 0.5) * span - cx, (a[1] + 0.5) * span - cy), db = Math.hypot((b[0] + 0.5) * span - cx, (b[1] + 0.5) * span - cy);
        return da - db;
      });
      if (st.job && (st.job.z !== z || !missing.some(function (t) { return t[0] === st.job.tx && t[1] === st.job.ty; }))) st.job = null;
      if (st.job) missing = missing.filter(function (t) { return t[0] !== st.job.tx || t[1] !== st.job.ty; });
      st.want = { z: z, list: missing };
      if (missing.length && active.indexOf(st) < 0) active.push(st);
    }
    ctx.restore();
    if (hasWork(st)) schedule();
  }

  /**
   * Give a converted picture its 1:1 pixels when they are already known (a conversion that is
   * identical at 1:1: the pixels of the picture itself), so they need not be made again.
   * img: { width, height, data (RGBA) } covering the mosaic from (0, 0). False if it does not fit.
   */
  B.seedPixels = function (m, img) {
    if (!mstates || !m || !m.colors || !m.colors.length || !img || !img.data) return false;
    var st = stateOf(m);
    if (st.levels) return true;
    if (st.x0 !== 0 || st.y0 !== 0 || st.w !== img.width || st.h !== img.height) return false;
    var px = new Uint8ClampedArray(img.data.length);
    px.set(img.data);
    for (var i = 3; i < px.length; i += 4) if (!px[i]) { px[i - 3] = 0; px[i - 2] = 0; px[i - 1] = 0; } // as the shapes draw them
    st.build = { next: st.n, px8: px, px32: new Uint32Array(px.buffer), low: st.h, high: 0, at: 0, l0: null, id: null, levels: null, phase: 0 };
    while (!stepBuild(st, Infinity)) { /* half-size copies */ }
    return true;
  };

  /**
   * Forget the cached pixels and tiles of a document's pictures (a viewer moving on to another
   * file frees the memory at once instead of waiting for it to be collected).
   */
  B.forget = function (doc) {
    B.forEachItem(doc, function (it) {
      var st = null;
      if (it.type === 'smooth' && it.sm && sstates) { st = sstates.get(it.sm.bits); if (st) sstates.delete(it.sm.bits); if (rts) rts.delete(it.sm.bits); }
      else if (it.type === 'mosaic' && it.m && it.m.colors && mstates) { st = mstates.get(it.m.colors); if (st) mstates.delete(it.m.colors); }
      if (!st) return;
      st.gone = true; st.build = null; st.job = null; st.want = null; st.levels = null; st.index = null; st.rt = null; st.small = null;
      st.tiles.forEach(function (t) { var i = allTiles.indexOf(t); if (i >= 0) allTiles.splice(i, 1); });
      st.tiles.clear();
      st.refine = [];
    });
    active = active.filter(function (s) { return !s.gone; });
  };
  B._internals = { stateOf: function (m) { return stateOf(m); }, stepIndex: function (st, u) { return stepIndex(st, u); }, shapesIn: function (st, a, b, c, d) { return shapesIn(st, a, b, c, d); } };
  /** Whether everything drawn last is as sharp as it gets (tests, exports that wait). */
  B.settled = function () { return !workList().length; };

  /**
   * Draw a document into a 2D context that already maps document px to the target.
   * rc: { channels: {name: value}, poses, scale (screen px per doc px), layers: filter fn,
   *       background: bool, exact: false to always draw smooth vectors,
   *       onRefine: fn — a live view: big converted pictures are drawn at once from what is
   *       ready and fn is called (once per frame at most) when sharper parts are ready }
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
        if (l.mirror && rc.hiddenUp && rc.hiddenUp[l.mirror]) return; // its layer outside is hidden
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
    if (doc.frames && doc.frames.length && rc.frames !== false) drawFrames(ctx, doc, rc);
  };
  /*
   * Frames inside a drawing: each at 1/FRAME of the size, on top of the layers. Frames smaller
   * than about a device pixel, or outside the drawing area, are left out.
   */
  function frameBox(f) {
    var cache = f.__box;
    if (cache && cache.rev === (f.doc.__rev || 0)) return cache.b;
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    B.forEachItem(f.doc, function (it) {
      var ib = itemBoxLoose(f.doc, it);
      if (ib) { b.x0 = Math.min(b.x0, ib.x0); b.y0 = Math.min(b.y0, ib.y0); b.x1 = Math.max(b.x1, ib.x1); b.y1 = Math.max(b.y1, ib.y1); }
    });
    (f.doc.frames || []).forEach(function (c) {
      var cb = frameBox(c);
      if (!cb) return;
      b.x0 = Math.min(b.x0, c.ox + cb.x0 / B.FRAME); b.y0 = Math.min(b.y0, c.oy + cb.y0 / B.FRAME);
      b.x1 = Math.max(b.x1, c.ox + cb.x1 / B.FRAME); b.y1 = Math.max(b.y1, c.oy + cb.y1 / B.FRAME);
    });
    var out = isFinite(b.x0) ? b : null;
    try { Object.defineProperty(f, '__box', { value: { rev: f.doc.__rev || 0, b: out }, configurable: true, writable: true }); } catch (e) { /* frozen */ }
    return out;
  }
  /** Bounds of an item in its document (geometry and transform, stroke width added), or null. */
  function itemBoxLoose(doc, it) {
    if (it.type === 'mosaic' || it.type === 'smooth') {
      var mb = it.type === 'mosaic' ? B.mosaicBounds(it.m) : { x0: 0, y0: 0, x1: it.sm.w, y1: it.sm.h };
      return boxOf([[mb.x0, mb.y0], [mb.x1, mb.y0], [mb.x0, mb.y1], [mb.x1, mb.y1]], it.tf || G.I(), 0);
    }
    if (it.type === 'group') {
      var b = null;
      (it.items || []).forEach(function (c) {
        var cb = itemBoxLoose(doc, c);
        if (!cb) return;
        var t = boxOf([[cb.x0, cb.y0], [cb.x1, cb.y0], [cb.x0, cb.y1], [cb.x1, cb.y1]], it.tf || G.I(), 0);
        b = b ? { x0: Math.min(b.x0, t.x0), y0: Math.min(b.y0, t.y0), x1: Math.max(b.x1, t.x1), y1: Math.max(b.y1, t.y1) } : t;
      });
      return b;
    }
    if (it.type === 'text') {
      var size = it.size || 32, lines = String(it.text || '').split('\n'), w = Math.max.apply(null, lines.map(function (l) { return l.length; })) * size * 0.7;
      return boxOf([[(it.x || 0) - w, (it.y || 0) - size], [(it.x || 0) + w, (it.y || 0) + lines.length * size * 1.3]], it.tf || G.I(), 0);
    }
    var subs = B.baseGeometry(it), pts = [];
    subs.forEach(function (sp) { sp.nodes.forEach(function (n) { pts.push([n.x, n.y], [n.ix, n.iy], [n.ox, n.oy]); }); });
    if (!pts.length) return null;
    var st = it.style || {};
    return boxOf(pts, it.tf || G.I(), st.stroke && st.width > 0 ? st.width / 2 * Math.max(1, st.miter || 4) : 0);
  }
  function boxOf(pts, tf, pad) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    pts.forEach(function (p) { var q = G.apply(tf, p[0], p[1]); b.x0 = Math.min(b.x0, q.x); b.y0 = Math.min(b.y0, q.y); b.x1 = Math.max(b.x1, q.x); b.y1 = Math.max(b.y1, q.y); });
    var sc = G.scaleOf ? G.scaleOf(tf) : 1;
    b.x0 -= pad * sc; b.y0 -= pad * sc; b.x1 += pad * sc; b.y1 += pad * sc;
    return b;
  }
  B.frameBox = frameBox;
  B.itemBoxLoose = itemBoxLoose;
  function drawFrames(ctx, doc, rc) {
    var m = ctx.getTransform ? ctx.getTransform() : null;
    var scale = m ? Math.hypot(m.a, m.b) : 1, inv = m && m.inverse ? m.inverse() : null;
    var W = ctx.canvas ? ctx.canvas.width : 0, H = ctx.canvas ? ctx.canvas.height : 0;
    // the drawing area in this document's coordinates
    var view = null;
    if (inv && W && H) {
      var cs = [[0, 0], [W, 0], [0, H], [W, H]].map(function (c) { return { x: inv.a * c[0] + inv.c * c[1] + inv.e, y: inv.b * c[0] + inv.d * c[1] + inv.f }; });
      view = { x0: Math.min.apply(null, cs.map(function (c) { return c.x; })), y0: Math.min.apply(null, cs.map(function (c) { return c.y; })), x1: Math.max.apply(null, cs.map(function (c) { return c.x; })), y1: Math.max.apply(null, cs.map(function (c) { return c.y; })) };
    }
    (doc.frames || []).forEach(function (f) {
      if (rc.skipFrame && rc.skipFrame(f)) return;
      var b = frameBox(f);
      if (!b) return;
      var x0 = f.ox + b.x0 / B.FRAME, y0 = f.oy + b.y0 / B.FRAME, x1 = f.ox + b.x1 / B.FRAME, y1 = f.oy + b.y1 / B.FRAME;
      if (view && (x1 < view.x0 || x0 > view.x1 || y1 < view.y0 || y0 > view.y1)) return;
      // smaller than about half a device pixel: nothing to see
      if (Math.max(x1 - x0, y1 - y0) * scale < 0.5) return;
      ctx.save();
      ctx.transform(1 / B.FRAME, 0, 0, 1 / B.FRAME, f.ox, f.oy);
      B.render(ctx, f.doc, Object.assign({}, rc, { background: false, scale: (rc.scale || 1) / B.FRAME, skipFrame: null, hiddenUp: hiddenLayers(doc, rc.hiddenUp) }));
      ctx.restore();
    });
  }
  /** Ids of a document's layers that are hidden (also those made from a hidden layer outside). */
  function hiddenLayers(doc, up) {
    var out = {};
    (function walk(list, hidden) {
      (list || []).forEach(function (l) {
        var h = hidden || l.visible === false || !!(l.mirror && up && up[l.mirror]);
        if (h) out[l.id] = true;
        if (l.children) walk(l.children, h);
      });
    })(doc.layers, false);
    return out;
  }
  B.hiddenLayers = hiddenLayers;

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
      if (it.type === 'mosaic' || it.type === 'smooth') {
        if (it.type === 'mosaic' ? !it.m || !it.m.colors.length : !it.sm) return;
        var mb = it.type === 'mosaic' ? B.mosaicBounds(it.m) : { x0: 0, y0: 0, x1: it.sm.w, y1: it.sm.h }, tf = it.tf || G.I();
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
  var TYPES = ['path', 'rect', 'ellipse', 'polygon', 'star', 'line', 'text', 'group', 'mosaic', 'smooth'];
  var F_HIDDEN = 1, F_LOCKED = 2, F_SEAM = 4, F_TF = 8, F_EXTRA = 16, F_STRID = 32;
  var COLUMN_KEYS = { id: 1, type: 1, style: 1, visible: 1, locked: 1, seam: 1, tf: 1, subs: 1, items: 1, m: 1, sm: 1 };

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
  /*
   * Version 3 stores mosaics about a third smaller (photos) and reads faster: the shapes in
   * reading order (top to bottom, left to right, by their first point), their colours as four
   * planes of channel deltas, and every loop that is a 1 px square (by far the most common
   * loop: each lone pixel of a photo) as just its top-left corner.
   *   f: 3, q, col (all R deltas, then G, B, A), nl (loops per shape), np (points per loop;
   *   0 = a 1 px square: corner, then right, down, left), xy (first point of each shape, delta
   *   coded), xy2 (first point of each further loop of a shape, from the loop before),
   *   d (the other points of loops that are not squares, each from the point before).
   * (The order of the shapes of a converted picture does not matter: they never overlap.)
   */
  function unitSquare(P, a) {
    var x = P[a], y = P[a + 1];
    return P[a + 2] === x + 1 && P[a + 3] === y && P[a + 4] === x + 1 && P[a + 5] === y + 1 && P[a + 6] === x && P[a + 7] === y + 1;
  }
  /** Indexes 0..n-1 sorted by (Y, X), stable (two counting sorts). */
  function readingOrder(X, Y, n) {
    function pass(K, src) {
      var lo = Infinity, hi = -Infinity, i;
      for (i = 0; i < n; i++) { var v = K[src[i]]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (!(hi >= lo)) return src;
      var range = hi - lo + 1;
      if (range > 64 * 1024 * 1024) return Array.prototype.slice.call(src).sort(function (a, b) { return K[a] - K[b]; }); // never in practice
      var cnt = new Uint32Array(range + 1), out = new Uint32Array(n);
      for (i = 0; i < n; i++) cnt[K[src[i]] - lo + 1]++;
      for (i = 1; i <= range; i++) cnt[i] += cnt[i - 1];
      for (i = 0; i < n; i++) { var s = src[i]; out[cnt[K[s] - lo]++] = s; }
      return out;
    }
    var idx = new Uint32Array(n);
    for (var i = 0; i < n; i++) idx[i] = i;
    return pass(Y, pass(X, idx));
  }
  /**
   * The version 3 form of a mosaic as plain typed arrays, made a part at a time:
   * encMosaic3Raw(m) returns a job; job.step(until) works until the clock passes `until`
   * (ms) and returns true when job.raw is ready.
   */
  function encMosaic3Raw(m) {
    var q = mosaicQ(m.pts), n = m.colors.length, P = m.pts, SL = m.shapeLoops, LP = m.loopPts, s;
    var FX = new Int32Array(n), FY = new Int32Array(n);
    for (s = 0; s < n; s++) { var a0 = LP[SL[s]] * 2; FX[s] = Math.round(P[a0] * q); FY[s] = Math.round(P[a0 + 1] * q); }
    var order = readingOrder(FX, FY, n);
    var col = new Uint8Array(n * 4), prev = [0, 0, 0, 0];
    var nl = new Uint32Array(n), np = new Uint32Array(LP.length - 1), xy = new Int32Array(n * 2);
    var xy2 = new Int32Array(Math.max(0, (LP.length - 1 - n) * 2)), d = new Int32Array(P.length), li = 0, k2 = 0, kd = 0, oi = 0;
    var job = { raw: null, step: function (until) {
      while (oi < n) {
        var sh = order[oi], c = m.colors[sh];
        col[oi] = ((c >>> 24) - prev[0]) & 255; col[n + oi] = (((c >>> 16) & 255) - prev[1]) & 255;
        col[2 * n + oi] = (((c >>> 8) & 255) - prev[2]) & 255; col[3 * n + oi] = ((c & 255) - prev[3]) & 255;
        prev[0] = c >>> 24; prev[1] = (c >>> 16) & 255; prev[2] = (c >>> 8) & 255; prev[3] = c & 255;
        nl[oi] = SL[sh + 1] - SL[sh];
        xy[oi * 2] = FX[sh]; xy[oi * 2 + 1] = FY[sh];
        var lx = FX[sh], ly = FY[sh];
        for (var l = SL[sh]; l < SL[sh + 1]; l++) {
          var a = LP[l] * 2, b = LP[l + 1] * 2, X = Math.round(P[a] * q), Y = Math.round(P[a + 1] * q);
          if (l > SL[sh]) { xy2[k2++] = X - lx; xy2[k2++] = Y - ly; lx = X; ly = Y; }
          if (b - a === 8 && unitSquare(P, a)) { np[li++] = 0; continue; }
          np[li++] = (b - a) >> 1;
          for (var i = a + 2; i < b; i += 2) { d[kd++] = Math.round(P[i] * q) - Math.round(P[i - 2] * q); d[kd++] = Math.round(P[i + 1] * q) - Math.round(P[i - 1] * q); }
        }
        oi++;
        if ((oi & 4095) === 0 && until !== undefined && now() > until) return false;
      }
      job.raw = { f: 3, q: q, col: col, nl: nl, np: np, xy: xy, xy2: xy2.slice(0, k2), d: d.slice(0, kd) };
      return true;
    } };
    return job;
  }
  /** The raw form wrapped in streams, ready to pack. */
  function wrapEnc3(r) {
    return { f: 3, q: r.q, col: BF.stream.bytes(r.col), nl: BF.stream.uints(r.nl), np: BF.stream.uints(r.np), xy: BF.stream.pairs(r.xy),
      xy2: BF.stream.ints(r.xy2), d: BF.stream.ints(r.d) };
  }
  function encMosaic3(m) {
    if (m && m.__enc3) return wrapEnc3(m.__enc3); // made a part at a time on the page (saveAsync)
    var job = encMosaic3Raw(m);
    job.step();
    return wrapEnc3(job.raw);
  }
  function decMosaic3(o) {
    var q = o.q || 1, nl = o.nl, np = o.np, n = nl.length, i, s;
    var bad = function () { throw new Error('Damaged picture data in the file'); };
    if (!o.col || o.col.length !== n * 4 || !o.xy || o.xy.length !== n * 2) bad();
    var colors = new Uint32Array(n), a0 = 0, a1 = 0, a2 = 0, a3 = 0, col = o.col;
    for (i = 0; i < n; i++) {
      a0 = (a0 + col[i]) & 255; a1 = (a1 + col[n + i]) & 255; a2 = (a2 + col[2 * n + i]) & 255; a3 = (a3 + col[3 * n + i]) & 255;
      colors[i] = ((a0 << 24) | (a1 << 16) | (a2 << 8) | a3) >>> 0;
    }
    var shapeLoops = new Uint32Array(n + 1);
    for (i = 0; i < n; i++) shapeLoops[i + 1] = shapeLoops[i] + nl[i];
    var L = shapeLoops[n];
    if (L !== np.length) bad();
    var loopPts = new Uint32Array(L + 1);
    for (i = 0; i < L; i++) loopPts[i + 1] = loopPts[i] + (np[i] || 4);
    var pts = new Float32Array(loopPts[L] * 2), xy = o.xy, xy2 = o.xy2 || [], d = o.d || [], k2 = 0, kd = 0, w = 0, iq = 1 / q;
    for (s = 0; s < n; s++) {
      var fx = xy[s * 2], fy = xy[s * 2 + 1];
      for (var l = shapeLoops[s]; l < shapeLoops[s + 1]; l++) {
        if (l > shapeLoops[s]) { if (k2 + 1 >= xy2.length) bad(); fx += xy2[k2++]; fy += xy2[k2++]; }
        var x = fx * iq, y = fy * iq, cnt = np[l];
        pts[w++] = x; pts[w++] = y;
        if (!cnt) { pts[w++] = x + 1; pts[w++] = y; pts[w++] = x + 1; pts[w++] = y + 1; pts[w++] = x; pts[w++] = y + 1; continue; }
        var X = fx, Y = fy;
        if (kd + (cnt - 1) * 2 > d.length) bad();
        for (var j = 1; j < cnt; j++) { X += d[kd++]; Y += d[kd++]; pts[w++] = X * iq; pts[w++] = Y * iq; }
      }
    }
    return { colors: colors, shapeLoops: shapeLoops, loopPts: loopPts, pts: pts };
  }
  B._encMosaic2 = encMosaic; // (tests: files as older versions wrote them)
  B._encMosaic3 = encMosaic3;
  B._decMosaic3 = decMosaic3;
  function hasMosaic(doc) {
    var found = false;
    B.forEachItem(doc, function (it) { if (it.type === 'mosaic') found = true; });
    return found;
  }
  function hasFrames(doc) { return (doc.frames || []).some(B.frameUsed); }
  function hasSmooth(doc) {
    var found = false;
    B.forEachItem(doc, function (it) { if (it.type === 'smooth') found = true; });
    return found;
  }
  /* Version 4 adds smooth pictures: { f: 1, w, h, k, tol, alpha, nv, corners, bits, res } (lib/smooth.js). */
  function encSmooth(sm) {
    return { f: 1, w: sm.w, h: sm.h, k: sm.k, tol: sm.tol, alpha: !!sm.alpha, nv: sm.nv, corners: BF.stream.bytes(sm.corners), bits: BF.stream.bytes(sm.bits), res: BF.stream.bytes(sm.res) };
  }
  function decSmooth(o) {
    if (!o || o.f !== 1) throw new Error('This drawing has a smooth picture of a newer kind: update BloodGraphics');
    return { v: 1, w: o.w, h: o.h, k: o.k, tol: o.tol, alpha: !!o.alpha, nv: o.nv, corners: o.corners, bits: o.bits, res: o.res };
  }
  B._encSmooth = encSmooth;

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
    var counts = [], flags = [], xy = [], handles = [], mosaics = [], smooths = [];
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
      if (it.type === 'mosaic') mosaics.push(encMosaic3(it.m));
      if (it.type === 'smooth') smooths.push(encSmooth(it.sm));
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
    for (var key in doc) if (key !== 'layers' && key !== 'frames' && key.indexOf('__') !== 0) rest[key] = doc[key];
    // frames (version 5): each a whole document of its own, in the same layout
    var frames = (doc.frames || []).filter(B.frameUsed).map(function (f) { return { ox: f.ox, oy: f.oy, d: encodeDoc(f.doc) }; });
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
      v: frames.length ? 5 : smooths.length ? 4 : mosaics.length ? 3 : 1, q: Q, doc: rest, layers: layers, tpl: templates, mo: mosaics, sm: smooths.length ? smooths : undefined,
      fr: frames.length ? frames : undefined,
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
    var C = v.it || { n: 0 }, row = 0, ei = 0, tfi = 0, nsi = 0, moi = 0, mos = v.mo || [], smi = 0, sms = v.sm || [];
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
      if (it.type === 'mosaic') { var mo = mos[moi++]; it.m = mo && mo.f === 3 ? decMosaic3(mo) : decMosaic(mo); }
      if (it.type === 'smooth') it.sm = decSmooth(sms[smi++]);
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
    if (v.fr) doc.frames = v.fr.map(function (f) { return { ox: f.ox, oy: f.oy, doc: decodeV1(f.d) }; });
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
  B.VERSION = 5;
  BF.register('bgsi', {
    current: 5,
    // version 1 readers open documents without mosaics (they are laid out the same way);
    // mosaics are stored the version 3 way (version 2 files are still read); smooth pictures
    // need version 4; zoom frames (drawings inside drawings) need version 5
    minReader: function (doc) { return hasFrames(doc) ? 5 : hasSmooth(doc) ? 4 : hasMosaic(doc) ? 3 : 1; },
    encode: encodeDoc,
    decoders: { 1: decodeV1, 2: decodeV1, 3: decodeV1, 4: decodeV1, 5: decodeV1 },
    upgrades: { 1: function (doc) { return doc; }, 2: function (doc) { return doc; }, 3: function (doc) { return doc; }, 4: function (doc) { return doc; } }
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

  // ------------------------------------------------------------------ opening and saving in a worker
  /*
   * Unpacking or packing a big converted picture takes a moment; lib/bgsi-worker.js does it
   * away from the page. Without workers (or if the worker cannot start) the same is done here.
   */
  var workerUrl = (function () {
    try {
      var sc = root.document && root.document.currentScript;
      return sc && sc.src && /bgsi\.js(\?.*)?$/.test(sc.src) ? sc.src.replace(/bgsi\.js(\?.*)?$/, 'bgsi-worker.js') : null;
    } catch (e) { return null; }
  })();
  var wk = null, wkBroken = false, wkSeq = 0, wkWait = {};
  function fallback() { var e = new Error('no worker'); e.fallback = true; return e; }
  function worker() {
    if (wk || wkBroken || !workerUrl || typeof Worker === 'undefined') return wk;
    try {
      wk = new Worker(workerUrl);
      wk.onmessage = function (e) {
        var d = e.data || {}, w = wkWait[d.id];
        if (!w) return;
        delete wkWait[d.id];
        if (d.ok) { w.resolve(d.result); return; }
        var err = new Error(d.error);
        if (d.fallback) err.fallback = true;
        w.reject(err);
      };
      wk.onerror = function () {
        // the worker could not start (or broke): everything waiting is done here instead
        wkBroken = true;
        try { wk.terminate(); } catch (e) { /* gone */ }
        wk = null;
        var list = wkWait;
        wkWait = {};
        Object.keys(list).forEach(function (id) { list[id].reject(fallback()); });
      };
    } catch (e) { wkBroken = true; wk = null; }
    return wk;
  }
  function call(op, data, transfer) {
    var w = worker();
    if (!w) return Promise.reject(fallback());
    return new Promise(function (resolve, reject) {
      var id = ++wkSeq;
      wkWait[id] = { resolve: resolve, reject: reject };
      data.op = op; data.id = id;
      try { w.postMessage(data, transfer || []); } catch (e) { delete wkWait[id]; reject(fallback()); } // e.g. something that cannot be sent
    });
  }
  function unwrapMime(v, seen) {
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || seen.indexOf(v) >= 0) return v;
    seen.push(v);
    (Array.isArray(v) ? v.map(function (_, i) { return i; }) : Object.keys(v)).forEach(function (k) {
      var x = v[k];
      if (x && x.__bfMime && x.bytes) { x.bytes.mime = x.__bfMime; v[k] = x.bytes; } else unwrapMime(x, seen);
    });
    return v;
  }
  function later(fn) { return new Promise(function (resolve, reject) { setTimeout(function () { try { resolve(fn()); } catch (e) { reject(e); } }, 0); }); }
  /** Like B.load, as a Promise, unpacked in the worker for big files. */
  B.loadAsync = function (bytes) {
    if (!bytes || bytes.length < 192 * 1024) return later(function () { return B.load(bytes); });
    var copy = bytes.slice();
    return call('open', { bytes: copy }, [copy.buffer]).then(function (o) {
      unwrapMime(o.doc, []);
      if (o.grids) { var gi = 0; B.forEachItem(o.doc, function (it) { if (it.type === 'smooth' && it.sm && o.grids[gi]) B.attachSmooth(it.sm, o.grids[gi]); if (it.type === 'smooth') gi++; }); delete o.grids; }
      return o;
    }, function (e) {
      if (e && e.fallback) return later(function () { return B.load(bytes); });
      throw e;
    });
  };
  /**
   * A small picture of a .bgsi file made in the worker (the document never comes to the page):
   * Promise<{ width, height, data (RGBA) }> at most `size` px; rejects with e.fallback when
   * the worker cannot draw (then load it and draw it here).
   */
  B.thumbAsync = function (bytes, size) {
    var copy = bytes.slice();
    return call('thumb', { bytes: copy, size: size || 256 }, [copy.buffer]);
  };
  /** Wait for the next turn of the page (lets it draw and answer between slices). */
  function yieldTurn() {
    return new Promise(function (resolve) {
      if (typeof MessageChannel !== 'undefined') { var ch = new MessageChannel(); ch.port1.onmessage = function () { resolve(); }; ch.port2.postMessage(0); }
      else setTimeout(resolve, 0);
    });
  }
  /**
   * Like B.save, without stopping the page: converted pictures are put in their file form a
   * slice at a time here, then the worker packs the document (the preview is drawn here).
   * opts also: codec, deflateLevel.
   */
  B.saveAsync = function (doc, opts) {
    opts = opts || {};
    doc.meta.modified = Math.floor(Date.now() / 1000);
    var make = opts.previewSize === 0 ? Promise.resolve(null) : B.preview(doc, { size: opts.previewSize, style: opts.previewStyle });
    var raws = new Map(), transfer = [];
    var mosaics = [];
    B.forEachItem(doc, function (it) { if (it.type === 'mosaic' && it.m && it.m.colors && !raws.has(it.m)) { raws.set(it.m, null); mosaics.push(it.m); } });
    var chain = Promise.resolve();
    mosaics.forEach(function (m) {
      chain = chain.then(function () {
        var job = encMosaic3Raw(m);
        var go = function () { return job.step(now() + SLICE_MS) ? job.raw : yieldTurn().then(go); };
        return go();
      }).then(function (raw) {
        raws.set(m, raw);
        ['col', 'nl', 'np', 'xy', 'xy2', 'd'].forEach(function (k) { if (transfer.indexOf(raw[k].buffer) < 0) transfer.push(raw[k].buffer); });
      });
    });
    return Promise.all([make, chain]).then(function (r) {
      var png = r[0];
      var info = { preview: png, module: opts.module || null, created: doc.meta.created, modified: doc.meta.modified };
      if (opts.codec) info.codec = opts.codec;
      if (opts.deflateLevel !== undefined) info.deflateLevel = opts.deflateLevel;
      // the document without the shapes of its pictures (their file form goes instead)
      var copy = function (v, key, owner) {
        if (Array.isArray(v)) return v.map(function (x) { return copy(x); });
        if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) {
          if (key === 'm' && owner && owner.type === 'mosaic' && raws.get(v)) return { __enc3: raws.get(v) };
          var o = {};
          for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = copy(v[k], k, v);
          return o;
        }
        return v;
      };
      var lite = copy(doc);
      return call('encode', { doc: lite, opts: info }, transfer).catch(function (e) {
        if (e && e.fallback) return BF.encode('bgsi', doc, info); // (the sent parts may be gone: from the document itself)
        throw e;
      });
    });
  };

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
      if (it.type === 'smooth') {
        if (!it.sm || !SM) return;
        var sst = it.style || {}, img = { width: it.sm.w, height: it.sm.h, data: SM.pixels(it.sm, B.smoothGrid(it.sm)) };
        var png = BF.encodePng(img, { lossless: true }), b64 = '';
        for (var bi = 0; bi < png.length; bi += 0x8000) b64 += String.fromCharCode.apply(null, png.subarray(bi, bi + 0x8000));
        b64 = typeof btoa === 'function' ? btoa(b64) : Buffer.from(png).toString('base64');
        var slbl = it.name ? ' id="' + esc(it.id) + '" inkscape:label="' + esc(it.name) + '"' : '';
        // (SVG has no triangles with blended corners: the picture, which viewers enlarge smoothly)
        out.push(pad + '<image' + slbl + tfAttr(it.tf) + ' width="' + it.sm.w + '" height="' + it.sm.h + '" preserveAspectRatio="none" style="image-rendering:optimizeQuality"' + (sst.opacity !== undefined && sst.opacity < 1 ? ' opacity="' + fmt(sst.opacity) + '"' : '') + ' href="data:image/png;base64,' + b64 + '"/>');
        return;
      }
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
