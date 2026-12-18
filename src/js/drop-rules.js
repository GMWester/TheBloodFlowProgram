// What a drop of files on a window does (src/js/drop.js), as plain rules: which files the module on
// screen takes, which open with another module, which nothing opens, and the frame's words.
// No imports, so it is tested on its own (tests/unit/drop-rules.test.mjs).

/** Up to this many files are named; more are counted. */
const NAMED = 3;

/** "pack.zip", "a.zip and b.zip", "a, b and c", or "5 of these files". */
function names(list) {
  const n = list.map((f) => f.name);
  if (n.length === 1) return n[0];
  if (n.length <= NAMED) return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  return n.length + ' of these files';
}

/**
 * items: [{ name, mime, kind, folder }], what is dragged or the dropped documents.
 * current: { id, name } of the module on screen, or null on BloodFlow's own pages.
 * opens(item, moduleId) -> whether that module opens it; best(item) -> { id, name } of the module a
 * double-click opens it with, or null.
 * Returns null when nothing is dragged, else { take, elsewhere, none, folders, title, detail, refuse }.
 */
export function planDrop(items, { current, opens, best }) {
  if (!items || !items.length) return null;
  const files = items.filter((i) => !i.folder);
  const folders = items.length - files.length;
  const take = [], elsewhere = [], none = [];
  const withModule = new Map(); // module name -> the files that open with it
  for (const f of files) {
    if (current && opens(f, current.id)) { take.push(f); continue; }
    const b = best(f);
    if (!b) { none.push(f); continue; }
    elsewhere.push(f);
    withModule.set(b.name, [...(withModule.get(b.name) || []), f]);
  }
  const others = () => (withModule.size === 1 ? [...withModule.keys()][0] : 'the modules that open them');
  let title = '';
  const lines = [];
  const say = (t) => { if (title) lines.push(t); else title = t; };
  if (take.length) say('Drop to open ' + (take.length > NAMED ? take.length + ' files ' : '') + 'in ' + current.name);
  if (elsewhere.length) {
    say(current
      ? current.name + ' cannot open ' + names(elsewhere) + ': drop to open ' + (elsewhere.length === 1 ? 'it' : 'them') + ' with ' + others()
      : 'Drop to open' + (withModule.size === 1 ? ' with ' + others() : ''));
  }
  if (none.length) say('No installed module opens ' + (title ? names(none) : 'these files'));
  if (folders) say('Folders are not opened: drop the files inside them');
  return { take, elsewhere, none, folders, title, detail: lines.join('\n'), refuse: !take.length && !elsewhere.length };
}
