// Bundles src/ (css + js in order.json order) into one offline HTML file in dist/.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const order = JSON.parse(read(src, 'order.json'));
// CSS: only the files listed in src/css/order.json, in that order. Any other .css file in the folder
// (for example one left over from an older version) is ignored, so it can never override the current design.
const cssDir = path.join(src, 'css');
const allCss = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).sort();
const cssOrder = fs.existsSync(path.join(cssDir, 'order.json')) ? JSON.parse(read(cssDir, 'order.json')) : allCss;
const extra = allCss.filter((f) => !cssOrder.includes(f));
if (extra.length) console.warn(`Ignoring CSS not listed in src/css/order.json: ${extra.join(', ')} (safe to delete)`);
const mime = { png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', webp: 'image/webp' };
const asset = (f) => `data:${mime[f.split('.').pop()] || 'application/octet-stream'};base64,${fs.readFileSync(path.join(src, 'assets', f)).toString('base64')}`;
const css = cssOrder.map((f) => read(cssDir, f)).join('\n')
  .replace(/url\(asset:([\w.-]+)\)/g, (m, f) => `url(${asset(f)})`); // src/assets files are inlined (single-file app)
const js = order.map((f) => read(src, 'js', f)).join('\n');

// Syntax check the bundled script before writing anything.
const tmp = path.join(os.tmpdir(), 'crm-bundle-check.js');
fs.writeFileSync(tmp, js);
execFileSync(process.execPath, ['--check', tmp], { stdio: 'inherit' });

const page = read(src, 'index.html').replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'Universal_CRM.html'), page);
fs.writeFileSync(path.join(root, 'dist', 'index.html'), page);
console.log(`Built dist/Universal_CRM.html (${(page.length / 1024).toFixed(0)} KB)`);
