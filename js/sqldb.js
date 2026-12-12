// BloodTranslate: read-only SQLite (wa-sqlite, built with FTS5) over databases stored as
// numbered chunk files in the module's files. Pages are fetched with HTTP ranges in 64 KB
// blocks and kept in a small cache, so multi-GB dictionaries open instantly and use little
// memory. GPL-2.0-only.
import SQLiteESMFactory from '../vendor/wa-sqlite/wa-sqlite-async.mjs';
import * as SQLite from '../vendor/wa-sqlite/sqlite-api.js';
import { FacadeVFS } from '../vendor/wa-sqlite/FacadeVFS.js';
import * as VFS from '../vendor/wa-sqlite/VFS.js';

const BLOCK = 64 * 1024;
const CACHE_BLOCKS = 768; // 48 MB

/**
 * A file = { size, chunkSize, read(chunk, start, end) -> Promise<ArrayBuffer> } where end is
 * exclusive and the range stays inside one chunk.
 */
class ChunkVFS extends FacadeVFS {
  constructor(module) {
    super('bf-chunks', module);
    this.files = new Map(); // name -> file
    this.open = new Map(); // fileId -> { name, file }
    this.cache = new Map(); // `${name}:${block}` -> Uint8Array (insertion order = LRU)
    this.pending = new Map();
  }
  addFile(name, file) { this.files.set(name, file); this.dropCache(name); }
  removeFile(name) { this.files.delete(name); this.dropCache(name); }
  dropCache(name) { for (const k of [...this.cache.keys()]) if (k.startsWith(name + ':')) this.cache.delete(k); }

  jOpen(name, fileId, flags, pOutFlags) {
    const file = name && this.files.get(name);
    if (!file) return VFS.SQLITE_CANTOPEN;
    this.open.set(fileId, { name, file });
    pOutFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true);
    return VFS.SQLITE_OK;
  }
  jClose(fileId) { this.open.delete(fileId); return VFS.SQLITE_OK; }
  jAccess(name, flags, pResOut) { pResOut.setInt32(0, this.files.has(name) ? 1 : 0, true); return VFS.SQLITE_OK; }
  jFileSize(fileId, pSize64) {
    const o = this.open.get(fileId);
    pSize64.setBigInt64(0, BigInt(o ? o.file.size : 0), true);
    return VFS.SQLITE_OK;
  }
  jLock() { return VFS.SQLITE_OK; }
  jUnlock() { return VFS.SQLITE_OK; }
  jCheckReservedLock(fileId, pResOut) { pResOut.setInt32(0, 0, true); return VFS.SQLITE_OK; }
  jSectorSize() { return 4096; }
  jDeviceCharacteristics() { return VFS.SQLITE_IOCAP_IMMUTABLE; }
  jWrite() { return VFS.SQLITE_READONLY; }
  jTruncate() { return VFS.SQLITE_READONLY; }
  jSync() { return VFS.SQLITE_OK; }

  async block(name, file, b) {
    const key = `${name}:${b}`;
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit; }
    if (this.pending.has(key)) return this.pending.get(key);
    const p = (async () => {
      const start = b * BLOCK, end = Math.min(file.size, start + BLOCK);
      const chunk = Math.floor(start / file.chunkSize), cs = chunk * file.chunkSize;
      const buf = new Uint8Array(await file.read(chunk, start - cs, end - cs));
      this.cache.set(key, buf);
      while (this.cache.size > CACHE_BLOCKS) this.cache.delete(this.cache.keys().next().value);
      return buf;
    })();
    this.pending.set(key, p);
    try { return await p; } finally { this.pending.delete(key); }
  }

  async jRead(fileId, pData, iOffset) {
    const o = this.open.get(fileId);
    if (!o) return VFS.SQLITE_IOERR;
    try {
      const size = o.file.size, want = pData.byteLength;
      let done = 0;
      while (done < want) {
        const pos = iOffset + done;
        if (pos >= size) break;
        const b = Math.floor(pos / BLOCK), buf = await this.block(o.name, o.file, b);
        const from = pos - b * BLOCK, n = Math.min(want - done, buf.byteLength - from);
        if (n <= 0) break;
        pData.set(buf.subarray(from, from + n), done);
        done += n;
      }
      if (done < want) { pData.fill(0, done); return VFS.SQLITE_IOERR_SHORT_READ; }
      return VFS.SQLITE_OK;
    } catch (e) {
      console.error('BloodTranslate: reading a dictionary failed', e);
      return VFS.SQLITE_IOERR;
    }
  }
}

let engine = null;
/** The SQLite engine (loaded once). wasmBinary for tests outside a browser. */
export async function sqliteEngine(opts = {}) {
  if (engine) return engine;
  engine = (async () => {
    const module = await SQLiteESMFactory(opts.wasmBinary ? { wasmBinary: opts.wasmBinary } : undefined);
    const sqlite3 = SQLite.Factory(module);
    const vfs = new ChunkVFS(module);
    if (vfs.isReady) await vfs.isReady();
    sqlite3.vfs_register(vfs, false);
    return { sqlite3, vfs };
  })();
  return engine;
}

// wa-sqlite's asynchronous build runs one call at a time: every use goes through this queue
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

export class Db {
  static async open(name, file, opts) {
    const { sqlite3, vfs } = await sqliteEngine(opts);
    vfs.addFile(name, file);
    const d = new Db();
    d.name = name;
    d.sqlite3 = sqlite3;
    d.vfs = vfs;
    d.db = await serial(() => sqlite3.open_v2(name, SQLite.SQLITE_OPEN_READONLY, 'bf-chunks'));
    await serial(() => sqlite3.exec(d.db, 'PRAGMA temp_store = MEMORY; PRAGMA cache_size = -8000;'));
    return d;
  }

  /** Rows as objects. */
  query(sql, params = []) {
    return serial(async () => {
      const rows = [];
      for await (const stmt of this.sqlite3.statements(this.db, sql)) {
        if (params.length) this.sqlite3.bind_collection(stmt, params);
        const cols = this.sqlite3.column_names(stmt);
        while ((await this.sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
          const r = this.sqlite3.row(stmt), o = {};
          for (let i = 0; i < cols.length; i++) o[cols[i]] = r[i];
          rows.push(o);
        }
      }
      return rows;
    });
  }

  async close() {
    if (!this.db) return;
    const db = this.db;
    this.db = null;
    await serial(() => this.sqlite3.close(db));
    this.vfs.removeFile(this.name);
  }
}
