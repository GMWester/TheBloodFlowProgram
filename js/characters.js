// BloodTranslate: character inventories: CLDR exemplar sets per language and every Unicode
// character of each script. From Universal Translator (lib/data/characters.dart). GPL-2.0-only.
import { gzJson } from './text.js';

const ALIAS = {
  Hans: ['Hani'], Hant: ['Hani'], Jpan: ['Hira', 'Kana', 'Hani'], Kore: ['Hang', 'Hani'], Hrkt: ['Hira', 'Kana'],
  Aran: ['Arab'], Syre: ['Syrc'], Syrj: ['Syrc'], Syrn: ['Syrc'], Latf: ['Latn'], Latg: ['Latn'], Cyrs: ['Cyrl'],
};
const isMark = (c) => (c >= 0x0300 && c <= 0x036f) || (c >= 0x0591 && c <= 0x05c7) || (c >= 0x064b && c <= 0x065f)
  || (c >= 0x0900 && c <= 0x0dff && (c & 0x7f) >= 0x3a && (c & 0x7f) <= 0x4f) || (c >= 0x0e31 && c <= 0x0e3a) || (c >= 0x0e47 && c <= 0x0e4e);

export const Characters = {
  scripts: new Map(),
  exemplars: new Map(),
  names: null,
  unicodeVersion: '',

  async init() {
    if (this.scripts.size) return;
    const j = await gzJson('data/characters.json.gz');
    for (const [k, v] of Object.entries(j.scripts)) {
      const ranges = v.r.map((r) => [r[0], r[1]]);
      this.scripts.set(k, { code: k, name: v.n, ranges, count: ranges.reduce((n, r) => n + r[1] - r[0] + 1, 0) });
    }
    for (const [k, v] of Object.entries(j.exemplars)) this.exemplars.set(k, v);
    this.unicodeVersion = j.unicode || '';
  },

  async charName(cp) {
    if (!this.names) {
      const raw = await gzJson('data/char_names.json.gz');
      this.names = new Map(Object.entries(raw).map(([k, v]) => [parseInt(k, 16), v]));
    }
    const n = this.names.get(cp);
    if (n) return n;
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x3134f)) return `CJK UNIFIED IDEOGRAPH-${cp.toString(16).toUpperCase()}`;
    if (cp >= 0xac00 && cp <= 0xd7a3) return 'HANGUL SYLLABLE';
    return null;
  },

  hasExemplars(code) { return this.exemplars.has(code); },

  /** Parses a CLDR UnicodeSet like "[a b c {ch} d-f]". */
  parseSet(s) {
    let t = String(s).trim();
    if (t.startsWith('[')) t = t.slice(1);
    if (t.endsWith(']')) t = t.slice(0, -1);
    const out = [], r = [...t].map((c) => c.codePointAt(0));
    let i = 0;
    while (i < r.length) {
      const c = r[i];
      if (c === 0x20) { i++; continue; }
      if (c === 0x7b) {
        const end = r.indexOf(0x7d, i);
        if (end < 0) break;
        out.push(String.fromCodePoint(...r.slice(i + 1, end)));
        i = end + 1;
        continue;
      }
      let ch = c;
      if (c === 0x5c && i + 1 < r.length) {
        if (r[i + 1] === 0x75 && i + 5 < r.length) { ch = parseInt(String.fromCodePoint(...r.slice(i + 2, i + 6)), 16); i += 6; } else { ch = r[i + 1]; i += 2; }
      } else i++;
      if (out.length && isMark(ch)) { out[out.length - 1] += String.fromCodePoint(ch); continue; }
      if (i + 1 < r.length && r[i] === 0x2d && r[i + 1] !== 0x20) {
        const endCh = r[i + 1];
        for (let x = ch; x <= endCh && x - ch < 5000; x++) out.push(String.fromCodePoint(x));
        i += 2;
        continue;
      }
      out.push(String.fromCodePoint(ch));
    }
    return out;
  },

  /** CLDR alphabet sets of a language, or the frequent characters of its dictionary. */
  groupsFor(code, packChars) {
    const out = [];
    const ex = this.exemplars.get(code) || this.exemplars.get(code.split('-')[0]);
    if (ex) {
      for (const [k, title] of [['exemplarCharacters', 'Alphabet'], ['index', 'Capital letters / index'], ['auxiliary', 'Additional letters (loanwords, names)'], ['numbers', 'Numbers'], ['punctuation', 'Punctuation']]) {
        if (ex[k]) out.push({ title, chars: this.parseSet(ex[k]) });
      }
    }
    if (packChars && !ex) out.push({ title: 'Letters used in the dictionary', chars: [...packChars].filter((c) => c.trim()) });
    return out;
  },

  scriptsFor(l) {
    const out = [];
    for (const s of (l && l.scripts) || []) for (const x of ALIAS[s] || [s]) if (this.scripts.has(x) && !out.includes(x)) out.push(x);
    return out.map((s) => this.scripts.get(s));
  },
};
