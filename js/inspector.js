/*!
 * BloodMedia inspector: project settings, and for a selected clip its timing, picture
 * (position, size, turn, opacity, fit), fades, sound, text, colour, drawing shape keys and
 * bones, 3D model animation, camera and shape keys. Every number with a ◆ can be keyframed:
 * ◆ adds or removes a keyframe at the playhead; once a property has keyframes, changing it
 * sets the keyframe at the playhead.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, MD = root.BMMedia, R = root.BMRender;
  var I = {}, h = U.h, cfg = null, panel = null, refreshers = [];
  I.SIZES = [['1920x1080', 'Full HD 1920 × 1080'], ['1280x720', 'HD 1280 × 720'], ['3840x2160', '4K 3840 × 2160'], ['1080x1920', 'Upright 1080 × 1920'], ['1080x1080', 'Square 1080 × 1080'], ['2560x1440', 'QHD 2560 × 1440']];

  I.init = function (o) { cfg = o; panel = U.$('inspector'); };
  /** Values follow the playhead (keyframed properties). */
  I.sync = function () { refreshers.forEach(function (f) { f(); }); };
  I.render = function () {
    if (!panel) return;
    refreshers = [];
    panel.textContent = '';
    var p = cfg.get(), sel = root.BMTimeline.selected();
    if (!sel.length) return projectPanel(p);
    if (sel.length > 1) {
      panel.appendChild(h('h3', { text: sel.length + ' clips selected' }));
      panel.appendChild(h('div', { class: 'row' }, [h('button', { class: 'bf-btn', text: 'Delete', onclick: function () { root.BMTimeline.remove(); } })]));
      return;
    }
    clipPanel(p, sel[0].track, sel[0].clip);
  };

  // ------------------------------------------------------------------ controls
  function section(title) { var s = h('div', { class: 'sect' }, [h('h4', { text: title })]); panel.appendChild(s); return s; }
  function lt(clip) { return U.clamp(cfg.time() - clip.start, 0, clip.dur); }
  function inside(clip) { var t = cfg.time(); return t >= clip.start - 1e-6 && t <= clip.start + clip.dur + 1e-6; }
  /**
   * A number control: label, slider, number field and (when `prop` animates) a keyframe button.
   * o: { label, min, max, step, get(), set(v), prop, scale (display multiplier), unit, always (prop
   * always keyframed: shape keys, bones...) }
   */
  function num(parent, clip, o) {
    var sc = o.scale || 1;
    var range = h('input', { type: 'range', min: o.min, max: o.max, step: o.step || 'any' });
    var field = h('input', { type: 'number', step: o.fieldStep || o.step || 'any', class: 'numf' });
    var keyBtn = o.prop ? h('button', { class: 'kf', title: 'Keyframe at the playhead' }) : null;
    var current = function () {
      if (o.prop && clip.anim[o.prop] && clip.anim[o.prop].length) return U.keyValue(clip.anim[o.prop], lt(clip), o.get());
      return o.get();
    };
    var show = function () {
      var v = current();
      range.value = v * sc;
      if (document.activeElement !== field) field.value = Math.round(v * sc * 1000) / 1000;
      if (keyBtn) {
        var keys = clip.anim[o.prop], at = U.keyAt(keys, lt(clip));
        keyBtn.className = 'kf' + (at >= 0 ? ' on' : keys && keys.length ? ' some' : '');
        keyBtn.disabled = !inside(clip);
      }
    };
    var apply = function (v, live) {
      v = v / sc;
      if (!live) cfg.history.begin();
      var keys = o.prop && clip.anim[o.prop];
      if (o.prop && ((keys && keys.length) || o.always)) {
        if (!inside(clip) && keys && keys.length) { U.toast('Move the playhead over the clip to change a keyframed value'); if (!live) cfg.history.drop(); show(); return; }
        clip.anim[o.prop] = U.setKey(keys || [], lt(clip), v);
      } else o.set(v);
      cfg.changed(true);
    };
    range.addEventListener('pointerdown', function () { cfg.history.begin(); range.dataset.live = '1'; });
    range.addEventListener('input', function () { apply(+range.value, range.dataset.live === '1'); field.value = Math.round(range.value * 1000) / 1000; });
    range.addEventListener('change', function () { range.dataset.live = ''; cfg.changed(); show(); });
    field.addEventListener('change', function () { if (field.value !== '' && isFinite(+field.value)) { apply(+field.value, false); cfg.changed(); } show(); });
    if (keyBtn) keyBtn.onclick = function () {
      if (!inside(clip)) return;
      cfg.history.begin();
      var keys = clip.anim[o.prop] || [], at = U.keyAt(keys, lt(clip));
      if (at >= 0) { var val = keys[at][1]; keys.splice(at, 1); if (!keys.length) { delete clip.anim[o.prop]; if (!o.always) o.set(val); } }
      else clip.anim[o.prop] = U.setKey(keys, lt(clip), current());
      cfg.changed();
      show();
    };
    var row = h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: o.label }), range, field, o.unit ? h('span', { class: 'unit', text: o.unit }) : null, keyBtn]);
    parent.appendChild(row);
    refreshers.push(show);
    show();
    return row;
  }
  function timeField(parent, label, get, set) {
    var p = cfg.get(), f = h('input', { type: 'text', class: 'timef', value: U.time(get(), p.fps) });
    f.addEventListener('change', function () {
      // m:ss.ff (ff = frames)
      var parts = f.value.split('.'), frames = parts.length > 1 ? +parts.pop() : 0;
      var v = U.parseTime(parts.join('.')) + frames / p.fps;
      if (isFinite(v)) { cfg.history.begin(); set(Math.max(0, v)); cfg.changed(); }
      f.value = U.time(get(), p.fps);
    });
    parent.appendChild(h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: label }), f]));
    refreshers.push(function () { if (document.activeElement !== f) f.value = U.time(get(), p.fps); });
  }
  function select(parent, label, options, get, set) {
    var s = h('select', {}, options.map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    s.value = get();
    s.onchange = function () { cfg.history.begin(); set(s.value); cfg.changed(); };
    parent.appendChild(h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: label }), s]));
    return s;
  }
  function colour(parent, label, get, set) {
    var c = h('input', { type: 'color', value: U.hex6(get()) }), a = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: U.alpha(get()), title: 'Opacity' });
    var apply = function () { cfg.history.begin(); set(U.hex8(c.value, +a.value)); cfg.changed(); };
    c.onchange = apply; a.onchange = apply;
    parent.appendChild(h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: label }), c, a]));
  }
  function check(parent, label, get, set) {
    var b = h('input', { type: 'checkbox', checked: !!get() });
    b.onchange = function () { cfg.history.begin(); set(b.checked); cfg.changed(); };
    parent.appendChild(h('label', { class: 'check' }, [b, ' ' + label]));
  }

  // ------------------------------------------------------------------ panels
  function projectPanel(p) {
    panel.appendChild(h('h3', { text: 'Project' }));
    var s = section('Video');
    var title = h('input', { type: 'text', value: p.title, maxlength: 80 });
    title.onchange = function () { cfg.history.begin(); p.title = title.value.trim() || 'Untitled project'; cfg.changed(); };
    s.appendChild(h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: 'Name' }), title]));
    var sizes = I.SIZES.slice(), cur = p.width + 'x' + p.height;
    if (!sizes.some(function (z) { return z[0] === cur; })) sizes.push([cur, p.width + ' × ' + p.height]);
    select(s, 'Size', sizes, function () { return cur; }, function (v) {
      var wh = v.split('x').map(Number), fx = wh[0] / p.width, fy = wh[1] / p.height;
      p.tracks.forEach(function (t) { t.clips.forEach(function (c) { c.x *= fx; c.y *= fy; ['x', 'y'].forEach(function (k, i) { (c.anim[k] || []).forEach(function (q) { q[1] *= i ? fy : fx; }); }); }); });
      p.width = wh[0]; p.height = wh[1];
      if (root.BMPlayer) root.BMPlayer.fit();
    });
    select(s, 'Frames per second', [[24, '24'], [25, '25'], [30, '30'], [50, '50'], [60, '60']].map(function (o) { return [String(o[0]), o[1]]; }), function () { return String(p.fps); }, function (v) { p.fps = +v; });
    colour(s, 'Background', function () { return p.background; }, function (v) { p.background = v; });
    var d = P.duration(p);
    panel.appendChild(h('p', { class: 'muted small', text: 'Length ' + U.time(d, p.fps) + ' · ' + p.media.length + ' media files · ' + p.tracks.reduce(function (n, t) { return n + t.clips.length; }, 0) + ' clips' }));
    panel.appendChild(h('p', { class: 'muted small', text: 'Select a clip on the timeline to change it. Drag files from the media list onto the timeline, or double-click them.' }));
  }

  function clipPanel(p, track, clip) {
    var m = clip.media ? P.media(p, clip.media) : null;
    var names = { video: 'Video', audio: 'Sound', image: 'Picture', drawing: 'Drawing', model: '3D model', text: 'Title', color: 'Colour' };
    panel.appendChild(h('h3', { text: names[clip.type] + (m ? ': ' + m.name : '') }));
    if (R.missing[clip.id]) panel.appendChild(h('p', { class: 'warn', text: R.missing[clip.id] }));
    if (m && R.missing[clip.id] && m.src) panel.appendChild(h('button', { class: 'bf-btn', text: 'Find the file…', onclick: function () { cfg.relink(m); } }));
    var t = section('Timing');
    timeField(t, 'Starts at', function () { return clip.start; }, function (v) { if (P.fits(track, v, clip.dur, [clip])) clip.start = v; else U.toast('Another clip is in the way', true); });
    timeField(t, 'Length', function () { return clip.dur; }, function (v) {
      var max = m && (clip.type === 'video' || clip.type === 'audio') && m.duration ? (m.duration - clip.in) / (clip.speed || 1) : Infinity;
      v = Math.min(Math.max(1 / p.fps, v), max);
      if (P.fits(track, clip.start, v, [clip])) clip.dur = v; else U.toast('Another clip is in the way', true);
    });
    if (clip.type === 'video' || clip.type === 'audio' || clip.type === 'model') {
      num(t, clip, { label: 'Speed', min: 0.25, max: 4, step: 0.05, get: function () { return clip.speed || 1; }, set: function (v) {
        var sp = U.clamp(v, 0.1, 8), end = clip.in + clip.dur * (clip.speed || 1);
        clip.speed = sp;
        clip.dur = (end - clip.in) / sp;
        if (!P.fits(track, clip.start, clip.dur, [clip])) clip.dur = Math.max(1 / p.fps, nextGap(track, clip) - clip.start);
      }, unit: '×' });
    }
    if (clip.type === 'video' || clip.type === 'audio') timeField(t, 'From', function () { return clip.in; }, function (v) { if (m && m.duration) v = Math.min(v, m.duration - 1 / p.fps); clip.in = v; if (m && m.duration) clip.dur = Math.min(clip.dur, (m.duration - v) / (clip.speed || 1)); });
    num(t, clip, { label: 'Fade in', min: 0, max: Math.min(10, clip.dur), step: 0.05, get: function () { return clip.fadeIn || 0; }, set: function (v) { clip.fadeIn = U.clamp(v, 0, clip.dur); }, unit: 's' });
    num(t, clip, { label: 'Fade out', min: 0, max: Math.min(10, clip.dur), step: 0.05, get: function () { return clip.fadeOut || 0; }, set: function (v) { clip.fadeOut = U.clamp(v, 0, clip.dur); }, unit: 's' });

    if (clip.type !== 'audio') {
      var v = section('Picture');
      num(v, clip, { label: 'Left–right', min: -p.width / 2, max: p.width * 1.5, step: 1, prop: 'x', get: function () { return clip.x; }, set: function (x) { clip.x = x; }, unit: 'px' });
      num(v, clip, { label: 'Up–down', min: -p.height / 2, max: p.height * 1.5, step: 1, prop: 'y', get: function () { return clip.y; }, set: function (y) { clip.y = y; }, unit: 'px' });
      num(v, clip, { label: 'Size', min: 1, max: 400, step: 1, scale: 100, prop: 'scale', get: function () { return clip.scale; }, set: function (s) { clip.scale = Math.max(0.001, s); }, unit: '%' });
      num(v, clip, { label: 'Turn', min: -180, max: 180, step: 1, prop: 'rot', get: function () { return clip.rot; }, set: function (r) { clip.rot = r; }, unit: '°' });
      num(v, clip, { label: 'Opacity', min: 0, max: 100, step: 1, scale: 100, prop: 'opacity', get: function () { return clip.opacity; }, set: function (o) { clip.opacity = U.clamp(o, 0, 1); }, unit: '%' });
      if (clip.type === 'video' || clip.type === 'image' || clip.type === 'drawing') select(v, 'Fit', [['contain', 'Whole picture'], ['cover', 'Fill the frame'], ['none', 'Actual size']], function () { return clip.fit; }, function (f) { clip.fit = f; });
      v.appendChild(h('div', { class: 'row' }, [
        h('button', { class: 'bf-btn small', text: 'Centre', onclick: function () { cfg.history.begin(); clip.x = p.width / 2; clip.y = p.height / 2; delete clip.anim.x; delete clip.anim.y; cfg.changed(); I.render(); } }),
        h('button', { class: 'bf-btn small', text: 'Reset', onclick: function () { cfg.history.begin(); clip.x = p.width / 2; clip.y = p.height / 2; clip.scale = 1; clip.rot = 0; clip.opacity = 1; ['x', 'y', 'scale', 'rot', 'opacity'].forEach(function (k) { delete clip.anim[k]; }); cfg.changed(); I.render(); } })
      ]));
    }
    if (clip.type === 'video' || clip.type === 'audio') {
      var a = section('Sound');
      num(a, clip, { label: 'Volume', min: 0, max: 200, step: 1, scale: 100, prop: 'volume', get: function () { return clip.volume === undefined ? 1 : clip.volume; }, set: function (x) { clip.volume = U.clamp(x, 0, 2); }, unit: '%' });
      check(a, 'Mute this clip', function () { return clip.muted; }, function (x) { clip.muted = x; });
    }
    if (clip.type === 'text') textPanel(clip);
    if (clip.type === 'color') colour(section('Colour'), 'Colour', function () { return clip.color; }, function (x) { clip.color = x; });
    if (clip.type === 'drawing' && m) drawingPanel(clip, m);
    if (clip.type === 'model' && m) modelPanel(clip, m);
    var keys = Object.keys(clip.anim || {}).filter(function (k) { return clip.anim[k] && clip.anim[k].length; });
    if (keys.length) {
      var k = section('Keyframes');
      var here = keys.filter(function (q) { return U.keyAt(clip.anim[q], lt(clip)) >= 0; });
      k.appendChild(h('p', { class: 'muted small', text: keys.length + ' animated: ' + keys.map(label).join(', ') }));
      if (here.length) {
        select(k, 'Motion into the next', Object.keys(U.EASES).map(function (e) { return [e, U.EASES[e]]; }), function () { var q = clip.anim[here[0]][U.keyAt(clip.anim[here[0]], lt(clip))]; return q[2] || 'inOut'; }, function (e) { here.forEach(function (q) { var i = U.keyAt(clip.anim[q], lt(clip)); if (i >= 0) clip.anim[q][i][2] = e; }); });
      }
      k.appendChild(h('div', { class: 'row' }, [
        h('button', { class: 'bf-btn small', text: '◀ Keyframe', title: 'Previous keyframe', onclick: function () { jumpKey(clip, -1); } }),
        h('button', { class: 'bf-btn small', text: 'Keyframe ▶', title: 'Next keyframe', onclick: function () { jumpKey(clip, 1); } }),
        h('button', { class: 'bf-btn small', text: 'Remove all', onclick: function () { cfg.history.begin(); keys.forEach(function (q) { var val = U.keyValue(clip.anim[q], lt(clip)); delete clip.anim[q]; if (clip[q] !== undefined) clip[q] = val; }); cfg.changed(); I.render(); } })
      ]));
    }
    panel.appendChild(h('div', { class: 'row end' }, [
      h('button', { class: 'bf-btn small', text: 'Split here', onclick: function () { root.BMTimeline.split(); } }),
      h('button', { class: 'bf-btn small danger', text: 'Delete', onclick: function () { root.BMTimeline.remove(); } })
    ]));
  }
  function label(prop) {
    var map = { x: 'left–right', y: 'up–down', scale: 'size', rot: 'turn', opacity: 'opacity', volume: 'volume', 'cam:yaw': 'camera around', 'cam:pitch': 'camera height', 'cam:dist': 'camera distance' };
    if (map[prop]) return map[prop];
    var i = prop.indexOf(':');
    return prop.slice(i + 1);
  }
  function jumpKey(clip, dir) {
    var t = cfg.time() - clip.start, all = [];
    Object.keys(clip.anim).forEach(function (k) { clip.anim[k].forEach(function (q) { all.push(q[0]); }); });
    all.sort(function (a, b) { return a - b; });
    var next = dir > 0 ? all.filter(function (q) { return q > t + 1e-3; })[0] : all.filter(function (q) { return q < t - 1e-3; }).pop();
    if (next !== undefined) cfg.seek(clip.start + next);
  }
  function nextGap(track, clip) {
    var end = Infinity;
    track.clips.forEach(function (c) { if (c !== clip && c.start >= clip.start) end = Math.min(end, c.start); });
    return end;
  }
  function textPanel(clip) {
    var tx = clip.text;
    var s = section('Text');
    var area = h('textarea', { rows: 3, value: tx.value });
    area.addEventListener('focus', function () { cfg.history.begin(); });
    area.addEventListener('input', function () { tx.value = area.value; cfg.changed(true); });
    area.addEventListener('change', function () { cfg.changed(); });
    s.appendChild(area);
    select(s, 'Font', R.FONTS, function () { return tx.font; }, function (f) { tx.font = f; });
    num(s, clip, { label: 'Letter size', min: 8, max: 400, step: 1, get: function () { return tx.size; }, set: function (v) { tx.size = U.clamp(Math.round(v), 4, 1000); }, unit: 'px' });
    select(s, 'Weight', [['400', 'Normal'], ['700', 'Bold'], ['900', 'Black']], function () { return String(tx.weight || 700); }, function (w) { tx.weight = +w; });
    select(s, 'Lines', [['center', 'Centred'], ['left', 'Left'], ['right', 'Right']], function () { return tx.align || 'center'; }, function (a) { tx.align = a; });
    colour(s, 'Colour', function () { return tx.color; }, function (c) { tx.color = c; });
    colour(s, 'Box behind', function () { return tx.box || '#00000000'; }, function (c) { tx.box = c; });
    check(s, 'Shadow', function () { return tx.shadow; }, function (v) { tx.shadow = v; });
  }
  function drawingPanel(clip, m) {
    var s = section('Drawing');
    var holder = h('div', {}, [h('p', { class: 'muted small', text: 'Loading the drawing…' })]);
    s.appendChild(holder);
    MD.drawing(m).then(function (doc) {
      holder.textContent = '';
      var chans = doc.channels || [];
      if (chans.length) {
        holder.appendChild(h('p', { class: 'muted small', text: 'Shape keys' }));
        chans.forEach(function (ch) {
          num(holder, clip, { label: ch.name, min: ch.min === undefined ? 0 : ch.min, max: ch.max === undefined ? 1 : ch.max, step: 0.01, prop: 'ch:' + ch.name, always: true, get: function () { return ch.value || 0; }, set: function () { /* keyframed */ } });
        });
      }
      var bones = [];
      (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); if (l.type === 'skeleton') (l.bones || []).forEach(function (b) { bones.push(b); }); }); })(doc.layers);
      if (bones.length) {
        holder.appendChild(h('p', { class: 'muted small', text: 'Bones (turn)' }));
        bones.forEach(function (b) {
          num(holder, clip, { label: b.name || 'Bone', min: -180, max: 180, step: 1, prop: 'bone:' + b.id, always: true, get: function () { return (b.pose && b.pose.rot || 0) * 180 / Math.PI; }, set: function () { /* keyframed */ }, unit: '°' });
        });
      }
      if (!chans.length && !bones.length) holder.appendChild(h('p', { class: 'muted small', text: 'Shape keys and bones made in BloodGraphics can be animated here.' }));
    }, function (e) { holder.textContent = e.message; });
  }
  function modelPanel(clip, m) {
    var s = section('3D model');
    clip.model = clip.model || { clip: '', loop: true, yaw: 25, pitch: 12, dist: 1 };
    var mo = clip.model;
    if (m.clips && m.clips.length) {
      select(s, 'Animation', [['-', 'None']].concat(m.clips.map(function (c) { return [c, c]; })), function () { return mo.clip || m.clips[0]; }, function (v) { mo.clip = v; });
      check(s, 'Repeat the animation', function () { return mo.loop !== false; }, function (v) { mo.loop = v; });
    }
    num(s, clip, { label: 'Camera around', min: -180, max: 180, step: 1, prop: 'cam:yaw', get: function () { return mo.yaw || 0; }, set: function (v) { mo.yaw = v; }, unit: '°' });
    num(s, clip, { label: 'Camera height', min: -89, max: 89, step: 1, prop: 'cam:pitch', get: function () { return mo.pitch || 0; }, set: function (v) { mo.pitch = v; }, unit: '°' });
    num(s, clip, { label: 'Camera distance', min: 20, max: 400, step: 1, scale: 100, prop: 'cam:dist', get: function () { return mo.dist || 1; }, set: function (v) { mo.dist = U.clamp(v, 0.05, 20); }, unit: '%' });
    (m.morphs || []).slice(0, 60).forEach(function (name, i) {
      if (i === 0) s.appendChild(h('p', { class: 'muted small', text: 'Shape keys' }));
      num(s, clip, { label: name, min: 0, max: 1, step: 0.01, prop: 'morph:' + name, always: true, get: function () { return 0; }, set: function () { /* keyframed */ } });
    });
  }
  root.BMInspector = I;
})(typeof self !== 'undefined' ? self : this);
