// Messaging v2 API tests: attachments, repeat, delivered/read receipts, open tracking, reply inbox
// (WhatsApp webhooks + e-mail via IMAP), replies, cancel while sending, Meta "auto" template fallback.
import assert from 'node:assert/strict';
import { startFakeRedis, startFakeSmtp, startFakeWa, startFakeImap } from './fake-services.mjs';

const R = await startFakeRedis(); const S = await startFakeSmtp(); const W = await startFakeWa(); const I = await startFakeImap({ user: 'mailer@test.local', pass: 'Secret123' });
Object.assign(process.env, { KV_REST_API_URL: R.url, KV_REST_API_TOKEN: 'x', CRM_SECRET: 'test-secret', CRON_SECRET: 'cron-secret' });
const sync = (await import('../api/sync.js')).default;
const ax = (await import('../api/ax.js')).default;
const cron = (await import('../api/ax-cron.js')).default;
const hook = (await import('../api/ax-hook.js')).default;
const { parseHook } = await import('../api/ax-hook.js');
const { parseMail, stripQuoted } = await import('../api/_ax/imap.js');
const { nextRun } = await import('../api/_ax/engine.js');
const { sendWhatsApp } = await import('../api/_ax/whatsapp.js');

function call(h, body, { method = 'POST', headers = {}, url = '/api/x' } = {}) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, status(c) { this.statusCode = c; return this; },
      json(o) { resolve({ code: this.statusCode, ...o }); return this; }, end(b) { resolve({ code: this.statusCode, raw: b, type: this.h['content-type'] }); } };
    const query = Object.fromEntries(new URL(url, 'http://x').searchParams);
    h({ method, body, headers, url, query }, res);
  });
}
const get = (u) => call(hook, null, { method: 'GET', url: u.replace(/^https?:\/\/[^/]+/, '') });
let n = 0; const ok = (s) => console.log(`  ✓ ${++n}. ${s}`);
const t0 = Date.now();

const su = await call(sync, { action: 'signup', id: 'acme2', salt: 's', hash: 'h', state: { users: [] } });
const A = (b) => call(ax, Object.assign({ token: su.token }, b));
await A({ action: 'cfg_save', cfg: {
  brand: { name: 'Acme Tax', phone: '+92 300 1111111', color: '#5b34d6', dialCode: '92' }, signature: { name: 'Sara Khan', title: 'Manager' }, gapSec: 1, baseUrl: 'https://crm.example.com', trackOpens: true,
  wa: { provider: 'custom', url: W.url, headerName: 'x-api-key', token: 'wa-key', bodyTemplate: '{"to":"{phone}","text":"{message}"}', fileBodyTemplate: '{"to":"{phone}","file":"{file_url}","name":"{file_name}"}' },
  email: { host: '127.0.0.1', port: S.port, security: 'none', user: S.user, pass: S.pass, fromEmail: 'mailer@acme.test' },
  imap: { enabled: true, host: '127.0.0.1', port: I.port, security: 'none', user: I.user, pass: I.pass } } });
const ali = (await A({ action: 'contact_save', contact: { salutation: 'Mr.', name: 'Ali Raza', phone: '0300 1234567', email: 'ali@client.test' } })).contact;
const hina = (await A({ action: 'contact_save', contact: { name: 'Hina Shah', phone: '+44 7700 900123', email: 'hina@client.test' } })).contact;
const omar = (await A({ action: 'contact_save', contact: { name: 'Omar Farooq', phone: '+971 50 1234567' } })).contact;

/* ---------- Attachments ---------- */
const pdf = Buffer.from('%PDF-1.4 fake invoice ' + 'x'.repeat(2000));
const up = await A({ action: 'file_upload', name: 'Invoice Dec.pdf', type: 'application/pdf', data: pdf.toString('base64') });
assert.equal(up.ok, true); assert.equal(up.file.size, pdf.length); ok('upload attachment');
assert.equal((await A({ action: 'file_upload', name: 'big.bin', type: 'application/octet-stream', data: Buffer.alloc(3.2 * 1024 * 1024).toString('base64') })).code, 413); ok('files over 3 MB are refused');

