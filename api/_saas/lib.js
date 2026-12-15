// Shared SaaS logic for api/sync.js and api/saas.js: platform config (plans, payment details, support),
// subscription status, plan limits and usage. No npm dependencies.
import { createHash } from 'node:crypto';
import { Smtp } from '../_ax/smtp.js';

export const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
export const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
export const SECRET = () => process.env.CRM_SECRET || createHash('sha256').update('crm|' + TOK_()).digest('hex');
export async function redis(...cmd) {
  const r = await fetch(URL_(), { method: 'POST', headers: { Authorization: 'Bearer ' + TOK_(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
export const getJ = async (k) => { const v = await redis('GET', k); return v ? JSON.parse(v) : null; };
export const setJ = (k, v) => redis('SET', k, JSON.stringify(v));
const DAY = 864e5;

/* Feature keys used by the CRM (License.has). Everything not listed here is in every plan. */
export const FEATURES = [
  ['csv_import', 'Import clients from CSV / Excel'], ['recurring', 'Recurring tasks & task templates'], ['expenses', 'Expenses, vendors, bills & profit'],
  ['projects', 'Project management (Kanban, Gantt, milestones)'], ['vault', 'Encrypted credential vault'], ['reports_all', 'All reports & custom columns'],
  ['dashboard_custom', 'Customisable dashboards'], ['audit', 'Full audit log'], ['msg_templates', 'Message & e-mail templates'],
  ['messaging', 'Bulk WhatsApp & e-mail messaging'], ['custom_roles', 'Custom roles & permission matrix']
];
export const CORE = ['Clients & 360° client profile', 'Tasks, Kanban & calendar', 'Services & monthly tracker', 'Deadlines calendar', 'Invoices, payments & accounts', 'Documents & file storage', 'Team management', 'Notifications & reminders', 'Recycle bin', 'Two-step verification (2FA)', 'Cloud sync on every device'];
const STARTER = ['csv_import', 'recurring', 'expenses'];
const PRO = [...STARTER, 'projects', 'vault', 'reports_all', 'dashboard_custom', 'audit', 'msg_templates'];
const ALL = FEATURES.map(([k]) => k);

export const DEFAULT_CFG = {
  brand: 'AuraXperts CRM', currency: 'PKR', trialDays: 14, trialPlan: 'professional', graceDays: 3,
  plans: [
    { id: 'starter', name: 'Starter', tagline: 'For freelancers and small teams getting organised.', monthly: 2999, yearly: 29990, users: 3, clients: 250, storageMB: 500, features: STARTER, popular: false, active: true },
    { id: 'professional', name: 'Professional', tagline: 'For growing firms that run projects and need the vault.', monthly: 6999, yearly: 69990, users: 10, clients: 2500, storageMB: 2048, features: PRO, popular: true, active: true },
    { id: 'business', name: 'Business', tagline: 'For larger offices: unlimited users, messaging and custom roles.', monthly: 14999, yearly: 149990, users: 0, clients: 0, storageMB: 10240, features: ALL, popular: false, active: true }
  ],
  payment: { bankTitle: '', bankName: '', bankAccount: '', iban: '', jazzcash: '', easypaisa: '', note: 'Send the amount, then submit the transaction ID and a screenshot here. We activate your plan after we verify the payment (usually within a few hours).' },
  support: { email: '', phone: '', whatsapp: '', hours: 'Monday to Saturday, 10 am to 7 pm' },
  announcement: { on: false, text: '', level: 'info' }
};
let cache = null, cacheAt = 0;
export async function loadCfg(fresh) {
  if (!fresh && cache && Date.now() - cacheAt < 30000) return cache;
  const s = await getJ('crm:saas:cfg');
  const c = Object.assign({}, DEFAULT_CFG, s || {});
  ['payment', 'support', 'announcement'].forEach((k) => { c[k] = Object.assign({}, DEFAULT_CFG[k], (s && s[k]) || {}); });
  if (!Array.isArray(c.plans) || !c.plans.length) c.plans = DEFAULT_CFG.plans;
  cache = c; cacheAt = Date.now(); return c;
}
export const planOf = (cfg, id) => cfg.plans.find((p) => p.id === id) || cfg.plans[cfg.plans.length - 1];

/* A new company starts a free trial of cfg.trialPlan. */
export const newSub = (cfg) => ({ plan: cfg.trialPlan, status: 'trial', trialEnds: Date.now() + cfg.trialDays * DAY, since: Date.now() });

/* Status the CRM acts on: trial | active | past_due (grace) | expired (read-only) | suspended (blocked).
   Companies created before plans existed (no sub) keep everything: legacy. */
export function effective(co, cfg) {
  const sub = (co && co.sub) || { plan: cfg.plans[cfg.plans.length - 1].id, status: 'active', legacy: true };
  const now = Date.now(); let status = sub.status || 'active';
  if (status === 'trial' && sub.trialEnds && sub.trialEnds < now) status = 'expired';
  if (status === 'active' && sub.periodEnd) { if (sub.periodEnd + (cfg.graceDays || 0) * DAY < now) status = 'expired'; else if (sub.periodEnd < now) status = 'past_due'; }
  if (status === 'cancelled') status = 'expired';
  const p = planOf(cfg, sub.plan);
  const end = status === 'trial' ? sub.trialEnds : sub.periodEnd;
  return {
    status, plan: p.id, planName: p.name, legacy: !!sub.legacy, cycle: sub.cycle || '', trialEnds: sub.trialEnds || 0, periodEnd: sub.periodEnd || 0,
    daysLeft: end ? Math.max(0, Math.ceil((end - now) / DAY)) : null,
    features: sub.legacy ? ALL : (p.features || []), limits: { users: sub.legacy ? 0 : (p.users || 0), clients: sub.legacy ? 0 : (p.clients || 0), storageMB: sub.legacy ? 0 : (p.storageMB || 0) }
  };
}
export const readOnly = (st) => st === 'expired';
export function countUsage(state) {
  const s = state || {};
  return { users: (s.users || []).filter((u) => u.status !== 'rejected').length, clients: (s.clients || []).length, name: (s.settings && s.settings.company && s.settings.company.name) || '', email: (s.settings && s.settings.company && s.settings.company.email) || '', phone: (s.settings && s.settings.company && s.settings.company.phone) || '' };
}
export async function storageBytes(ws) {
  const h = await redis('HGETALL', 'crm:saas:blobs:' + ws) || [];
  let n = 0; for (let i = 1; i < h.length; i += 2) n += Number(h[i]) || 0; return n;
}

/* ---------- e-mail (same MAIL_* settings as password reset) ---------- */
export const mailReady = () => !!(process.env.MAIL_HOST && (process.env.MAIL_FROM || process.env.MAIL_USER));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export async function sendMail(to, toName, subject, lines) {
  if (!mailReady() || !to) return false;
  const brand = process.env.MAIL_FROM_NAME || 'AuraXperts';
  const html = `<!doctype html><html><body style="margin:0;background:#f4f3fb;font-family:Segoe UI,Arial,sans-serif;color:#1e1b3a"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px"><tr><td align="center"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border-radius:14px;overflow:hidden">
<tr><td style="background:linear-gradient(120deg,#1f1660,#4b2bbf 55%,#8b5cf6);background-color:#3b2a9a;padding:20px 28px"><div style="font-size:22px;font-weight:800;color:#fff">Aura<span style="color:#c9b6ff">X</span>perts</div><div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#d9d0ff">AuraXperts CRM</div></td></tr>
<tr><td style="padding:26px 28px;font-size:14px;line-height:1.65">${lines.map((l) => `<p style="margin:0 0 12px">${l.startsWith('<') ? l : esc(l)}</p>`).join('')}<p style="margin:18px 0 0">Kind regards,<br><b style="color:#3b2a9a">${esc(brand)} Team</b></p></td></tr>
<tr><td style="background:#f8f7fd;border-top:1px solid #ece9f8;padding:12px 28px;font-size:11px;color:#7a7697">Automatic message from ${esc(brand)}.</td></tr></table></td></tr></table></body></html>`;
  const s = new Smtp({ host: process.env.MAIL_HOST, port: process.env.MAIL_PORT, security: process.env.MAIL_SECURITY || 'ssl', user: process.env.MAIL_USER, pass: process.env.MAIL_PASS, heloName: (process.env.MAIL_FROM || process.env.MAIL_USER || 'crm.local').split('@')[1] || 'crm.local' });
  try { await s.open(); await s.send({ from: process.env.MAIL_FROM || process.env.MAIL_USER, fromName: brand, to, toName, subject, text: lines.map((l) => l.replace(/<[^>]+>/g, '')).join('\n\n'), html }); return true; }
  catch { return false; } finally { await s.close(); }
}
export { esc };
