// Password reset by e-mail code (Vercel serverless function, no npm dependencies).
// Company account:  Forgot company password  -> 6-digit code to the company e-mail -> new company password.
// Employee account: Forgot password (after company sign-in) -> code to the employee's own e-mail -> new password.
// E-mails are sent by AuraXperts through one SMTP mailbox set in Vercel env vars:
//   MAIL_HOST, MAIL_PORT, MAIL_SECURITY (ssl | starttls | none), MAIL_USER, MAIL_PASS,
//   MAIL_FROM (sender address, default MAIL_USER), MAIL_FROM_NAME (default "AuraXperts")
// Same Redis + CRM_SECRET as api/sync.js. The browser never sends a plain password: only a salted PBKDF2 hash.
import { createHmac, createHash, timingSafeEqual, randomInt, randomUUID } from 'node:crypto';
import { Smtp } from './_ax/smtp.js';
import { logAct } from './_saas/lib.js'; // owner activity log
import { useSupa, supaCmd } from './_db/kv.js'; // optional Supabase database

const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SECRET = () => process.env.CRM_SECRET || createHash('sha256').update('crm|' + TOK_()).digest('hex');
const CODE_MIN = 15;        // a code is valid for 15 minutes
const MAX_TRIES = 5;        // wrong codes before the code is cancelled
const MAX_SENDS = 4;        // codes per account per 15 minutes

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
const okHash = (s) => /^[0-9a-f]{64}$/.test(String(s || ''));
const okSalt = (s) => /^[A-Za-z0-9+/=]{16,64}$/.test(String(s || ''));
const h2 = (hash) => createHmac('sha256', SECRET()).update('pw|' + hash).digest('hex'); // same as api/sync.js
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const codeHash = (key, code) => createHmac('sha256', SECRET()).update('reset|' + key + '|' + code).digest('hex');
const validEmail = (v) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(String(v || ''));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mask = (e) => { const [u, d] = String(e).split('@'); return (u.length <= 2 ? u[0] + '*' : u.slice(0, 2) + '*'.repeat(Math.min(6, u.length - 2))) + '@' + d; };

function verify(t) { // company session token, same format as api/sync.js
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update(p).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o.ws : null; } catch { return null; }
}
async function tooMany(key, max, sec) {
  const k = 'crm:rl:' + key; const n = await redis('INCR', k);
  if (n === 1) await redis('EXPIRE', k, sec);
  return n > max;
}
const mailReady = () => !!(process.env.MAIL_HOST && (process.env.MAIL_FROM || process.env.MAIL_USER));

