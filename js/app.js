// BloodUnits: convert between every unit (lengths to radiation doses, SI prefixes, US, imperial,
// historical and regional units, compound units) and every currency, with exchange rates that
// update themselves whenever the device is online. GPL-2.0-only.
import { categories, categoryById, findUnits, parseUnit, parseQuantity, parseConversion, convert, compatible, fmt, fmtOpts, plain } from './units.js';
import { Currency, POPULAR, METALS, isIso } from './currency.js';

const $ = (id) => document.getElementById(id);
/** The children of replaceChildren without optional parts that were left out (null, false). */
const kidsOf = (a) => a.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const BF = () => window.BloodFlow;
/** replaceChildren without the null and false entries of optional parts. */
const fill = (el, ...kids) => el.replaceChildren(...kidsOf([...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)]));
const CUR = 'currency';
const DEFAULT_PAIRS = {
  length: ['m', 'ft'], area: ['m²', 'ft²'], volume: ['L', 'gal'], mass: ['kg', 'lb'], time: ['h', 'min'], temperature: ['°C', '°F'],
  speed: ['km/h', 'mph'], acceleration: ['m/s²', 'g₀'], force: ['N', 'lbf'], pressure: ['bar', 'psi'], energy: ['kWh', 'kcal'], power: ['kW', 'hp'],
  torque: ['N·m', 'lbf·ft'], frequency: ['Hz', 'rpm'], angular: ['rad/s', 'rev/min'], angle: ['°', 'rad'], solid: ['sr', 'deg²'], data: ['GB', 'GiB'],
  datarate: ['Mbit/s', 'MB/s'], fuel: ['L/100km', 'mpg'], density: ['kg/m³', 'g/cm³'], flow: ['L/min', 'gpm'], massflow: ['kg/h', 'lb/h'],
  current: ['A', 'mA'], voltage: ['V', 'kV'], resistance: ['Ω', 'kΩ'], conductance: ['S', 'mS'], charge: ['mAh', 'C'], capacitance: ['µF', 'nF'],
  inductance: ['mH', 'µH'], flux: ['Wb', 'Mx'], fluxdensity: ['T', 'Gs'], fieldstrength: ['A/m', 'Oe'], luminous: ['cd', 'HK'], lumflux: ['lm', 'cd·sr'],
  illuminance: ['lx', 'fc'], luminance: ['cd/m²', 'fL'], radioactivity: ['Bq', 'Ci'], dose: ['Sv', 'rem'], exposure: ['C/kg', 'R'], amount: ['mol', 'mmol'],
  molarity: ['M', 'mM'], viscosity: ['Pa·s', 'cP'], kinvisc: ['m²/s', 'cSt'], momentum: ['N·s', 'lbf·s'], surfacetension: ['N/m', 'dyn/cm'], wavenumber: ['1/m', '1/cm'],
};
const CURRENCY_WORDS = { dollar: 'USD', dollars: 'USD', usd: 'USD', euro: 'EUR', euros: 'EUR', yen: 'JPY', yuan: 'CNY', renminbi: 'CNY', rupee: 'INR', rupees: 'INR', ruble: 'RUB', rubles: 'RUB', rouble: 'RUB', franc: 'CHF', francs: 'CHF', won: 'KRW', lira: 'TRY', baht: 'THB', peso: 'MXN', pesos: 'MXN', real: 'BRL', reais: 'BRL', krona: 'SEK', kronor: 'SEK', krone: 'NOK', kroner: 'NOK', zloty: 'PLN', rand: 'ZAR', bitcoin: 'BTC', bitcoins: 'BTC', ether: 'ETH', ethereum: 'ETH', gold: 'XAU', silver: 'XAG', sterling: 'GBP', quid: 'GBP' };
const CURRENCY_SIGNS = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₽': 'RUB', '₩': 'KRW', '₺': 'TRY', '฿': 'THB', '₿': 'BTC', '₪': 'ILS', '₫': 'VND', '₴': 'UAH', '₦': 'NGN', 'R$': 'BRL', 'zł': 'PLN', 'kr': 'SEK', 'Fr': 'CHF', 'CHF': 'CHF' };

