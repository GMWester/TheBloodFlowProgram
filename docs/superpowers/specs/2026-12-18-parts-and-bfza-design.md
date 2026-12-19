# Parts, and the Blood Flow Zip Archive (.bfza)

Approved 2026-12-18: the three steps below, with Balanced as the default setting ("yes").

## Intent

- **Parts.** BloodExtractor joins split parts (`.7z.001`, `.rar.001`, `.zip.001`, `.bfza.001` …,
  and WinZip-style `.z01 … .zip`) back into one file. It also cuts any file into parts, with the
  user choosing either **how many parts** or **how big each part may be**. Parts exist to fit
  size limits (mail, chat, uploads, FAT32 drives) and to be joined again elsewhere.
- **.bfza.** BloodFlow's own archive format, like .bmmf is its own media format: as small and as
  fast as the device allows, cut into parts when wanted, and repairable. A new module, **BloodZip**,
  makes and opens it. BloodExtractor opens it, and BloodReEncoder's Repair repairs it.

## Goals

- Joining and cutting work on files of any size without holding them in memory.
- .bfza packs smaller than ZIP, and faster: every processor core, no time wasted on files that do
  not shrink.
- One file comes out of a .bfza without unpacking the rest. A damaged block loses only the files
  in it. A cut-off .bfza keeps every complete file.
- Many files (parts, unpacked archives) are saved with one folder choice, not one dialog each.

## Non-goals

- Passwords or encryption in .bfza (version 1 has none).
- Other apps opening .bfza: it is BloodFlow's own format.
- Opening what is inside a .7z or .rar (their unpackers' licences do not fit BloodFlow's GPL):
  joined ones are saved whole.
- RAR's own volumes (`.part1.rar`, `.r00`): they are not plain cuts.

## Anti-goals

- A failure that loses data silently: every block carries a checksum, and every result is read
  back.
- Packing that freezes the page: the work happens in workers.
- Parts or archives that have to fit in memory.

## Constraints

- Modules are GPL-2.0-only. Libraries must be MIT/BSD-style: zstd (BSD-3 or GPLv2), the zstd
  WebAssembly glue (MIT), fflate (MIT), fzstd (MIT).
- They must run on every platform. Where the app cannot write into a folder (iOS, an older app,
  Android without access), the modules fall back to one save dialog per file.
- House-style icons. Names contain Blood. Each new module validates with
  `scripts/validate-module.mjs`. The guide's Module catalog is updated with each module.

## Approaches

**The container (chosen: its own block format).**
1. **Its own format of checksummed frames with zstd blocks (chosen).** It packs solidly: small
   files share blocks, so folders of many small files shrink much more than in a ZIP. It also
   stores identical files once, packs blocks on every core, reaches any file through an index,
   and can be repaired frame by frame. You asked for a new file type, and for .bmmf you wanted
   a format of its own.
2. **A ZIP with zstd entries under a new name.** Other tools could open it, but every file is
   packed alone (no solid packing), and it is not a format of its own. Not chosen.
3. **TAR and one zstd stream.** It is solid and simple, but it has one core, no way to take one
   file out without unpacking everything before it, and a damaged byte loses the rest. Not
   chosen.

**The packer (chosen: Zstandard in WebAssembly).** LZMA in JavaScript packs a little smaller but
is ten times slower or more. Deflate (what the modules can pack today) is fast but its archives
come out about 20–40 % bigger.

**Parts (chosen: plain byte cuts named `.001`, `.002` …).** Every kind of file can be cut, and 7-Zip
uses the same naming. ZIP-style volumes (`.z01`) only work for ZIPs; they are joined, not made.

## Step 1: Parts (BloodFlow 1.2.8 and BloodExtractor)

### BloodFlow 1.2.8: writing files into a picked folder

