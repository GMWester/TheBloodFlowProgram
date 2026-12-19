# The Blood Flow Zip Archive (.bfza), version 1

BloodFlow's own archive format: many files and folders packed with zstd in blocks that are
unpacked on their own (so blocks are packed in parallel and any file is read without unpacking
the rest), with every file stored once, names written before the data they describe (a cut-off
archive still knows every complete file), and an index at the end for reading without walking.
`lib/bfza.js` reads and writes it (BloodZip, BloodExtractor, BloodReEncoder).

MIME type `application/x-bfza`, extension `.bfza`; an archive in parts is `name.bfza.001`,
`name.bfza.002` …: plain byte cuts, joined in order.

All numbers are little-endian. `u64` values above 2^53 are not written.

## Layout

```
header (64 bytes)
ENTS  names of the folders, empty files and the files whose data starts in block 0
BLCK  block 0
ENTS  names of the files whose data starts in block 1 (when there are any)
BLCK  block 1
…
INDX  every entry and every block
ENDS  the trailer (the last 48 bytes)
```

## Header (64 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 8 | magic `89 42 46 5A 41 0D 0A 1A` (`\x89BFZA\r\n\x1a`: a text-mode transfer changes it) |
| 8 | 2 | version: 1 |
| 10 | 2 | the lowest reader version that can read it: 1 (readers refuse higher) |
| 12 | 4 | flags: 0 |
| 16 | 4 | block size in bytes |
| 20 | 1 | setting: 0 Fast, 1 Balanced, 2 Smallest, 255 other |
| 21 | 1 | zstd level |
| 22 | 2 | reserved: 0 |
| 24 | 8 | when it was made (ms since 1970) |
| 32 | 16 | archive id (random) |
| 48 | 12 | reserved: 0 |
| 60 | 4 | CRC-32 of bytes 0–59 |

## Frames

Everything after the header is frames:

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | type: four ASCII letters or digits |
| 4 | 8 | payload length |
| 12 | 4 | CRC-32 of the payload |
| 16 | … | payload |

Readers skip frame types they do not know, so the format can grow.

### `BLCK`: a block of data

| Offset | Size | Field |
|---|---|---|
| 0 | 8 | offset of the block in the raw stream |
| 8 | 4 | raw size |
| 12 | 4 | CRC-32 of the raw bytes |
| 16 | 1 | method: 0 stored, 1 zstd (one frame), 2 zstd with BloodFlow's dictionary (one frame) |
| 17 | 3 | reserved: 0 |
| 20 | … | data |

The raw stream is every file's bytes, each file once, in packing order. Blocks cut it into pieces
of the block size (the last one shorter): small files share a block, big ones span several. A block
whose packed size would not save at least 3 % is stored. Writers try BloodFlow's dictionary for
blocks of up to 1 MiB and keep whichever is smaller (bigger blocks gain too little to pack twice).

### `ENTS` and `INDX`: records

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | method: 0 stored, 1 zstd, 2 zstd with BloodFlow's dictionary |
| 1 | 3 | reserved: 0 |
| 4 | 4 | size of the records when unpacked |
| 8 | … | the records |

**`ENTS`** holds entry records only. **`INDX`** holds: the entry count (u32), the block count
(u32), every entry record, then 32 bytes per block: frame offset (u64), raw offset (u64), raw size
(u32), packed size (u32: the data after the block's 20-byte head), raw CRC-32 (u32), method (u8),
3 reserved bytes.

**An entry record:**

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | kind: 0 file, 1 folder (readers leave out kinds they do not know) |
| 1 | 1 | flags: bit 0 = the CRC-32 is known (in `ENTS` a file's CRC may not be known yet; `INDX` always has it) |
| 2 | 2 | path length L |
| 4 | L | path: UTF-8, parts joined by `/`; never empty, `.`, `..`, a leading `/` or a drive (readers leave such entries out) |
| 4+L | 8 | size |
| 12+L | 8 | offset of the file's data in the raw stream (a copy of an earlier file points to that file's data) |
| 20+L | 4 | CRC-32 of the file's data |
| 24+L | 8 | modified (ms since 1970; 0 unknown) |
| 32+L | 4 | mode bits (0 unknown) |

## `ENDS`: the trailer

A frame of 32 bytes, so the last 48 bytes of the archive:

| Offset (in the payload) | Size | Field |
|---|---|---|
| 0 | 8 | magic `BFZAEND1` |
| 8 | 8 | offset of the `INDX` frame |
| 16 | 8 | the archive's size |
| 24 | 4 | entry count |
| 28 | 4 | block count |

## BloodFlow's dictionary

`lib/bfza.dict`: a zstd dictionary of 256 KiB with dictionary ID `0x42460001` (zstd writes the id
into every frame packed with it), SHA-256
`c231082d1a9778c904b61510392c93150ddf85a5c6de4e3bc7c66c8e83fa7c50`, trained with `zstd --train`
on text of many kinds (code, pages, JSON, Markdown, configuration, licences, Python). It helps
where zstd has little data of its own: small archives, the last block of a big one, the lists of
names. It never changes: archives depend on it. A better one would get another id, and its own
method number.

## Reading

1. Check the header's magic and CRC; refuse when the lowest reader version is higher than yours.
2. Read the trailer, then the `INDX` frame it points to (its CRC checked) for every entry and
   block.
3. Without a usable trailer or index, walk the frames from byte 64: `ENTS` give the entries,
   `BLCK` heads the blocks; stop at `INDX`, `ENDS`, a frame that runs past the end (cut off) or
   bytes that are not a frame (damaged).
   Method 2 needs BloodFlow's dictionary; a reader without it says so.
4. A file's data is the raw stream from its offset for its size: unpack each block it touches
   (checking the frame's CRC, then the raw CRC), and check the file's CRC when it is known. A file
   whose bytes are not all in blocks that are there is missing.

## Packing order (writers)

Folders first, then files: text-like files together, then others, then files that are already
packed (pictures, video, sound, archives); within each group by extension, then by path. Alike data
next to each other packs smaller. Files are stored once: files of the same size with the same CRC-32
are compared byte for byte, and a copy's entry points to the first one's data.

Settings: Fast (zstd level 3, 4 MiB blocks), Balanced (level 9, 8 MiB), Smallest (level 19, 32 MiB).
