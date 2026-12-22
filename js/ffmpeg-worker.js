/*!
 * BloodExtractor FFmpeg worker (a module worker; BloodReEncoder's, which hands files over by copy and has no fix for
 * DTS): runs FFmpeg 5.1, built without threads for
 * BloodFlow (lib/ffmpeg, the same build as BloodConvert's), once per job with a fresh memory.
 * Licensed GPL-2.0-only.
 *
 * Message in:  { id, args: [...], files: { name: input }, read: [names], dirs: [directories to
 *                read whole] }
 *   input = Uint8Array (written into FFmpeg's memory), or read piece by piece (js/lazyfile.js):
 *           { blob } a File or Blob, { url, size } an address that answers HTTP ranges (when it
 *           does not, the file is fetched whole first). With bmmf: layout (BMMF.matroskaLayout), the
 *           .bmmf is read as the Matroska stream FFmpeg understands (BMMF.view).
 * Messages out: { id, progress: { out_time_us, frame, fps, speed, ... } } while it runs,
 *               { id, ok: true, result: { code, log, files: { name: Uint8Array } } } at the end,
 *               { id, ok: false, error } when FFmpeg could not start.
 * FFmpeg runs synchronously inside this worker: the page keeps answering, and progress messages
 * still reach it.
 */
import FFmpeg from '../lib/ffmpeg/ffmpeg-core.js';
import './lazyfile.js';
import './ffmpeg-fix.js';
import '../lib/fflate.js';
import '../lib/ebml.js';
import '../lib/bmmf.js';

const LazyFile = self.LazyFile;
let wasmP = null;
function wasm() {
  if (!wasmP) {
    wasmP = fetch(new URL('../lib/ffmpeg/ffmpeg-core.wasm', import.meta.url)).then((r) => {
      if (!r.ok) throw new Error('FFmpeg is missing from the module (' + r.status + ')');
      return r.arrayBuffer();
    }).then((ab) => {
      self.FFmpegFix.dtsBass(new Uint8Array(ab));
      return WebAssembly.compile(ab);
    });
    wasmP.catch(() => { wasmP = null; });
  }
  return wasmP;
}

const MAX_LOG = 400000;

function mkdirs(FS, path) {
  const parts = path.split('/').slice(0, -1);
  let cur = '';
  for (const p of parts) {
    if (!p) continue;
    cur += '/' + p;
    try { FS.mkdir(cur); } catch (e) { /* there already */ }
  }
}

/** Every input as bytes or as a source read in pieces. */
async function sources(files) {
  const out = {};
  for (const [name, f] of Object.entries(files || {})) {
    if (f instanceof Uint8Array) out[name] = f;
    else if (f && f.bmmf) {
      const src = await sources({ s: f.parts ? { parts: f.parts } : f.blob ? { blob: f.blob } : { url: f.url, size: f.size } });
      const view = self.BMMF.view(f.bmmf, (a, b) => src.s.read(a, b));
      out[name] = { size: view.size, read: (a, b) => view.readSync(a, b) };
    }
    else if (f && f.parts) {
      // a file cut into parts: each part as a source, read in order as one
      const each = await sources(Object.fromEntries(f.parts.map((p, i) => ['p' + i, p])));
      out[name] = LazyFile.partsSource(f.parts.map((p, i) => each['p' + i]));
    }
    else if (f && f.blob) out[name] = LazyFile.blobSource(f.blob);
    else if (f && f.url) {
      try { out[name] = LazyFile.urlSource(f.url, f.size || 0); } catch (e) {
        // no ranges here: the whole file once (a Blob, which the browser may keep on disk)
        const r = await fetch(f.url);
        if (!r.ok && r.status !== 0) throw new Error('Cannot read ' + name + ' (' + r.status + ')');
        out[name] = LazyFile.blobSource(await r.blob());
      }
    } else throw new Error('Nothing to read for ' + name);
  }
  return out;
}

/**
 * A file FFmpeg wrote, without copying it: its own array, whose memory ends with this job anyway (big videos would
 * need twice their size otherwise). Small files may be kept in another form: those are read the usual way.
 */
function written(FS, name) {
  const node = FS.lookupPath(name).node, c = node.contents;
  return c instanceof Uint8Array && c.length > 1 << 20 && c.byteOffset === 0 ? c.subarray(0, node.usedBytes) : FS.readFile(name);
}

function run(job) {
  return Promise.all([wasm(), sources(job.files)]).then(([mod, inputs]) => new Promise((resolve, reject) => {
    let log = '', progress = {}, ff = null, last = 0;
    const collect = (code) => {
      const files = {};
      for (const name of job.read || []) {
        try { files[name] = written(ff.FS, name); } catch (e) { /* not written */ }
      }
      for (const dir of job.dirs || []) {
        let names = [];
        try { names = ff.FS.readdir(dir).filter((n) => n !== '.' && n !== '..'); } catch (e) { /* none */ }
        names.sort();
        for (const n of names) {
          try { files[dir + '/' + n] = ff.FS.readFile(dir + '/' + n); } catch (e) { /* skip */ }
        }
      }
      return { code, log, files };
    };
    FFmpeg({
      instantiateWasm(imports, ok) {
        WebAssembly.instantiate(mod, imports).then((inst) => ok(inst, mod), reject);
        return {};
      },
      print(s) {
        // -progress pipe:1 writes key=value lines; "progress=continue|end" closes a block
        const m = /^(\w+)=(.*)$/.exec(s);
        if (!m) { log += s + '\n'; return; }
        progress[m[1]] = m[2];
        if (m[1] === 'progress') {
          const now = Date.now();
          if (now - last > 200 || m[2] === 'end') { postMessage({ id: job.id, progress }); last = now; }
          progress = {};
        }
      },
      printErr(s) {
        log += s + '\n';
        if (log.length > MAX_LOG) log = log.slice(0, 20000) + '\n…\n' + log.slice(-MAX_LOG / 2);
      },
      stdin() { return null; },
      onExit(code) {
        try { resolve(collect(code)); } catch (e) { reject(e); }
      },
      onAbort(reason) { reject(new Error('FFmpeg stopped: ' + reason)); },
    }).then((m) => {
      ff = m;
      for (const [name, input] of Object.entries(inputs)) {
        mkdirs(m.FS, name);
        if (input instanceof Uint8Array) m.FS.writeFile(name, input);
        else LazyFile.mount(m.FS, name, input);
      }
      for (const dir of job.dirs || []) { try { m.FS.mkdir(dir); } catch (e) { /* there */ } }
      try { m.callMain(job.args); } catch (e) { if (!(e && e.name === 'ExitStatus')) reject(e); }
    }, reject);
  }));
}

self.onmessage = (e) => {
  const job = e.data || {};
  run(job).then((result) => {
    const transfer = Object.values(result.files).map((b) => b.buffer);
    postMessage({ id: job.id, ok: true, result }, transfer);
  }, (err) => {
    postMessage({ id: job.id, ok: false, error: String((err && err.message) || err) });
  });
};
