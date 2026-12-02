// Browser end-to-end test of the Messaging module (Playwright + local dev server with fake services).
//   node scripts/ax-e2e.mjs [screenshotDir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startDev } from './dev-server.mjs';

const shots = process.argv[2] || ''; if (shots) fs.mkdirSync(shots, { recursive: true });
const D = await startDev();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const snap = async (n) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png`, fullPage: false }); };
let n = 0; const ok = (s) => console.log(`  ✓ ${++n}. ${s}`);
const pw = 'Strong#Pass1';
const setChk = async (name, on) => { if ((await page.isChecked(`.modal [name=${name}]`)) !== on) await page.click(`.modal label:has([name=${name}]) span`); };

await page.goto(D.url);
await page.click('[data-gate=signup]');
await page.fill('#co-form [name=name]', 'Taxakounting Associates'); await page.fill('#co-form [name=id]', 'taxa'); await page.fill('#co-form [name=password]', pw); await page.fill('#co-form [name=confirm]', pw);
await page.click('#co-form button[type=submit]');
await page.waitForSelector('#su-form');
await page.fill('#su-form [name=name]', 'Taxakounting Associates'); await page.fill('#su-form [name=phone]', '+92 300 5550000'); await page.fill('#su-form [name=email]', 'info@taxa.test'); await page.fill('#su-form [name=website]', 'www.taxa.test');
await page.click('#su-form button[type=submit]');
await page.fill('#su-form [name=dialCode]', '92'); await page.click('#su-form button[type=submit]');
await page.click('#su-form button[type=submit]');
await page.fill('#su-form [name=admName]', 'Sara Khan'); await page.fill('#su-form [name=admUser]', 'sara'); await page.fill('#su-form [name=password]', pw); await page.fill('#su-form [name=confirm]', pw);
await page.click('#su-form button[type=submit]');
await page.waitForSelector('#sidenav');
ok('company sign-up + setup wizard');
assert.ok(await page.locator('#sidenav a[href="#/messaging"]').count()); ok('Messaging appears in the menu');

await page.goto(D.url + '/#/messaging'); await page.waitForSelector('.ax-conns'); await snap('01-overview-empty');
ok('overview loads');

// Connections
await page.click('[data-vs-set="messaging.tab"][data-val=connections]');
await page.selectOption('[data-ax-prov]', 'custom'); await page.waitForSelector('[data-ax-wa] [name=url]');
await page.fill('[data-ax-wa] [name=url]', D.W.url); await page.fill('[data-ax-wa] [name=headerName]', 'x-api-key'); await page.fill('[data-ax-wa] [name=token]', 'wa-key');
await page.fill('[data-ax-wa] [name=bodyTemplate]', '{"to":"{phone}","text":"{message}"}');
await page.click('[data-ax-wa] button[type=submit]'); await page.waitForSelector('text=WhatsApp settings saved');
await page.fill('[data-ax-em] [name=host]', '127.0.0.1'); await page.fill('[data-ax-em] [name=port]', String(D.S.port)); await page.selectOption('[data-ax-em] [name=security]', 'none');
await page.fill('[data-ax-em] [name=user]', D.S.user); await page.fill('[data-ax-em] [name=pass]', D.S.pass); await page.fill('[data-ax-em] [name=fromEmail]', 'mailer@taxa.test');
await page.click('[data-ax-em] button[type=submit]'); await page.waitForSelector('.modal >> text=different domain'); await page.click('.modal [data-ok]'); await page.waitForSelector('text=E-mail settings saved');
await page.fill('[data-ax-sig] [name=title]', 'Client Relations Manager'); await page.click('[data-ax-sig] button[type=submit]'); await page.waitForSelector('text=Signature saved');
await page.fill('[data-ax-opt] [name=gapSec]', '1'); await page.click('[data-ax-opt] button[type=submit]');
await page.waitForFunction(() => document.querySelectorAll('.card-h .b-green').length === 2);
await snap('02-connections'); ok('WhatsApp + e-mail connected, signature saved');

// Test e-mail
page.once('dialog', () => {});
await page.click('[data-act="ax:test-em"]'); await page.fill('.modal [name=v]', 'owner@taxa.test'); await page.click('.modal [data-ok]');
await page.waitForSelector('text=Test e-mail sent'); assert.equal(D.S.mails.length, 1); ok('test e-mail delivered');

// Contacts
await page.click('[data-vs-set="messaging.tab"][data-val=contacts]');
const people = [['Mr.', 'Ali Raza', '0300 1234567', 'ali@client.test', 'Raza Traders', 'Customers'], ['Ms.', 'Hina Shah', '+44 7700 900123', 'hina@client.test', '', 'Customers'], ['Dr.', 'Omar Farooq', '', 'omar@client.test', 'Farooq Clinic', 'VIP']];
for (const [sal, name, phone, email, co, g] of people) {
  await page.click('[data-act="ax:ct-new"] >> nth=0'); await page.waitForSelector('.modal form');
  await page.selectOption('.modal [name=salutation]', sal); await page.fill('.modal [name=name]', name); await page.fill('.modal [name=phone]', phone); await page.fill('.modal [name=email]', email); await page.fill('.modal [name=company]', co); await page.fill('.modal [name=group]', g);
  await page.click('.modal [data-save]'); await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForSelector(`td >> text=${name}`);
}
await snap('03-contacts'); ok('3 contacts added');

// New task, due now, both channels, all contacts
await page.click('.page-actions [data-act="ax:task-new"]'); await page.waitForSelector('.modal [name=title]');
await page.selectOption('.modal [name=tpl]', 'axt_doc');
await page.fill('.modal [name=title]', 'Tax Return 2026');
await setChk('wa', true); await setChk('em', true);
const now = new Date(); await page.fill('.modal [name=date]', `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`); await page.fill('.modal [name=time]', `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
await page.click('.modal [data-pall]');
assert.match(await page.textContent('.modal [data-pcount]'), /3 selected/);
await snap('04-task-form');
await page.click('.modal [data-preview]'); await page.waitForSelector('.ax-bubble');
const bubble = await page.textContent('.ax-bubble'); assert.match(bubble, /^Dear Mr\. Ali Raza,/); assert.match(bubble, /Kind regards,Sara KhanClient Relations ManagerTaxakounting Associates/);
await page.waitForTimeout(400); await snap('05-preview'); ok('preview shows formal WhatsApp + branded e-mail');
await page.click('.modal:has(.ax-prev) [data-close] >> nth=0');
await page.click('.modal [data-save]'); await page.waitForURL(/#\/messaging\/task\//);
ok('task scheduled');

// The open CRM window drives the sender: wait for completion
await page.waitForSelector('h1 .b-green, h1 >> text=Completed', { timeout: 60000 });
await page.waitForTimeout(300); await snap('06-task-completed');
const st = await page.textContent('.tbl tbody'); assert.equal((st.match(/Sent/g) || []).length, 5); assert.match(st, /Skipped/);
assert.equal(D.W.msgs.length, 2); assert.equal(D.S.mails.length, 4);
assert.deepEqual(D.W.msgs.map((m) => m.to).sort(), ['447700900123', '923001234567']);
ok('sent one by one on its own: 2 WhatsApp + 3 e-mails, Omar (no number) skipped');

// Read receipt + a reply through the WhatsApp webhook
await page.goto(D.url + '/#/messaging'); await page.click('[data-vs-set="messaging.tab"][data-val=connections]');
const hookUrl = await page.inputValue('[data-hook-url]'); assert.match(hookUrl, /\/api\/ax-hook\?w=.+&k=/);
const post = (b) => fetch(hookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const waIds = await page.evaluate(() => AX.tasks()[0].recipients.map((r) => (AX.tasks()[0].log[r.cid].wa || {}).id).filter(Boolean));
await post({ type: 'status', id: waIds[0], status: 'read' }); await post({ type: 'status', id: waIds[1], status: 'delivered' });
await post({ type: 'message', id: 'r1', from: '923001234567', name: 'Ali', text: 'Thank you. I will share the documents by Friday.' });
await page.goto(D.url + '/#/messaging/task/' + (await page.evaluate(() => AX.tasks()[0].id)));
await page.evaluate(() => AX.load(true)); await page.waitForSelector('text=✓✓ Read'); await page.waitForSelector('text=✓✓ Delivered');
await page.waitForTimeout(300); await snap('06b-read-receipts'); ok('WhatsApp ticks: Delivered / Read');
await page.goto(D.url + '/#/messaging'); await page.click('[data-vs-set="messaging.tab"][data-val=inbox]');
await page.waitForSelector('.ax-in.unread >> text=share the documents by Friday');
assert.ok(await page.locator('#sidenav a[href="#/messaging"] .nbadge').count()); await snap('11-inbox'); ok('client reply appears in the Inbox (unread badge in the menu)');
await page.click('.ax-in [data-act="ax:in-reply"]'); await page.waitForSelector('.modal [name=text]');
await page.fill('.modal [name=text]', 'Thank you for your prompt response. We look forward to receiving them.');
await snap('12-reply'); const before = D.W.msgs.length;
await page.click('.modal [data-save]'); await page.waitForSelector('.ax-in-rep');
assert.equal(D.W.msgs.length, before + 1); assert.match(D.W.msgs.at(-1).text, /^Dear Mr\. Ali Raza,\n\nThank you for your prompt response/); ok('reply sent from the Inbox (formal)');

// Webhook health + notification for a new reply
await page.evaluate(() => { AX.unreadAt = 0; return AX.checkUnread(); });
await post({ event_type: 'message_received', data: { id: 'r2', from: '447700900123@c.us', body: 'Please call me tomorrow.', type: 'chat', pushname: 'Hina' } });
await page.evaluate(() => { AX.unreadAt = 0; return AX.checkUnread(); });
await page.waitForSelector('.toast >> text=New WhatsApp reply from Hina Shah');
assert.ok(await page.evaluate(() => Store.s.notifications.some((n) => n.type === 'reply' && /Hina/.test(n.title)))); ok('new reply: toast + bell notification');
await page.goto(D.url + '/#/messaging'); await page.click('[data-vs-set="messaging.tab"][data-val=connections]');
await page.evaluate(() => AX.load(true)); await page.waitForSelector('.ax-hookst >> text=from UltraMsg');
await page.click('[data-act="ax:hook-test"]'); await page.waitForSelector('text=The webhook link works from the internet'); await snap('13b-webhook-check'); await page.click('.modal [data-close] >> nth=-1');
ok('Connections shows the last webhook; "Check webhook" confirms the link is reachable');

// A future task stays pending
await page.goto(D.url + '/#/messaging'); await page.click('[data-vs-set="messaging.tab"][data-val=tasks]');
await page.click('.page-actions [data-act="ax:task-new"]'); await page.waitForSelector('.modal [name=title]');
await page.fill('.modal [name=title]', 'Payment reminder — January'); await page.selectOption('.modal [name=tpl]', 'axt_payment');
await setChk('em', false); await setChk('wa', true);
const tm = new Date(Date.now() + 86400e3); await page.fill('.modal [name=date]', tm.toISOString().slice(0, 10)); await page.fill('.modal [name=time]', '10:00');
await page.selectOption('.modal [data-pg]', 'Customers'); await page.click('.modal [data-pall]');
await page.selectOption('.modal [name=repeat]', 'monthly');
await page.setInputFiles('.modal [data-fadd]', { name: 'Invoice-January.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test invoice') });
await page.waitForSelector('.modal .ax-file:not(.up) >> text=Invoice-January.pdf'); await snap('07a-task-form-files');
await page.click('.modal [data-save]'); await page.waitForURL(/#\/messaging\/task\//); await page.waitForSelector('h1 >> text=Pending');
await page.goto(D.url + '/#/messaging'); await page.click('[data-vs-set="messaging.tab"][data-val=tasks]'); await page.waitForSelector('.tbl');
await snap('07-scheduler'); assert.equal(D.W.msgs.filter((m) => /Payment/.test(m.text || '')).length, 0);
assert.ok(await page.locator('.ax-pill.rp >> text=Monthly').count()); assert.ok(await page.locator('.ax-pill.at').count()); ok('future task stays Pending; shows Monthly repeat and attachment');

// Overview + dark mode + phone width
await page.click('[data-vs-set="messaging.tab"][data-val=overview]'); await page.waitForSelector('.ax-conns'); await snap('08-overview');
await page.click('[data-act=theme]'); await page.waitForTimeout(200); await snap('09-overview-dark'); await page.click('[data-act=theme]');
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); await snap('10-mobile');
assert.ok(overflow <= 1, 'no horizontal scroll on phones: ' + overflow); ok('works in dark mode and on phone width');

// Viewer role: no create buttons
assert.deepEqual(errors, []); ok('no browser errors');
console.log(`\nAll ${n} Messaging browser checks passed.`);
await browser.close(); D.close(); process.exit(0);
