// x264-source.mjs with downloads made up here: `node --test tools/bloodconvert/x264-source.test.mjs`
// (needs git). The archives are git's own, of a small repository's commits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { archiveCommit, fixX264 } from './x264-source.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'x264-source-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const git = (...a) => execFileSync('git', ['-C', path.join(tmp, 'repo'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]);
fs.mkdirSync(path.join(tmp, 'repo'));
git('init', '-q', '--object-format=sha1');
fs.writeFileSync(path.join(tmp, 'repo', 'x264.c'), 'int main(void) { return 0; }\n');
git('add', '.'); git('commit', '-q', '-m', 'one');
const c1 = git('rev-parse', 'HEAD').toString().trim();
fs.writeFileSync(path.join(tmp, 'repo', 'x264.c'), 'int main(void) { return 1; }\n');
git('commit', '-q', '-am', 'two');
const c2 = git('rev-parse', 'HEAD').toString().trim();
const archive = (c) => zlib.gzipSync(git('archive', '--format=tar', '--prefix=x264-' + c + '/', c), { level: 9 });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const a1 = archive(c1), a1again = zlib.gzipSync(zlib.gunzipSync(a1), { level: 1 }), a2 = archive(c2);

function recipe(commit, hash) {
  const root = fs.mkdtempSync(path.join(tmp, 'up-'));
  fs.mkdirSync(path.join(root, 'recipe/ffmpeg'), { recursive: true });
  fs.writeFileSync(path.join(root, 'recipe/ffmpeg/requirements.config.ts'), `export default [
  {
    name: "x264",
    url: "https://code.videolan.org/videolan/x264/-/archive/${commit}/x264-${commit}.tar.gz",
    hash: ["sha256", "${hash}"],
  },
];
`);
  return root;
}
const server = (map) => async (u) => {
  const b = map[u.includes('code.videolan.org') ? 'gitlab' : 'github'];
  if (b === undefined) throw new Error('blocked');
  if (b === 403) return { ok: false, status: 403 };
  return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
};
const read = (root) => fs.readFileSync(path.join(root, 'recipe/ffmpeg/requirements.config.ts'), 'utf8');

test('the commit id git writes into its archives', () => {
  assert.equal(archiveCommit(a1), c1);
  assert.equal(archiveCommit(a1again), c1, 'compressed again: the same commit');
  assert.notEqual(sha(a1), sha(a1again));
  assert.equal(archiveCommit(zlib.gzipSync(Buffer.alloc(2048))), null);
});
const cached = (root, hash) => fs.existsSync(path.join(root, '.cache/convert-build/downloads', hash));
test('the pinned bytes: the recipe stays, the build gets them without downloading again', async () => {
  const root = recipe(c1, sha(a1)), before = read(root);
  assert.deepEqual(await fixX264(root, { fetch: server({ gitlab: a1 }) }), { changed: false });
  assert.equal(read(root), before);
  assert.deepEqual(fs.readFileSync(path.join(root, '.cache/convert-build/downloads', sha(a1))), a1);
});
test('the same commit with new bytes: its hash and bytes go to the build', async () => {
  const root = recipe(c1, sha(a1)), notes = [];
  const r = await fixX264(root, { fetch: server({ gitlab: a1again }), warn: (n) => notes.push(n) });
  assert.equal(r.changed, true);
  assert.match(read(root), new RegExp('hash: \\["sha256", "' + sha(a1again) + '"\\]'));
  assert.match(read(root), /code\.videolan\.org/);
  assert.deepEqual(fs.readFileSync(path.join(root, '.cache/convert-build/downloads', sha(a1again))), a1again);
  assert.match(notes.join('\n'), /checked/);
});
test('VideoLAN does not answer: GitHub\'s mirror of the same commit', async () => {
  const root = recipe(c1, sha(a1));
  const r = await fixX264(root, { fetch: server({ gitlab: 403, github: a1again }) });
  assert.equal(r.changed, true);
  assert.match(read(root), new RegExp('url: "https://github.com/mirror/x264/archive/' + c1 + '\\.tar\\.gz"'));
});
test('another commit is never used', async () => {
  const root = recipe(c1, sha(a1)), before = read(root), notes = [];
  assert.deepEqual(await fixX264(root, { fetch: server({ gitlab: a2, github: 403 }), warn: (n) => notes.push(n) }), { changed: false });
  assert.equal(read(root), before);
  assert.equal(cached(root, sha(a2)), false);
  assert.match(notes.join('\n'), new RegExp('commit ' + c2 + ', not ' + c1));
  assert.match(notes.join('\n'), /left as upstream pins it/);
});
test('neither server answers: the recipe stays as upstream pins it', async () => {
  const root = recipe(c1, sha(a1)), before = read(root), notes = [];
  assert.deepEqual(await fixX264(root, { fetch: server({}), warn: (n) => notes.push(n) }), { changed: false });
  assert.equal(read(root), before);
  assert.equal(notes.length, 3);
});
test('a recipe pinned some other way is left as it is', async () => {
  const root = recipe(c1, sha(a1));
  fs.writeFileSync(path.join(root, 'recipe/ffmpeg/requirements.config.ts'), 'export default [];\n');
  const notes = [];
  assert.deepEqual(await fixX264(root, { fetch: server({}), warn: (n) => notes.push(n) }), { changed: false });
  assert.match(notes[0], /left as it is/);
});
