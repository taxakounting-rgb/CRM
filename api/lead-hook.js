// Public lead webhook (no login): Meta Lead Ads via Make.com / Zapier, a website form, or any tool can send leads here.
//   POST /api/lead-hook?w=<workspace>&k=<key>     body: JSON (one lead, an array, or {leads:[...]}) or a normal form post
//   GET  /api/lead-hook?w=<workspace>&k=<key>     with no lead fields: checks the link ("ok": true)
// The key is created per company in the CRM (Leads › Connect Meta / website) and can be changed there.
// Leads wait in the company's lead inbox (crm:lin:<workspace>, one hash field per lead) until the CRM, when it is
// open, adds them to the Leads list; nothing here touches the company's saved CRM data directly.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { useSupa, supaCmd } from './_db/kv.js';

const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function redis(...cmd) {
  if (useSupa()) return supaCmd(cmd);
  const r = await fetch(URL_(), { method: 'POST', headers: { Authorization: 'Bearer ' + TOK_(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json(); if (j.error) throw new Error(j.error); return j.result;
}
const okWs = (w) => /^[A-Za-z0-9_-]{6,80}$/.test(String(w || ''));
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const PER_DAY = 2000; const MAX_WAITING = 1000; const MAX_BATCH = 100;

function query(req) { if (req.query && Object.keys(req.query).length) return req.query; try { return Object.fromEntries(new URL(req.url, 'http://x').searchParams); } catch { return {}; } }
function bodyOf(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { const t = b.trim(); if (!t) return {}; try { return JSON.parse(t); } catch { return Object.fromEntries(new URLSearchParams(t)); } }
  return b && typeof b === 'object' ? b : {};
}

/* Field names from Meta forms, Make, Zapier, website forms… → CRM lead fields. */
const ALIAS = {
  name: ['name', 'fullname', 'leadname', 'contactname', 'yourname', 'customername', 'clientname'],
  first: ['firstname', 'fname', 'givenname'], last: ['lastname', 'lname', 'surname', 'familyname'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'cell', 'cellphone', 'contactnumber', 'tel', 'telephone', 'number'],
  whatsapp: ['whatsapp', 'whatsappnumber', 'whatsappno'],
  email: ['email', 'emailaddress', 'workemail', 'mail'],
  city: ['city', 'location', 'area', 'town', 'state', 'province'],
  company: ['company', 'companyname', 'business', 'businessname', 'organization', 'organisation', 'jobcompany'],
  campaign: ['campaign', 'campaignname', 'utmcampaign'], ad: ['ad', 'adname', 'creative'], adset: ['adset', 'adsetname'],
  form: ['form', 'formname', 'leadform'], platform: ['platform', 'channel'], source: ['source', 'leadsource', 'utmsource'],
  service: ['service', 'interestedin', 'interest', 'product', 'course'], value: ['value', 'budget', 'amount', 'dealvalue', 'estimatedvalue'],
  notes: ['notes', 'note', 'message', 'comments', 'comment', 'remarks', 'requirement', 'details', 'query', 'question'],
  extId: ['leadgenid', 'leadid', 'id', 'metaleadid', 'fbleadid']
};
const KEY = {}; Object.entries(ALIAS).forEach(([f, list]) => list.forEach((a) => { KEY[a] = f; }));
const SKIP = new Set(['k', 'w', 'key', 'token', 'createdtime', 'createdat', 'pageid', 'formid', 'adid', 'adsetid', 'campaignid', 'isorganic', 'istest', 'partnername', 'retailerid', 'customdisclaimerresponses', 'fielddata']);
const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500);
const label = (k) => String(k).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 80);

export function normLead(raw) {
  const flat = {};
  const put = (k, v) => { if (v === null || v === undefined || typeof v === 'object') return; const t = clean(v); if (t && Object.keys(flat).length < 80) flat[k] = t; };
  Object.entries(raw || {}).forEach(([k, v]) => {
    if (Array.isArray(v) && k.toLowerCase().replace(/[^a-z]/g, '') === 'fielddata') v.forEach((f) => f && f.name && put(f.name, Array.isArray(f.values) ? f.values.join(', ') : f.value));
    else if (Array.isArray(v)) put(k, v.filter((x) => typeof x !== 'object').join(', '));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k2, v2]) => put(k2, v2));
    else put(k, v);
  });
  const o = {}; const extra = [];
  Object.entries(flat).forEach(([k, v]) => {
    const n = k.toLowerCase().replace(/[^a-z0-9]/g, ''); if (SKIP.has(n)) return;
    const f = KEY[n];
    if (f && !o[f]) o[f] = v;
    else if (f === 'notes') o.notes += '\n' + v;
    else extra.push(`${label(k)}: ${v}`);
  });
  if (!o.name && (o.first || o.last)) o.name = [o.first, o.last].filter(Boolean).join(' ');
  delete o.first; delete o.last;
  if (!o.name) o.name = o.company || o.email || o.phone || '';
  if (extra.length) o.notes = [o.notes, ...extra].filter(Boolean).join('\n').slice(0, 2000);
  return o;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Use POST' });
  if (!useSupa() && !(URL_() && TOK_())) return res.status(503).json({ ok: false, error: 'Cloud storage is not configured on the server.' });
  try {
    const q = query(req); const w = String(q.w || ''); const k = String(q.k || '');
    if (!okWs(w) || !k) return res.status(400).json({ ok: false, error: 'This lead link is incomplete. Copy it again from the CRM (Leads › Connect Meta / website).' });
    const saved = await redis('GET', 'crm:lkey:' + w);
    if (!saved || !eq(saved, k)) return res.status(403).json({ ok: false, error: 'This lead link is not valid any more. Copy the current link from the CRM (Leads › Connect Meta / website).' });
    const b = req.method === 'POST' ? bodyOf(req) : {};
    const params = Object.fromEntries(Object.entries(q).filter(([x]) => x !== 'w' && x !== 'k'));
    let list = Array.isArray(b) ? b : Array.isArray(b.leads) ? b.leads : Array.isArray(b.data) ? b.data : [b];
    if (req.method === 'GET' || (list.length === 1 && !Object.keys(list[0] || {}).length)) list = Object.keys(params).length ? [params] : [];
    else if (Object.keys(params).length) list = list.map((x) => Object.assign({}, params, x)); // e.g. ?source=Website on the link
    if (!list.length) return res.json({ ok: true, message: 'Lead link is working. Send lead details (name, phone, email…) with POST.' });
    if (list.length > MAX_BATCH) return res.status(413).json({ ok: false, error: `Send at most ${MAX_BATCH} leads at a time.` });
    const day = new Date().toISOString().slice(0, 10); const rk = `crm:lrl:${w}:${day}`;
    const n = await redis('INCR', rk); if (n === 1) await redis('EXPIRE', rk, 90000);
    if (n > PER_DAY) return res.status(429).json({ ok: false, error: 'Too many leads today for this link.' });
    const waiting = await redis('HGETALL', 'crm:lin:' + w);
    if (Array.isArray(waiting) && waiting.length / 2 >= MAX_WAITING) return res.status(429).json({ ok: false, error: 'The CRM has not been opened for a while: too many leads are waiting. Open the CRM to receive them.' });
    const ids = []; let skipped = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      const o = normLead(raw);
      if (!o.name || (!o.phone && !o.email && !o.whatsapp)) { skipped++; continue; }
      const iid = randomUUID(); o.iid = iid; o.at = new Date().toISOString();
      await redis('HSET', 'crm:lin:' + w, iid, JSON.stringify(o)); ids.push(iid);
    }
    if (!ids.length) return res.status(422).json({ ok: false, error: 'No lead saved: each lead needs a name and a phone number or email.', skipped });
    return res.json({ ok: true, received: ids.length, skipped, message: 'Lead received. It appears in the CRM (Leads) within a minute while the CRM is open.' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Could not save the lead right now. Please try again.' });
  }
}
