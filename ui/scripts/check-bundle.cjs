// Checks the built bundle: one copy of @holochain/client, and it evaluates without a duplicate custom element.
// Run `npm run build` first. Usage: node scripts/check-bundle.cjs
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'dist', 'assets');
const file = fs.readdirSync(dir).find((f) => /^index-.*\.js$/.test(f));
if (!file) throw new Error(`No bundle in ${dir}. Run npm run build first.`);
let src = fs.readFileSync(path.join(dir, file), 'utf8');

const copies = (src.match(/^var CellType\b/gm) ?? []).length;
const problems = [];
if (copies !== 1) problems.push(`${copies} definitions of CellType (expected 1)`);

const dom = new JSDOM('<!doctype html><div id="app"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window;
win.addEventListener('error', (e) => problems.push(String((e.error && e.error.message) || e.message)));
src = src.replace(/import\.meta/g, '({url:"http://localhost/",env:{}})').replace(/^export\s*\{[^}]*\};?\s*$/m, '');
Object.assign(win, {
  TextEncoder,
  TextDecoder,
  crypto: globalThis.crypto,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  matchMedia: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
});
const define = win.customElements.define.bind(win.customElements);
win.customElements.define = (name, ctor, options) => {
  if (win.customElements.get(name)) problems.push(`custom element ${name} defined twice`);
  return define(name, ctor, options);
};
try {
  win.eval(src);
} catch (e) {
  problems.push(`bundle threw: ${e.message}`);
}
if (problems.length) {
  console.error(`${file} FAILED\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`${file} ok: one CellType, evaluates cleanly`);