- **The function:** `BloodFlow.files.folder.write(folder, path, data, { append })` returns a doc
  for the written file.
  - `path` may name subfolders, which are made as needed. A path that leaves the folder is
    refused.
  - `append: false` creates or replaces the file. `append: true` adds `data` to its end, so big
    files are written piece by piece.
  - It works where the picked folder is writable: desktop folders already are. An Android folder
    is writable when the app can write to its path (with "All files" access).
  - Elsewhere it rejects with a message the module shows before falling back.
- **Supporting changes:** SDK documentation, the guide's SDK section, Rust tests (path safety,
  subfolders, append, refusal), version 1.2.8 and release notes.

### BloodExtractor: joining

- **Part sets are recognised among added files:** `X.001, X.002 …` (consecutive, 3 or more
  digits) and ZIP volumes `X.z01 … X.zNN` plus `X.zip`.
  - A set shows as one card: "X: N parts, size".
  - A missing part is named, with **Add the missing parts**.
  - Unequal sizes before the last part are flagged.
  - A `.001` opened alone says "This is part 1 of X" and offers **Add the other parts** (a picker
    that takes several files).
- **What is inside opens at once,** through a reader that reads across the parts in order (no
  joined copy is made): ZIP, TAR, .gz, .xz, ZIM, media, .bmmf, and .bfza from step 3.
  - ZIP volumes keep their offsets per part (disk). The reader maps each disk number and offset
    to a place in the joined file.
- **Join** saves the joined file:
  - It is streamed into a picked folder (1.2.8), or saved as one file otherwise.
  - Joined ZIP volumes are written as one ordinary ZIP: the entries are copied as they are, and
    a new table of contents and end record with single-file offsets are written. The ZIP writing
    is the same code as BloodReEncoder's ZIP repair.
- **.7z and .rar sets** are joined and saved; their card says their contents cannot be opened in
  BloodFlow.

### BloodExtractor: cutting

- **Cut into parts**, on every file card:
  - **Number of parts:** 2–999.
  - **Size of each part:** 10 MB, 25 MB, 100 MB, 700 MB, 4 GB, or a size of your own in KB, MB
    or GB.
  - A line shows the result: "4 parts: 3 of 25 MB and 1 of 12.4 MB".
- **The parts** are `X.001, X.002 …`, with 4 digits past 999 parts.
  - **App 1.2.8:** they are written into one picked folder, 8 MB at a time. Existing files with
    those names are listed, and the user is asked before they are replaced.
  - **Older apps:** one save dialog per part, one part in memory at a time.

### Amendment (the user, during step 1): where parts and joined files go

The user asked for "a setting to choose the location for separated or merged files", with the
files from separating a file put "in subfolders in that folder".

