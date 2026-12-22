// Several open files of one type taken apart together (js/group.js): which files belong together, what they have
// in common, what the type chosen once means for each, and where everything goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './harness.mjs';

load('js/media.js', 'js/group.js');
const { Media, Group } = globalThis;

const stream = (type, codec, language = '', more = {}) => ({ type, codec, language, title: '', disposition: {}, metadata: {}, ...more });
const video = (codec = 'h264', more) => stream('video', codec, '', more);
const audio = (codec, language, more) => stream('audio', codec, language, { channels: 'stereo', rate: 48000, ...more });
const subs = (codec, language, more) => stream('subtitle', codec, language, more);
let seq = 0;
function media(name, ...streams) { return { id: ++seq, name, size: 1000, kind: 'media', ext: name.split('.').pop(), info: { container: 'x', streams: streams.map((s, index) => ({ ...s, index })) }, extra: [] }; }
const archive = (name, kind) => ({ id: ++seq, name, size: 1000, kind: 'archive', ext: name.split('.').pop(), archive: { kind, entries: [] } });
/** What js/app.js lists for a file: its streams and then the rest. */
function partsOf(f) {
  return f.info.streams.map((s) => ({ kind: 'stream', s, title: Media.describe(s).title, icon: s.type, on: true })).concat(f.extra);
}
const font = (name) => ({ kind: 'attachment', name, title: 'Font: ' + name, icon: 'font', choices: [{ id: 'file', label: 'The file as it is' }], on: true });
const chapters = { kind: 'chapters', title: 'Chapters (4)', icon: 'list', choices: [{ id: 'ogm', label: 'Text' }, { id: 'xml', label: 'XML' }], choice: 'ogm', on: true };
const tags = { kind: 'tags', title: 'Tags and information', icon: 'list', choices: [{ id: 'json', label: 'JSON' }], on: false };
/** As js/app.js names what comes out. */
const names = {
  name: (f, p) => f.name.replace(/\.[^.]+$/, '') + '.' + (p.kind === 'stream' ? { video: 'video', audio: 'sound', subtitle: 'subtitles' }[p.s.type] + '.' + Media.choices(p.s).find((c) => c.id === p.choice).ext : p.name || p.kind),
  folder: (f) => f.name.replace(/\.[^.]+$/, ''),
};
const rowsOf = (files, before) => Group.rows(files, partsOf, before), row = (rows, title) => rows.find((r) => r.title === title);
const planOf = (type, files, rows) => Group.plan({ type, files }, rows, names);

test('files of one type belong together from two on', () => {
  const files = [media('a.mkv'), archive('p.zip', 'zip'), media('b.MKV'), media('one.mp4'), archive('q.epub', 'zip'), media('c.mkv'), archive('w.zim', 'zim'), archive('v.zim', 'zim'), { kind: 'font', name: 'f.ttf', ext: 'ttf' }, { kind: 'error', name: 'x.mkv', ext: 'mkv' }];
  files[2].ext = 'mkv';
  assert.deepEqual(Group.of(files).map((g) => [g.type, g.kind, g.files.map((f) => f.name)]), [['MKV', 'media', ['a.mkv', 'b.MKV', 'c.mkv']], ['ZIP', 'archive', ['p.zip', 'q.epub']]]);
  assert.equal(Group.of([media('a.ec3'), media('b.eac3')])[0].type, 'EAC3', '.ec3 is .eac3');
  assert.equal(Group.typeOf({ ...media('a.bin'), ext: '', info: { container: 'matroska,webm', streams: [] } }), 'MATROSKA', 'without an ending: what is in it');
});

test('a file that is still being opened belongs to no group yet', () => {
  assert.deepEqual(Group.of([archive('p.zip', 'zip'), { kind: 'archive', name: 'q.zip', ext: 'zip' }, { kind: 'media', name: 'a.bmmf', ext: 'bmmf' }, { kind: 'opening', name: 'b.mkv' }]), []);
});

test('tracks are the same part when kind, language and flags are, and the row says which files lack it', () => {
  const files = [media('a.mkv', video(), audio('ac3', 'eng'), audio('ac3', 'jpn')), media('b.mkv', video(), audio('aac', 'jpn'), audio('aac', 'eng')), media('c.mkv', video(), audio('ac3', 'jpn'))], rows = rowsOf(files);
  assert.deepEqual(rows.map((r) => r.title), ['Video', 'Sound · English', 'Sound · Japanese']);
  assert.match(row(rows, 'Sound · English').detail, /^in 2 of 3 \(not in c\)/);
  assert.match(row(rows, 'Sound · Japanese').detail, /^in all 3/);
  assert.match(row(rows, 'Sound · Japanese').detail, /ac3, aac/);
  // when few have it, those are named
  const four = ['a', 'b', 'd', 'e'].map((n) => media(n + '.mkv', audio('ac3', 'eng'))).concat(media('c.mkv', audio('ac3', 'eng'), audio('ac3', 'jpn')));
  assert.match(row(rowsOf(four), 'Sound · Japanese').detail, /^in 1 of 5 \(only in c\)/);
  assert.equal(row(rows, 'Sound · English').list[1].part.s.index, 2, 'the English one of b, not its first');
});

