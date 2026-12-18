// js/repair-kinds.js: what a file is, from its first bytes, for every file that is not a video,
// sound or picture the media repair knows; wrong names; programs; and the cheap checks that tell
// a cut-off file from a whole one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, bytesOf, concat, make } from './harness.mjs';

load('lib/fflate.js', 'js/flate.js', 'js/repair-pictures.js', 'js/repair-kinds.js');
const { RepairKinds: K, fflate, Flate } = globalThis;

const DIR = mkdtempSync(join(tmpdir(), 'bre-kinds-'));
function fileOf(bytes, name = 'x') {
  return { name, size: bytes.length, read: (a, b) => Promise.resolve(bytes.slice(a, Math.min(b, bytes.length))) };
}
function u8(...parts) {
  return concat(...parts.map((p) => typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Array.isArray(p) ? Uint8Array.from(p) : p));
}
function pad(b, n) { return concat(b, new Uint8Array(Math.max(0, n - b.length))); }
function le32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
function be32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
function le16(v) { return [v & 255, (v >>> 8) & 255]; }
function be16(v) { return [(v >>> 8) & 255, v & 255]; }
function utf16(s) { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { o[2 * i] = s.charCodeAt(i) & 255; o[2 * i + 1] = s.charCodeAt(i) >> 8; } return o; }
const zip = (entries) => fflate.zipSync(entries);
const odf = (mime, more = {}) => zip({ mimetype: [bytesOf(mime), { level: 0 }], 'content.xml': bytesOf('<x/>'), ...more });
function sh(cmd, args, opts) { return execFileSync(cmd, args, { cwd: DIR, maxBuffer: 1 << 28, ...opts }); }
const DATA = new Uint8Array(200000).map((_, i) => (i * 31 + (i >> 7)) & 255);

// ---------------------------------------------------------------- fixtures made by real programs
writeFileSync(join(DIR, 'data.bin'), DATA);
sh('tar', ['-cf', 'a.tar', 'data.bin']);
sh('sh', ['-c', 'bzip2 -k -c data.bin > a.bz2 && xz -k -c data.bin > a.xz']);
sh('python3', ['-I', '-c', `import sqlite3; c=sqlite3.connect('a.sqlite'); c.execute('create table t(a,b)'); c.executemany('insert into t values(?,?)', [(i, 'row %d ' % i * 5) for i in range(2000)]); c.commit(); c.close()`]);
const TAR = new Uint8Array(readFileSync(join(DIR, 'a.tar')));
const BZ2 = new Uint8Array(readFileSync(join(DIR, 'a.bz2')));
const XZ = new Uint8Array(readFileSync(join(DIR, 'a.xz')));
const SQLITE = new Uint8Array(readFileSync(join(DIR, 'a.sqlite')));
const ELF = new Uint8Array(readFileSync('/bin/true'));
const TIFF = make('tif', ['-f', 'lavfi', '-i', 'testsrc=size=64x64', '-frames:v', '1', '-compression_algo', 'raw']);
const PNG = make('png', ['-f', 'lavfi', '-i', 'testsrc=size=32x32', '-frames:v', '1']);
const JPEG = make('jpg', ['-f', 'lavfi', '-i', 'testsrc=size=32x32', '-frames:v', '1']);

