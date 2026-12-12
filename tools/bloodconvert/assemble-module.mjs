// Turns the build output of https://github.com/p2r3/convert (dist/) into the BloodConvert module:
// the converter plus BloodFlow's SDK, the bridge (saving, opening, theme), the manifest and docs.
// usage: node assemble-module.mjs <dist> <out> --version 2.0.3 --commit <sha> --date <iso date>
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const [dist, out] = args;
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i > 0 ? args[i + 1] : d; };
const version = opt('version', '2.0.0'), commit = opt('commit', 'unknown'), date = opt('date', new Date().toISOString());
if (!dist || !out || !fs.existsSync(path.join(dist, 'index.html'))) { console.error('usage: node assemble-module.mjs <dist> <out> --version x.y.z --commit sha --date iso'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const wrapper = path.join(here, 'module');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(dist, out, { recursive: true });
fs.rmSync(path.join(out, 'mini-coi.js'), { force: true });
for (const f of fs.readdirSync(wrapper)) fs.cpSync(path.join(wrapper, f), path.join(out, f), { recursive: true });

// the SDK and the bridge first, the theme after the converter's own styles
const indexPath = path.join(out, 'index.html');
let html = fs.readFileSync(indexPath, 'utf8');
html = html.replace(/<script[^>]*mini-coi\.js[^>]*><\/script>\s*/g, '');
if (!/<head[^>]*>/.test(html) || !html.includes('</head>')) throw new Error('index.html has no head');
html = html.replace(/<head([^>]*)>/, '<head$1>\n    <script src="/_sdk/bloodflow.js"></script>\n    <script src="bloodflow-bridge.js"></script>');
html = html.replace('</head>', '    <link rel="stylesheet" href="bloodflow-theme.css" />\n  </head>');
fs.writeFileSync(indexPath, html);

const short = commit.slice(0, 7);
const manifest = {
  id: 'bloodconvert',
  name: 'BloodConvert',
  version,
  description: 'Converts any file to any other format, all on your device: documents, images, video, audio, archives, fonts, 3D, data and many game and niche formats, finding a chain of conversions when no tool does it directly. Based on Convert to it! (p2r3/convert), updated automatically.',
  entry: 'index.html',
  icon: 'icon.svg',
  author: 'p2r3 and the convert contributors; BloodFlow version by GMWester',
  license: 'GPL-2.0-or-later',
  minAppVersion: '1.2.0',
  permissions: ['files'],
  platforms: ['all'],
  opens: { role: 'editor', mime: ['*/*'] },
  upstream: { repository: 'https://github.com/p2r3/convert', branch: 'main', commit, date },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(out, 'upstream.json'), JSON.stringify(manifest.upstream, null, 2) + '\n');
const readme = path.join(out, 'README.md');
fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replaceAll('{{COMMIT}}', short).replaceAll('{{COMMIT_FULL}}', commit).replaceAll('{{DATE}}', date.slice(0, 10)).replaceAll('{{VERSION}}', version));

let size = 0, files = 0, biggest = [0, ''];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { const s = fs.statSync(p).size; size += s; files++; if (s > biggest[0]) biggest = [s, p]; } } })(out);
console.log(`BloodConvert ${version} from p2r3/convert ${short}: ${files} files, ${(size / 1048576).toFixed(1)} MB, largest ${(biggest[0] / 1048576).toFixed(1)} MB (${path.relative(out, biggest[1])})`);
if (biggest[0] >= 100 * 1024 * 1024) throw new Error('a file is 100 MB or more: GitHub will not take it');
