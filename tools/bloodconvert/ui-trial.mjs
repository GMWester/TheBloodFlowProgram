// The module's own page with a stand-in for BloodFlow's SDK: open a file, choose an output, convert, save.
//   node ui.mjs <module folder> <folder with puppeteer or playwright> [to] [screenshot prefix]
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { createRequire } from 'node:module';
const [site, packages, to = 'TrueHD', shots] = process.argv.slice(2);
const SDK = `window.__saved=[];window.__toasts=[];window.BloodFlow={inApp:true,ready:()=>Promise.resolve(),setTitle(){},toast:(t)=>window.__toasts.push(t),theme:{current:()=>({bg:'#101014'}),onChange(){}},files:{onOpen(f){window.__open=f},saveAs:async(b,o)=>{window.__saved.push({name:o.name,size:b.size,head:[...new Uint8Array(await b.slice(0,8).arrayBuffer())].map((x)=>x.toString(16).padStart(2,'0')).join('')});return{name:o.name}}}};`;
const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml' };
const wav = (() => { const r = 48000, b = Buffer.alloc(44 + r * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + r * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(r, 24); b.writeUInt32LE(r * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(r * 4, 40); for (let i = 0; i < r; i++) for (let c = 0; c < 2; c++) b.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * (c ? 554 : 440) * i / r)), 44 + i * 4 + c * 2); return b; })();
const server = http.createServer((q, s) => { let n = path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (n === '/') n = '/index.html';
  if (n === '/_sdk/bloodflow.js') { s.writeHead(200, { 'content-type': 'text/javascript' }); return s.end(SDK); } if (n.startsWith('/__in/')) { s.writeHead(200); return s.end(wav); }
  const f = path.join(site, n); if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const require = createRequire(path.join(path.resolve(packages), 'package.json')); let browser;
try { browser = await require('puppeteer').launch({ headless: true, args: ['--no-sandbox'] }); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; browser = await require('playwright').chromium.launch(); }
const page = await browser.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
await (page.setViewport ? page.setViewport({ width: 1100, height: 800 }) : page.setViewportSize({ width: 1100, height: 800 }));
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms)); let k = 0; const shot = async () => { if (shots) await page.screenshot({ path: `${shots}-${++k}.png` }); };
await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.__open); await pause(1500); await shot();
await page.evaluate((n) => window.__open([{ url: '/__in/' + n, name: n, mime: n.endsWith('.thd') ? 'audio/vnd.dolby.mlp' : 'audio/wav' }]), process.env.NAME ?? 'song.wav'); await pause(2500); await shot();
const buttons = () => page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.innerText || b.ariaLabel || b.title || '').replace(/\s+/g, ' ').trim()));
const click = (re) => page.evaluate((src) => { const b = [...document.querySelectorAll('button')].find((x) => new RegExp(src, 'i').test((x.innerText || x.ariaLabel || '').replace(/\s+/g, ' ').trim())); if (b) b.click(); return !!b; }, re);
const text = () => page.evaluate(() => document.body.innerText.replace(/\n+/g, ' | '));
console.log('opened as:', (await buttons()).find((b) => /^\.\w+$/.test(b)));
await click('^Audio$'); await pause(500);
const sound = await buttons(); console.log(`listed under Audio: ${sound.filter((b) => /^\.(thd|truehd|mlp|dts|ac3|eac3|wav|flac) /i.test(b)).join(' | ')}`);
const wanted = sound.find((b) => b.toLowerCase().includes(to.toLowerCase())) ?? (await click('^Audio$'), await pause(500), (await buttons()).find((b) => b.toLowerCase().includes(to.toLowerCase())));
console.log('chosen:', wanted); await click('^' + wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'); await pause(1200); await shot();
const more = (await buttons()).filter((b) => /convert|start|go/i.test(b)); console.log('then:', more.join(' | '));
for (let i = 0; i < 40; i++) { const r = await page.evaluate(() => [window.__saved, window.__toasts]); if (r[0].length || /failed|could not|error/i.test(await text())) break; if (i === 2) await click('^Convert( file| now)?$'); if (i % 4 === 3) await click('^(Save|Download)'); await pause(500); }
await shot(); console.log('saved:', JSON.stringify(await page.evaluate(() => window.__saved)), 'toasts:', JSON.stringify(await page.evaluate(() => window.__toasts)));
if (!(await page.evaluate(() => window.__saved.length))) console.log('page says:', (await text()).slice(0, 700), '\nbuttons:', (await buttons()).slice(0, 20).join(' | '));
await browser.close(); server.close(); console.log('page errors:', errors.length ? errors : 'none');