// ---------------------------------------------------------------- fixtures built by hand
/** A Windows program: DOS header, PE header, one section of 4 KB at 0x400. */
function pe(dll) {
  const b = new Uint8Array(0x400 + 4096);
  b.set(u8('MZ'), 0); b.set(le32(0x80), 60);
  b.set(u8('PE\0\0'), 0x80); b.set(le16(0x14c), 0x84); b.set(le16(1), 0x86); b.set(le16(224), 0x94); b.set(le16(dll ? 0x2102 : 0x102), 0x96);
  const opt = 0x98; b.set(le16(0x10b), opt); b.set(le32(16), opt + 92);
  const sec = opt + 224; b.set(u8('.text\0\0\0'), sec); b.set(le32(4096), sec + 16); b.set(le32(0x400), sec + 20);
  return b;
}
/** A 7-Zip archive's start header pointing to a next header of 40 bytes after 1,000 packed bytes. */
function sevenZip() {
  const b = new Uint8Array(32 + 1000 + 40);
  b.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4], 0);
  b.set(le32(1000), 12); b.set(le32(40), 20);
  b.set(le32(Flate.crc32(b.subarray(12, 32))), 8);
  return b;
}
function lengthAt(sig, at, total, le = true) { const b = new Uint8Array(total); b.set(u8(sig), 0); b.set(le ? le32(total) : be32(total), at); return b; }
const WOFF = lengthAt('wOFF', 8, 3000, false);
/** A Type 1 font (.pfb): segments of text and binary, each with its length, then the end segment. */
const PFB = (() => {
  const seg = (type, data) => u8([0x80, type], le32(data.length), data);
  return u8(seg(1, bytesOf('%!PS-AdobeFont-1.0: Test 001.000\n' + '% text part\n'.repeat(80))), seg(2, new Uint8Array(3000).fill(0x5a)), seg(1, bytesOf('0'.repeat(512) + '\ncleartomark\n')), [0x80, 3]);
})();
const GLB = (() => { const b = lengthAt('glTF', 8, 2000); b.set(le32(2), 4); return b; })();
const CAB = (() => { const b = lengthAt('MSCF\0\0\0\0', 8, 5000); return b; })();
const DEX = (() => { const b = new Uint8Array(4000); b.set(u8('dex\n035\0'), 0); b.set(le32(4000), 32); return b; })();
const ZIM = (() => { const b = new Uint8Array(3000); b.set([0x5a, 0x49, 0x4d, 0x04], 0); b.set(le32(3000 - 16), 72); return b; })();
const ISO = (() => { const b = new Uint8Array(40 * 2048); b.set(u8([1], 'CD001'), 32768); b.set(le32(40), 32848); b.set(le16(2048), 32896); return b; })();
const PSD = (() => {
  // 3 channels of 100 × 10 pixels, 8 bits, not packed: 3,000 bytes of picture after the header
  const b = new Uint8Array(26 + 4 + 4 + 4 + 2 + 3000); b.set(u8('8BPS'), 0); b.set(be16(1), 4); b.set(be16(3), 12); b.set(be32(10), 14); b.set(be32(100), 18); b.set(be16(8), 22);
  return b;
})();
const PSD_RLE = (() => {
  // packed per row: a table of 3 × 10 row lengths (2 bytes each), then rows of 40 bytes
  const head = u8('8BPS', be16(1), new Uint8Array(6), be16(3), be32(10), be32(100), be16(8), be16(3), be32(0), be32(0), be32(0), be16(1));
  const table = new Uint8Array(60); for (let i = 0; i < 30; i++) table.set(be16(40), 2 * i);
  return concat(head, table, new Uint8Array(30 * 40).fill(0x81));
})();
const MIDI = (() => {
  const trk = (n) => u8('MTrk', be32(n), new Uint8Array(n));
  return u8('MThd', be32(6), be16(1), be16(2), be16(96), trk(400), trk(400));
})();
const WASM = u8([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0], [1, 4, 1, 0x60, 0, 0], [10, 0x83, 0x01], new Uint8Array(131));
const OLE = (names) => { const b = new Uint8Array(512 * 8); b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0); b.set(le16(9), 30); let at = 1024; for (const n of names) { b.set(utf16(n), at); at += 128; } return b; };
/** An old Word file whose table of parts (FAT) is in its last sector, as Office often writes it. */
const OLE_DOC = (() => {
  const b = OLE(['Root Entry', 'WordDocument']);
  b.set(le32(1), 44); b.set(le32(1), 48); b.set(le32(0xfffffffe), 60); b.set(le32(0), 64);
  for (let i = 0; i < 109; i++) b.set(le32(i ? 0xffffffff : 6), 76 + 4 * i);
  return b;
})();
const TTF = (() => {
  const dir = '/usr/share/fonts/truetype';
  try {
    for (const d of readdirSync(dir)) {
      const p = join(dir, d);
      const files = statSync(p).isDirectory() ? readdirSync(p).map((f) => join(p, f)) : [p];
      const f = files.find((x) => /\.ttf$/i.test(x));
      if (f) return new Uint8Array(readFileSync(f));
    }
  } catch (e) { /* no fonts */ }
  return null;
})();

