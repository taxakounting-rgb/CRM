// Browser test of bulk sending (Playwright + local dev server with fake services).
//   node scripts/ax-bulk-e2e.mjs [screenshotDir]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startDev } from './dev-server.mjs';

const shots = process.argv[2] || ''; if (shots) fs.mkdirSync(shots, { recursive: true });
const D = await startDev();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const snap = async (n) => { if (!shots) return; await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove())); await page.screenshot({ path: `${shots}/${n}.png` }); };
let n = 0; const ok = (s) => console.log(`  ✓ ${++n}. ${s}`);
const pw = 'Strong#Pass1';
const setChk = async (name, on) => { if ((await page.isChecked(`.modal [name=${name}]`)) !== on) await page.click(`.modal label:has([name=${name}]) span`); };

// company + connections (same steps as ax-e2e.mjs)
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
await page.goto(D.url + '/#/messaging'); await page.waitForSelector('.ax-conns');
await page.click('[data-vs-set="messaging.tab"][data-val=connections]');
await page.selectOption('[data-ax-prov]', 'custom'); await page.waitForSelector('[data-ax-wa] [name=url]');
await page.fill('[data-ax-wa] [name=url]', D.W.url); await page.fill('[data-ax-wa] [name=headerName]', 'x-api-key'); await page.fill('[data-ax-wa] [name=token]', 'wa-key');
await page.fill('[data-ax-wa] [name=bodyTemplate]', '{"to":"{phone}","text":"{message}"}');
await page.click('[data-ax-wa] button[type=submit]'); await page.waitForSelector('text=WhatsApp settings saved');
await page.fill('[data-ax-em] [name=host]', '127.0.0.1'); await page.fill('[data-ax-em] [name=port]', String(D.S.port)); await page.selectOption('[data-ax-em] [name=security]', 'none');
await page.fill('[data-ax-em] [name=user]', D.S.user); await page.fill('[data-ax-em] [name=pass]', D.S.pass); await page.fill('[data-ax-em] [name=fromEmail]', 'mailer@taxa.test');
await page.click('[data-ax-em] button[type=submit]'); await page.waitForSelector('.modal >> text=different domain'); await page.click('.modal [data-ok]'); await page.waitForSelector('text=E-mail settings saved');
await page.fill('[data-ax-opt] [name=gapSec]', '1'); await page.click('[data-ax-opt] button[type=submit]');
await page.waitForFunction(() => document.querySelectorAll('.card-h .b-green').length === 2);
ok('company created, WhatsApp + e-mail connected');

// 12 CRM clients: every 4th has no e-mail, every 3rd is VIP
await page.evaluate(() => {
  const vip = Lists.idByName('tags', 'VIP') || (Lists.all('tags')[0] || {}).id;
  Store.commit((s) => { for (let i = 1; i <= 12; i++) { const name = `Client ${String(i).padStart(2, '0')}`; s.clients.push({ id: uid('c'), code: Store.clientCode(name), name, mobile: '0300' + String(5550000 + i), whatsapp: '', email: i % 4 === 0 ? '' : `c${i}@client.test`, tags: i % 3 === 0 && vip ? [vip] : [], status: Lists.all('clientStatuses')[0].id, createdAt: new Date().toISOString() }); } });
});
await page.goto(D.url + '/#/clients'); await page.waitForSelector('[data-act="tbl:selall"][data-key="clients"]');
await page.click('[data-act="tbl:selall"][data-key="clients"]');
await page.waitForSelector('.bulk [data-act="ax:fromclients"]'); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // let the deferred re-render finish
await snap('20-clients-bulk-bar');
ok('Clients page: ticked clients show "Send message"');

// the list below the bar can still be shifting (page animations), so fire the click on the button itself, not on a screen point
await page.dispatchEvent('.bulk [data-act="ax:fromclients"]', 'click'); await page.waitForSelector('[data-brows] [data-bid]');
assert.equal(await page.textContent('[data-bcount]'), '12'); ok('bulk window opens with the 12 ticked clients');
await snap('21-bulk-picker');
await page.click('[data-bnext]'); await page.waitForSelector('.modal [name=title]');
assert.match(await page.textContent('.modal [data-pcount]'), /12 selected/);
assert.ok(await page.isChecked('.modal [name=when][value=now]')); assert.equal((await page.textContent('.modal [data-save]')).trim(), 'Send now');
ok('clients added to Messaging contacts; task opens with all 12 picked and "Send now"');
await page.fill('.modal [name=title]', 'Year-end documents'); await setChk('wa', true); await setChk('em', true);
await page.fill('.modal [name=subject]', 'Year-end documents');
await page.fill('.modal [name=body]', 'Please send your year-end documents this week.');
await snap('22-bulk-task-form');
const wa0 = D.W.msgs.length, em0 = D.S.mails.length;
await page.click('.modal [data-save]'); await page.waitForSelector('.modal [data-ok]'); await page.click('.modal [data-ok]');
await page.waitForURL(/#\/messaging\/task\//);
await page.waitForSelector('h1 .b-green, h1 >> text=Completed', { timeout: 120000 });
assert.equal(D.W.msgs.length - wa0, 12); assert.equal(D.S.mails.length - em0, 9);
assert.equal(new Set(D.W.msgs.slice(wa0).map((m) => m.to)).size, 12);
await page.waitForTimeout(300); await snap('23-bulk-completed');
ok('sent now: 12 WhatsApp + 9 e-mails (3 clients without e-mail), nobody twice');

// second time: same clients are not duplicated; VIP tag; schedule for later
await page.goto(D.url + '/#/messaging'); await page.waitForSelector('.page-actions [data-act="ax:bulk"]');
await page.click('.page-actions [data-act="ax:bulk"]'); await page.waitForSelector('[data-brows] [data-bid]');
if (await page.$('[data-btag]')) { await page.selectOption('[data-btag]', { index: 1 }); }
await page.click('[data-ball]'); const vipN = Number(await page.textContent('[data-bcount]')); assert.ok(vipN >= 1);
await page.click('[data-bnext]'); await page.waitForSelector('.modal [name=title]');
await page.click('.modal label:has([name=when][value=later]) span');
assert.ok(await page.isVisible('.modal [name=date]')); assert.equal((await page.textContent('.modal [data-save]')).trim(), 'Schedule task');
await page.fill('.modal [name=title]', 'VIP greeting'); await setChk('wa', true); await setChk('em', false);
await page.fill('.modal [name=body]', 'Season greetings from all of us.');
const tm = new Date(Date.now() + 86400e3); await page.fill('.modal [name=date]', tm.toISOString().slice(0, 10)); await page.fill('.modal [name=time]', '10:00');
await page.click('.modal [data-save]'); await page.waitForURL(/#\/messaging\/task\//); await page.waitForTimeout(500);
assert.equal(await page.evaluate(() => AX.contacts().length), 12);
assert.equal(await page.evaluate(() => AX.tasks().find((t) => t.title === 'VIP greeting').status), 'scheduled');
ok(`scheduled for later to ${vipN} VIP client(s); contacts were not duplicated`);

assert.deepEqual(errors, []); ok('no browser errors');
console.log(`\nAll ${n} bulk-send checks passed.`);
await browser.close(); D.close();
