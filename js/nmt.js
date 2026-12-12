// BloodTranslate: offline neural machine translation with ONNX Runtime Web (encoder-decoder
// models exported by Hugging Face Optimum: NLLB-200, M2M-100), greedy decoding with a
// key/value cache. Ported from Universal Translator (lib/translate/nmt.dart). GPL-2.0-only.
import { HfTokenizer } from './tokenizer.js';

const MACRO = {
  zh: 'zho_Hans', ar: 'arb_Arab', fa: 'pes_Arab', ms: 'zsm_Latn', sw: 'swh_Latn',
  et: 'est_Latn', lv: 'lvs_Latn', uz: 'uzn_Latn', mn: 'khk_Cyrl', ne: 'npi_Deva',
  sq: 'als_Latn', om: 'gaz_Latn', ku: 'kmr_Latn', ps: 'pbt_Arab', no: 'nob_Latn',
  nb: 'nob_Latn', az: 'azj_Latn', qu: 'quy_Latn', yi: 'ydd_Hebr', gn: 'grn_Latn',
  ay: 'ayr_Latn', kr: 'knc_Latn', mg: 'plt_Latn', or: 'ory_Orya', tw: 'twi_Latn',
  cmn: 'zho_Hans', 'zh-Hant': 'zho_Hant', yue: 'yue_Hant', he: 'heb_Hebr', iw: 'heb_Hebr',
  sr: 'srp_Cyrl', bs: 'bos_Latn', hr: 'hrv_Latn', pa: 'pan_Guru', ks: 'kas_Arab',
  sd: 'snd_Arab', tl: 'tgl_Latn', fil: 'tgl_Latn',
};

export function splitSentences(p) {
  const s = (p.match(/[^.!?。！？]+[.!?。！？]*\s*/g) || []).map((x) => x.trim()).filter(Boolean);
  return s.length ? s : [p];
}

/** no_repeat_ngram_size = 3 */
function blocksRepeat(g, next) {
  if (g.length < 3) return false;
  const a = g[g.length - 2], b = g[g.length - 1];
  for (let i = 0; i + 2 < g.length; i++) if (g[i] === a && g[i + 1] === b && g[i + 2] === next) return true;
  return false;
}

export class NmtModel {
  /**
   * @param ort       the onnxruntime-web namespace
   * @param spec      model spec (app_config.json of Universal Translator)
   * @param read      async (role) => Uint8Array for 'encoder', 'decoder', 'decoderWithPast'
   *                  (null when that file is not there), and text for 'tokenizer', 'config'
   * @param langOf    (code) => { iso3, scripts } of a language, for NLLB codes
   * @param opts      { usePast: true, sessionOptions }
   */
  static async load(ort, spec, read, langOf, opts = {}) {
    const m = new NmtModel();
    m.ort = ort;
    m.spec = spec;
    m.langOf = langOf || (() => null);
    m.tok = HfTokenizer.parse(await read('tokenizer'));
    const cfg = JSON.parse(await read('config'));
    m.eos = cfg.eos_token_id ?? 2;
    m.decoderStart = cfg.decoder_start_token_id ?? m.eos;
    m.pad = cfg.pad_token_id ?? 1;
    const so = Object.assign({ executionProviders: ['wasm'], graphOptimizationLevel: 'all' }, opts.sessionOptions || {});
    const make = async (role) => {
      let bytes = await read(role);
      if (!bytes) return null;
      const s = await ort.InferenceSession.create(bytes, so);
      bytes = null;
      return s;
    };
    m.enc = await make('encoder');
    m.dec = await make('decoder');
    m.decPast = opts.usePast === false ? null : await make('decoderWithPast').catch(() => null);
    m.langTokens = new Map();
    for (const [t, id] of m.tok.added) {
      if (/^[a-z]{3}_[A-Z][a-z]{3}$/.test(t)) m.langTokens.set(t, id);
      const mm = /^__([a-z]{2,3})__$/.exec(t);
      if (mm) m.langTokens.set(mm[1], id);
    }
    return m;
  }

  async close() {
    for (const s of [this.enc, this.dec, this.decPast]) if (s) await s.release().catch(() => {});
    this.enc = this.dec = this.decPast = null;
  }

