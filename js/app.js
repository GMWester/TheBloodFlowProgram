// BloodTranslate: offline translator, dictionary, grammar reference and character chart for all
// languages, with speech. A BloodFlow module based on Universal Translator
// (https://github.com/GMWester/Universal-transator). GPL-2.0-only.
import { t, setUiLanguage, UI_LANGUAGES } from './i18n.js';
import { Languages } from './langs.js';
import { Grammar } from './grammar.js';
import { Characters } from './characters.js';
import { Packs, CONFIG } from './packs.js';
import { Dictionary } from './dictionary.js';
import { Models } from './models.js';
import { Translator } from './translator.js';
import { Speech, basicLetterIpa } from './speech.js';
import { formatBytes } from './text.js';
import { io } from './io.js';

const $ = (id) => document.getElementById(id);
/** The children of replaceChildren without optional parts that were left out (null, false). */
const kidsOf = (a) => a.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const ICON = {
  speak: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 15.5V5.8A1.8 1.8 0 0 1 6.8 4H15"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
};
const toast = (m, kind) => window.BloodFlow.toast(m, kind ? { kind } : undefined);

// ------------------------------------------------------------------ state
const ui = {
  page: 'translate', from: 'en', to: 'es', input: '',
  dictLang: 'en', dictTo: 'es', dictEdition: 'en', meaning: false, dictTab: 'wiktionary',
  grammarLang: 'en', grammarTab: 'rules', compareWith: 'de', onlyDiff: false,
  charLang: 'en', dataEdition: 'en', recent: [], locale: '',
};
let settings = { voice: 'female', speechSpeed: 1, pitch: 0, fasterTranslation: 'auto', urban: false };
const isMobile = () => !!(window.__bfApp && window.__bfApp.mobile) || matchMedia('(pointer: coarse)').matches;
const usePast = () => settings.fasterTranslation === 'on' || (settings.fasterTranslation !== 'off' && !isMobile());
let saveTimer = null;
const saveUi = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => io.set('ui', ui).catch(() => {}), 300); };
const remember = (code) => { ui.recent = [code, ...ui.recent.filter((c) => c !== code)].slice(0, 12); saveUi(); };
const lname = (code) => Languages.name(code);

// ------------------------------------------------------------------ language picker
/**
 * Lets the user choose a language. opts: { title, restrict (Set), extra: [{ code, label }],
 * current }. Resolves to the code or null.
 */
function pickLanguage(opts = {}) {
  const dlg = $('picker'), q = $('picker-q'), list = $('picker-list');
  $('picker-title').textContent = opts.title || t('chooseLanguage');
  q.placeholder = t('searchLanguage');
  q.value = '';
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); resolve(v); };
    const row = (code, sub) => h('button', { type: 'button', role: 'option', 'aria-selected': String(code === opts.current), onclick: () => finish(code) },
      h('span', {}, lname(code)), h('span', { class: 'sub' }, sub || code));
    const draw = () => {
      const s = q.value.trim();
      const found = Languages.search(s, opts.restrict);
      const kids = [];
      if (!s) {
        const rec = ui.recent.filter((c) => !opts.restrict || opts.restrict.has(c)).slice(0, 8);
        if (rec.length) kids.push(h('h4', {}, t('suggested')), rec.map((c) => row(c, Languages.autonym(c) || c)), h('h4', {}, t('chooseLanguage')));
      }
      for (const l of found.slice(0, 300)) kids.push(row(l.code, Languages.autonym(l.code) && Languages.autonym(l.code) !== lname(l.code) ? Languages.autonym(l.code) : l.code));
      if (found.length > 300) kids.push(h('p', { class: 'muted small', style: 'padding: 0.5rem 0.7rem' }, `${found.length - 300} more: type to narrow the list`));
      if (!found.length) kids.push(h('p', { class: 'empty' }, t('noLanguagesFound')));
      list.replaceChildren(...kidsOf([...kids.flat(Infinity)]));
    };
    q.oninput = draw;
    q.onkeydown = (e) => { if (e.key === 'Enter') { const b = list.querySelector('button'); if (b) { e.preventDefault(); b.click(); } } };
    dlg.onclose = () => finish(null);
    draw();
    dlg.showModal();
    q.focus();
  });
}
function langButton(code, onPick, opts = {}) {
  return h('button', { class: 'lang-btn', type: 'button', title: opts.title || t('chooseLanguage'), onclick: async () => {
    const c = await pickLanguage({ ...opts, current: code });
    if (c) { remember(c); onPick(c); }
  } }, h('span', {}, lname(code)));
}

// ------------------------------------------------------------------ pages
const pages = { translate: drawTranslate, dictionary: drawDictionary, grammar: drawGrammar, characters: drawCharacters, data: drawData };
function show(page) {
  ui.page = page;
  saveUi();
  document.querySelectorAll('.tabs [data-page]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.page === page)));
  const main = $('page');
  main.replaceChildren(...kidsOf([]));
  main.scrollTop = 0;
  pages[page](main);
}
document.querySelectorAll('.tabs [data-page]').forEach((b) => b.addEventListener('click', () => show(b.dataset.page)));
const redraw = () => { const keep = $('page').scrollTop; pages[ui.page]($('page')); $('page').scrollTop = keep; };

function speakButton(fn, label) {
  const b = h('button', { class: 'mini', type: 'button', title: label || t('speak'), 'aria-label': label || t('speak') }, icon(ICON.speak));
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await fn(); } catch (e) { toast(t('speechUnavailable'), 'error'); console.error(e); } finally { b.disabled = false; }
  });
  return b;
}
function copyButton(getText) {
  return h('button', { class: 'mini', type: 'button', title: t('copy'), 'aria-label': t('copy'), onclick: async () => {
    try { await navigator.clipboard.writeText(getText()); toast(t('copied')); } catch { toast(t('error'), 'error'); }
  } }, icon(ICON.copy));
}

