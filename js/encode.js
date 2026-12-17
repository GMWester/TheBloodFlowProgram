/*!
 * BloodMedia encoding: which video formats this device can write (WebCodecs: H.264/AAC in
 * MP4, VP9 or VP8 with Opus in WebM; MediaRecorder where WebCodecs is missing), exporting a
 * project frame by frame with its sound mixed offline, and live recordings of a canvas and
 * a microphone (camera, voice, VTuber stage).
 * Muxing: mp4-muxer and webm-muxer (MIT, lib/).
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, MD = root.BMMedia, R = root.BMRender;
  var E = {};
  var RATE = 48000;

  function avcCodec(w, h, fps) {
    var mbs = Math.ceil(w / 16) * Math.ceil(h / 16), rate = mbs * fps;
    if (mbs <= 3600 && rate <= 108000) return 'avc1.64001f';   // level 3.1
    if (mbs <= 8192 && rate <= 245760) return 'avc1.640028';   // 4.0
    if (mbs <= 8704 && rate <= 522240) return 'avc1.64002a';   // 4.2
    if (mbs <= 22080 && rate <= 589824) return 'avc1.640032';  // 5.0
    if (mbs <= 36864 && rate <= 983040) return 'avc1.640033';  // 5.1
    return 'avc1.640034';
  }
  function vp9Codec(w, h) { return w * h > 2228224 ? 'vp09.00.51.08' : w * h > 983040 ? 'vp09.00.41.08' : 'vp09.00.31.08'; }
  E.candidates = function (w, h, fps) {
    return [
      { id: 'mp4', label: 'MP4 (H.264 video, AAC sound): plays everywhere', ext: 'mp4', mime: 'video/mp4', muxer: 'mp4', video: avcCodec(w, h, fps), vmux: 'avc', audio: 'mp4a.40.2', amux: 'aac' },
      { id: 'mp4-opus', label: 'MP4 (H.264 video, Opus sound)', ext: 'mp4', mime: 'video/mp4', muxer: 'mp4', video: avcCodec(w, h, fps), vmux: 'avc', audio: 'opus', amux: 'opus' },
      { id: 'webm-vp9', label: 'WebM (VP9 video, Opus sound): small files', ext: 'webm', mime: 'video/webm', muxer: 'webm', video: vp9Codec(w, h), vmux: 'V_VP9', audio: 'opus', amux: 'A_OPUS' },
      { id: 'webm-vp8', label: 'WebM (VP8 video, Opus sound)', ext: 'webm', mime: 'video/webm', muxer: 'webm', video: 'vp8', vmux: 'V_VP8', audio: 'opus', amux: 'A_OPUS' }
    ];
  };
  E.hasWebCodecs = function () { return typeof root.VideoEncoder === 'function' && typeof root.VideoFrame === 'function'; };
  /** Formats this device can write at this size: Promise<[format]> (best first). */
  E.formats = function (w, h, fps, wantAudio) {
    if (!E.hasWebCodecs()) return Promise.resolve(recorderFormats(true));
    var hasAudioEnc = typeof root.AudioEncoder === 'function';
    var seenAvc = false;
    return Promise.all(E.candidates(w, h, fps).map(function (f) {
      return root.VideoEncoder.isConfigSupported({ codec: f.video, width: w, height: h, bitrate: 8e6, framerate: fps }).then(function (r) {
        if (!r.supported) return null;
        if (!wantAudio) return f;
        if (!hasAudioEnc) return Object.assign({}, f, { noAudio: true });
        return root.AudioEncoder.isConfigSupported({ codec: f.audio, sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 }).then(function (a) { return a.supported ? f : Object.assign({}, f, { noAudio: true }); }, function () { return Object.assign({}, f, { noAudio: true }); });
      }, function () { return null; });
    })).then(function (list) {
      list = list.filter(Boolean).filter(function (f) {
        // H.264 with Opus only when AAC is not available
        if (f.id === 'mp4') { seenAvc = !f.noAudio; return true; }
        if (f.id === 'mp4-opus') return !seenAvc && !f.noAudio;
        return true;
      });
      // formats with sound first: MP4 with AAC, then WebM, then MP4 with Opus, silent ones last
      var rank = function (f) { return (f.noAudio ? 10 : 0) + ({ mp4: 0, 'webm-vp9': 1, 'webm-vp8': 2, 'mp4-opus': 3 }[f.id] || 5); };
      list.sort(function (a, b) { return rank(a) - rank(b); });
      return list.length ? list : recorderFormats(true);
    });
  };
  /** MediaRecorder formats (real-time recording only). */
  function recorderFormats(realtime) {
    if (typeof root.MediaRecorder !== 'function') return [];
    return [['video/mp4;codecs=avc1,mp4a.40.2', 'mp4', 'MP4 (recorded in real time)'], ['video/mp4', 'mp4', 'MP4 (recorded in real time)'], ['video/webm;codecs=vp9,opus', 'webm', 'WebM VP9 (recorded in real time)'], ['video/webm;codecs=vp8,opus', 'webm', 'WebM VP8 (recorded in real time)'], ['video/webm', 'webm', 'WebM (recorded in real time)']]
      .filter(function (t) { try { return root.MediaRecorder.isTypeSupported(t[0]); } catch (e) { return false; } })
      .slice(0, 2).map(function (t) { return { id: 'rec-' + t[1], label: t[2], ext: t[1], mime: t[0], recorder: true, realtime: realtime }; });
  }

  // ------------------------------------------------------------------ encoder
  /**
   * WebCodecs encoder into an MP4 or WebM file in memory.
   * o: { width, height, fps, bitrate, audio: { channels, bitrate } | null, video: false for sound only }
   */
  function Encoder(fmt, o) {
    var self = this;
    this.fmt = fmt; this.o = o; this.error = null; this.frames = 0;
    if (fmt.muxer === 'bmmf') {
      // a Blood Media Multi File: the coded pictures and sound kept exactly as they come
      this.muxer = root.BMRec.collector({ video: o.video !== false ? { codec: fmt.vmux, width: o.width, height: o.height } : null, audio: o.audio ? { codec: fmt.amux, rate: RATE, channels: o.audio.channels || 2 } : null });
    } else {
      var Mx = fmt.muxer === 'mp4' ? root.Mp4Muxer : root.WebMMuxer;
      this.target = new Mx.ArrayBufferTarget();
      var mo = { target: this.target, firstTimestampBehavior: 'offset' };
      if (o.video !== false) mo.video = { codec: fmt.vmux, width: o.width, height: o.height, frameRate: o.fps };
      if (o.audio) mo.audio = { codec: fmt.amux, numberOfChannels: o.audio.channels || 2, sampleRate: RATE };
      if (fmt.muxer === 'mp4') mo.fastStart = 'in-memory';
      this.muxer = new Mx.Muxer(mo);
    }
    if (o.video !== false) {
      this.venc = new root.VideoEncoder({ output: function (c, m) { self.muxer.addVideoChunk(c, m); }, error: function (e) { self.error = e; } });
      var vc = { codec: fmt.video, width: o.width, height: o.height, bitrate: o.bitrate || 8e6, framerate: o.fps, latencyMode: o.realtime ? 'realtime' : 'quality' };
      if (fmt.vmux === 'avc') vc.avc = { format: 'avc' };
      this.venc.configure(vc);
    }
    if (o.audio) {
      this.aenc = new root.AudioEncoder({ output: function (c, m) { self.muxer.addAudioChunk(c, m); }, error: function (e) { self.error = e; } });
      this.aenc.configure({ codec: fmt.audio, sampleRate: RATE, numberOfChannels: o.audio.channels || 2, bitrate: o.audio.bitrate || 160000 });
    }
  }
  /** Encode the picture in `source` (canvas) at time t (s). Resolves when there is room for more. */
  Encoder.prototype.frame = function (source, t, key) {
    if (this.error) return Promise.reject(this.error);
    var f = new root.VideoFrame(source, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / this.o.fps) });
    this.venc.encode(f, { keyFrame: !!key });
    f.close();
    this.frames++;
    var enc = this.venc;
    if (enc.encodeQueueSize <= 3) return Promise.resolve();
    return new Promise(function (resolve) {
      var check = function () { if (enc.encodeQueueSize <= 3 || enc.state !== 'configured') resolve(); else setTimeout(check, 4); };
      check();
    });
  };
  /** Encode planar sound (array of Float32Array per channel) starting at time t (s). */
  Encoder.prototype.sound = function (channels, t) {
    if (!this.aenc || this.error) return;
    var n = channels[0].length, nc = this.o.audio.channels || 2, step = RATE / 2;
    for (var off = 0; off < n; off += step) {
      var len = Math.min(step, n - off), data = new Float32Array(len * nc);
      for (var c = 0; c < nc; c++) data.set(channels[Math.min(c, channels.length - 1)].subarray(off, off + len), c * len);
      var ad = new root.AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: len, numberOfChannels: nc, timestamp: Math.round((t + off / RATE) * 1e6), data: data });
      this.aenc.encode(ad);
      ad.close();
    }
  };
  Encoder.prototype.finish = function () {
    var self = this;
    return Promise.resolve(this.venc ? this.venc.flush() : null).then(function () { return self.aenc ? self.aenc.flush() : null; }).then(function () {
      if (self.error) throw self.error;
      var made = self.muxer.finalize();
      if (self.venc) self.venc.close();
      if (self.aenc) self.aenc.close();
      return self.fmt.muxer === 'bmmf' ? made : new Uint8Array(self.target.buffer);
    });
  };
  Encoder.prototype.abort = function () { try { if (this.venc) this.venc.close(); if (this.aenc) this.aenc.close(); } catch (e) { /* closed */ } };
  E.Encoder = Encoder;

  // ------------------------------------------------------------------ export
  /** Every sound of the project mixed into one stereo buffer: Promise<AudioBuffer|null> */
  E.mix = function (project, onProgress) {
    var dur = P.duration(project);
    if (dur <= 0 || typeof root.OfflineAudioContext !== 'function') return Promise.resolve(null);
    var ctx = new root.OfflineAudioContext(2, Math.ceil(dur * RATE), RATE), any = false;
    var list = [];
    project.tracks.forEach(function (t) { if (!t.muted) t.clips.forEach(function (c) { if ((c.type === 'video' || c.type === 'audio') && !c.muted && c.media) list.push(c); }); });
    var i = 0;
    return list.reduce(function (p, c) {
      return p.then(function () {
        var m = P.media(project, c.media);
        return m ? MD.audioBuffer(m) : null;
      }).then(function (buf) {
        if (onProgress) onProgress(++i / Math.max(1, list.length));
        if (!buf) return;
        any = true;
        var src = ctx.createBufferSource(), g = ctx.createGain(), sp = c.speed || 1;
        src.buffer = buf;
        src.playbackRate.value = sp;
        var n = Math.max(2, Math.ceil(c.dur * 50)), curve = new Float32Array(n);
        for (var k = 0; k < n; k++) { var lt = k / (n - 1) * c.dur; curve[k] = U.clamp(R.value(c, 'volume', lt, c.volume === undefined ? 1 : c.volume), 0, 2) * R.fade(c, lt); }
        g.gain.setValueAtTime(curve[0], 0);
        g.gain.setValueCurveAtTime(curve, c.start, Math.max(1e-3, c.dur));
        src.connect(g); g.connect(ctx.destination);
        var offset = Math.min(c.in, Math.max(0, buf.duration - 1e-3));
        src.start(c.start, offset, Math.min(c.dur * sp, buf.duration - offset));
      });
    }, Promise.resolve()).then(function () { return any ? ctx.startRendering() : null; });
  };

  /**
   * Export a project: Promise<{ bytes, ext, mime }>.
   * opts: { format, width, height, fps, bitrate, onProgress(fraction, text), cancelled() }
   */
  E.exportProject = function (project, opts) {
    var fmt = opts.format, fps = opts.fps || project.fps, w = opts.width & ~1, h = opts.height & ~1;
    var dur = P.duration(project), total = Math.max(1, Math.ceil(dur * fps - 1e-6));
    var progress = opts.onProgress || function () { /* quiet */ };
    if (dur <= 0) return Promise.reject(new Error('The timeline is empty'));
    if (fmt.recorder) return exportRealtime(project, opts, fmt, w, h, fps, dur, progress);
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d', { alpha: false });
    var enc = null;
    progress(0, 'Preparing the media…');
    return R.prepare(project).then(function () {
      var missing = Object.keys(R.missing).length;
      if (missing) U.toast(missing + ' clip' + (missing > 1 ? 's are' : ' is') + ' missing a file and will be empty');
      return fmt.noAudio ? null : E.mix(project, function (f) { progress(f * 0.05, 'Mixing the sound…'); });
    }).then(function (mixed) {
      enc = new Encoder(fmt, { width: w, height: h, fps: fps, bitrate: opts.bitrate, audio: mixed ? { channels: 2, bitrate: 192000 } : null });
      if (mixed) enc.sound([mixed.getChannelData(0), mixed.getChannelData(1)], 0);
      var i = 0, keyEvery = Math.max(1, Math.round(fps * 2));
      var next = function () {
        if (opts.cancelled && opts.cancelled()) { enc.abort(); throw Object.assign(new Error('Export cancelled'), { cancelled: true }); }
        if (i >= total) return null;
        var t = i / fps;
        return R.drawExact(ctx, project, t, {}).then(function () { return enc.frame(canvas, t, i % keyEvery === 0); }).then(function () {
          i++;
          if (i % 3 === 0 || i === total) progress(0.05 + 0.93 * i / total, 'Frame ' + i + ' of ' + total);
          return next();
        });
      };
      return next();
    }).then(function () {
      progress(0.99, 'Finishing the file…');
      return enc.finish();
    }).then(function (bytes) { return { bytes: bytes, ext: fmt.ext, mime: fmt.mime }; });
  };
  /** Where only MediaRecorder exists: play the project into a recorder in real time. */
  function exportRealtime(project, opts, fmt, w, h, fps, dur, progress) {
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    return R.prepare(project).then(function () { return E.mix(project); }).then(function (mixed) {
      var stream = canvas.captureStream(fps), actx = null, src = null;
      if (mixed) {
        actx = new (root.AudioContext || root.webkitAudioContext)({ sampleRate: RATE });
        var dest = actx.createMediaStreamDestination();
        src = actx.createBufferSource(); src.buffer = mixed; src.connect(dest);
        dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
      }
      var rec = new root.MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: opts.bitrate || 8e6 }), parts = [];
      rec.ondataavailable = function (e) { if (e.data && e.data.size) parts.push(e.data); };
      return new Promise(function (resolve, reject) {
        rec.onstop = function () { if (actx) actx.close(); new Blob(parts, { type: fmt.mime }).arrayBuffer().then(function (ab) { resolve({ bytes: new Uint8Array(ab), ext: fmt.ext, mime: fmt.mime.split(';')[0] }); }, reject); };
        rec.start(1000);
        var t0 = performance.now();
        if (src) src.start();
        var tick = function () {
          var t = (performance.now() - t0) / 1000;
          if (opts.cancelled && opts.cancelled()) { rec.stop(); return; }
          if (t >= dur) { rec.stop(); return; }
          R.seekAll(project, t).then(function () { R.draw(ctx, project, t, {}); progress(t / dur, 'Recording ' + U.time(t) + ' of ' + U.time(dur)); requestAnimationFrame(tick); });
        };
        tick();
      });
    });
  }

  // ------------------------------------------------------------------ live recording
  /**
   * Record a canvas (redrawn by the caller) and/or a sound stream as it happens.
   * o: { canvas, stream (MediaStream with audio), fps, format, width, height, bitrate }
   * rec.start() / rec.stop() -> Promise<{ bytes, ext, mime, duration }>
   */
  E.Recorder = function (o) { this.o = o; this.running = false; };
  E.Recorder.prototype.start = function () {
    var self = this, o = this.o, fmt = o.format;
    this.t0 = performance.now();
    this.running = true;
    var hasAudio = !!(o.stream && o.stream.getAudioTracks().length) && !fmt.noAudio;
    if (fmt.recorder) {
      var st = o.canvas ? o.canvas.captureStream(o.fps) : new MediaStream();
      if (hasAudio) o.stream.getAudioTracks().forEach(function (t) { st.addTrack(t); });
      this.mr = new root.MediaRecorder(st, { mimeType: fmt.mime });
      this.parts = [];
      this.mr.ondataavailable = function (e) { if (e.data && e.data.size) self.parts.push(e.data); };
      this.mr.start(1000);
      return Promise.resolve();
    }
    // a voice as lossless FLAC in a .bmmf (encoded in a worker); else WebCodecs
    this.enc = fmt.flac ? new root.BMRec.FlacRecorder({ rate: RATE, channels: 2, bits: 24 }) : new Encoder(fmt, { width: o.width & ~1, height: o.height & ~1, fps: o.fps, bitrate: o.bitrate || 6e6, realtime: true, video: o.canvas ? undefined : false, audio: hasAudio ? { channels: 2, bitrate: 160000 } : null });
    if (o.canvas) {
      var interval = 1000 / o.fps, busy = false, last = -1;
      this.timer = setInterval(function () {
        if (!self.running || busy) return;
        var t = (performance.now() - self.t0) / 1000, n = Math.round(t * o.fps);
        if (n === last) return;
        last = n;
        if (self.enc.venc.encodeQueueSize > 6) return; // a slow device drops frames instead of falling behind
        busy = true;
        var c = o.canvas;
        if (c.width !== (o.width & ~1) || c.height !== (o.height & ~1)) {
          // frames must keep the size the file was started with
          self.scratch = self.scratch || document.createElement('canvas');
          self.scratch.width = o.width & ~1; self.scratch.height = o.height & ~1;
          self.scratch.getContext('2d').drawImage(c, 0, 0, self.scratch.width, self.scratch.height);
          c = self.scratch;
        }
        self.enc.frame(c, n / o.fps, n % (o.fps * 2) === 0).catch(function (e) { self.error = e; }).then(function () { busy = false; });
      }, interval / 2);
    }
    if (hasAudio) return startSound(this, o.stream);
    return Promise.resolve();
  };
  function startSound(self, stream) {
    var AC = root.AudioContext || root.webkitAudioContext;
    var actx = self.actx = new AC({ sampleRate: RATE });
    var src = actx.createMediaStreamSource(stream);
    var frames = 0;
    var push = function (chs) {
      if (!self.running) return;
      if (frames === 0) self.audioStart = (performance.now() - self.t0) / 1000;
      self.enc.sound(chs, self.audioStart + frames / RATE);
      frames += chs[0].length;
    };
    var useProcessor = function () {
      var proc = actx.createScriptProcessor(4096, 2, 2), mute = actx.createGain();
      mute.gain.value = 0;
      proc.onaudioprocess = function (e) {
        var b = e.inputBuffer, chs = [];
        for (var c = 0; c < 2; c++) chs.push(new Float32Array(b.getChannelData(Math.min(c, b.numberOfChannels - 1))));
        push(chs);
      };
      src.connect(proc); proc.connect(mute); mute.connect(actx.destination);
      self.audioNodes = [src, proc, mute];
    };
    if (!actx.audioWorklet) { useProcessor(); return Promise.resolve(); }
    var code = 'class BMTap extends AudioWorkletProcessor{process(i){const x=i[0];if(x&&x.length)this.port.postMessage([x[0].slice(0),(x[1]||x[0]).slice(0)]);return true}}registerProcessor("bm-tap",BMTap);';
    var url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    return actx.audioWorklet.addModule(url).then(function () {
      var node = new root.AudioWorkletNode(actx, 'bm-tap'), mute = actx.createGain(), buf = [[], []], count = 0;
      mute.gain.value = 0;
      node.port.onmessage = function (e) {
        buf[0].push(e.data[0]); buf[1].push(e.data[1]); count += e.data[0].length;
        if (count >= 4800) {
          var join = function (parts) { var out = new Float32Array(count), o2 = 0; parts.forEach(function (p) { out.set(p, o2); o2 += p.length; }); return out; };
          push([join(buf[0]), join(buf[1])]);
          buf = [[], []]; count = 0;
        }
      };
      src.connect(node); node.connect(mute); mute.connect(actx.destination);
      self.audioNodes = [src, node, mute];
    }, function () { useProcessor(); });
  }
  E.Recorder.prototype.stop = function () {
    var self = this, o = this.o, fmt = o.format, duration = (performance.now() - this.t0) / 1000;
    this.running = false;
    clearInterval(this.timer);
    if (this.audioNodes) this.audioNodes.forEach(function (n) { try { n.disconnect(); } catch (e) { /* done */ } });
    if (this.actx) this.actx.close();
    if (fmt.recorder) {
      return new Promise(function (resolve) {
        self.mr.onstop = function () { new Blob(self.parts, { type: fmt.mime }).arrayBuffer().then(function (ab) { resolve({ bytes: new Uint8Array(ab), ext: fmt.ext, mime: fmt.mime.split(';')[0], duration: duration }); }); };
        self.mr.stop();
      });
    }
    return this.enc.finish().then(function (bytes) { return { bytes: bytes, ext: fmt.ext, mime: fmt.mime, duration: duration }; });
  };
  /**
   * Best format for live recordings (sound only: audio formats). Promise<format|null>
   * bmmf: a Blood Media Multi File: voices as lossless FLAC, videos with WebCodecs' coded data
   * kept as it is (where only MediaRecorder exists, its file is turned into .bmmf afterwards).
   */
  E.liveFormat = function (w, h, fps, audioOnly, bmmf) {
    if (bmmf && root.BMRec && typeof root.Worker === 'function') {
      if (audioOnly) return Promise.resolve({ id: 'bmmf-flac', ext: 'bmmf', mime: 'application/x-bmmf', flac: true, label: 'Blood Media Multi File (lossless FLAC)' });
      return E.liveFormat(w, h, fps, false, false).then(function (f) {
        if (!f) return null;
        if (f.recorder) return Object.assign({}, f, { toBmmf: true });
        return Object.assign({}, f, { muxer: 'bmmf', ext: 'bmmf', mime: 'application/x-bmmf', label: 'Blood Media Multi File' });
      });
    }
    if (audioOnly) {
      if (typeof root.AudioEncoder === 'function') {
        var tries = [{ id: 'm4a', ext: 'm4a', mime: 'audio/mp4', muxer: 'mp4', audio: 'mp4a.40.2', amux: 'aac', label: 'M4A (AAC)' }, { id: 'weba', ext: 'webm', mime: 'audio/webm', muxer: 'webm', audio: 'opus', amux: 'A_OPUS', label: 'WebM (Opus)' }];
        return tries.reduce(function (p, f) { return p.then(function (found) { return found || root.AudioEncoder.isConfigSupported({ codec: f.audio, sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 }).then(function (r) { return r.supported ? f : null; }, function () { return null; }); }); }, Promise.resolve(null)).then(function (f) { return f || recorderAudio(); });
      }
      return Promise.resolve(recorderAudio());
    }
    return E.formats(w & ~1, h & ~1, fps, true).then(function (list) {
      // a format that records sound first (an MP4 without sound only where nothing records it),
      // then quick encoders
      var withSound = list.filter(function (f) { return !f.noAudio; }), pool = withSound.length ? withSound : list;
      var pick = pool.filter(function (f) { return f.id === 'mp4'; })[0] || pool.filter(function (f) { return f.id === 'mp4-opus'; })[0] || pool.filter(function (f) { return f.id === 'webm-vp8'; })[0] || pool[0];
      return pick || null;
    });
  };
  function recorderAudio() {
    if (typeof root.MediaRecorder !== 'function') return null;
    var t = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].filter(function (x) { try { return root.MediaRecorder.isTypeSupported(x); } catch (e) { return false; } })[0];
    return t ? { id: 'rec-audio', ext: /mp4/.test(t) ? 'm4a' : 'webm', mime: t, recorder: true } : null;
  }
  root.BMEncode = E;
})(typeof self !== 'undefined' ? self : this);