let settings = { digits: 10, grouping: true, refreshMinutes: 15 };
const ui = { cat: 'length', pairs: {}, a: '1', recent: [] };
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => BF().storage.set('ui', ui).catch(() => {}), 300); };
const locale = () => fmtOpts.locale || navigator.language;

// ------------------------------------------------------------------ units of the current category
const unitOf = (cat, sym) => (cat === CUR ? sym : categoryById.get(cat).units.find((u) => u.sym === sym) || findUnits(sym).find((u) => u.cat === cat) || null);
function pair() {
  const p = ui.pairs[ui.cat] || (ui.cat === CUR ? [Currency.localCurrency(locale()), Currency.localCurrency(locale()) === 'EUR' ? 'USD' : 'EUR'] : DEFAULT_PAIRS[ui.cat]);
  const a = unitOf(ui.cat, p[0]) || (ui.cat === CUR ? 'USD' : categoryById.get(ui.cat).units[0]);
  const b = unitOf(ui.cat, p[1]) || (ui.cat === CUR ? 'EUR' : categoryById.get(ui.cat).units[1] || categoryById.get(ui.cat).units[0]);
  return [a, b];
}
const label = (u) => (ui.cat === CUR ? `${u} · ${Currency.name(u, locale())}` : `${u.sym} · ${u.name}`);
const symOf = (u) => (typeof u === 'string' ? u : u.sym);

function money(v, code) {
  if (!Number.isFinite(v)) return '—';
  if (isIso(code)) {
    try {
      // the currency's own decimals (2 for USD, 0 for JPY), more for amounts below 1
      const d = new Intl.NumberFormat(locale(), { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
      const a = Math.abs(v), max = a >= 1 || a === 0 ? d : a >= 0.01 ? Math.max(d, 4) : Math.max(d, 8);
      return new Intl.NumberFormat(locale(), { style: 'currency', currency: code, minimumFractionDigits: Math.min(d, max), maximumFractionDigits: max }).format(v);
    } catch {}
  }
  return `${fmt(v, Math.max(settings.digits, 8))} ${code}`;
}
const conv = (v, a, b) => (ui.cat === CUR ? Currency.convert(v, a, b) : convert(v, a, b));
const show = (v, u) => (ui.cat === CUR ? money(v, u) : fmt(v));

/** A plain number from a field: "1.5", "1,5", "3/4", "1 1/2", "2e3". */
function parseInput(s) {
  const q = parseQuantity(String(s).trim());
  return q && q.unit == null && Number.isFinite(q.value) ? q.value : NaN;
}

// ------------------------------------------------------------------ drawing
function drawCats() {
  const list = [...categories.map((c) => [c.id, c.name]), [CUR, 'Currency']];
  const order = ['length', 'mass', 'temperature', 'volume', 'area', 'speed', CUR, 'time', 'data', 'energy', 'power', 'pressure', 'fuel'];
  list.sort((a, b) => ((order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99)));
  $('cats').replaceChildren(...kidsOf([...list.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(id === ui.cat), onclick: () => setCat(id) }, name))]));
  const btn = $('cats').querySelector('[aria-pressed="true"]');
  if (btn) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function setCat(id) {
  ui.cat = id;
  save();
  drawCats();
  drawConv('a');
}

