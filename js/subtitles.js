/*!
 * BleedingGallery subtitles: reading them (SRT, WebVTT, ASS/SSA files; the packets of
 * subtitle tracks in videos: text, ASS events, MP4 text, pictures from Blu-ray, DVD and DVB
 * subtitles) and showing them over a video, with the styles, places, fades and moves of ASS and
 * the fonts that come inside the video. Licensed GPL-2.0-only.
 *
 *   Subtitles.parseFile(name, text) -> { format: 'srt'|'vtt'|'ass', header, cues }
 *   Subtitles.track(stream) -> a track (cues added as they come: add(cue), clear())
 *   Subtitles.overlay(box, { rect() -> { x, y, w, h } of the picture in box }) -> overlay
 *     overlay.show(track | null), overlay.update(time), overlay.scale = 1, overlay.destroy()
 *   Subtitles.loadFont(bytes, name) -> Promise<[family names]>   a font attached to a video
 *   Subtitles.textOf(codec, bytes) -> text of a text subtitle packet
 */
(function (root) {
  'use strict';
  var S = {};
  var utf8 = new TextDecoder('utf-8');

  // ------------------------------------------------------------------ times and files
  /** Seconds from "01:02:03,456", "02:03.456", "0:02:03.45" (ASS) … */
  function time(s) {
    var m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d+))?\s*$/.exec(s || '');
    if (!m) return NaN;
    return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (m[4] ? +('0.' + m[4]) : 0);
  }
  S.time = time;
  function splitFields(line, n) {
    // the first n - 1 commas separate fields; the last field (the text) keeps its commas
    var out = [], p = 0;
    for (var i = 0; i < n - 1; i++) { var c = line.indexOf(',', p); if (c < 0) { out.push(line.slice(p)); p = line.length; break; } out.push(line.slice(p, c)); p = c + 1; }
    out.push(line.slice(p));
    while (out.length < n) out.push('');
    return out;
  }
  /** An ASS event from the fields of a Dialogue line or a Matroska ASS packet. */
  function assEvent(f, order) {
    // order: field names in the order they come (Format: line of [Events])
    var e = {};
    order.forEach(function (k, i) { e[k.trim().toLowerCase()] = f[i]; });
    return { layer: +e.layer || +e.marked || 0, style: (e.style || 'Default').replace(/^\*/, ''), name: e.name || e.actor || '', ml: +e.marginl || 0, mr: +e.marginr || 0, mv: +e.marginv || 0, effect: e.effect || '', text: e.text || '' };
  }
  var PACKET_ORDER = ['ReadOrder', 'Layer', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
  /** A subtitle file as cues. */
  S.parseFile = function (name, text) {
    text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    // lyrics (.lrc): [mm:ss.xx] before each line, a line lasts until the next
    if (/\.lrc$/i.test(name || '') || (!/-->/.test(text) && /^\s*\[\d+:\d{2}(?:[.:]\d+)?\]/m.test(text))) {
      var lines = [], offset = 0;
      text.split('\n').forEach(function (line) {
        var off = /^\s*\[offset:\s*([+-]?\d+)\]/i.exec(line);
        if (off) { offset = +off[1] / 1000; return; }
        var stamps = [], m, re = /\[(\d+):(\d{2})(?:[.:](\d+))?\]/g, last = 0;
        while ((m = re.exec(line)) && m.index === last) { stamps.push(+m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3]) : 0)); last = re.lastIndex; }
        if (!stamps.length) return;
        var words = line.slice(last).replace(/<\d+:\d{2}(?:[.:]\d+)?>/g, '').trim();
        stamps.forEach(function (t) { lines.push({ start: Math.max(0, t - offset), end: 0, text: words }); });
      });
      lines.sort(function (a, b) { return a.start - b.start; });
      lines.forEach(function (l, k) { l.end = lines[k + 1] ? lines[k + 1].start : l.start + 8; });
      return { format: 'lrc', header: '', cues: lines.filter(function (l) { return l.text; }) };
    }
    if (/^\s*\[Script Info\]/i.test(text) || /\n\[(V4\+?|V4) Styles\]/i.test(text)) {
      var ev = text.search(/^\[Events\]/im), header = ev >= 0 ? text.slice(0, ev) : text, cues = [], order = null;
      (ev >= 0 ? text.slice(ev) : '').split('\n').forEach(function (line) {
        var m = /^Format\s*:\s*(.*)$/i.exec(line);
        if (m) { order = m[1].split(','); return; }
        m = /^Dialogue\s*:\s*(.*)$/i.exec(line);
        if (!m) return;
        var o = order || ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
        var f = splitFields(m[1], o.length), get = function (k) { for (var i = 0; i < o.length; i++) if (o[i].trim().toLowerCase() === k) return f[i]; return ''; };
        var a = time(get('start')), b = time(get('end'));
        if (isFinite(a) && isFinite(b)) cues.push({ start: a, end: b, ass: assEvent(f, o) });
      });
      return { format: 'ass', header: header, cues: sortCues(cues) };
    }
    var vtt = /^WEBVTT/.test(text), out = [];
    text.split(/\n{2,}/).forEach(function (block) {
      var lines = block.split('\n').filter(function (l, i) { return i > 0 || l.trim(); });
      var k = lines.findIndex(function (l) { return l.indexOf('-->') >= 0; });
      if (k < 0) return;
      var m = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(.*)$/.exec(lines[k]);
      if (!m) return;
      var a = time(m[1]), b = time(m[2]);
      if (!isFinite(a) || !isFinite(b)) return;
      out.push({ start: a, end: b, text: lines.slice(k + 1).join('\n'), settings: vtt ? m[3].trim() : '' });
    });
    return { format: vtt ? 'vtt' : 'srt', header: '', cues: sortCues(out) };
  };
  function sortCues(c) { return c.sort(function (a, b) { return a.start - b.start; }); }

  /** The text of a text subtitle packet. MP4 text starts with its length (2 bytes). */
  S.textOf = function (codec, b) {
    if (codec === 'mov_text' && b.length >= 2) { var n = b[0] << 8 | b[1]; return utf8.decode(b.subarray(2, 2 + n)); }
    return utf8.decode(b).replace(/\0+$/, '');
  };

  // ------------------------------------------------------------------ tracks
  /**
   * A subtitle track: its cues as they come (packets of a video, read ahead of the picture) or
   * all at once (a file). Cues without an end last until the next one (Blu-ray subtitles end
   * with an empty picture) or 6 s.
   */
  S.track = function (desc) {
    desc = desc || {};
    var t = { id: desc.id, kind: desc.kind || 'text', format: desc.format || '', header: desc.header || '', cues: [], seen: {}, version: 0, maxLen: 6 };
    t.add = function (c) {
      var key = c.start.toFixed(3) + '|' + (c.text !== undefined ? c.text : c.ass ? c.ass.text + c.ass.layer : c.w + 'x' + c.h + '@' + c.x + ',' + c.y);
      if (t.seen[key]) return;
      t.seen[key] = 1;
      if (c.pkt && c.ass === undefined && t.format === 'ass') c.ass = assEvent(splitFields(c.text, PACKET_ORDER.length), PACKET_ORDER);
      var i = t.cues.length;
      while (i > 0 && t.cues[i - 1].start > c.start) i--;
      t.cues.splice(i, 0, c);
      t.version++;
    };
    t.clear = function () { t.cues = []; t.seen = {}; t.version++; };
    /** The cues on screen at time x. */
    t.at = function (x) {
      var out = [], cs = t.cues;
      // the last cue that starts at or before x
      var lo = 0, hi = cs.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (cs[mid].start <= x) lo = mid + 1; else hi = mid; }
      for (var i = lo - 1; i >= 0; i--) {
        var c = cs[i], end = c.end;
        if (!(end > c.start)) {
          // until the next cue of the track (or 6 s)
          var nx = null;
          for (var j = i + 1; j < cs.length; j++) if (cs[j].start > c.start) { nx = cs[j]; break; }
          end = nx ? nx.start : c.start + (t.kind === 'picture' ? 30 : 6);
        }
        if (x < end && !c.empty) out.push(c);
        if (x - c.start > Math.max(t.maxLen, 60)) break;
      }
      return out.reverse();
    };
    t.addPacket = function (p) {
      // p: { t, dur, text } or { t, dur, x, y, w, h, sw, sh, rgba }
      if (p.dur > t.maxLen) t.maxLen = Math.min(600, p.dur);
      if (p.rgba !== undefined) {
        t.add({ start: p.t, end: p.dur > 0 ? p.t + p.dur : 0, x: p.x, y: p.y, w: p.w, h: p.h, sw: p.sw, sh: p.sh, rgba: p.rgba, empty: !(p.w && p.h) });
        return;
      }
      t.add({ start: p.t, end: p.dur > 0 ? p.t + p.dur : 0, text: p.text, pkt: true });
    };
    return t;
  };
  S.fromFile = function (name, text) {
    var f = S.parseFile(name, text), t = S.track({ kind: 'text', format: f.format, header: f.header, id: 'file:' + name });
    f.cues.forEach(function (c) { t.add(c); });
    return t;
  };

  // ------------------------------------------------------------------ fonts inside videos
  /** The family names in a TrueType/OpenType font (or each font of a collection). */
  function familyNames(b) {
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), names = {};
    function table(off) {
      var n = dv.getUint16(off + 4);
      for (var i = 0; i < n; i++) {
        var r = off + 12 + i * 16;
        if (String.fromCharCode(b[r], b[r + 1], b[r + 2], b[r + 3]) !== 'name') continue;
        var t = dv.getUint32(r + 8), count = dv.getUint16(t + 2), strings = t + dv.getUint16(t + 4);
        for (var k = 0; k < count; k++) {
          var rec = t + 6 + k * 12, pid = dv.getUint16(rec), eid = dv.getUint16(rec + 2), nid = dv.getUint16(rec + 6), len = dv.getUint16(rec + 8), o = strings + dv.getUint16(rec + 10);
          if (nid !== 1 && nid !== 4 && nid !== 16) continue;
          var s = '';
          if (pid === 3 || pid === 0) { for (var x = 0; x + 1 < len; x += 2) s += String.fromCharCode(dv.getUint16(o + x)); }
          else if (pid === 1 && eid === 0) { for (var y = 0; y < len; y++) s += String.fromCharCode(b[o + y]); }
          if (s) names[s] = 1;
        }
      }
    }
    try {
      if (String.fromCharCode(b[0], b[1], b[2], b[3]) === 'ttcf') { var nf = dv.getUint32(8); for (var f = 0; f < nf; f++) table(dv.getUint32(12 + f * 4)); }
      else table(0);
    } catch (e) { /* not a font this reads */ }
    return Object.keys(names);
  }
  var loaded = {};
  /** Make a font attached to a video usable by its names (ASS styles name fonts). */
  S.loadFont = function (bytes, fileName) {
    if (typeof FontFace === 'undefined' || !document.fonts) return Promise.resolve([]);
    var names = familyNames(bytes);
    if (!names.length && fileName) names = [String(fileName).replace(/\.[^.]+$/, '')];
    return Promise.all(names.map(function (n) {
      if (loaded[n]) return loaded[n];
      var f = new FontFace(n, bytes.slice().buffer);
      loaded[n] = f.load().then(function (ff) { document.fonts.add(ff); return n; }, function () { delete loaded[n]; return null; });
      return loaded[n];
    })).then(function (l) { return l.filter(Boolean); });
  };
  S._familyNames = familyNames;

  // ------------------------------------------------------------------ ASS styles
  function color(v, fallback) {
    // &HAABBGGRR (alpha 00 = opaque) or a decimal number
    var s = String(v === undefined ? '' : v).trim(), n;
    if (/^&?H/i.test(s)) n = parseInt(s.replace(/^&?H/i, '').replace(/&$/, ''), 16);
    else if (/^-?\d+$/.test(s)) n = +s >>> 0;
    else return fallback;
    if (!isFinite(n)) return fallback;
    return { r: n & 255, g: (n >> 8) & 255, b: (n >> 16) & 255, a: 1 - ((n >>> 24) & 255) / 255 };
  }
  function rgba(c, alphaMul) { return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + Math.max(0, Math.min(1, c.a * (alphaMul === undefined ? 1 : alphaMul))).toFixed(3) + ')'; }
  /** [Script Info] and the styles of an ASS/SSA header. */
  function parseHeader(h) {
    var info = { playResX: 0, playResY: 0, scaledBorder: false, wrap: 0 }, styles = {}, order = null, section = '';
    String(h || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      var sec = /^\s*\[(.+)\]\s*$/.exec(line);
      if (sec) { section = sec[1].toLowerCase(); order = null; return; }
      var m = /^\s*([^:;]+?)\s*:\s*(.*)$/.exec(line);
      if (!m) return;
      var k = m[1].toLowerCase(), v = m[2];
      if (section === 'script info') {
        if (k === 'playresx') info.playResX = +v || 0;
        else if (k === 'playresy') info.playResY = +v || 0;
        else if (k === 'scaledborderandshadow') info.scaledBorder = /yes/i.test(v);
        else if (k === 'wrapstyle') info.wrap = +v || 0;
      } else if (/styles/.test(section)) {
        if (k === 'format') { order = v.split(',').map(function (x) { return x.trim().toLowerCase(); }); return; }
        if (k !== 'style') return;
        var o = order || ['name', 'fontname', 'fontsize', 'primarycolour', 'secondarycolour', 'outlinecolour', 'backcolour', 'bold', 'italic', 'underline', 'strikeout', 'scalex', 'scaley', 'spacing', 'angle', 'borderstyle', 'outline', 'shadow', 'alignment', 'marginl', 'marginr', 'marginv', 'encoding'];
        var f = v.split(','), g = {};
        o.forEach(function (key, i) { g[key] = (f[i] || '').trim(); });
        var ssa = section === 'v4 styles', al = +g.alignment || 2;
        if (ssa) al = legacyAlign(al);
        styles[g.name.replace(/^\*/, '')] = {
          font: g.fontname || 'sans-serif', size: +g.fontsize || 20, primary: color(g.primarycolour, { r: 255, g: 255, b: 255, a: 1 }), outline: color(g.outlinecolour, { r: 0, g: 0, b: 0, a: 1 }),
          back: color(g.backcolour, { r: 0, g: 0, b: 0, a: 0.5 }), bold: g.bold === '-1' || +g.bold > 0 ? (+g.bold > 1 ? +g.bold : 700) : 400, italic: g.italic === '-1' || +g.italic > 0, underline: g.underline === '-1' || +g.underline > 0,
          strike: g.strikeout === '-1' || +g.strikeout > 0, scaleX: (+g.scalex || 100) / 100, scaleY: (+g.scaley || 100) / 100, spacing: +g.spacing || 0, angle: +g.angle || 0, borderStyle: +g.borderstyle || 1,
          bord: g.outline === '' ? 2 : +g.outline, shad: g.shadow === '' ? 2 : +g.shadow, align: al, ml: +g.marginl || 0, mr: +g.marginr || 0, mv: +g.marginv || 0
        };
      }
    });
    if (!info.playResX && !info.playResY) { info.playResX = 384; info.playResY = 288; }
    else if (!info.playResY) info.playResY = info.playResX === 1280 ? 1024 : Math.round(info.playResX * 3 / 4);
    else if (!info.playResX) info.playResX = info.playResY === 1024 ? 1280 : Math.round(info.playResY * 4 / 3);
    return { info: info, styles: styles };
  }
  function legacyAlign(a) { var base = a & 3, v = a & 12; return (v === 4 ? 6 : v === 8 ? 3 : 0) + (base || 2); }
  var DEFAULT_STYLE = { font: 'sans-serif', size: 20, primary: { r: 255, g: 255, b: 255, a: 1 }, outline: { r: 0, g: 0, b: 0, a: 1 }, back: { r: 0, g: 0, b: 0, a: 0.5 }, bold: 400, italic: false, underline: false, strike: false, scaleX: 1, scaleY: 1, spacing: 0, angle: 0, borderStyle: 1, bord: 2, shad: 2, align: 2, ml: 10, mr: 10, mv: 10 };

  /**
   * An ASS line's text as runs with their styles, and what applies to the whole line (\pos,
   * \move, \an, \fad, \org, \frz …).
   */
  function parseAss(text, base, styles) {
    var runs = [], cur = Object.assign({}, base, { alpha: 1, alpha3: 1, alpha4: 1, blur: 0, frz: base.angle || 0 }), line = { align: base.align };
    function tags(block) {
      var re = /\\(?:(1c|2c|3c|4c|c)&?H?([0-9a-fA-F]+)&?|(1a|2a|3a|4a|alpha)&?H?([0-9a-fA-F]+)&?|(fn)([^\\}]*)|(fs)(\d+(?:\.\d+)?)|(fscx|fscy)(\d+(?:\.\d+)?)|(fsp)(-?\d+(?:\.\d+)?)|(b)(\d+)|(i|u|s)(\d)|(bord|shad|be|blur|xbord|ybord|xshad|yshad)(-?\d+(?:\.\d+)?)|(an)(\d)|(a)(\d+)|(pos)\(([^)]*)\)|(move)\(([^)]*)\)|(fad|fade)\(([^)]*)\)|(org)\(([^)]*)\)|(frz|fr)(-?\d+(?:\.\d+)?)|(r)([^\\}]*)|(p)(\d+)|(q)(\d))/g, m;
      while ((m = re.exec(block))) {
        if (m[1]) { var col = color('&H' + m[2]); if (col) { col.a = 1; if (m[1] === 'c' || m[1] === '1c') cur.primary = Object.assign({}, col, { a: cur.primary.a }); else if (m[1] === '3c') cur.outline = Object.assign({}, col, { a: cur.outline.a }); else if (m[1] === '4c') cur.back = Object.assign({}, col, { a: cur.back.a }); } }
        else if (m[3]) { var a = 1 - (parseInt(m[4], 16) & 255) / 255; if (m[3] === 'alpha') { cur.alpha = a; cur.alpha3 = a; cur.alpha4 = a; } else if (m[3] === '1a') cur.alpha = a; else if (m[3] === '3a') cur.alpha3 = a; else if (m[3] === '4a') cur.alpha4 = a; }
        else if (m[5]) cur.font = m[6].trim() || base.font;
        else if (m[7]) cur.size = +m[8] || base.size;
        else if (m[9]) { if (m[9] === 'fscx') cur.scaleX = +m[10] / 100; else cur.scaleY = +m[10] / 100; }
        else if (m[11]) cur.spacing = +m[12];
        else if (m[13]) { var w = +m[14]; cur.bold = w === 1 ? 700 : w === 0 ? 400 : w; }
        else if (m[15]) { var on = m[16] === '1'; if (m[15] === 'i') cur.italic = on; else if (m[15] === 'u') cur.underline = on; else cur.strike = on; }
        else if (m[17]) { var v = +m[18]; if (/bord/.test(m[17])) cur.bord = Math.max(0, v); else if (/shad/.test(m[17])) cur.shad = v; else cur.blur = Math.max(0, v); }
        else if (m[19]) { if (line.alignSet === undefined) { line.align = +m[20] || line.align; line.alignSet = true; } }
        else if (m[21]) { if (line.alignSet === undefined) { line.align = legacyAlign(+m[22]); line.alignSet = true; } }
        else if (m[23]) { if (!line.pos && !line.move) { var p = m[24].split(',').map(Number); if (p.length >= 2) line.pos = { x: p[0], y: p[1] }; } }
        else if (m[25]) { if (!line.pos && !line.move) { var q = m[26].split(',').map(Number); if (q.length >= 4) line.move = { x1: q[0], y1: q[1], x2: q[2], y2: q[3], t1: q[4] || 0, t2: q.length >= 6 ? q[5] : 0 }; } }
        else if (m[27]) { var f = m[28].split(',').map(Number); if (f.length === 2) line.fad = { in: f[0], out: f[1] }; else if (f.length >= 7) line.fade = f; }
        else if (m[29]) { var o = m[30].split(',').map(Number); if (o.length >= 2) line.org = { x: o[0], y: o[1] }; }
        else if (m[31]) { cur.frz = +m[32]; line.frz = cur.frz; }
        else if (m[33]) { var st = styles[m[34].trim()] || base; cur = Object.assign({}, st, { alpha: 1, alpha3: 1, alpha4: 1, blur: 0, frz: st.angle || 0 }); }
        else if (m[35]) cur.drawing = +m[36] > 0;
        else if (m[37]) line.wrap = +m[38];
      }
    }
    var re2 = /\{([^}]*)\}|([^{]+)/g, x;
    while ((x = re2.exec(text))) {
      if (x[1] !== undefined) { tags(x[1]); continue; }
      if (cur.drawing) continue; // vector drawings are not drawn here
      runs.push({ text: x[2], style: Object.assign({}, cur) });
    }
    if (line.frz === undefined && base.angle) line.frz = base.angle;
    return { runs: runs, line: line };
  }

  // ------------------------------------------------------------------ simple markup (SRT, WebVTT, MP4 text)
  /** Runs from text with <i> <b> <u> <font color> and {\anN}. */
  function parseSimple(text) {
    var runs = [], st = { i: 0, b: 0, u: 0, color: [] }, align = 2, re = /<\s*(\/?)\s*([a-z]+)([^>]*)>|\{\\an(\d)\}|\{[^}]*\}|([^<{]+|[<{])/gi, m;
    while ((m = re.exec(text))) {
      if (m[2]) {
        var tag = m[2].toLowerCase(), close = !!m[1];
        if (tag === 'i' || tag === 'b' || tag === 'u') st[tag] = Math.max(0, st[tag] + (close ? -1 : 1));
        else if (tag === 'font') {
          if (close) st.color.pop();
          else { var c = /color\s*=\s*["']?([#\w]+)/i.exec(m[3]); st.color.push(c ? c[1] : null); }
        }
        continue;
      }
      if (m[4]) { align = +m[4]; continue; }
      if (m[5] === undefined) continue;
      var col = null;
      for (var k = st.color.length - 1; k >= 0; k--) if (st.color[k]) { col = st.color[k]; break; }
      runs.push({ text: m[5], i: st.i > 0, b: st.b > 0, u: st.u > 0, color: col });
    }
    return { runs: runs, align: align };
  }

  // ------------------------------------------------------------------ on screen
  S.overlay = function (box, opts) {
    opts = opts || {};
    var layer = document.createElement('div');
    layer.className = 'subs-layer';
    layer.setAttribute('aria-live', 'off');
    box.appendChild(layer);
    var track = null, shownKey = '', parsed = null, lastRect = '', o = { scale: 1 };
    function rect() {
      var r = opts.rect ? opts.rect() : null;
      return r && r.w > 0 && r.h > 0 ? r : { x: 0, y: 0, w: box.clientWidth, h: box.clientHeight };
    }
    function place(r) {
      layer.style.left = r.x + 'px'; layer.style.top = r.y + 'px'; layer.style.width = r.w + 'px'; layer.style.height = r.h + 'px';
    }
    function outlineShadows(px, col, blur) {
      if (!(px > 0)) return [];
      var out = [], n = px > 2 ? 16 : 8;
      for (var k = 0; k < n; k++) { var a = k / n * Math.PI * 2; out.push((Math.cos(a) * px).toFixed(2) + 'px ' + (Math.sin(a) * px).toFixed(2) + 'px ' + (blur || 0).toFixed(1) + 'px ' + col); }
      return out;
    }
    function drawSimple(cues, r) {
      var size = Math.max(10, r.h * 0.052 * o.scale), groups = {};
      cues.forEach(function (c) {
        var p = parseSimple(c.text || '');
        var g = groups[p.align] || (groups[p.align] = []);
        var div = document.createElement('div');
        div.className = 'subs-line';
        p.runs.forEach(function (run) {
          var parts = run.text.split('\n');
          parts.forEach(function (t, k) {
            if (k) div.appendChild(document.createElement('br'));
            if (!t) return;
            var span = document.createElement('span');
            span.textContent = t;
            if (run.i) span.style.fontStyle = 'italic';
            if (run.b) span.style.fontWeight = '700';
            if (run.u) span.style.textDecoration = 'underline';
            if (run.color) span.style.color = run.color;
            div.appendChild(span);
          });
        });
        g.push(div);
      });
      Object.keys(groups).forEach(function (al) {
        var a = +al, col = document.createElement('div');
        col.className = 'subs-group';
        col.style.fontSize = size.toFixed(1) + 'px';
        col.style.textShadow = outlineShadows(Math.max(1, size / 14), 'rgba(0,0,0,0.9)', 0).concat(['0 ' + (size / 12).toFixed(1) + 'px ' + (size / 6).toFixed(1) + 'px rgba(0,0,0,0.6)']).join(',');
        var v = a >= 7 ? 'top' : a >= 4 ? 'middle' : 'bottom', h = (a - 1) % 3;
        col.style.alignItems = h === 0 ? 'flex-start' : h === 2 ? 'flex-end' : 'center';
        col.style.textAlign = h === 0 ? 'left' : h === 2 ? 'right' : 'center';
        if (v === 'top') col.style.top = (r.h * 0.05) + 'px';
        else if (v === 'middle') { col.style.top = '50%'; col.style.transform = 'translateY(-50%)'; }
        else col.style.bottom = (r.h * 0.06) + 'px';
        groups[al].forEach(function (d) { col.appendChild(d); });
        layer.appendChild(col);
      });
    }
    function drawPictures(cues, r) {
      cues.forEach(function (c) {
        if (!c.w || !c.h) return;
        if (!c.canvas) {
          c.canvas = document.createElement('canvas');
          c.canvas.width = c.w; c.canvas.height = c.h;
          var id = new ImageData(new Uint8ClampedArray(c.rgba.buffer, c.rgba.byteOffset, c.w * c.h * 4), c.w, c.h);
          c.canvas.getContext('2d').putImageData(id, 0, 0);
          c.canvas.className = 'subs-pic';
        }
        var sw = c.sw || opts.videoWidth && opts.videoWidth() || r.w, sh = c.sh || opts.videoHeight && opts.videoHeight() || r.h, kx = r.w / sw, ky = r.h / sh;
        c.canvas.style.left = (c.x * kx) + 'px'; c.canvas.style.top = (c.y * ky) + 'px';
        c.canvas.style.width = (c.w * kx) + 'px'; c.canvas.style.height = (c.h * ky) + 'px';
        layer.appendChild(c.canvas);
      });
    }
    function drawAss(cues, r, t) {
      if (!parsed || parsed.header !== track.header) parsed = Object.assign({ header: track.header }, parseHeader(track.header));
      var info = parsed.info, kx = r.w / info.playResX, ky = r.h / info.playResY, groups = {}, anim = false;
      cues.slice().sort(function (a, b) { return (a.ass ? a.ass.layer : 0) - (b.ass ? b.ass.layer : 0); }).forEach(function (c) {
        var ev = c.ass;
        if (!ev) return;
        var base = parsed.styles[ev.style] || parsed.styles.Default || DEFAULT_STYLE;
        var p = parseAss(ev.text.replace(/\\N/g, '\n').replace(/\\n/g, info.wrap === 2 ? '\n' : ' ').replace(/\\h/g, '\u00a0'), base, parsed.styles);
        if (!p.runs.length) return;
        var line = p.line, div = document.createElement('div');
        div.className = 'subs-ass';
        div.style.zIndex = String(10 + (ev.layer || 0));
        var opacity = 1, el = t - c.start, len = (c.end > c.start ? c.end : c.start + 6) - c.start;
        if (line.fad) {
          anim = true;
          if (line.fad.in > 0 && el * 1000 < line.fad.in) opacity = el * 1000 / line.fad.in;
          if (line.fad.out > 0 && (len - el) * 1000 < line.fad.out) opacity = Math.min(opacity, (len - el) * 1000 / line.fad.out);
        }
        div.style.opacity = Math.max(0, Math.min(1, opacity)).toFixed(3);
        p.runs.forEach(function (run) {
          var s = run.style, parts = run.text.split('\n');
          parts.forEach(function (txt, k) {
            if (k) div.appendChild(document.createElement('br'));
            if (!txt) return;
            var span = document.createElement('span'), fs = s.size * ky * 0.92 * o.scale, bord = info.scaledBorder ? s.bord * ky : s.bord * Math.min(1, ky * 1.4), shad = info.scaledBorder ? s.shad * ky : s.shad * Math.min(1, ky * 1.4);
            span.textContent = txt;
            span.style.fontFamily = '"' + s.font.replace(/"/g, '') + '", sans-serif';
            span.style.fontSize = fs.toFixed(2) + 'px';
            span.style.fontWeight = String(s.bold);
            if (s.italic) span.style.fontStyle = 'italic';
            var deco = [];
            if (s.underline) deco.push('underline');
            if (s.strike) deco.push('line-through');
            if (deco.length) span.style.textDecoration = deco.join(' ');
            span.style.color = rgba(s.primary, s.alpha);
            if (s.spacing) span.style.letterSpacing = (s.spacing * kx).toFixed(2) + 'px';
            if (s.scaleX !== 1 || s.scaleY !== 1) { span.style.display = 'inline-block'; span.style.transform = 'scale(' + s.scaleX + ',' + s.scaleY + ')'; }
            var blur = (s.blur || 0) * ky;
            if (s.borderStyle === 3) {
              span.style.background = rgba(s.outline, s.alpha3);
              span.style.padding = '0 ' + Math.max(1, bord).toFixed(1) + 'px';
            } else {
              var sh = outlineShadows(bord, rgba(s.outline, s.alpha3), blur);
              if (shad > 0) sh.push(shad.toFixed(1) + 'px ' + shad.toFixed(1) + 'px ' + blur.toFixed(1) + 'px ' + rgba(s.back, s.alpha4));
              if (sh.length) span.style.textShadow = sh.join(',');
            }
            div.appendChild(span);
          });
        });
        var a = line.align || base.align || 2, h = (a - 1) % 3, v = a >= 7 ? 0 : a >= 4 ? 1 : 2;
        div.style.textAlign = h === 0 ? 'left' : h === 2 ? 'right' : 'center';
        var pos = line.pos;
        if (line.move) {
          anim = true;
          var mv = line.move, t1 = mv.t1 / 1000, t2 = mv.t2 > mv.t1 ? mv.t2 / 1000 : len, k2 = t2 > t1 ? Math.max(0, Math.min(1, (el - t1) / (t2 - t1))) : 1;
          pos = { x: mv.x1 + (mv.x2 - mv.x1) * k2, y: mv.y1 + (mv.y2 - mv.y1) * k2 };
        }
        if (pos) {
          div.style.position = 'absolute';
          div.style.left = (pos.x * kx) + 'px'; div.style.top = (pos.y * ky) + 'px';
          div.style.transform = 'translate(' + (h === 0 ? '0' : h === 1 ? '-50%' : '-100%') + ',' + (v === 0 ? '0' : v === 1 ? '-50%' : '-100%') + ')' + (line.frz ? ' rotate(' + (-line.frz) + 'deg)' : '');
          div.style.whiteSpace = 'pre';
          layer.appendChild(div);
          return;
        }
        if (line.frz) div.style.transform = 'rotate(' + (-line.frz) + 'deg)';
        // lines without a place: stacked by alignment within the margins
        var ml = (ev.ml || base.ml) * kx, mr = (ev.mr || base.mr) * kx, mvv = (ev.mv || base.mv) * ky, key = a + '|' + ml + '|' + mr + '|' + mvv;
        var g = groups[key];
        if (!g) {
          g = groups[key] = document.createElement('div');
          g.className = 'subs-assgroup';
          g.style.left = ml + 'px'; g.style.right = mr + 'px';
          g.style.alignItems = h === 0 ? 'flex-start' : h === 2 ? 'flex-end' : 'center';
          if (v === 0) g.style.top = mvv + 'px';
          else if (v === 1) { g.style.top = '50%'; g.style.transform = 'translateY(-50%)'; }
          else { g.style.bottom = mvv + 'px'; g.style.flexDirection = 'column-reverse'; }
          layer.appendChild(g);
        }
        g.appendChild(div);
      });
      return anim;
    }
    var animating = false;
    o.show = function (t) { track = t || null; shownKey = ''; parsed = null; layer.textContent = ''; };
    o.track = function () { return track; };
    o.update = function (t) {
      var r = rect(), rk = r.x + ',' + r.y + ',' + r.w + ',' + r.h;
      if (rk !== lastRect) { lastRect = rk; place(r); shownKey = ''; }
      if (!track) { if (layer.firstChild) layer.textContent = ''; return; }
      var cues = track.at(t), key = track.version + ':' + o.scale + ':' + cues.map(function (c) { return c.start + '|' + (c.text || (c.ass && c.ass.text) || c.w); }).join('\u0001');
      if (key === shownKey && !animating) return;
      shownKey = key;
      layer.textContent = '';
      animating = false;
      if (!cues.length) return;
      if (track.kind === 'picture') drawPictures(cues, r);
      else if (track.format === 'ass') animating = drawAss(cues, r, t);
      else drawSimple(cues, r);
    };
    o.text = function (t) { return track ? track.at(t).map(function (c) { return c.text !== undefined ? parseSimple(c.text).runs.map(function (x) { return x.text; }).join('') : c.ass ? c.ass.text.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n') : ''; }).join('\n') : ''; };
    o.destroy = function () { layer.remove(); };
    return o;
  };
  /** The words of an ASS line, without its tags (lyrics, lists). */
  S.plainText = function (c) {
    if (c.ass) return c.ass.text.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
    return parseSimple(c.text || '').runs.map(function (x) { return x.text; }).join('');
  };
  S._parseHeader = parseHeader;
  S._parseAss = parseAss;
  root.Subtitles = S;
})(typeof self !== 'undefined' ? self : this);
