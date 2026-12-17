// Repairing pictures (js/repair-pictures.js): each test damages a good picture the way files get
// damaged and checks that strict decoders (the system's ffmpeg, and Pillow where ffmpeg is
// lenient) read the repaired one without a complaint, with the same pixels where they survived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load, make, save, tmp, playErrors, pixels, concat, bytesOf, setU32, u32, ascii } from './harness.mjs';

load('lib/fflate.js', 'lib/bfdoc.js', 'js/repair-pictures.js');
const { RepairPictures } = globalThis;

/** Pillow as a strict reader: '' when it decodes the whole picture, else its complaint. */
function pillow(bytes, ext) {
  const f = save(bytes, ext);
  const r = spawnSync('python3', ['-c', `import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1])\nim.load()\nn=getattr(im,'n_frames',1)\nfor i in range(n):\n  im.seek(i); im.load()\nprint(im.size[0], im.size[1], n)`, f], { encoding: 'utf8' });
  return r.status === 0 ? '' : (r.stderr.trim().split('\n').pop() || 'failed');
}
function pillowSize(bytes, ext) { const f = save(bytes, ext); return spawnSync('python3', ['-c', 'import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]); print(im.size[0], im.size[1], getattr(im,"n_frames",1))', f], { encoding: 'utf8' }).stdout.trim().split(' ').map(Number); }
/** A picture written by Pillow (restart markers, progressive). */
function pillowMake(ext, saveArgs) {
  const f = tmp(ext);
  const r = spawnSync('python3', ['-c', `import sys\nfrom PIL import Image, ImageDraw\nim=Image.new('RGB',(640,480))\nd=ImageDraw.Draw(im)\nfor i in range(0,640,8):\n  d.rectangle([i,0,i+7,479],fill=((i*3)%256,(i*7)%256,(255-i)%256))\nfor j in range(0,480,24):\n  d.line([0,j,639,479-j],fill=(255,255,255),width=3)\nim.save(sys.argv[1], ${saveArgs})`, f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return new Uint8Array(readFileSync(f));
}
function repair(bytes, name) { return RepairPictures.repair(bytes, { name }); }
function ok(r) { assert.equal(r.status, 'repaired', JSON.stringify({ status: r.status, error: r.error, fixed: r.fixed })); return r; }
/** Same pixels in the first `rows` rows (RGBA, width w). */
function sameRows(a, b, w, rows) { return Buffer.compare(Buffer.from(a.subarray(0, w * 4 * rows)), Buffer.from(b.subarray(0, w * 4 * rows))) === 0; }

const SRC = ['-f', 'lavfi', '-i', 'testsrc2=size=640x480', '-frames:v', '1'];
const jpeg = make('jpg', [...SRC, '-q:v', '3']);
const png = make('png', SRC);
const gifAnim = make('gif', ['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=1']);
const bmp = make('bmp', [...SRC, '-pix_fmt', 'bgr24']);
const webp = make('webp', [...SRC, '-c:v', 'libwebp', '-lossless', '1']);

// ---------------------------------------------------------------- JPEG
test('a cut-off JPEG keeps its whole rows of blocks, exactly', () => {
  const cut = jpeg.slice(0, Math.floor(jpeg.length * 0.6));
  assert.notEqual(playErrors(cut, 'jpg'), '');
  const r = ok(repair(cut, 'photo.jpg'));
  assert.equal(playErrors(r.bytes, 'jpg'), '');
  const [w, h] = pillowSize(r.bytes, 'jpg');
  assert.equal(w, 640);
  assert.ok(h % 16 === 0 && h >= 160 && h < 480, 'height ' + h);
  assert.ok(sameRows(pixels(r.bytes, 'jpg').data, pixels(jpeg, 'jpg').data, 640, h - 16), 'the rows that survived are untouched');
  assert.ok(r.lost.length);
});

test('a cut-off JPEG with restart markers', () => {
  const rst = pillowMake('jpg', 'quality=85, restart_marker_rows=1');
  const cut = rst.slice(0, Math.floor(rst.length * 0.55));
  assert.notEqual(pillow(cut, 'jpg'), '');
  const r = ok(repair(cut, 'photo.jpg'));
  assert.equal(pillow(r.bytes, 'jpg'), '');
  assert.equal(playErrors(r.bytes, 'jpg'), '');
  const [, h] = pillowSize(r.bytes, 'jpg');
  assert.ok(sameRows(pixels(r.bytes, 'jpg').data, pixels(rst, 'jpg').data, 640, h - 16));
});

test('a cut-off progressive JPEG is whole again, a little less sharp', () => {
  const prog = pillowMake('jpg', 'quality=85, progressive=True');
  const cut = prog.slice(0, Math.floor(prog.length * 0.7));
  assert.notEqual(playErrors(cut, 'jpg'), '');
  const r = ok(repair(cut, 'photo.jpg'));
  assert.equal(pillow(r.bytes, 'jpg'), '');
  assert.equal(playErrors(r.bytes, 'jpg'), '');
  assert.deepEqual(pillowSize(r.bytes, 'jpg').slice(0, 2), [640, 480]);
});

test('a JPEG without Huffman tables (a frame from a camera video) gets the standard ones', () => {
  const std = make('jpg', [...SRC, '-q:v', '3', '-huffman', 'default']);
  let at = 2;
  while (!(std[at] === 0xff && std[at + 1] === 0xc4)) at += 2 + ((std[at + 2] << 8) | std[at + 3]);
  const len = 2 + ((std[at + 2] << 8) | std[at + 3]);
  const noDht = concat(std.subarray(0, at), std.subarray(at + len));
  // libjpeg-turbo (Pillow, Chromium) and FFmpeg quietly use the standard tables; others refuse
  const hasDht = (x) => { for (let i = 0; i + 1 < x.length; i++) if (x[i] === 0xff && x[i + 1] === 0xc4) return true; return false; };
  assert.equal(hasDht(noDht), false);
  const r = ok(repair(noDht, 'frame.jpg'));
  assert.ok(hasDht(r.bytes));
  assert.equal(pillow(r.bytes, 'jpg'), '');
  assert.ok(sameRows(pixels(r.bytes, 'jpg').data, pixels(std, 'jpg').data, 640, 480));
});

test('junk before a JPEG', () => {
  const b = concat(bytesOf('HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\n\r\n'), jpeg);
  assert.notEqual(pillow(b, 'jpg'), '');
  const r = ok(repair(b, 'photo.jpg'));
  assert.deepEqual(r.bytes, jpeg);
});

test('an information block (APP1) with a wrong length', () => {
  const app1 = concat(new Uint8Array([0xff, 0xe1, 0x7f, 0xff]), bytesOf('Exif\0\0'), new Uint8Array(20));
  const b = concat(jpeg.subarray(0, 2), app1, jpeg.subarray(2));
  assert.notEqual(pillow(b, 'jpg'), '');
  const r = ok(repair(b, 'photo.jpg'));
  assert.equal(pillow(r.bytes, 'jpg'), '');
  assert.ok(sameRows(pixels(r.bytes, 'jpg').data, pixels(jpeg, 'jpg').data, 640, 480));
});

test('a good JPEG needs nothing', () => {
  assert.equal(repair(jpeg, 'photo.jpg').status, 'fine');
});

// ---------------------------------------------------------------- PNG
function chunks(b) { const out = []; let p = 8; while (p + 12 <= b.length) { const len = u32(b, p); out.push({ type: ascii(b, p + 4, 4), at: p, len }); p += 12 + len; } return out; }

test('wrong checksums in a PNG', () => {
  const b = new Uint8Array(png), idat = chunks(b).find((c) => c.type === 'IDAT');
  b[idat.at + 8 + idat.len] ^= 0x55; // the checksum, not the data: libpng refuses it, Pillow and FFmpeg do not look
  const r = ok(repair(b, 'pic.png'));
  assert.equal(pillow(r.bytes, 'png'), '');
  assert.deepEqual(r.bytes, png);
});

test('a cut-off PNG keeps its whole rows, exactly', () => {
  const cut = png.slice(0, Math.floor(png.length * 0.6));
  assert.notEqual(playErrors(cut, 'png'), '');
  const r = ok(repair(cut, 'pic.png'));
  assert.equal(pillow(r.bytes, 'png'), '');
  assert.equal(playErrors(r.bytes, 'png'), '');
  const [w, h] = pillowSize(r.bytes, 'png');
  assert.equal(w, 640);
  assert.ok(h > 100 && h < 480, 'height ' + h);
  assert.ok(sameRows(pixels(r.bytes, 'png').data, pixels(png, 'png').data, 640, h));
});

test('a PNG without its end, and junk between its parts', () => {
  const ch = chunks(png), iend = ch.find((c) => c.type === 'IEND'), idat = ch.find((c) => c.type === 'IDAT');
  const b = concat(png.subarray(0, idat.at), bytesOf('garbage!garbage!'), png.subarray(idat.at, iend.at));
  assert.notEqual(pillow(b, 'png'), '');
  const r = ok(repair(b, 'pic.png'));
  assert.equal(pillow(r.bytes, 'png'), '');
  assert.ok(sameRows(pixels(r.bytes, 'png').data, pixels(png, 'png').data, 640, 480));
});

test('a file that BloodFlow 1.2.1 on Android saved as a list of numbers', () => {
  const listed = bytesOf('[' + Array.from(png).join(',') + ']');
  const r = ok(repair(listed, 'pic.png'));
  assert.deepEqual(r.bytes, png);
});

test('a good PNG needs nothing', () => {
  assert.equal(repair(png, 'pic.png').status, 'fine');
});

// ---------------------------------------------------------------- GIF, BMP, WebP
test('a cut-off animated GIF keeps its whole frames', () => {
  const frames = pillowSize(gifAnim, 'gif')[2];
  const cut = gifAnim.slice(0, Math.floor(gifAnim.length * 0.6));
  assert.notEqual(playErrors(cut, 'gif'), '');
  const r = ok(repair(cut, 'anim.gif'));
  assert.equal(playErrors(r.bytes, 'gif'), '');
  assert.equal(pillow(r.bytes, 'gif'), '');
  const n = pillowSize(r.bytes, 'gif')[2];
  assert.ok(n >= 1 && n < frames, n + ' of ' + frames + ' frames');
  assert.equal(r.bytes[r.bytes.length - 1], 0x3b, 'ends with the GIF trailer');
});

test('a GIF without its trailer', () => {
  const r = ok(repair(gifAnim.slice(0, -1), 'anim.gif'));
  assert.deepEqual(r.bytes, gifAnim);
});

test('a BMP whose header gives wrong sizes', () => {
  const b = new Uint8Array(bmp);
  setU32le(b, 2, 12345);
  setU32le(b, 34, 99);
  const r = ok(repair(b, 'pic.bmp'));
  assert.equal(pillow(r.bytes, 'bmp'), '');
  assert.ok(sameRows(pixels(r.bytes, 'bmp').data, pixels(bmp, 'bmp').data, 640, 480));
});

test('a cut-off BMP keeps the rows that are there', () => {
  const cut = bmp.slice(0, Math.floor(bmp.length * 0.5));
  assert.notEqual(pillow(cut, 'bmp'), '');
  const r = ok(repair(cut, 'pic.bmp'));
  assert.equal(pillow(r.bytes, 'bmp'), '');
  assert.equal(playErrors(r.bytes, 'bmp'), '');
  const [w, h] = pillowSize(r.bytes, 'bmp');
  assert.equal(w, 640);
  assert.ok(h > 200 && h < 480, 'height ' + h);
  // a BMP is stored bottom row first: what survived is the bottom of the picture
  const all = pixels(bmp, 'bmp').data, got = pixels(r.bytes, 'bmp').data;
  assert.ok(Buffer.compare(Buffer.from(got), Buffer.from(all.subarray((480 - h) * 640 * 4))) === 0);
});

test('a WebP whose container gives the wrong size', () => {
  const b = new Uint8Array(webp);
  setU32le(b, 4, 7);
  assert.notEqual(pillow(b, 'webp'), '');
  const r = ok(repair(b, 'pic.webp'));
  assert.equal(playErrors(r.bytes, 'webp'), '');
  assert.deepEqual(r.bytes, webp);
});

function setU32le(b, o, v) { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
