import { remote } from 'webdriverio';
import fs from 'node:fs';
import os from 'node:os';

// BleedingMaps end-to-end test against tests/e2e/mock-overpass (see tests/e2e/README.md).
const APP = process.env.BLOODFLOW_APP || new URL('../../src-tauri/target/debug/bloodflow', import.meta.url).pathname;
const DATA = `${os.homedir()}/.local/share/com.gmwester.bloodflow`;
const OUT = process.env.BLOODFLOW_SHOTS || new URL('./shots/maps', import.meta.url).pathname;
const MOCK = process.env.MOCK_OSM_DB; // the JSON store the mock server was started with
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const storage = () => { try { return JSON.parse(fs.readFileSync(`${DATA}/module-data/bleedingmaps.json`, 'utf8')); } catch { return {}; } };
const mockLog = () => { try { return JSON.parse(fs.readFileSync(MOCK + '.log', 'utf8')); } catch { return []; } };

const b = await remote({ hostname: '127.0.0.1', port: 4444, logLevel: 'error', capabilities: { 'tauri:options': { application: APP } } });
const frame = async () => { await b.switchFrame(null); const f = await b.$('iframe.module-frame'); await f.waitForExist({ timeout: 8000 }); await b.switchFrame(f); };
const clickText = async (sel, text) => { const els = await b.$$(sel); for (const e of els) if ((await e.getText()).trim() === text) { await e.click(); return true; } return false; };
try {
  await sleep(2500);
  await (await b.$('a[data-nav="library"]')).click();
  await b.waitUntil(async () => (await b.$$('.lib-item')).length === 4, { timeout: 15000, timeoutMsg: 'library' });
  for (const name of ['BleedingMaps', 'BloodCalc']) {
    const items = await b.$$('.lib-item');
    for (const it of items) if ((await it.getText()).includes(name)) { const btn = await it.$('button=Install'); if (await btn.isExisting()) { await btn.click(); await sleep(1500); } }
  }
  await b.waitUntil(async () => fs.existsSync(`${DATA}/modules/bleedingmaps/manifest.json`), { timeout: 20000, timeoutMsg: 'install' });
  check('BleedingMaps installs from the library', true);

  await b.execute(() => { location.hash = '#/run/bleedingmaps'; });
  await sleep(2500);
  await frame();
  await b.saveScreenshot(`${OUT}/01-open.png`);
  check('map opens over Helsinki with world base', await (await b.$('#map')).isExisting());

  // download the visible area
  await (await b.$('button[data-panel="areas"]')).click();
  await sleep(500);
  await clickText('button', 'Download an area');
  await sleep(700);
  const stats = await (await b.$('#dl-stats')).getText();
  await b.saveScreenshot(`${OUT}/02-select.png`);
  check('download panel shows area size and parts', /km² in \d+ parts/.test(stats), stats.replace(/\s+/g, ' '));
  await (await b.$('#dl-start')).click();
  await b.waitUntil(() => { const r = storage().regions; return r && r[0] && Object.values(r[0].tiles).length && Object.values(r[0].tiles).every((t) => t.done); }, { timeout: 180000, interval: 1000, timeoutMsg: 'download did not finish' });
  const region = storage().regions[0];
  const tiles = Object.values(region.tiles);
  check('area downloads from Overpass (via the app, BloodFlow user agent)', mockLog().every((l) => /BloodFlow\//.test(l.ua || '')), `${tiles.length} parts, ${(region.bytes / 1024).toFixed(0)} KB, UA ${mockLog()[0]?.ua}`);
  check('files stored on disk', fs.readdirSync(`${DATA}/module-files/bleedingmaps/tiles/${region.id}`).length === tiles.length);
  await sleep(2500);
  await b.saveScreenshot(`${OUT}/03-downloaded.png`);

  // zoom in to street level
  await (await b.$('#panel-close')).click();
  await (await b.$('#zin')).click();
  await (await b.$('#zin')).click();
  await sleep(2500);
  await b.saveScreenshot(`${OUT}/04-street.png`);

  // offline search
  await (await b.$('#q')).setValue('Rautatientori');
  await sleep(900);
  const resText = await (await b.$('#results')).getText();
  check('offline search finds Rautatientori', resText.includes('Rautatientori'), resText.split('\n').slice(0, 3).join(' | '));
  const first = await b.$('#results button');
  await first.click();
  await sleep(1500);
  await b.saveScreenshot(`${OUT}/05-search.png`);
  check('search result opens a place panel', (await (await b.$('#panel-title')).getText()) === 'Place');

  // tap a feature on the map -> all OSM tags
  const map = await b.$('#map');
  const size = await map.getSize();
  await b.execute(() => document.getElementById('panel-close').click());
  // tap around the centre until a map feature is hit (empty ground shows nothing, by design)
  let panelTxt = '';
  for (let i = 0; i < 25 && !/All OpenStreetMap data/.test(panelTxt); i++) {
    const dx = ((i % 5) - 2) * 26, dy = (Math.floor(i / 5) - 2) * 26;
    await b.execute((dx, dy) => {
      const c = document.getElementById('map'), r = c.getBoundingClientRect();
      const ev = (type) => c.dispatchEvent(new PointerEvent(type, { clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2 + dy, pointerId: 9, bubbles: true, pointerType: 'mouse', isPrimary: true }));
      ev('pointerdown'); setTimeout(() => ev('pointerup'), 40);
    }, dx, dy);
    await sleep(700);
    panelTxt = await b.execute(() => (document.getElementById('panel').hidden ? '' : document.getElementById('panel-body').innerText));
  }
  check('tapping the map shows the feature with all OpenStreetMap data', /All OpenStreetMap data/.test(panelTxt), panelTxt.split('\n').slice(0, 2).join(' | '));
  await b.saveScreenshot(`${OUT}/06-feature.png`);

  // favourites + directions (walk and drive)
  await (await b.$('button[data-panel="saved"]')).click();
  await sleep(500);
  const favText = await (await b.$('#panel-body')).getText();
  check('saved places listed', favText.includes('Central Station') && favText.includes('Market Square'));
  const items = await b.$$('#panel-body .item');
  for (const it of items) if ((await it.getText()).includes('Market Square')) { await (await it.$('button=Directions')).click(); break; }
  await sleep(500);
  const eps = await b.$$('.endpoint');
  await eps[0].click();
  await sleep(300);
  await clickText('.choices button', '★ Central Station');
  await sleep(300);
  await clickText('button', 'Find route');
  await b.waitUntil(async () => (await b.$('.summary')).isExisting(), { timeout: 30000, timeoutMsg: 'no route' });
  const walk = await (await b.$('.summary')).getText();
  const steps = (await b.$$('.steps li')).length;
  check('walking route between saved places', /min/.test(walk) && steps > 2, `${walk.replace(/\s+/g, ' ')}, ${steps} steps`);
  await b.saveScreenshot(`${OUT}/07-route-walk.png`);
  for (const btn of await b.$$('.seg button')) if ((await btn.getText()).includes('Drive')) { await btn.click(); break; }
  await b.waitUntil(async () => (await b.$('.summary')).isExisting(), { timeout: 30000 });
  await sleep(800);
  const drive = await (await b.$('.summary')).getText();
  check('driving route', /min/.test(drive), drive.replace(/\s+/g, ' '));
  await b.saveScreenshot(`${OUT}/08-route-drive.png`);

  // map updates: simulate edits on OpenStreetMap
  fs.writeFileSync(MOCK + '.changed', '1');
  const before = mockLog().length;
  await (await b.$('button[data-panel="areas"]')).click();
  await sleep(400);
  await clickText('button', 'Check for map updates');
  await b.waitUntil(() => (storage().regions || [])[0]?.changes > 0, { timeout: 20000, timeoutMsg: 'no update found' });
  check('update check finds OpenStreetMap changes', true, `${storage().regions[0].changes} changes`);
  await sleep(500);
  await b.saveScreenshot(`${OUT}/09-update-found.png`);
  await clickText('button', 'Update now');
  await b.waitUntil(() => { const r = storage().regions[0]; return mockLog().length > before + tiles.length && Object.values(r.tiles).every((t) => t.done); }, { timeout: 120000, interval: 1000, timeoutMsg: 'update did not run' });
  fs.unlinkSync(MOCK + '.changed');
  check('update re-downloads changed parts', true, `${mockLog().length - before} requests`);

  // the BloodCalc graph in the real web view
  await b.switchFrame(null);
  await b.execute(() => { location.hash = '#/run/bloodcalc'; });
  await sleep(2000);
  await frame();
  await (await b.$('#tab-graph')).click();
  await sleep(1200);
  const plotted = await b.execute(() => { const c = document.getElementById('plot'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 90) n++; return n; });
  check('BloodCalc draws graphs in WebKitGTK', plotted > 200, `${plotted} red curve pixels`);
  await b.saveScreenshot(`${OUT}/10-graph.png`);

  // widget on the board
  await b.switchFrame(null);
  await b.execute(() => { location.hash = '#/modules'; });
  await sleep(1200);
  await b.execute(() => document.querySelector('.page-head button.btn').click());
  await sleep(300);
  for (const it of await b.$$('.menu button')) if ((await it.getText()).includes('Around you')) { await it.click(); break; }
  await sleep(3500);
  check('Around-you widget on the board', (await b.$$('.board iframe')).length >= 1);
  await b.saveScreenshot(`${OUT}/11-board.png`);
} catch (e) {
  results.push('ERROR ' + e.message);
  try { await b.switchFrame(null); await b.saveScreenshot(`${OUT}/error.png`); } catch {}
} finally {
  console.log(results.join('\n'));
  await b.deleteSession().catch(() => {});
}
