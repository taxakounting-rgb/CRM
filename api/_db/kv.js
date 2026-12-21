// Database switch: Upstash Redis (default) or Supabase (Postgres).
// Supabase is used only when the Vercel env var CRM_DB=supabase is set AND SUPABASE_URL + the secret key exist.
// The Supabase side is one table (crm_kv) and the function crm_kv_cmd from supabase/crm_kv.sql, which answers
// the same commands the CRM sends to Redis, so nothing else in the CRM changes.
// Files in api/_db are libraries, not endpoints (Vercel ignores folders that start with "_").

export const SUPA_URL = () => String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
export const SUPA_KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '';
export const supaReady = () => !!(SUPA_URL() && SUPA_KEY());
export const useSupa = () => String(process.env.CRM_DB || '').trim().toLowerCase() === 'supabase' && supaReady();

function headers() {
  const k = SUPA_KEY();
  const h = { apikey: k, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (!k.startsWith('sb_')) h.Authorization = 'Bearer ' + k; // legacy JWT keys (service_role); new sb_secret_ keys go in apikey only
  return h;
}

export async function supaRpc(fn, body) {
  const r = await fetch(SUPA_URL() + '/rest/v1/rpc/' + fn, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch { throw new Error('Supabase: ' + r.status + ' ' + txt.slice(0, 200)); }
  if (!r.ok) throw new Error('Supabase: ' + ((j && (j.message || j.error || j.hint)) || r.status));
  return j;
}

// Same call shape as redis('GET', key) ... returns what Upstash would return.
export const supaCmd = (cmd) => supaRpc('crm_kv_cmd', { cmd: String(cmd[0]), a: cmd.slice(1).map((x) => (typeof x === 'number' ? x : String(x))) });
