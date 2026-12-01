// API tests for AuraXperts (no network): fake Redis + fake SMTP + fake WhatsApp gateway.
import assert from 'node:assert/strict';
import { startFakeRedis, startFakeSmtp, startFakeWa } from './fake-services.mjs';

const R = await startFakeRedis(); const S = await startFakeSmtp(); const W = await startFakeWa();
Object.assign(process.env, { KV_REST_API_URL: R.url, KV_REST_API_TOKEN: 'x', CRM_SECRET: 'test-secret', CRON_SECRET: 'cron-secret' });
const sync = (await import('../api/sync.js')).default;
const ax = (await import('../api/ax.js')).default;
const cron = (await import('../api/ax-cron.js')).default;

function call(h, body, { method = 'POST', headers = {}, url = '/api/x', query = {} } = {}) {
  return new Promise((resolve) => {
    const res = { code: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(o) { resolve({ code: this.code, ...o }); return this; } };
    h({ method, body, headers, url, query }, res);
  });
}
let n = 0; const ok = (name) => console.log(`  ✓ ${++n}. ${name}`);

const su = await call(sync, { action: 'signup', id: 'acme', salt: 's', hash: 'h', state: { users: [] } });
const token = su.token; assert.ok(token);
const A = (body) => call(ax, Object.assign({ token }, body));

assert.equal((await call(ax, { action: 'get', token: 'bad' })).code, 401); ok('rejects a bad company token');
const other = await call(sync, { action: 'signup', id: 'other-co', salt: 's', hash: 'h', state: { users: [] } });

// Config
let r = await A({ action: 'cfg_save', cfg: {
  brand: { name: 'Acme <Tax> & Co', phone: '+92 300 1111111', email: 'info@acme.test', website: 'acme.test', color: '#0f766e', dialCode: '92' },
  signature: { name: 'Sara Khan', title: 'Client Relations Manager' }, gapSec: 1, tz: 'Asia/Karachi',
  wa: { provider: 'custom', url: W.url, headerName: 'x-api-key', token: 'wa-key', bodyTemplate: '{"to":"{phone}","text":"{message}"}' },
  email: { host: '127.0.0.1', port: S.port, security: 'none', user: S.user, pass: S.pass, fromEmail: 'mailer@acme.test', fromName: 'Acme Tax', replyTo: 'info@acme.test' } } });
assert.equal(r.ok, true); assert.equal(r.cfg.wa.hasToken, true); assert.equal(r.cfg.email.hasPass, true);
assert.ok(!JSON.stringify(r).includes('wa-key') && !JSON.stringify(r).includes(S.pass)); ok('saves connections; secrets never returned');
assert.ok(!R.kv.get('crm:ax:cfg:' + su.ws).includes(S.pass)); ok('secrets are encrypted in the database');
r = await A({ action: 'cfg_save', cfg: { wa: { provider: 'custom', url: W.url, headerName: 'x-api-key', bodyTemplate: '{"to":"{phone}","text":"{message}"}' } } });
assert.equal(r.cfg.wa.hasToken, true); ok('saving without re-typing the token keeps the old one');

// Contacts
const c1 = (await A({ action: 'contact_save', contact: { salutation: 'Mr.', name: 'Ali Raza', phone: '0300 1234567', email: 'ali@client.test', company: 'Raza Traders' } })).contact;
const c2 = (await A({ action: 'contact_save', contact: { salutation: 'Ms.', name: 'Hina Shah', phone: '+44 7700 900123' } })).contact;
const c3 = (await A({ action: 'contact_save', contact: { name: 'Bad Mail', email: 'bounce@client.test' } })).contact;
assert.ok(c1.id && c2.id && c3.id); ok('adds contacts');
assert.match((await A({ action: 'contact_save', contact: { name: 'Dup', phone: '+92 300 1234567' } })).error, /Already/); ok('blocks duplicate phone');
assert.match((await A({ action: 'contact_save', contact: { name: 'No way' } })).error, /WhatsApp number or an e-mail/); ok('needs phone or e-mail');
r = await A({ action: 'contacts_import', contacts: [{ name: 'Imran', email: 'imran@client.test', crmId: 'c1' }, { name: 'Ali again', email: 'ali@client.test' }, { name: '' }] });
assert.deepEqual([r.added, r.updated, r.skipped], [1, 1, 1]); ok('imports from CRM clients with de-duplication');

