// Evolution API (free, self-hosted) tests: QR connect from the CRM, webhook setup, sending text + files,
// delivered / read receipts (v1 + v2 formats) and replies (incl. @lid addressing). Uses a fake Evolution server.
import assert from 'node:assert/strict';
import { startFakeRedis, startFakeEvolution } from './fake-services.mjs';

const R = await startFakeRedis(); const E = await startFakeEvolution({ apikey: 'evo-key' });
Object.assign(process.env, { KV_REST_API_URL: R.url, KV_REST_API_TOKEN: 'x', CRM_SECRET: 'test-secret', CRON_SECRET: 'cron-secret' });
const sync = (await import('../api/sync.js')).default;
const ax = (await import('../api/ax.js')).default;
const hook = (await import('../api/ax-hook.js')).default;
function call(h, body, { method = 'POST', url = '/api/x' } = {}) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.statusCode = c; return this; }, json(o) { resolve({ code: this.statusCode, ...o }); return this; }, end(b) { resolve({ code: this.statusCode, raw: b }); } };
    h({ method, body, headers: {}, url, query: Object.fromEntries(new URL(url, 'http://x').searchParams) }, res);
  });
}
let n = 0; const ok = (s) => console.log(`  ✓ ${++n}. ${s}`); const t0 = Date.now();
const su = await call(sync, { action: 'signup', id: 'evo-co', salt: 's', hash: 'h', state: { users: [] } });
const A = (b) => call(ax, Object.assign({ token: su.token }, b));

let r = await A({ action: 'cfg_save', cfg: { baseUrl: 'https://crm.example.com', gapSec: 1, brand: { name: 'Evo Co', dialCode: '92' }, wa: { provider: 'evolution', apiUrl: E.url + '/', instanceId: 'evo-co', token: 'wrong' } } });
assert.equal(r.cfg.wa.provider, 'evolution'); assert.equal(r.cfg.wa.hasToken, true);
r = await A({ action: 'wa_connect' }); assert.equal(r.code, 500); assert.match(r.error, /Evolution API: Unauthorized/); ok('wrong API key gives a clear error');
await A({ action: 'cfg_save', cfg: { wa: { provider: 'evolution', apiUrl: 'http://127.0.0.1:1', instanceId: 'evo-co', token: 'evo-key' } } });
r = await A({ action: 'wa_connect' }); assert.match(r.error, /cannot be reached/); ok('server not running gives a clear error');
await A({ action: 'cfg_save', cfg: { wa: { provider: 'evolution', apiUrl: E.url, instanceId: 'evo-co', token: 'evo-key' } } });

assert.equal((await A({ action: 'wa_state' })).state, 'missing');
r = await A({ action: 'wa_connect' }); assert.equal(r.state, 'connecting'); assert.match(r.qr, /^data:image\/png;base64,/); assert.ok(E.inst['evo-co']); ok('Connect WhatsApp: instance created on the server, QR code returned to the CRM');
r = await A({ action: 'wa_connect' }); assert.match(r.qr, /^data:image/); assert.equal(r.pairingCode, 'WZYEH1YY'); ok('QR code refresh (+ pairing code)');
const ct = (await A({ action: 'contact_save', contact: { salutation: 'Mr.', name: 'Ali Raza', phone: '0300 1234567' } })).contact;
const t = (await A({ action: 'task_save', task: { title: 'Early', body: 'Hello', channels: { wa: true }, scheduleAt: new Date().toISOString(), contactIds: [ct.id] } })).task;
r = await A({ action: 'send_now', id: t.id }); assert.equal(r.task.log[ct.id].wa.s, 'failed'); assert.match(r.task.log[ct.id].wa.err, /Connection Closed/); ok('before the QR scan, sending fails with the server\'s reason');

E.link('evo-co'); assert.equal((await A({ action: 'wa_state' })).state, 'open'); assert.equal((await A({ action: 'wa_connect' })).state, 'open'); ok('after scanning: state "open" (connected)');
r = await A({ action: 'wa_hook' }); assert.equal(r.ok, true);
const wh = E.inst['evo-co'].webhook; assert.match(wh.url, /^https:\/\/crm\.example\.com\/api\/ax-hook\?w=.+&k=/); assert.deepEqual(wh.events, ['MESSAGES_UPSERT', 'MESSAGES_UPDATE']); assert.equal(wh.enabled, true); ok('"Set up automatically" points the server\'s webhook at the CRM');

const up = await A({ action: 'file_upload', name: 'Invoice.pdf', type: 'application/pdf', data: Buffer.from('%PDF test').toString('base64') });
const t2 = (await A({ action: 'task_save', task: { title: 'Invoice', body: 'Please find your invoice attached.', channels: { wa: true }, scheduleAt: new Date().toISOString(), contactIds: [ct.id], attachments: [up.file] } })).task;
r = await A({ action: 'send_now', id: t2.id });
assert.equal(r.task.log[ct.id].wa.s, 'sent'); const txt = E.sent.find((x) => x.kind === 'sendText'); const med = E.sent.find((x) => x.kind === 'sendMedia');
assert.equal(txt.number, '923001234567'); assert.match(txt.text, /^Dear Mr\. Ali Raza,\n\nPlease find your invoice attached\./);
assert.equal(med.mediatype, 'document'); assert.equal(med.fileName, 'Invoice.pdf'); assert.equal(med.mimetype, 'application/pdf'); assert.match(med.media, /^https:\/\/crm\.example\.com\/api\/ax-hook\?a=f&/); ok('sends the formal text + the PDF (sendText / sendMedia)');

