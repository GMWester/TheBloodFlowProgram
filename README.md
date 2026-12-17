# BloodMedia

A BloodFlow module for video editing, animation, VTubing and recording.

## Edit: videos and animations
- **Media**: import videos, sound, pictures, BloodGraphics drawings (`.bgsi`, smooth pictures and zoom frames too), 2D and 3D models
  (`.bgmm`, glTF/GLB, VRM, OBJ, STL, PLY, FBX, Collada, 3DS, 3MF, USDZ, Blender `.blend` …), or
  record them (see Record). On computers the files stay where they are and are found again when
  the project opens (BloodFlow 1.2.1+); on phones they are copied into BloodMedia.
- **Timeline**: video and sound tracks; drag clips from the media list, move them (also to
  another track), trim their ends, split at the playhead (S), copy and paste, delete, snap to
  clip edges and the playhead, hide/mute/lock tracks, zoom (Ctrl + scroll). Film-strip pictures
  and waveforms on the clips.
- **Clips**: position, size, turn and opacity (drag in the preview, scroll to resize), fit,
  fades, speed, volume, titles (font, size, weight, colour, box, shadow) and colour clips.
- **Animation**: every number with a ◆ can be keyframed (smooth, even, speeding up, slowing
  down or jumping between keyframes): position, size, turn, opacity, volume, the shape keys and
  bones of BloodGraphics drawings, the shape keys, animation and camera of 3D models.
- **Export** MP4 (H.264 and AAC) or WebM (VP9 or VP8 with Opus) at the project size or smaller,
  frame by frame with the sound mixed exactly, using the device's own encoders (WebCodecs; where
  they are missing, the video is recorded while it plays). Save a single frame as a picture.
- **Projects** (`.bmproj`): a PNG preview with the project inside; "Save with its media files"
  packs everything into one file for another device. Unsaved work is offered back after a crash.
  On phones projects and models are saved as `name.bmproj.png` / `name.bgmm.png` (setting), so
  file managers and galleries show their picture. Files that BloodFlow 1.2.1 damaged on Android
  are repaired when opened.

## Stage: VTubing
- Your model full size on a green, blue, coloured, transparent or picture background, moved
  live by your face (camera), a face in a video, your voice, the mouse, breathing and blinking.
- **Triggers** on keys or buttons switch expressions on and off, hold them, or play expression
  clips.
- **Record** the stage (with your voice) into the project, or capture it with streaming
  software (the panel button hides everything but the model).

## Model: make and rig VTuber models
- **From a BloodGraphics drawing**: its shape keys and bones move it.
- **From a 3D file** (Blender `.blend`, glTF, VRM, FBX, OBJ …): VRM expressions and humanoid
  bones, any shape keys, and the head, neck, body and eyes.
- **Connections**: "Connect automatically" links the usual face inputs (blink, mouth, smile,
  eyebrows, head turn/nod/tilt, voice, eyes) to what the model has, by their names (ARKit and
  VRM names included). Change any connection: which input moves what, the ranges, smoothing.
- **Triggers**, **expression clips** (recorded from your face or the test sliders), **idle**
  breathing and blinking, camera framing (drag the model to turn the view).
- Save the model as `.bgmm` (BloodGraphics Movable Model: the drawing or 3D model with its rig),
  or save the 3D model as glTF, GLB, OBJ, STL, PLY or USDZ.

## Face tracking
Face tracking uses Google MediaPipe Face Landmarker (Apache-2.0). It is not part of BloodMedia:
the first time you use it, BloodMedia downloads it (about 13 MB, from npm and Google's model
storage) into its own files, and it runs on your device; the camera picture never leaves it.
"Remove face tracking" in the Model tab deletes it again. 52 face expressions, head turn/nod/tilt and
the face position are followed.

## Record
Screenshots and screen recordings (made by BloodFlow), camera videos with sound, voice
recordings and stage recordings are added to the project's media.

Recordings are **Blood Media Multi Files (.bmmf)**, BloodFlow's own format: voices are packed
as lossless FLAC (24-bit, by BloodMedia's own encoder, about a quarter of their uncompressed size),
camera videos keep the pictures and sound exactly as the device's encoder made them, and screen
recordings keep every coded picture and sound packet of the file BloodFlow made (MP4, MOV or
WebM; nothing is decoded or encoded again). To edit them, BloodMedia plays a copy with the same coded
data in MP4, WebM or FLAC. **Settings › Recordings** switches back to MP4/WebM videos and
M4A/WebM sound. The save button of a file in the media list saves a copy of it (a recording's
.bmmf); .bmmf files (from BloodExtractor or BloodMedia) can be imported like any video or sound.
Camera videos record sound with the best encoder the device has (AAC, else Opus).

## Keys (Edit)
Space play/pause, ← → one frame (Shift: one second), Home/End, S split, Delete, Ctrl+Z / Ctrl+Shift+Z
undo/redo, Ctrl+C / Ctrl+V, Ctrl+A, Ctrl+S save, Ctrl+E export, Ctrl+I import, L repeat, + and - zoom.

## Settings
Size and frames per second of new projects; the format of recordings (.bmmf, or MP4/WebM and
M4A/WebM); on phones, file names ending in .png.

## Permissions
`files`, `media` (standard folders), `screen` (screenshots and screen recording), `camera` and
`microphone` (recording and face tracking), `network` (downloading face tracking once).

Tests: `node --test 'tests/*.test.mjs'` (Node 20+ with `ffmpeg`: the FLAC encoder is checked
sample for sample, recordings turned into .bmmf and their copies for playing packet for packet).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main` branch.
