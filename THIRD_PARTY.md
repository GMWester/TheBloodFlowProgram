# Third-party components and data

BloodTranslate itself is licensed under the GNU GPL v2.0 (`LICENSE`). It is based on
Universal Translator and IPAReader by GMWester, used here under this module's licence.

| Component | Where | Licence |
|---|---|---|
| [wa-sqlite](https://github.com/rhashimoto/wa-sqlite) (built with FTS5) | `vendor/wa-sqlite/` | MIT (`vendor/wa-sqlite/LICENSE`) |
| [SQLite](https://sqlite.org) | inside `wa-sqlite-async.wasm` | public domain |
| [ONNX Runtime Web](https://onnxruntime.ai) 1.31.1 | `vendor/ort/` | MIT (`vendor/ort/LICENSE`) |
| [fflate](https://github.com/101arrowz/fflate) 0.8.4 | `vendor/fflate.js` | MIT (`vendor/fflate.LICENSE`) |
| [IPAReader](https://github.com/GMWester/IPAReader) | `vendor/ipareader/` (WebAssembly build, entry point `bf_ipr.c`) | GMWester; used under this module's licence |

| Data | Where | Licence |
|---|---|---|
| [Wiktionary](https://www.wiktionary.org/) via [Wiktextract / kaikki.org](https://kaikki.org/) | dictionary packs (downloaded) | CC BY-SA 4.0 / GFDL |
| [WALS Online](https://wals.info) (Dryer & Haspelmath 2013) | `data/grammar*.json.gz` | CC BY 4.0 |
| [Grambank](https://grambank.clld.org) (Skirgård et al. 2023) | `data/grammar*.json.gz` | CC BY 4.0 |
| [Glottolog](https://glottolog.org) | `data/languages.json.gz` | CC BY 4.0 |
| [Unicode CLDR](https://cldr.unicode.org) | `data/names/`, `data/characters.json.gz` | Unicode License v3 |
| Unicode Character Database | `data/char_names.json.gz` | Unicode License v3 |
| [NLLB-200 distilled 600M](https://huggingface.co/facebook/nllb-200-distilled-600M) | model (downloaded on request) | CC BY-NC 4.0 (non-commercial) |
| [M2M-100 418M](https://huggingface.co/facebook/m2m100_418M) | model (downloaded on request) | MIT |
| eSpeak NG (build time of the packs only) | IPA of some words in the packs | GPL-3.0 (tool; its output is data) |
