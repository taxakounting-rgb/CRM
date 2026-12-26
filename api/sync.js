// Cloud backend for Universal CRM (Vercel serverless function, no npm dependencies).
// Multi-company: every company has its own account (company username + password) and its own private data.
// Storage: Upstash Redis (Vercel Marketplace -> Storage). Env vars:
//   KV_REST_API_URL + KV_REST_API_TOKEN   (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
//   CRM_SECRET  (any long random text; signs login tokens)
// The browser never sends a plain password: only a salted PBKDF2 hash.
import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { loadCfg, newSub, effective, readOnly, countUsage, storageBytes, logAct, once, fmtDay } from './_saas/lib.js'; // SaaS: plans, trial, limits, owner activity log
import { useSupa, supaCmd } from './_db/kv.js'; // optional Supabase database

const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SECRET = () => process.env.CRM_SECRET || createHash('sha256').update('crm|' + TOK_()).digest('hex');
const TOKEN_DAYS = 30;
const MAX_STATE = 3.8 * 1024 * 1024;
const MAX_BLOB = 4.2 * 1024 * 1024; // base64 characters (~3 MB file)

async function redis(...cmd) {
  if (useSupa()) return supaCmd(cmd); // CRM_DB=supabase -> Supabase (api/_db/kv.js)
  const r = await fetch(URL_(), { method: 'POST', headers: { Authorization: 'Bearer ' + TOK_(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const getJ = async (k) => { const v = await redis('GET', k); return v ? JSON.parse(v) : null; };
const setJ = (k, v) => redis('SET', k, JSON.stringify(v));

const norm = (s) => String(s || '').trim().toLowerCase();
const okId = (s) => /^[a-z0-9._-]{3,30}$/.test(s);
const okVid = (s) => /^[A-Za-z0-9_-]{3,80}$/.test(String(s || ''));
const h2 = (hash) => createHmac('sha256', SECRET()).update('pw|' + hash).digest('hex');
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const fakeSalt = (id) => createHmac('sha256', SECRET()).update('salt|' + id).digest().subarray(0, 16).toString('base64');

function sign(ws) {
  const p = Buffer.from(JSON.stringify({ ws, exp: Date.now() + TOKEN_DAYS * 864e5 })).toString('base64url');
  return p + '.' + createHmac('sha256', SECRET()).update(p).digest('base64url');
}
function verify(t) {
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update(p).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o.ws : null; } catch { return null; }
}
async function limited(id) {
  const k = 'crm:rl:' + id; const n = await redis('INCR', k);
  if (n === 1) await redis('EXPIRE', k, 300);
  return n > 10;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const configured = useSupa() || !!(URL_() && TOK_());
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!configured) return res.status(503).json({ error: 'Cloud storage is not configured on the server.' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  try {
    const authed = () => verify(b.token);
    switch (b.action) {
      case 'available': { const id = norm(b.id); if (!okId(id)) return res.status(400).json({ error: 'Company username: 3-30 letters, numbers, dot, dash or underscore.' }); return res.json({ free: !(await getJ('crm:co:' + id)) }); }

      case 'signup': { // create a new company
        const id = norm(b.id); if (!okId(id)) return res.status(400).json({ error: 'Company username: 3-30 letters, numbers, dot, dash or underscore.' });
        if (!b.salt || !b.hash) return res.status(400).json({ error: 'Missing password.' });
        if (await getJ('crm:co:' + id)) return res.status(409).json({ error: 'This company username is already taken.' });
        const json = JSON.stringify(b.state || {}); if (!b.state || json.length > MAX_STATE) return res.status(413).json({ error: 'Data is too large for cloud sync.' });
        const ws = randomUUID();
        await setJ('crm:state:' + ws, b.state); await setJ('crm:meta:' + ws, { ver: 1, savedAt: Date.now(), co: id });
        const cfg = await loadCfg();
        await setJ('crm:co:' + id, { ws, salt: b.salt, h2: h2(b.hash), created: Date.now(), sub: newSub(cfg) });
        await redis('SADD', 'crm:saas:cos', id); await logAct(id, 'signup', 'Company signed up (free trial started)');
        return res.json({ ok: true, token: sign(ws), ver: 1, ws });
      }

      case 'challenge': { const id = norm(b.id); const e = okId(id) ? await getJ('crm:co:' + id) : null; return res.json({ salt: e ? e.salt : fakeSalt(id) }); }

      case 'login': { // company sign in
        const id = norm(b.id); if (!okId(id)) return res.status(401).json({ error: 'Invalid company username or password.' });
        if (await limited(id)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
        const e = await getJ('crm:co:' + id);
        if (!e || !eq(e.h2, h2(b.hash))) { if (e) await logAct(id, 'login_failed', 'Wrong company password'); return res.status(401).json({ error: 'Invalid company username or password.' }); }
        if (effective(e, await loadCfg(), id).status === 'suspended') { await logAct(id, 'blocked', 'Sign-in refused: account suspended'); return res.status(403).json({ error: 'This company account is suspended. Please contact AuraXperts support.', code: 'suspended' }); }
        e.lastLogin = Date.now(); e.logins = (e.logins || 0) + 1; await setJ('crm:co:' + id, e); await logAct(id, 'login', 'Company signed in on a computer');
        const meta = await getJ('crm:meta:' + e.ws) || { ver: 0, savedAt: 0 };
        return res.json({ ok: true, token: sign(e.ws), ver: meta.ver, savedAt: meta.savedAt, ws: e.ws });
      }

      case 'meta': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); const m = await getJ('crm:meta:' + ws) || { ver: 0, savedAt: 0 }; return res.json({ ver: m.ver, savedAt: m.savedAt, ws }); }

      case 'pull': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); const m = await getJ('crm:meta:' + ws); const state = await getJ('crm:state:' + ws); return res.json({ ver: m ? m.ver : 0, savedAt: m ? m.savedAt : 0, ws, state }); }

      case 'push': {
        const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' });
        const json = JSON.stringify(b.state || {}); if (!b.state || json.length > MAX_STATE) return res.status(413).json({ error: 'Data is too large for cloud sync (max ~3.8 MB). Remove big photos/logos.' });
        const m = await getJ('crm:meta:' + ws) || { ver: 0, savedAt: 0 };
        if (Number(b.ver) !== m.ver) return res.status(409).json({ error: 'conflict', ver: m.ver, savedAt: m.savedAt });
        const co = m.co ? await getJ('crm:co:' + m.co) : null;
        if (co) { // SaaS plan rules: suspended = no saving; limits and expired plans may not add users / clients
          const ef = effective(co, await loadCfg(), m.co); const u = countUsage(b.state); const was = co.usage || {};
          if (ef.status === 'suspended') { if (await once('susp:' + m.co, 3600)) await logAct(m.co, 'blocked', 'Save refused: account suspended'); return res.status(403).json({ error: 'This company account is suspended. Please contact AuraXperts support.', code: 'suspended' }); }
          const grow = (k) => u[k] > (was[k] || 0);
          if (readOnly(ef.status) && (grow('users') || grow('clients'))) { await logAct(m.co, 'blocked', `Save refused: subscription ${ef.status === 'scheduled' ? 'not started yet' : 'ended'}`); return res.status(402).json({ error: ef.status === 'scheduled' ? `Your subscription starts on ${fmtDay(ef.start)}.` : 'Your subscription has ended. Renew it in Subscription & Billing to add new records.', code: 'expired' }); }
          for (const k of ['users', 'clients']) if (ef.limits[k] && u[k] > ef.limits[k] && grow(k)) { await logAct(m.co, 'limit', `Plan limit reached: ${ef.limits[k]} ${k}`); return res.status(402).json({ error: `Your ${ef.planName} plan allows ${ef.limits[k]} ${k}. Upgrade your plan to add more.`, code: 'limit', limit: k }); }
          const d = []; for (const k of ['users', 'clients']) if (was.at && u[k] !== was[k]) d.push(`${k} ${was[k] || 0} → ${u[k]}`);
          if (d.length) await logAct(m.co, 'change', 'Records changed: ' + d.join(', ')); else if (await once('save:' + m.co, 900)) await logAct(m.co, 'save', 'Working in the CRM (data saved)');
          if (u.users !== was.users || u.clients !== was.clients || u.name !== was.name || u.email !== was.email || !was.at || Date.now() - was.at > 6e5) { co.usage = Object.assign(u, { at: Date.now() }); await setJ('crm:co:' + m.co, co); }
        }
        await setJ('crm:state:' + ws, b.state);
        const next = Object.assign({}, m, { ver: m.ver + 1, savedAt: Date.now() });
        await setJ('crm:meta:' + ws, next);
        return res.json({ ok: true, ver: next.ver, savedAt: next.savedAt });
      }

      /* Lead inbox: leads sent to /api/lead-hook wait here until the CRM adds them to the Leads list. */
      case 'lead_hook': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); const kk = 'crm:lkey:' + ws; let key = await redis('GET', kk); if (!key || b.reset) { key = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 8); await redis('SET', kk, key); } return res.json({ ws, key }); }
      case 'lead_inbox': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); const a = await redis('HGETALL', 'crm:lin:' + ws) || []; const items = []; for (let i = 0; i + 1 < a.length; i += 2) { try { items.push(JSON.parse(a[i + 1])); } catch { /* skip */ } } items.sort((x, y) => String(x.at).localeCompare(String(y.at))); return res.json({ items: items.slice(0, 300) }); }
      case 'lead_ack': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 300); if (ids.length) await redis('HDEL', 'crm:lin:' + ws, ...ids); return res.json({ ok: true, removed: ids.length }); }

      /* Uploaded document files (kept per company) */
      case 'blob_put': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); if (!okVid(b.vid)) return res.status(400).json({ error: 'Bad file id.' }); if (typeof b.data !== 'string' || b.data.length > MAX_BLOB) return res.status(413).json({ error: 'File is too large for cloud storage (max about 3 MB).' }); const bm = await getJ('crm:meta:' + ws); const bco = bm && bm.co ? await getJ('crm:co:' + bm.co) : null; const size = Math.round(b.data.length * 0.75); if (bco) { const ef = effective(bco, await loadCfg(), bm.co); if (ef.status === 'suspended' || readOnly(ef.status)) return res.status(402).json({ error: 'Your subscription is not active. Renew it to upload files.', code: 'expired' }); if (ef.limits.storageMB && (await storageBytes(ws)) + size > ef.limits.storageMB * 1048576) return res.status(402).json({ error: `Your ${ef.planName} plan includes ${ef.limits.storageMB >= 1024 ? (ef.limits.storageMB / 1024) + ' GB' : ef.limits.storageMB + ' MB'} of file storage, and it is full. Upgrade your plan or delete old files.`, code: 'limit', limit: 'storage' }); } await redis('HSET', 'crm:saas:blobs:' + ws, b.vid, size); if (bm && bm.co) await logAct(bm.co, 'file', `File uploaded (${Math.max(1, Math.round(size / 1024))} KB)`); await redis('SET', `crm:blob:${ws}:${b.vid}`, JSON.stringify({ type: String(b.type || '').slice(0, 100), data: b.data })); return res.json({ ok: true }); }
      case 'blob_get': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); if (!okVid(b.vid)) return res.status(400).json({ error: 'Bad file id.' }); const v = await redis('GET', `crm:blob:${ws}:${b.vid}`); return res.json(v ? JSON.parse(v) : { data: null }); }
      case 'blob_del': { const ws = authed(); if (!ws) return res.status(401).json({ error: 'Session expired.' }); if (!okVid(b.vid)) return res.status(400).json({ error: 'Bad file id.' }); await redis('DEL', `crm:blob:${ws}:${b.vid}`); await redis('HDEL', 'crm:saas:blobs:' + ws, b.vid); return res.json({ ok: true }); }
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) { return res.status(500).json({ error: 'Server error: ' + e.message }); }
}
