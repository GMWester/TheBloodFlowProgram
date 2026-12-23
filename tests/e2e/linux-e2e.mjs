import { remote } from 'webdriverio';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';

// End-to-end test of the real desktop app on Linux (WebKitGTK) through tauri-driver.
// See tests/e2e/README.md. Uses the module library set in the app's settings
// (official GitHub library by default) and the current user's data folder.
const APP = process.env.BLOODFLOW_APP || new URL('../../src-tauri/target/debug/bloodflow', import.meta.url).pathname;
const DATA = `${os.homedir()}/.local/share/com.gmwester.bloodflow`;
const APPS = `${os.homedir()}/.local/share/applications`;
const OUT = process.env.BLOODFLOW_SHOTS || new URL('./shots', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await remote({
  hostname: '127.0.0.1', port: Number(process.env.WD_PORT || 4444), logLevel: 'error',
  capabilities: { 'tauri:options': { application: APP } },
});
try {
  await sleep(2500);
  await b.saveScreenshot(`${OUT}/01-empty.png`);
  check('starts with empty state', await (await b.$('.empty h2')).isExisting());

  await (await b.$('a[data-nav="library"]')).click();
  await b.waitUntil(async () => (await b.$$('.lib-item')).length >= 3, { timeout: 15000, timeoutMsg: 'library did not load' });
  check('library lists the modules from the registry', true);
  // the three starter modules, by name (the library has more modules and lists them by name)
  for (const name of ['BloodNotes', 'BloodCalc', 'BloodClock']) {
    for (const it of await b.$$('.lib-item')) {
      if (!(await it.getText()).includes(name)) continue;
      const btn = await it.$('button=Install');
      if (await btn.isExisting()) { await btn.click(); await sleep(1500); }
      break;
    }
  }
  await b.waitUntil(async () => (await b.$$('a=Open')).length === 3, { timeout: 20000, timeoutMsg: 'modules did not install' });
  check('installs all 3 modules', true);
  await b.saveScreenshot(`${OUT}/02-library.png`);
  check('module files on disk', ['bloodnotes', 'bloodcalc', 'bloodclock'].every((m) => fs.existsSync(`${DATA}/modules/${m}/manifest.json`)));
  const desktopFiles = fs.readdirSync(APPS).filter((f) => f.startsWith('bloodflow-module-'));
  check('desktop shortcuts created', desktopFiles.length === 3, desktopFiles.join(','));
  const entry = fs.readFileSync(`${APPS}/bloodflow-module-bloodcalc.desktop`, 'utf8');
  check('shortcut launches module', entry.includes('--module bloodcalc') && fs.existsSync(entry.match(/Icon=(.*)/)[1]));

  await (await b.$('a[data-nav="modules"]')).click();
  await sleep(800);
  check('home shows 3 tiles', (await b.$$('.tile')).length === 3);
  await b.saveScreenshot(`${OUT}/03-home.png`);

  // open BloodCalc, compute 2+3*4
  await (await b.$('.tile[aria-label="Open BloodCalc"]')).click();
  const frame = await b.$('iframe.module-frame');
  await frame.waitForExist({ timeout: 5000 });
  await sleep(1500);
  await b.switchFrame(frame);
  for (const k of ['2', '+', '3', '*', '4', '=']) await (await b.$(`button[data-k="${k}"]`)).click();
  await sleep(300);
  const res = await (await b.$('#result')).getText();
  const font = await b.execute(() => getComputedStyle(document.body).fontFamily);
  const bg = await b.execute(() => getComputedStyle(document.documentElement).getPropertyValue('--bf-bg'));
  await b.switchFrame(null);
  check('BloodCalc computes 2+3*4=14 inside module iframe', res === '14', `got ${res}`);
  // "Match system": light or dark as this computer is, and the same in the module as in the app
  const ownBg = await b.execute(() => getComputedStyle(document.documentElement).getPropertyValue('--bg'));
  check('module gets SDK theme + font', ['#262626', '#f2f2f3'].includes(bg.trim()) && bg.trim() === ownBg.trim() && font.includes('Archivo'), `${bg} (app ${ownBg}) ${font}`);
  await b.saveScreenshot(`${OUT}/04-calc.png`);
  await sleep(500);
  const calcData = JSON.parse(fs.readFileSync(`${DATA}/module-data/bloodcalc.json`, 'utf8'));
  check('module storage persisted', calcData.history?.[0]?.v === 14 && calcData.ans === 14);

  // leaving the module destroys its iframe
  await (await b.$('button[aria-label="Back to modules"]')).click();
  await sleep(600);
  check('module unloaded when closed', !(await (await b.$('iframe.module-frame')).isExisting()));

  // widgets on board
  await b.execute(() => document.querySelector('.page-head button.btn').click());
  await sleep(300);
  const items = await b.$$('.menu button');
  check('add-widget menu lists 4 widgets', items.length === 4, `${items.length}`);
  await items[0].click();
  await sleep(1500);
  const wframes = await b.$$('.board iframe');
  check('widget added to board', wframes.length === 1);
  await b.switchFrame(wframes[0]);
  const wtext = await b.execute(() => document.body.innerText);
  await b.switchFrame(null);
  check('board widget renders', wtext.trim().length > 0, wtext.replace(/\s+/g, ' ').slice(0, 60));
  await b.saveScreenshot(`${OUT}/05-board.png`);

  // module settings
  await b.execute(() => { location.hash = '#/settings/bloodclock'; });
  await sleep(1500);
  check('module settings section shown', await (await b.$('#mset-bloodclock')).isExisting());
  await b.execute(() => { document.querySelectorAll('#mset-bloodclock .switch')[0].click(); });
  await sleep(600);
  const clockData = JSON.parse(fs.readFileSync(`${DATA}/module-data/bloodclock.json`, 'utf8'));
  check('module setting saved to module storage', clockData.__settings?.showSeconds === true, JSON.stringify(clockData.__settings));
  await b.saveScreenshot(`${OUT}/06-settings.png`);

  // desktop widget window
  await b.execute(() => window.__TAURI__.core.invoke('widget_desktop_open', { module: 'bloodclock', widget: 'clock' }));
  await sleep(2500);
  const handles = await b.getWindowHandles();
  check('desktop widget window opens', handles.length === 2, `${handles.length} windows`);
  const recs = JSON.parse(fs.readFileSync(`${DATA}/desktop-widgets.json`, 'utf8'));
  check('desktop widget remembered', !!recs['widget-bloodclock--clock']);
  try { execFileSync('import', ['-window', 'root', `${OUT}/07-desktop.png`], { env: process.env }); } catch (e) { results.push('note: root screenshot failed ' + e.message); }

  // theme: OLED
  await b.execute(() => { location.hash = '#/settings'; });
  await sleep(800);
  await b.execute(() => [...document.querySelectorAll('.theme-card')].find((c) => c.textContent.includes('OLED')).click());
  await sleep(500);
  const appBg = await b.execute(() => getComputedStyle(document.body).backgroundColor);
  check('OLED theme applies true black', appBg === 'rgb(0, 0, 0)', appBg);
  await b.saveScreenshot(`${OUT}/08-oled.png`);

  // compact navigation
  await b.execute(() => [...document.querySelectorAll('.segmented button')].find((x) => x.textContent === 'Compact').click());
  await sleep(400);
  check('compact navigation hides sidebar', await b.execute(() => getComputedStyle(document.querySelector('.rail')).display === 'none' && getComputedStyle(document.getElementById('corner-btn')).display !== 'none'));
  await b.execute(() => { location.hash = '#/run/bloodnotes'; });
  await sleep(1500);
  await b.saveScreenshot(`${OUT}/09-compact-module.png`);
  await (await b.$('#corner-btn')).click();
  await sleep(500);
  await b.saveScreenshot(`${OUT}/10-drawer.png`);
  check('drawer opens with module list', (await b.$$('#drawer a')).length >= 6);
  await b.execute(() => document.getElementById('drawer-backdrop').click());
  await sleep(300);

  // second launch with --module forwards to running instance
  const second = spawn(APP, ['--module', 'bloodclock'], { env: process.env, stdio: 'ignore' });
  await sleep(3500);
  const hash = await b.execute(() => location.hash);
  check('second launch opens module in running app', hash === '#/run/bloodclock', hash);
  check('second instance exits', second.exitCode !== null, `exit ${second.exitCode}`);

  // uninstall
  await b.execute(() => window.__TAURI__.core.invoke('module_uninstall', { id: 'bloodnotes', purgeData: true }));
  await sleep(500);
  check('uninstall removes module and its shortcut', !fs.existsSync(`${DATA}/modules/bloodnotes`) && !fs.existsSync(`${APPS}/bloodflow-module-bloodnotes.desktop`));
} catch (e) {
  results.push('ERROR ' + e.message);
  try { await b.saveScreenshot(`${OUT}/error.png`); } catch {}
} finally {
  console.log(results.join('\n'));
  await b.deleteSession().catch(() => {});
  process.exitCode = results.some((r) => !r.startsWith('PASS') && !r.startsWith('note')) ? 1 : 0;
}