// ---------------------------------------------------------------- identify
const ROWS = [
  // ZIP and everything built on it
  [zip({ '[Content_Types].xml': bytesOf('<Types/>'), 'word/document.xml': bytesOf('<w:document/>') }), 'a.docx', 'docx', 'docx'],
  [zip({ '[Content_Types].xml': bytesOf('<Types/>'), 'xl/workbook.xml': bytesOf('<workbook/>') }), 'a.xlsx', 'xlsx', 'xlsx'],
  [zip({ '[Content_Types].xml': bytesOf('<Types/>'), 'ppt/presentation.xml': bytesOf('<p/>') }), 'a.pptx', 'pptx', 'pptx'],
  [odf('application/vnd.oasis.opendocument.text'), 'a.odt', 'odt', 'odt'],
  [odf('application/vnd.oasis.opendocument.text-template'), 'a.ott', 'odt', 'ott'],
  [odf('application/vnd.oasis.opendocument.spreadsheet'), 'a.ods', 'ods', 'ods'],
  [odf('application/vnd.oasis.opendocument.presentation'), 'a.odp', 'odp', 'odp'],
  [odf('application/vnd.oasis.opendocument.graphics'), 'a.odg', 'odg', 'odg'],
  [odf('application/epub+zip', { 'META-INF/container.xml': bytesOf('<c/>') }), 'a.epub', 'epub', 'epub'],
  [zip({ 'FixedDocSeq.fdseq': bytesOf('<x/>') }), 'a.xps', 'xps', 'xps'],
  [zip({ 'AndroidManifest.xml': bytesOf('x'), 'classes.dex': bytesOf('dex\n035\0') }), 'a.apk', 'apk', 'apk'],
  [zip({ 'META-INF/MANIFEST.MF': bytesOf('Manifest-Version: 1.0'), 'a/B.class': bytesOf('x') }), 'a.jar', 'jar', 'jar'],
  [zip({ 'Payload/X.app/Info.plist': bytesOf('x') }), 'a.ipa', 'ipa', 'ipa'],
  [zip({ 'AppxManifest.xml': bytesOf('x') }), 'a.msix', 'msix', 'msix'],
  [zip({ '3D/3dmodel.model': bytesOf('x') }), 'a.3mf', '3mf', '3mf'],
  [zip({ 'doc.kml': bytesOf('x') }), 'a.kmz', 'kmz', 'kmz'],
  [zip({ 'p1.jpg': JPEG }), 'c.cbz', 'cbz', 'cbz'],
  [zip({ 'notes.txt': bytesOf('hello') }), 'a.zip', 'zip', 'zip'],
  // archives
  [fflate.gzipSync(DATA), 'a.gz', 'gzip', 'gz'],
  [fflate.gzipSync(DATA), 'a.tgz', 'gzip', 'tgz'],
  [TAR, 'a.tar', 'tar', 'tar'],
  [BZ2, 'a.bz2', 'bzip2', 'bz2'],
  [XZ, 'a.xz', 'xz', 'xz'],
  [sevenZip(), 'a.7z', '7z', '7z'],
  [pad(u8('Rar!\x1a\x07\x00'), 64), 'a.rar', 'rar', 'rar'],
  [pad(u8('Rar!\x1a\x07\x01\x00'), 64), 'a.rar', 'rar', 'rar'],
  [pad(u8([0x28, 0xb5, 0x2f, 0xfd]), 64), 'a.zst', 'zstd', 'zst'],
  [pad(u8([0x04, 0x22, 0x4d, 0x18]), 64), 'a.lz4', 'lz4', 'lz4'],
  [CAB, 'a.cab', 'cab', 'cab'],
  [pad(u8([0x1f, 0x9d, 0x90]), 64), 'a.z', 'compress', 'z'],
  [pad(u8('!<arch>\ndebian-binary   '), 128), 'a.deb', 'deb', 'deb'],
  [pad(u8('!<arch>\nfoo.o/          '), 128), 'a.a', 'ar', 'a'],
  [pad(u8([0xed, 0xab, 0xee, 0xdb]), 128), 'a.rpm', 'rpm', 'rpm'],
  [pad(u8('xar!', [0, 28]), 128), 'a.pkg', 'xar', 'pkg'],
  [ZIM, 'a.zim', 'zim', 'zim'],
  [ISO, 'a.iso', 'iso', 'iso'],
  [pad(u8('vhdxfile'), 128), 'a.vhdx', 'vhdx', 'vhdx'],
  [pad(u8('KDMV'), 128), 'a.vmdk', 'vmdk', 'vmdk'],
  [pad(u8('QFI\xfb'), 128), 'a.qcow2', 'qcow2', 'qcow2'],
  // documents
  [bytesOf('%PDF-1.7\n%\xe2\xe3\n1 0 obj\n<<>>\nendobj\n'), 'a.pdf', 'pdf', 'pdf'],
  [OLE(['Root Entry', 'WordDocument', '1Table']), 'a.doc', 'doc', 'doc'],
  [OLE(['Root Entry', 'Workbook']), 'a.xls', 'xls', 'xls'],
  [OLE(['Root Entry', 'PowerPoint Document']), 'a.ppt', 'ppt', 'ppt'],
  [OLE(['Root Entry', '__substg1.0_0037001F']), 'a.msg', 'msg', 'msg'],
  [OLE(['Root Entry']), 'setup.msi', 'msi', 'msi'],
  [OLE(['Root Entry']), 'a.bin', 'ole', 'bin'],
  [bytesOf('{\\rtf1\\ansi Hello}'), 'a.rtf', 'rtf', 'rtf'],
  [bytesOf('%!PS-Adobe-3.0\n%%Pages: 1\n'), 'a.ps', 'ps', 'ps'],
  [pad(u8([0xc5, 0xd0, 0xd3, 0xc6]), 64), 'a.eps', 'ps', 'eps'],
  [pad(u8('AT&TFORM'), 64), 'a.djvu', 'djvu', 'djvu'],
  [pad(u8('ITSF', [3, 0, 0, 0]), 64), 'a.chm', 'chm', 'chm'],
  [pad(u8(new Uint8Array(60), 'BOOKMOBI'), 128), 'a.mobi', 'mobi', 'mobi'],
  [pad(u8('bplist00'), 64), 'a.plist', 'bplist', 'plist'],
  // programs
  [pe(false), 'a.exe', 'exe', 'exe'],
  [pe(true), 'a.dll', 'dll', 'dll'],
  [ELF, 'true', 'elf', ''],
  [pad(u8([0xcf, 0xfa, 0xed, 0xfe]), 64), 'tool', 'macho', ''],
  [pad(u8([0xca, 0xfe, 0xba, 0xbe], be32(2)), 64), 'tool', 'macho', ''],
  [pad(u8([0xca, 0xfe, 0xba, 0xbe], be32(52)), 64), 'A.class', 'class', 'class'],
  [DEX, 'classes.dex', 'dex', 'dex'],
  [WASM, 'a.wasm', 'wasm', 'wasm'],
  [pad(u8([0x4c, 0, 0, 0, 1, 0x14, 2, 0]), 128), 'a.lnk', 'lnk', 'lnk'],
  // fonts
  [pad(u8([0, 1, 0, 0], be16(12)), 256), 'a.ttf', 'ttf', 'ttf'],
  [pad(u8('OTTO', be16(10)), 256), 'a.otf', 'otf', 'otf'],
  [pad(u8('ttcf'), 64), 'a.ttc', 'ttc', 'ttc'],
  [PFB, 'a.pfb', 'type1', 'pfb'],
  [bytesOf('%!PS-AdobeFont-1.0: Courier 001.004\n/FontName /Courier def\n'), 'a.pfa', 'type1', 'pfa'],
  [WOFF, 'a.woff', 'woff', 'woff'],
  [lengthAt('wOF2', 8, 3000, false), 'a.woff2', 'woff2', 'woff2'],
  // databases
  [SQLITE, 'a.sqlite', 'sqlite', 'sqlite'],
  [pad(u8([0, 1, 0, 0], 'Standard Jet DB'), 256), 'a.mdb', 'access', 'mdb'],
  [pad(u8('!BDN'), 256), 'a.pst', 'pst', 'pst'],
  // pictures, 3D models and the rest
  [TIFF, 'a.tif', 'tiff', 'tif'],
  [TIFF, 'photo.nef', 'tiff', 'nef'],
  [PSD, 'a.psd', 'psd', 'psd'],
  [pad(u8('gimp xcf v011\0'), 64), 'a.xcf', 'xcf', 'xcf'],
  [GLB, 'a.glb', 'glb', 'glb'],
  [pad(u8('Kaydara FBX Binary  \0'), 64), 'a.fbx', 'fbx', 'fbx'],
  [pad(u8('BLENDER-v300'), 64), 'a.blend', 'blend', 'blend'],
  [pad(u8('AC1032'), 64), 'a.dwg', 'dwg', 'dwg'],
  [MIDI, 'a.mid', 'midi', 'mid'],
  [pad(u8([0xd4, 0xc3, 0xb2, 0xa1]), 64), 'a.pcap', 'pcap', 'pcap'],
  [pad(u8([0x0a, 0x0d, 0x0d, 0x0a]), 64), 'a.pcapng', 'pcapng', 'pcapng'],
  [bytesOf('d8:announce35:udp://tracker.example:80/announce4:infod4:name1:xee'), 'a.torrent', 'torrent', 'torrent'],
  // text
  [bytesOf('<!DOCTYPE html>\n<html><head><title>x</title></head><body>Hi</body></html>'), 'a.html', 'html', 'html'],
  [bytesOf('<?xml version="1.0"?>\n<root><a/></root>'), 'a.xml', 'xml', 'xml'],
  [bytesOf('{"a": [1, 2, 3]}'), 'a.json', 'json', 'json'],
  [bytesOf('Hello, world.\nSecond line.\n'), 'notes.txt', 'text', 'txt'],
  [bytesOf('Hello, world.\n'), 'README', 'text', 'txt'],
];

