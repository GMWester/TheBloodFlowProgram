# BloodExtractor 1.4 (groups, sound formats) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take the same parts out of all open files of one type at once, in file types chosen once, and read and write AC-3, E-AC-3 (`.eac3`, `.ec3`), DTS, TrueHD (`.thd`) and WAV.

**Architecture:** `js/media.js` keeps knowing every format and its FFmpeg arguments; each choice now also says which file *type* it gives, so a type chosen once can be found in every file. A new pure `js/group.js` finds the types, the common rows and the jobs; `js/take.js` runs one job (and proves TrueHD). `js/app.js` draws a card and a view per type and saves through `js/save.js`, one part after another.

**Tech Stack:** plain browser JavaScript (no build step), FFmpeg 5.1.9 as WebAssembly in a worker, Node's test runner with the system's `ffmpeg`/`ffprobe`, Playwright for the page.

**Spec:** `docs/superpowers/specs/2026-12-22-extractor-groups-and-sound-formats-design.md`

## Global Constraints

- Module repository `/home/user/bloodextractor`, branch `bloodextractor`; app repository branch `claude/awesome-maxwell-49t2fj`. Nothing is pushed to a module branch or to main without the user's go-ahead.
- GPL-2.0-only; module code in the style of its neighbours (`var`, function expressions, a header comment that documents the interface). `node scripts/validate-module.mjs` prints OK.
- `lib/ffmpeg/ffmpeg-core.wasm` stays byte for byte the file BloodReEncoder and BloodConvert use.
- Works from app 1.2.1 on (`minAppVersion`): folder writing only where `Save.canWrite()` and not on iOS, else one `.zip`.
- Bit rates in kb/s for mono / stereo / more: AC-3 192 / 320 / 640, E-AC-3 192 / 384 / 768 (640 under 44.1 kHz), DTS 384 / 768 / 1509.
- Text on the page is plain English without jargon where a plain word exists.

## Review Focus

1. Files with the same name from different folders in one group: nothing overwrites anything, the second gets "(2)" (Task 5).
2. A track FFmpeg's writers cannot take as it is (7.1, mono, 8 kHz, 96 kHz, 5.1(side) into Opus): every offered choice gives a playable file (Task 2).
3. One damaged file in a group, or a part that fails: the others still come out, and the result names it (Tasks 4, 6).
4. Stop in the middle of a part: finished files stay, no half file is counted as saved, the page works on (Tasks 4, 6).
5. Files added or closed while the group's view is open, or after ticks and formats were chosen: the choices stay (Tasks 5, 6).

---

### Task 1: The bass channel of DTS 5.1

**Files:**
- Create: `js/ffmpeg-fix.js`
- Modify: `js/ffmpeg-worker.js` (the bytes pass through the fix before `WebAssembly.compile`), `tests/harness.mjs` (`moduleFFmpeg` too, and `{ blob }` inputs), `wasm/README.md`
- Modify (app repository): `tools/bloodconvert/ffmpeg-5.1/bloodflow.patch`
- Test: `tests/formats.test.mjs`

**Interfaces:**
- Produces: `FFmpegFix.dtsBass(bytes: Uint8Array) -> boolean`: sets the missing entry in place, true when it did, false when the row is not there (a build that has the fix).

- [ ] **Step 1: Failing tests**

```js
test('the fix sets the one missing entry of the DTS channel table, once', () => {
  const wasm = new Uint8Array(readFileSync(join(ROOT, 'lib/ffmpeg/ffmpeg-core.wasm'))), before = wasm.slice();
  assert.equal(FFmpegFix.dtsBass(wasm), true);
  const changed = []; for (let i = 0; i < wasm.length; i++) if (wasm[i] !== before[i]) changed.push(i);
  assert.equal(changed.length, 1); assert.equal(wasm[changed[0]], 3);
  assert.equal(FFmpegFix.dtsBass(wasm), false);
});
test('the bass channel of DTS 5.1 holds its own sound and nothing of the right surround', async () => {
  // bass: 40 Hz at 0.2; right surround: 60 Hz at 0.5
  // decoded: 40 Hz in the bass > 0.15, 60 Hz in the bass < 0.002
});
```