const g0 = await A({ action: 'get' }); const hq = `/api/ax-hook?w=${g0.hook.w}&k=${g0.hook.k}`; const wid = r.task.log[ct.id].wa.id; assert.equal(wid, txt.id);
await call(hook, { event: 'messages.update', instance: 'evo-co', data: { keyId: wid, remoteJid: '923001234567@s.whatsapp.net', fromMe: true, status: 'DELIVERY_ACK' } }, { url: hq });
let g = await A({ action: 'get' }); assert.equal(g.tasks.find((x) => x.id === t2.id).log[ct.id].wa.ds, 'delivered');
await call(hook, { event: 'MESSAGES_UPDATE', data: [{ key: { id: wid, fromMe: true }, update: { status: 4 } }] }, { url: hq });
g = await A({ action: 'get' }); assert.equal(g.tasks.find((x) => x.id === t2.id).log[ct.id].wa.ds, 'read'); ok('Delivered / Read ticks from Evolution (v2 and v1 formats)');

await call(hook, { event: 'messages.upsert', instance: 'evo-co', data: { key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: false, id: 'IN1' }, pushName: 'Ali', message: { conversation: 'Received with thanks.' }, messageType: 'conversation', messageTimestamp: 1764590000 } }, { url: hq });
await call(hook, { event: 'messages.upsert', data: { key: { remoteJid: '1234567890@lid', senderPn: '923001234567@s.whatsapp.net', fromMe: false, id: 'IN2' }, pushName: 'Ali', message: { imageMessage: { caption: 'Payment slip' } }, messageType: 'imageMessage' } }, { url: hq });
await call(hook, { event: 'messages.upsert', data: { key: { remoteJid: '923001234567@s.whatsapp.net', fromMe: true, id: 'OUT' }, message: { conversation: 'my own' } } }, { url: hq });
await call(hook, { event: 'messages.upsert', data: { key: { remoteJid: '1203630@g.us', fromMe: false, id: 'G1' }, message: { conversation: 'group chat' } } }, { url: hq });
const ib = await A({ action: 'inbox' });
assert.equal(ib.items.length, 2); assert.ok(ib.items.every((x) => x.contactId === ct.id)); assert.ok(ib.items.some((x) => x.text === 'Payment slip' && x.media === 'image'));
ok('replies reach the Inbox (also new "@lid" addresses); own messages and groups ignored');
r = await A({ action: 'send_reply', inboxId: ib.items[0].id, ch: 'wa', text: 'Thank you.' }); assert.equal(r.ok, true); assert.equal(E.sent.at(-1).text, 'Thank you.'); ok('reply from the Inbox goes out through Evolution');
const bad = (await A({ action: 'contact_save', contact: { name: 'No Code', phone: '3219876543' } })).contact;
const t3 = (await A({ action: 'task_save', task: { title: 'Wrong number', body: 'x', channels: { wa: true }, scheduleAt: new Date().toISOString(), contactIds: [bad.id] } })).task;
r = await A({ action: 'send_now', id: t3.id }); assert.equal(r.task.log[bad.id].wa.s, 'failed'); assert.match(r.task.log[bad.id].wa.err, /\+3219876543 is not on WhatsApp/);
assert.equal(E.sent.filter((x) => x.number === '3219876543').length, 0); ok('a number that is not on WhatsApp fails clearly (not "Sent")');
assert.equal((await A({ action: 'get' })).tasks.find((x) => x.id === t2.id).log[ct.id].wa.to, '923001234567'); ok('the exact number used is saved on the delivery');
const { normPhone, sendWhatsApp } = await import('../api/_ax/whatsapp.js');
assert.equal(normPhone('0300 1234567', '92'), '923001234567'); assert.equal(normPhone('0300 1234567', '923427959153'), '03001234567'); assert.equal(normPhone('+44 7700 900123', '92'), '447700900123');
r = await A({ action: 'cfg_save', cfg: { brand: { name: 'Evo Co', dialCode: '923427959153' } } }); assert.equal(r.cfg.brand.dialCode, ''); await A({ action: 'cfg_save', cfg: { brand: { name: 'Evo Co', dialCode: '92' } } });
ok('a full phone number typed as "country code" is never glued in front of numbers');
const real = globalThis.fetch; const seen = [];
globalThis.fetch = async (u, o) => { u = String(u); if (!u.includes('api.ultramsg.com')) return real(u, o); seen.push(u.split('?')[0]);
  if (u.includes('/contacts/check')) return new Response(JSON.stringify({ status: u.includes('923001234567') ? 'valid' : 'invalid' }), { status: 200 });
  return new Response(JSON.stringify({ sent: 'true', message: 'ok', id: 7 }), { status: 200 }); };
const um = { provider: 'ultramsg', instanceId: 'instance1', token: 't' };
assert.equal((await sendWhatsApp(um, '923001234567', 'Hi', {})).id, '7');
await assert.rejects(sendWhatsApp(um, '923427959153300123456', 'Hi', {}), /is not on WhatsApp/);
assert.equal(seen.filter((x) => x.endsWith('/messages/chat')).length, 1); globalThis.fetch = real;
ok('UltraMsg: number checked first; an invalid number fails instead of "Sent"');
r = await A({ action: 'test_wa', to: '+44 7700 900123' }); assert.equal(r.ok, true); assert.equal(E.sent.at(-1).number, '447700900123'); ok('test message');

console.log(`\nAll ${n} Evolution API checks passed in ${Date.now() - t0} ms.`);
R.close(); E.close(); process.exit(0);
