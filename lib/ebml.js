/*!
 * Matroska (EBML) reading and writing for BloodFlow modules. Licensed GPL-2.0-only.
 *
 *   Matroska.read(reader) -> Promise<m>          reader = { size, read(from, to) -> Promise<Uint8Array> }
 *     m = { info: { timestampScale, duration (s), title, muxingApp, writingApp, raw },
 *           tracks: [{ number, uid, type: 'video' | 'audio' | 'subtitle' | 'other', codecId, codecPrivate,
 *                      name, language, flags: { enabled, default, forced, hearingImpaired, visualImpaired,
 *                      descriptions, original, commentary }, defaultDuration (ns), codecDelay, seekPreRoll,
 *                      video: { width, height, displayWidth, displayHeight, interlaced, stereoMode, alphaMode },
 *                      audio: { rate, channels, bitDepth }, raw (the TrackEntry's bytes) }],
 *           attachments: [{ name, mime, description, uid, size, at (where the data is), data }],
 *           chapters: { editions: [{ uid, hidden, default, ordered, chapters: [{ uid, title, titles, start, end (s),
 *                       hidden, enabled, chapters }] }], raw },
 *           tags: [{ target: null | { trackUid, chapterUid, editionUid, attachmentUid, type }, values: { NAME: string } }],
 *           tagsRaw, chaptersRaw, attachmentsRaw, firstCluster, segmentStart }
 *   Matroska.packets(reader, m) -> async iterator of packets
 *     { track (index in m.tracks), time (ticks of info.timestampScale ns, absolute), duration (ticks | null),
 *       key, invisible, discardable, lacing (raw lacing bits; data then holds the laced frames), group
 *       (came from a BlockGroup), refs: [relative ticks], discardPadding (ns) | null, additions: [[id, bytes]],
 *       data }
 *   Matroska.write(m, packets, opts) -> Uint8Array   a whole file (raw elements reused when present)
 *   Matroska.layout(m, clusters, opts) -> { size, parts: [Uint8Array | { ref, size }] }   the file as
 *       pieces, packet data left as references (for views that read packets on demand)
 *   Matroska.ID, Matroska.vintSize, Matroska.el ...  building blocks
 */
