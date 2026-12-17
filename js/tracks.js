/*!
 * BleedingGallery tracks: what a video or sound file holds (every picture, sound and subtitle
 * track, chapters, fonts, tags) and the choices about them in the options panel: the sound track,
 * the picture track, subtitles (inside the file, in a file next to it or any file chosen) and their
 * size, chapters to jump to. For the system's player, a reader (js/video-worker.js) takes the
 * subtitles out of the file a little ahead of where it plays. Licensed GPL-2.0-only.
 *
 *   Tracks.reader({ url, blob, size }) -> { ready (Promise of info), track(i), attachment(i),
 *                                           follow(t), seek(t), readAll(), destroy() }
 *   Tracks.panel(panel, ctl) -> { pick(choice) }   ctl: see below
 *   Tracks.language(code), Tracks.label(stream)
 */
(function (root) {
  'use strict';
  var T = {};
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function clock(t) { t = Math.max(0, Math.floor(t || 0)); var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s; }

  // ------------------------------------------------------------------ names
  var TWO = { ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', chi: 'zh', zho: 'zh', dut: 'nl', nld: 'nl', cze: 'cs', ces: 'cs', gre: 'el', ell: 'el', per: 'fa', fas: 'fa', rum: 'ro', ron: 'ro', slo: 'sk', slk: 'sk', wel: 'cy', cym: 'cy', arm: 'hy', hye: 'hy', baq: 'eu', eus: 'eu', geo: 'ka', kat: 'ka', ice: 'is', isl: 'is', mac: 'mk', mkd: 'mk', mao: 'mi', mri: 'mi', may: 'ms', msa: 'ms', bur: 'my', mya: 'my', tib: 'bo', bod: 'bo', alb: 'sq', sqi: 'sq',
    eng: 'en', spa: 'es', ita: 'it', jpn: 'ja', kor: 'ko', rus: 'ru', por: 'pt', swe: 'sv', dan: 'da', nor: 'no', nob: 'nb', nno: 'nn', fin: 'fi', pol: 'pl', tur: 'tr', ara: 'ar', heb: 'he', hin: 'hi', hun: 'hu', ukr: 'uk', vie: 'vi', tha: 'th', ind: 'id', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', est: 'et', lav: 'lv', lit: 'lt', cat: 'ca', glg: 'gl', lat: 'la', tam: 'ta', tel: 'te', ben: 'bn', urd: 'ur', tgl: 'tl', afr: 'af', swa: 'sw', kaz: 'kk', bel: 'be', aze: 'az', uzb: 'uz', mon: 'mn', khm: 'km', lao: 'lo', nep: 'ne', sin: 'si', amh: 'am', yor: 'yo', zul: 'zu', xho: 'xh', gle: 'ga', gla: 'gd', bos: 'bs', mlt: 'mt', ltz: 'lb', epo: 'eo' };
  var names = null;
  /** "German" for deu, ger, de, de-AT …; '' for none or undetermined. */
  T.language = function (code) {
    if (!code) return '';
    var c = String(code).trim().toLowerCase();
    if (!c || c === 'und' || c === 'zxx' || c === 'mis' || c === 'mul') return c === 'mul' ? 'several languages' : '';
    var two = TWO[c] || c;
    try {
      if (!names && root.Intl && Intl.DisplayNames) names = new Intl.DisplayNames(['en'], { type: 'language' });
      var n = names && names.of(two);
      if (n && n.toLowerCase() !== two) return n;
    } catch (e) { /* not a language code Intl knows */ }
    return code;
  };
  var CODECS = { subrip: 'SRT', srt: 'SRT', ass: 'ASS', ssa: 'SSA', webvtt: 'WebVTT', mov_text: 'MP4 text', hdmv_pgs_subtitle: 'Blu-ray pictures', dvd_subtitle: 'DVD pictures', dvb_subtitle: 'DVB pictures', xsub: 'XSUB pictures', text: 'text',
    ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD', mlp: 'MLP', aac: 'AAC', mp3: 'MP3', mp2: 'MP2', flac: 'FLAC', opus: 'Opus', vorbis: 'Vorbis', alac: 'Apple Lossless', wavpack: 'WavPack', ape: "Monkey's Audio", tta: 'TTA',
    h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1', ffv1: 'FFV1', prores: 'ProRes' };
  function channels(n) { return !n ? '' : n === 1 ? 'mono' : n === 2 ? 'stereo' : n === 6 ? '5.1' : n === 8 ? '7.1' : n + ' channels'; }
  /** A track's name for menus: language, its own name, what kind it is. */
  T.label = function (s, n) {
    var lang = T.language(s.language), f = s.flags || {}, bits = [];
    if (s.kind === 'sound') {
      bits.push(CODECS[s.codec] || String(s.codec || '').toUpperCase());
      if (channels(s.channels)) bits.push(channels(s.channels));
      if (f.comment) bits.push('commentary');
      if (f.visualImpaired || f.descriptions) bits.push('audio description');
      if (f.original) bits.push('original');
      if (f.dub) bits.push('dubbed');
      if (s.stem) bits.push(s.stem);
    } else if (s.kind === 'subtitles') {
      if (f.forced) bits.push('forced');
      if (f.hearingImpaired || f.captions) bits.push('for the hard of hearing');
      if (f.lyrics) bits.push('lyrics');
      if (f.comment) bits.push('commentary');
      bits.push(CODECS[s.codec] || s.codec);
    } else if (s.kind === 'video') {
      bits.push(CODECS[s.codec] || String(s.codec || '').toUpperCase());
      if (s.width) bits.push(s.width + ' × ' + s.height);
    }
    var head = [lang, s.title && s.title !== lang ? s.title : ''].filter(Boolean).join(' — ') || (s.kind === 'sound' ? 'Sound ' : s.kind === 'subtitles' ? 'Subtitles ' : 'Picture ') + (n || '');
    return head + (bits.length ? ' (' + bits.filter(Boolean).join(', ') + ')' : '');
  };

  // ------------------------------------------------------------------ the reader
  function trackFor(info, tracks, i) {
    if (!tracks[i]) {
      var s = info && info.streams[i];
      tracks[i] = root.Subtitles.track({ id: i, kind: s && s.picture ? 'picture' : 'text', format: s && (s.codec === 'ass' || s.codec === 'ssa') ? 'ass' : s ? s.codec : '', header: s && s.header || '' });
    }
    return tracks[i];
  }
  T.trackFor = trackFor;
  /**
   * Reads a file's streams, and its subtitles ahead of the time a player (the system's) is at:
   * follow(t) while it plays, seek(t) when it jumps, readAll() for short files (lyrics).
   */
  T.reader = function (source) {
    var w = new Worker('js/video-worker.js'), tracks = {}, wait = {}, gen = 1, started = false, until = 0, AHEAD = 40, closed = false, info = null;
    var ok, fail, ready = new Promise(function (a, b) { ok = a; fail = b; });
    w.onmessage = function (e) {
      var d = e.data || {};
      if (d.op === 'opened') { info = d.info; ok(info); return; }
      if (d.op === 'error') { if (!info) fail(new Error(d.message)); return; }
      if (d.op === 'sub' || d.op === 'subpic') { trackFor(info, tracks, d.stream).addPacket(d); return; }
      if (d.op === 'attachment') { var f = wait[d.index]; delete wait[d.index]; if (f) f(d.data); }
    };
    w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); if (!info) fail(new Error('The file could not be read')); };
    w.postMessage({ op: 'open', url: source.url, blob: source.blob || null, size: source.size || 0 });
    function clockStream() {
      var pick = function (k) { return info.streams.filter(function (s) { return s.kind === k && !s.cover; })[0]; };
      var c = pick('video') || pick('sound') || pick('subtitles');
      return c ? c.index : -1;
    }
    var r = {
      ready: ready,
      track: function (i) { return trackFor(info, tracks, i); },
      attachment: function (i) { return new Promise(function (res) { wait[i] = res; w.postMessage({ op: 'attachment', index: i }); }); },
      follow: function (t) {
        if (!info || closed || !info.streams.some(function (s) { return s.kind === 'subtitles'; })) return;
        t = t || 0;
        if (!started) { started = true; until = t + AHEAD; w.postMessage({ op: 'reader', clock: clockStream(), at: Math.max(0, t - 1), until: until, gen: gen }); return; }
        if (t + AHEAD / 2 > until && until < 1e8) { until = t + AHEAD; w.postMessage({ op: 'readto', until: until }); }
      },
      seek: function (t) {
        if (!started) { r.follow(t); return; }
        if (until >= 1e8) return; // everything is read already
        gen++;
        until = (t || 0) + AHEAD;
        w.postMessage({ op: 'seek', t: Math.max(0, (t || 0) - 1), gen: gen });
        w.postMessage({ op: 'readto', until: until });
      },
      readAll: function () {
        if (!info || closed) return;
        if (!started) { started = true; until = 1e9; w.postMessage({ op: 'reader', clock: clockStream(), at: 0, until: until, gen: gen }); return; }
        until = 1e9; w.postMessage({ op: 'readto', until: until });
      },
      destroy: function () {
        if (closed) return;
        closed = true;
        try { w.postMessage({ op: 'close' }); } catch (e) { /* gone */ }
        setTimeout(function () { w.terminate(); }, 200);
      }
    };
    return r;
  };

  // ------------------------------------------------------------------ fonts
  var FONT = /\.(ttf|otf|ttc|woff2?)$/i, FONT_MIME = /font|truetype|opentype/i;
  /** The fonts attached to the file, made usable (ASS subtitles name them). */
  T.loadFonts = function (info, attachment) {
    var list = info.streams.filter(function (s) { return s.kind === 'attachment' && (FONT.test(s.filename || '') || FONT_MIME.test(s.mimetype || '')); });
    return list.reduce(function (p, s) {
      return p.then(function () { return attachment(s.index).then(function (b) { return root.Subtitles.loadFont(b, s.filename); }).catch(function () { /* skip it */ }); });
    }, Promise.resolve());
  };

  // ------------------------------------------------------------------ the panel
  /**
   * The tracks part of the options panel. ctl = {
   *   info, media (currentTime …), overlay, kind ('video' | 'audio'),
   *   sound() -> stream, setSound(stream), video() -> stream, setVideo(stream) (own player),
   *   subtitles(stream) -> track, attachment(stream) -> Promise<bytes>,
   *   files: [{ name, read() -> Promise<text> }] (subtitle files next to it),
   *   pickFile() -> Promise<{ name, text }>, memory: { get() -> choice, set(choice) }, onLyrics(track) }
   */
  T.panel = function (panel, ctl) {
    var info = ctl.info, streams = info.streams, out = {};
    var sounds = streams.filter(function (s) { return s.kind === 'sound'; }), videos = streams.filter(function (s) { return s.kind === 'video' && !s.cover; }), subs = streams.filter(function (s) { return s.kind === 'subtitles'; });
    var chapters = info.chapters || [], fontsP = null;
    var mem = (ctl.memory && ctl.memory.get()) || {};
    function save(patch) { Object.assign(mem, patch); if (ctl.memory) ctl.memory.set(mem); }
    function row(label, input) { var r = el('label', 'row'); r.appendChild(el('span', '', label + ' ')); r.appendChild(input); return r; }
    var any = sounds.length > 1 || videos.length > 1 || subs.length || (ctl.files && ctl.files.length) || chapters.length || ctl.kind === 'video' || ctl.pickFile;
    if (!any) return out;
    panel.appendChild(el('h4', '', ctl.kind === 'audio' ? 'Inside this file' : 'Tracks'));
    // sound and picture tracks
    if (sounds.length > 1 && ctl.setSound) {
      var ss = el('select', 'wide');
      ss.id = 'v-soundtrack';
      sounds.forEach(function (s, k) { var o = el('option', '', T.label(s, k + 1)); o.value = s.index; ss.appendChild(o); });
      ss.value = String(ctl.sound());
      ss.onchange = function () { save({ sound: +ss.value }); ctl.setSound(+ss.value); };
      panel.appendChild(row('Sound track', ss));
    }
    if (videos.length > 1 && ctl.setVideo) {
      var vs = el('select', 'wide');
      vs.id = 'v-videotrack';
      videos.forEach(function (s, k) { var o = el('option', '', T.label(s, k + 1)); o.value = s.index; vs.appendChild(o); });
      vs.value = String(ctl.video());
      vs.onchange = function () { ctl.setVideo(+vs.value); };
      panel.appendChild(row('Picture', vs));
    }
    // subtitles
    var sel = el('select', 'wide'), size = el('select'), files = {};
    sel.id = 'v-subs'; size.id = 'v-subs-size';
    var off = el('option', '', 'Off'); off.value = 'off'; sel.appendChild(off);
    subs.forEach(function (s, k) { var o = el('option', '', T.label(s, k + 1)); o.value = 'stream:' + s.index; sel.appendChild(o); });
    (ctl.files || []).forEach(function (f) { var o = el('option', '', 'File: ' + f.name); o.value = 'file:' + f.name; files[f.name] = f; sel.appendChild(o); });
    if (ctl.pickFile) { var pk = el('option', '', ctl.kind === 'audio' || !videos.length ? 'Open a lyrics or subtitle file…' : 'Open a subtitle file…'); pk.value = 'pick'; sel.appendChild(pk); }
    [[0.75, 'Small'], [1, 'Normal'], [1.25, 'Large'], [1.6, 'Larger'], [2, 'Largest']].forEach(function (x) { var o = el('option', '', x[1]); o.value = x[0]; size.appendChild(o); });
    size.value = String(mem.scale || 1);
    if (ctl.overlay) ctl.overlay.scale = +size.value;
    size.onchange = function () { if (ctl.overlay) ctl.overlay.scale = +size.value; save({ scale: +size.value }); };
    var subNote = el('p', 'muted small v-subs-state', '');
    var loaded = {};
    function choose(v, remember) {
      subNote.textContent = '';
      if (v === 'pick') {
        sel.value = out.current || 'off';
        ctl.pickFile().then(function (f) {
          if (!f) return;
          loaded['file:' + f.name] = root.Subtitles.fromFile(f.name, f.text);
          if (!sel.querySelector('option[value="file:' + CSS.escape(f.name) + '"]')) { var o = el('option', '', 'File: ' + f.name); o.value = 'file:' + f.name; sel.insertBefore(o, sel.lastChild); }
          sel.value = 'file:' + f.name;
          choose('file:' + f.name, true);
        }).catch(function (e) { subNote.textContent = 'That file could not be read: ' + (e && e.message || e); });
        return;
      }
      out.current = v;
      if (remember) save({ subs: v });
      var track = null;
      if (v.indexOf('stream:') === 0) {
        var i = +v.slice(7), s = streams[i];
        track = ctl.subtitles(i);
        if (s && (s.codec === 'ass' || s.codec === 'ssa') && !fontsP && ctl.attachment) fontsP = T.loadFonts(info, ctl.attachment);
        if (ctl.onSubtitles) ctl.onSubtitles(i);
      } else if (v.indexOf('file:') === 0) {
        var name = v.slice(5);
        if (loaded[v]) track = loaded[v];
        else if (files[name]) {
          subNote.textContent = 'Reading ' + name + '…';
          files[name].read().then(function (text) {
            loaded[v] = root.Subtitles.fromFile(name, text);
            subNote.textContent = '';
            if (out.current === v && ctl.overlay) { ctl.overlay.show(loaded[v]); if (ctl.onLyrics) ctl.onLyrics(loaded[v]); }
          }, function (e) { subNote.textContent = 'That file could not be read: ' + (e && e.message || e); });
          return;
        }
      }
      if (ctl.overlay) ctl.overlay.show(track);
      if (ctl.onLyrics) ctl.onLyrics(track);
    }
    sel.onchange = function () { choose(sel.value, true); };
    if (subs.length || (ctl.files && ctl.files.length) || ctl.pickFile) {
      panel.appendChild(row(ctl.kind === 'audio' ? 'Words' : 'Subtitles', sel));
      if (ctl.overlay) panel.appendChild(row('Size', size));
      panel.appendChild(subNote);
    }
    // what to show first: what was chosen last time, else forced or default subtitles (lyrics for music)
    var first = mem.subs && (mem.subs === 'off' || sel.querySelector('option[value="' + CSS.escape(mem.subs) + '"]')) ? mem.subs : null;
    if (!first) {
      var soundLang = (streams[ctl.sound ? ctl.sound() : -1] || {}).language;
      var forced = subs.filter(function (s) { return s.flags && s.flags.forced && (!soundLang || !s.language || s.language === soundLang); })[0];
      var def = subs.filter(function (s) { return s.flags && s.flags.default; })[0];
      // music: its words (marked as lyrics, else the first subtitles)
      var lyr = ctl.kind === 'audio' || !videos.length ? subs.filter(function (s) { return s.flags && s.flags.lyrics; })[0] || subs[0] : null;
      var near = ctl.kind === 'video' && ctl.files && ctl.files.length && ctl.files[0].rank === 0 ? 'file:' + ctl.files[0].name : null;
      first = lyr ? 'stream:' + lyr.index : forced ? 'stream:' + forced.index : def ? 'stream:' + def.index : near || 'off';
    }
    sel.value = first;
    if (sel.value !== first) sel.value = 'off';
    choose(sel.value, false);
    // chapters
    if (chapters.length) {
      panel.appendChild(el('h4', '', 'Chapters'));
      var list = el('ol', 'v-chapters');
      list.id = 'v-chapters';
      chapters.forEach(function (c, k) {
        var li = el('li'), b = el('button', 'v-chapter');
        b.appendChild(el('span', 'v-chapter-t', c.title || 'Chapter ' + (k + 1)));
        b.appendChild(el('span', 'v-chapter-time muted small', clock(c.start)));
        b.onclick = function () { ctl.media.currentTime = c.start + 0.001; if (ctl.media.paused && ctl.media.play) ctl.media.play(); };
        li.appendChild(b);
        list.appendChild(li);
      });
      panel.appendChild(list);
      var mark = function () {
        var t = ctl.media.currentTime, on = -1;
        chapters.forEach(function (c, k) { if (t >= c.start - 0.05) on = k; });
        Array.prototype.forEach.call(list.children, function (li, k) { li.classList.toggle('on', k === on); });
      };
      ctl.media.addEventListener('timeupdate', mark);
      mark();
    }
    // the file's own description
    var tags = info.tags || {}, keys = Object.keys(tags).filter(function (k) { return !/^(encoder|major_brand|minor_version|compatible_brands|creation_time|handler_name|vendor_id|duration|_statistics|number_of|bps)/i.test(k) && tags[k]; });
    if (keys.length || info.bmmf) {
      var dl = el('dl', 'v-tags');
      if (info.bmmf) { dl.appendChild(el('dt', '', 'Format')); dl.appendChild(el('dd', '', 'Blood Media Multi File (' + info.bmmf.kind + ')' + (info.bmmf.complete ? '' : ', not finished'))); }
      keys.slice(0, 16).forEach(function (k) { dl.appendChild(el('dt', '', k.charAt(0).toUpperCase() + k.slice(1).toLowerCase().replace(/_/g, ' '))); dl.appendChild(el('dd', '', tags[k])); });
      panel.appendChild(dl);
    }
    out.choose = choose;
    out.select = sel;
    return out;
  };

  root.Tracks = T;
})(typeof self !== 'undefined' ? self : this);
