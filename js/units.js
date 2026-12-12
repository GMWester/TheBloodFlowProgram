// BloodUnits: unit lookup, expressions ("kg·m/s²", "5 ft 11 in to cm", "100 °F in °C"),
// conversion and number formatting. GPL-2.0-only.
import { CATEGORIES, SI_PREFIXES, BIN_PREFIXES } from './units-data.js';

const N = 10;
const zero = () => new Array(N).fill(0);
const addDim = (a, b, k = 1) => a.map((x, i) => x + k * b[i]);
export const eqDim = (a, b) => !!a && !!b && a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
const negDim = (a) => a.map((x) => -x);
const PREFIX_BY_SYM = new Map([...SI_PREFIXES, ...BIN_PREFIXES].map((p) => [p[0], p]));
PREFIX_BY_SYM.set('u', ['µ', 'micro', 1e-6]); // typed without the µ key
PREFIX_BY_SYM.set('μ', ['µ', 'micro', 1e-6]); // Greek mu
const SI_SYMS = [...SI_PREFIXES.map((p) => p[0]), 'u', 'μ'].sort((a, b) => b.length - a.length);
const BIN_SYMS = BIN_PREFIXES.map((p) => p[0]);
const PREFIX_NAMES = [...SI_PREFIXES, ...BIN_PREFIXES].map((p) => [p[1], p]).sort((a, b) => b[0].length - a[0].length);

export const units = []; // every unit shown in a list (prefixed variants from "show" included)
export const categories = CATEGORIES.filter((c) => c.id !== 'currency').map((c) => ({ id: c.id, name: c.name, dim: c.dim, units: [] }));
export const categoryById = new Map(categories.map((c) => [c.id, c]));
const bySym = new Map(); // exact symbol or alias -> [unit]
const byName = new Map(); // lower-case name, plural or alias -> [unit]
const prefixable = new Map(); // base symbol -> unit taking SI (and binary) prefixes
const prefixableNames = new Map(); // lower-case name -> unit taking prefixes

const push = (map, k, u) => { if (!k) return; const l = map.get(k); if (l) { if (!l.includes(u)) l.push(u); } else map.set(k, [u]); };

function makeUnit(cat, row) {
  const [sym, name, factor, o = {}] = row;
  return { id: `${cat.id}:${sym}`, sym, name, factor, dim: cat.dim, cat: cat.id, affine: o.affine || null, inverse: !!o.inverse, plural: o.plural || null, aka: o.aka || [], note: o.note || '', si: !!o.si, bin: !!o.bin, low: !!o.low };
}
function prefixed(u, p) {
  return { ...u, id: `${u.cat}:${p[0]}${u.sym}`, sym: p[0] + u.sym, name: p[1] + u.name, factor: u.factor * p[2], prefix: p[0], base: u, si: false, bin: false, aka: [] };
}

for (const c of CATEGORIES) {
  if (c.id === 'currency') continue;
  const cat = categoryById.get(c.id);
  for (const row of c.units) {
    if (row[3] && row[3].skip) continue;
    const u = makeUnit(c, row);
    cat.units.push(u);
    units.push(u);
    push(bySym, u.sym, u);
    for (const a of u.aka) { push(bySym, a, u); push(byName, a.toLowerCase(), u); }
    push(byName, u.name.toLowerCase(), u);
    if (u.plural) push(byName, u.plural.toLowerCase(), u);
    push(byName, u.name.toLowerCase().replace(/\s*\(.*\)$/, ''), u);
    if (u.si || u.bin) {
      prefixable.set(u.sym, u);
      prefixableNames.set(u.name.toLowerCase(), u);
      if (u.plural) prefixableNames.set(u.plural.toLowerCase(), u);
      for (const a of u.aka) if (/^[a-z]{3,}$/i.test(a)) prefixableNames.set(a.toLowerCase(), u);
      for (const ps of row[3].show || []) {
        const p = PREFIX_BY_SYM.get(ps);
        if (!p) continue;
        const v = prefixed(u, p);
        cat.units.push(v);
        units.push(v);
        push(bySym, v.sym, v);
        push(byName, v.name.toLowerCase(), v);
        if (u.plural) push(byName, (p[1] + u.plural).toLowerCase(), v);
      }
    }
  }
}