const t1 = (await A({ action: 'task_save', task: { title: 'December invoice', subject: 'Your invoice for {task}', body: 'Please find your invoice attached.', channels: { wa: true, em: true }, scheduleAt: new Date().toISOString(), contactIds: [ali.id, hina.id], attachments: [up.file] } })).task;
assert.equal(t1.attachments[0].name, 'Invoice Dec.pdf');
await call(cron, null, { method: 'GET', headers: { authorization: 'Bearer cron-secret' } });
const fileMsgs = W.msgs.filter((m) => m.file); assert.equal(fileMsgs.length, 2); assert.equal(fileMsgs[0].name, 'Invoice Dec.pdf');
assert.match(fileMsgs[0].file, /^https:\/\/crm\.example\.com\/api\/ax-hook\?a=f&w=/); ok('WhatsApp: message + document sent (public signed link)');
const dl = await get(fileMsgs[0].file); assert.equal(dl.code, 200); assert.equal(dl.type, 'application/pdf'); assert.ok(Buffer.compare(dl.raw, pdf) === 0); ok('the attachment link serves the exact file');
assert.equal((await get(fileMsgs[0].file.replace(/k=[^&]+/, 'k=forged'))).code, 404); ok('a forged file link is refused');
const mail = S.mails.at(-1).raw;
assert.match(mail, /multipart\/mixed/); assert.match(mail, /Content-Disposition: attachment; filename="Invoice Dec.pdf"/); assert.match(mail, /Content-Type: application\/pdf/);
const htmlPart = [...mail.matchAll(/Content-Type: text\/html; charset=UTF-8\nContent-Transfer-Encoding: base64\n\n([\s\S]*?)\n--/g)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'base64').toString())[0];
assert.match(htmlPart, /Attached:<\/strong> Invoice Dec\.pdf/); const pixel = htmlPart.match(/<img src="([^"]+)" width="1"/)[1].replace(/&amp;/g, '&');
assert.match(pixel, /a=o&/); ok('e-mail: PDF attached, listed in the body, open-tracking pixel added');

/* ---------- Delivered / Read / Opened ---------- */
let g = await A({ action: 'get' }); let task = g.tasks.find((x) => x.id === t1.id);
const hookQ = `/api/ax-hook?w=${g.hook.w}&k=${g.hook.k}`;
const waId = task.log[ali.id].wa.id; assert.ok(waId);
assert.equal((await call(hook, { type: 'status', id: waId, status: 'delivered' }, { url: hookQ.replace(/k=[^&]+/, 'k=bad') })).code, 401); ok('webhook with a wrong key is refused');
await call(hook, { type: 'status', id: waId, status: 'delivered' }, { url: hookQ });
g = await A({ action: 'get' }); task = g.tasks.find((x) => x.id === t1.id); assert.equal(task.log[ali.id].wa.ds, 'delivered');
await call(hook, { type: 'status', id: waId, status: 'read' }, { url: hookQ });
await call(hook, { type: 'status', id: waId, status: 'delivered' }, { url: hookQ }); // late "delivered" must not downgrade "read"
await get(pixel);
g = await A({ action: 'get' }); task = g.tasks.find((x) => x.id === t1.id);
assert.equal(task.log[ali.id].wa.ds, 'read'); assert.equal(task.log[hina.id].em.ds, 'opened'); assert.equal(task.stats.read, 2);
ok('WhatsApp Delivered → Read (never downgraded); e-mail Opened');
assert.equal((await redis('HGETALL', 'crm:ax:dstat:' + su.ws)).length, 0); ok('receipts are folded into the task records');

