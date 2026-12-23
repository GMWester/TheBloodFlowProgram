import { remote } from 'webdriverio';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// Java programs of a module in the real app (Linux): the question, Mojang's real Java 21 (downloaded, about
// 110 MB), what the program prints and hears, and that nothing of it is left however it ends.
// See tests/e2e/README.md; uses the fixture library and the test module BloodTestJava.
const APP = process.env.BLOODFLOW_APP || new URL('../../src-tauri/target/debug/bloodflow', import.meta.url).pathname;
const DATA = `${os.homedir()}/.local/share/com.gmwester.bloodflow`;
const OUT = process.env.BLOODFLOW_SHOTS || new URL('./shots', import.meta.url).pathname;
const REGISTRY = new URL('./fixtures/registry.json', import.meta.url).pathname;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`); if (!ok) process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(`${DATA}/settings.json`, JSON.stringify({ modules: { registryUrl: REGISTRY, autoShortcut: false }, files: { register: false } }));

/** Processes of this test's Java and its guard, and the children they started. */
function processes() {
  const all = execFileSync('ps', ['-eo', 'pid=,ppid=,stat=,args='], { encoding: 'utf8' }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: +m[1], parent: +m[2], stat: m[3], args: m[4] })).filter((p) => !p.stat.startsWith('Z'));
  const java = all.filter((p) => p.args.includes(`${DATA}/java/21/`));
  return [...java, ...all.filter((p) => p.args === 'sleep 300' && (java.some((j) => j.pid === p.parent) || children.has(p.pid)))];
}
const children = new Set();
async function none(ms = 6000) {
  const until = Date.now() + ms;
  while (processes().length && Date.now() < until) await sleep(100);
  return processes().map((p) => p.args.slice(0, 60)).join(' | ');
}

const b = await remote({ hostname: '127.0.0.1', port: Number(process.env.WD_PORT || 4444), logLevel: 'error', capabilities: { 'tauri:options': { application: APP } } });
const wait = (what, f, ms = 8000) => b.waitUntil(f, { timeout: ms, interval: 100, timeoutMsg: `waited for ${what}` });
const dialog = () => b.execute(() => { const d = document.querySelector('dialog[open]'); return d && { title: d.querySelector('h2').textContent, text: d.querySelector('p')?.textContent, buttons: [...d.querySelectorAll('button')].map((x) => x.textContent) }; });
const press = (label) => b.execute((l) => [...document.querySelectorAll('dialog[open] button')].find((x) => x.textContent === l).click(), label);
const running = () => b.execute(() => { const r = document.querySelector('.module-bar .running'); return !!r && !r.hidden; });
/** Runs something in the module's page. */
async function inside(f, ...args) {
  const frame = await b.$('iframe.module-frame');
  await b.switchFrame(frame);
  try { return await b.execute(f, ...args); } finally { await b.switchFrame(null); }
}
const log = () => inside(() => document.getElementById('log').textContent);
const said = (text, ms) => wait(`"${text}"`, async () => (await log()).includes(text), ms);
const open = async () => {
  await b.execute(() => { location.hash = '#/run/bloodtestjava'; });
  await (await b.$('iframe.module-frame')).waitForExist({ timeout: 5000 });
  await wait('the status', async () => { try { return !!(await inside(() => document.getElementById('status').textContent)); } catch { return false; } }, 30000);
};

try {
  await sleep(2000);
  await b.execute(() => { location.hash = '#/library'; });
  await wait('the library', async () => (await b.$$('.lib-item')).length >= 2, 15000);
  const texts = await b.execute(() => [...document.querySelectorAll('.lib-item')].map((i) => i.innerText));
  check('the Library says that a module can run programs', texts.filter((t) => t.includes('Can run programs (Java) on this computer, after asking you')).length === 1 && texts.find((t) => t.includes('Can run programs')).includes('BloodTestJava'));
  await b.execute(() => [...document.querySelectorAll('.lib-item')].find((i) => i.innerText.includes('BloodTestJava')).querySelector('button').click());
  await wait('the installation', () => b.execute(() => [...document.querySelectorAll('.lib-item')].some((i) => i.innerText.includes('BloodTestJava') && [...i.querySelectorAll('a')].some((x) => x.textContent === 'Open'))), 15000);

  await open();
  const st = JSON.parse(await inside(() => document.getElementById('status').textContent));
  check('Java is missing, its size is known', st.state === 'missing' && st.bytes > 5e7 && st.allowed === false && st.memory > 1e9, JSON.stringify(st));

  await inside(() => { run(); });
  await wait('the question', dialog);
  const q = await dialog();
  await b.saveScreenshot(`${OUT}/java-question.png`);
  check('BloodFlow asks, outside the module', q.title === 'Let BloodTestJava run programs?' && /They can do anything you can do/.test(q.text) && q.buttons.join() === "Don't allow,Allow", JSON.stringify(q));
  await press("Don't allow");
  await said('failed: BloodTestJava may not run programs');
  check("Don't allow: nothing starts", processes().length === 0);
  await inside(() => { run(); });
  await sleep(600);
  check('and it cannot ask again at once', (await dialog()) === null && (await log()).split('may not run programs').length === 3);
  await sleep(2600);

  await inside(() => { install(); install(); });
  await wait('the question', dialog);
  await sleep(300);
  check('two wishes, one question', (await b.$$('dialog[open]')).length === 1);
  await press('Allow');
  const t = Date.now();
  await said('installed ready 21.', 120000);
  check('Java 21 is downloaded and ready', /installed ready 21\.\S+ after 1\d{8}/.test(await log()), `${((Date.now() - t) / 1000).toFixed(1)} s; ${(await log()).split('\n').find((l) => l.startsWith('installed'))}`);

  await inside(() => { run(); });
  await said('> hello from Java 21.');
  check('the program runs in its folder and gets its arguments', (await log()).includes('in talk here with ä ö,b'), (await log()).split('\n').find((l) => l.includes('hello')));
  check('the bar says that it runs', await running());
  await b.saveScreenshot(`${OUT}/java-running.png`);
  await inside(() => { tell('ünï'); });
  await said('> you said ünï');
  await inside(() => { tell('exit 3'); });
  await said('ended 3');
  await wait('the bar', async () => !(await running()));
  check('text goes in, the end comes out', !(await log()).includes('ended 3 stopped') && (await none()) === '');
  await inside(() => { tell('x'); });
  await said('write failed: The program has ended');

  const startWithChild = async () => {
    const n = (await log()).split('child started').length;
    await inside(() => { run().then(() => tell('child')); });
    await wait('the child', async () => (await log()).split('child started').length > n);
    processes().filter((p) => p.args === 'sleep 300').forEach((p) => children.add(p.pid));
    return processes().length;
  };
  let n = await startWithChild();
  await b.execute(() => document.querySelector('.module-bar .running').click());
  await said('stopped');
  check('Stop in the bar ends it and what it started', n === 3 && (await none()) === '', `${n} processes before; left: ${await none(0)}`);

  await inside(() => { window.stamp = 'same page'; });
  n = await startWithChild();
  await b.execute(() => { location.hash = '#/settings'; });
  await wait('the question', dialog);
  const c = await dialog();
  await b.saveScreenshot(`${OUT}/java-leave.png`);
  check('leaving asks', c.title === 'Close BloodTestJava?' && c.buttons.join() === 'Stay,Close', JSON.stringify(c));
  await press('Stay');
  await sleep(500);
  check('Stay: the same page, the program goes on', (await inside(() => window.stamp)) === 'same page' && processes().length === n && (await b.execute(() => location.hash)) === '#/run/bloodtestjava');
  await b.execute(() => { location.hash = '#/settings'; });
  await wait('the question', dialog);
  await press('Close');
  const left = await none();
  check('Close: it ends, and the other page is there', left === '' && await b.execute(() => !!document.querySelector('.settings')), left);

  const row = (label) => b.execute((l) => [...document.querySelectorAll('.set-row')].find((r) => r.textContent.includes(l))?.innerText.replace(/\s+/g, ' '), label);
  await wait('the settings', async () => !!(await row('may run programs')));
  check('Settings show who may run programs, and the Java', /BloodTestJava may run programs/.test(await row('may run programs')) && /Java 21 for modules .*1\d\d\.\d MB/.test(await row('Java 21 for modules')), await row('Java 21 for modules'));
  await b.execute(() => [...document.querySelectorAll('.set-row')].find((r) => r.textContent.includes('may run programs')).scrollIntoView({ block: 'center' }));
  await b.saveScreenshot(`${OUT}/java-settings.png`);
  await b.execute(() => [...document.querySelectorAll('.set-row')].find((r) => r.textContent.includes('may run programs')).querySelector('button').click());
  await wait('the row to go', async () => !(await row('may run programs')));

  await open();
  await inside(() => { run(); });
  await wait('the question', dialog);
  check('taken back: BloodFlow asks again', (await dialog()).title === 'Let BloodTestJava run programs?');
  await b.execute(() => { location.hash = '#/library'; });
  await sleep(700);
  check('closed while the question is open: no question, no program', (await dialog()) === null && processes().length === 0 && await b.execute(() => !!document.querySelector('.lib-item')));

  await open();
  await inside(() => { run(); });
  await wait('the question', dialog);
  await press('Allow');
  await said('hello from Java 21.');
  await startWithChild();
  const reloadAt = processes().length;
  await b.execute(() => document.querySelector('.module-bar [aria-label="Reload module"]').click());
  check('loading the module anew ends its programs', reloadAt === 5 && (await none()) === '', `${reloadAt} before; left: ${await none(0)}`);

  await sleep(500);
  n = await startWithChild();
  const app = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => l.trim().endsWith(APP) || l.includes(`${APP} `)).filter((l) => !l.includes('--bloodflow-guard') && !/node|tauri-driver|WebKitWebDriver/.test(l)).map((l) => parseInt(l, 10));
  const mine = app.filter((pid) => { try { return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`HOME=${os.homedir()}\0`); } catch { return false; } });
  mine.forEach((pid) => process.kill(pid, 'SIGKILL'));
  const rest = await none();
  check('BloodFlow killed hard: nothing is left', mine.length === 1 && n === 3 && rest === '', `killed ${mine}; left: ${rest}`);
} catch (e) {
  check('went through', false, e.message.slice(0, 300));
  console.log('INFO log: ' + (await log().catch(() => '?')).slice(-600));
  await b.saveScreenshot(`${OUT}/java-failed.png`).catch(() => {});
}
await b.deleteSession().catch(() => {});
process.exit(process.exitCode || 0);
