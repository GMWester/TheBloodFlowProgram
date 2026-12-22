// Does a built BloodConvert convert? Run on the assembled module before it is published:
//   node check-module.mjs <module folder> <folder whose packages have puppeteer or playwright>
// In Chrome, with the module's own scripts: sounds made here go through its FFmpeg handler and its
// .bmmf handler, are converted back, and are compared with what went in. Exits with 1 when something
// is wrong, so an upstream change that builds but does not work is not published.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const [site, packages] = process.argv.slice(2);
if (!site || !packages) { console.error('usage: node check-module.mjs <module folder> <folder with puppeteer or playwright>'); process.exit(2); }
const chunks = (name) => fs.readdirSync(path.join(site, 'assets')).filter((f) => new RegExp(`^${name}-[\\w-]+\\.js$`).test(f)).map((f) => `/assets/${f}`);
const ffmpeg = chunks('FFmpeg'), bmmf = chunks('bmmf');
if (!ffmpeg.length || !bmmf.length) { console.error(`FAIL no script of its own for ${ffmpeg.length ? '.bmmf' : 'FFmpeg'} in ${site}/assets: upstream packs its handlers differently now`); process.exit(1); }

const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const name = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)), file = path.join(site, name);
  if (name === '/check') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>check</title>'); }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const require = createRequire(path.join(path.resolve(packages), 'package.json'));
