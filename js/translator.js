// BloodTranslate: sentence translation. The neural model when it knows both languages, else a
// Wiktionary word-by-word translation re-ordered with the target language's word-order rules
// (WALS). From Universal Translator (lib/translate/translator.dart). GPL-2.0-only.
import { Dictionary } from './dictionary.js';
import { Grammar } from './grammar.js';
import { Packs } from './packs.js';
import { Models } from './models.js';
import { splitSentences } from './nmt.js';

const TOKEN = /[\p{L}\p{M}\p{N}'’\-]+|[^\s\p{L}\p{M}\p{N}]+/gu;

function reorder(w, from, to) {
  const fa = Grammar.valueOf(from, '87A'), ta = Grammar.valueOf(to, '87A');
  // 87A: 1 = adjective-noun, 2 = noun-adjective
  if (fa && ta && fa !== ta && (fa === '1' || fa === '2') && (ta === '1' || ta === '2')) {
    const first = fa === '1' ? 'adj' : 'noun', second = fa === '1' ? 'noun' : 'adj';
    for (let i = 0; i + 1 < w.length; i++) {
      if (w[i].pos === first && w[i + 1].pos === second) { [w[i], w[i + 1]] = [w[i + 1], w[i]]; i++; }
    }
  }
  const fo = Grammar.valueOf(from, '81A'), tord = Grammar.valueOf(to, '81A');
  // 81A: 1 SOV, 2 SVO, 3 VSO
  if (fo === '2' && tord === '1') {
    const vi = w.findIndex((x) => x.pos === 'verb');
    let end = -1;
    for (let i = w.length - 1; i >= 0; i--) if (w[i].pos !== 'punct') { end = i; break; }
    if (vi >= 0 && end > vi) { const [v] = w.splice(vi, 1); w.splice(end, 0, v); }
  } else if (fo === '1' && tord === '2') {
    let vi = -1;
    for (let i = w.length - 1; i >= 0; i--) if (w[i].pos === 'verb') { vi = i; break; }
    const subjEnd = w.findIndex((x) => x.pos === 'noun' || x.pos === 'pron');
    if (subjEnd >= 0 && vi > subjEnd + 1) { const [v] = w.splice(vi, 1); w.splice(subjEnd + 1, 0, v); }
  }
  return w;
}

export const Translator = {
  /** { text, method: 'neural' | 'dictionary' | 'none', notes: [...] } */
  async translate(text, from, to, { modelId, usePast, onPart } = {}) {
    if (!String(text).trim()) return { text: '', method: 'none', notes: [] };
    if (from === to) return { text, method: 'none', notes: [] };
    const m = await Models.model(modelId, usePast);
    if (m && m.supports(from) && m.supports(to)) {
      const out = await m.translate(text, from, to, onPart);
      return { text: out, method: 'neural', notes: [`${m.spec.name} · offline`] };
    }
    return this.dictionaryTranslate(text, from, to);
  },

  async dictionaryTranslate(text, from, to) {
    const notes = [];
    if (!Packs.dbFor(from)) notes.push(`missing:${from}`);
    if (to !== 'en' && !Packs.dbFor(to)) notes.push(`missing:${to}`);
    const sentences = [];
    for (const sentence of splitSentences(text)) {
      const words = [];
      for (const m of sentence.matchAll(TOKEN)) {
        const tok = m[0];
        if (!/\p{L}/u.test(tok)) { words.push({ src: tok, out: tok, pos: 'punct' }); continue; }
        const groups = await Dictionary.translateWord(from, to, tok);
        const entries = await Dictionary.lookup(from, tok);
        const pos = entries.length ? entries[0].pos : '';
        words.push({ src: tok, out: groups.length && groups[0].targets.length ? groups[0].targets[0].word : tok, pos });
      }
      sentences.push(reorder(words, from, to).map((w) => w.out).join(' ').replace(/ ([.,!?;:])/g, '$1'));
    }
    notes.push('approximate');
    return { text: sentences.join(' '), method: 'dictionary', notes };
  },
};
