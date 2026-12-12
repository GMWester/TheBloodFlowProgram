# BloodTranslate

An offline translator, dictionary, grammar reference and character chart for all languages, with
speech, for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram). It is the
BloodFlow version of [Universal Translator](https://github.com/GMWester/Universal-transator) and
uses the same data: its dictionary packs and translation models are downloaded from that
project's releases.

| Page | What it does |
|---|---|
| **Translate** | Translates sentences offline with a neural model (NLLB-200: 200 languages, or M2M-100: 100 languages) running on your device (ONNX Runtime in WebAssembly). For language pairs the model does not know, it translates word by word from Wiktionary and reorders the words with the target language's word-order rules (WALS); the result is marked *approximate*. Text and results can be spoken. |
| **Dictionary** | From any language to any other: every Wiktionary meaning (tags, examples, synonyms), pronunciations (IPA, each one can be spoken), inflected forms, etymology, synonyms, antonyms and related words, and the translations into a second language. Inflected forms ("huizen", "went") find their lemma. **Search by meaning** is a reverse dictionary. Optional Urban Dictionary tab (online slang, English). |
| **Grammar** | Every grammar rule known for a language (WALS + Grambank: 387 features for 3,500+ languages), grouped, with the chapter texts and glossed examples. **Compare** lines up two languages and can show only the differences. |
| **Characters** | The alphabet, capital letters, extra letters, digits and punctuation of a language (CLDR), and every Unicode character of its scripts. Tap a character for its code point and name, and to hear it. |
| **Offline data** | Choose the dictionaries to download (searchable list with sizes, *Suggested* picks your languages, in 20 Wiktionary editions: the language the meanings are written in) and the translation models. Everything downloaded works offline. |

**Language names** are shown in any of 424 display languages (the globe button), and the interface
text in 12 (English, Spanish, French, German, Dutch, Portuguese, Italian, Russian, Chinese,
Japanese, Arabic, Hindi).

**Speech** uses [IPAReader](https://github.com/GMWester/IPAReader) compiled to WebAssembly: text becomes IPA
from Wiktionary's pronunciations, then from the letter rules learned from them, then from a
table for common alphabets.

**Settings** (BloodFlow's Settings page): voice, speech speed and pitch, which translation model to
use when both are downloaded, faster translation (on computers by default: also loads the model's
cached decoder, about twice as fast, uses about 300–450 MB more memory), and the Urban Dictionary
tab.

## How it works

- Dictionary packs are SQLite files from the `data-<edition>` releases of Universal Translator.
  BloodTranslate downloads a pack once (resumable), unpacks it into 8 MB pieces in its files, and
  reads it with SQLite compiled to WebAssembly (wa-sqlite with FTS5), fetching only the pages a
  lookup needs. Multi-GB dictionaries open at once and use little memory.
- Translation models are the quantized ONNX exports of NLLB-200 distilled 600M and M2M-100 418M,
  mirrored in the `model-<id>` releases of Universal Translator (Hugging Face as fallback).
  M2M-100 is about 900 MB, NLLB-200 about 1.3 GB.
- Grammar rules, language names and character charts are part of the module (3.8 MB).

Needs BloodFlow 1.2.2 or newer. Licence: GPL-2.0-only (see `LICENSE`); bundled components and data
are listed in `THIRD_PARTY.md`.
