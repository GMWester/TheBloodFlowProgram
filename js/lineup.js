/*!
 * BloodExtractor Line up: a sound or subtitle track moved, and sped up or slowed down, against the
 * video while watching and listening. Licensed GPL-2.0-only.
 *
 *   LineUp.open({ engine, dialog, video: { file, stream, title }, track: { file, stream, title,
 *       start, speed, keepPitch } }) -> Promise<{ start, speed, keepPitch } | null (cancelled)>
 *   LineUp.state() -> what the open panel is doing (for tests)
 *
 * The video plays in the web view when it can (from the file itself), else as a short clip FFmpeg
 * makes of the chosen spot (H.264, or VP8 where H.264 does not play). The sound is decoded once
 * around the spot at the chosen speed (js/timing.js, the same filters as the new file) and played
 * in step with the picture through Web Audio, so moving it is heard at once. Subtitles are drawn
 * over the picture; their sound to judge by is the video's own.
 */
(function (root) {
  'use strict';
  var Tm = root.Timing;
  var L = {}, S = null;
  var AHEAD = 45, BEHIND = 15, MARGIN = 15, CLIP = 12, OUT_OF_STEP = 0.04;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function button(text, cls) { var b = el('button', 'bf-btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; return b; }
  function span(x) { x = Math.abs(x); return x < 60 ? x.toFixed(1) + ' s' : Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0'); }
  function signed(x) { return (x < 0 ? '−' : '+') + Math.abs(x).toFixed(3) + ' s'; }
  function clock(t) { t = Math.max(0, t || 0); return Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0'); }

  L.state = function () {
    if (!S) return { open: false, ready: false };
    return { open: true, ready: ready(), native: S.native, videoReady: S.video.readyState >= 2, buffer: S.buf ? S.buf.duration : 0,
      start: S.start, speed: S.speed, keepPitch: S.keepPitch, playing: !S.video.paused, drift: S.drift, time: now() };
  };

  L.open = function (o) {
    if (S) finish(null);
    return new Promise(function (resolve) { build(o, resolve); });
  };

  // ------------------------------------------------------------------ the panel
  function build(o, resolve) {
    var isSound = o.track.stream.type === 'audio';
    S = { o: o, resolve: resolve, sound: isSound, start: +o.track.start || 0, speed: +o.track.speed || 1, keepPitch: !!o.track.keepPitch,
      busy: 0, native: false, clipAt: 0, len: 0, trackLen: 0, buf: null, win: null, node: null, drift: 0, cues: null,
      urls: [], jobs: Promise.resolve(), closed: false };
    var d = o.dialog;
    d.textContent = '';
    var box = el('div', 'lu');
    var head = el('div', 'lu-head');
    head.appendChild(el('strong', '', 'Line up: ' + (o.track.title || (isSound ? 'Sound' : 'Subtitles'))));
    head.appendChild(el('span', 'muted', 'against ' + (o.video.title || 'the video')));
    box.appendChild(head);

    var stage = el('div', 'lu-stage'), video = el('video');
    video.muted = true; video.playsInline = true; video.preload = 'auto';
    S.video = video; S.subs = el('div', 'lu-subs'); S.wait = el('div', 'lu-wait', 'Getting the preview ready…');
    stage.appendChild(video); stage.appendChild(S.subs); stage.appendChild(S.wait);
    box.appendChild(stage);

    var tr = el('div', 'lu-transport');
    S.play = button('▶ Play'); S.play.id = 'lu-play';
    S.pos = el('input'); S.pos.type = 'range'; S.pos.id = 'lu-pos'; S.pos.min = '0'; S.pos.step = '0.01'; S.pos.value = '0'; S.pos.setAttribute('aria-label', 'Where in the video');
    S.time = el('span', 'lu-time', '0:00.0');
    tr.appendChild(S.play); tr.appendChild(S.pos); tr.appendChild(S.time);
    box.appendChild(tr);

    var row = el('div', 'lu-row');
    row.appendChild(el('span', 'lu-label', 'Start'));
    [-1, -0.1, -0.01].forEach(function (n) { row.appendChild(nudge(n)); });
    S.startBox = el('input'); S.startBox.id = 'lu-start'; S.startBox.type = 'text'; S.startBox.inputMode = 'decimal'; S.startBox.setAttribute('aria-label', 'Start, in seconds from the start of the video');
    row.appendChild(S.startBox);
    [0.01, 0.1, 1].forEach(function (n) { row.appendChild(nudge(n)); });
    S.startText = el('span', 'lu-start-text');
    row.appendChild(S.startText);
    box.appendChild(row);

    var row2 = el('div', 'lu-row');
    row2.appendChild(el('span', 'lu-label', 'Speed'));
    S.speedSel = el('select'); S.speedSel.id = 'lu-speed';
    Tm.SPEEDS.forEach(function (s) { var op = el('option', '', s.label); op.value = s.id; S.speedSel.appendChild(op); });
    var own = el('option', '', 'Your own…'); own.value = 'own'; S.speedSel.appendChild(own);
    S.own = el('input'); S.own.id = 'lu-own'; S.own.type = 'number'; S.own.min = '50'; S.own.max = '200'; S.own.step = '0.001'; S.own.setAttribute('aria-label', 'Speed in percent');
    S.ownWrap = el('label', 'lu-own'); S.ownWrap.appendChild(S.own); S.ownWrap.appendChild(document.createTextNode(' %'));
    row2.appendChild(S.speedSel); row2.appendChild(S.ownWrap);
    S.pitchWrap = el('label', 'lu-pitch'); S.pitch = el('input'); S.pitch.type = 'checkbox'; S.pitch.id = 'lu-pitch';
    S.pitchWrap.appendChild(S.pitch); S.pitchWrap.appendChild(document.createTextNode(' Keep the pitch'));
    if (isSound) row2.appendChild(S.pitchWrap);
    box.appendChild(row2);

    S.bar = el('div', 'lu-bar');
    S.laneVideo = el('div', 'lane video'); S.laneVideo.appendChild(el('span'));
    S.laneTrack = el('div', 'lane track');
    ['out before', 'in', 'out after'].forEach(function (c) { S.laneTrack.appendChild(el('span', c)); });
    S.bar.appendChild(S.laneVideo); S.bar.appendChild(S.laneTrack);
    box.appendChild(S.bar);
    S.barText = el('div', 'lu-bar-text muted');
    box.appendChild(S.barText);

    var foot = el('div', 'lu-foot'), cancel = button('Cancel'), done = button('Done', 'primary');
    cancel.id = 'lu-cancel'; done.id = 'lu-done';
    foot.appendChild(cancel); foot.appendChild(done);
    box.appendChild(foot);
    d.appendChild(box);

    // ---------------------------------------------------------------- wiring
    S.startBox.onchange = function () { var v = parseFloat(S.startBox.value.replace(',', '.').replace(/[\s+]/g, '').replace('−', '-')); setStart(isFinite(v) ? v : S.start); };
    S.speedSel.onchange = function () {
      if (S.speedSel.value === 'own') { S.ownWrap.hidden = false; S.own.value = String(+(S.speed * 100).toFixed(3)); S.own.focus(); return; }
      S.ownWrap.hidden = true;
      setSpeed(Tm.SPEEDS.filter(function (s) { return s.id === S.speedSel.value; })[0].v);
    };
    S.own.onchange = function () { var p = parseFloat(S.own.value); if (p >= 50 && p <= 200) setSpeed(p / 100); else S.own.value = String(+(S.speed * 100).toFixed(3)); };
    S.pitch.onchange = function () { S.keepPitch = S.pitch.checked; refreshSound(); };
    S.play.onclick = function () { if (!ready()) return; if (S.video.paused) playFrom(); else S.video.pause(); };
    S.pos.oninput = function () { S.time.textContent = clock(+S.pos.value); };
    S.pos.onchange = function () { seek(+S.pos.value); };
    // the video's events reach this panel only while it is open (pausing it on close fires one more)
    var on = function (type, fn) { video.addEventListener(type, function () { if (S && S.video === video) fn(); }); };
    on('play', function () { S.play.textContent = '❚❚ Pause'; if (S.ctx) S.ctx.resume(); restart(); });
    on('pause', function () { S.play.textContent = '▶ Play'; stopNode(); });
    on('seeked', restart);
    on('timeupdate', showTime);
    on('ended', stopNode);
    cancel.onclick = function () { finish(null); };
    done.onclick = function () { finish({ start: S.start, speed: S.speed, keepPitch: S.keepPitch }); };
    d.oncancel = function (e) { e.preventDefault(); finish(null); };
    S.timer = setInterval(tick, 250);

    showStart(); showSpeed(); drawBar();
    if (!d.open) d.showModal();
    try { S.ctx = new (root.AudioContext || root.webkitAudioContext)(); } catch (e) { S.ctx = null; }

    // the lengths, the picture, then the sound or the subtitles
    busy(+1, 'Measuring…');
    queue(function () { return Tm.measure(o.engine, o.video.file, o.video.stream.index).then(function (n) { S.len = n; S.pos.max = String(n); }); });
    queue(function () { return Tm.measure(o.engine, o.track.file, o.track.stream.index).then(function (n) { S.trackLen = n; drawBar(); }); });
    queue(function () { busy(-1); return picture(0); });
    if (!isSound) queue(subtitles);
    // the first sound once the picture is there (whether the web view plays the file decides what is heard);
    // not as a queued job itself: refreshSound queues its own
    var s = S;
    S.jobs.then(function () { if (!s.closed) refreshSound(); });
  }
  function nudge(n) {
    var b = button((n > 0 ? '+' : '−') + (Math.abs(n) >= 1 ? Math.abs(n) + ' s' : String(Math.abs(n)).replace(/^0/, '0')));
    b.setAttribute('data-nudge', String(n));
    b.onclick = function () { setStart(Math.round((S.start + n) * 1000) / 1000); };
    return b;
  }
  /** One FFmpeg job after another (the engine runs one at a time). */
  function queue(fn) { var s = S; S.jobs = S.jobs.then(function () { if (!s.closed) return fn(); }).catch(function (e) { if (!s.closed) { s.wait.hidden = false; s.wait.textContent = 'No preview: ' + (e.message || e); } }); return S.jobs; }
  function busy(n, text) {
    S.busy += n;
    if (text) S.wait.textContent = text;
    S.wait.hidden = S.busy <= 0;
  }
  /** Nothing is being prepared and the picture can be shown. */
  function ready() { return !!S && S.busy <= 0 && S.video.readyState >= 2; }

  // ------------------------------------------------------------------ the picture
  function now() { return S ? (S.native ? S.video.currentTime : S.clipAt + S.video.currentTime) : 0; }
  function mediaUrl(file) {
    if (file.bmmf) return null;
    var src = file.src || {};
    if (src.file) return keep(URL.createObjectURL(src.file));
    if (src.bytes) return keep(URL.createObjectURL(new Blob([src.bytes])));
    return src.url || null;
  }
  function keep(u) { S.urls.push(u); return u; }
  function loaded(v, ms) {
    return new Promise(function (resolve) {
      var t = null, done = function (ok) { if (t === null) return; clearTimeout(t); t = null; v.removeEventListener('loadeddata', yes); v.removeEventListener('error', no); resolve(ok); };
      var yes = function () { done(v.videoWidth > 0); }, no = function () { done(false); };
      v.addEventListener('loadeddata', yes); v.addEventListener('error', no);
      t = setTimeout(function () { done(false); }, ms);
    });
  }
  /** The picture at output time `at`: the file itself when the web view plays it, else FFmpeg's clip. */
  function picture(at) {
    var s = S, v = s.video;
    if (s.native) { v.currentTime = at; return Promise.resolve(); }
    var u = s.triedNative ? null : mediaUrl(s.o.video.file);
    s.triedNative = true;
    var tryNative = u ? (busy(+1, 'Opening the video…'), v.src = u, loaded(v, 4000).then(function (ok) { busy(-1); return ok; })) : Promise.resolve(false);
    return tryNative.then(function (ok) {
      if (s.closed) return;
      // the file plays here, and from where it starts: its own sound is the one to judge subtitles by
      if (ok) { s.native = true; if (!s.sound) v.muted = false; v.currentTime = at; return; }
      return clip(at);
    }).then(function () { busy(0); });
  }
  function clip(at) {
    var s = S, v = s.video, f = s.o.video.file;
    var from = Math.max(0, Math.min(at, s.len - CLIP)), h264 = v.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '';
    var out = h264 ? 'lu-clip.mp4' : 'lu-clip.webm', files = {};
    files[f.ffName] = f.ffInput;
    busy(+1, 'Making a preview of this part of the video…');
    return s.o.engine.run(Tm.clipArgs(f.ffName, s.o.video.stream.index, from, CLIP, out, h264 ? 'h264' : 'vp8'), files, { read: [out] }).then(function (r) {
      var b = r.files && r.files[out];
      if (r.code !== 0 || !b || !b.length) throw new Error((s.o.engine.lastError && s.o.engine.lastError(r.log)) || 'FFmpeg could not make a preview');
      if (s.closed) return;
      s.clipAt = from;
      v.src = keep(URL.createObjectURL(new Blob([b], { type: h264 ? 'video/mp4' : 'video/webm' })));
      return loaded(v, 15000).then(function (ok) {
        if (!ok) throw new Error('this web view cannot show the preview');
        v.currentTime = Math.max(0, at - from);
      });
    }).then(function () { busy(-1); }, function (e) { busy(-1); throw e; });
  }
  function seek(t) {
    if (!ready()) return;
    var playing = !S.video.paused;
    if (S.native || (t >= S.clipAt && t < S.clipAt + CLIP - 0.1)) { S.video.currentTime = S.native ? t : t - S.clipAt; refreshSound(); return; }
    S.video.pause();
    queue(function () { return clip(t); }).then(function () { return refreshSound(); }).then(function () { if (playing) playFrom(); });
  }
  function playFrom() {
    if (S.ctx) S.ctx.resume();
    var p = S.video.play();
    if (p && p.catch) p.catch(function () { /* the web view refused: press again */ });
  }
  function showTime() {
    var t = now();
    S.time.textContent = clock(t);
    if (document.activeElement !== S.pos) S.pos.value = String(t);
    if (S.cues) {
      var line = '';
      S.cues.forEach(function (c) { var a = S.start + c.a / S.speed, b = S.start + c.b / S.speed; if (t >= a && t < b) line += (line ? '\n' : '') + c.text; });
      S.subs.textContent = line;
    }
  }

  // ------------------------------------------------------------------ the sound
  /** What is heard: the track itself, or (subtitles) the video's own sound unchanged. */
  function sound() {
    if (S.sound) return { file: S.o.track.file, stream: S.o.track.stream, start: S.start, speed: S.speed, keepPitch: S.keepPitch };
    if (S.native) return null;
    var vs = (S.o.video.file.info.streams || []).filter(function (s) { return s.type === 'audio'; })[0];
    return vs ? { file: S.o.video.file, stream: vs, start: 0, speed: 1, keepPitch: false } : null;
  }
  /** The part of the sound around the shown stretch (in its own time), with room for moving it. */
  function wanted(snd) {
    var t = now(), t0 = Math.max(0, t - BEHIND), t1 = t + AHEAD;
    return { from: Math.max(0, (t0 - snd.start) * snd.speed - MARGIN * snd.speed), to: Math.max(0, (t1 - snd.start) * snd.speed + MARGIN * snd.speed) };
  }
  function covered(snd) {
    var w = S.win;
    if (!w || w.speed !== snd.speed || w.keepPitch !== snd.keepPitch) return false;
    var t = now(), need0 = Math.max(0, (Math.max(0, t - 1) - snd.start) * snd.speed), need1 = Math.max(0, (t + 5 - snd.start) * snd.speed);
    return need0 >= w.from - 1e-6 && (need1 <= w.to + 1e-6 || w.end);
  }
  function refreshSound() {
    var snd = sound();
    if (!snd || !S.ctx) { S.buf = null; busy(0); return Promise.resolve(); }
    if (covered(snd)) { restart(); return Promise.resolve(); }
    var w = wanted(snd), s = S;
    if (w.to - w.from < 0.05) { s.buf = null; s.win = { from: w.from, to: w.to, speed: snd.speed, keepPitch: snd.keepPitch, end: true }; restart(); return Promise.resolve(); }
    busy(+1, 'Getting the sound ready…');
    var files = {}; files[snd.file.ffName] = snd.file.ffInput;
    var args = Tm.previewArgs({ name: snd.file.ffName, stream: snd.stream.index, speed: snd.speed, keepPitch: snd.keepPitch, rate: snd.stream.rate }, w, 'lu.wav');
    return queue(function () {
      return s.o.engine.run(args, files, { read: ['lu.wav'] }).then(function (r) {
        var b = r.files && r.files['lu.wav'];
        if (r.code !== 0 || !b || b.length < 64) { s.buf = null; s.win = { from: w.from, to: w.to, speed: snd.speed, keepPitch: snd.keepPitch, end: true }; return; }
        return s.ctx.decodeAudioData(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).then(function (buf) {
          // decoded: the sound from w.from (its own time) at the chosen speed
          s.buf = buf;
          s.win = { from: w.from, to: w.from + buf.duration * snd.speed, speed: snd.speed, keepPitch: snd.keepPitch, end: buf.duration * snd.speed < w.to - w.from - 0.5 };
        });
      });
    }).then(function () { busy(-1); restart(); }, function () { busy(-1); });
  }
  function stopNode() { if (S && S.node) { try { S.node.stop(); } catch (e) { /* not started */ } S.node.disconnect(); S.node = null; } }
  /** Where in the decoded sound the picture is now. */
  function expected() { var snd = sound(); return snd && S.win ? Tm.bufferTime(now(), { start: snd.start, speed: snd.speed, from: S.win.from }) : NaN; }
  function actual() { if (!S.node) return null; return S.nodeOff + (S.ctx.currentTime - S.nodeAt); }
  function restart() {
    stopNode();
    if (!S || !S.buf || S.video.paused || !S.ctx) return;
    var e = expected();
    if (!isFinite(e) || e >= S.buf.duration) return;
    // a sound that begins later than the picture now is started that much later
    var n = S.ctx.createBufferSource(), at = S.ctx.currentTime;
    n.buffer = S.buf; n.connect(S.ctx.destination);
    n.start(at + Math.max(0, -e), Math.max(0, e));
    S.node = n; S.nodeAt = at; S.nodeOff = e;
    S.drift = 0;
  }
  function tick() {
    if (!S) return;
    showTime();
    if (S.video.paused || !S.buf) return;
    var snd = sound();
    if (snd && !covered(snd) && S.busy <= 0) { refreshSound(); return; }
    var e = expected(), a = actual();
    if (!isFinite(e)) return;
    if (a === null) { S.drift = e >= 0 && e < S.buf.duration ? Infinity : 0; if (S.drift) restart(); return; }
    S.drift = a - e;
    if (Math.abs(S.drift) > OUT_OF_STEP) restart();
  }

  // ------------------------------------------------------------------ subtitles
  function subtitles() {
    var t = S.o.track, kind = Tm.textKind(t.stream.codec), s = S;
    if (!kind) { s.cues = null; return; }
    var out = 'lu.' + (kind === 'vtt' ? 'vtt' : kind), files = {};
    files[t.file.ffName] = t.file.ffInput;
    busy(+1, 'Reading the subtitles…');
    return s.o.engine.run(Tm.textArgs(t.file.ffName, t.stream.index, kind, out), files, { read: [out] }).then(function (r) {
      var b = r.files && r.files[out];
      s.cues = b ? Tm.cues(new TextDecoder().decode(b), kind) : [];
    }).then(function () { busy(-1); }, function () { busy(-1); });
  }

  // ------------------------------------------------------------------ start, speed, the bar
  function setStart(v) { S.start = v; showStart(); drawBar(); if (S.sound) { if (covered(sound())) restart(); else refreshSound(); } showTime(); }
  function setSpeed(v) { S.speed = v; showSpeed(); drawBar(); if (S.sound) refreshSound(); showTime(); }
  function showStart() { S.startBox.value = S.start.toFixed(3); S.startText.textContent = signed(S.start); }
  function showSpeed() {
    var p = Tm.SPEEDS.filter(function (s) { return Math.abs(s.v - S.speed) < 1e-6; })[0];
    S.speedSel.value = p ? p.id : 'own';
    S.ownWrap.hidden = !!p;
    if (!p) S.own.value = String(+(S.speed * 100).toFixed(3));
    S.pitch.checked = S.keepPitch;
  }
  function drawBar() {
    var len = S.len, d = S.trackLen > 0 ? S.trackLen / S.speed : 0, st = S.start, end = st + d;
    var lo = Math.min(0, st), hi = Math.max(len, end), all = hi - lo || 1;
    var pct = function (x) { return (x / all * 100).toFixed(3) + '%'; };
    var vs = S.laneVideo.firstChild.style; vs.left = pct(0 - lo); vs.width = pct(len);
    var parts = S.laneTrack.children, inA = Math.max(st, 0), inB = Math.min(end, len);
    parts[0].style.left = pct(st - lo); parts[0].style.width = pct(Math.max(0, Math.min(end, 0) - st));
    parts[1].style.left = pct(inA - lo); parts[1].style.width = pct(Math.max(0, inB - inA));
    parts[2].style.left = pct(Math.max(len, st) - lo); parts[2].style.width = pct(Math.max(0, end - Math.max(len, st)));
    var before = Math.max(0, -st), after = len > 0 ? Math.max(0, end - len) : 0, words = [];
    if (!(len > 0) || !(d > 0)) { S.barText.textContent = 'Measuring…'; return; }
    if (before > 0.005) words.push(span(before) + ' before the video');
    if (after > 0.005) words.push(span(after) + ' past the end');
    if (end <= 0 || st >= len) words = ['all of it is ' + (st >= len ? 'after' : 'before') + ' the video'];
    S.barText.textContent = (S.sound ? 'Sound' : 'Subtitles') + ': ' + (words.length ? words.join(', ') : 'inside the video') + ' · lasts ' + span(d) + (S.speed !== 1 ? ' (was ' + span(S.trackLen) + ')' : '');
  }

  function finish(result) {
    if (!S) return;
    var s = S;
    s.closed = true;
    clearInterval(s.timer);
    stopNode();
    s.video.pause(); s.video.removeAttribute('src'); s.video.load();
    s.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    if (s.ctx && s.ctx.close) s.ctx.close().catch(function () { /* closed */ });
    if (s.o.dialog.open) s.o.dialog.close();
    S = null;
    s.resolve(result);
  }

  root.LineUp = L;
})(typeof self !== 'undefined' ? self : this);
