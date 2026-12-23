/*!
 * BloodCraft network: the one place that talks to the outside. At most six requests at a time, asks
 * again when a server says "slow down", reads parts of files, and keeps lists for use without a
 * network. Licensed GPL-2.0-only.
 *
 *   Net.create({ fetch, app, whole, wait }) -> net
 *       fetch   the page's fetch; app(url, { method, body, headers }) BloodFlow's net.fetch, used for
 *               json and text when there; whole(url, headers) -> Promise<Uint8Array> a file fetched by the
 *               app, for servers the page may not read; wait(ms) for tests
 *   net.json(url, { method, body, headers }), net.text(url, ...) -> Promise
 *   net.range(url, { headers, size }) -> Promise<{ size, read(from, to) -> Promise<Uint8Array> }>
 *       reads only what is asked for; size as the site tells it, when it does
 *   Net.kept(store, key, load, maxAge, { now }) -> Promise<{ value, from: 'net' | 'kept', at, error }>
 *       the saved copy while it is younger than maxAge, and whenever loading fails (error says why);
 *       store = { get(key), set(key, value) }
 *   Errors are NetError: { message, url, status (of the answer) or offline: true }
 */
(function (root) {
  'use strict';
  const N = {}, AT_ONCE = 6, WAITS = [5000, 20000], TAIL = 65536;

  class NetError extends Error {
    constructor(message, url, more) { super(message); this.name = 'NetError'; this.url = url; Object.assign(this, more); }
  }
  N.Error = NetError;
  function host(url) { try { return new URL(url).hostname; } catch (e) { return String(url); } }

  N.create = function (opts) {
    const wait = opts.wait || ((ms) => new Promise((ok) => setTimeout(ok, ms)));
    let running = 0;
    const queue = [];
    /** Runs fn when fewer than six are running. */
    async function slot(fn) {
      if (running >= AT_ONCE) await new Promise((ok) => queue.push(ok));
      else running++;
      try { return await fn(); } finally {
        const next = queue.shift(); // the place goes on to the next one
        if (next) next(); else running--;
      }
    }
    const offline = (url) => new NetError(`No connection to ${host(url)}`, url, { offline: true });

    /** ask() -> { status, reset (seconds) }; asked again after "slow down", at most twice. */
    async function patient(url, ask) {
      for (let n = 0; ; n++) {
        let a;
        try { a = await slot(ask); } catch (e) { throw e instanceof NetError ? e : offline(url); }
        if (a.status === 429 && n < WAITS.length) { await wait(a.reset ? a.reset * 1000 : WAITS[n]); continue; }
        if (a.status < 200 || a.status > 299) throw new NetError(`${host(url)} answered with error ${a.status}`, url, { status: a.status });
        return a;
      }
    }
    const reset = (r) => Math.min(60, Number(r.headers.get('x-ratelimit-reset') || r.headers.get('retry-after')) || 0);

    async function text(url, o) {
      const q = { method: (o && o.method) || 'GET', body: o && o.body, headers: (o && o.headers) || {} };
      const a = await patient(url, async () => {
        if (opts.app) { const r = await opts.app(url, q); return { status: r.status, body: r.body }; }
        const r = await opts.fetch(url, q);
        return { status: r.status, reset: reset(r), body: await r.text() };
      });
      return a.body;
    }
    async function json(url, o) {
      const t = await text(url, o);
      try { return JSON.parse(t); } catch (e) { throw new NetError(`${host(url)} gave an answer BloodCraft does not understand`, url, {}); }
    }

    /** One request for a part: { from, bytes, size }. */
    async function part(url, range, headers) {
      const a = await patient(url, async () => {
        const r = await opts.fetch(url, { method: 'GET', headers: Object.assign({}, headers, { Range: range }) });
        const bytes = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
        const m = r.status === 206 ? /bytes (\d+)-\d+\/(\d+)/.exec(r.headers.get('content-range') || '') : null;
        return { status: r.status, reset: reset(r), bytes, from: m ? +m[1] : 0, size: m ? +m[2] : bytes ? bytes.length : 0 };
      });
      return a;
    }
    /** The end of the file (with the zip's list of contents) comes first. Exact places only: Modrinth's server
     *  refuses to be asked for "the last n bytes". */
    async function end(url, headers, size) {
      if (size) {
        const from = Math.max(0, size - TAIL);
        try {
          const got = await part(url, `bytes=${from}-${size - 1}`, headers);
          if (got.size === got.from + got.bytes.length) return got;
          size = got.size;
        } catch (e) { if (e.status !== 416) throw e; size = 0; /* the file is smaller than we were told */ }
      }
      if (!size) {
        const head = await part(url, `bytes=0-${TAIL - 1}`, headers);
        if (head.size === head.from + head.bytes.length) return head;
        size = head.size;
      }
      return part(url, `bytes=${Math.max(0, size - TAIL)}-${size - 1}`, headers);
    }
    async function range(url, o) {
      const headers = (o && o.headers) || {};
      let have;
      try { have = await end(url, headers, (o && o.size) || 0); } catch (e) {
        if (!e.offline || !opts.whole) throw e;
        let bytes;
        try { bytes = await slot(() => opts.whole(url, headers)); } catch (err) { throw err instanceof NetError ? err : offline(url); }
        have = { from: 0, bytes, size: bytes.length };
      }
      return {
        size: have.size,
        async read(from, to) {
          to = Math.min(to, have.size);
          if (from >= to) return new Uint8Array(0);
          if (from >= have.from) return have.bytes.slice(from - have.from, to - have.from);
          const got = (await part(url, `bytes=${from}-${to - 1}`, headers)).bytes;
          if (got.length !== to - from) throw new NetError(`${host(url)} sent ${got.length} bytes instead of ${to - from}`, url, {});
          return got;
        },
      };
    }
    return { json, text, range };
  };

  N.kept = async function (store, key, load, maxAge, opts) {
    const now = (opts && opts.now) || Date.now;
    const old = await Promise.resolve(store.get(key)).catch(() => undefined);
    if (old && now() - old.at < maxAge && old.at <= now()) return { value: old.value, from: 'kept', at: old.at };
    let value;
    try { value = await load(); } catch (error) {
      if (!old) throw error;
      return { value: old.value, from: 'kept', at: old.at, error };
    }
    const at = now();
    await Promise.resolve(store.set(key, { at, value })).catch(() => { /* asked for again next time */ });
    return { value, from: 'net', at };
  };

  root.Net = N;
})(typeof self !== 'undefined' ? self : globalThis);
