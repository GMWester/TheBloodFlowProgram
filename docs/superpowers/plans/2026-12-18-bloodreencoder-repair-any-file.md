# BloodReEncoder Repair: Any File — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BloodReEncoder's Repair takes any file, says what it really is, rebuilds ZIP-based files, PDFs, .gz/.tar and text where they are damaged, and only checks every other kind.

**Architecture:** Four new repairers (ZIP, PDF, gzip/tar, text) share one interface and a streaming inflate (`js/flate.js`). `js/repair-kinds.js` names a file's kind from its first bytes and holds the cheap checks. `js/repair.js` asks it first, before the media detection, and hands non-media files to the repairers. `js/app.js` lets any file in when in Repair mode.

**Tech Stack:** Plain browser scripts that attach to `self` (ES5 style like the rest of the module), fflate 0.8 (vendored `lib/fflate.js`), Node 22 `node:test` with the module's `tests/harness.mjs`. The checking tools are the system's `unzip`, `zip`, `python3`, `gzip`, `tar`, `pdfinfo` and `pdftotext`.

**Spec:** `docs/superpowers/specs/2026-12-18-bloodreencoder-repair-any-file-design.md`

Module checkout: `/home/user/bloodreencoder` (branch `bloodreencoder-repair`, equal to the published `bloodreencoder`). Run all tests with `node --test 'tests/*.test.mjs'` (71 pass today, in about 14 s).

## Global Constraints

- Every new file starts with the module's licence line: `Licensed GPL-2.0-only.`
- Plain scripts: `(function (root) { 'use strict'; … root.X = X; })(typeof self !== 'undefined' ? self : this);`, `var` and `function`, no modules and no arrow functions. Tests are ESM.
- No new libraries. Inflate and deflate come from `lib/fflate.js`; CRC-32 is our own.
- **The original file is never changed.** Results are new Blobs. Copies of surviving data are byte for byte: nothing is packed again, except a .gz, which must be.
- **Nothing is ever decrypted.** Locked ZIP entries and locked PDFs are kept as they are.
- Large files are read in pieces of at most 8 MB. Only PDFs (and the cheap checks of small kinds) read a whole file, and only one file at a time.
- A repairer works with a `file` that has no `slice` (documents opened through BloodFlow): it then reads the pieces.
- Messages follow the module's style: plain words, lower-case phrases for the fixed, lost and notes lines. The quick look's problems are phrases, too.
- The version is 1.5.0, in `manifest.json` and `js/app.js` `VERSION`. `node /home/user/TheBloodFlowProgram/scripts/validate-module.mjs /home/user/bloodreencoder` prints OK.
- Shared types:
  - `file = { name, size, read(from, to) -> Promise<Uint8Array>, slice?(from, to) -> Blob }`
  - `Result = { status: 'fine'|'repaired'|'failed', parts?: [Blob|Uint8Array], ext?: string, fixed: [text], lost: [text], notes: [text], check: text, error?: text }`
  - every repairer: `look(file, kind) -> Promise<{ problems: [text], note: text }>` and `repair(file, kind, opts) -> Promise<Result>`, with `opts = { onStage(text), onProgress(0..1) }`

## Review Focus

- **A file opened through BloodFlow has no `slice`.** The ZIP, tar, text and gzip rebuilds must still work, reading the pieces. *Test:* each repairer's test runs one repair with a `file` that has no `slice` (Tasks 3, 4, 5).
- **Big files must not be read whole.** *Test:* the ZIP, tar, gzip and text repairs run on a `file` whose `read` throws when asked for more than 8 MB at once, with a file larger than that (Tasks 3, 4, 5).
- **A JSON file holding a list of small numbers** must not be taken for a BloodFlow 1.2.1 number list and turned into bytes. *Test:* `Repair.run` on `[1, 2, 3, 250]` named data.json says it is a JSON file with no damage (Task 7).
- **An unknown file with a JPEG or an MP4 inside** must not be "repaired" into that picture or video. *Test:* `Repair.run` on 3 KB of random bytes, then a JPEG, named game.dat, fails with "could not be recognised" (Task 7).
- **Replace mode and a changed extension:** a file whose repair gives it another extension is never written over the damaged file. *Test:* the browser check in Task 8 repairs a PDF named .docx with replace on and sees the note, not "replaced".

---

### Task 1: Streaming inflate and CRC-32 (`js/flate.js`)

**Files:**
- Create: `js/flate.js`
- Test: `tests/flate.test.mjs`

**Interfaces:**
- Produces:
  - `Flate.crc32(bytes, crc = 0) -> number` (continues a running CRC)
  - `Flate.inflateRange(file, from, opts) -> Promise<{ ok, end, size, crc, error }>`, with `opts = { to = file.size, onData(chunk), onProgress(at) }`. It reads 4 MB pieces from `from` and inflates raw deflate. It stops as soon as the stream ends: `ok: true` and `end` = the absolute offset just after its last byte. `error: 'cut off'` means the input ran out first; `error: 'damaged'` means fflate threw. `size` and `crc` cover the output so far.
  - `Flate.crcRange(file, from, to, opts) -> Promise<{ size, crc }>` for stored data.
- How the end is found: fflate 0.8's `Inflate` exposes its state. After `push(chunk, false)` the stream has ended when `inf.s.f && !inf.s.l`. Then `end = pushedSoFar - inf.p.length + ((inf.s.p + 7) >> 3)`. The vendored library is pinned; the tests below guard this.

- [ ] **Step 1: Write the failing tests** in `tests/flate.test.mjs` (load `lib/fflate.js` and `js/flate.js` with `load()`):
  - `crc32 of "123456789" is 0xCBF43926`, and continuing over two halves gives the same.
  - `the end of a deflate stream is found at every level and piece size`: for levels 0, 1, 6, 9 (deflateSync of 300 KB of patterned bytes), plus 37 trailing bytes, with `read` serving pieces of 1, 4096 and 4 MB bytes: `ok === true`, `end === deflated.length`, `size === 300000`, `crc === Flate.crc32(original)`.
  - `a cut-off stream says cut off` (the first 60 %): `ok === false`, `error === 'cut off'`, `size > 0`.
  - `a damaged stream says damaged`: 64 bytes in the middle set to 0xFF; `error === 'damaged'` (or `'cut off'` only if the damage made it end early — assert `ok === false`).
  - `onData gets exactly the inflated bytes`.

