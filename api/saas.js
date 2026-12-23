// AuraXperts CRM — SaaS platform API (Vercel serverless, no npm dependencies).
// Public:   GET  -> plans, trial, currency, support (for the website pricing table)
// Company:  status, pay_submit, pay_list            (company session token from /api/sync)
// Owner:    adm_* actions                           (SaaS Control page; env SAAS_ADMIN_PASSWORD)
// Optional env: SAAS_CONTROL_URL (link to SaaS Control in the owner's payment e-mails)
// Optional env: SAAS_OWNER_EMAIL (gets an e-mail for every new payment), MAIL_* (see PASSWORD_RESET_SETUP.txt)
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { useSupa } from './_db/kv.js'; // optional Supabase database
import { dbStatus, dbCopy } from './_db/migrate.js';
import { URL_, TOK_, SECRET, redis, getJ, setJ, loadCfg, planOf, effective, countUsage, storageBytes, FEATURES, CORE, DEFAULT_CFG, sendMail, mailReady, esc, isOwnerCo, ownerCos, envOwnerCos, logAct, once, fmtDay } from './_saas/lib.js';

const DAY = 864e5;
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const okId = (s) => /^[a-z0-9._-]{3,30}$/.test(s);
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function verifyCo(t) { // company token from api/sync.js
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update(p).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() && o.ws ? o.ws : null; } catch { return null; }
}
function signAdm() { const p = Buffer.from(JSON.stringify({ adm: 1, exp: Date.now() + 12 * 3600e3 })).toString('base64url'); return p + '.' + createHmac('sha256', SECRET()).update('adm|' + p).digest('base64url'); }
function verifyAdm(t) {
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update('adm|' + p).digest('base64url'), s)) return false;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.adm === 1 && o.exp > Date.now(); } catch { return false; }
}
async function tooMany(key, max, sec) { const k = 'crm:rl:' + key; const n = await redis('INCR', k); if (n === 1) await redis('EXPIRE', k, sec); return n > max; }
const publicPlans = (cfg) => cfg.plans.filter((p) => p.active !== false).map((p) => ({ id: p.id, name: p.name, tagline: p.tagline, monthly: p.monthly, yearly: p.yearly, users: p.users, clients: p.clients, storageMB: p.storageMB, features: p.features, popular: !!p.popular }));
const featureList = () => FEATURES.map(([k, l]) => ({ k, l }));

/* All company ids: index set, re-checked with a key scan at most every 2 minutes, so a company that is
   missing from the index (signed up on an older version, or before the SaaS module) still shows up. */
async function companyIds() {
  let ids = await redis('SMEMBERS', 'crm:saas:cos') || [];
  if (!(await redis('GET', 'crm:saas:scan'))) {
    let cur = '0'; const found = [];
    do { const r = await redis('SCAN', cur, 'MATCH', 'crm:co:*', 'COUNT', 500); cur = String(r[0]); found.push(...(r[1] || []).map((k) => k.slice(7))); } while (cur !== '0');
    if (found.length) await redis('SADD', 'crm:saas:cos', ...found);
    await redis('SET', 'crm:saas:scan', '1', 'EX', 120); ids = [...new Set([...ids, ...found])];
  }
  return ids.filter(okId);
}
async function coById(id) { return okId(id) ? getJ('crm:co:' + id) : null; }
async function coIdOfWs(ws) { const m = await getJ('crm:meta:' + ws); return m && m.co; }
async function usageOf(co) {
  let u = co.usage;
  if (!u) { const st = await getJ('crm:state:' + co.ws); u = countUsage(st); co.usage = Object.assign({}, u, { at: Date.now() }); }
  return Object.assign({}, u, { storage: await storageBytes(co.ws) });
}
const priceOf = (p, cycle) => (cycle === 'yearly' ? num(p.yearly) : num(p.monthly));
const monthly = (p, cycle) => (cycle === 'yearly' ? num(p.yearly) / 12 : num(p.monthly));

const h2 = (hash) => createHmac('sha256', SECRET()).update('pw|' + hash).digest('hex'); // same as api/sync.js
const okSalt = (s) => typeof s === 'string' && s.length >= 16 && s.length <= 64;
const okHash = (s) => typeof s === 'string' && s.length >= 32 && s.length <= 200;
async function ownerLog(text, co = '') { try { await redis('LPUSH', 'crm:saas:ownerlog', JSON.stringify({ at: Date.now(), co, text: String(text).slice(0, 400) })); await redis('LTRIM', 'crm:saas:ownerlog', 0, 999); } catch { /* ignore */ } }
async function listJ(key, n) { return ((await redis('LRANGE', key, 0, n - 1)) || []).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean); }
/* Save a company's data from the server (owner changes to employees), like api/reset.js. */
async function saveState(ws, state) {
  const m = await getJ('crm:meta:' + ws) || { ver: 0, savedAt: 0 };
  await setJ('crm:state:' + ws, state);
  const next = Object.assign({}, m, { ver: m.ver + 1, savedAt: Date.now() }); await setJ('crm:meta:' + ws, next); return next;
}
const supportAudit = (action, summary, recordId = '') => ({ id: 'a' + randomUUID().replace(/-/g, '').slice(0, 12), at: new Date().toISOString(), userId: '', user: 'AuraXperts support', action, module: 'users', summary, recordId, old: null, new: null });
const fmtD = fmtDay;
function subText(s) { return `${s.planName} · ${s.status}${s.start ? ' · from ' + fmtD(s.start) : ''}${s.status === 'trial' ? ' · trial to ' + fmtD(s.trialEnds) : s.periodEnd ? ' · to ' + fmtD(s.periodEnd) : ''}`; }

