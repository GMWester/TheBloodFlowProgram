// BloodClock — timers and stopwatch for The BloodFlow Program. GPL-2.0-only.
// State is stored as timestamps, so timers keep running while the module is unloaded.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const $ = (id) => document.getElementById(id);

  /** timers: {id, label, duration(ms), endsAt|null, remaining(ms, when paused), done} */
  let timers = await BloodFlow.storage.get('timers', []);
  /** stopwatch: {startedAt|null, elapsed(ms before start), laps: [ms]} */
  let sw = await BloodFlow.storage.get('stopwatch', { startedAt: null, elapsed: 0, laps: [] });
  let tab = await BloodFlow.storage.get('tab', 'timers');
  let settings = await BloodFlow.settings.all();
  BloodFlow.settings.onChange((s) => { settings = s; });
  $('m').value = settings.defaultMinutes || 5;

  // Keeps the Android home-screen "Next timer" widget in step (no-op on other platforms).
  function pushWidget() {
    const now = Date.now();
    const next = timers.filter((t) => t.endsAt && !t.done && t.endsAt > now).sort((a, b) => a.endsAt - b.endsAt)[0];
    BloodFlow.widgets.update('next-timer', next
      ? { title: 'Next timer', endsAt: next.endsAt, subtitle: next.label, doneText: 'Finished' }
      : { title: 'Next timer', value: 'No timer running', subtitle: '' });
  }
  const saveTimers = () => { pushWidget(); return BloodFlow.storage.set('timers', timers); };
  const saveSw = () => BloodFlow.storage.set('stopwatch', sw);
  const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
  const fmtTimer = (ms) => {
    const t = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };
  const fmtSw = (ms) => {
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
    return (h ? `${h}:${pad(m)}` : pad(m)) + `:${pad(s)}.${pad(cs)}`;
  };
  const remaining = (t) => (t.endsAt ? t.endsAt - Date.now() : t.remaining);

  // ---------------------------------------------------------------- alarm sound
  let audio = null;
  function beep() {
    if (settings.vibrate && navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (settings.sound === 'silent') return;
    const notes = settings.sound === 'chime' ? [659, 784, 988] : [880, 880, 880];
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const now = audio.currentTime;
      for (let i = 0; i < 3; i++) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = settings.sound === 'chime' ? 'triangle' : 'sine';
        o.frequency.value = notes[i];
        g.gain.setValueAtTime(0.0001, now + i * 0.35);
        g.gain.exponentialRampToValueAtTime(0.3, now + i * 0.35 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.35 + 0.25);
        o.connect(g).connect(audio.destination);
        o.start(now + i * 0.35);
        o.stop(now + i * 0.35 + 0.3);
      }
    } catch { /* audio unavailable */ }
  }

  // ---------------------------------------------------------------- tabs
  function showTab(name) {
    tab = name;
    BloodFlow.storage.set('tab', name);
    for (const t of ['timers', 'stopwatch']) {
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      $(t).hidden = t !== name;
    }
  }
  $('tab-timers').addEventListener('click', () => showTab('timers'));
  $('tab-stopwatch').addEventListener('click', () => showTab('stopwatch'));

  // ---------------------------------------------------------------- timers
  function addTimer(ms, label) {
    if (ms <= 0) return BloodFlow.toast('Set a time longer than zero', { kind: 'error' });
    timers.unshift({ id: Date.now().toString(36), label: label || fmtTimer(ms) + ' timer', duration: ms, endsAt: Date.now() + ms, remaining: ms, done: false });
    saveTimers();
    drawTimers();
  }
  $('new-timer').addEventListener('submit', (e) => {
    e.preventDefault();
    const ms = ((+$('h').value || 0) * 3600 + (+$('m').value || 0) * 60 + (+$('s').value || 0)) * 1000;
    addTimer(ms, $('label').value.trim());
    $('label').value = '';
  });
  for (const [label, min] of [['1 min', 1], ['3 min', 3], ['5 min', 5], ['10 min', 10], ['15 min', 15], ['25 min', 25], ['1 hour', 60]]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => addTimer(min * 60000, `${label} timer`));
    $('presets').append(b);
  }

  const timerEls = new Map();
  function drawTimers() {
    const list = $('timer-list');
    list.replaceChildren();
    timerEls.clear();
    for (const t of timers) {
      const li = document.createElement('li');
      li.className = 'timer' + (t.done ? ' done' : '');
      const time = document.createElement('div'); time.className = 'time';
      const name = document.createElement('div'); name.className = 'name'; name.textContent = t.label;
      const btns = document.createElement('div'); btns.className = 'btns';
      const bar = document.createElement('div'); bar.className = 'bar';
      const mk = (text, cls, fn) => { const b = document.createElement('button'); b.className = 'bf-btn ' + cls; b.textContent = text; b.addEventListener('click', fn); return b; };
      if (t.done) {
        btns.append(mk('Restart', 'primary', () => { Object.assign(t, { endsAt: Date.now() + t.duration, remaining: t.duration, done: false }); saveTimers(); drawTimers(); }));
      } else if (t.endsAt) {
        btns.append(mk('Pause', '', () => { t.remaining = remaining(t); t.endsAt = null; saveTimers(); drawTimers(); }));
      } else {
        btns.append(mk('Resume', 'primary', () => { t.endsAt = Date.now() + t.remaining; saveTimers(); drawTimers(); }));
      }
      btns.append(mk('Remove', 'quiet', () => { timers = timers.filter((x) => x !== t); saveTimers(); drawTimers(); }));
      li.append(time, btns, name, bar);
      list.append(li);
      timerEls.set(t.id, { time, bar, li });
    }
    tick();
  }

  // ---------------------------------------------------------------- stopwatch
  const swElapsed = () => sw.elapsed + (sw.startedAt ? Date.now() - sw.startedAt : 0);
  function drawSw() {
    $('sw-start').textContent = sw.startedAt ? 'Stop' : sw.elapsed ? 'Resume' : 'Start';
    $('sw-lap').disabled = !sw.startedAt;
    $('sw-reset').disabled = !!sw.startedAt || !sw.elapsed;
    const laps = $('laps');
    laps.replaceChildren();
    const splits = sw.laps.map((t, i) => t - (sw.laps[i - 1] || 0));
    const best = Math.min(...splits), worst = Math.max(...splits);
    splits.forEach((d, i) => {
      const li = document.createElement('li');
      const a = document.createElement('span'); a.textContent = `Lap ${i + 1}`;
      const b = document.createElement('span'); b.textContent = fmtSw(d);
      if (splits.length > 2 && d === best) b.className = 'best';
      if (splits.length > 2 && d === worst) b.className = 'worst';
      li.append(a, b);
      laps.prepend(li);
    });
  }
  $('sw-start').addEventListener('click', () => {
    if (sw.startedAt) { sw.elapsed = swElapsed(); sw.startedAt = null; } else sw.startedAt = Date.now();
    saveSw(); drawSw();
  });
  $('sw-lap').addEventListener('click', () => { sw.laps.push(swElapsed()); saveSw(); drawSw(); });
  $('sw-reset').addEventListener('click', () => { sw = { startedAt: null, elapsed: 0, laps: [] }; saveSw(); drawSw(); tick(); });

  // ---------------------------------------------------------------- loop
  let lastTitle = '';
  function tick() {
    let changed = false;
    for (const t of timers) {
      const el = timerEls.get(t.id);
      const left = remaining(t);
      if (!t.done && t.endsAt && left <= 0) {
        t.done = true; t.endsAt = null; t.remaining = 0; changed = true;
        beep();
        BloodFlow.toast(`${t.label} finished`);
      }
      if (el) {
        el.time.textContent = fmtTimer(t.done ? 0 : left);
        el.bar.style.width = `${t.done ? 100 : Math.min(100, (1 - left / t.duration) * 100)}%`;
      }
    }
    if (changed) { saveTimers(); drawTimers(); return; }
    $('sw-time').textContent = fmtSw(swElapsed());
    const running = timers.find((t) => t.endsAt && !t.done);
    const title = running ? `BloodClock, ${fmtTimer(remaining(running))}` : 'BloodClock';
    if (title !== lastTitle) { lastTitle = title; BloodFlow.setTitle(title); }
  }
  setInterval(tick, 100);

  // Timers that ended while the module was closed are shown as finished, quietly.
  for (const t of timers) if (!t.done && t.endsAt && remaining(t) <= 0) Object.assign(t, { done: true, endsAt: null, remaining: 0 });
  saveTimers();
  showTab(tab);
  drawTimers();
  drawSw();
})();
