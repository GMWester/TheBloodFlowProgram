/*!
 * BleedingGallery: a video with its sound from another file (an .ac3, .dts, .mka, .m4a … next
 * to it, or any file you choose). Licensed GPL-2.0-only.
 *
 * Sound the web view can play goes through an <audio> element kept in step with the video.
 * Other sound (AC-3, E-AC-3, DTS, TrueHD, and these inside MKA/MP4) is decoded by FFmpeg in
 * js/audio-worker.js and played with Web Audio, a second ahead, scheduled against the
 * video's clock: play, pause, seeking, speed and drift (checked four times a second) all
 * follow the video. An offset moves the sound earlier or later.
 *
 *   AudioTrack.attach(video, source, opts) -> track: { ready, info, stop(), setOffset(s),
 *     setVolume(v), heard() }   source = { url, fetchUrl?, name, size?, blob? };
 *     opts = { offset, volume, onState(text), decode (always FFmpeg), noDrift }
 *   AudioTrack.clock() -> a stand-in for the video when a sound plays alone
 */
(function (root) {
  'use strict';
  var NATIVE = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg; codecs=opus', wav: 'audio/wav', flac: 'audio/flac', weba: 'audio/webm', caf: 'audio/x-caf' };
  function ext(n) { var m = /\.([a-z0-9]+)$/i.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; }

  // ------------------------------------------------------------------ the decoding worker
  function Decoder() {
    var w = new Worker('js/audio-worker.js'), seq = 0, waiting = {};
    w.onmessage = function (e) { var d = e.data, p = waiting[d.id]; if (!p) return; delete waiting[d.id]; if (d.ok) p.resolve(d.result); else p.reject(new Error(d.error)); };
    w.onerror = function (e) { Object.keys(waiting).forEach(function (k) { waiting[k].reject(new Error((e && e.message) || 'The sound decoder stopped')); }); waiting = {}; };
    this.call = function (op, data) {
      return new Promise(function (resolve, reject) { var id = ++seq; waiting[id] = { resolve: resolve, reject: reject }; data.op = op; data.id = id; w.postMessage(data); });
    };
    this.end = function () { try { w.terminate(); } catch (e) { /* gone */ } };
  }

  // ------------------------------------------------------------------ Web Audio player
  /** Run `fn` at the next tap or key press (sound may only start after one). */
  function onGesture(fn) {
    var go = function () { document.removeEventListener('pointerdown', go, true); document.removeEventListener('keydown', go, true); fn(); };
    document.addEventListener('pointerdown', go, true);
    document.addEventListener('keydown', go, true);
    return function () { document.removeEventListener('pointerdown', go, true); document.removeEventListener('keydown', go, true); };
  }
  function WebAudioTrack(video, src, opts) {
    var self = this, Ctx = root.AudioContext || root.webkitAudioContext;
    var ctx = new Ctx(), gain = ctx.createGain(), dec = new Decoder();
    gain.connect(ctx.destination);
    gain.gain.value = opts.volume === undefined ? 1 : opts.volume;
    var offset = opts.offset || 0, sources = [], gen = 0, anchor = null, nextT = 0, busy = false, stopped = false, ended = false, opened = false, waitTap = null;
    var AHEAD = 1.6, PIECE = 0.8;
    self.info = null;
    function media() { return video.currentTime + offset; } // sound time that belongs to the frame shown
    function flush() {
      gen++;
      sources.forEach(function (s) { try { s.stop(); } catch (e) { /* not started */ } });
      sources = [];
      anchor = null; busy = false;
    }
    /** Start again from the video's time (after play, seeking, speed changes or drift). */
    function sync(e) {
      log(['sync', e && e.type ? e.type : String(e || ''), +ctx.currentTime.toFixed(3), +video.currentTime.toFixed(3)]);
      flush();
      if (!opened || video.paused || video.ended || stopped) return;
      if (ctx.state !== 'running') {
        // not allowed to sound yet: start at the next tap
        ctx.resume().then(function () { if (!stopped && ctx.state === 'running') sync(); }, function () { /* later */ });
        if (!waitTap) waitTap = onGesture(function () { waitTap = null; ctx.resume().then(function () { if (!stopped) sync(); }); });
        if (opts.onState) opts.onState('Tap to hear the sound');
        return;
      }
      // the first sound starts LEAD seconds from now (time to decode it); it is heard `lat` later
      var rate = video.playbackRate || 1, lat = latency(), LEAD = 0.12;
      anchor = { m: Math.max(0, media() + (LEAD + lat) * rate), c: ctx.currentTime + LEAD, rate: rate, lat: lat };
      nextT = anchor.m;
      ended = false;
      fill();
    }
    function fill() {
      if (!anchor || busy || stopped || ended) return;
      var have = (nextT - anchor.m) / anchor.rate - (ctx.currentTime - anchor.c);
      if (have > AHEAD) return;
      busy = true;
      var g = gen, from = nextT, a = anchor;
      dec.call('read', { from: from, seconds: PIECE }).then(function (r) {
        if (g !== gen) return;
        busy = false;
        var n = r.pcm.length / 2;
        if (n > 0) {
          var buf = ctx.createBuffer(2, n, ctx.sampleRate), L = buf.getChannelData(0), R = buf.getChannelData(1), p = r.pcm;
          for (var i = 0; i < n; i++) { L[i] = p[i * 2]; R[i] = p[i * 2 + 1]; }
          var s = ctx.createBufferSource();
          s.buffer = buf;
          s.playbackRate.value = a.rate;
          s.connect(gain);
          var when = a.c + (from - a.m) / a.rate, skip = 0;
          if (when < ctx.currentTime) { skip = (ctx.currentTime - when) * a.rate; when = ctx.currentTime; log(['late', +from.toFixed(3), +skip.toFixed(4)]); }
          if (skip < buf.duration) s.start(when, skip);
          s.onended = function () { sources = sources.filter(function (x) { return x !== s; }); };
          sources.push(s);
        }
        nextT = from + n / ctx.sampleRate;
        if (r.end) ended = true;
        fill();
      }, function (e) { if (g === gen) { busy = false; if (opts.onState) opts.onState('Sound: ' + e.message); } });
    }
    /** Seconds from the graph to the ear: from the output timestamp, else the reported latencies. */
    function latency() {
      try {
        var ts = ctx.getOutputTimestamp && ctx.getOutputTimestamp();
        if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
          var l = ctx.currentTime - (ts.contextTime + (performance.now() - ts.performanceTime) / 1000);
          if (l >= 0 && l < 0.8) return l;
        }
      } catch (e) { /* not there */ }
      return Math.min(0.5, (ctx.outputLatency || 0) + (ctx.baseLatency || 0));
    }
    /** Sound time being heard now, or null before the first sound. */
    self.heard = function () {
      if (!anchor || ctx.state !== 'running') return null;
      var t = ctx.currentTime - anchor.lat;
      return t < anchor.c ? null : anchor.m + (t - anchor.c) * anchor.rate;
    };
    self._log = [];
    function log(x) { self._log.push(x); if (self._log.length > 60) self._log.shift(); } // for finding faults
    self._ctx = ctx;
    self._gain = gain;
    self._anchor = function () { return anchor; };
    // drift: where the sound is against where the video is
    var tick = setInterval(function () {
      if (!anchor || video.paused) return;
      var heard = self.heard();
      if (!opts.noDrift && heard !== null && ctx.currentTime > anchor.c + anchor.lat + 0.3 && Math.abs(heard - media()) > 0.09) sync('drift ' + (heard - media()).toFixed(3));
      else fill();
    }, 250);
    var on = { play: sync, playing: sync, pause: flush, seeking: flush, seeked: sync, ratechange: sync, waiting: flush, ended: flush };
    Object.keys(on).forEach(function (k) { video.addEventListener(k, on[k]); });
    var msg = { url: src.url, blob: src.blob || null, size: src.size || 0, rate: ctx.sampleRate, track: src.track || 0 };
    self.ready = dec.call('open', msg).catch(function (e) {
      // a format FFmpeg has no decoder for stays an error; otherwise the worker could not read the
      // file's address: read it here and hand it over
      if (msg.blob || /^(This sound|There is no sound)/.test(e.message)) throw e;
      return fetch(src.fetchUrl || src.url).then(function (r) { if (!r.ok && r.status !== 0) throw new Error('Cannot read the sound file (' + r.status + ')'); return r.blob(); }).then(function (b) {
        msg.blob = b;
        return dec.call('open', msg);
      });
    }).then(function (info) {
      self.info = info;
      opened = true;
      if (!stopped) sync();
      return info;
    });
    self.setOffset = function (s) { offset = s; sync(); };
    self.setVolume = function (v) { gain.gain.value = v; };
    self.stop = function () {
      stopped = true;
      flush();
      clearInterval(tick);
      if (waitTap) waitTap();
      Object.keys(on).forEach(function (k) { video.removeEventListener(k, on[k]); });
      dec.call('close', {}).catch(function () { /* gone */ }).then(function () { dec.end(); });
      ctx.close().catch(function () { /* closed */ });
    };
  }

  // ------------------------------------------------------------------ <audio> element player
  function ElementTrack(video, src, opts) {
    var self = this, a = new Audio(), offset = opts.offset || 0, stopped = false, waitTap = null;
    a.preload = 'auto';
    a.volume = opts.volume === undefined ? 1 : opts.volume;
    a.src = src.blobUrl || src.url;
    function want() { return video.currentTime + offset; }
    function sync() {
      if (stopped) return;
      a.playbackRate = video.playbackRate || 1;
      if (Math.abs(a.currentTime - want()) > 0.06) { try { a.currentTime = Math.max(0, want()); } catch (e) { /* not ready */ } }
      if (video.paused || video.ended) a.pause();
      else a.play().catch(function () { if (!waitTap) waitTap = onGesture(function () { waitTap = null; sync(); }); if (opts.onState) opts.onState('Tap to hear the sound'); });
    }
    var tick = setInterval(function () {
      if (video.paused || a.paused) return;
      var d = a.currentTime - want();
      if (Math.abs(d) > 0.12) a.currentTime = Math.max(0, want()); // a jump: back in step
      else a.playbackRate = (video.playbackRate || 1) * (1 - Math.max(-0.03, Math.min(0.03, d))); // small drift: catch up softly
    }, 250);
    var on = { play: sync, pause: sync, seeked: sync, ratechange: sync, ended: sync };
    Object.keys(on).forEach(function (k) { video.addEventListener(k, on[k]); });
    self.ready = new Promise(function (resolve, reject) {
      a.oncanplay = function () { a.oncanplay = null; a.onerror = null; self.info = { duration: a.duration, codec: ext(src.name), native: true }; sync(); resolve(self.info); };
      a.onerror = function () { reject(new Error('not playable here')); };
      setTimeout(function () { if (a.oncanplay) reject(new Error('not playable here')); }, 8000);
    });
    self.setOffset = function (s) { offset = s; sync(); };
    var boost = null;
    // above 100 %: through Web Audio (js/volume.js)
    self.setVolume = function (v) {
      v = Math.max(0, v);
      if (v <= 1 && !boost) { a.volume = v; return; }
      if (!boost && root.VolumeBoost) boost = root.VolumeBoost.forElement(a);
      if (boost) boost.set(v); else a.volume = Math.min(1, v);
    };
    self.heard = function () { return a.paused ? null : a.currentTime; };
    self.stop = function () { stopped = true; clearInterval(tick); if (waitTap) waitTap(); Object.keys(on).forEach(function (k) { video.removeEventListener(k, on[k]); }); a.pause(); a.removeAttribute('src'); a.load(); };
  }

  // ------------------------------------------------------------------ a clock for sound alone
  /**
   * Stands in for a <video> when a sound plays on its own: play(), pause(), currentTime,
   * playbackRate, paused, ended and their events. While sound is heard, its time is the clock.
   */
  function Clock() {
    var t = 0, since = null, rate = 1, ended = false, ev = document.createElement('span'), c = { duration: 0, muted: false, volume: 1, track: null };
    var now = function () { return performance.now() / 1000; };
    var fire = function (n) { ev.dispatchEvent(new Event(n)); };
    var clampT = function (x) { return Math.max(0, c.duration ? Math.min(c.duration, x) : x); };
    Object.defineProperty(c, 'currentTime', {
      get: function () {
        if (since === null) return t;
        var h = c.track && c.track.heard ? c.track.heard() : null;
        t = clampT(h !== null && h !== undefined ? h : t + (now() - since) * rate);
        since = now();
        return t;
      },
      set: function (v) { t = clampT(+v || 0); ended = false; if (since !== null) since = now(); fire('seeking'); fire('seeked'); fire('timeupdate'); }
    });
    Object.defineProperty(c, 'playbackRate', {
      get: function () { return rate; },
      set: function (r) { t = c.currentTime; rate = +r || 1; fire('ratechange'); }
    });
    Object.defineProperty(c, 'paused', { get: function () { return since === null; } });
    Object.defineProperty(c, 'ended', { get: function () { return ended; } });
    c.play = function () {
      if (since === null) { if (ended || (c.duration && t >= c.duration - 0.05)) t = 0; ended = false; since = now(); fire('play'); fire('playing'); }
      return Promise.resolve();
    };
    c.pause = function () { if (since !== null) { t = c.currentTime; since = null; fire('pause'); } };
    c.addEventListener = function (n, f) { ev.addEventListener(n, f); };
    c.removeEventListener = function (n, f) { ev.removeEventListener(n, f); };
    c.timer = setInterval(function () {
      if (since === null) return;
      var x = c.currentTime;
      fire('timeupdate');
      if (c.duration && x >= c.duration - 0.02) { t = c.duration; since = null; ended = true; fire('pause'); fire('ended'); }
    }, 200);
    c.stop = function () { clearInterval(c.timer); since = null; };
    return c;
  }

  /**
   * Play `source` in step with `video` (whose own sound is muted meanwhile). Sound the web view
   * plays itself goes through <audio>; the rest (or when that fails) through FFmpeg.
   */
  function attach(video, source, opts) {
    opts = opts || {};
    var e = ext(source.name), wasMuted = video.muted, track = null;
    video.muted = true;
    var useNative = !opts.decode && !!NATIVE[e] && document.createElement('audio').canPlayType(NATIVE[e]) !== '';
    var make = function (native) { track = native ? new ElementTrack(video, source, opts) : new WebAudioTrack(video, source, opts); return track.ready; };
    var ready = (useNative ? make(true).catch(function () { track.stop(); return make(false); }) : make(false));
    var api = {
      ready: ready,
      get info() { return track && track.info; },
      setOffset: function (s) { if (track) track.setOffset(s); },
      setVolume: function (v) { if (track) track.setVolume(v); },
      heard: function () { return track && track.heard ? track.heard() : null; },
      debug: function () { return track; },
      stop: function () { if (track) track.stop(); video.muted = wasMuted; }
    };
    ready.catch(function () { video.muted = wasMuted; });
    return api;
  }

  root.AudioTrack = { attach: attach, clock: Clock, ext: ext, NATIVE: NATIVE };
})(typeof self !== 'undefined' ? self : this);
