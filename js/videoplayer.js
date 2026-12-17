/*!
 * BleedingGallery's own video player, for videos the system's player cannot play (see
 * js/video-worker.js). Pictures are drawn with WebGL (VideoFrames from the web view's decoder,
 * or I420 pictures decoded by FFmpeg), the sound plays through Web Audio and is the clock the
 * pictures follow. `player.media` behaves like a <video> element (currentTime, paused, play(),
 * pause(), playbackRate, volume, muted, duration, events), so the gallery's speed, repeat, save
 * frame and "sound from another file" work with it as well. Licensed GPL-2.0-only.
 *
 *   VideoPlayer.open(container, { url, fetchUrl, name, size }, { onState(text), autoplay, sound }) -> player
 *     player.ready (Promise of the stream info), player.media, player.snapshot() -> canvas,
 *     player.setSound(stream), player.setVideo(stream), player.subtitles(stream) -> track,
 *     player.overlay (js/subtitles.js), player.attachment(stream) -> Promise<bytes>,
 *     player.destroy()
 * Subtitles of every subtitle track come with the pictures, so changing tracks is instant.
 */
(function (root) {
  'use strict';
  function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e; }
  function clock(t) { t = Math.max(0, Math.floor(t || 0)); var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s; }

  // ------------------------------------------------------------------ drawing
  var VS = 'attribute vec2 p; attribute vec2 q; varying vec2 uv; void main() { uv = q; gl_Position = vec4(p, 0.0, 1.0); }';
  var FS = 'precision mediump float; varying vec2 uv; uniform sampler2D ty; uniform sampler2D tu; uniform sampler2D tv; uniform int mode; uniform mat3 m;' +
    'void main() { if (mode == 0) { gl_FragColor = vec4(texture2D(ty, uv).rgb, 1.0); return; }' +
    ' vec3 c = vec3(texture2D(ty, uv).r - 0.0625, texture2D(tu, uv).r - 0.5, texture2D(tv, uv).r - 0.5);' +
    ' gl_FragColor = vec4(clamp(m * c, 0.0, 1.0), 1.0); }';
  // limited-range YUV to RGB (columns: Y, U, V)
  var BT601 = [1.1644, 1.1644, 1.1644, 0, -0.3918, 2.0172, 1.5960, -0.8130, 0];
  var BT709 = [1.1644, 1.1644, 1.1644, 0, -0.2132, 2.1124, 1.7927, -0.5329, 0];
  function GLView(canvas) {
    var gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true }) || canvas.getContext('experimental-webgl');
    if (!gl) return null;
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
    gl.useProgram(pr);
    var buf = gl.createBuffer(), pl = gl.getAttribLocation(pr, 'p'), ql = gl.getAttribLocation(pr, 'q');
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(pl); gl.enableVertexAttribArray(ql);
    gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(ql, 2, gl.FLOAT, false, 16, 8);
    var tex = [0, 1, 2].map(function (i) {
      var t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
    gl.uniform1i(gl.getUniformLocation(pr, 'ty'), 0); gl.uniform1i(gl.getUniformLocation(pr, 'tu'), 1); gl.uniform1i(gl.getUniformLocation(pr, 'tv'), 2);
    var um = gl.getUniformLocation(pr, 'mode'), mm = gl.getUniformLocation(pr, 'm');
    var last = null;
    return {
      /** Draw a picture (VideoFrame or { w, h, data } I420) fitted into the canvas, turned by rot degrees. */
      draw: function (pic, w, h, rot, sar) {
        var W = canvas.width, H = canvas.height;
        gl.viewport(0, 0, W, H);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        if (!pic) return;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        if (pic.i420) {
          var d = pic.i420.data, cw = (w + 1) >> 1, ch = (h + 1) >> 1;
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[0]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, w, h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, d.subarray(0, w * h));
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex[1]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, cw, ch, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, d.subarray(w * h, w * h + cw * ch));
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex[2]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, cw, ch, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, d.subarray(w * h + cw * ch, w * h + 2 * cw * ch));
          gl.uniform1i(um, 1);
          gl.uniformMatrix3fv(mm, false, h >= 720 ? BT709 : BT601);
        } else {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[0]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic.frame);
          gl.uniform1i(um, 0);
        }
        // fit, keeping the shape (pixel aspect, turn)
        var turned = rot === 90 || rot === 270, dw = w * (sar || 1), dh = h;
        if (turned) { var t = dw; dw = dh; dh = t; }
        var s = Math.min(W / dw, H / dh), sx = dw * s / W, sy = dh * s / H;
        var uv = [[0, 1], [1, 1], [0, 0], [1, 0]]; // bottom-left, bottom-right, top-left, top-right of the picture
        var k = (rot / 90) | 0;
        for (var r = 0; r < k; r++) uv = [uv[2], uv[0], uv[3], uv[1]]; // turned clockwise
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-sx, -sy, uv[0][0], uv[0][1], sx, -sy, uv[1][0], uv[1][1], -sx, sy, uv[2][0], uv[2][1], sx, sy, uv[3][0], uv[3][1]]), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        last = pic;
      },
      lost: function () { return gl.isContextLost(); }
    };
  }

  // ------------------------------------------------------------------ the player
  function open(container, source, opts) {
    opts = opts || {};
    var box = el('div', 'vp'), canvas = el('canvas', 'vp-canvas'), bar = el('div', 'vp-bar');
    var playB = el('button', 'iconbtn vp-play'), seek = el('input', 'vp-seek'), time = el('span', 'vp-time'), volB = el('input', 'vp-vol'), fullB = el('button', 'iconbtn vp-full');
    var note = el('div', 'vp-note');
    seek.type = 'range'; seek.min = 0; seek.max = 1; seek.step = 0.01; seek.value = 0; seek.setAttribute('aria-label', 'Position');
    volB.type = 'range'; volB.min = 0; volB.max = 5; volB.step = 0.05; volB.value = 1; volB.setAttribute('aria-label', 'Volume (up to 500 %)'); volB.title = 'Volume 100 %';
    playB.setAttribute('aria-label', 'Play'); fullB.setAttribute('aria-label', 'Full screen');
    fullB.innerHTML = '<svg class="ic"><use href="#i-full"/></svg>';
    bar.appendChild(playB); bar.appendChild(seek); bar.appendChild(time); bar.appendChild(volB); bar.appendChild(fullB);
    box.appendChild(canvas); box.appendChild(note); box.appendChild(bar);
    container.appendChild(box);
    var view = GLView(canvas), worker = new Worker('js/video-worker.js');
    var subTracks = {}, attachWait = {};
    // the picture's place in the box (as GLView.draw fits it), for the subtitles
    function pictureRect() {
      // (the canvas fills the box above the bar)
      var v = info && info.video >= 0 ? info.streams[info.video] : null, W = canvas.clientWidth, H = canvas.clientHeight;
      if (!v || !v.width) return { x: 0, y: 0, w: W, h: H };
      var rot = v.rotation || 0, dw = v.width * (v.sar || 1), dh = v.height;
      if (rot === 90 || rot === 270) { var tt = dw; dw = dh; dh = tt; }
      var k = Math.min(W / dw, H / dh);
      return { x: (W - dw * k) / 2, y: (H - dh * k) / 2, w: dw * k, h: dh * k };
    }
    var overlay = root.Subtitles ? root.Subtitles.overlay(box, { rect: pictureRect, videoWidth: function () { return media.videoWidth; }, videoHeight: function () { return media.videoHeight; } }) : null;
    function subTrack(i) {
      if (!subTracks[i]) {
        var s = info && info.streams[i];
        subTracks[i] = root.Subtitles.track({ id: i, kind: s && s.picture ? 'picture' : 'text', format: s && (s.codec === 'ass' || s.codec === 'ssa') ? 'ass' : s ? s.codec : '', header: s && s.header || '' });
      }
      return subTracks[i];
    }
    var Ctx = root.AudioContext || root.webkitAudioContext, ac = new Ctx(), gainN = ac.createGain();
    gainN.connect(ac.destination);
    var stats = { frames: 0, shown: 0, sound: 0 };
    var info = null, gen = 0, paused = true, ended = false, rate = 1, volume = 1, muted = false, duration = 0, destroyed = false;
    var frames = [], shown = null, consumed = 0, sound = [], sources = [], anchor = null, still = 0, wantSeek = null, seeking = false, waitTap = null, workerEnded = false;
    var ev = el('span'), fire = function (n) { ev.dispatchEvent(new Event(n)); };
    var lat = function () {
      try { var ts = ac.getOutputTimestamp && ac.getOutputTimestamp(); if (ts && ts.contextTime > 0 && ts.performanceTime > 0) { var l = ac.currentTime - (ts.contextTime + (performance.now() - ts.performanceTime) / 1000); if (l >= 0 && l < 0.8) return l; } } catch (e) { /* not there */ }
      return Math.min(0.5, (ac.outputLatency || 0) + (ac.baseLatency || 0));
    };
    var hasSound = function () { return info && info.sound >= 0; };
    /** Media time now: what is heard (sound) or the wall clock (no sound). */
    function now() {
      if (paused || !anchor) return still;
      var t;
      if (anchor.audio) t = anchor.m + (ac.currentTime - anchor.lat - anchor.c) * anchor.rate;
      else t = anchor.m + (performance.now() / 1000 - anchor.c) * anchor.rate;
      return Math.max(anchor.m - 0.05, duration ? Math.min(duration, t) : t);
    }
    function restartClock() {
      stopSources();
      if (paused) { anchor = null; return; }
      var useAudio = hasSound() && ac.state === 'running';
      anchor = useAudio ? { audio: true, m: still, c: ac.currentTime + 0.08, rate: rate, lat: lat() } : { audio: false, m: still, c: performance.now() / 1000, rate: rate };
      scheduleSound();
    }
    function stopSources() { sources.forEach(function (s) { try { s.stop(); } catch (e) { /* not started */ } }); sources = []; }
    // ---- sound: chunks from the worker, scheduled ahead against the clock
    function scheduleSound() {
      if (!anchor || !anchor.audio || paused) return;
      var horizon = now() + 1.5;
      for (var i = 0; i < sound.length; i++) {
        var c = sound[i];
        if (c.scheduled || c.t > horizon) continue;
        var n = c.pcm.length / 2, sr = ac.sampleRate, end = c.t + n / sr;
        if (end <= now()) { c.scheduled = true; continue; }
        var buf = ac.createBuffer(2, n, sr), L = buf.getChannelData(0), R = buf.getChannelData(1), p = c.pcm;
        for (var k = 0; k < n; k++) { L[k] = p[k * 2]; R[k] = p[k * 2 + 1]; }
        var s = ac.createBufferSource();
        s.buffer = buf; s.playbackRate.value = anchor.rate; s.connect(gainN);
        var when = anchor.c + (c.t - anchor.m) / anchor.rate, skip = 0;
        if (when < ac.currentTime) { skip = (ac.currentTime - when) * anchor.rate; when = ac.currentTime; }
        if (skip < buf.duration) s.start(when, skip);
        sources.push(s);
        s.onended = (function (src) { return function () { sources = sources.filter(function (x) { return x !== src; }); }; })(s);
        c.scheduled = true;
      }
      // forget what has been heard
      var t0 = now() - 1;
      while (sound.length && sound[0].scheduled && sound[0].t + sound[0].pcm.length / 2 / ac.sampleRate < t0) sound.shift();
    }
    function soundEnd() { var l = sound[sound.length - 1]; return l ? l.t + l.pcm.length / 2 / ac.sampleRate : still; }
    // ---- pictures
    function draw(f) {
      if (!view || !f) return;
      view.draw(f, f.frame ? f.frame.displayWidth || f.frame.codedWidth : f.i420.w, f.frame ? f.frame.displayHeight || f.frame.codedHeight : f.i420.h, info && info.video >= 0 ? info.streams[info.video].rotation : 0, info && info.video >= 0 ? info.streams[info.video].sar : 1);
    }
    function closeFrame(f) { if (f && f.frame) { try { f.frame.close(); } catch (e) { /* closed */ } } }
    function tick() {
      if (destroyed) return;
      var t = now();
      if (!paused && !seeking) {
        // the newest picture whose time has come
        var pick = null;
        while (frames.length && frames[0].t <= t + 0.008) {
          if (pick && pick !== shown) closeFrame(pick);
          pick = frames.shift(); consumed++;
        }
        if (pick) { if (shown && shown !== pick) closeFrame(shown); shown = pick; draw(pick); stats.shown++; stats.t = pick.t; }
        scheduleSound();
        if (workerEnded && !frames.length && (!hasSound() || t >= soundEnd() - 0.05)) {
          if (media.loop) { media.currentTime = 0; } else { still = duration || t; paused = true; ended = true; stopSources(); show(); fire('pause'); fire('ended'); }
        }
        if (Math.floor(t * 4) !== Math.floor((tick.last || 0) * 4)) { tick.last = t; show(); fire('timeupdate'); }
      }
      if (overlay) overlay.update(now());
      ask();
      requestAnimationFrame(tick);
    }
    var asked = 0;
    function ask() {
      var nowMs = performance.now();
      if (nowMs - asked < 100 && !consumed) return;
      asked = nowMs;
      worker.postMessage({ op: 'more', consumed: consumed, frames: 10, soundUntil: now() + 2.5 });
      consumed = 0;
    }
    worker.onmessage = function (e) {
      var d = e.data;
      if (destroyed) { if (d.frame) d.frame.close(); return; }
      if (d.op === 'opened') { onOpened(d.info); return; }
      // subtitles keep their times whatever was asked since: they stay
      if (d.op === 'sub' || d.op === 'subpic') { if (root.Subtitles) subTrack(d.stream).addPacket(d); return; }
      if (d.op === 'attachment') { var aw = attachWait[d.index]; delete attachWait[d.index]; if (aw) aw(d.data); return; }
      if (d.op === 'error') { setNote(d.message); if (opts.onState) opts.onState(d.message); return; }
      if (d.gen !== gen) { if (d.frame) d.frame.close(); return; }
      if (d.op === 'frame') {
        stats.frames++;
        var f = { t: d.t, dur: d.dur, frame: d.frame || null, i420: d.i420 || null };
        frames.push(f);
        if (frames.length > 1 && frames[frames.length - 2].t > f.t) frames.sort(function (a, b) { return a.t - b.t; });
        if (seeking && f.t >= (wantSeek === null ? 0 : wantSeek) - 0.5) {
          // the first picture after seeking: show it
          seeking = false;
          frames.shift();
          if (shown) closeFrame(shown);
          shown = f; draw(f); consumed++;
          fire('seeked');
          if (!paused) restartClock();
        } else if (!shown) { frames.shift(); shown = f; draw(f); consumed++; }
      } else if (d.op === 'sound') {
        stats.sound += d.pcm.length / 2 / ac.sampleRate;
        sound.push({ t: d.t, pcm: d.pcm, scheduled: false });
        if (!info || info.video < 0) { if (seeking) { seeking = false; fire('seeked'); if (!paused) restartClock(); } }
        scheduleSound();
      } else if (d.op === 'end') {
        workerEnded = true; stats.worker = d.dbg; if (d.flushError) stats.flushError = d.flushError;
        // the real length, now that the end is known (files that do not say it, or say it wrong)
        var lastPic = frames.length ? frames[frames.length - 1] : shown, endT = Math.max(hasSound() ? soundEnd() : 0, lastPic ? lastPic.t + (lastPic.dur || 0) : 0);
        if (endT > 0 && (!duration || Math.abs(endT - duration) > 1)) { duration = endT; seek.max = duration; fire('durationchange'); show(); }
      }
    };
    var resolveReady, rejectReady;
    var ready = new Promise(function (res, rej) { resolveReady = res; rejectReady = rej; });
    function onOpened(i) {
      info = i;
      duration = i.duration || 0;
      seek.max = duration || 1;
      if (i.video >= 0 && i.decoder === 'none') { rejectReady(new Error('This video\'s pictures (' + i.streams[i.video].codec + ') cannot be decoded here')); return; }
      // a sound track asked for (another language …)
      if (opts.sound !== undefined && i.streams[opts.sound] && i.streams[opts.sound].kind === 'sound') i.sound = opts.sound;
      var v = i.video >= 0 ? i.streams[i.video] : null;
      if (v) { canvas.width = Math.max(2, Math.round(box.clientWidth * (root.devicePixelRatio || 1))); canvas.height = Math.max(2, Math.round(box.clientHeight * (root.devicePixelRatio || 1))); }
      hasSubs = i.streams.some(function (s) { return s.kind === 'subtitles'; });
      worker.postMessage({ op: 'start', vs: i.video, as: i.sound, rate: ac.sampleRate, at: 0, gen: gen, subs: hasSubs });
      setNote(v ? '' : '♪');
      resolveReady(i);
      fire('loadedmetadata');
      if (opts.autoplay !== false) media.play();
      show();
    }
    var hasSubs = false;
    /** Decode other streams from here on (another sound or picture track). */
    function restartWith(vs2, as2) {
      var t = now();
      info.video = vs2; info.sound = as2;
      gen++;
      frames.forEach(closeFrame); frames = [];
      sound = []; stopSources();
      still = t; wantSeek = t; seeking = true; ended = false; workerEnded = false;
      if (!paused) anchor = null;
      worker.postMessage({ op: 'start', vs: vs2, as: as2, rate: ac.sampleRate, at: t, gen: gen, subs: hasSubs });
      show();
    }
    function setNote(t) { note.textContent = t || ''; note.hidden = !t; }
    function show() {
      playB.innerHTML = '<svg class="ic"><use href="#' + (paused ? 'i-play' : 'i-pause') + '"/></svg>';
      if (document.activeElement !== seek) seek.value = now();
      time.textContent = clock(now()) + ' / ' + clock(duration);
    }
    function doSeek(t) {
      t = Math.max(0, Math.min(duration || t, t));
      gen++;
      frames.forEach(closeFrame); frames = [];
      sound = []; stopSources();
      still = t; wantSeek = t; seeking = true; ended = false; workerEnded = false;
      if (!paused) anchor = null;
      fire('seeking');
      worker.postMessage({ op: 'seek', t: t, gen: gen });
      show();
    }
    // a facade like a <video> element
    var media = {
      get currentTime() { return now(); },
      set currentTime(t) { doSeek(+t || 0); },
      get paused() { return paused; },
      get ended() { return ended; },
      get duration() { return duration; },
      get playbackRate() { return rate; },
      set playbackRate(r) { still = now(); rate = +r || 1; if (!paused) restartClock(); fire('ratechange'); },
      get volume() { return volume; },
      set volume(v) { volume = Math.max(0, Math.min(5, +v)); gainN.gain.value = muted ? 0 : volume; volB.value = volume; volB.title = 'Volume ' + Math.round(volume * 100) + ' %'; box.classList.toggle('loud', volume > 2); fire('volumechange'); },
      get muted() { return muted; },
      set muted(m) { muted = !!m; gainN.gain.value = muted ? 0 : volume; fire('volumechange'); },
      get videoWidth() { var v = info && info.video >= 0 ? info.streams[info.video] : null; return v ? v.width : 0; },
      get videoHeight() { var v = info && info.video >= 0 ? info.streams[info.video] : null; return v ? v.height : 0; },
      loop: false,
      play: function () {
        if (!paused) return Promise.resolve();
        if (ended) { ended = false; doSeek(0); }
        paused = false;
        var go = function () { restartClock(); fire('play'); fire('playing'); show(); };
        if (hasSound() && ac.state !== 'running') {
          ac.resume().then(go, go);
          if (ac.state !== 'running' && !waitTap) {
            // sound may only start after a tap
            var tap = function () { document.removeEventListener('pointerdown', tap, true); waitTap = null; ac.resume().then(function () { if (!paused) restartClock(); }); };
            document.addEventListener('pointerdown', tap, true); waitTap = tap;
          }
          if (ac.state !== 'running') go();
        } else go();
        return Promise.resolve();
      },
      pause: function () { if (paused) return; still = now(); paused = true; anchor = null; stopSources(); sound.forEach(function (c) { c.scheduled = false; }); fire('pause'); show(); },
      addEventListener: function (n, f) { ev.addEventListener(n, f); },
      removeEventListener: function (n, f) { ev.removeEventListener(n, f); }
    };
    playB.onclick = function () { if (paused) media.play(); else media.pause(); };
    seek.oninput = function () { time.textContent = clock(+seek.value) + ' / ' + clock(duration); };
    seek.onchange = function () { doSeek(+seek.value); };
    volB.oninput = function () { media.volume = +volB.value; };
    fullB.onclick = function () { if (document.fullscreenElement) document.exitFullscreen(); else if (box.requestFullscreen) box.requestFullscreen().catch(function () { /* not allowed */ }); };
    canvas.onclick = function () { if (paused) media.play(); else media.pause(); };
    var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () {
      var d = root.devicePixelRatio || 1;
      canvas.width = Math.max(2, Math.round(box.clientWidth * d)); canvas.height = Math.max(2, Math.round(box.clientHeight * d));
      draw(shown);
    }) : null;
    if (ro) ro.observe(box);
    setNote('Opening with BloodFlow\'s own player…');
    worker.postMessage({ op: 'open', url: source.url, blob: source.blob || null, size: source.size || 0 });
    requestAnimationFrame(tick);
    return {
      ready: ready,
      media: media,
      stats: stats,
      get info() { return info; },
      overlay: overlay,
      /** The subtitle track of stream i (its cues so far, more as the video plays). */
      subtitles: function (i) { return subTrack(i); },
      setSound: function (i) { if (info && i !== info.sound) restartWith(info.video, i); },
      setVideo: function (i) { if (info && i !== info.video) restartWith(i, info.sound); },
      /** The bytes of an attachment (a font …). */
      attachment: function (i) { return new Promise(function (res) { attachWait[i] = res; worker.postMessage({ op: 'attachment', index: i }); }); },
      /** The picture on screen as a canvas at its own size (save this frame). */
      snapshot: function () {
        if (!shown) return null;
        var w = shown.frame ? shown.frame.displayWidth : shown.i420.w, h = shown.frame ? shown.frame.displayHeight : shown.i420.h, c = el('canvas');
        c.width = w; c.height = h;
        var tmp = el('canvas'); tmp.width = w; tmp.height = h;
        var gv = GLView(tmp);
        if (gv) { gv.draw(shown, w, h, 0, 1); c.getContext('2d').drawImage(tmp, 0, 0); }
        return c;
      },
      destroy: function () {
        destroyed = true;
        try { worker.postMessage({ op: 'close' }); } catch (e) { /* gone */ }
        setTimeout(function () { worker.terminate(); }, 200);
        frames.forEach(closeFrame); closeFrame(shown); frames = []; shown = null;
        stopSources();
        if (waitTap) document.removeEventListener('pointerdown', waitTap, true);
        if (ro) ro.disconnect();
        if (overlay) overlay.destroy();
        ac.close().catch(function () { /* closed */ });
        box.remove();
      }
    };
  }

  // ------------------------------------------------------------------ thumbnails
  // A picture of a video the system's player cannot show, decoded by FFmpeg in one worker kept
  // for a while (thumbnails come one after another) and drawn by one WebGL canvas.
  var tw = null, twIdle = 0, twGen = 100, twQueue = Promise.resolve(), tgl = null;
  function thumbWorker() {
    clearTimeout(twIdle);
    if (!tw) tw = new Worker('js/video-worker.js');
    return tw;
  }
  function idleThumbWorker() {
    clearTimeout(twIdle);
    twIdle = setTimeout(function () { if (tw) { tw.terminate(); tw = null; } tgl = null; }, 30000);
  }
  function grab(source, at) {
    var w = thumbWorker(), gen = ++twGen;
    return new Promise(function (resolve, reject) {
      var info = null, timer = setTimeout(function () { done(new Error('The video took too long to read')); }, 45000);
      function done(err, res) {
        clearTimeout(timer);
        w.onmessage = null;
        try { w.postMessage({ op: 'close' }); } catch (e) { /* gone */ }
        idleThumbWorker();
        if (err) reject(err); else resolve(res);
      }
      w.onmessage = function (e) {
        var d = e.data || {};
        if (d.op === 'opened') {
          info = d.info;
          var vs = info.video >= 0 ? info.streams[info.video] : null;
          if (!vs || !vs.canDecode) { done(new Error('no picture')); return; }
          var t = at !== undefined ? at : info.duration > 0 ? Math.min(2, info.duration * 0.1) : 0;
          w.postMessage({ op: 'start', vs: info.video, as: -1, rate: 48000, at: t, gen: gen, soft: true });
        } else if (d.op === 'frame') {
          if (d.gen !== gen) { if (d.frame) d.frame.close(); return; }
          if (d.frame) { d.frame.close(); return; }
          var vs2 = info.streams[info.video], rot = ((vs2.rotation || 0) % 360 + 360) % 360, side = rot === 90 || rot === 270;
          var pw = Math.max(1, Math.round(d.i420.w * (vs2.sar || 1))), ph = d.i420.h;
          var cw = side ? ph : pw, ch = side ? pw : ph;
          if (!tgl || tgl.canvas.width !== cw || tgl.canvas.height !== ch) {
            var gc = el('canvas'); gc.width = cw; gc.height = ch;
            tgl = { canvas: gc, view: GLView(gc) };
          }
          if (!tgl.view) { done(new Error('no WebGL')); return; }
          tgl.view.draw({ i420: d.i420 }, d.i420.w, d.i420.h, rot, vs2.sar || 1);
          var out = el('canvas'); out.width = cw; out.height = ch;
          out.getContext('2d').drawImage(tgl.canvas, 0, 0);
          done(null, { canvas: out, duration: info.duration || 0, width: cw, height: ch });
        } else if (d.op === 'error') done(new Error(d.message || 'error'));
        else if (d.op === 'end' && d.gen === gen) done(new Error('no picture'));
      };
      w.postMessage({ op: 'open', url: source.url, blob: source.blob || null, size: source.size || 0 });
    });
  }
  /**
   * A picture from a video the system cannot decode: { canvas, duration, width, height }, at
   * `at` seconds (default a tenth of the way in, at most 2 s). One at a time.
   */
  function thumbnail(source, at) {
    var job = twQueue.then(function () { return grab(source, at); });
    twQueue = job.catch(function () { /* next */ });
    return job;
  }

  root.VideoPlayer = { open: open, thumbnail: thumbnail };
})(typeof self !== 'undefined' ? self : this);
