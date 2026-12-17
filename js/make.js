/*!
 * BloodExtractor: making .bmmf files from parts of other files, as small as they can be without
 * losing anything. Licensed GPL-2.0-only.
 *
 *   Make.bmmf({ engine, inputs: { name: input }, plan, infos: [Media.parse results, one per input],
 *               roles: { trackIndex: { lyrics, stem … } }, trialSeconds, onStage, onProgress })
 *       -> Promise<{ bytes: Uint8Array, report: [text] }>
 *   plan as for Media.merge (container is set to Matroska here); tracks whose pictures or sound are
 *   uncompressed or already lossless are re-packed with the smallest lossless codec (tried on a
 *   sample, kept only when it decodes to exactly the same frames or samples); everything else is
 *   copied untouched.
 */
(function (root) {
  'use strict';
  var K = {}, Md = root.Media;

  /** The MD5 the md5 muxer wrote: one hash of every decoded sample or pixel, however they are cut into frames. */
  function md5Of(bytes) { var m = /MD5=([0-9a-f]{32})/.exec(new TextDecoder().decode(bytes || new Uint8Array())); return m ? m[1] : null; }
  function perStream(args, k) {
    // codec options apply to output stream k
    var out = [];
    for (var i = 0; i < args.length; i += 2) out.push(args[i].replace(/^-c:[va]$/, '-c').replace(/^(-[\w-]+)$/, '$1') + ':' + k, args[i + 1]);
    return out;
  }

  function label(t, s, k) { return t.title || ({ video: 'Video', audio: 'Sound', subtitle: 'Subtitles' }[s.type] || 'Part') + ' ' + (k + 1); }
  /** Codecs that store pictures or sound uncompressed: any lossless packing makes them smaller. */
  var UNCOMPRESSED = /^(rawvideo|v210|v410|r210|r10k|ayuv|y41p|yuv4|bmp|ppm|pcm_\w+|s302m)$/;
  /**
   * The smallest lossless codec for one stream, checked to decode to exactly the same pixels or
   * samples, among those that make it smaller than it is and would pack the whole stream (full
   * seconds long) in reasonable time here: two minutes, or as long as the stream plays if that is
   * longer, judged by the speed of the trial.
   */
  function bestLossless(E, files, inName, s, seconds, onStage, full) {
    var video = s.type === 'video', list = (video ? Md.LOSSLESS_VIDEO : Md.LOSSLESS_AUDIO).filter(function (c) { return !c.pix || c.pix.test(s.pixfmt || ''); });
    var fmt = video ? (s.pixfmt || 'yuv420p') : (s.sampleFmt || 's16').replace(/p$/, '');
    var ref = null, best = null, results = [], orig = Infinity;
    var input = ['-hide_banner', '-t', String(seconds), '-i', inName, '-map', '0:' + s.index], inFiles = files;
    // decoded at full precision: every pixel in the stream's own pixel format, every sample in its own sample format
    var pcm = { u8: 'pcm_u8', s16: 'pcm_s16le', s32: 'pcm_s32le', s64: 'pcm_s64le', flt: 'pcm_f32le', dbl: 'pcm_f64le' }[fmt] || 'pcm_f64le';
    var decoded = video ? ['-vf', 'format=' + fmt, '-c:v', 'rawvideo'] : ['-af', 'aformat=sample_fmts=' + fmt, '-c:a', pcm];
    // a compressed stream: the sample as it is, which the trials then pack, so both hold the same frames
    var prep = UNCOMPRESSED.test(s.codec || '') ? Promise.resolve() : E.run(input.concat(['-c', 'copy', '-f', 'matroska', '-y', 'orig.mkv']), files, { read: ['orig.mkv'] }).then(function (o) {
      var b = o.files['orig.mkv'];
      if (o.code !== 0 || !b || !b.length) return;
      orig = b.length; inFiles = { 'orig.mkv': b }; input = ['-hide_banner', '-i', 'orig.mkv', '-map', '0:0'];
    });
    return prep.then(function () {
      return E.run(input.concat(decoded, ['-f', 'md5', '-y', 'ref.md5']), inFiles, { read: ['ref.md5'] });
    }).then(function (r) {
      ref = md5Of(r.files['ref.md5']);
      if (!ref) throw new Error('FFmpeg could not decode ' + (video ? 'the video' : 'the sound') + ' to check it: ' + ((E.lastError && E.lastError(r.log)) || 'no output'));
      return list.reduce(function (p, c) {
        return p.then(function () {
          if (onStage) onStage('Trying ' + c.label + ' on a sample');
          var out = 'try.mkv', t0 = Date.now();
          return E.run(input.concat(c.args, ['-f', 'matroska', '-y', out]), inFiles, { read: [out] }).then(function (t) {
            var b = t.files[out], ms = Date.now() - t0;
            if (t.code !== 0 || !b || !b.length) return;
            return E.run(['-hide_banner', '-i', 'try.mkv', '-map', '0:0'].concat(decoded, ['-f', 'md5', '-y', 'c.md5']), { 'try.mkv': b }, { read: ['c.md5'] }).then(function (d) {
              var same = md5Of(d.files['c.md5']) === ref;
              var sample = Math.max(0.1, Math.min(seconds, full || seconds));
              var whole = ms / sample * (full || seconds), slow = whole > Math.max(120000, (full || 0) * 1000);
              results.push({ codec: c, size: b.length, same: same, ms: ms, whole: whole, slow: slow });
              if (same && !slow && b.length < orig * 0.99 && (!best || b.length < best.size)) best = { codec: c, size: b.length };
            });
          });
        });
      }, Promise.resolve());
    }).then(function () { return { best: best, results: results, orig: orig }; });
  }

  K.bmmf = function (o) {
    var E = o.engine, plan = JSON.parse(JSON.stringify(o.plan)), report = [], stage = o.onStage || function () {};
    plan.container = 'mkv';
    plan.out = 'merged.mkv';
    var files = o.inputs;
    return plan.tracks.reduce(function (p, t, k) {
      return p.then(function () {
        var s = o.infos[t.input].streams.filter(function (x) { return x.index === t.stream; })[0];
        if (!s) return;
        var pack = (s.type === 'video' && !s.cover && Md.packableVideo(s.codec)) || (s.type === 'audio' && Md.packableAudio(s.codec));
        if (!pack) { report.push(label(t, s, k) + ': kept exactly as it is (' + s.codec + ')'); return; }
        stage('Finding the smallest lossless packing for ' + label(t, s, k));
        var only = {}; only[plan.inputs[t.input]] = files[plan.inputs[t.input]];
        var full = o.infos[t.input].duration || 0;
        return bestLossless(E, only, plan.inputs[t.input], s, o.trialSeconds || 3, stage, full).then(function (r) {
          var tried = r.results.map(function (x) {
            return x.codec.label + ' ' + Math.round(x.size / 1024) + ' KB' + (!x.same ? ' (not identical, not used)' : x.slow ? ' (would take about ' + Math.ceil(x.whole / 60000) + ' min here, not used)' : '');
          }).join(', ');
          if (!r.best) { report.push(label(t, s, k) + ': kept exactly as it is (' + s.codec + (r.orig < Infinity ? ', ' + Math.round(r.orig / 1024) + ' KB on the sample' : '') + '; no smaller lossless packing found' + (tried ? ': ' + tried : '') + ')'); return; }
          t.encode = perStream(r.best.codec.args, k);
          report.push(label(t, s, k) + ': ' + s.codec + ' packed as ' + r.best.codec.label + ' (lossless, checked frame for frame on a sample: ' + tried + ')');
        });
      });
    }, Promise.resolve()).then(function () {
      stage('Putting the parts together');
      var m = Md.merge(plan);
      return E.run(m.args, files, { read: [m.out], onProgress: o.onProgress, duration: o.duration }).then(function (r) {
        var mkv = r.files[m.out];
        if (r.code !== 0 || !mkv || !mkv.length) throw new Error((E.lastError && E.lastError(r.log)) || 'FFmpeg could not put the parts together');
        stage('Writing the .bmmf');
        var rd = { size: mkv.length, read: function (a, b) { return Promise.resolve(mkv.subarray(a, b)); } };
        return root.BMMF.fromMatroska(rd, { writer: 'BloodExtractor', roles: o.roles, poster: o.poster }).then(function (bytes) {
          report.push('.bmmf ' + Math.round(bytes.length / 1024) + ' KB (Matroska with the same parts: ' + Math.round(mkv.length / 1024) + ' KB)');
          return { bytes: bytes, report: report, mkvSize: mkv.length };
        });
      });
    });
  };

  K._internal = { perStream: perStream, bestLossless: bestLossless, md5Of: md5Of };
  root.Make = K;
})(typeof self !== 'undefined' ? self : this);