- [ ] **Step 2: Run** `node --test tests/flate.test.mjs`. Expected: FAIL (`Flate` is not defined).
- [ ] **Step 3: Implement `js/flate.js`** (crc table built once; pieces of 4 MB; never more than one piece in memory).
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `js/flate.js tests/flate.test.mjs`: "Repair: streaming inflate that finds where a deflate stream ends, and CRC-32".

---

### Task 2: Kinds of files and their cheap checks (`js/repair-kinds.js`)

**Files:**
- Create: `js/repair-kinds.js`
- Test: `tests/repair-kinds.test.mjs`

**Interfaces:**
- Produces:
  - `RepairKinds.identify(head, name) -> null | Kind`. Media kinds give `null`: repair.js's `kindOf` keeps them, and so do SVG and pictures with a signature `RepairPictures.sniff` finds at byte 0.
  - `Kind = { id, label, article ('a'|'an'), ext, exts, group, repair ('zip'|'pdf'|'gzip'|'tar'|'text'|null), danger, at, wrongName, encoding? }`
    - `group` is one of 'archive', 'document', 'program', 'font', 'database', 'picture', 'model', 'disk', 'sound', 'text', 'other'.
    - `ext` is the right extension: the file's own when it is in `exts`, else the kind's. Text kinds keep their own extension, or use `txt` when there is none.
  - `RepairKinds.check(file, kind) -> Promise<[problem]>`: the cheap checks below, for kinds without a repairer.
  - `RepairKinds.named(kind)` → `'a Word document'` (article and label).
  - `RepairKinds.binaryExt(ext) -> bool`: is `ext` the name of a binary kind, from this table or repair.js's media KINDS (passed in with `RepairKinds.addMediaExts(list)`)?
  - `RepairKinds.ZIP_EXTS`: every ZIP-based extension in the table, plus `zip zipx xpi crx pk3 pk4 sb3 love mcpack mcworld idml aar egg odf odb oxt sxw sxc sxi sxd whl nupkg vsix kra ora usdz pages numbers key`.

**The table** (label, ext, other right names, how it is recognised, check). Order matters: signatures at byte 0 first, then tar (257), then ISO (32769), then text.

