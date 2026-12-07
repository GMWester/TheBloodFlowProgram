// BloodCalc graph view. GPL-2.0-only.
// Plots y = f(x), x = f(y), polar r = f(θ) and parametric (x(t), y(t)) curves on a canvas,
// with pan (drag), zoom (wheel, pinch, buttons), tracing and key points
// (roots, minima/maxima, y-intercepts, intersections).
(function () {
  'use strict';

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

  class Graph {
    constructor(canvas, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ grid: true, keyPoints: true, paramMax: 2 * Math.PI, format: (v) => String(+v.toPrecision(6)), onView: () => {}, onTrace: () => {} }, opts);
      this.view = { cx: 0, cy: 0, scale: 50 }; // scale = CSS px per unit
      this.curves = []; // { kind, fn, color, on }
      this.samples = []; // per curve: [[sx, sy], ...] for tracing param/polar
      this.points = [];
      this.trace = null;
      this.pointers = new Map();
      this._bind();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
      this.resize();
    }

    setCurves(curves) { this.curves = curves; this.draw(); }
    setView(v) { Object.assign(this.view, v); this.draw(); }
    reset() { this.view = { cx: 0, cy: 0, scale: Math.min(this.w, this.h) / 20 }; this.draw(); this.opts.onView(this.view); }
    zoom(factor, sx, sy) {
      if (sx === undefined) { sx = this.w / 2; sy = this.h / 2; }
      const [wx, wy] = this.toWorld(sx, sy);
      this.view.scale = Math.min(1e9, Math.max(1e-6, this.view.scale * factor));
      this.view.cx = wx - (sx - this.w / 2) / this.view.scale;
      this.view.cy = wy + (sy - this.h / 2) / this.view.scale;
      this.draw();
      this.opts.onView(this.view);
    }
    toScreen(x, y) { return [(x - this.view.cx) * this.view.scale + this.w / 2, (this.view.cy - y) * this.view.scale + this.h / 2]; }
    toWorld(sx, sy) { return [(sx - this.w / 2) / this.view.scale + this.view.cx, this.view.cy - (sy - this.h / 2) / this.view.scale]; }

    resize() {
      const r = this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.w = Math.max(10, r.width);
      this.h = Math.max(10, r.height);
      this.canvas.width = Math.round(this.w * dpr);
      this.canvas.height = Math.round(this.h * dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!this._sized) { this._sized = true; if (!this.view.scale || this.view.scale === 50) this.view.scale = Math.min(this.w, this.h) / 20; }
      this.draw();
    }

    // ---------------------------------------------------------------- drawing
    draw() {
      if (!this.w) return;
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this._draw(); });
    }

    _draw() {
      const { ctx, w, h } = this;
      const text = css('--bf-text', '#eee'), muted = css('--bf-muted', '#999'), border = css('--bf-border', '#444'), bg = css('--bf-bg', '#262626');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      const [x0, y1] = this.toWorld(0, 0), [x1, y0] = this.toWorld(w, h);
      const step = niceStep(80 / this.view.scale);
      // grid
      if (this.opts.grid) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = border;
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        const minor = step / 5;
        for (let x = Math.ceil(x0 / minor) * minor; x <= x1; x += minor) { const sx = Math.round(this.toScreen(x, 0)[0]) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, h); }
        for (let y = Math.ceil(y0 / minor) * minor; y <= y1; y += minor) { const sy = Math.round(this.toScreen(0, y)[1]) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(w, sy); }
        ctx.stroke();
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const sx = Math.round(this.toScreen(x, 0)[0]) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, h); }
        for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const sy = Math.round(this.toScreen(0, y)[1]) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(w, sy); }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // axes
      const [ax, ay] = this.toScreen(0, 0);
      ctx.strokeStyle = muted;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (ay >= 0 && ay <= h) { ctx.moveTo(0, ay); ctx.lineTo(w, ay); }
      if (ax >= 0 && ax <= w) { ctx.moveTo(ax, 0); ctx.lineTo(ax, h); }
      ctx.stroke();
      // labels
      ctx.fillStyle = muted;
      ctx.font = '11px ' + css('--bf-font', 'sans-serif');
      const lx = Math.min(Math.max(ax, 4), w - 40), ly = Math.min(Math.max(ay, 4), h - 16);
      const label = (v) => this.opts.format(Math.abs(v) < step / 1e6 ? 0 : v);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
        if (Math.abs(x) < step / 2) continue;
        ctx.fillText(label(x), this.toScreen(x, 0)[0], ly + 3);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
        if (Math.abs(y) < step / 2) continue;
        ctx.fillText(label(y), lx + 4, this.toScreen(0, y)[1]);
      }
      // curves
      this.samples = [];
      this.curves.forEach((c, i) => {
        this.samples[i] = [];
        if (!c.on || !c.fn) return;
        ctx.strokeStyle = c.color;
        ctx.lineWidth = 2.25;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (c.kind === 'y') this._plotExplicit(c.fn, false, i);
        else if (c.kind === 'x') this._plotExplicit(c.fn, true, i);
        else this._plotParam(c, i);
        ctx.stroke();
      });
      // key points
      this.points = this.opts.keyPoints ? this._keyPoints(x0, x1) : [];
      for (const p of this.points) {
        const [sx, sy] = this.toScreen(p.x, p.y);
        ctx.fillStyle = bg;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
      // trace marker
      if (this.trace) {
        const [sx, sy] = this.toScreen(this.trace.x, this.trace.y);
        ctx.fillStyle = this.trace.color;
        ctx.beginPath();
        ctx.arc(sx, sy, 5.5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.strokeStyle = text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    _plotExplicit(fn, swap, i) {
      const { ctx, w, h } = this;
      const n = swap ? h : w;
      const stepPx = 1;
      let pen = false, prev = null;
      const out = this.samples[i];
      for (let s = 0; s <= n; s += stepPx) {
        const t = swap ? this.toWorld(0, s)[1] : this.toWorld(s, 0)[0];
        const v = fn(t);
        if (!Number.isFinite(v)) { pen = false; prev = null; continue; }
        const [sx, sy] = swap ? this.toScreen(v, t) : this.toScreen(t, v);
        const along = swap ? sx : sy;
        // break across asymptotes (huge jumps between neighbouring pixels)
        if (prev !== null && Math.abs(along - prev) > (swap ? w : h) * 1.2) pen = false;
        const cx = Math.max(-1e6, Math.min(1e6, sx)), cy = Math.max(-1e6, Math.min(1e6, sy));
        if (pen) ctx.lineTo(cx, cy); else ctx.moveTo(cx, cy);
        pen = true;
        prev = along;
        out.push([cx, cy, swap ? v : t, swap ? t : v]);
      }
    }

    _plotParam(c, i) {
      const { ctx } = this;
      const N = 2400, max = this.opts.paramMax || 2 * Math.PI;
      let pen = false, prev = null;
      const out = this.samples[i];
      for (let k = 0; k <= N; k++) {
        const t = (max * k) / N;
        let x, y;
        if (c.kind === 'polar') { const r = c.fn(t); x = r * Math.cos(t); y = r * Math.sin(t); }
        else { const p = c.fn(t); x = p[0]; y = p[1]; }
        if (!Number.isFinite(x) || !Number.isFinite(y)) { pen = false; prev = null; continue; }
        const [sx, sy] = this.toScreen(x, y);
        if (prev && Math.hypot(sx - prev[0], sy - prev[1]) > Math.max(this.w, this.h)) pen = false;
        if (pen) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
        pen = true;
        prev = [sx, sy];
        out.push([sx, sy, x, y]);
      }
    }

    _keyPoints(x0, x1) {
      const pts = [];
      const explicit = this.curves.filter((c) => c.on && c.fn && c.kind === 'y');
      const N = 400, dx = (x1 - x0) / N;
      const refine = (g, a, b) => {
        let ga = g(a);
        for (let i = 0; i < 60; i++) {
          const m = (a + b) / 2, gm = g(m);
          if (!Number.isFinite(gm)) return null;
          if (ga * gm <= 0) b = m; else { a = m; ga = gm; }
        }
        return (a + b) / 2;
      };
      const add = (p) => { if (pts.length < 60 && !pts.some((q) => Math.abs(q.x - p.x) < dx / 4 && Math.abs(q.y - p.y) < dx / 4)) pts.push(p); };
      const height = this.h / this.view.scale;
      for (const c of explicit) {
        const f = c.fn;
        // y-intercept
        const y0 = f(0);
        if (Number.isFinite(y0) && x0 < 0 && x1 > 0) add({ x: 0, y: y0, kind: 'y-intercept', color: c.color });
        let px = x0, py = f(px);
        const slope = (x) => (f(x + dx / 50) - f(x - dx / 50)) / (dx / 25);
        let ps = slope(px);
        for (let k = 1; k <= N; k++) {
          const x = x0 + k * dx, y = f(x), s = slope(x);
          if (Number.isFinite(py) && Number.isFinite(y) && Math.abs(y - py) < height) {
            if (py === 0) add({ x: px, y: 0, kind: 'root', color: c.color });
            else if (py * y < 0) { const r = refine(f, px, x); if (r !== null) add({ x: r, y: 0, kind: 'root', color: c.color }); }
            if (Number.isFinite(ps) && Number.isFinite(s) && ps * s < 0) {
              const e = refine(slope, px, x);
              if (e !== null && Number.isFinite(f(e))) add({ x: e, y: f(e), kind: ps > 0 ? 'maximum' : 'minimum', color: c.color });
            }
          }
          px = x; py = y; ps = s;
        }
      }
      // intersections between explicit curves
      for (let a = 0; a < explicit.length; a++) {
        for (let b = a + 1; b < explicit.length; b++) {
          const g = (x) => explicit[a].fn(x) - explicit[b].fn(x);
          let px = x0, py = g(px);
          for (let k = 1; k <= N; k++) {
            const x = x0 + k * dx, y = g(x);
            if (Number.isFinite(py) && Number.isFinite(y) && py * y < 0 && Math.abs(y - py) < height) {
              const r = refine(g, px, x);
              if (r !== null) add({ x: r, y: explicit[a].fn(r), kind: 'intersection', color: css('--bf-text', '#fff') });
            }
            px = x; py = y;
          }
        }
      }
      return pts;
    }

    // ---------------------------------------------------------------- tracing
    traceAt(sx, sy) {
      // key point near the pointer wins
      for (const p of this.points) {
        const [px, py] = this.toScreen(p.x, p.y);
        if (Math.hypot(px - sx, py - sy) < 14) { this.trace = p; this.opts.onTrace(p); this.draw(); return; }
      }
      let best = null;
      this.curves.forEach((c, i) => {
        if (!c.on || !c.fn) return;
        if (c.kind === 'y') {
          const x = this.toWorld(sx, 0)[0], y = c.fn(x);
          if (!Number.isFinite(y)) return;
          const d = Math.abs(this.toScreen(x, y)[1] - sy);
          if (!best || d < best.d) best = { d, x, y, color: c.color, kind: 'point', curve: i };
        } else {
          for (const s of this.samples[i] || []) {
            const d = Math.hypot(s[0] - sx, s[1] - sy);
            if (!best || d < best.d) best = { d, x: s[2], y: s[3], color: c.color, kind: 'point', curve: i };
          }
        }
      });
      this.trace = best && best.d < 80 ? best : null;
      this.opts.onTrace(this.trace);
      this.draw();
    }

    _bind() {
      const c = this.canvas;
      c.style.touchAction = 'none';
      let moved = false, last = null, pinch = null;
      c.addEventListener('pointerdown', (e) => {
        try { c.setPointerCapture(e.pointerId); } catch { /* synthetic or inactive pointer */ }
        this.pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
        moved = false;
        last = [e.offsetX, e.offsetY];
        if (this.pointers.size === 2) {
          const [a, b] = [...this.pointers.values()];
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), scale: this.view.scale };
        }
      });
      c.addEventListener('pointermove', (e) => {
        if (!this.pointers.has(e.pointerId)) {
          if (e.pointerType === 'mouse') this.traceAt(e.offsetX, e.offsetY);
          return;
        }
        this.pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (this.pointers.size === 2 && pinch) {
          const [a, b] = [...this.pointers.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
          const target = pinch.scale * (d / pinch.d);
          this.zoom(target / this.view.scale, mx, my);
          moved = true;
          return;
        }
        const dx = e.offsetX - last[0], dy = e.offsetY - last[1];
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        if (moved) {
          this.view.cx -= dx / this.view.scale;
          this.view.cy += dy / this.view.scale;
          this.trace = null;
          this.draw();
        }
        last = [e.offsetX, e.offsetY];
      });
      const end = (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) pinch = null;
        if (!moved && e.type === 'pointerup') this.traceAt(e.offsetX, e.offsetY);
        if (moved) this.opts.onView(this.view);
        if (this.pointers.size === 1) last = [...this.pointers.values()][0];
      };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
      c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this.pointers.size) { this.trace = null; this.opts.onTrace(null); this.draw(); } });
      c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });
      c.addEventListener('dblclick', (e) => this.zoom(2, e.offsetX, e.offsetY));
    }
  }

  window.BloodGraph = Graph;
})();
