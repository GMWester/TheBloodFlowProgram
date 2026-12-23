import { remote } from 'webdriverio';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
// End-to-end test of BloodFlow's windows on Linux (WebKitGTK) through tauri-driver: files opened
// from outside while BloodFlow runs get a window of their own (an idle window is used instead),
// the setting keeps them in the same window, and windows follow each other's settings.
// See tests/e2e/README.md. Uses the current user's data folder; its module library is set to
// tests/e2e/fixtures (BloodTestFiles opens .bftest files and lists them).
const APP = process.env.BLOODFLOW_APP || new URL('../../src-tauri/target/debug/bloodflow', import.meta.url).pathname;
const DATA = `${os.homedir()}/.local/share/com.gmwester.bloodflow`;
const REGISTRY = new URL('./fixtures/registry.json', import.meta.url).pathname;
const FILES = fs.mkdtempSync(path.join(os.tmpdir(), 'bftest-'));
const SETTINGS = `${DATA}/settings.json`;
const SWITCH = '#sw-open-files-from-other-apps-in-a-new-window';
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(DATA, { recursive: true });
const saved = fs.existsSync(SETTINGS) ? JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) : {};
saved.modules = Object.assign({}, saved.modules, { registryUrl: REGISTRY });
fs.writeFileSync(SETTINGS, JSON.stringify(saved, null, 2));

/** A second BloodFlow started with files, as a file manager does: it hands them over and exits. */
async function openOutside(...names) {
  const paths = names.map((n) => { const p = path.join(FILES, n); fs.writeFileSync(p, n); return p; });
  const p = spawn(APP, paths, { env: process.env, stdio: 'ignore' });
  await new Promise((r) => { p.on('exit', r); setTimeout(r, 8000); });
  await sleep(2500);
}

const b = await remote({
  hostname: '127.0.0.1', port: Number(process.env.WD_PORT || 4444), logLevel: 'error',
  capabilities: { 'tauri:options': { application: APP } },
});
/** The names the test module lists in this window. */
async function got() {
  const frame = await b.$('iframe.module-frame');
  if (!(await frame.isExisting())) return [];
  await b.switchToFrame(frame);
  const names = await b.execute(() => [...document.querySelectorAll('#got li')].map((l) => l.textContent));
  await b.switchToParentFrame();
  return names;
}
async function shows(handle, name) {
  await b.switchToWindow(handle);
  try { await b.waitUntil(async () => (await got()).includes(name), { timeout: 10000 }); return true; } catch { return false; }
}
async function windows(n) {
  try { await b.waitUntil(async () => (await b.getWindowHandles()).length === n, { timeout: 10000 }); return true; } catch { return false; }
}
const count = async () => (await b.getWindowHandles()).length;