/** A note with a button that downloads the dictionary of a language right here. */
function needData(lang, edition = 'en', after) {
  const p = Packs.packFor(edition, lang);
  const st = p && Packs.active.get(p.id);
  const box = h('div', { class: 'note warn' }, t('needDownload', lname(lang)), ' ');
  if (st) box.append(h('span', { class: 'muted' }, st.phase === 'unpack' ? t('unpacking') : t('downloading'), ' ', st.total ? `${Math.round((st.received / st.total) * 100)} %` : ''));
  else if (p) box.append(h('button', { class: 'bf-btn btn-s primary', onclick: async () => { Packs.install(p).then((ok) => { if (ok && after) after(); }); redraw(); } }, `${t('download')} (${formatBytes(p.size)})`));
  else box.append(h('button', { class: 'bf-btn btn-s', onclick: () => show('data') }, t('downloads')));
  return box;
}

// ------------------------------------------------------------------ translate
let translateSeq = 0;
function drawTranslate(main) {
  const input = h('textarea', { class: 'bf-input', id: 'tr-in', placeholder: t('enterText'), spellcheck: 'false', 'aria-label': t('enterText') });
  input.value = ui.input;
  const out = h('div', { class: 'output', id: 'tr-out', 'aria-live': 'polite' });
  const status = h('div', { class: 'small muted', id: 'tr-status' });
  const notes = h('div', { class: 'row', id: 'tr-notes' });
  const go = h('button', { class: 'bf-btn primary', id: 'tr-go', onclick: () => run() }, t('translateAction'));
  input.addEventListener('input', () => { ui.input = input.value; saveUi(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
  const modelLine = () => {
    const spec = Models.installedSpecs()[0];
    if (Models.loading) return [h('span', { class: 'spin' }), ' ', t('loadingModel')];
    if (Models.loadError) return h('span', { class: 'err' }, t('loadFailed', Models.loadError));
    if (Models.loaded) return t('modelReady', Models.spec(Models.loaded.id).name);
    if (spec) return t('modelReady', spec.name);
    return [t('modelMissing'), ' ', h('button', { class: 'bf-btn btn-s', onclick: () => show('data') }, t('downloadModel'))];
  };
  const drawStatus = () => { if (!status.isConnected && status.dataset.drawn) { Models.listeners.delete(drawStatus); return; } status.dataset.drawn = '1'; status.replaceChildren(...kidsOf([...[].concat(modelLine())])); };
  async function run() {
    const text = input.value;
    if (!text.trim()) return;
    const my = ++translateSeq;
    go.disabled = true;
    out.classList.add('wait');
    out.textContent = t('translating');
    notes.replaceChildren(...kidsOf([]));
    try {
      const r = await Translator.translate(text, ui.from, ui.to, { modelId: settings.model === 'auto' ? null : settings.model, usePast: usePast(), onPart: (s) => { if (my === translateSeq) { out.classList.remove('wait'); out.textContent = s; } } });
      if (my !== translateSeq) return;
      out.classList.remove('wait');
      out.textContent = r.text;
      for (const n of r.notes) {
        if (n === 'approximate') notes.append(h('div', { class: 'note' }, t('approximate'), Models.installedSpecs().length ? '' : [' ', t('modelMissing')]));
        else if (n.startsWith('missing:')) notes.append(needData(n.slice(8), 'en', () => run()));
        // (the model's name is already in the status line)
      }
    } catch (e) {
      out.classList.remove('wait');
      out.textContent = '';
      notes.replaceChildren(...kidsOf([h('div', { class: 'note warn' }, `${t('error')}: ${e.message || e}`)]));
    } finally { if (my === translateSeq) go.disabled = false; drawStatus(); }
  }
  const swap = h('button', { class: 'icon-btn swap', title: t('swap'), 'aria-label': t('swap'), onclick: () => {
    [ui.from, ui.to] = [ui.to, ui.from];
    if (out.textContent && !out.classList.contains('wait')) { input.value = out.textContent; ui.input = input.value; }
    saveUi(); drawTranslate(main);
  } }, '⇄');
  main.replaceChildren(...kidsOf([h('div', { class: 'wrap' },
    h('div', { class: 'row' },
      h('div', { class: 'row grow' }, h('span', { class: 'label' }, t('from')), langButton(ui.from, (c) => { ui.from = c; saveUi(); drawTranslate(main); })),
      swap,
      h('div', { class: 'row grow' }, h('span', { class: 'label' }, t('to')), langButton(ui.to, (c) => { ui.to = c; saveUi(); drawTranslate(main); }))),
    h('div', { class: 'panes' },
      h('div', { class: 'pane' }, input, h('div', { class: 'row' }, go, speakButton(() => Speech.speakText(ui.from, input.value)),
        h('button', { class: 'bf-btn quiet btn-s', onclick: () => { input.value = ''; ui.input = ''; out.textContent = ''; notes.replaceChildren(); saveUi(); input.focus(); } }, '×'))),
      h('div', { class: 'pane' }, out, h('div', { class: 'row' }, speakButton(() => Speech.speakText(ui.to, out.textContent)), copyButton(() => out.textContent)))),
    notes, status)]));
  drawStatus();
  Models.listeners.add(drawStatus);
  // load the model in the background so the first translation is quick
  if (Models.installedSpecs().length && !Models.loaded && !Models.loading) Models.model(settings.model === 'auto' ? null : settings.model, usePast()).then(drawStatus);
}

// ------------------------------------------------------------------ dictionary
let dictSeq = 0;
function drawDictionary(main) {
  const q = h('input', { class: 'bf-input', type: 'search', id: 'dict-q', placeholder: ui.meaning ? t('meaningSearch') : t('searchWord'), autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const sug = h('div', { class: 'suggest', hidden: true });
  const results = h('div', { class: 'wrap', id: 'dict-results', style: 'gap: 0.75rem' });
  const editions = [...new Set(Object.values(Packs.installed).filter((v) => ui.dictLang in v.langs).map((v) => v.edition))];
  if (!editions.includes(ui.dictEdition)) ui.dictEdition = editions.includes('en') || !editions.length ? 'en' : editions[0];
  const has = !!Packs.dbFor(ui.dictLang, ui.dictEdition);
  let st = null;
  async function suggest() {
    const s = q.value.trim();
    clearTimeout(st);
    if (!s || ui.meaning || !has) { sug.hidden = true; return; }
    st = setTimeout(async () => {
      const words = await Dictionary.suggest(ui.dictLang, s, ui.dictEdition, 12).catch(() => []);
      if (q.value.trim() !== s) return;
      sug.replaceChildren(...kidsOf([...words.map((w) => h('button', { type: 'button', onclick: () => { q.value = w; sug.hidden = true; search(); } }, w))]));
      sug.hidden = !words.length;
    }, 120);
  }
  async function search() {
    const s = q.value.trim(), my = ++dictSeq;
    sug.hidden = true;
    if (!s) { results.replaceChildren(...kidsOf([])); return; }
    if (ui.dictTab === 'urban') return urban(s, results);
    if (!has) { results.replaceChildren(...kidsOf([needData(ui.dictLang, ui.dictEdition, () => drawDictionary(main))])); return; }
    results.replaceChildren(...kidsOf([h('p', { class: 'muted' }, h('span', { class: 'spin' }))]));
    const list = ui.meaning ? await Dictionary.searchMeaning(ui.dictLang, s, ui.dictEdition) : await Dictionary.lookup(ui.dictLang, s, ui.dictEdition);
    if (my !== dictSeq) return;
    if (!list.length) { results.replaceChildren(...kidsOf([h('p', { class: 'empty' }, t('noResults'))])); return; }
    results.replaceChildren(...kidsOf([...list.map((e) => entryCard(e, (w) => { q.value = w; ui.meaning = false; search(); }))]));
    if (!ui.meaning && ui.dictTo !== ui.dictLang) {
      const tr = await Dictionary.translateWord(ui.dictLang, ui.dictTo, s).catch(() => []);
      if (my !== dictSeq) return;
      const card = h('section', { class: 'card' }, h('h3', {}, t('translationsTo', lname(ui.dictTo))));
      if (tr.length) {
        for (const g of tr.slice(0, 12)) {
          card.append(h('div', { class: 'trgroup', style: 'margin-bottom: 0.6rem' },
            h('div', { class: 'gl' }, [g.pos && h('span', { class: 'pos' }, g.pos), ' ', g.gloss]),
            h('div', { class: 'chips' }, g.targets.slice(0, 12).map((x) => h('span', { class: 'chip', title: [x.roman, x.tags].filter(Boolean).join(' · ') || null }, x.word, x.roman ? h('span', { class: 'muted' }, ` (${x.roman})`) : null)))));
        }
        card.append(h('p', { class: 'small muted' }, t('translationsHelp')));
      } else if (ui.dictTo !== 'en' && !Packs.dbFor(ui.dictTo)) card.append(needData(ui.dictTo, 'en', search));
      else card.append(h('p', { class: 'muted' }, t('noResults')));
      results.prepend(card);
    }
  }
  q.addEventListener('input', suggest);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } if (e.key === 'Escape') sug.hidden = true; });
  const tabs = settings.urban ? h('div', { class: 'seg', role: 'group' },
    h('button', { 'aria-pressed': String(ui.dictTab !== 'urban'), onclick: () => { ui.dictTab = 'wiktionary'; saveUi(); drawDictionary(main); } }, 'Wiktionary'),
    h('button', { 'aria-pressed': String(ui.dictTab === 'urban'), onclick: () => { ui.dictTab = 'urban'; saveUi(); drawDictionary(main); } }, t('urbanTab'))) : null;
  if (!settings.urban) ui.dictTab = 'wiktionary';
  main.replaceChildren(...kidsOf([h('div', { class: 'wrap' },
    tabs,
    ui.dictTab === 'urban' ? h('p', { class: 'small muted' }, t('urbanNote')) : h('div', { class: 'row' },
      h('span', { class: 'label' }, t('wordIn', '')), langButton(ui.dictLang, (c) => { ui.dictLang = c; saveUi(); drawDictionary(main); }),
      h('span', { class: 'label' }, '→'), langButton(ui.dictTo, (c) => { ui.dictTo = c; saveUi(); drawDictionary(main); }, { title: t('translations') }),
      editions.length > 1 ? h('label', { class: 'row small' }, t('meaningsIn'), h('select', { class: 'bf-input', style: 'width:auto', onchange: (e) => { ui.dictEdition = e.target.value; saveUi(); drawDictionary(main); } },
        editions.map((ed) => h('option', { value: ed, selected: ed === ui.dictEdition || null }, lname(ed))))) : null),
    h('div', { class: 'search-box' }, q, sug),
    ui.dictTab === 'urban' ? null : h('label', { class: 'row small' }, h('input', { type: 'checkbox', checked: ui.meaning || null, onchange: (e) => { ui.meaning = e.target.checked; saveUi(); q.placeholder = ui.meaning ? t('meaningSearch') : t('searchWord'); search(); } }), t('meaningSearch')),
    ui.dictTab !== 'urban' && !has ? needData(ui.dictLang, ui.dictEdition, () => drawDictionary(main)) : null,
    results)]));
  q.focus();
}

function entryCard(e, look) {
  const words = (list) => h('div', { class: 'chips' }, list.slice(0, 40).map((w) => h('button', { class: 'chip', onclick: () => look(w) }, w)));
  return h('section', { class: 'card entry' },
    h('div', { class: 'entry-head' }, h('span', { class: 'w', lang: e.lang }, e.word), e.pos ? h('span', { class: 'pos' }, e.pos) : null,
      speakButton(() => Speech.speakEntry(e)), copyButton(() => e.word)),
    e.ipa.length ? h('div', { class: 'row small' }, h('span', { class: 'label' }, t('pronunciation')), e.ipa.slice(0, 6).map((p) => h('span', { class: 'ipa', title: p[1] || null }, p[0], p[1] ? h('span', { class: 'muted' }, ` ${p[1]}`) : null,
      speakButton(() => Speech.speakIpa(String(p[0]).replace(/^[/[]|[/\]]$/g, '').split(/[,~]/)[0])))) ) : null,
    e.senses.length ? h('ol', { class: 'senses' }, e.senses.map((s) => h('li', {},
      s.tags.length ? h('span', { class: 'tags' }, s.tags.join(', ')) : null,
      s.formOf ? h('span', {}, s.glosses.join('; ') || '', ' ', h('button', { class: 'chip', onclick: () => look(s.formOf) }, s.formOf)) : s.glosses.join('; '),
      s.examples.slice(0, 3).map((x) => h('p', { class: 'example' }, x[0], x[2] ? h('span', { class: 'muted' }, ` (${x[2]})`) : null, x[1] ? h('span', { class: 'tr' }, ` — ${x[1]}`) : null)),
      s.synonyms.length ? h('div', { class: 'small' }, h('span', { class: 'label' }, `${t('synonyms')}: `), s.synonyms.slice(0, 10).join(', ')) : null))) : null,
    e.forms.length ? h('details', {}, h('summary', {}, `${t('forms')} (${e.forms.length})`), h('div', { class: 'forms', style: 'margin-top: 0.4rem' },
      e.forms.slice(0, 200).map((f) => h('span', {}, f[0], f[1] ? h('i', {}, ` ${f[1]}`) : null)))) : null,
    e.etymology ? h('details', {}, h('summary', {}, t('etymology')), h('p', { class: 'small' }, e.etymology)) : null,
    e.synonyms.length ? h('div', {}, h('div', { class: 'label' }, t('synonyms')), words(e.synonyms)) : null,
    e.antonyms.length ? h('div', {}, h('div', { class: 'label' }, t('antonyms')), words(e.antonyms)) : null,
    e.related.length || e.derived.length ? h('div', {}, h('div', { class: 'label' }, t('related')), words([...e.related, ...e.derived])) : null,
    null);
}

async function urban(term, results) {
  const key = term.trim().toLowerCase();
  results.replaceChildren(...kidsOf([h('p', { class: 'muted' }, h('span', { class: 'spin' }))]));
  const cache = (await io.get('urban', {})) || {};
  try {
    const r = await window.BloodFlow.net.fetch(`https://api.urbandictionary.com/v0/define?term=${encodeURIComponent(term.trim())}`);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const body = typeof r.json === 'function' ? r.json() : JSON.parse(r.body);
    delete cache[key];
    cache[key] = body.list || [];
    const keys = Object.keys(cache);
    while (keys.length > 500) delete cache[keys.shift()];
    io.set('urban', cache).catch(() => {});
  } catch {
    if (!cache[key]) { results.replaceChildren(...kidsOf([h('p', { class: 'note warn' }, t('urbanOffline'))])); return; }
  }
  const clean = (s) => String(s || '').replace(/\r/g, '').replace(/\[([^\]]+)\]/g, '$1').trim();
  const defs = cache[key].slice().sort((a, b) => (b.thumbs_up - b.thumbs_down) - (a.thumbs_up - a.thumbs_down));
  if (!defs.length) { results.replaceChildren(...kidsOf([h('p', { class: 'empty' }, t('noResults'))])); return; }
  results.replaceChildren(...kidsOf([...defs.slice(0, 20).map((d) => h('section', { class: 'card urban' },
    h('h3', {}, clean(d.word)), h('p', { class: 'def' }, clean(d.definition)), d.example ? h('p', { class: 'example' }, clean(d.example)) : null,
    h('p', { class: 'small muted' }, `👍 ${d.thumbs_up || 0} · 👎 ${d.thumbs_down || 0} · ${d.author || ''}`)))]));
}

// ------------------------------------------------------------------ grammar
function drawGrammar(main) {
  const withData = Grammar.languagesWithData();
  const head = h('div', { class: 'row' },
    langButton(ui.grammarLang, (c) => { ui.grammarLang = c; saveUi(); drawGrammar(main); }, { restrict: withData }),
    h('div', { class: 'seg', role: 'group' },
      h('button', { 'aria-pressed': String(ui.grammarTab === 'rules'), onclick: () => { ui.grammarTab = 'rules'; saveUi(); drawGrammar(main); } }, t('rules')),
      h('button', { 'aria-pressed': String(ui.grammarTab === 'compare'), onclick: () => { ui.grammarTab = 'compare'; saveUi(); drawGrammar(main); } }, t('compare'))));
  const body = h('div', { class: 'wrap', style: 'gap: 0.75rem' });
  main.replaceChildren(...kidsOf([h('div', { class: 'wrap' }, head, body, h('p', { class: 'small muted' }, t('grammarSource')))]));
  if (ui.grammarTab === 'compare') {
    head.append(h('span', { class: 'label' }, '↔'), langButton(ui.compareWith, (c) => { ui.compareWith = c; saveUi(); drawGrammar(main); }, { restrict: withData }),
      h('label', { class: 'row small' }, h('input', { type: 'checkbox', checked: ui.onlyDiff || null, onchange: (e) => { ui.onlyDiff = e.target.checked; saveUi(); drawGrammar(main); } }), t('onlyDifferences')));
    const rows = Grammar.compare(ui.grammarLang, ui.compareWith).filter((c) => !ui.onlyDiff || c.differs);
    if (!rows.length) { body.append(h('p', { class: 'empty' }, t('noGrammarData'))); return; }
    body.append(h('section', { class: 'card', style: 'overflow-x: auto' }, h('table', { class: 'cmp' },
      h('thead', {}, h('tr', {}, h('th', {}, t('rules')), h('th', {}, lname(ui.grammarLang)), h('th', {}, lname(ui.compareWith)), h('th', {}, ''))),
      h('tbody', {}, rows.map((c) => h('tr', { class: c.differs ? 'diff' : '' }, h('td', {}, c.param.name), h('td', {}, c.a ? c.a.valueText : '—'), h('td', {}, c.b ? c.b.valueText : '—'),
        h('td', {}, c.differs ? h('span', { class: 'badge diff' }, t('different')) : c.same ? h('span', { class: 'badge' }, t('same')) : '')))))));
    return;
  }
  const rules = Grammar.rules(ui.grammarLang);
  if (!rules.length) { body.append(h('p', { class: 'empty' }, t('noGrammarData'))); return; }
  const byGroup = new Map();
  for (const r of rules) { const g = r.param.group || 'other'; if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g).push(r); }
  const title = (g) => ({ sentence: t('sentenceStructure'), word: t('wordStructure') }[g] || Grammar.groups[g] || g.replace(/^./, (c) => c.toUpperCase()));
  for (const [g, list] of byGroup) {
    body.append(h('section', { class: 'card' }, h('h3', {}, `${title(g)} (${list.length})`), list.map((r) => {
      const d = h('details', { class: 'rule' }, h('summary', {}, h('span', { class: 'rn' }, r.param.name), h('span', { class: 'rv' }, r.valueText), h('span', { class: 'badge' }, r.param.source === 'grambank' ? 'Grambank' : `WALS ${r.param.id}`)));
      d.addEventListener('toggle', async () => {
        if (!d.open || d.dataset.filled) return;
        d.dataset.filled = '1';
        const doc = r.param.doc ? await Grammar.doc(r.param.doc).catch(() => null) : null;
        d.append(
          doc && doc.text ? h('div', { class: 'doc' }, doc.text) : null,
          doc && doc.url ? h('p', { class: 'small' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.BloodFlow.openUrl(doc.url); } }, doc.title || doc.url), doc.author ? ` · ${doc.author}` : '') : null,
          r.examples.length ? h('div', {}, h('div', { class: 'label' }, t('exampleSentences')), r.examples.slice(0, 5).map((x) => h('p', { class: 'example' }, x.text, x.analyzed ? h('div', { class: 'muted' }, x.analyzed) : null, x.gloss ? h('div', { class: 'small muted' }, x.gloss) : null, x.translation ? h('div', { class: 'tr' }, `‘${x.translation}’`) : null))) : null,
          Object.keys(r.param.codes).length ? h('details', {}, h('summary', { class: 'small' }, t('codesTitle')), h('ul', { class: 'small' }, Object.entries(r.param.codes).map(([k, v]) => h('li', {}, k === r.value ? h('b', {}, v) : v)))) : null);
      });
      return d;
    })));
  }
}

