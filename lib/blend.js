/*!
 * blend — reads the meshes of Blender .blend files: objects with their world transforms,
 * triangles, polygon materials and material colours. Licensed GPL-2.0-only.
 *
 * Handles the old header (Blender 2.5 - 4.x) and the large-block header of Blender 5,
 * 4- and 8-byte pointers, both byte orders, gzip (Blender before 3.0) and Zstandard (3.0+)
 * compression, and both ways meshes are stored: MVert/MPoly/MLoop arrays (up to 3.x) and
 * named attributes ("position", ".corner_vert", face offsets; 3.4+).
 *
 *   BlendReader.read(bytes) -> Promise<{ version, meshes: [{ name, matrix (column-major
 *     4x4), positions: Float32Array, indices: Uint32Array, groups: [{ start, count,
 *     material }], materials: [{ name, color: [r, g, b, a] }], verts, faces }] }>
 *   BlendReader.isBlend(bytes) -> true for .blend files (compressed or not)
 */
(function (root) {
  'use strict';
  var BL = {};
  function ascii(b, at, n) { var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(b[at + i]); return s; }
  BL.isBlend = function (b) {
    if (!b || b.length < 12) return false;
    if (ascii(b, 0, 7) === 'BLENDER') return true;
    return (b[0] === 0x1f && b[1] === 0x8b) || (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd);
  };

  // ------------------------------------------------------------------ decompression
  function zstdDecoder() {
    var Z = root.ZSTDDecoder || (root.THREE && root.THREE.ZSTDDecoder);
    if (!Z) return Promise.reject(new Error('This .blend file is compressed (Zstandard) and the decoder is missing'));
    var d = new Z();
    return Promise.resolve(d.init()).then(function () { return d; });
  }
  /** Zstandard frames split by Blender's seek table (frames do not always say their size). */
  function zstdFrames(b) {
    var n = b.length;
    if (n < 9) return null;
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (dv.getUint32(n - 4, true) !== 0x8F92EAB1) return null; // seekable format footer
    var frames = dv.getUint32(n - 9, true), desc = b[n - 5], entry = desc & 0x80 ? 12 : 8;
    var tableSize = frames * entry + 9, tableStart = n - tableSize;
    var out = [], at = 0;
    for (var i = 0; i < frames; i++) {
      var c = dv.getUint32(tableStart + i * entry, true), d = dv.getUint32(tableStart + i * entry + 4, true);
      out.push({ at: at, c: c, d: d });
      at += c;
    }
    return out;
  }
  BL.decompress = function (b) {
    if (b[0] === 0x1f && b[1] === 0x8b) {
      var f = root.fflate || (typeof require === 'function' ? require('./fflate.js') : null);
      return Promise.resolve(f.gunzipSync(b));
    }
    if (b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) {
      return zstdDecoder().then(function (z) {
        var frames = zstdFrames(b);
        if (!frames) return z.decode(b);
        var parts = frames.map(function (fr) { return z.decode(b.subarray(fr.at, fr.at + fr.c), fr.d); }), total = 0;
        parts.forEach(function (p) { total += p.length; });
        var all = new Uint8Array(total), o = 0;
        parts.forEach(function (p) { all.set(p, o); o += p.length; });
        return all;
      });
    }
    return Promise.resolve(b);
  };

  // ------------------------------------------------------------------ file structure
  /** Blocks and the file's own description of its structs (DNA). */
  BL.parse = function (b) {
    if (ascii(b, 0, 7) !== 'BLENDER') throw new Error('Not a Blender file');
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), ptr, little, version, pos, large = false;
    if (b[7] === 0x5f || b[7] === 0x2d) { // BLENDER_v400: pointer size, byte order, version
      ptr = b[7] === 0x5f ? 4 : 8; little = b[8] === 0x76; version = +ascii(b, 9, 3); pos = 12;
    } else { // Blender 5: BLENDER17-01v0500 (header size, pointer size, block format, byte order, version)
      var hsize = +ascii(b, 7, 2);
      ptr = b[9] === 0x2d ? 8 : 4; large = +ascii(b, 10, 2) >= 1; little = b[12] === 0x76; version = +ascii(b, 13, 4); pos = hsize;
    }
    var u32 = function (o) { return dv.getUint32(o, little); };
    var i32 = function (o) { return dv.getInt32(o, little); };
    var u64 = function (o) { var lo = dv.getUint32(o + (little ? 0 : 4), little), hi = dv.getUint32(o + (little ? 4 : 0), little); return hi * 4294967296 + lo; };
    var addr = function (o) { return ptr === 8 ? u64(o) : u32(o); };
    var blocks = [], byAddr = new Map(), dna = null;
    while (pos + 8 <= b.length) {
      var code = ascii(b, pos, 4).replace(/\0/g, ''), len, old, sdna, nr, head;
      if (large) { sdna = i32(pos + 4); old = u64(pos + 8); len = u64(pos + 16); nr = u64(pos + 24); head = 32; }
      else { len = i32(pos + 4); old = addr(pos + 8); sdna = i32(pos + 8 + ptr); nr = i32(pos + 12 + ptr); head = 16 + ptr; }
      var start = pos + head;
      if (code === 'ENDB' || start + len > b.length) break;
      var blk = { code: code, start: start, len: len, old: old, sdna: sdna, nr: nr };
      blocks.push(blk);
      if (old) byAddr.set(old, blk);
      if (code === 'DNA1') dna = blk;
      pos = start + len;
    }
    if (!dna) throw new Error('This .blend file has no structure description (DNA)');
    var file = { b: b, dv: dv, ptr: ptr, little: little, version: version, blocks: blocks, byAddr: byAddr, u32: u32, i32: i32, u64: u64, addr: addr };
    file.structs = parseDna(file, dna);
    return file;
  };
  function parseDna(f, dna) {
    var b = f.b, p = dna.start;
    var expect = function (tag) { if (ascii(b, p, 4) !== tag) throw new Error('Unexpected DNA layout (' + tag + ')'); p += 4; };
    var align = function () { p = (p + 3) & ~3; };
    var cstr = function () { var s = p; while (b[p]) p++; var str = ascii(b, s, p - s); p++; return str; };
    expect('SDNA'); expect('NAME');
    var nn = f.u32(p); p += 4;
    var names = []; for (var i = 0; i < nn; i++) names.push(cstr());
    align(); expect('TYPE');
    var nt = f.u32(p); p += 4;
    var types = []; for (i = 0; i < nt; i++) types.push(cstr());
    align(); expect('TLEN');
    var tlen = []; for (i = 0; i < nt; i++) { tlen.push(f.dv.getUint16(p, f.little)); p += 2; }
    align(); expect('STRC');
    var ns = f.u32(p); p += 4;
    var list = [], byName = {};
    for (i = 0; i < ns; i++) {
      var t = f.dv.getUint16(p, f.little), nf = f.dv.getUint16(p + 2, f.little); p += 4;
      var fields = {}, off = 0;
      for (var k = 0; k < nf; k++) {
        var ft = types[f.dv.getUint16(p, f.little)], fname = names[f.dv.getUint16(p + 2, f.little)]; p += 4;
        var isPtr = fname.charAt(0) === '*' || fname.indexOf('(*') === 0;
        var count = 1, m, re = /\[(\d+)\]/g;
        while ((m = re.exec(fname))) count *= +m[1];
        var base = fname.replace(/^[*(]+/, '').replace(/\).*$/, '').replace(/\[.*$/, '');
        var size = (isPtr ? f.ptr : tlen[types.indexOf(ft)]) * count;
        fields[base] = { type: ft, ptr: isPtr, count: count, off: off, size: size, name: fname };
        off += size;
      }
      var s = { name: types[t], size: tlen[t], fields: fields };
      list.push(s);
      byName[s.name] = s;
    }
    return { list: list, byName: byName };
  }

  // ------------------------------------------------------------------ reading structs
  function S(f, name) { return f.structs.byName[name]; }
  /** Value of a field of the struct at byte offset `at` (null when the field is not there). */
  function get(f, sname, at, field) {
    var s = S(f, sname), fd = s && s.fields[field];
    if (!fd) return null;
    var o = at + fd.off, dv = f.dv;
    if (fd.ptr) return fd.count > 1 ? null : f.addr(o);
    var read = function (k) {
      var q = o + k;
      switch (fd.type) {
        case 'char': case 'uchar': case 'uint8_t': case 'int8_t': return dv.getUint8(q);
        case 'short': return dv.getInt16(q, f.little);
        case 'ushort': case 'uint16_t': return dv.getUint16(q, f.little);
        case 'int': case 'int32_t': return dv.getInt32(q, f.little);
        case 'uint': case 'uint32_t': return dv.getUint32(q, f.little);
        case 'float': return dv.getFloat32(q, f.little);
        case 'double': return dv.getFloat64(q, f.little);
        case 'int64_t': case 'uint64_t': return f.u64(q);
        default: return null;
      }
    };
    var unit = fd.size / fd.count;
    if (fd.type === 'char' && fd.count > 1) { var e = o; while (e < o + fd.count && f.b[e]) e++; return new TextDecoder().decode(f.b.subarray(o, e)); }
    if (fd.count === 1) return read(0);
    var out = [];
    for (var k = 0; k < fd.count; k++) out.push(read(k * unit));
    return out;
  }
  function has(f, sname, field) { var s = S(f, sname); return !!(s && s.fields[field]); }
  function first(f, sname, at, names) {
    for (var i = 0; i < names.length; i++) if (has(f, sname, names[i])) return get(f, sname, at, names[i]);
    return null;
  }
  function block(f, address) { return address ? f.byAddr.get(address) || null : null; }
  /** Plain arrays stored as their own block: floats or ints. */
  function floats(f, blk, n) { var out = new Float32Array(n); for (var i = 0; i < n; i++) out[i] = f.dv.getFloat32(blk.start + i * 4, f.little); return out; }
  function ints(f, blk, n) { var out = new Int32Array(n); for (var i = 0; i < n; i++) out[i] = f.dv.getInt32(blk.start + i * 4, f.little); return out; }
  /** A named attribute layer of a CustomData struct inside `sname` at `at`. */
  function layer(f, sname, at, cdField, layerName) {
    var s = S(f, sname), fd = s && s.fields[cdField];
    if (!fd) return null;
    var cd = at + fd.off, layersPtr = get(f, 'CustomData', cd, 'layers'), tot = get(f, 'CustomData', cd, 'totlayer');
    var lb = block(f, layersPtr), L = S(f, 'CustomDataLayer');
    if (!lb || !L) return null;
    for (var i = 0; i < tot; i++) {
      var la = lb.start + i * L.size;
      if (get(f, 'CustomDataLayer', la, 'name') === layerName) return block(f, get(f, 'CustomDataLayer', la, 'data'));
    }
    return null;
  }

  // ------------------------------------------------------------------ transforms
  function mat4() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  function mul(a, b) { // column-major
    var o = new Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      var s = 0;
      for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }
  function rotY(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; }
  function rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  function quatMat(q) { // w x y z
    var w = q[0], x = q[1], y = q[2], z = q[3], n = Math.hypot(w, x, y, z) || 1;
    w /= n; x /= n; y /= n; z /= n;
    return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0, 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0, 2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
  }
  function fromRows(m) { // Blender's float[4][4] is stored column by column already (m[col][row])
    return m.slice(0, 16);
  }
  /** World matrix of an object: parent world x parent inverse x location x rotation x scale. */
  function objectMatrix(f, ob, seen) {
    if (ob.__world) return ob.__world;
    var at = ob.start;
    var loc = get(f, 'Object', at, 'loc') || [0, 0, 0], dloc = get(f, 'Object', at, 'dloc') || [0, 0, 0];
    var size = first(f, 'Object', at, ['scale', 'size']) || [1, 1, 1], dsize = first(f, 'Object', at, ['dscale', 'dsize']) || [1, 1, 1];
    var mode = get(f, 'Object', at, 'rotmode'), rot = get(f, 'Object', at, 'rot') || [0, 0, 0], drot = get(f, 'Object', at, 'drot') || [0, 0, 0];
    var R;
    if (mode === 0) R = quatMat(get(f, 'Object', at, 'quat') || [1, 0, 0, 0]);
    else if (mode === -1) {
      var ax = get(f, 'Object', at, 'rotAxis') || [0, 1, 0], ang = get(f, 'Object', at, 'rotAngle') || 0, l = Math.hypot(ax[0], ax[1], ax[2]) || 1, s2 = Math.sin(ang / 2);
      R = quatMat([Math.cos(ang / 2), ax[0] / l * s2, ax[1] / l * s2, ax[2] / l * s2]);
    } else {
      var rx = rotX(rot[0] + drot[0]), ry = rotY(rot[1] + drot[1]), rz = rotZ(rot[2] + drot[2]);
      var orders = { 1: [rz, ry, rx], 2: [ry, rz, rx], 3: [rz, rx, ry], 4: [rx, rz, ry], 5: [ry, rx, rz], 6: [rx, ry, rz] };
      var o = orders[mode] || orders[1];
      R = mul(mul(o[0], o[1]), o[2]);
    }
    var T = mat4(); T[12] = loc[0] + dloc[0]; T[13] = loc[1] + dloc[1]; T[14] = loc[2] + dloc[2];
    var Sc = mat4(); Sc[0] = size[0] * dsize[0]; Sc[5] = size[1] * dsize[1]; Sc[10] = size[2] * dsize[2];
    var local = mul(mul(T, R), Sc);
    var parent = block(f, get(f, 'Object', at, 'parent'));
    seen = seen || new Set();
    if (parent && !seen.has(parent)) {
      seen.add(ob);
      var pinv = get(f, 'Object', at, 'parentinv');
      local = mul(mul(objectMatrix(f, parent, seen), pinv ? fromRows(pinv) : mat4()), local);
    }
    ob.__world = local;
    return local;
  }

  // ------------------------------------------------------------------ meshes
  function materialsOf(f, meAt) {
    var tot = get(f, 'Mesh', meAt, 'totcol') || 0, arr = block(f, get(f, 'Mesh', meAt, 'mat')), out = [];
    for (var i = 0; i < tot; i++) {
      var ma = arr ? block(f, f.addr(arr.start + i * f.ptr)) : null;
      if (!ma) { out.push({ name: 'Material', color: [0.8, 0.8, 0.8, 1] }); continue; }
      var r = get(f, 'Material', ma.start, 'r'), g = get(f, 'Material', ma.start, 'g'), bl = get(f, 'Material', ma.start, 'b'), a = get(f, 'Material', ma.start, 'a');
      var nm = get(f, 'ID', ma.start, 'name') || 'MAMaterial';
      out.push({ name: String(nm).slice(2), color: [r === null ? 0.8 : r, g === null ? 0.8 : g, bl === null ? 0.8 : bl, a === null ? 1 : a] });
    }
    return out;
  }
  function readMesh(f, me) {
    var at = me.start;
    var nv = first(f, 'Mesh', at, ['totvert', 'verts_num']) || 0;
    var np = first(f, 'Mesh', at, ['totpoly', 'faces_num']) || 0;
    var nl = first(f, 'Mesh', at, ['totloop', 'corners_num']) || 0;
    var pos = null, offsets = null, corner = null, matIdx = null;
    // positions
    var mv = has(f, 'Mesh', 'mvert') ? block(f, get(f, 'Mesh', at, 'mvert')) : null;
    if (mv && S(f, 'MVert')) {
      var V = S(f, 'MVert');
      pos = new Float32Array(nv * 3);
      for (var i = 0; i < nv; i++) { var co = get(f, 'MVert', mv.start + i * V.size, 'co'); pos[i * 3] = co[0]; pos[i * 3 + 1] = co[1]; pos[i * 3 + 2] = co[2]; }
    } else {
      var pl = layer(f, 'Mesh', at, has(f, 'Mesh', 'vert_data') ? 'vert_data' : 'vdata', 'position');
      if (pl) pos = floats(f, pl, nv * 3);
    }
    if (!pos) return null;
    // polygons
    var mp = has(f, 'Mesh', 'mpoly') ? block(f, get(f, 'Mesh', at, 'mpoly')) : null;
    if (mp && S(f, 'MPoly')) {
      var P = S(f, 'MPoly');
      offsets = new Int32Array(np + 1); matIdx = new Int32Array(np);
      for (var p = 0; p < np; p++) {
        var a = mp.start + p * P.size;
        offsets[p] = get(f, 'MPoly', a, 'loopstart');
        offsets[p + 1] = offsets[p] + get(f, 'MPoly', a, 'totloop');
        matIdx[p] = get(f, 'MPoly', a, 'mat_nr') || 0;
      }
    } else {
      var ob2 = first(f, 'Mesh', at, ['face_offset_indices', 'poly_offset_indices']);
      var ob3 = block(f, ob2);
      if (ob3) offsets = ints(f, ob3, np + 1);
      var mi = layer(f, 'Mesh', at, has(f, 'Mesh', 'face_data') ? 'face_data' : 'pdata', 'material_index');
      if (mi) matIdx = ints(f, mi, np);
    }
    // corners (loops)
    var ml = has(f, 'Mesh', 'mloop') ? block(f, get(f, 'Mesh', at, 'mloop')) : null;
    if (ml && S(f, 'MLoop')) {
      var Lp = S(f, 'MLoop');
      corner = new Int32Array(nl);
      for (var c = 0; c < nl; c++) corner[c] = get(f, 'MLoop', ml.start + c * Lp.size, 'v');
    } else {
      var cl = layer(f, 'Mesh', at, has(f, 'Mesh', 'corner_data') ? 'corner_data' : 'ldata', '.corner_vert');
      if (cl) corner = ints(f, cl, nl);
    }
    var tris = [], groups = [];
    if (offsets && corner) {
      var order = [];
      for (var q = 0; q < np; q++) order.push(q);
      if (matIdx) order.sort(function (x, y) { return matIdx[x] - matIdx[y] || x - y; });
      var cur = -1, gStart = 0;
      order.forEach(function (q2) {
        var m = matIdx ? matIdx[q2] : 0;
        if (m !== cur) { if (cur >= 0) groups.push({ start: gStart, count: tris.length - gStart, material: cur }); cur = m; gStart = tris.length; }
        var s0 = offsets[q2], e0 = offsets[q2 + 1];
        for (var k = s0 + 1; k + 1 < e0; k++) tris.push(corner[s0], corner[k], corner[k + 1]);
      });
      if (cur >= 0) groups.push({ start: gStart, count: tris.length - gStart, material: cur });
    } else if (has(f, 'Mesh', 'mface') && S(f, 'MFace')) {
      // very old files: tessellated faces
      var mf = block(f, get(f, 'Mesh', at, 'mface')), F = S(f, 'MFace'), nf = get(f, 'Mesh', at, 'totface') || 0;
      for (var t = 0; mf && t < nf; t++) {
        var fa = mf.start + t * F.size, v1 = get(f, 'MFace', fa, 'v1'), v2 = get(f, 'MFace', fa, 'v2'), v3 = get(f, 'MFace', fa, 'v3'), v4 = get(f, 'MFace', fa, 'v4');
        tris.push(v1, v2, v3);
        if (v4) tris.push(v1, v3, v4);
      }
      groups.push({ start: 0, count: tris.length, material: 0 });
      np = nf;
    }
    return { positions: pos, indices: Uint32Array.from(tris), groups: groups, verts: nv, faces: np, materials: materialsOf(f, at) };
  }

  /** All mesh objects of a parsed file. */
  BL.meshes = function (f) {
    var out = [], cache = new Map();
    f.blocks.forEach(function (blk) {
      if (blk.code !== 'OB') return;
      var type = get(f, 'Object', blk.start, 'type');
      if (type !== 1) return; // OB_MESH
      var me = block(f, get(f, 'Object', blk.start, 'data'));
      if (!me) return;
      var data = cache.has(me) ? cache.get(me) : readMesh(f, me);
      cache.set(me, data);
      if (!data) return;
      var name = String(get(f, 'ID', blk.start, 'name') || 'OBObject').slice(2);
      out.push(Object.assign({ name: name, matrix: objectMatrix(f, blk) }, data));
    });
    return out;
  };
  BL.read = function (bytes) {
    return BL.decompress(bytes).then(function (raw) {
      var f = BL.parse(raw);
      return { version: f.version, pointerSize: f.ptr, meshes: BL.meshes(f) };
    });
  };
  /** three.js objects for the meshes (Z up turned to Y up, like Blender's exporters do). */
  BL.toThree = function (THREE, res) {
    var group = new THREE.Group();
    group.name = 'Blender scene';
    res.meshes.forEach(function (m) {
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      g.setIndex(new THREE.BufferAttribute(m.indices, 1));
      var mats = (m.materials.length ? m.materials : [{ name: 'Material', color: [0.8, 0.8, 0.8, 1] }]).map(function (ma) {
        return new THREE.MeshStandardMaterial({ name: ma.name, color: new THREE.Color(ma.color[0], ma.color[1], ma.color[2]), transparent: ma.color[3] < 1, opacity: ma.color[3], roughness: 0.6, side: THREE.DoubleSide });
      });
      m.groups.forEach(function (gr) { g.addGroup(gr.start, gr.count, Math.min(gr.material, mats.length - 1)); });
      g.computeVertexNormals();
      var mesh = new THREE.Mesh(g, mats.length > 1 ? mats : mats[0]);
      mesh.name = m.name;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(m.matrix);
      group.add(mesh);
    });
    group.rotation.x = -Math.PI / 2;
    return group;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = BL;
  root.BlendReader = BL;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
