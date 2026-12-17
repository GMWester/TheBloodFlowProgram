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

  function hashes(log) { return (log.match(/^\s*\d+,\s*-?\d+,\s*-?\d+,\s*\d+,\s*\d+,\s*([0-9a-f]{32})\s*$/gm) || []).map(function (l) { return l.trim().split(/,\s*/).pop(); }); }
  function perStream(args, k) {
    // codec options apply to output stream k
    var out = [];
    for (var i = 0; i < args.length; i += 2) out.push(args[i].replace(/^-c:[va]$/, '-c').replace(/^(-[\w-]+)$/, '$1') + ':' + k, args[i + 1]);
    return out;
  }

  /** The smallest lossless codec for one stream, checked to decode to the same frames/samples. */
  function bestLossless(E, files, inName, s, seconds, onStage) {
    var video = s.type === 'video', list = (video ? Md.LOSSLESS_VIDEO : Md.LOSSLESS_AUDIO).filter(function (c) { return !c.pix || c.pix.test(s.pixfmt || ''); });
    var fmt = video ? (s.pixfmt || 'yuv420p') : (s.sampleFmt || 's16').replace(/p$/, '');
    var ref = null, best = null, results = [];
    var srcArgs = ['-hide_banner', '-t', String(seconds), '-i', inName, '-map', '0:' + s.index];
    return E.run(srcArgs.concat(video ? ['-vf', 'format=' + fmt] : ['-af', 'aformat=sample_fmts=' + fmt], ['-f', 'framemd5', '-y', 'ref.md5']), files, { read: ['ref.md5'] }).then(function (r) {
      ref = hashes(new TextDecoder().decode(r.files['ref.md5'] || new Uint8Array()));
      return list.reduce(function (p, c) {
        return p.then(function () {
          if (onStage) onStage('Trying ' + c.label + ' on a sample');
          var out = 'try.mkv';
          return E.run(srcArgs.concat(c.args, ['-f', 'matroska', '-y', out]), files, { read: [out] }).then(function (t) {
            var b = t.files[out];
            if (t.code !== 0 || !b || !b.length) return;
            var f2 = {}; f2['try.mkv'] = b;
            return E.run(['-hide_banner', '-i', 'try.mkv', '-map', '0:0'].concat(video ? ['-vf', 'format=' + fmt] : ['-af', 'aformat=sample_fmts=' + fmt], ['-f', 'framemd5', '-y', 'c.md5']), f2, { read: ['c.md5'] }).then(function (d) {
              var h = hashes(new TextDecoder().decode(d.files['c.md5'] || new Uint8Array()));
              var same = h.length === ref.length && h.every(function (x, i) { return x === ref[i]; });
              results.push({ codec: c, size: b.length, same: same });
              if (same && (!best || b.length < best.size)) best = { codec: c, size: b.length };
            });
          });
        });
      }, Promise.resolve());
    }).then(function () { return { best: best, results: results, frames: ref.length }; });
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
        if (!pack) { report.push((t.title || s.type) + ': kept exactly as it is (' + s.codec + ')'); return; }
        stage('Finding the smallest lossless packing for ' + (t.title || s.type + ' ' + (k + 1)));
        var only = {}; only[plan.inputs[t.input]] = files[plan.inputs[t.input]];
        return bestLossless(E, only, plan.inputs[t.input], s, o.trialSeconds || 3, stage).then(function (r) {
          if (!r.best) { report.push((t.title || s.type) + ': kept exactly as it is (' + s.codec + '; no smaller lossless packing found)'); return; }
          t.encode = perStream(r.best.codec.args, k);
          report.push((t.title || s.type) + ': ' + s.codec + ' packed as ' + r.best.codec.label + ' (lossless, checked frame for frame: ' + r.results.map(function (x) { return x.codec.label + ' ' + Math.round(x.size / 1024) + ' KB' + (x.same ? '' : ' (not identical, not used)'); }).join(', ') + ')');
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

  K._internal = { perStream: perStream, bestLossless: bestLossless, hashes: hashes };
  root.Make = K;
})(typeof self !== 'undefined' ? self : this);
