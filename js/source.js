/*!
 * BloodCraft sources: the user's own files, read only where it is needed. Licensed GPL-2.0-only.
 *
 *   Source.ofDoc(doc, fetch)      a BloodFlow document (picked, dropped, opened, in a folder)
 *   Source.ofFile(file)           a file of the browser
 *   Source.ofBytes(name, bytes)
 *   each -> { name, size, read(from, to) -> Promise<Uint8Array> }
 */
(function (root) {
  'use strict';
  const S = {};
  const join = (parts) => { if (parts.length === 1) return parts[0]; const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } return all; };

  S.ofDoc = function (doc, get) {
    const ask = get || ((url, o) => root.fetch(url, o)), size = doc.size || 0;
    let whole = null; // kept when the address does not answer ranges
    return {
      name: doc.name, size,
      async read(from, to) {
        to = Math.min(to, size);
        if (from >= to) return new Uint8Array(0);
        const parts = [];
        // the app answers with a limited piece at a time
        for (let at = from; at < to && !whole;) {
          let r;
          try { r = await ask(doc.url, { headers: { Range: `bytes=${at}-${to - 1}` } }); } catch (e) { throw new Error(`${doc.name} cannot be read any more`); }
          if (!r.ok && r.status !== 0) throw new Error(`${doc.name} cannot be read (${r.status})`);
          const bytes = new Uint8Array(await r.arrayBuffer());
          if (r.status !== 206) { whole = bytes; break; }
          if (!bytes.length) throw new Error(`${doc.name} ends earlier than it should`);
          parts.push(bytes);
          at += bytes.length;
        }
        return whole ? whole.slice(from, to) : join(parts);
      },
    };
  };
  S.ofFile = (file) => ({ name: file.name, size: file.size, read: async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer()) });
  S.ofBytes = (name, bytes) => ({ name, size: bytes.length, read: async (from, to) => bytes.slice(from, Math.min(to, bytes.length)) });

  root.Source = S;
})(typeof self !== 'undefined' ? self : globalThis);
