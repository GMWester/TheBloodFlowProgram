// Archives (js/archive.js): ZIP (stored, deflate, LZMA, ZIP64), TAR (ustar, pax long names,
// links; plain, .gz, .xz), single .gz, and ZIM (libzim's own files with zstd, and XZ clusters).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load, tmp } from './harness.mjs';

load('lib/fflate.js', 'lib/fzstd.js', 'lib/xz.js', 'js/archive.js');
const { Archive } = globalThis;
const PY = process.env.BLOODEX_PYTHON || '/tmp/claude-0/s/364451482636/scratchpad/pyenv/venv/bin/python';

function py(code) {
  const out = tmp('bin');
  const r = spawnSync(PY, ['-c', 'import sys, os, io\nOUT = sys.argv[1]\n' + code, out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return new Uint8Array(readFileSync(out));
}
function readerOf(b) { return { size: b.length, read: (a, c) => Promise.resolve(b.subarray(a, c)) }; }
const txt = (b) => new TextDecoder().decode(b);
const BIG = 'x = bytes((i * 7919) % 251 for i in range(300000))';

test('ZIP: stored, deflated and LZMA entries, folders and non-Latin names', async () => {
  const z = py(BIG + `
import zipfile
with zipfile.ZipFile(OUT, 'w') as f:
    f.writestr('readme.txt', 'Hello from a zip', compress_type=zipfile.ZIP_STORED)
    f.writestr('docs/', '')
    f.writestr('docs/data.bin', x, compress_type=zipfile.ZIP_DEFLATED)
    f.writestr('docs/больше.txt', 'Привет ' * 1000, compress_type=zipfile.ZIP_LZMA)
`);
  const a = await Archive.open(readerOf(z), { name: 'test.zip' });
  assert.equal(a.kind, 'zip');
  const names = a.entries.map((e) => e.path);
  assert.deepEqual(names, ['readme.txt', 'docs/', 'docs/data.bin', 'docs/больше.txt']);
  assert.equal(a.entries[1].dir, true);
  assert.equal(txt(await a.read(a.entries[0])), 'Hello from a zip');
  const data = await a.read(a.entries[2]);
  assert.equal(data.length, 300000);
  assert.equal(data[12345], (12345 * 7919) % 251);
  assert.equal(txt(await a.read(a.entries[3])), 'Привет '.repeat(1000));
});

test('ZIP64 entries', async () => {
  const z = py(`
import zipfile
with zipfile.ZipFile(OUT, 'w') as f:
    with f.open('big.txt', 'w', force_zip64=True) as w:
        w.write(b'zip64 ' * 50000)
    f.writestr('small.txt', 'ok')
`);
  const a = await Archive.open(readerOf(z), { name: 'test.zip' });
  assert.equal(txt(await a.read(a.entries.find((e) => e.path === 'big.txt'))), 'zip64 '.repeat(50000));
  assert.equal(txt(await a.read(a.entries.find((e) => e.path === 'small.txt'))), 'ok');
});

test('ZIP entries packed in a way this cannot read say so', async () => {
  const z = py(`
import zipfile
with zipfile.ZipFile(OUT, 'w') as f:
    f.writestr('b.txt', 'bzip2 ' * 100, compress_type=zipfile.ZIP_BZIP2)
`);
  const a = await Archive.open(readerOf(z), { name: 'test.zip' });
  assert.match(a.entries[0].note, /bzip2/i);
  await assert.rejects(a.read(a.entries[0]), /bzip2/i);
});

for (const [ext, mode] of [['tar', 'w'], ['tar.gz', 'w:gz'], ['tar.xz', 'w:xz']]) {
  test('TAR (' + ext + '): long names, folders and links', async () => {
    const t = py(BIG + `
import tarfile
with tarfile.open(OUT, '${mode}', format=tarfile.PAX_FORMAT) as f:
    def add(name, data, kind=tarfile.REGTYPE, link=''):
        i = tarfile.TarInfo(name); i.size = len(data); i.type = kind; i.linkname = link; i.mtime = 1700000000
        f.addfile(i, io.BytesIO(data))
    add('folder', b'', tarfile.DIRTYPE)
    add('folder/' + 'a-very-long-name-' * 12 + '.txt', b'long name')
    add('folder/data.bin', x)
    add('folder/link', b'', tarfile.SYMTYPE, 'data.bin')
`);
    const a = await Archive.open(readerOf(t), { name: 'test.' + ext });
    assert.equal(a.kind, 'tar');
    const long = a.entries.find((e) => e.path.endsWith('.txt'));
    assert.equal(long.path, 'folder/' + 'a-very-long-name-'.repeat(12) + '.txt');
    assert.equal(txt(await a.read(long)), 'long name');
    const d = await a.read(a.entries.find((e) => e.path === 'folder/data.bin'));
    assert.equal(d.length, 300000);
    assert.equal(d[299999], (299999 * 7919) % 251);
    assert.equal(a.entries.find((e) => e.path === 'folder/link').link, 'data.bin');
    assert.equal(a.entries.find((e) => e.path === 'folder').dir, true);
    assert.equal(long.time, 1700000000 * 1000);
  });
}

test('a single gzip file', async () => {
  const g = py(`
import gzip
with open(OUT, 'wb') as raw:
    with gzip.GzipFile(filename='notes.txt', mode='wb', fileobj=raw) as f:
        f.write(b'gzip ' * 9999)
`);
  const a = await Archive.open(readerOf(g), { name: 'notes.txt.gz' });
  assert.equal(a.kind, 'gz');
  assert.equal(a.entries[0].path, 'notes.txt');
  assert.equal(txt(await a.read(a.entries[0])), 'gzip '.repeat(9999));
});

test('ZIM written by libzim (zstd clusters, new namespaces)', async () => {
  const z = py(`
from libzim.writer import Creator, Item, StringProvider, Hint
class It(Item):
    def __init__(s, path, title, mime, content, front=True):
        s.p, s.t, s.m, s.c, s.f = path, title, mime, content, front
    def get_path(s): return s.p
    def get_title(s): return s.t
    def get_mimetype(s): return s.m
    def get_contentprovider(s): return StringProvider(s.c)
    def get_hints(s): return {Hint.FRONT_ARTICLE: s.f, Hint.COMPRESS: True}
with Creator(OUT).config_indexing(False, 'eng') as c:
    c.set_mainpath('index')
    c.add_metadata('Title', 'Test wiki')
    c.add_metadata('Language', 'eng')
    c.add_metadata('Description', 'A small ZIM for tests')
    for i in range(300):
        c.add_item(It('wiki/Page_%d' % i, 'Page %d' % i, 'text/html', '<html><body><h1>Page %d</h1>%s</body></html>' % (i, 'text ' * (i + 10))))
    c.add_item(It('index', 'Home', 'text/html', '<html>home</html>'))
    c.add_item(It('img/dot.png', 'dot', 'image/png', b'\\x89PNG\\r\\n\\x1a\\n' + b'\\x00' * 50, False))
    c.add_redirection('Home_page', 'Home page', 'index', {})
`);
  const a = await Archive.open(readerOf(z), { name: 'test.zim' });
  assert.equal(a.kind, 'zim');
  assert.equal(a.info.title, 'Test wiki');
  assert.equal(a.info.language, 'eng');
  assert.ok(a.count >= 302, 'entries: ' + a.count);
  const page = await a.find('C/wiki/Page_123');
  assert.ok(page, 'found by path');
  assert.equal(page.title, 'Page 123');
  assert.equal(page.mime, 'text/html');
  assert.match(txt(await a.read(page)), /<h1>Page 123<\/h1>/);
  const red = await a.find('C/Home_page');
  assert.ok(red.redirect !== undefined, 'a redirect');
  assert.equal(txt(await a.read(red)), '<html>home</html>');
  const hits = await a.search('C/wiki/Page_12', 20);
  assert.ok(hits.length >= 11 && hits.every((e) => e.path.startsWith('C/wiki/Page_12')), hits.map((e) => e.path).join(' '));
  // what people type: a title, a name with underscores or in small letters, part of a path
  const tl = await a._titles();
  assert.ok(tl && !tl.ns && tl.count >= 301, 'the title list of the articles: ' + JSON.stringify(tl && { count: tl.count, ns: tl.ns }));
  const byTitle = await a.search('Page 12', 20);
  assert.ok(byTitle.some((e) => e.path === 'C/wiki/Page_12') && byTitle.every((e) => e.title.startsWith('Page 12')), byTitle.map((e) => e.title).join(', '));
  assert.ok((await a.search('page_123')).some((e) => e.path === 'C/wiki/Page_123'));
  assert.ok((await a.search('wiki/Page_29')).some((e) => e.path === 'C/wiki/Page_29'));
  assert.ok((await a.search('home')).some((e) => e.path === 'C/index'), 'the title Home');
  assert.deepEqual(await a.search('nothing like this'), []);
  const first = await a.list(0, 50);
  assert.equal(first.length, 50);
  assert.ok(first.every((e) => e.path));
});

test('ZIM with XZ clusters and the old namespaces (made from the specification)', async () => {
  const z = py(`
import lzma, struct
articles = [('A', 'Main_Page', 'Main page', 0, b'<html>main</html>'), ('A', 'Zebra', '', 0, b'<html>' + b'stripes ' * 2000 + b'</html>'), ('I', 'logo.png', '', 1, b'\\x89PNG fake'), ('M', 'Title', '', 2, b'Old wiki')]
mimes = [b'text/html', b'image/png', b'text/plain']
# one XZ cluster with every blob
blobs = [a[4] for a in articles]
offs, pos = [], 4 * (len(blobs) + 1)
for b in blobs: offs.append(pos); pos += len(b)
offs.append(pos)
cluster = b''.join(struct.pack('<I', o) for o in offs) + b''.join(blobs)
cl = bytes([4]) + lzma.compress(cluster, format=lzma.FORMAT_XZ)
mime_list = b''.join(m + b'\\0' for m in mimes) + b'\\0'
dirents = []
for i, (ns, url, title, mime, data) in enumerate(articles):
    dirents.append(struct.pack('<HBcI', mime, 0, ns.encode(), 0) + struct.pack('<II', 0, i) + url.encode() + b'\\0' + title.encode() + b'\\0')
order = sorted(range(len(articles)), key=lambda i: (articles[i][0], articles[i][1]))
head = 80
mime_pos = head
url_ptr_pos = mime_pos + len(mime_list)
title_ptr_pos = url_ptr_pos + 8 * len(articles)
cluster_ptr_pos = title_ptr_pos + 4 * len(articles)
dir_pos = cluster_ptr_pos + 8
positions, p = [], dir_pos
for i in order: positions.append(p); p += len(dirents[i])
cluster_pos = p
checksum_pos = cluster_pos + len(cl)
hdr = struct.pack('<IHH16sIIQQQQIIQ', 72173914, 5, 0, b'u' * 16, len(articles), 1, url_ptr_pos, title_ptr_pos, cluster_ptr_pos, mime_pos, 0, 0xffffffff, checksum_pos)
body = hdr + mime_list + b''.join(struct.pack('<Q', x) for x in positions) + b''.join(struct.pack('<I', k) for k in range(len(articles))) + struct.pack('<Q', cluster_pos)
body += b''.join(dirents[i] for i in order) + cl
import hashlib
open(OUT, 'wb').write(body + hashlib.md5(body).digest())
`);
  const a = await Archive.open(readerOf(z), { name: 'old.zim' });
  assert.equal(a.info.title, 'Old wiki');
  const zebra = await a.find('A/Zebra');
  assert.equal(zebra.title, 'Zebra', 'an empty title is the path');
  assert.equal(txt(await a.read(zebra)), '<html>' + 'stripes '.repeat(2000) + '</html>');
  assert.deepEqual(await a.read(await a.find('I/logo.png')), new Uint8Array([0x89, ...new TextEncoder().encode('PNG fake')]));
  assert.equal((await a.find('A/Main_Page')).mime, 'text/html');
  assert.equal((await a._titles()).ns, true, 'the header\'s title list');
  assert.deepEqual((await a.search('zebra')).map((e) => e.path), ['A/Zebra']);
  assert.ok((await a.search('logo')).some((e) => e.path === 'I/logo.png'));
  assert.ok((await a.search('main page')).some((e) => e.path === 'A/Main_Page'));
});
