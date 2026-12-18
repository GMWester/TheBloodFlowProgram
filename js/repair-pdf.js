/*!
 * BloodReEncoder repair: PDF documents. A missing or wrong index of objects (cross-reference
 * table or stream) is rebuilt from the objects found; a cut-off PDF keeps every complete object
 * and gets a proper end; a lost catalog or page list is made again from the pages found. The
 * objects themselves are kept byte for byte. A locked PDF stays locked. Licensed GPL-2.0-only.
 *
 *   RepairPDF.check(bytes)              -> { ok, objects, pages, problems }
 *   RepairPDF.look(file, kind)          -> Promise<{ problems, note }>
 *   RepairPDF.repair(file, kind, opts)  -> Promise<{ status, parts, fixed, lost, notes, check, error }>
 */
(function (root) {
  'use strict';
  var P = {}, LOOK_ALL = 128 << 20;
  var WS = new Uint8Array(256), DL = new Uint8Array(256);
  [0, 9, 10, 12, 13, 32].forEach(function (c) { WS[c] = 1; });
  '()<>[]{}/%'.split('').forEach(function (c) { DL[c.charCodeAt(0)] = 1; });
  function latin(b, s, e) { var o = ''; for (var i = s; i < e; i += 8192) o += String.fromCharCode.apply(null, b.subarray(i, Math.min(e, i + 8192))); return o; }
  function bytes(s) { var o = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) o[i] = s.charCodeAt(i) & 255; return o; }
  function at(b, p, s) { for (var i = 0; i < s.length; i++) if (b[p + i] !== s.charCodeAt(i)) return false; return true; }
  function find(b, s, from, to) {
    to = to === undefined ? b.length : Math.min(to, b.length);
    var c = s.charCodeAt(0), i = from;
    for (;;) { i = b.indexOf(c, i); if (i < 0 || i + s.length > to) return -1; if (at(b, i, s)) return i; i++; }
  }
  function findLast(b, s, from) { for (var i = b.length - s.length; i >= from; i--) if (b[i] === s.charCodeAt(0) && at(b, i, s)) return i; return -1; }
  function concat(parts) { var n = 0; parts.forEach(function (p) { n += p.length; }); var o = new Uint8Array(n), x = 0; parts.forEach(function (p) { o.set(p, x); x += p.length; }); return o; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // ------------------------------------------------------------------ values
  function skip(b, p) {
    var n = b.length;
    for (;;) {
      while (p < n && WS[b[p]]) p++;
      if (p < n && b[p] === 37) { while (p < n && b[p] !== 10 && b[p] !== 13) p++; continue; }
      return p;
    }
  }
  function word(b, p) { var e = p; while (e < b.length && !WS[b[e]] && !DL[b[e]]) e++; return e; }
  function isDict(v) { return !!v && typeof v === 'object' && v.$raw !== undefined; }
  function digits(b, s, e) { if (s >= e) return false; for (var i = s; i < e; i++) if (b[i] < 48 || b[i] > 57) return false; return true; }
  /**
   * The value at p: { v, s, e }. v is a number, a name ('/Type'), { ref, gen }, an array, a
   * dictionary (keys without '/', and $raw: where each value's text is), { str }, { hex },
   * true, false, null or { kw }.
   */
  function value(b, p, depth) {
    depth = depth || 0;
    if (depth > 64) return null;
    p = skip(b, p);
    var n = b.length, c = b[p], e;
    if (p >= n) return null;
    if (c === 47) { e = word(b, p + 1); return { v: latin(b, p, e), s: p, e: e }; }
    if (c === 40) {
      var d = 1;
      for (e = p + 1; e < n && d; e++) { var x = b[e]; if (x === 92) e++; else if (x === 40) d++; else if (x === 41) d--; }
      return d ? null : { v: { str: true }, s: p, e: e };
    }
    if (c === 60 && b[p + 1] === 60) {
      var dict = {}, raw = {};
      for (e = p + 2; ;) {
        e = skip(b, e);
        if (e >= n) return null;
        if (b[e] === 62 && b[e + 1] === 62) { e += 2; break; }
        if (b[e] !== 47) return null;
        var ke = word(b, e + 1), val = value(b, ke, depth + 1);
        if (!val) return null;
        dict[latin(b, e + 1, ke)] = val.v;
        raw[latin(b, e + 1, ke)] = [val.s, val.e];
        e = val.e;
      }
      Object.defineProperty(dict, '$raw', { value: raw });
      return { v: dict, s: p, e: e };
    }
    if (c === 60) { e = b.indexOf(62, p); return e < 0 ? null : { v: { hex: true }, s: p, e: e + 1 }; }
    if (c === 91) {
      var arr = [];
      for (e = p + 1; ;) {
        e = skip(b, e);
        if (e >= n) return null;
        if (b[e] === 93) { e++; break; }
        var it = value(b, e, depth + 1);
        if (!it) return null;
        arr.push(it.v);
        e = it.e;
      }
      return { v: arr, s: p, e: e };
    }
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      e = word(b, p);
      var num = +latin(b, p, e);
      if (isNaN(num)) return null;
      if (digits(b, p, e)) {
        var q = skip(b, e), qe = word(b, q), r = skip(b, qe);
        if (digits(b, q, qe) && b[r] === 82 && (r + 1 >= n || WS[b[r + 1]] || DL[b[r + 1]])) return { v: { ref: num, gen: +latin(b, q, qe) }, s: p, e: r + 1 };
      }
      return { v: num, s: p, e: e };
    }
    e = word(b, p);
    if (e === p) return null;
    var w = latin(b, p, e);
    return { v: w === 'true' ? true : w === 'false' ? false : w === 'null' ? null : { kw: w }, s: p, e: e };
  }

  // ------------------------------------------------------------------ objects
  /** Every "n g obj" in the bytes from `from`: { num, gen, start, body }. */
  function headers(b, from) {
    var out = [], i = from;
    for (;;) {
      i = b.indexOf(0x6f, i);
      if (i < 0) break;
      if (b[i + 1] === 0x62 && b[i + 2] === 0x6a && (i + 3 >= b.length || WS[b[i + 3]] || DL[b[i + 3]]) && i > from && WS[b[i - 1]]) {
        var p = i - 1;
        while (p > from && WS[b[p]]) p--;
        var ge = p + 1;
        while (p >= from && b[p] >= 48 && b[p] <= 57) p--;
        var gs = p + 1;
        if (gs < ge && p >= from && WS[b[p]]) {
          while (p > from && WS[b[p]]) p--;
          var ne = p + 1;
          while (p >= from && b[p] >= 48 && b[p] <= 57) p--;
          var ns = p + 1;
          if (ns < ne && ne - ns < 11 && ge - gs < 6 && (p < from || WS[b[p]] || DL[b[p]] || (p >= from + 5 && at(b, p - 5, 'endobj')))) {
            out.push({ num: +latin(b, ns, ne), gen: +latin(b, gs, ge), start: ns, body: i + 3 });
          }
        }
      }
      i++;
    }
    return out;
  }
  /** The stream after a dictionary ending at p: { dataStart, dataEnd, after } or null (no stream), or false (cut off). */
  function streamAfter(b, p, dict) {
    if (!at(b, p, 'stream')) return null;
    var ds = p + 6;
    if (b[ds] === 13) ds++;
    if (b[ds] === 10) ds++;
    var len = dict && typeof dict.Length === 'number' ? dict.Length : -1;
    if (len >= 0 && ds + len <= b.length) { var q = skip(b, ds + len); if (at(b, q, 'endstream')) return { dataStart: ds, dataEnd: ds + len, after: q + 9 }; }
    var k = find(b, 'endstream', ds);
    if (k < 0) return false;
    var de = k;
    if (b[de - 1] === 10) de--;
    if (b[de - 1] === 13) de--;
    return { dataStart: ds, dataEnd: Math.max(ds, de), after: k + 9 };
  }
  /**
   * Every object in the file, in order: { num, gen, start, end, complete, dict, vs, ve,
   * dataStart, dataEnd, closed (has its endobj) }. Headers inside a stream's data are skipped.
   */
  function scan(b, from) {
    var hs = headers(b, from), list = [], guard = from;
    function nextFrom(i, p) { for (var j = i + 1; j < hs.length; j++) if (hs[j].start >= p) return hs[j].start; return b.length; }
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      if (h.start < guard) continue;
      var o = { num: h.num, gen: h.gen, start: h.start, complete: false }, v = value(b, h.body), nextAt = nextFrom(i, h.body);
      if (!v || v.e > nextAt) { o.end = nextAt; list.push(o); continue; }
      o.vs = v.s; o.ve = v.e; o.value = v.v; o.dict = isDict(v.v) ? v.v : null;
      var p = skip(b, v.e), s = streamAfter(b, p, o.dict);
      if (s === false) { list.push(o); guard = b.length; break; }
      if (s) { o.dataStart = s.dataStart; o.dataEnd = s.dataEnd; p = s.after; nextAt = nextFrom(i, p); guard = p; }
      var e = find(b, 'endobj', p, nextAt);
      o.complete = true;
      o.closed = e >= 0;
      o.end = e >= 0 ? e + 6 : p;
      guard = o.end;
      list.push(o);
    }
    return list;
  }
  /** One object at p, as an index points to it: { num, gen, dict, value, vs, ve, dataStart, dataEnd } or null. */
  function objectAt(b, p) {
    p = skip(b, p);
    var e1 = word(b, p), q = skip(b, e1), e2 = word(b, q), r = skip(b, e2);
    if (!digits(b, p, e1) || !digits(b, q, e2) || !at(b, r, 'obj')) return null;
    var v = value(b, r + 3);
    if (!v) return null;
    var o = { num: +latin(b, p, e1), gen: +latin(b, q, e2), value: v.v, dict: isDict(v.v) ? v.v : null, vs: v.s, ve: v.e };
    var s = streamAfter(b, skip(b, v.e), o.dict);
    if (s) { o.dataStart = s.dataStart; o.dataEnd = s.dataEnd; }
    return o;
  }

  // ------------------------------------------------------------------ streams
  function inflate(d) {
    var F = root.fflate;
    if ((d[0] & 15) === 8 && ((d[0] << 8) | d[1]) % 31 === 0) return F.unzlibSync(d);
    return F.inflateSync(d);
  }
  function paeth(a, b, c) { var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
  function unpredict(d, parms) {
    var colors = parms.Colors || 1, bpc = parms.BitsPerComponent || 8, cols = parms.Columns || 1;
    var bpp = Math.max(1, Math.ceil(colors * bpc / 8)), row = Math.ceil(cols * colors * bpc / 8), rows = Math.floor(d.length / (row + 1));
    var out = new Uint8Array(rows * row), prev = new Uint8Array(row);
    for (var r = 0; r < rows; r++) {
      var t = d[r * (row + 1)], src = r * (row + 1) + 1, cur = out.subarray(r * row, (r + 1) * row);
      for (var i = 0; i < row; i++) {
        var a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        cur[i] = (d[src + i] + (t === 1 ? a : t === 2 ? up : t === 3 ? (a + up) >> 1 : t === 4 ? paeth(a, up, c) : 0)) & 255;
      }
      prev = cur;
    }
    return out;
  }
  /** A stream's data unpacked (Flate or none); null for filters this repair does not unpack; throws when damaged. */
  function decode(b, o) {
    var f = o.dict.Filter, parms = o.dict.DecodeParms;
    if (Array.isArray(f)) { if (f.length !== 1) return null; f = f[0]; if (Array.isArray(parms)) parms = parms[0]; }
    var d = b.subarray(o.dataStart, o.dataEnd);
    if (f === undefined) return d;
    if (f !== '/FlateDecode' && f !== '/Fl') return null;
    d = inflate(d);
    return isDict(parms) && parms.Predictor >= 10 ? unpredict(d, parms) : d;
  }
  /** The objects in an object stream: [{ num, s, e }] in its unpacked data, or null. */
  function unpack(b, o) {
    var d;
    try { d = decode(b, o); } catch (e) { return null; }
    if (!d || typeof o.dict.N !== 'number' || typeof o.dict.First !== 'number') return null;
    var list = [], p = 0;
    for (var i = 0; i < o.dict.N; i++) {
      var a = value(d, p), c = a && value(d, a.e);
      if (!c || typeof a.v !== 'number' || typeof c.v !== 'number') return null;
      list.push({ num: a.v, s: o.dict.First + c.v });
      p = c.e;
    }
    list.forEach(function (x, i) { x.e = i + 1 < list.length ? list[i + 1].s : d.length; });
    return { data: d, list: list };
  }

  // ------------------------------------------------------------------ the index
  function classic(b, p) {
    var e = p + 4, entries = {};
    for (;;) {
      var a = value(b, e);
      if (!a) return null;
      if (a.v && a.v.kw === 'trailer') { var t = value(b, a.e); return t && isDict(t.v) ? { entries: entries, trailer: t.v, src: b } : null; }
      var c = value(b, a.e);
      if (typeof a.v !== 'number' || !c || typeof c.v !== 'number') return null;
      e = c.e;
      for (var k = 0; k < c.v; k++) {
        var x = value(b, e), y = x && value(b, x.e), z = y && value(b, y.e);
        if (!z || typeof x.v !== 'number' || typeof y.v !== 'number' || !z.v || !z.v.kw) return null;
        entries[a.v + k] = z.v.kw === 'n' ? { type: 1, off: x.v, gen: y.v } : { type: 0 };
        e = z.e;
      }
    }
  }
  function xrefStream(b, p) {
    var o = objectAt(b, p);
    if (!o || !o.dict || o.dict.Type !== '/XRef' || o.dataStart === undefined) return null;
    var d;
    try { d = decode(b, o); } catch (e) { return null; }
    var W = o.dict.W, size = o.dict.Size, idx = o.dict.Index || [0, size], entries = {}, q = 0;
    if (!d || !Array.isArray(W) || W.length < 3 || typeof size !== 'number') return null;
    function field(w, dflt) { if (!w) return dflt; var v = 0; for (var i = 0; i < w; i++) v = v * 256 + d[q++]; return v; }
    for (var k = 0; k + 1 < idx.length; k += 2) {
      for (var num = idx[k]; num < idx[k] + idx[k + 1]; num++) {
        if (q + W[0] + W[1] + W[2] > d.length) return null;
        var t = field(W[0], 1), f2 = field(W[1], 0), f3 = field(W[2], 0);
        entries[num] = t === 1 ? { type: 1, off: f2, gen: f3 } : t === 2 ? { type: 2, stm: f2, idx: f3 } : { type: 0 };
      }
    }
    return { entries: entries, trailer: o.dict, src: b };
  }
  /** The index the file has, from startxref back through /Prev and /XRefStm. */
  function readIndex(b, hdr) {
    var sx = findLast(b, 'startxref', Math.max(hdr, b.length - 4096));
    if (sx < 0) return { missing: true };
    var v = value(b, sx + 9);
    if (!v || typeof v.v !== 'number') return { broken: true };
    var entries = {}, trailer = null, todo = [v.v], seen = {}, broken = false;
    function section(off) { var p = hdr + off; if (p < hdr || p >= b.length) return null; var q = skip(b, p); return at(b, q, 'xref') ? classic(b, q) : xrefStream(b, q); }
    while (todo.length) {
      var off = todo.shift();
      if (seen[off]) continue;
      seen[off] = 1;
      var sec = section(off);
      if (!sec) { broken = true; break; }
      if (typeof sec.trailer.XRefStm === 'number') {
        var hy = section(sec.trailer.XRefStm);
        if (hy) for (var h in hy.entries) if (!sec.entries[h] || sec.entries[h].type === 0) sec.entries[h] = hy.entries[h];
      }
      for (var k in sec.entries) if (!(k in entries)) entries[k] = sec.entries[k];
      if (!trailer) trailer = { dict: sec.trailer, src: sec.src };
      if (typeof sec.trailer.Prev === 'number') todo.push(sec.trailer.Prev);
    }
    return { entries: entries, trailer: trailer, broken: broken };
  }
  function headerAt(b) { var p = find(b, '%PDF-', 0, Math.min(b.length, 1024 + 5)); return p; }

  P.check = function (b) {
    var hdr = headerAt(b), problems = [];
    var out = function () { return { ok: !problems.length, objects: count, pages: pages, problems: problems }; };
    var count = 0, pages = 0;
    if (hdr < 0) { problems.push('it does not start as a PDF'); return out(); }
    var x = readIndex(b, hdr);
    if (x.missing) { problems.push('its index of objects is missing (the file was cut off)'); return out(); }
    if (!x.trailer) { problems.push('its index cannot be read'); return out(); }
    var stms = {}, wrong = 0;
    function stm(num) {
      if (stms[num] !== undefined) return stms[num];
      var en = x.entries[num], o = en && en.type === 1 ? objectAt(b, hdr + en.off) : null;
      return (stms[num] = o && o.num === +num && o.dict && o.dict.Type === '/ObjStm' ? unpack(b, o) : null);
    }
    function resolve(ref) {
      var en = ref && x.entries[ref.ref];
      if (!en) return null;
      if (en.type === 1) { var o = objectAt(b, hdr + en.off); return o && o.num === ref.ref ? o.value : null; }
      if (en.type === 2) { var s = stm(en.stm), it = s && s.list[en.idx]; if (!it) return null; var v = value(s.data, it.s); return v ? v.v : null; }
      return null;
    }
    for (var k in x.entries) {
      var en = x.entries[k];
      if (en.type === 1) { count++; var o = objectAt(b, hdr + en.off); if (!o || o.num !== +k) wrong++; }
      else if (en.type === 2) { count++; var s = stm(en.stm); if (!s || !s.list[en.idx] || s.list[en.idx].num !== +k) wrong++; }
    }
    if (x.broken) problems.push('its index cannot be read');
    if (wrong) problems.push('its index points to the wrong place for ' + plural(wrong, 'object', 'objects'));
    var cat = resolve(x.trailer.dict.Root);
    if (!isDict(cat) || cat.Type !== '/Catalog') problems.push('its catalog is missing');
    else {
      var pg = resolve(cat.Pages);
      if (!isDict(pg)) problems.push('its page list is missing');
      else pages = typeof pg.Count === 'number' ? pg.Count : 0;
    }
    return out();
  };

  // ------------------------------------------------------------------ the rebuild
  /** Compressed parts that cannot be unpacked (a locked PDF's are scrambled: not counted). */
  function damagedStreams(b, objs) {
    var n = 0;
    objs.forEach(function (o) {
      if (!o.complete || o.dataStart === undefined || !o.dict) return;
      var f = Array.isArray(o.dict.Filter) && o.dict.Filter.length === 1 ? o.dict.Filter[0] : o.dict.Filter;
      if (f !== '/FlateDecode' && f !== '/Fl') return;
      try { inflate(b.subarray(o.dataStart, o.dataEnd)); } catch (e) { n++; }
    });
    return n;
  }
  function lastTrailer(b, hdr, objs) {
    var t = findLast(b, 'trailer', hdr), best = null;
    if (t >= 0) { var v = value(b, t + 7); if (v && isDict(v.v)) best = { dict: v.v, src: b, at: t }; }
    for (var i = objs.length - 1; i >= 0; i--) {
      var o = objs[i];
      if (o.complete && o.dict && o.dict.Type === '/XRef') { if (!best || o.start > best.at) best = { dict: o.dict, src: b, at: o.start }; break; }
    }
    return best;
  }

  function rebuild(b, hdr, file) {
    var objs = scan(b, hdr), latest = {}, maxNum = 0, cut = false, incomplete = 0, lockedStm = false;
    objs.forEach(function (o) {
      if (!o.complete) { incomplete++; return; }
      latest[o.num] = { type: 1, o: o, pos: o.start, gen: o.gen };
      maxNum = Math.max(maxNum, o.num);
    });
    cut = objs.length > 0 && !objs[objs.length - 1].complete;
    var idx = readIndex(b, hdr), tr = (idx.trailer && idx.trailer.dict.Root ? idx.trailer : null) || lastTrailer(b, hdr, objs);
    var trd = tr ? tr.dict : {}, encrypted = trd.Encrypt !== undefined;
    var packed = {};
    objs.forEach(function (o) {
      if (!o.complete || !o.dict || o.dict.Type !== '/ObjStm') return;
      var u = unpack(b, o);
      if (!u) { if (encrypted) lockedStm = true; return; }
      packed[o.num] = u;
      u.list.forEach(function (x, i) {
        var cur = latest[x.num];
        if (!cur || cur.pos < o.start) { latest[x.num] = { type: 2, stm: o.num, idx: i, pos: o.start, gen: 0, data: u.data, s: x.s, e: x.e }; maxNum = Math.max(maxNum, x.num); }
      });
    });
    function dictOf(en) {
      if (!en) return null;
      if (en.type === 1) return en.o.dict;
      var v = value(en.data, en.s);
      return v && isDict(v.v) ? v.v : null;
    }
    function rawOf(en) { return en.type === 1 ? latin(b, en.o.vs, en.o.ve) : (function () { var v = value(en.data, en.s); return latin(en.data, v.s, v.e); })(); }
    var nums = Object.keys(latest).map(Number).sort(function (a, c) { return latest[a].pos - latest[c].pos || (latest[a].idx || 0) - (latest[c].idx || 0); });
    var rootNum = trd.Root && latest[trd.Root.ref] && isDict(dictOf(latest[trd.Root.ref])) && dictOf(latest[trd.Root.ref]).Type === '/Catalog' ? trd.Root.ref : -1;
    if (rootNum < 0) for (var r = nums.length - 1; r >= 0; r--) { var dd = dictOf(latest[nums[r]]); if (dd && dd.Type === '/Catalog') { rootNum = nums[r]; break; } }
    var pageList = nums.filter(function (n) { var d = dictOf(latest[n]); return d && d.Type === '/Page'; });
    var cat = rootNum >= 0 ? dictOf(latest[rootNum]) : null;
    var needPages = !cat || !(cat.Pages && latest[cat.Pages.ref] && isDict(dictOf(latest[cat.Pages.ref])));
    // pages are not made up from page contents alone: their size and font names went with them
    if (needPages && !pageList.length) return { error: 'No pages could be found in this PDF: the part that held them was cut off (many programs write the pages last), so there is nothing to show' };

    // the kept part of the file, then the new objects and the index
    var complete = objs.filter(function (o) { return o.complete; });
    if (!complete.length) return { error: 'No complete object could be found in this PDF' };
    var lastObj = complete[complete.length - 1], keepEnd = lastObj.end, base = keepEnd - hdr;
    var tail = [], tlen = 0, extra = {}, fixed = [], notes = [], lost = [];
    function put(x) { var y = typeof x === 'string' ? bytes(x) : x; tail.push(y); tlen += y.length; }
    put(lastObj.closed ? '\n' : '\nendobj\n');
    function addObj(num, gen, body) { extra[num] = { type: 1, off: base + tlen, gen: gen }; put(num + ' ' + gen + ' obj\n' + body + '\nendobj\n'); maxNum = Math.max(maxNum, num); }
    var next = maxNum + 1;
    if (needPages) {
      var pagesNum = next++;
      addObj(pagesNum, 0, '<< /Type /Pages /Kids [' + pageList.map(function (n) { return n + ' ' + latest[n].gen + ' R'; }).join(' ') + '] /Count ' + pageList.length + ' >>');
      if (cat) {
        var text = rawOf(latest[rootNum]);
        text = /\/Pages\s+\d+\s+\d+\s+R/.test(text) ? text.replace(/\/Pages\s+\d+\s+\d+\s+R/, '/Pages ' + pagesNum + ' 0 R') : text.replace(/>>\s*$/, ' /Pages ' + pagesNum + ' 0 R >>');
        addObj(rootNum, latest[rootNum].gen, text);
        fixed.push('its page list was lost; a new one was made from the ' + plural(pageList.length, 'page', 'pages') + ' found');
      } else {
        rootNum = next++;
        addObj(rootNum, 0, '<< /Type /Catalog /Pages ' + pagesNum + ' 0 R >>');
        fixed.push('its catalog and page list were lost; new ones were made from the ' + plural(pageList.length, 'page', 'pages') + ' found');
      }
      notes.push('pages that took their size or fonts from the lost part may look different');
    }
    // the entries of the new index
    var entries = {}, size = maxNum + 1, useStream = false, big = false;
    nums.forEach(function (n) { var en = latest[n]; entries[n] = en.type === 1 ? { type: 1, off: en.o.start - hdr, gen: en.gen } : { type: 2, stm: en.stm, idx: en.idx }; if (en.type === 2) useStream = true; });
    for (var x in extra) entries[x] = extra[x];
    var trailerKeys = '';
    if (trd.Info && latest[trd.Info.ref]) trailerKeys += ' /Info ' + trd.Info.ref + ' ' + trd.Info.gen + ' R';
    ['ID', 'Encrypt'].forEach(function (k) { if (trd.$raw && trd.$raw[k]) trailerKeys += ' /' + k + ' ' + latin(tr.src, trd.$raw[k][0], trd.$raw[k][1]); });
    var rootText = ' /Root ' + rootNum + ' ' + (entries[rootNum] && entries[rootNum].gen || 0) + ' R';
    if (!useStream) {
      var xoff = base + tlen, rows = ['xref\n0 ' + size + '\n'];
      // the free list: each free number points to the next one (worked out once, from the top)
      var nextFree = new Array(size), upcoming = 0;
      for (var q = size - 1; q >= 0; q--) { nextFree[q] = upcoming; if (q && (!entries[q] || entries[q].type !== 1)) upcoming = q; }
      for (var n = 0; n < size; n++) {
        var en = entries[n];
        if (n === 0) rows.push(String(nextFree[0]).padStart(10, '0') + ' 65535 f\r\n');
        else if (!en || en.type !== 1) rows.push(String(nextFree[n]).padStart(10, '0') + ' 00000 f\r\n');
        else rows.push(String(en.off).padStart(10, '0') + ' ' + String(en.gen).padStart(5, '0') + ' n\r\n');
      }
      put(rows.join('') + 'trailer\n<< /Size ' + size + rootText + trailerKeys + ' >>\nstartxref\n' + xoff + '\n%%EOF\n');
    } else {
      var xnum = size;
      size += 1;
      var soff = base + tlen;
      entries[xnum] = { type: 1, off: soff, gen: 0 };
      Object.keys(entries).forEach(function (k) { if (entries[k].type === 1 && entries[k].off >= 4294967296) big = true; });
      var w2 = big ? 8 : 4, rec = 1 + w2 + 2, data = new Uint8Array(size * rec);
      for (var m = 0; m < size; m++) {
        var e2 = entries[m], o2 = m * rec, t = e2 ? e2.type : 0, a2 = !e2 ? 0 : t === 1 ? e2.off : t === 2 ? e2.stm : 0, b2 = !e2 ? (m === 0 ? 65535 : 0) : t === 1 ? e2.gen : t === 2 ? e2.idx : 0;
        data[o2] = t;
        for (var j = w2 - 1, v2 = a2; j >= 0; j--) { data[o2 + 1 + j] = v2 % 256; v2 = Math.floor(v2 / 256); }
        data[o2 + 1 + w2] = (b2 >> 8) & 255;
        data[o2 + 2 + w2] = b2 & 255;
      }
      var z = root.fflate.zlibSync(data);
      put(xnum + ' 0 obj\n<< /Type /XRef /Size ' + size + ' /W [1 ' + w2 + ' 2]' + rootText + trailerKeys + ' /Filter /FlateDecode /Length ' + z.length + ' >>\nstream\n');
      put(z);
      put('\nendstream\nendobj\nstartxref\n' + soff + '\n%%EOF\n');
    }
    var count = Object.keys(entries).filter(function (k) { return entries[k].type; }).length;
    if (cut || idx.missing) fixed.unshift('it was cut off: everything that was complete was kept and it has a proper end now');
    fixed.unshift('its index of objects was missing or wrong, so some apps could not open it; it was rebuilt from the ' + plural(count, 'object', 'objects') + ' found');
    if (hdr > 0) fixed.push(hdr + ' bytes of junk before the start were removed');
    if (incomplete) lost.push(incomplete === 1 ? 'an object at the end was cut off: pages or pictures in it may be missing' : incomplete + ' objects were cut off or damaged: pages or pictures in them may be missing');
    if (lockedStm) notes.push('it is locked with a password, so the objects packed inside it could not be listed: some parts may be missing');
    var head = file && file.slice ? file.slice(hdr, keepEnd) : b.subarray(hdr, keepEnd);
    return { parts: [head].concat(tail), bytes: concat([b.subarray(hdr, keepEnd)].concat(tail)), fixed: fixed, lost: lost, notes: notes, objs: objs, encrypted: encrypted };
  }

  P.look = function (file) {
    if (file.size > LOOK_ALL) {
      return file.read(file.size - 4096, file.size).then(function (t) {
        var ok = find(t, 'startxref', 0) >= 0 && find(t, '%%EOF', 0) >= 0;
        return { problems: ok ? [] : ['its index of objects is missing (the file was cut off)'], note: ok ? 'Its index is there; Repair checks every object' : '' };
      });
    }
    return file.read(0, file.size).then(function (b) {
      var c = P.check(b), hdr = headerAt(b);
      if (hdr > 0) c.problems.push(hdr + ' bytes of junk come before the start');
      return { problems: c.problems, note: c.problems.length ? '' : 'Its index points to every object (' + plural(c.pages, 'page', 'pages') + ')' };
    });
  };

  P.repair = function (file, kind, opts) {
    opts = opts || {};
    var stage = opts.onStage || function () {};
    stage('Reading the PDF');
    return file.read(0, file.size).then(function (b) {
      var hdr = headerAt(b);
      if (hdr < 0) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: 'This does not start as a PDF' };
      var c = P.check(b);
      if (c.ok && hdr === 0) {
        var x = readIndex(b, 0), locked = x.trailer && x.trailer.dict.Encrypt !== undefined;
        var bad = locked ? 0 : damagedStreams(b, scan(b, 0));
        if (bad) {
          return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: plural(bad, 'compressed part is', 'compressed parts are') + ' damaged and cannot be unpacked: what is in ' + (bad === 1 ? 'it' : 'them') + ' may be missing or look wrong. Damaged parts inside a PDF cannot be repaired; its structure is right, so it was not changed' };
        }
        return { status: 'fine', fixed: [], lost: [], notes: [], check: 'its index points to every one of its ' + c.objects + ' objects (' + plural(c.pages, 'page', 'pages') + ')' };
      }
      stage('Finding every object and writing the index again');
      var r = rebuild(b, hdr, file);
      if (r.error) return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: r.error };
      var bad2 = r.encrypted ? 0 : damagedStreams(b, r.objs);
      if (bad2) r.notes.push(plural(bad2, 'compressed part is', 'compressed parts are') + ' damaged and cannot be unpacked: what is in ' + (bad2 === 1 ? 'it' : 'them') + ' may be missing or look wrong');
      stage('Checking the result');
      var after = P.check(r.bytes);
      if (!after.ok) return { status: 'failed', fixed: r.fixed, lost: r.lost, notes: r.notes, check: '', error: 'The rebuilt PDF does not read back as it should (' + after.problems.join('; ') + ')' };
      return { status: 'repaired', parts: r.parts, ext: kind && kind.ext, fixed: r.fixed, lost: r.lost, notes: r.notes, check: 'every one of its ' + after.objects + ' objects is where its new index says (' + plural(after.pages, 'page', 'pages') + ')' };
    });
  };

  root.RepairPDF = P;
})(typeof self !== 'undefined' ? self : this);
