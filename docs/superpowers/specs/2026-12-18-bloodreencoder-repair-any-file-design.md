# BloodReEncoder Repair: any file

Approved 2026-12-18 ("Any file", then "Build it").

## What the user gets

- **Repair takes any file.** In Repair mode the picker offers every file, and BloodFlow's
  "Open in…" offers BloodReEncoder for every file (`opens.mime` gains `*/*`, as BloodConvert
  has). Convert mode still offers only pictures, videos and sound.
- **Every file is identified by its contents**, about 60 kinds: the 27 media kinds Repair
  knows today plus archives, documents, programs, fonts, databases, other pictures, 3D models,
  disk images and text. The quick look and the result name the kind ("a Word document"). A
  wrong name is put right ("it is a PDF document but was named .docx").
- **Rebuilt where the kind allows it**, keeping everything that survived exactly:
  - **ZIP and everything built on it** (Word, Excel, PowerPoint, OpenDocument, EPUB, APK, JAR,
    comic .cbz, XPS, 3MF, KMZ …): every entry that is still intact is kept, each checked
    against its CRC-32; entries that were damaged or cut off are named; the table of contents
    is written again. Entries are copied byte for byte (nothing is packed again).
  - **PDF**: a missing or wrong index of objects (cross-reference table or stream) is rebuilt
    from the objects found; a cut-off PDF keeps every complete object and gets a proper end;
    when the catalog and page list were lost, new ones are made from the pages found.
  - **.gz and .tar** (and .tar.gz): everything up to the damage is kept and written out as a
    proper file (a .tar inside a .gz is ended properly too).
  - **Text files** with zero bytes left by a crash: the zeros are taken off.
- **Everything else is identified and checked, never altered.** Where a cheap check exists the
  look says whether it seems damaged (cut off, header wrong); Repair then says plainly that this
  kind can be checked but not repaired here.
- **Results are checked before they are offered**: a ZIP by reading every entry back against
  its checksum, a PDF by finding every object again where its new index says, a .gz by
  unpacking it to the end, a .tar by its header checksums.

## Safety rules that come with "any file"

- A file's own kind is found **before** the media detection that searches the first 64 KB, so
  a PDF, ZIP, TIFF or camera RAW with a picture inside is never "repaired" into that picture.
  Searching past junk for a picture or an MP4 only happens when the name says picture/MP4 or
  there is no extension.
- **Programs named as something else** (an .exe named .pdf) are not renamed: the user is told
  that a program dressed up as a document is a common trick of harmful software.
- **A web page or a short text saved instead of a download** (HTML or text named .pdf, .zip,
  .mp4 …) is explained as a failed download, quoting its first line; nothing is "repaired".
- **Replacing the damaged file** (the "replace" option) only happens when the repaired file
  keeps the same extension; otherwise it is kept as a copy with a note.
- Encrypted ZIP entries and packing methods this repair cannot unpack are kept as they are,
  unchecked, and said so. Nothing is ever decrypted.

## Shape

New scripts, each loaded by `index.html` and tested in Node like the others:

- `js/flate.js`: CRC-32 and a streaming inflate that reports where a deflate stream ends.
- `js/repair-kinds.js`: the kinds table, `identify(head, name)` and cheap checks.
- `js/repair-zip.js`, `js/repair-pdf.js`, `js/repair-archives.js` (gzip, tar),
  `js/repair-text.js`.
- `js/repair.js` routes non-media kinds to them in `run` and `look`; `js/app.js` accepts any
  file in Repair mode, shows the kind with a document icon, and switches to Repair when every
  file in the list is one Convert cannot use.

Version 1.5.0. The README and the guide's Module catalog describe the new repairs.
