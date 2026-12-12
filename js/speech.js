// BloodTranslate: text to IPA (Wiktionary pronunciations, letter rules learned from them, a
// small table for common alphabets) and speech with IPAReader (https://github.com/GMWester/IPAReader)
// compiled to WebAssembly. From Universal Translator (lib/speech/speech.dart, g2p.dart). GPL-2.0-only.
import { Dictionary, speakableIpa } from './dictionary.js';

const BASIC = {"a": "a", "b": "b", "c": "k", "d": "d", "e": "e", "f": "f", "g": "ɡ", "h": "h", "i": "i", "j": "j", "k": "k", "l": "l", "m": "m", "n": "n", "o": "o", "p": "p", "q": "k", "r": "r", "s": "s", "t": "t", "u": "u", "v": "v", "w": "w", "x": "ks", "y": "y", "z": "z", "ß": "s", "æ": "æ", "ø": "ø", "œ": "œ", "ð": "ð", "þ": "θ", "ł": "w", "đ": "d", "ı": "ɯ", "ŋ": "ŋ", "ɛ": "ɛ", "ɔ": "ɔ", "ə": "ə", "а": "a", "б": "b", "в": "v", "г": "ɡ", "д": "d", "е": "je", "ё": "jo", "ж": "ʐ", "з": "z", "и": "i", "й": "j", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "x", "ц": "t͡s", "ч": "t͡ɕ", "ш": "ʂ", "щ": "ɕː", "ъ": "", "ы": "ɨ", "ь": "ʲ", "э": "e", "ю": "ju", "я": "ja", "і": "i", "ї": "ji", "є": "je", "ґ": "ɡ", "ў": "w", "ј": "j", "љ": "ʎ", "њ": "ɲ", "ћ": "t͡ɕ", "ђ": "d͡ʑ", "џ": "d͡ʒ", "ѕ": "d͡z", "ә": "æ", "ө": "ø", "ү": "y", "ң": "ŋ", "ғ": "ʁ", "қ": "q", "ұ": "ʊ", "һ": "h", "α": "a", "β": "v", "γ": "ɣ", "δ": "ð", "ε": "e", "ζ": "z", "η": "i", "θ": "θ", "ι": "i", "κ": "k", "λ": "l", "μ": "m", "ν": "n", "ξ": "ks", "ο": "o", "π": "p", "ρ": "r", "σ": "s", "ς": "s", "τ": "t", "υ": "i", "φ": "f", "χ": "x", "ψ": "ps", "ω": "o", "ա": "ɑ", "բ": "b", "գ": "ɡ", "դ": "d", "ե": "ɛ", "զ": "z", "է": "ɛ", "ը": "ə", "թ": "tʰ", "ժ": "ʒ", "ի": "i", "լ": "l", "խ": "χ", "ծ": "t͡s", "կ": "k", "հ": "h", "ձ": "d͡z", "ղ": "ʁ", "ճ": "t͡ʃ", "մ": "m", "յ": "j", "ն": "n", "շ": "ʃ", "ո": "ɔ", "չ": "t͡ʃʰ", "պ": "p", "ջ": "d͡ʒ", "ռ": "r", "ս": "s", "վ": "v", "տ": "t", "ր": "ɾ", "ց": "t͡sʰ", "ւ": "v", "փ": "pʰ", "ք": "kʰ", "օ": "o", "ֆ": "f", "ა": "ɑ", "ბ": "b", "გ": "ɡ", "დ": "d", "ე": "ɛ", "ვ": "v", "ზ": "z", "თ": "tʰ", "ი": "i", "კ": "kʼ", "ლ": "l", "მ": "m", "ნ": "n", "ო": "ɔ", "პ": "pʼ", "ჟ": "ʒ", "რ": "r", "ს": "s", "ტ": "tʼ", "უ": "u", "ფ": "pʰ", "ქ": "kʰ", "ღ": "ɣ", "ყ": "qʼ", "შ": "ʃ", "ჩ": "t͡ʃʰ", "ც": "t͡sʰ", "ძ": "d͡z", "წ": "t͡sʼ", "ჭ": "t͡ʃʼ", "ხ": "x", "ჯ": "d͡ʒ", "ჰ": "h", "א": "ʔ", "ב": "b", "ג": "ɡ", "ד": "d", "ה": "h", "ו": "v", "ז": "z", "ח": "χ", "ט": "t", "י": "j", "כ": "k", "ך": "χ", "ל": "l", "מ": "m", "ם": "m", "נ": "n", "ן": "n", "ס": "s", "ע": "ʔ", "פ": "p", "ף": "f", "צ": "t͡s", "ץ": "t͡s", "ק": "k", "ר": "ʁ", "ש": "ʃ", "ת": "t", "ا": "aː", "ب": "b", "ت": "t", "ث": "θ", "ج": "d͡ʒ", "ح": "ħ", "خ": "x", "د": "d", "ذ": "ð", "ر": "r", "ز": "z", "س": "s", "ش": "ʃ", "ص": "sˤ", "ض": "dˤ", "ط": "tˤ", "ظ": "ðˤ", "ع": "ʕ", "غ": "ɣ", "ف": "f", "ق": "q", "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w", "ي": "j", "ى": "aː", "ة": "a", "ء": "ʔ", "أ": "ʔa", "إ": "ʔi", "آ": "ʔaː", "ؤ": "ʔ", "ئ": "ʔ", "پ": "p", "چ": "t͡ʃ", "ژ": "ʒ", "گ": "ɡ", "ک": "k", "ی": "i", "क": "k", "ख": "kʰ", "ग": "ɡ", "घ": "ɡʱ", "ङ": "ŋ", "च": "t͡ʃ", "छ": "t͡ʃʰ", "ज": "d͡ʒ", "झ": "d͡ʒʱ", "ञ": "ɲ", "ट": "ʈ", "ठ": "ʈʰ", "ड": "ɖ", "ढ": "ɖʱ", "ण": "ɳ", "त": "t̪", "थ": "t̪ʰ", "द": "d̪", "ध": "d̪ʱ", "न": "n", "प": "p", "फ": "pʰ", "ब": "b", "भ": "bʱ", "म": "m", "य": "j", "र": "r", "ल": "l", "व": "ʋ", "श": "ʃ", "ष": "ʂ", "स": "s", "ह": "ɦ", "अ": "ə", "आ": "aː", "इ": "ɪ", "ई": "iː", "उ": "ʊ", "ऊ": "uː", "ए": "eː", "ऐ": "ɛː", "ओ": "oː", "औ": "ɔː", "ก": "k", "ข": "kʰ", "ค": "kʰ", "ง": "ŋ", "จ": "t͡ɕ", "ฉ": "t͡ɕʰ", "ช": "t͡ɕʰ", "ซ": "s", "ญ": "j", "ด": "d", "ต": "t", "ถ": "tʰ", "ท": "tʰ", "น": "n", "บ": "b", "ป": "p", "ผ": "pʰ", "พ": "pʰ", "ฟ": "f", "ม": "m", "ย": "j", "ร": "r", "ล": "l", "ว": "w", "ส": "s", "ห": "h", "อ": "ʔ", "ะ": "a", "า": "aː", "ิ": "i", "ี": "iː", "ุ": "u", "ู": "uː", "เ": "eː", "แ": "ɛː", "โ": "oː"};
const KANA = {"あ": "a", "い": "i", "う": "ɯ", "え": "e", "お": "o", "か": "ka", "き": "ki", "く": "kɯ", "け": "ke", "こ": "ko", "さ": "sa", "し": "ɕi", "す": "sɯ", "せ": "se", "そ": "so", "た": "ta", "ち": "t͡ɕi", "つ": "t͡sɯ", "て": "te", "と": "to", "な": "na", "に": "ɲi", "ぬ": "nɯ", "ね": "ne", "の": "no", "は": "ha", "ひ": "çi", "ふ": "ɸɯ", "へ": "he", "ほ": "ho", "ま": "ma", "み": "mi", "む": "mɯ", "め": "me", "も": "mo", "や": "ja", "ゆ": "jɯ", "よ": "jo", "ら": "ɾa", "り": "ɾi", "る": "ɾɯ", "れ": "ɾe", "ろ": "ɾo", "わ": "wa", "を": "o", "ん": "ɴ", "が": "ɡa", "ぎ": "ɡi", "ぐ": "ɡɯ", "げ": "ɡe", "ご": "ɡo", "ざ": "za", "じ": "d͡ʑi", "ず": "zɯ", "ぜ": "ze", "ぞ": "zo", "だ": "da", "で": "de", "ど": "do", "ば": "ba", "び": "bi", "ぶ": "bɯ", "べ": "be", "ぼ": "bo", "ぱ": "pa", "ぴ": "pi", "ぷ": "pɯ", "ぺ": "pe", "ぽ": "po", "っ": "ʔ", "ー": "ː", "ア": "a", "イ": "i", "ウ": "ɯ", "エ": "e", "オ": "o", "カ": "ka", "キ": "ki", "ク": "kɯ", "ケ": "ke", "コ": "ko", "サ": "sa", "シ": "ɕi", "ス": "sɯ", "セ": "se", "ソ": "so", "タ": "ta", "チ": "t͡ɕi", "ツ": "t͡sɯ", "テ": "te", "ト": "to", "ナ": "na", "ニ": "ɲi", "ヌ": "nɯ", "ネ": "ne", "ノ": "no", "ハ": "ha", "ヒ": "çi", "フ": "ɸɯ", "ヘ": "he", "ホ": "ho", "マ": "ma", "ミ": "mi", "ム": "mɯ", "メ": "me", "モ": "mo", "ヤ": "ja", "ユ": "jɯ", "ヨ": "jo", "ラ": "ɾa", "リ": "ɾi", "ル": "ɾɯ", "レ": "ɾe", "ロ": "ɾo", "ワ": "wa", "ヲ": "o", "ン": "ɴ", "ガ": "ɡa", "ギ": "ɡi", "グ": "ɡɯ", "ゲ": "ɡe", "ゴ": "ɡo", "ザ": "za", "ジ": "d͡ʑi", "ズ": "zɯ", "ゼ": "ze", "ゾ": "zo", "ダ": "da", "デ": "de", "ド": "do", "バ": "ba", "ビ": "bi", "ブ": "bɯ", "ベ": "be", "ボ": "bo", "パ": "pa", "ピ": "pi", "プ": "pɯ", "ペ": "pe", "ポ": "po", "ッ": "ʔ"};
const IPA_SYMBOLS = new Set(["ɐ", "ɑ", "ɒ", "ɓ", "ɕ", "ɖ", "ɗ", "ɘ", "ɚ", "ɜ", "ɝ", "ɞ", "ɟ", "ɠ", "ɡ", "ɢ", "ɣ", "ɤ", "ɥ", "ɦ", "ɧ", "ɨ", "ɪ", "ɫ", "ɬ", "ɭ", "ɮ", "ɯ", "ɰ", "ɱ", "ɲ", "ɳ", "ɴ", "ɵ", "ɶ", "ɸ", "ɹ", "ɺ", "ɻ", "ɽ", "ɾ", "ʀ", "ʁ", "ʂ", "ʃ", "ʄ", "ʈ", "ʉ", "ʊ", "ʋ", "ʌ", "ʍ", "ʎ", "ʏ", "ʐ", "ʑ", "ʒ", "ʔ", "ʕ", "ʙ", "ʛ", "ʜ", "ʝ", "ʟ", "ʡ", "ʢ", "χ", "β", "θ"]);
const HANGUL_INI = ["k", "k͈", "n", "t", "t͈", "ɾ", "m", "p", "p͈", "s", "s͈", "", "t͡ɕ", "t͡ɕ͈", "t͡ɕʰ", "kʰ", "tʰ", "pʰ", "h"];
const HANGUL_MED = ["a", "ɛ", "ja", "jɛ", "ʌ", "e", "jʌ", "je", "o", "wa", "wɛ", "we", "jo", "u", "wʌ", "we", "wi", "ju", "ɯ", "ɰi", "i"];
const HANGUL_FIN = ["", "k̚", "k̚", "k̚", "n", "n", "n", "t̚", "l", "k̚", "m", "l", "l", "l", "p̚", "l", "m", "p̚", "p̚", "t̚", "t̚", "ŋ", "t̚", "t̚", "k̚", "t̚", "p̚", "t̚"];

