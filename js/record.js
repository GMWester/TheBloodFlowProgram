/*!
 * BloodMedia recording: screenshots and screen recordings (made by BloodFlow), camera videos
 * and voice recordings (made here), added to the project's media.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, MD = root.BMMedia, E = root.BMEncode;
  var RC = { screenRecording: false }, h = U.h;
  var cfg = null;
  RC.init = function (o) { cfg = o; };
  /** Recordings as Blood Media Multi Files (the default) or as before (MP4/WebM, M4A). */
  function asBmmf() { var s = cfg.settings ? cfg.settings() : {}; return (s && s.recordFormat) !== 'classic' && !!root.BMRec; }
  RC.asBmmf = asBmmf;
  /** A finished recording as a .bmmf: { bytes, ext } (as it was when it cannot be one). */
  function bmmfOf(bytes, ext, title) {
    if (ext === 'bmmf' || !asBmmf()) return Promise.resolve({ bytes: bytes, ext: ext });
    return root.BMRec.toBmmf(bytes, { title: title }).then(function (b) { return { bytes: b, ext: 'bmmf' }; }, function (e) {
      U.toast('Kept as .' + ext + ': ' + (e.message || e), true);
      return { bytes: bytes, ext: ext };
    });
  }
  RC.bmmfOf = bmmfOf;

  function stamp() { var d = new Date(), z = function (n) { return ('0' + n).slice(-2); }; return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + '.' + z(d.getMinutes()) + '.' + z(d.getSeconds()); }
  RC.stamp = stamp;

  /** A screenshot of the whole screen, added as a picture. */
  RC.screenshot = function () {
    if (!BloodFlow.screen) return Promise.reject(new Error('Screenshots need BloodFlow 1.2 or newer'));
    return BloodFlow.screen.capabilities().then(function (c) {
      if (!c.screenshot) throw new Error(c.note || 'Screenshots are not available on this device');
      U.status('Taking a screenshot…');
      return BloodFlow.screen.screenshot();
    }).then(function (doc) { return cfg.addDocs([doc]); }).then(function () { U.status('Screenshot added to the media list'); });
  };
  /** Start or stop recording the screen (BloodFlow records it to a video file). */
  RC.toggleScreen = function () {
    if (!BloodFlow.screen) return Promise.reject(new Error('Screen recording needs BloodFlow 1.2 or newer'));
    if (RC.screenRecording) {
      U.status('Saving the screen recording…');
      return BloodFlow.screen.stopRecording().then(function (doc) {
        RC.screenRecording = false; cfg.recordingChanged();
        if (!asBmmf()) return cfg.addDocs([doc]);
        // the app's video file, its coded data kept in a .bmmf
        U.status('Making the .bmmf…');
        var name = 'Screen ' + stamp();
        return U.fetchBytes(doc.url).then(function (ab) { return root.BMRec.toBmmf(new Uint8Array(ab), { title: name }); }).then(function (bm) {
          return MD.addBytes(cfg.get(), bm, name + '.bmmf', 'video').then(function (m) { cfg.mediaAdded(m); });
        }, function (e) {
          U.toast('The screen recording is kept as it was: ' + (e.message || e), true);
          return cfg.addDocs([doc]);
        });
      }).then(function () { U.status('Screen recording added to the media list'); }, function (e) { RC.screenRecording = false; cfg.recordingChanged(); throw e; });
    }
    return BloodFlow.screen.capabilities().then(function (c) {
      if (!c.recordNative) throw new Error(c.note || 'Screen recording is not available on this device');
      var audio = h('input', { type: 'checkbox', checked: !!c.audio });
      return U.modal('Record the screen', [h('p', { class: 'muted', text: 'Records the whole screen as a video. Press the record button again to stop; the video is added to your media.' }), c.audio ? h('label', { class: 'check' }, [audio, ' Record sound']) : null], [['cancel', 'Cancel'], ['ok', 'Start recording', true]]).then(function (v) {
        if (v !== 'ok') return;
        return BloodFlow.screen.startRecording({ audio: c.audio && audio.checked }).then(function () { RC.screenRecording = true; cfg.recordingChanged(); U.status('Recording the screen…'); });
      });
    });
  };

  // ------------------------------------------------------------------ camera and voice
  /** Record from the camera (with the microphone) or the microphone alone. */
  RC.open = function (audioOnly) {
    var st = { stream: null, rec: null, raf: 0, facing: 'user', device: '', mic: true, mirror: true, t0: 0 };
    var video = U.attach(h('video', { class: 'rec-video', muted: true, playsinline: true }));
    video.muted = true;
    var canvas = h('canvas', { class: 'rec-canvas' }), ctx = canvas.getContext('2d');
    var meter = h('div', { class: 'meter' }, [h('div')]);
    var msg = h('p', { class: 'muted small' });
    var time = h('span', { class: 'rec-time', text: '0:00' });
    var cams = h('select', { title: 'Camera' });
    var mic = h('input', { type: 'checkbox', checked: true });
    var mirror = h('input', { type: 'checkbox', checked: true });
    var btn = h('button', { class: 'bf-btn primary rec-btn', html: U.icon('rec') + ' Start recording' });
    var body = [
      audioOnly ? null : h('div', { class: 'rec-stage' }, [canvas]),
      audioOnly ? h('div', { class: 'rec-voice', html: U.icon('mic', 'big') }) : null,
      meter, msg,
      h('div', { class: 'row' }, audioOnly ? [time] : [cams, h('label', { class: 'check' }, [mic, ' Sound']), h('label', { class: 'check' }, [mirror, ' Mirror']), time]),
      h('div', { class: 'row' }, [btn])
    ];
    var analyser = null, actx = null, levelData = null;
    var stop = function () {
      cancelAnimationFrame(st.raf);
      if (st.stream) st.stream.getTracks().forEach(function (t) { t.stop(); });
      st.stream = null;
      if (actx) { actx.close(); actx = null; }
    };
    var start = function () {
      stop();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'This device gives no access to the camera or microphone here.'; return; }
      var want = audioOnly ? { audio: true, video: false } : { audio: mic.checked, video: st.device ? { deviceId: { exact: st.device }, width: { ideal: 1280 }, height: { ideal: 720 } } : { facingMode: st.facing, width: { ideal: 1280 }, height: { ideal: 720 } } };
      msg.textContent = audioOnly ? 'Starting the microphone…' : 'Starting the camera…';
      navigator.mediaDevices.getUserMedia(want).then(function (s) {
        st.stream = s;
        msg.textContent = '';
        if (!audioOnly) {
          video.srcObject = s;
          var pp = video.play(); if (pp && pp.catch) pp.catch(function () { /* muted */ });
          listCameras();
        }
        if (s.getAudioTracks().length) {
          actx = new (root.AudioContext || root.webkitAudioContext)();
          analyser = actx.createAnalyser(); analyser.fftSize = 1024; levelData = new Float32Array(analyser.fftSize);
          actx.createMediaStreamSource(s).connect(analyser);
        } else analyser = null;
        loop();
      }, function (e) { msg.textContent = (audioOnly ? 'The microphone' : 'The camera') + ' could not be started: ' + (e.message || e.name); });
    };
    var listCameras = function () {
      if (!navigator.mediaDevices.enumerateDevices || cams.options.length) return;
      navigator.mediaDevices.enumerateDevices().then(function (list) {
        list.filter(function (d) { return d.kind === 'videoinput'; }).forEach(function (d, i) { cams.appendChild(h('option', { value: d.deviceId, text: d.label || 'Camera ' + (i + 1) })); });
        cams.hidden = cams.options.length < 2;
      });
    };
    var loop = function () {
      st.raf = requestAnimationFrame(loop);
      if (!audioOnly && video.videoWidth) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
        ctx.save();
        if (mirror.checked) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
        ctx.drawImage(video, 0, 0);
        ctx.restore();
      }
      if (analyser) {
        analyser.getFloatTimeDomainData(levelData);
        var sum = 0; for (var i = 0; i < levelData.length; i++) sum += levelData[i] * levelData[i];
        meter.firstChild.style.width = Math.min(100, Math.sqrt(sum / levelData.length) * 300) + '%';
      }
      if (st.rec) time.textContent = U.time((performance.now() - st.t0) / 1000);
    };
    cams.onchange = function () { st.device = cams.value; start(); };
    mic.onchange = start;
    btn.onclick = function () {
      if (st.rec) {
        btn.disabled = true;
        msg.textContent = 'Saving…';
        var rec = st.rec;
        st.rec = null;
        rec.stop().then(function (r) {
          var title = (audioOnly ? 'Voice ' : 'Camera ') + stamp();
          // a MediaRecorder file becomes a .bmmf here
          return (r.ext !== 'bmmf' && st.fmt && st.fmt.toBmmf ? bmmfOf(r.bytes, r.ext, title) : Promise.resolve({ bytes: r.bytes, ext: r.ext })).then(function (x) {
            return MD.addBytes(cfg.get(), x.bytes, title + '.' + x.ext, audioOnly ? 'audio' : 'video');
          });
        }).then(function (m) { cfg.mediaAdded(m); U.toast(m.name + ' added to the media list'); close('done'); }).catch(function (e) { msg.textContent = 'The recording could not be saved: ' + (e.message || e); btn.disabled = false; });
        return;
      }
      if (!st.stream) return;
      var w = canvas.width || 1280, hh = canvas.height || 720;
      E.liveFormat(w, hh, 30, audioOnly, asBmmf()).then(function (fmt) {
        if (!fmt) throw new Error('This device cannot record video here');
        st.fmt = fmt;
        st.rec = new E.Recorder({ canvas: audioOnly ? null : canvas, stream: st.stream.getAudioTracks().length ? st.stream : null, fps: 30, format: fmt, width: w, height: hh });
        return st.rec.start();
      }).then(function () {
        st.t0 = performance.now();
        btn.innerHTML = U.icon('stop') + ' Stop and add';
        cams.disabled = mic.disabled = true;
      }).catch(function (e) { st.rec = null; msg.textContent = e.message || String(e); });
    };
    var close = function () { /* replaced when the dialog opens */ };
    return U.modal(audioOnly ? 'Record your voice' : 'Record with the camera', body, [['cancel', 'Close']], {
      wide: !audioOnly, enter: false, dismiss: false,
      onOpen: function (box, c) { close = c; start(); }
    }).then(function () { if (st.rec) st.rec.stop(); stop(); video.srcObject = null; U.detach(video); });
  };
  root.BMRecord = RC;
})(typeof self !== 'undefined' ? self : this);
