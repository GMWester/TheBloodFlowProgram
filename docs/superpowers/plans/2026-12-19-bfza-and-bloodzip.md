# .bfza and BloodZip Implementation Plan (step 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Blood Flow Zip Archive (.bfza) format with its shared library, and the new module BloodZip that makes and opens .bfza archives (also in parts).

**Architecture:** `lib/zstd.js` is a small glue of our own around the official zstd library compiled to WebAssembly (`lib/zstd.wasm`, from `@bokuweb/zstd-wasm` 0.0.28, checked against the official `zstd` tool). `lib/bfza.js` writes archives as a stream of frames (blocks packed in a pool of workers) and reads them by the trailer and index, or by walking the frames. BloodZip is a page over these, reusing BloodExtractor's `js/source.js`, `js/parts.js` and `js/save.js` (kept the same).

**Tech Stack:** plain browser scripts (module pages, workers, Node tests through the same files), zstd 1.5 as WebAssembly, fflate (CRC-32, .zip on older apps), node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-parts-and-bfza-design.md` (Step 2)

## Global Constraints
- Module rules: the name contains Blood; GPL-2.0-only; the house-style icon (`scripts/module-icon.mjs`); all platforms; `node scripts/validate-module.mjs <folder>` prints OK.
- Module id `bloodzip`, name BloodZip, branch `bloodzip` (orphan; this repository is SHA-256); permissions `files`; `minAppVersion` 1.2.1 (writing into folders from 1.2.8, dialogs before).
- `fileTypes: [{ id: 'bfza', name: 'Blood Flow Zip Archive', extensions: ['bfza'], mime: 'application/x-bfza', icon: 'filetype-bfza.svg', role: 'editor' }]`.
- Settings (exact): Fast = zstd level 3, 4 MB blocks; **Balanced (default)** = level 9, 8 MB; Smallest = level 19, 32 MB.
- A block that would not save at least 3 % is stored.
- Workers: one per core, at most 8, and workers × 3 × block size ≤ 512 MB on phones, 1.5 GB on computers.
- `lib/bfza.js`, `lib/zstd.js`, `lib/zstd.wasm` are shared with BloodExtractor and BloodReEncoder (step 3) and kept the same everywhere; the module's copies of BloodExtractor's `js/source.js`, `js/parts.js`, `js/save.js` likewise.
- THIRD_PARTY.md: zstd (BSD-3-Clause, Meta Platforms) and the WebAssembly build (MIT, bokuweb), with the wasm's SHA-256.

## The byte layout (decided here; written up in FORMAT-bfza.md)
All numbers little-endian.
- **Header** (64 bytes): magic `89 42 46 5A 41 0D 0A 1A` (0), version u16 = 1 (8), minimum reader u16 = 1 (10), flags u32 = 0 (12), block size u32 (16), setting u8 (20: 0 fast, 1 balanced, 2 smallest, 255 other), zstd level u8 (21), reserved u16 (22), made u64 ms (24), archive id 16 bytes (32), reserved 12 (48), CRC-32 of bytes 0–59 (60).
- **Frame:** type 4 ASCII letters (0), payload length u64 (4), CRC-32 of the payload (12), payload (16). Unknown types are skipped.
- **`BLCK`** payload: raw offset u64, raw size u32, raw CRC-32 u32, method u8 (0 stored, 1 zstd), 3 reserved, data (one zstd frame).
- **`ENTS`** and **`INDX`** payloads: method u8, 3 reserved, raw size u32, data (records, zstd-packed unless stored).
- **Entry record:** kind u8 (0 file, 1 folder), flags u8 (0), path length u16, path (UTF-8, `/`; never empty, `..`, `.` parts or a leading `/`), size u64, raw offset u64, CRC-32 of the file's data u32, modified u64 ms (0 unknown), mode u32 (0 unknown).
- **`INDX`** records: entry count u32, block count u32, the entries, then per block 32 bytes: frame offset u64, raw offset u64, raw size u32, packed size u32, raw CRC-32 u32, method u8, 3 reserved.
- **`ENDS`** (the last 48 bytes: a frame of 32): magic `BFZAEND1`, INDX frame offset u64, archive size u64, entry count u32, block count u32.
- **Order:** the header; one `ENTS` before the first block (folders, empty files and the files starting in block 0), then for every block an `ENTS` (when files start in it) and its `BLCK`; `INDX`; `ENDS`.

## Review Focus
1. A huge file (several GB) or many thousands of tiny files: memory stays bounded (blocks in flight only), and the order and dedup do not read files more than twice. Test: Task 2 `a file bigger than many blocks streams through` and `ten thousand tiny files`.
2. Paths from an archive made elsewhere (`../x`, `/etc/x`, empty, `a//b`): never written outside the folder chosen. Test: Task 2 `unsafe paths are refused when reading`.
3. A cut-off or damaged archive: lists every complete file and says what is missing; a damaged block fails its files with a clear message, not garbage. Test: Task 2 `cut off after a block` and `a damaged block is found`.
4. An archive made in parts and opened from any part: the parts are found as a set and read across. Test: Task 4 browser check.
5. Saving into a folder where a file of that name exists: asked before replacing (as BloodExtractor). Test: Task 3 browser check.