let lastEdited = 'a';
function drawConv(from = lastEdited) {
  const [a, b] = pair();
  $('a-unit').replaceChildren(...kidsOf([h('span', {}, label(a))]));
  $('b-unit').replaceChildren(...kidsOf([h('span', {}, label(b))]));
  $('a-unit').title = label(a);
  $('b-unit').title = label(b);
  if (from === 'a') {
    if (document.activeElement !== $('a-val')) $('a-val').value = ui.a;
    const v = parseInput($('a-val').value);
    $('b-val').value = Number.isFinite(v) ? plainShow(conv(v, a, b), b) : '';
  } else {
    const v = parseInput($('b-val').value);
    const back = Number.isFinite(v) ? conv(v, b, a) : NaN;
    $('a-val').value = Number.isFinite(back) ? plainShow(back, a) : '';
    ui.a = $('a-val').value;
    save();
  }
  const one = conv(1, a, b);
  $('formula').textContent = ui.cat === CUR ? `1 ${a} = ${money(one, b)}  ·  1 ${b} = ${money(conv(1, b, a), a)}`
    : a.affine || b.affine ? formulaAffine(a, b) : `1 ${a.sym} = ${fmt(one)} ${b.sym}  ·  1 ${b.sym} = ${fmt(conv(1, b, a))} ${a.sym}`;
  drawRates();
  drawAll();
}
function formulaAffine(a, b) {
  const k = conv(1, a, b) - conv(0, a, b), c = conv(0, a, b);
  return `${b.sym} = ${a.sym} × ${fmt(k)}${c ? ` ${c < 0 ? '−' : '+'} ${fmt(Math.abs(c))}` : ''}`;
}
/** A converted value for the input field: readable, not grouped, enough digits. */
function plainShow(v, u) {
  if (!Number.isFinite(v)) return '';
  if (ui.cat === CUR) return String(+v.toPrecision(Math.max(settings.digits, Math.abs(v) < 1 ? 8 : 10)));
  const a = Math.abs(v);
  if (v !== 0 && (a >= 1e15 || a < 1e-6)) return v.toExponential(Math.max(0, settings.digits - 1)).replace(/\.?0+e/, 'e');
  return String(+v.toPrecision(settings.digits));
}

function drawAll() {
  const [a, b] = pair();
  const v = parseInput($('a-val').value);
  const f = $('filter').value.trim().toLowerCase();
  const rows = [];
  if (ui.cat === CUR) {
    $('all-title').textContent = `${Number.isFinite(v) ? money(v, a) : a} in other currencies`;
    const codes = [...new Set([...POPULAR.filter((c) => Currency.has(c)), ...Currency.codes()])];
    for (const c of codes) {
      if (c === a) continue;
      const name = Currency.name(c, locale());
      if (f && !c.toLowerCase().includes(f) && !name.toLowerCase().includes(f)) continue;
      rows.push(h('tr', { class: c === b ? 'sel' : '', onclick: () => { ui.pairs[CUR] = [a, c]; save(); drawConv('a'); } },
        h('td', { class: 'u' }, c, h('small', {}, name)), h('td', { class: 'v' }, Number.isFinite(v) ? money(Currency.convert(v, a, c), c) : '')));
      if (rows.length > 400) break;
    }
  } else {
    const cat = categoryById.get(ui.cat);
    $('all-title').textContent = `${Number.isFinite(v) ? fmt(v) : ''} ${a.sym} in ${cat.name.toLowerCase()} units`;
    for (const u of cat.units) {
      if (u === a) continue;
      const hay = `${u.sym} ${u.name} ${u.aka.join(' ')}`.toLowerCase();
      if (f && !hay.includes(f)) continue;
      let val = '';
      try { val = Number.isFinite(v) ? fmt(convert(v, a, u)) : ''; } catch { val = '—'; }
      rows.push(h('tr', { class: u === b ? 'sel' : '', title: u.note || null, onclick: () => { ui.pairs[ui.cat] = [a.sym, u.sym]; save(); drawConv('a'); } },
        h('td', { class: 'u' }, u.sym, h('small', {}, u.name)), h('td', { class: 'v' }, val)));
    }
  }
  $('all').replaceChildren(...kidsOf([h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { class: 'muted' }, 'Nothing matches the filter.')))]));
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 1.5) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' });
}
function drawRates() {
  const box = $('rates');
  if (ui.cat !== CUR) { box.hidden = true; return; }
  box.hidden = false;
  const [a, b] = pair();
  const age = Currency.ageOf(a, b);
  const live = age.sources.includes('coinbase');
  const st = Currency.status;
  const old = Date.now() - age.time > 36 * 3600 * 1000;
  const dot = st === 'offline' || st === 'error' ? 'off' : old ? 'old' : '';
  const text = st === 'updating' ? 'Updating exchange rates…'
    : `${st === 'offline' ? 'Offline · ' : st === 'error' ? 'Could not update · ' : live ? 'Live · ' : ''}rate from ${age.sources.map((s) => Currency.sourceName(s)).join(' and ') || '—'}, ${ago(age.time)}`;
  fill(box, h('span', { class: `dot ${dot}` }), h('span', { class: 'grow' }, text,
    Currency.fetched ? h('span', { class: 'muted' }, ` · checked ${ago(Currency.fetched)}`) : null),
    h('button', { class: 'bf-btn btn-s', disabled: st === 'updating' || null, onclick: () => Currency.refresh() }, 'Update now'));
}