- [ ] **Step 2:** `node --test tests/formats.test.mjs` fails (`FFmpegFix` is not defined).
- [ ] **Step 3: `js/ffmpeg-fix.js`.** The row to find is `2 0 1 4 5 -1 -1 -1 -1 3 4 0 1 5 6 -1 -1 -1` (signed bytes); entry 5 becomes 3. Look at offset 24055904 first, else search. The worker imports it; the harness loads it and fixes the bytes before compiling.
- [ ] **Step 4:** the tests pass; the whole suite still does.
- [ ] **Step 5: the source.** Add to `bloodflow.patch` a hunk on `libavcodec/dcaenc.h` that turns `{ 2,  0,  1,  4,  5, -1, -1, -1, -1 },` in `channel_reorder_lfe` into `{ 2,  0,  1,  4,  5,  3, -1, -1, -1 },`. Check: `git apply --check` of that hunk on FFmpeg 5.1's `dcaenc.h` (`scratchpad/ffsrc-51`) succeeds, and the applied file differs in that line only.
- [ ] **Step 6:** commit in both repositories.

### Task 2: The formats

**Files:**
- Modify: `js/media.js`
- Create: `js/take.js`
- Test: `tests/formats.test.mjs`, `tests/extract.test.mjs` (the WAV line)

**Interfaces:**
- Consumes: `FFmpegFix` in the harness.
- Produces:
  - `Media.parse`: sound streams get `bits` (8, 16, 24 or 32; undefined for floating point) and `sampleFmt` also for `s32 (24 bit)`.
  - `Media.channelCount(s) -> number` (0: unknown), `Media.wavCodec(s) -> 'pcm_s24le' …`, `Media.codecName(codec) -> 'AC-3' …`.
  - `Media.choices(s) -> [{ id, label, ext, type, keep }]`: `type` is the file type it gives, `keep` true when the part is not re-encoded. New ids: `same-ec3`, `to-thd`, `to-ac3`, `to-eac3`, `to-ec3`, `to-dts`, `pic-jpg`. A track that already is a type gets no conversion to it.
  - `Media.choiceFor(s, type) -> id | null`; type `'asis'` is the first choice.
  - `Media.typesFor(streams) -> [{ id: type, label }]`: what several streams of one kind can be saved as, `asis` first (for video `mkv` is that).
  - `Take.stream(engine, { ffName, ffInput, info }, s, choice, onProgress) -> Promise<Blob>`.

