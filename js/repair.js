/*!
 * BloodReEncoder repair: makes broken videos, sound and pictures work again, keeping everything
 * that survived as it was. Licensed GPL-2.0-only.
 *
 *   Repair.run(file, opts) -> Promise<{ status: 'repaired' | 'fine' | 'failed', blob, name, ext,
 *       fixed: [text], lost: [text], notes: [text], check, error }>
 *     file = { name, size, read(from, to) -> Promise<Uint8Array>, slice?(from, to) -> Blob,
 *              input: what Engine.run takes for the file (Uint8Array | { blob } | { url, size }) }
 *     opts = { engine (Engine), deep (decode everything to find damage inside), reencode (re-encode
 *              damaged streams), onStage(text), onProgress(0..1 | -1), readPicture(file) and
 *              writePicture(pixels, formatId) for pictures only the web view or FFmpeg can read }
 *
 * What it does, in order: a file saved as a list of numbers is turned back into bytes; a video
 * hidden behind tiny pictures (streaming sites do that) is taken out (js/repair-hidden.js); the real
 * kind is found from the contents (a wrong name is put right; a transport stream named .mp4 becomes
 * an MP4); the structure is repaired (MP4/MOV
 * by js/repair-mp4.js, pictures by js/repair-pictures.js, WAV/AIFF/MP3 headers by
 * js/repair-sound.js); FFmpeg rebuilds other containers without re-encoding when it finds
 * problems (MKV, WebM, AVI, TS, MPEG, FLV, WMV, Ogg, FLAC, MP3, fragmented MP4 …); decoding every
 * frame finds damage inside, and only damaged streams are re-encoded with the gaps patched;
 * the result is checked by reading it to the end.
 */
