// Messaging module backend (Vercel serverless function, no npm dependencies).
// Part of the optional "messaging" module (src/modules/messaging). Uses the same
// company token as api/sync.js and the same Upstash Redis database.
//
// Actions (POST JSON, all except "cron" need the company token from api/sync):
//   status      -> what is configured (AI / email / WhatsApp) + cron URL
//   config_get  -> this company's messaging settings (secrets masked)
//   config_set  -> save settings (empty or masked secret fields keep the old value)
//   interpret   -> AI (Claude) turns an instruction into a task draft
//   run         -> send every due task of this company now (also called by the open CRM every minute)
//   run_task    -> send one task right now ("Run now" button)
//   results     -> send results of all runs (the CRM merges them into its tasks)
//   test        -> send one test email / WhatsApp
// GET ?action=cron&key=...  (or Vercel Cron with Authorization: Bearer CRON_SECRET)
//   -> runs due tasks of every company. Point cron-job.org at it every minute.
//
// Env: KV_REST_API_URL / KV_REST_API_TOKEN, CRM_SECRET (same as api/sync.js)
//      ANTHROPIC_API_KEY (optional; a company can also enter its own key in Settings)
//      MESSENGER_AI_MODEL (optional, default claude-opus-5-5), CRON_SECRET (optional)
import { createHmac, createHash, timingSafeEqual, createDecipheriv } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

const URL_ = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOK_ = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SECRET = () => process.env.CRM_SECRET || createHash('sha256').update('crm|' + TOK_()).digest('hex');
const CRON_KEY = () => createHmac('sha256', SECRET()).update('messenger-cron').digest('hex').slice(0, 32);
const ACTIVE = 'crm:msg:active';
const DEFAULT_MODEL = 'claude-opus-5-5';