/** The bytes of the first row of a kind. */
const byId = (id) => ROWS.find((r) => r[2] === id)[0];

test('identify names every kind from its first bytes', () => {
  for (const [bytes, name, id, ext] of ROWS) {
    const k = K.identify(bytes.subarray(0, 1 << 20), name);
    assert.ok(k, `${name}: nothing found`);
    assert.equal(k.id, id, name);
    assert.equal(k.ext, ext, name);
    assert.equal(k.wrongName, false, `${name} is rightly named`);
    assert.ok(k.label && k.group, name);
  }
  assert.equal(new Set(ROWS.map((r) => r[2])).size >= 75, true, 'about 70 kinds and more');
});

test('which kinds have a repair', () => {
  const rep = (b, n) => K.identify(b, n).repair;
  assert.equal(rep(byId('docx'), 'a.docx'), 'zip');
  assert.equal(rep(fflate.gzipSync(DATA), 'a.gz'), 'gzip');
  assert.equal(rep(TAR, 'a.tar'), 'tar');
  assert.equal(rep(bytesOf('%PDF-1.4\n'), 'a.pdf'), 'pdf');
  assert.equal(rep(bytesOf('plain text\n'), 'a.txt'), 'text');
  assert.equal(rep(bytesOf('{"a":1}'), 'a.json'), 'text');
  assert.equal(rep(SQLITE, 'a.db'), null);
});