| id | label | right names | recognised by | check |
|---|---|---|---|---|
| zip | ZIP archive | zip + ZIP_EXTS | `PK\3\4` or `PK\5\6` at 0; or `PK\3\4` in the first 64 KB when the name is in ZIP_EXTS (`at` = there) | repairer |
| docx | Word document | docx docm dotx dotm | ZIP with an entry under `word/` | repairer |
| xlsx | Excel workbook (an) | xlsx xlsm xltx xltm xlam | entry under `xl/` | repairer |
| pptx | PowerPoint presentation | pptx pptm potx potm ppsx ppsm | entry under `ppt/` | repairer |
| odt/ods/odp/odg | OpenDocument text/spreadsheet/presentation/drawing (an) | odt ott / ods ots / odp otp / odg otg | first entry `mimetype` holding `application/vnd.oasis.opendocument.text` (…`-template`), `.spreadsheet`, `.presentation`, `.graphics` | repairer |
| epub | EPUB book (an) | epub | `mimetype` = `application/epub+zip` | repairer |
| xps | XPS document (an) | xps oxps | entry `FixedDocSeq.fdseq` or `FixedDocumentSequence.fdseq` | repairer |
| apk | Android app (an) | apk aab apks xapk | entry `AndroidManifest.xml` | repairer, danger |
| jar | Java program | jar war ear | entry `META-INF/MANIFEST.MF` and an entry ending `.class` | repairer, danger |
| ipa | iPhone app (an) | ipa | entry starting `Payload/` | repairer, danger |
| msix | Windows app package | msix appx msixbundle appxbundle | entry `AppxManifest.xml` or starting `AppxMetadata/` | repairer, danger |
| 3mf | 3D model (3MF) | 3mf | entry `3D/3dmodel.model` | repairer |
| kmz | Google Earth file | kmz | an entry ending `.kml` | repairer |
| cbz | comic book | cbz | a ZIP named .cbz | repairer |
| gzip | gzip archive | gz gzip tgz taz svgz emz wmz | `1F 8B 08` | repairer |
| tar | TAR archive | tar ova cbt | `ustar` at 257; or, named .tar, a valid header checksum in block 0 | repairer |
| bzip2 | bzip2 archive | bz2 bzip2 tbz tbz2 | `BZh`, a digit 1–9, then `31 41 59 26 53 59` | the end-of-stream marker `0x177245385090` at some bit offset in the last 16 bytes, else cut off |
| xz | xz archive (an) | xz txz | `FD 37 7A 58 5A 00` | ends with `YZ` (after zero padding), else cut off |
| 7z | 7-Zip archive | 7z cb7 | `37 7A BC AF 27 1C` | the start header's CRC (bytes 12–31) matches the CRC at byte 8, else "its header is damaged"; size ≥ 32 + next-header offset + size, else cut off |
| rar | RAR archive | rar cbr | `Rar!\x1A\x07` then `00` or `01 00` | — |
| zstd | Zstandard archive | zst zstd tzst | `28 B5 2F FD` | — |
| lz4 | LZ4 archive | lz4 | `04 22 4D 18` | — |
| cab | Windows cabinet archive | cab | `MSCF 00 00 00 00` | size ≥ u32le@8 |
| compress | compress archive (.Z) | z | `1F 9D` | — |
| deb | Debian package | deb | `!<arch>\ndebian-binary` | danger |
| ar | ar archive (an) | a lib ar | `!<arch>\n` | — |
| rpm | RPM package (an) | rpm | `ED AB EE DB` | danger |
| xar | macOS installer package | pkg xar | `xar!` | danger |
| zim | ZIM archive (offline Wikipedia) | zim | `5A 49 4D 04` | size ≥ u64le@72 + 16 |
| iso | disc image (ISO) | iso | `CD001` at 32769 | size ≥ u32le@32848 × u16le@32896 |
| vhdx / vmdk / qcow2 | virtual disk (VHDX/VMDK/QCOW2) | vhdx / vmdk / qcow2 qcow | `vhdxfile` / `KDMV` / `QFI\xFB` | — |
| pdf | PDF document | pdf ai | `%PDF-` in the first 1024 bytes (`at` = there) | repairer |
| ole | Word 97-2003 document / Excel 97-2003 workbook (an) / PowerPoint 97-2003 presentation / Outlook message (an) / Windows installer (danger) / Office 97-2003 file (an) | doc dot / xls xlt xla / ppt pps pot / msg / msi msp / doc xls ppt msg msi vsd pub mpp | `D0 CF 11 E0 A1 B1 1A E1`; the kind comes from the UTF-16LE names `WordDocument`, `Workbook` or `Book`, `PowerPoint Document` and `__substg1.0_` in the head, else from the name, else generic | size is a whole number of sectors (sector size 2^u16le@30), else cut off |
| rtf | Rich Text document | rtf doc | `{\rtf` | every `{` has its `}` (skip `\{`, `\}` and `\binN` data), else "it is cut off: N groups were never closed" |
| ps | PostScript document | ps eps | `%!PS` or `C5 D0 D3 C6` | — |
| djvu | DjVu document | djvu djv | `AT&TFORM` | — |
| chm | Windows help file | chm | `ITSF` | — |
| mobi | Mobipocket e-book | mobi azw azw3 prc | `BOOKMOBI` at 60 | — |
| bplist | property list | plist | `bplist00` | — |
| exe | Windows program / Windows library (DLL) | exe dll sys scr ocx cpl efi mui com | `MZ` and `PE\0\0` at u32le@60; DLL when characteristics & 0x2000 | size ≥ the end of every section (PointerToRawData + SizeOfRawData) and of the certificate table; danger |
| elf | Linux program | (none) so o ko elf bin axf prx out run | `7F 45 4C 46` | size ≥ e_shoff + e_shnum × e_shentsize and every segment's p_offset + p_filesz (32/64 bit, either endianness); danger |
| macho | macOS program | (none) dylib bundle so o | `FEEDFACE`/`FEEDFACF` either order, or `CAFEBABE` with u32be@4 < 30 | danger |
| class | Java class file | class | `CAFEBABE` with u32be@4 ≥ 30 | danger |
| dex | Android program code (an) | dex | `dex\n`, 3 digits, `\0` | size ≥ u32le@32; danger |
| wasm | WebAssembly module | wasm | `00 61 73 6D 01 00 00 00` | its sections (id, LEB128 size) end exactly at the end, else cut off; danger |
| lnk | Windows shortcut | lnk | `4C 00 00 00 01 14 02 00` | danger |
| ttf / otf / ttc | TrueType font / OpenType font (an) / font collection | ttf / otf / ttc otc | `00 01 00 00` with numTables 1–100, or `true` / `OTTO` / `ttcf` | every table record's offset + length ≤ size, else cut off; each table's checksum (except `head`) matches, else "the 'glyf' table is damaged" |
| woff / woff2 | web font (WOFF / WOFF2) | woff / woff2 | `wOFF` / `wOF2` | size ≥ u32be@8 |
| sqlite | SQLite database | sqlite sqlite3 db db3 s3db sl3 | `SQLite format 3\0` | when u32be@24 = u32be@92: size ≥ page size (u16be@16, 1 = 65536) × u32be@28, else "it is cut off: N of its M pages are missing" |
| access | Access database (an) | mdb accdb | `Standard Jet DB` / `Standard ACE DB` at 4 | — |
| pst | Outlook mailbox (an) | pst ost | `!BDN` | — |
| tiff | TIFF picture / camera RAW photo (when named a RAW extension) | tif tiff dng cr2 nef nrw arw srf sr2 orf pef srw erf 3fr kdc rw2 iiq raw | `II*\0`, `MM\0*`, `IIRO`, `IIRS`, `IIU\0` | IFD0 and every strip/tile it lists (tags 273/279, 324/325) lie inside the file, else cut off |
| psd | Photoshop document | psd psb | `8BPS` | 26 + 4 + colour-mode length + 4 + resources length + 4 (8 for PSB) + layers length + 2 ≤ size, else cut off |
| xcf | GIMP picture | xcf | `gimp xcf` | — |
| glb | glTF 3D model | glb vrm | `glTF` and u32le@4 = 2 | size ≥ u32le@8 |
| fbx | FBX 3D model (an) | fbx | `Kaydara FBX Binary` | — |
| blend | Blender scene | blend | `BLENDER` | — |
| dwg | AutoCAD drawing (an) | dwg | `AC10` then 2 digits | — |
| midi | MIDI music file | mid midi | `MThd` | every chunk lies inside the file and the header's track count (u16be@10) is reached, else "it is cut off: N of its M tracks are missing or incomplete" |
| pcap / pcapng | network capture | pcap cap / pcapng | `D4C3B2A1` `A1B2C3D4` `4D3CB2A1` `A1B23C4D` / `0A0D0D0A` | — |
| torrent | torrent file | torrent | `d8:announce`, `d13:announce-list` or `d4:info` | — |
| html | web page (HTML) | html htm xhtml shtml mht (+ any text name) | text starting with `<!doctype html`, `<html`, `<head` or `<body` | — |
| xml | XML file (an) | any text name | text starting with `<?xml` whose first element is not `<svg` (an SVG is left to the picture repair) | — |
| json | JSON file | any text name | text whose first character is `{` or `[` | brackets outside strings all closed, else "it is cut off: N brackets were never closed"; otherwise JSON.parse fails → "it is not valid JSON" |
| text | text file | any text name | the head is text (below) | repairer |

**Text** means:
- A UTF-16 or UTF-8 BOM, or UTF-16 without a BOM: more than 30 % of the odd (or even) bytes are zero and fewer than 5 % of the others.
- Otherwise every byte decodes, leaving out runs of zero bytes. No more than 1 % of the bytes are control characters other than TAB, LF, CR, FF and ESC, and zero bytes outside the final run are no more than 1 %.
- `encoding` is `'utf-8' | 'utf-16le' | 'utf-16be'`, and `repair: 'text'` covers every text kind (html, xml, json, text).

**Wrong names:**
- `wrongName` is true when the file has an extension and it is not in `exts`.
- A ZIP whose sub-kind could not be told is never wrongly named under any ZIP_EXTS name. A sub-kind under another ZIP-based name (a Word document named .xlsx) is.
- Text kinds are wrongly named only under `binaryExt` names, and never under doc, xls, ppt, rtf, dot, xlt or csv (Word and Excel save HTML and RTF under those).
- The ZIP sub-kind comes from the entry names readable in the head: walk every `PK\3\4` found, with name length < 1024. Without a deciding name, a ZIP_EXTS name decides; otherwise it is `zip`.