// ------------------------------------------------------------------ unit picker
function pick(which) {
  const [a, b] = pair();
  const cur = which === 'a' ? a : b;
  const dlg = $('picker'), q = $('picker-q'), list = $('picker-list');
  $('picker-title').textContent = ui.cat === CUR ? 'Choose a currency' : `Choose a unit (${categoryById.get(ui.cat).name.toLowerCase()})`;
  q.placeholder = ui.cat === CUR ? 'Search currencies (name or code)' : 'Search units';
  q.value = '';
  const choose = (u) => {
    dlg.close();
    const p = [symOf(a), symOf(b)];
    p[which === 'a' ? 0 : 1] = symOf(u);
    ui.pairs[ui.cat] = p;
    save();
    drawConv('a');
  };
  const row = (u, title, sub) => h('button', { type: 'button', role: 'option', 'aria-selected': String(symOf(u) === symOf(cur)), onclick: () => choose(u) }, h('span', {}, title), h('span', { class: 'sub' }, sub));
  const draw = () => {
    const f = q.value.trim().toLowerCase();
    const kids = [];
    if (ui.cat === CUR) {
      const all = Currency.codes();
      const match = (c) => !f || c.toLowerCase().includes(f) || Currency.name(c, locale()).toLowerCase().includes(f) || (Currency.names[c] || '').toLowerCase().includes(f);
      const groups = [['Popular', POPULAR.filter((c) => Currency.has(c))], ['Currencies', all.filter((c) => isIso(c) && !METALS.has(c))], ['Precious metals', all.filter((c) => METALS.has(c))], ['Cryptocurrencies', all.filter((c) => !isIso(c) && !METALS.has(c))]];
      const seen = new Set();
      for (const [title, codes] of groups) {
        const items = codes.filter((c) => match(c) && (f ? !seen.has(c) : true));
        if (!items.length) continue;
        kids.push(h('h4', {}, title));
        for (const c of items) { if (f) seen.add(c); kids.push(row(c, Currency.name(c, locale()), c)); }
      }
    } else {
      for (const u of categoryById.get(ui.cat).units) {
        const hay = `${u.sym} ${u.name} ${u.aka.join(' ')}`.toLowerCase();
        if (!f || hay.includes(f)) kids.push(row(u, u.name, u.sym));
      }
      // any SI-prefixed or compound unit typed by hand ("Mm", "µg", "km/s")
      if (f && !kids.length) {
        const u = parseUnit(q.value.trim());
        const [ca] = pair();
        if (u && compatible(u, ca)) kids.push(row(u, u.name, u.sym));
      }
    }
    list.replaceChildren(...kidsOf([...(kids.length ? kids : [h('p', { class: 'muted', style: 'padding: 0.5rem 0.7rem' }, 'Nothing found.')])]));
  };
  q.oninput = draw;
  q.onkeydown = (e) => { if (e.key === 'Enter') { const x = list.querySelector('button'); if (x) { e.preventDefault(); x.click(); } } };
  draw();
  dlg.showModal();
  q.focus();
}