const indicMark = (r) => { const o = (r - 0x0900) % 0x80; return (o >= 0x00 && o <= 0x03) || (o >= 0x3a && o <= 0x4f) || (o >= 0x51 && o <= 0x57) || o === 0x62 || o === 0x63; };
const isCombining = (r) => (r >= 0x0300 && r <= 0x036f) || (r >= 0x1ab0 && r <= 0x1aff) || (r >= 0x1dc0 && r <= 0x1dff) || (r >= 0x20d0 && r <= 0x20ff)
  || (r >= 0x0900 && r <= 0x0dff && indicMark(r)) || (r >= 0x064b && r <= 0x065f) || (r >= 0x0591 && r <= 0x05c7);
const LETTER = /[\p{L}\p{M}]/u;

function hangul(cp) {
  const s = cp - 0xac00;
  return HANGUL_INI[Math.floor(s / 588)] + HANGUL_MED[Math.floor((s % 588) / 28)] + HANGUL_FIN[s % 28];
}

/** The most typical IPA of a letter of a common alphabet (only when no Wiktionary data exists). */
export function basicLetterIpa(ch) {
  if (!ch) return null;
  const first = ch.codePointAt(0);
  if (first >= 0xac00 && first <= 0xd7a3) return hangul(first);
  const s = String.fromCodePoint(ch.normalize('NFD').codePointAt(0));
  return BASIC[s] ?? KANA[s] ?? (IPA_SYMBOLS.has(s) ? s : null);
}

