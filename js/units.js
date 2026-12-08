/*!
 * BloodGraphics units: real-world sizes and the side rulers' tick marks.
 * Documents are stored in px at 96 px per inch, so every unit converts exactly.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var B = root.BGSI || (typeof require === 'function' ? require('../lib/bgsi.js') : null);
  var U = {};

  U.ORDER = ['px', 'mm', 'cm', 'm', 'in', 'ft', 'yd', 'pt', 'pc'];
  U.METRIC = { mm: 1, cm: 1, m: 1 };
  U.name = function (u) { return (B.UNITS[u] || B.UNITS.px).name; };
  U.toPx = B.toPx;
  U.fromPx = B.fromPx;

  /** "12.5" (in the default unit), "10 mm", "2in", "3' 4\"" -> px. NaN when unreadable. */
  U.parse = function (text, unit) {
    var s = String(text).trim().toLowerCase().replace(',', '.');
    var ftIn = /^(-?[\d.]+)\s*(?:'|ft)\s*([\d.]+)?\s*(?:"|in)?$/.exec(s);
    if (ftIn) return B.toPx(parseFloat(ftIn[1]), 'ft') + (ftIn[2] ? B.toPx(parseFloat(ftIn[2]), 'in') : 0);
    var m = /^(-?[\d.]+(?:e-?\d+)?)\s*(px|mm|cm|m|in|"|ft|'|yd|pt|pc)?$/.exec(s);
    if (!m) return NaN;
    var u = m[2] === '"' ? 'in' : m[2] === "'" ? 'ft' : m[2] || unit || 'px';
    return B.toPx(parseFloat(m[1]), u);
  };

  /** Value in a unit with sensible decimals: "210 mm", "8.27 in". */
  U.format = function (px, unit, decimals) {
    var v = B.fromPx(px, unit);
    var d = decimals !== undefined ? decimals : unit === 'px' || unit === 'pt' ? 1 : unit === 'mm' ? 1 : 2;
    var t = (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toString();
    return t + ' ' + unit;
  };

  var NICE = [1, 2, 5];
  /** Smallest "nice" step (1, 2, 5 x 10^k) in `unit` that is at least `minPx` screen px apart. */
  function niceStep(unit, screenPerUnit, minPx) {
    var raw = minPx / screenPerUnit;
    if (unit === 'in') {
      // inches split in halves, quarters, eighths, sixteenths
      var ins = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
      for (var i = 0; i < ins.length; i++) if (ins[i] >= raw) return ins[i];
      return ins[ins.length - 1];
    }
    if (unit === 'ft') {
      var fts = [1 / 12, 1 / 6, 1 / 4, 1 / 2, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
      for (var j = 0; j < fts.length; j++) if (fts[j] >= raw) return fts[j];
      return fts[fts.length - 1];
    }
    var p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
    for (var k = 0; k < 4; k++) {
      for (var n = 0; n < NICE.length; n++) if (NICE[n] * p >= raw) return NICE[n] * p;
      p *= 10;
    }
    return p;
  }

  /** Default number of small ticks between labelled ones. */
  function defaultMinor(unit, step) {
    if (unit === 'in') return step >= 1 ? 8 : step >= 1 / 4 ? 4 : 2;
    if (unit === 'ft') return step >= 1 ? 12 : 2;
    var lead = step / Math.pow(10, Math.floor(Math.log10(step)));
    return lead === 2 ? 4 : lead === 5 ? 5 : 10;
  }

  /**
   * Tick marks for a side ruler between doc positions `from` and `to` (px).
   * scale = screen px per doc px. spacing = { major: number in unit (0 = automatic), minor:
   * number of small steps per major (0 = automatic) }. Returns { step (unit), major:
   * [{ pos, label }], minor: [pos], half: [pos] }.
   */
  U.ticks = function (unit, scale, from, to, spacing) {
    spacing = spacing || {};
    unit = B.UNITS[unit] ? unit : 'px';
    var screenPerUnit = B.toPx(1, unit) * scale;
    var step = spacing.major > 0 ? spacing.major : niceStep(unit, screenPerUnit, 70);
    // keep labels readable even with a user step that is too fine at this zoom
    while (step * screenPerUnit < 24) step *= 2;
    var minor = spacing.minor > 0 ? Math.round(spacing.minor) : defaultMinor(unit, step);
    if (step * screenPerUnit / minor < 5) minor = Math.max(1, Math.floor(step * screenPerUnit / 5));
    var a = B.fromPx(from, unit), b = B.fromPx(to, unit);
    var first = Math.floor(a / step) * step, out = { step: step, major: [], minor: [], half: [] };
    var guard = 0;
    for (var v = first; v <= b + step && guard++ < 2000; v += step) {
      var pos = B.toPx(v, unit);
      out.major.push({ pos: pos, label: label(v, step) });
      for (var i = 1; i < minor; i++) {
        var mp = B.toPx(v + step * i / minor, unit);
        if (minor % 2 === 0 && i === minor / 2) out.half.push(mp); else out.minor.push(mp);
      }
    }
    return out;
  };

  function label(v, step) {
    if (Math.abs(v) < step * 1e-6) return '0';
    var t = Math.abs(v).toFixed(decimalsOf(step));
    t = t.indexOf('.') >= 0 ? t.replace(/\.?0+$/, '') : t;
    // a real minus sign: wider than a hyphen, so negative positions are easy to tell apart
    return v < 0 ? '\u2212' + t : t;
  }
  /** Decimals that show every multiple of `step` exactly (0.25 -> 2, 0.02 -> 2, 5 -> 0). */
  function decimalsOf(step) {
    for (var d = 0; d < 8; d++) {
      var k = step * Math.pow(10, d);
      if (Math.abs(k - Math.round(k)) < 1e-6 * Math.max(1, k)) return d;
    }
    return 8;
  }
  U.decimalsOf = decimalsOf;

  /**
   * Decimals for a position read at this zoom (scale = screen px per document px): one
   * screen pixel changes the last digit, like the side rulers.
   */
  U.decimalsAt = function (unit, scale) {
    var perScreenPx = 1 / (B.toPx(1, unit) * Math.max(scale, 1e-9));
    return Math.max(0, Math.min(6, Math.ceil(-Math.log10(perScreenPx))));
  };

  /** Paper sizes for the new-document dialog (width x height in their unit). */
  U.PRESETS = [
    { name: 'Screen 1920 × 1080', w: 1920, h: 1080, unit: 'px' },
    { name: 'Screen 1280 × 720', w: 1280, h: 720, unit: 'px' },
    { name: 'Square 1080', w: 1080, h: 1080, unit: 'px' },
    { name: 'Icon 512', w: 512, h: 512, unit: 'px' },
    { name: 'A4', w: 210, h: 297, unit: 'mm' },
    { name: 'A3', w: 297, h: 420, unit: 'mm' },
    { name: 'A5', w: 148, h: 210, unit: 'mm' },
    { name: 'Letter', w: 8.5, h: 11, unit: 'in' },
    { name: 'Legal', w: 8.5, h: 14, unit: 'in' },
    { name: 'Tabloid', w: 11, h: 17, unit: 'in' },
    { name: 'Business card (EU)', w: 85, h: 55, unit: 'mm' },
    { name: 'Business card (US)', w: 3.5, h: 2, unit: 'in' },
    { name: 'Poster 24 × 36 in', w: 24, h: 36, unit: 'in' },
    { name: 'Wall 3 × 2 m', w: 3, h: 2, unit: 'm' },
    { name: 'Room plan 20 × 15 ft', w: 20, h: 15, unit: 'ft' }
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = U;
  root.BGUnits = U;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
