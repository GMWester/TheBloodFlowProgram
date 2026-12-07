// BloodCalc — calculator and graphing module for The BloodFlow Program. GPL-2.0-only.
(async function () {
  'use strict';
  await BloodFlow.ready();
  const $ = (id) => document.getElementById(id);
  const S = BloodFlow.storage;

  // ------------------------------------------------------------------ state
  let settings = await BloodFlow.settings.all();
  let history = await S.get('history', []);
  let ans = await S.get('ans', 0);
  let angle = await S.get('angle', 'rad');
  let tab = await S.get('tab', 'calc');
  let sci = await S.get('sci', false);
  const env = { vars: await S.get('vars', {}), funcs: {}, angle, ans };
  const funcSrc = await S.get('funcs', {}); // name -> "f(x) = ..."
  for (const src of Object.values(funcSrc)) { try { BloodCalc.run(src, env); } catch { /* ignore broken */ } }

  const fmt = (v) => BloodCalc.format(v, { decimals: settings.decimals, separator: settings.separator });
  const plain = (v) => BloodCalc.format(v, { decimals: settings.decimals });

  // ------------------------------------------------------------------ tabs
  function showTab(name) {
    tab = name;
    S.set('tab', name);
    for (const t of ['calc', 'graph']) {
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      $(t + '-view').hidden = t !== name;
    }
    if (name === 'graph') { ensureGraph(); graph.resize(); }
  }
  $('tab-calc').addEventListener('click', () => showTab('calc'));
  $('tab-graph').addEventListener('click', () => showTab('graph'));

  function drawAngle() {
    $('angle').textContent = angle === 'deg' ? 'DEG' : 'RAD';
    $('angle').title = angle === 'deg' ? 'Angles in degrees (tap for radians)' : 'Angles in radians (tap for degrees)';
  }
  $('angle').addEventListener('click', () => {
    angle = angle === 'deg' ? 'rad' : 'deg';
    env.angle = angle;
    S.set('angle', angle);
    drawAngle();
    preview();
    if (graph) refreshCurves();
  });

  // ------------------------------------------------------------------ calculator
  const exprEl = $('expr'), resultEl = $('result');
  let justEvaluated = false;

  function setResult(text, cls) {
    resultEl.textContent = text;
    resultEl.className = 'result' + (cls ? ' ' + cls : '');
  }

  function showBases(v) {
    const b = settings.showBases !== false && Number.isInteger(v) && Math.abs(v) >= 2 ? BloodCalc.bases(v) : null;
    $('bases').hidden = !b;
    if (!b) return;
    $('bases').replaceChildren(...[['HEX', b.hex], ['OCT', b.oct], ['BIN', b.bin]].map(([k, val]) => {
      const s = document.createElement('span');
      const label = document.createElement('b');
      label.textContent = k;
      s.append(label, val);
      s.title = 'Copy';
      s.addEventListener('click', () => { navigator.clipboard?.writeText(val).then(() => BloodFlow.toast(`Copied ${val}`)).catch(() => {}); });
      return s;
    }));
  }

  function preview() {
    const src = exprEl.value.trim();
    env.ans = ans;
    if (!src) { setResult('0'); showBases(0); return; }
    try {
      // only preview plain expressions; assignments and definitions run on "="
      if (/^[A-Za-z_]\w*\s*(\([^)]*\))?\s*=/.test(src) || /=/.test(src)) { setResult('Press = to run', 'note'); $('bases').hidden = true; return; }
      const v = BloodCalc.evaluate(src, ans, env);
      setResult(fmt(v));
      showBases(v);
    } catch { setResult(''); $('bases').hidden = true; }
  }

  function remember(entry) {
    if (settings.keepHistory === false) return;
    history.unshift(entry);
    history = history.slice(0, 200);
    S.set('history', history);
  }

  function commit() {
    const src = exprEl.value.trim();
    if (!src) return;
    env.ans = ans;
    try {
      const r = BloodCalc.run(src, env);
      if (r.kind === 'fdef') {
        funcSrc[r.name] = src;
        S.set('funcs', funcSrc);
        setResult(`${r.name} defined`, 'note');
        remember({ e: src, note: `${r.name} defined` });
        drawMemory();
        if (graph) refreshCurves();
        justEvaluated = true;
        $('bases').hidden = true;
        return drawHistory();
      }
      const v = r.value;
      if (r.kind === 'assign') {
        S.set('vars', env.vars);
        drawMemory();
        if (graph) refreshCurves();
      }
      ans = v;
      S.set('ans', ans);
      const shown = r.kind === 'assign' ? `${r.name} = ${fmt(v)}` : r.kind === 'solve' ? `${r.name} = ${fmt(v)}` : fmt(v);
      remember({ e: src, v, label: r.kind === 'value' ? undefined : shown });
      BloodFlow.widgets.update('quick', { title: 'Last result', value: fmt(v), subtitle: src });
      exprEl.value = r.kind === 'value' ? plain(v) : '';
      setResult(shown, r.kind === 'value' ? '' : 'note');
      showBases(v);
      justEvaluated = true;
      drawHistory();
    } catch (err) {
      setResult(err.message, 'error');
      $('bases').hidden = true;
    }
  }

  function insert(k) {
    if (k === 'C') { exprEl.value = ''; justEvaluated = false; return preview(); }
    if (k === 'back') { exprEl.value = exprEl.value.slice(0, -1); justEvaluated = false; return preview(); }
    if (k === '=') return commit();
    if (k === 'fx') { sci = !sci; S.set('sci', sci); return drawSci(); }
    // A digit or function right after a result starts a new calculation; an operator continues it.
    if (justEvaluated && /^[0-9.(a-z]/i.test(k) && k !== ' mod ') exprEl.value = '';
    justEvaluated = false;
    const el = exprEl;
    const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? el.value.length;
    if (document.activeElement === el) {
      el.value = el.value.slice(0, start) + k + el.value.slice(end);
      el.setSelectionRange(start + k.length, start + k.length);
    } else {
      el.value += k;
    }
    preview();
  }

  function drawSci() {
    $('sci').hidden = !sci;
    $('fx').setAttribute('aria-pressed', String(sci));
  }

  function drawHistory() {
    const list = $('history');
    list.replaceChildren();
    if (!history.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Results you calculate appear here.';
      return list.append(li);
    }
    for (const item of history) {
      const value = typeof item.v === 'number' ? item.v : item.r !== undefined ? parseFloat(String(item.r).replace(/,/g, '')) : null;
      const li = document.createElement('li');
      const b = document.createElement('button');
      const e = document.createElement('span'); e.className = 'e'; e.textContent = item.e + (item.note ? '' : ' =');
      const r = document.createElement('span'); r.className = 'r'; r.textContent = item.note || item.label || (value !== null ? fmt(value) : '');
      b.append(e, r);
      b.title = value !== null ? 'Use this result' : 'Edit';
      b.addEventListener('click', () => {
        const text = value !== null && !item.note ? plain(value) : item.e;
        exprEl.value = justEvaluated || value === null ? text : exprEl.value + text;
        justEvaluated = false;
        preview();
      });
      li.append(b);
      list.append(li);
    }
  }

  function drawMemory() {
    const list = $('memory');
    list.replaceChildren();
    const rows = [
      ...Object.entries(env.vars).map(([k, v]) => ({ text: `${k} = ${fmt(v)}`, insert: k, del: () => { delete env.vars[k]; S.set('vars', env.vars); } })),
      ...Object.entries(funcSrc).map(([k, src]) => ({ text: src, insert: `${k}(`, del: () => { delete funcSrc[k]; delete env.funcs[k]; S.set('funcs', funcSrc); } })),
    ];
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'None yet.';
      return list.append(li);
    }
    for (const r of rows) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = r.text;
      code.style.cursor = 'pointer';
      code.addEventListener('click', () => insert(r.insert));
      const del = document.createElement('button');
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${r.text}`);
      del.addEventListener('click', () => { r.del(); drawMemory(); preview(); if (graph) refreshCurves(); });
      li.append(code, del);
      list.append(li);
    }
  }

  $('keys').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (b) insert(b.dataset.k); });
  $('sci').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (b) insert(b.dataset.k); });
  $('clear').addEventListener('click', () => { history = []; S.set('history', history); drawHistory(); });
  $('kbd').addEventListener('click', () => {
    const on = exprEl.getAttribute('inputmode') === 'none';
    exprEl.setAttribute('inputmode', on ? 'text' : 'none');
    $('kbd').setAttribute('aria-pressed', String(on));
    exprEl.focus();
  });
  exprEl.addEventListener('input', () => { justEvaluated = false; preview(); });
  exprEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  window.addEventListener('keydown', (e) => {
    if (tab !== 'calc' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.activeElement === exprEl || document.activeElement?.tagName === 'INPUT') return;
    const k = e.key;
    if (k === 'Enter' || k === '=') { e.preventDefault(); return insert('='); }
    if (k === 'Escape') { e.preventDefault(); return insert('C'); }
    if (k === 'Backspace') { e.preventDefault(); return insert('back'); }
    if (/^[0-9.+\-*/^%()!,a-z]$/i.test(k)) { e.preventDefault(); insert(k); }
  });

  // ------------------------------------------------------------------ graph
  const COLORS = ['#e0302a', '#ff8a1f', '#3b82f6', '#22a861', '#a855f7', '#d4a800', '#ec4899', '#14b8a6'];
  let graph = null;
  let curves = await S.get('graph', null) || { list: [{ src: 'y = sin(x)', on: true }, { src: 'y = x^2/4 - 1', on: true }], view: null };
  let viewTimer = null;

  function ensureGraph() {
    if (graph) return;
    graph = new BloodGraph($('plot'), {
      grid: settings.graphGrid !== false,
      keyPoints: settings.keyPoints !== false && (curves.keyPoints !== false),
      paramMax: Number(settings.paramRange) > 0 ? Number(settings.paramRange) : 2 * Math.PI,
      format: (v) => BloodCalc.format(v, { decimals: 4 }),
      onView: (v) => { clearTimeout(viewTimer); viewTimer = setTimeout(() => { curves.view = { ...v }; S.set('graph', curves); }, 400); },
      onTrace: (p) => {
        const el = $('trace');
        el.hidden = !p;
        if (!p) return;
        const what = { root: 'Root', minimum: 'Minimum', maximum: 'Maximum', 'y-intercept': 'y-intercept', intersection: 'Intersection' }[p.kind] || 'Point';
        el.innerHTML = '';
        const b = document.createElement('b');
        b.textContent = what + '  ';
        el.append(b, `x = ${BloodCalc.format(p.x, { decimals: 6 })},  y = ${BloodCalc.format(p.y, { decimals: 6 })}`);
        el.style.borderColor = p.color;
      },
    });
    if (curves.view) graph.setView(curves.view);
    $('kp').setAttribute('aria-pressed', String(graph.opts.keyPoints));
    drawFuncs();
    refreshCurves();
  }

  function compileAll() {
    return curves.list.map((c, i) => {
      const color = COLORS[i % COLORS.length];
      if (!c.src.trim()) return { on: false, color, error: null };
      try { const g = BloodCalc.compileGraph(c.src, env); return { ...g, on: c.on !== false, color, error: null }; } catch (err) { return { on: false, color, error: err.message }; }
    });
  }

  function refreshCurves() {
    if (!graph) return;
    const compiled = compileAll();
    graph.setCurves(compiled);
    document.querySelectorAll('.func').forEach((row, i) => {
      const c = compiled[i];
      row.querySelector('input').classList.toggle('bad', !!(c && c.error));
      const err = row.querySelector('.err');
      err.textContent = c && c.error ? c.error : '';
      err.hidden = !(c && c.error);
    });
  }

  function saveCurves() { S.set('graph', curves); }

  function drawFuncs() {
    const list = $('funcs');
    list.replaceChildren();
    curves.list.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = 'func';
      li.style.setProperty('--c', COLORS[i % COLORS.length]);
      const dot = document.createElement('button');
      dot.className = 'dot';
      dot.setAttribute('aria-pressed', String(c.on !== false));
      dot.setAttribute('aria-label', c.on !== false ? 'Hide this curve' : 'Show this curve');
      dot.addEventListener('click', () => { c.on = c.on === false; saveCurves(); drawFuncs(); refreshCurves(); });
      const input = document.createElement('input');
      input.className = 'bf-input';
      input.value = c.src;
      input.spellcheck = false;
      input.autocapitalize = 'off';
      input.setAttribute('aria-label', `Curve ${i + 1}`);
      let t = null;
      input.addEventListener('input', () => { c.src = input.value; clearTimeout(t); t = setTimeout(() => { saveCurves(); refreshCurves(); }, 250); });
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', 'Remove this curve');
      del.addEventListener('click', () => { curves.list.splice(i, 1); saveCurves(); drawFuncs(); refreshCurves(); });
      const err = document.createElement('div');
      err.className = 'err';
      err.hidden = true;
      li.append(dot, input, del, err);
      list.append(li);
    });
  }

  $('add-func').addEventListener('click', () => {
    curves.list.push({ src: '', on: true });
    saveCurves();
    drawFuncs();
    refreshCurves();
    const inputs = document.querySelectorAll('.func input');
    inputs[inputs.length - 1]?.focus();
  });
  $('zin').addEventListener('click', () => graph.zoom(1.5));
  $('zout').addEventListener('click', () => graph.zoom(1 / 1.5));
  $('home').addEventListener('click', () => graph.reset());
  $('kp').addEventListener('click', () => {
    graph.opts.keyPoints = !graph.opts.keyPoints;
    curves.keyPoints = graph.opts.keyPoints;
    saveCurves();
    $('kp').setAttribute('aria-pressed', String(graph.opts.keyPoints));
    graph.draw();
  });

  // ------------------------------------------------------------------ settings & sync
  BloodFlow.settings.onChange((s) => {
    settings = s;
    preview();
    drawHistory();
    drawMemory();
    if (graph) {
      graph.opts.grid = s.graphGrid !== false;
      graph.opts.paramMax = Number(s.paramRange) > 0 ? Number(s.paramRange) : 2 * Math.PI;
      graph.draw();
    }
  });
  BloodFlow.theme.onChange(() => graph && graph.draw());
  S.onChange((c) => {
    if (c.key === 'history') { history = c.value || []; drawHistory(); }
    if (c.key === 'ans') ans = c.value || 0;
  });

  drawAngle();
  drawSci();
  drawHistory();
  drawMemory();
  preview();
  showTab(tab);
})();
