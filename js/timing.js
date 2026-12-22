/*!
 * BloodExtractor timing: where sound and subtitles go against the video when parts are put
 * together, how fast they play, and what of them is cut or kept. Licensed GPL-2.0-only.
 *
 * Every time here is in seconds. A track's start is where its own beginning lands, measured from
 * the beginning of the video (negative: before it); its speed is how fast it plays (25 -> 23.976
 * fps sound plays at 0.959, so it lasts longer). Tracks that need cutting or a new speed become
 * pieces of their own that start at 0 (copied untouched when only cut, re-encoded only for a new
 * speed), so the file is put together with offsets that are never negative and the video is never
 * cut: FFmpeg shifts everything, or drops frames of B-frame video, when the merge itself cuts.
 *
 *   Timing.SPEEDS                                    [{ id, label, v }]
 *   Timing.layout({ length, excess: 'cut' | 'keep', tracks: [{ start, speed, length }] })
 *     -> { shift, tracks: [{ outStart, from, take, before, after, dropped }] }
 *   Timing.needsPiece(track, placed) -> boolean
 *   Timing.pieceArgs(track, { from, take }, { container, out }) -> FFmpeg arguments, or null for text subtitles
 *     track = { name, stream (index), type, codec, rate, sampleFmt, speed, keepPitch }
 *   Timing.speedFilter(speed, rate, keepPitch) -> filter ('' at speed 1)
 *   Timing.codecFor(container, codec, sampleFmt, channels) -> encoder arguments for sound that is encoded again
 *   Timing.holdsArgs(name, stream, container, out) -> FFmpeg arguments that write only the beginning of such a file:
 *       they fail when it cannot hold the stream as it is
 *   Timing.textKind(codec) -> 'ass' | 'vtt' | 'srt' | null (picture subtitles)
 *   Timing.textArgs(name, stream, kind, out) -> FFmpeg arguments writing the subtitles as text
 *   Timing.retime(text, kind, { start, speed, shift, length, excess }) -> text
 *   Timing.cues(text, kind) -> [{ a, b, text }]   the lines and their times, as plain text (for the preview)
 *   Timing.lengthArgs(name, stream, out), Timing.lengthOf(framecrc, fileStart) -> seconds
 *   Timing.measure(engine, { ffName, ffInput, info }, stream) -> Promise<seconds>
 *   Timing.previewArgs(track, { from, to }, out) -> FFmpeg arguments: the window decoded at the new speed (WAV)
 *   Timing.bufferTime(t, { start, speed, from }) -> where output time t is in that window
 *   Timing.clipArgs(name, stream, at, seconds, out, codec) -> FFmpeg arguments: a small clip of the video (H.264 MP4, or VP8 WebM)
 *   Timing.prepare(engine, items, { container, excess, chapters }) -> Promise<{ inputs, files, infos,
 *       tracks, shift, chaptersFrom, chaptersDelay, metadataFrom, report }>   what Media.merge and Make.bmmf take
 *     (sound the new file cannot hold as it is has an encode: MP4 gets AAC, MOV ALAC, WebM Opus)
 *     items: Put together's tracks in order, { file: { ffName, ffInput, info }, stream (Media.parse's),
 *       title, language, flags, stem, start, speed, keepPitch }; the reference video is the first video
 */
