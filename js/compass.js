// BleedingMaps — which way the phone faces (compass heading). GPL-2.0-only.
//
// Web views give the phone's orientation as three angles. The heading is worked out from them
// the way a compass app does: the direction the top of the phone points (lying flat) or the
// back of the phone points (held upright), whichever the phone is closer to, as an angle from
// north. The screen's own turn (landscape) is added, so "up on the screen" is what counts.
//   Android, desktop Chrome: deviceorientationabsolute (alpha from north)
//   iPhone, iPad: deviceorientation with webkitCompassHeading (needs permission once, asked
//   from a tap: BM.compass.ask())
//   others: deviceorientation when it says absolute
// The app must let the module frame use the motion sensors (BloodFlow 1.2.3+).
(function () {
  'use strict';
  const BM = (window.BM = window.BM || {});
  const D = Math.PI / 180;
  const listeners = new Set();
  let started = false, last = null, smooth = null, kind = null, lastAt = 0;

  function screenAngle() {
    const o = window.screen && window.screen.orientation;
    if (o && typeof o.angle === 'number') return o.angle;
    return typeof window.orientation === 'number' ? window.orientation : 0;
  }
  /** Heading of "forward" from the rotation angles (degrees, clockwise from north). */
  function fromAngles(alpha, beta, gamma) {
    const a = alpha * D, b = (beta || 0) * D, g = (gamma || 0) * D;
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    // the top edge (device y axis) and the back (device -z axis), in east/north coordinates
    const yE = -cB * sA, yN = cB * cA;
    const zE = -(cA * sG + cG * sA * sB), zN = -(sA * sG - cA * cG * sB);
    const e = yE + zE, n = yN + zN;
    if (Math.abs(e) + Math.abs(n) < 1e-6) return null;
    return (Math.atan2(e, n) / D + 360) % 360;
  }
  function emit(h, accuracy) {
    // smooth on the circle (no jump at north), at most every 30 ms
    const v = [Math.sin(h * D), Math.cos(h * D)];
    smooth = smooth ? [smooth[0] * 0.75 + v[0] * 0.25, smooth[1] * 0.75 + v[1] * 0.25] : v;
    const out = (Math.atan2(smooth[0], smooth[1]) / D + 360) % 360;
    const now = Date.now();
    if (last !== null && Math.abs(((out - last + 540) % 360) - 180) < 0.5 && now - lastAt < 1000) return;
    if (now - lastAt < 30) return;
    last = out; lastAt = now;
    listeners.forEach((fn) => { try { fn(out, accuracy); } catch { /* listener gone */ } });
  }
  function onAbsolute(e) {
    if (e.alpha === null || e.alpha === undefined) return;
    kind = 'absolute';
    const h = fromAngles(e.alpha, e.beta, e.gamma);
    if (h !== null) emit((h + screenAngle()) % 360, null);
  }
  function onRelative(e) {
    if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
      kind = 'ios';
      emit((e.webkitCompassHeading + screenAngle()) % 360, e.webkitCompassAccuracy);
      return;
    }
    if (e.absolute && kind !== 'absolute' && e.alpha !== null) {
      kind = 'absolute';
      const h = fromAngles(e.alpha, e.beta, e.gamma);
      if (h !== null) emit((h + screenAngle()) % 360, null);
    }
  }
  function start() {
    if (started) return;
    started = true;
    window.addEventListener('deviceorientationabsolute', onAbsolute); // (harmless where it never comes)
    window.addEventListener('deviceorientation', onRelative);
  }
  function stop() {
    if (!started) return;
    started = false;
    window.removeEventListener('deviceorientationabsolute', onAbsolute);
    window.removeEventListener('deviceorientation', onRelative);
    smooth = null; last = null;
  }

  BM.compass = {
    /** Call fn(heading, accuracy) whenever the phone turns; returns a function that stops it. */
    watch(fn) {
      listeners.add(fn);
      start();
      return () => { listeners.delete(fn); if (!listeners.size) stop(); };
    },
    /** iPhone/iPad ask once before giving the compass; call from a tap. Resolves true when allowed. */
    async ask() {
      const DOE = window.DeviceOrientationEvent;
      if (DOE && typeof DOE.requestPermission === 'function') {
        try { return (await DOE.requestPermission()) === 'granted'; } catch { return false; }
      }
      return true;
    },
    /** The last heading (degrees from north), or null before the compass has answered. */
    get heading() { return last; },
    /** 'absolute' | 'ios' | null (no compass seen yet). */
    get kind() { return kind; },
    fromAngles,
  };
})();
