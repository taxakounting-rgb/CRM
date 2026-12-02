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
// Optional add-on modules: src/modules/<id>/module.js (+ module.css), listed in src/modules.json.
const modIds = fs.existsSync(path.join(src, 'modules.json')) ? JSON.parse(read(src, 'modules.json')) : [];
const modFile = (id, f) => path.join(src, 'modules', id, f);
modIds.forEach((id) => { if (!fs.existsSync(modFile(id, 'module.js'))) throw new Error(`Module "${id}" listed in src/modules.json but src/modules/${id}/module.js is missing`); });
const modJs = modIds.map((id) => `/* ===== module: ${id} ===== */\n` + fs.readFileSync(modFile(id, 'module.js'), 'utf8')).join('\n');
const modCss = modIds.filter((id) => fs.existsSync(modFile(id, 'module.css'))).map((id) => fs.readFileSync(modFile(id, 'module.css'), 'utf8')).join('\n');
const css = fs.readdirSync(path.join(src, 'css')).filter((f) => f.endsWith('.css')).sort().map((f) => read(src, 'css', f)).join('\n') + '\n' + modCss;
// Modules load after the core files and before 99-boot.js (which starts the app).
const core = order.filter((f) => f !== '99-boot.js'), boot = order.includes('99-boot.js') ? ['99-boot.js'] : [];
const js = [...core.map((f) => read(src, 'js', f)), modJs, ...boot.map((f) => read(src, 'js', f))].join('\n');

// Syntax check the bundled script before writing anything.
const tmp = path.join(os.tmpdir(), 'crm-bundle-check.js');
fs.writeFileSync(tmp, js);
execFileSync(process.execPath, ['--check', tmp], { stdio: 'inherit' });

const page = read(src, 'index.html').replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'Universal_CRM.html'), page);
fs.writeFileSync(path.join(root, 'dist', 'index.html'), page);
console.log(`Built dist/Universal_CRM.html (${(page.length / 1024).toFixed(0)} KB)${modIds.length ? ' with modules: ' + modIds.join(', ') : ''}`);
