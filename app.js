// BloodNotes — notes module for The BloodFlow Program. GPL-2.0-only.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const $ = (id) => document.getElementById(id);
  const app = $('app'), list = $('list'), search = $('search'), text = $('text');
  const editor = $('editor'), empty = $('empty'), saved = $('saved'), pinBtn = $('pin');

  /** @type {{id:string,text:string,pinned:boolean,created:number,updated:number}[]} */
  let notes = await BloodFlow.storage.get('notes', []);
  let currentId = await BloodFlow.storage.get('current', null);
  let saveTimer = null;
  let settings = await BloodFlow.settings.all();
  function applySettings() {
    text.style.fontSize = `${settings.textSize || 16}px`;
    text.style.fontFamily = settings.monospace ? 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace' : '';
  }
  BloodFlow.settings.onChange((s) => { settings = s; applySettings(); renderList(); });
  applySettings();
  // Other views (the widget) may edit storage too; keep in step.
  BloodFlow.storage.onChange((c) => { if (c.key === 'notes' && document.activeElement !== text) { notes = c.value || []; renderList(); renderEditor(); } });

  // Keeps the Android home-screen widget in step (no-op on other platforms).
  function pushWidget() {
    const n = notes.slice().sort((a, b) => (b.pinned - a.pinned) || (b.updated - a.updated))[0];
    BloodFlow.widgets.update('pinned', n
      ? { title: n.pinned ? 'Pinned note' : 'Latest note', value: title(n), subtitle: snippet(n) }
      : { title: 'BloodNotes', value: 'No notes yet', subtitle: 'Tap to write one' });
  }

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const title = (n) => (n.text.split('\n').find((l) => l.trim()) || 'Empty note').trim().slice(0, 80);
  const snippet = (n) => n.text.split('\n').filter((l) => l.trim()).slice(1).join(' ').slice(0, 120);
  const when = (t) => {
    const d = new Date(t), now = new Date();
    return d.toDateString() === now.toDateString()
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  };
  const current = () => notes.find((n) => n.id === currentId) || null;
  const sorted = () => notes.slice().sort((a, b) => {
    if (b.pinned !== a.pinned) return b.pinned - a.pinned;
    if (settings.sort === 'title') return title(a).localeCompare(title(b));
    if (settings.sort === 'created') return b.created - a.created;
    return b.updated - a.updated;
  });

  function persist() {
    clearTimeout(saveTimer);
    saved.textContent = 'Saving';
    saveTimer = setTimeout(async () => {
      await BloodFlow.storage.set('notes', notes);
      saved.textContent = 'Saved';
      pushWidget();
    }, 350);
  }

  function renderList() {
    const q = search.value.trim().toLowerCase();
    const items = sorted().filter((n) => !q || n.text.toLowerCase().includes(q));
    list.replaceChildren();
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = q ? 'No note matches your search.' : 'No notes yet. Choose New note to write one.';
      list.append(li);
    }
    for (const n of items) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.setAttribute('aria-current', String(n.id === currentId));
      const t = document.createElement('span');
      t.className = 't';
      if (n.pinned) {
        const p = document.createElement('span');
        p.className = 'pin';
        p.textContent = 'Pinned';
        t.append(p);
      }
      t.append(title(n));
      const s = document.createElement('span');
      s.className = 's';
      s.textContent = `${when(n.updated)}  ${snippet(n)}`;
      b.append(t, s);
      b.addEventListener('click', () => open(n.id));
      li.append(b);
      list.append(li);
    }
    $('count').textContent = notes.length === 1 ? '1 note' : `${notes.length} notes`;
  }

  function renderEditor() {
    const n = current();
    editor.hidden = !n;
    empty.hidden = !!n;
    if (!n) { app.dataset.view = 'list'; return; }
    if (text.value !== n.text) text.value = n.text;
    pinBtn.textContent = n.pinned ? 'Unpin' : 'Pin';
    pinBtn.setAttribute('aria-pressed', String(n.pinned));
    saved.textContent = 'Saved ' + when(n.updated);
  }

  function open(id) {
    currentId = id;
    BloodFlow.storage.set('current', id);
    app.dataset.view = 'editor';
    renderList();
    renderEditor();
    text.focus();
  }

  $('new').addEventListener('click', () => {
    const n = { id: uid(), text: '', pinned: false, created: Date.now(), updated: Date.now() };
    notes.push(n);
    persist();
    search.value = '';
    open(n.id);
  });
  text.addEventListener('input', () => {
    const n = current();
    if (!n) return;
    n.text = text.value;
    n.updated = Date.now();
    persist();
    renderList();
  });
  pinBtn.addEventListener('click', () => {
    const n = current();
    if (!n) return;
    n.pinned = !n.pinned;
    persist();
    renderList();
    renderEditor();
  });
  $('delete').addEventListener('click', () => {
    const n = current();
    if (!n) return;
    if (n.text.trim() && settings.confirmDelete !== false && !confirm(`Delete "${title(n)}"?`)) return;
    notes = notes.filter((x) => x.id !== n.id);
    currentId = null;
    BloodFlow.storage.set('current', null);
    persist();
    renderList();
    renderEditor();
    BloodFlow.toast('Note deleted');
  });
  $('back').addEventListener('click', () => { app.dataset.view = 'list'; renderList(); });
  search.addEventListener('input', renderList);
  $('export').addEventListener('click', () => {
    if (!notes.length) return BloodFlow.toast('There are no notes to export');
    const body = sorted().map((n) => `${n.text.trim()}\n\n---\n`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    a.download = `bloodnotes-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); $('new').click(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); search.focus(); }
  });

  if (currentId && !current()) currentId = null;
  renderList();
  renderEditor();
  if (current() && window.innerWidth > 700) app.dataset.view = 'editor';
  else app.dataset.view = 'list';
})();