- [ ] **Step 1: Failing tests**, each against the system's ffmpeg:
  - `parse` gives `bits` 24 for 24-bit WAV, FLAC and TrueHD, 16 for `pcm_s16le`, undefined for AC-3; `channelCount` of `mono, stereo, 2.1, quad, 5.1(side), 7.1, 9 channels` is `1, 2, 3, 4, 6, 8, 9`.
  - `choices` of an E-AC-3 track starts with `same` (`.eac3`), `same-ec3` (`.ec3`), `mka` and has no `to-eac3`, `to-ec3`; of an AC-3 track no `to-ac3`; of PCM no `to-wav`; of a 7.1 track the labels of `to-ac3`, `to-eac3`, `to-dts`, `to-thd` say "mixed down to 5.1" and `to-wav`, `to-flac` do not.
  - **Every choice of every hard source gives a file `ffprobe` names as that codec**: sources AC-3 5.1(side), DTS 5.1(side), WAV 7.1 24-bit, WAV mono 8 kHz `u8`, WAV stereo 96 kHz 24-bit, WAV 44.1 kHz 5.1, FLAC 2.1. Expected codec by choice: `to-ac3` ac3, `to-eac3`/`to-ec3` eac3, `to-dts` dts, `to-thd` truehd, `to-wav` pcm.
  - Exactness, sample for sample: `to-thd` from stereo and 5.1 24-bit, and from mono (both sides); `to-wav` from 24-bit FLAC; `same` from `pcm_s24be` (AIFF) and `pcm_bluray` (M2TS) and `pcm_f32be` (MOV).
  - `same-ec3` is byte for byte `same`.
  - DTS bass level: a tone in the bass channel at 40, 55, 80 and 100 Hz comes back within 0.3 dB; 44.1 kHz too; the length is the plain one's.
  - 7.1 to `to-thd` and `to-dts`: the front left keeps its level within 0.1 dB, the side and back left are at -3 dB in the left surround.
  - `Take.stream` with `to-thd` rejects with /different from the original/ when the engine hands back a TrueHD of other sound (an engine that swaps the file).
  - `choiceFor(ac3, 'ac3') === 'same'`, `choiceFor(aac, 'ac3') === 'to-ac3'`, `choiceFor(vp8 video, 'mp4') === 'to-h264'`, `choiceFor(h264, 'webm') === 'to-vp9'`, `choiceFor(PGS, 'srt') === null`, `choiceFor(PNG cover, 'jpg') === 'pic-jpg'`, `choiceFor(ALAC, 'm4a') === 'to-m4a'`.
  - `typesFor([ac3, eac3])[0].label` is "Each as it is (.ac3, .eac3)"; `typesFor([ac3, ac3])` has no `ac3`; `typesFor([eac3])` has `ec3`.
- [ ] **Step 2:** they fail for the missing names.
- [ ] **Step 3: Implement.** Filters, exact:
  - more than 5.1 to 5.1: `7.1` `pan=5.1(side)|FL=FL|FR=FR|FC=FC|LFE=LFE|SL=0.707*SL+0.707*BL|SR=0.707*SR+0.707*BR`; `6.1` with `SL=0.707*SL+0.5*BC|SR=0.707*SR+0.5*BC`.
  - TrueHD places what it cannot hold: `mono` `pan=stereo|c0=c0|c1=c0`; `2.1`, `3.1` into `5.1(side)`, `3.0`, `quad`, `quad(side)` into `5.0(side)`, missing channels silent; other rates up to the next of 44100, 48000, 88200, 96000, 176400, 192000; then `aformat=sample_fmts=s32:channel_layouts=stereo|5.0(side)|5.1(side)`. A second output of the same run writes the MD5 of the sound handed to the encoder; `Take.stream` decodes the result and compares.
  - DTS 5.1: `asetpts=PTS-STARTPTS`, `[mix,]aresample=RATE,aformat=sample_fmts=s32:channel_layouts=5.1(side),asplit=2[a][b];[b]pan=mono|c0=c3,firequalizer=zero_phase=on:delay=0.08:accuracy=4:gain_entry='entry(0,0);entry(20,0.3);entry(30,0.7);entry(40,1.27);entry(55,2.36);entry(70,3.85);entry(80,5.05);entry(100,7.9);entry(120,11.2);entry(150,11.2);entry(200,0)':gain='cubic_interpolate(f*48000/RATE)',atrim=start=0,aformat=sample_fmts=s32:channel_layouts=mono[l];[a][l]amerge=inputs=2,pan=5.1(side)|c0=c0|c1=c1|c2=c2|c3=c6|c4=c4|c5=c5`; RATE is the track's, 48000 above 48 kHz (44100 for 88.2 and 176.4).
  - Opus: `aformat=channel_layouts=mono|stereo|3.0|quad|5.0|5.1|6.1|7.1`, 320 kb/s above stereo.
  - WAV copies `pcm_(u8|s16le|s24le|s32le|f32le|f64le|alaw|mulaw)` and writes any other lossless sound as `wavCodec(s)`; `mka` does the same for `pcm_bluray` and `pcm_dvd`.
