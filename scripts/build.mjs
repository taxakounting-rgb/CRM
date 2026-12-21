// Bundles src/ (css + js in order.json order) into single-file HTML pages in dist/.
//
// Build target (argument or env BUILD_TARGET):
//   all      (default) one Vercel project: website /, CRM /app, SaaS Control /control (+ /admin), legal pages
//   crm      CRM project only: website /, CRM /app, legal pages. No SaaS Control page at all.
//   control  SaaS Control project only: the owner page at / (and /control). No website, no CRM.
// The CRM page never contains SaaS Control code (34-saas-admin / 35-control / 36-control-detail);
// it gets 34-owner-nav.js instead (owner companies have no "Subscription" page).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const target = String(process.argv[2] || process.env.BUILD_TARGET || 'all').toLowerCase();
if (!['all', 'crm', 'control'].includes(target)) { console.error(`Unknown build target "${target}" (use all, crm or control)`); process.exit(1); }

const order = JSON.parse(read(src, 'order.json'));
// CSS: only the files listed in src/css/order.json, in that order. Any other .css file in the folder
// (for example one left over from an older version) is ignored, so it can never override the current design.
const cssDir = path.join(src, 'css');
const allCss = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css')).sort();
const cssOrder = fs.existsSync(path.join(cssDir, 'order.json')) ? JSON.parse(read(cssDir, 'order.json')) : allCss;
const extra = allCss.filter((f) => !cssOrder.includes(f));
if (extra.length) console.warn(`Ignoring CSS not listed in src/css/order.json: ${extra.join(', ')} (safe to delete)`);

const CTL_JS = ['34-saas-admin.js', '35-control.js', '36-control-detail.js'];
const CTL_CSS = ['41-saas-admin.css', '42-control.css'];
const hasCtl = CTL_JS.some((f) => order.includes(f));
const crmOrder = order.flatMap((f) => (f === '34-saas-admin.js' && fs.existsSync(path.join(src, 'js', '34-owner-nav.js')) ? ['34-owner-nav.js'] : CTL_JS.includes(f) ? [] : [f]));
const bundle = (jsList, cssList) => {
  const js = jsList.map((f) => read(src, 'js', f)).join('\n');
  // Syntax check the bundled script before writing anything.
  const tmp = path.join(os.tmpdir(), 'crm-bundle-check.js');
  fs.writeFileSync(tmp, js);
  execFileSync(process.execPath, ['--check', tmp], { stdio: 'inherit' });
  const css = cssList.map((f) => read(cssDir, f)).join('\n');
  return read(src, 'index.html').replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
};
const crmPage = bundle(crmOrder, cssOrder.filter((f) => !CTL_CSS.includes(f)));
const ctlPage = hasCtl && target !== 'crm' ? bundle(order, cssOrder).replace(/<title>[^<]*<\/title>/, '<title>SaaS Control · AuraXperts</title>\n<meta name="robots" content="noindex,nofollow">\n<link rel="icon" href="/assets/control/icon-32.png">\n<link rel="apple-touch-icon" href="/assets/control/icon-180.png">\n<link rel="manifest" href="/assets/control/manifest.webmanifest">\n<meta name="theme-color" content="#2c1678">').replace('<div id="app"></div>', '<div id="app"></div>\n<script>window.AX_CONTROL = 1;</script>') : '';

// dist/ is build output only: start clean so a file from another target is never left behind.
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
const out = (f, s) => fs.writeFileSync(path.join(dist, f), s);
const saas = path.join(src, 'saas');
const copyAssets = () => { if (fs.existsSync(path.join(saas, 'assets'))) fs.cpSync(path.join(saas, 'assets'), path.join(dist, 'assets'), { recursive: true }); };

if (target === 'control') {
  if (!hasCtl) { console.error('SaaS Control files are missing in src/js.'); process.exit(1); }
  out('index.html', ctlPage); out('control.html', ctlPage); copyAssets();
  console.log(`Built SaaS Control only: dist/index.html (+ control.html), assets/ (${(ctlPage.length / 1024).toFixed(0)} KB)`);
} else {
  out('Universal_CRM.html', crmPage); out('app.html', crmPage);
  console.log(`Built dist/Universal_CRM.html + dist/app.html (${(crmPage.length / 1024).toFixed(0)} KB, no SaaS Control code)`);
  if (fs.existsSync(path.join(saas, 'site.html'))) {
    out('index.html', read(saas, 'site.html'));
    const tpl = read(saas, 'legal.tpl.html');
    for (const [f, t] of [['terms', 'Terms of service'], ['privacy', 'Privacy policy']]) out(`${f}.html`, tpl.replaceAll('{{TITLE}}', t).replace('{{BODY}}', () => read(saas, `${f}.body.html`)));
    copyAssets();
    if (target === 'all' && hasCtl) {
      // SaaS Control: its own page, not part of any company's CRM. /admin opens the same page;
      // the older owner console stays at /admin-classic.
      out('control.html', ctlPage); out('admin.html', ctlPage);
      if (fs.existsSync(path.join(saas, 'admin.html'))) out('admin-classic.html', read(saas, 'admin.html'));
      console.log('Built SaaS: dist/index.html (website), app.html (CRM), control.html + admin.html (SaaS Control), admin-classic.html, terms.html, privacy.html, assets/');
    } else console.log('Built SaaS: dist/index.html (website), app.html (CRM), terms.html, privacy.html, assets/ (no SaaS Control)');
  } else out('index.html', crmPage);
}
