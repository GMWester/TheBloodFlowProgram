/*!
 * BloodMedia: video editing and animation, VTubing (2D and 3D .bgmm models), recording.
 * This file starts the module and connects the parts: workspaces, project files (.bmproj),
 * the media list, the preview, export, shortcuts and files opened with BloodFlow.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU, P = root.BMProject, MD = root.BMMedia, R = root.BMRender, PL = root.BMPlayer, T = root.BMTimeline;
  var I = root.BMInspector, E = root.BMEncode, RC = root.BMRecord, VT = root.BMVTuber, $ = U.$, h = U.h;
  var A = { project: null, doc: null, dirty: false, ws: 'edit', settings: {} };
  var history = P.History(function () { return A.project; }, function (p) { A.project = p; R.sweep(p); refresh(); });

  // ------------------------------------------------------------------ project state
  function title() {
    var p = A.project;
    $('title').textContent = (p ? p.title : '') + (A.dirty ? ' •' : '');
    try { BloodFlow.setTitle('BloodMedia — ' + (p ? p.title : '')); } catch (e) { /* outside the app */ }
  }
  function refresh() { T.render(); I.render(); renderBin(); PL.redraw(); drawOverlay(); title(); }
  function changed(light) {
    A.dirty = true;
    if (light) { T.render(); I.sync(); PL.redraw(); drawOverlay(); }
    else { R.sweep(A.project); R.prepare(A.project).then(function () { PL.redraw(); }); refresh(); }
    title();
    autosaveSoon();
  }
  A.setProject = function (p, doc) {
    PL.stop();
    A.project = p;
    A.doc = doc || null;
    A.dirty = false;
    history.clear();
    T.selection = [];
    PL.time = 0;
    PL.fit();
    refresh();
    R.prepare(p).then(function () { T.render(); PL.redraw(); });
    setTimeout(T.fit, 0);
  };
  function newProject() {
    var size = String(A.settings.size || '1920x1080').split('x').map(Number);
    return P.create({ width: size[0] || 1920, height: size[1] || 1080, fps: +A.settings.fps || 30 });
  }
  function confirmLose() {
    if (!A.dirty) return Promise.resolve(true);
    return U.modal('Leave this project?', [h('p', { text: 'Changes since it was last saved will be lost.' })], [['cancel', 'Keep editing'], ['save', 'Save first'], ['ok', 'Leave', true]]).then(function (v) {
      if (v === 'save') return A.save().then(function () { return !A.dirty; });
      return v === 'ok';
    });
  }

  // ------------------------------------------------------------------ files
  A.addDocs = function (docs, opts) {
    opts = opts || {};
    var p = A.project, wasEmpty = P.duration(p) === 0;
    history.begin();
    U.busy('Adding ' + (docs.length === 1 ? docs[0].name : docs.length + ' files') + '…');
    return MD.importDocs(p, docs).then(function (added) {
      U.busy(null);
      if (!added.length) { history.drop(); return added; }
      if (opts.place || wasEmpty) {
        var t = opts.place ? PL.time : 0;
        // one undo step for the import: drop the steps addMedia records
        added.forEach(function (m) { var c = T.addMedia(m, null, t); history.drop(); if (m.type !== 'audio') t = c.start + c.dur; });
      }
      changed();
      if (wasEmpty) setTimeout(T.fit, 0);
      return added;
    }, function (e) { U.busy(null); history.drop(); throw e; });
  };
  function importFiles() {
    var accept = ['video/*', 'audio/*', 'image/*', 'model/*', '.bgsi', '.bgmm', '.bmmf'].concat(root.Model3D.FORMATS.map(function (f) { return '.' + f; }));
    return BloodFlow.files.pick({ accept: accept, multiple: true, title: 'Add videos, sound, pictures, drawings or 3D models' }).then(function (list) { if (list && list.length) return A.addDocs(list); }).catch(U.fail());
  }
  function openProject() {
    return confirmLose().then(function (ok) {
      if (!ok) return;
      return BloodFlow.files.pick({ accept: ['.bmproj'], title: 'Open a BloodMedia project' }).then(function (list) { if (list && list[0]) return openProjectDoc(list[0]); });
    }).catch(U.fail());
  }
  function openProjectDoc(d) {
    U.busy('Opening ' + d.name + '…');
    return U.fetchBytes(d.url).then(function (ab) {
      var o = P.load(new Uint8Array(ab));
      if (o.notes && o.notes.length) U.toast(o.notes.join(' '));
      U.repaired(o, d, d.name);
      return MD.unpack(o.project).then(function () { return o.project; });
    }).then(function (p) {
      U.busy(null);
      A.setProject(p, d.writable ? d : null);
      showWs('edit');
      var missing = p.media.filter(function (m) { return m.src && m.src.kind === 'session'; }).length;
      if (missing) U.toast(missing + ' media files were only opened for that session; find them again from the media list');
    }, function (e) { U.busy(null); U.fail('Could not open: ')(e); });
  }
  function framePng(p, t, w, hh) {
    var c = document.createElement('canvas');
    c.width = w; c.height = hh;
    return R.drawExact(c.getContext('2d'), p, t, {}).then(function () { return c; });
  }
  function previewPng() {
    var p = A.project, t = Math.min(PL.time, Math.max(0, P.duration(p) - 0.01));
    return framePng(p, t, Math.round(p.width / Math.max(1, p.width / 480)), Math.round(p.height / Math.max(1, p.width / 480))).then(function (c) {
      return root.BFDoc.makePreview(function (ctx, x, y, w, hh) {
        var s = Math.min(w / c.width, hh / c.height);
        ctx.drawImage(c, x + (w - c.width * s) / 2, y + (hh - c.height * s) / 2, c.width * s, c.height * s);
      }, { width: c.width, height: c.height, size: 256, style: 'film', badge: true });
    }).catch(function () { return null; });
  }
  /** Save the project (as: always ask where; withMedia: put copies of the media inside). */
  A.save = function (as, withMedia) {
    var p = A.project;
    var pack = withMedia ? MD.pack(p, function (f) { U.busy('Packing the media…', f); }) : Promise.resolve(null);
    return pack.then(function (embed) {
      if (embed) {
        var total = 0; Object.keys(embed).forEach(function (k) { total += embed[k].bytes.length; });
        if (total > 1.5e9) throw new Error('The media files are too large to pack together (' + U.bytes(total) + ')');
        p.embed = embed;
      }
      U.busy('Saving…');
      return previewPng().then(function (png) { return P.save(p, png); });
    }).then(function (bytes) {
      delete p.embed;
      U.busy(null);
      if (A.doc && A.doc.writable && !as && !withMedia) return BloodFlow.files.saveTo(A.doc, bytes).then(function () { return A.doc; });
      return U.saveDoc(bytes, p.title, 'BloodMedia Project', 'bmproj');
    }).then(function (d) {
      if (!d) return;
      if (!withMedia) A.doc = d;
      A.dirty = false;
      title();
      BloodFlow.storage.set('autosave', null);
      U.toast('Saved ' + d.name);
    }).catch(function (e) { delete p.embed; U.busy(null); U.fail('Could not save: ')(e); });
  };
  function saveFrame() {
    var p = A.project;
    return framePng(p, PL.time, p.width, p.height).then(function (c) { return U.canvasBlob(c, 'image/png'); }).then(function (b) {
      return U.saveAs(b, p.title + ' ' + U.time(PL.time).replace(/:/g, '.') + '.png', 'PNG picture', 'png');
    }).then(function (d) { if (d) U.toast('Saved ' + d.name); }).catch(U.fail());
  }

  // ------------------------------------------------------------------ export
  function exportDialog() {
    var p = A.project, dur = P.duration(p);
    if (dur <= 0) { U.toast('Put something on the timeline first'); return; }
    PL.pause();
    var even = function (v) { return Math.max(2, Math.round(v / 2) * 2); };
    var sizes = [[p.width, p.height]];
    [1080, 720, 480].forEach(function (hh) { if (hh < Math.min(p.width, p.height)) { var s = hh / Math.min(p.width, p.height); sizes.push([even(p.width * s), even(p.height * s)]); } });
    U.busy('Checking what this device can make…');
    E.formats(even(p.width), even(p.height), p.fps, true).then(function (list) {
      U.busy(null);
      if (!list.length) { U.toast('This device cannot make video files here', true); return; }
      var fmt = h('select', {}, list.map(function (f, i) { return h('option', { value: i, text: f.label + (f.noAudio ? ' (no sound on this device)' : '') }); }));
      var size = h('select', {}, sizes.map(function (z, i) { return h('option', { value: i, text: z[0] + ' × ' + z[1] }); }));
      var quality = h('select', {}, [['12', 'High'], ['6', 'Medium'], ['2.5', 'Small file']].map(function (q) { return h('option', { value: q[0], text: q[1], selected: q[0] === '6' }); }));
      var note = list[0].realtime ? h('p', { class: 'muted small', text: 'This device records the video while it plays, so exporting takes as long as the video.' }) : null;
      return U.modal('Export the video', [
        h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: 'Format' }), fmt]),
        h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: 'Size' }), size]),
        h('div', { class: 'ctl' }, [h('span', { class: 'lab', text: 'Quality' }), quality]),
        h('p', { class: 'muted small', text: U.time(dur, p.fps) + ' at ' + p.fps + ' frames per second' }), note
      ], [['cancel', 'Cancel'], ['ok', 'Export', true]]).then(function (v) {
        if (v !== 'ok') return;
        var f = list[+fmt.value], z = sizes[+size.value], stop = false;
        var cancel = function () { stop = true; };
        var mbps = +quality.value * (z[0] * z[1]) / (1920 * 1080) * Math.max(1, p.fps / 30);
        U.busy('Exporting…', 0, cancel);
        var t0 = performance.now();
        return E.exportProject(p, { format: f, width: z[0], height: z[1], fps: p.fps, bitrate: Math.max(0.5, mbps) * 1e6, cancelled: function () { return stop; }, onProgress: function (fr, text) { U.busy(text, fr, cancel); } }).then(function (r) {
          U.busy(null);
          U.status('Exported in ' + Math.round((performance.now() - t0) / 1000) + ' s (' + U.bytes(r.bytes.length) + ')');
          A.lastExport = r;
          return BloodFlow.files.saveAs(r.bytes, { name: p.title + '.' + r.ext, types: [{ name: 'Video', extensions: [r.ext] }] });
        }).then(function (d) { if (d) U.toast('Saved ' + d.name); }).catch(function (e) { U.busy(null); if (e && e.cancelled) U.toast('Export cancelled'); else U.fail('Export failed: ')(e); }).then(function () { R.prepare(p).then(function () { PL.redraw(); }); });
      });
    }).catch(function (e) { U.busy(null); U.fail()(e); });
  }

  // ------------------------------------------------------------------ media list
  var ICON = { video: 'film', audio: 'music', image: 'image', drawing: 'pen', model: 'cube' };
  function renderBin() {
    var list = $('bin-list'), p = A.project;
    list.textContent = '';
    if (!p.media.length) {
      list.appendChild(h('div', { class: 'bin-empty' }, [h('p', { text: 'Your videos, sound, pictures, BloodGraphics drawings and 3D models.' }), h('button', { class: 'bf-btn primary', text: 'Import…', onclick: importFiles }), h('p', { class: 'muted small', text: 'Or record something with the Record button.' })]));
      return;
    }
    p.media.forEach(function (m) {
      var used = p.tracks.some(function (t) { return t.clips.some(function (c) { return c.media === m.id; }); });
      var img = h('img', { alt: '' });
      var item = h('div', { class: 'bin-item' + (used ? ' used' : ''), draggable: 'true', title: m.name + ' — double-click to put it at the playhead' }, [
        h('div', { class: 'bin-thumb', html: U.icon(ICON[m.type] || 'image') }, [img]),
        h('div', { class: 'bin-text' }, [h('span', { class: 'bin-name', text: m.name }), h('span', { class: 'muted small', text: (m.duration ? U.time(m.duration) + ' · ' : '') + (m.width ? m.width + '×' + m.height : U.bytes(m.size)) })]),
        h('button', { class: 'tiny', title: 'Put it at the playhead', html: U.icon('plus'), onclick: function (e) { e.stopPropagation(); T.addMedia(m); } }),
        h('button', { class: 'tiny', title: 'Save a copy of the file (recordings: their .bmmf)', html: U.icon('save'), onclick: function (e) { e.stopPropagation(); saveMedia(m); } }),
        h('button', { class: 'tiny', title: 'Remove from the project', html: U.icon('x'), onclick: function (e) { e.stopPropagation(); removeMedia(m); } })
      ]);
      MD.thumb(m).then(function (u) { if (u) { img.src = u; item.classList.add('has-thumb'); } });
      item.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text/bm-media', m.id); e.dataTransfer.effectAllowed = 'copy'; });
      item.addEventListener('dblclick', function () { T.addMedia(m); closeSheets(); });
      list.appendChild(item);
    });
  }
  /** A copy of a media file, as it is kept (a recording's .bmmf …). */
  function saveMedia(m) {
    U.status('Reading ' + m.name + '…');
    return MD.resolve(m).then(function (r) { return U.fetchBytes(r.url); }).then(function (ab) {
      return BloodFlow.files.saveAs(new Uint8Array(ab), { name: m.name, types: [{ name: m.ext === 'bmmf' ? 'Blood Media Multi File' : 'File', extensions: [m.ext || 'bin'] }] });
    }).then(function (d) { U.status(''); if (d) U.toast('Saved ' + d.name); }).catch(U.fail());
  }
  function removeMedia(m) {
    var p = A.project, n = 0;
    p.tracks.forEach(function (t) { t.clips.forEach(function (c) { if (c.media === m.id) n++; }); });
    var go = function () {
      history.begin();
      p.media = p.media.filter(function (x) { return x !== m; });
      p.tracks.forEach(function (t) { t.clips = t.clips.filter(function (c) { return c.media !== m.id; }); });
      T.selection = [];
      changed();
    };
    if (!n) return go();
    U.modal('Remove ' + m.name + '?', [h('p', { text: 'It is used by ' + n + ' clip' + (n > 1 ? 's' : '') + ' on the timeline, which are removed too.' })], [['cancel', 'Cancel'], ['ok', 'Remove', true]]).then(function (v) { if (v === 'ok') go(); });
  }
  function relink(m) {
    return BloodFlow.files.pick({ title: 'Find ' + m.name }).then(function (list) {
      var d = list && list[0];
      if (!d) return;
      history.begin();
      return MD.relink(m, d).then(function () {
        delete MD.drawings[m.id]; delete MD.models[m.id]; delete MD.thumbs[m.id]; delete MD.images[m.id];
        Object.keys(R.missing).forEach(function (k) { delete R.missing[k]; });
        R.sweep({ tracks: [] });
        return MD.probe(m);
      }).then(function () { changed(); });
    }).catch(U.fail());
  }

  // ------------------------------------------------------------------ preview: select and move
  var overlay = null;
  function previewMap() {
    var p = A.project, c = $('preview'), r = c.getBoundingClientRect(), s = Math.min(r.width / p.width, r.height / p.height);
    return { r: r, s: s, ox: (r.width - p.width * s) / 2, oy: (r.height - p.height * s) / 2 };
  }
  function drawOverlay() {
    if (!overlay) return;
    var c = $('preview'), d = root.devicePixelRatio || 1;
    overlay.width = c.width; overlay.height = c.height;
    overlay.style.width = c.style.width; overlay.style.height = c.style.height;
    var x = overlay.getContext('2d');
    x.clearRect(0, 0, overlay.width, overlay.height);
    var sel = T.selected(), p = A.project;
    if (sel.length !== 1 || sel[0].track.kind !== 'visual') return;
    var clip = sel[0].clip, t = PL.time;
    if (t < clip.start || t >= clip.start + clip.dur) return;
    var f = R.frame(p, clip, t), mp = previewMap();
    x.setTransform(d, 0, 0, d, 0, 0);
    x.translate(mp.ox + f.x * mp.s, mp.oy + f.y * mp.s);
    x.rotate(f.rot * Math.PI / 180);
    x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.setLineDash([5, 4]);
    x.strokeRect(-f.w * mp.s / 2, -f.h * mp.s / 2, f.w * mp.s, f.h * mp.s);
    x.setLineDash([]);
    x.fillStyle = '#fff'; x.strokeStyle = '#000';
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) { x.beginPath(); x.rect(q[0] * f.w * mp.s / 2 - 5, q[1] * f.h * mp.s / 2 - 5, 10, 10); x.fill(); x.stroke(); });
  }
  /** Change an animatable clip property from the preview (a keyframe when it has keyframes). */
  function setProp(clip, prop, v) {
    var keys = clip.anim[prop];
    if (keys && keys.length) clip.anim[prop] = U.setKey(keys, U.clamp(PL.time - clip.start, 0, clip.dur), v);
    else clip[prop] = v;
  }
  function previewDown(e) {
    var p = A.project, mp = previewMap();
    var px = (e.clientX - mp.r.left - mp.ox) / mp.s, py = (e.clientY - mp.r.top - mp.oy) / mp.s;
    var sel = T.selected(), cur = sel.length === 1 ? sel[0].clip : null, f = cur ? R.frame(p, cur, PL.time) : null;
    var corner = false;
    if (f && PL.time >= cur.start && PL.time < cur.start + cur.dur) {
      var a = -f.rot * Math.PI / 180, dx = px - f.x, dy = py - f.y, lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      corner = Math.abs(Math.abs(lx) - f.w / 2) < 10 / mp.s && Math.abs(Math.abs(ly) - f.h / 2) < 10 / mp.s;
    }
    var clip = corner ? cur : R.hit(p, PL.time, px, py);
    if (!clip) { T.selection = []; selectClips([]); return; }
    if (T.selection.indexOf(clip.id) < 0 || T.selection.length !== 1) { T.selection = [clip.id]; selectClips(T.selection); }
    var lt = PL.time - clip.start, x0 = R.value(clip, 'x', lt, clip.x), y0 = R.value(clip, 'y', lt, clip.y), s0 = R.value(clip, 'scale', lt, clip.scale);
    var d0 = Math.hypot(px - x0, py - y0) || 1, started = false;
    e.preventDefault();
    var move = function (ev) {
      var qx = (ev.clientX - mp.r.left - mp.ox) / mp.s, qy = (ev.clientY - mp.r.top - mp.oy) / mp.s;
      if (!started) { if (Math.hypot(qx - px, qy - py) * mp.s < 3) return; started = true; history.begin(); }
      if (corner) setProp(clip, 'scale', Math.max(0.01, s0 * Math.hypot(qx - x0, qy - y0) / d0));
      else {
        var nx = x0 + qx - px, ny = y0 + qy - py;
        // snap to the centre lines
        if (Math.abs(nx - p.width / 2) * mp.s < 6) nx = p.width / 2;
        if (Math.abs(ny - p.height / 2) * mp.s < 6) ny = p.height / 2;
        setProp(clip, 'x', Math.round(nx)); setProp(clip, 'y', Math.round(ny));
      }
      changed(true);
    };
    var up = function () { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (started) changed(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function selectClips(ids) { T.selection = ids; T.render(); I.render(); drawOverlay(); }

  // ------------------------------------------------------------------ workspaces and menus
  function showWs(ws) {
    A.ws = ws;
    ['edit', 'stage', 'model'].forEach(function (w) { document.body.classList.toggle('ws-' + w, w === ws); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('on', b.dataset.ws === ws); });
    if (ws !== 'edit') PL.pause(); else { PL.fit(); T.render(); }
    if (ws === 'stage' || ws === 'model') { VT.start(); VT.renderRig(); VT.renderTracking(); VT.renderTriggerButtons(); } else VT.stop();
  }
  function closeMenus() { Array.prototype.forEach.call(document.querySelectorAll('.menu'), function (m) { m.hidden = true; }); }
  function closeSheets() { Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (s) { s.classList.remove('open'); }); }
  function menu(btn, id) {
    $(btn).onclick = function (e) { e.stopPropagation(); var m = $(id), was = m.hidden; closeMenus(); m.hidden = !was; };
  }
  function recordingChanged() {
    $('rec-screen-label').textContent = RC.screenRecording ? 'Stop recording the screen' : 'Record the screen';
    $('btn-record').classList.toggle('on', RC.screenRecording);
  }

  // ------------------------------------------------------------------ autosave
  var autosaveTimer = 0;
  function autosaveSoon() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      if (!A.dirty) return;
      var p = Object.assign({}, A.project, { embed: undefined });
      BloodFlow.storage.set('autosave', { at: Date.now(), project: JSON.parse(JSON.stringify(p)), doc: A.doc ? A.doc.name : null }).catch(function () { /* storage full: skip */ });
    }, 4000);
  }
  function offerRecovery() {
    return Promise.resolve(BloodFlow.storage.get('autosave', null)).then(function (a) {
      if (!a || !a.project || !a.project.tracks) return;
      var n = a.project.tracks.reduce(function (k, t) { return k + (t.clips || []).length; }, 0);
      if (!n) return;
      return U.modal('Continue where you left off?', [h('p', { text: '"' + a.project.title + '" was not saved (' + n + ' clips, ' + new Date(a.at).toLocaleString() + ').' })], [['discard', 'Start fresh'], ['ok', 'Continue', true]]).then(function (v) {
        if (v === 'ok') { A.setProject(P.normalize(a.project), null); A.dirty = true; title(); }
        else BloodFlow.storage.set('autosave', null);
      });
    }).catch(function () { /* nothing kept */ });
  }

  // ------------------------------------------------------------------ keys
  function onKey(e) {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || document.querySelector('.modal-back')) return;
    var mod = e.ctrlKey || e.metaKey, k = e.key;
    if (mod && k.toLowerCase() === 's') { e.preventDefault(); A.save(e.shiftKey); return; }
    if (mod && k.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
    if (A.ws !== 'edit') return;
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey ? history.redo() : history.undo()) U.status(e.shiftKey ? 'Redone' : 'Undone'); return; }
    if (mod && k.toLowerCase() === 'y') { e.preventDefault(); history.redo(); return; }
    if (mod && k.toLowerCase() === 'c') { T.copy(); return; }
    if (mod && k.toLowerCase() === 'v') { e.preventDefault(); T.paste(); return; }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); T.selectAll(); return; }
    if (mod && k.toLowerCase() === 'e') { e.preventDefault(); exportDialog(); return; }
    if (mod && k.toLowerCase() === 'i') { e.preventDefault(); importFiles(); return; }
    if (mod) return;
    if (k === ' ') { e.preventDefault(); PL.toggle(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); if (e.shiftKey) PL.seek(PL.time - 1); else PL.step(-1); }
    else if (k === 'ArrowRight') { e.preventDefault(); if (e.shiftKey) PL.seek(PL.time + 1); else PL.step(1); }
    else if (k === 'Home') PL.seek(0);
    else if (k === 'End') PL.seek(P.duration(A.project));
    else if (k === 's' || k === 'S') T.split();
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); T.remove(); }
    else if (k === 'l' || k === 'L') { PL.loop = !PL.loop; $('t-loop').classList.toggle('on', PL.loop); }
    else if (k === '+' || k === '=') T.zoomAt(1.25);
    else if (k === '-') T.zoomAt(0.8);
  }

  // ------------------------------------------------------------------ start
  function start() {
    var cfgT = {
      get: function () { return A.project; }, history: history, changed: changed,
      select: function (ids) { selectClips(ids); }, seek: function (t) { PL.seek(t); }, time: function () { return PL.time; },
      onOpenClip: function () { if (root.innerWidth < 760) $('inspector-wrap').classList.add('open'); },
      onZoom: function (pps) { $('tl-zoom').value = Math.round(Math.log(pps / 2) / Math.log(300) * 100); }
    };
    T.init(cfgT);
    I.init({ get: cfgT.get, history: history, changed: changed, time: cfgT.time, seek: cfgT.seek, relink: relink });
    PL.init($('preview'), cfgT.get);
    overlay = $('overlay');
    PL.onTime(function (t, playing) {
      T.setTime(t, playing);
      $('t-time').textContent = U.time(t, A.project.fps) + ' / ' + U.time(P.duration(A.project), A.project.fps);
      $('t-play').innerHTML = U.icon(playing ? 'pause' : 'play');
      if (!playing) I.sync();
      drawOverlay();
    });
    RC.init({ get: cfgT.get, settings: function () { return A.settings || {}; }, addDocs: function (docs) { return A.addDocs(docs); }, mediaAdded: function () { changed(); }, recordingChanged: recordingChanged });
    VT.init({
      isStage: function () { return A.ws === 'stage'; }, isModel: function () { return A.ws === 'model'; },
      modelChanged: function () { /* saved with the model */ }, modelOpened: function () { if (A.ws === 'edit') showWs('stage'); }, modelSaved: function () { /* nothing */ },
      beforeRig: function () { /* the rig is saved with the model */ }, project: cfgT.get, mediaAdded: function () { changed(); }
    });
    overlay.addEventListener('pointerdown', previewDown);
    overlay.addEventListener('wheel', function (e) {
      var sel = T.selected();
      if (sel.length !== 1 || sel[0].track.kind !== 'visual') return;
      e.preventDefault();
      var c = sel[0].clip, lt = PL.time - c.start;
      history.begin();
      setProp(c, 'scale', Math.max(0.01, R.value(c, 'scale', lt, c.scale) * Math.exp(-e.deltaY * 0.0015)));
      changed(true);
    }, { passive: false });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(drawOverlay).observe($('preview-box'));
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.onclick = function () { showWs(b.dataset.ws); }; });
    menu('btn-record', 'menu-record');
    menu('btn-file', 'menu-file');
    document.addEventListener('click', closeMenus);
    Array.prototype.forEach.call(document.querySelectorAll('[data-rec]'), function (b) {
      b.onclick = function () {
        closeMenus();
        var k = b.dataset.rec;
        (k === 'shot' ? RC.screenshot() : k === 'screen' ? RC.toggleScreen() : RC.open(k === 'voice')).catch(U.fail());
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-file]'), function (b) {
      b.onclick = function () {
        closeMenus();
        var k = b.dataset.file;
        if (k === 'new') confirmLose().then(function (ok) { if (ok) { A.setProject(newProject()); BloodFlow.storage.set('autosave', null); } });
        else if (k === 'open') openProject();
        else if (k === 'save') A.save(false);
        else if (k === 'saveas') A.save(true);
        else if (k === 'savemedia') A.save(true, true);
        else if (k === 'frame') saveFrame();
      };
    });
    $('btn-export').onclick = exportDialog;
    $('btn-undo').onclick = function () { history.undo(); };
    $('btn-redo').onclick = function () { history.redo(); };
    $('btn-import').onclick = importFiles;
    $('btn-title').onclick = function () { T.addGenerated('text'); };
    $('btn-color').onclick = function () { T.addGenerated('color'); };
    $('btn-bin').onclick = function () { $('bin').classList.toggle('open'); };
    $('btn-props').onclick = function () { $('inspector-wrap').classList.toggle('open'); };
    Array.prototype.forEach.call(document.querySelectorAll('.sheet-close'), function (b) { b.onclick = function () { $(b.dataset.sheet).classList.remove('open'); }; });
    $('t-play').onclick = function () { PL.toggle(); };
    $('t-start').onclick = function () { PL.seek(0); };
    $('t-end').onclick = function () { PL.seek(P.duration(A.project)); };
    $('t-back').onclick = function () { PL.step(-1); };
    $('t-fwd').onclick = function () { PL.step(1); };
    $('t-loop').onclick = function () { PL.loop = !PL.loop; $('t-loop').classList.toggle('on', PL.loop); };
    $('tl-add-video').onclick = function () { T.addTrack('visual'); };
    $('tl-add-audio').onclick = function () { T.addTrack('audio'); };
    $('tl-split').onclick = function () { T.split(); };
    $('tl-delete').onclick = function () { T.remove(); };
    $('tl-snap').onchange = function () { T.snap = this.checked; };
    $('tl-fit').onclick = function () { T.fit(); };
    $('tl-zoom').oninput = function () { T.pps = 2 * Math.pow(300, this.value / 100); T.render(); };
    document.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', function () { if (A.dirty) autosaveSoon(); });
    BloodFlow.files.onOpen(function (docs) {
      var proj = docs.filter(function (d) { return U.ext(d.name) === 'bmproj'; })[0];
      var model = docs.filter(function (d) { return U.ext(d.name) === 'bgmm'; })[0];
      var rest = docs.filter(function (d) { var e = U.ext(d.name); return e !== 'bmproj' && e !== 'bgmm'; });
      var job = Promise.resolve();
      if (proj) job = confirmLose().then(function (ok) { if (ok) return openProjectDoc(proj); });
      if (model) job = job.then(function () { return VT.fromDoc(model).then(function () { showWs('stage'); }); });
      if (rest.length) job = job.then(function () { return A.addDocs(rest).then(function () { showWs('edit'); }); });
      job.catch(U.fail());
    });
  }
  root.__media = { A: A, P: P, MD: MD, R: R, PL: PL, T: T, I: I, E: E, VT: VT, TR: root.BMTracking, history: history };
  BloodFlow.ready().catch(function () { return null; }).then(function () {
    return Promise.resolve(BloodFlow.settings && BloodFlow.settings.all ? BloodFlow.settings.all() : {}).catch(function () { return {}; });
  }).then(function (s) {
    A.settings = s || {};
    return MD.init();
  }).then(function () {
    A.project = newProject();
    start();
    A.setProject(A.project);
    showWs('edit');
    return offerRecovery();
  }).catch(function (e) { console.error(e); U.toast('BloodMedia could not start: ' + (e.message || e), true); });
})(typeof self !== 'undefined' ? self : this);
