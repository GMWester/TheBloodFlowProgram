/*!
 * BloodExtractor groups: several open files of one type taken apart together. What they have in common is one
 * list; the file type is chosen once for each part of it, and every file gives that. Licensed GPL-2.0-only.
 *
 *   file = an open file as js/app.js keeps it: { name, kind, ext, info, bmmf, archive }
 *   part = one row of a file: { kind: 'stream' | 'attachment' | 'poster' | 'chapters' | 'tags', s (its stream), title,
 *          icon, choices, choice, on }
 *
 *   Group.typeOf(file) -> 'MKV', 'ZIP' …, or '' for what is never grouped
 *   Group.of(files) -> [{ type, kind: 'media' | 'archive', files }]      the types two or more of them share
 *   Group.rows(files, partsOf(file) -> [part], before) -> [{ key, kind, title, detail, flags, icon, list: [{ file, part }],
 *       choices: [{ id, label }], choice, on }]      before: the rows of last time, whose ticks and choices go on
 *   Group.adopt(rows, file)      the ticks and formats of this file's own parts, for all of them
 *   Group.note(row) -> what the chosen type means for these files ('' when all stay as they are)
 *   Group.plan({ type, files }, rows, { name(file, part), folder(file) }) -> { together, jobs: [{ file, part, path, title, note }] }
 *       part: a copy with the choice for that file; path: folder/name. together: the name of the one folder everything
 *       goes into when every file gives only one part; null: a folder for every file
 *   Group.free(used, name, isFile) -> the name, or "name (2)" … when `used` (an object that remembers) has it already
 */