test('forced and normal subtitles of one language are two rows, and so are two of the same', () => {
  const e = [subs('subrip', 'eng', { disposition: { forced: true } }), subs('subrip', 'eng'), subs('subrip', 'eng')], rows = rowsOf([media('a.mkv', ...e), media('b.mkv', ...e)]);
  assert.deepEqual(rows.map((r) => [r.title, r.flags]), [['Subtitles · English', ['forced']], ['Subtitles · English', []], ['Subtitles · English (2)', []]]);
});

test('one track of a kind in every file is one row, whatever its language', () => {
  const rows = rowsOf([media('a.mkv', audio('ac3', 'eng')), media('b.mkv', audio('ac3', 'deu')), media('c.mkv', audio('ac3'))]);
  assert.deepEqual(rows.map((r) => r.title), ['Sound']);
  assert.equal(rowsOf([media('a.mkv', audio('ac3', 'eng')), media('b.mkv', audio('ac3', 'eng'))])[0].title, 'Sound · English');
  assert.match(rowsOf([media('a.mkv', audio('ac3')), media('b.mkv', audio('ac3'))])[0].detail, /^in both/);
});

test('fonts are one row, chapters and tags too, with their own formats', () => {
  const a = media('a.mkv', video()), b = media('b.mkv', video());
  a.extra = [font('X.ttf'), font('Y.ttf'), chapters, tags];
  b.extra = [font('X.ttf'), tags];
  const rows = rowsOf([a, b]);
  assert.deepEqual(rows.map((r) => [r.title, r.on, r.choice]), [['Video', true, 'mkv'], ['Fonts and other attachments', true, 'file'], ['Chapters', true, 'ogm'], ['Tags and information', false, 'json']]);
  assert.match(row(rows, 'Fonts and other attachments').detail, /^in both · 3 files/);
  assert.match(row(rows, 'Chapters').detail, /^in 1 of 2 \(not in b\)/);
});

test('one type for all: kept where it is that already, converted where it is not', () => {
  const files = [media('a.mkv', audio('ac3')), media('b.mkv', audio('aac')), media('c.mkv', audio('ac3', '', { channels: '7.1' }))], rows = rowsOf(files);
  assert.equal(rows[0].choice, 'asis');
  assert.equal(Group.note(rows[0]), '');
  rows[0].choice = 'ac3';
  assert.deepEqual(planOf('MKV', files, rows).jobs.map((j) => j.part.choice), ['same', 'to-ac3', 'same']);
  assert.equal(Group.note(rows[0]), '2 stay as they are, 1 is converted');
  rows[0].choice = 'dts';
  assert.equal(Group.note(rows[0]), 'all are converted; 1 is mixed down to 5.1');
});

test('what cannot become the type comes out as it is, and it is said', () => {
  const files = [media('a.mkv', subs('ass', 'eng')), media('b.mkv', subs('hdmv_pgs_subtitle', 'eng'))], rows = rowsOf(files);
  rows[0].choice = 'srt';
  const p = planOf('MKV', files, rows);
  assert.deepEqual(p.jobs.map((j) => [j.part.choice, j.path]), [['srt', 'Subtitles of 2 MKV files/a.subtitles.srt'], ['sup', 'Subtitles of 2 MKV files/b.subtitles.sup']]);
  assert.equal(Group.note(rows[0]), '1 is converted; 1 cannot become .srt and stays as it is (.sup)');
  assert.deepEqual(p.jobs.map((j) => j.note), ['', 'cannot become .srt: taken out as it is (.sup)']);
});

