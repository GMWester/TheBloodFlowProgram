/*!
 * BloodReEncoder FFmpeg worker (a module worker): runs FFmpeg 5.1, built without threads for
 * BloodFlow (lib/ffmpeg, the same build as BloodConvert's), once per job with a fresh memory.
 * Licensed GPL-2.0-only.
 *
 * Message in:  { id, args: [...], files: { name: Uint8Array }, read: [names], dirs: [directories to
 *                read whole], keep: [names to read even when FFmpeg failed] }
 * Messages out: { id, progress: { out_time_us, frame, fps, speed, ... } } while it runs,
 *               { id, ok: true, result: { code, log, files: { name: Uint8Array } } } at the end,
 *               { id, ok: false, error } when FFmpeg could not start.
 * FFmpeg runs synchronously inside this worker: the page keeps answering, and progress messages
 * still reach it.
 */
import FFmpeg from '../lib/ffmpeg/ffmpeg-core.js';

let wasmP = null;
function wasm() {
  if (!wasmP) {
    wasmP = fetch(new URL('../lib/ffmpeg/ffmpeg-core.wasm', import.meta.url)).then((r) => {
      if (!r.ok) throw new Error('FFmpeg is missing from the module (' + r.status + ')');
      return r.arrayBuffer();
    }).then((ab) => WebAssembly.compile(ab));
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

function run(job) {
  return wasm().then((mod) => new Promise((resolve, reject) => {
    let log = '', progress = {}, ff = null, last = 0;
    const collect = (code) => {
      const files = {};
      for (const name of job.read || []) {
        try { files[name] = ff.FS.readFile(name); } catch (e) { /* not written */ }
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
      for (const [name, bytes] of Object.entries(job.files || {})) {
        mkdirs(m.FS, name);
        m.FS.writeFile(name, bytes);
      }
      for (const dir of job.dirs || []) { try { m.FS.mkdir(dir); } catch (e) { /* there */ } }
      try { m.callMain(job.args); } catch (e) { reject(e); }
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
