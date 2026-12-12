/* BloodConvert: connects the converter from https://github.com/p2r3/convert to BloodFlow.
   - converted files are saved with BloodFlow's save dialog (downloads do not work in every
     web view, and on phones they would not land where you can find them)
   - files opened with BloodFlow (Open with, Open in…, shared files) go straight into it
   - the colours follow the BloodFlow theme, and the top bar stays clear of the phone menu button
   GPL-2.0-or-later. */
(function () {
  'use strict';
  var BF = window.BloodFlow;
  if (!BF) return;

  // ---- saving
  var nativeClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var a = this;
    if (BF.inApp && a.download && /^blob:/.test(a.href) && BF.files && BF.files.saveAs) {
      var name = a.download;
      fetch(a.href).then(function (r) { return r.blob(); }).then(function (blob) {
        return BF.files.saveAs(blob, { name: name });
      }).then(function (doc) {
        if (doc) BF.toast('Saved ' + (doc.name || name));
      }).catch(function (e) {
        BF.toast('Could not save ' + name + ': ' + (e && e.message || e), { kind: 'error' });
      });
      return;
    }
    return nativeClick.call(a);
  };

  // ---- opening
  function waitFor(get, ms) {
    return new Promise(function (resolve, reject) {
      var t0 = Date.now();
      (function poll() {
        var v = get();
        if (v) return resolve(v);
        if (Date.now() - t0 > (ms || 20000)) return reject(new Error('BloodConvert is not ready'));
        setTimeout(poll, 100);
      })();
    });
  }
  function toFile(doc) {
    return fetch(doc.url).then(function (r) { return r.blob(); }).then(function (blob) {
      var when = doc.modified ? (typeof doc.modified === 'number' ? doc.modified : Date.parse(doc.modified)) : Date.now();
      return new File([blob], doc.name || 'file', { type: doc.mime || blob.type || '', lastModified: when || Date.now() });
    });
  }
  function feed(docs) {
    if (!docs || !docs.length) return;
    Promise.all(docs.map(toFile)).then(function (files) {
      return waitFor(function () { return document.querySelector('input[type="file"]'); }).then(function (input) {
        var dt = new DataTransfer();
        files.forEach(function (f) { dt.items.add(f); });
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }).catch(function (e) { BF.toast(String(e && e.message || e), { kind: 'error' }); });
  }

  // ---- theme and layout
  function applyTheme() {
    var p = BF.theme && BF.theme.current && BF.theme.current();
    var bg = (p && (p.bg || p['--bf-bg'])) || getComputedStyle(document.documentElement).getPropertyValue('--bf-bg');
    var m = /#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(bg).trim());
    if (m) {
      var lum = (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255;
      document.documentElement.dataset.theme = lum < 0.5 ? 'dark' : 'light';
    }
  }
  function markHeaders() {
    var list = document.querySelectorAll('header:not(.bf-header), .conversion-header:not(.bf-header)');
    for (var i = 0; i < list.length; i++) list[i].classList.add('bf-header');
  }

  BF.ready().then(function () {
    applyTheme();
    if (BF.theme && BF.theme.onChange) BF.theme.onChange(applyTheme);
    if (BF.files && BF.files.onOpen) BF.files.onOpen(feed);
    if (BF.setTitle) BF.setTitle('BloodConvert');
    markHeaders();
    new MutationObserver(function () { markHeaders(); applyTheme(); }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  });
})();
