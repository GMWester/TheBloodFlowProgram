/*!
 * BloodExtractor media: what is inside a video or sound file (as FFmpeg reports it), the formats
 * each part can be saved in, and the FFmpeg commands that take parts out or put them together.
 * Licensed GPL-2.0-only.
 *
 *   Media.parse(log) -> { container, duration, bitrate, metadata, chapters: [{ start, end, title }],
 *       streams: [{ index, type: 'video' | 'audio' | 'subtitle' | 'attachment' | 'data', codec, details,
 *                   language, title, disposition: { default, forced, comment, ... }, metadata, width, height,
 *                   fps, rate, channels, cover, filename, mimetype }] }
 *   Media.choices(stream) -> [{ id, label, ext }]        the first one keeps the part exactly as it is
 *   Media.extract(stream, choiceId, inName, outName) -> FFmpeg arguments
 *   Media.chaptersAs(info, kind) -> text                  'ogm' | 'xml' | 'ffmetadata' | 'cue' | 'json'
 *   Media.merge(plan) -> { args, out }                    see the description of plan below
 *   Media.LOSSLESS_VIDEO / LOSSLESS_AUDIO                 candidates tried for .bmmf files
 */
(function (root) {
  'use strict';
  var M = {};

  // ------------------------------------------------------------------ what is inside
  var DISPOSITIONS = ['default', 'dub', 'original', 'comment', 'lyrics', 'karaoke', 'forced', 'hearing impaired', 'visual impaired', 'clean effects', 'attached pic', 'timed thumbnails', 'captions', 'descriptions', 'metadata', 'dependent', 'still image'];
  function topSplit(s) {
    var out = [], d = 0, cur = '';
    for (var i = 0; i < s.length; i++) { var c = s[i]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; if (c === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += c; }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  M.parse = function (log) {
    var lines = String(log || '').split('\n'), info = { container: '', duration: 0, bitrate: 0, metadata: {}, chapters: [], streams: [] };
    var input = [];
    for (var i = 0; i < lines.length; i++) { if (/^(Output #|Stream mapping:|\[out)/.test(lines[i])) break; input.push(lines[i]); }
    var ctx = null, meta = null, metaIndent = 0;
    input.forEach(function (l) {
      var m;
      if ((m = /^Input #0, (.*?), from '/.exec(l))) { info.container = m[1]; ctx = info; return; }
      if ((m = /^\s+Duration: (\d+):(\d+):([\d.]+)(?:, start: (-?[\d.]+))?(?:, bitrate: (\d+) kb\/s)?/.exec(l))) {
        info.duration = +m[1] * 3600 + +m[2] * 60 + +m[3]; info.start = m[4] ? +m[4] : 0; info.bitrate = m[5] ? +m[5] : 0; return;
      }
      if ((m = /^\s+Chapter #\d+:(\d+): start (-?[\d.]+), end (-?[\d.]+)/.exec(l))) { ctx = { start: +m[2], end: +m[3], title: '', metadata: {} }; info.chapters.push(ctx); meta = null; return; }
      if ((m = /^\s+Stream #\d+:(\d+)(?:\[0x[0-9a-f]+\])?(?:\(([^)]*)\))?: (Video|Audio|Subtitle|Attachment|Data): (.*)$/.exec(l))) {
        var rest = m[4], s = { index: +m[1], type: m[3].toLowerCase(), language: m[2] && m[2] !== 'und' ? m[2] : '', title: '', disposition: {}, metadata: {} };
        DISPOSITIONS.forEach(function (d) { var re = new RegExp('\\(' + d + '\\)'); if (re.test(rest)) { s.disposition[d.replace(/ (\w)/g, function (x, c) { return c.toUpperCase(); })] = true; } });
        rest = rest.replace(/\s*\((default|dub|original|comment|lyrics|karaoke|forced|hearing impaired|visual impaired|clean effects|attached pic|timed thumbnails|captions|descriptions|metadata|dependent|still image)\)/g, '');
        var parts = topSplit(rest);
        s.codec = (parts[0] || '').split(/[\s(]/)[0];
        s.details = rest;
        parts.slice(1).forEach(function (p) {
          var d = /^(\d+)x(\d+)/.exec(p), f = /([\d.]+) fps/.exec(p), hz = /^(\d+) Hz/.exec(p);
          if (d && !s.width) { s.width = +d[1]; s.height = +d[2]; }
          else if (f) s.fps = +f[1];
          else if (hz) s.rate = +hz[1];
          else if (/^(mono|stereo|[\d.]+(\([^)]*\))?|quad|[\d.]+ channels|\d+\.\d(\(\w+\))?)$/.test(p) && !s.channels) s.channels = p;
          else if (m[3] === 'Video' && !s.pixfmt && /^[a-z][a-z0-9_]*(\(|$)/.test(p) && !/kb\/s|tb[rnc]/.test(p)) s.pixfmt = p.split('(')[0];
          else if (m[3] === 'Audio' && !s.sampleFmt && /^(u8|s16|s32|s64|flt|dbl)p?$/.test(p)) s.sampleFmt = p;
        });
        s.cover = !!s.disposition.attachedPic;
        info.streams.push(s); ctx = s; meta = null; return;
      }
      if (/^\s+Metadata:\s*$/.test(l)) { meta = ctx ? ctx.metadata || (ctx.metadata = {}) : info.metadata; metaIndent = l.search(/\S/); return; }
      if (meta && (m = /^(\s+)(\S[^:]*?)\s*:\s?(.*)$/.exec(l)) && m[1].length > metaIndent) {
        var k = m[2].trim(), v = m[3];
        if (meta.__last && m[2].trim() === '' ) return;
        meta[k] = meta[k] !== undefined && k === meta.__lastKey ? meta[k] + '\n' + v : v;
        meta.__lastKey = k;
        return;
      }
      meta = null;
    });
    // ffmpeg prints a continued metadata value as ":" lines; tidy the helper key away
    function tidy(o) { if (o && o.__lastKey !== undefined) delete o.__lastKey; }
    tidy(info.metadata);
    info.chapters.forEach(function (c) { tidy(c.metadata); c.title = c.metadata.title || ''; });
    info.streams.forEach(function (s) {
      tidy(s.metadata);
      s.title = s.metadata.title || s.metadata.handler_name && !/Handler$/.test(s.metadata.handler_name) && s.metadata.handler_name || '';
      if (s.type === 'attachment') { s.filename = s.metadata.filename || 'attachment-' + s.index; s.mimetype = s.metadata.mimetype || 'application/octet-stream'; }
      if (!s.language && s.metadata.language) s.language = s.metadata.language;
    });
    return info;
  };

  // ------------------------------------------------------------------ how a part can be saved
  var AUDIO_AS_IS = { aac: ['m4a', 'ipod'], mp3: ['mp3', 'mp3'], opus: ['opus', 'opus'], vorbis: ['ogg', 'ogg'], flac: ['flac', 'flac'], alac: ['m4a', 'ipod'], ac3: ['ac3', 'ac3'], eac3: ['eac3', 'eac3'],
    dts: ['dts', 'dts'], truehd: ['thd', 'truehd'], mp2: ['mp2', 'mp2'], wmav2: ['wma', 'asf'], wmav1: ['wma', 'asf'], wmapro: ['wma', 'asf'], amr_nb: ['amr', 'amr'], wavpack: ['wv', 'wv'], tta: ['tta', 'tta'] };
  var VIDEO_RAW = { h264: ['h264', 'h264', 'h264_mp4toannexb'], hevc: ['hevc', 'hevc', 'hevc_mp4toannexb'], av1: ['ivf', 'ivf'], vp8: ['ivf', 'ivf'], vp9: ['ivf', 'ivf'], mpeg2video: ['m2v', 'mpeg2video'], mpeg1video: ['m1v', 'mpeg1video'], mjpeg: ['mjpeg', 'mjpeg'] };
  var MP4_VIDEO = /^(h264|hevc|av1|vp9|mpeg4|mpeg2video|mjpeg|prores)$/, WEBM_VIDEO = /^(vp8|vp9|av1)$/;
  var TEXT_SUBS = /^(subrip|srt|ass|ssa|webvtt|mov_text|text|microdvd|subviewer|subviewer1|sami|realtext|jacosub|mpl2|pjs|stl|vplayer|eia_608)$/;
  M.isTextSub = function (s) { return TEXT_SUBS.test(s.codec); };
  M.choices = function (s) {
    var c = s.codec, list = [];
    if (s.type === 'video' && s.cover) {
      var img = c === 'mjpeg' ? 'jpg' : c === 'png' ? 'png' : c === 'webp' ? 'webp' : c === 'gif' ? 'gif' : c === 'bmp' ? 'bmp' : 'png';
      list.push({ id: 'pic', label: 'Picture as it is (.' + img + ')', ext: img });
      if (img !== 'png') list.push({ id: 'pic-png', label: 'PNG picture', ext: 'png' });
      return list;
    }
    if (s.type === 'video') {
      list.push({ id: 'mkv', label: 'Video as it is, in Matroska (.mkv)', ext: 'mkv' });
      if (MP4_VIDEO.test(c)) list.push({ id: 'mp4', label: 'Video as it is, in MP4 (.mp4)', ext: 'mp4' });
      if (WEBM_VIDEO.test(c)) list.push({ id: 'webm', label: 'Video as it is, in WebM (.webm)', ext: 'webm' });
      if (VIDEO_RAW[c]) list.push({ id: 'raw', label: 'The bare stream (.' + VIDEO_RAW[c][0] + ')', ext: VIDEO_RAW[c][0] });
      list.push({ id: 'to-h264', label: 'Converted: MP4 (H.264), plays everywhere', ext: 'mp4' }, { id: 'to-vp9', label: 'Converted: WebM (VP9)', ext: 'webm' },
        { id: 'to-ffv1', label: 'Converted: lossless FFV1 (.mkv)', ext: 'mkv' }, { id: 'to-gif', label: 'Converted: animated GIF', ext: 'gif' }, { id: 'frame', label: 'One picture (the first frame, .png)', ext: 'png' });
      return list;
    }
    if (s.type === 'audio') {
      var a = AUDIO_AS_IS[c] || (/^pcm_/.test(c) ? ['wav', 'wav'] : null);
      if (a) list.push({ id: 'same', label: 'Sound as it is (.' + a[0] + ')', ext: a[0] });
      list.push({ id: 'mka', label: 'Sound as it is, in Matroska (.mka)', ext: 'mka' });
      list.push({ id: 'to-flac', label: 'Converted: FLAC (lossless)', ext: 'flac' }, { id: 'to-wav', label: 'Converted: WAV (uncompressed)', ext: 'wav' }, { id: 'to-mp3', label: 'Converted: MP3', ext: 'mp3' },
        { id: 'to-m4a', label: 'Converted: M4A (AAC)', ext: 'm4a' }, { id: 'to-opus', label: 'Converted: Opus', ext: 'opus' }, { id: 'to-ogg', label: 'Converted: Ogg Vorbis', ext: 'ogg' });
      return list;
    }
    if (s.type === 'subtitle') {
      if (TEXT_SUBS.test(c)) {
        var own = c === 'ass' || c === 'ssa' ? 'ass' : c === 'webvtt' ? 'vtt' : 'srt';
        list.push({ id: own, label: (own === 'ass' ? 'ASS subtitles with their styles' : own === 'vtt' ? 'WebVTT subtitles' : 'SRT subtitles') + ' (.' + own + ')', ext: own });
        ['srt', 'ass', 'vtt'].forEach(function (x) { if (x !== own) list.push({ id: x, label: (x === 'ass' ? 'ASS subtitles' : x === 'vtt' ? 'WebVTT subtitles' : 'SRT subtitles (plain text)') + ' (.' + x + ')', ext: x }); });
        list.push({ id: 'txt', label: 'Only the text (.txt)', ext: 'txt' });
      } else {
        if (c === 'hdmv_pgs_subtitle') list.push({ id: 'sup', label: 'Blu-ray picture subtitles as they are (.sup)', ext: 'sup' });
        list.push({ id: 'mks', label: 'Picture subtitles as they are, in Matroska (.mks)', ext: 'mks' });
      }
      return list;
    }
    if (s.type === 'attachment') return [{ id: 'file', label: 'The file as it is (' + (s.filename || 'attachment') + ')', ext: (/\.([a-z0-9]+)$/i.exec(s.filename || '') || [0, 'bin'])[1] }];
    return [{ id: 'mkv', label: 'As it is, in Matroska (.mkv)', ext: 'mkv' }];
  };

  /** FFmpeg arguments that take stream s out in the chosen way. */
  M.extract = function (s, choice, inName, outName) {
    var head = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-i', inName, '-map', '0:' + s.index], c = s.codec, a;
    var copy = ['-c', 'copy'];
    switch (choice) {
      case 'pic': return head.concat(copy, ['-frames:v', '1', '-f', 'image2', '-update', '1', '-y', outName]);
      case 'pic-png': return head.concat(['-c:v', 'png', '-frames:v', '1', '-f', 'image2', '-update', '1', '-y', outName]);
      case 'mkv': return head.concat(copy, ['-f', 'matroska', '-y', outName]);
      case 'mp4': return head.concat(copy, ['-movflags', '+faststart', '-f', 'mp4', '-y', outName]);
      case 'webm': return head.concat(copy, ['-f', 'webm', '-y', outName]);
      case 'raw': a = VIDEO_RAW[c]; return head.concat(copy, a[2] ? ['-bsf:v', a[2]] : [], ['-f', a[1], '-y', outName]);
      case 'to-h264': return head.concat(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-vf', "scale='trunc(iw/2)*2':'trunc(ih/2)*2'", '-movflags', '+faststart', '-f', 'mp4', '-y', outName]);
      case 'to-vp9': return head.concat(['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '5', '-row-mt', '0', '-crf', '30', '-b:v', '0', '-f', 'webm', '-y', outName]);
      case 'to-ffv1': return head.concat(['-c:v', 'ffv1', '-level', '3', '-f', 'matroska', '-y', outName]);
      case 'to-gif': return head.concat(['-filter_complex', '[0:' + s.index + ']split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-f', 'gif', '-y', outName]);
      case 'frame': return head.concat(['-frames:v', '1', '-c:v', 'png', '-f', 'image2', '-update', '1', '-y', outName]);
      case 'same': a = AUDIO_AS_IS[c] || ['wav', 'wav']; return head.concat(copy, ['-f', a[1], '-y', outName]);
      case 'mka': return head.concat(copy, ['-f', 'matroska', '-y', outName]);
      case 'to-flac': return head.concat(['-c:a', 'flac', '-compression_level', '8', '-f', 'flac', '-y', outName]);
      case 'to-wav': return head.concat(['-c:a', 'pcm_s16le', '-f', 'wav', '-y', outName]);
      case 'to-mp3': return head.concat(['-c:a', 'libmp3lame', '-q:a', '0', '-f', 'mp3', '-y', outName]);
      case 'to-m4a': return head.concat(['-c:a', 'aac', '-b:a', '256k', '-f', 'ipod', '-y', outName]);
      case 'to-opus': return head.concat(['-c:a', 'libopus', '-b:a', '160k', '-f', 'opus', '-y', outName]);
      case 'to-ogg': return head.concat(['-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', '-y', outName]);
      case 'srt': return head.concat(['-c:s', 'srt', '-f', 'srt', '-y', outName]);
      case 'ass': return head.concat(c === 'ass' || c === 'ssa' ? copy : ['-c:s', 'ass'], ['-f', 'ass', '-y', outName]);
      case 'vtt': return head.concat(c === 'webvtt' ? copy : ['-c:s', 'webvtt'], ['-f', 'webvtt', '-y', outName]);
      case 'txt': return head.concat(['-c:s', 'srt', '-f', 'srt', '-y', outName]);
      case 'sup': return head.concat(copy, ['-f', 'sup', '-y', outName]);
      case 'mks': return head.concat(copy, ['-f', 'matroska', '-y', outName]);
    }
    throw new Error('Unknown choice ' + choice);
  };
  /** SRT text without numbers and times: the words only. */
  M.srtToText = function (srt) {
    return srt.replace(/\r/g, '').split(/\n\n+/).map(function (b) { return b.split('\n').filter(function (l) { return l && !/^\d+$/.test(l) && !/-->/.test(l); }).join('\n').replace(/<[^>]+>/g, ''); }).filter(Boolean).join('\n\n') + '\n';
  };

  // ------------------------------------------------------------------ chapters as text
  function hms(t, ms) {
    var h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t - h * 3600 - m * 60;
    var ss = s.toFixed(ms === undefined ? 3 : ms);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + (s < 10 ? '0' : '') + ss;
  }
  M.chaptersAs = function (info, kind) {
    var ch = info.chapters;
    if (kind === 'ogm') return ch.map(function (c, i) { var n = String(i + 1).padStart(2, '0'); return 'CHAPTER' + n + '=' + hms(c.start) + '\nCHAPTER' + n + 'NAME=' + (c.title || 'Chapter ' + (i + 1)); }).join('\n') + '\n';
    if (kind === 'xml') {
      var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
      return '<?xml version="1.0"?>\n<!DOCTYPE Chapters SYSTEM "matroskachapters.dtd">\n<Chapters>\n  <EditionEntry>\n' + ch.map(function (c, i) {
        return '    <ChapterAtom>\n      <ChapterTimeStart>' + hms(c.start, 9) + '</ChapterTimeStart>\n' + (c.end ? '      <ChapterTimeEnd>' + hms(c.end, 9) + '</ChapterTimeEnd>\n' : '') +
          '      <ChapterDisplay>\n        <ChapterString>' + esc(c.title || 'Chapter ' + (i + 1)) + '</ChapterString>\n      </ChapterDisplay>\n    </ChapterAtom>\n';
      }).join('') + '  </EditionEntry>\n</Chapters>\n';
    }
    if (kind === 'ffmetadata') return ';FFMETADATA1\n' + ch.map(function (c) { return '[CHAPTER]\nTIMEBASE=1/1000\nSTART=' + Math.round(c.start * 1000) + '\nEND=' + Math.round(c.end * 1000) + '\ntitle=' + (c.title || '').replace(/([=;#\\\n])/g, '\\$1'); }).join('\n') + '\n';
    if (kind === 'cue') return 'FILE "' + (info.name || 'file') + '" WAVE\n' + ch.map(function (c, i) {
      var f = Math.floor(c.start * 75 + 1e-6), mm = Math.floor(f / 4500), ss = Math.floor(f % 4500 / 75), ff = f % 75;
      return '  TRACK ' + String(i + 1).padStart(2, '0') + ' AUDIO\n    TITLE "' + (c.title || 'Chapter ' + (i + 1)).replace(/"/g, "'") + '"\n    INDEX 01 ' + [mm, ss, ff].map(function (x) { return String(x).padStart(2, '0'); }).join(':');
    }).join('\n') + '\n';
    return JSON.stringify(ch.map(function (c) { return { start: c.start, end: c.end, title: c.title }; }), null, 2) + '\n';
  };

  // ------------------------------------------------------------------ putting parts together
  /**
   * plan = { inputs: [name in FFmpeg's file system], container: 'mkv' | 'mp4' | 'webm' | 'mov',
   *          tracks: [{ input, stream (index), type, codec, title, language, flags: { default, forced,
   *                     comment, hearingImpaired, visualImpaired, original, lyrics }, delay (s), encode: [args] }],
   *          attachments: [{ name (in FFmpeg's file system), filename, mime }], chaptersFrom (input or -1), chaptersDelay (s),
   *          metadataFrom (input or -1), title, out }
   * A track with a delay gets its own input (the same file again, shifted).
   */
  M.merge = function (plan) {
    var args = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5'], inputs = [], maps = [];
    var inputOf = function (name, delay) {
      var key = name + '|' + (delay || 0);
      for (var i = 0; i < inputs.length; i++) if (inputs[i].key === key) return i;
      inputs.push({ key: key, name: name, delay: delay || 0 });
      return inputs.length - 1;
    };
    plan.tracks.forEach(function (t) { t.__in = inputOf(plan.inputs[t.input], t.delay); });
    // chapters move with the video when it is placed later (plan.chaptersDelay)
    var chaptersIn = plan.chaptersFrom >= 0 ? inputOf(plan.inputs[plan.chaptersFrom], plan.chaptersDelay || 0) : -1;
    var metaIn = plan.metadataFrom >= 0 ? inputOf(plan.inputs[plan.metadataFrom], 0) : -1;
    inputs.forEach(function (i) { if (i.delay) args.push('-itsoffset', String(i.delay)); args.push('-i', i.name); });
    var subsCodec = plan.container === 'mp4' || plan.container === 'mov' ? 'mov_text' : plan.container === 'webm' ? 'webvtt' : null;
    plan.tracks.forEach(function (t, k) {
      maps.push('-map', t.__in + ':' + t.stream);
      if (t.encode && t.encode.length) maps.push.apply(maps, t.encode.map(function (x) { return x.replace(/\{k\}/g, String(k)); }));
      else if (t.type === 'subtitle' && subsCodec && !(subsCodec === 'webvtt' && t.codec === 'webvtt') && !(subsCodec === 'mov_text' && t.codec === 'mov_text')) maps.push('-c:' + k, subsCodec);
      else maps.push('-c:' + k, 'copy');
      maps.push('-metadata:s:' + k, 'title=' + (t.title || ''));
      maps.push('-metadata:s:' + k, 'language=' + (t.language || 'und'));
      var f = t.flags || {}, d = [];
      ['default', 'forced', 'comment', 'original', 'lyrics', 'karaoke', 'dub', 'captions', 'descriptions'].forEach(function (x) { if (f[x]) d.push(x); });
      if (f.hearingImpaired) d.push('hearing_impaired');
      if (f.visualImpaired) d.push('visual_impaired');
      maps.push('-disposition:' + k, d.length ? d.join('+') : '0');
    });
    args = args.concat(maps);
    (plan.attachments || []).forEach(function (a, i) {
      if (plan.container !== 'mkv') return;
      args.push('-attach', a.name, '-metadata:s:t:' + i, 'mimetype=' + (a.mime || 'application/octet-stream'), '-metadata:s:t:' + i, 'filename=' + (a.filename || a.name));
    });
    args.push('-map_chapters', String(chaptersIn), '-map_metadata', String(metaIn));
    if (plan.title !== undefined) args.push('-metadata', 'title=' + plan.title);
    var muxer = { mkv: 'matroska', mp4: 'mp4', webm: 'webm', mov: 'mov' }[plan.container] || 'matroska';
    if (muxer === 'mp4' || muxer === 'mov') args.push('-movflags', '+faststart');
    args.push('-max_interleave_delta', '0', '-f', muxer, '-y', plan.out);
    return { args: args, out: plan.out };
  };

  // ------------------------------------------------------------------ lossless choices for .bmmf
  /** Lossless video codecs tried on a sample; the smallest is used (all decode to identical frames). */
  M.LOSSLESS_VIDEO = [
    { id: 'ffv1', label: 'FFV1', args: ['-c:v', 'ffv1', '-level', '3', '-coder', 'range_tab', '-context', '1', '-g', '1', '-slicecrc', '1'] },
    { id: 'x264', label: 'H.264 lossless', args: ['-c:v', 'libx264', '-qp', '0', '-preset', 'slower'], pix: /^(yuv420p|yuv422p|yuv444p|yuvj420p|yuvj422p|yuvj444p|gray|nv12|yuv420p10le|yuv422p10le|yuv444p10le)$/ },
    { id: 'vp9', label: 'VP9 lossless', args: ['-c:v', 'libvpx-vp9', '-lossless', '1', '-deadline', 'good', '-cpu-used', '1', '-row-mt', '0'], pix: /^(yuv420p|yuv422p|yuv440p|yuv444p|gbrp|yuv420p10le|yuv444p10le)$/ }
  ];
  M.LOSSLESS_AUDIO = [
    { id: 'flac', label: 'FLAC', args: ['-c:a', 'flac', '-compression_level', '12', '-exact_rice_parameters', '1'] },
    { id: 'wavpack', label: 'WavPack', args: ['-c:a', 'wavpack', '-compression_level', '8', '-joint_stereo', 'auto'] },
    { id: 'tta', label: 'TTA', args: ['-c:a', 'tta'] }
  ];
  /** Codecs that already compress without loss, and uncompressed ones: worth packing better. */
  M.packableVideo = function (codec) { return /^(rawvideo|v210|v410|r210|r10k|ayuv|y41p|yuv4|bmp|ppm|qtrle|png|huffyuv|ffvhuff|utvideo|magicyuv|ffv1|zmbv|tiff|targa|sgi)$/.test(codec); };
  M.packableAudio = function (codec) { return /^(pcm_\w+|flac|alac|wavpack|tta|ape|truehd|mlp|s302m)$/.test(codec); };

  M.hms = hms;
  root.Media = M;
})(typeof self !== 'undefined' ? self : this);