// Task validation
assert.match((await A({ action: 'task_save', task: { title: 'x', channels: {}, body: 'b', scheduleAt: new Date().toISOString(), contactIds: [c1.id] } })).error, /WhatsApp, E-mail/);
assert.match((await A({ action: 'task_save', task: { title: 'x', channels: { em: true }, body: 'b', scheduleAt: new Date().toISOString(), contactIds: [c1.id] } })).error, /subject/);
assert.match((await A({ action: 'task_save', task: { title: 'x', channels: { wa: true }, body: 'b', scheduleAt: new Date().toISOString(), contactIds: [] } })).error, /contact/); ok('validates tasks');

// A future task must NOT be sent yet
const future = (await A({ action: 'task_save', task: { title: 'Later', channels: { wa: true }, body: 'Later {name}', scheduleAt: new Date(Date.now() + 3600e3).toISOString(), contactIds: [c1.id] } })).task;
assert.equal(future.status, 'scheduled'); assert.equal(future.code, 'AX-0001');

// Due task: both channels, three contacts
const body = 'This is a reminder that your annual tax return for {task} is due on 30 December.\n\nKindly share the pending documents at your earliest convenience, {first_name}.';
const t = (await A({ action: 'task_save', task: { title: 'Tax Year 2026', subject: 'Reminder: {task} documents', channels: { wa: true, em: true }, body, scheduleAt: new Date(Date.now() - 1000).toISOString(), contactIds: [c1.id, c2.id, c3.id] } })).task;
assert.equal(t.stats.pending, 6); ok('creates a due task (3 contacts x 2 channels = 6 deliveries)');

assert.equal((await call(cron, null, { method: 'GET', url: '/api/ax-cron?key=wrong', query: { key: 'wrong' } })).code, 401); ok('cron endpoint needs CRON_SECRET');
const t0 = Date.now();
const cr = await call(cron, null, { method: 'GET', headers: { authorization: 'Bearer cron-secret' } });
assert.equal(cr.ok, true);
const got = await A({ action: 'get' });
const done = got.tasks.find((x) => x.id === t.id); const fut = got.tasks.find((x) => x.id === future.id);
assert.equal(done.status, 'completed'); assert.equal(fut.status, 'scheduled'); ok('cron sends the due task on its own, leaves the future one pending');
assert.deepEqual(done.stats, { total: 6, sent: 3, failed: 1, skipped: 2, pending: 0, delivered: 0, read: 0 });
assert.equal(done.log[c1.id].wa.s, 'sent'); assert.equal(done.log[c1.id].em.s, 'sent'); assert.equal(done.log[c2.id].wa.s, 'sent');
assert.equal(done.log[c2.id].em.s, 'skipped'); assert.equal(done.log[c3.id].wa.s, 'skipped'); assert.equal(done.log[c3.id].em.s, 'failed'); assert.match(done.log[c3.id].em.err, /550/);
ok('per-contact status: sent / skipped (no number or e-mail) / failed (bounced) with reason');

assert.equal(W.msgs.length, 2); assert.equal(W.msgs[0].to, '923001234567'); assert.equal(W.msgs[1].to, '447700900123'); ok('WhatsApp numbers normalised (0300.. -> 92300.., +44 kept)');
assert.ok(W.msgs[1].at - W.msgs[0].at >= 900, 'gap between messages'); ok('messages go out one by one with a gap');
const wa1 = W.msgs[0].text;
assert.match(wa1, /^Dear Mr\. Ali Raza,\n\nThis is a reminder that your annual tax return for Tax Year 2026/); assert.match(wa1, /Kind regards,\nSara Khan\nClient Relations Manager\n\*Acme <Tax> & Co\*/); assert.match(wa1, /documents at your earliest convenience, Ali\./);
ok('WhatsApp message is formal and personalised');
console.log('\n----- WhatsApp sample -----\n' + wa1 + '\n---------------------------');

