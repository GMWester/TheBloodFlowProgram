/*!
 * BleedingGallery volume up to 500 %. A <video>/<audio> element plays at most at 100 %; above
 * that its sound goes through Web Audio: a gain and a limiter (so peaks are squeezed instead
 * of clipping harshly). Web Audio may only hear a file of another origin read with CORS, so
 * the element reads the file again that way (BloodFlow's file addresses allow it); where that
 * fails it stays at 100 % and says so. Licensed GPL-2.0-only.
 *
 *   VolumeBoost.forElement(el, onRefused) -> { level, set(v 0..5) -> Promise<bool>, onchange }
 *   VolumeBoost.row(title, level, set(v)) -> { el, show(v) }   a slider 0-500 % with a warning
 *   VolumeBoost.MAX = 5, VolumeBoost.WARN = 2
 */
(function (root) {
  'use strict';
  var MAX = 5, WARN = 2, shared = null;
  function noop() { /* nothing */ }
  function context() {
    if (!shared) { var C = root.AudioContext || root.webkitAudioContext; shared = new C(); }
    if (shared.state === 'suspended') shared.resume().catch(noop);
    return shared;
  }
  function sameOrigin(u) { try { return new URL(u, location.href).origin === location.origin; } catch (e) { return false; } }
  /** Read the element's file again with CORS (keeps the time, speed and playing). */
  function withCors(el) {
    var src = el.currentSrc || el.src;
    if (!src || /^(blob|data):/.test(src) || el.crossOrigin === 'anonymous' || sameOrigin(src)) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var t = el.currentTime, playing = !el.paused, rate = el.playbackRate;
      var restore = function () { try { el.currentTime = t; } catch (e) { /* not yet */ } el.playbackRate = rate; if (playing) el.play().catch(noop); };
      var done = function () { el.removeEventListener('loadedmetadata', ok); el.removeEventListener('error', bad); setTimeout(function () { el.__reloading = false; }, 0); };
      var ok = function () { done(); restore(); resolve(); };
      var bad = function () {
        done();
        el.__reloading = true;
        el.removeAttribute('crossorigin');
        el.src = src;
        el.addEventListener('loadedmetadata', function back() { el.removeEventListener('loadedmetadata', back); el.__reloading = false; restore(); });
        el.load();
        reject(new Error('cors'));
      };
      el.__reloading = true; // (the viewer ignores errors meanwhile)
      el.addEventListener('loadedmetadata', ok);
      el.addEventListener('error', bad);
      el.crossOrigin = 'anonymous';
      el.src = src;
      el.load();
    });
  }
  function forElement(el, onRefused) {
    var level = el.muted ? 0 : el.volume, graph = null, busy = null, ours = false;
    function apply() {
      ours = true;
      if (!graph) el.volume = Math.min(1, level);
      else { el.volume = 1; graph.gain.gain.value = el.muted ? 0 : level; }
      ours = false;
    }
    el.addEventListener('volumechange', function () {
      if (ours) return;
      // the element's own controls: their volume (up to 100 %) becomes the level
      if (graph) { if (el.volume !== 1) level = el.volume; apply(); } else level = el.volume;
      if (api.onchange) api.onchange(level);
    });
    function build() {
      var c = context(), s = c.createMediaElementSource(el), g = c.createGain(), lim = c.createDynamicsCompressor();
      lim.threshold.value = -2; lim.knee.value = 4; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.2;
      s.connect(g); g.connect(lim); lim.connect(c.destination);
      graph = { gain: g };
    }
    var api = {
      get level() { return level; },
      get gain() { return graph ? graph.gain.gain.value : null; }, // (tests)
      onchange: null,
      set: function (v) {
        level = Math.max(0, Math.min(MAX, +v || 0));
        if (level <= 1 || graph) { apply(); return Promise.resolve(true); }
        if (!busy) {
          busy = withCors(el).then(function () { if (!graph) build(); apply(); busy = null; return true; }, function () {
            busy = null; level = 1; apply();
            if (onRefused) onRefused();
            if (api.onchange) api.onchange(level);
            return false;
          });
        }
        return busy;
      }
    };
    return api;
  }
  /** A volume slider 0-500 % with a warning above 200 %. */
  function row(title, level, set) {
    var box = document.createElement('div'), lab = document.createElement('span'), r = document.createElement('input'), warn = document.createElement('p');
    box.className = 'slider vol'; lab.className = 'small';
    r.type = 'range'; r.min = 0; r.max = MAX * 100; r.step = 5; r.setAttribute('aria-label', title);
    warn.className = 'vol-warn small';
    warn.textContent = 'Above 200 % the sound can distort, and loud sound can harm your hearing and your speakers.';
    var show = function (v) {
      var p = Math.round(v * 100);
      if (document.activeElement !== r) r.value = p;
      lab.textContent = title + ' ' + p + ' %';
      warn.hidden = !(v > WARN + 1e-6);
      box.classList.toggle('loud', v > WARN + 1e-6);
    };
    r.oninput = function () { var v = +r.value / 100; show(v); set(v); };
    show(level);
    box.appendChild(lab); box.appendChild(r); box.appendChild(warn);
    return { el: box, show: show, input: r };
  }
  root.VolumeBoost = { forElement: forElement, row: row, MAX: MAX, WARN: WARN, context: context };
})(typeof self !== 'undefined' ? self : this);