/* ---------- Provider webhook formats ---------- */
let p = parseHook({ event_type: 'message_ack', data: { id: 'u1', ack: 'read' } }); assert.deepEqual(p.statuses[0], { id: 'u1', s: 'read' });
p = parseHook({ event_type: 'message_received', data: { id: 'u2', from: '923001234567@c.us', body: 'Shukriya', type: 'chat', pushname: 'Ali' } }); assert.equal(p.messages[0].from, '923001234567');
p = parseHook({ typeWebhook: 'outgoingMessageStatus', idMessage: 'g1', status: 'delivered' }); assert.equal(p.statuses[0].s, 'delivered');
p = parseHook({ typeWebhook: 'incomingMessageReceived', idMessage: 'g2', senderData: { chatId: '447700900123@c.us', senderName: 'Hina' }, messageData: { typeMessage: 'textMessage', textMessageData: { textMessage: 'Received, thanks' } } }); assert.equal(p.messages[0].text, 'Received, thanks');
p = parseHook({ typeWebhook: 'incomingMessageReceived', idMessage: 'g3', senderData: { chatId: '1203@g.us' }, messageData: { typeMessage: 'textMessage', textMessageData: { textMessage: 'group' } } }); assert.equal(p.messages.length, 0);
p = parseHook({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { contacts: [{ wa_id: '923001234567', profile: { name: 'Ali R' } }], messages: [{ id: 'm1', from: '923001234567', type: 'text', text: { body: 'Hello' }, timestamp: '1764590000' }], statuses: [{ id: 'm0', status: 'failed', errors: [{ title: 'Re-engagement message' }] }] } }] }] });
assert.equal(p.messages[0].name, 'Ali R'); assert.equal(p.statuses[0].s, 'failed'); ok('understands UltraMsg, Green-API and Meta webhooks (groups ignored)');
const verify = await get(`${hookQ}&hub.mode=subscribe&hub.verify_token=${g.hook.k}&hub.challenge=12345`); assert.equal(String(verify.raw), '12345'); ok('Meta webhook verification');

/* ---------- WhatsApp replies → Inbox ---------- */
await call(hook, { event_type: 'message_received', data: { id: 'in-1', from: '923001234567@c.us', body: 'Thank you, I will send the documents today.', type: 'chat', pushname: 'Ali' } }, { url: hookQ });
await call(hook, { event_type: 'message_received', data: { id: 'in-1', from: '923001234567@c.us', body: 'Thank you, I will send the documents today.', type: 'chat' } }, { url: hookQ }); // duplicate delivery
await call(hook, { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'in-2', from: '971501234567', type: 'image', image: { caption: 'Receipt' } }] } }] }] }, { url: hookQ });
let ib = await A({ action: 'inbox' }); assert.equal(ib.items.length, 2); assert.equal(ib.unread, 2);
const aliMsg = ib.items.find((x) => x.from === '923001234567'); assert.equal(aliMsg.contactId, ali.id); assert.equal(ib.items.find((x) => x.from === '971501234567').media, 'image');
assert.equal((await A({ action: 'get' })).unread, 2); ok('WhatsApp replies land in the inbox, linked to the contact (duplicates ignored)');
const hl = (await A({ action: 'get' })).hookLog; assert.equal(hl[0].kind, 'Meta'); assert.equal(hl[1].kind, 'UltraMsg'); assert.equal(hl[1].added, 0); assert.equal(hl[2].added, 1);
await call(hook, 'event_type=message_received&data=' + encodeURIComponent(JSON.stringify({ id: 'in-f', from: '447700900123@c.us', body: 'form body', type: 'chat' })), { url: hookQ });
assert.equal((await A({ action: 'get' })).hookLog[0].added, 1); assert.equal((await A({ action: 'unread' })).unread, 3); ok('webhook log (provider, new replies) + form-encoded bodies + unread check');
const before = W.msgs.length;
const rep = await A({ action: 'send_reply', inboxId: aliMsg.id, ch: 'wa', text: 'Thank you, Mr. Ali. We will look out for them.', by: 'Sara' });
assert.equal(rep.ok, true); assert.equal(W.msgs.length, before + 1); assert.equal(W.msgs.at(-1).text, 'Thank you, Mr. Ali. We will look out for them.');
ib = await A({ action: 'inbox' }); assert.equal(ib.items.find((x) => x.id === aliMsg.id).replies.length, 1); assert.equal(ib.unread, 2); ok('reply on WhatsApp from the inbox');
await A({ action: 'inbox_read', all: true }); assert.equal((await A({ action: 'inbox' })).unread, 0); ok('mark all as read');

