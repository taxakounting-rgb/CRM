// Messaging shared server helpers: Redis (Upstash REST), company-token check, secret encryption.
// Files in api/_ax are libraries, not endpoints (Vercel ignores folders that start with "_").
import { createHmac, createHash, timingSafeEqual, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { useSupa, supaCmd } from '../_db/kv.js'; // optional Supabase database

const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
// Must stay identical to api/sync.js so the company token from the normal sign-in works here too.
export const SECRET = () => process.env.CRM_SECRET || createHash('sha256').update('crm|' + TOK_()).digest('hex');
export const configured = () => useSupa() || !!(URL_() && TOK_());

export async function redis(...cmd) {
  if (useSupa()) return supaCmd(cmd); // CRM_DB=supabase -> Supabase (api/_db/kv.js)
  const r = await fetch(URL_(), { method: 'POST', headers: { Authorization: 'Bearer ' + TOK_(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
export const getJ = async (k) => { const v = await redis('GET', k); return v ? JSON.parse(v) : null; };
export const setJ = (k, v) => redis('SET', k, JSON.stringify(v));

const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
/* Same token format as api/sync.js: base64url(payload).hmac */
export function verify(t) {
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update(p).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o.ws : null; } catch { return null; }
}

/* Secrets (SMTP password, WhatsApp tokens) are stored AES-256-GCM encrypted and never sent back to the browser. */
const key = () => createHash('sha256').update('ax-secret|' + SECRET()).digest();
export function enc(plain) {
  if (!plain) return '';
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
export function dec(s) {
  if (!s) return '';
  try {
    const [iv, tag, data] = String(s).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return ''; }
}

/* Public links (webhooks, attachment downloads, e-mail open pixel) carry an HMAC so nobody can guess them. */
export const sig = (...parts) => createHmac('sha256', SECRET()).update('ax|' + parts.join('|')).digest('base64url').slice(0, 32);
export const sigOk = (given, ...parts) => !!given && eq(given, sig(...parts));

/* Redis keys, all private to one company workspace (ws). */
export const K = {
  file: (ws, id) => `crm:ax:file:${ws}:${id}`,   // attachment {name,type,size,data(base64)}
  dstat: (ws) => 'crm:ax:dstat:' + ws,         // hash "taskId|cid|ch" -> {s:'delivered'|'read'|'opened', at} from webhooks / open pixel
  msg: (ws) => 'crm:ax:msg:' + ws,             // hash provider message id -> "taskId|cid|ch"
  inbox: (ws) => 'crm:ax:in:' + ws,            // hash id -> inbound reply
  unread: (ws) => 'crm:ax:unread:' + ws,       // unread replies counter
  imap: (ws) => 'crm:ax:imap:' + ws,           // {uidValidity, last, at}
  cancel: (ws, id) => `crm:ax:cancel:${ws}:${id}`, // cancel request for a task that is being sent right now
  hooklog: (ws) => 'crm:ax:hooklog:' + ws,     // last webhook calls (for the "Last webhook received" check)
  mailbox: 'crm:ax:mailbox',                   // set of workspaces with reply-inbox (IMAP) switched on
  cfg: (ws) => 'crm:ax:cfg:' + ws,          // connection settings (secrets encrypted)
  contacts: (ws) => 'crm:ax:contacts:' + ws, // [contact]
  tasks: (ws) => 'crm:ax:tasks:' + ws,      // hash: taskId -> task json
  counter: (ws) => 'crm:ax:n:' + ws,        // task number counter
  lock: (ws) => 'crm:ax:lock:' + ws,        // only one sender per company at a time
  active: 'crm:ax:active'                   // set of workspaces that have scheduled / running tasks
};

export async function allTasks(ws) {
  const flat = await redis('HGETALL', K.tasks(ws)) || [];
  const out = [];
  if (Array.isArray(flat)) { for (let i = 0; i < flat.length; i += 2) { try { out.push(JSON.parse(flat[i + 1])); } catch { /* skip broken */ } } }
  else Object.values(flat).forEach((v) => { try { out.push(JSON.parse(v)); } catch { /* skip */ } });
  return out;
}
export const getTask = async (ws, id) => { const v = await redis('HGET', K.tasks(ws), id); return v ? JSON.parse(v) : null; };
export const putTask = (ws, t) => { t.updatedAt = new Date().toISOString(); return redis('HSET', K.tasks(ws), t.id, JSON.stringify(t)); };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const LIVE = ['scheduled', 'running'];
