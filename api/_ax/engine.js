// The scheduler engine: sends every due task to its contacts, one by one, on its own.
// Called by the cron endpoint (api/ax-cron.js) and by any open CRM window ("tick").
// Also: repeats recurring tasks, applies delivery / read receipts, and reads e-mail replies (IMAP).
import { randomUUID } from 'node:crypto';
import { redis, getJ, setJ, dec, K, allTasks, getTask, putTask, sleep, LIVE, sig } from './core.js';
import { Smtp, validEmail } from './smtp.js';
import { sendWhatsApp, sendWhatsAppFile, normPhone, waReady } from './whatsapp.js';
import { composeWhatsApp, composeEmail, varsFor } from './compose.js';
import { Imap, parseMail } from './imap.js';

const STALE_SENDING_MS = 5 * 60 * 1000;
const RANK = { sent: 0, delivered: 1, opened: 1, read: 2 };

/* Decrypted config, ready for sending. */
export async function loadCfg(ws) {
  const c = (await getJ(K.cfg(ws))) || {};
  const wa = Object.assign({}, c.wa || {}); wa.token = dec(wa.tokenEnc); delete wa.tokenEnc;
  const email = Object.assign({}, c.email || {}); email.pass = dec(email.passEnc); delete email.passEnc;
  const imap = Object.assign({}, c.imap || {}); imap.pass = dec(imap.passEnc); delete imap.passEnc;
  return Object.assign({}, c, { wa, email, imap });
}
export const emailReady = (e) => !!(e && e.enabled !== false && e.host && e.fromEmail && validEmail(e.fromEmail));