- [ ] **Step 4:** all tests pass (`node --test 'tests/*.test.mjs'`).
- [ ] **Step 5:** commit.

### Task 3: Put together holds or converts

**Files:**
- Modify: `js/timing.js` (`prepare`, `codecFor`), `js/app.js` (`formatNote`)
- Test: `tests/timing.test.mjs`

**Interfaces:**
- Consumes: `Media.codecName`, `Media.channelCount`.
- Produces: tracks from `Timing.prepare` carry `encode` (`['-c:{k}', 'aac', '-b:{k}', '256k']`, the form `Media.merge` takes) when the new file cannot hold them; `report` gets "<name>: converted to AAC (MP4 cannot hold TrueHD)".

- [ ] **Step 1: Failing test:** AC-3, E-AC-3, DTS, TrueHD, WAV 16 and 24 bits beside an H.264 (for WebM a VP9) video into mkv, mp4, mov, webm: every merge succeeds; the sound's codec is the original where the file holds it (mkv all, `pcm` too; mp4 ac3, eac3, dts; mov ac3, eac3, dts, pcm) and aac in mp4, alac in mov, opus in webm otherwise, each with a report line; none for copied ones.
- [ ] **Step 2:** fails for mp4 + TrueHD.
- [ ] **Step 3:** ask FFmpeg itself, per sound track: a header-only run `-map 0:i -c copy -t 0 -f <muxer>`; a refusal sets `encode` from `codecFor`. `codecFor` gives AAC 256k and Opus 192k up to stereo, 448k and 320k above, and the Opus layout filter as `-filter:{k}`.
- [ ] **Step 4:** the note under "New file" says for MP4, MOV and WebM what sound becomes there. Tests pass, commit.

### Task 4: Saving goes on past a part that cannot be made

**Files:**
- Modify: `js/save.js`
- Test: `tests/save.test.mjs`

**Interfaces:**
- Produces: in `Save.many`, a `write()` that rejects with `{ skip: true, message }` before anything of its file was written is listed in `skipped: [{ name, error }]` and the next file follows (folder and dialogs alike); any error after `opts.stop()` turned true ends as `stopped`.

- [ ] **Step 1: Failing tests:** three files, the second rejects with skip: `saved` is the first and third, `skipped` names the second, `failed` is undefined, no file was made for it; the same with dialogs; a `write` that rejects with `Error('Stopped')` once `stop()` is true: `stopped` true, `failed` undefined.
- [ ] **Step 2–4:** fail, implement, pass; commit.

### Task 5: Groups

**Files:**
- Create: `js/group.js`
- Test: `tests/group.test.mjs`

