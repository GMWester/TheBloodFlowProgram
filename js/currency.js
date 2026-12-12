// BloodUnits: exchange rates. When the device is online the rates are fetched from several free
// sources at once and merged (live market rates first, then the European Central Bank, then
// daily rates for every other currency, crypto and metals), kept for offline use, and refreshed
// automatically while BloodUnits is open. A snapshot ships with the module for the first start
// without internet. GPL-2.0-only.

/** Each source returns { rates: { CODE: units per 1 USD }, time }. */
export const SOURCES = [
  {
    id: 'coinbase', name: 'Coinbase (live market rates)', live: true,
    urls: ['https://api.coinbase.com/v2/exchange-rates?currency=USD'],
    parse: (j) => ({ rates: j.data.rates, time: Date.now() }),
  },
  {
    id: 'ecb', name: 'European Central Bank (via Frankfurter)',
    urls: ['https://api.frankfurter.dev/v1/latest?base=USD', 'https://api.frankfurter.app/latest?from=USD'],
    parse: (j) => ({ rates: { ...j.rates, USD: 1 }, time: Date.parse(`${j.date}T16:00:00+01:00`) }),
  },
  {
    id: 'erapi', name: 'ExchangeRate-API',
    urls: ['https://open.er-api.com/v6/latest/USD'],
    parse: (j) => { if (j.result && j.result !== 'success') throw new Error(j.result); return { rates: j.rates, time: (j.time_last_update_unix || 0) * 1000 }; },
  },
  {
    id: 'fawaz', name: 'fawazahmed0/exchange-api',
    urls: ['https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', 'https://latest.currency-api.pages.dev/v1/currencies/usd.json'],
    parse: (j) => ({ rates: Object.fromEntries(Object.entries(j.usd).map(([k, v]) => [k.toUpperCase(), v])), time: Date.parse(`${j.date}T00:00:00Z`) }),
  },
];
const PRIORITY = SOURCES.map((s) => s.id);