/* ---------- e-mail ---------- */
function resetMail({ to, name, code, kind, company, account }) {
  const brand = process.env.MAIL_FROM_NAME || 'AuraXperts';
  const what = kind === 'company' ? 'company account' : 'employee account';
  const subject = `${code} is your password reset code · ${brand}`;
  const text = [`Dear ${name || 'User'},`, '',
    `We received a request to reset the password of your ${what}${company ? ` at ${company}` : ''}${account ? ` (${account})` : ''}.`, '',
    `Your verification code: ${code}`, '',
    `The code is valid for ${CODE_MIN} minutes. Enter it on the reset screen and choose a new password.`,
    'If you did not ask for this, you can ignore this e-mail: your password will not change.', '',
    'Kind regards,', `${brand} Support Team`].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f4f3fb;font-family:Segoe UI,Arial,sans-serif;color:#1e1b3a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3fb;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 6px 24px rgba(40,20,110,.10)">
<tr><td style="background:linear-gradient(120deg,#1f1660,#4b2bbf 55%,#8b5cf6);background-color:#3b2a9a;padding:22px 30px">
<div style="font-size:24px;font-weight:800;letter-spacing:.3px;color:#ffffff">Aura<span style="color:#c9b6ff">X</span>perts</div>
<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#d9d0ff;margin-top:2px">Account security</div></td></tr>
<tr><td style="padding:30px 30px 8px">
<h1 style="margin:0 0 12px;font-size:20px;color:#1e1b3a">Reset your password</h1>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6">Dear ${esc(name || 'User')},</p>
<p style="margin:0 0 18px;font-size:14px;line-height:1.6">We received a request to reset the password of your <b>${what}</b>${company ? ` at <b>${esc(company)}</b>` : ''}${account ? ` (<b>${esc(account)}</b>)` : ''}. Use this verification code:</p>
<div style="text-align:center;margin:0 0 18px"><span style="display:inline-block;font-size:32px;font-weight:800;letter-spacing:10px;color:#3b2a9a;background:#f1edff;border:1px dashed #a78bfa;border-radius:10px;padding:14px 22px 14px 32px">${code}</span></div>
<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#4b4868">The code is valid for <b>${CODE_MIN} minutes</b>. Enter it on the reset screen, then choose a new password.</p>
<p style="margin:0 0 22px;font-size:13px;line-height:1.6;color:#4b4868">If you did not ask for this, you can safely ignore this e-mail: your password will not change. Never share this code with anyone, AuraXperts staff will never ask for it.</p>
<p style="margin:0 0 4px;font-size:14px">Kind regards,</p><p style="margin:0 0 26px;font-size:14px;font-weight:700;color:#3b2a9a">${esc(brand)} Support Team</p></td></tr>
<tr><td style="background:#f8f7fd;border-top:1px solid #ece9f8;padding:14px 30px;font-size:11px;color:#7a7697;line-height:1.5">This is an automatic security e-mail from ${esc(brand)}. Please do not reply to this message.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
async function sendMail(to, toName, m) {
  const s = new Smtp({ host: process.env.MAIL_HOST, port: process.env.MAIL_PORT, security: process.env.MAIL_SECURITY || 'ssl', user: process.env.MAIL_USER, pass: process.env.MAIL_PASS, heloName: (process.env.MAIL_FROM || process.env.MAIL_USER || 'crm.local').split('@')[1] || 'crm.local' });
  try {
    await s.open();
    await s.send({ from: process.env.MAIL_FROM || process.env.MAIL_USER, fromName: process.env.MAIL_FROM_NAME || 'AuraXperts', to, toName, subject: m.subject, text: m.text, html: m.html });
  } finally { await s.close(); }
}

/* ---------- codes ---------- */
async function newCode(key, extra) {
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await setJ('crm:rst:' + key, Object.assign({ h: codeHash(key, code), exp: Date.now() + CODE_MIN * 60000, tries: 0 }, extra));
  await redis('EXPIRE', 'crm:rst:' + key, CODE_MIN * 60);
  return code;
}
/* Returns the stored record when the code is right, else an error text. */
async function checkCode(key, code) {
  const k = 'crm:rst:' + key; const r = await getJ(k);
  if (!r || r.exp < Date.now()) { if (r) await redis('DEL', k); return { error: 'This code has expired. Please ask for a new code.' }; }
  if (!eq(r.h, codeHash(key, String(code || '').replace(/\D/g, '')))) {
    r.tries = (r.tries || 0) + 1;
    if (r.tries >= MAX_TRIES) { await redis('DEL', k); return { error: 'Too many wrong codes. Please ask for a new code.' }; }
    await setJ(k, r); await redis('EXPIRE', k, Math.max(1, Math.ceil((r.exp - Date.now()) / 1000)));
    return { error: `Wrong code. ${MAX_TRIES - r.tries} attempt${MAX_TRIES - r.tries === 1 ? '' : 's'} left.` };
  }
  await redis('DEL', k);
  return { ok: true, rec: r };
}

/* ---------- workspace state helpers ---------- */
const auditEntry = (u, action, summary) => ({ id: 'a' + randomUUID().replace(/-/g, '').slice(0, 12), at: new Date().toISOString(), userId: u ? u.id : '', user: u ? u.username : 'system', action, module: u ? 'users' : 'auth', summary, recordId: u ? u.id : '', old: null, new: null });
async function saveState(ws, state) {
  const m = await getJ('crm:meta:' + ws) || { ver: 0, savedAt: 0 };
  await setJ('crm:state:' + ws, state);
  const next = Object.assign({}, m, { ver: m.ver + 1, savedAt: Date.now() });
  await setJ('crm:meta:' + ws, next);
  return next;
}
const findUser = (state, name) => { const n = norm(name); return (state.users || []).find((u) => norm(u.username) === n || (u.email && norm(u.email) === n)); };
/* Where the company code goes: the company e-mail, else the first Super Admin with an e-mail. */
function companyMail(state) {
  const c = (state.settings && state.settings.company) || {};
  if (validEmail(c.email)) return { to: c.email.trim(), name: c.name || '' };
  const a = (state.users || []).find((u) => u.roleId === 'role_super' && u.status === 'active' && validEmail(u.email));
  return a ? { to: a.email.trim(), name: a.name || a.username } : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const configured = useSupa() || !!(URL_() && TOK_());
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured, mail: mailReady() });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!configured) return res.status(503).json({ error: 'Cloud storage is not configured on the server.' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  try {
    switch (b.action) {
      /* ---- Company account ---- */
      case 'co_start': {
        if (!mailReady()) return res.status(503).json({ error: 'Password reset by e-mail is not set up yet. Please contact AuraXperts support.', code: 'nomail' });
        const id = norm(b.id); const e = okId(id) ? await getJ('crm:co:' + id) : null;
        if (!e) return res.status(404).json({ error: 'No company found with this username.' });
        if (await tooMany('rst:co:' + id, MAX_SENDS, CODE_MIN * 60)) return res.status(429).json({ error: 'Too many requests. Please wait 15 minutes and try again.' });
        const state = await getJ('crm:state:' + e.ws) || {};
        const dest = companyMail(state);
        if (!dest) return res.status(409).json({ error: 'No e-mail is saved for this company, so a code cannot be sent. Please contact AuraXperts support.', code: 'noemail' });
        const code = await newCode('co:' + id);
        await sendMail(dest.to, dest.name, resetMail({ to: dest.to, name: dest.name, code, kind: 'company', company: (state.settings && state.settings.company && state.settings.company.name) || '', account: id }));
        return res.json({ ok: true, sentTo: mask(dest.to), minutes: CODE_MIN });
      }
      case 'co_finish': {
        const id = norm(b.id); if (!okId(id)) return res.status(400).json({ error: 'Invalid company username.' });
        if (!okSalt(b.salt) || !okHash(b.hash)) return res.status(400).json({ error: 'Missing new password.' });
        const e = await getJ('crm:co:' + id); if (!e) return res.status(404).json({ error: 'No company found with this username.' });
        const c = await checkCode('co:' + id, b.code); if (c.error) return res.status(400).json({ error: c.error });
        await setJ('crm:co:' + id, Object.assign({}, e, { salt: b.salt, h2: h2(b.hash), pwResetAt: Date.now() }));
        await redis('DEL', 'crm:rl:' + id); // clear failed sign-in counter
        await logAct(id, 'password', 'Company password reset with an e-mail code');
        const state = await getJ('crm:state:' + e.ws);
        if (state) { state.audit = state.audit || []; state.audit.unshift(auditEntry(null, 'company_password_reset', `Company password for "${id}" was reset with an e-mail code`)); if (state.audit.length > 5000) state.audit.length = 5000; await saveState(e.ws, state); }
        return res.json({ ok: true });
      }

      /* ---- Employee account (needs the company to be signed in on this computer) ---- */
      case 'user_start': {
        const ws = verify(b.token); if (!ws) return res.status(401).json({ error: 'Company session expired. Please sign in to your company again.' });
        if (!mailReady()) return res.status(503).json({ error: 'Password reset by e-mail is not set up yet.', code: 'nomail' });
        const state = await getJ('crm:state:' + ws) || {};
        const u = findUser(state, b.username);
        if (!u || u.status !== 'active') return res.status(404).json({ error: 'No active account found with this username or e-mail.' });
        if (!validEmail(u.email)) return res.status(409).json({ error: 'No e-mail is saved on this account, so a code cannot be sent.', code: 'noemail' });
        if (await tooMany(`rst:u:${ws}:${u.id}`, MAX_SENDS, CODE_MIN * 60)) return res.status(429).json({ error: 'Too many requests. Please wait 15 minutes and try again.' });
        const code = await newCode(`u:${ws}:${u.id}`);
        const company = (state.settings && state.settings.company && state.settings.company.name) || '';
        await sendMail(u.email.trim(), u.name || u.username, resetMail({ to: u.email, name: u.name || u.username, code, kind: 'user', company, account: u.username }));
        return res.json({ ok: true, uid: u.id, sentTo: mask(u.email.trim()), minutes: CODE_MIN });
      }
      case 'user_finish': {
        const ws = verify(b.token); if (!ws) return res.status(401).json({ error: 'Company session expired. Please sign in to your company again.' });
        if (!okSalt(b.salt) || !okHash(b.hash)) return res.status(400).json({ error: 'Missing new password.' });
        const uid = String(b.uid || ''); if (!/^[\w-]{1,60}$/.test(uid)) return res.status(400).json({ error: 'Invalid account.' });
        const c = await checkCode(`u:${ws}:${uid}`, b.code); if (c.error) return res.status(400).json({ error: c.error });
        const state = await getJ('crm:state:' + ws); const u = state && (state.users || []).find((x) => x.id === uid);
        if (!u || u.status !== 'active') return res.status(404).json({ error: 'This account is no longer active.' });
        Object.assign(u, { salt: b.salt, hash: b.hash, pwChangedAt: new Date().toISOString(), mustChange: false, failed: 0, lockUntil: 0 });
        state.audit = state.audit || []; state.audit.unshift(auditEntry(u, 'password_reset', `${u.username} reset the password with an e-mail code`)); if (state.audit.length > 5000) state.audit.length = 5000;
        const m = await saveState(ws, state);
        return res.json({ ok: true, ver: m.ver, savedAt: m.savedAt });
      }
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) { return res.status(500).json({ error: /Mail server|ECONN|ENOTFOUND|did not answer/i.test(e.message) ? 'The e-mail could not be sent right now. Please try again in a few minutes.' : 'Server error: ' + e.message }); }
}
