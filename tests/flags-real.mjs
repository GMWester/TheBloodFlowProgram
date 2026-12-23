// Starts real Javas with every line js/flags.js can give: none may refuse a flag, warn about it or call it outdated.
//   node tests/flags-real.mjs        needs Java 8, 17, 21 and 25 in /usr/lib/jvm (openjdk-<n>-jre-headless on Ubuntu)
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { load } from './harness.mjs';
const { Flags } = load('js/flags.js');
const GAMES = { 8: ['1.6.4', '1.7.10', '1.12.2', '1.16.5'], 17: ['1.17.1', '1.18', '1.20.1'], 21: ['1.21.1'], 25: ['26.1.2'] };
const lines = new Map(); let combinations = 0;
for (const java of [8, 17, 21, 25]) for (const side of ['client', 'server']) for (const gb of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64]) for (const cores of [1, 2, 4, 7, 8, 16]) for (const mods of [0, 40, 100, 200, 400]) for (const game of GAMES[java]) {
  combinations++;
  const r = Flags.make({ java, side, memory: gb * 1024, cores, mods, game });
  lines.set(`${java} ${r.line}`, { java, line: r.line });
}
const env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS; delete env._JAVA_OPTIONS; delete env.JDK_JAVA_OPTIONS;
const jobs = [...lines.values()], bad = []; let done = 0;
async function worker() {
  while (jobs.length) {
    const { java, line } = jobs.shift(), exe = `/usr/lib/jvm/java-${java}-openjdk-amd64/bin/java`;
    if (!fs.existsSync(exe)) { bad.push(`Java ${java} is not here (${exe})`); return; }
    // this computer may have less memory than the line is made for: it starts small, everything else stays
    const args = line.split(' ').map((f) => (f.startsWith('-Xms') ? '-Xms64M' : f)), out = await new Promise((ok) => {
      const p = spawn(exe, [...args, '-version'], { env }); let t = ''; p.stdout.on('data', (d) => { t += d; }); p.stderr.on('data', (d) => { t += d; }); p.on('close', (code) => ok({ code, t }));
    });
    done++;
    if (out.code || /warn|ignor|unrecogni|deprecat|obsolete|error|conflict/i.test(out.t)) bad.push(`Java ${java}: ${line}\n   -> ${out.code} ${out.t.trim().split('\n')[0]}`);
  }
}
const t = Date.now();
await Promise.all([1, 2, 3, 4].map(worker));
console.log(`${combinations} combinations, ${lines.size} different lines, ${done} started in ${((Date.now() - t) / 1000).toFixed(1)} s: ${bad.length ? bad.length + ' REFUSED' : 'all accepted without a word'}`);
bad.slice(0, 20).forEach((b) => console.log(b));
process.exit(bad.length ? 1 : 0);