- [ ] **Step 1: Write the failing tests** in `tests/repair-kinds.test.mjs` (load fflate, flate, repair-pictures and repair-kinds):
  - `identify names every kind from its first bytes`: a table of `[head bytes, name, id, ext]` rows covering every row of the table above. Make the ZIP ones with `fflate.zipSync` and the right entry names, the tar one with `tar -cf`, the ISO one with a 33 KB buffer and `CD001` at 32769, the text ones with TextEncoder, and the others with their signature bytes.
  - `media and SVG are left to the media repair`: PNG, JPEG, MP4 (`ftyp`), MKV, WAV, Ogg, MP3 with ID3, and an `<?xml …><svg>` drawing all give `null`.
  - `a DNA text file is text, not a transport stream`: 4 KB of `ACGT` text gives `id 'text'`.
  - `wrong names`:
    - a PDF named report.docx: `wrongName`, `ext 'pdf'`.
    - a Word document named a.zip: not wrong.
    - a Word document named a.xlsx: wrong, ext docx.
    - HTML named file.pdf: wrong.
    - HTML named sheet.xls: not wrong.
    - text named notes.weird: not wrong.
  - `programs are marked dangerous`: exe, elf, apk, msi, class, dex, wasm, lnk, deb, rpm and xar have `danger`; docx and pdf do not.
  - `the cheap checks find cut-off files` (each a whole file, then the file cut to 70 %: `[]` versus one problem matching `/cut off/`):
    - SQLite: python3 `sqlite3` with a table of 2,000 rows.
    - WOFF, glTF, cab and dex: built with their length fields.
    - ZIM: header with checksumPos.
    - ISO: PVD fields.
    - 7z: crafted start header with CRC.
    - xz and bzip2: system `xz`/`bzip2` of 200 KB.
    - exe: a crafted PE with one section.
    - elf: `/bin/true` read from disk.
    - TIFF: system `ffmpeg -f lavfi -i testsrc=size=64x64 -frames:v 1 x.tif`.
    - PSD: crafted.
    - MIDI: crafted with 2 tracks.
    - TTF: a font file from `/usr/share/fonts` if one exists (otherwise skip that row).
    - JSON: `{"a":[1,2` gives `/cut off/`, `{"a":1}` gives `[]`, `{"a":}` gives `/not valid JSON/`.
    - RTF: `{\rtf1 {\b x}` gives `/never closed/`.
  - `named() uses the right article`: 'an Excel workbook', 'a Word document', 'an XPS document', 'a MIDI music file'.

- [ ] **Step 2: Run** `node --test tests/repair-kinds.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `js/repair-kinds.js`** as a table of `{ id, label, article, ext, exts, group, repair, danger, test(b, ctx), check?(file, b) }`. `identify` walks it in order. Checks read only what they need (`file.read`); the JSON, RTF, font and dex checks read the whole file only when it is at most 32 MB.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `js/repair-kinds.js tests/repair-kinds.test.mjs`: "Repair: about 70 more kinds of file are recognised and checked".

---

### Task 3: ZIP and everything built on it (`js/repair-zip.js`)

**Files:**
- Create: `js/repair-zip.js`
- Test: `tests/repair-zip.test.mjs`

**Interfaces:**
- Consumes: `Flate.inflateRange`, `Flate.crcRange`, `Flate.crc32` (Task 1); `Kind` (Task 2).
- Produces:
  - `RepairZip.scan(file, { verify, at, onProgress }) -> Promise<Scan>`
    - `Scan = { entries: [Entry], cd: { found, ok, count, comment }, junk, problems: [text] }`
    - `Entry = { name, start, dataStart, dataEnd, end, method, flags, crc, csize, usize, made, iattr, eattr, extra, comment, ok, problem ('damaged'|'cut off'|null), checked, locked }`
  - `RepairZip.look(file, kind)` and `RepairZip.repair(file, kind, opts)` (shared interface).

**How it works:**
1. **Find the table of contents.**
   - The end record (`PK\5\6`) is searched backwards in the last 65,557 bytes; the last one whose comment fits is taken. Zip64 comes through its locator (`PK\6\7`, 20 bytes before) and record (`PK\6\6`).
   - If the table's real place differs from its stated offset, every offset moves by that difference: junk was put in front.
   - The table's records (`PK\1\2`) are parsed with the zip64 extra field (0x0001: usize, csize, offset, in that order, for the fields that are 0xFFFFFFFF).
   - `cd.ok` is false when a record is unreadable or the count does not match.
2. **With a good table:** each entry's local header must have `PK\3\4` and the same name and method. The data runs from `dataStart` for csize bytes. If it passes the end of the file, the entry is `'cut off'`.
3. **Without a good table, walk the local headers** from `at`:
   - Sizes come from the local header (zip64 extra when 0xFFFFFFFF).
   - With flag bit 3 (sizes after the data) and method 8, `inflateRange` finds the end. The data descriptor follows: an optional `PK\7\8`, then crc, csize and usize (8-byte sizes when the local header has a zip64 extra). It must agree with the inflated stream.
   - With bit 3 and another method, the descriptor is searched forward: `PK\7\8` whose csize equals the distance.
   - Not a signature where an entry should start: resync to the next `PK\3\4`, searching in 4 MB pieces, and note the skipped bytes.
   - `PK\1\2` or `PK\5\6` end the walk.
4. **Verify** (`verify: true`):
   - Method 8: inflate and compare the CRC and size.
   - Method 0: `crcRange`.
   - Locked (flag bit 0) or other methods: `checked: false`, kept when their structure is whole.
5. **Fine** when the table was found and is ok, every entry is ok and there was no junk. The check reads "every one of its N entries is complete and matches its checksum".
6. **Rebuild:**
   - Each kept entry's bytes from `start` to `end` (local header, data and any descriptor) are copied as they are, with `slice` when there is one, otherwise read.
   - A fresh table follows, written from the parsed values. Version made by, attributes and comment come from the old table when it had the entry. The extra field drops any zip64 field, and a new one is added when a value is ≥ 0xFFFFFFFF.
   - Then the end record, with zip64 records when an offset or size is ≥ 0xFFFFFFFF or there are ≥ 0xFFFF entries, and the old comment.
7. **Check the result:** `scan(result, { verify: true })`. Every entry must be ok, or the repair fails with what is wrong.

**Messages:**
- fixed:
  - "its table of contents was missing (the file was cut off); it was written again from the N entries that survived"
  - "its table of contents was damaged; it was written again from the entries themselves"
  - "N bytes of junk before the start were removed"
  - "N bytes of damaged data were skipped"
- lost (one line per entry, at most 20, then "and N more entries"):
  - "<name> was damaged (it does not match its checksum) and was left out"
  - "<name> was cut off and was left out"
- notes:
  - "N entries are locked with a password: their contents could not be checked and were kept as they were"
  - "N entries are packed in a way this repair cannot unpack: they were kept as they were, unchecked"
  - for apk: "Android installs an app only when it is signed: sign the repaired app again before installing it"
  - when the main part is lost: "the main part (<part>) was lost, so <app> cannot open the repaired file; the parts that survived are in it". The main parts: docx `word/document.xml` (Word), xlsx `xl/workbook.xml` (Excel), pptx `ppt/presentation.xml` (PowerPoint), odt/ods/odp/odg `content.xml` (LibreOffice), epub `META-INF/container.xml` (e-book readers).
- check: "every one of its N entries reads back and matches its checksum"
- look problems:
  - "its table of contents is missing (the file was cut off)"
  - "its table of contents is damaged"
  - "N entries are damaged or cut off"
  - "N bytes of junk come before the start"
- look note: "Its table of contents is whole; Repair also reads every entry against its checksum"

- [ ] **Step 1: Write the failing tests** in `tests/repair-zip.test.mjs`. Fixtures are made at test time:
  - `python3 -I` zipfile: deflate and stored entries, a 300 KB entry, a UTF-8 name, a comment.
  - Python writing to a pipe, which gives data descriptors.
  - `force_zip64=True`.
  - `zip -P secret` for locked entries.
  - A docx-like ZIP (`[Content_Types].xml`, `word/document.xml`, `word/media/image1.png`).
  - An odt-like ZIP (`mimetype` stored first).

  Each repaired result is checked with `unzip -tq` (output `No errors detected`) and compared, entry by entry, with Python's extraction.
  - `a whole ZIP is fine` (status 'fine', check matches `/every one of its 4 entries/`).
  - `a ZIP cut off at 70 % keeps every entry before the cut`: repaired; `unzip -t` clean; the surviving entries are byte-identical; lost names the cut entry.
  - `a ZIP with data descriptors and no table of contents is rebuilt` (cut off inside the table).
  - `a damaged entry in the middle is left out and named`: 32 bytes flipped inside entry 2's data; lost `/b.bin was damaged/`; entries 1 and 3 identical.
  - `junk in front is removed` (1,000 bytes before a ZIP named a.zip).
  - `zip64 archives are read and written` (`force_zip64`, cut so the table is lost).
  - `locked entries are kept, unchecked`: `zip -P`, then cut off; a note matches `/locked with a password/`; `unzip -P secret -tq` is clean.
  - `an OpenDocument file keeps mimetype first and stored`: cut off; the first local header's name is `mimetype` and its method is 0.
  - `the main part lost is said` (docx with `word/document.xml` damaged): notes match `/main part \(word\/document.xml\)/`.
  - Review Focus: `works without slice, reading pieces of at most 8 MB`. The `file` has no `slice` and its `read` throws above 8 MB; the 20 MB ZIP of random entries is cut off, and the result passes `unzip -t`.
  - `look` on a cut-off ZIP: problems match `/table of contents is missing/`; on a whole one: `[]`, plus the note.

- [ ] **Step 2: Run** `node --test tests/repair-zip.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `js/repair-zip.js`.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `js/repair-zip.js tests/repair-zip.test.mjs`: "Repair: ZIP-based files rebuilt from every entry that survived".

