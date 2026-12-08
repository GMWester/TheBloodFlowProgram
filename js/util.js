/*!
 * BloodMedia helpers: elements, time formatting, keyframes, dialogs, busy state.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = {};
  U.$ = function (id) { return document.getElementById(id); };
  /** Element: h('div', { class, text, html, style, title, onclick, ... }, [children]) */
  U.h = function (tag, attrs, kids) {
    var e = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    (Array.isArray(kids) ? kids : kids === undefined ? [] : [kids]).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return e;
  };
  U.icon = function (name, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '"><use href="#i-' + name + '"/></svg>'; };
  U.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  var seq = 0;
  U.uid = function (p) { return (p || 'x') + Date.now().toString(36) + (seq++).toString(36) + Math.floor(Math.random() * 1296).toString(36); };
  /** 75.5 -> "1:15.15" (frames when fps given), long times with hours. */
  U.time = function (s, fps) {
    if (!isFinite(s)) s = 0;
    var neg = s < 0; s = Math.abs(s);
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = Math.floor(s % 60);
    var out = (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + sec).slice(-2);
    if (fps) out += '.' + ('0' + Math.floor((s % 1) * fps + 1e-6)).slice(-2);
    return (neg ? '-' : '') + out;
  };
  /** "1:15", "75.5", "1:02:03.5" -> seconds */
  U.parseTime = function (t) {
    var parts = String(t).trim().split(':').map(Number);
    if (parts.some(isNaN)) return NaN;
    return parts.reduce(function (a, b) { return a * 60 + b; }, 0);
  };
  U.bytes = function (n) { return n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' bytes'; };
  /** File extension; "Project.bmproj.png" (saved so phones show the picture) counts as bmproj. */
  U.ext = function (name) {
    var n = String(name || '').toLowerCase(), w = /.\.(bgsi|bgmm|bmproj)\.png$/.exec(n);
    if (w) return w[1];
    var m = /\.([^.\/\\]+)$/.exec(n);
    return m ? m[1] : '';
  };
  U.stem = function (name) { return String(name || '').replace(/\.(bgsi|bgmm|bmproj)\.png$/i, '').replace(/\.[^.]+$/, ''); };

  // ------------------------------------------------------------------ keyframes
  U.EASES = { linear: 'Even', inOut: 'Smooth', in: 'Speed up', out: 'Slow down', hold: 'Jump' };
  function ease(kind, t) {
    switch (kind) {
      case 'in': return t * t;
      case 'out': return 1 - (1 - t) * (1 - t);
      case 'inOut': return t * t * (3 - 2 * t);
      case 'hold': return 0;
      default: return t;
    }
  }
  /** Value of keyframes [[t, v, ease]] (sorted by t) at time t, or `def` without keyframes. */
  U.keyValue = function (keys, t, def) {
    if (!keys || !keys.length) return def;
    if (t <= keys[0][0]) return keys[0][1];
    var last = keys[keys.length - 1];
    if (t >= last[0]) return last[1];
    for (var i = 0; i < keys.length - 1; i++) {
      var a = keys[i], b = keys[i + 1];
      if (t >= a[0] && t <= b[0]) {
        var f = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 1;
        if (typeof a[1] !== 'number') return f < 1 ? a[1] : b[1];
        return a[1] + (b[1] - a[1]) * ease(a[2] || 'linear', f);
      }
    }
    return last[1];
  };
  /** Set (or replace) the keyframe at time t; keeps keys sorted. */
  U.setKey = function (keys, t, v, easeKind) {
    t = Math.round(t * 1000) / 1000;
    for (var i = 0; i < keys.length; i++) {
      if (Math.abs(keys[i][0] - t) < 1e-3) { keys[i][1] = v; if (easeKind) keys[i][2] = easeKind; return keys; }
    }
    keys.push([t, v, easeKind || 'inOut']);
    keys.sort(function (a, b) { return a[0] - b[0]; });
    return keys;
  };
  U.keyAt = function (keys, t) {
    if (!keys) return -1;
    for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i][0] - t) < 1e-3) return i;
    return -1;
  };

  // ------------------------------------------------------------------ colours
  U.css = function (hex) {
    if (!hex || hex[0] !== '#') return hex || 'transparent';
    if (hex.length === 9) { var a = parseInt(hex.slice(7, 9), 16) / 255; return 'rgba(' + parseInt(hex.slice(1, 3), 16) + ',' + parseInt(hex.slice(3, 5), 16) + ',' + parseInt(hex.slice(5, 7), 16) + ',' + a.toFixed(3) + ')'; }
    return hex;
  };
  /** '#rrggbbaa' -> '#rrggbb' for colour inputs, and back. */
  U.hex6 = function (hex) { return (hex || '#000000').slice(0, 7); };
  U.hex8 = function (hex6, alpha) { return hex6.slice(0, 7) + ('0' + Math.round(U.clamp(alpha === undefined ? 1 : alpha, 0, 1) * 255).toString(16)).slice(-2); };
  U.alpha = function (hex) { return hex && hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1; };

  // ------------------------------------------------------------------ messages and dialogs
  U.toast = function (text, err) { try { BloodFlow.toast(String(text), err ? { kind: 'error' } : undefined); } catch (e) { /* outside the app */ } };
  U.fail = function (prefix) { return function (e) { U.toast((prefix || '') + (e && e.message || e), true); if (root.console) console.error(e); }; };
  /** Modal: resolves to the value of the pressed button (or 'cancel'). buttons: [[value, label, primary]] */
  U.modal = function (title, body, buttons, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var back = U.h('div', { class: 'modal-back' }), box = U.h('div', { class: 'modal' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-label': title });
      var close = function (v) { document.removeEventListener('keydown', key, true); back.remove(); resolve(v); };
      var key = function (e) {
        if (e.key === 'Escape') { e.stopPropagation(); close('cancel'); }
        if (e.key === 'Enter' && !/TEXTAREA/.test(e.target.tagName) && opts.enter !== false) { var p = (buttons || []).filter(function (b) { return b[2]; })[0]; if (p) { e.preventDefault(); e.stopPropagation(); close(p[0]); } }
      };
      box.appendChild(U.h('h2', { text: title }));
      var content = U.h('div', { class: 'modal-body' }, body);
      box.appendChild(content);
      var row = U.h('div', { class: 'modal-buttons' });
      (buttons || [['cancel', 'Close']]).forEach(function (b) { row.appendChild(U.h('button', { class: 'bf-btn' + (b[2] ? ' primary' : ''), text: b[1], onclick: function () { close(b[0]); } })); });
      box.appendChild(row);
      back.appendChild(box);
      back.addEventListener('pointerdown', function (e) { if (e.target === back && opts.dismiss !== false) close('cancel'); });
      document.body.appendChild(back);
      document.addEventListener('keydown', key, true);
      var first = box.querySelector('input, select, textarea, button.primary');
      if (first) setTimeout(function () { first.focus(); }, 0);
      if (opts.onOpen) opts.onOpen(box, close);
    });
  };
  /** Busy overlay with a message and optional progress 0..1; U.busy(null) hides it. */
  U.busy = function (text, progress, cancel) {
    var b = U.$('busy');
    if (!b) return;
    b.hidden = !text;
    if (!text) return;
    U.$('busy-text').textContent = text;
    var bar = U.$('busy-bar');
    bar.hidden = progress === undefined || progress === null;
    if (!bar.hidden) bar.firstChild.style.width = Math.round(U.clamp(progress, 0, 1) * 100) + '%';
    var c = U.$('busy-cancel');
    c.hidden = !cancel;
    c.onclick = cancel || null;
  };
  U.status = function (text) { var s = U.$('status'); if (s) s.textContent = text || ''; };
  /** Bytes from a URL. */
  U.fetchBytes = function (url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error('Could not read the file (' + r.status + ')'); return r.arrayBuffer(); }); };
  U.loadImage = function (url) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.decoding = 'async';
      im.crossOrigin = 'anonymous';
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error('This picture cannot be shown')); };
      im.src = url;
    });
  };
  /** Keep a media element in the page (hidden): WebKit plays only attached video/audio. */
  U.attach = function (el) {
    var box = document.getElementById('media-pool');
    if (!box) {
      box = document.createElement('div');
      box.id = 'media-pool';
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
      document.body.appendChild(box);
    }
    if (el.parentNode !== box && !el.isConnected) box.appendChild(el);
    return el;
  };
  U.detach = function (el) { if (el && el.parentNode && el.parentNode.id === 'media-pool') el.parentNode.removeChild(el); };
  U.canvasBlob = function (c, type, q) { return new Promise(function (r) { c.toBlob(r, type || 'image/png', q); }); };
  /** Save bytes with the system dialog: Promise<doc|null> */
  U.saveAs = function (data, name, typeName, ext) {
    return BloodFlow.files.saveAs(data, { name: name, types: [{ name: typeName, extensions: [ext] }] });
  };
  /**
   * Save a BloodFlow document (.bmproj, .bgmm). Phones: file managers and galleries only show
   * pictures of files that end in .png, so it is saved as "name.bmproj.png" there (setting).
   */
  U.saveDoc = function (data, title, typeName, ext) {
    return Promise.resolve(BloodFlow.app ? BloodFlow.app() : null).then(function (app) {
      var phone = app && (app.platform === 'android' || app.platform === 'ios');
      if (!phone) return false;
      return Promise.resolve(BloodFlow.settings && BloodFlow.settings.get ? BloodFlow.settings.get('pngNames') : true).then(function (v) { return v !== false; }, function () { return true; });
    }).catch(function () { return false; }).then(function (png) {
      return png ? U.saveAs(data, title + '.' + ext + '.png', typeName + ' (shown as a picture)', 'png') : U.saveAs(data, title + '.' + ext, typeName, ext);
    });
  };
  /** Files BloodFlow 1.2.1 damaged on Android: write the repaired bytes back when possible. */
  U.repaired = function (o, doc, name) {
    if (!o || !o.repaired) return;
    if (doc && doc.writable && o.bytes) BloodFlow.files.saveTo(doc, o.bytes).then(function () { U.toast('Repaired ' + name); }, function () { /* kept as it was */ });
    else U.toast('This file was damaged by an older BloodFlow on Android. Save it again to keep it repaired.');
  };
  root.BMU = U;
})(typeof self !== 'undefined' ? self : this);