(function (root) {
  'use strict';
  var T = {};
  var FILM = 24000 / 1001;
  T.SPEEDS = [
    { id: '100', label: 'As it is (100 %)', v: 1 },
    { id: 'pal-film', label: '25 → 23.976 fps (slower)', v: FILM / 25 },
    { id: 'film-pal', label: '23.976 → 25 fps (faster)', v: 25 / FILM },
    { id: '24-film', label: '24 → 23.976 fps', v: 1000 / 1001 },
    { id: 'film-24', label: '23.976 → 24 fps', v: 1001 / 1000 },
    { id: '25-24', label: '25 → 24 fps', v: 24 / 25 },
    { id: '24-25', label: '24 → 25 fps', v: 25 / 24 }
  ];
  function num(x) { return String(+(+x).toFixed(6)); }

  // ------------------------------------------------------------------ where everything goes
  /** A track that ends this little after the video is taken whole: no extra pass over its file for a few ms. */
  var END_SLACK = 0.25;
  T.layout = function (o) {
    var keep = o.excess === 'keep', L = o.length;
    var shift = keep ? Math.max(0, Math.max.apply(null, [0].concat(o.tracks.map(function (t) { return -t.start; })))) : 0;
    return {
      shift: shift,
      tracks: o.tracks.map(function (t) {
        var v = t.speed || 1, end = t.start + (t.length > 0 ? t.length / v : Infinity);
        var before = Math.max(0, -t.start), after = L > 0 && isFinite(end) ? Math.max(0, end - L) : 0;
        if (keep) return { outStart: t.start + shift, from: 0, take: null, before: before, after: after, dropped: false };
        var outStart = Math.max(0, t.start);
        return {
          outStart: outStart,
          from: t.start < 0 ? -t.start * v : 0,
          // only what sticks out is cut: a track that ends inside the video is taken whole
          take: L > 0 && (after > END_SLACK || !(t.length > 0)) ? (L - outStart) * v : null,
          before: before, after: after,
          dropped: (L > 0 && outStart >= L) || end <= 0
        };
      })
    };
  };
  T.needsPiece = function (t, p) { return (t.speed || 1) !== 1 || p.from > 0 || p.take !== null; };

  // ------------------------------------------------------------------ speed
  T.speedFilter = function (speed, rate, keepPitch) {
    if (!speed || speed === 1) return '';
    if (keepPitch) return 'atempo=' + num(speed);
    var r = rate || 48000;
    return 'asetrate=' + Math.round(r * speed) + ',aresample=' + r;
  };
  T.codecFor = function (container, codec, sampleFmt, channels) {
    if (container === 'mp4') return ['-c:a', 'aac', '-b:a', channels > 2 ? '448k' : '256k'];
    // ALAC has its own idea of 7.1: uncompressed keeps every channel in its place
    if (container === 'mov') return ['-c:a', channels > 6 ? 'pcm_s24le' : 'alac'];
    if (container === 'webm') return ['-c:a', 'libopus', '-b:a', channels > 2 ? '320k' : '192k'];
    // .bmmf and Matroska: lossless; 24 bits for sound that had more than 16 without loss
    var hi = root.Media && root.Media.packableAudio(codec || '') && /^(s32|flt|dbl)/.test(sampleFmt || '');
    return ['-c:a', 'flac', '-compression_level', '8'].concat(hi ? ['-sample_fmt', 's32', '-bits_per_raw_sample', '24'] : ['-sample_fmt', 's16']);
  };

  // ------------------------------------------------------------------ pieces
  T.pieceArgs = function (t, p, o) {
    var v = t.speed || 1, head = ['-hide_banner', '-nostdin'], map = ['-map', '0:' + t.stream];
    var tail = ['-f', 'matroska', '-y', o.out];
    if (t.type === 'subtitle') {
      if (T.textKind(t.codec)) return null;
      // picture subtitles: their timestamps stretched; cut on the output side, in the new times
      return head.concat(v !== 1 ? ['-itsscale', num(1 / v)] : [], ['-i', t.name], map,
        p.from > 0 ? ['-ss', num(p.from / v)] : [], p.take !== null ? ['-t', num(p.take / v)] : [], ['-c', 'copy'], tail);
    }
    if (v === 1) {
      // copied untouched: cut on the output side, packet by packet (input seeks land on index points)
      return head.concat(['-i', t.name], map, p.from > 0 ? ['-ss', num(p.from)] : [], p.take !== null ? ['-t', num(p.take)] : [],
        root.Media.inMatroska(t.codec) ? ['-c', 'copy'] : ['-c:a', root.Media.wavCodec(t)], tail);
    }
    // a new speed: decoded (an input seek is exact then), played faster or slower, encoded again
    return head.concat(p.from > 0 ? ['-ss', num(p.from)] : [], p.take !== null ? ['-t', num(p.take)] : [], ['-i', t.name], map,
      ['-af', T.speedFilter(v, t.rate, t.keepPitch) + (o.container === 'webm' ? ',' + root.Media.vorbisLayouts(t) : '')], T.codecFor(o.container, t.codec, t.sampleFmt, root.Media.channelCount(t)), tail);
  };

  // ------------------------------------------------------------------ subtitles as text
  var TEXT = /^(subrip|srt|ass|ssa|webvtt|mov_text|text|microdvd|subviewer|subviewer1|sami|realtext|jacosub|mpl2|pjs|stl|vplayer|eia_608)$/;
  T.textKind = function (codec) {
    if (!TEXT.test(codec || '')) return null;
    return codec === 'ass' || codec === 'ssa' ? 'ass' : codec === 'webvtt' ? 'vtt' : 'srt';
  };
  T.textArgs = function (name, stream, kind, out) {
    var f = kind === 'ass' ? 'ass' : kind === 'vtt' ? 'webvtt' : 'srt';
    return ['-hide_banner', '-nostdin', '-i', name, '-map', '0:' + stream, '-c:s', f, '-f', f, '-y', out];
  };
  function pad(n, w) { return String(n).padStart(w, '0'); }
  function clock(t, kind) {
    if (kind === 'ass') {
      var cs = Math.round(t * 100);
      return Math.floor(cs / 360000) + ':' + pad(Math.floor(cs / 6000) % 60, 2) + ':' + pad(Math.floor(cs / 100) % 60, 2) + '.' + pad(cs % 100, 2);
    }
    var ms = Math.round(t * 1000);
    return pad(Math.floor(ms / 3600000), 2) + ':' + pad(Math.floor(ms / 60000) % 60, 2) + ':' + pad(Math.floor(ms / 1000) % 60, 2) + (kind === 'srt' ? ',' : '.') + pad(ms % 1000, 3);
  }
  function seconds(s) {
    var m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d+)$/.exec(s.trim());
    if (!m) return NaN;
    return (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]);
  }
  /** A cue's new times, or null when it is cut away. */
  function moved(a, b, o) {
    var v = o.speed || 1, at = (o.start || 0) + (o.shift || 0);
    var x = at + a / v, y = at + b / v;
    if (o.excess === 'cut') {
      if (y <= 0 || (o.length > 0 && x >= o.length)) return null;
      x = Math.max(0, x);
      if (o.length > 0) y = Math.min(o.length, y);
    } else { x = Math.max(0, x); y = Math.max(x, y); }
    return [x, y];
  }
  T.retime = function (text, kind, o) {
    var src = String(text).replace(/\r\n?/g, '\n');
    if (kind === 'ass') {
      return src.split('\n').map(function (l) {
        var m = /^(Dialogue:\s*[^,]*,)([^,]*),([^,]*),(.*)$/.exec(l);
        if (!m) return l;
        var c = moved(seconds(m[2]), seconds(m[3]), o);
        return c ? m[1] + clock(c[0], 'ass') + ',' + clock(c[1], 'ass') + ',' + m[4] : null;
      }).filter(function (l) { return l !== null; }).join('\n');
    }
    var TIME = /^((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d+)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d+)(.*)$/;
    var blocks = src.split(/\n{2,}/), out = [], n = 0;
    blocks.forEach(function (b) {
      var lines = b.split('\n'), i = lines.findIndex(function (l) { return TIME.test(l); });
      if (i < 0) { if (kind === 'vtt' && b.trim()) out.push(b); return; }
      var m = TIME.exec(lines[i]), c = moved(seconds(m[1]), seconds(m[2]), o);
      if (!c) return;
      var time = clock(c[0], kind) + ' --> ' + clock(c[1], kind) + m[3];
      if (kind === 'srt') out.push([String(++n), time].concat(lines.slice(i + 1)).join('\n'));
      else out.push(lines.slice(0, i).concat([time], lines.slice(i + 1)).join('\n'));
    });
    return out.join('\n\n') + '\n';
  };

  T.cues = function (text, kind) {
    var src = String(text).replace(/\r\n?/g, '\n'), out = [];
    if (kind === 'ass') {
      src.split('\n').forEach(function (l) {
        var m = /^Dialogue:\s*[^,]*,([^,]*),([^,]*),(?:[^,]*,){6}(.*)$/.exec(l);
        if (m) out.push({ a: seconds(m[1]), b: seconds(m[2]), text: m[3].replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n') });
      });
      return out;
    }
    var TIME = /^((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d+)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d+)/;
    src.split(/\n{2,}/).forEach(function (b) {
      var lines = b.split('\n'), i = lines.findIndex(function (l) { return TIME.test(l); });
      if (i < 0) return;
      var m = TIME.exec(lines[i]);
      out.push({ a: seconds(m[1]), b: seconds(m[2]), text: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim() });
    });
    return out;
  };

  // ------------------------------------------------------------------ how long a stream is
  T.lengthArgs = function (name, stream, out) {
    // only the last seconds are read: the last packet's time and length, as the stream has them
    return ['-hide_banner', '-nostdin', '-v', 'error', '-copyts', '-sseof', '-10', '-i', name, '-map', '0:' + stream, '-c', 'copy', '-f', 'framecrc', '-y', out];
  };
  T.lengthOf = function (text, fileStart) {
    var s = String(text || ''), tb = /#tb \d+: (\d+)\/(\d+)/.exec(s);
    var last = s.split('\n').filter(function (l) { return l.trim() && l[0] !== '#'; }).pop();
    if (!tb || !last) return NaN;
    var f = last.split(',').map(function (x) { return x.trim(); });
    return (+f[2] + +f[3]) * tb[1] / tb[2] - (fileStart || 0);
  };
  T.measure = function (engine, file, stream) {
    var files = {}; files[file.ffName] = file.ffInput;
    return engine.run(T.lengthArgs(file.ffName, stream, 'len.crc'), files, { read: ['len.crc'] }).then(function (r) {
      var n = T.lengthOf(r.files && r.files['len.crc'] ? new TextDecoder().decode(r.files['len.crc']) : '', file.info && file.info.start);
      return n > 0 ? n : (file.info && file.info.duration) || 0;
    }, function () { return (file.info && file.info.duration) || 0; });
  };

  // ------------------------------------------------------------------ the preview
  T.previewArgs = function (t, w, out) {
    var f = T.speedFilter(t.speed || 1, t.rate, t.keepPitch);
    return ['-hide_banner', '-nostdin', '-ss', num(Math.max(0, w.from)), '-t', num(w.to - Math.max(0, w.from)), '-i', t.name, '-map', '0:' + t.stream,
      '-af', (f ? f + ',' : '') + 'aresample=48000', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 'wav', '-y', out];
  };
  T.bufferTime = function (t, o) { return t - o.start - o.from / (o.speed || 1); };
  T.clipArgs = function (name, stream, at, secs, out, codec) {
    var head = ['-hide_banner', '-nostdin', '-ss', num(at), '-t', num(secs), '-i', name, '-map', '0:' + stream, '-an', '-sn', '-dn', '-vf', "scale=-2:'min(360,ih)'", '-pix_fmt', 'yuv420p'];
    // VP8 for web views that play no H.264 (WebKitGTK without its plugin)
    if (codec === 'vp8') return head.concat(['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-f', 'webm', '-y', out]);
    return head.concat(['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-profile:v', 'baseline', '-crf', '28', '-movflags', '+faststart', '-f', 'mp4', '-y', out]);
  };

  // ------------------------------------------------------------------ putting together
  function span(x) { return x < 60 ? x.toFixed(1) + ' s' : Math.floor(x / 60) + ':' + String(Math.round(x % 60)).padStart(2, '0'); }
  var NEW = { mp4: ['mp4', 'MP4'], mov: ['mov', 'MOV'], webm: ['webm', 'WebM'] }; // FFmpeg's name, and ours; the others are Matroska
  T.holdsArgs = function (name, stream, container, out) {
    return ['-hide_banner', '-nostdin', '-i', name, '-map', '0:' + stream, '-c', 'copy', '-t', '0', '-f', NEW[container] ? NEW[container][0] : 'matroska', '-y', out];
  };
  /** Encoder arguments for one track of the new file, as Media.merge takes them ({k}: its number there). */
  function forTrack(args) { return args.map(function (a) { return /^-/.test(a) ? a.replace(/:a$/, '') + ':{k}' : a; }); }
  T.prepare = function (engine, items, o) {
    o = o || {};
    var inputs = [], files = {}, infos = [], report = [], tracks = [];
    function inputOf(file) {
      var i = inputs.indexOf(file.ffName);
      if (i < 0) { inputs.push(file.ffName); files[file.ffName] = file.ffInput; infos.push(file.info); i = inputs.length - 1; }
      return i;
    }
    function made(name, bytes) {
      // a piece is an input like any other, with what FFmpeg sees in it
      var f = {}; f[name] = bytes;
      return engine.run(['-hide_banner', '-i', name], f).then(function (r) {
        inputs.push(name); files[name] = bytes; infos.push(root.Media.parse(r.log));
        return { input: inputs.length - 1, info: infos[infos.length - 1] };
      });
    }
    function run(args, file, out) {
      var f = {}; f[file.ffName] = file.ffInput;
      return engine.run(args, f, { read: [out] }).then(function (r) {
        var b = r.files && r.files[out];
        if (r.code !== 0 || !b || !b.length) throw new Error((engine.lastError && engine.lastError(r.log)) || 'FFmpeg could not prepare a part');
        return b;
      });
    }
    var metadataFrom = items.length ? inputOf(items[0].file) : -1;
    var ref = items.filter(function (it) { return it.stream.type === 'video' && !it.stream.cover; })[0] || null;
    var timed = items.filter(function (it) { return it.stream.type === 'audio' || it.stream.type === 'subtitle'; });
    var L = 0, lengths = [], lay = null;
    var label = function (it) { return it.title || (it.stream.type === 'audio' ? 'Sound ' : 'Subtitles ') + (items.indexOf(it) + 1); };
    var chain = ref ? T.measure(engine, ref.file, ref.stream.index).then(function (n) { L = n; }) : Promise.resolve();
    timed.forEach(function (it, i) { chain = chain.then(function () { return ref ? T.measure(engine, it.file, it.stream.index) : 0; }).then(function (n) { lengths[i] = n; }); });
    return chain.then(function () {
      var excess = ref ? o.excess || 'cut' : 'keep';
      lay = T.layout({ length: L, excess: excess, tracks: timed.map(function (it, i) { return { start: it.start || 0, speed: it.speed || 1, length: lengths[i] }; }) });
      if (lay.shift > 0 && ref) report.push('The video starts ' + span(lay.shift) + ' later in the file, so the parts that start before it keep their beginning');
      return items.reduce(function (p, it, k) {
        return p.then(function () {
          var s = it.stream, base = { type: s.type, codec: s.codec, name: label(it), title: it.title, language: it.language, flags: it.flags || {}, stem: it.stem || '' };
          if (s.type !== 'audio' && s.type !== 'subtitle') {
            tracks.push(Object.assign(base, { input: inputOf(it.file), stream: s.index, delay: (it === ref ? 0 : it.start || 0) + lay.shift }));
            return;
          }
          var j = timed.indexOf(it), at = lay.tracks[j], v = it.speed || 1, name = label(it);
          if (at.dropped) { report.push(name + ': left out — all of it is ' + ((it.start || 0) >= L ? 'after' : 'before') + ' the video'); return; }
          if (excess === 'cut' && at.before > 0.005) report.push(name + ': ' + span(at.before) + ' before the video cut');
          if (excess === 'cut' && at.take !== null && at.after > 0.005) report.push(name + ': ' + span(at.after) + ' past the end of the video cut');
          if (excess === 'keep' && ref && at.after > END_SLACK) report.push(name + ': runs on ' + span(at.after) + ' after the video');
          var kind = s.type === 'subtitle' ? T.textKind(s.codec) : null;
          if (kind) {
            var changed = (it.start || 0) !== 0 || v !== 1 || lay.shift > 0 || (excess === 'cut' && (at.before > 0 || at.after > 0));
            if (!changed) { tracks.push(Object.assign(base, { input: inputOf(it.file), stream: s.index, delay: 0 })); return; }
            var ext = kind === 'vtt' ? 'vtt' : kind, out = 'text' + k + '.' + ext;
            return run(T.textArgs(it.file.ffName, s.index, kind, out), it.file, out).then(function (b) {
              var text = T.retime(new TextDecoder().decode(b), kind, { start: it.start || 0, speed: v, shift: lay.shift, length: L, excess: excess });
              return made('subs' + k + '.' + ext, new TextEncoder().encode(text));
            }).then(function (m) { tracks.push(Object.assign(base, { input: m.input, stream: 0, codec: m.info.streams[0].codec, delay: 0 })); });
          }
          if (!T.needsPiece(it, at)) { tracks.push(Object.assign(base, { input: inputOf(it.file), stream: s.index, delay: at.outStart })); return; }
          var piece = 'piece' + k + (s.type === 'audio' ? '.mka' : '.mks');
          var t = { name: it.file.ffName, stream: s.index, type: s.type, codec: s.codec, rate: s.rate, channels: s.channels, sampleFmt: s.sampleFmt, bits: s.bits, speed: v, keepPitch: !!it.keepPitch };
          return run(T.pieceArgs(t, at, { container: o.container, out: piece }), it.file, piece).then(function (b) { return made(piece, b); }).then(function (m) {
            var c = m.info.streams[0].codec;
            if (v !== 1) report.push(name + ': played at ' + +(v * 100).toFixed(3) + ' %' + (s.type === 'audio' ? (it.keepPitch ? ', pitch kept' : '') + ', re-encoded as ' + root.Media.codecName(c) : ''));
            tracks.push(Object.assign(base, { input: m.input, stream: 0, codec: c, delay: at.outStart }));
          });
        });
      }, Promise.resolve());
    }).then(function () {
      // sound the new file cannot hold as it is: FFmpeg itself is asked, track by track
      return tracks.reduce(function (p, t) {
        return p.then(function () {
          if (t.type !== 'audio') return null;
          var s = infos[t.input].streams.filter(function (x) { return x.index === t.stream; })[0], name = inputs[t.input], f = {}, to = NEW[o.container];
          if (!to) { if (!root.Media.inMatroska(s.codec)) t.encode = ['-c:{k}', root.Media.wavCodec(s)]; return null; }
          f[name] = files[name];
          return engine.run(T.holdsArgs(name, t.stream, o.container, 'begin'), f).then(function (r) {
            if (r.code === 0) return;
            var enc = T.codecFor(o.container, s.codec, s.sampleFmt, root.Media.channelCount(s));
            t.encode = forTrack((o.container === 'webm' ? ['-filter', root.Media.vorbisLayouts(s)] : []).concat(enc));
            report.push(t.name + ': converted to ' + root.Media.codecName(enc[1].replace(/^lib/, '')) + ' (' + to[1] + ' cannot hold ' + root.Media.codecName(s.codec) + ')');
          });
        });
      }, Promise.resolve());
    }).then(function () {
      return { inputs: inputs, files: files, infos: infos, tracks: tracks, shift: lay ? lay.shift : 0, report: report, metadataFrom: metadataFrom,
        chaptersFrom: o.chapters ? inputOf(o.chapters) : -1, chaptersDelay: lay ? lay.shift : 0 };
    });
  };

  root.Timing = T;
})(typeof self !== 'undefined' ? self : this);