---

### Task 4: .gz and .tar (`js/repair-archives.js`)

**Files:**
- Create: `js/repair-archives.js`
- Test: `tests/repair-archives.test.mjs`

**Interfaces:**
- Consumes: `Flate` (Task 1).
- Produces:
  - `RepairArchives.gzip = { look, repair }` and `RepairArchives.tar = { look, repair }` (shared interface).
  - `RepairArchives.tarWalker()` gives `{ push(chunk), result() -> { members: [{ name, start, end }], keep, endMarker, damaged } }`. It parses tar headers in a stream, and the gzip repair uses it on what it unpacks.

**gzip:**
- **The header:** `1F 8B 08`, then flags, mtime, xfl and os. FEXTRA, FNAME, FCOMMENT and FHCRC follow when their flags are set.
- **Each member** is inflated with `inflateRange`; its trailer (crc32 and isize, LE) must match. Members follow one another until the end. Zero bytes after the end are padding (fine); anything else is "N bytes of junk after the end".
- **Fine** when every member matches and nothing but padding follows. The check reads "unpacks to the end and matches its checksum".
- **A whole stream whose CRC does not match** fails with "it unpacks to the end, but what it holds does not match its checksum: some of it is damaged, and where cannot be told; it was not changed".
- **Cut off or damaged:**
  - Pass 1 counts how many unpacked bytes are good (`keep`). When the unpacked data starts as a tar (`ustar` at 257), `keep` is instead the end of the last complete tar member.
  - Pass 2 unpacks again and packs the first `keep` bytes with `fflate.Gzip` (level 6, the original file name and mtime). A tar also gets 1,024 zero bytes after them.
  - The result is checked by unpacking it to the end (CRC and size, and a tar's headers).
- **Messages:**
  - fixed: "it was cut off; the N MB that could be unpacked were packed again as a proper .gz" ("it was damaged after N MB; everything before the damage was packed again as a proper .gz")
  - lost (tar inside): "<name> was cut off and was left out"
  - check: "unpacks to the end and matches its checksum"
- **look:** a full unpack when the file is at most 64 MB. Bigger files get the note "Repair checks it by unpacking it to the end".

**tar:**
- Headers are read through a 1 MB window. Each header's checksum is the sum of its bytes, with bytes 148–155 counted as spaces; the signed sum is accepted too. The size is octal, or base-256 when byte 124 has its top bit set.
- PAX `x` and GNU `L` long names belong to the member that follows.
- A zero block ends the walk.
- A header with a wrong checksum: resync at the next 512-byte block whose checksum is right, counting the files lost there.
- **Fine** when every header is right, no member runs past the end, and the end marker is there.
- **Repair:**
  - The kept members (with their PAX/GNU headers) are copied byte for byte, and 1,024 zero bytes are added.
  - fixed: "it was cut off; the N complete files were kept and it has a proper end now", or "the end marker was missing; it was added"
  - lost: "<name> was cut off and was left out", "N files were lost where the archive was damaged"
  - check: "every one of its N files has a correct header"

- [ ] **Step 1: Write the failing tests** (fixtures from the system `tar` and `gzip` in a temporary folder of 5 files, 40 KB–2 MB of patterned bytes):
  - `a whole .tar.gz and .tar are fine`.
  - `a .gz cut off at 60 % keeps what could be unpacked`: `gzip -t` on the result is clean; the unpacked result is a prefix of the original, longer than 50 % of it.
  - `a .tar.gz cut off ends with a proper tar`: `tar -tzf` on the result lists exactly the complete files; their contents are identical; lost names the cut file.
  - `a .tar cut off keeps every complete file` (same checks with `tar -tf`).
  - `a damaged tar header in the middle is skipped` (header of file 3 overwritten): files 1, 2, 4 and 5 survive; `tar -tf` is clean.
  - `two gzip members are read one after the other` (`cat a.gz b.gz`, whole: fine).
  - `a .gz whose checksum does not match is not changed` (one byte flipped in the trailer CRC): status failed, `/does not match its checksum/`.
  - Review Focus: both repairs work without `slice` and with `read` refusing more than 8 MB (a 20 MB tar cut off).
  - `the repaired name of x.tar.gz is "x (repaired).tar.gz"` (asserted in Task 7 through `Repair.run`; here only `Result.ext === 'tar.gz'` when the input was named x.tar.gz).
- [ ] **Step 2: Run** `node --test tests/repair-archives.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `js/repair-archives.js`.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit**: "Repair: cut-off .gz and .tar keep everything up to the damage".

---

### Task 5: Text (`js/repair-text.js`)

**Files:**
- Create: `js/repair-text.js`
- Test: `tests/repair-text.test.mjs`

**Interfaces:**
- Consumes: `Kind.encoding` (Task 2).
- Produces: `RepairText = { look, repair }`.

**How it works:**
- The file is read in 4 MB pieces to find the runs of zero bytes.
  - In UTF-8 every zero byte is damage.
  - In UTF-16 only whole zero code units count, aligned to the BOM, or to 0 without one.
- The result is a list of `slice`s (or the bytes read) around the runs.
- **Messages:**
  - fixed: "N zero bytes at the end (left by a crash while saving) were removed", "N zero bytes in the middle (left by a crash) were removed"
  - fine check: "reads as text from start to end"
  - look problems: "it ends with N zero bytes (left by a crash while saving)", "it has N zero bytes in the middle"
  - look note: "Reads as text from start to end"
- **The kind's own check** (`RepairKinds.check`, the JSON brackets) runs too. look adds its problems. In repair, when no zeros were found and the check has problems, it fails with "It looks damaged: <problems>. Text that was cut off cannot be completed; it was not changed". With zeros removed, the problems go to notes.

- [ ] **Step 1: Write the failing tests:**
  - `trailing zeros are removed`: 5,000 bytes of UTF-8 text with Ä and 😀, then 4,096 zero bytes. Repaired; the result equals the text exactly; fixed matches `/4096 zero bytes at the end/`.
  - `zero runs in the middle of a log are removed`.
  - `UTF-16 text keeps its own zero bytes`: `\uFEFF` + "Hello" in UTF-16LE + 64 zero bytes; the result is the UTF-16 text without the 64 bytes, still with BOM and even length.
  - `clean text is fine`.
  - `a cut-off JSON file is checked, not changed`: `{"a":[1,2` named a.json fails with `/never closed/`.
  - Review Focus: a 20 MB text with zeros at the end works without `slice`, reading at most 8 MB at once.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit**: "Repair: text files lose the zero bytes a crash left in them".

---

### Task 6: PDF (`js/repair-pdf.js`)

**Files:**
- Create: `js/repair-pdf.js`
- Test: `tests/repair-pdf.test.mjs`

**Interfaces:**
- Consumes: `fflate.unzlibSync` / `zlibSync`; `Kind.at` (where `%PDF-` starts).
- Produces:
  - `RepairPDF.check(bytes) -> { ok, objects, pages, problems: [text] }`: the index is followed from `startxref` (classic tables and xref streams, `/Prev` and `/XRefStm`), and every in-use entry is checked.
  - `RepairPDF.look` and `RepairPDF.repair` (shared interface). Both read the whole file. look does so only when it is at most 128 MB; bigger files are checked for `startxref` and `%%EOF` in the last 4 KB.

**How it works** (all on the bytes from `%PDF-`; offsets are counted from there):

1. **A small parser for PDF values:**
   - numbers, names, literal strings (nesting, escapes), hex strings, arrays, dictionaries, `N G R` references, true/false/null, and comments.
   - It returns `{ value, end }`, so the raw text of a value can be copied out unchanged (for `/ID` and `/Encrypt`).
2. **check:**
   - The entry for each object must start with `N G obj` at its offset.
   - A type 2 entry must point to an existing object stream with that index.
   - `/Root` must lead to a dictionary with `/Type /Catalog`. Pages = the root `/Pages` `/Count`.
   - Problems:
     - "its index of objects is missing (the file was cut off)"
     - "its index points to the wrong place for N objects"
     - "its index cannot be read"
     - "its catalog is missing"
3. **Rebuild:**
   - **Find the objects.** Every `N G obj` header is found. An object ends at the first `endobj` before the next header; without one it is incomplete and left out ("lost").
   - **Look inside object streams.** For every `/Type /ObjStm` (FlateDecode or no filter, PNG predictors), the objects inside are listed by its `/N` and `/First`.
   - **Choose each object's definition.** The one furthest into the file wins.
   - **The trailer values** come from the last `trailer` dictionary or `/Type /XRef` stream that has them: `/Root`, `/Info`, `/ID`, `/Encrypt`. If `/Root` is missing or points nowhere, the last `/Type /Catalog` object is used.
   - **Make a new catalog when it was lost.** With no catalog, or a catalog whose `/Pages` object is lost, new objects are added: a `/Pages` with `/Kids` of every `/Type /Page` object in file order and its `/Count`, and a `/Catalog` (the old catalog's text with only its `/Pages` reference changed, when it survived). A note says: "pages that took their size or fonts from the lost part may look different".
   - **Write the result:**
     - The bytes are kept from `%PDF-` to the end of the last complete object.
     - The new objects and the index follow.
     - A classic `xref` table (20-byte lines, free entries linked) is written when no object lives in an object stream.
     - Otherwise an xref stream is written: `/W [1 4 2]` (`[1 8 2]` past 4 GB), zlib-packed.
     - Then `trailer`, `startxref` and `%%EOF`.
   - **Damaged compressed parts:** any FlateDecode stream that does not unpack adds a note: "N compressed parts are damaged and cannot be unpacked: what is in them may be missing or look wrong".
4. **Fine** when `check(original)` has no problems. The check reads "its index points to every one of its N objects (P pages)".
5. **The result** must pass `check` (or the repair fails with the problem). The check reads "every one of its N objects is where its new index says (P pages)".

**Messages:**
- fixed:
  - "its index of objects was missing or wrong, so some apps could not open it; it was rebuilt from the N objects found"
  - "it was cut off: everything that was complete was kept and it has a proper end now"
  - "N bytes of junk before the start were removed"
  - "its catalog and page list were lost; new ones were made from the N pages found"
- lost: "N objects at the end were cut off: pages or pictures in them may be missing"

- [ ] **Step 1: Write the failing tests.** Fixtures:
  - (a) A 3-page PDF written by a small writer in the test: classic xref, pages with text content streams (FlateDecode), the catalog and page tree last.
  - (b) The same with the pages and fonts packed in an object stream and an xref stream.
  - (c) If `libreoffice` exists, a 2-page PDF it makes from a text file (`--headless --convert-to pdf`, in a temporary folder; otherwise skip).

  The strict reader: `pdfinfo` stderr must be empty, and `pdftotext` gives the pages' text.
  - `whole PDFs are fine` (a, b, c).
  - `wrong offsets (bytes added in the middle) are rebuilt`: 37 spaces inserted after object 2. Before: pdfinfo complains. After: no complaint, same text.
  - `a PDF without its index is rebuilt` (xref and trailer cut off).
  - `a PDF with object streams and a broken xref stream is rebuilt with an xref stream`: in fixture (b) the xref stream's data is overwritten. Repaired; pdfinfo clean; the same 3 pages of text.
  - `a cut-off PDF whose catalog was at the end gets a new one`: fixture (a) cut just before the page tree. Repaired; pdfinfo clean; `Pages: 3`; the text of all 3 pages.
  - `a cut-off PDF keeps what is complete` (cut in the middle of page 3's content): repaired; pdfinfo clean; pages 1 and 2 have their text; lost `/cut off/`.
  - `junk before %PDF- is removed`.
  - `a damaged compressed part is noted` (bytes flipped inside page 2's stream).
  - `check()` on each broken fixture names the problem (index missing; wrong place).
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement `js/repair-pdf.js`.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit**: "Repair: PDFs get a working index again, and cut-off PDFs a proper end".

---

### Task 7: Route every file through the repair (`js/repair.js`)

**Files:**
- Modify: `js/repair.js`
- Test: `tests/repair-files.test.mjs` (new), plus the script list in `tests/repair.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces:
  - `Repair.run` and `Repair.look` handle every file.
  - `Repair.identify(head, name) -> { kind, label, group, media }` for the app: a non-media `Kind`, or the media KINDS entry, or null.
  - `look` returns `{ verdict: 'ok'|'damaged'|'warning'|'unknown', problems, kind, label, group, note }`.

**Changes:**
1. **Order in `structure()`:**
   - The hidden video first, as now.
   - Then `RepairKinds.identify(head, name)`: a Kind goes to `files(k)`.
   - Then `kindOf`, as now.
   - Then the FFmpeg probe. When FFmpeg finds no pictures or sound, fail with "What kind of file this is could not be recognised from its contents, so it was not changed".
   - At start-up, `RepairKinds.addMediaExts` gets every extension in KINDS.
2. **In `kindOf`, only search past junk when the name allows it.** A picture found after junk (`pic.at > 0`) counts only when the name's extension is a picture one (the picture KINDS exts) or there is none. The search for `ftyp` past byte 0 counts only for MP4_FAMILY names or no extension. The repair-pictures and repair-mp4 junk tests keep passing: they use .jpg/.mp4 names.
3. **The number-list check in `step()` and `look`:**
   - It counts only when the first numbers (up to 64, parsed from the head) give bytes that `RepairKinds.identify` (a non-text kind) or `kindOf` recognises.
   - Otherwise the file goes on as the text it is.
4. **`files(k)`, in order:**
   - **A program under another name** (`k.danger && k.wrongName`): fail with "This is <named(k)> (.<k.ext>), not <named of the name's kind or 'a .<ext> file'>. Programs named as documents are a common trick of harmful software: do not open it. It was not renamed or changed."
   - **Text under a binary name** (`k.group === 'text' && k.wrongName`):
     - HTML fails with "This is a web page (HTML), not <…>, so there is nothing to repair: the download saved a page from the website (often an error or sign-in page) instead of the file. Download it again." plus " The page is titled "<title>"." when it has a `<title>`.
     - Other text fails with "This is text, not <…>, so there is nothing to repair. It starts with "<first 80 characters of the first non-empty line>". If it came from a download, the website sent this message instead of the file: download it again."
   - **A repairer for the kind** (`REPAIRERS[k.repair]`): `stage('Checking every part')`, call `repair(file, k, { onStage, onProgress })`, and copy its fixed, lost and notes. A `wrongName` is put first in fixed: "it is <named(k)> but was named .<ext0>".
     - status 'fine' with a wrong name: repaired, the bytes unchanged, under the right extension (like `finish()`).
     - status 'repaired': `useBlob(new Blob(parts))`.
   - **No repairer:** `RepairKinds.check(file, k)`.
     - With a wrong name: repaired, the bytes unchanged under the right extension; the problems go to notes, plus "this kind of file can be checked here but not repaired".
     - With problems: fail with "It looks damaged: <problems joined by '; '>. <Named(k)> can be checked here but not repaired; it was not changed."
     - Otherwise fine, with the check "no damage found in its structure (this kind of file can be checked here, not repaired)".
5. **Names:**
   - An input named `x.tar.gz`, `x.tar.bz2` or `x.tar.xz` keeps the double extension: `ext` is `tar.gz`, and `base` loses `.tar`.
   - The result name stays `base + ' (repaired).' + ext`.
6. **`look` for a Kind:**
   - verdict 'warning' (problems = the danger or download text) for the two cases above.
   - Otherwise the problems are the wrong name ("it is <named(k)> named .<ext0>") plus the repairer's `look` or `RepairKinds.check`.
   - label is `k.label`, group `k.group`. note is the repairer's note, or "No damage found in its structure (this kind can be checked here, not repaired)".
   - An unrecognised file gives verdict 'unknown', with the note "What kind of file this is could not be recognised".

- [ ] **Step 1: Write the failing tests** in `tests/repair-files.test.mjs`, through `Repair.run` and `Repair.look` with the same engine helper as `tests/repair.test.mjs`. Add the new scripts to the `load()` list there too.
  - `a cut-off Word document is repaired` (docx-like ZIP cut at 70 %): name `report (repaired).docx`; `unzip -t` is clean.
  - `a PDF named .docx gets its right name`: fixed[0] is "it is a PDF document but was named .docx"; the result is named `.pdf` and identical in bytes.
  - `an .exe named .pdf is a warning, not renamed`: status failed, `/common trick of harmful software/`; look verdict 'warning'.
  - `a web page saved as .pdf is a failed download`: `<html><head><title>Sign in</title>` … named invoice.pdf. Failed, matches `/download saved a page/` and `/"Sign in"/`.
  - `a cut-off SQLite database is checked, not changed`: failed, matches `/cut off/` and `/can be checked here but not repaired/`.
  - `a whole SQLite database is fine`.
  - `x.tar.gz cut off is named "x (repaired).tar.gz"`.
  - `text with zeros at the end is repaired through Repair.run`.
  - Review Focus:
    - `a JSON list of small numbers stays JSON`: `[1, 2, 3, 250]` named data.json is fine, and look gives `label 'JSON file'`.
    - `an unknown file with a JPEG inside is not turned into the JPEG`: 3 KB of random bytes, then a real JPEG, named game.dat. Failed, matches `/could not be recognised/`.
    - `a PDF with a JPEG inside is a PDF`: fixture (a) from Task 6 with a raw JPEG object. look label 'PDF document'.
  - `media still goes to the media repair`: a cut-off MKV named clip.mkv is still repaired as before (one quick case).
- [ ] **Step 2: Run** `node --test tests/repair-files.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the changes in `js/repair.js`.**
- [ ] **Step 4: Run all tests** `node --test 'tests/*.test.mjs'`. Expected: every test passes, the 71 old ones included.
- [ ] **Step 5: Commit**: "Repair: every file is identified first; documents and archives go to their own repairs".

---

### Task 8: The module's page takes any file in Repair mode

**Files:**
- Modify: `js/app.js`, `index.html`, `style.css` (if the new lines need it), `manifest.json`, `README.md`

**Interfaces:**
- Consumes: `Repair.identify` and the `look` fields (Task 7).

**Changes:**
1. **index.html:**
   - Script tags after `js/repair-hidden.js`: `js/flate.js`, `js/repair-kinds.js`, `js/repair-zip.js`, `js/repair-archives.js`, `js/repair-text.js`, `js/repair-pdf.js`.
   - A house-style symbol `i-file`: `<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/>`.
   - The empty text adds: "Repair also takes any other file: ZIP archives and the documents built on them (Word, Excel, PowerPoint, OpenDocument, EPUB …), PDF, .gz, .tar and text files are rebuilt; every other kind is identified and checked."
   - The Repair panel's paragraph mentions the same.
2. **app.js:**
   - `VERSION = '1.5.0'`.
   - The picker's accept is `['*/*']` while repairing, `ACCEPT` otherwise.
   - `itemOf` sets `it.other` when `Repair.identify(head, name)` gives a non-media kind. `makeThumb` skips those, the icon is `file`, and `metaOf` gives `(it.look && it.look.label) || it.other.label` and the size.
   - Convert mode:
     - `todo()` leaves `it.other` items out.
     - Their result line is "Only Repair works on this kind of file".
     - `buildMedia` leaves them out of `anyStill`.
   - **Switch to Repair** when, after adding files, every item is `it.other`. Status: "Switched to Repair: only pictures, videos and sound can be converted".
   - Look lines:
     - verdict 'warning' shows its text as it is.
     - 'ok' for a non-media kind shows `it.look.note`.
     - 'unknown' shows "What kind of file this is could not be recognised".
   - **Replace mode:** only when `r.ext` equals the original's extension. Otherwise add the note "kept as a copy: its kind changed, so it was not written over the damaged file".
3. **manifest.json:**
   - version 1.5.0.
   - `opens.mime` = `['*/*', 'image/*', 'video/*', 'audio/*']` (the extensions stay, so the system's file associations do not change).
   - The description adds: "Repair also takes any other file: ZIP-based documents (Word, Excel, PowerPoint, OpenDocument, EPUB, APK …), PDFs, .gz/.tar archives and text files are rebuilt from what survived; about 70 other kinds are recognised and checked."
4. **README.md:** a "Repairing any file" part under Repair, saying what is rebuilt, what is only checked, and the safety rules (programs, failed downloads, replace).

- [ ] **Step 1: Write the browser check** `scratchpad/web/ui-anyfile.mjs` (Playwright, served by `scratchpad/web/serve.mjs`):
  1. In Convert mode, add a cut-off docx and a whole PNG. The docx shows "Only Repair works on this kind of file"; the mode stays Convert.
  2. Remove both, then add the cut-off docx, a cut-off PDF, text with zeros at the end, an .exe named invoice.pdf, and a SQLite database cut off. The mode switches to Repair, and every item's meta shows its label.
  3. Press Repair. Expected:
     - docx, pdf and text: repaired.
     - exe: "Not repaired: This is a Windows program …".
     - sqlite: "Not repaired: It looks damaged: …".
  4. Save the docx and check it with `unzip -t`; save the PDF and check it with `pdfinfo`.
  5. With replace on, repair a PDF named .docx. The result shows the "kept as a copy" note.
  6. No page errors.
- [ ] **Step 2: Run it before the change.** Expected: FAIL (the docx gets "Cannot be read as it is"; no switch).
- [ ] **Step 3: Implement the changes.**
- [ ] **Step 4: Run** the browser check (expected: everything as above) and `node --test 'tests/*.test.mjs'` (all pass). Then `node /home/user/TheBloodFlowProgram/scripts/validate-module.mjs /home/user/bloodreencoder`. Expected: OK.
- [ ] **Step 5: Commit**: "BloodReEncoder 1.5.0: Repair takes any file".

---

### Task 9: Guide, review and handing over

- [ ] **Step 1:** Self-review the whole change against the spec and the Review Focus (spec coverage, safety rules, messages).
- [ ] **Step 2:** On main (in a worktree): the guide's Module catalog entry for BloodReEncoder gets 1.5.0, the new repairs and the test count. Commit it on the working branch as a ready-to-apply change. Push nothing to main or the module branch until the user says so.
- [ ] **Step 3:** Ask the user before publishing the module branch (`bloodreencoder`) and the guide on main.