/* Public base URL of the app (for attachment links, webhooks and the e-mail open pixel). */
export function baseUrl(cfg) {
  const b = String((cfg && cfg.baseUrl) || process.env.AX_BASE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')).replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+/.test(b) ? b : '';
}
export const fileUrl = (cfg, ws, id) => `${baseUrl(cfg)}/api/ax-hook?a=f&w=${ws}&id=${id}&k=${sig('f', ws, id)}`;
export const openUrl = (cfg, ws, t, c) => `${baseUrl(cfg)}/api/ax-hook?a=o&w=${ws}&t=${t}&c=${c}&k=${sig('o', ws, t, c)}`;
export const hookUrl = (cfg, ws) => `${baseUrl(cfg)}/api/ax-hook?w=${ws}&k=${sig('h', ws)}`;

export function recipientsOf(task, contacts) {
  const byId = new Map((contacts || []).map((c) => [c.id, c]));
  return (task.recipients || []).map((r) => { const c = byId.get(r.cid); return Object.assign({}, r, c ? { name: c.name, phone: c.phone, email: c.email, salutation: c.salutation, company: c.company } : {}); });
}

/* Recompute counters + overall status from the per-contact log. */
export function summarize(task) {
  const sum = { total: 0, sent: 0, failed: 0, skipped: 0, pending: 0, delivered: 0, read: 0 };
  Object.values(task.log || {}).forEach((l) => ['wa', 'em'].forEach((ch) => {
    const d = l[ch]; if (!d) return; sum.total++;
    if (d.s === 'sent') { sum.sent++; if (d.ds === 'delivered') sum.delivered++; if (d.ds === 'read' || d.ds === 'opened') { sum.read++; sum.delivered++; } }
    else if (d.s === 'failed') sum.failed++; else if (d.s === 'skipped') sum.skipped++; else sum.pending++;
  }));
  task.stats = sum;
  if (LIVE.includes(task.status) && sum.total && !sum.pending) { task.status = 'completed'; task.completedAt = new Date().toISOString(); }
  return task;
}

/* ---------- Delivery / read receipts (written by webhooks, folded into tasks later) ---------- */
export function applyStatus(task, cid, ch, st) {
  const d = task.log && task.log[cid] && task.log[cid][ch]; if (!d) return false;
  if (st.s === 'failed') { if (d.s === 'failed') return false; Object.assign(d, { s: 'failed', err: st.err || 'Not delivered', at: st.at }); return true; }
  if (d.s !== 'sent' && d.s !== 'sending') return false;
  if ((RANK[st.s] || 0) <= (RANK[d.ds] || 0)) return false;
  d.s = 'sent'; d.ds = st.s; d.dsAt = st.at; return true;
}
/* Fold receipts into the task records (needs the company lock, so it never races the sender). */
export async function foldStatuses(ws, haveLock = false) {
  const flat = await redis('HGETALL', K.dstat(ws)) || [];
  if (!flat.length) return 0;
  let lockVal = '';
  if (!haveLock) { lockVal = 'fold' + Math.random(); if ((await redis('SET', K.lock(ws), lockVal, 'NX', 'EX', 20)) !== 'OK') return 0; }
  try {
    const byTask = {};
    for (let i = 0; i < flat.length; i += 2) { const [t, c, ch] = flat[i].split('|'); (byTask[t] = byTask[t] || []).push({ key: flat[i], c, ch, st: JSON.parse(flat[i + 1]) }); }
    for (const [tid, list] of Object.entries(byTask)) {
      const task = await getTask(ws, tid);
      if (task) { let ch = false; list.forEach((x) => { if (applyStatus(task, x.c, x.ch, x.st)) ch = true; }); if (ch) { summarize(task); await putTask(ws, task); } }
      for (const x of list) await redis('HDEL', K.dstat(ws), x.key);
    }
    return Object.keys(byTask).length;
  } finally { if (lockVal && (await redis('GET', K.lock(ws))) === lockVal) await redis('DEL', K.lock(ws)); }
}
/* Record a receipt. Never lowers a status (read stays read). */
export async function recordStatus(ws, key, st) {
  const cur = await redis('HGET', K.dstat(ws), key);
  if (cur) { const o = JSON.parse(cur); if (o.s === 'failed' || (st.s !== 'failed' && (RANK[st.s] || 0) <= (RANK[o.s] || 0))) return; }
  await redis('HSET', K.dstat(ws), key, JSON.stringify(st));
}

/* ---------- Recurring tasks ---------- */
const STEP = { daily: [0, 1], weekly: [0, 7], monthly: [1, 0], quarterly: [3, 0], yearly: [12, 0] };
export function nextRun(iso, every, anchorDay) {
  const st = STEP[every]; if (!st) return '';
  const d = new Date(iso);
  if (st[1]) { d.setUTCDate(d.getUTCDate() + st[1]); return d.toISOString(); }
  const day = anchorDay || d.getUTCDate();
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + st[0];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last), d.getUTCHours(), d.getUTCMinutes())).toISOString();
}
export const REPEAT_LABEL = { daily: 'every day', weekly: 'every week', monthly: 'every month', quarterly: 'every 3 months', yearly: 'every year' };
async function spawnNext(ws, task, contacts) {
  const rp = task.repeat || {}; if (!STEP[rp.every] || task.nextId) return null;
  const at = nextRun(task.scheduleAt, rp.every, rp.anchorDay);
  const n = (task.occurrence || 1) + 1;
  if (rp.until && at.slice(0, 10) > rp.until) return null;
  if (rp.count && n > rp.count) return null;
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const recipients = (task.recipients || []).filter((r) => byId.has(r.cid)).map((r) => { const c = byId.get(r.cid); return { cid: c.id, salutation: c.salutation, name: c.name, phone: c.phone, email: c.email, company: c.company }; });
  if (!recipients.length) return null;
  const log = {}; recipients.forEach((r) => { log[r.cid] = {}; if (task.channels.wa) log[r.cid].wa = { s: 'pending' }; if (task.channels.em) log[r.cid].em = { s: 'pending' }; });
  const next = {
    id: 'axt_' + randomUUID().slice(0, 12), code: 'AX-' + String(await redis('INCR', K.counter(ws))).padStart(4, '0'),
    title: task.title, subject: task.subject, body: task.body, formal: task.formal, channels: task.channels, attachments: task.attachments || [],
    repeat: rp, seriesId: task.seriesId || task.id, occurrence: n, prevId: task.id,
    scheduleAt: at, status: 'scheduled', recipients, log, createdAt: new Date().toISOString(), createdBy: task.createdBy || '', updatedBy: 'Repeat'
  };
  summarize(next); await putTask(ws, next);
  task.nextId = next.id; await putTask(ws, task);
  return next;
}

