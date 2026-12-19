// The module checker (scripts/validate-module.mjs) and right-click menu entries in manifest.json.
// Run: node --test tests/unit/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'validate-module.mjs');
const MENU = [
  { id: 'add', title: 'Add to an archive…', on: ['files', 'folders'] },
  { id: 'make-here', title: 'Make an archive here', on: ['files', 'folders'], folder: true },
  { id: 'open', title: 'Open', on: ['files'], extensions: ['bfza', 'bfza.001'], folder: true },
  { id: 'extract-here', title: 'Extract here', on: ['files'], extensions: ['bfza', 'bfza.001'], folder: true },
  { id: 'extract-folder', title: 'Extract to a folder', on: ['files'], extensions: ['bfza', 'bfza.001'], folder: true },
];
function check(menu, permissions = ['files']) {
  const dir = mkdtempSync(join(tmpdir(), 'bf-menu-'));
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ id: 'bloodzip', name: 'BloodZip', version: '1.0.0', description: 'x', license: 'GPL-2.0-only', permissions, platforms: ['all'], menu }));
    writeFileSync(join(dir, 'index.html'), '<script src="/_sdk/bloodflow.js"></script>');
    writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    writeFileSync(join(dir, 'LICENSE'), 'GNU GENERAL PUBLIC LICENSE Version 2');
    const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const one = (e) => check([{ id: 'x1', title: 'Go', on: ['files'], ...e }]);

test('BloodZip\'s right-click entries pass', () => {
  const r = check(MENU);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /OK: BloodZip/);
});

test('bad right-click entries fail and name the entry', () => {
  for (const [e, why] of [
    [{ title: '.hidden' }, 'title starting with a dot'],
    [{ title: 'Add & go' }, '& in the title'],
    [{ title: 'x'.repeat(61) }, '61 characters'],
    [{ on: [] }, 'no kind of item'],
    [{ on: ['drives'] }, 'unknown kind'],
    [{ on: ['files', 'folders'], extensions: ['bfza'] }, 'endings with folders'],
    [{ extensions: ['BFZA'] }, 'capital ending'],
    [{ extensions: ['a.b.c'] }, 'three-part ending'],
  ]) {
    const r = one(e);
    assert.equal(r.code, 1, why + ': ' + r.out);
    assert.match(r.out, /x1/, why + ': ' + r.out);
  }
});

test('nine entries, a repeated id, or no files permission fail', () => {
  assert.equal(check(Array.from({ length: 9 }, (_, i) => ({ id: 'e' + i, title: 'Go', on: ['files'] }))).code, 1);
  const twice = check([{ id: 'x1', title: 'One', on: ['files'] }, { id: 'x1', title: 'Two', on: ['files'] }]);
  assert.equal(twice.code, 1);
  assert.match(twice.out, /x1/);
  const noFiles = check(MENU, []);
  assert.equal(noFiles.code, 1);
  assert.match(noFiles.out, /files/);
  assert.equal(check('add').code, 1, 'not an array');
});
