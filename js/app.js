// BleedingGallery: photos, videos, music, 3D models and drawings. Licensed GPL-2.0-only.
(function (root) {
  'use strict';
  var GA = root.Gallery;
  function start() {
    root.Viewer.init();
    Promise.resolve(BloodFlow.settings && BloodFlow.settings.all ? BloodFlow.settings.all() : {}).catch(function () { return {}; }).then(function (s) {
      GA.settings = { slideshow: +(s && s.slideshow) || 4, hidden: [] };
    }).then(root.Thumbs.init).then(GA.init).catch(function (e) { GA.toast(e.message || String(e), true); });
    if (BloodFlow.settings && BloodFlow.settings.onChange) BloodFlow.settings.onChange(function (s) { GA.settings.slideshow = +s.slideshow || 4; });
  }
  root.__gallery = { GA: GA, V: root.Viewer, TH: root.Thumbs };
  BloodFlow.ready().then(start, start);
})(typeof self !== 'undefined' ? self : this);
