# .bfza in BloodExtractor and BloodReEncoder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BloodExtractor 1.3.0 opens Blood Flow Zip Archives (whole or in parts) and takes their files out; BloodReEncoder 1.6.0 looks at and repairs cut-off or damaged ones.

**Architecture:** Both modules get BloodZip's shared libraries unchanged (`lib/bfza.js`, `lib/zstd.js`, `lib/zstd.wasm`, `lib/bfza.dict`). BloodExtractor adds a `bfza` kind to `js/archive.js` behind its existing archive interface; BloodReEncoder adds `js/repair-bfza.js` behind its existing repair interface, using `lib/bfza.js`'s low-level writers to rebuild an archive from its intact blocks.

**Tech Stack:** plain JS in the module pages, zstd WebAssembly, Node test runner, Playwright browser checks.

**Spec:** `docs/superpowers/specs/2026-12-18-parts-and-bfza-design.md` (Step 3, and the dictionary amendment: BloodExtractor reads .bfza through `lib/zstd.js`, not fzstd)

## Global Constraints

- The four shared files are byte-identical to BloodZip's at commit 5e037bd (SHA-256 of `lib/zstd.wasm` `c2b26d19…664b`, of `lib/bfza.dict` `c231082d…7c50`); `THIRD_PARTY.md` in each module carries zstd's BSD text, the MIT notice for @bokuweb/zstd-wasm, the dictionary's provenance and the PSF licence text, as BloodZip's does.
- Versions: BloodExtractor 1.3.0, BloodReEncoder 1.6.0; `minAppVersion` unchanged; GPL-2.0-only; all platforms; `node scripts/validate-module.mjs <folder>` prints OK.
- Manifests: both add `application/x-bfza` to `opens.mime` and `bfza` to `opens.extensions`.
- Module branches: BloodExtractor in `/home/user/bloodextractor` (branch `bloodextractor`), BloodReEncoder in `/home/user/bloodreencoder` (branch `bloodreencoder-repair`, published as `bloodreencoder`). Publishing them and the guide on `main` wait for the user's yes.
- Commits end with the session's two trailer lines. Tests: `node --test 'tests/*.test.mjs'` in each module.

## Review Focus

1. A .bfza whose blocks use BloodFlow's dictionary (small files): BloodExtractor and the repair must read them (tests make such an archive and read every file back).
2. A .bfza in parts opened in BloodExtractor through its existing part sets (`.bfza.001` …, any order): the same files as the whole archive.
3. A repaired archive must open in BloodZip with no problems and pass Check, and hold exactly the files that were complete (byte for byte); copies stored once stay copies.
4. A damaged list of names (ENTS) and a damaged index together: files whose names were lost cannot be kept; the repair says how many, and keeps the rest.
5. A big archive (many blocks) looked at in BloodReEncoder: the look reads the frames and their checksums without unpacking anything (fast), and names damaged blocks by count.

---

### Task 1: BloodExtractor 1.3.0 opens .bfza

**Files:**
- Create: `lib/bfza.js`, `lib/zstd.js`, `lib/zstd.wasm`, `lib/bfza.dict` (copies), `tests/archive-bfza.test.mjs`
- Modify: `js/archive.js`, `js/app.js` (hand `Archive.useZstd` a loader for the page's `lib/` files), `index.html` (scripts), `manifest.json`, `README.md`, `THIRD_PARTY.md`
- Test: the new test file; browser check `scratchpad/bx-bfza/check.mjs`

**Interfaces:**
- Consumes: `BFZA.open(reader, { unpack })`, `ZSTD.load(wasm)` → `{ decompress(data, size, dict), dictionary(bytes) }`.
- Produces: `Archive.sniff(head, name)` → `'bfza'` for the magic `89 42 46 5A 41 0D 0A 1A`; `Archive.useZstd(load: () => Promise<{ unpack(data, size, dict) }>)`; `Archive.open` for a .bfza → the `simple('bfza', …)` archive with entries `{ path, name, size, packed: null, method: 'zstd', time: modified ms, dir: kind === 'folder', note: lost ? 'missing: the archive was cut off or damaged where it was' : undefined }`, `info: { setting, made, problems }`, `read(entry)` (checks the file's checksum).

- [ ] **Step 1: Write the failing tests**: `sniffs a .bfza`; `opens a .bfza and reads every file exactly` (made in the test with `BFZA.make`, three files in folders plus an empty folder, one file under 16 KB so the dictionary is used: kind `'bfza'`, the paths, the folder entries with `dir: true`, every `read` equal to the source); `opens a .bfza in parts through Parts.reader` (three slices, any order sorted by `Parts.group` → same listing and bytes); `a cut-off .bfza lists its complete files and notes the missing ones` (a `note` on the lost entries, `info.problems` mentions "cut off", complete files read exactly); `the error for unknown files names BFZA among the kinds`.
- [ ] **Step 2: Run** `node --test 'tests/*.test.mjs'` → the new tests FAIL.
- [ ] **Step 3: Implement**; the page's loader fetches `lib/zstd.wasm` and `lib/bfza.dict` once, on the first .bfza.
- [ ] **Step 4: Run** → PASS (all 89 earlier tests too); the browser check: open `pack.bfza` in BloodExtractor, its three files listed, "Take out everything" gives them exactly.
- [ ] **Step 5: Commit** "BloodExtractor 1.3.0: opens Blood Flow Zip Archives (.bfza), whole or in parts".

### Task 2: BloodReEncoder 1.6.0 looks at and repairs .bfza

**Files:**
- Create: `lib/bfza.js`, `lib/zstd.js`, `lib/zstd.wasm`, `lib/bfza.dict` (copies), `js/repair-bfza.js`, `tests/repair-bfza.test.mjs`
- Modify: `js/repair-kinds.js`, `js/repair.js` (`repairers()` gets `bfza`), `js/lazyfile.js` (BloodExtractor's copy, which adds `partsSource`), `index.html`, `manifest.json`, `README.md`, `THIRD_PARTY.md`
- Test: the new test file; browser check `scratchpad/bre-bfza/check.mjs`

**Interfaces:**
- Consumes: `lib/bfza.js` (`open`, `header`, `frame`, `records`, `parseRecords`, `crc32`, `u64`), the zstd glue.
- Produces: `RepairKinds.identify` → `{ id: 'bfza', label: 'Blood Flow Zip Archive', ext: 'bfza', exts: ['bfza'], group: 'archive', repair: 'bfza' }`; `RepairBfza = { look(file, kind) -> Promise<{ problems, note }>, repair(file, kind, opts) -> Promise<{ status: 'fine' | 'repaired' | 'failed', parts: [Blob], ext: 'bfza', fixed, lost, notes, check, error }> }`; `RepairBfza.useZstd(load)` like BloodExtractor's.
- Repair, decided here: walk every frame from byte 64 (not trusting the index); a block is intact when its frame checksum and its unpacked checksum match; names come from the index when it is intact, else from every intact ENTS frame; a file is kept when all its bytes lie in intact blocks; the new archive is the original header (its checksum recomputed), the intact blocks copied byte for byte in order, one ENTS with the kept entries (stored, method 0), INDX and ENDS; it must open with no problems and pass `check`, or the result is `failed`.
- Look: frames and their checksums only (no unpacking): "it is cut off", "N blocks are damaged", "its index is missing", "a list of names is damaged"; none → note "Every block and the index are whole".

- [ ] **Step 1: Write the failing tests**: `identifies a .bfza by its first bytes, whatever its name`; `a whole archive is fine` (status `fine`); `a cut-off archive keeps its complete files` (result opens with no problems, passes check, every kept file equals the source, `lost` names the rest); `a damaged block loses only the files in it` (flip one byte inside block 3 → those files in `lost`, the others exact); `copies stay copies` (two equal files share their data in the result); `a damaged index and a damaged name list` (the files whose names were lost are counted in `lost`, the rest kept); `the look names the problems without unpacking` (cut-off → "cut off"; damaged block → "1 block is damaged"; trailer cut → "its index is missing"; whole → the note).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS (all 153 earlier tests too); the browser check: Repair on a cut `pack.bfza` gives `pack (repaired).bfza`, which BloodZip's reader opens with no problems.
- [ ] **Step 5: Commit** "BloodReEncoder 1.6.0: looks at and repairs Blood Flow Zip Archives (.bfza)".
