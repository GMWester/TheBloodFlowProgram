/*!
 * BloodReEncoder engine: FFmpeg 5.1 without threads (js/ffmpeg-worker.js, lib/ffmpeg) for
 * video, animations and the picture formats the web view cannot read or write.
 * Licensed GPL-2.0-only.
 *
 *   Engine.run(args, files, { read, dirs, onProgress, duration }) -> Promise<{ code, log, files }>
 *   Engine.probe(name, bytes) -> Promise<info>   what is in a file (see parseInfo)
 *   Engine.frame(name, bytes, { at, scale }) -> Promise<{ width, height, data }>   one frame, RGBA
 *   Engine.encodePixels(img, outName, args) -> Promise<Uint8Array>   RGBA pixels in, one file out
 *   Engine.cancel()   stops what runs (the next job starts a new FFmpeg)
 *   Engine.rest()     ends the worker when nothing runs: what the last job used is free at once, not some time later
 *   Engine.available() -> Promise<boolean>
 */
(function (root) {
  'use strict';
  var E = {};
  var worker = null, seq = 0, waiting = {}, broken = null;

  function start() {
    if (worker) return worker;
    worker = new Worker('js/ffmpeg-worker.js', { type: 'module' });
    worker.onmessage = function (e) {
      var d = e.data || {}, w = waiting[d.id];
      if (!w) return;
      if (d.progress) { if (w.onProgress) w.onProgress(d.progress); return; }
      delete waiting[d.id];
      if (d.ok) w.resolve(d.result); else w.reject(new Error(d.error));
    };
    worker.onerror = function (e) {
      var msg = (e && e.message) || 'FFmpeg stopped';
      if (e && e.preventDefault) e.preventDefault();
      fail(msg);
    };
    return worker;
  }
  function fail(msg) {
    var list = waiting;
    waiting = {};
    if (worker) worker.terminate();
    worker = null;
    Object.keys(list).forEach(function (k) { list[k].reject(new Error(msg)); });
  }

  /** Run FFmpeg once: args without the program name, files written into its file system first. */
  E.run = function (args, files, opts) {
    opts = opts || {};
    if (broken) return Promise.reject(new Error(broken));
    var w = start();
    return new Promise(function (resolve, reject) {
      var id = ++seq, onProgress = null;
      if (opts.onProgress) {
        onProgress = function (p) {
          var t = +p.out_time_us || +p.out_time_ms || 0;
          opts.onProgress(opts.duration > 0 ? Math.max(0, Math.min(1, t / 1e6 / opts.duration)) : -1, p);
        };
      }
      waiting[id] = { resolve: resolve, reject: reject, onProgress: onProgress };
      w.postMessage({ id: id, args: args, files: files || {}, read: opts.read || [], dirs: opts.dirs || [] });
    });
  };
  E.cancel = function () { fail('Stopped'); };
  E.rest = function () { if (worker && !Object.keys(waiting).length) { worker.terminate(); worker = null; } };

  var availP = null;
  E.available = function () {
    if (!availP) {
      availP = E.run(['-hide_banner', '-version'], {}).then(function (r) { return /ffmpeg version/.test(r.log + (r.out || '')) || r.code === 0; }, function (e) { broken = 'FFmpeg cannot run here: ' + e.message; return false; });
    }
    return availP;
  };

  // ------------------------------------------------------------------ what is in a file
  function topSplit(s) {
    var out = [], depth = 0, cur = '';
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function seconds(h, m, s) { return (+h) * 3600 + (+m) * 60 + (+s); }
  var STILL_DEMUXERS = /^(image2|\w+_pipe|ico|alias_pix|brender_pix|sunrast|vbn)$/;
  var ANIM_CODECS = /^(gif|apng|webp)$/;
  /**
   * The input part of an FFmpeg log: { container, duration, bitrate, video: { codec, pixfmt,
   * width, height, fps, rotation, alpha, bits }, audio: { codec, rate, channels } | null,
   * still, animated }
   */
  E.parseInfo = function (log) {
    var info = { container: '', duration: 0, bitrate: 0, video: null, audio: null, streams: 0, still: false, animated: false };
    var input = log.split(/\nOutput #0|\nStream mapping:/)[0];
    var m = /Input #0, ([^\n]*?), from '/.exec(input);
    if (m) info.container = m[1].split(',')[0].trim();
    m = /Duration: (\d+):(\d+):([\d.]+)/.exec(input);
    if (m) info.duration = seconds(m[1], m[2], m[3]);
    m = /bitrate: (\d+) kb\/s/.exec(input);
    if (m) info.bitrate = +m[1];
    var lines = input.split('\n');
    lines.forEach(function (line, i) {
      var sm = /Stream #0:(\d+)[^:]*: (Video|Audio|Subtitle|Data|Attachment): (.*)$/.exec(line);
      if (!sm) return;
      info.streams++;
      var parts = topSplit(sm[3]);
      if (sm[2] === 'Video' && !info.video) {
        var v = { codec: parts[0].split(/[\s(]/)[0], pixfmt: '', width: 0, height: 0, fps: 0, rotation: 0, alpha: false, bits: 8, cover: /\(attached pic\)/.test(line) };
        parts.slice(1).forEach(function (p) {
          var d = /^(\d+)x(\d+)/.exec(p), f = /([\d.]+) fps/.exec(p);
          if (d && !v.width) { v.width = +d[1]; v.height = +d[2]; }
          else if (f) v.fps = +f[1];
          else if (!v.pixfmt && /^[a-z][a-z0-9_]*(\(|$)/.test(p) && !/kb\/s|tb[rnc]/.test(p)) v.pixfmt = p.split('(')[0];
        });
        if (!v.fps) { var t = /([\d.]+)k? tbr/.exec(sm[3]); if (t) v.fps = +t[1]; }
        v.alpha = /^(yuva|rgba|bgra|argb|abgr|ya|gbrap|rgba64|bgra64|pal8)/.test(v.pixfmt) || /^(rgba|bgra|argb|abgr)/.test(v.pixfmt);
        var bm = /(\d+)(le|be)$/.exec(v.pixfmt);
        v.bits = bm ? (+bm[1] >= 16 && /^(rgb|bgr|gray|ya)/.test(v.pixfmt) ? 16 : +bm[1] > 16 ? 16 : +bm[1]) : /f32|f16/.test(v.pixfmt) ? 32 : 8;
        for (var j = i + 1; j < Math.min(lines.length, i + 16); j++) {
          if (/Stream #0:/.test(lines[j])) break;
          var r = /rotation of (-?[\d.]+) degrees/.exec(lines[j]);
          if (r) v.rotation = +r[1];
          // VP8/VP9 with transparency (WebM): only libvpx's decoders read the alpha layer
          if (/^\s*alpha_mode\s*:\s*1/i.test(lines[j]) && /^vp[89]$/.test(v.codec)) { v.alpha = true; v.decoder = v.codec === 'vp8' ? 'libvpx' : 'libvpx-vp9'; }
        }
        info.video = v;
      } else if (sm[2] === 'Audio' && !info.audio) {
        var a = { codec: parts[0].split(/[\s(]/)[0], rate: 0, channels: '' };
        parts.slice(1).forEach(function (p) {
          var hz = /^(\d+) Hz/.exec(p);
          if (hz) a.rate = +hz[1];
          else if (/^(mono|stereo|[\d.]+(\([^)]*\))?|quad|[\d.]+ channels)$/.test(p) && !a.channels) a.channels = p;
        });
        info.audio = a;
      }
    });
    var v0 = info.video;
    if (v0) {
      info.animated = ANIM_CODECS.test(v0.codec) && info.duration > 0;
      info.still = !info.animated && (STILL_DEMUXERS.test(info.container) || v0.cover || (info.container === 'png_pipe') || (!info.duration && !info.audio));
    }
    return info;
  };
  E.probe = function (name, bytes) {
    return E.run(['-hide_banner', '-i', name], (function () { var f = {}; f[name] = bytes; return f; })()).then(function (r) {
      var info = E.parseInfo(r.log);
      if (!info.video && !info.audio) throw new Error(lastError(r.log) || 'FFmpeg cannot read this file');
      info.log = r.log;
      return info;
    });
  };
  /** The last line of a log that says what went wrong. */
  function lastError(log) {
    var lines = String(log || '').split('\n').filter(function (l) { return l && !/^\s/.test(l) && !/^(Input|Output|Stream|Press|Conversion failed|video:\S+ audio:)/.test(l); });
    var bad = lines.filter(function (l) { return /error|invalid|unknown|not supported|could not|cannot|failed|no such|unsupported|incorrect|too large|out of memory/i.test(l); });
    return (bad.pop() || lines.pop() || '').replace(/^\[[^\]]+\] /, '').trim();
  }
  E.lastError = lastError;

  /** Output stream size from an FFmpeg log ("Output #0 ... Video: rawvideo ..., 320x240"). */
  function outSize(log) {
    var out = log.split('\nOutput #0')[1] || '', m = /Video: ([^\n]*)/.exec(out);
    if (!m) return null;
    var size = null;
    topSplit(m[1]).some(function (p) { var d = /^(\d+)x(\d+)/.exec(p); if (d) size = { width: +d[1], height: +d[2] }; return !!d; });
    return size;
  }
  E.outSize = outSize;

  /** One frame as RGBA pixels: the first, or the one at `at` seconds; `scale` < 1 makes it smaller. */
  E.frame = function (name, bytes, opts) {
    opts = opts || {};
    var args = ['-hide_banner'];
    if (opts.at > 0) args.push('-ss', String(opts.at));
    (opts.pre || []).forEach(function (a) { args.push(a); });
    args.push('-i', name, '-frames:v', '1', '-an', '-sn');
    var vf = [];
    if (opts.maxSide) vf.push("scale='min(" + opts.maxSide + ",iw)':'min(" + opts.maxSide + ",ih)':force_original_aspect_ratio=decrease");
    if (vf.length) args.push('-vf', vf.join(','));
    // no dithering when 16-bit pictures become 8-bit: checks compare exact values
    args.push('-sws_dither', 'none', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-y', 'frame.rgba');
    var files = {};
    files[name] = bytes;
    return E.run(args, files, { read: ['frame.rgba'] }).then(function (r) {
      var px = r.files['frame.rgba'], size = outSize(r.log);
      if (!px || !px.length || !size || px.length < size.width * size.height * 4) {
        if (opts.at > 0) return E.frame(name, bytes, Object.assign({}, opts, { at: 0 }));
        throw new Error(lastError(r.log) || 'No picture in this file');
      }
      return { width: size.width, height: size.height, data: new Uint8ClampedArray(px.buffer, px.byteOffset, size.width * size.height * 4), log: r.log };
    });
  };

  /** RGBA pixels -> one file written by FFmpeg (args: encoder and muxer options before the name). */
  E.encodePixels = function (img, outName, args, opts) {
    var raw = new Uint8Array(img.data.buffer, img.data.byteOffset, img.width * img.height * 4);
    return E.encodeRaw(raw.slice(), 'rgba', img.width, img.height, outName, args, opts);
  };
  /** Raw pixels in any FFmpeg pixel format -> one file. */
  E.encodeRaw = function (raw, pixfmt, w, h, outName, args, opts) {
    opts = opts || {};
    var a = ['-hide_banner', '-f', 'rawvideo', '-pix_fmt', pixfmt, '-s', w + 'x' + h, '-i', 'in.raw'];
    a = a.concat(args || [], ['-frames:v', '1', '-y', outName]);
    return E.run(a, { 'in.raw': raw }, { read: [outName], onProgress: opts.onProgress }).then(function (r) {
      var out = r.files[outName];
      if (r.code !== 0 || !out || !out.length) throw new Error(lastError(r.log) || 'FFmpeg could not write this format');
      return out;
    });
  };

  root.Engine = E;
})(typeof self !== 'undefined' ? self : this);
