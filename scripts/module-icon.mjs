#!/usr/bin/env node
// Build a module icon in the BloodFlow house style.
//
//   node scripts/module-icon.mjs <glyph.svg> <out icon.svg> [--title "Name"]
//
// The icon keeps the main logo's star (black + blood-red points) and red disc, and
// replaces the flower in the middle with the module's glyph. The glyph is drawn in
// a 0 0 100 100 box (either a full <svg viewBox="0 0 100 100"> or bare elements).
// Use the logo colours: #000000, #9a0202, #ff6b00 (orange), #ff2100 (ember), #ff0000 (core).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [glyphPath, outPath, ...rest] = process.argv.slice(2);
if (!glyphPath || !outPath) {
  console.error('Usage: node scripts/module-icon.mjs <glyph.svg> <out.svg> [--title "Name"]');
  process.exit(1);
}
const titleIdx = rest.indexOf('--title');
const title = titleIdx >= 0 ? rest[titleIdx + 1] : 'BloodFlow module';

const logo = readFileSync(join(here, '..', 'src', 'assets', 'logo.svg'), 'utf8');
const pick = (id) => {
  const m = logo.match(new RegExp(`<(?:path|circle) id="${id}"[^>]*/>`));
  if (!m) throw new Error(`logo.svg has no #${id}`);
  return m[0].replace(/ id="[^"]+"/, '');
};

let glyph = readFileSync(glyphPath, 'utf8').replace(/<\?xml[^>]*>/, '').replace(/<!--[\s\S]*?-->/g, '').trim();
const inner = glyph.match(/<svg[^>]*>([\s\S]*)<\/svg>/);
if (inner) glyph = inner[1].trim();

// Disc centre and radius from the logo; the glyph box fills 80% of the disc.
const cx = 136.84, cy = 135.08, r = 43.58;
const s = (2 * r * 0.8) / 100;
const tx = (cx - 50 * s).toFixed(3), ty = (cy - 50 * s).toFixed(3);
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 282 285" width="282" height="285">
  <title>${esc(title)}</title>
  ${pick('star-black')}
  ${pick('star-red')}
  ${pick('disc')}
  <g transform="translate(${tx} ${ty}) scale(${s.toFixed(4)})">
    ${glyph}
  </g>
</svg>
`;
writeFileSync(outPath, svg);
console.log(`Wrote ${outPath}`);