export const POPULAR = ['USD', 'EUR', 'JPY', 'GBP', 'CNY', 'INR', 'CAD', 'AUD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'BRL', 'MXN', 'KRW', 'RUB', 'TRY', 'ZAR', 'HKD', 'SGD', 'NZD', 'THB', 'IDR', 'SAR', 'AED', 'BTC', 'ETH', 'XAU', 'XAG'];
export const METALS = new Set(['XAU', 'XAG', 'XPT', 'XPD']);

export const Currency = {
  perUSD: {}, // CODE -> units per 1 USD
  from: {}, // CODE -> source id
  times: {}, // source id -> ms of its rates
  fetched: 0, // when we last asked the sources
  names: {},
  country: {},
  status: 'idle', // idle | updating | ok | offline | error
  errors: {},
  listeners: new Set(),
  get: null, set: null, fetch: null,
  emit() { for (const f of this.listeners) f(); },

  /** io: { get(key, fallback), set(key, value), fetch(url) -> { status, json() } } */
  async init(io) {
    Object.assign(this, io);
    const base = new URL('../data/', import.meta.url);
    const [snap, names, country] = await Promise.all(['rates.json', 'currencies.json', 'country-currency.json'].map((f) => fetch(new URL(f, base)).then((r) => r.json())));
    this.names = names;
    this.country = country;
    const cached = await this.get('rates', null);
    if (cached && cached.perUSD && Object.keys(cached.perUSD).length > 20) Object.assign(this, { perUSD: cached.perUSD, from: cached.from || {}, times: cached.times || {}, fetched: cached.fetched || 0 });
    else {
      this.perUSD = snap.rates;
      this.from = Object.fromEntries(Object.keys(snap.rates).map((k) => [k, 'snapshot']));
      this.times = { snapshot: Date.parse(`${snap.date}T00:00:00Z`) };
      this.fetched = 0;
    }
  },

  codes() { return Object.keys(this.perUSD).filter((c) => this.perUSD[c] > 0).sort(); },
  has(code) { return this.perUSD[code] > 0; },
  isCrypto(code) { return !METALS.has(code) && !isIso(code) && this.has(code); },

  /** Name of a currency in the display language when the browser knows it, else English. */
  name(code, locale) {
    if (isIso(code)) {
      try { const n = new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'currency' }).of(code); if (n && n !== code) return n; } catch {}
    }
    return this.names[code] || code;
  },

  convert(v, from, to) {
    const a = this.perUSD[from], b = this.perUSD[to];
    if (!(a > 0) || !(b > 0)) return NaN;
    return (v / a) * b;
  },

  /** When the rate between two currencies was last set, and by which source. */
  ageOf(from, to) {
    const ids = [this.from[from], this.from[to]].filter(Boolean);
    const times = ids.map((id) => this.times[id] || 0);
    return { time: times.length ? Math.min(...times) : 0, sources: [...new Set(ids)] };
  },

  sourceName(id) { return id === 'snapshot' ? 'built-in snapshot' : (SOURCES.find((s) => s.id === id) || {}).name || id; },

  /** Asks every source at once; merges what arrives. Resolves to the number of sources that answered. */
  async refresh() {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      this.status = 'updating';
      this.emit();
      const got = await Promise.all(SOURCES.map(async (s) => {
        for (const url of s.urls) {
          try {
            const r = await withTimeout(this.fetch(url), 15000);
            if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
            const p = s.parse(typeof r.json === 'function' ? r.json() : JSON.parse(r.body));
            const rates = {};
            for (const [k, v] of Object.entries(p.rates || {})) { const n = +v; if (n > 0 && Number.isFinite(n) && /^[A-Z0-9]{2,10}$/.test(k)) rates[k] = n; }
            if (Object.keys(rates).length < 5) throw new Error('no rates');
            delete this.errors[s.id];
            return { id: s.id, rates, time: p.time || Date.now() };
          } catch (e) { this.errors[s.id] = String(e && e.message || e); }
        }
        return null;
      }));
      const ok = got.filter(Boolean);
      if (ok.length) {
        // the most current source wins for each currency; the others fill in what it lacks
        const order = ok.sort((a, b) => PRIORITY.indexOf(a.id) - PRIORITY.indexOf(b.id));
        const perUSD = {}, from = {};
        for (const s of order) for (const [k, v] of Object.entries(s.rates)) if (!(k in perUSD)) { perUSD[k] = v; from[k] = s.id; }
        // keep currencies that no source sent this time
        for (const [k, v] of Object.entries(this.perUSD)) if (!(k in perUSD)) { perUSD[k] = v; from[k] = this.from[k] || 'snapshot'; }
        perUSD.USD = 1;
        const times = { ...this.times };
        for (const s of ok) times[s.id] = s.time;
        Object.assign(this, { perUSD, from, times, fetched: Date.now(), status: 'ok' });
        await this.set('rates', { perUSD, from, times, fetched: this.fetched });
      } else this.status = navigator.onLine === false ? 'offline' : 'error';
      this.emit();
      return ok.length;
    })();
    try { return await this.busy; } finally { this.busy = null; }
  },

  /** Refreshes when the rates are older than maxAgeMin and the device is online. */
  async refreshIfStale(maxAgeMin) {
    if (navigator.onLine === false) { this.status = 'offline'; this.emit(); return 0; }
    if (Date.now() - this.fetched < maxAgeMin * 60000) return 0;
    return this.refresh();
  },

  /** The currency of the user's country (from the language setting, e.g. en-GB → GBP). */
  localCurrency(locale) {
    const region = (String(locale || navigator.language || '').match(/[-_]([A-Z]{2})\b/) || [])[1];
    return (region && this.country[region]) || 'USD';
  },
};

export function isIso(code) {
  try { new Intl.NumberFormat('en', { style: 'currency', currency: code }); return /^[A-Z]{3}$/.test(code) && !['BTC', 'ETH'].includes(code); } catch { return false; }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