let browser;
try { browser = await require('puppeteer').launch({ headless: true, args: ['--no-sandbox'] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; browser = await require('playwright').chromium.launch(); }
const timer = setTimeout(() => { console.error('FAIL no result after 5 minutes'); process.exit(1); }, 300000);

const inPage = async ({ ffmpeg, bmmf }) => {
  const lines = [], F = new (await import(ffmpeg)).default(), B = new (await import(bmmf)).default();
  await F.init(); await B.init();
  /** 16-bit WAV of one second, one tone per channel */
  const wav = (rate, tones) => {
    const n = tones.length, out = new DataView(new ArrayBuffer(44 + rate * n * 2));
    [...'RIFF    WAVEfmt '].forEach((c, i) => out.setUint8(i, c.charCodeAt(0))); [...'data'].forEach((c, i) => out.setUint8(36 + i, c.charCodeAt(0)));
    out.setUint32(4, 36 + rate * n * 2, true); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, n, true); out.setUint32(24, rate, true);
    out.setUint32(28, rate * n * 2, true); out.setUint16(32, n * 2, true); out.setUint16(34, 16, true); out.setUint32(40, rate * n * 2, true);
    for (let i = 0; i < rate; i++) for (let c = 0; c < n; c++) out.setInt16(44 + (i * n + c) * 2, Math.round(12000 * Math.sin(2 * Math.PI * tones[c] * i / rate)), true);
    return new Uint8Array(out.buffer);
  };
  const samples = (bytes) => {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let at = 12, n = 0, rate = 0;
    while (String.fromCharCode(...bytes.subarray(at, at + 4)) !== 'data') { if (v.getUint32(at) === 0x666d7420) { n = v.getUint16(at + 10, true); rate = v.getUint32(at + 12, true); } at += 8 + v.getUint32(at + 4, true); }
    const x = []; for (let i = at + 8; i + 1 < bytes.length; i += 2) x.push(v.getInt16(i, true)); return { x, n, rate };
  };
  /** how loud a tone is in one channel, in dB against the 12000 it was made with */
  const level = ({ x, n, rate }, c, hz) => {
    let a = 0, b = 0, m = 0; for (let i = Math.floor(rate / 4); i < rate * 3 / 4; i++, m++) { a += x[i * n + c] * Math.cos(2 * Math.PI * hz * i / rate); b += x[i * n + c] * Math.sin(2 * Math.PI * hz * i / rate); }
    return 20 * Math.log10(2 * Math.hypot(a, b) / m / 12000 + 1e-6);
  };
  const format = (h, id, way) => { const f = h.supportedFormats.find((x) => x[way] && x.internal === id); if (!f) throw new Error(`${id} is not on the list`); return f; };
  const convert = (h, files, from, to, options = {}) => h.doConvert(files, format(h, from, 'from'), format(h, to, 'to'), { options, log() {}, progress() {}, async checkpoint() {}, signal: undefined });
  const check = async (what, fn) => {
    try { const wrong = await fn(); lines.push(wrong ? `FAIL ${what}: ${wrong}` : `PASS ${what}`); }
    catch (e) { lines.push(`FAIL ${what}: ${String(e?.message ?? e).split('\n').filter((l) => /rror|xperimental|not |ailed/.test(l)).slice(0, 2).join(' | ').slice(0, 300) || String(e).slice(-200)}`); }
  };
  const two = [440, 554], six = [440, 550, 660, 60, 770, 880], file = (name, rate, tones) => ({ name, bytes: wav(rate, tones) });
  const same = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `sample ${i} is ${b[i]}, not ${a[i]}`; return ''; };

  for (const [to, ext] of [['truehd', 'thd'], ['mlp', 'mlp'], ['flac', 'flac']]) await check(`WAV to ${to} and back keeps every sample`, async () => {
    const [out] = await convert(F, [file('a.wav', 48000, two)], 'wav', to), [back] = await convert(F, [out], to, 'wav');
    return out.name !== `a.${ext}` ? `it is called ${out.name}` : same(samples(wav(48000, two)).x, samples(back.bytes).x);
  });
  await check('WAV to DTS and back, 5.1: every channel is where it was', async () => {
    const [out] = await convert(F, [file('a.wav', 48000, six)], 'wav', 'dts'), s = samples((await convert(F, [out], 'dts', 'wav'))[0].bytes);
    const db = six.map((hz, c) => level(s, c, hz)); // FFmpeg's filter for the bass channel takes about 3 dB at 60 Hz
    return s.n === 6 && db.every((v, c) => Math.abs(v) < (c === 3 ? 5 : 1)) ? '' : `${s.n} channels, ${db.map((v) => v.toFixed(1)).join(' ')} dB`;
  });
  await check('WAV to MP4 with FLAC and back keeps every sample', async () => {
    const [out] = await convert(F, [file('a.wav', 48000, two)], 'wav', 'mp4', { audioCodec: 'flac' });
    return same(samples(wav(48000, two)).x, samples((await convert(F, [out], 'mp4', 'wav'))[0].bytes).x);
  });
  await check('three files become three files', async () => {
    const out = await convert(F, ['a', 'b', 'c'].map((n, i) => file(`${n}.wav`, 44100, [300 + 100 * i])), 'wav', 'mp3');
    if (out.map((o) => o.name).join() !== 'a.mp3,b.mp3,c.mp3') return out.map((o) => o.name).join();
    const db = await Promise.all(out.map(async (o, i) => level(samples((await convert(F, [o], 'mp3', 'wav'))[0].bytes), 0, 300 + 100 * i)));
    return db.every((v) => Math.abs(v) < 1) ? '' : `${db.map((v) => v.toFixed(1)).join(' ')} dB`;
  });
  await check('MKV to .bmmf and back keeps every sample', async () => {
    const [mkv] = await convert(F, [file('a.wav', 48000, two)], 'wav', 'matroska', { audioCodec: 'flac' }), [bm] = await convert(B, [mkv], 'matroska', 'bmmf');
    if (bm.name !== 'a.bmmf' || String.fromCharCode(...bm.bytes.subarray(1, 5)) !== 'BMMF') return `it is ${bm.name}`;
    const [again] = await convert(B, [bm], 'bmmf', 'matroska');
    return same(samples(wav(48000, two)).x, samples((await convert(F, [again], 'matroska', 'wav'))[0].bytes).x);
  });
  await check('TrueHD and MLP are listed as sound', () => ['truehd', 'mlp'].filter((id) => ![format(F, id, 'to').category].flat().includes('audio')).join(' and '));
  return lines;
};

let bad = 0;
const pairs = ffmpeg.map((f, i) => [f, bmmf[i] ?? bmmf[0]]); // the page's own scripts and its worker's
for (const [f, b] of pairs) {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/check`);
  console.log(`${f} with ${b}`);
  const lines = await page.evaluate(inPage, { ffmpeg: f, bmmf: b }).catch((e) => [`FAIL ${e.message}`]);
  for (const l of [...lines, ...errors.map((e) => `FAIL page error: ${e}`)]) { console.log(`  ${l}`); if (l.startsWith('FAIL')) bad++; }
  await page.close();
}
clearTimeout(timer);
await browser.close(); server.close();
console.log(bad ? `${bad} FAILED: BloodConvert is not published` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
