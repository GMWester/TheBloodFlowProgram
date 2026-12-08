/*!
 * BleedingGallery EXIF reader: camera, lens, exposure, date taken and place from JPEG photos.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var X = {};
  /** Readable details from the start of a JPEG file (or null). */
  X.read = function (b) {
    if (!b || b[0] !== 0xff || b[1] !== 0xd8) return null;
    var p = 2;
    while (p + 4 < b.length && b[p] === 0xff) {
      var marker = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
      if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) return tiff(b, p + 10);
      if (marker === 0xda) break;
      p += 2 + len;
    }
    return null;
  };
  function tiff(b, t) {
    if (t + 8 > b.length) return null;
    var little = b[t] === 0x49;
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    var u16 = function (o) { return dv.getUint16(t + o, little); }, u32 = function (o) { return dv.getUint32(t + o, little); };
    var tags = {};
    var size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    function ifd(off, into) {
      if (!off || t + off + 2 > b.length) return;
      var n = u16(off);
      for (var i = 0; i < n; i++) {
        var e = off + 2 + i * 12;
        if (t + e + 12 > b.length) return;
        var tag = u16(e), type = u16(e + 2), count = u32(e + 4), bytes = (size[type] || 1) * count;
        var vo = bytes > 4 ? u32(e + 8) : e + 8;
        if (t + vo + bytes > b.length) continue;
        var val;
        if (type === 2) { var s = ''; for (var k = 0; k < count - 1; k++) s += String.fromCharCode(b[t + vo + k]); val = s.trim(); }
        else if (type === 5 || type === 10) { val = []; for (var r = 0; r < count; r++) { var num = type === 5 ? u32(vo + r * 8) : dv.getInt32(t + vo + r * 8, little), den = type === 5 ? u32(vo + r * 8 + 4) : dv.getInt32(t + vo + r * 8 + 4, little); val.push(den ? num / den : 0); } if (count === 1) val = val[0]; }
        else if (type === 3) val = count === 1 ? u16(vo) : null;
        else if (type === 4 || type === 9) val = count === 1 ? u32(vo) : null;
        else if (type === 1 || type === 7) val = count === 1 ? b[t + vo] : null;
        into[tag] = val;
      }
    }
    if (u16(2) !== 42) return null;
    ifd(u32(4), tags);
    var exif = {}, gps = {};
    if (tags[0x8769]) ifd(tags[0x8769], exif);
    if (tags[0x8825]) ifd(tags[0x8825], gps);
    var out = {};
    var cam = [tags[0x010f], tags[0x0110]].filter(Boolean).join(' ').replace(/^(\S+) \1 /, '$1 ');
    if (cam) out.Camera = cam;
    if (exif[0xa434]) out.Lens = exif[0xa434];
    var shot = [];
    if (exif[0x829a]) shot.push(exif[0x829a] >= 1 ? exif[0x829a] + ' s' : '1/' + Math.round(1 / exif[0x829a]) + ' s');
    if (exif[0x829d]) shot.push('f/' + (+exif[0x829d]).toFixed(1));
    if (exif[0x8827]) shot.push('ISO ' + exif[0x8827]);
    if (exif[0x920a]) shot.push(Math.round(exif[0x920a]) + ' mm');
    if (shot.length) out.Exposure = shot.join(', ');
    var taken = exif[0x9003] || tags[0x0132];
    if (taken) out.Taken = taken.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
    if (gps[2] && gps[4]) {
      var dms = function (v) { return Array.isArray(v) ? v[0] + v[1] / 60 + v[2] / 3600 : v; };
      var lat = dms(gps[2]) * (gps[1] === 'S' ? -1 : 1), lon = dms(gps[4]) * (gps[3] === 'W' ? -1 : 1);
      if (isFinite(lat) && isFinite(lon)) out.Place = lat.toFixed(5) + ', ' + lon.toFixed(5);
    }
    if (tags[0x0112] && tags[0x0112] !== 1) out.Orientation = ['', 'Normal', 'Mirrored', 'Upside down', 'Mirrored upside down', 'Mirrored, turned', 'Turned right', 'Mirrored, turned left', 'Turned left'][tags[0x0112]] || '';
    return Object.keys(out).length ? out : null;
  };
  root.Exif = X;
})(typeof self !== 'undefined' ? self : this);
