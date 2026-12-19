/*!
 * The Blood Flow Zip Archive (.bfza), BloodFlow's own archive format (FORMAT-bfza.md). Shared by
 * BloodZip, BloodExtractor and BloodReEncoder: keep the copies the same. zstd comes from outside
 * (`pack` and `unpack`), so this file needs nothing else. Licensed GPL-2.0-only.
 *
 *   BFZA.SETTINGS = { fast, balanced, smallest }: { id, level, block }
 *   BFZA.make(entries, opts) -> Promise<{ size, raw, packed, files, folders, blocks, stored, dupes }>
 *     entries: [{ path, kind: 'file' | 'folder', size, modified, mode, read(from, to) -> Promise<Uint8Array> }]
 *     opts: { setting, level, block, pack(raw, level, dict) -> Promise<Uint8Array> (must not detach raw; dict:
 *             with BloodFlow's dictionary, lib/bfza.dict), dictionary (false: never use it),
 *             sink(bytes) -> Promise (the archive, in order), parallel (blocks packed at once),
 *             onProgress({ done, total, written }), id (16 bytes), made (ms) }
 *   BFZA.open(reader, { unpack }) -> Promise<Archive>
 *     reader: { size, read(from, to) -> Promise<Uint8Array> }; unpack(data, rawSize, dict) -> Uint8Array
 *     (dict: packed with BloodFlow's dictionary); dictionary: false when the reader does not have it
 *     Archive: { info, entries, blocks, problems, read(entry), stream(entry, put), check(onProgress) }
 *     entries: { path, kind, size, offset, crc, crcKnown, modified, mode, lost }
 *   BFZA.order(entries), BFZA.safePath(path) -> path | null
 *   For repairs: header(opts), frame(type, payload), records(list), parseRecords(bytes), crc32(bytes, crc), u64(n)
 */
