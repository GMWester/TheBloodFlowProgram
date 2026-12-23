// Loads BloodCraft's scripts into Node as the page loads them: each puts one name on the global object.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(new URL(import.meta.url).pathname), root = path.join(here, '..');
const loaded = new Set();
/** load('js/versions.js', ...) -> globalThis, with what the scripts define. A script is loaded once. */
export function load(...files) {
  for (const f of files) {
    if (loaded.has(f)) continue;
    vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: path.join(root, f) });
    loaded.add(f);
  }
  return globalThis;
}
export const file = (name) => path.join(here, 'data', name);
/** A file of tests/data: .json parsed, others as text. */
export function data(name) {
  const text = fs.readFileSync(file(name), 'utf8');
  return name.endsWith('.json') ? JSON.parse(text) : text;
}
/** What the module keeps between visits, in memory: get(key), set(key, value). */
export function memory(start = {}) {
  const m = new Map(Object.entries(start));
  return { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : undefined), set: async (k, v) => { m.set(k, JSON.stringify(v)); }, raw: m };
}
/** A web server's answer, as fetch gives it. */
export function answer(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body), { status, headers });
}
