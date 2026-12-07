// BleedingMaps — geography helpers. GPL-2.0-only.
// World coordinates: Web Mercator x, y in [0, 1]; stored map data uses integers
// X = round(x * 2^26), Y = round(y * 2^26) (about 0.6 m at the equator).
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const Q = 67108864; // 2^26
  const MAX_LAT = 85.05112878;
  const R = 6371008.8;
  const rad = Math.PI / 180;

  const lon2x = (lon) => (lon + 180) / 360;
  const lat2y = (lat) => {
    const s = Math.sin(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * rad);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  const x2lon = (x) => x * 360 - 180;
  const y2lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

  function distance(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function bearing(lat1, lon1, lat2, lon2) {
    const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
    const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad) - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
    return ((Math.atan2(y, x) / rad) + 360) % 360;
  }

  /** bbox = [west, south, east, north] in degrees */
  function bboxAreaKm2(b) {
    const h = distance(b[1], b[0], b[3], b[0]);
    const w = distance((b[1] + b[3]) / 2, b[0], (b[1] + b[3]) / 2, b[2]);
    return (w * h) / 1e6;
  }

  const bboxIntersects = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const bboxContains = (b, lon, lat) => lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3];

  /** Grid tiles of `step` degrees covering a bbox: [{ key, bbox }] */
  function tileGrid(b, step) {
    const out = [];
    const x0 = Math.floor(b[0] / step + 1e-9), x1 = Math.ceil(b[2] / step - 1e-9);
    const y0 = Math.floor(b[1] / step + 1e-9), y1 = Math.ceil(b[3] / step - 1e-9);
    for (let iy = y0; iy < y1; iy++) {
      for (let ix = x0; ix < x1; ix++) {
        const tb = [ix * step, iy * step, (ix + 1) * step, (iy + 1) * step].map((v) => +v.toFixed(6));
        out.push({ key: `${step}_${ix}_${iy}`, bbox: tb });
      }
    }
    return out;
  }

  /** Split a tile bbox in four (used when a request is too big). */
  function splitBox(b) {
    const mx = +((b[0] + b[2]) / 2).toFixed(7), my = +((b[1] + b[3]) / 2).toFixed(7);
    return [[b[0], b[1], mx, my], [mx, b[1], b[2], my], [b[0], my, mx, b[3]], [mx, my, b[2], b[3]]];
  }

  function fmtDistance(m, units) {
    if (units === 'imperial') {
      const ft = m * 3.28084;
      if (ft < 1000) return `${Math.round(ft / 10) * 10} ft`;
      const mi = m / 1609.344;
      return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
    }
    if (m < 1000) return `${m < 100 ? Math.round(m) : Math.round(m / 10) * 10} m`;
    return `${m < 10000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)} km`;
  }

  function fmtDuration(s) {
    if (s < 60) return '1 min';
    const min = Math.round(s / 60);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }

  function fmtBytes(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${Math.round(n / 1024)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
  }

  const fmtCoord = (lat, lon) => `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;

  BM.geo = { Q, lon2x, lat2y, x2lon, y2lat, distance, bearing, bboxAreaKm2, bboxIntersects, bboxContains, tileGrid, splitBox, fmtDistance, fmtDuration, fmtBytes, fmtCoord };
})();