/* Owner read-only view of a company's data: no password hashes, salts, 2FA secrets, vault check values or
   encrypted vault secrets; big inline images are replaced by a marker. */
const HIDDEN = new Set(['salt', 'hash', 'h2', 'secret', 'secrets', 'check', 'iv', 'ct', 'token', 'password', 'pass', 'pin', 'pinHash', 'apiKey', 'backupCodes', 'recovery']);
function clean(v, d = 0) {
  if (d > 14) return null;
  if (Array.isArray(v)) return v.map((x) => clean(x, d + 1));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = HIDDEN.has(k) ? (x ? '[hidden]' : x) : clean(x, d + 1); return o; }
  if (typeof v === 'string' && v.length > 3000 && /^data:/.test(v)) return '[image]';
  return v;
}
const listName = (st, key, id) => (((st.lists || {})[key] || []).find((x) => x.id === id) || {}).name || '';

/* ---------- payments ---------- */
async function payList(ids) { const out = []; for (const id of ids) { const p = await getJ('crm:saas:pay:' + id); if (p) out.push(p); } return out.sort((a, b) => b.at - a.at); }
async function allPays() { return payList(await redis('SMEMBERS', 'crm:saas:pays') || []); }

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const configured = useSupa() || !!(URL_() && TOK_());
  if (req.method === 'GET') {
    if (!configured) return res.status(200).json({ ok: true, configured, plans: publicPlans(DEFAULT_CFG), currency: DEFAULT_CFG.currency, trialDays: DEFAULT_CFG.trialDays, features: featureList(), core: CORE, admin: !!process.env.SAAS_ADMIN_PASSWORD, ownerCompanySet: envOwnerCos().length > 0, version: '0.10.0' });
    const cfg = await loadCfg();
    return res.status(200).json({ ok: true, configured, brand: cfg.brand, plans: publicPlans(cfg), currency: cfg.currency, trialDays: cfg.trialDays, trialPlan: cfg.trialPlan, features: featureList(), core: CORE, support: cfg.support, admin: !!process.env.SAAS_ADMIN_PASSWORD, ownerCompanySet: ownerCos(cfg).length > 0, version: '0.10.0' });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!configured) return res.status(503).json({ error: 'Cloud storage is not configured on the server.' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  try {
    const cfg = await loadCfg();
    /* ================= company ================= */
    if (!String(b.action || '').startsWith('adm_')) {
      const ws = verifyCo(b.token); if (!ws) return res.status(401).json({ error: 'Company session expired. Please sign in to your company again.' });
      const id = await coIdOfWs(ws); const co = id && await coById(id); if (!co) return res.status(404).json({ error: 'Company account not found.' });
      switch (b.action) {
        case 'status': {
          const ef = effective(co, cfg, id); const usage = await usageOf(co); await remind(id, co, ef, cfg);
          const pays = await payList(await redis('SMEMBERS', 'crm:saas:copays:' + id) || []);
          return res.json({ ok: true, company: id, owner: isOwnerCo(id, cfg), sub: ef, usage, plans: publicPlans(cfg), currency: cfg.currency, features: featureList(), core: CORE, payment: cfg.payment, support: cfg.support, announcement: cfg.announcement.on ? cfg.announcement : null, pending: pays.find((p) => p.status === 'pending') || null, graceDays: cfg.graceDays });
        }
        case 'pay_list': {
          const pays = await payList(await redis('SMEMBERS', 'crm:saas:copays:' + id) || []);
          return res.json({ ok: true, payments: pays.map((p) => Object.assign({}, p, { proof: undefined })) });
        }
        case 'pay_submit': {
          if (await tooMany('pay:' + id, 6, 3600)) return res.status(429).json({ error: 'Too many payment submissions. Please try again later.' });
          const p = cfg.plans.find((x) => x.id === b.plan && x.active !== false); if (!p) return res.status(400).json({ error: 'Please choose a plan.' });
          const cycle = b.cycle === 'yearly' ? 'yearly' : 'monthly';
          const method = ['bank', 'jazzcash', 'easypaisa', 'other'].includes(b.method) ? b.method : 'other';
          const ref = str(b.ref, 80); if (ref.length < 3) return res.status(400).json({ error: 'Enter the transaction ID / reference of your payment.' });
          const pays = await payList(await redis('SMEMBERS', 'crm:saas:copays:' + id) || []);
          if (pays.some((x) => x.status === 'pending')) return res.status(409).json({ error: 'You already have a payment waiting for verification. We will confirm it soon.' });
          if (b.proof && (typeof b.proof !== 'string' || b.proof.length > 2.2e6)) return res.status(413).json({ error: 'The screenshot is too large (max about 1.5 MB).' });
          const pid = randomUUID().replace(/-/g, '').slice(0, 16); const st = countUsage(await getJ('crm:state:' + co.ws));
          const pay = { id: pid, co: id, company: st.name || id, email: st.email || '', plan: p.id, planName: p.name, cycle, amount: priceOf(p, cycle), paid: priceOf(p, cycle), /* always the plan price: the amount cannot be changed */ currency: cfg.currency, method, ref, note: str(b.note, 500), payer: str(b.payer, 80), status: 'pending', at: Date.now(), proof: !!b.proof };
          await setJ('crm:saas:pay:' + pid, pay); if (b.proof) await setJ('crm:saas:payimg:' + pid, { type: str(b.proofType, 40) || 'image/jpeg', data: b.proof });
          await redis('SADD', 'crm:saas:pays', pid); await redis('SADD', 'crm:saas:copays:' + id, pid); await logAct(id, 'payment', `Payment submitted: ${pay.planName} ${cycle}, ${pay.currency} ${pay.paid} (${method}, ${ref})`);
          const owner = process.env.SAAS_OWNER_EMAIL || cfg.support.email;
          if (owner) await sendMail(owner, 'AuraXperts', `New payment to verify: ${pay.company} (${pay.planName})`, [`<b>${esc(pay.company)}</b> (${esc(id)}) submitted a payment for the <b>${esc(pay.planName)}</b> plan, ${cycle}.`, `Amount: ${pay.currency} ${pay.paid.toLocaleString('en-US')} · Method: ${method} · Reference: ${esc(ref)}`, `Open SaaS Control${process.env.SAAS_CONTROL_URL ? ' (' + esc(process.env.SAAS_CONTROL_URL) + ')' : ''} › Payments to approve or reject it.`]);
          return res.json({ ok: true, payment: Object.assign({}, pay, { proof: undefined }) });
        }
        default: return res.status(400).json({ error: 'Unknown action.' });
      }
    }

    /* ================= AuraXperts owner console ================= */
    if (b.action === 'adm_login') {
      const pw = process.env.SAAS_ADMIN_PASSWORD; if (!pw) return res.status(503).json({ error: 'Set SAAS_ADMIN_PASSWORD in Vercel to use the console.' });
      if (await tooMany('adm', 8, 600)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
      if (!eq(createHmac('sha256', SECRET()).update(String(b.password || '')).digest('hex'), createHmac('sha256', SECRET()).update(pw).digest('hex'))) return res.status(401).json({ error: 'Wrong password.' });
      await redis('DEL', 'crm:rl:adm'); await ownerLog('Owner signed in' + (b.from === 'control' ? ' (SaaS Control /control)' : b.from === 'crm' ? ' (CRM SaaS Control)' : ' (/admin console)'));
      return res.json({ ok: true, token: signAdm(), ownerCos: ownerCos(cfg) });
    }
    if (!verifyAdm(b.token)) return res.status(401).json({ error: 'Please sign in again.', code: 'auth' });
    switch (b.action) {
      case 'adm_overview': {
        const ids = await companyIds(); const rows = []; let mrr = 0;
        const expiring = [];
        for (const id of ids) { const co = await coById(id); if (!co) continue; const ef = effective(co, cfg, id); if (ef.owner) continue; await remind(id, co, ef, cfg); rows.push({ id, created: co.created || 0, status: ef.status }); if ((ef.status === 'active' || ef.status === 'trial' || ef.status === 'past_due') && ef.daysLeft !== null && ef.daysLeft <= 7) expiring.push({ id, name: (co.usage && co.usage.name) || id, status: ef.status, planName: ef.planName, daysLeft: ef.daysLeft, end: ef.status === 'trial' ? ef.trialEnds : ef.periodEnd }); if ((ef.status === 'active' || ef.status === 'past_due') && !ef.legacy) mrr += monthly(planOf(cfg, ef.plan), ef.cycle); }
        const by = (s) => rows.filter((r) => r.status === s).length; const months = [];
        for (let i = 5; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const k = d.toISOString().slice(0, 7); months.push({ k, n: rows.filter((r) => r.created && new Date(r.created).toISOString().slice(0, 7) === k).length }); }
        const pays = await allPays(); const paid = pays.filter((p) => p.status === 'approved');
        const thisMonth = new Date().toISOString().slice(0, 7);
        return res.json({ ok: true, total: rows.length, active: by('active') + by('past_due'), trial: by('trial'), expired: by('expired'), suspended: by('suspended'), scheduled: by('scheduled'), expiring: expiring.sort((a, b) => a.daysLeft - b.daysLeft), feed: await listJ('crm:saas:feed', 12), mrr: Math.round(mrr), currency: cfg.currency, signups: months, pending: pays.filter((p) => p.status === 'pending').length, revenueMonth: paid.filter((p) => new Date(p.decidedAt || p.at).toISOString().slice(0, 7) === thisMonth).reduce((s, p) => s + num(p.paid), 0), revenueAll: paid.reduce((s, p) => s + num(p.paid), 0), recent: pays.slice(0, 6).map((p) => Object.assign({}, p, { proof: undefined })), mail: mailReady() });
      }
      case 'adm_companies': {
        const out = [];
        for (const id of await companyIds()) {
          const co = await coById(id); if (!co) continue;
          const had = !!co.usage; const u = await usageOf(co); if (!had) await setJ('crm:co:' + id, co);
          const ef = effective(co, cfg, id); const meta = await getJ('crm:meta:' + co.ws) || {};
          out.push({ id, name: u.name || (co.profile && co.profile.name) || id, email: u.email || (co.profile && co.profile.email) || '', phone: u.phone || (co.profile && co.profile.phone) || '', created: co.created || 0, lastSave: meta.savedAt || 0, lastLogin: co.lastLogin || 0, logins: co.logins || 0, users: u.users, clients: u.clients, storage: u.storage, sub: ef, note: co.note || '', owner: !!ef.owner });
        }
        return res.json({ ok: true, companies: out.sort((a, b) => (b.created || 0) - (a.created || 0)), plans: cfg.plans.map((p) => ({ id: p.id, name: p.name })), currency: cfg.currency });
      }
      case 'adm_company': {
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        const st = await getJ('crm:state:' + co.ws) || {}; const meta = await getJ('crm:meta:' + co.ws) || {}; const u = countUsage(st);
        const n = (k) => (st[k] || []).length;
        const comp = (st.settings && st.settings.company) || {}; const prof = co.profile || {};
        return res.json({ ok: true, id, name: u.name || prof.name || id, email: u.email || prof.email || '', phone: u.phone || prof.phone || '', created: co.created || 0, lastSave: meta.savedAt || 0, lastLogin: co.lastLogin || 0, logins: co.logins || 0, version: meta.ver || 0, note: co.note || '', sub: effective(co, cfg, id), raw: co.sub || null, storage: await storageBytes(co.ws), owner: isOwnerCo(id, cfg), setupDone: !!((st.users || []).length),
          profile: { name: comp.name || prof.name || '', email: comp.email || prof.email || '', phone: comp.phone || prof.phone || '', website: comp.website || '', address: comp.address || '', country: comp.country || '', industry: comp.industry || '', ntn: comp.ntn || '', currency: st.settings && st.settings.currency || '' , contact: prof.contact || '' },
          counts: { users: u.users, clients: n('clients'), tasks: n('tasks'), projects: n('projects'), invoices: n('invoices'), payments: n('payments'), expenses: n('expenses'), documents: n('documents'), vendors: n('vendors'), bills: n('bills'), credentials: n('creds'), deadlines: n('compliance') },
          users: (st.users || []).map((x) => ({ id: x.id, code: x.code || '', name: x.name, username: x.username, email: x.email || '', phone: x.phone || '', role: ((st.roles || []).find((r) => r.id === x.roleId) || {}).name || x.roleId, status: x.status, lastLogin: x.lastLogin || '', created: x.createdAt || x.created || '', twofa: !!(x.totp && x.totp.enabled), mustChange: !!x.mustChange })),
          audit: (st.audit || []).slice(0, 300).map((a) => ({ at: a.at, user: a.user, action: a.action, module: a.module, summary: a.summary })),
          activity: await listJ('crm:saas:act:' + id, 300),
          payments: (await payList(await redis('SMEMBERS', 'crm:saas:copays:' + id) || [])).map((p) => Object.assign({}, p, { proof: undefined })), plans: cfg.plans.map((p) => ({ id: p.id, name: p.name })) });
      }
      case 'adm_update': { // change plan / status / dates / note
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        const sub = Object.assign({}, co.sub || { plan: planOf(cfg, '').id, status: 'active' }); delete sub.legacy;
        if (b.plan && cfg.plans.some((p) => p.id === b.plan)) sub.plan = b.plan;
        if (['trial', 'active', 'suspended', 'cancelled'].includes(b.status)) sub.status = b.status;
        if (b.cycle === 'monthly' || b.cycle === 'yearly') sub.cycle = b.cycle;
        if (b.trialEnds !== undefined) sub.trialEnds = num(b.trialEnds) || 0;
        if (b.periodEnd !== undefined) sub.periodEnd = num(b.periodEnd) || 0;
        if (b.start !== undefined) sub.start = num(b.start) || 0; // the browser sends local midnight
        if (num(b.days) > 0) { const from = sub.start || Date.now(); sub.days = Math.round(num(b.days)); sub.periodEnd = from + sub.days * DAY - 1000; if (sub.status === 'trial' || sub.status === 'cancelled') sub.status = 'active'; }
        if (b.endAction === 'block' || b.endAction === 'readonly') sub.endAction = b.endAction;
        if (b.grace !== undefined) sub.grace = b.grace === '' || b.grace === null ? null : Math.max(0, Math.min(60, Math.round(num(b.grace))));
        if (b.extendDays) { const k = sub.status === 'trial' ? 'trialEnds' : 'periodEnd'; sub[k] = Math.max(Date.now(), sub[k] || 0) + num(b.extendDays) * DAY; }
        const before = effective(co, cfg, id); co.sub = sub; if (b.note !== undefined) co.note = str(b.note, 1000);
        await setJ('crm:co:' + id, co); const after = effective(co, cfg, id);
        const what = b.extendDays ? `Extended by ${num(b.extendDays)} days` : 'Subscription updated';
        await ownerLog(`${what}: ${subText(before)} → ${subText(after)}`, id); await logAct(id, 'owner', `AuraXperts: ${what.toLowerCase()} (${subText(after)})`);
        if (before.status !== after.status && (after.status === 'suspended' || before.status === 'suspended')) await logAct(id, after.status === 'suspended' ? 'blocked' : 'owner', after.status === 'suspended' ? 'Account suspended by AuraXperts' : 'Account re-activated by AuraXperts');
        return res.json({ ok: true, sub: after });
      }
      case 'adm_delete': {
        const id = str(b.id, 30); if (b.confirm !== id) return res.status(400).json({ error: 'Type the company username to confirm.' });
        const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        let cur = '0'; do { const r = await redis('SCAN', cur, 'MATCH', `crm:blob:${co.ws}:*`, 'COUNT', 500); cur = String(r[0]); for (const k of r[1] || []) await redis('DEL', k); } while (cur !== '0');
        for (const k of ['crm:state:' + co.ws, 'crm:meta:' + co.ws, 'crm:saas:blobs:' + co.ws, 'crm:co:' + id]) await redis('DEL', k);
        for (const k of ['crm:saas:act:' + id, 'crm:saas:copays:' + id]) await redis('DEL', k);
        await redis('SREM', 'crm:saas:cos', id); await ownerLog(`Company deleted with all its data (${(co.usage && co.usage.name) || id})`, id);
        return res.json({ ok: true });
      }
      case 'adm_payments': { const pays = await allPays(); return res.json({ ok: true, payments: pays.map((p) => Object.assign({}, p, { proof: undefined, hasProof: p.proof })), currency: cfg.currency }); }
      case 'adm_payimg': { const v = await getJ('crm:saas:payimg:' + str(b.id, 40)); return res.json(v || { data: null }); }
      case 'adm_pay_decide': {
        const pay = await getJ('crm:saas:pay:' + str(b.id, 40)); if (!pay) return res.status(404).json({ error: 'Payment not found.' });
        if (pay.status !== 'pending') return res.status(409).json({ error: 'This payment was already ' + pay.status + '.' });
        const co = await coById(pay.co); if (!co) return res.status(404).json({ error: 'The company no longer exists.' });
        pay.decidedAt = Date.now();
        if (b.approve) {
          const n = await redis('INCR', 'crm:saas:receipt'); pay.receipt = 'AX-' + String(n).padStart(5, '0'); pay.status = 'approved';
          const sub = Object.assign({}, co.sub || {}); delete sub.legacy;
          const from = Math.max(Date.now(), (sub.status === 'active' && sub.periodEnd) || 0);
          const end = new Date(from); if (pay.cycle === 'yearly') end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
          Object.assign(sub, { plan: pay.plan, status: 'active', cycle: pay.cycle, periodEnd: end.getTime(), paidAt: Date.now() });
          co.sub = sub; pay.periodEnd = sub.periodEnd; await setJ('crm:co:' + pay.co, co);
          await logAct(pay.co, 'payment', `Payment approved (${pay.receipt}): ${pay.planName} ${pay.cycle}, active until ${fmtD(sub.periodEnd)}`); await ownerLog(`Payment approved ${pay.receipt}: ${pay.currency} ${pay.paid}, ${pay.planName} ${pay.cycle}`, pay.co);
          await sendMail(pay.email, pay.company, `Payment received: your ${pay.planName} plan is active`, [`Dear ${esc(pay.company)},`, `Thank you! We received your payment of <b>${esc(pay.currency)} ${num(pay.paid).toLocaleString('en-US')}</b> (reference ${esc(pay.ref)}).`, `Your <b>${esc(pay.planName)}</b> plan is now active until <b>${fmtD(sub.periodEnd)}</b>. Receipt number: <b>${pay.receipt}</b>.`, 'You can see the receipt any time in your CRM: Subscription & Billing.']);
        } else {
          pay.status = 'rejected'; pay.reason = str(b.reason, 300) || 'We could not verify this payment.';
          await logAct(pay.co, 'payment', `Payment rejected: ${pay.reason}`); await ownerLog(`Payment rejected (${pay.ref}): ${pay.reason}`, pay.co);
          await sendMail(pay.email, pay.company, 'We could not verify your payment', [`Dear ${esc(pay.company)},`, `We could not verify your payment with reference <b>${esc(pay.ref)}</b>.`, `Reason: ${esc(pay.reason)}`, 'Please check the details and submit it again from Subscription & Billing, or contact AuraXperts support.']);
        }
        await setJ('crm:saas:pay:' + pay.id, pay);
        return res.json({ ok: true, payment: Object.assign({}, pay, { proof: undefined }) });
      }
      case 'adm_db_status': return res.json({ ok: true, db: await dbStatus() }); // Supabase move (api/_db/migrate.js)
      case 'adm_db_copy': { const r = await dbCopy(b.cursor); if (r.done) await ownerLog(r.keep ? 'Database: copied missing keys from Upstash to Supabase' : 'Database: copied Upstash data to Supabase'); return res.json({ ok: true, ...r }); }
      case 'adm_cfg_get': return res.json({ ok: true, cfg: await loadCfg(true), features: featureList(), core: CORE, mail: mailReady() });
      case 'adm_cfg_set': {
        const c = b.cfg || {}; const cur = await loadCfg(true);
        const plans = Array.isArray(c.plans) ? c.plans.map((p) => ({ id: str(p.id, 30).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'plan', name: str(p.name, 40) || 'Plan', tagline: str(p.tagline, 160), monthly: Math.max(0, num(p.monthly)), yearly: Math.max(0, num(p.yearly)), users: Math.max(0, Math.round(num(p.users))), clients: Math.max(0, Math.round(num(p.clients))), storageMB: Math.max(0, Math.round(num(p.storageMB))), features: (p.features || []).filter((f) => FEATURES.some(([k]) => k === f)), popular: !!p.popular, active: p.active !== false })) : cur.plans;
        if (!plans.length || new Set(plans.map((p) => p.id)).size !== plans.length) return res.status(400).json({ error: 'Every plan needs its own ID.' });
        const next = { brand: str(c.brand ?? cur.brand, 60) || 'AuraXperts CRM', currency: str(c.currency ?? cur.currency, 6).toUpperCase() || 'PKR', trialDays: Math.max(0, Math.min(90, Math.round(num(c.trialDays ?? cur.trialDays)))), trialPlan: plans.some((p) => p.id === c.trialPlan) ? c.trialPlan : plans[Math.min(1, plans.length - 1)].id, graceDays: Math.max(0, Math.min(30, Math.round(num(c.graceDays ?? cur.graceDays)))), plans,
          payment: Object.fromEntries(Object.keys(DEFAULT_CFG.payment).map((k) => [k, str((c.payment || cur.payment)[k], 600)])),
          support: Object.fromEntries(Object.keys(DEFAULT_CFG.support).map((k) => [k, str((c.support || cur.support)[k], 120)])),
          announcement: { on: !!(c.announcement || {}).on, text: str((c.announcement || {}).text, 300), level: ['info', 'warn', 'ok'].includes((c.announcement || {}).level) ? c.announcement.level : 'info' } };
        next.ownerCos = cur.ownerCos || [];
        await setJ('crm:saas:cfg', next); await loadCfg(true); await ownerLog('Platform settings / plans saved');
        return res.json({ ok: true, cfg: next });
      }
      case 'adm_create': { // the owner registers a company and gives it a subscription directly
        const id = str(b.id, 30).toLowerCase(); if (!okId(id)) return res.status(400).json({ error: 'Company username: 3-30 letters, numbers, dot, dash or underscore.' });
        if (await getJ('crm:co:' + id)) return res.status(409).json({ error: 'This company username is already taken.' });
        if (!okSalt(b.salt) || !okHash(b.hash)) return res.status(400).json({ error: 'Set a company password.' });
        const name = str(b.name, 80); if (!name) return res.status(400).json({ error: 'Enter the company name.' });
        const ws = randomUUID(); const now = Date.now();
        const p = cfg.plans.find((x) => x.id === b.plan) || planOf(cfg, cfg.trialPlan);
        let sub;
        if (b.status === 'trial') sub = { plan: p.id, status: 'trial', since: now, trialEnds: (num(b.start) || now) + Math.max(1, Math.round(num(b.days) || cfg.trialDays)) * DAY - 1000 };
        else { const start = num(b.start) || now; const days = Math.max(1, Math.round(num(b.days) || 30)); sub = { plan: p.id, status: 'active', since: now, start, days, periodEnd: start + days * DAY - 1000, cycle: b.cycle === 'yearly' ? 'yearly' : 'monthly' }; }
        sub.endAction = b.endAction === 'block' ? 'block' : 'readonly'; if (b.grace !== undefined && b.grace !== '') sub.grace = Math.max(0, Math.round(num(b.grace)));
        await setJ('crm:state:' + ws, {}); await setJ('crm:meta:' + ws, { ver: 1, savedAt: now, co: id });
        const profile = { name, email: str(b.email, 120), phone: str(b.phone, 40), contact: str(b.contact, 80) };
        await setJ('crm:co:' + id, { ws, salt: b.salt, h2: h2(b.hash), created: now, sub, profile, note: str(b.note, 1000), createdBy: 'owner', usage: { users: 0, clients: 0, name, email: profile.email, phone: profile.phone, at: now } });
        await redis('SADD', 'crm:saas:cos', id); await logAct(id, 'signup', 'Company registered by AuraXperts'); await ownerLog(`Company registered: ${name} (${p.name}, ${sub.status === 'trial' ? 'trial to ' + fmtD(sub.trialEnds) : fmtD(sub.start) + ' to ' + fmtD(sub.periodEnd)})`, id);
        if (profile.email && b.welcome) await sendMail(profile.email, name, 'Your AuraXperts CRM account is ready', [`Dear ${esc(profile.contact || name)},`, `Your company account on <b>AuraXperts CRM</b> is ready.`, `Company username: <b>${esc(id)}</b>`, `Plan: <b>${esc(p.name)}</b>${sub.status === 'trial' ? `, free trial until <b>${fmtD(sub.trialEnds)}</b>` : `, from <b>${fmtD(sub.start)}</b> to <b>${fmtD(sub.periodEnd)}</b>`}.`, 'Open the CRM, choose "Sign in (existing company)", and enter the company username and the password AuraXperts gave you. A short setup then asks for your company details and the first administrator.']);
        return res.json({ ok: true, id, sub: effective({ sub }, cfg, id) });
      }
      case 'adm_co_password': {
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        if (!okSalt(b.salt) || !okHash(b.hash)) return res.status(400).json({ error: 'Missing new password.' });
        co.salt = b.salt; co.h2 = h2(b.hash); co.pwResetAt = Date.now(); await setJ('crm:co:' + id, co); await redis('DEL', 'crm:rl:' + id);
        await logAct(id, 'password', 'Company password changed by AuraXperts'); await ownerLog('Company password changed', id);
        return res.json({ ok: true });
      }
      case 'adm_user': { // employee: lock / unlock / new password (must change at next sign-in)
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        const st = await getJ('crm:state:' + co.ws); const u = st && (st.users || []).find((x) => x.id === str(b.uid, 60)); if (!u) return res.status(404).json({ error: 'Employee not found.' });
        let txt;
        if (b.op === 'lock') { if ((st.users || []).filter((x) => x.status === 'active' && x.id !== u.id && ((st.roles || []).find((r) => r.id === x.roleId) || {}).all).length === 0 && ((st.roles || []).find((r) => r.id === u.roleId) || {}).all) return res.status(400).json({ error: 'This is the only active Super Admin of the company. Give the company another Super Admin first.' }); u.status = 'locked'; txt = `${u.username} was locked by AuraXperts support`; }
        else if (b.op === 'unlock') { u.status = 'active'; u.failed = 0; u.lockUntil = 0; txt = `${u.username} was unlocked by AuraXperts support`; }
        else if (b.op === 'password') { if (!okSalt(b.salt) || !okHash(b.hash)) return res.status(400).json({ error: 'Missing new password.' }); Object.assign(u, { salt: b.salt, hash: b.hash, pwChangedAt: new Date().toISOString(), mustChange: true, failed: 0, lockUntil: 0 }); if (u.status === 'locked') u.status = 'active'; txt = `Password of ${u.username} was reset by AuraXperts support (must change at next sign-in)`; }
        else if (b.op === '2fa_off') { if (u.totp) u.totp.enabled = false; txt = `Two-step verification of ${u.username} was turned off by AuraXperts support`; }
        else return res.status(400).json({ error: 'Unknown change.' });
        st.audit = st.audit || []; st.audit.unshift(supportAudit('support_' + b.op, txt, u.id)); if (st.audit.length > 5000) st.audit.length = 5000;
        const m = await saveState(co.ws, st); await logAct(id, 'owner', txt); await ownerLog(txt, id);
        return res.json({ ok: true, ver: m.ver });
      }
      case 'adm_data': { // everything inside one company, read-only and cleaned (see clean())
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        const st = await getJ('crm:state:' + co.ws) || {}; const meta = await getJ('crm:meta:' + co.ws) || {};
        if (await once('crm:saas:viewlog:' + id, 3600)) await ownerLog('Company data viewed in SaaS Control', id);
        return res.json({ ok: true, id, version: meta.ver || 0, savedAt: meta.savedAt || 0, data: clean(st) });
      }
      case 'adm_people': { // every employee and every client of every company
        const users = []; const clients = []; const cos = [];
        for (const id of await companyIds()) {
          const co = await coById(id); if (!co) continue;
          const st = await getJ('crm:state:' + co.ws) || {}; const comp = (st.settings && st.settings.company) || {};
          const coName = comp.name || (co.profile && co.profile.name) || id; cos.push({ id, name: coName });
          const team = st.team || []; const mem = (mid) => team.find((m) => m.id === mid) || null;
          for (const u of st.users || []) {
            const m = mem(u.memberId) || team.find((t) => t.email && u.email && t.email.toLowerCase() === u.email.toLowerCase()) || {};
            users.push({ co: id, coName, id: u.id, name: u.name || '', username: u.username || '', email: u.email || m.email || '', phone: m.mobile || u.phone || '', role: ((st.roles || []).find((r) => r.id === u.roleId) || {}).name || u.roleId || '', status: u.status || '', lastLogin: u.lastLogin || '', created: u.createdAt || '', twofa: !!(u.totp && u.totp.enabled), designation: listName(st, 'designations', m.designation), code: m.code || '' });
          }
          for (const c of st.clients || []) clients.push({ co: id, coName, id: c.id, code: c.code || '', name: c.name || '', business: c.businessName || '', mobile: c.mobile || c.whatsapp || '', email: c.email || '', status: listName(st, 'clientStatuses', c.status), assigned: (mem(c.assignedTo) || {}).name || '', created: c.createdAt || c.regDate || '', archived: !!c.archived });
        }
        return res.json({ ok: true, users, clients, companies: cos });
      }
      case 'adm_export': { const co = await coById(str(b.id, 30)); if (!co) return res.status(404).json({ error: 'Not found.' }); await ownerLog('Company data exported', b.id); return res.json({ ok: true, state: await getJ('crm:state:' + co.ws) || {} }); }
      case 'adm_activity': return res.json({ ok: true, feed: b.id ? await listJ('crm:saas:act:' + str(b.id, 30), 300) : await listJ('crm:saas:feed', 600) });
      case 'adm_owners': return res.json({ ok: true, env: envOwnerCos(), saved: cfg.ownerCos || [] });
      case 'adm_owner_set': { // mark / unmark a company as AuraXperts' own (no plan, never expires, sees SaaS Control)
        const id = str(b.id, 30).toLowerCase(); if (!(await coById(id))) return res.status(404).json({ error: 'No company with this username.' });
        const cur = await loadCfg(true); const list = new Set(cur.ownerCos || []);
        if (b.on) list.add(id); else { if (envOwnerCos().includes(id)) return res.status(400).json({ error: 'This company is set in Vercel (SAAS_OWNER_COMPANY). Remove it there.' }); list.delete(id); }
        const raw = await getJ('crm:saas:cfg') || {}; raw.ownerCos = [...list]; await setJ('crm:saas:cfg', raw); await loadCfg(true);
        await ownerLog(b.on ? 'Marked as AuraXperts owner company' : 'Removed as AuraXperts owner company', id); await logAct(id, 'owner', b.on ? 'Set as AuraXperts owner company' : 'No longer an AuraXperts owner company');
        return res.json({ ok: true, env: envOwnerCos(), saved: [...list] });
      }
      case 'adm_ownerlog': return res.json({ ok: true, log: await listJ('crm:saas:ownerlog', 500) });
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) { return res.status(500).json({ error: 'Server error: ' + e.message }); }
}

/* E-mail the company before its plan or trial ends (7 days and 1 day before) and when it stops. */
async function remind(id, co, ef, cfg) {
  if (ef.owner || ef.legacy || !mailReady()) return;
  const to = (co.usage && co.usage.email) || (co.profile && co.profile.email); if (!to) return;
  const name = (co.usage && co.usage.name) || id; const end = ef.status === 'trial' ? ef.trialEnds : ef.periodEnd; if (!end) return;
  const what = ef.status === 'trial' ? 'free trial' : `${ef.planName} plan`;
  if ((ef.status === 'trial' || ef.status === 'active') && ef.daysLeft !== null && ef.daysLeft <= 7) {
    const k = ef.daysLeft <= 1 ? '1' : '7';
    if (await once(`remind:${id}:${end}:${k}`, 40 * 86400)) await sendMail(to, name, `Your AuraXperts CRM ${what} ends ${ef.daysLeft <= 1 ? 'tomorrow' : 'in ' + ef.daysLeft + ' days'}`, [`Dear ${esc(name)},`, `Your <b>${esc(what)}</b> ends on <b>${fmtD(end)}</b>.`, 'To keep working without a break, open the CRM › Subscription and renew your plan, or contact AuraXperts support.']);
  } else if ((ef.status === 'expired' || ef.status === 'suspended') && ef.auto) {
    if (await once(`stopped:${id}:${end}`, 90 * 86400)) { await sendMail(to, name, 'Your AuraXperts CRM subscription has ended', [`Dear ${esc(name)},`, `Your <b>${esc(what)}</b> ended on <b>${fmtD(end)}</b>. ${ef.status === 'suspended' ? 'The account is paused until it is renewed.' : 'Your data is safe and read-only until you renew.'}`, 'Contact AuraXperts support or renew from Subscription & Billing.']); await logAct(id, 'blocked', `Subscription ended automatically (${ef.status === 'suspended' ? 'blocked' : 'read-only'})`); }
  }
}