// ------------------------------------------------------------------ characters
function charGrid(chars, lang) {
  const grid = h('div', { class: 'charset', lang });
  let shown = 0;
  const more = h('button', { class: 'bf-btn btn-s', style: 'margin-top: 0.5rem' }, t('more'));
  const add = () => {
    const frag = document.createDocumentFragment();
    for (const c of chars.slice(shown, shown + 1500)) frag.append(h('button', { type: 'button', title: `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`, onclick: () => charInfo(c, lang) }, c));
    shown += 1500;
    grid.append(frag);
    more.hidden = shown >= chars.length;
  };
  more.addEventListener('click', add);
  add();
  return [grid, more];
}
async function charInfo(c, lang) {
  const d = $('charinfo');
  const cps = [...c].map((x) => x.codePointAt(0));
  const name = cps.length === 1 ? await Characters.charName(cps[0]) : null;
  d.replaceChildren(...kidsOf([h('form', { method: 'dialog', class: 'picker-head' }, h('h2', {}, t('characterInfo')), h('button', { class: 'icon-btn', value: 'close', 'aria-label': t('cancel') }, '×')),
    h('div', { class: 'big-char', lang }, c),
    h('p', {}, h('span', { class: 'label' }, `${t('codePoint')}: `), cps.map((x) => `U+${x.toString(16).toUpperCase().padStart(4, '0')}`).join(' ')),
    name ? h('p', {}, h('span', { class: 'label' }, `${t('name')}: `), name) : null,
    h('div', { class: 'row' }, speakButton(async () => { const ipa = (await Dictionary.ipaFor(lang, c).catch(() => null)) || basicLetterIpa(c); if (ipa) await Speech.speakIpa(ipa); }), copyButton(() => c))]));
  d.showModal();
}
async function drawCharacters(main) {
  const l = Languages.get(ui.charLang);
  let packChars = null;
  if (Packs.dbFor(ui.charLang)) packChars = (await Dictionary.langInfo(ui.charLang).catch(() => ({}))).chars;
  const groups = Characters.groupsFor(ui.charLang, packChars);
  const scripts = Characters.scriptsFor(l);
  main.replaceChildren(...kidsOf([h('div', { class: 'wrap' },
    h('div', { class: 'row' }, langButton(ui.charLang, (c) => { ui.charLang = c; saveUi(); drawCharacters(main); }), l && l.scripts.length ? h('span', { class: 'small muted' }, l.scripts.join(', ')) : null),
    groups.map((g) => h('section', { class: 'card' }, h('h3', {}, g.title), charGrid(g.chars, ui.charLang))),
    scripts.map((s) => {
      const d = h('details', { class: 'card' }, h('summary', {}, `${t('scriptChars', s.name)} (${s.count.toLocaleString()})`));
      d.addEventListener('toggle', () => {
        if (!d.open || d.dataset.filled) return;
        d.dataset.filled = '1';
        const chars = [];
        for (const [a, b] of s.ranges) for (let x = a; x <= b && chars.length < 200000; x++) chars.push(String.fromCodePoint(x));
        d.append(h('div', { style: 'margin-top: 0.75rem' }, charGrid(chars, ui.charLang)));
      });
      return d;
    }),
    !groups.length && !scripts.length ? h('p', { class: 'empty' }, t('noResults')) : null,
    h('p', { class: 'small muted' }, `Unicode ${Characters.unicodeVersion} · CLDR`))]));
}

