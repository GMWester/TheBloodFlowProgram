/*!
 * BloodMedia stage: shows a VTuber model (.bgmm: a 2D BloodGraphics drawing with shape keys
 * and bones, or a 3D model, VRM included) and moves it from inputs (BMTracking) through the
 * model's rig.
 *
 * rig = { bindings: [{ id, input, target, inMin, inMax, outMin, outMax, smooth }],
 *         triggers: [{ id, label, key, target, value, mode: 'toggle'|'hold'|'pulse', clip }],
 *         clips: [{ id, name, dur, loop, tracks: { target: [[t, v, ease]] } }],
 *         idle: { breathe, blink }, camera: { yaw, pitch, dist, height } }
 * Targets — 2D: 'ch:<shape key>', 'bone:<id>' (degrees), 'move:x', 'move:y' (share of the
 * picture), 'turn' (degrees), 'size' (factor). 3D: 'morph:<name>', 'expr:<VRM expression>',
 * 'head:yaw|pitch|roll', 'neck:…', 'body:yaw|pitch|roll' (degrees), 'eyes:x|y', 'move:x|y'.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU;
  function Stage(canvas, opts) {
    this.canvas = canvas;
    this.opts = opts || {};
    this.model = null;
    this.values = {};
    this.active = {};   // trigger id -> true
    this.playing = [];  // { clip, t0 }
    this.background = { mode: 'color', color: '#00b140ff' };
    this.three = null;
  }
  Stage.prototype.dispose = function () {
    if (this.three) { this.three.controls && this.three.controls.dispose(); this.three.renderer.dispose(); this.three = null; }
  };

  // ------------------------------------------------------------------ loading
  /** Show a model: Promise */
  Stage.prototype.load = function (model) {
    var self = this;
    this.dispose();
    this.model = model;
    this.values = {};
    this.active = {};
    this.playing = [];
    model.rig = Object.assign(root.BGMM.emptyRig(), model.rig || {});
    model.rig.bindings = model.rig.bindings || [];
    model.rig.triggers = model.rig.triggers || [];
    model.rig.clips = model.rig.clips || [];
    model.rig.idle = Object.assign({ breathe: true, blink: true }, model.rig.idle || {});
    if (model.kind === '3d') return this.load3d(model).then(function () { return self; });
    this.ctx2d = this.canvas.getContext('2d');
    this.bones2d = [];
    var doc = model.doc2d;
    (function walk(list) { (list || []).forEach(function (l) { if (l.children) walk(l.children); if (l.type === 'skeleton') (l.bones || []).forEach(function (b) { self.bones2d.push(b); }); }); })(doc.layers);
    return Promise.resolve(this);
  };
  Stage.prototype.load3d = function (model) {
    var self = this, THREE = root.THREE;
    var glb = model.glb, buf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
    return new THREE.GLTFLoader().setMeshoptDecoder(THREE.MeshoptDecoder).parseAsync(buf, '').then(function (gltf) {
      // a WebGL canvas of its own (a 2D context cannot be used on the same canvas)
      var gl = document.createElement('canvas');
      gl.className = 'stage-gl';
      self.canvas.style.display = 'none';
      self.canvas.parentNode.insertBefore(gl, self.canvas);
      var renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setPixelRatio(root.devicePixelRatio || 1);
      var scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 1.7));
      var sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1.5, 3, 4); scene.add(sun);
      var object = gltf.scene;
      var json = gltf.parser.json || {}, ext = json.extensions || {};
      if (ext.VRM) object.rotation.y = Math.PI; // VRM 0.x faces away from the camera
      scene.add(object);
      object.updateMatrixWorld(true);
      var camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000);
      var t = { renderer: renderer, scene: scene, camera: camera, object: object, gltf: gltf, gl: gl, morphs: [], expressions: {}, bones: {}, rest: {} };
      object.traverse(function (o) { if (o.morphTargetDictionary) Object.keys(o.morphTargetDictionary).forEach(function (n) { t.morphs.push({ mesh: o, name: n, index: o.morphTargetDictionary[n] }); }); });
      findBones(t, gltf);
      readExpressions(t, gltf);
      Object.keys(t.bones).forEach(function (k) { t.rest[k] = t.bones[k].quaternion.clone(); });
      var box = new THREE.Box3().setFromObject(object);
      t.box = box;
      t.size = box.getSize(new THREE.Vector3());
      t.center = box.getCenter(new THREE.Vector3());
      if (self.opts.orbit && THREE.OrbitControls) {
        t.controls = new THREE.OrbitControls(camera, gl);
        t.controls.enableDamping = true;
        t.controls.addEventListener('end', function () { self.saveCamera(); });
      }
      self.three = t;
      self.frameCamera();
    });
  };
  function findBones(t, gltf) {
    var json = gltf.parser.json || {}, ext = json.extensions || {}, parser = gltf.parser;
    var byNode = function (i) { var found = null; t.object.traverse(function (o) { var a = parser.associations && parser.associations.get(o); if (a && a.nodes === i) found = o; }); return found; };
    var human = (ext.VRMC_vrm && ext.VRMC_vrm.humanoid && ext.VRMC_vrm.humanoid.humanBones) || null;
    var want = ['head', 'neck', 'chest', 'upperChest', 'spine', 'hips', 'leftEye', 'rightEye'];
    if (human) want.forEach(function (n) { if (human[n] && human[n].node !== undefined) t.bones[n] = byNode(human[n].node); });
    else if (ext.VRM && ext.VRM.humanoid) (ext.VRM.humanoid.humanBones || []).forEach(function (b) { if (want.indexOf(b.bone) >= 0) t.bones[b.bone] = byNode(b.node); });
    // other rigs: by name (Mixamo, Blender, VRoid, Unity...)
    var pats = { head: /(^|[^a-z])head$|head(?!.*(top|end|nub))/i, neck: /neck/i, chest: /upper.?chest|chest/i, spine: /spine/i, hips: /hips|pelvis/i, leftEye: /(left.?eye|eye.?l(eft)?\b|eye_l)/i, rightEye: /(right.?eye|eye.?r(ight)?\b|eye_r)/i };
    var all = [];
    t.object.traverse(function (o) { if (o.isBone || o.type === 'Bone') all.push(o); });
    Object.keys(pats).forEach(function (k) {
      if (t.bones[k]) return;
      var hit = all.filter(function (b) { return pats[k].test(b.name) && !/end|top|nub|tip/i.test(b.name.replace(/head/i, '')); })[0];
      if (hit) t.bones[k] = hit;
    });
    Object.keys(t.bones).forEach(function (k) { if (!t.bones[k]) delete t.bones[k]; });
  }
  function readExpressions(t, gltf) {
    var json = gltf.parser.json || {}, ext = json.extensions || {}, parser = gltf.parser;
    var meshesOfNode = function (i) { var out = []; t.object.traverse(function (o) { var a = parser.associations && parser.associations.get(o); if (a && a.nodes === i) o.traverse(function (m) { if (m.morphTargetInfluences) out.push(m); }); }); return out; };
    var meshesOfMesh = function (i) { var out = []; t.object.traverse(function (o) { var a = parser.associations && parser.associations.get(o); if (a && a.meshes === i && o.morphTargetInfluences) out.push(o); }); return out; };
    if (ext.VRMC_vrm && ext.VRMC_vrm.expressions) {
      var ex = ext.VRMC_vrm.expressions;
      [ex.preset || {}, ex.custom || {}].forEach(function (group) {
        Object.keys(group).forEach(function (name) {
          var binds = [];
          (group[name].morphTargetBinds || []).forEach(function (b) { meshesOfNode(b.node).forEach(function (m) { binds.push({ mesh: m, index: b.index, weight: b.weight === undefined ? 1 : b.weight }); }); });
          if (binds.length) t.expressions[name] = binds;
        });
      });
    } else if (ext.VRM && ext.VRM.blendShapeMaster) {
      (ext.VRM.blendShapeMaster.blendShapeGroups || []).forEach(function (g) {
        var name = (g.presetName && g.presetName !== 'unknown' ? g.presetName : g.name || '').toLowerCase();
        var binds = [];
        (g.binds || []).forEach(function (b) { meshesOfMesh(b.mesh).forEach(function (m) { binds.push({ mesh: m, index: b.index, weight: (b.weight || 100) / 100 }); }); });
        if (name && binds.length) t.expressions[name] = binds;
      });
    }
  }
  /** Point the camera at the face (or the whole model) using rig.camera. */
  Stage.prototype.frameCamera = function () {
    var t = this.three, THREE = root.THREE;
    if (!t) return;
    var cam = (this.model.rig.camera = Object.assign({ yaw: 0, pitch: 4, dist: 1, focus: t.bones.head ? 'face' : 'whole' }, this.model.rig.camera || {}));
    var target = new THREE.Vector3(), radius;
    if (cam.focus === 'face' && t.bones.head) {
      t.bones.head.getWorldPosition(target);
      target.y += t.size.y * 0.02;
      radius = Math.max(t.size.y * 0.24, 0.18);
    } else { target.copy(t.center); radius = t.size.length() / 2 || 1; }
    if (cam.target) target.fromArray(cam.target);
    var d = radius / Math.sin(t.camera.fov * Math.PI / 360) * (cam.dist || 1);
    var yaw = (cam.yaw || 0) * Math.PI / 180, pitch = (cam.pitch || 0) * Math.PI / 180;
    t.camera.position.set(target.x + d * Math.sin(yaw) * Math.cos(pitch), target.y + d * Math.sin(pitch), target.z + d * Math.cos(yaw) * Math.cos(pitch));
    t.camera.near = d / 100; t.camera.far = d * 100;
    t.camera.lookAt(target);
    t.camera.updateProjectionMatrix();
    if (t.controls) { t.controls.target.copy(target); t.controls.update(); }
  };
  /** Keep the camera the user set up with the mouse. */
  Stage.prototype.saveCamera = function () {
    var t = this.three;
    if (!t || !t.controls) return;
    var v = t.camera.position.clone().sub(t.controls.target), d = v.length();
    var cam = this.model.rig.camera;
    var ref = (cam.focus === 'face' && t.bones.head ? Math.max(t.size.y * 0.24, 0.18) : t.size.length() / 2 || 1) / Math.sin(t.camera.fov * Math.PI / 360);
    cam.dist = d / ref;
    cam.yaw = Math.atan2(v.x, v.z) * 180 / Math.PI;
    cam.pitch = Math.asin(U.clamp(v.y / d, -1, 1)) * 180 / Math.PI;
    cam.target = t.controls.target.toArray();
    if (this.opts.onCamera) this.opts.onCamera(cam);
  };

  // ------------------------------------------------------------------ targets
  /** What the rig can move: [{ id, label, min, max, rest }] */
  Stage.prototype.targets = function () {
    var m = this.model, out = [];
    if (!m) return out;
    if (m.kind === '3d') {
      var t = this.three;
      if (!t) return out;
      Object.keys(t.expressions).forEach(function (n) { out.push({ id: 'expr:' + n, label: 'Expression ' + n, min: 0, max: 1, rest: 0 }); });
      var seen = {};
      t.morphs.forEach(function (mm) { if (!seen[mm.name]) { seen[mm.name] = 1; out.push({ id: 'morph:' + mm.name, label: 'Shape key ' + mm.name, min: 0, max: 1, rest: 0 }); } });
      [['head', 'Head'], ['neck', 'Neck'], ['body', 'Body']].forEach(function (b) {
        if (b[0] !== 'body' && !t.bones[b[0]]) return;
        [['yaw', 'turn'], ['pitch', 'nod'], ['roll', 'tilt']].forEach(function (a) { out.push({ id: b[0] + ':' + a[0], label: b[1] + ' ' + a[1], min: -45, max: 45, rest: 0 }); });
      });
      if (t.bones.leftEye || t.bones.rightEye) { out.push({ id: 'eyes:x', label: 'Eyes left–right', min: -1, max: 1, rest: 0 }); out.push({ id: 'eyes:y', label: 'Eyes up–down', min: -1, max: 1, rest: 0 }); }
    } else {
      var doc = m.doc2d;
      (doc.channels || []).forEach(function (c) { out.push({ id: 'ch:' + c.name, label: 'Shape key ' + c.name, min: c.min === undefined ? 0 : c.min, max: c.max === undefined ? 1 : c.max, rest: c.value || 0 }); });
      (this.bones2d || []).forEach(function (b) { out.push({ id: 'bone:' + b.id, label: 'Bone ' + (b.name || b.id), min: -60, max: 60, rest: 0 }); });
      out.push({ id: 'turn', label: 'Whole model turn', min: -30, max: 30, rest: 0 }, { id: 'size', label: 'Whole model size', min: 0.5, max: 1.5, rest: 1 });
    }
    out.push({ id: 'move:x', label: 'Whole model left–right', min: -0.3, max: 0.3, rest: 0 }, { id: 'move:y', label: 'Whole model up–down', min: -0.3, max: 0.3, rest: 0 });
    return out;
  };
  Stage.prototype.restOf = function (id) { var t = this.targets().filter(function (x) { return x.id === id; })[0]; return t ? t.rest : 0; };

  // ------------------------------------------------------------------ triggers and clips
  Stage.prototype.trigger = function (tr, down) {
    var rig = this.model && this.model.rig;
    if (!rig) return;
    if (tr.clip) {
      if (down) { var c = rig.clips.filter(function (x) { return x.id === tr.clip; })[0]; if (c) { this.playing = this.playing.filter(function (p) { return p.clip !== c; }); this.playing.push({ clip: c, t0: performance.now(), hold: tr.mode === 'hold' }); } }
      else if (tr.mode === 'hold') this.playing = this.playing.filter(function (p) { return p.clip.id !== tr.clip; });
      return;
    }
    if (tr.mode === 'hold') { if (down) this.active[tr.id] = true; else delete this.active[tr.id]; }
    else if (tr.mode === 'pulse') { if (down) { var self = this; this.active[tr.id] = true; setTimeout(function () { delete self.active[tr.id]; }, 600); } }
    else if (down) { if (this.active[tr.id]) delete this.active[tr.id]; else this.active[tr.id] = true; }
  };
  Stage.prototype.isActive = function (tr) { return !!this.active[tr.id] || this.playing.some(function (p) { return p.clip.id === tr.clip; }); };

  // ------------------------------------------------------------------ evaluation
  /** Target values from inputs (before smoothing): { target: value } */
  Stage.prototype.evaluate = function (inputs, now) {
    var rig = this.model.rig, out = {}, src = Object.assign({}, inputs), tracked = root.BMTracking && root.BMTracking.faceFound;
    if (!tracked && rig.idle.blink) { src.blink = src.eyeBlinkLeft = src.eyeBlinkRight = Math.max(src.blink || 0, src.blinkAuto || 0); }
    rig.bindings.forEach(function (b) {
      if (b.off) return;
      var v = src[b.input];
      if (v === undefined || v === null || !isFinite(v)) return;
      var f = b.inMax === b.inMin ? 0 : U.clamp((v - b.inMin) / (b.inMax - b.inMin), 0, 1);
      var y = b.outMin + (b.outMax - b.outMin) * f;
      out[b.target] = out[b.target] === undefined ? y : out[b.target] + y;
    });
    if (rig.idle.breathe) {
      var br = (src.breath === undefined ? 0.5 : src.breath) - 0.5;
      if (this.model.kind === '3d') out['body:pitch'] = (out['body:pitch'] || 0) + br * 2;
      else out['move:y'] = (out['move:y'] || 0) + br * 0.006;
    }
    var self = this;
    rig.triggers.forEach(function (tr) { if (self.active[tr.id] && tr.target && !tr.clip) out[tr.target] = +tr.value; });
    this.playing = this.playing.filter(function (p) {
      var t = (now - p.t0) / 1000, c = p.clip;
      if (t > c.dur && !c.loop && !p.hold) return false;
      var lt = c.dur > 0 ? (c.loop || p.hold ? t % c.dur : Math.min(t, c.dur)) : 0;
      Object.keys(c.tracks || {}).forEach(function (k) { var keys = c.tracks[k]; if (keys && keys.length) out[k] = U.keyValue(keys, lt, 0); });
      return true;
    });
    return out;
  };
  /** One frame: evaluate, smooth, apply, draw. */
  Stage.prototype.frame = function (inputs, dt, now) {
    if (!this.model) return;
    var target = this.evaluate(inputs, now), v = this.values, rig = this.model.rig, self = this;
    var smooth = {};
    rig.bindings.forEach(function (b) { smooth[b.target] = Math.max(smooth[b.target] || 0, b.smooth === undefined ? 0.08 : b.smooth); });
    var keys = {};
    Object.keys(target).forEach(function (k) { keys[k] = 1; });
    Object.keys(v).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      var goal = target[k] === undefined ? self.restOf(k) : target[k];
      var tau = smooth[k] === undefined ? 0.06 : smooth[k];
      var cur = v[k] === undefined ? goal : v[k];
      v[k] = tau <= 0 ? goal : cur + (goal - cur) * (1 - Math.exp(-dt / tau));
    });
    if (this.model.kind === '3d') this.draw3d(); else this.draw2d();
  };
  function bg(ctx, w, h, b) {
    if (b.mode === 'transparent') { ctx.clearRect(0, 0, w, h); return; }
    ctx.fillStyle = U.css(b.mode === 'color' ? b.color : '#000000ff');
    ctx.fillRect(0, 0, w, h);
    if (b.mode === 'image' && b.image) {
      var s = Math.max(w / b.image.naturalWidth, h / b.image.naturalHeight);
      ctx.drawImage(b.image, (w - b.image.naturalWidth * s) / 2, (h - b.image.naturalHeight * s) / 2, b.image.naturalWidth * s, b.image.naturalHeight * s);
    }
  }
  Stage.prototype.resize = function () {
    var c = this.three ? this.three.gl : this.canvas, box = c.parentNode.getBoundingClientRect(), d = root.devicePixelRatio || 1;
    var w = Math.max(2, Math.round(box.width)), h = Math.max(2, Math.round(box.height));
    if (this.opts.size) { w = this.opts.size[0]; h = this.opts.size[1]; d = 1; }
    if (this.three) {
      if (this.three.w !== w || this.three.h !== h || this.three.d !== d) {
        this.three.renderer.setPixelRatio(d);
        this.three.renderer.setSize(w, h, !this.opts.size);
        this.three.camera.aspect = w / h; this.three.camera.updateProjectionMatrix();
        this.three.w = w; this.three.h = h; this.three.d = d;
      }
      return;
    }
    var cw = Math.round(w * d), ch = Math.round(h * d);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    if (!this.opts.size) { this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px'; }
  };
  /** The canvas showing the model (for recording). */
  Stage.prototype.output = function () { return this.three ? this.three.gl : this.canvas; };
  Stage.prototype.draw2d = function () {
    this.resize();
    var ctx = this.ctx2d, c = this.canvas, doc = this.model.doc2d, v = this.values, W = c.width, H = c.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    bg(ctx, W, H, this.background);
    var s = Math.min(W / doc.canvas.width, H / doc.canvas.height) * 0.94;
    var channels = {}, poses = {};
    Object.keys(v).forEach(function (k) {
      if (k.indexOf('ch:') === 0) channels[k.slice(3)] = v[k];
      else if (k.indexOf('bone:') === 0) poses[k.slice(5)] = { rot: v[k] * Math.PI / 180 };
    });
    (this.bones2d || []).forEach(function (b) {
      if (!poses[b.id]) return;
      var p = b.pose || {};
      poses[b.id] = { tx: p.tx || 0, ty: p.ty || 0, sx: p.sx === undefined ? 1 : p.sx, sy: p.sy === undefined ? 1 : p.sy, rot: (p.rot || 0) + poses[b.id].rot };
    });
    var size = v.size === undefined ? 1 : v.size;
    ctx.translate(W / 2 + (v['move:x'] || 0) * W, H / 2 - (v['move:y'] || 0) * H);
    ctx.rotate((v.turn || 0) * Math.PI / 180);
    ctx.scale(s * size, s * size);
    ctx.translate(-doc.canvas.width / 2, -doc.canvas.height / 2);
    root.BGSI.render(ctx, doc, { scale: s * size, channels: channels, poses: poses, background: false, exact: false });
  };
  Stage.prototype.draw3d = function () {
    var t = this.three, THREE = root.THREE, v = this.values;
    if (!t) return;
    this.resize();
    t.morphs.forEach(function (mm) { mm.mesh.morphTargetInfluences[mm.index] = 0; });
    Object.keys(v).forEach(function (k) {
      if (k.indexOf('morph:') === 0) { var name = k.slice(6); t.morphs.forEach(function (mm) { if (mm.name === name) mm.mesh.morphTargetInfluences[mm.index] = U.clamp(Math.max(mm.mesh.morphTargetInfluences[mm.index], v[k]), 0, 1); }); }
    });
    Object.keys(v).forEach(function (k) {
      if (k.indexOf('expr:') !== 0) return;
      (t.expressions[k.slice(5)] || []).forEach(function (b) { b.mesh.morphTargetInfluences[b.index] = U.clamp(Math.max(b.mesh.morphTargetInfluences[b.index] || 0, v[k] * b.weight), 0, 1); });
    });
    var rad = Math.PI / 180, e = new THREE.Euler(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), inv = new THREE.Quaternion();
    // Turn a bone about the viewer's axes (yaw: up axis, pitch > 0 looks up, roll: towards the
    // viewer), whatever way the rig's bones point: local = parent⁻¹ · turn · parent · rest.
    var turn = function (bone, key, yaw, pitch, roll) {
      if (!bone || !t.rest[key]) return;
      bone.quaternion.copy(t.rest[key]);
      if (!yaw && !pitch && !roll) return;
      e.set(-pitch * rad, yaw * rad, roll * rad, 'YXZ');
      q.setFromEuler(e);
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(pq);
      inv.copy(pq).invert();
      bone.quaternion.copy(inv.multiply(q).multiply(pq).multiply(t.rest[key]));
    };
    var g = function (k) { return v[k] || 0; };
    // the head share goes partly to the neck when there is one
    var neck = t.bones.neck ? 0.35 : 0;
    var body = t.bones.upperChest || t.bones.chest || t.bones.spine;
    turn(body, t.bones.upperChest ? 'upperChest' : t.bones.chest ? 'chest' : 'spine', g('body:yaw'), g('body:pitch'), g('body:roll'));
    turn(t.bones.neck, 'neck', g('neck:yaw') + g('head:yaw') * neck, g('neck:pitch') + g('head:pitch') * neck, g('neck:roll') + g('head:roll') * neck);
    turn(t.bones.head, 'head', g('head:yaw') * (1 - neck), g('head:pitch') * (1 - neck), g('head:roll') * (1 - neck));
    if (!t.bones.head) { t.object.rotation.set(-g('head:pitch') * rad, (t.gltf.parser.json.extensions && t.gltf.parser.json.extensions.VRM ? Math.PI : 0) + g('head:yaw') * rad, g('head:roll') * rad, 'YXZ'); }
    turn(t.bones.leftEye, 'leftEye', -g('eyes:x') * 12, g('eyes:y') * 10, 0);
    turn(t.bones.rightEye, 'rightEye', -g('eyes:x') * 12, g('eyes:y') * 10, 0);
    t.object.position.set(g('move:x') * t.size.y, g('move:y') * t.size.y, 0);
    if (t.controls) t.controls.update();
    var b = this.background;
    if (b.mode === 'color') { t.renderer.setClearColor(new THREE.Color(U.hex6(b.color)), U.alpha(b.color)); t.scene.background = null; }
    else if (b.mode === 'transparent') { t.renderer.setClearColor(0x000000, 0); t.scene.background = null; }
    else if (b.mode === 'image' && b.image) {
      if (!t.bgTex || t.bgTex.image !== b.image) { t.bgTex = new THREE.Texture(b.image); t.bgTex.colorSpace = THREE.SRGBColorSpace; t.bgTex.needsUpdate = true; }
      t.scene.background = t.bgTex;
    }
    t.renderer.render(t.scene, t.camera);
  };

  // ------------------------------------------------------------------ automatic rig
  var ARKIT_LOWER = {};
  /** Bindings that connect the usual face inputs to what this model has. */
  Stage.prototype.autoBind = function () {
    var m = this.model, rig = m.rig, list = [], targets = this.targets(), has = {};
    if (!ARKIT_LOWER.blink) root.BMTracking.ARKIT.forEach(function (n) { ARKIT_LOWER[n.toLowerCase()] = n; });
    targets.forEach(function (t) { has[t.id] = t; });
    var add = function (input, target, outMin, outMax, smooth) {
      var r = root.BMTracking.range(input), tg = has[target];
      if (!tg) return;
      list.push({ id: U.uid('b'), input: input, target: target, inMin: r[0], inMax: r[1], outMin: outMin === undefined ? tg.min : outMin, outMax: outMax === undefined ? tg.max : outMax, smooth: smooth === undefined ? 0.08 : smooth });
    };
    var byName = function (tgt, name) {
      var n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
      var short = n.replace(/^(blendshape\d*|bs|face|morph)/, '');
      if (ARKIT_LOWER[short] || ARKIT_LOWER[n]) { add(ARKIT_LOWER[short] || ARKIT_LOWER[n], tgt, 0, 1, 0.05); if (/jawopen/.test(short)) add('voice', tgt, 0, 0.8, 0.05); return; }
      if (/blink|eyeclose|closeeye|eyeshut/.test(n)) return add(/left|l$/.test(n) ? 'eyeBlinkLeft' : /right|r$/.test(n) ? 'eyeBlinkRight' : 'blink', tgt, undefined, undefined, 0.04);
      if (/mouthopen|openmouth|talk|speak|jaw|^aa?$|^a$|mouth$/.test(n)) { add('mouthOpen', tgt, undefined, undefined, 0.05); add('voice', tgt, undefined, undefined, 0.05); return; }
      if (/smile|happy|joy|grin|fun/.test(n)) return add('smile', tgt, undefined, undefined, 0.1);
      if (/surprise|browup|eyebrowup|browsup|shock/.test(n)) return add('browsUp', tgt, undefined, undefined, 0.1);
      if (/angry|frown|browdown|mad/.test(n)) return add('browsDown', tgt, undefined, undefined, 0.1);
      if (/^ou?$|^u$|pucker/.test(n)) return add('mouthPucker', tgt, undefined, undefined, 0.06);
      if (/^oh?$|funnel/.test(n)) return add('mouthFunnel', tgt, undefined, undefined, 0.06);
      if (/^ee?$|^ih?$|^i$/.test(n)) return add('mouthStretchLeft', tgt, undefined, undefined, 0.06);
      if (/sad|sorrow/.test(n)) return add('mouthFrownLeft', tgt, undefined, undefined, 0.1);
      if (/lookleft|lookright|eyesx|lookx/.test(n)) return add('lookX', tgt);
      if (/lookup|lookdown|eyesy|looky/.test(n)) return add('lookY', tgt);
      if (/yaw|headturn|turnhead/.test(n)) return add('headYaw', tgt);
      if (/nod|pitch/.test(n)) return add('headPitch', tgt);
      if (/tilt|roll/.test(n)) return add('headRoll', tgt);
    };
    if (m.kind === '3d') {
      var exprs = {}, t = this.three;
      Object.keys(t.expressions).forEach(function (n) { exprs[n.toLowerCase()] = n; });
      var vrm = { aa: 'mouthOpen', a: 'mouthOpen', ih: 'mouthStretchLeft', i: 'mouthStretchLeft', ou: 'mouthPucker', u: 'mouthPucker', ee: 'mouthStretchRight', e: 'mouthStretchRight', oh: 'mouthFunnel', o: 'mouthFunnel', blink: 'blink', blinkleft: 'eyeBlinkLeft', blink_l: 'eyeBlinkLeft', blinkright: 'eyeBlinkRight', blink_r: 'eyeBlinkRight', happy: 'smile', joy: 'smile', fun: 'smile', angry: 'browsDown', sad: 'mouthFrownLeft', sorrow: 'mouthFrownLeft', surprised: 'browsUp' };
      Object.keys(vrm).forEach(function (k) { if (exprs[k]) { add(vrm[k], 'expr:' + exprs[k], 0, 1, k.indexOf('blink') === 0 ? 0.04 : 0.07); if (k === 'aa' || k === 'a') add('voice', 'expr:' + exprs[k], 0, 1, 0.05); } });
      if (!Object.keys(exprs).length) targets.forEach(function (tg) { if (tg.id.indexOf('morph:') === 0) byName(tg.id, tg.id.slice(6)); });
      add('headYaw', 'head:yaw', -40, 40, 0.08); add('headPitch', 'head:pitch', -30, 30, 0.08); add('headRoll', 'head:roll', -30, 30, 0.08);
      add('headYaw', 'body:yaw', -10, 10, 0.25); add('headRoll', 'body:roll', -6, 6, 0.25);
      add('lookX', 'eyes:x', -1, 1, 0.05); add('lookY', 'eyes:y', -1, 1, 0.05);
    } else {
      targets.forEach(function (tg) { if (tg.id.indexOf('ch:') === 0) byName(tg.id, tg.id.slice(3)); });
      (this.bones2d || []).forEach(function (b) {
        var n = (b.name || '').toLowerCase();
        if (/head/.test(n)) add('headRoll', 'bone:' + b.id, 20, -20, 0.1);
        else if (/neck/.test(n)) add('headRoll', 'bone:' + b.id, 8, -8, 0.15);
        else if (/body|torso|spine|chest/.test(n)) add('headRoll', 'bone:' + b.id, 4, -4, 0.25);
      });
      if (!(this.bones2d || []).some(function (b) { return /head/i.test(b.name || ''); })) add('headRoll', 'turn', 8, -8, 0.12);
      add('faceX', 'move:x', -0.06, 0.06, 0.15); add('faceY', 'move:y', -0.04, 0.04, 0.15);
    }
    rig.bindings = list;
    return list;
  };
  root.BMStage = Stage;
})(typeof self !== 'undefined' ? self : this);
