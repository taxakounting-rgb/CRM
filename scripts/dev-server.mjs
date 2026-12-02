// Local test server: serves dist/ and runs the api/*.js functions against fake Redis / SMTP / WhatsApp.
//   node scripts/dev-server.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeRedis, startFakeSmtp, startFakeWa, startFakeEvolution } from './fake-services.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function startDev(port = 0) {
  const R = await startFakeRedis(); const S = await startFakeSmtp(); const W = await startFakeWa(); const E = await startFakeEvolution({ apikey: 'evo-key' });
  Object.assign(process.env, { KV_REST_API_URL: R.url, KV_REST_API_TOKEN: 'dev', CRM_SECRET: 'dev-secret', CRON_SECRET: process.env.CRON_SECRET ?? 'dev-cron' });
  const fns = {};
  for (const f of ['sync', 'ax', 'ax-cron', 'ax-hook']) fns[f] = (await import(path.join(root, 'api', f + '.js'))).default;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const m = u.pathname.match(/^\/api\/([\w-]+)$/);
    if (m && fns[m[1]]) {
      let b = ''; req.on('data', (d) => (b += d));
      req.on('end', () => {
        let body = b; try { body = b ? JSON.parse(b) : {}; } catch { /* keep string */ }
        const r2 = { setHeader: (k, v) => res.setHeader(k, v), status(c) { res.statusCode = c; return this; }, json(o) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return this; }, end: (b) => res.end(b), set statusCode(c) { res.statusCode = c; }, get statusCode() { return res.statusCode; } };
        Promise.resolve(fns[m[1]]({ method: req.method, body, headers: req.headers, url: req.url, query: Object.fromEntries(u.searchParams) }, r2)).catch((e) => { res.statusCode = 500; res.end(String(e)); });
      });
      return;
    }
    const file = path.join(root, 'dist', 'index.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(file));
  });
  await new Promise((r) => srv.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, R, S, W, E, close: () => { srv.close(); R.close(); S.close(); W.close(); E.close(); } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const d = await startDev(Number(process.argv[2]) || 8787);
  console.log(`CRM dev server: ${d.url}\nFake SMTP: 127.0.0.1:${d.S.port} (user ${d.S.user} / pass ${d.S.pass}, security: None)\nFake WhatsApp gateway (custom): ${d.W.url}  header x-api-key = wa-key\nFake Evolution API: ${d.E.url}  API key evo-key`);
}
