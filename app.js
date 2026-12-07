// BloodCalc — calculator module for The BloodFlow Program. GPL-2.0-only.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const exprEl = document.getElementById('expr');
  const resultEl = document.getElementById('result');
  const histEl = document.getElementById('history');
  let history = await BloodFlow.storage.get('history', []);
  let ans = await BloodFlow.storage.get('ans', 0);
  let justEvaluated = false;
  let settings = await BloodFlow.settings.all();
  const fmt = (v) => BloodCalc.format(v, { decimals: settings.decimals, separator: settings.separator });
  const plain = (v) => BloodCalc.format(v, { decimals: settings.decimals });
  BloodFlow.settings.onChange((s) => { settings = s; preview(); drawHistory(); });
  BloodFlow.storage.onChange((c) => { if (c.key === 'history') { history = c.value || []; drawHistory(); } });

  function preview() {
    const src = exprEl.value.trim();
    resultEl.classList.remove('error');
    if (!src) { resultEl.textContent = '0'; return; }
    try { resultEl.textContent = fmt(BloodCalc.evaluate(src, ans)); } catch { resultEl.textContent = ''; }
  }

  function commit() {
    const src = exprEl.value.trim();
    if (!src) return;
    try {
      const v = BloodCalc.evaluate(src, ans);
      ans = v;
      if (settings.keepHistory !== false) {
        history.unshift({ e: src, v });
        history = history.slice(0, 100);
        BloodFlow.storage.set('history', history);
      }
      BloodFlow.storage.set('ans', ans);
      BloodFlow.widgets.update('quick', { title: 'Last result', value: fmt(v), subtitle: src });
      exprEl.value = plain(v);
      resultEl.textContent = fmt(v);
      justEvaluated = true;
      drawHistory();
    } catch (err) {
      resultEl.textContent = err.message;
      resultEl.classList.add('error');
    }
  }

  function insert(k) {
    if (k === 'C') { exprEl.value = ''; justEvaluated = false; return preview(); }
    if (k === 'back') { exprEl.value = exprEl.value.slice(0, -1); justEvaluated = false; return preview(); }
    if (k === '=') return commit();
    // Typing a digit right after a result starts a new calculation; an operator continues it.
    if (justEvaluated && /^[0-9.(]|^sqrt|^ans/.test(k)) exprEl.value = '';
    justEvaluated = false;
    exprEl.value += k;
    preview();
  }

  function drawHistory() {
    histEl.replaceChildren();
    if (!history.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Results you calculate appear here.';
      histEl.append(li);
      return;
    }
    for (const item of history) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      const value = typeof item.v === 'number' ? item.v : parseFloat(String(item.r).replace(/,/g, ''));
      const e = document.createElement('span'); e.className = 'e'; e.textContent = item.e + ' =';
      const r = document.createElement('span'); r.className = 'r'; r.textContent = fmt(value);
      b.append(e, r);
      b.title = 'Use this result';
      b.addEventListener('click', () => { exprEl.value = justEvaluated ? plain(value) : exprEl.value + plain(value); justEvaluated = false; preview(); });
      li.append(b);
      histEl.append(li);
    }
  }

  document.getElementById('keys').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (b) insert(b.dataset.k);
  });
  document.getElementById('clear').addEventListener('click', () => {
    history = [];
    BloodFlow.storage.set('history', history);
    drawHistory();
  });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Enter' || k === '=') { e.preventDefault(); return insert('='); }
    if (k === 'Escape') { e.preventDefault(); return insert('C'); }
    if (k === 'Backspace') { e.preventDefault(); return insert('back'); }
    if (/^[0-9.+\-*/^%()]$/.test(k)) { e.preventDefault(); insert(k); }
  });
  exprEl.addEventListener('input', () => { justEvaluated = false; preview(); });

  drawHistory();
  preview();
})();
