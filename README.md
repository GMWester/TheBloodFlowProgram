# BloodGraphics

Vector images for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

**Status: preview (0.9).** This version turns pictures, screenshots and camera photos into
vector shapes and opens and saves BloodGraphics documents (.bgsi). The full editor — drawing
tools, layers, real-world units with side rulers, perspective/straight/curved/formula rulers,
symmetry axes with joints, convergence points and splits, skeletons and shape keys — arrives
in 1.0.

## Picture to vector converter
- **Linked pixels** (default): every pixel becomes a point at the centre of where it was, with
  its colour, and pixels of exactly the same colour that touch (also diagonally) are linked.
  Each pixel's area is reshaped around its links, so diagonal steps become straight slanted
  edges, and same-coloured pixels merge into shapes.
- **Exact squares**: one square per pixel, merged into shapes per colour.
- **Colours**: exact, or reduced to 256 / 64 / 16 / 8 / 4 (good for photos).
- **Smooth**: relaxes the edges between colours without opening gaps.
- **Merge specks**: areas smaller than 4–32 pixels take their neighbours' colour (cleaner photos,
  smaller files).
- **Pixel size**: how many vector pixels each picture pixel becomes.

### Identical to the original
With exact colours nothing is lost: every pixel's centre lies inside a shape of exactly its
colour, and the converter checks every pixel before it shows the result. At **1:1** (one
picture pixel per screen pixel: the 1:1 button, the 1 key or a double-click) BloodGraphics
draws converted pictures pixel for pixel identical to the original; at other zooms they are
smooth vectors. PNG pictures are read byte for byte (no colour management), so the colours are
exactly those stored in the file. Export SVG with **Sharp edges** to get the exact pixels at
100% in other programs too.

## Screenshots
**Screenshot** captures the whole screen (with an optional 3, 5 or 10 second delay to switch
windows first) and converts it with exact colours: the .bgsi is identical to the screen, pixel
for pixel, at 1:1. Screens showing photos with millions of colours work too (a full-HD screen
converts in a few seconds). Not available on iPhone and iPad, where apps cannot capture the
screen.

## Camera
**Camera** takes photos straight into vector shapes: choose the camera (front/back on phones),
the size, a timer and a look — Exact (every pixel; identical at 1:1, large files), Detailed
(256 colours), Balanced (64), Poster (16) or Ink (8). **Vector look** previews the result live.

## .bgsi files
A .bgsi file is a normal PNG picture (its preview, with a film-strip frame and the BloodFlow
star, so file managers show thumbnails) with the whole document stored inside: layers,
shapes, styles, guides, rulers, symmetry axes, skeletons and shape keys. Converted pictures are
stored as one compact *mosaic* of coloured shapes. The data is packed compactly (coordinates on
the finest grid they need, delta-coded, LZMA or deflate) and every file records its format
version, so newer BloodGraphics versions keep opening older files (format 2 adds mosaics;
documents without them still open in 0.9.0).

Licensed under the GNU GPL v2.0 (see `LICENSE`). Developer notes are in the Module catalog of
`AI_GUIDE.md` on the `main` branch.