(function (root) {
  'use strict';
  var R = {};
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function u32(b, o) { return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]; }
  function extOf(n) { var m = /\.([a-z0-9]+)$/i.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; }
  function baseOf(n) { return String(n || 'file').replace(/\.[^.\/]+$/, '') || 'file'; }

  // ------------------------------------------------------------------ what a file is
  var MP4_FAMILY = ['mp4', 'm4v', 'mov', 'qt', 'm4a', 'm4b', 'm4p', '3gp', '3g2', 'f4v', 'f4a', 'mj2', 'heic', 'avif'];
  /** Kinds: name, extension, group, FFmpeg muxer, the extensions that belong to it. */
  var KINDS = {
    bmmf: { label: 'Blood Media Multi File', ext: 'bmmf', group: 'video', muxer: 'matroska', exts: ['bmmf'] },
    mp4: { label: 'MP4 video', ext: 'mp4', group: 'video', muxer: 'mp4', exts: MP4_FAMILY },
    mkv: { label: 'Matroska video', ext: 'mkv', group: 'video', muxer: 'matroska', exts: ['mkv', 'mka', 'mks', 'mk3d'] },
    webm: { label: 'WebM video', ext: 'webm', group: 'video', muxer: 'webm', exts: ['webm', 'weba'] },
    avi: { label: 'AVI video', ext: 'avi', group: 'video', muxer: 'avi', exts: ['avi', 'divx'] },
    ts: { label: 'MPEG transport stream', ext: 'ts', group: 'video', muxer: 'mpegts', exts: ['ts', 'mts', 'm2ts', 'm2t', 'tp', 'trp'] },
    ps: { label: 'MPEG program stream', ext: 'mpg', group: 'video', muxer: 'vob', exts: ['mpg', 'mpeg', 'vob', 'mpe', 'm2p', 'm1v', 'm2v'] },
    flv: { label: 'Flash video', ext: 'flv', group: 'video', muxer: 'flv', exts: ['flv'] },
    asf: { label: 'Windows Media file', ext: 'wmv', group: 'video', muxer: 'asf', exts: ['wmv', 'wma', 'asf'] },
    ogg: { label: 'Ogg file', ext: 'ogg', group: 'audio', muxer: 'ogg', exts: ['ogg', 'oga', 'ogv', 'opus', 'spx', 'ogx'] },
    flac: { label: 'FLAC sound', ext: 'flac', group: 'audio', muxer: 'flac', exts: ['flac', 'fla'] },
    mp3: { label: 'MP3 sound', ext: 'mp3', group: 'audio', muxer: 'mp3', exts: ['mp3', 'mp2', 'mpga'] },
    aac: { label: 'AAC sound', ext: 'aac', group: 'audio', muxer: 'adts', exts: ['aac', 'adts'] },
    ac3: { label: 'Dolby Digital sound', ext: 'ac3', group: 'audio', muxer: 'ac3', exts: ['ac3', 'eac3', 'ec3'] },
    dts: { label: 'DTS sound', ext: 'dts', group: 'audio', muxer: 'dts', exts: ['dts', 'dtshd'] },
    wav: { label: 'WAV sound', ext: 'wav', group: 'audio', muxer: 'wav', exts: ['wav', 'wave', 'bwf', 'rf64'] },
    aiff: { label: 'AIFF sound', ext: 'aiff', group: 'audio', muxer: 'aiff', exts: ['aiff', 'aif', 'aifc'] },
    caf: { label: 'Core Audio file', ext: 'caf', group: 'audio', muxer: 'caf', exts: ['caf'] },
    amr: { label: 'AMR sound', ext: 'amr', group: 'audio', muxer: 'amr', exts: ['amr', '3ga'] },
    wv: { label: 'WavPack sound', ext: 'wv', group: 'audio', muxer: 'wv', exts: ['wv'] },
    mxf: { label: 'MXF video', ext: 'mxf', group: 'video', muxer: 'mxf', exts: ['mxf'] },
    jpeg: { label: 'JPEG picture', ext: 'jpg', group: 'picture', exts: ['jpg', 'jpeg', 'jpe', 'jfif'] },
    png: { label: 'PNG picture', ext: 'png', group: 'picture', exts: ['png', 'apng'] },
    gif: { label: 'GIF picture', ext: 'gif', group: 'picture', exts: ['gif'] },
    webp: { label: 'WebP picture', ext: 'webp', group: 'picture', exts: ['webp'] },
    bmp: { label: 'BMP picture', ext: 'bmp', group: 'picture', exts: ['bmp', 'dib'] },
    svg: { label: 'SVG drawing', ext: 'svg', group: 'picture', exts: ['svg', 'svgz'] }
  };
  /** The kind of a file from its first bytes (where it starts, when junk comes first). */
  function kindOf(b, name) {
    var ext = extOf(name), id = str(b, 0, 4);
    if (b[0] === 0x89 && str(b, 1, 4) === 'BMMF') return 'bmmf';
    var pic = root.RepairPictures && root.RepairPictures.sniff(b);
    // a picture after junk only when the name says picture (or there is none): files of other
    // kinds hold pictures, and must not be "repaired" into them
    if (pic && (pic.at === 0 || !ext || PICTURE_EXTS.indexOf(ext) >= 0)) return pic.kind;
    var snd = root.RepairSound && root.RepairSound.kind(b);
    if (snd && snd !== 'mp3') return snd;
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return /webm/.test(str(b, 0, 64)) ? 'webm' : 'mkv';
    if (id === 'RIFF' && str(b, 8, 4) === 'AVI ') return 'avi';
    if (id === 'OggS') return 'ogg';
    if (id === 'fLaC') return 'flac';
    if (str(b, 0, 3) === 'FLV') return 'flv';
    if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) return 'asf';
    if (b[0] === 0x06 && b[1] === 0x0e && b[2] === 0x2b && b[3] === 0x34) return 'mxf';
    if (id === 'caff') return 'caf';
    if (str(b, 0, 5) === '#!AMR') return 'amr';
    if (id === 'wvpk') return 'wv';
    if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xba) return 'ps';
    for (var t = 0; t < 188 && t + 376 < b.length; t++) if (b[t] === 0x47 && b[t + 188] === 0x47 && b[t + 376] === 0x47) return 'ts';
    if (str(b, 4, 4) === 'ftyp') return 'mp4';
    var h = u32(b, 0), ty = str(b, 4, 4);
    if (/^(moov|mdat|free|skip|wide|moof|pnot)$/.test(ty) && h >= 8) return 'mp4';
    if (b[0] === 0x0b && b[1] === 0x77) return 'ac3';
    if (b[0] === 0x7f && b[1] === 0xfe && b[2] === 0x80 && b[3] === 0x01) return 'dts';
    if (snd === 'mp3' || str(b, 0, 3) === 'ID3') return 'mp3';
    if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac';
    if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(str(b, 0, 1024)) || /<svg[\s>]/i.test(str(b, 0, 4096))) return 'svg';
    // junk in front of an MP4: look further for its first box (only when the name says MP4)
    if (!ext || MP4_FAMILY.indexOf(ext) >= 0) for (var i = 4; i + 4 < Math.min(b.length, 65536); i++) if (b[i] === 0x66 && str(b, i, 4) === 'ftyp') return 'mp4';
    return null;
  }
  var PICTURE_EXTS = [];
  for (var pk in KINDS) if (KINDS[pk].group === 'picture') PICTURE_EXTS = PICTURE_EXTS.concat(KINDS[pk].exts);
  if (root.RepairKinds) root.RepairKinds.addMediaKinds(KINDS);
  R.kindOf = kindOf;
  R.KINDS = KINDS;

  /** What a file is, for the page: { kind, label, group, media } or null. */
  R.identify = function (head, name) {
    var k = root.RepairKinds && root.RepairKinds.identify(head, name);
    if (k) return { kind: k.id, label: k.label, group: k.group, media: false, danger: !!k.danger };
    var m = kindOf(head, name);
    return m ? { kind: m, label: KINDS[m].label, group: KINDS[m].group, media: true } : null;
  };

  // ------------------------------------------------------------------ files that are not media
  var UNKNOWN = 'What kind of file this is could not be recognised from its contents, so it was not changed';
  function repairers() {
    var A = root.RepairArchives;
    return { zip: root.RepairZip, pdf: root.RepairPDF, gzip: A && A.gzip, tar: A && A.tar, text: root.RepairText };
  }
  function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  /** A list of numbers (BloodFlow 1.2.1 on Android) only when its first numbers are a known kind of file. */
  function numberList(head) {
    if (!/^\s*\[\s*\d{1,3}\s*,/.test(str(head, 0, 16))) return false;
    var m = /^\s*\[([\d\s,]*)/.exec(str(head, 0, 512)), out = [];
    (m ? m[1] : '').split(',').forEach(function (x) { x = x.trim(); if (/^\d{1,3}$/.test(x) && +x < 256 && out.length < 64) out.push(+x); });
    if (out.length < 8) return false;
    var b = new Uint8Array(out), k = root.RepairKinds && root.RepairKinds.identify(b, '');
    return !!(k && k.group !== 'text') || !!kindOf(b, '');
  }
  /** Programs under another name, and pages or text saved instead of a download: what to say, or null. */
  function warningOf(k, head, ext0) {
    var K = root.RepairKinds, was = K.namedExt(ext0);
    if (k.danger && k.wrongName) return 'This is ' + K.named(k) + (k.ext ? ' (.' + k.ext + ')' : '') + ', not ' + was + '. Programs named as documents are a common trick of harmful software: do not open it. It was not renamed or changed.';
    if (k.group !== 'text' || !k.wrongName) return null;
    var t = new TextDecoder().decode(head.subarray(0, 8192));
    if (k.id === 'html') {
      var title = /<title[^>]*>([^<]*)</i.exec(t), name = title ? title[1].replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      return 'This is a web page (HTML), not ' + was + ', so there is nothing to repair: the download saved a page from the website (often an error or sign-in page) instead of the file. Download it again.' + (name ? ' The page is titled "' + name + '".' : '');
    }
    var line = (t.split(/\r?\n/).filter(function (l) { return l.trim(); })[0] || '').trim().slice(0, 80);
    return 'This is text, not ' + was + ', so there is nothing to repair. It starts with "' + line + '". If it came from a download, the website sent this message instead of the file: download it again.';
  }

  /** The best extension for an MP4-family file: its own when it is one, else from the brand. */
  function mp4Ext(b, ext) {
    if (MP4_FAMILY.indexOf(ext) >= 0 && !/^(heic|avif)$/.test(ext)) return ext;
    var at = -1;
    for (var i = 0; i + 8 < Math.min(b.length, 65536); i++) if (b[i + 4] === 0x66 && str(b, i + 4, 4) === 'ftyp') { at = i; break; }
    var brand = at >= 0 ? str(b, at + 8, 4) : '';
    if (brand === 'qt  ') return 'mov';
    if (/^M4[AB] $/.test(brand)) return 'm4a';
    if (/^3gp/.test(brand)) return '3gp';
    if (/^3g2/.test(brand)) return '3g2';
    if (brand === 'M4V ') return 'm4v';
    return 'mp4';
  }

  // ------------------------------------------------------------------ FFmpeg steps
  var DEC_VIDEO = /^(h264|hevc|h265|mpeg4|msmpeg4\w*|mpeg1video|mpeg2video|mpegvideo|mjpeg|vp8|vp9|libvpx|libvpx-vp9|av1|libdav1d|libaom-av1|wmv[123]|vc1|theora|prores|dnxhd|dvvideo|flv|h263|h261|ffv1|huffyuv|ffvhuff|utvideo|png|qtrle|rawvideo|cinepak|svq[13]|indeo\d|vp[3-7]|rv\d0|gif|bmp|tiff|webp|apng|magicyuv|cfhd|hap)$/;
  /** Encoders that keep the codec of a damaged stream (or the closest one this FFmpeg has). */
  function videoEncoder(codec) {
    switch (codec) {
      case 'h264': case 'hevc': return { args: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16'], name: codec === 'hevc' ? 'H.264 (H.265 cannot be written here)' : 'H.264' };
      case 'vp9': return { args: ['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '5', '-row-mt', '0', '-crf', '20', '-b:v', '0'], name: 'VP9' };
      case 'vp8': return { args: ['-c:v', 'libvpx', '-deadline', 'good', '-cpu-used', '5', '-crf', '6', '-b:v', '20M', '-qmin', '0', '-qmax', '40'], name: 'VP8' };
      case 'av1': return { args: ['-c:v', 'libaom-av1', '-crf', '22', '-b:v', '0', '-cpu-used', '8', '-row-mt', '0'], name: 'AV1' };
      case 'mpeg4': return { args: ['-c:v', 'mpeg4', '-q:v', '2'], name: 'MPEG-4' };
      case 'mpeg2video': return { args: ['-c:v', 'mpeg2video', '-q:v', '2'], name: 'MPEG-2' };
      case 'mpeg1video': return { args: ['-c:v', 'mpeg1video', '-q:v', '2'], name: 'MPEG-1' };
      case 'mjpeg': return { args: ['-c:v', 'mjpeg', '-q:v', '2'], name: 'Motion JPEG' };
      case 'wmv1': case 'wmv2': case 'wmv3': case 'vc1': return { args: ['-c:v', 'wmv2', '-q:v', '2'], name: 'Windows Media Video 8' };
      case 'theora': return { args: ['-c:v', 'libtheora', '-q:v', '9'], name: 'Theora' };
      case 'prores': return { args: ['-c:v', 'prores_ks', '-profile:v', '3'], name: 'ProRes HQ' };
      case 'flv1': return { args: ['-c:v', 'flv', '-q:v', '2'], name: 'Sorenson H.263' };
      case 'ffv1': return { args: ['-c:v', 'ffv1', '-level', '3'], name: 'FFV1 (lossless)' };
      case 'huffyuv': case 'ffvhuff': return { args: ['-c:v', 'ffvhuff'], name: 'HuffYUV (lossless)' };
      case 'utvideo': return { args: ['-c:v', 'utvideo'], name: 'Ut Video (lossless)' };
      case 'png': return { args: ['-c:v', 'png'], name: 'PNG (lossless)' };
      case 'qtrle': return { args: ['-c:v', 'qtrle'], name: 'QuickTime Animation (lossless)' };
      case 'msmpeg4v3': return { args: ['-c:v', 'msmpeg4', '-q:v', '2'], name: 'MS MPEG-4' };
    }
    return { args: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16'], name: 'H.264' };
  }
  function audioEncoder(codec, info) {
    var rate = (info && info.audio && info.audio.rate) || 0;
    switch (codec) {
      case 'aac': return { args: ['-c:a', 'aac', '-b:a', '256k'], name: 'AAC' };
      case 'mp3': case 'mp3float': return { args: ['-c:a', 'libmp3lame', '-q:a', '0'], name: 'MP3' };
      case 'opus': return { args: ['-c:a', 'libopus', '-b:a', '192k'].concat(rate && [8000, 12000, 16000, 24000, 48000].indexOf(rate) < 0 ? ['-ar', '48000'] : []), name: 'Opus' };
      case 'vorbis': return { args: ['-c:a', 'libvorbis', '-q:a', '7'], name: 'Vorbis' };
      case 'flac': return { args: ['-c:a', 'flac', '-compression_level', '8'], name: 'FLAC (lossless)' };
      case 'alac': return { args: ['-c:a', 'alac'], name: 'ALAC (lossless)' };
      case 'ac3': return { args: ['-c:a', 'ac3', '-b:a', '448k'], name: 'Dolby Digital' };
      case 'eac3': return { args: ['-c:a', 'eac3', '-b:a', '640k'], name: 'Dolby Digital Plus' };
      case 'wmav1': case 'wmav2': case 'wmapro': return { args: ['-c:a', 'wmav2', '-b:a', '192k'], name: 'Windows Media Audio' };
      case 'mp2': return { args: ['-c:a', 'mp2', '-b:a', '256k'], name: 'MPEG audio layer 2' };
      case 'wavpack': return { args: ['-c:a', 'wavpack'], name: 'WavPack (lossless)' };
    }
    if (/^pcm_/.test(codec)) return { args: ['-c:a', codec], name: 'PCM (lossless)' };
    return { args: ['-c:a', 'aac', '-b:a', '256k'], name: 'AAC' };
  }
  /** Which streams a kind can hold when FFmpeg rebuilds it. */
  function maps(kind) {
    if (/^(avi|flv|asf|ps|mxf)$/.test(kind)) return ['-map', '0:v?', '-map', '0:a?'];
    if (kind === 'ts') return ['-map', '0:v?', '-map', '0:a?', '-map', '0:s?'];
    if (/^(mp3|flac)$/.test(kind)) return ['-map', '0:a:0', '-map', '0:v?'];
    if (/^(aac|ac3|dts|amr|wv|wav|aiff|caf)$/.test(kind)) return ['-map', '0:a:0'];
    return ['-map', '0', '-dn'];
  }
  function muxOpts(kind, ext) {
    if (kind === 'mp3') return ['-id3v2_version', '3', '-write_xing', '1'];
    if (kind === 'mp4') return ['-movflags', '+faststart'];
    if (kind === 'ogg' && ext === 'opus') return [];
    return [];
  }
  function muxerOf(kind, ext) {
    if (kind === 'mp4') return ext === 'mov' || ext === 'qt' ? 'mov' : ext === 'm4a' || ext === 'm4b' ? 'ipod' : ext === '3gp' ? '3gp' : ext === '3g2' ? '3g2' : 'mp4';
    if (kind === 'ogg' && ext === 'opus') return 'opus';
    if (kind === 'ac3' && /^(eac3|ec3)$/.test(ext)) return 'eac3';
    if (kind === 'ps' && /^(mpg|mpeg|mpe|m1v)$/.test(ext)) return 'vob';
    return KINDS[kind].muxer;
  }

  R.run = function (file, opts) {
    opts = opts || {};
    var E = opts.engine || root.Engine, stage = opts.onStage || function () {}, progress = opts.onProgress || function () {};
    var fixed = [], lost = [], notes = [], name = file.name, ext0 = extOf(name), base = baseOf(name);
    var cur = null, curInput = file.input, info = null, kind = null, ext = ext0;
    // a transport stream named .mp4/.m4v/.mov is rebuilt as that (MP4 plays on far more players)
    var asMP4 = false;

    function done(status, extra) {
      var r = { status: status, fixed: fixed, lost: lost, notes: notes, ext: ext };
      for (var k in extra) r[k] = extra[k];
      if (status === 'repaired') r.name = base + ' (repaired)' + (ext ? '.' + ext : '');
      return r;
    }
    function fail(msg) { return done('failed', { error: msg }); }
    function ffName(e) { return 'input.' + (e || ext || 'bin'); }
    function run(args, files, o) { return E.run(args, files, o || {}); }
    function probeIt(input, e) {
      var f = {}; f[ffName(e)] = input;
      return run(['-hide_banner', '-i', ffName(e)], f).then(function (r) { var i = E.parseInfo(r.log); i.log = r.log; return i; });
    }
    /** Errors FFmpeg reports while reading every packet (container) or decoding every frame. */
    function errorsOf(input, e, decode, dur) {
      var f = {}; f[ffName(e)] = input;
      var args = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-v', 'error', '-i', ffName(e), '-map', '0:v?', '-map', '0:a?'];
      args = args.concat(decode ? [] : ['-c', 'copy'], ['-f', 'null', '-']);
      var until = 0;
      return run(args, f, { duration: dur, onProgress: function (frac, p) { if (p) until = Math.max(until, (+p.out_time_us || +p.out_time_ms || 0) / 1e6); if (decode) progress(frac); } }).then(function (r) {
        var lines = String(r.log || '').split('\n').filter(function (l) { return l.trim() && !/^\s*(Last message repeated|frame=|size=)/.test(l); });
        return { lines: lines, code: r.code, until: until };
      });
    }
    function asBlob(bytes) { return new Blob([bytes]); }
    function useBlob(blob) { cur = blob; curInput = { blob: blob }; }
    /** Rebuilds the file around its pictures and sound with FFmpeg (nothing re-encoded). */
    function remux(why) {
      stage('Rebuilding the file');
      var to = asMP4 ? 'mp4' : kind, f = {}, out = 'out.' + ext, m = muxerOf(to, ext);
      f[ffName()] = curInput;
      var args = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-err_detect', 'ignore_err', '-fflags', '+genpts+discardcorrupt', '-i', ffName()]
        .concat(asMP4 ? ['-map', '0:v?', '-map', '0:a?'] : maps(kind), ['-c', 'copy', '-ignore_unknown', '-max_muxing_queue_size', '4096'], muxOpts(to, ext), ['-f', m, '-y', out]);
      return run(args, f, { read: [out], duration: info && info.duration, onProgress: progress }).then(function (r) {
        var bytes = r.files[out];
        if (r.code !== 0 || !bytes || !bytes.length) {
          if (kind === 'webm') { kind = 'mkv'; ext = 'mkv'; notes.push('saved as Matroska (.mkv): WebM cannot hold its codecs'); return remux(why); }
          if (asMP4) {
            asMP4 = false; ext = 'ts';
            fixed.push('it is an MPEG transport stream but was named .' + ext0);
            notes.push('kept as a transport stream (.ts): an MP4 cannot hold its streams');
            return remux('the file was rebuilt around its pictures and sound (nothing re-encoded)');
          }
          throw new Error((E.lastError && E.lastError(r.log)) || 'FFmpeg could not rebuild the file');
        }
        useBlob(asBlob(bytes));
        if (asMP4) { asMP4 = false; kind = 'mp4'; why = 'it was an MPEG transport stream (the way streaming sites send videos) named .' + ext0 + '; it was rebuilt as a real ' + (ext === 'mov' ? 'MOV' : 'MP4') + ' (nothing re-encoded)'; }
        fixed.push(why);
      });
    }
    /** Which of the file's streams FFmpeg complained about while decoding. */
    function damaged(lines) {
      var v = false, a = false, vc = info && info.video ? info.video.codec : '', ac = info && info.audio ? info.audio.codec : '';
      lines.forEach(function (l) {
        var m = /^\[([\w-]+) @/.exec(l.trim());
        var who = m ? m[1] : '';
        if (who && (who === vc || DEC_VIDEO.test(who))) v = true;
        else if (who && (who === ac || /^(aac|mp3\w*|mp2\w*|flac|vorbis|opus|libopus|ac3\w*|eac3|dca|truehd|mlp|alac|wma\w*|pcm_\w+|wavpack|amr\w*|adpcm\w*|libvorbis|ape|tta)$/.test(who))) a = true;
        else if (!who) { if (info && info.video && !info.audio) v = true; else if (info && info.audio && !info.video) a = true; else { v = true; a = true; } }
      });
      return { video: v && !!(info && info.video && !info.video.cover), audio: a && !!(info && info.audio) };
    }
    function reencode(bad) {
      var f = {}, out = 'out.' + ext, m = muxerOf(kind, ext), names = [];
      f[ffName()] = curInput;
      var args = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-err_detect', 'ignore_err', '-i', ffName()].concat(maps(kind));
      if (info.video && !info.video.cover) {
        if (bad.video) { var ve = videoEncoder(info.video.codec); args = args.concat(ve.args); names.push('the video (' + ve.name + ')'); } else args.push('-c:v', 'copy');
      } else args.push('-c:v', 'copy');
      if (info.audio) {
        // gaps where damaged frames were become silence, so the sound stays in time
        if (bad.audio) { var ae = audioEncoder(info.audio.codec, info); args = args.concat(ae.args, ['-af', 'aresample=async=1:min_hard_comp=0.01:first_pts=0']); names.push('the sound (' + ae.name + ')'); } else args.push('-c:a', 'copy');
      }
      args.push('-c:s', 'copy');
      args = args.concat(muxOpts(kind, ext), ['-f', m, '-y', out]);
      stage('Re-encoding the damaged ' + (bad.video && bad.audio ? 'video and sound' : bad.video ? 'video' : 'sound'));
      return run(args, f, { read: [out], duration: info.duration, onProgress: progress }).then(function (r) {
        var bytes = r.files[out];
        if (r.code !== 0 || !bytes || !bytes.length) throw new Error((E.lastError && E.lastError(r.log)) || 'FFmpeg could not re-encode the damaged parts');
        useBlob(asBlob(bytes));
        fixed.push(names.join(' and ') + ' had damaged frames and ' + (names.length > 1 ? 'were' : 'was') + ' re-encoded with the gaps patched');
      });
    }

    var head;
    return file.read(0, Math.min(file.size, 1 << 20)).then(function (h) {
      head = h;
      if (!file.size) return fail('The file is empty: there is nothing to repair');
      // only zeros: the contents were lost (a failed copy or disk)
      var nz = false;
      for (var i = 0; i < head.length; i++) if (head[i]) { nz = true; break; }
      if (!nz) return allZeros(file).then(function (z) { return z ? fail('The file holds nothing but zeros: its contents were lost (a failed copy or disk), so nothing can be recovered') : step(); });
      return step();
    }).catch(function (e) { return fail(String(e && e.message || e)); });

    function allZeros(f) {
      var at = 0, STEP = 8 << 20;
      function more() {
        if (at >= f.size) return Promise.resolve(true);
        return f.read(at, Math.min(f.size, at + STEP)).then(function (b) {
          for (var i = 0; i < b.length; i++) if (b[i]) return false;
          at += STEP;
          return more();
        });
      }
      return more();
    }
    function readAll() { return file.read(0, file.size); }

    function step() {
      // a file BloodFlow 1.2.1 on Android saved as a list of numbers
      if (numberList(head) && root.BFDoc && root.BFDoc.unlist) {
        return readAll().then(function (all) {
          var un = root.BFDoc.unlist(all);
          if (!un) return structure();
          var sub = bytesFile(un, name);
          return R.run(sub, opts).then(function (r) {
            r.fixed.unshift('the file had been saved as a text list of numbers (BloodFlow 1.2.1 on Android) and was turned back into its bytes');
            if (r.status === 'fine') { r.status = 'repaired'; r.blob = new Blob([un]); r.name = baseOf(name) + ' (repaired).' + (r.ext || ext0); }
            return r;
          });
        });
      }
      return structure();
    }

    function structure() {
      var hid = root.RepairHidden && root.RepairHidden.find(head);
      if (hid) return unhide(hid);
      var other = root.RepairKinds && root.RepairKinds.identify(head, name);
      if (other) return files(other);
      kind = kindOf(head, name);
      if (!kind) {
        if (!E) return fail(UNKNOWN);
        return probeIt(file.input, ext0).then(function (i) {
          info = i;
          if (!i.video && !i.audio) return fail(UNKNOWN);
          kind = 'mkv'; ext = ext0 || 'mkv';
          return media(true);
        }, function () { return fail(UNKNOWN); });
      }
      var K = KINDS[kind];
      if (kind === 'ts' && /^(mp4|m4v|mov)$/.test(ext0)) { asMP4 = true; ext = ext0; return media(true); }
      ext = kind === 'mp4' ? mp4Ext(head, ext0) : K.exts.indexOf(ext0) >= 0 ? ext0 : K.ext;
      if (K.exts.indexOf(ext0) < 0 && !(kind === 'mp4' && MP4_FAMILY.indexOf(ext0) >= 0)) fixed.push('it is ' + (/^[aeiou]/i.test(K.label) ? 'an ' : 'a ') + K.label + ' but was named .' + (ext0 || '(no extension)'));
      if (kind === 'bmmf') return bmmf();
      if (K.group === 'picture') return picture();
      if (kind === 'mp4') return mp4();
      if (kind === 'wav' || kind === 'aiff' || kind === 'mp3') return sound();
      return media(false);
    }

    /** A video behind tiny pictures: the pictures are taken out, then the video is repaired as any other. */
    function unhide(hid) {
      stage('Taking the video out from behind the pictures');
      return root.RepairHidden.clean({ size: file.size, read: file.read, slice: file.slice }, hid, { onProgress: progress }).then(function (c) {
        progress(-1);
        var sub = blobFile(c.blob, name);
        return R.run(sub, opts).then(function (r) {
          // the picture in front is not "junk" to the MP4 repair any more: it is said once, here
          r.fixed = r.fixed.filter(function (t) { return !/bytes of junk before the start of the file were removed/.test(t); });
          r.fixed.unshift(hiddenText(hid, c));
          if (r.status === 'fine') { r.status = 'repaired'; r.blob = c.blob; r.name = baseOf(name) + ' (repaired).' + (r.ext || ext0); }
          return r;
        });
      });
    }

    /**
     * Every other kind of file: its own repair (ZIP and what is built on it, PDF, .gz, .tar,
     * text), or only checked. Programs under another name and pages saved instead of a download
     * are explained, not renamed.
     */
    function files(k) {
      var K = root.RepairKinds, named = K.named(k), warn = warningOf(k, head, ext0);
      if (warn) return Promise.resolve(fail(warn));
      ext = k.ext;
      var wrongText = 'it is ' + named + (ext0 ? ' but was named .' + ext0 : ' but had no extension');
      var rep = repairers()[k.repair], sub = { name: name, size: file.size, read: file.read, slice: file.slice };
      function same(check) {
        // nothing to repair, only the name: the same bytes under the right one
        return (file.slice ? Promise.resolve(file.slice(0, file.size)) : readAll().then(function (a) { return new Blob([a]); })).then(function (b) {
          useBlob(b);
          progress(-1);
          return done('repaired', { blob: cur, check: check || '' });
        });
      }
      if (rep) {
        stage('Checking every part');
        return rep.repair(sub, k, { onStage: stage, onProgress: progress }).then(function (r) {
          r.fixed.forEach(function (t) { fixed.push(t); });
          r.lost.forEach(function (t) { lost.push(t); });
          r.notes.forEach(function (t) { notes.push(t); });
          if (r.ext) ext = r.ext;
          if (/^tar\./.test(ext)) base = base.replace(/\.tar$/i, '');
          if (k.wrongName) fixed.unshift(wrongText);
          if (r.status === 'failed') return fail(r.error);
          if (r.status === 'repaired') { useBlob(new Blob(r.parts)); progress(-1); return done('repaired', { blob: cur, check: r.check || '' }); }
          if (k.wrongName) return same(r.check);
          progress(-1);
          return done('fine', { check: r.check || '' });
        });
      }
      stage('Checking its structure');
      return K.check(sub, k).then(function (problems) {
        if (k.wrongName) {
          fixed.unshift(wrongText);
          problems.forEach(function (t) { notes.push(t); });
          notes.push('this kind of file can be checked here but not repaired');
          return same('');
        }
        progress(-1);
        if (problems.length) return fail('It looks damaged: ' + problems.join('; ') + '. ' + cap(named) + ' can be checked here but not repaired; it was not changed.');
        return done('fine', { check: 'no damage found in its structure (this kind of file can be checked here, not repaired)' });
      });
    }

    /**
     * A Blood Media Multi File: every part has a checksum. One that was never finished (a
     * recording that stopped) or has damaged parts is written again from what is readable.
     */
    function bmmf() {
      if (!root.BMMF) return Promise.resolve(fail('The .bmmf reader is missing'));
      stage('Checking every part of the .bmmf');
      return file.read(0, file.size).then(function (all) {
        var rd = { size: all.length, read: function (a, b) { return Promise.resolve(all.subarray(a, Math.min(b, all.length))); }, readSync: function (a, b) { return all.subarray(a, Math.min(b, all.length)); } };
        return root.BMMF.verify(rd).then(function (v) {
          return root.BMMF.read(rd).then(function (f) {
            if (!v.damaged.length && f.complete) return done('fine', { check: 'every part checks out (' + f.clusters.length + ' clusters of pictures and sound)' });
            stage('Writing the .bmmf again from what is readable');
            return root.BMMF.rebuild(rd, { writer: 'BloodReEncoder' }).then(function (r) {
              if (r.finished) fixed.push('it was never finished (a recording that stopped): it has its index and its end now');
              if (r.dropped) lost.push(r.dropped + ' damaged part' + (r.dropped > 1 ? 's' : '') + ' of pictures and sound (left out)');
              v.damaged.forEach(function (d) { if (d.type && d.type !== 'CLST') lost.push(d.what + ' was damaged'); });
              ext = 'bmmf';
              return done('repaired', { blob: new Blob([r.bytes]), check: 'every part checks out' });
            });
          });
        });
      }).catch(function (e) { return fail('This .bmmf cannot be read: ' + (e.message || e)); });
    }

    function picture() {
      stage('Repairing the picture');
      return readAll().then(function (all) {
        if (kind === 'svg') return svg(all);
        var r = root.RepairPictures.repair(all, { name: name });
        r.fixed.forEach(function (t) { fixed.push(t); });
        r.lost.forEach(function (t) { lost.push(t); });
        if (r.status === 'repaired') { useBlob(new Blob([r.bytes])); ext = r.ext === 'jpg' && /^(jpeg|jpe|jfif)$/.test(ext) ? ext : r.ext; }
        if (r.status === 'failed') return general(all, r.error);
        return checkPicture();
      });
    }
    /** Pictures only the web view or FFmpeg can read: what can be read, saved again in the same format. */
    function general(all, why) {
      if (!opts.readPicture || !opts.writePicture) return fail(why);
      return opts.readPicture({ name: name, bytes: all }).then(function (px) {
        var id = { jpg: 'jpeg', jpeg: 'jpeg' }[ext] || ext;
        return opts.writePicture(px, id).then(function (bytes) {
          useBlob(new Blob([bytes]));
          fixed.push('what could be read of the picture was saved again as ' + ext.toUpperCase());
          return checkPicture();
        });
      }, function () { return fail(why); });
    }
    function svg(all) {
      var text = new TextDecoder().decode(all), P = root.DOMParser;
      if (!P) return fail('SVG drawings can only be repaired in the app');
      var start = text.search(/<(\?xml|svg)/i);
      if (start > 0) { fixed.push(start + ' characters of junk before the drawing were removed'); text = text.slice(start); }
      var doc = new P().parseFromString(text, 'image/svg+xml');
      var bad = doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement || doc.documentElement.namespaceURI !== 'http://www.w3.org/2000/svg';
      if (!bad && !fixed.length) return finish();
      if (bad) {
        var html = new P().parseFromString(text, 'text/html'), el = html.querySelector('svg');
        if (!el) return fail('No drawing (<svg>) was found in this file');
        if (!el.getAttribute('xmlns')) el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        if (/xlink:/.test(text) && !el.getAttribute('xmlns:xlink')) el.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new root.XMLSerializer().serializeToString(el);
        fixed.push('the drawing\'s markup was broken (unclosed or missing parts) and was put right');
      }
      useBlob(new Blob([new TextEncoder().encode(text)], { type: 'image/svg+xml' }));
      return finish();
    }
    function checkPicture() {
      if (!cur) return finish();
      stage('Checking');
      if (kind === 'svg' || kind === 'bmp' && !E) return finish();
      return errorsOf(curInput, ext, true).then(function (r) {
        return finish(r.lines.length ? 'still read with errors: ' + r.lines[0].replace(/^\[[^\]]+\]\s*/, '') : 'opens without errors');
      }, function () { return finish(); });
    }

    function mp4() {
      stage('Checking the file\'s structure');
      var reader = { size: file.size, read: file.read, slice: file.slice };
      return root.RepairMP4.repair(reader, { name: base + '.' + ext }).then(function (r) {
        r.fixed.forEach(function (t) { fixed.push(t); });
        r.lost.forEach(function (t) { lost.push(t); });
        r.notes.forEach(function (t) { notes.push(t); });
        if (r.status === 'failed') return fail(r.error);
        if (r.status === 'repaired') useBlob(new Blob(r.parts));
        return media(r.status === 'fragmented');
      });
    }
    function sound() {
      return readAll().then(function (all) {
        var r = root.RepairSound.repair(all, { name: name });
        r.fixed.forEach(function (t) { fixed.push(t); });
        r.lost.forEach(function (t) { lost.push(t); });
        if (r.status === 'repaired') useBlob(new Blob([r.bytes]));
        return media(false);
      });
    }

    /** FFmpeg's view: rebuild the container when it has problems, decode everything, re-encode damage. */
    function media(rebuild) {
      if (!E) return finish();
      stage('Reading the file');
      return probeIt(curInput, ext).then(function (i) { info = i; }, function () { info = null; }).then(function () {
        if (!info || (!info.video && !info.audio)) {
          if (kind === 'mp4' && !rebuild) return fail('FFmpeg cannot read this file even after its structure was repaired');
          return remux('the file was rebuilt around its pictures and sound (nothing re-encoded)').then(function () { return probeIt(curInput, ext).then(function (i2) { info = i2; }); });
        }
      }).then(function () {
        if (!info || (!info.video && !info.audio)) return fail('No pictures or sound could be found in this file');
        if (rebuild) return remux(kind === 'mp4' ? 'the fragmented file was rebuilt as one piece (nothing re-encoded)' : 'the file was rebuilt around its pictures and sound (nothing re-encoded)');
        return errorsOf(curInput, ext, false).then(function (q) {
          var why = null;
          if (q.lines.length || q.code) why = 'the file\'s structure had errors (' + q.lines[0].replace(/^\[[^\]]+\]\s*/, '').slice(0, 80) + '); it was rebuilt around its pictures and sound (nothing re-encoded)';
          else if (!(info.duration > 0) && !info.still) why = 'the file did not say how long it is, so players could not show its length or jump in it; it was rebuilt with both (nothing re-encoded)';
          else if (kind === 'avi' && !aviIndexed(head)) why = null;
          if (why) return remux(why);
          if (kind === 'avi') return aviIndex().then(function (has) { if (!has) return remux('the AVI had no index, so players could not jump in it; it was rebuilt with one (nothing re-encoded)'); });
        });
      }).then(function () {
        if (!opts.deep) return null;
        stage('Checking every frame of the pictures and sound');
        return probeIt(curInput, ext).then(function (i) { info = i; }).then(function () {
          return errorsOf(curInput, ext, true, info.duration);
        }).then(function (d) {
          // sound frames that fail their checksum are skipped without a word: the sound gets shorter
          var skipped = info.audio && !info.video && info.duration > 0.5 && d.until > 0 && d.until < info.duration * 0.98 - 0.05;
          if (skipped) d.lines.push('[' + info.audio.codec + ' @ skipped] ' + (info.duration - d.until).toFixed(2) + ' s of damaged sound frames are skipped by players');
          if (!d.lines.length) return null;
          var bad = damaged(d.lines);
          if (!bad.video && !bad.audio) return null;
          if (!opts.reencode) { notes.push(d.lines.length + ' errors inside the pictures or sound: players patch them as they play (re-encoding is switched off)'); return null; }
          return reencode(bad);
        });
      }).then(function () { return verify(); });
    }
    function aviIndexed() { return true; }
    /** Does the AVI have an index (idx1, or the OpenDML indx)? */
    function aviIndex() {
      var p = 12;
      function next() {
        if (p + 8 > file.size) return Promise.resolve(false);
        return file.read(p, Math.min(file.size, p + 12)).then(function (h) {
          var id = str(h, 0, 4), n = (h[4] | (h[5] << 8) | (h[6] << 16)) + h[7] * 16777216;
          if (id === 'idx1') return true;
          if (id === 'LIST' && str(h, 8, 4) === 'hdrl') return file.read(p, Math.min(file.size, p + 8 + n)).then(function (b) { return /indx/.test(str(b, 0, b.length)) || (p += 8 + n + (n & 1), next()); });
          if (!/^[\x20-\x7e]{4}$/.test(id)) return false;
          p += 8 + n + (n & 1);
          return next();
        });
      }
      return next();
    }
    function verify() {
      stage('Checking the result');
      if (!cur) {
        // nothing changed: when every frame was decoded without a complaint, the file is fine
        return finish(opts.deep ? 'plays to the end without errors' : 'reads without errors');
      }
      return errorsOf(curInput, ext, !!opts.deep, info && info.duration).then(function (r) {
        return finish(r.lines.length ? r.lines.length + ' errors remain: ' + r.lines[0].replace(/^\[[^\]]+\]\s*/, '').slice(0, 100) : opts.deep ? 'plays to the end without errors' : 'reads without errors');
      });
    }
    function finish(check) {
      progress(-1);
      var wrongName = KINDS[kind] && KINDS[kind].exts.indexOf(ext0) < 0 && !(kind === 'mp4' && MP4_FAMILY.indexOf(ext0) >= 0);
      if (!cur && !fixed.length && !lost.length) return done('fine', { check: check || '' });
      if (!cur && wrongName) useBlob(file.slice ? file.slice(0, file.size) : null);
      if (!cur) return readAll().then(function (all) { useBlob(new Blob([all])); return done('repaired', { blob: cur, check: check || '' }); });
      return done('repaired', { blob: cur, check: check || '' });
    }
  };

  /**
   * A quick look, nothing repaired: { verdict: 'damaged' | 'ok' | 'unknown', problems: [text],
   * kind }. The structure is checked (and FFmpeg reads every packet of other videos and sound);
   * damage inside the pictures and sound is only found by Repair (decoding every frame).
   */
  R.look = function (file, opts) {
    opts = opts || {};
    var E = opts.engine || root.Engine, problems = [], name = file.name, ext0 = extOf(name);
    function out(v, kind) { var K = KINDS[kind]; return { verdict: v, problems: problems, kind: kind || null, label: K ? K.label : null, group: K ? K.group : null, note: '' }; }
    return file.read(0, Math.min(file.size, 1 << 20)).then(function (head) {
      if (!file.size) { problems.push('the file is empty'); return out('damaged'); }
      var nz = false;
      for (var i = 0; i < head.length; i++) if (head[i]) { nz = true; break; }
      if (!nz) { problems.push('it starts with nothing but zeros'); return out('damaged'); }
      if (numberList(head)) { problems.push('it was saved as a text list of numbers (BloodFlow 1.2.1 on Android)'); return out('damaged'); }
      var hid = root.RepairHidden && root.RepairHidden.find(head);
      if (hid) {
        problems.push('the video is hidden behind a tiny ' + hid.picture + ' picture' + (hid.width && hid.height ? ' (' + hid.width + '×' + hid.height + ')' : '') + ': players that go by the first bytes see only the picture');
        return out('damaged', hid.media);
      }
      var other = root.RepairKinds && root.RepairKinds.identify(head, name);
      if (other) return lookFileOf(file, other, head);
      var kind = kindOf(head, name), K = KINDS[kind];
      if (!K) { var u = out('unknown'); u.note = 'What kind of file this is could not be recognised'; return u; }
      if (kind === 'bmmf' && root.BMMF) {
        // every part's checksum, read piece by piece
        var rd = { size: file.size, read: file.read };
        return root.BMMF.verify(rd).then(function (v) {
          v.damaged.forEach(function (d) { problems.push(d.type ? d.what + ' is damaged' : d.what); });
          return root.BMMF.read(rd).then(function (f) {
            if (!f.complete && !v.damaged.length) problems.push('it was never finished (a recording that stopped)');
            return out(problems.length ? 'damaged' : 'ok', kind);
          }, function () { problems.push('its head cannot be read'); return out('damaged', kind); });
        });
      }
      if (K.exts.indexOf(ext0) < 0 && !(kind === 'mp4' && MP4_FAMILY.indexOf(ext0) >= 0)) problems.push('it is ' + (/^[aeiou]/i.test(K.label) ? 'an ' : 'a ') + K.label + ' named .' + (ext0 || '(no extension)'));
      var verdict = function () { return out(problems.length ? 'damaged' : 'ok', kind); };
      if (K.group === 'picture' && kind !== 'svg') {
        return file.read(0, file.size).then(function (all) {
          var r = root.RepairPictures.repair(all, { name: name });
          if (r.status === 'failed') problems.push(r.error); else r.fixed.concat(r.lost).forEach(function (t) { problems.push(t); });
          return verdict();
        });
      }
      if (kind === 'mp4') {
        return root.RepairMP4.repair({ size: file.size, read: file.read, slice: file.slice }, { name: name, look: true }).then(function (r) {
          if (r.status === 'failed') problems.push(r.error);
          else if (r.status === 'fragmented') return quick();
          else r.fixed.concat(r.lost).forEach(function (t) { problems.push(t); });
          return verdict();
        });
      }
      if (kind === 'wav' || kind === 'aiff' || kind === 'mp3') {
        return file.read(0, file.size).then(function (all) {
          var r = root.RepairSound.repair(all, { name: name });
          if (r.status === 'failed') problems.push(r.error); else r.fixed.concat(r.lost).forEach(function (t) { problems.push(t); });
          return kind === 'mp3' ? quick() : verdict();
        });
      }
      return quick();
      function quick() {
        if (!E || K.group === 'picture') return verdict();
        var n = 'input.' + (K.exts.indexOf(ext0) >= 0 ? ext0 : K.ext), f = {};
        f[n] = file.input;
        return E.run(['-hide_banner', '-nostdin', '-v', 'error', '-i', n, '-map', '0:v?', '-map', '0:a?', '-c', 'copy', '-f', 'null', '-'], f).then(function (r) {
          var lines = String(r.log || '').split('\n').filter(function (l) { return l.trim(); });
          if (lines.length || r.code) problems.push('the file\'s structure has errors: ' + (lines[0] || 'FFmpeg cannot read it').replace(/^\[[^\]]+\]\s*/, '').slice(0, 90));
          return E.run(['-hide_banner', '-i', n], f).then(function (p) {
            var info = E.parseInfo(p.log);
            if ((info.video || info.audio) && !(info.duration > 0) && !info.still) problems.push('it does not say how long it is (players cannot show its length or jump in it)');
            return verdict();
          });
        });
      }
    });
  };

  /** The quick look at every other kind of file. */
  function lookFileOf(file, k, head) {
    var K = root.RepairKinds, ext0 = extOf(file.name), base = { kind: k.id, label: k.label, group: k.group };
    function res(v, problems, note) { return { verdict: v, problems: problems, kind: base.kind, label: base.label, group: base.group, note: note || '' }; }
    var warn = warningOf(k, head, ext0);
    if (warn) return Promise.resolve(res('warning', [warn]));
    var wrong = k.wrongName ? ['it is ' + K.named(k) + (ext0 ? ' named .' + ext0 : ' without an extension')] : [];
    var rep = repairers()[k.repair], sub = { name: file.name, size: file.size, read: file.read, slice: file.slice };
    var job = rep ? rep.look(sub, k) : K.check(sub, k).then(function (p) { return { problems: p, note: p.length ? '' : 'No damage found in its structure (this kind of file can be checked here, not repaired)' }; });
    return job.then(function (l) {
      var all = wrong.concat(l.problems);
      return res(all.length ? 'damaged' : 'ok', all, all.length ? '' : l.note);
    });
  }

  function bytesFile(bytes, name) {
    var blob = new Blob([bytes]);
    return { name: name, size: bytes.length, read: function (a, b) { return Promise.resolve(bytes.subarray(a, b)); }, slice: function (a, b) { return blob.slice(a, b); }, input: { blob: blob } };
  }
  R.bytesFile = bytesFile;
  function blobFile(blob, name) {
    return { name: name, size: blob.size, read: function (a, b) { return blob.slice(a, b).arrayBuffer().then(function (ab) { return new Uint8Array(ab); }); }, slice: function (a, b) { return blob.slice(a, b); }, input: { blob: blob } };
  }
  /** What was found behind the pictures, in words. */
  function hiddenText(hid, c) {
    var many = c && c.pictures > 1, size = hid.width && hid.height ? ' (' + hid.width + '×' + hid.height + ')' : '';
    var pic = many ? 'tiny ' + c.kinds.join(' and ') + ' pictures' + size + ', one in front of each of its ' + c.pictures + ' pieces' : 'a tiny ' + hid.picture + ' picture' + size;
    return 'the video was hidden behind ' + pic + ', the way streaming sites disguise videos as pictures, so players that go by the first bytes saw only a picture; ' +
      (many ? 'the pictures were' : 'it was') + ' taken out and the video kept exactly';
  }

  root.Repair = R;
})(typeof self !== 'undefined' ? self : this);