// ------------------------------------------------------------------ offline data
const selected = new Set();
let dataFilter = '';
function drawData(main) {
  const ed = ui.dataEdition;
  const list = Packs.manifests.get(ed) || [];
  const q = h('input', { class: 'bf-input', type: 'search', placeholder: t('searchLanguage'), value: dataFilter, oninput: (e) => { dataFilter = e.target.value; drawList(); } });
  const listBox = h('div', { class: 'packs' });
  const summary = h('div', { class: 'row' });
  const bulk = h('div', {});
  const suggestedLangs = new Set(['en', Languages.resolveLocale(ui.locale || navigator.language || 'en'), (navigator.language || 'en').split('-')[0], ...ui.recent.slice(0, 4)]);
  function packLabel(p) {
    const codes = Object.keys(p.langs);
    if (codes.length === 1) return lname(codes[0]);
    return `${codes.slice(0, 3).map(lname).join(', ')}…`;
  }
  function packRow(p) {
    const st = Packs.active.get(p.id), inst = Packs.isInstalled(p.id), upd = Packs.isOutdated(p), fail = Packs.failed.get(p.id);
    const codes = Object.keys(p.langs);
    const entries = codes.reduce((n, c) => n + (p.entries[c] || 0), 0);
    const box = h('input', { type: 'checkbox', 'aria-label': packLabel(p), checked: selected.has(p.id) || null, disabled: (inst && !upd) || !!st || null, onchange: (e) => { if (e.target.checked) selected.add(p.id); else selected.delete(p.id); drawSummary(); } });
    const right = st ? h('button', { class: 'bf-btn btn-s quiet', onclick: () => Packs.cancel(p.id) }, t('cancel'))
      : inst ? h('div', { class: 'row' }, upd ? h('button', { class: 'bf-btn btn-s', onclick: () => Packs.install(p) }, t('updateAllShort')) : h('span', { class: 'ok small' }, t('installed')),
        h('button', { class: 'bf-btn btn-s quiet', onclick: async () => { if (confirm(t('deleteConfirm', packLabel(p)))) await Packs.remove(p.id); } }, t('remove')))
      : h('button', { class: 'bf-btn btn-s', onclick: () => Packs.install(p) }, t('download'));
    return h('div', { class: 'pack' }, box,
      h('div', {}, h('div', {}, packLabel(p)),
        h('div', { class: 'meta' }, [`${entries.toLocaleString()} ${t('entries')}`, formatBytes(p.size), codes.length > 1 ? t('sharedPack', codes.length) : null, upd ? t('packUpdate') : null].filter(Boolean).join(' · ')),
        st ? [h('div', { class: 'meta' }, st.phase === 'unpack' ? t('unpacking') : t('downloading'), st.total ? ` ${Math.round((st.received / st.total) * 100)} %` : ''), h('div', { class: 'bar' }, h('i', { style: `width:${st.total ? Math.round((st.received / st.total) * 100) : 0}%` }))] : null,
        fail ? h('div', { class: 'meta err' }, fail) : null),
      right);
  }
  function filtered() {
    const f = dataFilter.trim();
    if (!f) return list.slice().sort((a, b) => (suggestedLangs.has(Object.keys(b.langs)[0]) - suggestedLangs.has(Object.keys(a.langs)[0])) || packLabel(a).localeCompare(packLabel(b)));
    const hits = new Set(Languages.search(f).map((l) => l.code));
    return list.filter((p) => Object.keys(p.langs).some((c) => hits.has(c)));
  }
  function drawList() {
    const items = filtered();
    listBox.replaceChildren(...kidsOf([...(items.length ? items.slice(0, 400).map(packRow) : [h('p', { class: 'empty' }, list.length ? t('noLanguagesFound') : t('noDataYet'))])]));
  }
  function drawSummary() {
    const sel = list.filter((p) => selected.has(p.id));
    const size = sel.reduce((n, p) => n + p.size, 0);
    const outdated = Packs.outdated(ed);
    summary.replaceChildren(...kidsOf([
      h('button', { class: 'bf-btn btn-s', onclick: () => { for (const p of list) if (suggestedLangs.has(Object.keys(p.langs)[0]) && !Packs.isInstalled(p.id)) selected.add(p.id); drawList(); drawSummary(); } }, t('suggested')),
      h('button', { class: 'bf-btn btn-s', onclick: () => { for (const p of filtered()) if (!Packs.isInstalled(p.id)) selected.add(p.id); drawList(); drawSummary(); } }, t('selectShown')),
      h('button', { class: 'bf-btn btn-s quiet', onclick: () => { selected.clear(); drawList(); drawSummary(); } }, t('clearSelection')),
      h('span', { class: 'small muted grow' }, t('selectedSummary', sel.length, formatBytes(size))),
      outdated.length ? h('button', { class: 'bf-btn btn-s', onclick: () => Packs.installAll(outdated) }, t('updateAll', outdated.length)) : null,
      h('button', { class: 'bf-btn primary', disabled: !sel.length || null, onclick: () => { const s = sel.slice(); selected.clear(); Packs.installAll(s); drawSummary(); } }, t('downloadSelected'))]));
    const b = Packs.bulk;
    bulk.replaceChildren(...kidsOf([...(b && (b.running || b.failed) ? [h('div', { class: 'row small' }, t('bulkProgress', b.done, b.total), b.failed ? h('span', { class: 'err' }, ` · ${t('bulkFailed', b.failed)}`) : null,
      b.running ? h('button', { class: 'bf-btn btn-s quiet', onclick: () => Packs.cancelAll() }, t('cancel')) : null)] : [])]));
  }
  const models = h('div', { class: 'wrap', style: 'gap: 0.75rem' });
  function drawModels() {
    models.replaceChildren(...kidsOf([...Models.specs.map((s) => {
      const a = Models.active && Models.active.id === s.id ? Models.active : null, inst = Models.isInstalled(s);
      const pct = a ? Math.round(((a.done + (a.total ? a.received / a.total : 0)) / a.roles.length) * 100) : 0;
      return h('div', { class: 'pack', style: 'grid-template-columns: 1fr auto' },
        h('div', {}, h('div', {}, s.name), h('div', { class: 'meta' }, `${t('license')}: ${s.license} · ${t('modelSize', formatBytes(s.approxSizeMB * 1024 * 1024))}`),
          a ? [h('div', { class: 'meta' }, t('modelDownloading', a.role || ''), ` ${pct} %`), h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` }))] : null,
          !a && Models.lastError && !inst ? h('div', { class: 'meta err' }, Models.lastError) : null),
        a ? h('button', { class: 'bf-btn btn-s quiet', onclick: () => Models.cancel() }, t('cancel'))
          : inst ? h('div', { class: 'row' }, h('span', { class: 'ok small' }, t('installed')), h('button', { class: 'bf-btn btn-s quiet', onclick: async () => { if (confirm(t('deleteConfirm', s.name))) await Models.remove(s); } }, t('deleteModel')))
          : h('button', { class: 'bf-btn btn-s', disabled: !!Models.active || null, onclick: () => Models.download(s) }, t('downloadModel')));
    })]));
  }
  const usage = h('p', { class: 'small muted' });
  io.usage().then((u) => { const n = typeof u === 'number' ? u : u && (u.bytes ?? u.used ?? u.size); if (n) usage.textContent = t('freeSpace', formatBytes(n)); }).catch(() => {});
  main.replaceChildren(...kidsOf([h('div', { class: 'wrap' },
    h('section', { class: 'card' }, h('h3', {}, t('translationModel')), h('p', { class: 'small muted' }, t('modelMissing')), models),
    h('section', { class: 'card' }, h('h3', {}, t('wikiPacks')), h('p', { class: 'small muted' }, t('wikiPacksHelp')),
      h('div', { class: 'row', style: 'margin-bottom: 0.6rem' }, h('label', { class: 'row small' }, t('meaningsIn'),
        h('select', { class: 'bf-input', style: 'width:auto', onchange: (e) => { ui.dataEdition = e.target.value; selected.clear(); saveUi(); drawData(main); refreshEdition(e.target.value); } },
          CONFIG.editions.map((x) => h('option', { value: x, selected: x === ed || null }, lname(x))))),
        h('button', { class: 'bf-btn btn-s quiet', onclick: () => refreshEdition(ed, true) }, t('refresh'))),
      q, h('div', { class: 'sticky-actions' }, summary, bulk), listBox),
    usage,
    h('p', { class: 'small muted' }, t('sources'), ': Wiktionary (CC BY-SA 4.0) via kaikki.org, WALS, Grambank, Glottolog (CC BY 4.0), Unicode CLDR. Data from Universal Translator (github.com/GMWester/Universal-transator).'))]));
  drawList(); drawSummary(); drawModels();
  const onChange = () => { if (!listBox.isConnected) { Packs.listeners.delete(onChange); return; } drawList(); drawSummary(); };
  const onModels = () => { if (!models.isConnected) { Models.listeners.delete(onModels); return; } drawModels(); };
  Packs.listeners.add(onChange);
  Models.listeners.add(onModels);
  if (!list.length) refreshEdition(ed);
}
const refreshing = new Set();
async function refreshEdition(ed, loud) {
  if (refreshing.has(ed)) return;
  refreshing.add(ed);
  try { await Packs.refresh(ed); if (ui.page === 'data' && ui.dataEdition === ed) drawData($('page')); } catch (e) { if (loud || !(Packs.manifests.get(ed) || []).length) toast(t('noDataYet'), 'error'); } finally { refreshing.delete(ed); }
}

// ------------------------------------------------------------------ start
function applyUiText() {
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
  document.querySelectorAll('.tabs [data-page]').forEach((b) => { b.title = b.querySelector('[data-t]').textContent; });
  document.documentElement.lang = Languages.locale;
}
async function readSettings() {
  try { settings = Object.assign(settings, await window.BloodFlow.settings.all()); } catch {}
  Speech.settings = { voice: settings.voice, speed: +settings.speechSpeed || 1, pitch: +settings.pitch || 0 };
}

(async function start() {
  const ready = await window.BloodFlow.ready();
  window.__bfApp = window.BloodFlow.inApp ? await window.BloodFlow.app().catch(() => null) : null;
  Object.assign(ui, (await io.get('ui', {})) || {});
  await readSettings();
  if (window.BloodFlow.settings.onChange) window.BloodFlow.settings.onChange(async () => { await readSettings(); if (Models.loaded && Models.loaded.past !== usePast()) await Models.unload(); redraw(); });
  const loc = ui.locale || navigator.language || 'en';
  await Languages.init(loc);
  setUiLanguage(UI_LANGUAGES.includes(Languages.locale) ? Languages.locale : Languages.locale.split('-')[0]);
  if (!ui.recent.length) { const base = Languages.locale.split('-')[0]; ui.recent = [...new Set(['en', base, 'es', 'fr', 'de'])]; ui.to = base !== 'en' ? base : 'es'; }
  await Promise.all([Grammar.init(), Characters.init(), Packs.init(), Models.init()]);
  applyUiText();
  $('settings-btn').addEventListener('click', () => window.BloodFlow.settings.open());
  $('locale-btn').addEventListener('click', async () => {
    const dlg = $('picker'), q = $('picker-q'), list = $('picker-list');
    $('picker-title').textContent = t('appLanguage');
    q.placeholder = t('searchLanguage');
    q.value = '';
    const draw = () => {
      const f = q.value.trim().toLowerCase();
      list.replaceChildren(...kidsOf([h('p', { class: 'small muted', style: 'padding: 0 0.7rem' }, t('appLanguageHelp')),
        ...Languages.uiLocales.filter((u) => !f || u.ownName.toLowerCase().includes(f) || u.code.startsWith(f) || lname(u.code).toLowerCase().includes(f)).map((u) =>
          h('button', { type: 'button', 'aria-selected': String(u.code === Languages.locale), onclick: async () => {
            dlg.close();
            ui.locale = u.code; saveUi();
            await Languages.setLocale(u.code);
            setUiLanguage(UI_LANGUAGES.includes(u.code) ? u.code : u.code.split('-')[0]);
            applyUiText();
            show(ui.page);
          } }, h('span', {}, u.ownName), h('span', { class: 'sub' }, lname(u.code))))]));
    };
    q.oninput = draw;
    q.onkeydown = null;
    dlg.onclose = null;
    draw();
    dlg.showModal();
    q.focus();
  });
  window.BloodFlow.setTitle('BloodTranslate');
  // first start: no dictionaries and no model yet
  if (!Object.keys(Packs.installed).length && !Models.installedSpecs().length && !ui.welcomed) { ui.welcomed = true; saveUi(); ui.page = 'data'; }
  show(pages[ui.page] ? ui.page : 'translate');
  window.__bloodtranslate = { ui, Packs, Models, Dictionary, Translator, Speech, Languages, Grammar, Characters, show, ready };
})();
