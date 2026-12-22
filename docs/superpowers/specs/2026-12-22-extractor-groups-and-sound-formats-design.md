# BloodExtractor 1.4: the same out of many files, and AC-3, E-AC-3, DTS, TrueHD and WAV

Approved by the user on 2026-12-22 ("Build the extractor"), as described in the chat. Requested as:
"make it so that in the extractor multiple of the same file type can be extracted at the same time with
the result being the same chosen file types. also make it so it supports ac3, eac3, ec3, dts, thd, wav
formats."

## Intent

Someone with twelve episodes chooses the formats once and gets the same file types out of all twelve.
Sound in the formats of films and receivers (AC-3, E-AC-3 as `.eac3` or `.ec3`, DTS, TrueHD as `.thd`,
WAV) opens, comes out as it is, and other sound can be turned into it.

## Goals

- **Groups.** As soon as two open files are of one type, the file list shows a card for all of them ("All
  12 MKV files"). Its view lists the parts the files have, once each, with how many files have it, one tick
  and one file type, and one button: "Take out of all 12 files".
- **The same type from every file.** A track that already is the chosen type is copied, any other is
  converted. Where that is impossible (picture subtitles to `.srt`) the part comes out as it is, and the
  result says so.
- **One file after another**, each part saved and let go before the next is taken out. A part that fails
  does not stop the rest; it is named at the end. Stop stops; what is saved stays.
- **Folders.** Each file's parts go into a folder named after it, as now. When every file gives only one
  part, they go together into one folder. Without folder access (iPhone, older apps) there is one `.zip`.
- **Archives.** "All 5 ZIP files": everything out of each, each into its own folder.
- **Sound formats.** `.ac3`, `.eac3`, `.ec3`, `.dts`, `.thd` and `.wav` as outputs for any sound track, and
  BloodFlow offers BloodExtractor for such files.
- **Put together** takes them into any new file: copied where the new file can hold them, converted where
  it cannot (WAV in MP4 becomes AAC), and the result says so.

## Not goals

- Several files at the same moment (it is what crashed BloodReEncoder and BloodConvert before).
- 7.1 in AC-3, E-AC-3, DTS or TrueHD: FFmpeg's writers stop at 5.1. WAV and FLAC keep every channel.
- Fixing BloodConvert, whose DTS and TrueHD outputs fail (it never allows FFmpeg's experimental writers).

## Approaches

1. **A card for all files of a type** (chosen): what the files have in common and where they differ is
   visible before anything is taken out, and nothing has to be selected first.
2. A second button under one file's parts ("the same from the other 11"): less to build, but what the other
   files hold stays hidden until afterwards.
3. Ticks in the file list: one more step for the common case, all of them.

For the formats FFmpeg's own writers are the only sensible way: they are in the module already.

## What was measured

(`scratchpad/snd`, 2026-12-22, the module's FFmpeg 5.1.9 against the system's 6.1.1)

- **DTS 5.1 from FFmpeg has a damaged bass channel**, in both versions: `channel_reorder_lfe[9]` in
  `libavcodec/dcaenc.h` has no entry for it, so the encoder filters it with the right surround's past. One
  byte of the compiled file (the table row `2 0 1 4 5 -1 …`, found once) puts it right. What is left is the
  fall-off of the filter the encoder shares with every decoder (-2.4 dB at 55 Hz, -7.9 dB at 100 Hz); a
  boost on the bass channel alone before the encoder levels it to 0.12 dB up to 100 Hz, leaves the other
  channels bit for bit and the length exact.
- TrueHD came back bit for bit on 22 of 22 hard signals, stereo and 5.1, 44.1 to 192 kHz. Mono needs copying
  to both sides by hand to stay exact.
- 7.1 mixed down by FFmpeg for TrueHD is 4.6 dB quieter; a mix written out keeps the fronts at their level.
- Faults found on the way, fixed here because "any track into any type" needs them: "as it is" fails for
  big-endian PCM (AIFF, camera MOVs) and gives an unplayable `.wav` for Blu-ray PCM; WAV always has 16 bits;
  Opus refuses 5.1 from AC-3 and DTS; 24-bit sound is not recognised as such.

## My calls

- The FFmpeg fix is applied when the module loads the file, not to the file: the 26 MB stay byte for byte
  what BloodReEncoder and BloodConvert use. The same fix goes into the source patch of the next build.
- TrueHD is decoded again after writing and compared with the original; if it differs, it is an error.
- Bit rates: AC-3 192 / 320 / 640 kb/s for mono / stereo / more, E-AC-3 192 / 384 / 768, DTS 384 / 768 / 1509.
- WAV has the depth of the original (8, 16, 24, 32 bits or floating point); 16 bits for sound that was
  compressed with loss, as until now.
- Tracks are matched by kind, language, flags (forced, commentary …) and order; when no file has more than
  one track of a kind, they are one row whatever their language.
- The one folder for one part per file is named after what is in it: "Sound of 12 MKV files".
- A file's own view gets a button that opens the group with the ticks and formats chosen there.
- ZIM libraries are not grouped (millions of entries each).