/** Candidate units for a token: exact symbol or alias, SI/binary prefix + symbol, then names. */
export function findUnits(token) {
  const t = String(token).trim();
  if (!t) return [];
  const exact = bySym.get(t);
  if (exact) return exact.length > 1 ? [...exact].sort((a, b) => (a.low ? 1 : 0) - (b.low ? 1 : 0)) : exact;
  // prefix + symbol ("km", "MiB", "µs", "kWh")
  const out = [];
  for (const ps of [...BIN_SYMS, ...SI_SYMS]) {
    if (t.length > ps.length && t.startsWith(ps)) {
      const base = prefixable.get(t.slice(ps.length));
      if (!base) continue;
      const isBin = BIN_SYMS.includes(ps);
      if ((isBin && !base.bin) || (!isBin && !base.si)) continue;
      out.push(prefixed(base, PREFIX_BY_SYM.get(ps)));
    }
  }
  if (out.length) return out;
  const l = t.toLowerCase();
  const named = byName.get(l) || byName.get(l.replace(/s$/, '')) || byName.get(l.replace(/es$/, ''));
  if (named) return named;
  // "kilometres", "megabytes", "kibibytes", "milliseconds"
  for (const [pn, p] of PREFIX_NAMES) {
    if (l.length > pn.length && l.startsWith(pn)) {
      const rest = l.slice(pn.length);
      const base = prefixableNames.get(rest) || prefixableNames.get(rest.replace(/s$/, ''));
      if (base) return [prefixed(base, p)];
    }
  }
  // case-insensitive symbol ("kmh", "KG")
  for (const [k, list] of bySym) if (k.toLowerCase() === l) return list;
  return [];
}