/* ---------- Attachments ---------- */
async function filesOf(ws, task, cache) {
  const out = [];
  for (const a of task.attachments || []) {
    if (!cache.has(a.id)) cache.set(a.id, await getJ(K.file(ws, a.id)));
    const f = cache.get(a.id); if (f) out.push(Object.assign({ id: a.id }, f));
  }
  return out;
}

/* Process one company. budgetMs = how long we may keep sending in this call. */
export async function processWorkspace(ws, { budgetMs = 45000, onlyTaskId = '' } = {}) {
  const t0 = Date.now(); const out = { ws, sent: 0, failed: 0, skipped: 0, more: false, busy: false, spawned: 0 };
  const lockVal = String(t0) + Math.random();
  const got = await redis('SET', K.lock(ws), lockVal, 'NX', 'EX', Math.ceil(budgetMs / 1000) + 30);
  if (got !== 'OK') { out.busy = true; return out; }
  let smtp = null;
  try {
    await foldStatuses(ws, true);
    const now = Date.now();
    const tasks = await allTasks(ws);
    const cfg = await loadCfg(ws);
    const contacts = (await getJ(K.contacts(ws))) || [];
    // Recurring tasks whose occurrence finished earlier (e.g. receipts arrived later) still get their next run.
    for (const t of tasks) if (t.status === 'completed' && t.repeat && STEP[t.repeat.every] && !t.nextId) { if (await spawnNext(ws, t, contacts)) out.spawned++; }
    const due = (await allTasks(ws)).filter((t) => LIVE.includes(t.status) && Date.parse(t.scheduleAt) <= now && (!onlyTaskId || t.id === onlyTaskId))
      .sort((a, b) => Date.parse(a.scheduleAt) - Date.parse(b.scheduleAt));
    if (!due.length) { await refreshActive(ws, await allTasks(ws)); return out; }
    const gap = Math.min(60, Math.max(1, Number(cfg.gapSec) || 3)) * 1000;
    const dial = (cfg.brand || {}).dialCode;
    const fileCache = new Map();
    const canLink = !!baseUrl(cfg);
    let first = true;

    for (const task of due) {
      if (task.status === 'scheduled') { task.status = 'running'; task.startedAt = new Date().toISOString(); }
      task.log = task.log || {};
      const files = await filesOf(ws, task, fileCache);
      const recips = recipientsOf(task, contacts);
      let cancelled = false;
      for (const r of recips) {
        const L = task.log[r.cid] = task.log[r.cid] || {};
        for (const ch of ['wa', 'em']) {
          const d = L[ch]; if (!d) continue;
          if (d.s === 'sending' && Date.now() - Date.parse(d.at || 0) > STALE_SENDING_MS) { d.s = 'failed'; d.err = 'Interrupted while sending; not retried automatically to avoid a duplicate message.'; }
          if (d.s !== 'pending') continue;
          let skip = '';
          if (ch === 'wa' && !waReady(cfg.wa)) skip = 'WhatsApp is not connected';
          if (ch === 'wa' && !skip && normPhone(r.phone, dial).length < 8) skip = 'No valid WhatsApp number';
          if (ch === 'em' && !emailReady(cfg.email)) skip = 'E-mail is not connected';
          if (ch === 'em' && !skip && !validEmail(r.email)) skip = 'No valid e-mail address';
          if (skip) { Object.assign(d, { s: skip.includes('connected') ? 'failed' : 'skipped', err: skip, at: new Date().toISOString() }); out[d.s === 'failed' ? 'failed' : 'skipped']++; continue; }

          if (Date.now() - t0 > budgetMs - gap - 8000) { out.more = true; break; }
          if (!first) await sleep(gap);
          first = false;
          if (await redis('GET', K.cancel(ws, task.id))) { cancelled = true; break; } // "Cancel" pressed while sending
          d.s = 'sending'; d.at = new Date().toISOString(); await putTask(ws, task);
          try {
            if (ch === 'wa') {
              const to = normPhone(r.phone, dial);
              const res = await sendWhatsApp(cfg.wa, to, composeWhatsApp(task, r, cfg), varsFor(r, task, cfg));
              Object.assign(d, { s: 'sent', id: res.id || '', err: '', via: res.via || '', to });
              if (res.id) await redis('HSET', K.msg(ws), res.id, `${task.id}|${r.cid}|wa`);
              const fileErrs = [];
              for (const f of files) {
                if (!canLink) { fileErrs.push(`${f.name}: app address unknown`); continue; }
                await sleep(800);
                try { const fr = await sendWhatsAppFile(cfg.wa, to, { url: fileUrl(cfg, ws, f.id), name: f.name, type: f.type }); if (fr.id) await redis('HSET', K.msg(ws), fr.id, `${task.id}|${r.cid}|wa`); }
                catch (e) { fileErrs.push(`${f.name}: ${e.message}`); }
              }
              if (fileErrs.length) d.err = ('Message sent, but attachment failed — ' + fileErrs.join('; ')).slice(0, 300);
            } else {
              if (!smtp) { smtp = new Smtp(cfg.email); await smtp.open(); }
              const track = cfg.trackOpens === true && canLink;
              const m = composeEmail(task, r, cfg, { pixelUrl: track ? openUrl(cfg, ws, task.id, r.cid) : '', attachments: files });
              const domain = (cfg.email.fromEmail.split('@')[1] || 'crm.local');
              const messageId = `<ax.${task.id}.${r.cid}.${Date.now().toString(36)}@${domain}>`;
              await smtp.send({ from: cfg.email.fromEmail, fromName: cfg.email.fromName || (cfg.brand || {}).name, to: r.email.trim(), toName: r.name, replyTo: cfg.email.replyTo, unsubscribe: cfg.email.replyTo || cfg.email.fromEmail, subject: m.subject, text: m.text, html: m.html, messageId, attachments: files });
              Object.assign(d, { s: 'sent', id: messageId, err: '' });
            }
            out.sent++;
          } catch (e) {
            Object.assign(d, { s: 'failed', err: String(e.message || e).slice(0, 300) }); out.failed++;
            if (ch === 'em' && smtp) { await smtp.close(); smtp = null; } // fresh connection for the next e-mail
          }
          d.at = new Date().toISOString();
          summarize(task); await putTask(ws, task);
        }
        if (out.more || cancelled) break;
      }
      if (cancelled) { task.status = 'cancelled'; task.cancelledAt = new Date().toISOString(); await redis('DEL', K.cancel(ws, task.id)); }
      summarize(task); await putTask(ws, task);
      if (task.status === 'completed' && !cancelled) { if (await spawnNext(ws, task, contacts)) out.spawned++; }
      if (out.more) break;
    }
    await refreshActive(ws, await allTasks(ws));
  } finally {
    if (smtp) await smtp.close();
    const cur = await redis('GET', K.lock(ws)); if (cur === lockVal) await redis('DEL', K.lock(ws));
  }
  return out;
}

