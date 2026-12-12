// BloodTranslate: every language (Glottolog + CLDR + Wiktionary), with names in the chosen
// display language (424 of them, CLDR). From Universal Translator (lib/data/languages.dart).
// GPL-2.0-only.
import { gzJson, foldKey } from './text.js';

export const Languages = {
  byCode: new Map(),
  byIso3: new Map(),
  uiLocales: [],
  names: {},
  parentNames: {},
  locale: 'en',
  sortedCache: null,
  listeners: new Set(),

  async init(locale) {
    for (const j of await gzJson('data/languages.json.gz')) {
      const l = { code: j.c, englishName: j.n, glottocode: j.g, iso3: j.i, family: j.f, area: j.a, wals: j.w, scripts: j.s || [] };
      this.byCode.set(l.code, l);
      if (l.iso3) this.byIso3.set(l.iso3, l);
    }
    this.uiLocales = (await gzJson('data/names_index.json.gz')).map((j) => ({ code: j.c, ownName: j.own || j.c, count: j.count || 0 }))
      .sort((a, b) => foldKey(a.ownName).localeCompare(foldKey(b.ownName)));
    await this.setLocale(locale);
  },

  /** Languages that only appear in downloaded dictionary packs. */
  addFromPacks(codeToName) {
    let changed = false;
    for (const [code, name] of Object.entries(codeToName)) {
      if (!this.byCode.has(code)) { this.byCode.set(code, { code, englishName: name, scripts: [] }); changed = true; }
    }
    if (changed) { this.sortedCache = null; this.listeners.forEach((f) => f()); }
  },

  resolveLocale(loc) {
    const codes = new Set(this.uiLocales.map((u) => u.code));
    if (codes.has(loc)) return loc;
    const base = String(loc).split(/[-_]/)[0];
    return codes.has(base) ? base : 'en';
  },

  async setLocale(loc) {
    const r = this.resolveLocale(loc);
    const fetchNames = (c) => gzJson(`data/names/${c}.json.gz`).catch(() => ({}));
    this.names = await fetchNames(r);
    this.parentNames = r.includes('-') ? await fetchNames(r.split('-')[0]) : {};
    this.locale = r;
    this.sortedCache = null;
    this.listeners.forEach((f) => f());
  },

  get(code) { return this.byCode.get(code) || this.byIso3.get(code) || null; },

  /** Name of a language in the display language (else English). */
  name(code) {
    const n = this.names[code] ?? this.parentNames[code];
    if (n) return n;
    const l = this.get(code);
    if (l) return this.names[l.code] ?? this.parentNames[l.code] ?? l.englishName;
    return code;
  },

  /** Name of a language in that language itself, if known. */
  autonym(code) { const u = this.uiLocales.find((x) => x.code === code); return u ? u.ownName : null; },

  hasLocalizedName(code) { return code in this.names || code in this.parentNames; },

  sorted() {
    if (!this.sortedCache) this.sortedCache = [...this.byCode.values()].sort((a, b) => foldKey(this.name(a.code)).localeCompare(foldKey(this.name(b.code))));
    return this.sortedCache;
  },

  /** Search by name in the display language, English name, autonym or code. */
  search(q, restrictTo) {
    const base = restrictTo ? this.sorted().filter((l) => restrictTo.has(l.code)) : this.sorted();
    q = String(q || '').trim();
    if (!q) return base;
    const k = foldKey(q);
    const scored = [];
    for (const l of base) {
      const auto = this.autonym(l.code);
      const names = [foldKey(this.name(l.code)), foldKey(l.englishName || ''), ...(auto ? [foldKey(auto)] : [])];
      let sc = null;
      if (names.includes(k) || l.code === k || l.iso3 === k) sc = 0;
      else if (names.some((n) => n.startsWith(k))) sc = 2;
      else if (names.some((n) => n.split(/[\s\-(]/).some((w) => w.startsWith(k)))) sc = 4;
      else if (l.code.startsWith(k) || (l.iso3 && l.iso3.startsWith(k))) sc = 6;
      else if (names.some((n) => n.includes(k))) sc = 8;
      if (sc === null) continue;
      if (!this.hasLocalizedName(l.code)) sc += 1;
      scored.push([l, sc]);
    }
    scored.sort((a, b) => a[1] - b[1]);
    return scored.map((x) => x[0]);
  },
};
