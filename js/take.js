/*!
 * BloodExtractor: one stream taken out of a file, in the way chosen. Licensed GPL-2.0-only.
 *
 *   Take.stream(engine, file, stream, choiceId, onProgress(0..1 or -1, 'checking' or nothing)) -> Promise<Uint8Array>
 *     (bytes and not a Blob: what a Blob holds stays in the browser's memory until some later clean-up)
 *     file = { ffName, ffInput, info }   an open file, as js/app.js keeps it
 *   TrueHD is checked: FFmpeg calls its writer experimental, so the file is read back and has to be the sound that
 *   went in, sample for sample.
 */
(function (root) {
  'use strict';
  var T = {}, Md = root.Media;

  function md5(bytes) { var m = /MD5=([0-9a-f]{32})/.exec(new TextDecoder().decode(bytes || new Uint8Array())); return m ? m[1] : null; }

  T.stream = function (engine, file, s, choice, onProgress) {
    var c = Md.choices(s).filter(function (x) { return x.id === choice; })[0] || { ext: 'bin' }, out = 'out.' + c.ext, files = {}, proof = choice === 'to-thd' ? out + '.md5' : null;
    files[file.ffName] = file.ffInput;
    return engine.run(Md.extract(s, choice, file.ffName, out), files, { read: proof ? [out, proof] : [out], duration: file.info.duration, onProgress: onProgress }).then(function (r) {
      var b = r.files[out];
      if (r.code === 0 && (!b || !b.length || /Output file is empty, nothing was encoded/.test(r.log))) throw new Error('there is nothing in it that could be read');
      if (r.code !== 0 || !b || !b.length) throw new Error(engine.lastError(r.log) || 'FFmpeg could not take it out');
      if (choice === 'txt') return new TextEncoder().encode(Md.srtToText(new TextDecoder().decode(b)));
      if (!proof) return b;
      // (as a Blob it is read piece by piece, not copied into FFmpeg's memory once more)
      return engine.run(Md.proof('back.thd', 'back.md5'), { 'back.thd': { blob: new Blob([b]) } }, { read: ['back.md5'], duration: file.info.duration, onProgress: onProgress && function (x) { onProgress(x, 'checking'); } }).then(function (p) {
        if (!md5(r.files[proof]) || md5(p.files['back.md5']) !== md5(r.files[proof])) throw new Error('the TrueHD came out different from the original; FLAC keeps the same sound');
        return b;
      });
    });
  };

  root.Take = T;
})(typeof self !== 'undefined' ? self : this);
