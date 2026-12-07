// BloodCalc expression engine (no eval). GPL-2.0-only.
// Grammar: + - * / ^ %, unary minus, brackets, sqrt(), and the constants pi, e, ans.
(function () {
  'use strict';
  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9.]/.test(c)) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        if (src[j] === 'e' && /[-+0-9]/.test(src[j + 1] || '')) { j++; if (/[-+]/.test(src[j])) j++; while (/[0-9]/.test(src[j] || '')) j++; }
        const s = src.slice(i, j);
        if ((s.match(/\./g) || []).length > 1) throw new Error('A number has two decimal points');
        out.push({ t: 'num', v: parseFloat(s) });
        i = j;
        continue;
      }
      if (/[a-zπ]/i.test(c)) {
        let j = i;
        while (j < src.length && /[a-zπ]/i.test(src[j])) j++;
        out.push({ t: 'id', v: src.slice(i, j).toLowerCase() });
        i = j;
        continue;
      }
      const map = { '×': '*', '÷': '/', '−': '-', '√': 'sqrt' };
      const v = map[c] || c;
      if (v === 'sqrt') { out.push({ t: 'id', v }); i++; continue; }
      if ('+-*/^%()'.includes(v)) { out.push({ t: 'op', v }); i++; continue; }
      throw new Error(`Unknown symbol ${c}`);
    }
    return out;
  }

  function evaluate(src, ans) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const take = () => toks[p++];
    const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;

    function expr() {
      let v = term();
      while (isOp('+') || isOp('-')) {
        const op = take().v;
        let r = term();
        if (r && r.pct) r = (v * r.value) / 100; // 50 + 10% = 55
        v = op === '+' ? v + num(r) : v - num(r);
      }
      return num(v);
    }
    const more = () => isOp('*') || isOp('/') || (peek() && (peek().t === 'num' || peek().t === 'id' || isOp('(')));
    function term() {
      const first = unary();
      if (!more()) return first; // keeps a trailing % visible to expr(): 50 + 10% = 55
      let v = num(first);
      while (more()) {
        const op = isOp('*') || isOp('/') ? take().v : '*'; // implicit multiplication: 2(3) or 2pi
        const r = num(unary());
        if (op === '/' && r === 0) throw new Error('Cannot divide by zero');
        v = op === '*' ? v * r : v / r;
      }
      return v;
    }
    function unary() {
      if (isOp('-')) { take(); return -num(unary()); }
      if (isOp('+')) { take(); return num(unary()); }
      return power();
    }
    function power() {
      const base = postfix();
      if (isOp('^')) { take(); return { value: Math.pow(num(base), num(unary())) }; }
      return base;
    }
    function postfix() {
      const v = num(atom());
      if (isOp('%')) { take(); return { value: v, pct: true }; }
      return v;
    }
    function atom() {
      const tk = take();
      if (!tk) throw new Error('The expression is incomplete');
      if (tk.t === 'num') return tk.v;
      if (tk.t === 'op' && tk.v === '(') {
        const v = expr();
        if (isOp(')')) take(); // missing closing brackets are forgiven
        return v;
      }
      if (tk.t === 'id') {
        if (tk.v === 'pi' || tk.v === 'π') return Math.PI;
        if (tk.v === 'e') return Math.E;
        if (tk.v === 'ans') return ans || 0;
        if (tk.v === 'sqrt') {
          const v = num(isOp('(') ? atom() : unary());
          if (v < 0) throw new Error('No square root of a negative number');
          return Math.sqrt(v);
        }
        throw new Error(`Unknown name ${tk.v}`);
      }
      throw new Error(`Unexpected ${tk.v}`);
    }
    function num(v) {
      if (v && typeof v === 'object') return v.pct ? v.value / 100 : v.value;
      return v;
    }
    const v = expr();
    if (p < toks.length) throw new Error(`Unexpected ${toks[p].v}`);
    if (!Number.isFinite(v)) throw new Error('The result is too large');
    return v;
  }

  /** opts: { decimals: 0-15 (default 10), separator: group thousands with commas } */
  function format(v, opts) {
    opts = opts || {};
    const dec = Number.isInteger(opts.decimals) ? Math.max(0, Math.min(15, opts.decimals)) : 10;
    if (Object.is(v, -0)) v = 0;
    const abs = Math.abs(v);
    if (abs !== 0 && (abs >= 1e15 || abs < Math.pow(10, -dec))) return v.toExponential(Math.min(dec, 10)).replace(/\.?0+e/, 'e');
    let s = String(parseFloat(parseFloat(v.toPrecision(15)).toFixed(dec)));
    if (opts.separator) {
      const parts = s.split('.');
      s = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts[1] ? '.' + parts[1] : '');
    }
    return s;
  }

  window.BloodCalc = { evaluate, format };
})();