(function (root) {
  'use strict';
  var G = {}, Md = root.Media;
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function base(name) { return String(name).replace(/\.[^.\/]+$/, '') || name; }
  function distinct(list) { return list.filter(function (x, i) { return x && list.indexOf(x) === i; }); }
  function some(list, most) { return list.slice(0, most).join(', ') + (list.length > most ? ' …' : ''); }

  // ------------------------------------------------------------------ which files belong together
  var SAME = { EC3: 'EAC3', MTS: 'M2TS', MPEG: 'MPG' }; // two endings of one format
  G.typeOf = function (f) {
    var t = f.kind === 'archive' && f.archive ? (f.archive.kind === 'zim' ? '' : f.archive.kind) : f.kind !== 'media' || !f.info ? '' : f.bmmf ? 'bmmf' : f.ext || f.info.container.split(',')[0];
    t = t.toUpperCase();
    return SAME[t] || t;
  };
  G.of = function (files) {
    var out = [];
    files.forEach(function (f) {
      var type = G.typeOf(f), g = out.filter(function (x) { return x.type === type && x.kind === f.kind; })[0];
      if (g) g.files.push(f); else if (type) out.push({ type: type, kind: f.kind, files: [f] });
    });
    return out.filter(function (g) { return g.files.length > 1; });
  };

  // ------------------------------------------------------------------ what they have in common
  var ORDER = ['video', 'cover', 'audio', 'subtitle', 'data', 'attachment', 'poster', 'chapters', 'tags'];
  var NAME = { video: 'Video', cover: 'Cover picture', audio: 'Sound', subtitle: 'Subtitles', data: 'Data', attachment: 'Fonts and other attachments', poster: 'Poster picture', chapters: 'Chapters', tags: 'Tags and information' };
  var FLAGS = ['forced', 'comment', 'hearingImpaired', 'visualImpaired', 'captions', 'descriptions', 'lyrics', 'karaoke'];
  function classOf(p) { return p.kind !== 'stream' ? p.kind : p.s.type === 'video' && p.s.cover ? 'cover' : p.s.type; }
  function flagsOf(s) { return FLAGS.filter(function (x) { return s.disposition && s.disposition[x]; }).map(function (x) { return x.replace(/[A-Z]/g, function (c) { return ' ' + c.toLowerCase(); }); }); }

  function detailOf(row, n) {
    var out = [], ss = row.list.map(function (x) { return x.part.s; }), has = [], not = [];
    row.files.forEach(function (f) { (row.list.some(function (x) { return x.file === f; }) ? has : not).push(base(f.name)); });
    out.push(!not.length ? (n === 2 ? 'in both' : 'in all ' + n) : 'in ' + has.length + ' of ' + n + (has.length < not.length ? ' (only in ' + some(has, 3) : ' (not in ' + some(not, 3)) + ')');
    if (row.kind === 'attachment') out.push(plural(row.list.length, 'file', 'files'));
    if (row.kind === 'stream') {
      var langs = distinct(ss.map(function (s) { return Md.language(s.language); }));
      if (langs.length > 1) out.push(some(langs, 4));
      out.push(some(distinct(ss.map(function (s) { return s.codec; })), 4));
      out.push(some(distinct(ss.map(function (s) { return s.type === 'audio' ? s.channels : s.width ? s.width + ' × ' + s.height : ''; })), 3));
    }
    return out.filter(Boolean).join(' · ');
  }

  G.rows = function (files, partsOf, before) {
    var rows = [], most = {}, all = files.map(function (f) { return { file: f, parts: partsOf(f) }; });
    all.forEach(function (x) {
      var n = {};
      x.parts.forEach(function (p) { var c = classOf(p); n[c] = (n[c] || 0) + 1; most[c] = Math.max(most[c] || 0, n[c]); });
    });
    all.forEach(function (x) {
      var nth = {};
      x.parts.forEach(function (p) {
        // tracks are the same part in two files when kind, language and flags are, counted in the order they come;
        // where no file has two of a kind, they are the same whatever the language
        var c = classOf(p), split = p.kind === 'stream' && most[c] > 1, key = split ? [c, p.s.language, flagsOf(p.s).join()].join('|') : c;
        if (split) key += '|' + (nth[key] = (nth[key] || 0) + 1);
        var row = rows.filter(function (r) { return r.key === key; })[0];
        if (!row) rows.push(row = { key: key, kind: p.kind, class: c, files: files, icon: p.icon, nth: nth[key.replace(/\|\d+$/, '')] || 1, flags: split ? flagsOf(p.s) : [], list: [] });
        row.list.push({ file: x.file, part: p });
      });
    });
    rows.sort(function (a, b) { return ORDER.indexOf(a.class) - ORDER.indexOf(b.class); });
    rows.forEach(function (row) {
      var first = row.list[0].part, was = before && (before.filter(function (r) { return r.key === row.key; })[0] || before.filter(function (r) { return r.class === row.class; })[0]);
      row.title = NAME[row.class] || first.title;
      if (row.kind === 'stream') {
        var ss = row.list.map(function (x) { return x.part.s; }), titles = distinct(ss.map(function (s) { return s.title; })), langs = distinct(ss.map(function (s) { return s.language || '?'; }));
        if (titles.length === 1 && ss.every(function (s) { return s.title; })) row.title += ': ' + titles[0];
        if (langs.length === 1 && langs[0] !== '?') row.title += ' · ' + Md.language(langs[0]);
        if (row.nth > 1) row.title += ' (' + row.nth + ')';
        row.choices = Md.typesFor(ss);
      } else row.choices = first.choices;
      row.detail = detailOf(row, files.length);
      row.on = was ? was.on : row.list.some(function (x) { return x.part.on; });
      var wish = was ? was.choice : row.kind === 'stream' ? '' : first.choice;
      row.choice = row.choices.some(function (c) { return c.id === wish; }) ? wish : row.choices[0].id;
    });
    return rows;
  };

  function chosen(p) { return Md.choices(p.s).filter(function (c) { return c.id === p.choice; })[0] || Md.choices(p.s)[0]; }
  G.adopt = function (rows, file) {
    rows.forEach(function (row) {
      var mine = row.list.filter(function (x) { return x.file === file; }).map(function (x) { return x.part; });
      row.on = mine.some(function (p) { return p.on; });
      if (!mine.length) return;
      // "as it is (.ac3)" chosen for one file: .ac3 for all of them
      var wish = row.kind === 'stream' ? chosen(mine[0]).type : mine[0].choice;
      row.choice = row.choices.some(function (c) { return c.id === wish; }) ? wish : row.choices[0].id;
    });
  };

  // ------------------------------------------------------------------ what comes out of each
  /** The choice that gives this part the type, or the part as it is when it cannot become that. */
  function choiceOf(row, p) {
    if (row.kind !== 'stream') return { choice: { id: row.choice, keep: true }, cannot: false };
    var id = Md.choiceFor(p.s, row.choice), list = Md.choices(p.s);
    return { choice: id ? list.filter(function (c) { return c.id === id; })[0] : list[0], cannot: !id };
  }
  G.note = function (row) {
    if (row.kind !== 'stream' || row.choice === 'asis') return '';
    var kept = 0, made = 0, mixed = 0, cannot = [], out = [];
    row.list.forEach(function (x) {
      var c = choiceOf(row, x.part);
      if (c.cannot) cannot.push('.' + c.choice.ext); else if (c.choice.keep) kept++; else made++;
      if (c.choice.mixed) mixed++;
    });
    if (made === row.list.length) out.push(made === 1 ? 'is converted' : 'all are converted');
    else {
      var a = kept && (made || cannot.length) ? plural(kept, 'stays as it is', 'stay as they are') : '', b = made ? plural(made, 'is converted', 'are converted') : '';
      if (a || b) out.push([a, b].filter(Boolean).join(', '));
    }
    if (mixed) out.push(plural(mixed, 'is', 'are') + ' mixed down to 5.1');
    if (cannot.length) out.push(plural(cannot.length, 'cannot become .' + row.choice + ' and stays as it is', 'cannot become .' + row.choice + ' and stay as they are') + ' (' + distinct(cannot).join(', ') + ')');
    return out.join('; ');
  };

  G.free = function (used, name, isFile) {
    var dot = isFile ? name.lastIndexOf('.') : -1, n = name;
    if (dot < 1) dot = name.length;
    // folders on Windows and macOS do not tell A from a
    for (var i = 2; used['/' + n.toLowerCase()]; i++) n = name.slice(0, dot) + ' (' + i + ')' + name.slice(dot);
    used['/' + n.toLowerCase()] = true;
    return n;
  };
  G.plan = function (group, rows, names) {
    var jobs = [], most = 0, folders = {}, classes = [];
    group.files.forEach(function (f) {
      var from = jobs.length;
      rows.forEach(function (row) {
        row.list.forEach(function (x) {
          if (!row.on || x.file !== f) return;
          var c = choiceOf(row, x.part);
          classes.push(row.class);
          jobs.push({ file: f, part: Object.assign({}, x.part, { choice: c.choice.id }), title: x.part.title, note: c.cannot ? 'cannot become .' + row.choice + ': taken out as it is (.' + c.choice.ext + ')' : '' });
        });
      });
      most = Math.max(most, jobs.length - from);
    });
    classes = distinct(classes);
    var together = most === 1 ? (classes.length === 1 ? NAME[classes[0]] : 'Parts') + ' of ' + group.files.length + ' ' + group.type + ' files' : null, used = {}, dir = together, last = null;
    jobs.forEach(function (j) {
      if (!together && j.file !== last) { dir = G.free(folders, names.folder(j.file)); used = {}; last = j.file; }
      j.path = dir + '/' + G.free(used, names.name(j.file, j.part), true);
    });
    return { together: together, jobs: jobs };
  };

  root.Group = G;
})(typeof self !== 'undefined' ? self : this);
