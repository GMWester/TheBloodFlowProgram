# BloodZip

A BloodFlow module that packs files and folders into Blood Flow Zip Archives (.bfza), BloodFlow's
own archive format, and opens them again, on every platform BloodFlow runs on.

## Making an archive
Add files (Add files, or drop them on BloodZip) and whole folders with everything inside (Add
folder, in the BloodFlow app on computers and Android). Name the archive and choose a setting:
- **Fast**: zstd level 3, 4 MB blocks, for big files that must be packed quickly;
- **Balanced** (the default): level 9, 8 MB blocks, small and still quick;
- **Smallest**: level 19, 32 MB blocks, as small as zstd makes them, slowly.

Every file is stored once: copies (the same size, the same checksum and the same bytes) point to
the first. The files are packed in blocks on every core (as many at once as the device's memory
allows), folders first, then similar files together. Small files are packed with BloodFlow's own
zstd dictionary when that makes them smaller (a few to almost thirty percent for files under
16 KB), and blocks that would not get at least 3 % smaller are kept as they are.

**Cut into parts**, by the size of each part (10 MB, 25 MB, 100 MB, 700 MB, 4 GB or your own) or
by their number (all the same size, the last a little smaller): the parts are named
`name.bfza.001`, `.002` … and go into a folder of their own, "name.bfza parts".

In the BloodFlow app 1.2.8 and later on computers and Android the archive is written straight into
a folder you choose; elsewhere each file goes through a save dialog. Then every block is read back
and checked.

## Opening an archive
Open archive (or open a .bfza with BloodFlow, or drop it on BloodZip), with all its parts if it has
them, in any order. Its folders and files are listed with their sizes and dates; search the names,
tick files or whole folders, and take out what is ticked or everything: into a folder you choose,
with their folders (for names already there: Replace, Keep both or Skip), or, where BloodFlow cannot
write into folders, one file through a save dialog or several in one .zip. **Check** reads every
block back, compares it with its checksum and names the files in damaged blocks. A cut-off or
damaged archive still opens: what is complete can be taken out, and what is missing is marked.

## Right-click menu
With BloodFlow 1.2.9 and later on computers, BloodZip is in the file manager's right-click menu
(Windows Explorer: under "Show more options" on Windows 11; Finder: Quick Actions; Dolphin, GNOME
Files and Caja under Scripts, Nemo and Thunar):
- on any files and folders: **Add to an archive…** (BloodZip opens with them listed) and **Make an
  archive here** (packed with the last setting chosen, named after the item, or after the folder
  holding several, and saved beside them; "(2)" when the name is taken);
- on `.bfza` and `.bfza.001`: **Open** (the other parts are found beside the first), **Extract here**
  and **Extract to a folder** (named after the archive). Names already there are asked about.

The entries can be turned off in BloodFlow's Settings.

## How
zstd 1.5 compiled to WebAssembly (`lib/zstd.wasm`, from @bokuweb/zstd-wasm, with `lib/zstd.js`)
packs in workers (`js/pack-worker.js`, `js/pool.js`) and unpacks in the page; `lib/bfza.js` reads
and writes the format, which `FORMAT-bfza.md` describes byte by byte; `lib/bfza.dict` is BloodFlow's
dictionary (how it was made is in `THIRD_PARTY.md`); fflate makes the .zip. `lib/bfza.js`,
`lib/zstd.js`, `lib/zstd.wasm` and `lib/bfza.dict` are shared with BloodExtractor and BloodReEncoder:
keep the copies the same.

Tests: `node --test tests/*.test.mjs` (Node 20+; one test compares with the official `zstd` program
and is skipped without it).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
