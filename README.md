# BloodGraphics

Vector image editor for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram),
on every platform BloodFlow runs on (desktop with mouse and keyboard, phones and tablets with
touch and pens).

## Drawing
- **Tools:** select and transform (move, resize, turn; Alt-drag copies), edit points (corner,
  smooth and symmetric points, add points with a double-click), pen (curves), pencil (freehand
  lines, smoothed), brush (pen pressure makes the line thicker), rectangle (rounded corners),
  ellipse, polygon, star, line, text, colour picker, hand and zoom.
- **Style:** fill (colour, linear or radial gradient), stroke (colour, width, ends, corners,
  dashes), opacity, blend modes, fill rule.
- **Layers:** drawing, rulers, symmetry and skeleton layers, layer groups; show/hide, lock,
  opacity, blend.
- Align, distribute, arrange, group, flip, rotate, duplicate, copy and paste (also SVG from
  other programs), undo and redo.

## Infinite zoom
- **Zoom in as far as you like and draw at every size.** Past about 50 000 % the view enters a
  *zoom frame*: a drawing of its own inside the drawing, 4096 times smaller, which holds what you draw
  at that zoom; frames hold frames, without end (the zoom shows as, say, 4.3×10¹³ %). Every
  level keeps small numbers, so nothing gets blurry or shaky however deep you go.
- What lies around is drawn exactly (edges stay sharp and in place two levels out; further out
  you see the colour you are inside of), and what you drew deeper in shows as you zoom out.
- **Width on the screen** (in the tool bar and Style): a line or brush width means screen pixels
  at the zoom you draw at, so lines keep their look while you zoom, and become as fine as you
  zoom in: a 3 px line drawn three levels in is about 10⁻¹¹ px wide on the page.
- The layers panel says how deep you are and has **Back to the page**; **Fit the page** does
  the same. **Infinite zoom** in the menu turns it off (zooming then stops at 100 000 %).
- Export **PNG of what you see** saves the view at any depth; the other exports give the page.
- Rulers, symmetry and bones belong to the page and are not used inside zoom frames.

## Units and rulers
- Pages in pixels, millimetres, centimetres, metres, inches, feet, yards, points or picas, with
  paper presets (A3–A5, Letter, Legal ...). Pictures that store their resolution come in at their
  real size.
- **Side rulers** in the page's units with numbers and marks every distance you choose; drag
  from them to place guides. Optional grid. Every unit is exact at every zoom (96 px per inch,
  25.4 mm per inch); the position under the pointer is shown as precisely as the zoom allows.
  Zoom 100% (1:1) shows one picture pixel per screen pixel.
- **Drawing rulers** your strokes follow (hold Alt to draw freely):
  - *Horizon / perspective* with 1, 2 or 3 vanishing points you place yourself. Lines from the
    pointer to every vanishing point are always shown (the toolbar button hides them).
  - *Straight* rulers at any angle.
  - *Curved* rulers that bend by an angle, evenly or faster toward one end, both ends or the
    middle.
  - *Ellipse* rulers.
  - *Formula* rulers, like the graphing calculator: `y = sin(x)`, `x = y^2`, `r = 2cos(3θ)`,
    `(3cos(t), 2sin(2t))`.

## Symmetry
Symmetry axes live in their own layers; a drawing layer that uses an axis shows everything
drawn on it mirrored, live:
- **Mirror** across a line, and **radial** symmetry (n copies, optionally mirrored: a
  kaleidoscope).
- **Bending axes** made of joints and bones: the mirror follows the bend.
  - **Convergence points** on either side with lines to chosen joints: what lies between two
    lines on one side is mirrored between the matching lines on the other side, for symmetry
    seen in perspective.
  - **Splits**: the axis branches at a joint (legs, arms, petals); what you draw along one
    branch appears along the others. Several splits are possible.
- "Make the mirrored shapes real" turns the live images into shapes; exports include them.

## Skeletons and shape keys
- Bones in skeleton layers; shapes follow one bone or bend with the skeleton (every point
  follows its two nearest bones). Pose by turning bones.