test('one part of every file: all in one folder; more: a folder for every file', () => {
  const files = ['a', 'b', 'c'].map((n) => media(n + '.mkv', video(), audio('ac3', 'eng'), subs('subrip', 'eng'))), rows = rowsOf(files);
  assert.equal(planOf('MKV', files, rows).together, null);
  assert.deepEqual(planOf('MKV', files, rows).jobs.map((j) => j.path), ['a/a.video.mkv', 'a/a.sound.ac3', 'a/a.subtitles.srt', 'b/b.video.mkv', 'b/b.sound.ac3', 'b/b.subtitles.srt', 'c/c.video.mkv', 'c/c.sound.ac3', 'c/c.subtitles.srt']);
  row(rows, 'Video').on = row(rows, 'Subtitles · English').on = false;
  const p = planOf('MKV', files, rows);
  assert.equal(p.together, 'Sound of 3 MKV files');
  assert.deepEqual(p.jobs.map((j) => j.path), ['a', 'b', 'c'].map((n) => 'Sound of 3 MKV files/' + n + '.sound.ac3'));
  // one part each, but not the same one
  assert.equal(planOf('MKV', files.slice(0, 2), Group.rows([media('a.mkv', video()), media('b.mkv', audio('ac3'))], partsOf)).jobs.length, 0, 'only the files of the group');
  const mix = [media('a.mkv', video()), media('b.mkv', audio('ac3'))];
  assert.equal(planOf('MKV', mix, rowsOf(mix)).together, 'Parts of 2 MKV files');
});

test('files with the same name do not overwrite each other', () => {
  const files = [media('x.mkv', video(), audio('ac3')), media('X.mkv', video(), audio('ac3')), media('x.mkv', video(), audio('ac3'))], rows = rowsOf(files);
  assert.deepEqual(planOf('MKV', files, rows).jobs.map((j) => j.path), ['x/x.video.mkv', 'x/x.sound.ac3', 'X (2)/X.video.mkv', 'X (2)/X.sound.ac3', 'x (3)/x.video.mkv', 'x (3)/x.sound.ac3']);
  row(rows, 'Video').on = false;
  assert.deepEqual(planOf('MKV', files, rows).jobs.map((j) => j.path.split('/')[1]), ['x.sound.ac3', 'X.sound (2).ac3', 'x.sound (3).ac3']);
  const twice = [media('a.mkv', video()), media('b.mkv', video())];
  twice[0].extra = [font('F.ttf'), font('F.ttf')];
  assert.deepEqual(planOf('MKV', twice, rowsOf(twice)).jobs.map((j) => j.path), ['a/a.video.mkv', 'a/a.F.ttf', 'a/a.F (2).ttf', 'b/b.video.mkv']);
});

test('ticks and types stay when files are added or closed', () => {
  const one = (n) => media(n, video(), audio('ac3', 'eng')), files = [one('a.mkv'), one('b.mkv')], rows = rowsOf(files);
  row(rows, 'Video').on = false;
  row(rows, 'Sound · English').choice = 'flac';
  const more = rowsOf(files.concat(one('c.mkv')), rows);
  assert.deepEqual(more.map((r) => [r.title, r.on, r.choice]), [['Video', false, 'mkv'], ['Sound · English', true, 'flac']]);
  // a file with a second language splits the row: both go on with what was chosen
  const split = rowsOf(files.concat(media('d.mkv', video(), audio('ac3', 'eng'), audio('ac3', 'jpn'))), rows);
  assert.deepEqual(split.map((r) => [r.title, r.on, r.choice]), [['Video', false, 'mkv'], ['Sound · English', true, 'flac'], ['Sound · Japanese', true, 'flac']]);
  assert.deepEqual(rowsOf(files, split).map((r) => [r.on, r.choice]), [[false, 'mkv'], [true, 'flac']], 'and back');
  // a type that is gone falls back to the usual one: .ac3 is what all of these are
  row(rows, 'Sound · English').choice = 'ac3';
  assert.equal(rowsOf(files, rows)[1].choice, 'asis');
});

test('the ticks and formats of one file for all of them', () => {
  const files = [media('a.mkv', video(), audio('eac3', 'eng')), media('b.mkv', video(), audio('aac', 'eng'))], parts = partsOf(files[0]);
  parts[0].on = false;
  parts[1].choice = 'to-ac3';
  files[0].given = parts;
  const rows = Group.rows(files, (f) => f.given || partsOf(f));
  Group.adopt(rows, files[0]);
  assert.deepEqual(rows.map((r) => [r.on, r.choice]), [[false, 'mkv'], [true, 'ac3']]);
  parts[1].choice = 'same';
  Group.adopt(rows, files[0]);
  assert.equal(rows[1].choice, 'eac3', '"as it is (.eac3)" here means .eac3 for all');
  const more = rowsOf([files[0], media('c.mkv', video(), audio('ac3', 'eng'), audio('ac3', 'jpn'))]);
  Group.adopt(more, files[0]);
  assert.deepEqual(more.map((r) => [r.title, r.on]), [['Video', true], ['Sound · English', true], ['Sound · Japanese', false]], 'what that file does not have is not ticked');
});
