/*!
 * BloodExtractor media: what is inside a video or sound file (as FFmpeg reports it), the formats
 * each part can be saved in, and the FFmpeg commands that take parts out or put them together.
 * Licensed GPL-2.0-only.
 *
 *   Media.parse(log) -> { container, duration, bitrate, metadata, chapters: [{ start, end, title }],
 *       streams: [{ index, type: 'video' | 'audio' | 'subtitle' | 'attachment' | 'data', codec, details,
 *                   language, title, disposition: { default, forced, comment, ... }, metadata, width, height,
 *                   fps, rate, channels, sampleFmt, bits (8 to 32; none for floating point), cover, filename,
 *                   mimetype }] }
 *   Media.describe(stream) -> { title, detail }           what a list says about it; Media.language('eng') -> 'English'
 *   Media.listed(info) -> the streams worth listing: no attachments (they have rows of their own), and not the
 *                   track in which an MP4 keeps the chapters it lists anyway
 *   Media.choices(stream) -> [{ id, label, ext, type, keep, mixed }]   the first one keeps the part exactly as it is
 *       type: the file type it gives, the same word whatever the stream is ('ac3' for an AC-3 track kept as it
 *       is and for any other converted to it); keep: not encoded again; mixed: down to 5.1
 *   Media.choiceFor(stream, type) -> id | null            the choice that gives this type ('asis': the first one)
 *   Media.typesFor(streams) -> [{ id: type, label }]      what several streams of one kind can be saved as
 *   Media.channelCount(stream), Media.wavCodec(stream), Media.codecName(codec), Media.inMatroska(codec), Media.vorbisLayouts(stream)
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
          else if (/^(mono|stereo|downmix|[\d.]+(\([^)]*\))?|quad(\(side\))?|hexagonal|octagonal|[\d.]+ channels|\d+\.\d(\(\w+\))?)$/.test(p) && !s.channels) s.channels = p;
          else if (m[3] === 'Video' && !s.pixfmt && /^[a-z][a-z0-9_]*(\(|$)/.test(p) && !/kb\/s|tb[rnc]/.test(p)) s.pixfmt = p.split('(')[0];
          else if (m[3] === 'Audio' && !s.sampleFmt && (d = /^(u8|s16|s32|s64|flt|dbl)(p?)(?: \((\d+) bit\))?$/.exec(p))) {
            // "s32 (24 bit)": 24-bit sound, which FFmpeg keeps in 32
            s.sampleFmt = d[1] + d[2];
            if (d[3] || /^[us]\d/.test(d[1])) s.bits = d[3] ? +d[3] : +d[1].slice(1);
          }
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

  M.listed = function (info) {
    return info.streams.filter(function (s) { return s.type !== 'attachment' && !(s.type === 'data' && info.chapters.length && /^bin_data \(text \//.test(s.details)); });
  };

  // ------------------------------------------------------------------ what it is called
  var LANG = { eng: 'English', deu: 'German', ger: 'German', fra: 'French', fre: 'French', spa: 'Spanish', ita: 'Italian', jpn: 'Japanese', zho: 'Chinese', chi: 'Chinese', rus: 'Russian', por: 'Portuguese', nld: 'Dutch', dut: 'Dutch', swe: 'Swedish', dan: 'Danish', nor: 'Norwegian', fin: 'Finnish', pol: 'Polish', kor: 'Korean', ara: 'Arabic', tur: 'Turkish', hin: 'Hindi' };
  M.language = function (code) { return LANG[code] || code || ''; };
  /** A stream in words: { title: 'Sound: Commentary · English', detail: 'ac3 · 48000 Hz · 5.1(side)' } */
  M.describe = function (s) {
    var kind = s.type === 'video' ? (s.cover ? 'Cover picture' : 'Video') : s.type === 'audio' ? 'Sound' : s.type === 'subtitle' ? 'Subtitles' : s.type === 'attachment' ? 'Attachment' : 'Data';
    var bits = [s.codec];
    if (s.width) bits.push(s.width + ' × ' + s.height);
    if (s.fps && !s.cover) bits.push(Math.round(s.fps * 100) / 100 + ' fps');
    if (s.rate) bits.push(s.rate + ' Hz');
    if (s.channels) bits.push(s.channels);
    return { title: kind + (s.title ? ': ' + s.title : '') + (s.language ? ' · ' + M.language(s.language) : ''), detail: bits.filter(Boolean).join(' · ') };
  };

  // ------------------------------------------------------------------ how a part can be saved
  var AUDIO_AS_IS = { aac: ['m4a', 'ipod'], mp3: ['mp3', 'mp3'], opus: ['opus', 'opus'], vorbis: ['ogg', 'ogg'], flac: ['flac', 'flac'], alac: ['m4a', 'ipod'], ac3: ['ac3', 'ac3'], eac3: ['eac3', 'eac3'],
    dts: ['dts', 'dts'], truehd: ['thd', 'truehd'], mp2: ['mp2', 'mp2'], wmav2: ['wma', 'asf'], wmav1: ['wma', 'asf'], wmapro: ['wma', 'asf'], amr_nb: ['amr', 'amr'], wavpack: ['wv', 'wv'], tta: ['tta', 'tta'] };
  var VIDEO_RAW = { h264: ['h264', 'h264', 'h264_mp4toannexb'], hevc: ['hevc', 'hevc', 'hevc_mp4toannexb'], av1: ['ivf', 'ivf'], vp8: ['ivf', 'ivf'], vp9: ['ivf', 'ivf'], mpeg2video: ['m2v', 'mpeg2video'], mpeg1video: ['m1v', 'mpeg1video'], mjpeg: ['mjpeg', 'mjpeg'] };
  var MP4_VIDEO = /^(h264|hevc|av1|vp9|mpeg4|mpeg2video|mjpeg|prores)$/, WEBM_VIDEO = /^(vp8|vp9|av1)$/;
  var TEXT_SUBS = /^(subrip|srt|ass|ssa|webvtt|mov_text|text|microdvd|subviewer|subviewer1|sami|realtext|jacosub|mpl2|pjs|stl|vplayer|eia_608)$/;
  var PICTURE = { mjpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', bmp: 'bmp' };
  M.isTextSub = function (s) { return TEXT_SUBS.test(s.codec); };

  // Uncompressed sound, and what of it .wav and Matroska hold as it is; the rest (Blu-rays, broadcasts, some QuickTime
  // files) becomes the same samples in the usual order
  var PCM = /^(pcm_\w+|s302m)$/, WAV_HOLDS = /^pcm_(u8|s16le|s24le|s32le|f32le|f64le|alaw|mulaw)$/, MKA_HOLDS = /^pcm_(u8|s(16|24|32)(le|be)|f(32|64)le|alaw|mulaw)$/;
  function lossless(codec) { return M.packableAudio(codec) || /^(shorten|tak|mp4als|wmalossless|ralf)$/.test(codec); }
  function floating(s) { return lossless(s.codec) && /^(flt|dbl)/.test(s.sampleFmt || ''); }
  // The sound types that are made here, in the order they are offered; their endings are the types themselves.
  // most: the channels FFmpeg's writer stops at, more are mixed down.
  var SOUND = [
    { type: 'flac', name: 'FLAC', note: 'lossless' }, { type: 'wav', name: 'WAV', note: 'uncompressed' }, { type: 'thd', name: 'TrueHD', note: 'lossless', most: 6 },
    { type: 'ac3', name: 'AC-3, Dolby Digital', most: 6 }, { type: 'eac3', name: 'E-AC-3, Dolby Digital Plus', most: 6 }, { type: 'ec3', name: 'E-AC-3, Dolby Digital Plus', most: 6 },
    { type: 'dts', name: 'DTS', most: 6 }, { type: 'mp3', name: 'MP3' }, { type: 'm4a', name: 'AAC' }, { type: 'opus', name: 'Opus' }, { type: 'ogg', name: 'Ogg Vorbis' }
  ];
  var THD_RATES = [44100, 48000, 88200, 96000, 176400, 192000];

  M.channelCount = function (s) {
    var c = String(s.channels || ''), m;
    if ((m = /^(\d+) channels/.exec(c))) return +m[1];
    if ((m = /^(\d+)\.(\d+)/.exec(c))) return +m[1] + +m[2];
    return { mono: 1, stereo: 2, downmix: 2, quad: 4, hexagonal: 6, octagonal: 8 }[c.replace(/\(.*$/, '')] || 0;
  };
  /** The sound inside a .wav that loses nothing of a stream; 16 bits for what was compressed with loss. */
  M.wavCodec = function (s) {
    if (floating(s)) return /^dbl/.test(s.sampleFmt) ? 'pcm_f64le' : 'pcm_f32le';
    // DTS is lossless only as Master Audio, which FFmpeg hands over in whole numbers
    if (!lossless(s.codec) && !(s.codec === 'dts' && s.bits)) return 'pcm_s16le';
    return s.bits > 24 ? 'pcm_s32le' : s.bits > 16 ? 'pcm_s24le' : s.bits === 8 ? 'pcm_u8' : 'pcm_s16le';
  };
  var NAMES = { ac3: 'AC-3', eac3: 'E-AC-3', dts: 'DTS', truehd: 'TrueHD', mlp: 'MLP', flac: 'FLAC', alac: 'ALAC', aac: 'AAC', mp3: 'MP3', mp2: 'MP2', opus: 'Opus', vorbis: 'Vorbis', wavpack: 'WavPack', tta: 'TTA', wmav1: 'Windows Media sound', wmav2: 'Windows Media sound', wmapro: 'Windows Media sound' };
  /** Matroska can hold a sound as it is; otherwise Media.wavCodec has the same samples in a form it takes. */
  M.inMatroska = function (codec) { return !PCM.test(codec) || MKA_HOLDS.test(codec); };
  M.codecName = function (codec) { return PCM.test(codec) ? 'uncompressed sound' : NAMES[codec] || codec; };

  /** The type a sound stream is already: ALAC shares .m4a with AAC but is not what "AAC (.m4a)" promises. */
  function ownSound(s) { return PCM.test(s.codec) ? ['wav', 'wav', 'wav'] : AUDIO_AS_IS[s.codec] ? AUDIO_AS_IS[s.codec].slice(0, 2).concat(s.codec === 'alac' ? 'alac' : AUDIO_AS_IS[s.codec][0]) : null; }
  function soundLabel(t, s) {
    var over = !!(s && t.most && M.channelCount(s) > t.most), note = t.note;
    // FLAC and TrueHD hold 24 bits, TrueHD only the usual rates
    if (note === 'lossless' && s && (over || s.bits > 24 || floating(s) || (t.type === 'thd' && s.rate && THD_RATES.indexOf(s.rate) < 0))) note = '';
    return t.name + ' (.' + t.type + (note ? ', ' + note : '') + ')' + (over ? ', mixed down to 5.1' : '');
  }

  M.choices = function (s) {
    var c = s.codec, list = [];
    function add(id, label, ext, type, keep) { list.push({ id: id, label: label, ext: ext, type: type, keep: !!keep, mixed: false }); return list[list.length - 1]; }
    if (s.type === 'video' && s.cover) {
      var img = PICTURE[c] || 'png';
      add('pic', 'Picture as it is (.' + img + ')', img, img, true);
      if (img !== 'png') add('pic-png', 'PNG picture (.png)', 'png', 'png');
      if (img !== 'jpg') add('pic-jpg', 'JPEG picture (.jpg)', 'jpg', 'jpg');
      return list;
    }
    if (s.type === 'video') {
      add('mkv', 'Video as it is, in Matroska (.mkv)', 'mkv', 'mkv', true);
      if (MP4_VIDEO.test(c)) add('mp4', 'Video as it is, in MP4 (.mp4)', 'mp4', 'mp4', true);
      if (WEBM_VIDEO.test(c)) add('webm', 'Video as it is, in WebM (.webm)', 'webm', 'webm', true);
      if (VIDEO_RAW[c]) add('raw', 'The bare stream (.' + VIDEO_RAW[c][0] + ')', VIDEO_RAW[c][0], 'raw', true);
      add('to-h264', 'Converted: MP4 (H.264), plays everywhere', 'mp4', 'h264');
      add('to-vp9', 'Converted: WebM (VP9)', 'webm', 'vp9');
      add('to-ffv1', 'Converted: lossless FFV1 (.mkv)', 'mkv', 'ffv1');
      add('to-gif', 'Converted: animated GIF', 'gif', 'gif');
      add('frame', 'One picture (the first frame, .png)', 'png', 'frame');
      return list;
    }
    if (s.type === 'audio') {
      var own = ownSound(s);
      if (own) add('same', 'Sound as it is (.' + own[0] + ')', own[0], own[2], true);
      if (c === 'eac3') add('same-ec3', 'Sound as it is (.ec3)', 'ec3', 'ec3', true);
      add('mka', 'Sound as it is, in Matroska (.mka)', 'mka', 'mka', true);
      SOUND.forEach(function (t) {
        if (list.some(function (x) { return x.type === t.type; })) return;
        add('to-' + t.type, 'Converted: ' + soundLabel(t, s), t.type, t.type).mixed = !!t.most && M.channelCount(s) > t.most;
      });
      return list;
    }
    if (s.type === 'subtitle') {
      if (TEXT_SUBS.test(c)) {
        var kind = c === 'ass' || c === 'ssa' ? 'ass' : c === 'webvtt' ? 'vtt' : 'srt';
        add(kind, (kind === 'ass' ? 'ASS subtitles with their styles' : kind === 'vtt' ? 'WebVTT subtitles' : 'SRT subtitles') + ' (.' + kind + ')', kind, kind, true);
        ['srt', 'ass', 'vtt'].forEach(function (x) { if (x !== kind) add(x, (x === 'ass' ? 'ASS subtitles' : x === 'vtt' ? 'WebVTT subtitles' : 'SRT subtitles (plain text)') + ' (.' + x + ')', x, x); });
        add('txt', 'Only the text (.txt)', 'txt', 'txt');
      } else {
        if (c === 'hdmv_pgs_subtitle') add('sup', 'Blu-ray picture subtitles as they are (.sup)', 'sup', 'sup', true);
        add('mks', 'Picture subtitles as they are, in Matroska (.mks)', 'mks', 'mks', true);
      }
      return list;
    }
    if (s.type === 'attachment') { add('file', 'The file as it is (' + (s.filename || 'attachment') + ')', (/\.([a-z0-9]+)$/i.exec(s.filename || '') || [0, 'bin'])[1], 'file', true); return list; }
    add('data', 'The data as it is (.bin)', 'bin', 'data', true);
    return list;
  };

  M.choiceFor = function (s, type) {
    var list = M.choices(s);
    function of(t) { return list.filter(function (c) { return c.type === t; })[0]; }
    // a video MP4 or WebM cannot hold as it is becomes one of the kind they are made for
    var hit = type === 'asis' ? list[0] : of(type) || (s.type === 'video' && !s.cover ? of({ mp4: 'h264', webm: 'vp9' }[type]) : null);
    return hit ? hit.id : null;
  };

  M.typesFor = function (streams) {
    var first = streams[0], video = first.type === 'video' && !first.cover, lists = streams.map(M.choices), out = [];
    var order = video ? ['mkv', 'mp4', 'webm', 'raw', 'h264', 'vp9', 'ffv1', 'gif', 'frame'] : first.type === 'video' ? ['png', 'jpg']
      : first.type === 'audio' ? ['mka'].concat(SOUND.map(function (t) { return t.type; })) : first.type === 'subtitle' ? ['srt', 'ass', 'vtt', 'txt', 'sup', 'mks'] : [];
    function endings(pick) { return lists.map(pick).map(function (c) { return '.' + c.ext; }).filter(function (x, i, all) { return all.indexOf(x) === i; }); }
    if (!video) {
      var own = endings(function (l) { return l[0]; });
      out.push({ id: 'asis', label: own.length > 1 ? 'Each as it is (' + own.join(', ') + ')' : lists[0][0].label });
    }
    order.forEach(function (type) {
      var hits = lists.map(function (l) { return l.filter(function (c) { return c.type === type; })[0]; }), can = hits.filter(Boolean);
      // not what all of them are already; and what keeps each stream in its own form only when all of them have it
      if (!can.length || (!video && lists.every(function (l) { return l[0].type === type; })) || (/^(raw|sup|mks)$/.test(type) && can.length < lists.length)) return;
      var t = first.type === 'audio' && SOUND.filter(function (x) { return x.type === type; })[0], ends = type === 'raw' ? endings(function (l) { return l.filter(function (c) { return c.type === 'raw'; })[0]; }) : [];
      out.push({ id: type, label: t ? soundLabel(t) : ends.length > 1 ? 'The bare streams (' + ends.join(', ') + ')' : can[0].label });
    });
    return out;
  };

  // 7.1 and 6.1 down to 5.1 with every channel at its own level (FFmpeg's own mix makes all of it 4.6 dB quieter)
  var TO_51 = {
    '7.1': 'pan=5.1(side)|FL=FL|FR=FR|FC=FC|LFE=LFE|SL=0.707*SL+0.707*BL|SR=0.707*SR+0.707*BR',
    '6.1': 'pan=5.1(side)|FL=FL|FR=FR|FC=FC|LFE=LFE|SL=0.707*SL+0.5*BC|SR=0.707*SR+0.5*BC'
  };
  // TrueHD's writer knows stereo, 5.0 and 5.1, Opus and Ogg have no 2.1 or 3.1: such sound goes into the next layout
  // unmixed, and the channels it does not have stay silent
  var IN_51 = { '2.1': 'pan=5.1|FL=FL|FR=FR|LFE=LFE', '3.1': 'pan=5.1|FL=FL|FR=FR|FC=FC|LFE=LFE' };
  var THD_PLACE = { mono: 'pan=stereo|c0=c0|c1=c0', '2.1': IN_51['2.1'], '3.1': IN_51['3.1'], '3.0': 'pan=5.0|FL=FL|FR=FR|FC=FC', quad: 'pan=5.0|FL=FL|FR=FR|BL=BL|BR=BR', 'quad(side)': 'pan=5.0|FL=FL|FR=FR|BL=SL|BR=SR' };
  // The filter DTS has for its bass channel softens it, more the higher it goes, once in writing and once in every
  // player: made this much louder before (dB at Hz, for 48 kHz) it comes out level.
  var DTS_BASS = 'entry(0,0);entry(20,0.3);entry(30,0.7);entry(40,1.27);entry(55,2.36);entry(70,3.85);entry(80,5.05);entry(90,6.37);entry(100,7.89);entry(110,9.58);entry(120,11.45);entry(150,11.45);entry(200,0)';

  function thdFilter(s) {
    var to = THD_RATES.filter(function (r) { return r >= s.rate; })[0] || 192000;
    // it names the surrounds of 5.1 "back": under any other name FFmpeg converts once more, and rounds
    var mix = TO_51[s.channels] && TO_51[s.channels].replace('5.1(side)', '5.1').replace('|SL=', '|BL=').replace('|SR=', '|BR=');
    return [M.channelCount(s) === 1 ? THD_PLACE.mono : THD_PLACE[s.channels] || mix, s.rate && to !== s.rate ? 'aresample=' + to : '',
      'aformat=sample_fmts=s32:channel_layouts=stereo|5.0|5.1'].filter(Boolean).join(',');
  }
  function dtsFilter(s) {
    var rate = !s.rate || /^(32000|44100|48000)$/.test(s.rate) ? s.rate || 48000 : s.rate % 11025 ? 48000 : 44100, resample = s.rate && rate !== s.rate ? 'aresample=' + rate : '';
    if (!TO_51[s.channels] && !/^5\.1/.test(s.channels || '')) return resample;
    // the bass channel alone goes through the filter and is joined to the others again, which stay untouched
    return ['asetpts=PTS-STARTPTS', TO_51[s.channels], resample, 'aformat=sample_fmts=s32:channel_layouts=5.1(side)', 'asplit=2[a][b];[b]pan=mono|c0=c3',
      "firequalizer=zero_phase=on:delay=0.08:accuracy=4:gain_entry='" + DTS_BASS + "':gain='cubic_interpolate(f*48000/" + rate + ")'", 'atrim=start=0',
      'aformat=sample_fmts=s32:channel_layouts=mono[l];[a][l]amerge=inputs=2', 'pan=5.1(side)|c0=c0|c1=c1|c2=c2|c3=c6|c4=c4|c5=c5'].filter(Boolean).join(',');
  }
  /** Opus and Ogg Vorbis know these layouts only: 5.1 with its surrounds at the side (AC-3, DTS) is refused as it is. */
  M.vorbisLayouts = function (s) { return (IN_51[s.channels] ? IN_51[s.channels] + ',' : '') + 'aformat=channel_layouts=mono|stereo|3.0|quad|5.0|5.1|6.1|7.1'; };
  function af(filter) { return filter ? ['-af', filter] : []; }
  function kbps(s, one, two, more) { var n = M.channelCount(s); return (n === 1 ? one : n > 2 ? more : two) + 'k'; }

  /** FFmpeg arguments that take stream s out in the chosen way. TrueHD also writes outName + '.md5', a hash of the
   *  sound handed to its writer: Media.proof reads the file back, js/take.js compares the two. */
  M.extract = function (s, choice, inName, outName) {
    var head = ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-i', inName, '-map', '0:' + s.index], c = s.codec, a;
    var copy = ['-c', 'copy'];
    switch (choice) {
      case 'pic': return head.concat(PICTURE[c] ? copy : ['-c:v', 'png'], ['-frames:v', '1', '-f', 'image2', '-update', '1', '-y', outName]);
      case 'pic-jpg': return head.concat(['-c:v', 'mjpeg', '-q:v', '2', '-frames:v', '1', '-f', 'image2', '-update', '1', '-y', outName]);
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
      case 'same': return head.concat(PCM.test(c) && !WAV_HOLDS.test(c) ? ['-c:a', M.wavCodec(s)] : copy, ['-f', ownSound(s)[1], '-y', outName]);
      case 'same-ec3': return head.concat(copy, ['-f', 'eac3', '-y', outName]);
      case 'mka': return head.concat(M.inMatroska(c) ? copy : ['-c:a', M.wavCodec(s)], ['-f', 'matroska', '-y', outName]);
      case 'to-flac': return head.concat(['-c:a', 'flac', '-compression_level', '8', '-f', 'flac', '-y', outName]);
      case 'to-wav': return head.concat(['-c:a', M.wavCodec(s), '-f', 'wav', '-y', outName]);
      case 'to-thd': a = af(thdFilter(s)); return head.concat(a, ['-c:a', 'truehd', '-strict', '-2', '-f', 'truehd', '-y', outName, '-map', '0:' + s.index], a, ['-c:a', 'pcm_s24le', '-f', 'md5', '-y', outName + '.md5']);
      case 'to-ac3': return head.concat(af(TO_51[s.channels]), ['-c:a', 'ac3', '-b:a', kbps(s, 192, 320, 640), '-f', 'ac3', '-y', outName]);
      case 'to-eac3': case 'to-ec3': return head.concat(af(TO_51[s.channels]), ['-c:a', 'eac3', '-b:a', kbps(s, 192, 384, s.rate && s.rate < 44100 ? 640 : 768), '-f', 'eac3', '-y', outName]);
      case 'to-dts': return head.concat(af(dtsFilter(s)), ['-c:a', 'dca', '-strict', '-2', '-b:a', kbps(s, 384, 768, 1509), '-f', 'dts', '-y', outName]);
      case 'to-mp3': return head.concat(['-c:a', 'libmp3lame', '-q:a', '0', '-f', 'mp3', '-y', outName]);
      case 'to-m4a': return head.concat(['-c:a', 'aac', '-b:a', '256k', '-f', 'ipod', '-y', outName]);
      case 'to-opus': return head.concat(['-af', M.vorbisLayouts(s), '-c:a', 'libopus', '-b:a', kbps(s, 160, 160, 320), '-f', 'opus', '-y', outName]);
      case 'to-ogg': return head.concat(['-af', M.vorbisLayouts(s), '-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg', '-y', outName]);
      case 'srt': return head.concat(['-c:s', 'srt', '-f', 'srt', '-y', outName]);
      case 'ass': return head.concat(c === 'ass' || c === 'ssa' ? copy : ['-c:s', 'ass'], ['-f', 'ass', '-y', outName]);
      case 'vtt': return head.concat(c === 'webvtt' ? copy : ['-c:s', 'webvtt'], ['-f', 'webvtt', '-y', outName]);
      case 'txt': return head.concat(['-c:s', 'srt', '-f', 'srt', '-y', outName]);
      case 'data': return head.concat(copy, ['-f', 'data', '-y', outName]);
      case 'sup': return head.concat(copy, ['-f', 'sup', '-y', outName]);
      case 'mks': return head.concat(copy, ['-f', 'matroska', '-y', outName]);
    }
    throw new Error('Unknown choice ' + choice);
  };
  /** FFmpeg arguments that hash the sound in a TrueHD file, for the comparison with what Media.extract hashed. */
  M.proof = function (name, out) { return ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', '-f', 'truehd', '-i', name, '-map', '0:0', '-af', 'aformat=sample_fmts=s32', '-c:a', 'pcm_s24le', '-f', 'md5', '-y', out]; };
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
