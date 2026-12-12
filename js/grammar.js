// BloodTranslate: grammar rules of all languages from WALS (wals.info) and Grambank
// (grambank.clld.org), bundled. From Universal Translator (lib/data/grammar.dart). GPL-2.0-only.
import { gzJson } from './text.js';
import { Languages } from './langs.js';

export const Grammar = {
  params: [],
  paramIndex: new Map(),
  langs: new Map(),
  examples: new Map(),
  groups: {},
  docs: null,
  loaded: false,

  async init() {
    if (this.loaded) return;
    const j = await gzJson('data/grammar.json.gz');
    for (const p of j.params) {
      this.paramIndex.set(p.id, this.params.length);
      this.params.push({ id: p.id, source: p.src, name: p.name, area: p.area || '', group: p.grp || 'other', doc: p.doc || '', codes: p.codes || {} });
    }
    for (const [k, v] of Object.entries(j.langs)) this.langs.set(k, v);
    for (const [k, v] of Object.entries(j.examples)) this.examples.set(k, v);
    this.groups = j.groups || {};
    this.loaded = true;
  },

  describe(param, value) {
    if (param.source === 'grambank' && (value === '0' || value === '1') && Object.keys(param.codes).length <= 2) return value === '1' ? 'Yes' : 'No';
    return param.codes[value] ?? value;
  },

  async doc(key) {
    if (!this.docs) this.docs = await gzJson('data/grammar_docs.json.gz');
    const d = this.docs[key];
    return d ? { title: d.title || '', author: d.author || '', url: d.url || '', text: d.text || '' } : null;
  },

  gc(code) { const l = Languages.get(code); return l ? l.glottocode : null; },
  hasData(code) { return this.langs.has(this.gc(code)); },
  languagesWithData() {
    const out = new Set();
    for (const l of Languages.byCode.values()) if (l.glottocode && this.langs.has(l.glottocode)) out.add(l.code);
    return out;
  },

  rules(code) {
    const rows = this.langs.get(this.gc(code));
    if (!rows) return [];
    return rows.map((r) => {
      const param = this.params[r[0]];
      const value = String(r[1]);
      const examples = (r[2] || []).map((x) => this.examples.get(x)).filter(Boolean)
        .map((l) => ({ text: l[0] || '', analyzed: l[1] || '', gloss: l[2] || '', translation: l[3] || '' }));
      return { param, value, valueText: this.describe(param, value), examples };
    });
  },

  valueOf(code, paramId) {
    const i = this.paramIndex.get(paramId), rows = this.langs.get(this.gc(code));
    if (i === undefined || !rows) return null;
    const r = rows.find((x) => x[0] === i);
    return r ? String(r[1]) : null;
  },

  compare(a, b) {
    const ra = new Map(this.rules(a).map((r) => [r.param.id, r]));
    const rb = new Map(this.rules(b).map((r) => [r.param.id, r]));
    const out = [];
    for (const p of this.params) {
      if (!ra.has(p.id) && !rb.has(p.id)) continue;
      const x = ra.get(p.id) || null, y = rb.get(p.id) || null;
      out.push({ param: p, a: x, b: y, differs: !!(x && y && x.value !== y.value), same: !!(x && y && x.value === y.value) });
    }
    return out;
  },
};