async function redis(...cmd) {
  const r = await fetch(URL_(), { method: 'POST', headers: { Authorization: 'Bearer ' + TOK_(), 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const getJ = async (k) => { const v = await redis('GET', k); return v ? JSON.parse(v) : null; };
const setJ = (k, v) => redis('SET', k, JSON.stringify(v));

const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
function verify(t) { // same token format as api/sync.js
  const [p, s] = String(t || '').split('.');
  if (!p || !s || !eq(createHmac('sha256', SECRET()).update(p).digest('base64url'), s)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o.ws : null; } catch { return null; }
}

/* ---------------- schedule helpers (same rules as the browser module) ---------------- */
function step(d, repeat) {
  const x = new Date(d);
  if (repeat === 'daily') x.setUTCDate(x.getUTCDate() + 1);
  else if (repeat === 'weekly') x.setUTCDate(x.getUTCDate() + 7);
  else if (repeat === 'monthly') x.setUTCMonth(x.getUTCMonth() + 1);
  else return null;
  return x;
}
/* Latest occurrence at or before `now` (ISO string) or null. */
export function dueOccurrence(task, now = Date.now()) {
  let d = new Date(task.scheduledAt);
  if (isNaN(d) || d.getTime() > now) return null;
  if (!task.repeat || task.repeat === 'none') return d.toISOString();
  for (let i = 0; i < 5000; i++) { const n = step(d, task.repeat); if (!n || n.getTime() > now) break; d = n; }
  return d.toISOString();
}

/* ---------------- config ---------------- */
const SECRET_FIELDS = { ai: ['key'], email: ['pass'], whatsapp: ['metaToken', 'twilioToken', 'apiToken'] };
const cfgKey = (ws) => 'crm:msgcfg:' + ws;
const mask = (v) => (v ? '••••' + String(v).slice(-4) : '');
function masked(cfg) {
  const out = JSON.parse(JSON.stringify(cfg || {}));
  Object.entries(SECRET_FIELDS).forEach(([g, fs]) => fs.forEach((f) => { if (out[g] && out[g][f]) out[g][f] = mask(out[g][f]); }));
  return out;
}
function merge(old, inc) {
  const out = JSON.parse(JSON.stringify(old || {}));
  ['ai', 'email', 'whatsapp', 'general'].forEach((g) => {
    if (!inc || typeof inc[g] !== 'object') return;
    out[g] = out[g] || {};
    Object.entries(inc[g]).forEach(([k, v]) => {
      v = typeof v === 'string' ? v.trim().slice(0, 4000) : v;
      if ((SECRET_FIELDS[g] || []).includes(k) && (v === '' || String(v).startsWith('••••'))) return; // keep old secret
      out[g][k] = v;
    });
  });
  (inc && inc.clear || []).forEach((p) => { const [g, k] = String(p).split('.'); if (out[g]) delete out[g][k]; });
  return out;
}
function modes(cfg) {
  const e = cfg.email || {}, w = cfg.whatsapp || {};
  const emailReady = e.mode === 'smtp' && e.host && e.user && e.pass;
  const waReady = (w.mode === 'meta' && w.metaToken && w.metaPhoneId) || (w.mode === 'twilio' && w.twilioSid && w.twilioToken && w.twilioFrom)
    || ((w.mode === 'ultramsg' || w.mode === 'greenapi') && w.instanceId && w.apiToken) || (w.mode === 'evolution' && w.apiUrl && w.instanceId && w.apiToken)
    || (w.mode === 'custom' && w.url);
  return {
    ai: !!((cfg.ai && cfg.ai.key) || process.env.ANTHROPIC_API_KEY),
    aiSource: cfg.ai && cfg.ai.key ? 'company' : (process.env.ANTHROPIC_API_KEY ? 'server' : ''),
    email: emailReady ? 'smtp' : 'manual',
    whatsapp: waReady ? w.mode : 'manual'
  };
}

/* ---------------- email: minimal SMTP client (TLS 465 or STARTTLS 587) ---------------- */
function smtpSend(o) {
  const insecure = process.env.MSG_SMTP_INSECURE === '1'; // tests only
  return new Promise((resolve, reject) => {
    const port = Number(o.port || 587); const implicit = o.secure === true || o.secure === 'true' || port === 465;
    let sock; let buf = ''; let waiter = null; let done = false;
    const fail = (e) => { if (done) return; done = true; try { sock && sock.destroy(); } catch { /* ignore */ } reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error('SMTP timeout')), 20000);
    const onData = (d) => {
      buf += d.toString('utf8');
      const lines = buf.split('\r\n'); if (lines.length < 2) return;
      const complete = lines.slice(0, -1); const last = complete[complete.length - 1];
      if (/^\d{3} /.test(last)) { buf = lines[lines.length - 1]; const w = waiter; waiter = null; if (w) w({ code: Number(last.slice(0, 3)), text: complete.join('\n') }); }
    };
    const attach = (s) => { sock = s; s.on('data', onData); s.on('error', fail); };
    const read = () => new Promise((r) => { waiter = r; });
    const cmd = async (line, ok) => { if (line !== null) sock.write(line + '\r\n'); const res = await read(); if (!ok.includes(res.code)) throw new Error('SMTP: ' + res.text.split('\n').pop()); return res; };
    const addr = (s) => { const m = String(s || '').match(/<([^>]+)>/); return (m ? m[1] : String(s || '')).trim(); };
    const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
    const run = async () => {
      await cmd(null, [220]);
      let ehlo = await cmd('EHLO crm.local', [250]);
      if (!implicit) {
        if (!/STARTTLS/i.test(ehlo.text)) throw new Error('SMTP server does not offer STARTTLS. Use port 465 (SSL).');
        await cmd('STARTTLS', [220]);
        sock.removeListener('data', onData);
        await new Promise((r, j) => { const t = tls.connect({ socket: sock, servername: o.host, rejectUnauthorized: !insecure }, r); t.on('error', j); attach(t); });
        ehlo = await cmd('EHLO crm.local', [250]);
      }
      await cmd('AUTH LOGIN', [334]); await cmd(b64(o.user), [334]); await cmd(b64(o.pass), [235]);
      const from = addr(o.from || o.user);
      await cmd(`MAIL FROM:<${from}>`, [250]);
      await cmd(`RCPT TO:<${addr(o.to)}>`, [250, 251]);
      await cmd('DATA', [354]);
      const fromHeader = o.from && /</.test(o.from) ? `=?UTF-8?B?${b64(o.from.replace(/<.*$/, '').trim().replace(/^"|"$/g, ''))}?= <${from}>` : from;
      const body = b64(o.text || '').replace(/.{1,76}/g, '$&\r\n');
      const msg = [
        `From: ${fromHeader}`, `To: <${addr(o.to)}>`, `Subject: =?UTF-8?B?${b64(o.subject || '')}?=`, `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}@${from.split('@')[1] || 'crm.local'}>`,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body
      ].join('\r\n');
      const res = await cmd(msg + '\r\n.', [250]);
      try { sock.write('QUIT\r\n'); } catch { /* ignore */ }
      clearTimeout(timer); done = true; sock.end();
      resolve('Sent (' + res.text.split('\n').pop().slice(4, 60) + ')');
    };
    const s = implicit ? tls.connect({ host: o.host, port, servername: o.host, rejectUnauthorized: !insecure }) : net.connect({ host: o.host, port });
    attach(s);
    s.once(implicit ? 'secureConnect' : 'connect', () => run().catch(fail));
  });
}

/* ---------------- WhatsApp ---------------- */
function phone(p, dial) {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (!d) return '';
  if (d.startsWith('+')) return d.slice(1);
  if (d.startsWith('00')) return d.slice(2);
  const dc = String(dial || '').replace(/\D/g, '');
  if (d.startsWith('0') && dc) return dc + d.slice(1);
  return d;
}
async function waSend(w, to, text) {
  if (w.mode === 'meta') {
    const body = w.template
      ? { messaging_product: 'whatsapp', to, type: 'template', template: { name: w.template, language: { code: w.templateLang || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text }] }] } }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } };
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(w.metaPhoneId)}/messages`, { method: 'POST', headers: { Authorization: 'Bearer ' + w.metaToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'WhatsApp error ' + r.status);
    return 'Sent (' + ((j.messages && j.messages[0] && j.messages[0].id) || 'ok') + ')';
  }
  if (w.mode === 'twilio') {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(w.twilioSid)}/Messages.json`, {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(w.twilioSid + ':' + w.twilioToken).toString('base64') },
      body: new URLSearchParams({ From: 'whatsapp:+' + phone(w.twilioFrom), To: 'whatsapp:+' + to, Body: text })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || 'Twilio error ' + r.status);
    return 'Sent (' + j.sid + ')';
  }
  if (w.mode === 'ultramsg') {
    const r = await fetch(`https://api.ultramsg.com/${encodeURIComponent(w.instanceId)}/messages/chat`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: w.apiToken, to: '+' + to, body: text }).toString() });
    const j = await readJ(r);
    if (!r.ok || j.error || !(j.sent === 'true' || j.sent === true)) throw new Error('UltraMsg: ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error || j.message || j.raw || r.status)).slice(0, 200));
    return 'Sent (' + (j.id || 'ok') + ')';
  }
  if (w.mode === 'greenapi') {
    const base = String(w.apiUrl || 'https://api.green-api.com').replace(/\/+$/, '');
    const r = await fetch(`${base}/waInstance${encodeURIComponent(w.instanceId)}/sendMessage/${encodeURIComponent(w.apiToken)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: to + '@c.us', message: text }) });
    const j = await readJ(r);
    if (!r.ok || !j.idMessage) throw new Error('Green-API: ' + String(j.message || j.raw || r.status).slice(0, 200));
    return 'Sent (' + j.idMessage + ')';
  }
  if (w.mode === 'evolution') {
    const base = String(w.apiUrl || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(base)) throw new Error('Evolution API: the server address must start with http:// or https://');
    let r;
    try { r = await fetch(`${base}/message/sendText/${encodeURIComponent(w.instanceId)}`, { method: 'POST', headers: { apikey: w.apiToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ number: to, text }) }); }
    catch (e) { throw new Error('Evolution API server cannot be reached (' + ((e.cause && e.cause.code) || e.message) + ')'); }
    const j = await readJ(r);
    if (!r.ok) { const rr = j.response; throw new Error('Evolution API: ' + String((rr && (Array.isArray(rr.message) ? rr.message.join('; ') : rr.message)) || j.message || j.error || j.raw || r.status).slice(0, 200)); }
    return 'Sent (' + ((j.key && j.key.id) || j.id || 'ok') + ')';
  }
  if (w.mode === 'custom') {
    if (!/^https:\/\//i.test(w.url || '') && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(w.url || '')) throw new Error('Custom gateway URL must start with https://');
    const js = (v) => JSON.stringify(String(v ?? '')).slice(1, -1);
    const body = String(w.bodyTemplate || '{"phone":"{phone}","message":"{message}"}').replace(/\{(phone|message)\}/g, (m, k) => js(k === 'phone' ? to : text));
    try { JSON.parse(body); } catch { throw new Error('Custom gateway body is not valid JSON'); }
    const headers = { 'Content-Type': 'application/json' }; if (w.headerName && w.apiToken) headers[w.headerName] = w.apiToken;
    const r = await fetch(w.url, { method: 'POST', headers, body }); const j = await readJ(r);
    if (!r.ok) throw new Error(`Gateway HTTP ${r.status}: ${String((j.error && (j.error.message || j.error)) || j.message || j.raw || '').slice(0, 200)}`);
    return 'Sent (' + (j.id || j.messageId || j.idMessage || 'ok') + ')';
  }
  throw new Error('WhatsApp is set to manual');
}
async function readJ(r) { const t = await r.text(); try { return JSON.parse(t); } catch { return { raw: t.slice(0, 300) }; } }

/* ---------------- settings: load, and bring over the connections of the older messaging version once ---------------- */
// The older version kept its connections in crm:ax:cfg:<ws> with secrets AES-256-GCM encrypted by a key made from CRM_SECRET.
function axDec(v) {
  if (!v) return '';
  try {
    const key = createHash('sha256').update('ax-secret|' + (process.env.CRM_SECRET || '')).digest();
    const [iv, tag, data] = String(v).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return ''; }
}
export function fromOld(old) {
  const out = {}; const e = old.email || {}, w = old.wa || {};
  if (e.host && e.enabled !== false) {
    const pass = axDec(e.passEnc); const user = e.user || e.fromEmail || '';
    if (pass && user) out.email = { mode: 'smtp', host: e.host, port: String(e.port || (e.security === 'starttls' ? 587 : 465)), user, pass, from: e.fromEmail ? (e.fromName ? `${e.fromName} <${e.fromEmail}>` : e.fromEmail) : '' };
  }
  const tok = axDec(w.tokenEnc);
  if (w.provider && w.enabled !== false) {
    if (w.provider === 'meta' && w.phoneNumberId && tok) out.whatsapp = { mode: 'meta', metaPhoneId: w.phoneNumberId, metaToken: tok, template: w.mode === 'text' ? '' : (w.templateName || ''), templateLang: w.templateLang || '' };
    else if (['ultramsg', 'greenapi', 'evolution'].includes(w.provider) && w.instanceId && tok) out.whatsapp = { mode: w.provider, instanceId: w.instanceId, apiToken: tok, apiUrl: w.apiUrl || '' };
    else if (w.provider === 'custom' && w.url) out.whatsapp = { mode: 'custom', url: w.url, bodyTemplate: w.bodyTemplate || '', headerName: w.headerName || '', apiToken: tok };
  }
  return out;
}
async function loadCfg(ws) {
  const cfg = (await getJ(cfgKey(ws))) || {};
  if (cfg.imported) return cfg;
  const old = await getJ('crm:ax:cfg:' + ws); if (!old) return cfg;
  const got = fromOld(old); const took = [];
  if (got.email && (cfg.email || {}).mode !== 'smtp') { cfg.email = Object.assign({}, cfg.email, got.email); took.push('email'); }
  if (got.whatsapp && (!cfg.whatsapp || !cfg.whatsapp.mode || cfg.whatsapp.mode === 'manual')) { cfg.whatsapp = Object.assign({}, cfg.whatsapp, got.whatsapp); took.push('whatsapp'); }
  cfg.imported = { at: new Date().toISOString(), took };
  await setJ(cfgKey(ws), cfg);
  return cfg;
}

/* ---------------- running tasks ---------------- */
function fill(text, r, state) {
  const c = (state.settings && state.settings.company) || {};
  const map = { name: r.name || '', client: r.name || '', code: r.code || '', company: c.name || '', phone: c.phone || '', website: c.website || '' };
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (map[k] !== undefined ? map[k] : m));
}
// Big lists are sent in parallel batches within a time budget; what is left is resumed on the next run.
const BUDGET_MS = Number(process.env.MSG_BUDGET_MS || 40000); const BATCH = 4; const MAX_RECIPIENTS = 500;
let deadline = 0; // set at the start of each request
async function sendTask(task, state, cfg, occ, manual = false, prev = null) {
  const md = modes(cfg); const results = prev ? prev.results.slice() : [];
  const dial = state.settings && state.settings.company && state.settings.company.dialCode;
  const useE = task.channel === 'email' || task.channel === 'both';
  const useW = task.channel === 'whatsapp' || task.channel === 'both';
  const list = (task.recipients || []).slice(0, MAX_RECIPIENTS); let i = prev ? prev.next || 0 : 0;
  const one = async (r) => { const results = [];
    if (useE) {
      if (md.email !== 'smtp') results.push({ to: r.name, address: r.email, channel: 'email', ok: false, manual: true, info: 'Email is in manual mode' });
      else if (!r.email) results.push({ to: r.name, address: '', channel: 'email', ok: false, info: 'No email address' });
      else { try { results.push({ to: r.name, address: r.email, channel: 'email', ok: true, info: await smtpSend(Object.assign({}, cfg.email, { to: r.email, subject: fill(task.subject, r, state), text: fill(task.message, r, state) })) }); } catch (e) { results.push({ to: r.name, address: r.email, channel: 'email', ok: false, info: e.message }); } }
    }
    if (useW) {
      const p = phone(r.phone, dial);
      if (md.whatsapp === 'manual') results.push({ to: r.name, address: r.phone, channel: 'whatsapp', ok: false, manual: true, info: 'WhatsApp is in manual mode' });
      else if (!p) results.push({ to: r.name, address: '', channel: 'whatsapp', ok: false, info: 'No WhatsApp number' });
      else { try { results.push({ to: r.name, address: '+' + p, channel: 'whatsapp', ok: true, info: await waSend(cfg.whatsapp, p, fill(task.message, r, state)) }); } catch (e) { results.push({ to: r.name, address: '+' + p, channel: 'whatsapp', ok: false, info: e.message }); } }
    }
    return results; };
  do { const part = list.slice(i, i + BATCH); i += part.length; (await Promise.all(part.map(one))).forEach((x) => results.push(...x)); } while (i < list.length && Date.now() < deadline);
  const sending = i < list.length;
  const auto = results.filter((x) => !x.manual); const ok = auto.filter((x) => x.ok).length;
  if (sending) return { taskId: task.id, at: occ, ranAt: new Date().toISOString(), mode: manual ? 'now' : 'auto', sending: true, next: i, total: list.length, ok: false, partial: false, manualLeft: false, summary: `Sending… ${i}/${list.length} people done (${ok} sent)`, results };
  return { taskId: task.id, at: occ, ranAt: new Date().toISOString(), mode: manual ? 'now' : 'auto', sending: false, next: i, total: list.length, ok: auto.length ? ok === auto.length : false, partial: ok > 0 && ok < auto.length, manualLeft: results.some((x) => x.manual), summary: `${ok}/${auto.length} sent${auto.length - ok ? `, ${auto.length - ok} failed` : ''}${results.some((x) => x.manual) ? ' · rest to send by hand' : ''}`, results };
}
async function runCompany(ws, onlyTask = null) {
  const state = await getJ('crm:state:' + ws); if (!state) return { ran: 0 };
  if (state.settings && state.settings.modules && state.settings.modules.messaging === false) return { ran: 0, off: true };
  const cfg = await loadCfg(ws); const md = modes(cfg);
  const maxLate = Number((cfg.general && cfg.general.maxLateHours) || 24) * 3600e3;
  const now = Date.now(); const hash = 'crm:msgres:' + ws; let ran = 0; const out = [];
  const pendKey = 'crm:msgpend:' + ws;
  if (!deadline || deadline < now) deadline = now + BUDGET_MS;
  // 1) continue bulk sends that did not finish last time
  for (const field of ((await redis('SMEMBERS', pendKey)) || [])) {
    if (onlyTask && !field.startsWith(onlyTask + '|')) continue;
    if (ran && Date.now() >= deadline) break;
    const lock = `crm:msglock:${ws}:${field}`;
    if (!(await redis('SET', lock, '1', 'NX', 'EX', 120))) continue;
    try {
      let prev = null; try { prev = JSON.parse((await redis('HGET', hash, field)) || 'null'); } catch { /* bad row */ }
      const t = prev && (state.msgTasks || []).find((x) => x.id === prev.taskId);
      if (!prev || !prev.sending || !t || t.status === 'cancelled') {
        if (prev && prev.sending) { prev.sending = false; prev.summary = prev.summary.replace('Sending…', 'Stopped:') + (t ? ' (task cancelled)' : ' (task deleted)'); prev.ranAt = new Date().toISOString(); await redis('HSET', hash, field, JSON.stringify(prev)); }
        await redis('SREM', pendKey, field); continue;
      }
      const r = await sendTask(t, state, cfg, prev.at, prev.mode === 'now', prev);
      await redis('HSET', hash, field, JSON.stringify(r)); if (!r.sending) await redis('SREM', pendKey, field);
      ran++; out.push(r);
    } finally { await redis('DEL', lock); }
  }
  if (onlyTask && ran) return { ran, results: out };
  // 2) start what is due now
  const tasks = (state.msgTasks || []).filter((t) => t.status !== 'cancelled' && (!onlyTask || t.id === onlyTask));
  for (const t of tasks) {
    const occ = onlyTask ? 'now:' + new Date().toISOString() : dueOccurrence(t, now);
    if (!occ) continue;
    // channels that this company sends by hand are handled in the browser
    const needsServer = ((t.channel !== 'whatsapp' && md.email === 'smtp') || (t.channel !== 'email' && md.whatsapp !== 'manual'));
    if (!needsServer) continue;
    const field = t.id + '|' + occ;
    if (!onlyTask && (t.runs || []).some((r) => r.at === occ)) continue;
    if (await redis('HEXISTS', hash, field)) continue;
    if (Date.now() >= deadline && ran) break;
    const lock = `crm:msglock:${ws}:${field}`;
    if (!(await redis('SET', lock, '1', 'NX', 'EX', 120))) continue;
    if (await redis('HEXISTS', hash, field)) { await redis('DEL', lock); continue; } // another run started it meanwhile
    let res;
    if (!onlyTask && now - new Date(occ).getTime() > maxLate) res = { taskId: t.id, at: occ, ranAt: new Date().toISOString(), mode: 'auto', ok: false, missed: true, summary: 'Missed: the server was not running at that time', results: [] };
    else res = await sendTask(t, state, cfg, occ, !!onlyTask);
    await redis('HSET', hash, field, JSON.stringify(res));
    if (res.sending) await redis('SADD', pendKey, field);
    await redis('DEL', lock);
    ran++; out.push(res);
  }
  return { ran, results: out };
}

/* ---------------- AI (Claude, raw HTTPS: this project installs no npm packages) ---------------- */
const DRAFT_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'channel', 'targets', 'subject', 'message', 'scheduled_at', 'repeat', 'questions', 'summary'],
  properties: {
    title: { type: 'string' },
    channel: { type: 'string', enum: ['email', 'whatsapp', 'both'] },
    targets: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'ref', 'name', 'email', 'phone'], properties: {
      kind: { type: 'string', enum: ['client', 'tag', 'all_clients', 'custom'] }, ref: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' } } } },
    subject: { type: 'string' }, message: { type: 'string' }, scheduled_at: { type: 'string' },
    repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] },
    questions: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' }
  }
};
const SYSTEM = `You are the messaging assistant inside a CRM. Users write in Roman Urdu, Urdu or English and describe who to email or WhatsApp, what to say and when. Turn the instruction into a task draft.
Targets:
- A CRM client -> kind "client", ref = the client's id from CLIENTS.
- A client tag/group (e.g. "sab VIP clients") -> kind "tag", ref = tag id from TAGS.
- Every client ("sab clients", "all clients") -> kind "all_clients", ref "".
- Anyone else -> kind "custom" with name/email/phone as given; ref "".
Fill name/email/phone you know; otherwise empty strings. If a person is mentioned but not found, add a custom target and ask for the missing address in "questions".
channel: "email", "whatsapp", or "both" if both were asked.
Write the message in the user's language and tone. If they only describe it ("payment reminder bhejo"), write a short, polite, professional message. Use {name} where the person's name belongs and {company} for the sender company. Write a subject for email.
Resolve relative times ("kal 10 baje", "aaj shaam 5", "Monday subah", "2 ghante baad") from CURRENT TIME and TIMEZONE. scheduled_at = ISO 8601 with offset, or "" for now.
repeat only when a recurring task is asked.
If a PREVIOUS DRAFT is given, the instruction is a change request: apply it and keep the rest.
summary (one or two lines) and questions are in the user's language (Roman Urdu if they wrote Roman Urdu).`;

async function interpret(cfg, b) {
  const key = (cfg.ai && cfg.ai.key) || process.env.ANTHROPIC_API_KEY;
  if (!key) { const e = new Error('AI key is not set'); e.status = 503; throw e; }
  const model = (cfg.ai && cfg.ai.model) || process.env.MESSENGER_AI_MODEL || DEFAULT_MODEL;
  const clients = (Array.isArray(b.clients) ? b.clients : []).slice(0, 200).map((c) => `- id:${c.id} | ${c.code || ''} ${c.name} | email: ${c.email || '-'} | whatsapp: ${c.phone || '-'} | tags: ${(c.tags || []).join(', ') || '-'}`).join('\n') || '(no matching clients)';
  const tags = (Array.isArray(b.tags) ? b.tags : []).slice(0, 100).map((t) => `- id:${t.id} | ${t.name} (${t.count} clients)`).join('\n') || '(none)';
  const content = [`CURRENT TIME: ${String(b.now || new Date().toISOString()).slice(0, 80)}`, `TIMEZONE: ${String(b.timezone || 'UTC').slice(0, 60)}`, `SENDER COMPANY: ${String(b.company || '').slice(0, 120)}`,
    `CLIENTS (only those that may match; total clients: ${Number(b.totalClients) || 0}):\n${clients}`, `TAGS:\n${tags}`,
    b.previousDraft ? `PREVIOUS DRAFT:\n${JSON.stringify(b.previousDraft).slice(0, 8000)}` : '', `INSTRUCTION:\n${String(b.instruction || '').slice(0, 4000)}`].filter(Boolean).join('\n\n');
  const body = { model, max_tokens: 4000, system: SYSTEM, output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA } }, messages: [{ role: 'user', content }] };
  const call = async (withFallback) => {
    const headers = { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' };
    const payload = Object.assign({}, body);
    if (withFallback) { headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; payload.fallbacks = 'default'; }
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(payload) });
    const j = await r.json().catch(() => ({}));
    return { r, j };
  };
  let { r, j } = await call(true);
  if (r.status === 400) ({ r, j } = await call(false)); // model/platform without server-side fallback
  if (!r.ok) { const e = new Error(r.status === 401 ? 'AI key is not valid' : r.status === 429 ? 'AI is busy, try again in a minute' : ((j.error && j.error.message) || 'AI error ' + r.status)); e.status = 502; throw e; }
  if (j.stop_reason === 'refusal') { const e = new Error('AI could not process this request'); e.status = 502; throw e; }
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  try { return JSON.parse(text); } catch { const e = new Error('AI reply could not be read'); e.status = 502; throw e; }
}