assert.equal(S.mails.length, 1); const raw = S.mails[0].raw;
assert.match(raw, /Subject: Reminder: Tax Year 2026 documents/); assert.match(raw, /From: "Acme Tax" <mailer@acme.test>/); assert.match(raw, /To: "Ali Raza" <ali@client.test>/); assert.match(raw, /multipart\/alternative/);
const parts = [...raw.matchAll(/Content-Transfer-Encoding: base64\n\n([\s\S]*?)\n--/g)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'base64').toString());
assert.match(parts[0], /^Dear Mr\. Ali Raza,/); assert.match(parts[1], /Acme &lt;Tax&gt; &amp; Co/); assert.ok(!parts[1].includes('<Tax>')); assert.match(parts[1], /#0f766e/);
ok('e-mail: proper headers, plain-text + branded HTML, user text escaped');

// Retry failed
r = await A({ action: 'task_status', id: t.id, to: 'retry' }); assert.equal(r.task.status, 'running'); assert.equal(r.task.stats.pending, 1);
await A({ action: 'tick' }); assert.equal((await A({ action: 'get' })).tasks.find((x) => x.id === t.id).status, 'completed'); ok('retry failed + browser tick');

// Edit / cancel / resume / delete
assert.match((await A({ action: 'task_save', task: Object.assign({}, done, { contactIds: [c1.id] }) })).error, /already started/); ok('started tasks cannot be edited');
r = await A({ action: 'task_status', id: future.id, to: 'cancel' }); assert.equal(r.task.status, 'cancelled');
r = await A({ action: 'task_status', id: future.id, to: 'resume' }); assert.equal(r.task.status, 'scheduled'); ok('cancel and resume');
r = await A({ action: 'send_now', id: future.id }); assert.equal(r.task.status, 'completed'); assert.equal(W.msgs.length, 3); ok('send now');
await A({ action: 'task_del', id: future.id }); assert.equal((await A({ action: 'get' })).tasks.length, 1); ok('delete task');
assert.deepEqual(await R.kv.get('crm:ax:active') ? [...R.kv.get('crm:ax:active')] : [], []); ok('company leaves the active list when nothing is pending');

// Isolation between companies
const og = await call(ax, { action: 'get', token: other.token });
assert.equal(og.contacts.length, 0); assert.equal(og.tasks.length, 0); ok('companies cannot see each other\'s data');

// WhatsApp failure is reported, not retried
await A({ action: 'cfg_save', cfg: { wa: { provider: 'custom', url: W.url, headerName: 'x-api-key', token: 'WRONG', bodyTemplate: '{"to":"{phone}","text":"{message}"}' } } });
const t3 = (await A({ action: 'task_save', task: { title: 'Fail', channels: { wa: true }, body: 'x', scheduleAt: new Date().toISOString(), contactIds: [c1.id] } })).task;
r = await A({ action: 'send_now', id: t3.id }); assert.equal(r.task.log[c1.id].wa.s, 'failed'); assert.match(r.task.log[c1.id].wa.err, /401/); ok('gateway errors are shown on the contact');

// Test e-mail + preview
assert.equal((await A({ action: 'test_email', to: 'owner@acme.test' })).ok, true); assert.equal(S.mails.length, 2); ok('test e-mail');
const pv = await A({ action: 'preview', task: { title: 'T', subject: 'S {name}', body: 'Hi', formal: true }, contact: { name: 'Zed' } });
assert.match(pv.wa, /^Dear Zed,/); assert.equal(pv.email.subject, 'S Zed'); ok('preview');

// SMTP auth failure
await A({ action: 'cfg_save', cfg: { email: { host: '127.0.0.1', port: S.port, security: 'none', user: S.user, pass: 'nope', fromEmail: 'mailer@acme.test' } } });
r = await A({ action: 'test_email', to: 'owner@acme.test' }); assert.equal(r.code, 500); assert.match(r.error, /535/); ok('wrong SMTP password gives a clear error');

console.log(`\nAll ${n} AuraXperts API checks passed in ${Date.now() - t0} ms.`);
R.close(); S.close(); W.close(); process.exit(0);