try {
  await sleep(2500);
  const main = await b.getWindowHandle();
  await (await b.$('a[data-nav="library"]')).click();
  await b.waitUntil(async () => (await b.$$('.lib-item')).length >= 1, { timeout: 15000, timeoutMsg: 'the fixture library did not load' });
  for (const it of await b.$$('.lib-item')) {
    if (!(await it.getText()).includes('BloodTestFiles')) continue;
    const btn = await it.$('button=Install');
    if (await btn.isExisting()) await btn.click();
  }
  await b.waitUntil(async () => fs.existsSync(`${DATA}/modules/bloodtestfiles/manifest.json`), { timeout: 20000, timeoutMsg: 'BloodTestFiles did not install' });
  await (await b.$('a[data-nav="modules"]')).click();
  await sleep(1000);

  // main is on Home (idle): the file goes there
  await openOutside('a.bftest');
  check('a file goes to the idle main window', (await count()) === 1 && await shows(main, 'a.bftest'), `${await count()} windows`);

  // main runs a module now: the next file gets a window of its own
  await openOutside('b.bftest');
  check('a second file gets a window of its own', await windows(2), `${await count()} windows`);
  const w2 = (await b.getWindowHandles()).find((h) => h !== main);
  if (w2) {
    check('the new window shows b.bftest', await shows(w2, 'b.bftest'));
    await b.switchToWindow(w2);
    const title = await b.executeAsync((done) => window.__TAURI__.window.getCurrentWindow().title().then(done, (e) => done('error: ' + e)));
    check('the new window is titled after the file', title === 'b.bftest — The BloodFlow Program', title);
    check('main still shows only a.bftest', await shows(main, 'a.bftest') && !(await got()).includes('b.bftest'));

    // window 2 back on Home (idle): the next file goes there, no new window
    await b.switchToWindow(w2);
    await b.execute(() => { location.hash = '#/modules'; });
    await sleep(1000);
    await openOutside('c.bftest');
    check('an idle window is used, no new one', (await count()) === 2 && await shows(w2, 'c.bftest'), `${await count()} windows`);

    // two files opened together: one new window with both
    await openOutside('d.bftest', 'e.bftest');
    const three = await windows(3);
    const w3 = (await b.getWindowHandles()).find((h) => h !== main && h !== w2);
    check('files opened together share one new window', three && !!w3 && await shows(w3, 'd.bftest') && (await got()).includes('e.bftest'), `${await count()} windows`);
  }

  // getting focus again does not redraw a page (it would lose what is being typed)
  await b.switchToWindow(main);
  await b.execute(() => { location.hash = '#/settings'; });
  await sleep(1500);
  const typed = await b.execute(async () => {
    const box = [...document.querySelectorAll('input[type=text], input[type=url], input:not([type])')].find((i) => i.offsetParent);
    if (!box) return 'no text field';
    box.value = 'typed, not saved';
    window.dispatchEvent(new Event('focus'));
    await new Promise((r) => setTimeout(r, 800));
    return box.isConnected && box.value === 'typed, not saved' ? 'kept' : 'lost';
  });
  check('focus does not redraw the page', typed === 'kept', typed);

  // the setting: files stay in the same (main) window
  await b.switchToWindow(main);
  await b.execute(() => { location.hash = '#/settings'; });
  await sleep(1500);
  const sw = await b.$(SWITCH);
  check('Settings › Files has the new-window setting', await sw.isExisting());
  if (await sw.isExisting()) {
    if (await sw.isSelected()) await sw.click();
    await sleep(1000);
    const n = await count();
    await openOutside('f.bftest');
    check('with the setting off, a file stays in the main window', (await count()) === n && await shows(main, 'f.bftest'), `${await count()} windows`);
    if (w2) {
      await b.switchToWindow(w2);
      await b.execute(() => { location.hash = '#/settings'; });
      await sleep(1500);
      const sw2 = await b.$(SWITCH);
      check('another window shows the changed setting', (await sw2.isExisting()) && !(await sw2.isSelected()));
      const themeBefore = JSON.stringify(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).theme || {});
      await b.execute(() => [...document.querySelectorAll('.theme-card')].find((c) => c.textContent.includes('OLED')).click());
      await sleep(1000);
      const after = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
      check('a change in another window keeps the first one', after.files?.newWindow === false && JSON.stringify(after.theme || {}) !== themeBefore, JSON.stringify(after.files));
    }
    await b.switchToWindow(main);
    await b.execute(() => { location.hash = '#/settings'; });
    await sleep(1000);
    const back = await b.$(SWITCH);
    if (!(await back.isSelected())) await back.click();
    await sleep(1000);
  }

  // the main window closed: BloodFlow keeps running and files still open
  await b.switchToWindow(main);
  await b.execute(() => { location.hash = '#/run/bloodtestfiles'; });
  // WebDriver's close only closes the page (the app still lists the window, which a real close
  // destroys): let the window's report that it runs a module arrive first
  await sleep(1500);
  await b.closeWindow();
  await sleep(1500);
  const left = await b.getWindowHandles();
  check('closing the main window leaves the others', left.length >= 1, `${left.length} windows`);
  if (left.length) {
    await b.switchToWindow(left[0]);
    await openOutside('g.bftest');
    let found = false;
    for (const h of await b.getWindowHandles()) if (!found && await shows(h, 'g.bftest')) found = true;
    const seen = [];
    if (!found) for (const h of await b.getWindowHandles()) { await b.switchToWindow(h); seen.push((await b.execute(() => location.hash)) + ' ' + JSON.stringify(await got())); }
    check('with the main window closed, a file still opens', found, seen.join(' | '));
  }
} catch (e) {
  results.push('ERROR ' + (e && e.message || e));
} finally {
  console.log(results.join('\n'));
  const failed = results.filter((r) => !r.startsWith('PASS')).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  try { await b.deleteSession(); } catch { /* gone */ }
  fs.rmSync(FILES, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
