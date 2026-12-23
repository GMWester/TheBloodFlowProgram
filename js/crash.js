/*!
 * BloodCraft crash reports: which mods a crash report or a log points to. Understands the game's crash
 * reports, Fabric's and Quilt's "incompatible mods", Forge's and NeoForge's missing mods, mixin errors
 * and plain stack traces. Licensed GPL-2.0-only.
 *
 *   Crash.read(text) -> { kind: 'report' | 'incompatible' (the loader refused the mods) | 'log' | null (no crash in it),
 *       cause (the innermost error), game, loader, java, needsJava (it was started with a Java too old), memory (it ran out),
 *       mods: [{ id, version, file }] (old Forge's table), suspects: [{ id | file | config | class, why, line, sure }],
 *       missing: [{ id, by, spec }], absent: [classes nobody has] }
 *   Crash.match(report, files) -> [{ key, why, line, sure }]   the mods of a list it points to, the likeliest first;
 *       files = [{ key, about: ModFile }]; sure: the loader or the mixin system named the mod itself
 */
(function (root) {
  'use strict';
  const C = {}, KEEP = 4 << 20, LINE = 2000;
  // the game, Java and the libraries that come with them: never at fault by themselves
  const COMMON = /^(java|javax|jdk|sun|com\.sun|net\.minecraft|com\.mojang|net\.minecraftforge|net\.neoforged|cpw\.mods|net\.fabricmc\.(loader|api\.EnvType)|org\.quiltmc\.loader|org\.spongepowered|org\.lwjgl|com\.google|org\.apache|io\.netty|it\.unimi|org\.objectweb|com\.llamalad7|org\.slf4j|joptsimple|oshi|org\.joml|kotlin|scala|org\.prismlauncher|org\.multimc|net\.fabricmc\.devlaunchinjector|knot)\./;
  const line = (s) => s.trim().slice(0, 300), base = (p) => p.trim().split(/[\\/]/).pop();

  C.read = function (input) {
    let text = String(input || '').replace(/\r\n?/g, '\n').replace(/§[0-9a-fk-or]/gi, '');
    if (text.length > KEEP) text = text.slice(0, 200000) + '\n' + text.slice(-KEEP); // the start names the version, the end the crash
    text = text.split('\n').map((l) => (l.length > LINE ? l.slice(0, LINE) : l)).join('\n'); // no line that says something is longer
    const r = { kind: null, cause: '', game: null, loader: null, java: 0, needsJava: 0, memory: false, mods: [], suspects: [], missing: [], absent: [] };
    const seen = new Set();
    const suspect = (s) => { const k = `${s.id || ''}|${s.file || ''}|${s.config || ''}|${s.class || ''}`; if (!seen.has(k)) { seen.add(k); r.suspects.push(s); } };
    let m, re;

    // ---------------------------------------------------------------- what was started
    if ((m = /Minecraft Version: (\S+)/.exec(text)) || (m = /Loading Minecraft (\S+) with/.exec(text)) || (m = /--fml\.mcVersion,? (\S+?)[,\s\]]/.exec(text))) r.game = m[1];
    if ((m = /Java Version: (?:1\.)?(\d+)/.exec(text)) || (m = /[Uu]sing Java (?:version )?(?:1\.)?(\d+)/.exec(text))) r.java = Number(m[1]);
    if (/Quilt Loader|org\.quiltmc\.loader/.test(text)) r.loader = 'quilt';
    else if (/Fabric Loader|net\.fabricmc\.loader|Fabric Mods:/.test(text)) r.loader = 'fabric';
    else if (/net\.neoforged|neoforge-\d|\[ne\.ne\./i.test(text)) r.loader = 'neoforge';
    else if (/minecraftforge|cpw\.mods|forge-\d|Powered by Forge|\[ne\.mi\./i.test(text)) r.loader = 'forge';

    // ---------------------------------------------------------------- the loader refused
    re = /^\s*- Mod '[^']*' \(([^)]+)\) \S+ (?:requires|is incompatible with|conflicts with|recommends|breaks)[^\n]*/gm;
    while ((m = re.exec(text))) {
      if (/recommends/.test(m[0])) continue;
      suspect({ id: m[1], why: 'The loader refuses it', line: line(m[0].replace(/^\s*- /, '')), sure: true });
      const gone = /requires (any version|version .+?|any \S+ version|.+?) of (?:mod )?(?:'[^']*' \()?([\w-]+)\)?, which is missing/.exec(m[0]);
      if (gone) r.missing.push({ id: gone[2], by: m[1], spec: gone[1] });
    }
    re = /Mod ID: '([^']+)', Requested by: '([^']+)', Expected range: '([^']*)', Actual version: '([^']*)'/g;
    while ((m = re.exec(text))) {
      suspect({ id: m[2], why: 'The loader refuses it', line: line(m[0]), sure: true });
      if (/^\[MISSING\]$|^null$/.test(m[4])) r.missing.push({ id: m[1], by: m[2], spec: m[3] });
    }
    re = /Mod '?([\w-]+)'? is incompatible with '?([\w-]+)'?[^\n]*/g;
    while ((m = re.exec(text))) for (const id of [m[1], m[2]]) suspect({ id, why: 'The loader refuses it', line: line(m[0]), sure: true });
    re = /Mod ([\w-]+) (requires|only supports) ([\w-]+) ([^\n]+)\n\s*Currently, [\w-]+ is ([^\n]+)/g;
    while ((m = re.exec(text))) {
      suspect({ id: m[1], why: 'The loader refuses it', line: line(m[0].replace(/\s+/g, ' ')), sure: true });
      if (/^not installed/.test(m[5])) r.missing.push({ id: m[3], by: m[1], spec: m[4].trim() });
    }
    re = /Mod [\w-]+ is present in multiple files: ([^\n]+)/g;
    while ((m = re.exec(text))) for (const f of m[1].split(', ')) suspect({ file: base(f), why: 'It is there twice', line: line(m[0]), sure: true });
    re = /File ([^\n]+?) (?:is (?:a (?:Fabric|Quilt|LiteLoader) mod|for (?:an older|an old|Minecraft Forge)|not a (?:valid mod|jar) file|an incompatible version)|has an unrecognized)[^\n]*/g;
    while ((m = re.exec(text))) suspect({ file: base(m[1]), why: 'The loader cannot use this file', line: line(m[0]), sure: true });
    // Quilt names the mod by its name and then tells its file
    re = /^(\S[^\n]*?) (requires|breaks) (any version|all versions|version [^\n]+?) of (\S+), (which is missing|which is present|but only wrong)|^Duplicate mandatory mod ids /gm;
    while (/Quilt Loader/.test(text) && (m = re.exec(text))) {
      const rest = text.slice(m.index), end = rest.search(/\n-- |\n---- /), part = end < 0 ? rest : rest.slice(0, end), files = m[2] === 'requires' ? / is loaded from ([^\n]+)/g : /\n- ([^\n]+)/g;
      for (let f; (f = files.exec(part));) suspect({ file: base(f[1].split('!')[0]), why: m[1] ? 'The loader refuses it' : 'It is there twice', line: line(part.split('\n')[0]), sure: true });
      if (m[5] === 'which is missing') r.missing.push({ id: m[4], by: m[1], spec: m[3] });
    }
    const refused = r.suspects.length > 0;

    // ---------------------------------------------------------------- the loader or a mixin names the mod
    re = /Could not execute entrypoint stage '[^']*' due to errors, provided by '([^']+)'[^\n]*/g;
    while ((m = re.exec(text))) suspect({ id: m[1], why: 'It fails while it starts', line: line(m[0]), sure: true });
    re = /^-- MOD (\S+) --$/gm;
    while ((m = re.exec(text))) suspect({ id: m[1], why: 'It fails while it loads', line: line((/Failure message: [^\n]*/.exec(text.substr(m.index, 20000)) || m)[0]), sure: true });
    re = /^[^\n]*\(([\w-]+)\) (?:encountered an error (?:during|while|processing)|has failed to load|has class loading errors|is missing a feature)[^\n]*/gm;
    while ((m = re.exec(text))) suspect({ id: m[1], why: 'It fails while it loads', line: line(m[0]), sure: true });
    re = /^[^\n]*(?:Mixin apply (?:for mod \S+ )?failed|Mixin \[[^\]]+\][^\n]*FAILED)[^\n]*/gm;
    while ((m = re.exec(text))) {
      const mod = /from mod ([\w-]+)/.exec(m[0]) || /for mod ([\w-]+)/.exec(m[0]), config = /([\w.-]+\.json):/.exec(m[0]);
      if (mod) suspect({ id: mod[1], why: 'Its change to the game does not work', line: line(m[0]), sure: true });
      else if (config) suspect({ config: config[1], why: 'Its change to the game does not work', line: line(m[0]), sure: true });
    }

    // ---------------------------------------------------------------- the errors, innermost first
    // an error's first line and the lines "at ..." under it
    const blocks = [], lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const e = /^\s*(?:Caused by: |Exception in thread "[^"]*" |\[[^\]]*\][^:]*: )*((?:[a-z_][\w$]*\.)+[A-Z][\w$]*(?:Error|Exception|Throwable|Failure)?)(?::\s*(.*))?$/.exec(lines[i]);
      if (!e || !/(Error|Exception|Throwable|Failure)$/.test(e[1])) continue;
      const at = [];
      let j = i + 1;
      for (; j < lines.length && (/^\s+at \S/.test(lines[j]) || /^\s+(\.\.\. \d+|\S.*mixin)/i.test(lines[j]) || (!at.length && j < i + 4 && !/^\s*$/.test(lines[j]) && /^\s+at \S/.test(lines[j + 1] || ''))); j++) if (/^\s+at \S/.test(lines[j])) at.push(lines[j]);
      if (at.length || /^\s*(Caused by|Exception in thread)/.test(lines[i])) blocks.push({ head: (e[1] + (e[2] ? ': ' + e[2] : '')).trim(), caused: /^\s*Caused by/.test(lines[i]), at });
      i = j - 1;
    }
    // of the last chain in the text: "A, caused by B, caused by C" is C, B, A
    let chain = [];
    const head = text.indexOf('---- Minecraft Crash Report ----') >= 0;
    if (blocks.length) { let i = head ? 0 : blocks.length - 1; if (head) { while (blocks[i + 1] && blocks[i + 1].caused) i++; } chain = [blocks[i]]; while (blocks[i].caused && i > 0) chain.push(blocks[--i]); }
    if (chain.length) r.cause = line(chain[0].head);
    for (const b of chain) for (const l of b.at) {
      const f = /^\s+at (?:[\w.-]+\/(?:[\w-]+@[^/]*\/)?|\/)*([\w.$<>-]+)\(/.exec(l);
      if (!f) continue;
      const where = f[1], mix = /\$[a-z]{3}\d{3}\$([a-z][\w-]*)\$/.exec(where), jar = /~?\[([^\]%]+?\.jar)(?:%[^\]]*)?(?::[^\]]*)?\]/.exec(l), old = /~\[([a-z][\w-]*):[^\]]+\]/.exec(l);
      if (mix) { suspect({ id: mix[1], why: 'Its change to the game is where it stopped', line: line(l), sure: false }); continue; }
      const cls = where.split('.').slice(0, -1).join('.');
      if (COMMON.test(cls + '.')) continue;
      suspect({ class: cls.replace(/\./g, '/'), file: jar ? jar[1] : undefined, id: old ? old[1] : undefined, why: 'The error happened in it', line: line(l), sure: false });
    }
    re = /^Suspected Mods?:([^\n]*(?:\n[ \t]+[^\n]+)*)/gm;
    while ((m = re.exec(text))) { const ids = /\(([\w-]+)\), ?[Vv]ersion/g; let x; while ((x = ids.exec(m[1]))) suspect({ id: x[1], why: 'The report suspects it', line: line(m[1].slice(Math.max(0, x.index - 60), x.index + 60)), sure: false }); }

    // ---------------------------------------------------------------- other causes
    r.memory = /OutOfMemoryError/.test(text);
    if ((m = /class file version (\d+)\.\d+\)[^\n]*up to (\d+)/.exec(text))) { r.needsJava = Number(m[1]) - 44; r.java = r.java || Number(m[2]) - 44; }
    re = /(?:NoClassDefFoundError|ClassNotFoundException): ([\w$/.]+)\s*$/gm;
    while ((m = re.exec(text))) { const c = m[1].replace(/\./g, '/'); if (c.includes('/') && !COMMON.test(c.replace(/\//g, '.')) && !r.absent.includes(c)) r.absent.push(c); }
    re = /^\s*\| [ULCHIJADE]+ *\| *([^|]+?) *\| *([^|]*?) *\| *([^|]+?) *\|/gm;
    while ((m = re.exec(text))) r.mods.push({ id: m[1], version: m[2], file: m[3] });

    if (refused) r.kind = 'incompatible';
    else if (head) r.kind = 'report';
    else if (chain.length || r.suspects.length || r.needsJava || r.memory) r.kind = 'log';
    return r;
  };

  C.match = function (r, files) {
    const low = (s) => String(s).toLowerCase(), out = new Map();
    const all = files.filter((f) => f.about).map((f) => {
      const x = { f, ids: new Set(), configs: new Set(), packages: [], name: low(f.about.name) };
      (function walk(a) { for (const m of a.mods) x.ids.add(low(m.id)); for (const c of a.mixins || []) x.configs.add(c); x.packages.push(...(a.packages || [])); (a.inside || []).forEach(walk); })(f.about);
      return x;
    });
    r.suspects.forEach((s, i) => {
      const hit = (s.id && all.find((x) => x.ids.has(low(s.id)))) || (s.file && all.find((x) => x.name === low(s.file))) || (s.config && all.find((x) => x.configs.has(s.config)))
        || (s.class && all.map((x) => [x, Math.max(0, ...x.packages.filter((p) => s.class === p || s.class.startsWith(p + '/')).map((p) => p.length))]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([x]) => x)[0]);
      if (!hit) return;
      const old = out.get(hit.f.key);
      if (!old) out.set(hit.f.key, { key: hit.f.key, why: s.why, line: s.line, sure: s.sure, at: i }); else if (s.sure && !old.sure) Object.assign(old, { why: s.why, line: s.line, sure: true });
    });
    return Array.from(out.values()).sort((a, b) => (a.sure === b.sure ? a.at - b.at : a.sure ? -1 : 1)).map(({ key, why, line: l, sure }) => ({ key, why, line: l, sure }));
  };

  root.Crash = C;
})(typeof self !== 'undefined' ? self : globalThis);
