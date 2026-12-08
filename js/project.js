/*!
 * BloodMedia projects (.bmproj): the timeline model, its file format and undo.
 *
 * project = { v, title, width, height, fps, background, media: [media], tracks: [track],
 *             created, modified }
 * media   = { id, name, type: 'video'|'audio'|'image'|'drawing'|'model', ext, size, duration,
 *             width, height, hasAudio, src: { kind: 'file', name } (a copy in BloodMedia's
 *             files) | { kind: 'doc', path, name } (a file on this computer, remembered) }
 * track   = { id, kind: 'visual'|'audio', name, muted, hidden, locked, clips: [clip] }
 *             tracks[0] is drawn on top.
 * clip    = { id, type: 'video'|'audio'|'image'|'drawing'|'model'|'text'|'color', media,
 *             start, dur, in, speed, volume, fadeIn, fadeOut, x, y, scale, rot, opacity, fit,
 *             text: { value, font, size, color, weight, align, box, shadow }, color,
 *             model: { clip, loop, yaw, pitch, dist }, anim: { prop: [[t, value, ease]] } }
 *             Times in seconds; anim times relative to the clip start. Animatable props:
 *             x y scale rot opacity volume, 'ch:<shape key>', 'bone:<id>' (degrees),
 *             'morph:<name>', 'cam:yaw' 'cam:pitch' 'cam:dist'.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var BF = root.BFDoc;
  var U = root.BMU;
  var P = { FORMAT: 'bmproj', VERSION: 1 };

  P.create = function (o) {
    o = o || {};
    var now = Math.floor(Date.now() / 1000);
    return P.normalize({
      v: 1, title: o.title || 'Untitled project', width: o.width || 1920, height: o.height || 1080, fps: o.fps || 30,
      background: o.background || '#000000ff', media: [],
      tracks: [P.track('visual', 'Video 2'), P.track('visual', 'Video 1'), P.track('audio', 'Audio 1')],
      created: now, modified: now
    });
  };
  P.track = function (kind, name) { return { id: U.uid('t'), kind: kind, name: name, muted: false, hidden: false, locked: false, clips: [] }; };
  P.DEFAULT_CLIP = { start: 0, dur: 5, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, scale: 1, rot: 0, opacity: 1, fit: 'contain' };
  P.clip = function (project, type, extra) {
    var c = Object.assign({ id: U.uid('c'), type: type, media: null, x: project.width / 2, y: project.height / 2, anim: {} }, P.DEFAULT_CLIP, extra || {});
    if (type === 'text' && !c.text) c.text = { value: 'Title', font: 'sans-serif', size: Math.round(project.height / 11), color: '#ffffffff', weight: 700, align: 'center', box: '#00000000', shadow: true };
    if (type === 'color' && !c.color) c.color = '#202020ff';
    if (type === 'model' && !c.model) c.model = { clip: '', loop: true, yaw: 25, pitch: 12, dist: 1 };
    return c;
  };
  P.normalize = function (p) {
    p.media = p.media || [];
    p.tracks = (p.tracks || []).map(function (t) {
      t = Object.assign({ id: U.uid('t'), kind: 'visual', name: 'Track', muted: false, hidden: false, locked: false, clips: [] }, t);
      t.clips = (t.clips || []).map(function (c) {
        c = Object.assign({ id: U.uid('c'), media: null, x: p.width / 2, y: p.height / 2, anim: {} }, P.DEFAULT_CLIP, c);
        c.anim = c.anim || {};
        return c;
      });
      return t;
    });
    if (!p.tracks.length) p.tracks = [P.track('visual', 'Video 1'), P.track('audio', 'Audio 1')];
    return p;
  };
  /** End of the last clip, in seconds. */
  P.duration = function (p) {
    var d = 0;
    p.tracks.forEach(function (t) { t.clips.forEach(function (c) { d = Math.max(d, c.start + c.dur); }); });
    return d;
  };
  P.media = function (p, id) { for (var i = 0; i < p.media.length; i++) if (p.media[i].id === id) return p.media[i]; return null; };
  P.findClip = function (p, id) {
    for (var i = 0; i < p.tracks.length; i++) {
      var t = p.tracks[i];
      for (var j = 0; j < t.clips.length; j++) if (t.clips[j].id === id) return { track: t, clip: t.clips[j], index: j };
    }
    return null;
  };
  /** Clips playing at time t, bottom track first (drawing order). */
  P.activeAt = function (p, t, kind) {
    var out = [];
    for (var i = p.tracks.length - 1; i >= 0; i--) {
      var tr = p.tracks[i];
      if (kind && tr.kind !== kind) continue;
      tr.clips.forEach(function (c) { if (t >= c.start && t < c.start + c.dur) out.push({ track: tr, clip: c }); });
    }
    return out;
  };
  /** Which kind of track a clip type goes on. */
  P.trackKind = function (type) { return type === 'audio' ? 'audio' : 'visual'; };
  /** Does a clip fit on a track at [start, start+dur) without overlapping others (except `skip`)? */
  P.fits = function (track, start, dur, skip) {
    return track.clips.every(function (c) { return c === skip || skip && skip.indexOf && skip.indexOf(c) >= 0 || c.start >= start + dur - 1e-6 || c.start + c.dur <= start + 1e-6; });
  };
  /** Split a clip at project time t: the right part is a new clip after it. */
  P.split = function (p, clip, t) {
    var f = P.findClip(p, clip.id);
    if (!f || t <= clip.start + 1e-3 || t >= clip.start + clip.dur - 1e-3) return null;
    var cut = t - clip.start;
    var right = JSON.parse(JSON.stringify(clip));
    right.id = U.uid('c');
    right.start = t;
    right.dur = clip.dur - cut;
    right.in = clip.in + cut * (clip.speed || 1);
    right.fadeIn = 0;
    clip.dur = cut;
    clip.fadeOut = 0;
    // keyframes: each part keeps its own, with the value at the cut on both sides
    Object.keys(clip.anim || {}).forEach(function (k) {
      var keys = clip.anim[k], at = U.keyValue(keys, cut, null);
      var left = keys.filter(function (q) { return q[0] < cut - 1e-6; });
      var rightKeys = keys.filter(function (q) { return q[0] > cut + 1e-6; }).map(function (q) { return [q[0] - cut, q[1], q[2]]; });
      if (at !== null) { left.push([cut, at, 'inOut']); rightKeys.unshift([0, at, 'inOut']); }
      clip.anim[k] = left;
      right.anim[k] = rightKeys;
    });
    f.track.clips.splice(f.index + 1, 0, right);
    return right;
  };

  // ------------------------------------------------------------------ file format
  function encode(p) {
    var v = JSON.parse(JSON.stringify(Object.assign({}, p, { embed: undefined })));
    if (p.embed) {
      v.embed = {};
      Object.keys(p.embed).forEach(function (id) { var e = p.embed[id]; v.embed[id] = BF.stream.bytes(e.bytes, e.mime || 'application/octet-stream'); });
    }
    return v;
  }
  function decode(v) {
    var p = P.normalize(v);
    if (v.embed) {
      var out = {};
      Object.keys(v.embed).forEach(function (id) { out[id] = { bytes: v.embed[id] }; });
      p.embed = out;
    }
    return p;
  }
  BF.register('bmproj', { current: 1, minReader: 1, encode: encode, decoders: { 1: decode }, upgrades: {} });

  /** Project file bytes (PNG with a preview picture, or a bare container): Promise<Uint8Array> */
  P.save = function (p, preview) {
    p.modified = Math.floor(Date.now() / 1000);
    return Promise.resolve(preview || null).then(function (png) {
      return BF.encode('bmproj', p, { preview: png, module: 'bloodmedia', created: p.created, modified: p.modified });
    });
  };
  /** Open .bmproj bytes: { project, notes } (notes: messages about older/newer files) */
  P.load = function (bytes) {
    var o = BF.open(bytes, ['bmproj']);
    return { project: o.doc, notes: o.notes, repaired: !!o.repaired, bytes: o.bytes || null };
  };

  // ------------------------------------------------------------------ undo
  /** Snapshot history: call begin() before a change (one undo step per begin), then changed(). */
  P.History = function (get, set) {
    var undo = [], redo = [], limit = 100;
    var snap = function () { var p = get(); return JSON.stringify(Object.assign({}, p, { embed: undefined })); };
    var restore = function (s) { var p = get(), next = JSON.parse(s); if (p.embed) next.embed = p.embed; set(P.normalize(next)); };
    return {
      begin: function () { undo.push(snap()); if (undo.length > limit) undo.shift(); redo.length = 0; },
      cancel: function () { if (undo.length) restore(undo.pop()); },
      drop: function () { undo.pop(); },
      undo: function () { if (!undo.length) return false; redo.push(snap()); restore(undo.pop()); return true; },
      redo: function () { if (!redo.length) return false; undo.push(snap()); restore(redo.pop()); return true; },
      clear: function () { undo.length = 0; redo.length = 0; },
      get canUndo() { return undo.length > 0; },
      get canRedo() { return redo.length > 0; }
    };
  };
  root.BMProject = P;
})(typeof self !== 'undefined' ? self : this);