// ------------------------------------------------------------------ the "convert anything" box
function currencyOf(t) {
  const s = t.trim();
  if (!s) return null;
  if (CURRENCY_SIGNS[s]) return CURRENCY_SIGNS[s];
  const up = s.toUpperCase();
  if (/^[A-Z0-9]{2,10}$/i.test(s) && Currency.has(up) && (s === up || s.length === 3)) return up;
  const w = CURRENCY_WORDS[s.toLowerCase()];
  if (w) return w;
  for (const c of Currency.codes()) if ((Currency.names[c] || '').toLowerCase() === s.toLowerCase() || Currency.name(c, locale()).toLowerCase() === s.toLowerCase()) return c;
  return null;
}
function parseMoney(text) {
  const s = text.trim().replace(/^([$€£¥₹₽₩₺฿₿₪₫₴₦])\s*([\d.,]+)/, '$2 $1');
  const m = /^([\d.,\s]*\d[\d.,]*)?\s*(.+?)\s+(?:to|in|into|as|→|->|=)\s+(.+)$/i.exec(s) || /^([\d.,\s]*\d[\d.,]*)?\s*(.+)$/.exec(s);
  if (!m) return null;
  const from = currencyOf(m[2]);
  if (!from) return null;
  const to = m[3] ? currencyOf(m[3]) : null;
  if (m[3] && !to) return null;
  const v = m[1] ? Number(m[1].replace(/\s/g, '').replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '')) : 1;
  if (!Number.isFinite(v)) return null;
  return { v, from, to };
}
function answer() {
  const box = $('answer');
  const text = $('ask').value.trim();
  if (!text) { box.hidden = true; return; }
  box.hidden = false;
  const mon = parseMoney(text);
  if (mon) {
    const targets = mon.to ? [mon.to] : POPULAR.filter((c) => c !== mon.from && Currency.has(c)).slice(0, 8);
    const first = targets[0];
    const r = Currency.convert(mon.v, mon.from, first);
    fill(box, 
      h('div', { class: 'big' }, `${money(mon.v, mon.from)} = ${money(r, first)}`),
      mon.to ? null : h('div', { class: 'alt' }, targets.slice(1).map((c) => h('span', {}, money(Currency.convert(mon.v, mon.from, c), c)))),
      h('div', { class: 'row' }, copyBtn(() => plain(r)), h('button', { class: 'bf-btn btn-s', onclick: () => { ui.cat = CUR; ui.pairs[CUR] = [mon.from, first]; ui.a = String(mon.v); save(); drawCats(); drawConv('a'); } }, 'Open in the converter'),
        h('span', { class: 'small muted' }, ratesNote(mon.from, first))));
    return;
  }
  const q = parseConversion(text);
  if (!q) { fill(box, h('div', { class: 'err' }, 'Type a value and units, e.g. “100 °F to °C”, “5 ft 11 in in cm”, “3/4 cup in mL”, “60 mph to km/h”, “1 kWh in BTU” or “20 EUR in USD”.')); return; }
  if (q.to) {
    fill(box, 
      h('div', { class: 'big' }, `${/^[-+−]?[\d.,]/.test(q.text) && q.text.length < 40 ? q.text : `${fmt(q.value)} ${q.from.sym}`} = ${fmt(q.result)} ${q.to.sym}`),
      h('div', { class: 'small muted' }, `${q.from.name} → ${q.to.name}`),
      h('div', { class: 'row' }, copyBtn(() => plain(q.result)), q.from.cat && !q.from.compound && q.to.cat === q.from.cat && !q.to.compound
        ? h('button', { class: 'bf-btn btn-s', onclick: () => { ui.cat = q.from.cat; ui.pairs[ui.cat] = [q.from.sym, q.to.sym]; ui.a = String(q.value); save(); drawCats(); drawConv('a'); } }, 'Open in the converter') : null));
    remember(text);
    return;
  }
  // only a quantity: show it in the main units of its kind
  const cat = q.from.cat && categoryById.get(q.from.cat);
  if (!cat) { fill(box, h('div', { class: 'big' }, `${fmt(q.value)} ${q.from.sym}`), h('div', { class: 'small muted' }, 'A compound unit: add “to …” with a unit of the same kind.')); return; }
  const alts = cat.units.filter((u) => u.sym !== q.from.sym).slice(0, 12);
  fill(box, h('div', { class: 'big' }, `${fmt(q.value)} ${q.from.sym}`), h('div', { class: 'small muted' }, `${q.from.name} (${cat.name.toLowerCase()})`),
    h('div', { class: 'alt' }, alts.map((u) => { let v; try { v = convert(q.value, q.from, u); } catch { return null; } return h('span', {}, `${fmt(v)} ${u.sym}`); })),
    h('div', { class: 'row' }, h('button', { class: 'bf-btn btn-s', onclick: () => { ui.cat = cat.id; ui.pairs[cat.id] = [q.from.compound ? cat.units[0].sym : q.from.sym, (pair()[1] || {}).sym || cat.units[1].sym]; ui.a = String(q.value); save(); drawCats(); drawConv('a'); } }, 'Open in the converter')));
}
function ratesNote(a, b) { const age = Currency.ageOf(a, b); return `rate from ${age.sources.map((s) => Currency.sourceName(s)).join(' and ')}, ${ago(age.time)}`; }
function copyBtn(get) {
  return h('button', { class: 'bf-btn btn-s', onclick: async () => { try { await navigator.clipboard.writeText(get()); BF().toast('Copied'); } catch { BF().toast('Could not copy', { kind: 'error' }); } } }, 'Copy');
}
function remember(text) { ui.recent = [text, ...ui.recent.filter((x) => x !== text)].slice(0, 20); save(); }

