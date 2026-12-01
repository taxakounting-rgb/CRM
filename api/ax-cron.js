// AuraXperts scheduler heartbeat. Sends every due task of every company, one message at a time.
// Call it every 1-5 minutes:
//   * Vercel Cron (vercel.json) sends "Authorization: Bearer <CRON_SECRET>" automatically.
//   * Or a free external scheduler (e.g. cron-job.org):  GET https://<your-app>/api/ax-cron?key=<CRON_SECRET>
import { timingSafeEqual } from 'node:crypto';
import { configured, redis, K } from './_ax/core.js';
import { processWorkspace, pollMailbox } from './_ax/engine.js';

export const config = { maxDuration: 60 };

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return res.status(503).json({ error: 'Set the CRON_SECRET environment variable first.' });
  const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String((req.query && req.query.key) || new URL(req.url, 'http://x').searchParams.get('key') || '');
  if (!given || !same(given, secret)) return res.status(401).json({ error: 'Unauthorized' });
  if (!configured()) return res.status(503).json({ error: 'Cloud storage is not configured on the server.' });
  const t0 = Date.now(); const TOTAL = 50000; const results = [];
  try {
    const list = (await redis('SMEMBERS', K.active)) || [];
    for (const ws of list) {
      const left = TOTAL - (Date.now() - t0); if (left < 12000) { results.push({ ws: ws.slice(0, 8), skipped: 'time' }); continue; }
      try { const r = await processWorkspace(ws, { budgetMs: Math.min(left, 45000) }); results.push({ ws: ws.slice(0, 8), sent: r.sent, failed: r.failed, more: r.more, busy: r.busy }); }
      catch (e) { results.push({ ws: ws.slice(0, 8), error: String(e.message || e).slice(0, 200) }); }
    }
    // Reply inboxes (IMAP), each at most every 2 minutes
    const boxes = (await redis('SMEMBERS', K.mailbox)) || []; const mail = [];
    for (const ws of boxes) {
      if (TOTAL + 5000 - (Date.now() - t0) < 8000) break;
      try { const r = await pollMailbox(ws, { budgetMs: 8000 }); mail.push({ ws: ws.slice(0, 8), added: r.added || 0, err: r.err || undefined }); } catch (e) { mail.push({ ws: ws.slice(0, 8), error: String(e.message || e).slice(0, 200) }); }
    }
    return res.json({ ok: true, companies: list.length, results, mailboxes: boxes.length, mail, ms: Date.now() - t0 });
  } catch (e) { return res.status(500).json({ error: String(e.message || e).slice(0, 300) }); }
}