---

### Task 1: zstd as WebAssembly, checked against the official tool

**Files:**
- Create the module folder `/home/user/bloodzip` (a worktree on the new orphan branch `bloodzip`, scaffolded with `node scripts/new-module.mjs bloodzip "BloodZip" /home/user/bloodzip` and stripped of the template's widget and setting)
- Create: `lib/zstd.wasm` (the package's `dist/web/zstd.wasm`, SHA-256 `c2b26d1969ae6f4d52bcc04b506cc480312e71b28023da4d0eb2e6b3b7ed664b`), `lib/zstd.js`, `lib/fflate.js` (BloodExtractor's), `tests/harness.mjs` (BloodExtractor's `load`)
- Test: `tests/zstd.test.mjs`

**Interfaces:**
- Produces: `ZSTD.load(wasm: ArrayBuffer | Uint8Array | URL string) -> Promise<Zstd>`; `Zstd = { compress(bytes, level) -> Uint8Array, decompress(bytes, rawSize?) -> Uint8Array, bound(n) -> number }`, errors thrown as `Error('zstd: …')`. Works in pages, workers (`importScripts`) and Node (`globalThis`).

- [ ] **Step 1: Write the failing tests** (`tests/zstd.test.mjs`):
  - `round trips at every setting`: empty, 1 byte, 64 KB of text, 3 MB of noise, 9 MB of mixed data at levels 3, 9, 19.
  - `the official zstd reads what it makes, and it reads what the official zstd makes`: through the system's `zstd` (1.5.5) both ways, byte for byte.
  - `an independent decoder reads it`: fzstd (BloodExtractor's `lib/fzstd.js`) decompresses the output.
  - `damaged data is refused`: a flipped byte in the middle → throws `zstd:`.
- [ ] **Step 2: Run** `node --test tests/*.test.mjs` → FAIL (no `lib/zstd.js`).
- [ ] **Step 3: Implement** `lib/zstd.js` (instantiate with imports `a.a` timer → 0, `a.b` grow memory, `a.c` exit and `a.e` abort → throw, `a.d` no-op; call export `g` once; `m` compress, `r` decompress, `i` bound, `h` isError, `p` frame content size, `s`/`t` malloc/free).
- [ ] **Step 4: Run** → PASS; record in THIRD_PARTY.md which checks the build passed (and whether its output equals zstd 1.5.5's byte for byte).
- [ ] **Step 5: Commit** "BloodZip: zstd as WebAssembly, checked against the official zstd".

### Task 2: The .bfza format: `lib/bfza.js` and FORMAT-bfza.md

**Files:**
- Create: `lib/bfza.js`, `FORMAT-bfza.md`
- Test: `tests/bfza.test.mjs`

**Interfaces:**
- Consumes: `ZSTD` (Task 1); fflate's `crc32` (`lib/fflate.js`).
- Produces:
  - `BFZA.SETTINGS = { fast: { level: 3, block: 4 MiB }, balanced: { level: 9, block: 8 MiB }, smallest: { level: 19, block: 32 MiB } }`.
  - `BFZA.order(entries) -> entries` (folders first, then text-like, other, already packed; then extension, then path).
  - `BFZA.make(entries, { setting, pack, sink, onProgress, id, made }) -> Promise<{ size, packed, files, folders, blocks, stored, dupes }>`:
    - `entries`: `[{ path, kind: 'file' | 'folder', size, modified, mode, read(from, to) -> Promise<Uint8Array> }]`;
    - `pack(raw: Uint8Array, level) -> Promise<Uint8Array>` (workers in the page, inline in tests); `sink(bytes) -> Promise` (the archive in order);
    - `onProgress({ done, total, written })`.
  - `BFZA.open(reader, { unpack }) -> Promise<Archive>`: `reader = { size, read(from, to) }`, `unpack(data, rawSize) -> Uint8Array`; `Archive = { info, entries, blocks, problems, read(entry) -> Promise<Uint8Array>, stream(entry, put) -> Promise, check(onProgress) -> Promise<{ bad: [block index], ok }> }`; with no usable trailer it walks the frames (`info.walked = true`, `problems` say why).
  - `BFZA.safePath(path) -> path | null`.
- [ ] **Step 1: Write the failing tests** (`tests/bfza.test.mjs`):
  - `files and folders come back exactly` (names with spaces and non-Latin letters, empty files, a folder, times and modes).
  - `small files share a block and a big one spans several` (block counts at the fast setting).
  - `identical files are stored once` (and read back from the first copy).
  - `incompressible blocks are stored` (noise: method 0).
  - `a file bigger than many blocks streams through` (`stream` never holds more than a block).
  - `ten thousand tiny files` (order, one read each).
  - `cut off after a block`: the walk lists the complete files, `problems` says the end is missing.
  - `a damaged block is found` (`check` names it; reading a file in it throws `damaged`).
  - `unknown frames are skipped`.
  - `unsafe paths are refused when reading` (`../x`, `/x`, `a/../../x`, empty).
  - `the header and trailer are what FORMAT-bfza.md says` (bytes at the documented offsets).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `lib/bfza.js`; write FORMAT-bfza.md from the layout above.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "The .bfza format: lib/bfza.js and FORMAT-bfza.md".

### Task 3: BloodZip makes archives

**Files:**
- Create: `index.html`, `style.css`, `js/app.js`, `js/pack-worker.js`, `js/pool.js`; copies of BloodExtractor's `js/source.js`, `js/parts.js`, `js/save.js`
- Test: `tests/pool.test.mjs`, a Playwright check with a stand-in for the app's file functions

**Interfaces:**
- Consumes: Tasks 1–2; `Save.many`, `Save.folder`, `Save.subfolder`, `Parts.plan`, `Parts.names`, `Source`.
- Produces: `Pool.create({ size, workerUrl, wasmUrl }) -> { pack(raw, level) -> Promise<Uint8Array>, close() }`; `Pool.size({ cores, mobile, block }) -> n` (the cap above); `window.__bloodzip` for tests.
- [ ] **Step 1: Write the failing tests:** `Pool.size` (8 cores / computer / 32 MB → 8; phone / 32 MB → 5; 1 core → 1); browser: add two files and a folder (stand-in app), Make at Balanced into a picked folder → `name.bfza` written piece by piece, read back and checked, the page says how much smaller; with **Cut into parts** by size → `name.bfza.001 …` that join into an archive that opens; a name already there → asked before replacing; outside the app (dialogs) → one download.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "BloodZip: make .bfza archives (Fast, Balanced, Smallest; in parts)".

### Task 4: BloodZip opens archives

**Files:**
- Modify: `index.html`, `style.css`, `js/app.js`
- Test: the Playwright check

- [ ] **Step 1: Write the failing checks:** open a .bfza (picked or `files.onOpen`) → its files as a tree with sizes, details (files, size, packed, setting); search; take out the ticked files and everything into a picked folder with their folders (stand-in app), byte for byte; outside the app → one file or a .zip; **Check** → every block checked; all parts of a `.bfza.001` set → one archive; a cut-off archive → its complete files and what is missing.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** "BloodZip: open .bfza archives, take files out, check them".

### Task 5: The module, ready to publish

**Files:**
- Create: `manifest.json` (as in Global Constraints), `glyph.svg` → `icon.svg`, `filetype-bfza.svg`, `README.md`, `THIRD_PARTY.md`, `LICENSE` (GPL-2.0)
- [ ] **Step 1:** Write them; `node scripts/validate-module.mjs /home/user/bloodzip` → "OK: BloodZip 1.0.0"; the whole suite passes; the browser check passes.
- [ ] **Step 2: Commit** "BloodZip 1.0.0". (Publishing the branch, the registry entry and the guide on main wait for the user's yes.)
