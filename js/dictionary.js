// BloodTranslate: offline Wiktionary lookups across the installed packs.
// From Universal Translator (lib/data/dictionary.dart). GPL-2.0-only.
import { normKey, zlibJson } from './text.js';
import { Packs } from './packs.js';

function entryOf(r, edition) {
  const d = zlibJson(r.data);
  const sense = (s) => ({ glosses: s.g || [], tags: s.t || [], topics: s.p || [], examples: s.x || [], formOf: s.f || null, synonyms: s.sy || [] });
  return {
    id: r.id, lang: r.lang, word: r.word, pos: r.pos || '', edition,
    senses: (d.s || []).map(sense), ipa: d.ip || [], forms: d.fm || [], etymology: d.et || null,
    synonyms: d.sy || [], antonyms: d.an || [], derived: d.de || [], related: d.re || [],
  };
}

/** Best IPA for speech (skips weak, unstressed or archaic variants), without brackets. */
export function speakableIpa(e) {
  if (!e.ipa.length) return null;
  const weak = ['unstressed', 'weak', 'obsolete', 'dated', 'archaic', 'rare', 'nonstandard'];
  const pick = e.ipa.find((p) => !weak.some((w) => String(p[1] || '').toLowerCase().includes(w))) || e.ipa[0];
  let s = String(pick[0]).trim();
  if (s.length > 1 && '/['.includes(s[0])) s = s.slice(1);
  if (s && '/]'.includes(s[s.length - 1])) s = s.slice(0, -1);
  return s.split(/[,~]/)[0].trim();
}

