/*!
 * BloodReEncoder media: videos, animations and sound through FFmpeg 5.1 (js/engine.js).
 * Licensed GPL-2.0-only.
 *
 *   Media.FORMATS   the animation, video and sound formats (group 'animation' | 'video' | 'audio')
 *   Media.convert(item, fmtId, opts) -> Promise<{ bytes, files?, info }>
 *       item = { name, bytes, kind, info (Engine.probe) }; opts = { quality, lossless, fo (format
 *       options), mo (video options), alpha, background, onProgress, img (pixels of a still) }
 *   Media.check(result, item, fmtId, opts) -> Promise<{ text, exact, psnr }>
 */
(function (root) {
  'use strict';
  var M = {}, E = root.Engine;
  function F() { return root.Formats; }
  var curve = function (q, pts) { return F().curve(q, pts); };

  // ------------------------------------------------------------------ codecs
  /** Video codecs: FFmpeg encoder, quality → its own scale, speed presets, pixel formats. */
  var VC = {
    h264: { label: 'H.264', enc: 'libx264', crf: [[100, 12], [90, 18], [75, 23], [50, 30], [1, 51]], speeds: [['veryfast', 'Fast'], ['medium', 'Balanced'], ['slow', 'Smaller files (slow)']], speedArg: '-preset', def: 'veryfast',
      args: function (o, c) {
        var a = ['-c:v', 'libx264', '-preset', o.speed || 'veryfast'];
        if (c.lossless) return a.concat(['-qp', '0', '-pix_fmt', 'yuv444p']);
        return a.concat(['-crf', String(curve(c.quality, this.crf)), '-pix_fmt', o.chroma === '444' ? 'yuv444p' : 'yuv420p']);
      }, even: true },
    av1: { label: 'AV1', enc: 'libaom-av1', crf: [[100, 10], [90, 24], [75, 32], [50, 42], [1, 63]], speeds: [['8', 'Fast'], ['6', 'Balanced'], ['4', 'Smaller files (slow)']], def: '8',
      args: function (o, c) { return ['-c:v', 'libaom-av1', '-crf', String(curve(c.quality, this.crf)), '-b:v', '0', '-cpu-used', o.speed || '8', '-row-mt', '0', '-pix_fmt', o.chroma === '444' ? 'yuv444p' : 'yuv420p']; }, even: true },
    vp9: { label: 'VP9', enc: 'libvpx-vp9', crf: [[100, 10], [90, 24], [75, 32], [50, 40], [1, 63]], speeds: [['5', 'Fast'], ['3', 'Balanced'], ['1', 'Smaller files (slow)']], def: '5',
      args: function (o, c) {
        var a = ['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', o.speed || '5', '-row-mt', '0'];
        if (c.lossless) return a.concat(['-lossless', '1', '-pix_fmt', c.alpha ? 'yuva420p' : 'gbrp']);
        return a.concat(['-crf', String(curve(c.quality, this.crf)), '-b:v', '0', '-pix_fmt', c.alpha ? 'yuva420p' : 'yuv420p']);
      }, alpha: true, even: true },
    vp8: { label: 'VP8', enc: 'libvpx', crf: [[100, 4], [90, 10], [75, 16], [50, 30], [1, 63]], speeds: [['5', 'Fast'], ['2', 'Balanced'], ['0', 'Smaller files (slow)']], def: '5',
      args: function (o, c) { return ['-c:v', 'libvpx', '-deadline', 'good', '-cpu-used', o.speed || '5', '-crf', String(curve(c.quality, this.crf)), '-b:v', '20M', '-qmin', '0', '-qmax', '63', '-auto-alt-ref', '0', '-pix_fmt', c.alpha ? 'yuva420p' : 'yuv420p']; }, alpha: true, even: true },
    ffv1: { label: 'FFV1 (lossless)', enc: 'ffv1', lossless: true,
      args: function (o, c) { return ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-slicecrc', '1', '-pix_fmt', c.alpha ? 'bgra' : 'bgr0']; }, alpha: true },
    ffvhuff: { label: 'HuffYUV (lossless)', enc: 'ffvhuff', lossless: true,
      args: function (o, c) { return ['-c:v', 'ffvhuff', '-pix_fmt', c.alpha ? 'rgba' : 'rgb24']; }, alpha: true },
    utvideo: { label: 'Ut Video (lossless)', enc: 'utvideo', lossless: true,
      args: function (o, c) { return ['-c:v', 'utvideo', '-pix_fmt', c.alpha ? 'gbrap' : 'gbrp']; }, alpha: true },
    png: { label: 'PNG (lossless)', enc: 'png', lossless: true,
      args: function (o, c) { return ['-c:v', 'png', '-pix_fmt', c.alpha ? 'rgba' : 'rgb24']; }, alpha: true },
    qtrle: { label: 'QuickTime Animation (lossless)', enc: 'qtrle', lossless: true,
      args: function (o, c) { return ['-c:v', 'qtrle', '-pix_fmt', c.alpha ? 'argb' : 'rgb24']; }, alpha: true },
    prores: { label: 'ProRes', enc: 'prores_ks',
      args: function (o, c) {
        var p = o.profile || 'hq', alpha = c.alpha && (p === '4444' || p === '4444xq');
        var prof = { proxy: '0', lt: '1', standard: '2', hq: '3', 4444: '4', '4444xq': '5' }[p];
        return ['-c:v', 'prores_ks', '-profile:v', prof, '-vendor', 'apl0', '-pix_fmt', p.indexOf('4444') === 0 ? (alpha ? 'yuva444p10le' : 'yuv444p10le') : 'yuv422p10le'].concat(alpha ? ['-alpha_bits', '16'] : []);
      }, alpha: true, even: true },
    mjpeg: { label: 'Motion JPEG', enc: 'mjpeg', crf: [[100, 1], [90, 3], [75, 5], [50, 10], [1, 31]],
      args: function (o, c) { return ['-c:v', 'mjpeg', '-q:v', String(curve(c.quality, this.crf)), '-qmin', '1', '-pix_fmt', 'yuvj420p']; }, even: true },
    mpeg4: { label: 'MPEG-4 Part 2 (Xvid/DivX)', enc: 'mpeg4', crf: [[100, 1], [90, 3], [75, 5], [50, 10], [1, 31]],
      args: function (o, c) { return ['-c:v', 'mpeg4', '-q:v', String(curve(c.quality, this.crf)), '-vtag', 'xvid', '-pix_fmt', 'yuv420p']; }, even: true },
    mpeg2: { label: 'MPEG-2', enc: 'mpeg2video', crf: [[100, 1], [90, 3], [75, 5], [50, 10], [1, 31]],
      args: function (o, c) { return ['-c:v', 'mpeg2video', '-q:v', String(curve(c.quality, this.crf)), '-pix_fmt', 'yuv420p']; }, even: true },
    theora: { label: 'Theora', enc: 'libtheora',
      args: function (o, c) { return ['-c:v', 'libtheora', '-q:v', String(Math.round(c.quality / 10)), '-pix_fmt', 'yuv420p']; }, even: true },
    wmv2: { label: 'Windows Media Video 8', enc: 'wmv2', crf: [[100, 1], [90, 3], [75, 5], [50, 10], [1, 31]],
      args: function (o, c) { return ['-c:v', 'wmv2', '-q:v', String(curve(c.quality, this.crf)), '-pix_fmt', 'yuv420p']; }, even: true },
    flv1: { label: 'Sorenson H.263', enc: 'flv', crf: [[100, 2], [90, 3], [75, 5], [50, 10], [1, 31]],
      args: function (o, c) { return ['-c:v', 'flv', '-q:v', String(curve(c.quality, this.crf)), '-pix_fmt', 'yuv420p']; }, even: true },
    raw: { label: 'Uncompressed YUV', enc: 'rawvideo', lossless: false,
      args: function () { return ['-pix_fmt', 'yuv420p']; }, even: true }
  };
  /** Sound codecs. */
  var AC = {
    aac: { label: 'AAC', args: function (b) { return ['-c:a', 'aac', '-b:a', b + 'k']; } },
    opus: { label: 'Opus', args: function (b) { return ['-c:a', 'libopus', '-b:a', b + 'k']; } },
    vorbis: { label: 'Vorbis', args: function (b) { return ['-c:a', 'libvorbis', '-b:a', b + 'k']; } },
    mp3: { label: 'MP3', args: function (b) { return ['-c:a', 'libmp3lame', '-b:a', b + 'k']; } },
    flac: { label: 'FLAC (lossless)', args: function () { return ['-c:a', 'flac']; }, lossless: true },
    pcm: { label: 'PCM (uncompressed)', args: function () { return ['-c:a', 'pcm_s16le']; }, lossless: true },
    pcm24: { label: 'PCM 24-bit', args: function () { return ['-c:a', 'pcm_s24le']; }, lossless: true },
    mp2: { label: 'MPEG audio layer 2', args: function (b) { return ['-c:a', 'mp2', '-b:a', Math.max(64, b) + 'k']; } },
    wma: { label: 'Windows Media Audio', args: function (b) { return ['-c:a', 'wmav2', '-b:a', b + 'k']; } },
    ac3: { label: 'Dolby Digital (AC-3)', args: function (b) { return ['-c:a', 'ac3', '-b:a', Math.max(96, b) + 'k']; } }
  };

  var LOSSLESS_OK = ['h264', 'vp9', 'ffv1', 'ffvhuff', 'utvideo', 'png', 'qtrle'];

  // ------------------------------------------------------------------ formats
  var V = function (f) { f.group = 'video'; f.media = true; return f; };
  var A = function (f) { f.group = 'animation'; f.media = true; return f; };
  var S = function (f) { f.group = 'audio'; f.media = true; return f; };
  var codecChoice = function (list, def) { return { id: 'vcodec', label: 'Video codec', type: 'select', def: def, choices: list.map(function (k) { return [k, VC[k].label]; }) }; };
  var audioChoice = function (list, def) { return { id: 'acodec', label: 'Sound codec', type: 'select', def: def, choices: list.map(function (k) { return [k, AC[k].label]; }) }; };
  var PRORES = { id: 'profile', label: 'ProRes kind', type: 'select', def: 'hq', choices: [['proxy', 'Proxy (small, for editing previews)'], ['lt', 'LT'], ['standard', 'Standard (422)'], ['hq', 'HQ (422 HQ)'], ['4444', '4444, with transparency'], ['4444xq', '4444 XQ, with transparency']] };
  var CHROMA = { id: 'chroma', label: 'Colour detail', type: 'select', def: '420', choices: [['420', 'Standard (4:2:0, plays everywhere)'], ['444', 'Full (4:4:4, sharp colour edges)']] };
  var LOOP = { id: 'loop', label: 'Repeat', type: 'select', def: 'forever', choices: [['forever', 'Forever'], ['once', 'Play once'], ['3', '3 times']] };

  M.FORMATS = [
    A({ id: 'gif-anim', quality: false, name: 'GIF (animated)', ext: 'gif', modes: ['lossy'], alpha: true, options: [
      { id: 'colours', label: 'Colours', type: 'select', def: '256', choices: [['256', '256'], ['128', '128'], ['64', '64'], ['32', '32'], ['16', '16']] },
      { id: 'dither', label: 'Dithering', type: 'select', def: 'sierra2_4a', choices: [['sierra2_4a', 'Smooth (Sierra Lite)'], ['floyd_steinberg', 'Floyd–Steinberg'], ['bayer', 'Ordered pattern'], ['none', 'None']] },
      { id: 'palette', label: 'Palette', type: 'select', def: 'diff', choices: [['diff', 'Best for moving parts'], ['full', 'Whole frames'], ['single', 'New palette every frame (best colours, larger)']] }, LOOP],
      note: 'Moving pictures that play everywhere (chat apps, browsers, documents). 256 colours per frame.' }),
    A({ id: 'apng', name: 'APNG (animated PNG)', ext: 'png', modes: ['lossless'], alpha: true, options: [LOOP],
      note: 'Lossless moving pictures with full transparency; browsers play them, older programs show the first frame.' }),
    A({ id: 'webp-anim', name: 'WebP (animated)', ext: 'webp', modes: ['lossless', 'lossy'], alpha: true, options: [
      { id: 'preset', label: 'Kind of picture', type: 'select', def: 'default', choices: [['default', 'Any'], ['photo', 'Photo'], ['picture', 'Picture'], ['drawing', 'Drawing'], ['icon', 'Icon'], ['text', 'Text']] }, LOOP],
      note: 'Smaller than GIF with millions of colours and smooth transparency; lossless or lossy.' }),
    A({ id: 'frames', name: 'Every frame as pictures (.zip)', ext: 'zip', modes: ['lossless'], alpha: true, options: [
      { id: 'frame', label: 'Pictures', type: 'select', def: 'png', choices: [['png', 'PNG (lossless)'], ['jpg', 'JPEG'], ['webp', 'WebP (lossless)'], ['bmp', 'BMP'], ['tif', 'TIFF'], ['qoi', 'QOI']] }],
      note: 'One numbered picture per frame, all in a .zip (use the frame rate option to take fewer).' }),

    V({ id: 'mp4', name: 'MP4 (H.264)', ext: 'mp4', modes: ['lossy', 'lossless'], vcodec: 'h264', acodec: 'aac', options: [{ id: 'speed', label: 'Speed', type: 'select', def: 'veryfast', choices: VC.h264.speeds }, CHROMA],
      note: 'Plays everywhere: phones, TVs, browsers, editors. Lossless H.264 (4:4:4) plays in fewer places.' }),
    V({ id: 'mp4-av1', name: 'MP4 (AV1)', ext: 'mp4', modes: ['lossy'], vcodec: 'av1', acodec: 'aac', options: [{ id: 'speed', label: 'Speed', type: 'select', def: '8', choices: VC.av1.speeds }, CHROMA],
      note: 'About half the size of H.264 at the same quality; plays on recent devices and browsers. Slow to make here.' }),
    V({ id: 'webm', name: 'WebM (VP9)', ext: 'webm', modes: ['lossy', 'lossless'], vcodec: 'vp9', acodec: 'opus', alpha: true, options: [{ id: 'speed', label: 'Speed', type: 'select', def: '5', choices: VC.vp9.speeds }],
      note: 'Small web video with transparency; lossless VP9 keeps every RGB pixel.' }),
    V({ id: 'webm-vp8', name: 'WebM (VP8)', ext: 'webm', modes: ['lossy'], vcodec: 'vp8', acodec: 'vorbis', alpha: true, options: [{ id: 'speed', label: 'Speed', type: 'select', def: '5', choices: VC.vp8.speeds }],
      note: 'The older WebM codec: plays in every browser, with transparency.' }),
    V({ id: 'webm-av1', name: 'WebM (AV1)', ext: 'webm', modes: ['lossy'], vcodec: 'av1', acodec: 'opus', options: [{ id: 'speed', label: 'Speed', type: 'select', def: '8', choices: VC.av1.speeds }, CHROMA],
      note: 'The smallest web video. Slow to make here.' }),
    V({ id: 'mkv', name: 'Matroska (.mkv)', ext: 'mkv', modes: ['lossy', 'lossless'], alpha: true, options: [codecChoice(['h264', 'vp9', 'av1', 'mpeg4', 'mjpeg'], 'h264'), audioChoice(['opus', 'aac', 'flac', 'vorbis', 'mp3', 'ac3'], 'opus'), { id: 'speed', label: 'Speed', type: 'select', def: 'fast', choices: [['fast', 'Fast'], ['balanced', 'Balanced'], ['small', 'Smaller files (slow)']] }],
      note: 'Holds any codec, several sound tracks and chapters; plays in VLC, mpv, Kodi and most TVs.' }),
    V({ id: 'mkv-ffv1', name: 'Matroska, FFV1 lossless (archive)', ext: 'mkv', modes: ['lossless'], vcodec: 'ffv1', acodec: 'flac', alpha: true,
      note: 'Archival video: every frame kept exactly (with transparency), checksummed slices, lossless FLAC sound.' }),
    V({ id: 'bmmf', name: 'Blood Media Multi File (.bmmf)', ext: 'bmmf', modes: ['lossless', 'lossy'], alpha: true, container: 'matroska', options: [codecChoice(['ffv1', 'h264', 'vp9', 'av1'], 'ffv1'), audioChoice(['flac', 'opus', 'aac'], 'flac'), { id: 'speed', label: 'Speed', type: 'select', def: 'fast', choices: [['fast', 'Fast'], ['balanced', 'Balanced'], ['small', 'Smaller files (slow)']] }],
      note: 'BloodFlow\'s own format: lossless FFV1 pictures and FLAC sound (or any codec), a checksum on every part. Plays in BleedingGallery, opens in BloodExtractor and BloodMedia.' }),
    V({ id: 'mov-prores', quality: false, name: 'QuickTime, ProRes (editing)', ext: 'mov', modes: ['lossy'], vcodec: 'prores', acodec: 'pcm24', alpha: true, options: [PRORES],
      note: 'Apple ProRes for editing (Final Cut, Premiere, DaVinci Resolve): large but fast to edit; 4444 keeps transparency.' }),
    V({ id: 'mov', name: 'QuickTime (.mov)', ext: 'mov', modes: ['lossy', 'lossless'], alpha: true, options: [codecChoice(['h264', 'png', 'qtrle', 'mjpeg'], 'h264'), { id: 'speed', label: 'Speed', type: 'select', def: 'fast', choices: [['fast', 'Fast'], ['balanced', 'Balanced'], ['small', 'Smaller files (slow)']] }],
      note: 'Apple\'s format. PNG and QuickTime Animation are lossless with transparency.' }),
    V({ id: 'avi', name: 'AVI', ext: 'avi', modes: ['lossy', 'lossless'], alpha: true, options: [codecChoice(['mjpeg', 'mpeg4', 'ffvhuff', 'utvideo'], 'mjpeg'), audioChoice(['pcm', 'mp3'], 'pcm')],
      note: 'The classic Windows video. HuffYUV and Ut Video are lossless (Ut Video and HuffYUV keep transparency).' }),
    V({ id: 'ogv', name: 'Ogg (Theora)', ext: 'ogv', modes: ['lossy'], vcodec: 'theora', acodec: 'vorbis', note: 'Free, royalty-free web video of the 2000s.' }),
    V({ id: 'mpeg', name: 'MPEG-2 (.mpg)', ext: 'mpg', modes: ['lossy'], vcodec: 'mpeg2', acodec: 'mp2', container: 'mpeg', note: 'DVD-era video: plays in old DVD players and set-top boxes.' }),
    V({ id: 'ts', name: 'MPEG-TS (.ts, H.264)', ext: 'ts', modes: ['lossy'], vcodec: 'h264', acodec: 'aac', container: 'mpegts', options: [{ id: 'speed', label: 'Speed', type: 'select', def: 'veryfast', choices: VC.h264.speeds }], note: 'Broadcast and streaming transport stream.' }),
    V({ id: 'flv', name: 'Flash Video (.flv)', ext: 'flv', modes: ['lossy'], vcodec: 'h264', acodec: 'aac', options: [{ id: 'speed', label: 'Speed', type: 'select', def: 'veryfast', choices: VC.h264.speeds }], note: 'H.264 in FLV, for old streaming tools.' }),
    V({ id: '3gp', name: '3GP (old phones)', ext: '3gp', modes: ['lossy'], vcodec: 'h264', acodec: 'aac', small: true, options: [{ id: 'speed', label: 'Speed', type: 'select', def: 'veryfast', choices: VC.h264.speeds }], note: 'Small video for old mobile phones (H.264 Baseline, at most 352 × 288).' }),
    V({ id: 'wmv', name: 'Windows Media (.wmv)', ext: 'wmv', modes: ['lossy'], vcodec: 'wmv2', acodec: 'wma', container: 'asf', note: 'Plays in Windows Media Player on every Windows.' }),
    V({ id: 'y4m', quality: false, name: 'YUV4MPEG (.y4m, uncompressed)', ext: 'y4m', modes: ['lossy'], vcodec: 'raw', noAudio: true, container: 'yuv4mpegpipe', note: 'Uncompressed frames for video tools and encoders (no sound).' }),

    S({ id: 'mp3', name: 'MP3', ext: 'mp3', modes: ['lossy'], acodec: 'mp3', note: 'Sound that plays everywhere.' }),
    S({ id: 'm4a', name: 'M4A (AAC)', ext: 'm4a', modes: ['lossy'], acodec: 'aac', container: 'ipod', note: 'Small, good sound; Apple devices and every phone.' }),
    S({ id: 'opus', name: 'Opus', ext: 'opus', modes: ['lossy'], acodec: 'opus', container: 'opus', note: 'The best quality for its size, for speech and music.' }),
    S({ id: 'ogg', name: 'Ogg Vorbis', ext: 'ogg', modes: ['lossy'], acodec: 'vorbis', note: 'Free, royalty-free sound.' }),
    S({ id: 'flac', name: 'FLAC (lossless)', ext: 'flac', modes: ['lossless'], acodec: 'flac', note: 'Lossless sound, about half the size of WAV.' }),
    S({ id: 'wav', name: 'WAV', ext: 'wav', modes: ['lossless'], acodec: 'pcm', note: 'Uncompressed sound.' }),
    S({ id: 'bmmf-sound', name: 'Blood Media Multi File (.bmmf, FLAC)', ext: 'bmmf', modes: ['lossless'], acodec: 'flac', container: 'matroska', note: 'Lossless FLAC sound in BloodFlow\'s own format, with a checksum on every part.' })
  ];
  M.format = function (id) { return M.FORMATS.filter(function (f) { return f.id === id; })[0]; };
  M.VC = VC; M.AC = AC;

  /** Common options of the video groups (the app keeps their values in opts.mo). */
  M.COMMON = {
    vsize: { label: 'Size', choices: [['keep', 'As it is'], ['2160', '2160p (4K)'], ['1440', '1440p'], ['1080', '1080p (Full HD)'], ['720', '720p (HD)'], ['480', '480p'], ['360', '360p'], ['240', '240p'], ['144', '144p']], def: 'keep' },
    fps: { label: 'Frames per second', choices: [['keep', 'As it is'], ['60', '60'], ['50', '50'], ['30', '30'], ['25', '25'], ['24', '24'], ['20', '20'], ['15', '15'], ['12', '12'], ['10', '10'], ['5', '5'], ['1', '1']], def: 'keep' },
    audio: { label: 'Sound', choices: [['keep', 'Keep'], ['remove', 'Remove']], def: 'keep' },
    abr: { label: 'Sound quality', choices: [['64', '64 kb/s'], ['96', '96 kb/s'], ['128', '128 kb/s'], ['160', '160 kb/s'], ['192', '192 kb/s'], ['256', '256 kb/s'], ['320', '320 kb/s']], def: '160' },
    still: { label: 'A still picture lasts', choices: [['1', '1 second'], ['3', '3 seconds'], ['5', '5 seconds'], ['10', '10 seconds'], ['30', '30 seconds']], def: '5' },
    frameAt: { label: 'Frame of a video', def: '' }
  };
  M.commonValues = function (stored) {
    var o = {};
    Object.keys(M.COMMON).forEach(function (k) { o[k] = stored && stored[k] !== undefined ? stored[k] : M.COMMON[k].def; });
    o.start = stored && stored.start || '';
    o.end = stored && stored.end || '';
    return o;
  };
  /** "1:23.5", "83.5" or "" -> seconds (NaN when unreadable). */
  M.seconds = function (t) {
    t = String(t || '').trim();
    if (!t) return 0;
    var parts = t.split(':').map(Number);
    if (parts.some(function (x) { return !isFinite(x) || x < 0; })) return NaN;
    return parts.reduce(function (a, b) { return a * 60 + b; }, 0);
  };

  // ------------------------------------------------------------------ building the command
  function speedFor(fmt, codecKey, o) {
    var vc = VC[codecKey];
    if (!vc || !vc.speeds) return undefined;
    if (o.speed && vc.speeds.some(function (s) { return s[0] === o.speed; })) return o.speed;
    var map = { fast: 0, balanced: 1, small: 2 }[o.speed];
    return map !== undefined ? vc.speeds[map][0] : vc.def;
  }
  /** The video filters every output of an item gets (size, frame rate, trim is an input option). */
  function chain(mo, info, even) {
    var vf = [];
    if (mo.vsize && mo.vsize !== 'keep') vf.push("scale=-2:'min(" + mo.vsize + ",ih)'");
    if (mo.fps && mo.fps !== 'keep') vf.push('fps=' + mo.fps);
    if (even) vf.push("scale='trunc(iw/2)*2':'trunc(ih/2)*2'");
    return vf;
  }
  M.chain = chain;
  function loopOf(o, fmtId) {
    var l = o.loop || 'forever';
    if (fmtId === 'gif-anim') return ['-loop', l === 'forever' ? '0' : l === 'once' ? '-1' : String(+l - 1)];
    if (fmtId === 'apng') return ['-plays', l === 'forever' ? '0' : l === 'once' ? '1' : l];
    if (fmtId === 'webp-anim') return ['-loop', l === 'forever' ? '0' : l === 'once' ? '1' : l];
    return [];
  }
  /**
   * FFmpeg arguments for one conversion. src = { name (in FFmpeg's file system), info, still (a
   * picture as raw RGBA), pre (input options) }; returns { args, out, dirs, duration }.
   */
  /** The concat list names the last frame twice (so its duration counts): only the real frames are kept. */
  function frameLimit(src) { return src && src.count ? ['-frames:v', String(src.count)] : []; }
  M.build = function (fmt, src, opts) {
    var o = opts.o, mo = opts.mo, info = src.info || {}, v = info.video, hasAudio = !!info.audio;
    var args = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5'];
    var start = M.seconds(mo.start), end = M.seconds(mo.end), dur = info.duration || 0;
    if (src.still) {
      args.push('-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', src.still.width + 'x' + src.still.height, '-framerate', '25', '-i', src.name);
    } else {
      if (start > 0) args.push('-ss', String(start));
      (src.pre || []).forEach(function (a) { args.push(a); });
      args.push('-i', src.name);
    }
    var length = src.still ? (fmt.group === 'video' ? +mo.still || 5 : 0) : Math.max(0, (end > start ? end : dur) - start);
    if (!src.still && end > start) args.push('-t', String(end - start));
    var out = 'out.' + fmt.ext, dirs = [];
    var alpha = opts.alpha !== false && (src.still ? true : !!(v && v.alpha));


    if (fmt.group === 'audio') {
      if (!hasAudio) throw new Error('This file has no sound');
      var ab = mo.abr || '160';
      args.push('-vn', '-sn', '-map', '0:a:0');
      args = args.concat(AC[fmt.acodec].args(ab));
      if (fmt.id === 'mp3') args.push('-id3v2_version', '3');
      if (fmt.container) args.push('-f', fmt.container);
      args.push('-y', out);
      return { args: args, out: out, dirs: dirs, duration: length };
    }

    var stillFrames = src.still ? (fmt.group === 'video' ? Math.max(1, Math.round(length * 25)) : 1) : 0;
    var codecKey = fmt.vcodec || o.vcodec || 'h264';
    // lossless asked of a codec that cannot: the lossless codec of that container
    if (opts.lossless && fmt.group === 'video' && LOSSLESS_OK.indexOf(codecKey) < 0) codecKey = { avi: 'ffvhuff', mov: 'png' }[fmt.id] || 'ffv1';
    var vc = VC[codecKey];
    var vf = [];
    if (src.still && stillFrames > 1) vf.push('loop=loop=' + (stillFrames - 1) + ':size=1:start=0');
    var even = fmt.group === 'video' && vc && vc.even;
    vf = vf.concat(chain(mo, info, even));
    // MPEG-2 only takes the usual frame rates
    if (codecKey === 'mpeg2' && (!mo.fps || mo.fps === 'keep') && !(v && [23.976, 24, 25, 29.97, 30, 50, 59.94, 60].some(function (r) { return Math.abs(r - v.fps) < 0.01; }))) vf.push('fps=25');
    if (fmt.small) vf.push("scale='min(352,iw)':'min(288,ih)':force_original_aspect_ratio=decrease", "scale='trunc(iw/2)*2':'trunc(ih/2)*2'");

    if (fmt.group === 'animation') {
      args.push('-an', '-sn');
      if (fmt.id === 'gif-anim') {
        var stats = o.palette === 'single' ? 'single' : o.palette === 'full' ? 'full' : 'diff';
        var d = o.dither === 'bayer' ? 'bayer:bayer_scale=3' : o.dither || 'sierra2_4a';
        var pre = vf.length ? vf.join(',') + ',' : '';
        var pg = 'palettegen=max_colors=' + (o.colours || 256) + ':stats_mode=' + stats + (alpha ? ':reserve_transparent=1' : ':reserve_transparent=0');
        var pu = 'paletteuse=dither=' + d + (stats === 'diff' ? ':diff_mode=rectangle' : '') + (stats === 'single' ? ':new=1' : '') + (alpha ? ':alpha_threshold=128' : '');
        args.push('-filter_complex', '[0:v]' + pre + 'split[a][b];[a]' + pg + '[p];[b][p]' + pu);
        args = args.concat(['-c:v', 'gif', '-f', 'gif'], loopOf(o, fmt.id));
      } else if (fmt.id === 'apng') {
        if (vf.length) args.push('-vf', vf.join(','));
        args = args.concat(['-c:v', 'apng', '-pix_fmt', alpha ? 'rgba' : 'rgb24', '-pred', 'mixed', '-f', 'apng'], loopOf(o, fmt.id));
      } else if (fmt.id === 'webp-anim') {
        if (vf.length) args.push('-vf', vf.join(','));
        args.push('-c:v', 'libwebp_anim');
        if (opts.lossless) args.push('-lossless', '1', '-pix_fmt', alpha ? 'bgra' : 'bgr24');
        else args.push('-lossless', '0', '-q:v', String(opts.quality), '-preset', o.preset || 'default', '-pix_fmt', alpha ? 'yuva420p' : 'yuv420p');
        args = args.concat(['-compression_level', '4', '-f', 'webp'], loopOf(o, fmt.id));
      } else if (fmt.id === 'frames') {
        if (vf.length) args.push('-vf', vf.join(','));
        var fx = o.frame || 'png', fa = { png: ['-c:v', 'png', '-pix_fmt', alpha ? 'rgba' : 'rgb24'], jpg: ['-c:v', 'mjpeg', '-q:v', String(curve(opts.quality, VC.mjpeg.crf)), '-qmin', '1', '-pix_fmt', 'yuvj444p'], webp: ['-c:v', 'libwebp', '-lossless', '1', '-pix_fmt', alpha ? 'bgra' : 'bgr24'], bmp: ['-c:v', 'bmp', '-pix_fmt', alpha ? 'bgra' : 'bgr24'], tif: ['-c:v', 'tiff', '-compression_algo', 'deflate', '-pix_fmt', alpha ? 'rgba' : 'rgb24'], qoi: ['-c:v', 'qoi', '-pix_fmt', alpha ? 'rgba' : 'rgb24'] }[fx];
        args = args.concat(fa, ['-f', 'image2', '-start_number', '1']);
        dirs.push('frames');
        out = 'frames/frame-%06d.' + fx;
      }
      args = args.concat(frameLimit(src));
      args.push('-y', out);
      var pa = args.indexOf('-pix_fmt');
      return { args: args, out: out, dirs: dirs, duration: length || (src.still ? 0.04 : dur), frames: fmt.id === 'frames', alpha: alpha, pixfmt: pa >= 0 ? args[pa + 1] : '' };
    }

    // video
    if (!vc) throw new Error('Unknown video codec ' + codecKey);
    var cc = { quality: opts.quality, lossless: opts.lossless || !!vc.lossless, alpha: alpha && !!vc.alpha };
    if (fmt.id === '3gp') cc.lossless = false;
    var o2 = Object.assign({}, o, { speed: speedFor(fmt, codecKey, o) });
    if (vf.length) args.push('-vf', vf.join(','));
    args.push('-map', src.still ? '0:v:0' : '0:v:0?');
    var vargs = vc.args(o2, cc);
    if (fmt.id === '3gp') vargs.push('-profile:v', 'baseline', '-level', '3.0');
    args = args.concat(vargs);
    var keepAudio = !src.still && hasAudio && mo.audio !== 'remove' && !fmt.noAudio;
    if (keepAudio) {
      var acKey = fmt.acodec || o.acodec || 'aac';
      if (fmt.id === 'mov' ) acKey = 'aac';
      args.push('-map', '0:a:0?');
      args = args.concat(AC[acKey].args(mo.abr || '160'));
      if (fmt.id === '3gp') args.push('-ar', '22050', '-ac', '1', '-b:a', '32k');
    } else args.push('-an');
    args.push('-sn', '-dn');
    if (fmt.ext === 'mp4' || fmt.ext === 'mov' || fmt.ext === 'm4v') args.push('-movflags', '+faststart');
    if (fmt.container) args.push('-f', fmt.container);
    args = args.concat(frameLimit(src));
    args.push('-y', out);
    var pi = vargs.indexOf('-pix_fmt');
    return { args: args, out: out, dirs: dirs, duration: length, codec: codecKey, lossless: cc.lossless, alpha: cc.alpha, pixfmt: pi >= 0 ? vargs[pi + 1] : '' };
  };

  // ------------------------------------------------------------------ frames FFmpeg 5.1 cannot read
  /** Animated WebP (and others the web view decodes frame by frame): [{ img, ms }] or null. */
  function decodeFrames(bytes, mime) {
    if (typeof root.ImageDecoder === 'undefined') return Promise.resolve(null);
    return root.ImageDecoder.isTypeSupported(mime).then(function (ok) {
      if (!ok) return null;
      var dec = new root.ImageDecoder({ data: bytes, type: mime }), frames = [];
      return dec.tracks.ready.then(function () {
        var n = dec.tracks.selectedTrack ? dec.tracks.selectedTrack.frameCount : 1;
        var next = function (i) {
          if (i >= n) return Promise.resolve();
          return dec.decode({ frameIndex: i }).then(function (r) {
            var vf = r.image, w = vf.displayWidth, h = vf.displayHeight, c = F().canvasOf(w, h), x = c.getContext('2d');
            x.drawImage(vf, 0, 0);
            frames.push({ img: { width: w, height: h, data: x.getImageData(0, 0, w, h).data }, ms: (vf.duration || 100000) / 1000 });
            vf.close();
            return next(i + 1);
          });
        };
        return next(0);
      }).then(function () { dec.close(); return frames; });
    });
  }
  /** Frames as PAM files with an ffconcat list that keeps every frame's own duration. */
  function concatOf(frames) {
    var files = {}, list = 'ffconcat version 1.0\n', total = 0;
    frames.forEach(function (f, i) {
      var n = 'f' + String(i).padStart(5, '0') + '.pam';
      files[n] = root.Writers.pam(f.img);
      list += 'file ' + n + '\nduration ' + (Math.max(10, f.ms) / 1000).toFixed(3) + '\n';
      total += Math.max(10, f.ms) / 1000;
    });
    if (frames.length) list += 'file f' + String(frames.length - 1).padStart(5, '0') + '.pam\n';
    files['frames.ffconcat'] = new TextEncoder().encode(list);
    return { files: files, duration: total };
  }

  // ------------------------------------------------------------------ converting
  /**
   * One item to one animation, video or sound format. Returns { bytes | files (frames), name parts,
   * plan (what was run, for the check) }.
   */
  M.convert = function (item, fmtId, opts) {
    var fmt = M.format(fmtId), o = F().optionValues(fmt, opts.fo), mo = M.commonValues(opts.mo);
    var kind = item.kind, info = item.info;
    var prep;
    if (kind === 'webp' && item.animatedFrames !== false && F().animated(item.bytes, 'webp')) {
      prep = decodeFrames(item.bytes, 'image/webp').then(function (frames) {
        if (!frames || frames.length < 2) return null;
        var c = concatOf(frames), f0 = frames[0].img;
        return { name: 'frames.ffconcat', files: c.files, pre: ['-f', 'concat', '-safe', '0'], count: frames.length, info: { duration: c.duration, video: { width: f0.width, height: f0.height, alpha: true, fps: 0 }, audio: null } };
      });
    } else prep = Promise.resolve(null);
    return prep.then(function (fromFrames) {
      if (fromFrames) return fromFrames;
      if (opts.img) {
        // a still picture (or one the web view decoded): its pixels as raw RGBA
        var raw = new Uint8Array(opts.img.data.buffer, opts.img.data.byteOffset, opts.img.width * opts.img.height * 4).slice();
        return { name: 'still.rgba', files: { 'still.rgba': raw }, still: opts.img, info: { duration: 0, video: { width: opts.img.width, height: opts.img.height, alpha: true }, audio: null } };
      }
      var n = F().ffName(item), files = {};
      files[n] = item.input || item.bytes;
      var pre = kind === 'png' ? ['-f', 'apng'] : info && info.video && info.video.decoder ? ['-c:v', info.video.decoder] : [];
      return { name: n, files: files, info: info, pre: pre };
    }).then(function (src) {
      var plan = M.build(fmt, src, { o: o, mo: mo, quality: opts.quality, lossless: opts.lossless, alpha: opts.alpha });
      var read = plan.frames ? [] : [plan.out];
      return E.run(plan.args, src.files, { read: read, dirs: plan.dirs, duration: plan.duration, onProgress: opts.onProgress }).then(function (r) {
        var res = { plan: plan, src: src, log: r.log };
        if (plan.frames) {
          var names = Object.keys(r.files).filter(function (k) { return k.indexOf('frames/') === 0; });
          if (!names.length) throw new Error(E.lastError(r.log) || 'No frames came out');
          res.files = {};
          names.forEach(function (k) { res.files[k.slice(7)] = r.files[k]; });
          res.count = names.length;
          return res;
        }
        var out = r.files[plan.out];
        if (r.code !== 0 || !out || !out.length) throw new Error(E.lastError(r.log) || 'FFmpeg could not convert this');
        res.bytes = out;
        if (fmt.ext === 'bmmf') {
          // FFmpeg made Matroska; its packets go into a Blood Media Multi File as they are
          res.mkv = out;
          return root.BMMF.fromMatroska({ size: out.length, read: function (a, b) { return Promise.resolve(out.subarray(a, b)); } }, { writer: 'BloodReEncoder' }).then(function (bm) { res.bytes = bm; return res; });
        }
        return res;
      });
    });
  };

  // ------------------------------------------------------------------ checking
  function hashes(log) { return (log.match(/^\s*\d+,\s*-?\d+,\s*-?\d+,\s*\d+,\s*\d+,\s*([0-9a-f]{32})\s*$/gm) || []).map(function (l) { return l.trim().split(/,\s*/).pop(); }); }
  function fmtTime(s) { if (!isFinite(s) || s <= 0) return ''; var m = Math.floor(s / 60), r = s - m * 60; return m ? m + ':' + (r < 10 ? '0' : '') + r.toFixed(1) : r.toFixed(1) + ' s'; }
  M.fmtTime = fmtTime;
  /**
   * Plays the result back: lossless videos and animations are compared frame for frame with the
   * converted source (MD5 of every frame), lossy ones by PSNR; sound and the rest by decoding all of it.
   */
  /** The input options that read the source the way the conversion did. */
  function sourceInputs(src, mo) {
    if (src.still) return ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', src.still.width + 'x' + src.still.height, '-framerate', '25', '-i', src.name];
    var a = [], st = M.seconds(mo.start), en = M.seconds(mo.end);
    if (st > 0) a.push('-ss', String(st));
    a = a.concat(src.pre || [], ['-i', src.name]);
    if (en > st) a.push('-t', String(en - st));
    return a;
  }
  /** The filters the conversion put on the source's frames. */
  function sourceChain(fmt, plan, src, mo) {
    var vf = [];
    if (src.still) vf.push('loop=loop=' + (Math.max(1, Math.round((fmt.group === 'video' ? +mo.still || 5 : 0.04) * 25)) - 1) + ':size=1:start=0');
    return vf.concat(chain(mo, src.info || {}, fmt.group === 'video' && plan.codec && VC[plan.codec] && VC[plan.codec].even));
  }
  /**
   * Animated WebP: FFmpeg 5.1 cannot read it back, the web view's ImageDecoder can (where it has
   * one); its frames are compared with the source's frames as the conversion saw them.
   */
  function checkWebpAnim(res, fmt, opts) {
    return decodeFrames(res.bytes, 'image/webp').then(function (frames) {
      if (!frames || !frames.length) return { text: 'made (this web view cannot play animated WebP back to check it)' };
      var w = frames[0].img.width, h = frames[0].img.height, mo = M.commonValues(opts.mo), src = res.src;
      var vf = sourceChain(fmt, res.plan, src, mo);
      var args = ['-hide_banner'].concat(sourceInputs(src, mo), ['-map', '0:v:0', '-vf', (vf.length ? vf.join(',') + ',' : '') + 'format=rgba'], frameLimit(src), ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-y', 'src.rgba']);
      return E.run(args, src.files, { read: ['src.rgba'] }).then(function (r) {
        var raw = r.files['src.rgba'], size = w * h * 4, n = raw ? Math.floor(raw.length / size) : 0, text = frames.length + ' frames, ' + w + ' × ' + h;
        if (!n) return { text: text + ' · plays' };
        var m = Math.min(n, frames.length), same = n === frames.length, se = 0, cnt = 0;
        for (var k = 0; k < m; k++) {
          var a = raw.subarray(k * size, (k + 1) * size), b = frames[k].img.data;
          for (var i = 0; i < size; i += 4) {
            if (!a[i + 3] && !b[i + 3]) continue;
            for (var c = 0; c < 4; c++) { var d = a[i + c] - b[i + c]; if (d) { same = false; se += d * d; } cnt++; }
          }
        }
        if (same) return { text: text + ' · identical, frame for frame (' + m + ' frames)', exact: true };
        var p = 10 * Math.log10(255 * 255 / (se / Math.max(1, cnt)));
        return { text: text + ' · ' + (n !== frames.length ? frames.length + ' of ' + n + ' frames, ' : '') + p.toFixed(1) + ' dB PSNR' + (opts.lossless ? ' — not identical!' : ''), exact: false, psnr: p };
      });
    });
  }

  M.check = function (res, item, fmtId, opts) {
    var fmt = M.format(fmtId), plan = res.plan;
    if (plan.frames) return Promise.resolve({ text: res.count + ' frames' });
    if (fmt.id === 'webp-anim') return checkWebpAnim(res, fmt, opts);
    // the result as a Blob is handed over without copying it (js/lazyfile.js reads it)
    var outName = 'result.' + fmt.ext, files = {}, outInput = res.blob ? { blob: res.blob } : res.bytes;
    // a .bmmf is checked as the Matroska stream it holds: the same packets
    if (res.mkv) { outName = 'result.mkv'; outInput = res.mkv; }
    files[outName] = outInput;
    return E.probe(outName, outInput).then(function (info) {
      var parts = [];
      if (info.video && info.video.width && fmt.group !== 'audio') parts.push(info.video.width + ' × ' + info.video.height);
      if (info.duration) parts.push(fmtTime(info.duration));
      if (info.video && fmt.group !== 'audio') parts.push(info.video.codec);
      if (info.audio) parts.push(info.audio.codec);
      var text = parts.join(', ');
      if (fmt.group === 'audio' || !info.video) {
        return E.run(['-hide_banner', '-v', 'error', '-i', outName, '-f', 'null', '-'], files).then(function (r) {
          var bad = r.log.trim();
          return { text: text + (bad ? ' · plays with errors: ' + bad.split('\n')[0] : ' · plays to the end') };
        });
      }
      // the source as the result was made from it, compared with the result
      var src = res.src, srcFiles = Object.assign({}, src.files), lossless = fmt.group === 'animation' ? (fmt.id === 'apng' || (fmt.id === 'webp-anim' && opts.lossless)) : plan.lossless;
      var mo = M.commonValues(opts.mo), vf = sourceChain(fmt, plan, src, mo), srcIn = sourceInputs(src, mo);
      Object.keys(files).forEach(function (k) { srcFiles[k] = files[k]; });
      if (lossless) {
        // compare in a format without padding bytes (bgr0's fourth byte means nothing)
        var enc = plan.pixfmt || info.video.pixfmt || 'yuv444p';
        var pf = plan.alpha ? 'rgba' : /^(bgr0|rgb0|0rgb|0bgr|rgb24|bgr24|gbrp|argb|rgba|bgra|abgr)$/.test(enc) ? 'rgb24' : enc;
        var a1 = ['-hide_banner'].concat(srcIn, ['-map', '0:v:0', '-vf', (vf.length ? vf.join(',') + ',' : '') + 'format=' + enc + ',format=' + pf], frameLimit(src), ['-f', 'framemd5', '-y', 'src.md5']);
        var a2 = ['-hide_banner', '-i', outName, '-map', '0:v:0', '-vf', 'format=' + pf, '-f', 'framemd5', '-y', 'out.md5'];
        return E.run(a1, srcFiles, { read: ['src.md5'] }).then(function (r1) {
          return E.run(a2, files, { read: ['out.md5'] }).then(function (r2) {
            var h1 = hashes(new TextDecoder().decode(r1.files['src.md5'] || new Uint8Array())), h2 = hashes(new TextDecoder().decode(r2.files['out.md5'] || new Uint8Array()));
            var n = Math.min(h1.length, h2.length), same = n > 0;
            for (var i = 0; i < n; i++) if (h1[i] !== h2[i]) { same = false; break; }
            if (same && h1.length === h2.length) return { text: text + ' · identical, frame for frame (' + n + ' frames)', exact: true };
            var diff = 0; for (var j = 0; j < n; j++) if (h1[j] !== h2[j]) diff++;
            return { text: text + ' · ' + (h1.length !== h2.length ? h2.length + ' of ' + h1.length + ' frames' : diff + ' of ' + n + ' frames differ') + ' — not identical!', exact: false };
          });
        });
      }
      // lossy: PSNR of the result against the source with the same filters
      var tail = plan.alpha ? 'format=rgba,premultiply=inplace=1,format=yuv444p' : 'format=yuv420p';
      var refChain = (vf.length ? vf.join(',') + ',' : '') + 'scale=' + info.video.width + ':' + info.video.height + ',setpts=PTS-STARTPTS,' + tail;
      var a3 = ['-hide_banner', '-i', outName].concat(srcIn, ['-lavfi', '[1:v]' + refChain + '[r];[0:v]setpts=PTS-STARTPTS,' + tail + '[d];[d][r]psnr', '-f', 'null', '-']);
      return E.run(a3, srcFiles).then(function (r) {
        var m = /PSNR [^\n]*average:([\d.]+|inf)/.exec(r.log);
        if (!m) return { text: text + ' · plays' };
        var p = m[1] === 'inf' ? Infinity : +m[1];
        return { text: text + ' · ' + (isFinite(p) ? p.toFixed(1) + ' dB PSNR' : 'identical'), psnr: p };
      });
    });
  };

  root.Media = M;
})(typeof self !== 'undefined' ? self : this);