(function (root) {
  'use strict';
  var M = {};
  var ID = {
    EBML: 0x1a45dfa3, EBMLVersion: 0x4286, EBMLReadVersion: 0x42f7, EBMLMaxIDLength: 0x42f2, EBMLMaxSizeLength: 0x42f3, DocType: 0x4282, DocTypeVersion: 0x4287, DocTypeReadVersion: 0x4285,
    Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac, Void: 0xec, CRC32: 0xbf,
    Info: 0x1549a966, TimestampScale: 0x2ad7b1, Duration: 0x4489, DateUTC: 0x4461, Title: 0x7ba9, MuxingApp: 0x4d80, WritingApp: 0x5741, SegmentUID: 0x73a4,
    Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackUID: 0x73c5, TrackType: 0x83, FlagEnabled: 0xb9, FlagDefault: 0x88, FlagForced: 0x55aa,
    FlagHearingImpaired: 0x55ab, FlagVisualImpaired: 0x55ac, FlagTextDescriptions: 0x55ad, FlagOriginal: 0x55ae, FlagCommentary: 0x55af, FlagLacing: 0x9c,
    DefaultDuration: 0x23e383, Name: 0x536e, Language: 0x22b59c, LanguageBCP47: 0x22b59d, CodecID: 0x86, CodecPrivate: 0x63a2, CodecName: 0x258688,
    CodecDelay: 0x56aa, SeekPreRoll: 0x56bb, Video: 0xe0, FlagInterlaced: 0x9a, StereoMode: 0x53b8, AlphaMode: 0x53c0, PixelWidth: 0xb0, PixelHeight: 0xba,
    DisplayWidth: 0x54b0, DisplayHeight: 0x54ba, Audio: 0xe1, SamplingFrequency: 0xb5, Channels: 0x9f, BitDepth: 0x6264, ContentEncodings: 0x6d80,
    Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1, CueRelativePosition: 0xf0,
    Attachments: 0x1941a469, AttachedFile: 0x61a7, FileDescription: 0x467e, FileName: 0x466e, FileMediaType: 0x4660, FileData: 0x465c, FileUID: 0x46ae,
    Chapters: 0x1043a770, EditionEntry: 0x45b9, EditionUID: 0x45bc, EditionFlagHidden: 0x45bd, EditionFlagDefault: 0x45db, EditionFlagOrdered: 0x45dd,
    ChapterAtom: 0xb6, ChapterUID: 0x73c4, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98, ChapterFlagEnabled: 0x4598,
    ChapterDisplay: 0x80, ChapString: 0x85, ChapLanguage: 0x437c, ChapLanguageBCP47: 0x437d,
    Tags: 0x1254c367, Tag: 0x7373, Targets: 0x63c0, TargetTypeValue: 0x68ca, TargetType: 0x63ca, TagTrackUID: 0x63c5, TagEditionUID: 0x63c9,
    TagChapterUID: 0x63c4, TagAttachmentUID: 0x63c6, SimpleTag: 0x67c8, TagName: 0x45a3, TagLanguage: 0x447a, TagDefault: 0x4484, TagString: 0x4487, TagBinary: 0x4485,
    Cluster: 0x1f43b675, Timestamp: 0xe7, Position: 0xa7, PrevSize: 0xab, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockAdditions: 0x75a1,
    BlockMore: 0xa6, BlockAddID: 0xee, BlockAdditional: 0xa5, BlockDuration: 0x9b, ReferenceBlock: 0xfb, DiscardPadding: 0x75a2
  };
  M.ID = ID;
  var TOP = [ID.SeekHead, ID.Info, ID.Tracks, ID.Cues, ID.Attachments, ID.Chapters, ID.Tags, ID.Cluster, ID.Void, ID.CRC32];

  // ------------------------------------------------------------------ reading EBML
  /** An element ID (with its marker bits) at o: { id, len } or null. */
  function readId(b, o) {
    var f = b[o];
    if (f === undefined || !f) return null;
    var len = f >= 0x80 ? 1 : f >= 0x40 ? 2 : f >= 0x20 ? 3 : f >= 0x10 ? 4 : 0;
    if (!len || o + len > b.length) return null;
    var v = 0;
    for (var i = 0; i < len; i++) v = v * 256 + b[o + i];
    return { id: v, len: len };
  }
  /** A size: { value (-1 when unknown), len } or null. */
  function readSize(b, o) {
    var f = b[o];
    if (f === undefined || !f) return null;
    var len = 1, mask = 0x80;
    while (!(f & mask)) { mask >>= 1; len++; }
    if (o + len > b.length) return null;
    var v = f & (mask - 1), ones = v === mask - 1;
    for (var i = 1; i < len; i++) { v = v * 256 + b[o + i]; if (b[o + i] !== 255) ones = false; }
    return { value: ones ? -1 : v, len: len };
  }
  /** Elements in [start, end): [{ id, start, dataStart, end, unknown }]. */
  function children(b, start, end) {
    var out = [], o = start;
    while (o < end) {
      var id = readId(b, o);
      if (!id) break;
      var sz = readSize(b, o + id.len);
      if (!sz) break;
      var ds = o + id.len + sz.len, e = sz.value < 0 ? end : Math.min(end, ds + sz.value);
      out.push({ id: id.id, start: o, dataStart: ds, end: e, unknown: sz.value < 0 });
      o = e;
    }
    return out;
  }
  function uint(b, el) { var v = 0; for (var i = el.dataStart; i < el.end; i++) v = v * 256 + b[i]; return v; }
  function sint(b, el) { var n = el.end - el.dataStart; if (!n) return 0; var v = uint(b, el); return b[el.dataStart] & 0x80 ? v - Math.pow(2, 8 * n) : v; }
  function flt(b, el) { var n = el.end - el.dataStart, dv = new DataView(b.buffer, b.byteOffset + el.dataStart, n); return n === 4 ? dv.getFloat32(0) : n === 8 ? dv.getFloat64(0) : 0; }
  function text(b, el) { return new TextDecoder().decode(b.subarray(el.dataStart, el.end)).replace(/\0+$/, ''); }
  function find(b, list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function all(b, list, id) { return list.filter(function (x) { return x.id === id; }); }

  // ------------------------------------------------------------------ the file's description
  M.read = function (rd) {
    var HEAD = Math.min(rd.size, 4 << 20);
    return rd.read(0, HEAD).then(function (b) {
      var top = children(b, 0, b.length), ebml = find(b, top, ID.EBML), seg = find(b, top, ID.Segment);
      if (!ebml || !seg) throw new Error('This is not a Matroska file');
      var segStart = seg.dataStart, segEnd = seg.unknown ? rd.size : Math.min(rd.size, seg.end);
      var m = { segmentStart: segStart, tracks: [], attachments: [], chapters: { editions: [] }, tags: [], info: { timestampScale: 1000000 } };
      var docType = find(b, children(b, ebml.dataStart, ebml.end), ID.DocType);
      m.docType = docType ? text(b, docType) : 'matroska';
      // the top-level elements before the first cluster, and those the seek head points to
      var found = {}, o = segStart;
      while (o < Math.min(b.length, segEnd)) {
        var id = readId(b, o), sz = id && readSize(b, o + id.len);
        if (!id || !sz) break;
        var ds = o + id.len + sz.len, end = sz.value < 0 ? segEnd : ds + sz.value;
        if (id.id === ID.Cluster) { m.firstCluster = o; break; }
        if (!found[id.id]) found[id.id] = { id: id.id, start: o, dataStart: ds, end: end };
        o = end;
      }
      var seekTo = [];
      if (found[ID.SeekHead] && found[ID.SeekHead].end <= b.length) {
        all(b, children(b, found[ID.SeekHead].dataStart, found[ID.SeekHead].end), ID.Seek).forEach(function (s) {
          var k = children(b, s.dataStart, s.end), sid = find(b, k, ID.SeekID), pos = find(b, k, ID.SeekPosition);
          if (sid && pos) { var idv = uint(b, sid), at = segStart + uint(b, pos); if (!found[idv] && idv !== ID.Cluster && idv !== ID.Cues) seekTo.push(at); }
        });
      }
      return Promise.all(seekTo.map(function (at) {
        return rd.read(at, Math.min(rd.size, at + 12)).then(function (h) {
          var id = readId(h, 0), sz = id && readSize(h, id.len);
          if (!id || !sz || sz.value < 0) return null;
          var len = id.len + sz.len + sz.value;
          return rd.read(at, Math.min(rd.size, at + len)).then(function (whole) { found[id.id] = { id: id.id, start: at, dataStart: id.len + sz.len, end: whole.length, bytes: whole }; });
        });
      })).then(function () {
        if (m.firstCluster === undefined) m.firstCluster = o;
        function bytesOf(el) { return el.bytes || b; }
        function rel(el) { return el.bytes ? el : el; }
        var info = found[ID.Info];
        if (info) {
          var ib = bytesOf(info), ik = children(ib, info.dataStart, info.end);
          var ts = find(ib, ik, ID.TimestampScale), du = find(ib, ik, ID.Duration), ti = find(ib, ik, ID.Title), ma = find(ib, ik, ID.MuxingApp), wa = find(ib, ik, ID.WritingApp);
          m.info = { timestampScale: ts ? uint(ib, ts) : 1000000, raw: ib.slice(info.start - (info.bytes ? 0 : 0), info.end) };
          if (info.bytes) m.info.raw = ib.slice(0, info.end);
          else m.info.raw = b.slice(info.start, info.end);
          if (du) m.info.duration = flt(ib, du) * m.info.timestampScale / 1e9;
          if (ti) m.info.title = text(ib, ti);
          if (ma) m.info.muxingApp = text(ib, ma);
          if (wa) m.info.writingApp = text(ib, wa);
        }
        var tr = found[ID.Tracks];
        if (tr) { var tb = bytesOf(tr); all(tb, children(tb, tr.dataStart, tr.end), ID.TrackEntry).forEach(function (te) { m.tracks.push(track(tb, te)); }); }
        var at = found[ID.Attachments];
        if (at) {
          var ab = bytesOf(at);
          m.attachmentsRaw = ab.slice(at.bytes ? 0 : at.start, at.end);
          all(ab, children(ab, at.dataStart, at.end), ID.AttachedFile).forEach(function (af) {
            var k = children(ab, af.dataStart, af.end), fn = find(ab, k, ID.FileName), mt = find(ab, k, ID.FileMediaType), fd = find(ab, k, ID.FileData), de = find(ab, k, ID.FileDescription), uid = find(ab, k, ID.FileUID);
            m.attachments.push({ name: fn ? text(ab, fn) : 'file', mime: mt ? text(ab, mt) : 'application/octet-stream', description: de ? text(ab, de) : '', uid: uid ? uint(ab, uid) : 0, size: fd ? fd.end - fd.dataStart : 0, data: fd ? ab.slice(fd.dataStart, fd.end) : new Uint8Array(0) });
          });
        }
        var ch = found[ID.Chapters];
        if (ch) {
          var cb = bytesOf(ch);
          m.chaptersRaw = cb.slice(ch.bytes ? 0 : ch.start, ch.end);
          m.chapters.editions = all(cb, children(cb, ch.dataStart, ch.end), ID.EditionEntry).map(function (ed) { return edition(cb, ed); });
        }
        var tg = found[ID.Tags];
        if (tg) {
          var gb = bytesOf(tg);
          m.tagsRaw = gb.slice(tg.bytes ? 0 : tg.start, tg.end);
          all(gb, children(gb, tg.dataStart, tg.end), ID.Tag).forEach(function (t) { m.tags.push(tag(gb, t)); });
        }
        return m;
      });
    });
  };
  function track(b, te) {
    var k = children(b, te.dataStart, te.end), g = function (id) { return find(b, k, id); };
    var types = { 1: 'video', 2: 'audio', 17: 'subtitle', 18: 'buttons', 32: 'control', 33: 'metadata' };
    var t = {
      number: g(ID.TrackNumber) ? uint(b, g(ID.TrackNumber)) : 0, uid: g(ID.TrackUID) ? uint(b, g(ID.TrackUID)) : 0,
      type: types[g(ID.TrackType) ? uint(b, g(ID.TrackType)) : 0] || 'other', codecId: g(ID.CodecID) ? text(b, g(ID.CodecID)) : '',
      codecPrivate: g(ID.CodecPrivate) ? b.slice(g(ID.CodecPrivate).dataStart, g(ID.CodecPrivate).end) : null,
      name: g(ID.Name) ? text(b, g(ID.Name)) : '', language: g(ID.LanguageBCP47) ? text(b, g(ID.LanguageBCP47)) : g(ID.Language) ? text(b, g(ID.Language)) : 'eng',
      flags: {
        enabled: g(ID.FlagEnabled) ? !!uint(b, g(ID.FlagEnabled)) : true, default: g(ID.FlagDefault) ? !!uint(b, g(ID.FlagDefault)) : true,
        forced: !!(g(ID.FlagForced) && uint(b, g(ID.FlagForced))), hearingImpaired: !!(g(ID.FlagHearingImpaired) && uint(b, g(ID.FlagHearingImpaired))),
        visualImpaired: !!(g(ID.FlagVisualImpaired) && uint(b, g(ID.FlagVisualImpaired))), descriptions: !!(g(ID.FlagTextDescriptions) && uint(b, g(ID.FlagTextDescriptions))),
        original: !!(g(ID.FlagOriginal) && uint(b, g(ID.FlagOriginal))), commentary: !!(g(ID.FlagCommentary) && uint(b, g(ID.FlagCommentary)))
      },
      defaultDuration: g(ID.DefaultDuration) ? uint(b, g(ID.DefaultDuration)) : 0,
      codecDelay: g(ID.CodecDelay) ? uint(b, g(ID.CodecDelay)) : 0, seekPreRoll: g(ID.SeekPreRoll) ? uint(b, g(ID.SeekPreRoll)) : 0,
      compressed: !!g(ID.ContentEncodings),
      raw: b.slice(te.start, te.end)
    };
    if (t.language === 'und' && !g(ID.Language) && !g(ID.LanguageBCP47)) t.language = 'eng';
    var v = g(ID.Video);
    if (v) {
      var vk = children(b, v.dataStart, v.end), vg = function (id) { var x = find(b, vk, id); return x ? uint(b, x) : 0; };
      t.video = { width: vg(ID.PixelWidth), height: vg(ID.PixelHeight), displayWidth: vg(ID.DisplayWidth), displayHeight: vg(ID.DisplayHeight), interlaced: vg(ID.FlagInterlaced), stereoMode: vg(ID.StereoMode), alphaMode: vg(ID.AlphaMode) };
    }
    var a = g(ID.Audio);
    if (a) {
      var ak = children(b, a.dataStart, a.end), sf = find(b, ak, ID.SamplingFrequency), chn = find(b, ak, ID.Channels), bd = find(b, ak, ID.BitDepth);
      t.audio = { rate: sf ? flt(b, sf) : 8000, channels: chn ? uint(b, chn) : 1, bitDepth: bd ? uint(b, bd) : 0 };
    }
    return t;
  }
  function edition(b, ed) {
    var k = children(b, ed.dataStart, ed.end), g = function (id) { var x = find(b, k, id); return x ? uint(b, x) : 0; };
    return { uid: g(ID.EditionUID), hidden: !!g(ID.EditionFlagHidden), default: !!g(ID.EditionFlagDefault), ordered: !!g(ID.EditionFlagOrdered),
      chapters: all(b, k, ID.ChapterAtom).map(function (c) { return chapter(b, c); }) };
  }
  function chapter(b, c) {
    var k = children(b, c.dataStart, c.end), g = function (id) { return find(b, k, id); };
    var titles = all(b, k, ID.ChapterDisplay).map(function (d) {
      var dk = children(b, d.dataStart, d.end), s = find(b, dk, ID.ChapString), l = find(b, dk, ID.ChapLanguageBCP47) || find(b, dk, ID.ChapLanguage);
      return { title: s ? text(b, s) : '', language: l ? text(b, l) : 'eng' };
    });
    return { uid: g(ID.ChapterUID) ? uint(b, g(ID.ChapterUID)) : 0, start: g(ID.ChapterTimeStart) ? uint(b, g(ID.ChapterTimeStart)) / 1e9 : 0,
      end: g(ID.ChapterTimeEnd) ? uint(b, g(ID.ChapterTimeEnd)) / 1e9 : null, hidden: !!(g(ID.ChapterFlagHidden) && uint(b, g(ID.ChapterFlagHidden))),
      enabled: g(ID.ChapterFlagEnabled) ? !!uint(b, g(ID.ChapterFlagEnabled)) : true, title: titles.length ? titles[0].title : '', titles: titles,
      chapters: all(b, k, ID.ChapterAtom).map(function (x) { return chapter(b, x); }) };
  }
  function tag(b, t) {
    var k = children(b, t.dataStart, t.end), tg = find(b, k, ID.Targets), target = null, values = {};
    if (tg) {
      var tk = children(b, tg.dataStart, tg.end), u = function (id) { var x = find(b, tk, id); return x ? uint(b, x) : 0; };
      target = { trackUid: u(ID.TagTrackUID), chapterUid: u(ID.TagChapterUID), editionUid: u(ID.TagEditionUID), attachmentUid: u(ID.TagAttachmentUID), type: u(ID.TargetTypeValue) };
      if (!target.trackUid && !target.chapterUid && !target.editionUid && !target.attachmentUid) target = null;
    }
    (function simple(list, prefix) {
      all(b, list, ID.SimpleTag).forEach(function (st) {
        var sk = children(b, st.dataStart, st.end), n = find(b, sk, ID.TagName), s = find(b, sk, ID.TagString);
        if (n) values[prefix + text(b, n)] = s ? text(b, s) : '';
        if (n) simple(sk, prefix + text(b, n) + '/');
      });
    })(k, '');
    return { target: target, values: values };
  }

  // ------------------------------------------------------------------ packets
  /** Every block in file order (clusters of known or unknown size), as packets. */
  M.packets = function (rd, m) {
    var byNumber = {};
    m.tracks.forEach(function (t, i) { byNumber[t.number] = i; });
    var pos = m.firstCluster, queue = [], STEP = 8 << 20, done = false;
    function fill() {
      if (pos >= rd.size) { done = true; return Promise.resolve(); }
      return rd.read(pos, Math.min(rd.size, pos + 12)).then(function (h) {
        var id = readId(h, 0), sz = id && readSize(h, id.len);
        if (!id || !sz) { done = true; return; }
        var ds = pos + id.len + sz.len;
        if (id.id !== ID.Cluster) {
          if (sz.value < 0) { done = true; return; }
          pos = ds + sz.value; return fill();
        }
        // a cluster: read it whole (unknown size: up to the next cluster or the end)
        var known = sz.value >= 0, end = known ? Math.min(rd.size, ds + sz.value) : Math.min(rd.size, ds + STEP);
        return rd.read(ds, end).then(function (c) {
          var stop = c.length;
          if (!known) {
            // the cluster ends where the next top-level element starts
            var kids = children(c, 0, c.length), last = 0;
            for (var i = 0; i < kids.length; i++) { if (kids[i].id === ID.Cluster || TOP.indexOf(kids[i].id) >= 0) { stop = kids[i].start; break; } last = kids[i].end; }
            if (i === kids.length) stop = last || c.length;
          }
          cluster(c, 0, stop);
          pos = ds + stop;
          if (!stop) done = true;
        });
      });
    }
    function cluster(c, start, end) {
      var kids = children(c, start, end), base = 0;
      kids.forEach(function (k) {
        if (k.id === ID.Timestamp) base = uint(c, k);
        else if (k.id === ID.SimpleBlock) block(c, k.dataStart, k.end, base, null, true);
        else if (k.id === ID.BlockGroup) {
          var gk = children(c, k.dataStart, k.end), bl = find(c, gk, ID.Block), du = find(c, gk, ID.BlockDuration), dp = find(c, gk, ID.DiscardPadding);
          if (!bl) return;
          var refs = all(c, gk, ID.ReferenceBlock).map(function (r) { return sint(c, r); });
          var adds = [], ba = find(c, gk, ID.BlockAdditions);
          if (ba) all(c, children(c, ba.dataStart, ba.end), ID.BlockMore).forEach(function (bm) {
            var mk = children(c, bm.dataStart, bm.end), aid = find(c, mk, ID.BlockAddID), ad = find(c, mk, ID.BlockAdditional);
            adds.push([aid ? uint(c, aid) : 1, ad ? c.slice(ad.dataStart, ad.end) : new Uint8Array(0)]);
          });
          block(c, bl.dataStart, bl.end, base, { duration: du ? uint(c, du) : null, refs: refs, discardPadding: dp ? sint(c, dp) : null, additions: adds }, false);
        }
      });
    }
    function block(c, s, e, base, g, simple) {
      var tn = readSize(c, s);
      if (!tn) return;
      var o = s + tn.len, rel = (c[o] << 8 | c[o + 1]) << 16 >> 16, fl = c[o + 2];
      var ti = byNumber[tn.value];
      if (ti === undefined) return;
      queue.push({ track: ti, time: base + rel, duration: g ? g.duration : null, key: simple ? !!(fl & 0x80) : !(g && g.refs.length), invisible: !!(fl & 0x08),
        discardable: !!(simple && (fl & 0x01)), lacing: fl & 0x06, group: !simple, refs: g ? g.refs : [], discardPadding: g ? g.discardPadding : null,
        additions: g ? g.additions : [], data: c.slice(o + 3, e) });
    }
    var it = {
      next: function () {
        if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
        if (done) return Promise.resolve({ value: undefined, done: true });
        return fill().then(function () { return it.next(); });
      }
    };
    it[Symbol.asyncIterator] = function () { return it; };
    return it;
  };

  // ------------------------------------------------------------------ writing EBML
  function idBytes(id) { var n = id >= 0x1000000 ? 4 : id >= 0x10000 ? 3 : id >= 0x100 ? 2 : 1, out = new Uint8Array(n); for (var i = n - 1; i >= 0; i--) { out[i] = id & 255; id = Math.floor(id / 256); } return out; }
  /** A size as a vint (the shortest, or 8 bytes when asked). */
  function vintSize(n, len) {
    if (!len) { len = 1; while (n >= Math.pow(2, 7 * len) - 1) len++; }
    var out = new Uint8Array(len), v = n;
    for (var i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
    out[0] |= 1 << (8 - len);
    return out;
  }
  M.vintSize = vintSize;
  function cat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  M.cat = cat;
  function el(id, payload) { var p = Array.isArray(payload) ? cat(payload) : payload; return cat([idBytes(id), vintSize(p.length), p]); }
  function uintEl(id, v) { var n = 1; while (v >= Math.pow(256, n) && n < 8) n++; var b = new Uint8Array(n), x = v; for (var i = n - 1; i >= 0; i--) { b[i] = x % 256; x = Math.floor(x / 256); } return el(id, b); }
  function sintEl(id, v) { var n = 1; while ((v < -Math.pow(2, 8 * n - 1) || v >= Math.pow(2, 8 * n - 1)) && n < 8) n++; var x = v < 0 ? Math.pow(2, 8 * n) + v : v, b = new Uint8Array(n); for (var i = n - 1; i >= 0; i--) { b[i] = x % 256; x = Math.floor(x / 256); } return el(id, b); }
  function floatEl(id, v) { var b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); }
  function strEl(id, s) { return el(id, new TextEncoder().encode(s)); }
  M.el = el; M.uintEl = uintEl; M.floatEl = floatEl; M.strEl = strEl;

  /** A TrackEntry from a track's fields (its own bytes when it has them and nothing changed). */
  function trackEntry(t) {
    if (t.raw && !t.changed) return t.raw;
    var T = { video: 1, audio: 2, subtitle: 17, buttons: 18, control: 32, metadata: 33 };
    var p = [uintEl(ID.TrackNumber, t.number), uintEl(ID.TrackUID, t.uid || t.number), uintEl(ID.TrackType, T[t.type] || 33)];
    var f = t.flags || {};
    p.push(uintEl(ID.FlagEnabled, f.enabled === false ? 0 : 1), uintEl(ID.FlagDefault, f.default === false ? 0 : 1));
    if (f.forced) p.push(uintEl(ID.FlagForced, 1));
    if (f.hearingImpaired) p.push(uintEl(ID.FlagHearingImpaired, 1));
    if (f.visualImpaired) p.push(uintEl(ID.FlagVisualImpaired, 1));
    if (f.descriptions) p.push(uintEl(ID.FlagTextDescriptions, 1));
    if (f.original) p.push(uintEl(ID.FlagOriginal, 1));
    if (f.commentary) p.push(uintEl(ID.FlagCommentary, 1));
    p.push(uintEl(ID.FlagLacing, 0));
    if (t.defaultDuration) p.push(uintEl(ID.DefaultDuration, t.defaultDuration));
    if (t.name) p.push(strEl(ID.Name, t.name));
    p.push(strEl(ID.Language, /^[a-z]{3}$/.test(t.language || '') ? t.language : 'und'));
    if (t.language && !/^[a-z]{3}$/.test(t.language)) p.push(strEl(ID.LanguageBCP47, t.language));
    p.push(strEl(ID.CodecID, t.codecId));
    if (t.codecPrivate && t.codecPrivate.length) p.push(el(ID.CodecPrivate, t.codecPrivate));
    if (t.codecDelay) p.push(uintEl(ID.CodecDelay, t.codecDelay));
    if (t.seekPreRoll) p.push(uintEl(ID.SeekPreRoll, t.seekPreRoll));
    if (t.video) {
      var v = [uintEl(ID.PixelWidth, t.video.width), uintEl(ID.PixelHeight, t.video.height)];
      if (t.video.displayWidth) v.push(uintEl(ID.DisplayWidth, t.video.displayWidth), uintEl(ID.DisplayHeight, t.video.displayHeight));
      if (t.video.interlaced) v.push(uintEl(ID.FlagInterlaced, t.video.interlaced));
      if (t.video.stereoMode) v.push(uintEl(ID.StereoMode, t.video.stereoMode));
      if (t.video.alphaMode) v.push(uintEl(ID.AlphaMode, t.video.alphaMode));
      p.push(el(ID.Video, v));
    }
    if (t.audio) {
      var a = [floatEl(ID.SamplingFrequency, t.audio.rate), uintEl(ID.Channels, t.audio.channels)];
      if (t.audio.bitDepth) a.push(uintEl(ID.BitDepth, t.audio.bitDepth));
      p.push(el(ID.Audio, a));
    }
    return el(ID.TrackEntry, p);
  }
  M.trackEntry = trackEntry;
  function chaptersEl(c) {
    if (!c || !c.editions || !c.editions.length) return null;
    var atom = function (ch, i) {
      var p = [uintEl(ID.ChapterUID, ch.uid || i + 1), uintEl(ID.ChapterTimeStart, Math.round(ch.start * 1e9))];
      if (ch.end !== null && ch.end !== undefined) p.push(uintEl(ID.ChapterTimeEnd, Math.round(ch.end * 1e9)));
      if (ch.hidden) p.push(uintEl(ID.ChapterFlagHidden, 1));
      if (ch.enabled === false) p.push(uintEl(ID.ChapterFlagEnabled, 0));
      (ch.titles && ch.titles.length ? ch.titles : [{ title: ch.title || '', language: 'eng' }]).forEach(function (t) {
        p.push(el(ID.ChapterDisplay, [strEl(ID.ChapString, t.title), strEl(ID.ChapLanguage, /^[a-z]{3}$/.test(t.language) ? t.language : 'und')]));
      });
      (ch.chapters || []).forEach(function (x, k) { p.push(atom(x, k)); });
      return el(ID.ChapterAtom, p);
    };
    return el(ID.Chapters, c.editions.map(function (ed, e) {
      var p = [uintEl(ID.EditionUID, ed.uid || e + 1)];
      if (ed.hidden) p.push(uintEl(ID.EditionFlagHidden, 1));
      if (ed.default) p.push(uintEl(ID.EditionFlagDefault, 1));
      if (ed.ordered) p.push(uintEl(ID.EditionFlagOrdered, 1));
      return el(ID.EditionEntry, p.concat(ed.chapters.map(atom)));
    }));
  }
  function attachmentsEl(list) {
    if (!list || !list.length) return null;
    return el(ID.Attachments, list.map(function (a, i) {
      var p = [strEl(ID.FileName, a.name), strEl(ID.FileMediaType, a.mime || 'application/octet-stream')];
      if (a.description) p.push(strEl(ID.FileDescription, a.description));
      p.push(el(ID.FileData, a.data), uintEl(ID.FileUID, a.uid || i + 1));
      return el(ID.AttachedFile, p);
    }));
  }
  function tagsEl(tags) {
    if (!tags || !tags.length) return null;
    return el(ID.Tags, tags.map(function (t) {
      var tg = [];
      if (t.target) {
        if (t.target.type) tg.push(uintEl(ID.TargetTypeValue, t.target.type));
        if (t.target.trackUid) tg.push(uintEl(ID.TagTrackUID, t.target.trackUid));
        if (t.target.editionUid) tg.push(uintEl(ID.TagEditionUID, t.target.editionUid));
        if (t.target.chapterUid) tg.push(uintEl(ID.TagChapterUID, t.target.chapterUid));
        if (t.target.attachmentUid) tg.push(uintEl(ID.TagAttachmentUID, t.target.attachmentUid));
      }
      var p = [el(ID.Targets, tg)];
      Object.keys(t.values).forEach(function (k) { if (k.indexOf('/') < 0) p.push(el(ID.SimpleTag, [strEl(ID.TagName, k), strEl(ID.TagString, t.values[k])])); });
      return el(ID.Tag, p);
    }));
  }
  /** The header of a block: track number, time relative to the cluster, flags. */
  function blockHead(trackNumber, rel, flags) { return cat([vintSize(trackNumber), new Uint8Array([(rel >> 8) & 255, rel & 255, flags])]); }

  /**
   * The whole file as pieces. clusters = [{ time (ticks), packets: [{ trackNumber, time, duration, key,
   * invisible, discardable, lacing, group, refs, discardPadding, additions, size, ref }] }]; the packet
   * data stays a reference ({ ref, size } in parts) unless `packet.data` is given.
   */
  M.layout = function (m, clusters, opts) {
    opts = opts || {};
    var head = [], parts = [], cues = [];
    var info = m.info && m.info.raw && !m.info.changed ? m.info.raw : el(ID.Info, [uintEl(ID.TimestampScale, (m.info && m.info.timestampScale) || 1000000)]
      .concat(m.info && m.info.duration ? [floatEl(ID.Duration, m.info.duration * 1e9 / ((m.info && m.info.timestampScale) || 1000000))] : [])
      .concat(m.info && m.info.title ? [strEl(ID.Title, m.info.title)] : [])
      .concat([strEl(ID.MuxingApp, opts.app || 'BloodFlow'), strEl(ID.WritingApp, opts.app || 'BloodFlow')]));
    head.push(info, el(ID.Tracks, m.tracks.map(trackEntry)));
    var ch = m.chaptersRaw && !m.chaptersChanged ? m.chaptersRaw : chaptersEl(m.chapters);
    if (ch) head.push(ch);
    var at = m.attachmentsRaw && !m.attachmentsChanged ? m.attachmentsRaw : attachmentsEl(m.attachments && m.attachments.filter(function (a) { return a.data; }));
    if (at) head.push(at);
    var tg = m.tagsRaw && !m.tagsChanged ? m.tagsRaw : tagsEl(m.tags);
    if (tg) head.push(tg);
    var headBytes = cat(head), segOff = headBytes.length, body = [];
    var video = m.tracks.filter(function (t) { return t.type === 'video'; })[0];
    clusters.forEach(function (c) {
      var blocks = [], size = 0, first = true;
      c.packets.forEach(function (p) {
        var rel = p.time - c.time, flags = p.lacing | (p.invisible ? 0x08 : 0);
        var data = p.data ? p.data : { ref: p.ref, size: p.size }, dlen = p.data ? p.data.length : p.size;
        if (!p.group) {
          var h = blockHead(p.trackNumber, rel, flags | (p.key ? 0x80 : 0) | (p.discardable ? 0x01 : 0));
          var hdr = cat([idBytes(ID.SimpleBlock), vintSize(h.length + dlen), h]);
          blocks.push(hdr, data); size += hdr.length + dlen;
        } else {
          var bh = blockHead(p.trackNumber, rel, flags), extra = [];
          if (p.duration !== null && p.duration !== undefined) extra.push(uintEl(ID.BlockDuration, p.duration));
          (p.refs || []).forEach(function (r) { extra.push(sintEl(ID.ReferenceBlock, r)); });
          if (p.discardPadding) extra.push(sintEl(ID.DiscardPadding, p.discardPadding));
          if (p.additions && p.additions.length) extra.push(el(ID.BlockAdditions, p.additions.map(function (a) { return el(ID.BlockMore, [uintEl(ID.BlockAddID, a[0]), el(ID.BlockAdditional, a[1])]); })));
          var blockHdr = cat([idBytes(ID.Block), vintSize(bh.length + dlen), bh]), tail = cat(extra);
          var groupLen = blockHdr.length + dlen + tail.length, gh = cat([idBytes(ID.BlockGroup), vintSize(groupLen)]);
          blocks.push(gh, blockHdr, data, tail); size += gh.length + groupLen;
        }
        if (first && video && p.trackNumber === video.number && p.key) { first = false; }
      });
      var ts = uintEl(ID.Timestamp, c.time), ch2 = cat([idBytes(ID.Cluster), vintSize(ts.length + size, 8), ts]);
      cues.push({ time: c.time, pos: segOff, track: c.cueTrack || (video ? video.number : (m.tracks[0] && m.tracks[0].number) || 1) });
      body.push(ch2); body.push.apply(body, blocks);
      segOff += ch2.length + size;
    });
    var cueEl = el(ID.Cues, cues.filter(function (c, i) { return i === 0 || clusters[i].cueable !== false; }).map(function (c) {
      return el(ID.CuePoint, [uintEl(ID.CueTime, c.time), el(ID.CueTrackPositions, [uintEl(ID.CueTrack, c.track), uintEl(ID.CueClusterPosition, c.pos)])]);
    }));
    var segSize = segOff + cueEl.length;
    var ebml = el(ID.EBML, [uintEl(ID.EBMLVersion, 1), uintEl(ID.EBMLReadVersion, 1), uintEl(ID.EBMLMaxIDLength, 4), uintEl(ID.EBMLMaxSizeLength, 8),
      strEl(ID.DocType, opts.docType || 'matroska'), uintEl(ID.DocTypeVersion, 4), uintEl(ID.DocTypeReadVersion, 2)]);
    parts.push(ebml, cat([idBytes(ID.Segment), vintSize(segSize, 8)]), headBytes);
    body.forEach(function (x) { parts.push(x); });
    parts.push(cueEl);
    var total = 0;
    parts.forEach(function (x) { total += x.length !== undefined && !x.ref ? x.length : x.size; });
    return { size: total, parts: parts };
  };

  /** Clusters of about two seconds that start on video key frames when there is video. */
  M.clusterize = function (m, packets) {
    var out = [], cur = null, video = m.tracks.filter(function (t) { return t.type === 'video'; })[0], scale = (m.info && m.info.timestampScale) || 1000000;
    var span = 2e9 / scale, limit = 32000;
    packets.forEach(function (p) {
      var t = m.tracks[p.track], key = video ? (p.track === m.tracks.indexOf(video) && p.key) : true;
      if (!cur || p.time - cur.time > limit || p.time < cur.time || (key && p.time - cur.time >= span)) { cur = { time: p.time, packets: [], cueable: key || !video }; out.push(cur); }
      var q = Object.assign({}, p, { trackNumber: t.number });
      cur.packets.push(q);
    });
    return out;
  };

  M.write = function (m, packets, opts) {
    var lay = M.layout(m, M.clusterize(m, packets), opts);
    return cat(lay.parts);
  };

  M._internal = { readId: readId, readSize: readSize, children: children, uint: uint, text: text };
  root.Matroska = M;
})(typeof self !== 'undefined' ? self : this);