- **Shape keys** like Blender: a changed version of shapes (a smile, a blink) blended in with a
  slider. BloodMedia uses them for animations and VTuber expressions.

## Pictures, screenshots and the camera
- **Smooth pictures** (choose *Smooth* when converting, in the camera's Look, or for a
  screenshot): the picture becomes triangles whose corners sit on the pixel centres and carry
  their colours, which blend inside each triangle. At 1:1 it looks like the picture (*Exact*
  detail: identical, pixel for pixel); zoomed in there are only smooth colour changes and
  slanted edges, never a pixel square. Where two pixel-sized triangles make a square, its
  diagonal joins the two corners of closer colour, so thin slanted lines stay joined. Even
  areas become big triangles; less detail (*Very fine*, *Fine*, *Medium*, *Light*) merges more of
  them for smaller files (a 3.4 MP photo: 4.2 MB exact, 1.7 MB fine at 45 dB, 0.9 MB medium).
  PDF exports keep them as triangles with blended corners (smooth in PDF viewers too); SVG
  exports carry them as a picture.
- **Flat colour shapes** (PNG, JPEG, BMP, GIF, WebP, and with BloodFlow's help HEIC, JPEG XR,
  camera RAW): every pixel becomes a point at the centre of where it was, and pixels of
  exactly the same colour that touch are linked. With exact colours nothing is lost: at 1:1
  (one picture pixel per screen pixel) the drawing is identical to the original, pixel for pixel,
  and the converter checks every pixel. Fewer colours, smoothing and speck merging make cleaner,
  smaller drawings of photos.
- **Big pictures** (millions of shapes) stay smooth to view and edit: they are drawn from their
  own pixels when zoomed out or at 1:1, and as vector tiles when zoomed in (made between frames,
  sharpest-in-the-middle first; the pixels, enlarged, show until a tile is ready). Editing other
  shapes does not make them again.
- **Screenshot**: the whole screen as vector shapes (flat or smooth), identical to the screen at
  1:1.
- **Camera**: photos straight into vector shapes (smooth or flat), with a live preview of flat
  looks.
- **Screen recording** saves a video of the screen.

## Files
- **.bgsi** (BloodGraphics Scalable Image): a PNG preview (film-strip frame and BloodFlow star,
  so file managers show thumbnails) with the whole document inside: layers, shapes, styles,
  guides, rulers, symmetry axes, skeletons and shape keys. Converted pictures are stored as one
  compact mosaic: shapes in reading order, colours as delta-coded channel planes, and every
  one-pixel square (most of a photo) as just its corner, which makes photos about a third
  smaller than before (format version 3; older files open as they are and are saved the new way).
  Smooth pictures (format version 4) store which triangles are split, one bit each, and the
  colour of each new corner as its difference from the middle of the side it splits.
  Zoom frames (format version 5) are stored as documents inside the document, each with its
  place in the one around it.
  Packed tightly (coordinates on the finest grid they need, delta-coded, LZMA or deflate), and
  every file records its format version, so newer versions keep opening older files.
- Files are opened and saved in a background worker, so even very large converted pictures
  never stop the editor from answering.
- Export **SVG** (optionally with sharp edges, which show converted pictures exactly at 100% in
  other programs), **PDF** (vector), **PNG** (converted pictures come out identical at scale 1),
  **JPEG** and **WebP**.
- **Phones:** drawings are saved as `name.bgsi.png` (setting), because file managers and
  galleries on phones only show pictures of files ending in .png. BloodFlow still knows them as
  drawings. Files that BloodFlow 1.2.1 damaged on Android (saved as a list of numbers) are
  repaired when opened.
- Work is saved automatically in the background and offered back after a crash.

Licensed under the GNU GPL v2.0 (see `LICENSE`). Third-party code and its notices are listed in
`THIRD_PARTY.md`. Developer notes are in the Module catalog of `AI_GUIDE.md` on the `main`
branch.