/* ---------- E-mail replies via IMAP ---------- */
I.mails.push({ raw: 'From: Someone <old@client.test>\r\nSubject: old\r\n\r\nold mail' });
let r = await A({ action: 'inbox_poll' }); assert.equal(r.started, true); ok('reply inbox connects; existing mail is not imported');
I.mails.push({ raw: ['From: =?UTF-8?B?SGluYSBTaGFo?= <Hina@Client.test>', 'Subject: =?UTF-8?Q?Re:_Your_invoice_for_December_invoice?=', 'Message-ID: <reply-1@client.test>', 'Date: Tue, 01 Dec 2026 10:00:00 +0000', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Payment done =E2=9C=94 =', 'today.', '', 'On Mon, 30 Nov 2026 at 09:00, Acme Tax <mailer@acme.test> wrote:', '> Please find your invoice attached.', '--b1', 'Content-Type: text/html; charset=UTF-8', '', '<p>Payment done</p>', '--b1--', ''].join('\r\n') });
I.mails.push({ raw: 'From: Spammer <promo@spam.test>\r\nSubject: Offer\r\n\r\nBuy now' });
r = await A({ action: 'inbox_poll' }); assert.equal(r.added, 1);
ib = await A({ action: 'inbox' }); const em = ib.items.find((x) => x.ch === 'em');
assert.equal(em.contactId, hina.id); assert.equal(em.subject, 'Re: Your invoice for December invoice'); assert.equal(em.text, 'Payment done ✔ today.'); ok('e-mail reply read from the mailbox: decoded, quoted text removed, unknown senders ignored');
await A({ action: 'send_reply', inboxId: em.id, ch: 'em', text: 'Thank you, we have received it.' });
const rr = S.mails.at(-1).raw; assert.match(rr, /In-Reply-To: <reply-1@client.test>/); assert.match(rr, /Subject: Re: Your invoice for December invoice/); ok('e-mail reply keeps the conversation thread (In-Reply-To, Re:)');
assert.equal((await A({ action: 'test_imap' })).ok, true); ok('test reply inbox connection');

/* ---------- Repeat ---------- */
assert.equal(nextRun('2026-01-31T05:00:00.000Z', 'monthly', 31), '2026-02-28T05:00:00.000Z');
assert.equal(nextRun('2026-02-28T05:00:00.000Z', 'monthly', 31), '2026-03-31T05:00:00.000Z');
assert.equal(nextRun('2026-03-01T05:00:00.000Z', 'weekly'), '2026-03-08T05:00:00.000Z'); assert.equal(nextRun('2026-11-30T05:00:00.000Z', 'quarterly', 30), '2027-02-28T05:00:00.000Z'); ok('repeat dates (31st → last day of month, weekly, quarterly)');
const past = new Date(Date.now() - 60000).toISOString();
const tr = (await A({ action: 'task_save', task: { title: 'Monthly reminder', body: 'Monthly reminder.', channels: { wa: true }, scheduleAt: past, contactIds: [ali.id], repeat: { every: 'monthly' }, attachments: [up.file] } })).task;
assert.equal(tr.repeat.every, 'monthly');
await A({ action: 'tick' });
g = await A({ action: 'get' }); const done = g.tasks.find((x) => x.id === tr.id); const next = g.tasks.find((x) => x.id === done.nextId);
assert.equal(done.status, 'completed'); assert.equal(next.status, 'scheduled'); assert.equal(next.occurrence, 2); assert.equal(next.seriesId, tr.id);
assert.equal(next.scheduleAt, nextRun(tr.scheduleAt, 'monthly', new Date(tr.scheduleAt).getUTCDate())); assert.equal(next.attachments[0].id, up.file.id); ok('after sending, the next month\'s task is created automatically (same contacts + files)');
const tu = (await A({ action: 'task_save', task: { title: 'Ends', body: 'x', channels: { wa: true }, scheduleAt: past, contactIds: [ali.id], repeat: { every: 'yearly', until: new Date().toISOString().slice(0, 10) } } })).task;
await A({ action: 'tick' }); g = await A({ action: 'get' }); assert.ok(!g.tasks.find((x) => x.id === tu.id).nextId); ok('repeat stops after the "until" date');
await A({ action: 'task_status', id: next.id, to: 'norepeat' }); assert.equal((await A({ action: 'get' })).tasks.find((x) => x.id === next.id).repeat, null); ok('stop repeating');
await A({ action: 'task_del', id: next.id }); await A({ action: 'task_del', id: tr.id });
assert.ok(R.kv.has(`crm:ax:file:${su.ws}:${up.file.id}`)); await A({ action: 'task_del', id: t1.id });
assert.ok(!R.kv.has(`crm:ax:file:${su.ws}:${up.file.id}`)); ok('a file is deleted only when no task uses it any more');

/* ---------- Cancel while sending ---------- */
await A({ action: 'cfg_save', cfg: { gapSec: 2 } });
const tc = (await A({ action: 'task_save', task: { title: 'Bulk', body: 'x', channels: { wa: true }, scheduleAt: new Date().toISOString(), contactIds: [ali.id, hina.id, omar.id] } })).task;
const w0 = W.msgs.length; const running = A({ action: 'send_now', id: tc.id });
await new Promise((r2) => setTimeout(r2, 600));
const c = await A({ action: 'task_status', id: tc.id, to: 'cancel' }); assert.equal(c.ok, true);
const sr = await running; assert.equal(W.msgs.length - w0, 1); assert.equal(sr.task.status, 'cancelled'); assert.equal(sr.task.stats.pending, 2); ok('Cancel stops a task in the middle of sending');

/* ---------- Meta: auto fallback to approved template ---------- */
const realFetch = globalThis.fetch; const calls = [];
globalThis.fetch = async (u, o) => { if (!String(u).includes('graph.facebook.com')) return realFetch(u, o); const b = JSON.parse(o.body); calls.push(b.type);
  if (b.type === 'text') return new Response(JSON.stringify({ error: { message: 'Re-engagement message', code: 131047 } }), { status: 400 });
  return new Response(JSON.stringify({ messages: [{ id: 'wamid.T1' }] }), { status: 200 }); };
const res1 = await sendWhatsApp({ provider: 'meta', phoneNumberId: '1', token: 't', mode: 'auto', templateName: 'reminder', templateParams: '{name}' }, '923001234567', 'Hi', { name: 'Ali' });
assert.deepEqual(calls, ['text', 'template']); assert.equal(res1.via, 'template');
await assert.rejects(sendWhatsApp({ provider: 'meta', phoneNumberId: '1', token: 't', mode: 'text' }, '923001234567', 'Hi', {}), /131047/);
globalThis.fetch = realFetch; ok('Meta "auto": outside the 24-hour window it sends the approved template instead');

/* ---------- MIME parsing ---------- */
const m2 = parseMail(Buffer.from('From: "Zed" <zed@x.test>\r\nSubject: Hi\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + Buffer.from('<div>Yes please</div><blockquote>old</blockquote>').toString('base64')));
assert.equal(m2.text, 'Yes please'); assert.equal(stripQuoted('Ok\n\n-----Original Message-----\nFrom: a'), 'Ok'); ok('MIME: html-only and Outlook-style quotes');

console.log(`\nAll ${n} Messaging v2 checks passed in ${Date.now() - t0} ms.`);
async function redis(...cmd) { const r2 = await fetch(R.url, { method: 'POST', body: JSON.stringify(cmd) }); return (await r2.json()).result; }
R.close(); S.close(); W.close(); I.close(); process.exit(0);
