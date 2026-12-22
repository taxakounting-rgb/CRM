// One-time move of all CRM data from Upstash Redis to Supabase (SaaS Control > Settings > Database).
// Reads Upstash directly (whatever CRM_DB says) and writes to Supabase with crm_kv_import.
// Before the switch (CRM_DB not set) a copy overwrites Supabase with the Upstash data.
// After the switch (CRM_DB=supabase) a copy only adds keys Supabase does not have yet, so newer data is never overwritten.
import { useSupa, supaReady, supaRpc, supaHost } from './kv.js';

const UURL = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const UTOK = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
export const upReady = () => !!(UURL() && UTOK());
async function up(...cmd) {
  const r = await fetch(UURL(), { method: 'POST', headers: { Authorization: 'Bearer ' + UTOK(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error('Upstash: ' + j.error);
  return j.result;
}

export async function dbStatus() {
  const out = { mode: useSupa() ? 'supabase' : 'upstash', crmDb: String(process.env.CRM_DB || ''), supaSet: supaReady(), supaHost: supaHost(), upSet: upReady(), supaOk: false };
  if (out.upSet) { try { out.upKeys = await up('DBSIZE'); } catch (e) { out.upErr = e.message; } }
  if (out.supaSet) {
    try { await supaRpc('crm_kv_cmd', { cmd: 'PING', a: [] }); out.supaKeys = await supaRpc('crm_kv_cmd', { cmd: 'DBSIZE', a: [] }); out.supaOk = true; }
    catch (e) { out.supaErr = /crm_kv_cmd|schema cache|does not exist|PGRST202/i.test(e.message) ? 'The database is reachable but the CRM table is missing: run supabase/crm_kv.sql in the Supabase SQL Editor.' : e.message; }
  }
  return out;
}

async function readKey(k) {
  const t = await up('TYPE', k);
  let v;
  if (t === 'string') v = await up('GET', k);
  else if (t === 'hash') { const a = (await up('HGETALL', k)) || []; v = {}; for (let i = 0; i < a.length; i += 2) v[a[i]] = String(a[i + 1]); }
  else if (t === 'set') v = ((await up('SMEMBERS', k)) || []).map(String);
  else if (t === 'list') v = ((await up('LRANGE', k, 0, -1)) || []).map(String);
  else return null; // gone or unknown type
  if (v == null) return null;
  const ttl = await up('TTL', k);
  if (ttl === -2) return null;
  return { k, t, v, ttl: ttl > 0 ? ttl : null };
}

const MAX_BODY = 3 * 1024 * 1024;
async function send(items, keep) {
  let n = 0, batch = [], size = 0;
  const flush = async () => { if (batch.length) n += await supaRpc('crm_kv_import', { items: batch, keep }); batch = []; size = 0; };
  for (const it of items) {
    const s = JSON.stringify(it).length;
    if (size + s > MAX_BODY) await flush();
    batch.push(it); size += s;
  }
  await flush();
  return n;
}

// One page of the copy. The page loops from the browser until done, so no single call runs long.
export async function dbCopy(cursor) {
  if (!upReady()) throw new Error('Upstash is not set in Vercel, so there is nothing to copy from.');
  if (!supaReady()) throw new Error('Supabase is not set in Vercel yet (SUPABASE_URL + secret key).');
  const keep = useSupa();
  const [next, keys] = await up('SCAN', String(cursor || '0'), 'COUNT', 25);
  const items = [];
  for (let i = 0; i < keys.length; i += 5) {
    const part = await Promise.all(keys.slice(i, i + 5).map(readKey));
    part.forEach((x) => { if (x) items.push(x); });
  }
  const written = items.length ? await send(items, keep) : 0;
  return { cursor: String(next), done: String(next) === '0', read: items.length, written, keep };
}
