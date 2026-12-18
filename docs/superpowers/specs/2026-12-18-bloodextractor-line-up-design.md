# BloodExtractor: line up sound and subtitles (design)

Approved 2026-12-18 ("Build with speed"). Module: BloodExtractor (`bloodextractor` branch), Put together.

## Intent

When parts of different files are put together, a sound or subtitle track from another file often
does not fit the video: it starts early or late, is longer than the video, or slowly drifts because
it runs at another speed (sound from a European DVD runs about 4 % fast). Today Put together has a
**Delay (s)** box per track that is typed blind, and the new file always runs as long as its longest
part: sound past the video plays over a frozen last frame. The user wants to move the sound and
change its timing while watching and listening until it lines up, and then choose whether what
sticks out past the video is cut or kept.

## Goals

- A **Line up** button on every sound and subtitle track in Put together, opening a panel with:
  - a preview of the video with this track, playable at any spot the user picks (start, middle, end);
  - **Start**: a number in seconds with nudges −1 s, −0.1, −0.01, +0.01, +0.1, +1 s; every change is
    heard at once;
  - **Speed**: 100 %, 25 → 23.976 fps, 23.976 → 25, 24 → 23.976, 23.976 → 24, 25 → 24, 24 → 25, or
    the user's own percentage;
  - a bar showing the video's span and the track's span, with what sticks out at either end and how
    long it is.
- Under the list, one choice for the whole file: **Parts past the video: Cut / Keep**.
  - Cut: sound and subtitles are trimmed to the video's first and last frame.
  - Keep: nothing is cut; the file starts before the picture or runs on after it.
- The reference is the first video track in the list. With no video track, the choice is hidden.
- Moving and cutting copy the sound untouched. Only a speed change re-encodes it: losslessly as FLAC
  in .bmmf and MKV, otherwise in the best the file type holds (AAC in MP4, ALAC in MOV, Opus in WebM).

## Non-goals

- Finding the start position automatically by matching two sounds (offered, not wanted now).
- Moving or stretching the video itself; cutting pieces out of the middle of a track.

## Anti-goals

- Re-encoding anything when only the position changes.
- A preview that is out of step with the result: the preview and the new file use the same timing
  maths and the same speed change.

## Constraints

- FFmpeg 5.1 without threads (WebAssembly, in a worker) does all media work; big files are read in
  pieces and never held whole.
- BloodFlow runs in every platform's web view (Android, WebKitGTK, WebView2, WKWebView); not every web
  view plays every video.

## Approaches

1. **Start only**: fixes sound that is early, late, or has extra at either end; the sound is copied
   untouched. Cannot fix drift.
2. **Start and speed** (picked by the user): also fixes drift. A speed change re-encodes the track.

For the preview: rendering a new clip with FFmpeg after every change was considered and dropped (a
wait after each nudge). Instead the video plays once and the track is decoded once around the spot,
then played in step by the page, so moving it is instant.

## The builder's calls (not discussed with the user)

- **Pitch**: a speed change resamples the sound, so its pitch moves with the speed (this undoes a PAL
  speed-up exactly). A **Keep the pitch** box time-stretches instead.
- **Preview video**: the original file when the web view plays it; otherwise a short clip FFmpeg makes
  (H.264, small) of the stretch around the chosen spot.
- **Subtitles**: the same Start and Speed. Text subtitles are re-timed exactly (start and end of every
  line); picture subtitles by their timestamps.
- The existing **Delay (s)** box becomes Line up's Start for sound and subtitles; other video tracks
  keep a plain delay box. The reference video has none.
- Timing details (how trimming, keeping and the speed change map onto FFmpeg, how the video's own
  length is found) are settled in the plan, with tests on the module's FFmpeg.
