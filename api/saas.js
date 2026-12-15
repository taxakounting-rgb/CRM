// AuraXperts CRM — SaaS platform API (Vercel serverless, no npm dependencies).
// Public:   GET  -> plans, trial, currency, support (for the website pricing table)
// Company:  status, pay_submit, pay_list            (company session token from /api/sync)
// Owner:    adm_* actions                           (AuraXperts console /admin; env SAAS_ADMIN_PASSWORD)
// Optional env: SAAS_OWNER_EMAIL (gets an e-mail for every new payment), MAIL_* (see PASSWORD_RESET_SETUP.txt)
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { URL_, TOK_, SECRET, redis, getJ, setJ, loadCfg, planOf, effective, countUsage, storageBytes, FEATURES, CORE, DEFAULT_CFG, sendMail, mailReady, esc } from './_saas/lib.js';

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

/* All company ids: index set, back-filled once from a key scan (companies made before the SaaS module). */
async function companyIds() {
  let ids = await redis('SMEMBERS', 'crm:saas:cos') || [];
  if (!(await redis('GET', 'crm:saas:indexed'))) {
    let cur = '0'; const found = [];
    do { const r = await redis('SCAN', cur, 'MATCH', 'crm:co:*', 'COUNT', 500); cur = String(r[0]); found.push(...(r[1] || []).map((k) => k.slice(7))); } while (cur !== '0');
    if (found.length) await redis('SADD', 'crm:saas:cos', ...found);
    await redis('SET', 'crm:saas:indexed', '1'); ids = [...new Set([...ids, ...found])];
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

/* ---------- payments ---------- */
async function payList(ids) { const out = []; for (const id of ids) { const p = await getJ('crm:saas:pay:' + id); if (p) out.push(p); } return out.sort((a, b) => b.at - a.at); }
async function allPays() { return payList(await redis('SMEMBERS', 'crm:saas:pays') || []); }

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const configured = !!(URL_() && TOK_());
  if (req.method === 'GET') {
    if (!configured) return res.status(200).json({ ok: true, configured, plans: publicPlans(DEFAULT_CFG), currency: DEFAULT_CFG.currency, trialDays: DEFAULT_CFG.trialDays, features: featureList(), core: CORE });
    const cfg = await loadCfg();
    return res.status(200).json({ ok: true, configured, brand: cfg.brand, plans: publicPlans(cfg), currency: cfg.currency, trialDays: cfg.trialDays, trialPlan: cfg.trialPlan, features: featureList(), core: CORE, support: cfg.support, admin: !!process.env.SAAS_ADMIN_PASSWORD });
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
          const ef = effective(co, cfg); const usage = await usageOf(co);
          const pays = await payList(await redis('SMEMBERS', 'crm:saas:copays:' + id) || []);
          return res.json({ ok: true, company: id, sub: ef, usage, plans: publicPlans(cfg), currency: cfg.currency, features: featureList(), core: CORE, payment: cfg.payment, support: cfg.support, announcement: cfg.announcement.on ? cfg.announcement : null, pending: pays.find((p) => p.status === 'pending') || null, graceDays: cfg.graceDays });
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
          const pay = { id: pid, co: id, company: st.name || id, email: st.email || '', plan: p.id, planName: p.name, cycle, amount: priceOf(p, cycle), paid: num(b.paid) || priceOf(p, cycle), currency: cfg.currency, method, ref, note: str(b.note, 500), payer: str(b.payer, 80), status: 'pending', at: Date.now(), proof: !!b.proof };
          await setJ('crm:saas:pay:' + pid, pay); if (b.proof) await setJ('crm:saas:payimg:' + pid, { type: str(b.proofType, 40) || 'image/jpeg', data: b.proof });
          await redis('SADD', 'crm:saas:pays', pid); await redis('SADD', 'crm:saas:copays:' + id, pid);
          const owner = process.env.SAAS_OWNER_EMAIL || cfg.support.email;
          if (owner) await sendMail(owner, 'AuraXperts', `New payment to verify: ${pay.company} (${pay.planName})`, [`<b>${esc(pay.company)}</b> (${esc(id)}) submitted a payment for the <b>${esc(pay.planName)}</b> plan, ${cycle}.`, `Amount: ${pay.currency} ${pay.paid.toLocaleString('en-US')} · Method: ${method} · Reference: ${esc(ref)}`, 'Open the AuraXperts console (/admin) › Payments to approve or reject it.']);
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
      await redis('DEL', 'crm:rl:adm'); return res.json({ ok: true, token: signAdm() });
    }
    if (!verifyAdm(b.token)) return res.status(401).json({ error: 'Please sign in again.', code: 'auth' });
    switch (b.action) {
      case 'adm_overview': {
        const ids = await companyIds(); const rows = []; let mrr = 0;
        for (const id of ids) { const co = await coById(id); if (!co) continue; const ef = effective(co, cfg); rows.push({ id, created: co.created || 0, status: ef.status }); if ((ef.status === 'active' || ef.status === 'past_due') && !ef.legacy) mrr += monthly(planOf(cfg, ef.plan), ef.cycle); }
        const by = (s) => rows.filter((r) => r.status === s).length; const months = [];
        for (let i = 5; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const k = d.toISOString().slice(0, 7); months.push({ k, n: rows.filter((r) => r.created && new Date(r.created).toISOString().slice(0, 7) === k).length }); }
        const pays = await allPays(); const paid = pays.filter((p) => p.status === 'approved');
        const thisMonth = new Date().toISOString().slice(0, 7);
        return res.json({ ok: true, total: rows.length, active: by('active') + by('past_due'), trial: by('trial'), expired: by('expired'), suspended: by('suspended'), mrr: Math.round(mrr), currency: cfg.currency, signups: months, pending: pays.filter((p) => p.status === 'pending').length, revenueMonth: paid.filter((p) => new Date(p.decidedAt || p.at).toISOString().slice(0, 7) === thisMonth).reduce((s, p) => s + num(p.paid), 0), revenueAll: paid.reduce((s, p) => s + num(p.paid), 0), recent: pays.slice(0, 6).map((p) => Object.assign({}, p, { proof: undefined })), mail: mailReady() });
      }
      case 'adm_companies': {
        const out = [];
        for (const id of await companyIds()) {
          const co = await coById(id); if (!co) continue;
          const had = !!co.usage; const u = await usageOf(co); if (!had) await setJ('crm:co:' + id, co);
          const ef = effective(co, cfg); const meta = await getJ('crm:meta:' + co.ws) || {};
          out.push({ id, name: u.name || id, email: u.email, phone: u.phone, created: co.created || 0, lastSave: meta.savedAt || 0, users: u.users, clients: u.clients, storage: u.storage, sub: ef, note: co.note || '' });
        }
        return res.json({ ok: true, companies: out.sort((a, b) => (b.created || 0) - (a.created || 0)), plans: cfg.plans.map((p) => ({ id: p.id, name: p.name })), currency: cfg.currency });
      }
      case 'adm_company': {
        const id = str(b.id, 30); const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        const st = await getJ('crm:state:' + co.ws) || {}; const meta = await getJ('crm:meta:' + co.ws) || {}; const u = countUsage(st);
        const n = (k) => (st[k] || []).length;
        return res.json({ ok: true, id, name: u.name || id, email: u.email, phone: u.phone, created: co.created || 0, lastSave: meta.savedAt || 0, version: meta.ver || 0, note: co.note || '', sub: effective(co, cfg), raw: co.sub || null, storage: await storageBytes(co.ws),
          counts: { users: u.users, clients: n('clients'), tasks: n('tasks'), projects: n('projects'), invoices: n('invoices'), payments: n('payments'), documents: n('documents'), vendors: n('vendors') },
          users: (st.users || []).map((x) => ({ name: x.name, username: x.username, email: x.email, role: ((st.roles || []).find((r) => r.id === x.roleId) || {}).name || x.roleId, status: x.status, lastLogin: x.lastLogin || '' })),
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
        if (b.extendDays) { const k = sub.status === 'trial' ? 'trialEnds' : 'periodEnd'; sub[k] = Math.max(Date.now(), sub[k] || 0) + num(b.extendDays) * DAY; }
        co.sub = sub; if (b.note !== undefined) co.note = str(b.note, 1000);
        await setJ('crm:co:' + id, co);
        return res.json({ ok: true, sub: effective(co, cfg) });
      }
      case 'adm_delete': {
        const id = str(b.id, 30); if (b.confirm !== id) return res.status(400).json({ error: 'Type the company username to confirm.' });
        const co = await coById(id); if (!co) return res.status(404).json({ error: 'Not found.' });
        let cur = '0'; do { const r = await redis('SCAN', cur, 'MATCH', `crm:blob:${co.ws}:*`, 'COUNT', 500); cur = String(r[0]); for (const k of r[1] || []) await redis('DEL', k); } while (cur !== '0');
        for (const k of ['crm:state:' + co.ws, 'crm:meta:' + co.ws, 'crm:saas:blobs:' + co.ws, 'crm:co:' + id]) await redis('DEL', k);
        await redis('SREM', 'crm:saas:cos', id);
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
          await sendMail(pay.email, pay.company, `Payment received: your ${pay.planName} plan is active`, [`Dear ${esc(pay.company)},`, `Thank you! We received your payment of <b>${esc(pay.currency)} ${num(pay.paid).toLocaleString('en-US')}</b> (reference ${esc(pay.ref)}).`, `Your <b>${esc(pay.planName)}</b> plan is now active until <b>${new Date(sub.periodEnd).toDateString()}</b>. Receipt number: <b>${pay.receipt}</b>.`, 'You can see the receipt any time in your CRM: Subscription & Billing.']);
        } else {
          pay.status = 'rejected'; pay.reason = str(b.reason, 300) || 'We could not verify this payment.';
          await sendMail(pay.email, pay.company, 'We could not verify your payment', [`Dear ${esc(pay.company)},`, `We could not verify your payment with reference <b>${esc(pay.ref)}</b>.`, `Reason: ${esc(pay.reason)}`, 'Please check the details and submit it again from Subscription & Billing, or contact AuraXperts support.']);
        }
        await setJ('crm:saas:pay:' + pay.id, pay);
        return res.json({ ok: true, payment: Object.assign({}, pay, { proof: undefined }) });
      }
      case 'adm_cfg_get': return res.json({ ok: true, cfg: await loadCfg(true), features: featureList(), core: CORE, mail: mailReady() });
      case 'adm_cfg_set': {
        const c = b.cfg || {}; const cur = await loadCfg(true);
        const plans = Array.isArray(c.plans) ? c.plans.map((p) => ({ id: str(p.id, 30).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'plan', name: str(p.name, 40) || 'Plan', tagline: str(p.tagline, 160), monthly: Math.max(0, num(p.monthly)), yearly: Math.max(0, num(p.yearly)), users: Math.max(0, Math.round(num(p.users))), clients: Math.max(0, Math.round(num(p.clients))), storageMB: Math.max(0, Math.round(num(p.storageMB))), features: (p.features || []).filter((f) => FEATURES.some(([k]) => k === f)), popular: !!p.popular, active: p.active !== false })) : cur.plans;
        if (!plans.length || new Set(plans.map((p) => p.id)).size !== plans.length) return res.status(400).json({ error: 'Every plan needs its own ID.' });
        const next = { brand: str(c.brand ?? cur.brand, 60) || 'AuraXperts CRM', currency: str(c.currency ?? cur.currency, 6).toUpperCase() || 'PKR', trialDays: Math.max(0, Math.min(90, Math.round(num(c.trialDays ?? cur.trialDays)))), trialPlan: plans.some((p) => p.id === c.trialPlan) ? c.trialPlan : plans[Math.min(1, plans.length - 1)].id, graceDays: Math.max(0, Math.min(30, Math.round(num(c.graceDays ?? cur.graceDays)))), plans,
          payment: Object.fromEntries(Object.keys(DEFAULT_CFG.payment).map((k) => [k, str((c.payment || cur.payment)[k], 600)])),
          support: Object.fromEntries(Object.keys(DEFAULT_CFG.support).map((k) => [k, str((c.support || cur.support)[k], 120)])),
          announcement: { on: !!(c.announcement || {}).on, text: str((c.announcement || {}).text, 300), level: ['info', 'warn', 'ok'].includes((c.announcement || {}).level) ? c.announcement.level : 'info' } };
        await setJ('crm:saas:cfg', next); await loadCfg(true);
        return res.json({ ok: true, cfg: next });
      }
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) { return res.status(500).json({ error: 'Server error: ' + e.message }); }
}
