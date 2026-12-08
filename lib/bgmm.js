/*!
 * bgmm — BloodGraphics Movable Model documents: the models BloodMedia animates and uses for
 * VTubing. Shared by BloodMedia, BleedingGallery and BloodGraphics. Licensed GPL-2.0-only.
 *
 * A .bgmm file is a BloodFlow document (lib/bfdoc.js): a PNG preview with the model inside.
 * model = {
 *   kind: '2d' | '3d',
 *   name,
 *   doc2d: a BloodGraphics document (2D models: layers, bones, shape keys)
 *   glb: Uint8Array (3D models: binary glTF with meshes, skeleton, morph targets)
 *   rig: {
 *     inputs:   [{ id, name, min, max, value }]   tracking values (mouthOpen, eyeBlinkLeft,
 *                                                  headYaw ...) and custom sliders/triggers
 *     bindings: [{ input, target: 'key' | 'bone' | 'morph' | 'node', name, prop,
 *                  from: [a, b], to: [c, d], smooth }]  how an input drives the model
 *     triggers: [{ id, name, key (keyboard), hold, set: { input: value }, clip }]
 *     clips:    [{ id, name, duration, loop, tracks: [{ input, times: [], values: [] }] }]
 *     idle:     { breathe, blink }                   automatic motion when nothing tracks
 *   },
 *   meta: { author, created, license, notes }
 * }
 */
(function (root) {
  'use strict';
  var BF = root.BFDoc || (typeof require === 'function' ? require('./bfdoc.js') : null);
  var M = { FORMAT: 'bgmm', VERSION: 1 };

  M.empty = function (kind, name) {
    return { kind: kind || '2d', name: name || 'Model', doc2d: null, glb: null, rig: M.emptyRig(), meta: { author: '', created: Math.floor(Date.now() / 1000), license: '', notes: '' } };
  };
  M.emptyRig = function () { return { inputs: [], bindings: [], triggers: [], clips: [], idle: { breathe: true, blink: true } }; };

  function bgsiFormat() {
    var f = BF.formats.bgsi;
    if (!f) throw new Error('The BloodGraphics document library (bgsi.js) is missing');
    return f;
  }
  function encode(model) {
    var v = { v: 1, kind: model.kind, name: model.name || 'Model', rig: model.rig || M.emptyRig(), meta: model.meta || {} };
    if (model.doc2d) { var f = bgsiFormat(); v.doc2d = f.encode(model.doc2d); v.doc2dVersion = f.current; }
    if (model.glb) v.glb = BF.stream.bytes(model.glb instanceof Uint8Array ? model.glb : new Uint8Array(model.glb), 'model/gltf-binary');
    return v;
  }
  function decode(v) {
    var model = { kind: v.kind || '2d', name: v.name || 'Model', doc2d: null, glb: null, rig: Object.assign(M.emptyRig(), v.rig || {}), meta: v.meta || {} };
    if (v.doc2d) {
      var f = bgsiFormat(), ver = v.doc2dVersion || 1, dec = f.decoders[ver] || f.decoders[f.current];
      var doc = dec(v.doc2d, {});
      while (ver < f.current && f.upgrades && f.upgrades[ver]) { doc = f.upgrades[ver](doc); ver++; }
      model.doc2d = root.BGSI && root.BGSI.normalize ? root.BGSI.normalize(doc) : doc;
    }
    if (v.glb) model.glb = v.glb;
    return model;
  }
  BF.register('bgmm', { current: 1, minReader: 1, encode: encode, decoders: { 1: decode }, upgrades: {} });

  /** Save a model: Promise<Uint8Array>. opts: { preview (PNG bytes), module } */
  M.save = function (model, opts) {
    opts = opts || {};
    var now = Math.floor(Date.now() / 1000);
    return Promise.resolve(opts.preview || null).then(function (png) {
      return BF.encode('bgmm', model, { preview: png, module: opts.module || null, created: model.meta && model.meta.created || now, modified: now });
    });
  };
  /** Open .bgmm bytes: { model, notes } */
  M.load = function (bytes) {
    var o = BF.open(bytes, ['bgmm']);
    return { model: o.doc, notes: o.notes, header: o.header, repaired: !!o.repaired, bytes: o.bytes || null };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = M;
  root.BGMM = M;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
