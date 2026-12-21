// Messaging API (Vercel function): contacts, scheduled message tasks, WhatsApp / e-mail connections.
// Authorised with the same company token as /api/sync. Data is private to each company workspace.
import { randomUUID } from 'node:crypto';
import { configured, verify, redis, getJ, setJ, enc, K, allTasks, getTask, putTask, LIVE, sig } from './_ax/core.js';
import { processWorkspace, loadCfg, emailReady, summarize, refreshActive, applyStatus, foldStatuses, pollMailbox, hookUrl, baseUrl } from './_ax/engine.js';
import { Smtp, validEmail } from './_ax/smtp.js';
import { Imap } from './_ax/imap.js';
import { sendWhatsApp, normPhone, waReady, evoConnect, evoState, evoSetWebhook } from './_ax/whatsapp.js';
import { composeWhatsApp, composeEmail } from './_ax/compose.js';

export const config = { maxDuration: 60 };

const MAX_CONTACTS = 5000, MAX_PER_TASK = 1000, MAX_FILE = 3 * 1024 * 1024, MAX_FILES = 5;
const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly'];
async function inboxAll(ws) { const flat = await redis('HGETALL', K.inbox(ws)) || []; const out = []; for (let i = 0; i < flat.length; i += 2) { try { out.push(JSON.parse(flat[i + 1])); } catch { /* skip */ } } return out.sort((a, b) => String(b.at).localeCompare(String(a.at))); }
async function recount(ws) { const n = (await inboxAll(ws)).filter((x) => !x.read).length; await redis('SET', K.unread(ws), String(n)); return n; }
const DEFAULT_CLOSING = 'Should you require any further information, please do not hesitate to contact us.';
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

function cleanContact(c) {
  return {
    id: str(c.id, 40) || 'ct_' + randomUUID().slice(0, 12), salutation: str(c.salutation, 20), name: str(c.name, 120),
    phone: str(c.phone, 30), email: str(c.email, 160).toLowerCase(), company: str(c.company, 120),
    group: str(c.group, 60), notes: str(c.notes, 500), source: str(c.source, 40), crmId: str(c.crmId, 40),
    createdAt: c.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString()
  };
}
const contactErr = (c) => (!c.name ? 'Name is required' : !c.phone && !c.email ? 'Add a WhatsApp number or an e-mail' : c.email && !validEmail(c.email) ? 'E-mail address is not valid' : c.phone && !/^\+?[\d\s().-]{6,22}$/.test(c.phone) ? 'Phone number is not valid' : '');
const keyOf = (c) => [c.email || '', String(c.phone || '').replace(/\D/g, '').slice(-10)];

