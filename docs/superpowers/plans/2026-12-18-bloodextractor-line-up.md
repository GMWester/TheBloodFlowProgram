# BloodExtractor Line-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Put together, sound and subtitle tracks can be moved and sped up or slowed down while
watching and listening, and whatever sticks out past the video is cut or kept; files whose video is
hidden behind a tiny picture open with their real tracks.

**Architecture:** Pure timing maths and FFmpeg arguments live in `js/timing.js` (tested in Node on the
module's FFmpeg). Before the merge, every track that needs trimming or a speed change is prepared as
its own piece (`piece<k>.mka`, starting at 0); text subtitles are re-timed as text; the merge then
places everything with offsets that are never negative, so FFmpeg never shifts or trims the video.
The Line up panel (`js/lineup.js`) plays the video (natively, or a short clip FFmpeg makes) with the
track decoded once around the chosen spot and played in step through Web Audio.

**Tech Stack:** Plain browser scripts (no build), FFmpeg 5.1 without threads in a worker
(`js/engine.js`), Web Audio, `node:test` with the module's FFmpeg (`tests/harness.mjs`), Playwright
Chromium for the page.

**Spec:** `docs/superpowers/specs/2026-12-18-bloodextractor-line-up-design.md` (this repository's
working branch). The code goes on the `bloodextractor` branch, checked out at `/home/user/bloodextractor`.

## Global Constraints

- Module rules (AI_GUIDE.md): GPL-2.0-only, runs on every platform's web view, validated with
  `node scripts/validate-module.mjs <folder>` (must print OK); catalog entry on `main` updated in the same change.
- Speeds offered: 100 %, 25 → 23.976 fps (×23.976/25), 23.976 → 25 (×25/23.976), 24 → 23.976
  (×1000/1001), 23.976 → 24 (×1.001), 25 → 24 (×0.96), 24 → 25 (×25/24), own percentage 50–200 %.
- Nudges: −1 s, −0.1, −0.01, +0.01, +0.1, +1 s. Excess choice: **Parts past the video: Cut / Keep**
  (default Cut, kept in the module's storage like the format).
- Moving and cutting copy the track untouched. A speed change re-encodes: FLAC (16-bit for lossy or
  16-bit sources, 24-bit otherwise) in .bmmf/MKV, AAC 256 kb/s in MP4, ALAC in MOV, Opus 192 kb/s in WebM.
- Speed changes resample (pitch follows) unless **Keep the pitch** is ticked (`atempo`).
- Reference video: the first video track (not a cover picture) in Put together.
- Offsets in the final merge are ≥ 0; no output `-ss`/`-t` in the final merge (they cut B-frame video).

## Review Focus

- A sound or subtitle track entirely before or after the video in Cut mode: left out with a line in
  the report, not an FFmpeg error (Task 2 test `a track outside the video is left out`).
- A reference video whose file does not start at 0 (transport streams start at 1.4 s): its length is
  measured from the file's start (Task 2 test `the length of a video in a file that starts late`).
- A 5.1 track with a speed change for every container: each encoder accepts it (Task 2 test
  `speed changes for every container, also 5.1`).
- Keep with sound that starts early, plus chapters from the video's file: the chapters move with the
  video (Task 3 test `keep moves the video, its chapters with it`).
- Line up on a video the web view cannot play (a .bmmf, or an MKV in WebKit): the preview falls back
  to FFmpeg's clip (Task 4 Chromium check with a .bmmf video).

---

### Task 1: Videos hidden behind a tiny picture open with their real tracks

**Files:**
- Create: `js/repair-hidden.js` (byte-for-byte copy of BloodReEncoder 1.4.1's `js/repair-hidden.js`; keep them the same)
- Modify: `js/app.js` (`open`), `index.html` (script tag before `js/app.js`)
- Test: `tests/hidden.test.mjs`

**Interfaces:**
- Consumes: `RepairHidden.find(head) -> { picture, width, height, media, at } | null`, `RepairHidden.clean(reader, found, { onProgress }) -> Promise<{ blob, pictures, kinds }>`.
- Produces: an opened file `f` gets `f.hidden = { picture, width, height, pictures }` and its `src`
  replaced by `Source.ofFile(new File([blob], name))`; the file card shows "Hidden behind a tiny PNG
  picture (1×1): BloodExtractor looked past it".

- [ ] **Step 1: Write the failing test** (`tests/hidden.test.mjs`, Node: the 70-byte 1×1 PNG from BloodReEncoder's tests in front of every 200 packets of a 3 s H.264/AAC transport stream)

```js
test('a video hidden behind tiny pictures is found and comes out whole', async () => {
  const found = RepairHidden.find(file.subarray(0, 1 << 20));
  assert.deepEqual([found.picture, found.media, found.at], ['PNG', 'ts', 70]);
  const c = await RepairHidden.clean({ size: file.length, read: (a, b) => Promise.resolve(file.slice(a, b)) }, found);
  assert.ok(Buffer.from(await c.blob.arrayBuffer()).equals(Buffer.from(TS)));
  const info = Media.parse((await engine.run(['-hide_banner', '-i', 'x.ts'], { 'x.ts': new Uint8Array(await c.blob.arrayBuffer()) })).log);
  assert.deepEqual(info.streams.map((s) => s.type), ['video', 'audio']);
});
```

- [ ] **Step 2:** Run `node --test tests/hidden.test.mjs` — FAIL (`RepairHidden` undefined).
- [ ] **Step 3:** Copy the file; in `open(f)`, before `openMedia`: when `RepairHidden.find(head)` (read 1 MB of head instead of 64 KB for this check) finds a video, `clean(readerOf(f) + slice when src.file)`, then open the cleaned Blob as the file's source (name kept, `ext` from `found.media`), remember `f.hidden`, and show the line on the card.
- [ ] **Step 4:** Run the test — PASS; run the whole suite `node --test 'tests/*.test.mjs'` — all pass.
- [ ] **Step 5:** Commit `BloodExtractor: videos hidden behind tiny pictures open with their real tracks`.

### Task 2: Timing (`js/timing.js`)

**Files:**
- Create: `js/timing.js` (global `Timing`)
- Modify: `index.html` (script tag after `js/media.js`)
- Test: `tests/timing.test.mjs` (loads `js/engine.js`, `js/media.js`, `js/timing.js`; module FFmpeg)

**Interfaces (Produces):**
- `Timing.SPEEDS: [{ id, label, v }]` (the seven of Global Constraints; `own` is the UI's).
- `Timing.layout({ length, excess: 'cut' | 'keep', tracks: [{ start, speed, length }] }) -> { shift, tracks: [{ outStart, from, take, before, after, dropped }] }`
  - keep: `shift = max(0, max(-start))`, `outStart = start + shift`, `from = 0`, `take = null`.
  - cut: `shift = 0`, `outStart = max(0, start)`, `from = max(0, -start) * speed`, `take = (length − outStart) * speed`,
    `dropped = outStart >= length || start + trackLength / speed <= 0`.
  - `before = max(0, −start)`, `after = max(0, start + trackLength/speed − length)` (seconds of output, for the bar).
- `Timing.needsPiece(t, p) -> boolean`: `t.speed !== 1 || p.from > 0 || p.take !== null`.
- `Timing.pieceArgs({ name, stream, type, codec, rate, sampleFmt, speed, keepPitch }, { from, take }, { container, out }) -> string[] | null`
  - sound, speed 1: `-i name -map 0:<stream> [-ss from] [-t take] -c copy -f matroska out` (output side: exact per packet).
  - sound, speed ≠ 1: `[-ss from] [-t take] -i name -map 0:<stream> -af <speedFilter> <codecFor> -f matroska out` (input side: exact when decoding).
  - picture subtitles: `-itsscale <1/speed> -i name -map 0:<stream> [-ss from/speed] [-t take/speed] -c copy -f matroska out`.
  - text subtitles: `null` (Timing.retime handles them).
- `Timing.speedFilter(speed, rate, keepPitch) -> string`: `asetrate=<round(rate*speed)>,aresample=<rate>` or `atempo=<speed>`.
- `Timing.codecFor(container, codec, sampleFmt) -> string[]` (Global Constraints; 24-bit when `Media.packableAudio(codec)` and `sampleFmt` matches `/^(s32|flt|dbl)/`).
- `Timing.textKind(codec) -> 'ass' | 'vtt' | 'srt' | null` (`null` = picture subtitles); `Timing.textArgs(name, stream, kind, out) -> string[]`.
- `Timing.retime(text, kind, { start, speed, shift, length, excess }) -> string`: every cue `[a, b] -> [start + shift + a/speed, start + shift + b/speed]`; cut drops cues that end ≤ 0 or start ≥ length and clips the rest to `[0, length]`; SRT renumbered.
- `Timing.lengthArgs(name, stream, out) -> string[]`: `-v error -copyts -sseof -10 -i name -map 0:<stream> -c copy -f framecrc out`;
  `Timing.lengthOf(framecrcText, fileStart) -> seconds` (last `pts + duration` × time base − fileStart);
  `Timing.measure(engine, { ffName, ffInput, info }, stream) -> Promise<seconds>` (falls back to `info.duration`).
- `Timing.previewArgs(track, { from, to }, out) -> string[]` (decoded window with the same speed filter, `-ac 2 -ar 48000 -c:a pcm_s16le -f wav`)
  and `Timing.bufferTime(t, { start, speed, from }) -> seconds` = `t − start − from/speed` (output time t → time in the decoded window).
- `Timing.clipArgs(name, stream, at, seconds, out) -> string[]` (H.264 baseline, `scale=-2:'min(360,ih)'`, `-ss at` on the input, `-an -sn`, `+faststart`).

- [ ] **Step 1: Write the failing tests** (`tests/timing.test.mjs`; 5 s B-frame H.264 video (`-preset medium -bf 3`) and an 8 s 440 Hz sine as AAC in MKA)
  - `layout: keep and cut` — `layout({ length: 5, excess: 'keep', tracks: [{ start: -2, speed: 1, length: 8 }] })` → `shift 2, outStart 0`; cut → `from 2, take 5, outStart 0, before 2, after 1`.
  - `a track outside the video is left out` — cut, `start: 6` → `dropped true`; `start: -9, length: 8` → `dropped true`.
  - `a copied piece is exact and the video keeps every frame` — piece for `start −2` (cut) is 5.00 ± 0.03 s long, merged at 0 with the video: `decodedHashes(video) === decodedHashes(out)` (all 125 frames), file 5.0 ± 0.05 s.
  - `a speed change lasts length / speed and starts where it should` — 25→23.976 on the 8 s sine placed at +1.5: sound starts 1.50 ± 0.01, lasts 8/v ± 0.03; with Keep the pitch the same length.
  - `speed changes for every container, also 5.1` — a 6-channel 5 s sine: `pieceArgs` for bmmf/mkv/mp4/mov/webm all exit 0 and give flac/flac/aac/alac/opus.
  - `subtitles re-timed: start, speed, cut and keep` — SRT cues 1–2 s and 4–5 s, start −2, speed 0.5 (a' = −2 + 2a), cut at length 5 → one cue `00:00:00,000 --> 00:00:02,000` (the second, 6–8 s, is left out); keep (shift 0) keeps both at 0–2 and 6–8; ASS (`0:00:00.00,0:00:02.00`) and WebVTT (`00:00:00.000 --> 00:00:02.000`) the same in their own formats.
  - `the length of a video in a file that starts late` — a 3 s H.264 TS (start 1.4 s): `Timing.measure` → 3.00 ± 0.05.
  - `preview window maps to output time` — `bufferTime(10, { start: 2, speed: 0.5, from: 4 })` = 0; decoding `previewArgs` for 2 s gives a WAV of 2 / speed ± 0.02 s.
- [ ] **Step 2:** Run `node --test tests/timing.test.mjs` — FAIL (`Timing` undefined).
- [ ] **Step 3:** Implement `js/timing.js` with the interfaces above.
- [ ] **Step 4:** Run it — PASS; then the whole suite.
- [ ] **Step 5:** Commit `BloodExtractor: timing for lining up (pieces, speed, subtitles, lengths)`.

### Task 3: Put together uses the timing (merge, excess choice)

**Files:**
- Modify: `js/app.js` (`addTrack`: `speed: 1, keepPitch: false`; `drawTray`; `merge`), `index.html` (`#t-excess` select after Chapters, hidden with no video track), `js/make.js` (a piece is an input like any other; nothing else changes)
- Test: `tests/timing.test.mjs` (merge-level tests through a new pure helper)

**Interfaces:**
- Produces: `Timing.prepare(engine, items, { container, excess }) -> Promise<{ inputs: [name], files: { name: input }, infos: [Media.parse info], tracks: [plan track], shift, report: [text] }>`;
  `items` = Put together's tracks in order: `{ file: { ffName, ffInput, info }, stream (Media.parse stream), title, language, flags, stem, start, speed, keepPitch }` (a plan track is what `Media.merge` takes: `{ input, stream, type, codec, title, language, flags, delay, stem }`);
  living in `js/timing.js`: measures the reference video and tracks (cut only), runs `pieceArgs`/`textArgs`+`retime`,
  probes pieces with `Media.parse`, returns plan tracks whose `delay` is `outStart` (video: `shift`) and the extra
  FFmpeg files; `report` lines: "Sound 2: 0:41 past the end cut", "Subtitles 3: left out (all after the video)".
  `merge()` calls it, then `Media.merge`/`Make.bmmf` as today with `chaptersFrom` mapped from the video's
  (shifted) input in Keep.

- [ ] **Step 1: Write the failing tests**
  - `cut: sound past the video ends with it` — prepare + `Media.merge` (mkv) of the B-frame video and the 8 s sound at start 0: file 5.0 ± 0.05 s, every video frame kept, sound 5.0 ± 0.03.
  - `keep moves the video, its chapters with it` — sound start −2, Keep, chapters from the video file (chapter at 1 s): video starts at 2.0, chapter at 3.0 ± 0.01, sound at 0.
  - `.bmmf with a speed-changed track` — `Make.bmmf` gets the FLAC piece; result reads back; the sound lasts 8/v.
- [ ] **Step 2:** Run — FAIL (`Timing.prepare` undefined).
- [ ] **Step 3:** Implement `Timing.prepare`; wire `merge()` (and `#t-excess` with `opts.excess`, default `'cut'`); Delay box stays only for video tracks that are not the reference.
- [ ] **Step 4:** Run the tests and the whole suite — PASS.
- [ ] **Step 5:** Commit `BloodExtractor: Put together cuts or keeps what sticks out, with pieces and speed`.

### Task 4: The Line up panel

**Files:**
- Create: `js/lineup.js` (global `LineUp`), styles in `style.css`
- Modify: `js/app.js` (a **Line up** button on sound and subtitle tracks when a reference video is in the tray; the panel's result written to the tray item), `index.html` (script tag, an `<dialog id="lineup">`)
- Test: Chromium script (scratchpad), driving the module like a user

**Interfaces:**
- Consumes: `Timing.previewArgs`, `Timing.bufferTime`, `Timing.clipArgs`, `Timing.measure`, `Timing.SPEEDS`, `Timing.textKind`/`textArgs`.
- Produces: `LineUp.open({ engine, dialog, video: { file, stream }, track: { file, stream, type, codec, rate, start, speed, keepPitch, title } }) -> Promise<{ start, speed, keepPitch } | null>`.

Panel (as in the design sketch): preview (`<video muted playsinline>`; the file's own address or Blob when
`loadedmetadata` arrives within 4 s, else FFmpeg's 12 s clip from the spot), spot slider over the video's
length with **Show this spot**, Start field and nudges, Speed select (+ own %, 50–200), **Keep the pitch**,
the bar (video span, track span, what sticks out before/after with its length), **Done** / **Cancel**.
Sound: decoded window = the shown stretch ± 15 s of output time (re-decoded when Start moves out of it or
Speed changes), played with an `AudioBufferSourceNode` started at `bufferTime(video time)` on play/seek and
restarted when it drifts more than 0.04 s (checked every 0.25 s). Text subtitles: cues drawn over the video
with the live start and speed.

- [ ] **Step 1:** Chromium script (fails before the panel exists): add the B-frame video and an 8 s sound file, add both to Put together, press **Line up** on the sound; expect the panel, `video.readyState >= 2`, an AudioBuffer, nudging +0.1 three times shows `+0.300 s`, choosing 25 → 23.976 shows the sound ending 0:03 past the video in the bar; **Done** writes `start 0.3, speed 0.95904` to the tray item; the same with a .bmmf video (falls back to the clip).
- [ ] **Step 2:** Run it — fails (no Line up button).
- [ ] **Step 3:** Implement `js/lineup.js`, the button and the styles (house style: `bf-btn`, the module's dark/light colours).
- [ ] **Step 4:** Run it — passes, no page errors; screenshots at 1280 and 420 px wide look right.
- [ ] **Step 5:** Commit `BloodExtractor: Line up panel with a live preview`.

### Task 5: Version, documents, check and publish

**Files:**
- Modify: `manifest.json` (1.1.0), `js/app.js` (`VERSION`), `README.md` (Put together: Line up, Cut/Keep, hidden videos); on `main`: `AI_GUIDE.md` BloodExtractor entry (version, files `js/timing.js`, `js/lineup.js`, `js/repair-hidden.js`, changelog 1.1.0)

- [ ] **Step 1:** `node --test 'tests/*.test.mjs'` — all pass; Chromium end to end: Cut and Keep results checked with ffprobe (lengths, starts, every video frame), no page errors.
- [ ] **Step 2:** `node /home/user/TheBloodFlowProgram/scripts/validate-module.mjs /home/user/bloodextractor` — `OK: BloodExtractor 1.1.0`.
- [ ] **Step 3:** Commit on the module branch and the guide on the working branch; ask the user before publishing (module branch and main).
