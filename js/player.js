/*!
 * BloodMedia playback: plays the timeline in the preview with sound (each video and sound
 * clip plays from its own element, kept in step with the timeline clock), scrubs and steps
 * frame by frame with exact frames.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, R = root.BMRender;
  var PL = { time: 0, playing: false, loop: false, canvas: null, ctx: null, project: null, listeners: [] };
  var clock = { t0: 0, c0: 0 }, raf = 0, drawToken = 0;

  PL.init = function (canvas, getProject) {
    PL.canvas = canvas;
    PL.ctx = canvas.getContext('2d');
    PL.get = getProject;
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(function () { PL.fit(); }).observe(canvas.parentNode);
    PL.fit();
  };
  PL.onTime = function (fn) { PL.listeners.push(fn); };
  function emit() { PL.listeners.forEach(function (fn) { try { fn(PL.time, PL.playing); } catch (e) { console.error(e); } }); }
  /** Size the preview canvas to its box (keeping the project's shape) at screen resolution. */
  PL.fit = function () {
    var p = PL.get(), box = PL.canvas.parentNode.getBoundingClientRect(), d = root.devicePixelRatio || 1;
    if (!p || !box.width) return;
    var s = Math.min(box.width / p.width, box.height / p.height);
    var w = Math.max(2, Math.floor(p.width * s)), h = Math.max(2, Math.floor(p.height * s));
    PL.canvas.style.width = w + 'px'; PL.canvas.style.height = h + 'px';
    var cw = Math.round(w * d), ch = Math.round(h * d);
    if (PL.canvas.width !== cw || PL.canvas.height !== ch) { PL.canvas.width = cw; PL.canvas.height = ch; }
    PL.redraw();
  };
  /** Draw the current frame exactly (paused) or as it is (playing). */
  PL.redraw = function () {
    var p = PL.get();
    if (!p || !PL.ctx) return Promise.resolve();
    if (PL.playing) { R.draw(PL.ctx, p, PL.time, { missing: true }); return Promise.resolve(); }
    var token = ++drawToken, stale = function () { return token !== drawToken || PL.playing; };
    R.draw(PL.ctx, p, PL.time, { missing: true });
    return R.seekAll(p, PL.time, p.fps, stale).then(function () { if (!stale()) R.draw(PL.ctx, p, PL.time, { missing: true }); });
  };
  PL.duration = function () { var p = PL.get(); return p ? P.duration(p) : 0; };

  function mediaClips(p) {
    var out = [];
    p.tracks.forEach(function (t) { t.clips.forEach(function (c) { if (c.type === 'video' || c.type === 'audio') out.push({ track: t, clip: c }); }); });
    return out;
  }
  /** Keep every video/sound element in step with the clock at time t. */
  function syncMedia(p, t, starting) {
    mediaClips(p).forEach(function (a) {
      var c = a.clip, store = c.type === 'audio' ? R.audios : R.videos, entry = store[c.id];
      var active = t >= c.start && t < c.start + c.dur;
      if (!entry) { if (active || (t < c.start && c.start - t < 3)) R.mediaEl(p, c).catch(function () { /* missing */ }); return; }
      var el = entry.el;
      if (!el) return;
      if (!active || !PL.playing) { if (!el.paused) el.pause(); entry.playAsked = 0; return; }
      var lt = t - c.start, target = c.in + lt * (c.speed || 1);
      var vol = U.clamp(R.value(c, 'volume', lt, c.volume === undefined ? 1 : c.volume), 0, 1) * R.fade(c, lt);
      el.muted = !!(a.track.muted || c.muted);
      el.volume = U.clamp(vol, 0, 1);
      if (el.playbackRate !== (c.speed || 1)) el.playbackRate = c.speed || 1;
      if (target >= (el.duration || 1e9)) { if (!el.paused) el.pause(); return; }
      var now = performance.now();
      if (el.paused) {
        if (entry.playAsked && now - entry.playAsked < 1500) return; // starting
        el.currentTime = target;
        entry.playAsked = now; entry.fixedAt = now;
        var pr = el.play();
        if (pr && pr.then) pr.then(function () { entry.playAsked = 0; }, function () { entry.playAsked = 0; /* autoplay rules: the next tick tries again */ });
      } else if (starting || (Math.abs(el.currentTime - target) > 0.3 && now - (entry.fixedAt || 0) > 1000)) {
        // put a drifting video back in step, at most once a second (seeking restarts its decoder)
        el.currentTime = target;
        entry.fixedAt = now;
      }
    });
  }
  function tick() {
    raf = 0;
    if (!PL.playing) return;
    var p = PL.get(), t = clock.t0 + (performance.now() - clock.c0) / 1000, end = P.duration(p);
    if (t >= end) {
      if (PL.loop && end > 0) { t = 0; clock.t0 = 0; clock.c0 = performance.now(); syncMedia(p, 0, true); }
      else { PL.time = end; PL.pause(); return; }
    }
    PL.time = t;
    syncMedia(p, t, false);
    R.draw(PL.ctx, p, t, { missing: true });
    emit();
    raf = requestAnimationFrame(tick);
  }
  PL.play = function () {
    var p = PL.get();
    if (!p || PL.playing) return;
    if (PL.time >= P.duration(p) - 1e-3) PL.time = 0;
    R.prepare(p);
    PL.playing = true;
    clock.t0 = PL.time; clock.c0 = performance.now();
    syncMedia(p, PL.time, true);
    emit();
    raf = requestAnimationFrame(tick);
  };
  PL.pause = function () {
    var p = PL.get();
    PL.playing = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (p) syncMedia(p, PL.time, false);
    emit();
    PL.redraw();
  };
  PL.toggle = function () { if (PL.playing) PL.pause(); else PL.play(); };
  PL.seek = function (t) {
    var p = PL.get();
    PL.time = Math.max(0, Math.min(t, Math.max(P.duration(p), 0)));
    if (PL.playing) { clock.t0 = PL.time; clock.c0 = performance.now(); syncMedia(p, PL.time, true); }
    emit();
    return PL.redraw();
  };
  /** One frame forward (1) or back (-1). */
  PL.step = function (n) {
    var p = PL.get();
    if (PL.playing) PL.pause();
    var f = 1 / (p.fps || 30);
    return PL.seek(Math.round(PL.time / f + n) * f);
  };
  /** Stop everything (a project is closed). */
  PL.stop = function () {
    PL.pause();
    [R.videos, R.audios].forEach(function (store) { Object.keys(store).forEach(function (id) { var e = store[id]; if (e.el) { e.el.pause(); e.el.removeAttribute('src'); try { e.el.load(); } catch (er) { /* gone */ } U.detach(e.el); } delete store[id]; }); });
    Object.keys(R.scenes).forEach(function (id) { delete R.scenes[id]; });
  };
  root.BMPlayer = PL;
})(typeof self !== 'undefined' ? self : this);