  /** Token id for a language, or null if the model does not know it. */
  langToken(code) {
    if (this.spec.langTokenStyle === 'm2m') return this.langTokens.get(code) ?? this.langTokens.get(code.split('-')[0]) ?? null;
    const direct = MACRO[code];
    if (direct && this.langTokens.has(direct)) return this.langTokens.get(direct);
    const l = this.langOf(code);
    const iso3 = (l && l.iso3) || (code.length === 3 ? code : null);
    if (!iso3) return null;
    const cands = [...this.langTokens.keys()].filter((k) => k.startsWith(`${iso3}_`));
    if (!cands.length) return null;
    for (const sc of (l && l.scripts) || []) for (const c of cands) if (c.endsWith(`_${sc}`)) return this.langTokens.get(c);
    return this.langTokens.get(cands[0]);
  }

  supports(code) { return this.langToken(code) != null; }

  async translate(text, from, to, onPart) {
    const src = this.langToken(from), tgt = this.langToken(to);
    if (src == null || tgt == null) throw new Error(`Language not supported by ${this.spec.name}`);
    const out = [];
    for (const para of String(text).split('\n')) {
      if (!para.trim()) { out.push(''); continue; }
      const parts = [];
      for (const s of splitSentences(para)) {
        parts.push(await this.translateSentence(s, src, tgt));
        if (onPart) onPart([...out, parts.join(' ')].join('\n'));
      }
      out.push(parts.join(' '));
    }
    return out.join('\n');
  }

  async translateSentence(s, src, tgt) {
    const T = this.ort.Tensor;
    const i64 = (arr, dims) => new T('int64', BigInt64Array.from(arr, (x) => BigInt(x)), dims);
    // ONNX Runtime's worker takes over the buffers it is given: tensors used again get a copy
    const fresh = (x) => new T(x.type, x.data.slice(), x.dims);
    let ids = this.tok.encode(s);
    if (ids.length > 400) ids = ids.slice(0, 400);
    // NLLB/M2M source format: [src_lang] tokens </s>
    const input = [src, ...ids, this.eos];
    const n = input.length;
    const mask = i64(new Array(n).fill(1), [1, n]);
    const encOut = await this.enc.run({ input_ids: i64(input, [1, n]), attention_mask: fresh(mask) });
    const hidden = encOut[this.enc.outputNames[0]];
    const generated = [this.decoderStart, tgt];
    const maxLen = Math.max(16, Math.min(512, n * 2 + 16));
    let past = {};
    for (let step = 0; generated.length < maxLen; step++) {
      const usePast = !!this.decPast && step > 0;
      const sess = usePast ? this.decPast : this.dec;
      const feed = usePast ? [generated[generated.length - 1]] : generated;
      const inputs = {};
      for (const name of sess.inputNames) {
        if (name === 'input_ids') inputs[name] = i64(feed, [1, feed.length]);
        else if (name === 'encoder_attention_mask') inputs[name] = fresh(mask);
        else if (name === 'encoder_hidden_states') inputs[name] = fresh(hidden);
        else if (name.startsWith('past_key_values') && past[name]) inputs[name] = fresh(past[name]);
      }
      const outs = await sess.run(inputs);
      const logits = outs.logits, vocab = logits.dims[logits.dims.length - 1];
      const data = logits.data, off = data.length - vocab;
      let best = -1, bestV = -Infinity;
      for (let i = 0; i < vocab; i++) {
        const v = data[off + i];
        if (v > bestV && i !== this.pad && !blocksRepeat(generated, i)) { bestV = v; best = i; }
      }
      // keep the new key/value caches; the encoder's cache from the first step stays
      if (this.decPast) {
        const next = {};
        for (const k of Object.keys(outs)) if (k.startsWith('present')) next[k.replace('present', 'past_key_values')] = outs[k];
        for (const k of Object.keys(past)) if (!next[k]) next[k] = past[k];
        past = next;
      }
      if (best < 0 || best === this.eos) break;
      generated.push(best);
    }
    return this.tok.decode(generated.slice(2), new Set([this.eos, this.pad, this.decoderStart]));
  }
}
