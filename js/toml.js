/*!
 * BloodCraft TOML: as much of it as Forge's and NeoForge's mods.toml files use. What cannot be read is
 * left out, and the rest stays: many mods have small mistakes in theirs. Licensed GPL-2.0-only.
 *
 *   TOML.parse(text) -> object
 */
(function (root) {
  'use strict';
  const BAD = { bad: true }, ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };

  function parse(text) {
    const s = String(text).replace(/\r\n?/g, '\n');
    const out = {};
    let i = 0, here = out;
    const blank = () => { while (s[i] === ' ' || s[i] === '\t') i++; };
    const rest = () => { while (i < s.length && s[i] !== '\n') i++; };
    /** Blanks, line ends and comments, as they may stand inside an array. */
    const space = () => { for (;;) { while (/\s/.test(s[i] || '')) i++; if (s[i] !== '#') return; rest(); } };

    function string() {
      const q = s[i], multi = s.substr(i, 3) === q + q + q;
      let t = '';
      i += multi ? 3 : 1;
      if (multi && s[i] === '\n') i++;
      for (;;) {
        if (i >= s.length || (!multi && s[i] === '\n')) throw BAD;
        if (multi ? s.substr(i, 3) === q + q + q : s[i] === q) { i += multi ? 3 : 1; while (multi && s[i] === q) { t += q; i++; } return t; }
        if (s[i] === '\\' && q === '"') {
          const c = s[i + 1];
          if (/\s/.test(c || '')) { i++; while (/\s/.test(s[i] || '')) i++; continue; } // a line end that is not meant
          const hex = c === 'u' ? 4 : c === 'U' ? 8 : 0, code = hex && parseInt(s.substr(i + 2, hex), 16);
          t += hex ? (code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '') : ESC[c] !== undefined ? ESC[c] : '\\' + c;
          i += 2 + hex;
        } else t += s[i++];
      }
    }
    function keyPart() {
      blank();
      if (s[i] === '"' || s[i] === "'") return string();
      const m = /^[A-Za-z0-9_\-:|+$]+/.exec(s.slice(i, i + 200));
      if (!m) throw BAD;
      i += m[0].length;
      return m[0];
    }
    function key() {
      const k = [keyPart()];
      for (blank(); s[i] === '.'; blank()) { i++; k.push(keyPart()); }
      return k;
    }
    function value() {
      const c = s[i];
      if (c === '"' || c === "'") return string();
      if (c === '[') {
        const a = [];
        for (i++, space(); s[i] !== ']'; space()) { if (i >= s.length) throw BAD; a.push(value()); space(); if (s[i] === ',') i++; else if (s[i] !== ']') throw BAD; }
        i++;
        return a;
      }
      if (c === '{') {
        const o = {};
        for (i++, space(); s[i] !== '}'; space()) { if (i >= s.length) throw BAD; assign(o); space(); if (s[i] === ',') i++; else if (s[i] !== '}') throw BAD; }
        i++;
        return o;
      }
      const m = /^[^\s,\]}#]+(?:\{[^}\n]*\})?/.exec(s.slice(i, i + 500)), w = /^\$\{[^}\n]*\}/.exec(s.slice(i, i + 500));
      if (w) { i += w[0].length; return w[0]; }
      if (!m) throw BAD;
      i += m[0].length;
      if (m[0] === 'true' || m[0] === 'false') return m[0] === 'true';
      const n = m[0].replace(/_/g, '');
      return n !== '' && !isNaN(n) ? Number(n) : m[0];
    }
    /** Goes to (and makes) the table of that name; a list of tables means its last one. */
    function table(from, names) {
      let o = from;
      for (const n of names) {
        if (!Object.prototype.hasOwnProperty.call(o, n)) o[n] = {};
        o = Array.isArray(o[n]) ? o[n][o[n].length - 1] : o[n];
        if (!o || typeof o !== 'object') throw BAD;
      }
      return o;
    }
    function assign(o) {
      const k = key();
      blank();
      if (s[i] !== '=') throw BAD;
      i++; blank();
      const v = value();
      table(o, k.slice(0, -1))[k[k.length - 1]] = v;
    }

    while (i < s.length) {
      const start = i;
      try {
        space();
        if (i >= s.length) break;
        if (s[i] === '[') {
          const list = s[i + 1] === '[';
          i += list ? 2 : 1;
          const k = key();
          blank();
          if (s.substr(i, list ? 2 : 1) !== (list ? ']]' : ']')) throw BAD;
          i += list ? 2 : 1;
          if (list) {
            const o = table(out, k.slice(0, -1)), n = k[k.length - 1];
            if (!Array.isArray(o[n])) o[n] = [];
            o[n].push(here = {});
          } else here = table(out, k);
        } else assign(here);
        blank();
        if (i < s.length && s[i] !== '\n' && s[i] !== '#') throw BAD;
        rest();
      } catch (e) {
        if (e !== BAD) throw e;
        // on with the line after the one that began the trouble
        i = start; while (i < s.length && /\s/.test(s[i])) i++;
        rest();
        if (i <= start) i = start + 1;
      }
    }
    return out;
  }

  root.TOML = { parse };
})(typeof self !== 'undefined' ? self : globalThis);
