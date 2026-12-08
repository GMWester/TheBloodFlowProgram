/*!
 * BloodMedia timeline: tracks and clips; drag to move (between tracks too), drag the ends to
 * trim, snapping to clip edges and the playhead, split, copy/paste, delete, zoom, keyframe
 * marks, film-strip pictures and waveforms, media dropped in from the media bin.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, MD = root.BMMedia, R = root.BMRender;
  var T = { pps: 40, selection: [], snap: true, clipboard: null };
  var HEAD = 176, $ = U.$, h = U.h;
  var cfg = null, lanes = null, scroll = null, ruler = null, playhead = null;

  T.init = function (o) {
    cfg = o;
    scroll = $('tl-scroll');
    lanes = $('tl-lanes');
    ruler = $('tl-ruler');
    playhead = $('tl-playhead');
    scroll.addEventListener('scroll', function () { drawRuler(); });
    scroll.addEventListener('wheel', function (e) {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); T.zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX); }
      else if (e.shiftKey && !e.deltaX) { e.preventDefault(); scroll.scrollLeft += e.deltaY; }
    }, { passive: false });
    ruler.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var seek = function (ev) { cfg.seek(Math.max(0, xToTime(ev.clientX))); };
      seek(e);
      var move = function (ev) { seek(ev); }, up = function () { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    lanes.addEventListener('pointerdown', down);
    lanes.addEventListener('dblclick', function (e) { var el = e.target.closest('.clip'); if (el && cfg.onOpenClip) cfg.onOpenClip(el.dataset.id); });
    lanes.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'text/bm-media') >= 0) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    lanes.addEventListener('drop', function (e) {
      var id = e.dataTransfer && e.dataTransfer.getData('text/bm-media');
      if (!id) return;
      e.preventDefault();
      var p = cfg.get(), m = P.media(p, id), row = e.target.closest('.tl-row');
      if (!m) return;
      var track = row ? p.tracks.filter(function (t) { return t.id === row.dataset.track; })[0] : null;
      T.addMedia(m, track, Math.max(0, xToTime(e.clientX)));
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(function () { T.render(); }).observe(scroll);
  };
  function xToTime(clientX) { var r = lanes.getBoundingClientRect(); return (clientX - r.left - HEAD) / T.pps; }
  function laneWidth(p) { return Math.max(scroll.clientWidth - HEAD, (P.duration(p) + 20) * T.pps); }

  // ------------------------------------------------------------------ drawing
  T.render = function () {
    var p = cfg.get();
    if (!p || !lanes) return;
    var keep = scroll.scrollLeft, width = laneWidth(p);
    lanes.textContent = '';
    lanes.style.width = (HEAD + width) + 'px';
    p.tracks.forEach(function (track, ti) {
      var row = h('div', { class: 'tl-row ' + track.kind + (track.hidden ? ' hidden' : '') + (track.muted ? ' muted' : '') + (track.locked ? ' locked' : ''), 'data-track': track.id });
      var head = h('div', { class: 'tl-head' }, [
        h('span', { class: 'tl-name', text: track.name, title: 'Double-click to rename', ondblclick: function () { rename(track); } }),
        track.kind === 'visual' ? h('button', { class: 'tiny' + (track.hidden ? ' on' : ''), title: track.hidden ? 'Show this track' : 'Hide this track', html: U.icon(track.hidden ? 'eye-off' : 'eye'), onclick: function () { edit(function () { track.hidden = !track.hidden; }); } }) : null,
        h('button', { class: 'tiny' + (track.muted ? ' on' : ''), title: track.muted ? 'Sound on' : 'Mute this track', html: U.icon(track.muted ? 'mute' : 'sound'), onclick: function () { edit(function () { track.muted = !track.muted; }); } }),
        h('button', { class: 'tiny lockb' + (track.locked ? ' on' : ''), title: track.locked ? 'Unlock' : 'Lock this track', html: U.icon(track.locked ? 'lock' : 'unlock'), onclick: function () { edit(function () { track.locked = !track.locked; }); } }),
        h('button', { class: 'tiny rmb', title: 'Remove this track', html: U.icon('x'), onclick: function () { removeTrack(track); } })
      ]);
      var lane = h('div', { class: 'tl-lane', style: { width: width + 'px' } });
      track.clips.forEach(function (c) { lane.appendChild(clipEl(p, track, c)); });
      row.appendChild(head);
      row.appendChild(lane);
      lanes.appendChild(row);
      void ti;
    });
    if (!p.tracks.some(function (t) { return t.clips.length; })) lanes.appendChild(h('div', { class: 'tl-hint', text: 'Drag videos, sound and pictures here from the media list, or double-click them there.' }));
    scroll.scrollLeft = keep;
    var head = lanes.querySelector('.tl-head');
    if (head && head.offsetWidth) HEAD = head.offsetWidth;
    playhead.style.height = (lanes.offsetHeight + 22) + 'px';
    drawRuler();
    T.setTime(cfg.time());
  };
  function clipEl(p, track, c) {
    var m = c.media ? P.media(p, c.media) : null;
    var sel = T.selection.indexOf(c.id) >= 0;
    var label = c.type === 'text' ? (c.text && c.text.value || 'Title').split('\n')[0] : c.type === 'color' ? 'Colour' : m ? m.name : 'Missing file';
    var el = h('div', { class: 'clip type-' + c.type + (sel ? ' sel' : '') + (R.missing[c.id] ? ' missing' : ''), 'data-id': c.id, title: label + ' (' + U.time(c.dur, p.fps) + ')', style: { left: (c.start * T.pps) + 'px', width: Math.max(4, c.dur * T.pps) + 'px' } }, [
      h('div', { class: 'h l', title: 'Drag to trim the start' }),
      h('span', { class: 'clip-name', text: label }),
      h('div', { class: 'h r', title: 'Drag to trim the end' })
    ]);
    if (m && (m.type === 'video' || m.type === 'image' || m.type === 'drawing' || m.type === 'model')) {
      MD.thumb(m).then(function (u) { if (u) { el.style.backgroundImage = 'url("' + u + '")'; el.classList.add('pic'); } });
    }
    if (m && (c.type === 'audio' || (c.type === 'video' && m.hasAudio)) && c.dur * T.pps > 12) {
      var cv = h('canvas', { class: 'wave' });
      el.appendChild(cv);
      MD.peaks(m).then(function (pk) { if (pk) drawWave(cv, pk, c, Math.max(4, c.dur * T.pps)); });
    }
    if (c.fadeIn > 0) el.appendChild(h('div', { class: 'fade in', style: { width: (c.fadeIn * T.pps) + 'px' } }));
    if (c.fadeOut > 0) el.appendChild(h('div', { class: 'fade out', style: { width: (c.fadeOut * T.pps) + 'px' } }));
    var times = {};
    Object.keys(c.anim || {}).forEach(function (k) { (c.anim[k] || []).forEach(function (q) { times[q[0].toFixed(3)] = q[0]; }); });
    Object.keys(times).forEach(function (k) {
      el.appendChild(h('span', { class: 'key', title: 'Keyframe at ' + U.time(c.start + times[k], p.fps), style: { left: (times[k] * T.pps) + 'px' }, 'data-t': c.start + times[k] }));
    });
    return el;
  }
  function drawWave(cv, pk, c, width) {
    var d = root.devicePixelRatio || 1, hgt = 22;
    cv.width = Math.round(Math.min(width, 8000) * d); cv.height = Math.round(hgt * d);
    cv.style.width = Math.min(width, 8000) + 'px';
    var x = cv.getContext('2d'), perSec = 50, mid = cv.height / 2;
    x.fillStyle = 'rgba(255,255,255,0.75)';
    for (var i = 0; i < cv.width; i++) {
      var t = c.in + (i / d / T.pps) * (c.speed || 1), v = pk[Math.floor(t * perSec)] || 0, hh = Math.max(0.5, v * mid * (c.volume === undefined ? 1 : Math.min(1, c.volume)));
      x.fillRect(i, mid - hh, 1, hh * 2);
    }
  }
  function drawRuler() {
    var p = cfg.get();
    if (!p) return;
    var d = root.devicePixelRatio || 1, w = scroll.clientWidth - HEAD, hgt = 22;
    ruler.style.width = w + 'px';
    if (ruler.width !== Math.round(w * d)) { ruler.width = Math.round(w * d); ruler.height = Math.round(hgt * d); }
    var x = ruler.getContext('2d'), off = scroll.scrollLeft;
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, w, hgt);
    var steps = [1 / p.fps, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600], step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) if (steps[i] * T.pps >= 70) { step = steps[i]; break; }
    var minor = step / 5;
    x.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--bf-muted') || '#999';
    x.fillStyle = x.strokeStyle;
    x.font = '11px system-ui, sans-serif';
    x.beginPath();
    var t0 = Math.floor(off / T.pps / minor) * minor;
    for (var t = t0; t * T.pps - off < w; t += minor) {
      var px = Math.round(t * T.pps - off) + 0.5, major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      x.moveTo(px, major ? 8 : 15); x.lineTo(px, hgt);
      if (major) x.fillText(Math.abs(t - Math.round(t)) < 1e-6 ? U.time(Math.round(t)) : Math.round((t % 1) * p.fps) + 'f', px + 3, 10);
    }
    x.stroke();
  }
  /** Move the playhead (and keep it in view while playing). */
  T.setTime = function (t, follow) {
    if (!playhead) return;
    var x = HEAD + t * T.pps;
    playhead.style.transform = 'translateX(' + x + 'px)';
    if (follow) {
      var view = scroll.scrollLeft, w = scroll.clientWidth - HEAD;
      if (x - HEAD < view || x - HEAD > view + w - 30) scroll.scrollLeft = Math.max(0, x - HEAD - w * 0.2);
    }
  };
  T.zoomAt = function (f, clientX) {
    var before = xToTime(clientX === undefined ? scroll.getBoundingClientRect().left + HEAD + scroll.clientWidth / 2 : clientX);
    T.pps = U.clamp(T.pps * f, 2, 600);
    T.render();
    var r = scroll.getBoundingClientRect();
    scroll.scrollLeft = Math.max(0, before * T.pps - ((clientX === undefined ? r.left + HEAD + scroll.clientWidth / 2 : clientX) - r.left - HEAD));
    if (cfg.onZoom) cfg.onZoom(T.pps);
  };
  /** Fit the whole project in view. */
  T.fit = function () {
    var p = cfg.get(), d = Math.max(5, P.duration(p));
    T.pps = U.clamp((scroll.clientWidth - HEAD - 30) / d, 2, 600);
    T.render();
    scroll.scrollLeft = 0;
    if (cfg.onZoom) cfg.onZoom(T.pps);
  };

  // ------------------------------------------------------------------ editing
  function edit(fn) { cfg.history.begin(); fn(); cfg.changed(); }
  T.edit = edit;
  function rename(track) {
    var input = h('input', { type: 'text', value: track.name, maxlength: 40 });
    U.modal('Rename track', [input], [['cancel', 'Cancel'], ['ok', 'Rename', true]]).then(function (v) { if (v === 'ok' && input.value.trim()) edit(function () { track.name = input.value.trim(); }); });
  }
  function removeTrack(track) {
    var p = cfg.get();
    var go = function () { edit(function () { p.tracks = p.tracks.filter(function (t) { return t !== track; }); T.selection = []; }); cfg.select([]); };
    if (!track.clips.length) return go();
    U.modal('Remove "' + track.name + '"?', [h('p', { text: 'Its ' + track.clips.length + ' clip' + (track.clips.length > 1 ? 's are' : ' is') + ' removed with it.' })], [['cancel', 'Cancel'], ['ok', 'Remove', true]]).then(function (v) { if (v === 'ok') go(); });
  }
  T.addTrack = function (kind) {
    var p = cfg.get(), n = p.tracks.filter(function (t) { return t.kind === kind; }).length + 1;
    edit(function () {
      var t = P.track(kind, (kind === 'audio' ? 'Audio ' : 'Video ') + n);
      if (kind === 'audio') p.tracks.push(t); else p.tracks.unshift(t);
    });
  };
  /** A track of this kind where [start, start+dur) is free (a new one if needed). */
  function trackFor(p, kind, start, dur, prefer) {
    if (prefer && prefer.kind === kind && !prefer.locked && P.fits(prefer, start, dur)) return prefer;
    var list = p.tracks.filter(function (t) { return t.kind === kind && !t.locked; });
    if (kind === 'visual') list.reverse();
    for (var i = 0; i < list.length; i++) if (P.fits(list[i], start, dur)) return list[i];
    var t = P.track(kind, (kind === 'audio' ? 'Audio ' : 'Video ') + (p.tracks.filter(function (x) { return x.kind === kind; }).length + 1));
    if (kind === 'audio') p.tracks.push(t); else p.tracks.unshift(t);
    return t;
  }
  /** Put media on the timeline (at `time` or the playhead): the new clip. */
  T.addMedia = function (m, track, time) {
    var p = cfg.get(), type = m.type === 'model' ? 'model' : m.type;
    var dur = (m.type === 'video' || m.type === 'audio') ? (m.duration || 5) : m.type === 'model' && m.duration ? Math.max(1, m.duration) : 5;
    var start = time === undefined ? cfg.time() : time;
    var clip;
    edit(function () {
      var tr = trackFor(p, P.trackKind(type), start, dur, track);
      clip = P.clip(p, type, { media: m.id, start: start, dur: dur });
      if (type === 'model') clip.model = { clip: (m.clips && m.clips[0]) || '', loop: true, yaw: 25, pitch: 12, dist: 1 };
      tr.clips.push(clip);
      tr.clips.sort(function (a, b) { return a.start - b.start; });
    });
    T.selection = [clip.id];
    cfg.select(T.selection);
    return clip;
  };
  /** Add a title or a colour at the playhead. */
  T.addGenerated = function (type) {
    var p = cfg.get(), start = cfg.time(), clip;
    edit(function () {
      var tr = trackFor(p, 'visual', start, 5, null);
      clip = P.clip(p, type, { start: start, dur: 5 });
      tr.clips.push(clip);
      tr.clips.sort(function (a, b) { return a.start - b.start; });
    });
    T.selection = [clip.id];
    cfg.select(T.selection);
    return clip;
  };
  T.selected = function () {
    var p = cfg.get();
    return T.selection.map(function (id) { return P.findClip(p, id); }).filter(Boolean);
  };
  /** Split the selected clips (or every clip under the playhead) at the playhead. */
  T.split = function () {
    var p = cfg.get(), t = cfg.time(), list = T.selected().filter(function (f) { return t > f.clip.start && t < f.clip.start + f.clip.dur; });
    if (!list.length) list = P.activeAt(p, t).filter(function (a) { return !a.track.locked; }).map(function (a) { return P.findClip(p, a.clip.id); });
    if (!list.length) return;
    var made = [];
    edit(function () { list.forEach(function (f) { var r = P.split(p, f.clip, t); if (r) made.push(r.id); }); });
    T.selection = made;
    cfg.select(T.selection);
  };
  T.remove = function () {
    var p = cfg.get(), ids = T.selection.slice();
    if (!ids.length) return;
    edit(function () { p.tracks.forEach(function (tr) { if (!tr.locked) tr.clips = tr.clips.filter(function (c) { return ids.indexOf(c.id) < 0; }); }); });
    T.selection = [];
    cfg.select([]);
  };
  T.copy = function () { var list = T.selected(); if (list.length) T.clipboard = list.map(function (f) { return { kind: f.track.kind, clip: JSON.parse(JSON.stringify(f.clip)) }; }); };
  T.paste = function () {
    if (!T.clipboard || !T.clipboard.length) return;
    var p = cfg.get(), t = cfg.time(), first = Math.min.apply(null, T.clipboard.map(function (c) { return c.clip.start; })), made = [];
    edit(function () {
      T.clipboard.forEach(function (it) {
        var c = JSON.parse(JSON.stringify(it.clip));
        c.id = U.uid('c');
        c.start = t + (c.start - first);
        trackFor(p, it.kind, c.start, c.dur, null).clips.push(c);
        made.push(c.id);
      });
      p.tracks.forEach(function (tr) { tr.clips.sort(function (a, b) { return a.start - b.start; }); });
    });
    T.selection = made;
    cfg.select(made);
  };
  T.selectAll = function () {
    var p = cfg.get();
    T.selection = [];
    p.tracks.forEach(function (tr) { tr.clips.forEach(function (c) { T.selection.push(c.id); }); });
    cfg.select(T.selection);
  };

  // ------------------------------------------------------------------ dragging clips
  function snapPoints(p, skip) {
    var pts = [0, cfg.time()];
    p.tracks.forEach(function (tr) { tr.clips.forEach(function (c) { if (skip.indexOf(c.id) < 0) { pts.push(c.start, c.start + c.dur); } }); });
    return pts;
  }
  function snapTo(t, pts) {
    if (!T.snap) return t;
    var best = t, bd = 8 / T.pps;
    pts.forEach(function (q) { var d = Math.abs(q - t); if (d < bd) { bd = d; best = q; } });
    return best;
  }
  function down(e) {
    if (e.button !== undefined && e.button !== 0) return;
    var p = cfg.get(), keyEl = e.target.closest('.key');
    if (keyEl) { cfg.seek(+keyEl.dataset.t); return; }
    var el = e.target.closest('.clip');
    if (!el) {
      if (!e.target.closest('.tl-head')) { T.selection = []; cfg.select([]); cfg.seek(Math.max(0, xToTime(e.clientX))); }
      return;
    }
    var f = P.findClip(p, el.dataset.id);
    if (!f) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      var i = T.selection.indexOf(f.clip.id);
      if (i >= 0) T.selection.splice(i, 1); else T.selection.push(f.clip.id);
    } else if (T.selection.indexOf(f.clip.id) < 0) T.selection = [f.clip.id];
    cfg.select(T.selection);
    if (f.track.locked) return;
    e.preventDefault();
    var mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
    var x0 = e.clientX, started = false, moved = T.selected().filter(function (s) { return !s.track.locked; });
    var orig = moved.map(function (s) { return { clip: s.clip, track: s.track, start: s.clip.start, dur: s.clip.dur, in: s.clip.in }; });
    var pts = snapPoints(p, T.selection);
    var media = function (c) { return c.media ? P.media(p, c.media) : null; };
    var move = function (ev) {
      var dt = (ev.clientX - x0) / T.pps;
      if (!started) { if (Math.abs(ev.clientX - x0) < 3 && mode === 'move' && Math.abs(ev.clientY - e.clientY) < 6) return; started = true; cfg.history.begin(); }
      if (mode === 'move') {
        // snap the dragged clip's start or end, move the whole selection by the same amount
        var lead = orig.filter(function (o) { return o.clip.id === f.clip.id; })[0] || orig[0];
        var ns = lead.start + dt, sS = snapTo(ns, pts), sE = snapTo(ns + lead.dur, pts) - lead.dur;
        ns = Math.abs(sS - ns) <= Math.abs(sE - ns) ? sS : sE;
        var shift = Math.max(-Math.min.apply(null, orig.map(function (o) { return o.start; })), ns - lead.start);
        // a single clip can change track (same kind) under the pointer
        var targetTrack = null;
        if (orig.length === 1) {
          var rowEl = document.elementFromPoint(ev.clientX, ev.clientY);
          rowEl = rowEl && rowEl.closest ? rowEl.closest('.tl-row') : null;
          if (rowEl) targetTrack = p.tracks.filter(function (t) { return t.id === rowEl.dataset.track; })[0] || null;
          if (targetTrack && (targetTrack.kind !== lead.track.kind || targetTrack.locked)) targetTrack = null;
        }
        var others = orig.map(function (q) { return q.clip; });
        var fitsAt = function (sh) { return orig.every(function (o) { var tr = targetTrack || o.track; return P.fits(tr, o.start + sh, o.dur, others); }); };
        if (!fitsAt(shift)) {
          // slide as far as it goes towards where the pointer is (up to the neighbouring clip)
          var lo = 0, hi = shift;
          if (!fitsAt(0)) return;
          for (var it = 0; it < 24; it++) { var mid = (lo + hi) / 2; if (fitsAt(mid)) lo = mid; else hi = mid; }
          shift = lo;
          var ends = [];
          orig.forEach(function (o) { var tr = targetTrack || o.track; tr.clips.forEach(function (c) { if (others.indexOf(c) < 0) { ends.push(c.start - (o.start + o.dur)); ends.push(c.start + c.dur - o.start); } }); });
          ends.forEach(function (e2) { if (Math.abs(e2 - shift) < 2 / T.pps && fitsAt(e2)) shift = e2; });
        }
        orig.forEach(function (o) {
          o.clip.start = o.start + shift;
          var cur = P.findClip(p, o.clip.id).track, tr = targetTrack || cur;
          if (tr !== cur) { cur.clips = cur.clips.filter(function (c) { return c !== o.clip; }); tr.clips.push(o.clip); }
        });
      } else {
        orig.forEach(function (o) {
          var c = o.clip, m = media(c), sp = c.speed || 1, minD = 1 / (p.fps || 30), tr = P.findClip(p, c.id).track;
          var others = tr.clips.filter(function (x) { return x !== c; });
          if (mode === 'l') {
            var end = o.start + o.dur, ns2 = snapTo(o.start + dt, pts);
            var lo = Math.max(0, (c.type === 'video' || c.type === 'audio') ? o.start - o.in / sp : 0);
            others.forEach(function (x) { if (x.start + x.dur <= o.start + 1e-6) lo = Math.max(lo, x.start + x.dur); });
            ns2 = U.clamp(ns2, lo, end - minD);
            c.start = ns2; c.dur = end - ns2; c.in = Math.max(0, o.in + (ns2 - o.start) * sp);
          } else {
            var ne = snapTo(o.start + o.dur + dt, pts), hi = Infinity;
            if (m && (c.type === 'video' || c.type === 'audio') && m.duration) hi = o.start + (m.duration - o.in) / sp;
            others.forEach(function (x) { if (x.start >= o.start + o.dur - 1e-6) hi = Math.min(hi, x.start); });
            c.dur = U.clamp(ne, o.start + minD, hi) - o.start;
          }
          c.fadeIn = Math.min(c.fadeIn || 0, c.dur); c.fadeOut = Math.min(c.fadeOut || 0, c.dur);
        });
      }
      cfg.changed(true);
    };
    var up = function () {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (started) { p.tracks.forEach(function (tr) { tr.clips.sort(function (a, b) { return a.start - b.start; }); }); cfg.changed(); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  root.BMTimeline = T;
})(typeof self !== 'undefined' ? self : this);