export function graphemes(word) {
  const out = [];
  for (const ch of String(word).toLowerCase().normalize('NFC')) {
    const r = ch.codePointAt(0);
    if (isCombining(r) && out.length) out[out.length - 1] += ch;
    else if (LETTER.test(ch)) out.push(ch);
  }
  return out;
}

/** Grapheme-to-phoneme rules learned from a language's Wiktionary pronunciations. */
export class LearnedG2p {
  constructor(rules, minTwo = 3) { this.rules = rules; this.minTwo = minTwo; }
  static fromJson(s) {
    const j = JSON.parse(s);
    const rules = new Map();
    for (const [k, v] of Object.entries(j.r)) rules.set(k, v.map((e) => ({ ctx: e[0], phon: e[1], n: e[2] })));
    return new LearnedG2p(rules, j.m2 ?? 3);
  }
  convert(word) {
    const g = graphemes(word);
    if (!g.length) return null;
    let b = '', i = 0, hits = 0;
    while (i < g.length) {
      let phon = null, used = 1;
      if (i + 1 < g.length) {
        const r2 = this.rules.get(g[i] + g[i + 1]);
        if (r2 && r2[0].n >= this.minTwo) { phon = this.pick(r2, g, i, 2); used = 2; }
      }
      if (phon === null) { const r1 = this.rules.get(g[i]); if (r1) phon = this.pick(r1, g, i, 1); }
      if (phon === null) phon = basicLetterIpa(g[i]) ?? ''; else hits++;
      b += phon;
      i += used;
    }
    return hits === 0 && !b ? null : b;
  }
  pick(rs, g, i, len) {
    const left = `L${i > 0 ? g[i - 1] : '^'}`, right = `R${i + len < g.length ? g[i + len] : '$'}`;
    let best = null;
    for (const r of rs) if ((r.ctx === left || r.ctx === right) && (!best || r.n > best.n)) best = r;
    return (best || rs[0]).phon;
  }
}

