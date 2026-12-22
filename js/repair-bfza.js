/*!
 * BloodReEncoder repair: Blood Flow Zip Archives (.bfza, BloodZip's format). The look reads the frames
 * and their checksums only. The repair walks every frame (picking up again after damage), keeps the
 * blocks whose checksums still match (packed and unpacked), the files lying wholly in them and their
 * names (from the index when it is whole, else from every whole list of names), and writes the archive
 * again: its header, the intact blocks byte for byte, one list of names, an index and an end. The
 * result is read back with BloodZip's reader (lib/bfza.js). Licensed GPL-2.0-only.
 *
 *   RepairBfza = { look(file, kind), repair(file, kind, opts), useZstd(load) }
 *     load() -> Promise<{ unpack(data, size, dict) }>: zstd with BloodFlow's dictionary (lib/zstd.js,
 *     lib/bfza.dict), loaded by the page when the first archive is repaired
 */
(function (root) {
  'use strict';
  var R = {}, HEADER = 64, FRAME = 16, BLOCK_HEAD = 20, TYPES = ['BLCK', 'ENTS', 'INDX', 'ENDS'], PIECE = 8 << 20, SCAN = 1 << 20;
  var SETTINGS = ['fast', 'balanced', 'smallest'];
  var zstdLoad = null;
  R.useZstd = function (load) { zstdLoad = load; };

  function str(b, o, n) { var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]); return s; }
  function view(b) { return new DataView(b.buffer, b.byteOffset, b.byteLength); }
  function get64(v, o) { return v.getUint32(o, true) + v.getUint32(o + 4, true) * 4294967296; }
  function put64(v, o, n) { v.setUint32(o, n % 4294967296, true); v.setUint32(o + 4, Math.floor(n / 4294967296), true); }
  function concat(list) { var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length; var o = new Uint8Array(n), p = 0; for (i = 0; i < list.length; i++) { o.set(list[i], p); p += list[i].length; } return o; }
  function read(file, from, to) { return file.read(from, Math.min(file.size, to)); }
  function count(n, word) { return n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's'); }
  function names(list) { return list.slice(0, 12).join(', ') + (list.length > 12 ? ' and ' + (list.length - 12) + ' more' : ''); }

  /** The frame at `o`: null when none starts there, 'cut' when one runs past the end of the file. */
  async function frameAt(file, o, crc32) {
    var h = await read(file, o, o + FRAME), type = str(h, 0, 4);
    if (h.length < FRAME || TYPES.indexOf(type) < 0) return null;
    var v = view(h), len = get64(v, 4), want = v.getUint32(12, true);
    var max = type === 'BLCK' ? 64 << 20 : type === 'ENDS' ? 32 : 1 << 30;
    if (len > max || (type === 'ENDS' && len !== 32) || (type === 'BLCK' && len < BLOCK_HEAD)) return null;
    if (o + FRAME + len > file.size) return 'cut';
    var f = { type: type, at: o, len: len }, c = 0;
    if (type === 'BLCK') {
      for (var p = o + FRAME, end = o + FRAME + len; p < end; p += PIECE) {
        var piece = await read(file, p, Math.min(end, p + PIECE));
        if (!f.head) f.head = piece.slice(0, BLOCK_HEAD);
        c = crc32(piece, c);
      }
    } else {
      f.payload = await read(file, o + FRAME, o + FRAME + len);
      c = crc32(f.payload);
    }
    f.ok = c === want;
    return f;
  }
  /** The next place from `from` where a whole frame starts (its checksum matches), or -1. */
  async function findFrame(file, from, crc32) {
    for (var at = from; at < file.size; at += SCAN) {
      var chunk = await read(file, at, at + SCAN + 3);
      for (var i = 0; i + 4 <= chunk.length && i < SCAN; i++) {
        var c = chunk[i];
        if (c !== 0x42 && c !== 0x45 && c !== 0x49) continue; // B, E, I
        if (TYPES.indexOf(str(chunk, i, 4)) < 0) continue;
        var f = await frameAt(file, at + i, crc32);
        if (f && f !== 'cut' && f.ok) return at + i;
      }
    }
    return -1;
  }
  /** Every frame from byte 64 on; cut: the last one runs past the end; skipped: bytes that were no frame. */
  async function walk(file, crc32) {
    var list = [], o = HEADER, cut = false, skipped = [];
    while (o + FRAME <= file.size) {
      var f = await frameAt(file, o, crc32);
      if (f === 'cut') { cut = true; break; }
      if (!f) {
        var next = await findFrame(file, o + 1, crc32);
        skipped.push([o, next < 0 ? file.size : next]);
        if (next < 0) break;
        o = next;
        continue;
      }
      list.push(f);
      o = f.at + FRAME + f.len;
    }
    if (!cut && o < file.size && o + FRAME > file.size && !skipped.length) cut = true; // part of a frame's head
    return { list: list, cut: cut, skipped: skipped };
  }
  async function headerOk(file, crc32) {
    var h = await read(file, 0, HEADER);
    return h.length === HEADER && view(h).getUint32(60, true) === crc32(h.subarray(0, 60));
  }

  R.look = function (file) {
    var B = root.BFZA;
    if (!B) return Promise.resolve({ problems: [], note: 'BloodZip\'s archive code is not loaded' });
    return Promise.all([headerOk(file, B.crc32), walk(file, B.crc32)]).then(function (r) {
      var w = r[1], p = [], blocks = 0, lists = 0, index = false, end = false;
      w.list.forEach(function (f) {
        if (f.type === 'BLCK' && !f.ok) blocks++;
        if (f.type === 'ENTS' && !f.ok) lists++;
        if (f.type === 'INDX' && f.ok) index = true;
        if (f.type === 'ENDS' && f.ok) end = true;
      });
      if (!r[0]) p.push('its header is damaged');
      if (w.cut) p.push('it is cut off: its end is missing');
      if (w.skipped.length) p.push('it is damaged at byte ' + w.skipped[0][0].toLocaleString() + (w.skipped.length > 1 ? ' and in ' + (w.skipped.length - 1) + ' more places' : ''));
      if (blocks) p.push(blocks + (blocks === 1 ? ' block is' : ' blocks are') + ' damaged');
      if (lists) p.push(lists === 1 ? 'a list of names is damaged' : lists + ' lists of names are damaged');
      if (!w.cut && !index) p.push('its index is missing');
      else if (!w.cut && !end) p.push('its end is missing');
      return { problems: p, note: p.length ? '' : 'Every block and the index are whole' };
    });
  };

  /** A list of names or the index: method, 3 reserved, raw size, then the records (stored or zstd-packed). */
  function unpackList(payload, unpack) {
    var method = payload[0], size = view(payload).getUint32(4, true), data = payload.subarray(8);
    if (method === 0) { if (data.length !== size) throw new Error('short'); return data; }
    if (method !== 1 && method !== 2) throw new Error('unknown');
    return unpack(data, size, method === 2);
  }
  function stored(bytes) { var out = new Uint8Array(8 + bytes.length); view(out).setUint32(4, bytes.length, true); out.set(bytes, 8); return out; }
  function readerOf(blob) { return { size: blob.size, read: function (a, b) { return blob.slice(a, b).arrayBuffer().then(function (x) { return new Uint8Array(x); }); } }; }

  R.repair = async function (file, kind, opts) {
    opts = opts || {};
    var stage = opts.onStage || function () {}, B = root.BFZA;
    function failed(why) { return { status: 'failed', fixed: [], lost: [], notes: [], check: '', error: why }; }
    if (!zstdLoad || !B) return failed('BloodZip\'s archive code is not loaded');
    var unpack = (await zstdLoad()).unpack, fileReader = { size: file.size, read: function (a, b) { return read(file, a, b); } };
    stage('Reading every block');
    try {
      var a0 = await B.open(fileReader, { unpack: unpack });
      if (!a0.problems.length && (await a0.check()).ok) {
        return { status: 'fine', fixed: [], lost: [], notes: [], check: 'Every block and the index are whole: ' + count(a0.info.files, 'file') + ', ' + count(a0.blocks.length, 'block') };
      }
    } catch (e) { /* not readable as it is: rebuilt below */ }

    stage('Finding what is whole');
    var w = await walk(file, B.crc32), blocks = [], badBlocks = 0, badLists = 0;
    for (var i = 0; i < w.list.length; i++) {
      var f = w.list[i];
      if (f.type === 'ENTS' && !f.ok) badLists++;
      if (f.type !== 'BLCK') continue;
      var hv = view(f.head), raw = get64(hv, 0), size = hv.getUint32(8, true), crc = hv.getUint32(12, true), method = f.head[16], ok = false;
      if (f.ok) {
        try {
          var data = await read(file, f.at + FRAME + BLOCK_HEAD, f.at + FRAME + f.len);
          var out = method === 0 ? data : method === 1 || method === 2 ? unpack(data, size, method === 2) : null;
          ok = !!out && out.length === size && B.crc32(out) === crc;
        } catch (e) { ok = false; }
      }
      if (!ok) { badBlocks++; continue; }
      if (!blocks.some(function (b) { return b.raw === raw; })) blocks.push({ at: f.at, len: f.len, raw: raw, size: size, crc: crc, method: method });
    }
    blocks.sort(function (a, b) { return a.raw - b.raw; });

    // names: the index when it is whole, else every whole list of names
    var entries = null, fromIndex = false;
    var indx = w.list.filter(function (x) { return x.type === 'INDX' && x.ok; }).pop();
    if (indx) {
      try {
        var x = unpackList(indx.payload, unpack), xv = view(x), n = xv.getUint32(0, true), nb = xv.getUint32(4, true);
        entries = B.parseRecords(x.subarray(8, x.length - nb * 32));
        if (entries.length !== n) entries = null; else fromIndex = true;
      } catch (e) { entries = null; }
    }
    if (!entries) {
      entries = [];
      w.list.forEach(function (x) {
        if (x.type !== 'ENTS' || !x.ok) return;
        try { B.parseRecords(unpackList(x.payload, unpack)).forEach(function (e) { entries.push(e); }); } catch (e) { badLists++; }
      });
    }

    // the files lying wholly in intact blocks
    function first(at) {
      var lo = 0, hi = blocks.length - 1, k = -1;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (blocks[mid].raw <= at) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      return k;
    }
    var used = new Set(), touched = new Set();
    /** The blocks from..to lies in, without a gap, or null. */
    function span(from, to) {
      var k = first(from);
      if (k < 0 || blocks[k].raw + blocks[k].size <= from) return null;
      var out = [k];
      for (var end = blocks[k].raw + blocks[k].size; end < to; ) {
        k++;
        if (k >= blocks.length || blocks[k].raw !== end) return null;
        out.push(k);
        end += blocks[k].size;
      }
      return out;
    }
    function touch(from, to) { for (var k = Math.max(0, first(from)); k < blocks.length && blocks[k].raw < to; k++) if (blocks[k].raw + blocks[k].size > from) touched.add(k); }
    var kept = [], lost = [], unsafe = 0, seen = new Set();
    entries.forEach(function (e) {
      if (e.kind === 'other') return;
      var p = B.safePath(e.path);
      if (p === null) { unsafe++; return; }
      if (seen.has(e.kind + '|' + p)) return;
      seen.add(e.kind + '|' + p);
      e.path = p;
      if (e.kind === 'folder' || !e.size) { kept.push(e); return; }
      touch(e.offset, e.offset + e.size);
      var s = span(e.offset, e.offset + e.size);
      if (!s) { lost.push(p); return; }
      s.forEach(function (k) { used.add(k); });
      kept.push(e);
    });
    var orphans = 0;
    blocks.forEach(function (b, k) { if (!touched.has(k)) orphans++; });
    var keptFiles = kept.filter(function (e) { return e.kind === 'file'; }).length;
    // folders alone are only worth writing when nothing else was in it
    if (!keptFiles && (!kept.length || lost.length || orphans || badBlocks || w.cut || w.skipped.length)) return failed('No file of this archive survived');

    stage('Writing the archive again');
    var h = await read(file, 0, HEADER), hv0 = view(h);
    var header = B.header({ setting: SETTINGS[h[20]], level: h[21], block: hv0.getUint32(16, true), made: get64(hv0, 24), id: h.subarray(32, 48) });
    var parts = [header], pos = HEADER, table = [];
    for (var k = 0; k < blocks.length; k++) {
      if (!used.has(k)) continue;
      var b = blocks[k];
      parts.push(file.slice ? file.slice(b.at, b.at + FRAME + b.len) : await read(file, b.at, b.at + FRAME + b.len));
      table.push({ frame: pos, b: b });
      pos += FRAME + b.len;
    }
    var records = B.records(kept), ents = B.frame('ENTS', stored(records));
    parts.push(ents);
    pos += ents.length;
    var counts = new Uint8Array(8), bl = new Uint8Array(table.length * 32), bv = view(bl);
    view(counts).setUint32(0, kept.length, true);
    view(counts).setUint32(4, table.length, true);
    table.forEach(function (t, n) {
      var o = n * 32;
      put64(bv, o, t.frame); put64(bv, o + 8, t.b.raw);
      bv.setUint32(o + 16, t.b.size, true); bv.setUint32(o + 20, t.b.len - BLOCK_HEAD, true); bv.setUint32(o + 24, t.b.crc, true);
      bl[o + 28] = t.b.method;
    });
    var index = pos, indxFrame = B.frame('INDX', stored(concat([counts, records, bl])));
    parts.push(indxFrame);
    pos += indxFrame.length;
    var end = new Uint8Array(32), ev = view(end);
    end.set([66, 70, 90, 65, 69, 78, 68, 49], 0); // BFZAEND1
    put64(ev, 8, index);
    put64(ev, 16, pos + FRAME + 32);
    ev.setUint32(24, kept.length, true);
    ev.setUint32(28, table.length, true);
    parts.push(B.frame('ENDS', end));
    var blob = new Blob(parts);

    stage('Reading it back');
    var a = await B.open(readerOf(blob), { unpack: unpack }), c = await a.check();
    if (a.problems.length || !c.ok || a.entries.length !== kept.length) return failed('The rebuilt archive does not read back as it should' + (a.problems.length ? ': ' + a.problems.join('; ') : ''));

    var fixed = [], gone = [];
    if (w.cut) fixed.push('it was cut off; the ' + count(keptFiles, 'complete file') + ' ' + (keptFiles === 1 ? 'was' : 'were') + ' kept and it has an index and an end again');
    if (badBlocks) fixed.push(count(badBlocks, 'damaged block') + ' ' + (badBlocks === 1 ? 'was' : 'were') + ' left out');
    if (w.skipped.length) fixed.push('it was damaged at byte ' + w.skipped[0][0].toLocaleString() + '; reading picked up again after the damage');
    if (!w.cut && !fromIndex) fixed.push('its index was missing or damaged; a new one was written');
    if (!fixed.length) fixed.push('its index and end were written again');
    if (lost.length) gone.push(count(lost.length, 'file') + ' ' + (lost.length === 1 ? 'was' : 'were') + ' lost where it was ' + (w.cut && !badBlocks ? 'cut off' : 'damaged') + ': ' + names(lost));
    if (orphans) gone.push('the files in ' + count(orphans, 'block') + ' could not be kept: their names were lost (' + (badLists ? 'a list of names was damaged' : 'their list of names is missing') + ')');
    if (unsafe) gone.push(count(unsafe, 'entry') + ' with an unsafe name ' + (unsafe === 1 ? 'was' : 'were') + ' left out');
    return { status: 'repaired', parts: [blob], ext: 'bfza', fixed: fixed, lost: gone, notes: [], check: 'BloodZip reads it back with no problems: ' + count(keptFiles, 'file') + ', every block checked' };
  };

  root.RepairBfza = R;
})(typeof self !== 'undefined' ? self : this);
