/*!
 * BloodCraft version ranges: whether a mod's demand ("Sodium older than 1.8.13", "[47.1.3,)") is met.
 * Fabric and Quilt compare as Fabric Loader does, Forge and NeoForge as Maven does. Licensed GPL-2.0-only.
 *
 *   Ranges.fabric(spec, version) -> bool    spec: '>=1.21 <1.22' (all of them) or an array (any of them)
 *   Ranges.maven(spec, version)  -> bool    spec: '[1.0,2.0),[3.0,)'; a version without brackets is only a wish
 *   Ranges.compareFabric(a, b), Ranges.compareMaven(a, b) -> -1 | 0 | 1
 *   Ranges.say(spec, 'fabric' | 'maven') -> the range in words
 * A range nobody can read takes every version: better no finding than a wrong one.
 */
(function (root) {
  'use strict';
  const R = {};
  const sign = (n) => (n < 0 ? -1 : n > 0 ? 1 : 0);
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  // ------------------------------------------------------------------ Fabric
  /** { nums, pre (null: a release; '': the first of all previews), x (how many numbers stand before an x) } or null */
  function semver(text) {
    const s = String(text).split('+')[0], cut = s.indexOf('-');
    const core = cut < 0 ? s : s.slice(0, cut), pre = cut < 0 ? null : s.slice(cut + 1);
    if (!/^(\d+|[xX*])(\.(\d+|[xX*]))*$/.test(core) || (pre && !/^[-0-9A-Za-z]+(\.[-0-9A-Za-z]+)*$/.test(pre))) return null;
    const parts = core.split('.'), x = parts.findIndex((p) => /[xX*]/.test(p));
    return { nums: (x < 0 ? parts : parts.slice(0, x)).map(Number), pre: x < 0 ? pre : '', x: x < 0 ? -1 : x };
  }
  function comparePre(a, b) {
    const p = a === '' ? [] : a.split('.'), q = b === '' ? [] : b.split('.');
    for (let i = 0; i < p.length; i++) {
      if (i >= q.length) return 1;
      const n = /^\d+$/.test(p[i]), m = /^\d+$/.test(q[i]);
      if (n !== m) return n ? -1 : 1;
      const c = n ? sign(Number(p[i]) - Number(q[i])) : byText(p[i], q[i]);
      if (c) return c;
    }
    return q.length > p.length ? -1 : 0;
  }
  function compareSemver(a, b) {
    for (let i = 0; i < Math.max(a.nums.length, b.nums.length); i++) {
      const c = sign((a.nums[i] || 0) - (b.nums[i] || 0));
      if (c) return c;
    }
    if (a.pre === null && b.pre === null) return 0;
    if (a.pre === null) return 1;
    if (b.pre === null) return -1;
    return comparePre(a.pre, b.pre);
  }
  R.compareFabric = function (a, b) {
    const x = semver(a), y = semver(b);
    return x && y ? compareSemver(x, y) : byText(String(a), String(b));
  };

  /** '>=1.20' -> { op, text, v }; op '*' for any version */
  function demand(text) {
    const m = /^(>=|<=|>|<|=|~|\^)?(.*)$/.exec(text);
    if (m[2] === '' || m[2] === '*') return { op: '*' };
    const v = semver(m[2]);
    if (v && v.x >= 0) return v.x === 0 ? { op: '*' } : { op: v.x === 1 ? '^' : '~', text: v.nums.join('.'), v, any: true };
    return { op: m[1] || '=', text: m[2], v };
  }
  function meets(d, version) {
    if (d.op === '*') return true;
    const have = semver(version);
    if (!have || !d.v) return String(version) === d.text && d.op !== '<' && d.op !== '>';
    const c = compareSemver(have, d.v), same = (n) => { for (let i = 0; i < n; i++) if ((have.nums[i] || 0) !== (d.v.nums[i] || 0)) return false; return true; };
    switch (d.op) {
      case '>=': return c >= 0;
      case '<=': return c <= 0;
      case '>': return c > 0;
      case '<': return c < 0;
      case '~': return c >= 0 && same(2);
      case '^': return c >= 0 && same(1);
      default: return c === 0;
    }
  }
  const anyOf = (spec) => (Array.isArray(spec) ? spec : [spec === undefined || spec === null ? '*' : spec]).map((s) => String(s).trim().split(/\s+/).map(demand));
  R.fabric = function (spec, version) {
    const any = anyOf(spec);
    return !any.length || any.some((all) => all.every((d) => meets(d, version)));
  };

  // ------------------------------------------------------------------ Maven (its ComparableVersion)
  // An item is a number, a text or a list of items (what follows a '-' or a change between digits and letters).
  const KNOWN = ['alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp'];
  const ALIAS = { ga: '', final: '', release: '', cr: 'rc' }, SHORT = { a: 'alpha', b: 'beta', m: 'milestone' };
  const RELEASE = KNOWN.indexOf('');
  const rank = (q) => { const i = KNOWN.indexOf(q); return i < 0 ? KNOWN.length : i; };
  const isNull = (it) => (typeof it === 'number' ? it === 0 : typeof it === 'string' ? it === '' : it.length === 0);
  /** Zeros and empty words at the end mean nothing: 1.0.0 is 1. */
  function trim(list) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (isNull(list[i])) list.splice(i, 1);
      else if (!Array.isArray(list[i])) break;
    }
  }
  function parseMaven(text) {
    const s = String(text).toLowerCase(), rootList = [], stack = [rootList];
    let list = rootList, start = 0, digits = false;
    const word = (t, beforeDigit) => { const w = beforeDigit && t.length === 1 && SHORT[t] ? SHORT[t] : t; return ALIAS[w] !== undefined ? ALIAS[w] : w; };
    const deeper = () => { const l = []; list.push(l); list = l; stack.push(l); };
    const put = (end, beforeDigit) => { const t = s.slice(start, end); list.push(digits ? Number(t) : word(t, beforeDigit)); };
    let i = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '.') { if (i === start) list.push(0); else put(i, false); start = i + 1; }
      else if (c === '-') { if (i === start) list.push(0); else put(i, false); start = i + 1; deeper(); }
      else if (c >= '0' && c <= '9') { if (!digits && i > start) { put(i, true); start = i; deeper(); } digits = true; }
      else { if (digits && i > start) { put(i, false); start = i; deeper(); } digits = false; }
    }
    if (s.length > start) put(s.length, false);
    while (stack.length) trim(stack.pop());
    return rootList;
  }
  function compareItem(a, b) {
    if (b === undefined) {
      if (typeof a === 'number') return a === 0 ? 0 : 1;
      if (typeof a === 'string') return sign(rank(a) - RELEASE);
      for (const it of a) { const c = compareItem(it, undefined); if (c) return c; }
      return 0;
    }
    if (typeof a === 'number') return typeof b === 'number' ? sign(a - b) : 1;            // 1.1 > 1-sp, 1.1 > 1-1
    if (typeof a === 'string') return typeof b === 'string' ? sign(rank(a) - rank(b)) || (rank(a) === KNOWN.length ? byText(a, b) : 0) : -1;
    if (typeof b === 'number') return -1;                                                  // 1-1 < 1.0.x
    if (typeof b === 'string') return 1;                                                   // 1-1 > 1-sp
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const c = i < a.length ? compareItem(a[i], b[i]) : -compareItem(b[i], undefined);
      if (c) return c;
    }
    return 0;
  }
  R.compareMaven = function (a, b) { return compareItem(parseMaven(a), parseMaven(b)); };

  /** '[1.0,2.0),[3.0,)' -> [{ from, fromIn, to, toIn }], null when any version will do */
  function brackets(spec) {
    const s = String(spec === undefined || spec === null ? '' : spec).trim();
    if (!/^[[(]/.test(s)) return null;
    const out = [], re = /\s*([[(])([^\])]*)([\])])\s*(?:,|$)/y;
    while (re.lastIndex < s.length) {
      const m = re.exec(s);
      if (!m) return null;
      const comma = m[2].indexOf(','), a = (comma < 0 ? m[2] : m[2].slice(0, comma)).trim(), b = (comma < 0 ? m[2] : m[2].slice(comma + 1)).trim();
      out.push({ from: a, fromIn: m[1] === '[', to: b, toIn: m[3] === ']', exact: comma < 0 });
    }
    return out.length ? out : null;
  }
  R.maven = function (spec, version) {
    const any = brackets(spec);
    return !any || any.some((r) => {
      if (r.from) { const c = R.compareMaven(version, r.from); if (c < 0 || (c === 0 && !r.fromIn)) return false; }
      if (r.to) { const c = R.compareMaven(version, r.to); if (c > 0 || (c === 0 && !r.toIn)) return false; }
      return true;
    });
  };

  // ------------------------------------------------------------------ in words
  const line = (v, n) => v.nums.slice(0, n).join('.');
  function sayOne(d) {
    const t = (d.text || '').replace(/-$/, '');
    switch (d.op) {
      case '*': return 'any version';
      case '>=': return `${t} or newer`;
      case '<=': return `${t} or older`;
      case '>': return `newer than ${t}`;
      case '<': return `older than ${t}`;
      case '~': return d.any ? `any ${t}` : d.v ? `${t} or a later ${line(d.v, 2)}` : t;
      case '^': return d.any ? `any ${t}` : d.v ? `${t} or a later ${line(d.v, 1)}` : t;
      default: return t;
    }
  }
  R.say = function (spec, style) {
    if (style === 'maven') {
      const any = brackets(spec);
      if (!any) return 'any version';
      return any.map((r) => {
        if (r.exact) return r.from;
        const a = r.from && (r.fromIn ? `${r.from} or newer` : `newer than ${r.from}`), b = r.to && (r.toIn ? `${r.to} or older` : `older than ${r.to}`);
        return a && b ? `${a}, but ${b}` : a || b || 'any version';
      }).join('; or ');
    }
    const any = anyOf(spec);
    if (!any.length) return 'any version';
    return any.map((all) => all.map(sayOne).join(', but ')).join(any.some((a) => a.length > 1) ? '; or ' : ' or ');
  };

  root.Ranges = R;
})(typeof self !== 'undefined' ? self : globalThis);
