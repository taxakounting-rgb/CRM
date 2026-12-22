// Database switch: Upstash Redis (default) or Supabase (Postgres).
// Supabase is used only when the Vercel env var CRM_DB=supabase is set AND SUPABASE_URL + the secret key exist.
// The Supabase side is one table (crm_kv) and the function crm_kv_cmd from supabase/crm_kv.sql, which answers
// the same commands the CRM sends to Redis, so nothing else in the CRM changes.
// Files in api/_db are libraries, not endpoints (Vercel ignores folders that start with "_").

// CRM_SUPABASE_URL / CRM_SUPABASE_KEY (if set) win over the SUPABASE_* variables a Vercel integration may have added for another project.
export const SUPA_URL = () => String(process.env.CRM_SUPABASE_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const SUPA_KEY = () => String(process.env.CRM_SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
export const supaHost = () => { try { return new URL(SUPA_URL()).host; } catch { return SUPA_URL().slice(0, 60); } };
export const supaReady = () => !!(SUPA_URL() && SUPA_KEY());
export const useSupa = () => String(process.env.CRM_DB || '').trim().toLowerCase() === 'supabase' && supaReady();

function headers() {
  const k = SUPA_KEY();
  const h = { apikey: k, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (!k.startsWith('sb_')) h.Authorization = 'Bearer ' + k; // legacy JWT keys (service_role); new sb_secret_ keys go in apikey only
  return h;
}

export async function supaRpc(fn, body) {
  let r;
  try { r = await fetch(SUPA_URL() + '/rest/v1/rpc/' + fn, { method: 'POST', headers: headers(), body: JSON.stringify(body) }); }
  catch (e) { const c = e && e.cause; throw new Error('Cannot reach ' + supaHost() + ' (' + ((c && (c.code || c.message)) || e.message) + ')'); }
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch { throw new Error('Supabase: ' + r.status + ' ' + txt.slice(0, 200)); }
  if (!r.ok) throw new Error('Supabase: ' + ((j && (j.message || j.error || j.hint)) || r.status));
  return j;
}

// Same call shape as redis('GET', key) ... returns what Upstash would return.
export const supaCmd = (cmd) => supaRpc('crm_kv_cmd', { cmd: String(cmd[0]), a: cmd.slice(1).map((x) => (typeof x === 'number' ? x : String(x))) });