/* ---------------- handler ---------------- */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  deadline = Date.now() + BUDGET_MS;
  const configured = !!(URL_() && TOK_());
  const q = req.query || {};
  if (req.method === 'GET' && q.action === 'cron') {
    const bearer = String(req.headers && req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const okKey = (q.key && eq(q.key, CRON_KEY())) || (process.env.CRON_SECRET && bearer && eq(bearer, process.env.CRON_SECRET));
    if (!okKey) return res.status(401).json({ error: 'Bad cron key' });
    if (!configured) return res.status(503).json({ error: 'Cloud storage is not configured' });
    const list = (await redis('SMEMBERS', ACTIVE)) || []; let ran = 0; const errors = [];
    for (const ws of list) { try { ran += (await runCompany(ws)).ran; } catch (e) { errors.push(e.message); } }
    return res.json({ ok: true, companies: list.length, ran, errors: errors.slice(0, 5) });
  }
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured, module: 'messaging' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!configured) return res.status(503).json({ error: 'Cloud storage is not configured on the server.' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const ws = verify(b.token); if (!ws) return res.status(401).json({ error: 'Session expired.' });
  try {
    const cfg = await loadCfg(ws);
    switch (b.action) {
      case 'status': {
        const proto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0];
        const host = req.headers && req.headers.host;
        return res.json(Object.assign(modes(cfg), { cronUrl: host ? `${proto}://${host}/api/messenger?action=cron&key=${CRON_KEY()}` : '' }));
      }
      case 'config_get': return res.json({ config: masked(cfg), modes: modes(cfg) });
      case 'config_set': { const next = merge(cfg, b.config || {}); await setJ(cfgKey(ws), next); return res.json({ ok: true, config: masked(next), modes: modes(next) }); }
      case 'interpret': return res.json(await interpret(cfg, b));
      case 'run': { await redis('SADD', ACTIVE, ws); return res.json(await runCompany(ws)); }
      case 'run_task': { await redis('SADD', ACTIVE, ws); if (!b.taskId) return res.status(400).json({ error: 'taskId missing' }); const r = await runCompany(ws, String(b.taskId)); if (!r.ran) return res.status(409).json({ error: 'Task not found on the server yet (wait a few seconds after saving) or all its channels are manual.' }); return res.json(r); }
      case 'results': { const h = (await redis('HGETALL', 'crm:msgres:' + ws)) || []; const out = []; for (let i = 0; i < h.length; i += 2) { try { out.push(JSON.parse(h[i + 1])); } catch { /* skip */ } } return res.json({ results: out }); }
      case 'test': {
        const st = (await getJ('crm:state:' + ws)) || { settings: {} };
        const r = await sendTask({ id: 'test', channel: b.channel === 'whatsapp' ? 'whatsapp' : 'email', recipients: [{ name: 'Test', email: b.to, phone: b.to }], subject: 'Test message from your CRM', message: 'This is a test message from the CRM messaging module. If you got it, sending works.' }, st, cfg, 'test', true);
        return res.json(r);
      }
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
  } catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
}
