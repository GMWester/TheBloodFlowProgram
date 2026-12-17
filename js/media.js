/*!
 * BloodMedia media: importing files into a project, finding them again later, probing them
 * (length, size), thumbnails, decoded sound and waveforms, drawings and 3D models.
 *
 * Files on a computer are remembered where they are (BloodFlow 1.2.1+, files.remember) and
 * found again by their path; everything else (phones, recordings, older BloodFlow) is copied
 * into BloodMedia's own files as media/<id>.<ext>.
 * Licensed GPL-2.0-only.
 */
(function (root) {
  'use strict';
  var U = root.BMU;
  var MD = { docs: {}, resolved: {}, drawings: {}, docs2d: {}, models: {}, buffers: {}, thumbs: {}, peaks: {}, app: {} };
  var VIDEO = { mp4: 1, m4v: 1, mov: 1, qt: 1, webm: 1, mkv: 1, avi: 1, ogv: 1, '3gp': 1, wmv: 1, flv: 1, mpg: 1, mpeg: 1, m2ts: 1, mts: 1 };
  var AUDIO = { mp3: 1, m4a: 1, aac: 1, ogg: 1, oga: 1, opus: 1, wav: 1, flac: 1, weba: 1, wma: 1, aif: 1, aiff: 1, amr: 1, caf: 1 };
  var IMAGE = { png: 1, apng: 1, jpg: 1, jpeg: 1, jfif: 1, gif: 1, webp: 1, bmp: 1, ico: 1, svg: 1, avif: 1 };
  MD.MIME = { bmmf: 'application/x-bmmf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bgsi: 'image/x-bgsi', bgmm: 'model/x-bgmm', glb: 'model/gltf-binary' };

  /** video | audio | image | drawing | model, or null for files BloodMedia cannot use. */
  MD.typeOf = function (name, kind) {
    var e = U.ext(name);
    if (e === 'bgsi') return 'drawing';
    // Blood Media Multi Files: a video, or sound alone (found out when it is read)
    if (e === 'bmmf') return kind === 'audio' ? 'audio' : 'video';
    if (e === 'bgmm' || (root.Model3D && root.Model3D.handles(e))) return 'model';
    if (VIDEO[e] || kind === 'video') return 'video';
    if (AUDIO[e] || kind === 'audio') return 'audio';
    if (IMAGE[e] || kind === 'image') return 'image';
    return null;
  };
  MD.init = function () {
    return Promise.resolve(BloodFlow.app ? BloodFlow.app() : {}).catch(function () { return {}; }).then(function (a) { MD.app = a || {}; });
  };
  var remembered = null;
  function rememberedDocs() {
    if (!remembered) {
      remembered = Promise.resolve(BloodFlow.files.remembered ? BloodFlow.files.remembered() : []).catch(function () { return []; }).then(function (list) {
        var map = {};
        (list || []).forEach(function (d) { if (d.path) map[d.path] = d; });
        return map;
      });
    }
    return remembered;
  }

  /** Add documents to a project: Promise<[media]> (in the order given; unusable files skipped). */
  MD.importDocs = function (project, docs, onEach) {
    var out = [];
    return docs.reduce(function (p, d) {
      return p.then(function () {
        var type = MD.typeOf(d.name, d.kind);
        if (!type || d.folder) { U.toast(d.name + ': BloodMedia cannot use this kind of file', true); return; }
        var id = U.uid('m'), ext = U.ext(d.name), media = { id: id, name: d.name, type: type, ext: ext, size: d.size || 0, duration: 0, width: 0, height: 0, hasAudio: type === 'video' || type === 'audio' };
        var keep;
        if (d.path && !MD.app.mobile && BloodFlow.files.remember && !/^dev-/.test(d.token)) {
          media.src = { kind: 'doc', path: d.path, name: d.name };
          MD.docs[d.path] = d;
          keep = BloodFlow.files.remember(d).catch(function () { /* this session only */ });
        } else if (/^dev-/.test(d.token)) {
          // opened in a plain browser (development): this session only
          media.src = { kind: 'session', token: d.token };
          MD.docs[d.token] = d;
          keep = Promise.resolve();
        } else {
          media.src = { kind: 'file', name: 'media/' + id + '.' + ext };
          keep = BloodFlow.files.keep(d, media.src.name);
        }
        return keep.then(function () { return MD.probe(media); }).then(function () {
          project.media.push(media);
          out.push(media);
          if (onEach) onEach(media);
        }).catch(function (e) { U.toast(d.name + ': ' + (e.message || e), true); });
      });
    }, Promise.resolve()).then(function () { return out; });
  };
  /** Add bytes (a recording) as media kept in BloodMedia's files: Promise<media> */
  MD.addBytes = function (project, bytes, name, type) {
    var id = U.uid('m'), ext = U.ext(name), media = { id: id, name: name, type: type, ext: ext, size: bytes.byteLength || bytes.length || 0, duration: 0, width: 0, height: 0, hasAudio: type !== 'image', src: { kind: 'file', name: 'media/' + id + '.' + ext } };
    return BloodFlow.files.write(media.src.name, bytes).then(function () { return MD.probe(media); }).then(function () { project.media.push(media); return media; });
  };
  /** Embedded media of an opened project file become files: Promise */
  MD.unpack = function (project) {
    if (!project.embed) return Promise.resolve();
    var ids = Object.keys(project.embed);
    return ids.reduce(function (p, id) {
      return p.then(function () {
        var m = root.BMProject.media(project, id), e = project.embed[id];
        if (!m || !e || !e.bytes) return;
        var name = 'media/' + id + '.' + (m.ext || 'bin');
        return BloodFlow.files.write(name, e.bytes).then(function () { m.src = { kind: 'file', name: name }; delete MD.resolved[id]; });
      });
    }, Promise.resolve()).then(function () { delete project.embed; });
  };
  /** Copies of every media file, for saving a project together with its media: Promise<{id: {bytes, mime}}> */
  MD.pack = function (project, onProgress) {
    var out = {}, i = 0;
    return project.media.reduce(function (p, m) {
      return p.then(function () { return MD.resolve(m); }).then(function (r) { return U.fetchBytes(r.url); }).then(function (ab) {
        out[m.id] = { bytes: new Uint8Array(ab), mime: MD.MIME[m.ext] || 'application/octet-stream' };
        if (onProgress) onProgress(++i / project.media.length);
      });
    }, Promise.resolve()).then(function () { return out; });
  };

  /** Where a media file can be read: Promise<{ url, stream }> (stream: for <video>/<audio>). */
  MD.resolve = function (m) {
    if (MD.resolved[m.id]) return MD.resolved[m.id];
    var p;
    var src = m.src || {};
    if (src.kind === 'file') {
      // a document for the file gives Linux an address its media player can read (1.2.1+)
      var plain = BloodFlow.files.url(src.name);
      p = (m.type === 'video' || m.type === 'audio') && BloodFlow.files.share ? Promise.resolve(BloodFlow.files.share(src.name)).then(function (d) { return { url: d.url || plain, stream: d.stream || plain }; }, function () { return { url: plain, stream: plain }; }) : Promise.resolve({ url: plain, stream: plain });
    } else if (src.kind === 'doc' || src.kind === 'session') {
      var key = src.kind === 'doc' ? src.path : src.token;
      p = (MD.docs[key] ? Promise.resolve(MD.docs[key]) : rememberedDocs().then(function (map) { return map[key]; })).then(function (d) {
        if (!d) throw Object.assign(new Error(m.name + ' is missing: it was moved, renamed or is on a drive that is not connected'), { missing: true });
        MD.docs[key] = d;
        return { url: d.url, stream: d.stream || d.url };
      });
    } else p = Promise.reject(new Error('Unknown media location'));
    // a .bmmf plays from a copy with the same coded data in a container the web view plays
    if (m.ext === 'bmmf' && root.BMRec) {
      p = p.then(function (r) {
        return U.fetchBytes(r.url).then(function (ab) { return root.BMRec.playable(new Uint8Array(ab)); }).then(function (pl) {
          return { url: r.url, stream: URL.createObjectURL(pl.blob), playable: pl };
        });
      });
    }
    MD.resolved[m.id] = p;
    p.catch(function () { delete MD.resolved[m.id]; });
    return p;
  };
  /** Point a missing media file at a newly picked document. */
  MD.relink = function (m, d) {
    delete MD.resolved[m.id];
    if (d.path && !MD.app.mobile && BloodFlow.files.remember) {
      m.src = { kind: 'doc', path: d.path, name: d.name };
      MD.docs[d.path] = d;
      return Promise.resolve(BloodFlow.files.remember(d)).catch(function () { /* session */ });
    }
    m.src = { kind: 'file', name: 'media/' + m.id + '.' + U.ext(d.name) };
    return BloodFlow.files.keep(d, m.src.name);
  };

  function waitMedia(el, url) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('Timed out reading ' + url)); }, 20000);
      el.onloadedmetadata = function () { clearTimeout(t); resolve(el); };
      el.onerror = function () { clearTimeout(t); reject(new Error('This file cannot be played on this device')); };
      el.preload = 'metadata';
      el.src = url;
    });
  }
  /** BloodFlow 1.2.0 on Linux plays media only from memory: a Blob URL for this media. */
  var blobs = {};
  MD.blobUrl = function (m) {
    if (!blobs[m.id]) blobs[m.id] = MD.resolve(m).then(function (r) { return fetch(r.url); }).then(function (r) { return r.blob(); }).then(function (b) { return URL.createObjectURL(b); });
    return blobs[m.id];
  };
  /** A media element (video/audio) that has loaded this media: Promise<element> */
  MD.element = function (m, kind) {
    var el = U.attach(document.createElement(kind || (m.type === 'audio' ? 'audio' : 'video')));
    el.crossOrigin = 'anonymous';
    el.playsInline = true;
    el.preload = 'auto';
    return MD.resolve(m).then(function (r) {
      return waitMedia(el, r.stream).catch(function (e) {
        if (r.stream !== r.url || /^(blob|data|https?):/.test(r.url) || m.size > 1.5e9) throw e;
        return MD.blobUrl(m).then(function (u) { return waitMedia(el, u); });
      });
    });
  };
  /** Length, picture size and the loaded drawing/model of a media file: Promise */
  MD.probe = function (m) {
    return MD.resolve(m).then(function (r) {
      if (r.playable) {
        // what the .bmmf holds decides whether it is a video or sound
        m.type = r.playable.width ? 'video' : 'audio';
        m.hasAudio = r.playable.hasAudio;
      }
      if (m.type === 'video' || m.type === 'audio') {
        return MD.element(m).then(function (el) {
          m.duration = isFinite(el.duration) ? el.duration : 0;
          if (m.type === 'video') { m.width = el.videoWidth; m.height = el.videoHeight; }
          el.removeAttribute('src'); el.load(); U.detach(el);
        });
      }
      if (m.type === 'image') return U.loadImage(r.url).then(function (im) { m.width = im.naturalWidth || 512; m.height = im.naturalHeight || 512; MD.images[m.id] = im; });
      if (m.type === 'drawing') return MD.drawing(m).then(function (doc) { m.width = doc.canvas.width; m.height = doc.canvas.height; });
      if (m.type === 'model') {
        return MD.model(m).then(function (res) {
          if (res.doc2d) { m.type = 'drawing'; m.model2d = true; m.width = res.doc2d.canvas.width; m.height = res.doc2d.canvas.height; return; }
          m.width = m.width || 1024; m.height = m.height || 1024;
          m.clips = (res.animations || []).map(function (a) { return a.name || 'Animation'; });
          m.morphs = morphNames(res.object);
          if (res.animations && res.animations.length) m.duration = Math.max.apply(null, res.animations.map(function (a) { return a.duration || 0; }));
        });
      }
    });
  };
  MD.images = {};
  MD.image = function (m) { return MD.images[m.id] ? Promise.resolve(MD.images[m.id]) : MD.resolve(m).then(function (r) { return U.loadImage(r.url); }).then(function (im) { MD.images[m.id] = im; return im; }); };
  /** The document of a drawing (.bgsi, or a 2D .bgmm model): Promise<doc> */
  MD.drawing = function (m) {
    if (MD.drawings[m.id]) return MD.drawings[m.id];
    var p = MD.resolve(m).then(function (r) { return U.fetchBytes(r.url); }).then(function (ab) {
      var bytes = new Uint8Array(ab);
      if (m.ext === 'bgmm') { var o = root.BGMM.load(bytes); if (!o.model.doc2d) throw new Error('This model is 3D'); return o.model.doc2d; }
      // big converted pictures are unpacked in a worker
      return root.BGSI.loadAsync ? root.BGSI.loadAsync(bytes).then(function (o2) { return o2.doc; }) : root.BGSI.load(bytes).doc;
    }).then(function (doc) {
      MD.docs2d[m.id] = doc;
      return doc;
    });
    MD.drawings[m.id] = p;
    p.catch(function () { delete MD.drawings[m.id]; });
    return p;
  };
  function morphNames(object) {
    var names = {};
    object.traverse(function (o) { if (o.morphTargetDictionary) Object.keys(o.morphTargetDictionary).forEach(function (n) { names[n] = 1; }); });
    return Object.keys(names);
  }
  /** A loaded 3D model { object, animations, info } or { doc2d } for 2D .bgmm models: Promise */
  MD.model = function (m) {
    if (MD.models[m.id]) return MD.models[m.id];
    var p = MD.resolve(m).then(function (r) {
      return root.Model3D.load(m.ext, r.url).catch(function (e) {
        if (e && e.model2d) { MD.docs2d[m.id] = e.model2d.doc2d; MD.drawings[m.id] = Promise.resolve(e.model2d.doc2d); return { doc2d: e.model2d.doc2d, model: e.model2d }; }
        throw e;
      });
    });
    MD.models[m.id] = p;
    p.catch(function () { delete MD.models[m.id]; });
    return p;
  };

  // ------------------------------------------------------------------ sound
  var actx = null;
  function audioContext() { if (!actx) actx = new (root.AudioContext || root.webkitAudioContext)(); return actx; }
  /** Decoded sound of a video or audio file: Promise<AudioBuffer|null> (null: no sound). */
  MD.audioBuffer = function (m) {
    if (MD.buffers[m.id]) return MD.buffers[m.id];
    var p = MD.resolve(m).then(function (r) { return U.fetchBytes(r.playable ? r.stream : r.url); }).then(function (ab) {
      return new Promise(function (resolve) {
        var done = false, ok = function (b) { if (!done) { done = true; resolve(b); } };
        try {
          var q = audioContext().decodeAudioData(ab, ok, function () { ok(null); });
          if (q && q.then) q.then(ok, function () { ok(null); });
        } catch (e) { ok(null); }
      });
    }).then(function (buf) { m.hasAudio = !!buf; return buf; });
    MD.buffers[m.id] = p;
    return p;
  };
  /** Loudness peaks (0..1) for a waveform: Promise<Float32Array> (n per second of sound). */
  MD.peaks = function (m) {
    if (MD.peaks[m.id]) return MD.peaks[m.id];
    var p = MD.audioBuffer(m).then(function (buf) {
      if (!buf) return null;
      var perSec = 50, n = Math.max(1, Math.ceil(buf.duration * perSec)), out = new Float32Array(n), step = buf.sampleRate / perSec;
      var chs = []; for (var c = 0; c < Math.min(2, buf.numberOfChannels); c++) chs.push(buf.getChannelData(c));
      for (var i = 0; i < n; i++) {
        var a = Math.floor(i * step), b = Math.min(chs[0].length, Math.floor((i + 1) * step)), mx = 0;
        for (var k = a; k < b; k += 4) for (var j = 0; j < chs.length; j++) { var v = Math.abs(chs[j][k]); if (v > mx) mx = v; }
        out[i] = mx;
      }
      return out;
    });
    MD.peaks[m.id] = p;
    return p;
  };

  // ------------------------------------------------------------------ thumbnails
  /** A small picture of the media (data URL): Promise<string|null> */
  MD.thumb = function (m) {
    if (MD.thumbs[m.id]) return MD.thumbs[m.id];
    var size = 160, c = document.createElement('canvas'), x = c.getContext('2d');
    var fit = function (w, h) { var s = Math.min(size / w, size / h, 1); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s)); return s; };
    var p;
    if (m.type === 'video') {
      p = MD.element(m).then(function (v) {
        return new Promise(function (resolve) {
          var t = setTimeout(function () { resolve(null); }, 10000);
          v.onseeked = function () { clearTimeout(t); fit(v.videoWidth || 160, v.videoHeight || 90); x.drawImage(v, 0, 0, c.width, c.height); v.removeAttribute('src'); v.load(); U.detach(v); resolve(c.toDataURL('image/jpeg', 0.8)); };
          v.currentTime = Math.min(1, (v.duration || 0) / 3);
        });
      });
    } else if (m.type === 'image') {
      p = MD.image(m).then(function (im) { fit(im.naturalWidth || 160, im.naturalHeight || 160); x.drawImage(im, 0, 0, c.width, c.height); return c.toDataURL('image/png'); });
    } else if (m.type === 'drawing') {
      p = MD.drawing(m).then(function (doc) { var s = fit(doc.canvas.width, doc.canvas.height); x.scale(s, s); root.BGSI.render(x, doc, { scale: s }); return c.toDataURL('image/png'); });
    } else if (m.type === 'model') {
      p = MD.model(m).then(function (res) { return root.Model3D.thumbnail(res, size); }).then(function (b) { return b ? new Promise(function (r) { var fr = new FileReader(); fr.onload = function () { r(fr.result); }; fr.readAsDataURL(b); }) : null; });
    } else if (m.type === 'audio') {
      p = MD.peaks(m).then(function (pk) {
        if (!pk) return null;
        c.width = size; c.height = 60;
        x.fillStyle = '#7fd1ff';
        for (var i = 0; i < size; i++) { var v = pk[Math.floor(i / size * pk.length)] || 0, hh = Math.max(1, v * 28); x.fillRect(i, 30 - hh, 1, hh * 2); }
        return c.toDataURL('image/png');
      });
    } else p = Promise.resolve(null);
    p = p.catch(function () { return null; });
    MD.thumbs[m.id] = p;
    return p;
  };
  root.BMMedia = MD;
})(typeof self !== 'undefined' ? self : this);