export const Dictionary = {
  async db(lang, edition = 'en') { const p = Packs.dbFor(lang, edition); return p ? p : null; },

  /** Entries for a word: the word itself, then lemmas it is a form of. */
  async lookup(lang, query, edition = 'en') {
    const db = await this.db(lang, edition);
    if (!db) return [];
    const key = normKey(query);
    const out = (await db.query('SELECT * FROM entries WHERE lang=? AND norm=? ORDER BY id LIMIT 40', [lang, key])).map((r) => entryOf(r, edition));
    const seen = new Set(out.map((e) => e.id));
    for (const r of await db.query('SELECT e.* FROM forms f JOIN entries e ON e.id=f.entry_id WHERE f.lang=? AND f.norm=? LIMIT 20', [lang, key])) {
      if (!seen.has(r.id)) { seen.add(r.id); out.push(entryOf(r, edition)); }
    }
    return out;
  },

  /** Headwords starting with a prefix. */
  async suggest(lang, prefix, edition = 'en', limit = 30) {
    const db = await this.db(lang, edition);
    if (!db || !String(prefix).trim()) return [];
    const key = normKey(prefix);
    return (await db.query('SELECT DISTINCT word FROM entries WHERE lang=? AND norm >= ? AND norm < ? ORDER BY norm LIMIT ?', [lang, key, `${key}\u{10FFFF}`, limit])).map((r) => r.word);
  },

  /** Words of a language whose meaning contains the text (reverse dictionary, FTS5). */
  async searchMeaning(lang, text, edition = 'en', limit = 40) {
    const db = await this.db(lang, edition);
    if (!db) return [];
    const q = String(text).split(/\s+/).filter(Boolean).map((w) => `"${w.replace(/"/g, '')}"`).join(' ');
    if (!q) return [];
    try {
      // the 400 best matches (bm25: short glosses with the words first)
      const ids = (await db.query('SELECT rowid FROM gloss_fts WHERE gloss_fts MATCH ? ORDER BY rank LIMIT 400', [q])).map((r) => r.rowid);
      if (!ids.length) return [];
      const rows = (await db.query(`SELECT * FROM entries WHERE id IN (${ids.join(',')}) AND lang=?`, [lang])).map((r) => entryOf(r, edition));
      const t = String(text).toLowerCase().trim().replace(/^(to|a|an|the) /, '');
      // exact meaning first; among those, the one where it is an earlier sense, then the word
      // with more senses (common words have many), then the shorter word
      const score = (e) => {
        let best = 1000, at = 99;
        e.senses.forEach((s, i) => {
          for (const g of s.glosses) {
            const gl = g.toLowerCase();
            // "dog (Canis lupus familiaris)" is an exact "dog": qualifiers in brackets do not count
            if (gl.split(/[;,]/).map((x) => x.replace(/\s*\([^)]*\)/g, '').trim().replace(/^(to|a|an|the) /, '')).includes(t)) { if (best > 0 || i < at) at = i; best = 0; }
            if (best > 0) best = Math.min(best, gl.length);
          }
        });
        return best * 1000 + Math.min(at, 99) * 10 - Math.min(e.senses.length, 9);
      };
      const sc = new Map(rows.map((e) => [e, score(e)]));
      return rows.sort((a, b) => sc.get(a) - sc.get(b) || a.word.length - b.word.length).slice(0, limit);
    } catch { return []; }
  },

  /**
   * Translations of a word using Wiktionary translation tables (English senses as the pivot),
   * then meanings as a fallback: [{ sourceWord, pos, gloss, targets: [{ word, roman, tags }] }].
   */
  async translateWord(from, to, word) {
    const out = [];
    const fromDb = await this.db(from), toDb = await this.db(to);
    if (!fromDb) return out;
    let key = normKey(word);
    let senseRows = await fromDb.query('SELECT DISTINCT sense_id FROM tr WHERE lang=? AND norm=?', [from, key]);
    if (!senseRows.length) {
      const lemma = await fromDb.query('SELECT e.norm FROM forms f JOIN entries e ON e.id=f.entry_id WHERE f.lang=? AND f.norm=? LIMIT 1', [from, key]);
      if (lemma.length) { key = lemma[0].norm; senseRows = await fromDb.query('SELECT DISTINCT sense_id FROM tr WHERE lang=? AND norm=?', [from, key]); }
    }
    const ids = senseRows.map((r) => r.sense_id);
    if (ids.length) {
      const idList = ids.slice(0, 300).join(',');
      const senses = new Map((await fromDb.query(`SELECT * FROM senses WHERE id IN (${idList})`)).map((r) => [r.id, r]));
      const targets = new Map();
      if (to === 'en') {
        for (const s of senses.values()) targets.set(s.id, [{ word: s.word, roman: '', tags: '' }]);
      } else if (toDb) {
        for (const r of await toDb.query(`SELECT * FROM tr WHERE sense_id IN (${idList}) AND lang=?`, [to])) {
          if (!targets.has(r.sense_id)) targets.set(r.sense_id, []);
          targets.get(r.sense_id).push({ word: r.word, roman: r.roman || '', tags: r.tags || '' });
        }
      }
      for (const id of ids) {
        const s = senses.get(id), t = targets.get(id);
        if (s && t && t.length) out.push({ sourceWord: s.word, pos: s.pos || '', gloss: s.gloss || '', targets: t });
      }
    }
    if (out.length) return out;
    // through meanings: the word's English glosses, then words of the other language with that meaning
    for (const e of await this.lookup(from, word)) {
      for (const s of e.senses.filter((x) => !x.formOf).slice(0, 6)) {
        const gloss = s.glosses[0] || '';
        if (!gloss) continue;
        if (to === 'en') { out.push({ sourceWord: e.word, pos: e.pos, gloss, targets: [{ word: gloss, roman: '', tags: '' }] }); continue; }
        if (!toDb) continue;
        const head = gloss.split(/[;,(]/)[0].trim();
        if (head.split(' ').length > 4) continue;
        const cands = await this.searchMeaning(to, head, 'en', 5);
        if (cands.length) out.push({ sourceWord: e.word, pos: e.pos, gloss, targets: cands.map((c) => ({ word: c.word, roman: '', tags: c.pos })) });
      }
    }
    return out;
  },

  /** Pronunciation of one word, if Wiktionary has one. */
  async ipaFor(lang, word) {
    const db = await this.db(lang);
    if (!db) return null;
    const r = await db.query('SELECT ipa FROM ipa WHERE lang=? AND norm=?', [lang, normKey(word)]);
    return r.length ? r[0].ipa : null;
  },

  /** Learned grapheme-to-phoneme rules and frequent characters of a language. */
  async langInfo(lang) {
    const db = await this.db(lang);
    if (!db) return {};
    const r = await db.query('SELECT g2p, chars FROM langs WHERE code=?', [lang]);
    return r.length ? { g2p: r[0].g2p, chars: r[0].chars } : {};
  },
};
