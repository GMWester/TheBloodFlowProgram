// BloodTranslate: a Hugging Face tokenizer.json for SentencePiece-style translation models
// (NLLB-200, M2M-100, Marian): Unigram or BPE model, Metaspace pre-tokenizer, byte fallback.
// Ported from Universal Translator (lib/translate/tokenizer.dart). GPL-2.0-only.

export class HfTokenizer {
  static parse(json) {
    const t = new HfTokenizer();
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    const model = j.model;
    t.type = model.type; // Unigram | BPE
    t.byteFallback = model.byte_fallback === true;
    t.vocab = new Map();
    t.idToToken = [];
    t.scores = [];
    t.mergeRank = new Map();
    t.added = new Map();
    t.unkId = 3;
    t.replacement = '▁';
    t.addPrefixSpace = true;
    t.maxPieceLen = 16;
    if (t.type === 'Unigram') {
      const v = model.vocab;
      for (let i = 0; i < v.length; i++) {
        const tok = v[i][0];
        t.vocab.set(tok, i);
        t.idToToken.push(tok);
        t.scores.push(+v[i][1]);
        const len = [...tok].length;
        if (len > t.maxPieceLen) t.maxPieceLen = Math.min(len, 48);
      }
      t.unkId = model.unk_id ?? 3;
    } else {
      let maxId = 0;
      for (const [k, id] of Object.entries(model.vocab)) { t.vocab.set(k, id); if (id > maxId) maxId = id; }
      t.idToToken = new Array(maxId + 1).fill('');
      for (const [k, id] of t.vocab) t.idToToken[id] = k;
      const merges = model.merges || [];
      for (let i = 0; i < merges.length; i++) {
        const m = merges[i];
        t.mergeRank.set(typeof m === 'string' ? m : `${m[0]} ${m[1]}`, i);
      }
      if (model.unk_token && t.vocab.has(model.unk_token)) t.unkId = t.vocab.get(model.unk_token);
    }
    for (const a of j.added_tokens || []) {
      t.added.set(a.content, a.id);
      while (t.idToToken.length <= a.id) t.idToToken.push('');
      t.idToToken[a.id] = a.content;
    }
    const readMeta = (p) => {
      if (!p || typeof p !== 'object') return;
      if (p.type === 'Metaspace') {
        t.replacement = p.replacement || '▁';
        t.addPrefixSpace = p.add_prefix_space !== false && p.prepend_scheme !== 'never';
      }
      for (const k of ['pretokenizers', 'decoders']) for (const x of p[k] || []) readMeta(x);
    };
    readMeta(j.pre_tokenizer);
    t.minScore = t.scores.length ? Math.min(...t.scores) - 10 : -20;
    return t;
  }

  tokenId(token) { return this.added.get(token) ?? this.vocab.get(token); }

  encode(text) {
    let s = String(text).normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    s = s.split(' ').join(this.replacement);
    if (this.addPrefixSpace) s = this.replacement + s;
    // Metaspace splits before each replacement character, keeping it as a prefix
    const words = [];
    let cur = '';
    for (const c of s) {
      if (c === this.replacement && cur) { words.push(cur); cur = ''; }
      cur += c;
    }
    if (cur) words.push(cur);
    const ids = [];
    for (const w of words) for (const id of this.type === 'Unigram' ? this._unigram(w) : this._bpe(w)) ids.push(id);
    return ids;
  }

  _unigram(word) {
    const ch = [...word], n = ch.length;
    const best = new Float64Array(n + 1).fill(-1e30), back = new Int32Array(n + 1).fill(-1), backId = new Int32Array(n + 1).fill(-1);
    best[0] = 0;
    for (let i = 0; i < n; i++) {
      if (best[i] <= -1e29) continue;
      let piece = '';
      for (let l = 1; l <= this.maxPieceLen && i + l <= n; l++) {
        piece += ch[i + l - 1];
        const id = this.vocab.get(piece);
        if (id !== undefined) {
          const sc = best[i] + this.scores[id];
          if (sc > best[i + l]) { best[i + l] = sc; back[i + l] = i; backId[i + l] = id; }
        }
      }
      if (best[i + 1] <= -1e29) { best[i + 1] = best[i] + this.minScore; back[i + 1] = i; backId[i + 1] = -1; }
    }
    const out = [];
    let k = n;
    while (k > 0) {
      const id = backId[k], start = back[k];
      if (id >= 0) out.push(id);
      else out.push(...this._fallback(ch.slice(start, k).join('')).reverse());
      k = start;
    }
    return out.reverse();
  }

  _bpe(word) {
    const direct = this.vocab.get(word);
    if (direct !== undefined) return [direct];
    let parts = [...word];
    while (parts.length > 1) {
      let bestRank = Infinity, bestI = -1;
      for (let i = 0; i < parts.length - 1; i++) {
        const r = this.mergeRank.get(`${parts[i]} ${parts[i + 1]}`);
        if (r !== undefined && r < bestRank) { bestRank = r; bestI = i; }
      }
      if (bestI < 0) break;
      parts = [...parts.slice(0, bestI), parts[bestI] + parts[bestI + 1], ...parts.slice(bestI + 2)];
    }
    const out = [];
    for (const p of parts) {
      const id = this.vocab.get(p);
      if (id !== undefined) out.push(id); else out.push(...this._fallback(p));
    }
    return out;
  }

  _fallback(s) {
    if (!this.byteFallback) return [this.unkId];
    const out = [];
    for (const b of new TextEncoder().encode(s)) {
      const id = this.vocab.get(`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`);
      out.push(id ?? this.unkId);
    }
    return out;
  }

  decode(ids, skip = new Set()) {
    const dec = new TextDecoder();
    const bytes = [];
    let b = '';
    const flush = () => { if (bytes.length) { b += dec.decode(new Uint8Array(bytes)); bytes.length = 0; } };
    for (const id of ids) {
      if (skip.has(id) || id < 0 || id >= this.idToToken.length) continue;
      const t = this.idToToken[id];
      if (this.added.has(t)) continue;
      const m = /^<0x([0-9A-Fa-f]{2})>$/.exec(t);
      if (m) { bytes.push(parseInt(m[1], 16)); continue; }
      flush();
      b += t;
    }
    flush();
    return b.split(this.replacement).join(' ').trim();
  }
}
