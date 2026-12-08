/*!
 * BleedingGallery 3D: loads models of many formats with three.js (glTF/GLB/VRM, OBJ+MTL, STL,
 * PLY, FBX, Collada, 3DS, 3MF, AMF, USDZ/USD, LightWave, VTK, XYZ, PCD, KMZ, MD2, MagicaVoxel,
 * BVH motion), Blender .blend (own reader) and BloodGraphics .bgmm; shows them with orbit
 * controls, animations and shape keys; renders thumbnails; converts between formats.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var M3 = {};
  var LOADER = {
    glb: 'GLTFLoader', gltf: 'GLTFLoader', vrm: 'GLTFLoader', obj: 'OBJLoader', stl: 'STLLoader', ply: 'PLYLoader',
    fbx: 'FBXLoader', dae: 'ColladaLoader', '3ds': 'TDSLoader', '3mf': 'ThreeMFLoader', amf: 'AMFLoader',
    usdz: 'USDZLoader', usd: 'USDLoader', usda: 'USDLoader', usdc: 'USDLoader', lwo: 'LWOLoader', vtk: 'VTKLoader',
    vtp: 'VTKLoader', xyz: 'XYZLoader', pcd: 'PCDLoader', kmz: 'KMZLoader', md2: 'MD2Loader', vox: 'VOXLoader',
    bvh: 'BVHLoader', blend: 'blend', bgmm: 'bgmm'
  };
  M3.handles = function (ext) { return !!LOADER[String(ext || '').toLowerCase()]; };
  M3.FORMATS = Object.keys(LOADER);
  function T() { return root.THREE; }
  function material(opts) { return new (T().MeshStandardMaterial)(Object.assign({ color: 0xb8b8c0, roughness: 0.55, metalness: 0.05, side: T().DoubleSide }, opts || {})); }
  function meshOf(geometry) {
    var THREE = T();
    if (!geometry.index && !geometry.attributes.normal && geometry.attributes.position && geometry.attributes.position.count && geometry.attributes.position.count % 3 !== 0) {
      return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.01, vertexColors: !!geometry.attributes.color }));
    }
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material({ vertexColors: !!geometry.attributes.color }));
  }
  function points(geometry) {
    var THREE = T();
    return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.02, vertexColors: !!geometry.attributes.color, sizeAttenuation: true }));
  }
  function fetchBytes(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error('Could not read the file (' + r.status + ')'); return r.arrayBuffer(); }); }

  /**
   * Load a model: Promise<{ object, animations: [AnimationClip], info: { format, meshes,
   * triangles, vertices, materials } }>. `url` lets models find their textures next to
   * them; `bytes` (ArrayBuffer) is used when given.
   */
  M3.load = function (ext, url, bytes) {
    ext = String(ext).toLowerCase();
    var THREE = T(), kind = LOADER[ext];
    if (!kind) return Promise.reject(new Error('Unknown model format .' + ext));
    var base = url ? url.slice(0, url.lastIndexOf('/') + 1) : '';
    var get = function () { return bytes ? Promise.resolve(bytes) : fetchBytes(url); };
    var done = function (object, animations) { return { object: object, animations: animations || object.animations || [], info: describe(object, ext) }; };
    switch (kind) {
      case 'GLTFLoader':
        return get().then(function (buf) { return new THREE.GLTFLoader().setMeshoptDecoder(THREE.MeshoptDecoder).parseAsync(buf, base); }).then(function (g) { return done(g.scene, g.animations); });
      case 'OBJLoader':
        return get().then(function (buf) {
          var text = new TextDecoder().decode(buf), loader = new THREE.OBJLoader(), lib = /^mtllib\s+(.+)$/m.exec(text);
          if (!lib || !base) return done(loader.parse(text));
          return fetch(base + encodeURI(lib[1].trim())).then(function (r) { if (!r.ok) throw new Error('no mtl'); return r.text(); }).then(function (mtl) {
            var mats = new THREE.MTLLoader().setResourcePath(base).parse(mtl, base);
            mats.preload();
            return done(loader.setMaterials(mats).parse(text));
          }).catch(function () { return done(new THREE.OBJLoader().parse(text)); });
        });
      case 'STLLoader': return get().then(function (buf) { return done(meshOf(new THREE.STLLoader().parse(buf))); });
      case 'PLYLoader': return get().then(function (buf) { var g = new THREE.PLYLoader().parse(buf); return done(g.index ? meshOf(g) : points(g)); });
      case 'VTKLoader': return get().then(function (buf) { var g = new THREE.VTKLoader().parse(buf, base); return done(g.index || g.attributes.position.count % 3 === 0 ? meshOf(g) : points(g)); });
      case 'XYZLoader': return get().then(function (buf) { return done(points(new THREE.XYZLoader().parse(new TextDecoder().decode(buf)))); });
      case 'PCDLoader': return get().then(function (buf) { return done(new THREE.PCDLoader().parse(buf)); });
      case 'AMFLoader': return get().then(function (buf) { return done(new THREE.AMFLoader().parse(buf)); });
      case 'VOXLoader': return get().then(function (buf) { var r = new THREE.VOXLoader().parse(buf); return done(r.scene || new THREE.Group()); });
      case 'MD2Loader': return get().then(function (buf) {
        var g = new THREE.MD2Loader().parse(buf), m = new THREE.Mesh(g, material());
        return done(m, g.animations || []);
      });
      case 'BVHLoader': return get().then(function (buf) {
        var r = new THREE.BVHLoader().parse(new TextDecoder().decode(buf)), group = new THREE.Group();
        group.add(r.skeleton.bones[0]);
        var helper = new THREE.SkeletonHelper(r.skeleton.bones[0]);
        helper.material.linewidth = 2;
        group.add(helper);
        group.userData.bvh = true;
        return done(group, [r.clip]);
      });
      case 'blend': return get().then(function (buf) { return root.BlendReader.read(new Uint8Array(buf)); }).then(function (res) {
        var g = root.BlendReader.toThree(THREE, res);
        g.updateMatrixWorld(true);
        var r = done(g, []);
        r.info.blender = res.version;
        return r;
      });
      case 'bgmm': return get().then(function (buf) {
        var o = root.BGMM.load(new Uint8Array(buf)), model = o.model;
        if (model.kind !== '3d' || !model.glb) throw Object.assign(new Error('2d'), { model2d: model });
        return new THREE.GLTFLoader().parseAsync(model.glb.buffer.slice(model.glb.byteOffset, model.glb.byteOffset + model.glb.byteLength), '').then(function (g) { var r = done(g.scene, g.animations); r.bgmm = model; return r; });
      });
      default: {
        // loaders that fetch the file themselves so they find textures beside it
        var L = new THREE[kind]();
        var p = url ? L.loadAsync(url) : get().then(function (buf) { return L.parse(buf, base); });
        return p.then(function (r) {
          if (r && r.scene) return done(r.scene, r.animations || r.scene.animations);
          if (r && r.meshes) { var g = new THREE.Group(); r.meshes.forEach(function (m) { g.add(m); }); return done(g); }
          return done(r);
        });
      }
    }
  };
  /** Counts for the info panel. */
  function describe(object, ext) {
    var info = { format: ext.toUpperCase(), meshes: 0, triangles: 0, vertices: 0, materials: 0, morphs: 0, bones: 0 }, mats = new Set();
    object.traverse(function (o) {
      if (o.isMesh || o.isPoints || o.isLine) {
        info.meshes++;
        var g = o.geometry, pos = g && g.attributes.position;
        if (pos) { info.vertices += pos.count; info.triangles += o.isMesh ? (g.index ? g.index.count : pos.count) / 3 : 0; }
        (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) { if (m) mats.add(m); });
        if (o.morphTargetDictionary) info.morphs += Object.keys(o.morphTargetDictionary).length;
      }
      if (o.isBone) info.bones++;
    });
    info.materials = mats.size;
    info.triangles = Math.round(info.triangles);
    return info;
  }
  M3.describe = describe;

  // ------------------------------------------------------------------ viewer
  /** A 3D view inside `el`: orbit with a finger or the mouse, zoom with the wheel or pinch. */
  function Viewer(el, opts) {
    var THREE = T();
    opts = opts || {};
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: !!opts.preserve });
    this.renderer.setPixelRatio(Math.min(2, root.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
    var pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 0.6));
    var sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(3, 5, 4);
    this.scene.add(sun);
    this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.grid = new THREE.GridHelper(10, 20, 0x666666, 0x333333);
    this.grid.visible = !!opts.grid;
    this.scene.add(this.grid);
    this.last = performance.now();
    this.mixer = null;
    this.object = null;
    var self = this;
    this.resize = function () {
      var r = el.getBoundingClientRect(), w = Math.max(1, r.width), h = Math.max(1, r.height);
      self.renderer.setSize(w, h, false);
      self.renderer.domElement.style.width = w + 'px';
      self.renderer.domElement.style.height = h + 'px';
      self.camera.aspect = w / h;
      self.camera.updateProjectionMatrix();
    };
    if (typeof ResizeObserver !== 'undefined') { this.ro = new ResizeObserver(this.resize); this.ro.observe(el); }
    this.resize();
    this.running = true;
    (function loop() {
      if (!self.running) return;
      self.raf = requestAnimationFrame(loop);
      var now = performance.now(), dt = Math.min(0.1, (now - self.last) / 1000); self.last = now;
      if (self.mixer && !self.paused) self.mixer.update(dt);
      self.controls.update();
      self.renderer.render(self.scene, self.camera);
    })();
  }
  Viewer.prototype.show = function (res) {
    var THREE = T();
    if (this.object) this.scene.remove(this.object);
    this.object = res.object;
    this.scene.add(res.object);
    this.mixer = null;
    this.clips = res.animations || [];
    if (this.clips.length) { this.mixer = new THREE.AnimationMixer(res.object); this.play(0); }
    this.fit();
  };
  Viewer.prototype.play = function (i) {
    if (!this.mixer) return;
    this.mixer.stopAllAction();
    if (i >= 0 && this.clips[i]) this.mixer.clipAction(this.clips[i]).play();
    this.paused = false;
  };
  /** Frame the model: camera distance from its size, grid under it. */
  Viewer.prototype.fit = function () {
    var THREE = T(), box = new THREE.Box3().setFromObject(this.object);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    var size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3()), radius = size.length() / 2 || 1;
    // the whole bounding sphere in view, whichever way the view is narrower
    var half = this.camera.fov * Math.PI / 360, halfW = Math.atan(Math.tan(half) * this.camera.aspect);
    var dist = radius / Math.sin(Math.min(half, halfW)) * 1.04;
    this.camera.near = Math.max(dist / 1000, 1e-4); this.camera.far = dist * 100; this.camera.updateProjectionMatrix();
    this.camera.position.copy(center).add(new THREE.Vector3(0.6, 0.45, 1).normalize().multiplyScalar(dist));
    this.controls.target.copy(center);
    this.controls.update();
    this.grid.scale.setScalar(radius / 2.5);
    this.grid.position.set(center.x, box.min.y, center.z);
  };
  Viewer.prototype.setWireframe = function (on) {
    this.object && this.object.traverse(function (o) { (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (m) { if (m && 'wireframe' in m) m.wireframe = on; }); });
  };
  /** Shape keys (morph targets): [{ mesh, name, index }] */
  Viewer.prototype.morphs = function () {
    var out = [];
    this.object && this.object.traverse(function (o) { if (o.morphTargetDictionary) Object.keys(o.morphTargetDictionary).forEach(function (n) { out.push({ mesh: o, name: n, index: o.morphTargetDictionary[n] }); }); });
    return out;
  };
  Viewer.prototype.snapshot = function () { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); };
  Viewer.prototype.dispose = function () {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.ro) this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
  };
  M3.Viewer = Viewer;

  // ------------------------------------------------------------------ thumbnails
  var shot = null;
  /** A square picture of a loaded model: Promise<Blob>. */
  M3.thumbnail = function (res, size) {
    var THREE = T();
    size = size || 256;
    if (!shot) {
      var holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + size + 'px;height:' + size + 'px';
      document.body.appendChild(holder);
      shot = new Viewer(holder, { preserve: true });
      shot.running = false;
      cancelAnimationFrame(shot.raf);
      shot.renderer.setClearColor(0x000000, 0);
    }
    shot.show(res);
    if (shot.mixer) shot.mixer.update(0.5);
    shot.renderer.render(shot.scene, shot.camera);
    return new Promise(function (resolve) {
      shot.renderer.domElement.toBlob(function (b) {
        shot.scene.remove(res.object);
        resolve(b);
      }, 'image/webp', 0.82);
    });
  };

  // ------------------------------------------------------------------ conversion
  M3.EXPORTS = [['glb', 'glTF binary (.glb)'], ['gltf', 'glTF (.gltf, one file)'], ['obj', 'Wavefront OBJ'], ['stl', 'STL (3D printing)'], ['ply', 'PLY'], ['usdz', 'USDZ (Apple AR)']];
  /** Save a model in another format: Promise<{ data, ext, name }> */
  M3.exportAs = function (object, fmt, animations) {
    var THREE = T();
    object.updateMatrixWorld(true);
    var clips = animations || object.animations || [];
    switch (fmt) {
      case 'glb': return new THREE.GLTFExporter().parseAsync(object, { binary: true, animations: clips }).then(function (b) { return { data: new Uint8Array(b), ext: 'glb', name: 'glTF binary' }; });
      case 'gltf': return new THREE.GLTFExporter().parseAsync(object, { binary: false, embedImages: true, animations: clips }).then(function (j) { return { data: JSON.stringify(j), ext: 'gltf', name: 'glTF' }; });
      case 'obj': return Promise.resolve({ data: new THREE.OBJExporter().parse(object), ext: 'obj', name: 'Wavefront OBJ' });
      case 'stl': return Promise.resolve({ data: new Uint8Array(new THREE.STLExporter().parse(object, { binary: true }).buffer), ext: 'stl', name: 'STL' });
      case 'ply': return new Promise(function (r) { new THREE.PLYExporter().parse(object, function (d) { r({ data: new Uint8Array(d), ext: 'ply', name: 'PLY' }); }, { binary: true }); });
      case 'usdz': return new THREE.USDZExporter().parseAsync(object).then(function (d) { return { data: d, ext: 'usdz', name: 'USDZ' }; });
    }
    return Promise.reject(new Error('Unknown format ' + fmt));
  };

  root.Model3D = M3;
})(typeof self !== 'undefined' ? self : this);