(function (root) {
  'use strict';
  var B = {};
  var MAGIC = [0x89, 0x42, 0x46, 0x5a, 0x41, 0x0d, 0x0a, 0x1a];
  var VERSION = 1, MIN_READER = 1, HEADER = 64, FRAME = 16, BLOCK_HEAD = 20, TRAILER = 48;
  var MiB = 1048576, CACHE = 64 * MiB, SMALL = 65536;
  /** BloodFlow's dictionary (lib/bfza.dict) is tried for blocks up to this size; bigger ones gain too little to pack twice. */
  var DICT_MAX = MiB;
  B.DICTIONARY_ID = 0x42460001;
  /** The smaller of a block packed without and with the dictionary: { data, method: 1 | 2 }. */
  function best(raw, pack, level, dict) {
    var plain = Promise.resolve(pack(raw, level));
    if (!dict || raw.length > DICT_MAX) return plain.then(function (p) { return { data: p, method: 1 }; });
    return Promise.all([plain, Promise.resolve(pack(raw, level, true))]).then(function (r) {
      return r[1] && r[1].length < r[0].length ? { data: r[1], method: 2 } : { data: r[0], method: 1 };
    });
  }
  function needsDict(what) { return new Error('bfza: ' + what + ' is packed with BloodFlow\'s dictionary (lib/bfza.dict), which this reader does not have'); }
  B.SETTINGS = {
    fast: { id: 0, level: 3, block: 4 * MiB },
    balanced: { id: 1, level: 9, block: 8 * MiB },
    smallest: { id: 2, level: 19, block: 32 * MiB }
  };
  var SETTING_NAMES = ['fast', 'balanced', 'smallest'];

  // ------------------------------------------------------------------ bytes
  // CRC-32 (IEEE), four bytes at a time
  var T0 = new Int32Array(256), T1 = new Int32Array(256), T2 = new Int32Array(256), T3 = new Int32Array(256);
  (function () {
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T0[n] = c; }
    for (n = 0; n < 256; n++) { T1[n] = (T0[n] >>> 8) ^ T0[T0[n] & 255]; T2[n] = (T1[n] >>> 8) ^ T0[T1[n] & 255]; T3[n] = (T2[n] >>> 8) ^ T0[T2[n] & 255]; }
  })();
  B.crc32 = function (b, crc) {
    var c = (crc === undefined ? 0 : crc) ^ -1, i = 0, n = b.length;
    for (; i + 4 <= n; i += 4) {
      c ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
      c = T3[c & 255] ^ T2[(c >>> 8) & 255] ^ T1[(c >>> 16) & 255] ^ T0[c >>> 24];
    }
    for (; i < n; i++) c = T0[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  function view(b) { return new DataView(b.buffer, b.byteOffset, b.byteLength); }
  function put64(v, o, n) { v.setUint32(o, n % 4294967296, true); v.setUint32(o + 4, Math.floor(n / 4294967296), true); }
  function get64(v, o) { return v.getUint32(o, true) + v.getUint32(o + 4, true) * 4294967296; }
  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function ascii(s) { var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
  function concat(parts) {
    var n = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < parts.length; i++) { out.set(parts[i], o); o += parts[i].length; }
    return out;
  }
  B.u64 = function (n) { var b = new Uint8Array(8); put64(view(b), 0, n); return b; };
  var enc = new TextEncoder(), dec = new TextDecoder();

  // ------------------------------------------------------------------ names
  /** A name safe to take out into a folder: `/` between parts, no `..`, no leading `/`, no drive. */
  B.safePath = function (p) {
    if (typeof p !== 'string') return null;
    p = p.replace(/\\/g, '/');
    if (p.charAt(0) === '/' || /^[A-Za-z]:/.test(p)) return null;
    var parts = p.split('/').filter(function (s) { return s && s !== '.'; });
    if (!parts.length || parts.some(function (s) { return s === '..' || s.indexOf('\u0000') >= 0; })) return null;
    return parts.join('/');
  };
  var TEXT = /\.(txt|text|md|markdown|rst|csv|tsv|json|jsonl|ndjson|xml|html?|xhtml|css|scss|less|js|mjs|cjs|jsx|ts|tsx|vue|py|rb|rs|go|c|h|cc|cpp|cxx|hpp|cs|java|kt|kts|swift|m|mm|php|pl|lua|r|sql|sh|bash|zsh|bat|cmd|ps1|ini|cfg|conf|toml|yaml|yml|log|srt|vtt|ass|ssa|svg|tex|bib|rtf|po|pot|properties|gradle|lock|diff|patch|gitignore|env)$/i;
  var PACKED = /\.(jpe?g|jfif|png|apng|gif|webp|avif|heic|heif|jxl|mp4|m4v|m4a|m4b|mov|mkv|mka|webm|mp3|aac|ogg|oga|ogv|opus|flac|wma|wmv|avi|flv|m2ts|mts|zip|7z|rar|gz|tgz|xz|txz|bz2|tbz2?|zst|lz4|lz|lzma|br|bfza|bmmf|jar|apk|aab|ipa|xpi|epub|docx|xlsx|pptx|odt|ods|odp|pdf|woff2?|cab|dmg|iso|squashfs|deb|rpm|msi|appimage|wasm)$/i;
  function group(p) { return TEXT.test(p) ? 0 : PACKED.test(p) ? 2 : 1; }
  function extOf(p) { var m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ''; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  /** Folders first, then files: text-like, other, already packed; then by extension and name (alike data packs smaller next to each other). */
  B.order = function (entries) {
    return entries.slice().sort(function (a, b) {
      var fa = a.kind === 'folder' ? 0 : 1, fb = b.kind === 'folder' ? 0 : 1;
      if (fa !== fb) return fa - fb;
      if (!fa) return cmp(a.path, b.path);
      return (group(a.path) - group(b.path)) || cmp(extOf(a.path), extOf(b.path)) || cmp(a.path, b.path);
    });
  };

  // ------------------------------------------------------------------ frames
  B.header = function (o) {
    o = o || {};
    var s = B.SETTINGS[o.setting] || null, h = new Uint8Array(HEADER), v = view(h);
    h.set(MAGIC, 0);
    v.setUint16(8, VERSION, true);
    v.setUint16(10, MIN_READER, true);
    v.setUint32(12, 0, true);
    v.setUint32(16, o.block || (s ? s.block : 0), true);
    h[20] = s && (!o.level || o.level === s.level) && (!o.block || o.block === s.block) ? s.id : 255;
    h[21] = o.level || (s ? s.level : 0);
    put64(v, 24, o.made || 0);
    if (o.id) h.set(o.id.subarray(0, 16), 32);
    v.setUint32(60, B.crc32(h.subarray(0, 60)), true);
    return h;
  };
  function frameHead(type, len, crc) {
    var f = new Uint8Array(FRAME), v = view(f);
    f.set(ascii(type), 0);
    put64(v, 4, len);
    v.setUint32(12, crc, true);
    return f;
  }
  B.frame = function (type, payload) { return concat([frameHead(type, payload.length, B.crc32(payload)), payload]); };

  /** Entry records: kind, flags (1: the CRC is known), path, size, raw offset, CRC, modified, mode. */
  B.records = function (list) {
    return concat(list.map(function (e) {
      var p = enc.encode(e.path), r = new Uint8Array(4 + p.length + 32), v = view(r), o = 4 + p.length;
      r[0] = e.kind === 'folder' ? 1 : 0;
      r[1] = e.crcKnown === false ? 0 : 1;
      v.setUint16(2, p.length, true);
      r.set(p, 4);
      put64(v, o, e.size || 0);
      put64(v, o + 8, e.offset || 0);
      v.setUint32(o + 16, (e.crc || 0) >>> 0, true);
      put64(v, o + 20, e.modified || 0);
      v.setUint32(o + 28, (e.mode || 0) >>> 0, true);
      return r;
    }));
  };
  function parseRecords(b, count) {
    var out = [], v = view(b), o = 0;
    while (o + 4 <= b.length && (count === undefined || out.length < count)) {
      var len = v.getUint16(o + 2, true), q = o + 4 + len;
      if (q + 32 > b.length) throw new Error('bfza: a list of names is cut short');
      out.push({ kind: b[o] === 1 ? 'folder' : b[o] === 0 ? 'file' : 'other', path: dec.decode(b.subarray(o + 4, q)), size: get64(v, q), offset: get64(v, q + 8),
        crc: v.getUint32(q + 16, true), crcKnown: !!(b[o + 1] & 1), modified: get64(v, q + 20), mode: v.getUint32(q + 28, true) });
      o = q + 32;
    }
    return { list: out, end: o };
  }
  B.parseRecords = function (b) { return parseRecords(b).list; };
  /** ENTS and INDX payloads: method, 3 reserved, raw size, the records (zstd-packed unless that saves too little). */
  function recordsPayload(bytes, pack, level, dict) {
    return (bytes.length > 64 ? best(bytes, pack, level, dict) : Promise.resolve(null)).then(function (p) {
      var packed = p && p.data.length <= bytes.length * 0.97, data = packed ? p.data : bytes, out = new Uint8Array(8 + data.length), v = view(out);
      out[0] = packed ? p.method : 0;
      v.setUint32(4, bytes.length, true);
      out.set(data, 8);
      return out;
    });
  }
  function unpackRecords(payload, unpack, dict) {
    var method = payload[0], size = view(payload).getUint32(4, true), data = payload.subarray(8);
    if (method === 0) { if (data.length !== size) throw new Error('bfza: a list of names is cut short'); return data; }
    if (method === 2 && !dict) throw needsDict('a list of names');
    if (method !== 1 && method !== 2) throw new Error('bfza: a list of names is packed in a way this version does not know');
    return unpack(data, size, method === 2);
  }

  // ------------------------------------------------------------------ making
  function randomId() { var id = new Uint8Array(16); (root.crypto || globalThis.crypto).getRandomValues(id); return id; }

  B.make = async function (entries, opts) {
    opts = opts || {};
    var s = B.SETTINGS[opts.setting || 'balanced'] || B.SETTINGS.balanced;
    var level = opts.level || s.level, BS = opts.block || s.block, parallel = Math.max(1, opts.parallel || 1);
    var pack = opts.pack, sink = opts.sink, progress = opts.onProgress || function () {}, dict = opts.dictionary !== false;
    var list = B.order(entries.map(function (e) {
      var p = B.safePath(e.path);
      if (p === null) throw new Error('bfza: this name cannot be stored: ' + e.path);
      var folder = e.kind === 'folder';
      return { src: e, path: p, kind: folder ? 'folder' : 'file', size: folder ? 0 : e.size || 0, modified: e.modified || 0, mode: e.mode || 0,
        offset: 0, crc: 0, crcKnown: folder || !e.size, dup: null, run: 0 };
    }));
    var files = list.filter(function (e) { return e.kind === 'file'; });

    // copies: files of the same size get their CRC (small ones kept for comparing), then equal CRCs are compared byte for byte
    var bySize = new Map(), dupes = 0, kept = 0;
    files.forEach(function (f) { if (f.size > 0) { var g = bySize.get(f.size); if (!g) bySize.set(f.size, g = []); g.push(f); } });
    for (var g of bySize.values()) {
      if (g.length < 2) continue;
      for (var f of g) {
        var c = 0;
        if (f.size <= SMALL && kept + f.size <= CACHE) { f.cached = await readAll(f); c = B.crc32(f.cached); kept += f.size; }
        else await pieces(f, function (b) { c = B.crc32(b, c); });
        f.crc = c; f.crcKnown = true;
      }
      for (var i = 0; i < g.length; i++) {
        if (g[i].dup) continue;
        for (var j = i + 1; j < g.length; j++) if (!g[j].dup && g[j].crc === g[i].crc && await same(g[i], g[j])) { g[j].dup = g[i]; dupes++; }
      }
    }
    // the raw stream: every file once, in order
    var raw = 0, total = 0;
    files.forEach(function (f) { total += f.size; if (!f.dup) { f.offset = raw; raw += f.size; } });
    files.forEach(function (f) { if (f.dup) f.offset = f.dup.offset; });
    var nBlocks = Math.ceil(raw / BS), byBlock = [];
    for (var k = 0; k < Math.max(1, nBlocks); k++) byBlock.push([]);
    list.forEach(function (e) { byBlock[e.kind === 'file' && e.size > 0 ? Math.floor(e.offset / BS) : 0].push(e); });

    var written = 0, blocks = [], done = 0;
    function out(bytes) { written += bytes.length; return Promise.resolve(sink(bytes)); }
    function rec(e) { return { kind: e.kind, path: e.path, size: e.size, offset: e.offset, crc: e.crc, crcKnown: e.crcKnown, modified: e.modified, mode: e.mode }; }
    async function names(k) {
      if (!byBlock[k].length) return;
      // a copy's CRC is its first file's (known by the time either is written)
      await out(B.frame('ENTS', await recordsPayload(B.records(byBlock[k].map(rec)), pack, level, dict)));
    }
    await out(B.header({ setting: opts.setting || 'balanced', level: level, block: BS, made: opts.made || Date.now(), id: opts.id || randomId() }));

    var uniq = files.filter(function (f) { return !f.dup && f.size > 0; }), fi = 0, fo = 0;
    async function rawBlock(k) {
      var size = Math.min(BS, raw - k * BS), buf = new Uint8Array(size), at = 0;
      while (at < size) {
        var f = uniq[fi], take = Math.min(size - at, f.size - fo);
        var piece = f.cached ? f.cached.subarray(fo, fo + take) : await f.src.read(fo, fo + take);
        if (piece.length !== take) throw new Error('bfza: ' + f.path + ' could not be read (it changed or is gone)');
        buf.set(piece, at);
        f.run = B.crc32(piece, f.run);
        at += take; fo += take;
        if (fo === f.size) {
          if (f.crcKnown && f.crc !== f.run) throw new Error('bfza: ' + f.path + ' changed while it was being packed');
          f.crc = f.run; f.crcKnown = true; f.cached = null;
          fi++; fo = 0;
        }
      }
      return buf;
    }
    async function flush(job) {
      var p = await job.packed, method = p.data && p.data.length <= job.raw.length * 0.97 ? p.method : 0, data = method ? p.data : job.raw;
      await names(job.k);
      var head = new Uint8Array(BLOCK_HEAD), v = view(head);
      put64(v, 0, job.k * BS);
      v.setUint32(8, job.raw.length, true);
      v.setUint32(12, job.crc, true);
      head[16] = method;
      var at = written;
      await out(frameHead('BLCK', BLOCK_HEAD + data.length, B.crc32(data, B.crc32(head))));
      await out(head);
      await out(data);
      blocks.push({ frame: at, raw: job.k * BS, size: job.raw.length, packed: data.length, crc: job.crc, method: method });
      done += job.raw.length;
      progress({ done: done, total: raw, written: written });
    }
    var inflight = [];
    for (k = 0; k < nBlocks; k++) {
      var r = await rawBlock(k);
      inflight.push({ k: k, raw: r, crc: B.crc32(r), packed: best(r, pack, level, dict) });
      if (inflight.length >= parallel) await flush(inflight.shift());
    }
    while (inflight.length) await flush(inflight.shift());
    if (!nBlocks) await names(0);

    // the index, then the trailer
    var counts = new Uint8Array(8);
    view(counts).setUint32(0, list.length, true);
    view(counts).setUint32(4, blocks.length, true);
    var bl = new Uint8Array(blocks.length * 32), bv = view(bl);
    blocks.forEach(function (b, n) {
      var o = n * 32;
      put64(bv, o, b.frame); put64(bv, o + 8, b.raw);
      bv.setUint32(o + 16, b.size, true); bv.setUint32(o + 20, b.packed, true); bv.setUint32(o + 24, b.crc, true);
      bl[o + 28] = b.method;
    });
    var index = written;
    await out(B.frame('INDX', await recordsPayload(concat([counts, B.records(list.map(rec)), bl]), pack, level, dict)));
    var end = new Uint8Array(32), ev = view(end);
    end.set(ascii('BFZAEND1'), 0);
    put64(ev, 8, index);
    put64(ev, 16, written + TRAILER);
    ev.setUint32(24, list.length, true);
    ev.setUint32(28, blocks.length, true);
    await out(B.frame('ENDS', end));
    return { size: total, raw: raw, packed: written, files: files.length, folders: list.length - files.length, blocks: blocks.length,
      stored: blocks.filter(function (b) { return !b.method; }).length, dupes: dupes };

    function readAll(f) { return f.src.read(0, f.size).then(function (b) { if (b.length !== f.size) throw new Error('bfza: ' + f.path + ' could not be read'); return b.slice(); }); }
    async function pieces(f, fn) {
      for (var at = 0; at < f.size; at += BS) { var b = await f.src.read(at, Math.min(f.size, at + BS)); if (!b.length) throw new Error('bfza: ' + f.path + ' could not be read'); fn(b); }
    }
    async function same(a, b) {
      if (a.cached && b.cached) { for (var x = 0; x < a.size; x++) if (a.cached[x] !== b.cached[x]) return false; return true; }
      for (var at = 0; at < a.size; at += BS) {
        var to = Math.min(a.size, at + BS), pa = a.cached ? a.cached.subarray(at, to) : await a.src.read(at, to), pb = b.cached ? b.cached.subarray(at, to) : await b.src.read(at, to);
        if (pa.length !== pb.length) return false;
        for (var y = 0; y < pa.length; y++) if (pa[y] !== pb[y]) return false;
      }
      return true;
    }
  };

  // ------------------------------------------------------------------ reading
  B.open = async function (reader, opts) {
    var unpack = opts.unpack, size = reader.size, problems = [], dictOk = opts.dictionary !== false;
    if (size < HEADER) throw new Error('bfza: too short to be an archive');
    var h = await reader.read(0, HEADER), hv = view(h);
    for (var i = 0; i < 8; i++) if (h[i] !== MAGIC[i]) throw new Error('bfza: not a Blood Flow Zip Archive');
    if (hv.getUint32(60, true) !== B.crc32(h.subarray(0, 60))) problems.push('its header is damaged');
    if (hv.getUint16(10, true) > VERSION) throw new Error('bfza: made by a newer BloodZip (it needs a reader of version ' + hv.getUint16(10, true) + ')');
    var info = { version: hv.getUint16(8, true), blockSize: hv.getUint32(16, true), setting: SETTING_NAMES[h[20]] || 'other', level: h[21], made: get64(hv, 24),
      id: Array.prototype.map.call(h.subarray(32, 48), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''), packed: size, walked: false, index: -1 };
    var got = await fromIndex();
    if (!got) got = await walk();
    var entries = [], blocks = got.blocks.sort(function (a, b) { return a.raw - b.raw; });
    got.entries.forEach(function (e) {
      if (e.kind === 'other') { problems.push('an entry of a kind this version does not know was left out (' + e.path + ')'); return; }
      var p = B.safePath(e.path);
      if (p === null) { problems.push('an entry with an unsafe name was left out (' + JSON.stringify(e.path) + ')'); return; }
      e.path = p;
      e.lost = e.kind === 'file' && e.size > 0 && first(e.offset, e.offset + e.size) < 0;
      entries.push(e);
    });
    var lost = entries.filter(function (e) { return e.lost; }).length;
    if (lost) problems.push(lost + (lost === 1 ? ' file is' : ' files are') + ' missing: ' + (info.walked ? 'the archive was cut off or damaged where ' + (lost === 1 ? 'it was' : 'they were') : 'their blocks are not in the archive'));
    info.files = entries.filter(function (e) { return e.kind === 'file'; }).length;
    info.folders = entries.length - info.files;
    info.size = entries.reduce(function (t, e) { return t + e.size; }, 0);
    info.raw = blocks.reduce(function (t, b) { return t + b.size; }, 0);

    /** The first of the blocks that hold from..to without a gap, or -1. */
    function first(from, to) {
      var lo = 0, hi = blocks.length - 1, at = -1;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (blocks[mid].raw <= from) { at = mid; lo = mid + 1; } else hi = mid - 1; }
      if (at < 0 || blocks[at].raw + blocks[at].size <= from) return -1;
      for (var n = at, end = blocks[at].raw + blocks[at].size; end < to; ) {
        n++;
        if (n >= blocks.length || blocks[n].raw !== end) return -1;
        end += blocks[n].size;
      }
      return at;
    }
    async function fromIndex() {
      if (size < HEADER + TRAILER) return null;
      var t = await reader.read(size - TRAILER, size), tv = view(t);
      if (str(t, 0, 4) !== 'ENDS' || get64(tv, 4) !== 32 || tv.getUint32(12, true) !== B.crc32(t.subarray(16)) || str(t, 16, 8) !== 'BFZAEND1') { problems.push('its end (the trailer) is missing or damaged'); return null; }
      var io = get64(tv, 24);
      if (get64(tv, 32) !== size) { problems.push('it is not the size its trailer says'); return null; }
      if (io < HEADER || io + FRAME > size - TRAILER) { problems.push('its trailer points outside the archive'); return null; }
      var fh = await reader.read(io, io + FRAME), fv = view(fh), len = get64(fv, 4);
      if (str(fh, 0, 4) !== 'INDX' || io + FRAME + len > size - TRAILER) { problems.push('its index is missing'); return null; }
      var payload = await reader.read(io + FRAME, io + FRAME + len);
      if (B.crc32(payload) !== fv.getUint32(12, true)) { problems.push('its index is damaged'); return null; }
      try {
        var x = unpackRecords(payload, unpack, dictOk), xv = view(x), n = xv.getUint32(0, true), nb = xv.getUint32(4, true);
        var r = parseRecords(x.subarray(8), n), bo = 8 + r.end, bl = [];
        if (r.list.length !== n || bo + nb * 32 > x.length) throw new Error('short');
        for (var k = 0; k < nb; k++) {
          var o = bo + k * 32;
          bl.push({ frame: get64(xv, o), raw: get64(xv, o + 8), size: xv.getUint32(o + 16, true), packed: xv.getUint32(o + 20, true), crc: xv.getUint32(o + 24, true), method: x[o + 28] });
        }
        info.index = io;
        return { entries: r.list, blocks: bl };
      } catch (e) { problems.push(/dictionary/.test(e.message) ? 'its index needs BloodFlow\'s dictionary, which this reader does not have' : 'its index is damaged'); return null; }
    }
    async function walk() {
      info.walked = true;
      var o = HEADER, ents = [], bl = [], ended = false;
      while (o + FRAME <= size) {
        var fh = await reader.read(o, o + FRAME), fv = view(fh), type = str(fh, 0, 4), len = get64(fv, 4);
        if (!/^[A-Za-z0-9]{4}$/.test(type)) { problems.push('it is damaged at byte ' + o + ': what follows could not be read'); ended = true; break; }
        if (o + FRAME + len > size) break;
        if (type === 'INDX' || type === 'ENDS') { ended = true; break; }
        if (type === 'ENTS') {
          var p = await reader.read(o + FRAME, o + FRAME + len);
          if (B.crc32(p) !== fv.getUint32(12, true)) problems.push('a list of names is damaged (at byte ' + o + ')');
          else try { parseRecords(unpackRecords(p, unpack, dictOk)).list.forEach(function (e) { ents.push(e); }); } catch (e) { problems.push(/dictionary/.test(e.message) ? 'a list of names needs BloodFlow\'s dictionary, which this reader does not have' : 'a list of names is damaged (at byte ' + o + ')'); }
        } else if (type === 'BLCK' && len >= BLOCK_HEAD) {
          var bh = await reader.read(o + FRAME, o + FRAME + BLOCK_HEAD), bv = view(bh);
          bl.push({ frame: o, raw: get64(bv, 0), size: bv.getUint32(8, true), packed: len - BLOCK_HEAD, crc: bv.getUint32(12, true), method: bh[16] });
        }
        o += FRAME + len;
      }
      if (!ended) problems.push('it was cut off: its end is missing');
      return { entries: ents, blocks: bl };
    }

    var cache = { n: -1, data: null };
    async function block(n, fresh) {
      if (!fresh && cache.n === n) return cache.data;
      var b = blocks[n], all = await reader.read(b.frame, b.frame + FRAME + BLOCK_HEAD + b.packed), data;
      var bad = new Error('bfza: block ' + (n + 1) + ' of the archive is damaged');
      if (all.length !== FRAME + BLOCK_HEAD + b.packed || str(all, 0, 4) !== 'BLCK' || B.crc32(all.subarray(FRAME)) !== view(all).getUint32(12, true)) throw bad;
      if (b.method === 2 && !dictOk) throw needsDict('block ' + (n + 1) + ' of the archive');
      try { data = b.method === 0 ? all.subarray(FRAME + BLOCK_HEAD) : b.method === 1 || b.method === 2 ? unpack(all.subarray(FRAME + BLOCK_HEAD), b.size, b.method === 2) : null; } catch (e) { throw bad; }
      if (!data || data.length !== b.size || B.crc32(data) !== b.crc) throw bad;
      cache = { n: n, data: data };
      return data;
    }
    async function stream(e, put) {
      if (e.kind !== 'file' || !e.size) return;
      if (e.lost) throw new Error('bfza: ' + e.path + ' is missing (the archive was cut off or damaged there)');
      var n = first(e.offset, e.offset + e.size), at = e.offset, end = e.offset + e.size, c = 0;
      for (; at < end; n++) {
        var d = await block(n), b = blocks[n], from = at - b.raw, to = Math.min(b.size, end - b.raw), piece = d.subarray(from, to);
        c = B.crc32(piece, c);
        await put(piece);
        at = b.raw + to;
      }
      if (e.crcKnown && c !== e.crc) throw new Error('bfza: ' + e.path + ' is damaged (its checksum does not match)');
    }
    return {
      info: info, entries: entries, blocks: blocks, problems: problems,
      stream: stream,
      read: async function (e) {
        var parts = [];
        await stream(e, function (p) { parts.push(p.slice()); return Promise.resolve(); });
        return concat(parts);
      },
      check: async function (onProgress) {
        var bad = [];
        for (var n = 0; n < blocks.length; n++) {
          try { await block(n, true); } catch (e) { bad.push(n); }
          if (onProgress) onProgress({ done: n + 1, total: blocks.length });
        }
        return { ok: !bad.length && !problems.length, bad: bad };
      }
    };
  };

  root.BFZA = B;
})(typeof self !== 'undefined' ? self : this);