- **A setting:** **Save to**, in BloodExtractor's header, sets one folder for everything
  BloodExtractor saves.
  - Scope (my call: the module's own words for separating and merging cover all of these): parts
    of cut files, joined files, what is taken out of files (tracks, attachments, archive
    entries), and files put together.
  - On computers and Android it is remembered between runs with `files.remember`, and found again
    with `files.remembered`: by its path on computers, by its name on phones (where documents
    carry no path).
  - With a folder set, saving asks nothing (apart from replacing files that are already there).
  - **Ask each time** clears it (and lets the remembered folder go).
  - Where the app cannot write into folders (older apps, iOS), the setting explains why, and
    saving keeps one dialog per file.
- **Cut files:** when parts are written into a folder (the setting's, or one picked for this cut),
  they go into a subfolder named after the file: `<name> parts/<name>.001 …`.
  - When that subfolder already holds parts of the file (an earlier cut), the new parts go into
    `<name> parts (2)`, `(3)` …, so an old `<name>.003` is never joined with two new parts.
- **What is taken out of a file** goes into a subfolder named after the file without its
  extension (`movie`, `photos`), as separate files instead of one ZIP. Archive entries are
  written one at a time (nothing is gathered in memory). Existing files are asked about before
  they are replaced.
- **Joined files and files put together** go straight into the folder.
- **Stop** stops saving between pieces and names a file left unfinished. A file that cannot be
  written after others were (a folder of its name, a full drive) stops the saving with the
  reason. A folder that cannot be written at all sends the files through dialogs, as before.

## Step 2: .bfza and BloodZip

### The format, version 1

The format is written up as `FORMAT-bfza.md`, the way `FORMAT-bmmf.md` is. All numbers are
little-endian.

- **Header:** 64 bytes.
  - Magic `89 42 46 5A 41 0D 0A 1A` (`\x89BFZA\r\n\x1a`, which catches text-mode transfers).
  - Version 1, flags, and the minimum reader version.
  - Block size, the setting it was made with, and when it was made (ms).
  - A 16-byte archive id, and the CRC-32 of the header.
- **Frames follow the header,** each with a type of 4 ASCII letters, a u64 length, the CRC-32 of
  the payload, and the payload. Readers skip frame types they do not know, so the format can grow.
  - **`BLCK` (a block of data):** its offset in the raw stream (u64), raw size, raw CRC-32,
    method (0 stored, 1 zstd), then the data.
    - The raw stream is every file's bytes in packing order. Blocks cut it into equal pieces of
      the block size (the last one shorter), so small files share blocks and big files span
      them.
    - A block whose packed size would not save at least 3 % is stored.
    - Each block is unpacked on its own: one zstd frame, which allows parallel packing and random
      access.
  - **`ENTS` (entries):** zstd-packed records for the files whose data begins in the blocks that
    follow. Because they come before those blocks, a cut-off archive still knows every complete
    file's name.
    - Each record holds the kind (file or folder), the path (UTF-8 with `/`, never `..` or a
      leading `/`), the size, the modified time (ms) and unix mode bits (0 when unknown).
    - It also holds the file's offset in the raw stream. A copy of an earlier file points to
      that file's offset, so identical files are stored once. Identical means the same size,
      the same CRC-32, and the same bytes, compared before deduplicating.
  - **`INDX` (the index, at the end):** every entry and every block (frame offset, raw offset,
    raw size, packed size, method, CRC), zstd-packed. It gives random access without walking.
  - **`ENDS` (the trailer, the last 48 bytes):** its own magic, the offset of `INDX`, the total
    size, the entry and block counts, and a CRC-32.
- **Packing order:** folders first, then files grouped by kind (text-like together, already
  packed media together), then by extension and name. Similar data next to each other packs
  smaller.
- **Settings:**

  | Setting | zstd level | Block size |
  |---|---|---|
  | Fast | 3 | 4 MB |
  | **Balanced (default)** | 9 | 8 MB |
  | Smallest | 19 | 32 MB |

  Blocks are packed in workers, one per core (up to 8). The number of workers is capped so that
  workers × 3 × block size stays near 512 MB on phones and 1.5 GB on computers.
- **Parts:** `.bfza.001 …` are plain byte cuts (step 1). They are written while the archive is
  being made, or cut later. They are read through the same reader that reads across parts.
- **Reading:**
  - Trailer, then index, then the needed blocks. Each block is unpacked by zstd (the module's
    WebAssembly, or fzstd in BloodExtractor) and checked against its raw CRC-32.
  - Without a usable trailer, the frames are walked from the header (step 3's repair uses the
    same walk).
- **The library** is `lib/bfza.js` (with `lib/zstd.js` and `lib/zstd.wasm`). It is shared by
  BloodZip, BloodExtractor and BloodReEncoder, and is kept the same in each, like `lib/bmmf.js`.
- **The zstd build:** the official zstd library as WebAssembly, from `@bokuweb/zstd-wasm` 0.0.28
  (250 KB). Its build script compiles zstd's own single-file source with Emscripten, exporting
  `ZSTD_compress`/`decompress`/`compressBound`/`isError`/`getFrameContentSize`. It is vendored
  with zstd's BSD licence and the glue's MIT notice in `THIRD_PARTY.md`. The builder confirms
  its zstd version and its round trips against the system's `zstd` (or fzstd) before using it,
  or compiles zstd the same way if that fails.

### Amendment (the user, during step 2): a zstd dictionary

The user: "since i noticed you're using zstd you should include a good dictionary for it."

- **BloodFlow's dictionary** (`lib/bfza.dict`, 256 KiB, zstd dictionary ID `0x42460001`) is part
  of the format: block and name-list method 2 is "zstd with BloodFlow's dictionary". It never
  changes; a better one would get another id.
- **Made from** (licence-clean, since a dictionary holds pieces of its sources): BloodFlow's own
  sources from every branch (no bundled third-party code, no BloodConvert), the common licence
  texts, and a third of Python 3.11's standard library (PSF licence, noted in THIRD_PARTY.md).
  `zstd --train` 1.5.5 with 16 KB samples. Sizes 64, 110, 160 and 256 KiB and three mixes were
  compared on files never trained on.
- **Measured** (level 9, small archives of 8 files, 60–110 KB): 7–13 % smaller (configuration,
  documentation, other people's JavaScript and JSON, Python); single files under 16 KB: 17–28 %.
- **Used** where it helps: blocks up to 1 MiB and the lists of names are packed with and without
  it, keeping the smaller. Bigger blocks gain under 0.3 %, too little to pack twice.
- **Step 3 changes:** fzstd cannot unpack with a dictionary, so BloodExtractor reads .bfza through
  the shared `lib/zstd.js` and `lib/zstd.wasm` (with `lib/bfza.dict`), not fzstd.

### BloodZip (`bloodzip`)

- **Make:**
  - Add files (the picker takes several) and folders (a picked folder, read with
    `files.folder.list` through every subfolder).
  - The list shows paths and sizes, then the archive's name, the setting (Fast, Balanced,
    Smallest) and **Cut into parts** (off, a number of parts, or a part size, as in step 1).
  - **Make** shows progress: share done, speed, and how much smaller so far. The archive is
    streamed into a picked folder (1.2.8, parts written directly), or saved as one file or one
    file per part on older apps.
  - Every made archive is read back (every block's CRC) before it is called done.
- **Open:**
  - It takes a `.bfza`, or all its parts.
  - It shows the files as a folder tree with sizes, a search, and the archive's details (files,
    size, packed size, setting).
  - **Take out** the ticked files or everything, into a picked folder with their folders (1.2.8),
    or one by one or as a .zip on older apps.
  - **Check** reads every block against its checksum.
- **Manifest:**
  - `fileTypes: [{ extensions: ['bfza'], name: 'Blood Flow Zip Archive', icon:
    'filetype-bfza.svg', role: 'editor' }]`, so double-clicking a .bfza opens BloodZip.
  - `.bfza.001` sets are opened by adding all their parts.
  - Permissions: `files`.

## Step 3: .bfza in BloodExtractor and BloodReEncoder

- **BloodExtractor:**
  - `Archive.open` recognises the .bfza magic, lists from the index, and reads entries through
    `lib/bfza.js` and fzstd, with CRC checks. Entries are taken out like a ZIP's.
  - A .bfza in parts opens through step 1's reader.
- **BloodReEncoder:**
  - `RepairKinds` recognises .bfza, and `js/repair-bfza.js` (on `lib/bfza.js`) repairs it.
  - **Repair:** walk the frames, keep every block whose CRC matches, and collect the entries.
    Files lying wholly in intact blocks are kept. The archive is written again (intact blocks
    copied byte for byte, new `ENTS`/`INDX`/`ENDS`), and the lost files are named. The result is
    read back.
  - **Look:** problems such as "it is cut off", "N blocks are damaged", or "its index is missing".

## Left to the builder

- The exact byte layout of each frame within the rules above (in `FORMAT-bfza.md`).
- The worker pool's details.
- Where the new buttons sit in each page (house style).
- The KB/MB/GB input.
- The zstd build's provenance check.
- One plan per step, each built and checked before the next.
