/*!
 * BloodMedia VTuber workspaces.
 * Stage: the model full size, moved by the camera, a video, the microphone and the mouse;
 * trigger buttons and keys; background colour, green screen, transparent or a picture;
 * recording the stage into the project.
 * Model: make a .bgmm from a BloodGraphics drawing or any 3D file (Blender .blend, glTF/VRM,
 * FBX, OBJ, STL ...), connect inputs to shape keys/bones/expressions, triggers, expression
 * clips, idle motion, camera framing; save .bgmm or convert the 3D model to other formats.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, TR = root.BMTracking, E = root.BMEncode, h = U.h, $ = U.$;
  var VT = { model: null, doc: null, dirty: false, stage: null, editStage: null, recording: null };
  var cfg = null, raf = 0, last = 0;

  VT.init = function (o) {
    cfg = o;
    TR.onChange(function () { VT.renderTracking(); });
    document.addEventListener('keydown', function (e) { key(e, true); });
    document.addEventListener('keyup', function (e) { key(e, false); });
    $('vt-bg').onchange = function () { setBackground(this.value); };
    $('vt-bg-color').onchange = function () { setBackground('color'); };
    $('vt-record').onclick = VT.toggleRecord;
    $('vt-open').onclick = VT.openModel;
    $('vt-panel-toggle').onclick = function () { document.body.classList.toggle('stage-clean'); };
    $('rig-new-2d').onclick = function () { VT.newModel('2d'); };
    $('rig-new-3d').onclick = function () { VT.newModel('3d'); };
    $('rig-open').onclick = VT.openModel;
    $('rig-save').onclick = function () { VT.saveModel(); };
    $('rig-export').onclick = VT.export3d;
    $('rig-auto').onclick = function () { if (!VT.model) return; cfg.beforeRig(); VT.editStage.autoBind(); VT.changed(); VT.renderRig(); U.toast(VT.model.rig.bindings.length + ' connections made'); };
    $('rig-add-binding').onclick = addBinding;
    $('rig-add-trigger').onclick = addTrigger;
    $('rig-add-clip').onclick = addClip;
    VT.renderTracking();
    TR.check();
  };
  function key(e, down) {
    if (!VT.model || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!cfg.isStage()) return;
    if (e.repeat) return;
    VT.model.rig.triggers.forEach(function (tr) { if (tr.key && tr.key === e.code) { VT.stage.trigger(tr, down); if (VT.editStage) VT.editStage.trigger(tr, down); e.preventDefault(); renderTriggerButtons(); } });
  }
  VT.changed = function () { VT.dirty = true; cfg.modelChanged(); };

  // ------------------------------------------------------------------ the loop
  function loop(now) {
    raf = requestAnimationFrame(loop);
    var dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    var inputs = TR.update(now);
    if (VT.stage && VT.stage.model && cfg.isStage()) VT.stage.frame(inputs, dt, now);
    if (VT.editStage && VT.editStage.model && cfg.isModel()) VT.editStage.frame(inputs, dt, now);
    if (cfg.isModel() || cfg.isStage()) meters(inputs);
  }
  VT.start = function () { if (!raf) { last = 0; raf = requestAnimationFrame(loop); } };
  VT.stop = function () { cancelAnimationFrame(raf); raf = 0; };
  var meterEls = {};
  function meters(x) {
    Object.keys(meterEls).forEach(function (k) {
      var el = meterEls[k], r = TR.range(k), v = x[k] || 0, f = (v - r[0]) / (r[1] - r[0]);
      el.style.width = Math.round(U.clamp(f, 0, 1) * 100) + '%';
    });
    var dot = $('vt-face');
    if (dot) { dot.classList.toggle('on', !!TR.faceFound); dot.title = TR.faceFound ? 'A face is being followed' : 'No face found'; }
  }

  // ------------------------------------------------------------------ models
  /** Show a model on both stages: Promise */
  VT.setModel = function (model, doc) {
    VT.model = model;
    VT.doc = doc || null;
    VT.dirty = false;
    var make = function (canvasId, opts) {
      var c = $(canvasId), old = c.parentNode.querySelector('.stage-gl');
      if (old) old.remove();
      c.style.display = '';
      var st = new root.BMStage(c, opts);
      return st;
    };
    if (VT.stage) VT.stage.dispose();
    if (VT.editStage) VT.editStage.dispose();
    VT.stage = make('vt-canvas', {});
    VT.editStage = make('rig-canvas', { orbit: true, onCamera: function () { VT.changed(); } });
    VT.stage.background = VT.background || VT.stage.background;
    VT.editStage.background = { mode: 'color', color: '#3a3a3aff' };
    return VT.stage.load(model).then(function () { return VT.editStage.load(model); }).then(function () {
      // both stages share the one rig object
      VT.editStage.model = VT.stage.model = model;
      if (!model.rig.bindings.length) VT.editStage.autoBind();
      $('vt-name').textContent = model.name;
      $('rig-name').value = model.name;
      document.body.classList.add('has-model');
      VT.renderRig();
      renderTriggerButtons();
      VT.start();
    });
  };
  function pick(accept, title) { return BloodFlow.files.pick({ accept: accept, title: title }).then(function (list) { return list && list[0]; }); }
  /** A new model from a drawing (2d) or a 3D file (3d). */
  VT.newModel = function (kind) {
    var accept = kind === '2d' ? ['.bgsi'] : root.Model3D.FORMATS.filter(function (f) { return f !== 'bgmm'; }).map(function (f) { return '.' + f; });
    return pick(accept, kind === '2d' ? 'Choose a BloodGraphics drawing' : 'Choose a 3D model').then(function (d) { if (d) return VT.fromDoc(d); }).catch(U.fail());
  };
  /** Make (or open) a model from a document: .bgmm, .bgsi or a 3D file. Promise */
  VT.fromDoc = function (d) {
    var ext = U.ext(d.name), name = U.stem(d.name);
    U.busy('Opening ' + d.name + '…');
    return U.fetchBytes(d.url).then(function (ab) {
      var bytes = new Uint8Array(ab);
      if (ext === 'bgmm') { var o = root.BGMM.load(bytes); if (o.notes && o.notes.length) U.toast(o.notes.join(' ')); U.repaired(o, d, d.name); return { model: o.model, doc: d.writable ? d : null }; }
      if (ext === 'bgsi') { var m = root.BGMM.empty('2d', name); return (root.BGSI.loadAsync ? root.BGSI.loadAsync(bytes) : Promise.resolve(root.BGSI.load(bytes))).then(function (o2) { m.doc2d = o2.doc; return { model: m }; }); }
      var m3 = root.BGMM.empty('3d', name);
      if (ext === 'glb' || ext === 'vrm') { m3.glb = bytes; return { model: m3 }; }
      // any other 3D format becomes glTF binary inside the model
      return root.Model3D.load(ext, d.url, ab).then(function (res) { return root.Model3D.exportAs(res.object, 'glb', res.animations); }).then(function (out) { m3.glb = out.data; return { model: m3 }; });
    }).then(function (r) { return VT.setModel(r.model, r.doc).then(function () { if (!r.doc) VT.dirty = true; cfg.modelOpened(); }); }).then(function () { U.busy(null); }, function (e) { U.busy(null); throw e; });
  };
  VT.openModel = function () {
    return pick(['.bgmm', '.bgsi'].concat(root.Model3D.FORMATS.map(function (f) { return '.' + f; })), 'Open a VTuber model').then(function (d) { if (d) return VT.fromDoc(d); }).catch(U.fail());
  };
  /** Preview picture for the .bgmm file. */
  function preview() {
    var src = VT.editStage && VT.editStage.output();
    if (!src) return Promise.resolve(null);
    return root.BFDoc.makePreview(function (ctx, x, y, w, hh) {
      var s = Math.min(w / src.width, hh / src.height);
      ctx.drawImage(src, x + (w - src.width * s) / 2, y + (hh - src.height * s) / 2, src.width * s, src.height * s);
    }, { width: src.width, height: src.height, size: 256, style: 'film', badge: true }).catch(function () { return null; });
  }
  VT.saveModel = function (as) {
    var m = VT.model;
    if (!m) return Promise.resolve();
    m.name = $('rig-name').value.trim() || m.name;
    return preview().then(function (png) { return root.BGMM.save(m, { preview: png, module: 'bloodmedia' }); }).then(function (bytes) {
      if (VT.doc && VT.doc.writable && !as) return BloodFlow.files.saveTo(VT.doc, bytes).then(function () { return VT.doc; });
      return U.saveDoc(bytes, m.name, 'BloodGraphics Movable Model', 'bgmm');
    }).then(function (d) { if (!d) return; VT.doc = d; VT.dirty = false; U.toast('Saved ' + d.name); cfg.modelSaved(); }).catch(U.fail('Could not save: '));
  };
  /** Convert the 3D model to another format. */
  VT.export3d = function () {
    var m = VT.model;
    if (!m || m.kind !== '3d') { U.toast('Open or make a 3D model first'); return; }
    var sel = h('select', {}, root.Model3D.EXPORTS.map(function (f) { return h('option', { value: f[0], text: f[1] }); }));
    U.modal('Save the 3D model as', [h('p', { class: 'muted', text: 'Converts the model (with its animations and shape keys where the format keeps them).' }), sel], [['cancel', 'Cancel'], ['ok', 'Convert and save', true]]).then(function (v) {
      if (v !== 'ok') return;
      U.busy('Converting…');
      var buf = m.glb.buffer.slice(m.glb.byteOffset, m.glb.byteOffset + m.glb.byteLength);
      return root.Model3D.load('glb', '', buf).then(function (res) { return root.Model3D.exportAs(res.object, sel.value, res.animations); }).then(function (out) {
        U.busy(null);
        return BloodFlow.files.saveAs(out.data, { name: m.name + '.' + out.ext, types: [{ name: out.name, extensions: [out.ext] }] });
      }).then(function (d) { if (d) U.toast('Saved ' + d.name); });
    }).catch(function (e) { U.busy(null); U.fail('Could not convert: ')(e); });
  };

  // ------------------------------------------------------------------ tracking controls
  VT.renderTracking = function () {
    ['vt-track', 'rig-track'].forEach(function (id) {
      var box = $(id);
      if (!box) return;
      box.textContent = '';
      var state = TR.state, running = state === 'running';
      var status = { missing: 'Face tracking is not installed yet.', installing: 'Installing the face tracker…', loading: 'Starting the face tracker…', ready: 'Face tracker ready.', running: TR.source === 'video' ? 'Following the face in the video.' : 'Following your face.', error: 'Face tracking failed: ' + (TR.note || '') }[state] || '';
      box.appendChild(h('p', { class: 'small' }, [h('span', { id: id === 'vt-track' ? 'vt-face' : null, class: 'dot' + (TR.faceFound ? ' on' : '') }), ' ' + status]));
      if (state === 'missing' || (state === 'error' && /install|download|package/i.test(TR.note || ''))) {
        box.appendChild(h('button', { class: 'bf-btn primary', text: 'Install face tracking (13 MB)', onclick: installTracker }));
        box.appendChild(h('p', { class: 'muted small', html: 'Uses Google MediaPipe (Apache-2.0), downloaded once from npm and Google and run on this device. Your camera picture never leaves it.' }));
      } else {
        var row = h('div', { class: 'row' });
        if (running) row.appendChild(h('button', { class: 'bf-btn', text: 'Stop following', onclick: function () { TR.stop(); VT.renderTracking(); } }));
        else {
          row.appendChild(h('button', { class: 'bf-btn primary', text: 'Follow my face', onclick: function () { TR.start({ camera: VT.camera || '' }).catch(U.fail('Camera: ')); } }));
          row.appendChild(h('button', { class: 'bf-btn', text: 'From a video…', title: 'Follow the face in a video file (motion capture)', onclick: trackVideo }));
        }
        box.appendChild(row);
      }
      box.appendChild(h('label', { class: 'check' }, [h('input', { type: 'checkbox', checked: TR.micOn(), onchange: function () { if (this.checked) TR.startMic().catch(U.fail('Microphone: ')); else TR.stopMic(); } }), ' Move the mouth with my voice']));
      if (id === 'rig-track' && (state === 'ready' || state === 'error') && !/install|download|package/i.test(TR.note || '')) {
        box.appendChild(h('button', { class: 'bf-btn small', text: 'Remove face tracking (13 MB)', title: 'Delete the downloaded face tracker; it can be installed again', onclick: function () { TR.uninstall().then(function () { U.toast('Face tracking removed'); VT.renderTracking(); }, U.fail()); } }));
      }
      if (id === 'vt-track' && running && TR.video && TR.source) {
        var v = TR.video;
        v.className = 'track-video';
        box.appendChild(v);
      }
    });
  };
  function installTracker() {
    U.busy('Installing face tracking…', 0);
    TR.install(function (f, text) { U.busy(text, f); }).then(function () { U.busy(null); U.toast('Face tracking is ready'); VT.renderTracking(); }, function (e) { U.busy(null); U.fail('Could not install face tracking: ')(e); VT.renderTracking(); });
  }
  function trackVideo() {
    BloodFlow.files.pick({ accept: ['video/*'], title: 'Choose a video with a face' }).then(function (list) {
      var d = list && list[0];
      if (d) return TR.start({ url: d.stream || d.url });
    }).catch(U.fail());
  }

  // ------------------------------------------------------------------ stage controls
  function setBackground(mode) {
    var b = { mode: mode, color: $('vt-bg-color').value + 'ff' };
    $('vt-bg').value = mode;
    if (mode === 'green') { b.mode = 'color'; b.color = '#00b140ff'; }
    if (mode === 'blue') { b.mode = 'color'; b.color = '#0047bbff'; }
    $('vt-bg-color').hidden = mode !== 'color';
    if (mode === 'image') {
      BloodFlow.files.pick({ accept: ['image/*'], title: 'Choose a background picture' }).then(function (list) {
        var d = list && list[0];
        if (!d) { setBackground('green'); return; }
        return U.loadImage(d.url).then(function (im) { b.image = im; apply(b); });
      }).catch(U.fail());
      return;
    }
    apply(b);
  }
  function apply(b) { VT.background = b; if (VT.stage) VT.stage.background = b; }
  function renderTriggerButtons() {
    var box = $('vt-triggers');
    if (!box) return;
    box.textContent = '';
    var trs = VT.model ? VT.model.rig.triggers : [];
    if (!trs.length) { box.appendChild(h('p', { class: 'muted small', text: 'Make triggers in the Model tab: expressions and animations on a key or a button.' })); return; }
    trs.forEach(function (tr) {
      var b = h('button', { class: 'bf-btn trig' + (VT.stage && VT.stage.isActive(tr) ? ' on' : ''), text: (tr.label || 'Trigger') + (tr.key ? ' (' + keyName(tr.key) + ')' : '') });
      b.addEventListener('pointerdown', function () { VT.stage.trigger(tr, true); if (VT.editStage) VT.editStage.trigger(tr, true); renderTriggerButtons(); });
      b.addEventListener('pointerup', function () { if (tr.mode === 'hold') { VT.stage.trigger(tr, false); if (VT.editStage) VT.editStage.trigger(tr, false); renderTriggerButtons(); } });
      box.appendChild(b);
    });
  }
  VT.renderTriggerButtons = renderTriggerButtons;
  function keyName(code) { return String(code || '').replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num '); }
  /** Record the stage (with the microphone when it is on) into the project. */
  VT.toggleRecord = function () {
    var btn = $('vt-record');
    if (VT.recording) {
      var rec = VT.recording;
      VT.recording = null;
      btn.innerHTML = U.icon('rec') + ' Record';
      btn.classList.remove('on');
      U.busy('Saving the recording…');
      return rec.stop().then(function (r) {
        return root.BMMedia.addBytes(cfg.project(), r.bytes, 'Stage ' + root.BMRecord.stamp() + '.' + r.ext, 'video');
      }).then(function (m) { U.busy(null); cfg.mediaAdded(m); U.toast(m.name + ' added to the media list'); }).catch(function (e) { U.busy(null); U.fail('Recording: ')(e); });
    }
    if (!VT.model) { U.toast('Open a model first'); return; }
    var out = VT.stage.output(), w = out.width & ~1, hh = out.height & ~1;
    return E.liveFormat(w, hh, 30, false).then(function (fmt) {
      if (!fmt) throw new Error('This device cannot record video here');
      var r = new E.Recorder({ canvas: out, stream: TR.micStream(), fps: 30, format: fmt, width: w, height: hh, bitrate: 8e6 });
      return r.start().then(function () { VT.recording = r; btn.innerHTML = U.icon('stop') + ' Stop'; btn.classList.add('on'); });
    }).catch(U.fail('Recording: '));
  };

  // ------------------------------------------------------------------ rig editor
  function targetOptions(sel) {
    return (VT.editStage ? VT.editStage.targets() : []).map(function (t) { return h('option', { value: t.id, text: t.label, selected: t.id === sel }); });
  }
  function inputOptions(sel) {
    return TR.LIST.map(function (x) { return h('option', { value: x[0], text: x[1], selected: x[0] === sel }); });
  }
  function numIn(v, step, onchange, title) { var i = h('input', { type: 'number', step: step || 'any', value: Math.round(v * 1000) / 1000, class: 'numf', title: title || '' }); i.onchange = function () { if (isFinite(+i.value)) onchange(+i.value); }; return i; }
  VT.renderRig = function () {
    var m = VT.model;
    var info = $('rig-info');
    info.textContent = '';
    if (!m) { info.appendChild(h('p', { class: 'muted', text: 'Make a model from a BloodGraphics drawing (shape keys and bones move it) or from a 3D file, or open a .bgmm model.' })); ['rig-bindings', 'rig-triggers', 'rig-clips', 'rig-idle', 'rig-test'].forEach(function (id) { $(id).textContent = ''; }); return; }
    var tg = VT.editStage.targets();
    info.appendChild(h('p', { class: 'small', text: (m.kind === '3d' ? '3D model' : '2D model') + ' · ' + tg.length + ' things to move' + (VT.editStage.three && Object.keys(VT.editStage.three.expressions).length ? ' · VRM expressions' : '') }));
    // connections
    var bl = $('rig-bindings');
    bl.textContent = '';
    m.rig.bindings.forEach(function (b) {
      var inSel = h('select', { class: 'in' }, inputOptions(b.input)), tSel = h('select', { class: 'tg' }, targetOptions(b.target));
      inSel.onchange = function () { cfg.beforeRig(); b.input = inSel.value; var r = TR.range(b.input); b.inMin = r[0]; b.inMax = r[1]; VT.changed(); VT.renderRig(); };
      tSel.onchange = function () { cfg.beforeRig(); b.target = tSel.value; var t = tg.filter(function (x) { return x.id === b.target; })[0]; if (t) { b.outMin = t.min; b.outMax = t.max; } VT.changed(); VT.renderRig(); };
      var set = function (k) { return function (v) { cfg.beforeRig(); b[k] = v; VT.changed(); }; };
      bl.appendChild(h('div', { class: 'bind' + (b.off ? ' off' : '') }, [
        h('div', { class: 'row' }, [inSel, h('span', { class: 'arrow', text: '→' }), tSel]),
        h('div', { class: 'row small' }, [
          h('span', { text: 'from' }), numIn(b.inMin, 'any', set('inMin')), numIn(b.inMax, 'any', set('inMax')),
          h('span', { text: 'to' }), numIn(b.outMin, 'any', set('outMin')), numIn(b.outMax, 'any', set('outMax')),
          h('span', { text: 'smooth' }), numIn(b.smooth === undefined ? 0.08 : b.smooth, 0.01, set('smooth'), 'Seconds to follow a change'),
          h('button', { class: 'tiny', title: b.off ? 'Switch on' : 'Switch off', html: U.icon(b.off ? 'eye-off' : 'eye'), onclick: function () { cfg.beforeRig(); b.off = !b.off; VT.changed(); VT.renderRig(); } }),
          h('button', { class: 'tiny', title: 'Remove', html: U.icon('x'), onclick: function () { cfg.beforeRig(); m.rig.bindings = m.rig.bindings.filter(function (x) { return x !== b; }); VT.changed(); VT.renderRig(); } })
        ])
      ]));
    });
    if (!m.rig.bindings.length) bl.appendChild(h('p', { class: 'muted small', text: 'No connections yet. "Connect automatically" links the usual face inputs to what the model has.' }));
    // triggers
    var tl = $('rig-triggers');
    tl.textContent = '';
    m.rig.triggers.forEach(function (tr) {
      var lab = h('input', { type: 'text', value: tr.label || '', placeholder: 'Name', class: 'name' });
      lab.onchange = function () { cfg.beforeRig(); tr.label = lab.value; VT.changed(); renderTriggerButtons(); };
      var keyBtn = h('button', { class: 'bf-btn small', text: tr.key ? keyName(tr.key) : 'Set key', title: 'Press to choose the key' });
      keyBtn.onclick = function () {
        keyBtn.textContent = 'Press a key…';
        var once = function (e) { e.preventDefault(); e.stopPropagation(); document.removeEventListener('keydown', once, true); cfg.beforeRig(); tr.key = e.key === 'Escape' ? '' : e.code; VT.changed(); VT.renderRig(); renderTriggerButtons(); };
        document.addEventListener('keydown', once, true);
      };
      var what = h('select', {}, [h('option', { value: '', text: 'Set a value' })].concat(m.rig.clips.map(function (c) { return h('option', { value: c.id, text: 'Play ' + c.name, selected: c.id === tr.clip }); })));
      what.onchange = function () { cfg.beforeRig(); tr.clip = what.value; VT.changed(); VT.renderRig(); };
      var mode = h('select', {}, [['toggle', 'On/off'], ['hold', 'While held'], ['pulse', 'Short']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === (tr.mode || 'toggle') }); }));
      mode.onchange = function () { cfg.beforeRig(); tr.mode = mode.value; VT.changed(); };
      var row2 = h('div', { class: 'row small' });
      if (!tr.clip) {
        var tSel = h('select', { class: 'tg' }, targetOptions(tr.target));
        tSel.onchange = function () { cfg.beforeRig(); tr.target = tSel.value; VT.changed(); };
        row2.appendChild(tSel);
        row2.appendChild(numIn(tr.value === undefined ? 1 : tr.value, 'any', function (v) { cfg.beforeRig(); tr.value = v; VT.changed(); }, 'Value while on'));
      }
      row2.appendChild(h('button', { class: 'tiny', title: 'Remove', html: U.icon('x'), onclick: function () { cfg.beforeRig(); m.rig.triggers = m.rig.triggers.filter(function (x) { return x !== tr; }); VT.changed(); VT.renderRig(); renderTriggerButtons(); } }));
      tl.appendChild(h('div', { class: 'bind' }, [h('div', { class: 'row' }, [lab, keyBtn, what, mode]), row2]));
    });
    // clips
    var cl = $('rig-clips');
    cl.textContent = '';
    m.rig.clips.forEach(function (c) {
      var name = h('input', { type: 'text', value: c.name, class: 'name' });
      name.onchange = function () { cfg.beforeRig(); c.name = name.value || 'Clip'; VT.changed(); };
      var tracks = Object.keys(c.tracks || {});
      cl.appendChild(h('div', { class: 'bind' }, [
        h('div', { class: 'row' }, [name, h('span', { class: 'small muted', text: U.time(c.dur) + ' · ' + tracks.length + ' moving' }),
          h('button', { class: 'tiny', title: 'Play', html: U.icon('play'), onclick: function () { VT.editStage.playing.push({ clip: c, t0: performance.now() }); VT.stage.playing.push({ clip: c, t0: performance.now() }); } }),
          h('label', { class: 'check small' }, [h('input', { type: 'checkbox', checked: !!c.loop, onchange: function () { cfg.beforeRig(); c.loop = this.checked; VT.changed(); } }), ' repeat']),
          h('button', { class: 'tiny', title: 'Remove', html: U.icon('x'), onclick: function () { cfg.beforeRig(); m.rig.clips = m.rig.clips.filter(function (x) { return x !== c; }); m.rig.triggers.forEach(function (t) { if (t.clip === c.id) t.clip = ''; }); VT.changed(); VT.renderRig(); } })])
      ]));
    });
    // idle
    var il = $('rig-idle');
    il.textContent = '';
    [['breathe', 'Breathing'], ['blink', 'Blink by itself when no face is followed']].forEach(function (o) {
      il.appendChild(h('label', { class: 'check' }, [h('input', { type: 'checkbox', checked: m.rig.idle[o[0]] !== false, onchange: function () { cfg.beforeRig(); m.rig.idle[o[0]] = this.checked; VT.changed(); } }), ' ' + o[1]]));
    });
    if (m.kind === '3d') {
      var cam = m.rig.camera || {};
      var focus = h('select', {}, [['face', 'Face'], ['whole', 'Whole model']].map(function (o) { return h('option', { value: o[0], text: o[1], selected: (cam.focus || 'face') === o[0] }); }));
      focus.onchange = function () { cfg.beforeRig(); m.rig.camera = { focus: focus.value, yaw: 0, pitch: 4, dist: 1 }; VT.stage.frameCamera(); VT.editStage.frameCamera(); VT.changed(); };
      il.appendChild(h('div', { class: 'row small' }, [h('span', { text: 'Camera on the' }), focus, h('span', { class: 'muted', text: 'Drag the model to turn the view; scroll to zoom.' })]));
    }
    // test sliders
    var test = $('rig-test');
    test.textContent = '';
    meterEls = {};
    ['blink', 'mouthOpen', 'smile', 'browsUp', 'headYaw', 'headPitch', 'headRoll', 'voice'].forEach(function (k) {
      var r = TR.range(k), on = h('input', { type: 'checkbox', title: 'Set it by hand' }), sl = h('input', { type: 'range', min: r[0], max: r[1], step: (r[1] - r[0]) / 100, value: (r[0] + r[1]) / 2 > 0 ? r[0] : 0 }), bar = h('div');
      on.onchange = function () { TR.manual[k] = on.checked ? +sl.value : null; };
      sl.oninput = function () { on.checked = true; TR.manual[k] = +sl.value; };
      meterEls[k] = bar;
      test.appendChild(h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: TR.label(k) }), on, sl, h('div', { class: 'meter' }, [bar])]));
    });
  };
  function addBinding() {
    if (!VT.model) return;
    cfg.beforeRig();
    var tg = VT.editStage.targets()[0];
    VT.model.rig.bindings.push({ id: U.uid('b'), input: 'mouthOpen', target: tg ? tg.id : 'move:x', inMin: 0, inMax: 1, outMin: tg ? tg.min : 0, outMax: tg ? tg.max : 1, smooth: 0.08 });
    VT.changed(); VT.renderRig();
  }
  function addTrigger() {
    if (!VT.model) return;
    cfg.beforeRig();
    var tg = VT.editStage.targets()[0];
    VT.model.rig.triggers.push({ id: U.uid('g'), label: 'Trigger ' + (VT.model.rig.triggers.length + 1), key: '', target: tg ? tg.id : '', value: tg ? tg.max : 1, mode: 'toggle', clip: '' });
    VT.changed(); VT.renderRig(); renderTriggerButtons();
  }
  /** Record a clip: what the model does for a few seconds (from tracking or the test sliders). */
  function addClip() {
    if (!VT.model) return;
    var secs = h('input', { type: 'number', min: 0.5, max: 30, step: 0.5, value: 3 });
    U.modal('Record an expression clip', [h('p', { class: 'muted', text: 'Records how the model moves for a few seconds (follow your face or use the test sliders), so a trigger can play it again.' }), h('label', {}, ['Seconds ', secs])], [['cancel', 'Cancel'], ['ok', 'Start', true]]).then(function (v) {
      if (v !== 'ok') return;
      var dur = U.clamp(+secs.value || 3, 0.5, 30), tracks = {}, t0 = performance.now();
      U.busy('Recording the clip…', 0);
      var tick = function () {
        var t = (performance.now() - t0) / 1000;
        Object.keys(VT.editStage.values).forEach(function (k) { var keys = tracks[k] || (tracks[k] = []); keys.push([Math.round(t * 1000) / 1000, Math.round(VT.editStage.values[k] * 1000) / 1000, 'linear']); });
        if (t < dur) { U.busy('Recording the clip… ' + t.toFixed(1) + ' s', t / dur); setTimeout(tick, 1000 / 20); return; }
        U.busy(null);
        // keep only what moved, with fewer keys
        Object.keys(tracks).forEach(function (k) {
          var keys = tracks[k], lo = Infinity, hi = -Infinity;
          keys.forEach(function (q) { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); });
          if (hi - lo < 1e-3) { delete tracks[k]; return; }
          tracks[k] = keys.filter(function (q, i) { return i === 0 || i === keys.length - 1 || Math.abs(q[1] - keys[i - 1][1]) > 0.004; });
        });
        cfg.beforeRig();
        VT.model.rig.clips.push({ id: U.uid('k'), name: 'Clip ' + (VT.model.rig.clips.length + 1), dur: dur, loop: false, tracks: tracks });
        VT.changed(); VT.renderRig();
      };
      tick();
    });
  }
  root.BMVTuber = VT;
})(typeof self !== 'undefined' ? self : this);
