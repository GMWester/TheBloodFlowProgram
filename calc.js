// BloodCalc maths engine. GPL-2.0-only. No eval(): tokenizer -> parser -> syntax tree -> evaluator.
//
// Numbers: 12, 1.5e-3, 0x1F (hex), 0b1010 (binary), 0o17 (octal)
// Operators: + - * / ^ (power, right-assoc), % (percent), ! (factorial), mod, implicit multiplication (2x, 3(4), 2pi)
// Constants: pi π, e, phi φ, tau τ, inf ∞, ans
// Variables: a = 5        Functions: f(x) = x^2 + 1   (then f(3), and graphable)
// Functions:
//   trig        sin cos tan sec csc cot asin acos atan atan2(y,x) (degrees or radians, see angle mode)
//   hyperbolic  sinh cosh tanh asinh acosh atanh
//   powers/logs sqrt cbrt root(x,n) exp ln log(x) log(x,base) log2 log10
//   rounding    abs sign floor ceil round(x[,digits]) trunc frac
//   integers    gcd lcm ncr(n,r) npr(n,r) fact(n) gamma(x) mod(a,b) isprime(n)
//   statistics  min max mean median stdev pstdev variance pvariance total(...) count(...)
//   other       hypot deg(rad) rad(deg) rand() randint(a,b) bitand bitor bitxor shl shr
//   calculus    diff(f, x, at) / diff(f, at)          derivative
//               integ(f, x, a, b) / integ(f, a, b)    definite integral
//               solve(f, x, guess) / solve(f, guess)  root of f = 0 near guess
//               sum(f, k, from, to) / prod(f, k, from, to)
(function () {
  'use strict';

  // ------------------------------------------------------------------ tokenizer
  const SYMBOLS = { '×': '*', '·': '*', '÷': '/', '−': '-', '√': 'sqrt', 'π': 'pi', 'θ': 'theta', 'φ': 'phi', 'τ': 'tau', '∞': 'inf', '²': '^2', '³': '^3' };

  function tokenize(src) {
    const out = [];
    let i = 0;
    src = String(src);
    while (i < src.length) {
      let c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (SYMBOLS[c] && c !== 'π' && c !== 'θ' && c !== 'φ' && c !== 'τ') {
        const rep = SYMBOLS[c];
        if (rep === '^2' || rep === '^3') { out.push({ t: 'op', v: '^' }, { t: 'num', v: Number(rep[1]) }); i++; continue; }
        if (rep === 'sqrt' || rep === 'inf') { out.push({ t: 'id', v: rep }); i++; continue; }
        out.push({ t: 'op', v: rep }); i++; continue;
      }
      // based literals
      const based = /^0([xXbBoO])([0-9a-fA-F_]+)/.exec(src.slice(i));
      if (based) {
        const base = { x: 16, b: 2, o: 8 }[based[1].toLowerCase()];
        const digits = based[2].replace(/_/g, '');
        const v = parseInt(digits, base);
        if (Number.isNaN(v) || !new RegExp(base === 16 ? '^[0-9a-f]+$' : base === 8 ? '^[0-7]+$' : '^[01]+$', 'i').test(digits)) throw new Error(`"${based[0]}" is not a valid number`);
        out.push({ t: 'num', v });
        i += based[0].length;
        continue;
      }
      if (/[0-9.]/.test(c)) {
        const m = /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(src.slice(i));
        if (!m) throw new Error('Unexpected "."');
        if (/^\d+\.\d*\./.test(src.slice(i))) throw new Error('A number has two decimal points');
        out.push({ t: 'num', v: parseFloat(m[0]) });
        i += m[0].length;
        continue;
      }
      if (/[A-Za-z_πθφτ]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_πθφτ]/.test(src[j])) j++;
        let name = src.slice(i, j);
        if (SYMBOLS[name]) name = SYMBOLS[name];
        out.push({ t: 'id', v: name });
        i = j;
        continue;
      }
      if ('+-*/^%!(),=<>'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
      throw new Error(`Unknown symbol "${c}"`);
    }
    return out;
  }

  // ------------------------------------------------------------------ parser (precedence climbing)
  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const isOp = (v) => toks[p] && toks[p].t === 'op' && toks[p].v === v;
    const isId = (v) => toks[p] && toks[p].t === 'id' && toks[p].v === v;
    const expect = (v) => { if (!isOp(v)) throw new Error(`Expected "${v}"`); p++; };

    function statement() {
      // f(x, y) = body   |   a = expr   |   expr   |   lhs = rhs (equation, for solve/graph)
      if (toks[0] && toks[0].t === 'id') {
        const eq = toks.findIndex((t) => t.t === 'op' && t.v === '=');
        if (eq === 1 && !BUILTINS[toks[0].v] && !CONSTANTS[toks[0].v] && !['y', 'r'].includes(toks[0].v)) {
          p = 2;
          return { t: 'assign', name: toks[0].v, expr: expr() };
        }
        if (eq > 1 && toks[1].t === 'op' && toks[1].v === '(' && !BUILTINS[toks[0].v]) {
          // f(a, b) = ...
          const params = [];
          let k = 2;
          while (k < eq - 1) {
            if (toks[k].t !== 'id') throw new Error('Function parameters must be names');
            params.push(toks[k].v);
            k++;
            if (toks[k].t === 'op' && toks[k].v === ',') k++;
          }
          if (!(toks[eq - 1].t === 'op' && toks[eq - 1].v === ')')) throw new Error('Expected ")" before "="');
          p = eq + 1;
          return { t: 'fdef', name: toks[0].v, params, body: expr() };
        }
      }
      const left = expr();
      if (isOp('=')) { p++; return { t: 'eq', a: left, b: expr() }; }
      return left;
    }

    function expr() {
      let a = term();
      while (isOp('+') || isOp('-')) {
        const op = toks[p++].v;
        a = { t: 'bin', op, a, b: term() };
      }
      return a;
    }
    const startsFactor = () => {
      const t = peek();
      return t && (t.t === 'num' || (t.t === 'id' && t.v !== 'mod') || (t.t === 'op' && t.v === '('));
    };
    function term() {
      let a = unary();
      for (;;) {
        if (isOp('*') || isOp('/')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: unary() }; }
        else if (isId('mod')) { p++; a = { t: 'bin', op: 'mod', a, b: unary() }; }
        else if (startsFactor()) a = { t: 'bin', op: '*', a, b: power() }; // implicit: 2x, 3(4), 2pi
        else break;
      }
      return a;
    }
    function unary() {
      if (isOp('-')) { p++; return { t: 'neg', a: unary() }; }
      if (isOp('+')) { p++; return unary(); }
      return power();
    }
    function power() {
      const base = postfix();
      if (isOp('^')) { p++; return { t: 'bin', op: '^', a: base, b: unary() }; }
      return base;
    }
    function postfix() {
      let a = atom();
      for (;;) {
        if (isOp('!')) { p++; a = { t: 'call', name: 'fact', args: [a] }; }
        else if (isOp('%')) { p++; a = { t: 'pct', a }; }
        else break;
      }
      return a;
    }
    function atom() {
      const tk = toks[p++];
      if (!tk) throw new Error('The expression is incomplete');
      if (tk.t === 'num') return { t: 'num', v: tk.v };
      if (tk.t === 'op' && tk.v === '(') {
        const first = expr();
        if (isOp(',')) { // tuple, e.g. parametric (cos(t), sin(t))
          const items = [first];
          while (isOp(',')) { p++; items.push(expr()); }
          if (isOp(')')) p++;
          return { t: 'tuple', items };
        }
        if (isOp(')')) p++; // missing closing brackets are forgiven at the end
        return first;
      }
      if (tk.t === 'id') {
        if (isOp('(')) {
          p++;
          const args = [];
          if (!isOp(')')) {
            args.push(expr());
            while (isOp(',')) { p++; args.push(expr()); }
          }
          if (isOp(')')) p++;
          return { t: 'call', name: tk.v, args };
        }
        // sqrt 9, sin x (function without brackets takes the next factor)
        if (BUILTINS[tk.v] && BUILTINS[tk.v].arity === 1 && startsFactor()) return { t: 'call', name: tk.v, args: [power()] };
        return { t: 'var', name: tk.v };
      }
      throw new Error(`Unexpected "${tk.v}"`);
    }

    const tree = statement();
    if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}"`);
    return tree;
  }

  // ------------------------------------------------------------------ maths helpers
  const CONSTANTS = { pi: Math.PI, e: Math.E, phi: (1 + Math.sqrt(5)) / 2, tau: 2 * Math.PI, inf: Infinity };

  function gamma(z) {
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    z -= 1;
    const g = 7;
    const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
      12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
  }
  function factorial(n) {
    if (n < 0 && Number.isInteger(n)) throw new Error('Factorial of a negative whole number is undefined');
    if (Number.isInteger(n)) {
      if (n > 170) return Infinity;
      let r = 1;
      for (let i = 2; i <= n; i++) r *= i;
      return r;
    }
    return gamma(n + 1);
  }
  function choose(n, k) {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    return Math.round(r);
  }
  const gcd2 = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
  const sorted = (xs) => xs.slice().sort((a, b) => a - b);
  const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const variance = (xs, sample) => {
    if (xs.length < (sample ? 2 : 1)) throw new Error('Not enough values');
    const m = mean(xs);
    return xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - (sample ? 1 : 0));
  };
  const int = (v, name) => { if (!Number.isInteger(v)) throw new Error(`${name} needs whole numbers`); return v; };

  // arity: number of args, or -1 for any (>=1)
  const BUILTINS = {
    sin: { arity: 1, trig: 'in', f: Math.sin }, cos: { arity: 1, trig: 'in', f: Math.cos }, tan: { arity: 1, trig: 'in', f: Math.tan },
    sec: { arity: 1, trig: 'in', f: (x) => 1 / Math.cos(x) }, csc: { arity: 1, trig: 'in', f: (x) => 1 / Math.sin(x) }, cot: { arity: 1, trig: 'in', f: (x) => 1 / Math.tan(x) },
    asin: { arity: 1, trig: 'out', f: Math.asin }, acos: { arity: 1, trig: 'out', f: Math.acos }, atan: { arity: 1, trig: 'out', f: Math.atan },
    atan2: { arity: 2, trig: 'out', f: Math.atan2 },
    sinh: { arity: 1, f: Math.sinh }, cosh: { arity: 1, f: Math.cosh }, tanh: { arity: 1, f: Math.tanh },
    asinh: { arity: 1, f: Math.asinh }, acosh: { arity: 1, f: Math.acosh }, atanh: { arity: 1, f: Math.atanh },
    sqrt: { arity: 1, f: (x) => { if (x < 0) throw new Error('No square root of a negative number'); return Math.sqrt(x); } },
    cbrt: { arity: 1, f: Math.cbrt },
    root: { arity: 2, f: (x, n) => (x < 0 && n % 2 === 1 ? -Math.pow(-x, 1 / n) : Math.pow(x, 1 / n)) },
    exp: { arity: 1, f: Math.exp },
    ln: { arity: 1, f: (x) => { if (x <= 0) throw new Error('ln needs a positive number'); return Math.log(x); } },
    log: { arity: -1, f: (x, b) => { if (x <= 0) throw new Error('log needs a positive number'); return b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b); } },
    log2: { arity: 1, f: Math.log2 }, log10: { arity: 1, f: Math.log10 },
    abs: { arity: 1, f: Math.abs }, sign: { arity: 1, f: Math.sign }, floor: { arity: 1, f: Math.floor }, ceil: { arity: 1, f: Math.ceil },
    round: { arity: -1, f: (x, d) => { const k = Math.pow(10, d || 0); return Math.round(x * k) / k; } },
    trunc: { arity: 1, f: Math.trunc }, frac: { arity: 1, f: (x) => x - Math.trunc(x) },
    gcd: { arity: -1, f: (...xs) => xs.map((v) => int(v, 'gcd')).reduce(gcd2) },
    lcm: { arity: -1, f: (...xs) => xs.map((v) => int(v, 'lcm')).reduce((a, b) => Math.abs(a * b) / gcd2(a, b)) },
    ncr: { arity: 2, f: (n, r) => choose(int(n, 'nCr'), int(r, 'nCr')) },
    npr: { arity: 2, f: (n, r) => choose(int(n, 'nPr'), int(r, 'nPr')) * factorial(int(r, 'nPr')) },
    fact: { arity: 1, f: factorial }, gamma: { arity: 1, f: gamma },
    mod: { arity: 2, f: (a, b) => ((a % b) + b) % b },
    isprime: { arity: 1, f: (n) => { n = int(n, 'isprime'); if (n < 2) return 0; for (let i = 2; i * i <= n; i++) if (n % i === 0) return 0; return 1; } },
    min: { arity: -1, f: Math.min }, max: { arity: -1, f: Math.max },
    mean: { arity: -1, f: (...xs) => mean(xs) },
    median: { arity: -1, f: (...xs) => { const s = sorted(xs); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; } },
    stdev: { arity: -1, f: (...xs) => Math.sqrt(variance(xs, true)) }, pstdev: { arity: -1, f: (...xs) => Math.sqrt(variance(xs, false)) },
    variance: { arity: -1, f: (...xs) => variance(xs, true) }, pvariance: { arity: -1, f: (...xs) => variance(xs, false) },
    total: { arity: -1, f: (...xs) => xs.reduce((s, v) => s + v, 0) }, count: { arity: -1, f: (...xs) => xs.length },
    hypot: { arity: -1, f: Math.hypot },
    deg: { arity: 1, f: (x) => (x * 180) / Math.PI }, rad: { arity: 1, f: (x) => (x * Math.PI) / 180 },
    rand: { arity: 0, f: () => Math.random() },
    randint: { arity: 2, f: (a, b) => Math.floor(a + Math.random() * (b - a + 1)) },
    bitand: { arity: 2, f: (a, b) => Number(BigInt(int(a, 'bitand')) & BigInt(int(b, 'bitand'))) },
    bitor: { arity: 2, f: (a, b) => Number(BigInt(int(a, 'bitor')) | BigInt(int(b, 'bitor'))) },
    bitxor: { arity: 2, f: (a, b) => Number(BigInt(int(a, 'bitxor')) ^ BigInt(int(b, 'bitxor'))) },
    shl: { arity: 2, f: (a, b) => Number(BigInt(int(a, 'shl')) << BigInt(int(b, 'shl'))) },
    shr: { arity: 2, f: (a, b) => Number(BigInt(int(a, 'shr')) >> BigInt(int(b, 'shr'))) },
    // calculus functions are handled in evaluate() because their first argument is an expression
    diff: { arity: -1, lazy: true }, integ: { arity: -1, lazy: true }, solve: { arity: -1, lazy: true },
    sum: { arity: -1, lazy: true }, prod: { arity: -1, lazy: true },
  };

  // ------------------------------------------------------------------ evaluator
  /** env: { vars: {}, funcs: { name: { params, body } }, angle: 'rad'|'deg', ans } */
  function evaluate(node, env, scope) {
    scope = scope || {};
    const ev = (n, s) => evaluate(n, env, s || scope);
    switch (node.t) {
      case 'num': return node.v;
      case 'var': {
        const n = node.name;
        if (Object.prototype.hasOwnProperty.call(scope, n)) return scope[n];
        if (n === 'ans') return env.ans || 0;
        if (env.vars && Object.prototype.hasOwnProperty.call(env.vars, n)) return env.vars[n];
        if (Object.prototype.hasOwnProperty.call(CONSTANTS, n)) return CONSTANTS[n];
        throw new Error(`"${n}" is not defined. Set it first, e.g. ${n} = 2`);
      }
      case 'neg': return -ev(node.a);
      case 'pct': return ev(node.a) / 100;
      case 'tuple': throw new Error('A pair like (a, b) can only be graphed');
      case 'bin': {
        const a = ev(node.a);
        // a + b% = a + a*b/100, a - b% likewise
        if ((node.op === '+' || node.op === '-') && node.b.t === 'pct') {
          const pct = ev(node.b.a) / 100;
          return node.op === '+' ? a + a * pct : a - a * pct;
        }
        const b = ev(node.b);
        switch (node.op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': if (b === 0) throw new Error('Cannot divide by zero'); return a / b;
          case '^': {
            if (a < 0 && !Number.isInteger(b)) {
              // odd roots of negatives: (-8)^(1/3) = -2
              const inv = 1 / b;
              if (Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0) return -Math.pow(-a, b);
            }
            return Math.pow(a, b);
          }
          case 'mod': if (b === 0) throw new Error('Cannot divide by zero'); return ((a % b) + b) % b;
        }
        throw new Error(`Unknown operator ${node.op}`);
      }
      case 'call': return call(node, env, scope);
      case 'eq': return ev(node.a) - ev(node.b);
      default: throw new Error('Cannot evaluate this');
    }
  }

  function freeVar(node, preferred) {
    // the variable used in an expression, for diff/integ/solve with an implicit variable
    const names = new Set();
    (function walk(n) {
      if (!n) return;
      if (n.t === 'var' && !CONSTANTS[n.name] && n.name !== 'ans') names.add(n.name);
      for (const k of ['a', 'b', 'expr', 'body']) if (n[k]) walk(n[k]);
      if (n.args) n.args.forEach(walk);
      if (n.items) n.items.forEach(walk);
    })(node);
    if (names.has(preferred)) return preferred;
    return names.size === 1 ? [...names][0] : preferred;
  }

  function call(node, env, scope) {
    const name = node.name;
    const ev = (n, s) => evaluate(n, env, s || scope);
    const user = env.funcs && env.funcs[name];
    if (user && !BUILTINS[name]) {
      if (node.args.length !== user.params.length) throw new Error(`${name} needs ${user.params.length} value(s)`);
      const local = Object.assign({}, scope);
      user.params.forEach((pn, i) => { local[pn] = ev(node.args[i]); });
      env.depth = (env.depth || 0) + 1;
      if (env.depth > 200) { env.depth = 0; throw new Error(`${name} calls itself too often`); }
      try { return evaluate(user.body, env, local); } finally { env.depth--; }
    }
    const b = BUILTINS[name];
    if (!b) throw new Error(`Unknown function "${name}"`);
    if (b.lazy) return calculus(name, node.args, env, scope);
    const args = node.args.map((a) => ev(a));
    if (b.arity >= 0 && args.length !== b.arity && !(name === 'log' || name === 'round')) throw new Error(`${name} needs ${b.arity} value(s)`);
    if (b.arity === -1 && args.length === 0 && name !== 'rand') throw new Error(`${name} needs at least one value`);
    const deg = env.angle === 'deg';
    if (b.trig === 'in' && deg) args[0] = (args[0] * Math.PI) / 180;
    let r = b.f(...args);
    if (b.trig === 'out' && deg) r = (r * 180) / Math.PI;
    // tidy floating noise for exact trig values in degree mode (sin(180) = 0)
    if (b.trig === 'in' && Math.abs(r) < 1e-13) r = 0;
    return r;
  }

  function calculus(name, args, env, scope) {
    const ev = (n, s) => evaluate(n, env, s);
    const f = args[0];
    if (!f) throw new Error(`${name} needs an expression`);
    // explicit variable when the second argument is a bare name not otherwise defined
    let rest = args.slice(1);
    let v = 'x';
    if (rest.length && rest[0].t === 'var' && (rest.length >= (name === 'sum' || name === 'prod' || name === 'integ' ? 3 : 2))) {
      v = rest[0].name;
      rest = rest.slice(1);
    } else {
      v = freeVar(f, name === 'sum' || name === 'prod' ? 'k' : 'x');
    }
    const at = (x) => ev(f, Object.assign({}, scope, { [v]: x }));
    const nums = rest.map((a) => ev(a, scope));
    if (name === 'diff') {
      if (nums.length !== 1) throw new Error('diff(f, at) or diff(f, x, at)');
      const x0 = nums[0];
      const h = 1e-4 * Math.max(1, Math.abs(x0));
      // 5-point stencil
      return (-at(x0 + 2 * h) + 8 * at(x0 + h) - 8 * at(x0 - h) + at(x0 - 2 * h)) / (12 * h);
    }
    if (name === 'integ') {
      if (nums.length !== 2) throw new Error('integ(f, a, b) or integ(f, x, a, b)');
      return integrate(at, nums[0], nums[1]);
    }
    if (name === 'solve') {
      if (nums.length > 1) throw new Error('solve(f, guess) or solve(f, x, guess)');
      return solveRoot(at, nums.length ? nums[0] : 0);
    }
    // sum / prod
    if (nums.length !== 2) throw new Error(`${name}(f, k, from, to)`);
    const [from, to] = nums.map((n) => int(n, name));
    if (to - from > 1e6) throw new Error('That is too many terms (over a million)');
    let acc = name === 'sum' ? 0 : 1;
    for (let k = from; k <= to; k++) acc = name === 'sum' ? acc + at(k) : acc * at(k);
    return acc;
  }

  function integrate(f, a, b) {
    if (a === b) return 0;
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      // map infinite ranges onto (-1, 1) with x = t / (1 - t^2)
      const g = (t) => { const x = t / (1 - t * t); return f(x) * (1 + t * t) / ((1 - t * t) ** 2); };
      const lo = Number.isFinite(a) ? solveMap(a) : -1 + 1e-9;
      const hi = Number.isFinite(b) ? solveMap(b) : 1 - 1e-9;
      return simpson(g, lo, hi, 1e-10, 50);
    }
    return simpson(f, a, b, 1e-10, 50);
  }
  function solveMap(x) { // inverse of t / (1 - t^2) = x for t in (-1, 1)
    if (x === 0) return 0;
    return (-1 + Math.sqrt(1 + 4 * x * x)) / (2 * x);
  }
  function simpson(f, a, b, eps, depth) {
    const c = (a + b) / 2, fa = f(a), fb = f(b), fc = f(c);
    const whole = ((b - a) / 6) * (fa + 4 * fc + fb);
    let calls = 0;
    function rec(a, b, fa, fb, fc, whole, eps, depth) {
      if (++calls > 200000) throw new Error('The integral does not settle (try a smaller range)');
      const c = (a + b) / 2, d = (a + c) / 2, e = (c + b) / 2;
      const fd = f(d), fe = f(e);
      const left = ((c - a) / 6) * (fa + 4 * fd + fc), right = ((b - c) / 6) * (fc + 4 * fe + fb);
      if (depth <= 0 || Math.abs(left + right - whole) <= 15 * eps) return left + right + (left + right - whole) / 15;
      return rec(a, c, fa, fc, fd, left, eps / 2, depth - 1) + rec(c, b, fc, fb, fe, right, eps / 2, depth - 1);
    }
    const r = rec(a, b, fa, fb, fc, whole, eps, depth);
    if (!Number.isFinite(r)) throw new Error('The integral does not converge');
    return r;
  }
  function solveRoot(f, guess) {
    // Newton with numeric derivative, then a bracketing fallback around the guess.
    let x = guess;
    for (let i = 0; i < 60; i++) {
      const y = f(x);
      if (Math.abs(y) < 1e-13) return x;
      const h = 1e-6 * Math.max(1, Math.abs(x));
      const d = (f(x + h) - f(x - h)) / (2 * h);
      if (!Number.isFinite(d) || d === 0) break;
      const nx = x - y / d;
      if (!Number.isFinite(nx)) break;
      if (Math.abs(nx - x) < 1e-12 * Math.max(1, Math.abs(x))) return nx;
      x = nx;
    }
    if (Math.abs(f(x)) < 1e-9) return x;
    for (let span = 1; span < 1e7; span *= 2) {
      const steps = 200;
      let px = guess - span, py = f(px);
      for (let i = 1; i <= steps; i++) {
        const cx = guess - span + (2 * span * i) / steps, cy = f(cx);
        if (Number.isFinite(py) && Number.isFinite(cy) && (py === 0 || py * cy < 0)) return bisect(f, px, cx);
        px = cx; py = cy;
      }
    }
    throw new Error('No solution found near that guess');
  }
  function bisect(f, a, b) {
    let fa = f(a);
    for (let i = 0; i < 200; i++) {
      const m = (a + b) / 2, fm = f(m);
      if (fm === 0 || (b - a) / 2 < 1e-14 * Math.max(1, Math.abs(m))) return m;
      if (fa * fm < 0) b = m; else { a = m; fa = fm; }
    }
    return (a + b) / 2;
  }

  // ------------------------------------------------------------------ public API
  /** Run one line. Returns { kind: 'value'|'assign'|'fdef', value, name } and updates env. */
  function run(src, env) {
    const tree = parse(src);
    if (tree.t === 'assign') {
      const v = evaluate(tree.expr, env);
      if (!Number.isFinite(v)) throw new Error('The result is not a finite number');
      env.vars = env.vars || {};
      env.vars[tree.name] = v;
      return { kind: 'assign', name: tree.name, value: v };
    }
    if (tree.t === 'fdef') {
      env.funcs = env.funcs || {};
      env.funcs[tree.name] = { params: tree.params, body: tree.body, src: String(src) };
      return { kind: 'fdef', name: tree.name, value: null };
    }
    if (tree.t === 'eq') {
      // "x^2 = 2" -> solve for the free variable
      const v = freeVar(tree, 'x');
      const value = solveRoot((x) => evaluate(tree, env, { [v]: x }), 1);
      return { kind: 'solve', name: v, value };
    }
    const value = evaluate(tree, env);
    if (Number.isNaN(value)) throw new Error('The result is undefined');
    return { kind: 'value', value };
  }

  /** Backwards compatible: evaluate(src, ans) -> number */
  function evaluateSimple(src, ans, env) {
    const e = env || { vars: {}, funcs: {} };
    e.ans = ans;
    const r = run(src, e);
    if (r.value === null) throw new Error('That defines a function; use it like f(2)');
    if (!Number.isFinite(r.value) && Math.abs(r.value) !== Infinity) throw new Error('The result is not a number');
    return r.value;
  }

  /**
   * Graph compile. Accepts "y = f(x)", "f(x)", "r = f(theta)" (polar), "(fx(t), fy(t))"
   * (parametric) and "x = f(y)". Returns { kind: 'y'|'x'|'polar'|'param', fn }.
   */
  function compileGraph(src, env) {
    const text = String(src).trim();
    let m;
    if ((m = /^y\s*=\s*([\s\S]+)$/.exec(text))) return { kind: 'y', fn: fnOf(parse(m[1]), 'x', env) };
    if ((m = /^x\s*=\s*([\s\S]+)$/.exec(text))) return { kind: 'x', fn: fnOf(parse(m[1]), 'y', env) };
    if ((m = /^r\s*=\s*([\s\S]+)$/.exec(text))) {
      const tree = parse(m[1]);
      return { kind: 'polar', fn: fnOf(tree, freeVar(tree, 'theta') === 't' ? 't' : 'theta', env) };
    }
    const tree = parse(text);
    if (tree.t === 'tuple' && tree.items.length === 2) {
      const fx = fnOf(tree.items[0], 't', env), fy = fnOf(tree.items[1], 't', env);
      return { kind: 'param', fn: (t) => [fx(t), fy(t)] };
    }
    if (tree.t === 'fdef') {
      env.funcs = env.funcs || {};
      env.funcs[tree.name] = { params: tree.params, body: tree.body, src: text };
      return { kind: 'y', fn: fnOf(tree.body, tree.params[0] || 'x', env) };
    }
    if (tree.t === 'assign') throw new Error('Assignments cannot be graphed');
    return { kind: 'y', fn: fnOf(tree, 'x', env) };
  }
  function fnOf(tree, v, env) {
    return (x) => {
      try { return evaluate(tree, env, { [v]: x }); } catch { return NaN; }
    };
  }

  /** opts: { decimals: 0-15 (default 10), separator: group thousands } */
  function format(v, opts) {
    opts = opts || {};
    if (v === Infinity) return '∞';
    if (v === -Infinity) return '−∞';
    if (Number.isNaN(v)) return 'undefined';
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

  /** Whole numbers in other bases, for the base panel. */
  function bases(v) {
    if (!Number.isInteger(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return null;
    const sign = v < 0 ? '-' : '';
    const a = Math.abs(v);
    return { hex: sign + '0x' + a.toString(16).toUpperCase(), oct: sign + '0o' + a.toString(8), bin: sign + '0b' + a.toString(2) };
  }

  window.BloodCalc = { evaluate: evaluateSimple, run, parse, compileGraph, format, bases, BUILTINS: Object.keys(BUILTINS), CONSTANTS: Object.keys(CONSTANTS) };
})();
