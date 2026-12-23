/*!
 * BloodCraft page helpers: elements without HTML from outside (names and texts of mods are always set as
 * text), panels, questions, progress. Licensed GPL-2.0-only.
 *
 *   UI.el(tag, { class, onclick, text, ... }, ...children)   UI.icon(name)   UI.fill(node, ...children)
 *   UI.num(268412345) -> '268M'   UI.size(bytes)   UI.count(3, 'mod') -> '3 mods'   UI.some(names, n) -> 'a, b and 3 more'
 *   UI.panel({ title, body, onClose }) -> { body, close }     UI.ask(title, text, [{ label, value, primary }]) -> Promise<value | null>
 *   UI.progress(title) -> { set(done, total, text), stopped(), close() }     UI.rows(node, nodes)   replaces, keeping the focus
 */
(function (root) {
  'use strict';
  const U = {}, doc = root.document, SVG = 'http://www.w3.org/2000/svg';
  const put = (e, x) => { if (Array.isArray(x)) x.forEach((y) => put(e, y)); else if (x !== null && x !== undefined && x !== false && x !== '') e.append(x); }; // text or an element

  U.el = function (tag, props, ...kids) {
    const e = doc.createElement(tag);
    for (const k in props || {}) {
      const v = props[k];
      if (v === undefined || v === null || v === false) continue;
      if (/^on/.test(k)) e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    put(e, kids);
    return e;
  };
  U.icon = function (name) {
    const s = doc.createElementNS(SVG, 'svg'), u = doc.createElementNS(SVG, 'use');
    s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + name);
    s.append(u);
    return s;
  };
  U.fill = function (node, ...kids) { node.textContent = ''; put(node, kids); return node; };
  /** Puts other lines into a list; the button that had the focus (data-k) gets it again, or the one now in its place. */
  U.rows = function (node, rows) {
    const keys = () => Array.from(node.querySelectorAll('[data-k]')), a = doc.activeElement, at = a && node.contains(a) ? keys().indexOf(a) : -1, k = at >= 0 && a.getAttribute('data-k'), top = node.scrollTop;
    U.fill(node, rows);
    node.scrollTop = top;
    if (at < 0) return;
    const now = keys(), next = now.find((x) => x.getAttribute('data-k') === k) || now[Math.min(at, now.length - 1)];
    if (next) next.focus({ preventScroll: true });
  };

  U.num = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K' : String(n)).replace('.0', '');
  U.size = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
  U.count = (n, one, many) => `${n.toLocaleString('en')} ${n === 1 ? one : many || one + 's'}`;
  U.some = (names, n) => (names.length <= n + 1 ? (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]) : names.slice(0, n).join(', ') + ` and ${names.length - n} more`);
  U.date = (ms) => new Date(ms).toLocaleDateString('en', { year: 'numeric', month: 'long', day: 'numeric' });

  const open = [];
  U.panel = function ({ title, body, onClose, fixed }) {
    const before = doc.activeElement, inside = U.el('div', { class: 'panel-body' }, body);
    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      open.splice(open.indexOf(me), 1);
      veil.remove();
      if (before && before.isConnected) before.focus({ preventScroll: true });
      if (onClose) onClose();
    }
    const box = U.el('div', { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
      U.el('div', { class: 'panel-head' }, U.el('h2', { text: title }), !fixed && U.el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onclick: close }, U.icon('x'))), inside);
    // pressed and let go beside the panel; not at the press alone, or the tap would also reach what is underneath
    let beside = false;
    const veil = U.el('div', { class: 'veil', onpointerdown: (e) => { beside = e.target === veil; }, onclick: (e) => { if (beside && e.target === veil && !fixed) close(); } }, box);
    const me = { body: inside, close, box, fixed };
    doc.body.append(veil);
    open.push(me);
    const first = box.querySelector('[data-first]') || (fixed ? box : inside.querySelector('input, button, select, textarea') || box);
    first.focus({ preventScroll: true });
    return me;
  };
  doc.addEventListener('keydown', (e) => {
    const p = open[open.length - 1];
    if (!p) return;
    if (e.key === 'Escape' && !p.fixed) { e.preventDefault(); p.close(); return; }
    if (e.key !== 'Tab') return;
    const all = Array.from(p.box.querySelectorAll('button, input, select, textarea, a[href], summary')).filter((x) => !x.disabled && x.offsetParent !== null);
    if (!all.length) { e.preventDefault(); return; }
    const i = all.indexOf(doc.activeElement);
    if (e.shiftKey ? i <= 0 : i === all.length - 1 || i < 0) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
  }, true);

  U.ask = (title, text, answers) => new Promise((done) => {
    let value = null;
    const p = U.panel({ title, onClose: () => done(value), body: [U.el('p', { text }), U.el('div', { class: 'actions' }, answers.map((a) => U.el('button', { type: 'button', class: 'bf-btn' + (a.primary ? ' primary' : ''), 'data-first': a.primary, text: a.label, onclick: () => { value = a.value; p.close(); } })))] });
  });

  U.progress = function (title) {
    let stop = false;
    const bar = U.el('progress', { max: '1', value: '0' }), text = U.el('span', { class: 'small', role: 'status' }), btn = U.el('button', { type: 'button', class: 'bf-btn small', text: 'Stop', onclick: () => { stop = true; btn.disabled = true; } });
    const p = U.panel({ title, fixed: true, body: U.el('div', { class: 'meter' }, bar, text, btn) });
    return { set(done, total, say) { bar.max = total || 1; bar.value = done; text.textContent = say; }, stopped: () => stop, close: p.close };
  };

  root.UI = U;
})(typeof self !== 'undefined' ? self : globalThis);