/* What the browser may see of the config: everything except the secrets. */
function publicCfg(c) {
  c = c || {}; const wa = Object.assign({}, c.wa || {}); const em = Object.assign({}, c.email || {});
  const im = Object.assign({}, c.imap || {});
  wa.hasToken = !!wa.tokenEnc; delete wa.tokenEnc; em.hasPass = !!em.passEnc; delete em.passEnc; im.hasPass = !!im.passEnc; delete im.passEnc;
  return Object.assign({}, c, { wa, email: em, imap: im });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured: configured() });
  if (req.method !== 'POST') return bad(res, 'Method not allowed', 405);
  if (!configured()) return bad(res, 'Cloud storage is not configured on the server.', 503);
  let b; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { return bad(res, 'Bad request'); }
  const ws = verify(b.token); if (!ws) return bad(res, 'Session expired. Please sign in to your company again.', 401);

  try {
    switch (b.action) {
      case 'get': {
        await foldStatuses(ws).catch(() => 0); // move delivery / read receipts into the tasks when the sender is idle
        const [cfg, contacts, tasks, dflat, unread, imap, hooklog] = await Promise.all([getJ(K.cfg(ws)), getJ(K.contacts(ws)), allTasks(ws), redis('HGETALL', K.dstat(ws)), redis('GET', K.unread(ws)), getJ(K.imap(ws)), getJ(K.hooklog(ws))]);
        const byId = new Map(tasks.map((t) => [t.id, t]));
        for (let i = 0; i < (dflat || []).length; i += 2) { const [t, c, ch] = dflat[i].split('|'); const task = byId.get(t); if (task && applyStatus(task, c, ch, JSON.parse(dflat[i + 1]))) summarize(task); }
        tasks.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
        tasks.forEach((t) => (t.attachments || []).forEach((a) => { a.link = `/api/ax-hook?a=f&w=${ws}&id=${a.id}&k=${sig('f', ws, a.id)}`; }));
        return res.json({ cfg: publicCfg(cfg), contacts: contacts || [], tasks, now: Date.now(), cron: !!process.env.CRON_SECRET, unread: Math.max(0, Number(unread) || 0), hook: { w: ws, k: sig('h', ws) }, imap: imap ? { at: imap.at || 0, err: imap.err || '', ready: !!imap.last } : null, hookLog: (hooklog || []).slice(0, 5) });
      }

      /* ---------- Contacts ---------- */
      case 'contact_save': {
        const c = cleanContact(b.contact || {}); const e = contactErr(c); if (e) return bad(res, e);
        const list = (await getJ(K.contacts(ws))) || [];
        const [em, ph] = keyOf(c);
        const dup = list.find((x) => x.id !== c.id && ((em && x.email === em) || (ph && ph.length >= 7 && String(x.phone || '').replace(/\D/g, '').slice(-10) === ph)));
        if (dup) return bad(res, `Already in your contacts as "${dup.name}"`);
        const i = list.findIndex((x) => x.id === c.id);
        if (i >= 0) { c.createdAt = list[i].createdAt; list[i] = c; } else { if (list.length >= MAX_CONTACTS) return bad(res, `Contact limit reached (${MAX_CONTACTS}).`); list.push(c); }
        await setJ(K.contacts(ws), list); return res.json({ ok: true, contact: c });
      }
      case 'contacts_import': {
        const list = (await getJ(K.contacts(ws))) || []; let added = 0, updated = 0, skipped = 0;
        for (const raw of (Array.isArray(b.contacts) ? b.contacts : []).slice(0, MAX_CONTACTS)) {
          const c = cleanContact(Object.assign({}, raw, { id: '' })); if (contactErr(c)) { skipped++; continue; }
          const [em, ph] = keyOf(c);
          const ex = list.find((x) => (c.crmId && x.crmId === c.crmId) || (em && x.email === em) || (ph && ph.length >= 7 && String(x.phone || '').replace(/\D/g, '').slice(-10) === ph));
          if (ex) { ['salutation', 'name', 'phone', 'email', 'company', 'group', 'crmId'].forEach((k) => { if (c[k] && !ex[k]) ex[k] = c[k]; }); ex.updatedAt = c.updatedAt; updated++; }
          else if (list.length < MAX_CONTACTS) { list.push(c); added++; } else skipped++;
        }
        await setJ(K.contacts(ws), list); return res.json({ ok: true, added, updated, skipped });
      }
      case 'contact_del': {
        const ids = new Set((b.ids || []).map(String)); const list = ((await getJ(K.contacts(ws))) || []).filter((x) => !ids.has(x.id));
        await setJ(K.contacts(ws), list); return res.json({ ok: true });
      }

      /* ---------- Tasks (scheduled campaigns) ---------- */
      case 'task_save': {
        const t = b.task || {}; const old = t.id ? await getTask(ws, t.id) : null;
        if (t.id && !old) return bad(res, 'Task not found', 404);
        if (old && !['scheduled', 'cancelled', 'draft'].includes(old.status)) return bad(res, 'This task has already started and can no longer be edited. Duplicate it instead.');
        if (old && old.status === 'scheduled' && old.startedAt) return bad(res, 'This task has already started.');
        const channels = { wa: !!(t.channels && t.channels.wa), em: !!(t.channels && t.channels.em) };
        const title = str(t.title, 120), body = String(t.body || '').trim().slice(0, 4000), subject = str(t.subject, 200);
        const at = Date.parse(t.scheduleAt);
        if (!title) return bad(res, 'Give the task a title');
        if (!channels.wa && !channels.em) return bad(res, 'Choose WhatsApp, E-mail or both');
        if (!body) return bad(res, 'Write the message');
        if (channels.em && !subject) return bad(res, 'E-mail needs a subject');
        if (!at) return bad(res, 'Choose a valid date and time');
        const contacts = (await getJ(K.contacts(ws))) || []; const byId = new Map(contacts.map((c) => [c.id, c]));
        const ids = [...new Set((t.contactIds || []).map(String))].filter((id) => byId.has(id));
        if (!ids.length) return bad(res, 'Add at least one contact to the task');
        if (ids.length > MAX_PER_TASK) return bad(res, `A task can have up to ${MAX_PER_TASK} contacts`);
        const rp = t.repeat || {}; const every = REPEATS.includes(rp.every) ? rp.every : 'none';
        if (rp.until && !/^\d{4}-\d{2}-\d{2}$/.test(rp.until)) return bad(res, 'Repeat "until" date is not valid');
        const repeat = every === 'none' ? null : { every, until: rp.until || '', count: Math.max(0, Math.min(500, Number(rp.count) || 0)), anchorDay: new Date(at).getUTCDate() };
        const attachments = [];
        for (const a of (Array.isArray(t.attachments) ? t.attachments : []).slice(0, MAX_FILES)) {
          if (!/^[\w-]{6,40}$/.test(a.id || '')) continue;
          const f = await getJ(K.file(ws, a.id)); if (!f) return bad(res, `Attachment "${str(a.name, 80)}" is missing. Please attach it again.`);
          attachments.push({ id: a.id, name: f.name, type: f.type, size: f.size });
        }
        let code = old && old.code;
        if (!code) code = 'AX-' + String(await redis('INCR', K.counter(ws))).padStart(4, '0');
        const recipients = ids.map((id) => { const c = byId.get(id); return { cid: id, salutation: c.salutation, name: c.name, phone: c.phone, email: c.email, company: c.company }; });
        const log = {}; recipients.forEach((r) => { log[r.cid] = {}; if (channels.wa) log[r.cid].wa = { s: 'pending' }; if (channels.em) log[r.cid].em = { s: 'pending' }; });
        const task = {
          id: old ? old.id : 'axt_' + randomUUID().slice(0, 12), code, title, subject, body, formal: t.formal !== false, channels, attachments, repeat, occurrence: 1,
          scheduleAt: new Date(at).toISOString(), status: t.draft ? 'draft' : 'scheduled', recipients, log,
          createdAt: old ? old.createdAt : new Date().toISOString(), createdBy: str(t.createdBy || (old && old.createdBy), 80), updatedBy: str(t.updatedBy, 80)
        };
        summarize(task); await putTask(ws, task); await refreshActive(ws, await allTasks(ws));
        return res.json({ ok: true, task });
      }
      case 'task_status': { // cancel / resume / retry failed
        const t = await getTask(ws, String(b.id)); if (!t) return bad(res, 'Task not found', 404);
        if (b.to === 'cancel') {
          if (!LIVE.includes(t.status) && t.status !== 'draft') return bad(res, 'Only pending tasks can be cancelled');
          if (t.status === 'running') await redis('SET', K.cancel(ws, t.id), '1', 'EX', 86400); // the sender stops before its next message
          t.status = 'cancelled'; t.cancelledAt = new Date().toISOString();
        }
        else if (b.to === 'resume') { if (t.status !== 'cancelled' && t.status !== 'draft') return bad(res, 'Task is not paused'); await redis('DEL', K.cancel(ws, t.id)); t.status = t.startedAt ? 'running' : 'scheduled'; }
        else if (b.to === 'norepeat') { if (!t.repeat) return bad(res, 'This task does not repeat'); t.repeat = null; }
        else if (b.to === 'retry') {
          let n = 0; Object.values(t.log || {}).forEach((l) => ['wa', 'em'].forEach((ch) => { if (l[ch] && l[ch].s === 'failed') { l[ch] = { s: 'pending' }; n++; } }));
          if (!n) return bad(res, 'Nothing failed in this task');
          t.status = 'running'; t.completedAt = ''; t.scheduleAt = new Date().toISOString();
        } else return bad(res, 'Unknown status');
        summarize(t); await putTask(ws, t); await refreshActive(ws, await allTasks(ws));
        return res.json({ ok: true, task: t });
      }
      case 'task_del': {
        const t = await getTask(ws, String(b.id)); if (t && t.status === 'running') return bad(res, 'Cancel the task before deleting it');
        await redis('HDEL', K.tasks(ws), String(b.id));
        const rest = await allTasks(ws);
        if (t) {
          for (const [cid, l] of Object.entries(t.log || {})) for (const ch of ['wa', 'em']) { if (l[ch] && l[ch].id && ch === 'wa') await redis('HDEL', K.msg(ws), l[ch].id); await redis('HDEL', K.dstat(ws), `${t.id}|${cid}|${ch}`); }
          for (const a of t.attachments || []) if (!rest.some((x) => (x.attachments || []).some((y) => y.id === a.id))) await redis('DEL', K.file(ws, a.id));
        }
        await refreshActive(ws, rest); return res.json({ ok: true });
      }
      case 'file_upload': {
        const name = str(b.name, 120).replace(/[\\/:*?"<>|\r\n]+/g, '_') || 'file'; const data = String(b.data || '').replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/]+=*$/.test(data)) return bad(res, 'File could not be read');
        const size = Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
        if (size > MAX_FILE) return bad(res, 'File is too large (max 3 MB)', 413);
        const type = /^[\w.+-]+\/[\w.+-]+$/.test(b.type || '') ? b.type : 'application/octet-stream';
        const id = 'f' + randomUUID().replace(/-/g, '').slice(0, 20);
        await setJ(K.file(ws, id), { name, type, size, data, at: new Date().toISOString() });
        return res.json({ ok: true, file: { id, name, type, size } });
      }

      /* ---------- Inbox (replies) ---------- */
      case 'inbox': {
        const items = (await inboxAll(ws)).slice(0, 500);
        return res.json({ items, unread: items.filter((x) => !x.read).length, imap: await getJ(K.imap(ws)) });
      }
      case 'inbox_read': {
        const ids = new Set((b.ids || []).map(String)); const all = await inboxAll(ws);
        for (const x of all) { const want = b.unread ? false : true; if ((b.all || ids.has(x.id)) && x.read !== want) { x.read = want; await redis('HSET', K.inbox(ws), x.id, JSON.stringify(x)); } }
        return res.json({ ok: true, unread: await recount(ws) });
      }
      case 'inbox_del': { for (const id of (b.ids || []).map(String)) await redis('HDEL', K.inbox(ws), id); return res.json({ ok: true, unread: await recount(ws) }); }
      case 'inbox_poll': { const r = await pollMailbox(ws, { force: true }); return res.json(Object.assign({ ok: true }, r)); }
      case 'send_reply': {
        const cfg = await loadCfg(ws); const ch = b.ch === 'em' ? 'em' : 'wa'; const text = String(b.text || '').trim().slice(0, 4000);
        if (!text) return bad(res, 'Write the reply');
        const item = b.inboxId ? await redis('HGET', K.inbox(ws), String(b.inboxId)).then((v) => (v ? JSON.parse(v) : null)) : null;
        const contacts = (await getJ(K.contacts(ws))) || [];
        const c = contacts.find((x) => x.id === (b.contactId || (item && item.contactId))) || (item ? { name: item.name, phone: item.ch === 'wa' ? item.from : '', email: item.ch === 'em' ? item.from : '' } : null);
        if (!c) return bad(res, 'Contact not found');
        const task = { title: (item && item.subject) || '', subject: str(b.subject, 200) || (item && item.subject ? (/^re:/i.test(item.subject) ? item.subject : 'Re: ' + item.subject) : 'Message from {company}'), body: text, formal: !!b.formal };
        let id = '';
        if (ch === 'wa') {
          if (!waReady(cfg.wa)) return bad(res, 'WhatsApp is not connected');
          const to = normPhone(c.phone, (cfg.brand || {}).dialCode); if (to.length < 8) return bad(res, 'This contact has no valid WhatsApp number');
          id = (await sendWhatsApp(cfg.wa, to, composeWhatsApp(task, c, cfg), { name: c.name })).id;
        } else {
          if (!emailReady(cfg.email)) return bad(res, 'E-mail is not connected');
          if (!validEmail(c.email)) return bad(res, 'This contact has no valid e-mail address');
          const m = composeEmail(task, c, cfg); const s = new Smtp(cfg.email);
          try { await s.open(); await s.send({ from: cfg.email.fromEmail, fromName: cfg.email.fromName || (cfg.brand || {}).name, to: c.email, toName: c.name, replyTo: cfg.email.replyTo, subject: m.subject, text: m.text, html: m.html, inReplyTo: item && item.messageId }); } finally { await s.close(); }
        }
        if (item) { item.read = true; item.replies = (item.replies || []).concat([{ at: new Date().toISOString(), ch, text, by: str(b.by, 80) }]).slice(-20); await redis('HSET', K.inbox(ws), item.id, JSON.stringify(item)); await recount(ws); }
        return res.json({ ok: true, id });
      }
      case 'send_now': {
        const t = await getTask(ws, String(b.id)); if (!t) return bad(res, 'Task not found', 404);
        if (t.status !== 'scheduled' && t.status !== 'running') return bad(res, 'This task is not waiting to be sent');
        t.scheduleAt = new Date().toISOString(); await putTask(ws, t); await redis('SADD', K.active, ws);
        const r = await processWorkspace(ws, { budgetMs: 40000, onlyTaskId: t.id });
        return res.json(Object.assign({ ok: true, task: await getTask(ws, t.id) }, r));
      }
      case 'tick': { // an open CRM window helps the scheduler: send what is due now
        const r = await processWorkspace(ws, { budgetMs: 35000 });
        const mail = await pollMailbox(ws).catch((e) => ({ err: e.message }));
        return res.json(Object.assign({ ok: true, mail }, r));
      }
      case 'preview': {
        const cfg = await loadCfg(ws); if (b.brand) cfg.brand = Object.assign({}, cfg.brand, b.brand); if (b.signature) cfg.signature = Object.assign({}, cfg.signature, b.signature);
        const t = b.task || {}; const c = b.contact || { name: 'Contact Name' };
        return res.json({ wa: composeWhatsApp(t, c, cfg), email: composeEmail(t, c, cfg) });
      }

      /* ---------- Connections ---------- */
      case 'cfg_save': {
        const cur = (await getJ(K.cfg(ws))) || {}; const n = b.cfg || {};
        const out = Object.assign({}, cur);
        if (n.brand) out.brand = { name: str(n.brand.name, 120), tagline: str(n.brand.tagline, 120), phone: str(n.brand.phone, 40), email: str(n.brand.email, 160), website: str(n.brand.website, 160), address: str(n.brand.address, 300), color: /^#[0-9a-f]{6}$/i.test(n.brand.color || '') ? n.brand.color : '#1d4ed8', dialCode: /^\d{1,4}$/.test(String(n.brand.dialCode || '').replace(/\D/g, '')) ? String(n.brand.dialCode).replace(/\D/g, '') : '' };
        if (n.signature) out.signature = { name: str(n.signature.name, 80), title: str(n.signature.title, 80), signOff: str(n.signature.signOff, 60) || 'Kind regards,', closing: n.signature.closing === undefined ? DEFAULT_CLOSING : str(n.signature.closing, 300) };
        if (n.tz !== undefined) out.tz = str(n.tz, 60);
        if (n.gapSec !== undefined) out.gapSec = Math.min(60, Math.max(1, Number(n.gapSec) || 3));
        if (n.trackOpens !== undefined) out.trackOpens = !!n.trackOpens;
        if (n.baseUrl !== undefined) out.baseUrl = /^https?:\/\/[\w.-]+(:\d+)?$/.test(n.baseUrl || '') ? n.baseUrl : '';
        if (n.imap) {
          const m = n.imap; const prev = cur.imap || {};
          out.imap = { enabled: !!m.enabled, host: str(m.host, 120).replace(/[^\w.-]/g, ''), port: Math.min(65535, Math.max(1, Number(m.port) || 993)), security: ['ssl', 'none'].includes(m.security) ? m.security : 'ssl', user: str(m.user, 160) };
          out.imap.passEnc = m.clearPass ? '' : (m.pass ? enc(/gmail|googlemail/i.test(m.host || '') ? String(m.pass).replace(/\s+/g, '') : String(m.pass)) : prev.passEnc || '');
          await redis(out.imap.enabled && out.imap.host ? 'SADD' : 'SREM', K.mailbox, ws);
          if (!prev.host || prev.host !== out.imap.host || prev.user !== out.imap.user) await redis('DEL', K.imap(ws)); // start fresh: only new mail from now on
        }
        if (n.wa) {
          const w = n.wa; const prev = cur.wa || {};
          if (w.provider && !['meta', 'ultramsg', 'greenapi', 'evolution', 'custom', ''].includes(w.provider)) return bad(res, 'Unknown WhatsApp provider');
          out.wa = { enabled: w.enabled !== false, provider: str(w.provider, 20), mode: ['template', 'auto'].includes(w.mode) ? w.mode : 'text', phoneNumberId: str(w.phoneNumberId, 40), apiVersion: /^v\d{1,2}\.\d$/.test(w.apiVersion || '') ? w.apiVersion : 'v21.0', templateName: str(w.templateName, 120), templateLang: str(w.templateLang, 12) || 'en', templateParams: str(w.templateParams, 300), fileBodyTemplate: String(w.fileBodyTemplate || '').slice(0, 2000), instanceId: str(w.instanceId, 80), apiUrl: str(w.apiUrl, 200), url: str(w.url, 300), headerName: str(w.headerName, 60).replace(/[^\w-]/g, ''), bodyTemplate: String(w.bodyTemplate || '').slice(0, 2000) };
          out.wa.tokenEnc = w.clearToken ? '' : (w.token ? enc(String(w.token).trim()) : prev.tokenEnc || '');
        }
        if (n.email) {
          const e = n.email; const prev = cur.email || {};
          if (e.fromEmail && !validEmail(e.fromEmail)) return bad(res, '"From" e-mail address is not valid');
          if (e.replyTo && !validEmail(e.replyTo)) return bad(res, '"Reply-to" address is not valid');
          out.email = { enabled: e.enabled !== false, host: str(e.host, 120).replace(/[^\w.-]/g, ''), port: Math.min(65535, Math.max(1, Number(e.port) || 465)), security: ['ssl', 'starttls', 'none'].includes(e.security) ? e.security : 'ssl', user: str(e.user, 160), fromEmail: str(e.fromEmail, 160), fromName: str(e.fromName, 120), replyTo: str(e.replyTo, 160) };
          out.email.passEnc = e.clearPass ? '' : (e.pass ? enc(/gmail|googlemail/i.test(e.host || '') ? String(e.pass).replace(/\s+/g, '') : String(e.pass)) : prev.passEnc || '');
        }
        await setJ(K.cfg(ws), out); return res.json({ ok: true, cfg: publicCfg(out) });
      }
      case 'test_email': {
        const cfg = await loadCfg(ws); if (!emailReady(cfg.email)) return bad(res, 'Save the e-mail settings first');
        const to = str(b.to, 160); if (!validEmail(to)) return bad(res, 'Enter a valid e-mail address to send the test to');
        const task = { title: 'Test message', subject: 'Test e-mail from {company}', body: 'This is a test message from your CRM.\n\nIf you can read this, your e-mail connection is working correctly and scheduled e-mails will be delivered from this address.', formal: true };
        const m = composeEmail(task, { name: str(b.name, 80) || 'Team', email: to }, cfg);
        const s = new Smtp(cfg.email);
        try { await s.open(); await s.send({ from: cfg.email.fromEmail, fromName: cfg.email.fromName || (cfg.brand || {}).name, to, replyTo: cfg.email.replyTo, subject: m.subject, text: m.text, html: m.html }); }
        finally { await s.close(); }
        return res.json({ ok: true });
      }
      case 'test_imap': {
        const cfg = await loadCfg(ws); const im = cfg.imap || {}; if (!im.host) return bad(res, 'Save the reply inbox settings first');
        const c = new Imap({ host: im.host, port: im.port, security: im.security, user: im.user || cfg.email.user, pass: im.pass || cfg.email.pass });
        try { await c.open(); const box = await c.select('INBOX'); return res.json({ ok: true, uidNext: box.uidNext || 0 }); } finally { await c.close(); }
      }
      /* Evolution API: QR code, status and webhook, all from the CRM */
      case 'unread': return res.json({ unread: Math.max(0, Number(await redis('GET', K.unread(ws))) || 0) });
      case 'hook_test': { // call our own public webhook link from the server, like WhatsApp providers do
        const cfg = await loadCfg(ws); if (!baseUrl(cfg)) return bad(res, 'Open the CRM from its web address once, then try again');
        const url = hookUrl(cfg, ws); let status = 0, text = '';
        try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'ping' }), signal: AbortSignal.timeout(12000) }); status = r.status; text = (await r.text()).slice(0, 2000); }
        catch (e) { return res.json({ ok: false, reason: 'unreachable', detail: String(e.message || e).slice(0, 200), url: url.replace(/k=[^&]+/, 'k=…') }); }
        const protectedByVercel = (status === 401 || status === 403) && /vercel|authentication required|sso/i.test(text);
        return res.json({ ok: status === 200 && /pong/.test(text), status, reason: protectedByVercel ? 'vercel_protection' : status === 200 ? 'ok' : 'http_' + status, detail: text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) });
      }
      case 'wa_connect': case 'wa_state': case 'wa_hook': {
        const cfg = await loadCfg(ws); if (cfg.wa.provider !== 'evolution') return bad(res, 'Only for Evolution API');
        if (!waReady(cfg.wa)) return bad(res, 'Save the server address, instance name and API key first');
        if (b.action === 'wa_state') return res.json({ ok: true, state: await evoState(cfg.wa) });
        if (b.action === 'wa_connect') return res.json(Object.assign({ ok: true }, await evoConnect(cfg.wa)));
        if (!baseUrl(cfg)) return bad(res, 'Open the CRM from its web address once, then try again');
        await evoSetWebhook(cfg.wa, hookUrl(cfg, ws)); return res.json({ ok: true });
      }
      case 'test_wa': {
        const cfg = await loadCfg(ws); if (!waReady(cfg.wa)) return bad(res, 'Save the WhatsApp settings first');
        const to = normPhone(b.to, (cfg.brand || {}).dialCode); if (to.length < 8) return bad(res, 'Enter a valid WhatsApp number with country code');
        const task = { title: 'Test message', body: 'This is a test message from your CRM. Your WhatsApp connection is working correctly.', formal: true };
        const c = { name: str(b.name, 80) || 'Team', phone: to };
        const r = await sendWhatsApp(cfg.wa, to, composeWhatsApp(task, c, cfg), { name: c.name, task: task.title });
        return res.json({ ok: true, id: r.id });
      }
      default: return bad(res, 'Unknown action.');
    }
  } catch (e) { return bad(res, String(e.message || e).slice(0, 300), 500); }
}