/* Keep the global "active" set right so the cron only visits companies with work to do. */
export async function refreshActive(ws, tasks) {
  if ((tasks || []).some((t) => LIVE.includes(t.status) || (t.status === 'completed' && t.repeat && STEP[t.repeat.every] && !t.nextId))) await redis('SADD', K.active, ws);
  else await redis('SREM', K.active, ws);
}

/* ---------- Inbox (replies) ---------- */
export function matchContact(contacts, { phone, email }, dial) {
  if (email) { const e = String(email).toLowerCase(); const c = contacts.find((x) => x.email && x.email.toLowerCase() === e); if (c) return c; }
  if (phone) { const p = normPhone(phone, dial).slice(-10); if (p.length >= 7) return contacts.find((x) => x.phone && normPhone(x.phone, dial).slice(-10) === p) || null; }
  return null;
}
/* item: {pid (provider id), ch, from, name, text, subject?, at?, media?}. Deduplicated by provider id. */
export async function addInbound(ws, item, contacts, dial) {
  const id = 'in_' + sig('in', ws, item.ch, item.pid || item.from + item.at + item.text).slice(0, 20);
  if (await redis('HGET', K.inbox(ws), id)) return null;
  const c = matchContact(contacts, { phone: item.ch === 'wa' ? item.from : '', email: item.ch === 'em' ? item.from : '' }, dial);
  const rec = { id, ch: item.ch, from: String(item.from || '').slice(0, 160), name: String(item.name || (c && c.name) || '').slice(0, 120), contactId: c ? c.id : '', text: String(item.text || '').slice(0, 4000), subject: String(item.subject || '').slice(0, 200), messageId: String(item.messageId || '').slice(0, 300), media: String(item.media || '').slice(0, 60), at: item.at || new Date().toISOString(), read: false };
  await redis('HSET', K.inbox(ws), id, JSON.stringify(rec));
  await redis('INCR', K.unread(ws));
  if (Math.random() < 0.05) await pruneInbox(ws);
  return rec;
}
async function pruneInbox(ws, keep = 1500) {
  const flat = await redis('HGETALL', K.inbox(ws)) || []; if (flat.length / 2 <= keep) return;
  const all = []; for (let i = 0; i < flat.length; i += 2) all.push(JSON.parse(flat[i + 1]));
  all.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  for (const x of all.slice(keep)) await redis('HDEL', K.inbox(ws), x.id);
}