// ------------------------------------------------------------------ expressions
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' };
function normalizeExpr(s) {
  return String(s)
    .replace(/[·⋅×*]/g, '*').replace(/÷/g, '/')
    .replace(/\bper\b/gi, '/')
    .replace(/\bsquare\s+([a-zµ°]+)/gi, '$1^2').replace(/\bcubic\s+([a-zµ°]+)/gi, '$1^3')
    .replace(/\s*\bsquared\b/gi, '^2').replace(/\s*\bcubed\b/gi, '^3')
    .replace(/([⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (m) => '^' + [...m].map((c) => SUP[c]).join(''))
    .replace(/\s+/g, ' ').trim();
}

/** A unit expression: a single unit (by symbol or name) or a product and quotient of units. */
export function parseUnit(text) {
  const raw = String(text).trim();
  if (!raw) return null;
  const whole = findUnits(raw);
  if (whole.length) return { ...whole[0], candidates: whole, label: whole[0].sym };
  const s = normalizeExpr(raw);
  const again = findUnits(s);
  if (again.length) return { ...again[0], candidates: again, label: again[0].sym };
  let i = 0;
  const peek = () => s[i];
  const ws = () => { while (s[i] === ' ') i++; };
  const num = () => { const m = /^[-+]?\d+(\.\d+)?/.exec(s.slice(i)); if (!m) throw new Error('number'); i += m[0].length; return +m[0]; };
  function factor() {
    ws();
    if (peek() === '(') { i++; const e = expr(); ws(); if (peek() !== ')') throw new Error(')'); i++; return e; }
    if (peek() === '1' && /^1\s*\//.test(s.slice(i))) { i++; return { factor: 1, dim: zero(), parts: [] }; }
    const m = /^[^\s*/^()]+/.exec(s.slice(i));
    if (!m) throw new Error('unit');
    i += m[0].length;
    const c = findUnits(m[0]);
    if (!c.length) throw new Error(`Unknown unit “${m[0]}”`);
    const u = c[0];
    return { factor: u.affine ? Math.abs(u.affine[0]) : u.inverse ? 1 / u.factor : u.factor, dim: u.inverse ? negDim(u.dim) : u.dim, parts: [u.sym] };
  }
  function term() {
    const f = factor();
    ws();
    if (peek() === '^') { i++; ws(); const e = num(); return { factor: f.factor ** e, dim: f.dim.map((x) => x * e), parts: [`${f.parts.join('·')}${e === 1 ? '' : `^${e}`}`] }; }
    return f;
  }
  function expr() {
    let a = term();
    for (;;) {
      ws();
      const c = peek();
      if (c === '*') { i++; const b = term(); a = { factor: a.factor * b.factor, dim: addDim(a.dim, b.dim), parts: [...a.parts, ...b.parts] }; continue; }
      if (c === '/') { i++; const b = term(); a = { factor: a.factor / b.factor, dim: addDim(a.dim, b.dim, -1), parts: [...a.parts, '/', ...b.parts] }; continue; }
      if (c && c !== ')') { const b = term(); a = { factor: a.factor * b.factor, dim: addDim(a.dim, b.dim), parts: [...a.parts, ...b.parts] }; continue; }
      return a;
    }
  }
  try {
    const r = expr();
    ws();
    if (i < s.length) return null;
    return { id: `expr:${raw}`, sym: raw, name: raw, factor: r.factor, dim: r.dim, cat: categoryFor(r.dim), affine: null, inverse: false, compound: true, label: raw, candidates: null };
  } catch { return null; }
}

/** The category of a dimension (the first that matches; torque shares energy's). */
export function categoryFor(dim) {
  const c = categories.find((x) => eqDim(x.dim, dim));
  return c ? c.id : null;
}

export const toBase = (u, v) => (u.affine ? v * u.affine[0] + u.affine[1] : u.inverse ? u.factor / v : v * u.factor);
export const fromBase = (u, b) => (u.affine ? (b - u.affine[1]) / u.affine[0] : u.inverse ? u.factor / b : b / u.factor);

/** Converts a value; reciprocal dimensions (mpg ↔ L/100 km written as mi/gal) also work. */
export function convert(v, from, to) {
  if (eqDim(from.dim, to.dim)) return fromBase(to, toBase(from, v));
  if (eqDim(from.dim, negDim(to.dim))) return fromBase(to, 1 / toBase(from, v));
  throw new Error(`Cannot convert ${from.name} to ${to.name}`);
}
export const compatible = (a, b) => eqDim(a.dim, b.dim) || eqDim(a.dim, negDim(b.dim));

// ------------------------------------------------------------------ quantities in text
const NUM = String.raw`[-+−]?(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)*|[.,]\d+)(?:[eE][-+]?\d+)?`;
const decimalComma = () => { try { return (1.5).toLocaleString(fmtOpts.locale).includes(','); } catch { return false; } };
function parseNumber(s) {
  let t = s.replace('−', '-').trim();
  const mixed = /^([-+]?\d+)\s+(\d+)\/(\d+)$/.exec(t);
  if (mixed) { const w = +mixed[1]; return w + Math.sign(w || 1) * (+mixed[2] / +mixed[3]); }
  const frac = /^([-+]?\d+)\/(\d+)$/.exec(t);
  if (frac) return +frac[1] / +frac[2];
  // decimal and grouping marks: with both, the last one is the decimal mark; one mark used
  // several times groups thousands; once, it is a decimal mark unless three digits follow and
  // the language writes decimals with the other mark (1,234 in English, 1.234 in German)
  const exp = /([eE][-+]?\d+)$/.exec(t);
  let m = exp ? t.slice(0, -exp[1].length) : t;
  const dots = (m.match(/\./g) || []).length, commas = (m.match(/,/g) || []).length;
  if (dots && commas) {
    const dec = m.lastIndexOf('.') > m.lastIndexOf(',') ? '.' : ',';
    m = m.split(dec === '.' ? ',' : '.').join('').replace(',', '.');
  } else if (dots + commas > 1) m = m.replace(/[.,]/g, '');
  else if (dots + commas === 1) {
    const mark = dots ? '.' : ',', after = m.length - m.indexOf(mark) - 1;
    const grouping = after === 3 && (mark === ',' ? !decimalComma() : decimalComma());
    m = grouping ? m.replace(mark, '') : m.replace(',', '.');
  }
  return Number(m + (exp ? exp[1] : ''));
}

/** "5 ft 11 in", "100 °F", "3/4 cup", "1.5e3 kWh", "°C" → { value, unit } (sums are converted to the first unit). */
export function parseQuantity(text) {
  const s = String(text).trim().replace(/(\d)\s*([′'])\s*(\d+(?:[.,]\d+)?)\s*(["″]|'')/g, '$1 ft $3 in').replace(/(\d)\s*["″]/g, '$1 in').replace(/(\d)\s*[′']/g, '$1 ft');
  // one number and a unit (the unit may contain digits: "L/100km", "m/s^2")
  const one = new RegExp(`^(${NUM})\\s*(.*)$`).exec(s);
  if (one) {
    const value = parseNumber(one[1]), rest = one[2].trim();
    if (!rest) return Number.isFinite(value) ? { value, unit: null } : null;
    const u = parseUnit(rest);
    if (u && Number.isFinite(value)) return { value, unit: u };
  }
  // several: "5 ft 11 in", "1 h 30 min"
  const re = new RegExp(`(${NUM})\\s*([^\\d\\s+−-][^\\d]*?)?(?=\\s*(?:${NUM})|$)`, 'gy');
  const parts = [];
  let m, last = 0;
  re.lastIndex = 0;
  while ((m = re.exec(s)) && m[0]) {
    parts.push({ value: parseNumber(m[1]), unitText: (m[2] || '').trim() });
    last = re.lastIndex;
    while (s[re.lastIndex] === ' ') re.lastIndex++;
  }
  if (!parts.length) {
    const u = parseUnit(s);
    return u ? { value: 1, unit: u, implicit: true } : null;
  }
  if (last < s.trimEnd().length) return null;
  let total = null, unit = null;
  for (const p of parts) {
    if (!Number.isFinite(p.value)) return null;
    const u = p.unitText ? parseUnit(p.unitText) : null;
    if (!u) { if (parts.length > 1) return null; return { value: p.value, unit: null }; }
    if (!unit) { unit = u; total = p.value; continue; }
    if (!compatible(u, unit)) return null;
    total += convert(p.value, u, unit);
  }
  return { value: total, unit };
}

/** Picks the candidate meanings of two unit texts that make a conversion possible (pt: pint or point, C: coulomb or Celsius …). */
function pairUp(a, b) {
  const as = a.candidates || [a], bs = b.candidates || [b];
  for (const x of as) for (const y of bs) if (compatible(x, y)) return [x, y];
  const temps = (u) => (u.candidates || [u]).map((x) => findUnits(`°${x.sym}`)[0]).filter(Boolean);
  for (const x of [...as, ...temps(a)]) for (const y of [...bs, ...temps(b)]) if (compatible(x, y)) return [x, y];
  return null;
}

/**
 * A whole request: "5 ft 11 in to cm", "100 °F in C", "60 mph → km/h", "celsius to kelvin",
 * "2 l in cups". Returns { value, from, to, result } or { value, from } without a target, or null.
 */
export function parseConversion(text) {
  const s = String(text).trim();
  if (!s) return null;
  const re = /\s+(?:to|in|into|as|→|->|=|=>)(?=\s)/gi;
  const cuts = [];
  let m;
  while ((m = re.exec(s))) cuts.push([m.index, m.index + m[0].length]);
  for (const c of cuts) while (s[c[1]] === ' ') c[1]++;
  for (let k = cuts.length - 1; k >= 0; k--) {
    const left = s.slice(0, cuts[k][0]), right = s.slice(cuts[k][1]);
    const q = parseQuantity(left), t = parseUnit(right);
    if (!q || !q.unit || !t) continue;
    const pair = pairUp(q.unit, t);
    if (!pair) continue;
    return { value: q.value, from: pair[0], to: pair[1], result: convert(q.value, pair[0], pair[1]), text: left.trim() };
  }
  const q = parseQuantity(s);
  return q && q.unit ? { value: q.value, from: q.unit } : null;
}

// ------------------------------------------------------------------ numbers
export const fmtOpts = { digits: 10, grouping: true, locale: undefined };
/** A number with the chosen significant digits; very large or small ones as 1.23 × 10^n. */
export function fmt(x, digits = fmtOpts.digits) {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return x > 0 ? '∞' : '−∞';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e15 || a < 1e-6) {
    const [mant, exp] = x.toExponential(Math.max(0, digits - 1)).split('e');
    const mm = new Intl.NumberFormat(fmtOpts.locale, { maximumSignificantDigits: digits }).format(+mant);
    return `${mm} × 10${String(+exp).replace(/-/g, '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])}`;
  }
  return new Intl.NumberFormat(fmtOpts.locale, { maximumSignificantDigits: digits, useGrouping: fmtOpts.grouping }).format(x);
}
/** A plain number for copying (no grouping, full precision). */
export const plain = (x) => (Number.isFinite(x) ? String(+x.toPrecision(15)) : String(x));