**Interfaces:**
- Consumes: `Media.choiceFor`, `Media.typesFor`, `Media.describe(s) -> { title, detail }` (moved here from `app.js`'s `streamText`, with its language names).
- Produces:
  - `Group.typeOf(file) -> 'MKV' | ''`; `.ec3` counts as EAC3, `.mts` as M2TS; '' for fonts, parts, errors, ZIM.
  - `Group.of(files) -> [{ type, kind: 'media' | 'archive', files }]`, types with two or more files, in the order of their first file.
  - `Group.rows(files, partsOf, before) -> [{ key, kind, title, detail, icon, list: [{ file, part }], choices: [{ id, label }], choice, on }]`; ticks and choices of `before` (the rows of last time) stay by key.
  - `Group.note(row) -> text`: what the chosen type means ("3 as they are, 9 converted"; "2 cannot become .srt: as they are (.sup)"), '' when all are kept.
  - `Group.plan(group, rows, { name(file, part), folder(file) }) -> { together: 'Sound of 12 MKV files' | null, jobs: [{ file, part, path, title, note }] }`; `part` is a copy with the choice for that file.

- [ ] **Step 1: Failing tests** with plain objects for files:
  - 3 mkv, 1 mp4, 2 zip, 1 zim: `of` gives MKV (3) and ZIP (2).
  - Files with [eng, jpn] sound and one with only [jpn]: rows "Sound · English" (2) and "Sound · Japanese" (3), details "in 2 of 3 (not in c.mkv)" and "in all 3". Forced and normal English subtitles are two rows. One sound per file in different languages is one row "Sound".
  - Fonts of all files are one row "Fonts and other attachments".
  - A row's choice `ac3` over [ac3, aac]: `plan` gives `same` and `to-ac3`, both `.ac3`; `note` is "1 as it is, 1 converted".
  - Choice `srt` with one PGS track: its job keeps `sup`, has a note, and the row's note says so.
  - One part per file: `together` "Sound of 3 MKV files" and paths `Sound of 3 MKV files/a.sound.ac3`; two parts per file: `a/a.sound.ac3`, `a/a.subtitles.srt`.
  - Two files named `x.mkv` (Review Focus 1): paths differ, `x/…` and `x (2)/…`; together `x.sound.ac3` and `x.sound (2).ac3`; names differing only in case count as the same.
  - `rows(…, before)` keeps an unticked row unticked and its choice, also after a file was added or removed (Review Focus 5).
- [ ] **Step 2–4:** fail, implement, pass; commit.

### Task 6: The page

**Files:**
- Modify: `index.html` (`#group-list` above `#file-list`, icon `i-stack`, `js/take.js`, `js/group.js`), `style.css`, `js/app.js`
- Test: `scratchpad/bx-group/check.mjs` (Chromium, outside the app and with a stand-in for its folders)

**Interfaces:**
- Consumes: everything above; `partBlob(f, p, say)` uses `Take.stream`; `partsOf(f)` is pulled out of `mediaView`.
- Produces: `window.__bloodextractor.groups()`, `takeGroup(g)`, for the checks.

- [ ] **Step 1: the check, failing.** Inside the stand-in app, with a folder: three small MKVs (sound AC-3, AAC, E-AC-3; subtitles) and two ZIPs; the cards "All 3 MKV files" and "All 2 ZIP files" are there; choosing AC-3 and SRT and taking out writes `name/name.sound.ac3` and `.srt` for each, the AC-3 one byte for byte a copy; only sound ticked writes into "Sound of 3 MKV files"; a file that is cut off in the middle and one whose track cannot be decoded do not stop the others and are named; Stop during a conversion leaves the finished ones and a page that works; closing a file while the group shows keeps the choices; all of both ZIPs land in their folders. Outside the app: one `.zip` with the same paths. 390 px wide: no sideways scrolling. No page errors.
- [ ] **Step 2: Implement.** The card's second line is the size and "take the same out of all"; the view has the rows (no "+"), the button, and the result with what was skipped. The single file's view gets "The same from all 12 MKV files" which opens the group with its ticks and formats. Status while working: "b.mkv (2 of 3): Sound · English 45%".
- [ ] **Step 3:** the check passes; look at screenshots in both widths.
- [ ] **Step 4: memory.** Five MKVs of 200 MB, taken out one after another: the browser's memory after the fifth is not more than after the second plus 100 MB; if it is, the worker is ended between files (`Engine.rest()`).
- [ ] **Step 5:** commit.

### Task 7: 1.4.0

**Files:**
- Modify: `manifest.json` (1.4.0; `opens.extensions` gets `ac3 eac3 ec3 dts thd`), `js/app.js` (`VERSION`), `README.md`, `index.html` (the empty page's text)
- Modify (app repository): `src/js/docs.js` (sound endings get `ec3 thd`), `.github/release-notes.md` (BloodExtractor 1.4, BloodReEncoder 1.6)

- [ ] **Step 1:** texts, version, manifest; `node scripts/validate-module.mjs /home/user/bloodextractor` prints OK.
- [ ] **Step 2:** whole suite and both browser checks (`bx-group`, `bx-bfza`) once more on the final code; app unit tests.
- [ ] **Step 3:** final review of the whole difference from 1.3.0; fix what it finds; commit in both repositories; push the working branch.
