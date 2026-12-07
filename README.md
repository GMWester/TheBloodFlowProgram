# BloodGraphics

Vector images for [The BloodFlow Program](https://github.com/GMWester/TheBloodFlowProgram).

**Status: preview (0.9).** This version converts pictures into vector shapes and opens and
saves BloodGraphics documents (.bgsi). The full editor — drawing tools, layers, real-world
units with side rulers, perspective/straight/curved/formula rulers, symmetry axes with joints,
convergence points and splits, skeletons and shape keys — arrives in 1.0.

## Picture to vector converter
- **Linked pixels** (default): every pixel becomes a point at the centre of where it was, with
  its colour, and pixels of exactly the same colour that touch (also diagonally) are linked.
  Each pixel's area is reshaped around its links, so diagonal steps become straight slanted
  edges, and same-coloured pixels merge into shapes.
- **Exact squares**: a lossless copy, one square per pixel, merged into shapes per colour.
- **Colours**: exact, or reduced to 256 / 64 / 16 / 8 (good for photos).
- **Smooth**: relaxes the edges between colours without opening gaps.
- **Pixel size**: how many vector pixels each picture pixel becomes.

## .bgsi files
A .bgsi file is a normal PNG picture (its preview, with a film-strip frame and the BloodFlow
star, so file managers show thumbnails) with the whole document stored inside: layers,
shapes, styles, guides, rulers, symmetry axes, skeletons and shape keys. The data is packed
compactly (coordinates on the finest grid they need, delta-coded, LZMA or deflate) and every
file records its format version, so newer BloodGraphics versions keep opening older files.

Licensed under the GNU GPL v2.0 (see `LICENSE`). Developer notes are in the Module catalog of
`AI_GUIDE.md` on the `main` branch.