const TOKEN = /[\p{L}\p{M}\p{N}'’\-]+|[.,!?;:¿¡。、，！？]/gu;
const NO_SPACE = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const PUNCT = { '。': '.', '、': ',', '，': ',', '！': '!', '？': '?', '¿': '', '¡': '' };

let engine = null;
async function ipareader() {
  if (!engine) engine = import('../vendor/ipareader/ipareader.mjs').then((m) => m.default());
  return engine;
}

export const Speech = {
  g2p: new Map(),
  settings: { voice: 'female', speed: 1, pitch: 0 },
  ctx: null,
  source: null,

  async rules(lang) {
    if (this.g2p.has(lang)) return this.g2p.get(lang);
    let r = null;
    try { const s = (await Dictionary.langInfo(lang)).g2p; if (s) r = LearnedG2p.fromJson(s); } catch {}
    this.g2p.set(lang, r);
    return r;
  },

  /** Text in a language to IPA for IPAReader. */
  async textToIpa(lang, text) {
    const out = [];
    for (const m of String(text).matchAll(TOKEN)) {
      const tok = m[0];
      if ('.,!?;:¿¡。、，！？'.includes(tok)) { const p = PUNCT[tok] ?? tok; if (p) out.push(p); continue; }
      if (NO_SPACE.test(tok)) out.push(...(await this.segmentIpa(lang, tok)));
      else out.push(await this.wordIpa(lang, tok));
    }
    return out.filter(Boolean).join(' ').replace(/ ([,.?!])/g, '$1');
  },

  async wordIpa(lang, w) {
    const ipa = await Dictionary.ipaFor(lang, w);
    if (ipa) return ipa;
    const r = await this.rules(lang);
    const g = r && r.convert(w);
    if (g) return g;
    const b = graphemes(w).map((c) => basicLetterIpa(c) ?? '').join('');
    return b;
  },

  /** Longest dictionary match for scripts written without spaces. */
  async segmentIpa(lang, s) {
    const chars = [...s], out = [];
    let i = 0;
    while (i < chars.length) {
      let hit = null, len = 1;
      for (let l = Math.min(8, chars.length - i); l >= 1; l--) {
        const ipa = await Dictionary.ipaFor(lang, chars.slice(i, i + l).join(''));
        if (ipa) { hit = ipa; len = l; break; }
      }
      out.push(hit ?? basicLetterIpa(chars[i]) ?? '');
      i += len;
    }
    return out;
  },

  async speakText(lang, text) { return this.speakIpa(await this.textToIpa(lang, text)); },
  async speakEntry(e) { return this.speakIpa(speakableIpa(e) ?? (await this.textToIpa(e.lang, e.word))); },

  /** PCM samples (Float32Array, 22050 Hz) for IPA. */
  async synth(ipa) {
    const m = await ipareader();
    const voice = this.settings.voice === 'male' ? 'male' : 'female';
    const n = m.lengthBytesUTF8(ipa) + 1, s = m._malloc(n), v = m._malloc(16), np = m._malloc(4);
    try {
      m.stringToUTF8(ipa, s, n);
      m.stringToUTF8(voice, v, 16);
      const p = m._bf_synth(s, v, 22050, +this.settings.speed || 1, +this.settings.pitch || 0, np);
      const count = m.HEAP32[np >> 2];
      if (!p) return new Float32Array(0);
      const pcm = m.HEAPF32.slice(p >> 2, (p >> 2) + count);
      m._bf_free(p);
      return pcm;
    } finally { m._free(s); m._free(v); m._free(np); }
  },

  async speakIpa(ipa) {
    if (!String(ipa || '').trim()) return;
    const pcm = await this.synth(ipa);
    if (!pcm.length) return;
    this.stop();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!this.ctx) this.ctx = new Ctx();
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    const buf = this.ctx.createBuffer(1, pcm.length, 22050);
    buf.copyToChannel ? buf.copyToChannel(pcm, 0) : buf.getChannelData(0).set(pcm);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    src.start();
    this.source = src;
    return new Promise((res) => { src.onended = res; });
  },

  stop() { if (this.source) { try { this.source.stop(); } catch {} this.source = null; } },
};
