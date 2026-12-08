/*!
 * BloodMedia tracking: the inputs that move a VTuber model.
 * - Face: Google MediaPipe Face Landmarker (Apache-2.0). It is not part of BloodMedia: on first
 *   use it is downloaded from npm (@mediapipe/tasks-vision) and Google's model storage into
 *   BloodMedia's own files, then runs on this device. 52 face expressions (ARKit names), head
 *   turn/nod/tilt and face position, from the camera or from a video file.
 * - Voice loudness from the microphone, mouse position, breathing and automatic blinking.
 * Every input is a number: expressions 0..1, head angles in degrees, positions -1..1.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU;
  var TR = { inputs: {}, manual: {}, face: {}, faceFound: false, state: 'missing', source: null, listeners: [] };
  TR.VERSION = '1.3.0';
  TR.TARBALL = 'https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-' + TR.VERSION + '.tgz';
  TR.MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
  var DIR = 'mediapipe/';
  TR.ARKIT = ['browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight'];
  /** Inputs offered in the bindings editor: [id, label, min, max] */
  TR.LIST = [
    ['blink', 'Blink (both eyes)', 0, 1], ['mouthOpen', 'Mouth open', 0, 1], ['smile', 'Smile', 0, 1], ['voice', 'Voice loudness', 0, 1],
    ['headYaw', 'Head turn left–right', -40, 40], ['headPitch', 'Head nod up–down', -30, 30], ['headRoll', 'Head tilt', -30, 30],
    ['faceX', 'Face left–right in view', -1, 1], ['faceY', 'Face up–down in view', -1, 1],
    ['browsUp', 'Eyebrows up', 0, 1], ['browsDown', 'Eyebrows down (frown)', 0, 1], ['lookX', 'Eyes look left–right', -1, 1], ['lookY', 'Eyes look up–down', -1, 1],
    ['mouseX', 'Mouse left–right', -1, 1], ['mouseY', 'Mouse up–down', -1, 1], ['breath', 'Breathing (idle)', 0, 1], ['blinkAuto', 'Automatic blinking (idle)', 0, 1]
  ].concat(TR.ARKIT.map(function (n) { return [n, n, 0, 1]; }));
  TR.range = function (id) { for (var i = 0; i < TR.LIST.length; i++) if (TR.LIST[i][0] === id) return [TR.LIST[i][2], TR.LIST[i][3]]; return [0, 1]; };
  TR.label = function (id) { for (var i = 0; i < TR.LIST.length; i++) if (TR.LIST[i][0] === id) return TR.LIST[i][1]; return id; };
  TR.onChange = function (fn) { TR.listeners.push(fn); };
  function emit() { TR.listeners.forEach(function (fn) { try { fn(TR.state); } catch (e) { console.error(e); } }); }
  function setState(s, note) { TR.state = s; TR.note = note || ''; emit(); }

  // ------------------------------------------------------------------ install
  /** Whether the face tracker files are here: Promise<boolean> */
  TR.installed = function () {
    return fetch(BloodFlow.files.url(DIR + 'ready.json') + '?t=' + Date.now()).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return !!(j && j.version === TR.VERSION); }, function () { return false; });
  };
  /** Notice face tracker files installed earlier: Promise<boolean> */
  TR.check = function () { return TR.installed().then(function (ok) { if (ok && TR.state === 'missing') setState('ready'); return ok; }); };
  function tarFiles(tar, want) {
    var out = {}, p = 0, td = new TextDecoder();
    var str = function (a, b) { var s = td.decode(tar.subarray(a, b)); var z = s.indexOf('\0'); return z >= 0 ? s.slice(0, z) : s; };
    while (p + 512 <= tar.length) {
      var name = str(p, p + 100);
      if (!name) break;
      var size = parseInt(str(p + 124, p + 136).trim(), 8) || 0, type = String.fromCharCode(tar[p + 156] || 48), prefix = str(p + 345, p + 500);
      var full = prefix ? prefix + '/' + name : name;
      if ((type === '0' || type === '\0') && want[full]) out[want[full]] = tar.slice(p + 512, p + 512 + size);
      p += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
  }
  /** Download and unpack the face tracker (about 13 MB): Promise. onProgress(fraction, text) */
  TR.install = function (onProgress) {
    var progress = onProgress || function () { /* quiet */ };
    var stopListening = BloodFlow.files.onProgress ? BloodFlow.files.onProgress(function (e) {
      if (!e.total) return;
      if (e.name === DIR + 'tasks-vision.tgz') progress(0.05 + 0.55 * e.received / e.total, 'Downloading the face tracker… ' + U.bytes(e.received) + ' of ' + U.bytes(e.total));
      if (e.name === DIR + 'face_landmarker.task') progress(0.75 + 0.2 * e.received / e.total, 'Downloading the face model… ' + U.bytes(e.received));
    }) : null;
    setState('installing');
    progress(0.02, 'Downloading the face tracker…');
    return BloodFlow.files.download(DIR + 'tasks-vision.tgz', TR.TARBALL).then(function (r) {
      if (r && r.status && r.status >= 400) throw new Error('The download failed (' + r.status + ')');
      progress(0.62, 'Unpacking…');
      return BloodFlow.files.read(DIR + 'tasks-vision.tgz', 'arrayBuffer');
    }).then(function (ab) {
      var tar = root.fflate.gunzipSync(new Uint8Array(ab));
      var files = tarFiles(tar, { 'package/vision_bundle.js': 'vision_bundle.js', 'package/wasm/vision_wasm_internal.js': 'wasm/vision_wasm_internal.js', 'package/wasm/vision_wasm_internal.wasm': 'wasm/vision_wasm_internal.wasm', 'package/LICENSE': 'LICENSE.txt' });
      var names = Object.keys(files);
      if (names.length < 4) throw new Error('The face tracker package is not complete');
      return names.reduce(function (p, n) { return p.then(function () { return BloodFlow.files.write(DIR + n, files[n]); }); }, Promise.resolve());
    }).then(function () {
      progress(0.75, 'Downloading the face model…');
      return BloodFlow.files.download(DIR + 'face_landmarker.task', TR.MODEL);
    }).then(function (r) {
      if (r && r.status && r.status >= 400) throw new Error('The model download failed (' + r.status + ')');
      return BloodFlow.files.remove(DIR + 'tasks-vision.tgz').catch(function () { /* already gone */ });
    }).then(function () {
      progress(1, 'Ready');
      return BloodFlow.files.write(DIR + 'ready.json', JSON.stringify({ version: TR.VERSION, model: TR.MODEL, installed: Date.now() }));
    }).then(function () { if (stopListening) stopListening(); setState('ready'); }, function (e) { if (stopListening) stopListening(); setState('missing', e.message); throw e; });
  };
  TR.uninstall = function () { TR.stop(); landmarker = null; return BloodFlow.files.remove('mediapipe').then(function () { setState('missing'); }); };

  // ------------------------------------------------------------------ run
  var landmarker = null, video = null, raf = 0, lastVideoTime = -1, THREEm = null, euler = null, fails = 0;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  function absolute(u) { return new URL(u, location.href).href; }
  /** Load MediaPipe and the model: Promise */
  TR.load = function () {
    if (landmarker) return Promise.resolve(landmarker);
    setState('loading');
    return (root.Vision ? Promise.resolve() : loadScript(BloodFlow.files.url(DIR + 'vision_bundle.js'))).then(function () {
      var V = root.Vision;
      if (!V || !V.FaceLandmarker) throw new Error('The face tracker did not load');
      return V.FilesetResolver.forVisionTasks(absolute(BloodFlow.files.url(DIR + 'wasm')).replace(/\/$/, ''));
    }).then(function (fileset) {
      // a page canvas for MediaPipe's WebGL work: some web views (WebKitGTK) have no WebGL on OffscreenCanvas
      var opts = function (delegate) { return { canvas: document.createElement('canvas'), baseOptions: { modelAssetPath: absolute(BloodFlow.files.url(DIR + 'face_landmarker.task')), delegate: delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }; };
      return root.Vision.FaceLandmarker.createFromOptions(fileset, opts('GPU')).catch(function () { return root.Vision.FaceLandmarker.createFromOptions(fileset, opts('CPU')); });
    }).then(function (lm) { landmarker = lm; setState('ready'); return lm; }, function (e) { setState('error', e.message || String(e)); throw e; });
  };
  /**
   * Track a face from the camera ({ camera: deviceId|'' }) or a video ({ url }) : Promise.
   * The video element is TR.video (for showing it small).
   */
  TR.start = function (src) {
    TR.stop();
    return TR.load().then(function () {
      video = TR.video = U.attach(document.createElement('video'));
      video.muted = true; video.playsInline = true; video.crossOrigin = 'anonymous';
      if (src && src.url) {
        video.loop = true;
        video.src = src.url;
        TR.source = 'video';
        return video.play();
      }
      var c = { width: { ideal: 640 }, height: { ideal: 480 } };
      if (src && src.camera) c.deviceId = { exact: src.camera }; else c.facingMode = 'user';
      return navigator.mediaDevices.getUserMedia({ video: c, audio: false }).then(function (s) { video.srcObject = s; TR.source = 'camera'; return video.play(); });
    }).then(function () {
      setState('running');
      lastVideoTime = -1;
      loop();
    }).catch(function (e) { setState(landmarker ? 'ready' : 'error', e.message || String(e)); throw e; });
  };
  TR.stop = function () {
    cancelAnimationFrame(raf); raf = 0;
    if (video) { if (video.srcObject) video.srcObject.getTracks().forEach(function (t) { t.stop(); }); video.pause(); video.removeAttribute('src'); video.srcObject = null; if (video.parentNode) video.parentNode.removeChild(video); }
    video = TR.video = null;
    TR.source = null;
    TR.faceFound = false;
    if (TR.state === 'running') setState('ready');
  };
  function loop() {
    raf = requestAnimationFrame(loop);
    if (!video || !landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    var res;
    try { res = landmarker.detectForVideo(video, performance.now()); fails = 0; } catch (e) {
      // a tracker that keeps failing says why
      if (++fails === 30) { TR.note = e.message || String(e); emit(); if (root.console) console.error('Face tracking:', e); }
      return;
    }
    read(res);
  }
  /** Turn a Face Landmarker result into inputs. */
  function read(res) {
    var bs = res && res.faceBlendshapes && res.faceBlendshapes[0];
    TR.faceFound = !!bs;
    if (!bs) return;
    bs.categories.forEach(function (c) { TR.face[c.categoryName] = c.score; });
    var m = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0];
    if (m && root.THREE) {
      THREEm = THREEm || new root.THREE.Matrix4();
      euler = euler || new root.THREE.Euler();
      THREEm.fromArray(m.data);
      euler.setFromRotationMatrix(THREEm, 'YXZ');
      // mirrored like a mirror: turning your head to your left turns the model to its right
      TR.face.headYaw = -euler.y * 180 / Math.PI;
      TR.face.headPitch = -euler.x * 180 / Math.PI; // looking up is positive
      TR.face.headRoll = -euler.z * 180 / Math.PI;
    }
    var lm = res.faceLandmarks && res.faceLandmarks[0];
    if (lm && lm[1]) { TR.face.faceX = U.clamp((0.5 - lm[1].x) * 2, -1, 1); TR.face.faceY = U.clamp((0.5 - lm[1].y) * 2, -1, 1); }
    TR.face.seen = performance.now();
  }
  TR._read = read;

  // ------------------------------------------------------------------ microphone, mouse, idle
  var mic = { ctx: null, an: null, data: null, stream: null, level: 0 };
  TR.micGain = 1;
  TR.startMic = function () {
    if (mic.stream) return Promise.resolve();
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (s) {
      mic.stream = s;
      mic.ctx = new (root.AudioContext || root.webkitAudioContext)();
      mic.an = mic.ctx.createAnalyser(); mic.an.fftSize = 1024; mic.data = new Float32Array(mic.an.fftSize);
      mic.ctx.createMediaStreamSource(s).connect(mic.an);
      emit();
    });
  };
  TR.stopMic = function () { if (mic.stream) mic.stream.getTracks().forEach(function (t) { t.stop(); }); if (mic.ctx) mic.ctx.close(); mic.stream = mic.ctx = mic.an = null; mic.level = 0; emit(); };
  TR.micOn = function () { return !!mic.stream; };
  TR.micStream = function () { return mic.stream; };
  var mouse = { x: 0, y: 0 };
  root.addEventListener('pointermove', function (e) { mouse.x = U.clamp(e.clientX / Math.max(1, root.innerWidth) * 2 - 1, -1, 1); mouse.y = U.clamp(1 - e.clientY / Math.max(1, root.innerHeight) * 2, -1, 1); }, { passive: true });
  var blinkAt = 0, blinkUntil = 0;
  /** Recompute every input (call once per frame). Manual test values win. */
  TR.update = function (now) {
    now = now || performance.now();
    var f = TR.face, x = TR.inputs, fresh = f.seen && now - f.seen < 500;
    if (fresh) {
      TR.ARKIT.forEach(function (n) { x[n] = f[n] || 0; });
      x.blink = ((f.eyeBlinkLeft || 0) + (f.eyeBlinkRight || 0)) / 2;
      x.mouthOpen = f.jawOpen || 0;
      x.smile = ((f.mouthSmileLeft || 0) + (f.mouthSmileRight || 0)) / 2;
      x.browsUp = Math.max(f.browInnerUp || 0, ((f.browOuterUpLeft || 0) + (f.browOuterUpRight || 0)) / 2);
      x.browsDown = ((f.browDownLeft || 0) + (f.browDownRight || 0)) / 2;
      x.lookX = U.clamp(((f.eyeLookOutLeft || 0) - (f.eyeLookInLeft || 0) + (f.eyeLookInRight || 0) - (f.eyeLookOutRight || 0)) / 2, -1, 1);
      x.lookY = U.clamp(((f.eyeLookUpLeft || 0) + (f.eyeLookUpRight || 0) - (f.eyeLookDownLeft || 0) - (f.eyeLookDownRight || 0)) / 2, -1, 1);
      x.headYaw = f.headYaw || 0; x.headPitch = f.headPitch || 0; x.headRoll = f.headRoll || 0;
      x.faceX = f.faceX || 0; x.faceY = f.faceY || 0;
    } else if (!TR.source) {
      // nothing tracked: settle to rest
      TR.ARKIT.concat(['blink', 'mouthOpen', 'smile', 'browsUp', 'browsDown', 'lookX', 'lookY', 'headYaw', 'headPitch', 'headRoll', 'faceX', 'faceY']).forEach(function (n) { x[n] = 0; });
    }
    if (mic.an) {
      mic.an.getFloatTimeDomainData(mic.data);
      var sum = 0; for (var i = 0; i < mic.data.length; i++) sum += mic.data[i] * mic.data[i];
      var rms = Math.sqrt(sum / mic.data.length) * TR.micGain, lvl = U.clamp((rms - 0.01) * 12, 0, 1);
      mic.level += (lvl - mic.level) * (lvl > mic.level ? 0.6 : 0.25);
      x.voice = mic.level;
    } else x.voice = 0;
    x.mouseX = mouse.x; x.mouseY = mouse.y;
    x.breath = 0.5 + 0.5 * Math.sin(now / 1000 * Math.PI * 2 / 4);
    if (now > blinkAt) { blinkUntil = now + 140; blinkAt = now + 2200 + Math.random() * 4000; }
    x.blinkAuto = now < blinkUntil ? 1 : 0;
    Object.keys(TR.manual).forEach(function (k) { if (TR.manual[k] !== null && TR.manual[k] !== undefined) x[k] = TR.manual[k]; });
    return x;
  };
  root.BMTracking = TR;
})(typeof self !== 'undefined' ? self : this);