// ------------------------------------------------------------------ start
async function readSettings() {
  try { settings = Object.assign(settings, await BF().settings.all()); } catch {}
  fmtOpts.digits = Math.max(3, Math.min(15, +settings.digits || 10));
  fmtOpts.grouping = settings.grouping !== false;
}

(async function start() {
  await BF().ready();
  Object.assign(ui, (await BF().storage.get('ui', {})) || {});
  await readSettings();
  if (BF().settings.onChange) BF().settings.onChange(async () => { await readSettings(); drawConv('a'); answer(); });
  await Currency.init({
    get: (k, d) => BF().storage.get(k, d),
    set: (k, v) => BF().storage.set(k, v),
    fetch: (url) => BF().net.fetch(url, { headers: { Accept: 'application/json' } }),
  });
  Currency.listeners.add(() => { if (ui.cat === CUR) drawConv('a'); else drawRates(); if ($('ask').value.trim()) answer(); });
  if (!categoryById.has(ui.cat) && ui.cat !== CUR) ui.cat = 'length';
  drawCats();
  drawConv('a');
  $('a-val').addEventListener('input', () => { lastEdited = 'a'; ui.a = $('a-val').value; save(); drawConv('a'); });
  $('b-val').addEventListener('input', () => { lastEdited = 'b'; drawConv('b'); });
  $('a-unit').addEventListener('click', () => pick('a'));
  $('b-unit').addEventListener('click', () => pick('b'));
  $('swap').addEventListener('click', () => { const [a, b] = pair(); ui.pairs[ui.cat] = [symOf(b), symOf(a)]; if ($('b-val').value) ui.a = $('b-val').value; save(); drawConv('a'); });
  $('filter').addEventListener('input', drawAll);
  let t = null;
  $('ask').addEventListener('input', () => { clearTimeout(t); t = setTimeout(answer, 120); });
  $('ask').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(t); answer(); } });
  $('foot').textContent = `${categories.reduce((n, c) => n + c.units.length, 0)} units in ${categories.length} quantities, every SI and binary prefix, compound units (e.g. kg·m/s², W/(m²·K)), and ${Currency.codes().length} currencies, crypto and metals.`;
  // exchange rates: whenever the module is open and online, keep them fresh
  const stale = () => Currency.refreshIfStale(+settings.refreshMinutes || 15).catch(() => {});
  stale();
  setInterval(stale, 60000);
  window.addEventListener('online', () => Currency.refresh().catch(() => {}));
  window.addEventListener('offline', () => { Currency.status = 'offline'; Currency.emit(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') stale(); });
  BF().setTitle('BloodUnits');
  window.__bloodunits = { ui, Currency, parseConversion, setCat, drawConv };
})();