test('media and SVG drawings are left to the media repair', () => {
  const mp4 = u8(be32(24), 'ftypisom', be32(512), 'isomiso2mp41', be32(8), 'free');
  for (const [b, n] of [[PNG, 'a.png'], [JPEG, 'a.jpg'], [mp4, 'a.mp4'], [u8([0x1a, 0x45, 0xdf, 0xa3], new Uint8Array(60)), 'a.mkv'],
    [u8('RIFF', le32(100), 'WAVEfmt ', new Uint8Array(80)), 'a.wav'], [pad(u8('OggS\0\x02'), 64), 'a.ogg'], [pad(u8('ID3\x03\0\0'), 64), 'a.mp3'],
    [bytesOf('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), 'a.svg'],
    [bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.svg']]) {
    assert.equal(K.identify(b, n), null, n);
  }
});

test('a DNA text file is text, not a transport stream', () => {
  const dna = bytesOf(Array.from({ length: 4096 }, (_, i) => 'ACGT'[(i * 7 + (i >> 3)) & 3]).join(''));
  assert.equal(K.identify(dna, 'genome.fa').id, 'text');
});

test('text with zeros a crash left is still text; UTF-16 is text', () => {
  const t = concat(bytesOf('line one\nline two\n'.repeat(50)), new Uint8Array(4096));
  assert.equal(K.identify(t, 'log.txt').id, 'text');
  const mid = concat(bytesOf('a log line\n'.repeat(40)), new Uint8Array(512), bytesOf('more lines\n'.repeat(40)));
  assert.equal(K.identify(mid, 'app.log').id, 'text');
  const w = concat(u8([0xff, 0xfe]), utf16('Hello UTF-16 text\r\n'.repeat(20)));
  const k = K.identify(w, 'a.txt');
  assert.equal(k.id, 'text');
  assert.equal(k.encoding, 'utf-16le');
  assert.equal(K.identify(utf16('no byte order mark here\n'.repeat(30)), 'b.txt').encoding, 'utf-16le');
  assert.equal(K.identify(bytesOf('plain'), 'c.txt').encoding, 'utf-8');
});

test('wrong names', () => {
  const pdf = bytesOf('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
  let k = K.identify(pdf, 'report.docx');
  assert.equal(k.wrongName, true); assert.equal(k.ext, 'pdf');
  k = K.identify(byId('docx'), 'a.zip');
  assert.equal(k.id, 'docx'); assert.equal(k.wrongName, false, 'a Word document is a ZIP');
  k = K.identify(byId('docx'), 'a.xlsx');
  assert.equal(k.wrongName, true); assert.equal(k.ext, 'docx');
  assert.equal(K.identify(byId('zip'), 'a.jar').wrongName, false, 'a ZIP whose kind cannot be told is fine under any ZIP name');
  assert.equal(K.identify(byId('zip'), 'a.pdf').wrongName, true);
  const html = bytesOf('<html><head><title>Sign in</title></head></html>');
  assert.equal(K.identify(html, 'file.pdf').wrongName, true);
  assert.equal(K.identify(html, 'sheet.xls').wrongName, false, 'Excel opens web pages named .xls');
  assert.equal(K.identify(bytesOf('just some notes\n'), 'notes.weird').wrongName, false);
  assert.equal(K.identify(bytesOf('export const x: number = 1;\n'), 'app.ts').wrongName, false, 'TypeScript, not a transport stream');
  assert.equal(K.identify(bytesOf('ssh-ed25519 AAAAC3Nza user@host\n'), 'id.pub').wrongName, false);
  assert.equal(K.identify(pdf, 'noext').wrongName, true, 'no extension at all');
  // an extension no kind has is an app's own name for its files: LibreOffice's autocorrect lists
  // are ZIPs named .dat, map tiles are SQLite databases named .mbtiles, Ableton sets are gzip .als
  assert.equal(K.identify(byId('zip'), 'acor_en-US.dat').wrongName, false);
  assert.equal(K.identify(SQLITE, 'world.mbtiles').wrongName, false);
  assert.equal(K.identify(fflate.gzipSync(DATA), 'song.als').wrongName, false);
  assert.equal(K.identify(pdf, 'scan.xyz').wrongName, false);
  assert.equal(K.identify(SQLITE, 'photo.jpg').wrongName, true, 'a name another kind has is wrong');
  assert.equal(K.identify(ELF, 'tool').wrongName, false, 'programs often have no extension');
});

test('junk in front: a ZIP when named as one, a PDF within its first 1024 bytes', () => {
  const junk = new Uint8Array(1000).map((_, i) => (i * 13) & 255);
  const k = K.identify(concat(junk, byId('zip')), 'a.zip');
  assert.equal(k.id, 'zip'); assert.equal(k.at, 1000);
  assert.equal(K.identify(concat(junk, byId('zip')), 'a.dat'), null, 'not a ZIP when nothing says so');
  const p = K.identify(concat(junk.subarray(0, 300), bytesOf('%PDF-1.4\n')), 'a.pdf');
  assert.equal(p.id, 'pdf'); assert.equal(p.at, 300);
});

test('programs are marked dangerous', () => {
  for (const [b, n] of [[pe(false), 'a.exe'], [ELF, 'x'], [byId('apk'), 'a.apk'], [OLE(['Root Entry']), 'a.msi'], [byId('class'), 'A.class'], [DEX, 'a.dex'], [WASM, 'a.wasm'],
    [byId('lnk'), 'a.lnk'], [byId('deb'), 'a.deb'], [byId('rpm'), 'a.rpm'], [byId('xar'), 'a.pkg']]) {
    assert.equal(K.identify(b, n).danger, true, n);
  }
  assert.equal(!!K.identify(byId('docx'), 'a.docx').danger, false);
  assert.equal(!!K.identify(bytesOf('%PDF-1.4\n'), 'a.pdf').danger, false);
});

test('the cheap checks find cut-off files', async () => {
  const cases = [
    ['a.sqlite', SQLITE], ['a.woff', WOFF], ['a.glb', GLB], ['a.cab', CAB], ['classes.dex', DEX], ['a.zim', ZIM], ['a.iso', ISO], ['a.7z', sevenZip()],
    ['a.xz', XZ], ['a.bz2', BZ2], ['a.exe', pe(false)], ['true', ELF], ['a.tif', TIFF], ['a.psd', PSD], ['b.psd', PSD_RLE], ['a.doc', OLE_DOC], ['a.mid', MIDI], ['a.wasm', WASM], ['a.pfb', PFB],
  ];
  if (TTF) cases.push(['a.ttf', TTF]);
  for (const [name, whole] of cases) {
    const k = K.identify(whole.subarray(0, 1 << 20), name);
    assert.ok(k, name);
    assert.deepEqual(await K.check(fileOf(whole, name), k), [], `${name} whole`);
    const cut = whole.slice(0, Math.floor(whole.length * 0.7));
    const p = await K.check(fileOf(cut, name), K.identify(cut.subarray(0, 1 << 20), name) || k);
    assert.equal(p.length, 1, `${name} cut: ${JSON.stringify(p)}`);
    assert.match(p[0], /cut off/, name);
  }
});

test('the SQLite check says how many pages are missing', async () => {
  const cut = SQLITE.slice(0, SQLITE.length - 4096 * 2);
  const p = await K.check(fileOf(cut, 'a.sqlite'), K.identify(cut, 'a.sqlite'));
  assert.match(p[0], /it is cut off: 2 of its \d+ pages are missing/);
});

test('a damaged 7-Zip header and a damaged font table are found', async () => {
  const z = sevenZip(); z[14] ^= 0xff;
  assert.match((await K.check(fileOf(z, 'a.7z'), K.identify(z, 'a.7z')))[0], /header is damaged/);
  if (TTF) {
    const f = TTF.slice();
    const n = (f[4] << 8) | f[5];
    let glyf = -1;
    for (let i = 0; i < n; i++) { const r = 12 + 16 * i; if (String.fromCharCode(...f.subarray(r, r + 4)) === 'glyf') glyf = ((f[r + 8] << 24) >>> 0) + (f[r + 9] << 16) + (f[r + 10] << 8) + f[r + 11]; }
    if (glyf > 0) {
      f[glyf + 100] ^= 0x55;
      assert.match((await K.check(fileOf(f, 'a.ttf'), K.identify(f, 'a.ttf')))[0], /'glyf' table is damaged/);
    }
  }
});

test('JSON and RTF checks', async () => {
  const c = async (s, n) => K.check(fileOf(bytesOf(s), n), K.identify(bytesOf(s), n));
  assert.match((await c('{"a":[1,2', 'a.json'))[0], /it is cut off: 2 brackets were never closed/);
  assert.deepEqual(await c('{"a":1}', 'a.json'), []);
  assert.match((await c('{"a":}', 'a.json'))[0], /it is not valid JSON/);
  assert.match((await c('{\\rtf1 {\\b x}', 'a.rtf'))[0], /it is cut off: 1 group was never closed/);
  assert.deepEqual(await c('{\\rtf1 {\\b x} \\{not a group\\}}', 'a.rtf'), []);
  assert.equal(K.identify(bytesOf('[section]\nkey=value\n'), 'a.ini').id, 'text', 'an INI file is not JSON');
});

test('named() and namedExt() use the right article', () => {
  const n = (b, name) => K.named(K.identify(b, name));
  assert.equal(n(byId('xlsx'), 'a.xlsx'), 'an Excel workbook');
  assert.equal(n(byId('docx'), 'a.docx'), 'a Word document');
  assert.equal(n(byId('xps'), 'a.xps'), 'an XPS document');
  assert.equal(n(MIDI, 'a.mid'), 'a MIDI music file');
  assert.equal(K.namedExt('pdf'), 'a PDF document');
  assert.equal(K.namedExt('weird'), 'a .weird file');
  K.addMediaKinds({ mp4: { label: 'MP4 video', exts: ['mp4', 'm4v'] }, flac: { label: 'FLAC sound', exts: ['flac'] } });
  assert.equal(K.namedExt('m4v'), 'an MP4 video');
  assert.equal(K.namedExt('flac'), 'a FLAC sound');
});