/* Read new e-mail replies from the mailbox (IMAP). Throttled to once every 2 minutes per company. */
export async function pollMailbox(ws, { force = false, budgetMs = 15000 } = {}) {
  const cfg = await loadCfg(ws); const im = cfg.imap || {};
  if (!im.enabled || !im.host) { await redis('SREM', K.mailbox, ws); return { off: true }; }
  const st = (await getJ(K.imap(ws))) || {};
  if (!force && st.at && Date.now() - st.at < 110000) return { skipped: true };
  st.at = Date.now(); await setJ(K.imap(ws), st);
  const t0 = Date.now(); const client = new Imap({ host: im.host, port: im.port, security: im.security || 'ssl', user: im.user || cfg.email.user, pass: im.pass || cfg.email.pass });
  let added = 0;
  try {
    await client.open();
    const box = await client.select('INBOX');
    if (!st.last || st.uidValidity !== box.uidValidity) { // first time: start from now, do not import old mail
      Object.assign(st, { uidValidity: box.uidValidity, last: Math.max(0, (box.uidNext || 1) - 1), err: '' }); await setJ(K.imap(ws), st); return { started: true };
    }
    const uids = (await client.searchFrom(st.last + 1)).slice(0, 25);
    const contacts = (await getJ(K.contacts(ws))) || []; const own = String(cfg.email.fromEmail || '').toLowerCase();
    for (const uid of uids) {
      if (Date.now() - t0 > budgetMs) break;
      const raw = await client.fetch(uid);
      st.last = uid;
      if (!raw) continue;
      const m = parseMail(raw);
      if (!m.from || m.from === own) continue;
      if (!matchContact(contacts, { email: m.from })) continue; // only replies from your contacts
      if (await addInbound(ws, { pid: m.messageId || String(uid), ch: 'em', from: m.from, name: m.fromName, text: m.text || '(no text)', subject: m.subject, messageId: m.messageId, at: new Date(Date.parse(m.date) || Date.now()).toISOString() }, contacts)) added++;
    }
    st.err = '';
  } catch (e) { st.err = String(e.message || e).slice(0, 200); }
  finally { await client.close(); await setJ(K.imap(ws), st); }
  return { added, err: st.err || '' };
}
