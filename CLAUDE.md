# Universal CRM & Workflow Management System

A complete, dynamic CRM as ONE offline HTML file for any company (agency, accounting, IT, consulting, retail...). On first launch a Setup Wizard asks for the company name, logo, contact details, currency, own services and the admin account. Nothing is pre-filled: no sample data, no industry-specific services.

## Output
- Deliverable: `dist/Universal_CRM.html` (HTML + CSS + vanilla JS, no CDN, no server, no install).
- Source is modular in `src/`; `node scripts/build.mjs` bundles it into the single file. Never hand-edit `dist/`.
- CSS files are bundled only if listed in `src/css/order.json` (in that order); any other .css file is ignored with a warning. Add new CSS files to that list.
- One app with a login screen. Role decides visible modules and buttons.

## Commands
- Build: `node scripts/build.mjs` (also runs `node --check` on the bundle)
- Smoke test: `node scripts/smoke.mjs` (needs `npm i -D playwright`)
- End-to-end: `node scripts/e2e.mjs [screenshotDir]` (wizard, branding, currency, themes, clients, persistence, XSS)

## Architecture (src/js, bundled in the order of src/order.json)
00-core Store/Lists/money (currency from Settings) · 01-crypto · 02-auth (roles, permission matrix, audit) · 03-ui · 04-router (shell, login, lock) · 05-common · 06-clients · 07-vault · 08-team · 09-tasks · 10-services · 11-compliance (generic "Deadlines") · 12-invoices · 13-documents · 14-notifications · 15-dashboard · 16-reports · 17-settings · 18-themes (23 presets + custom builder, Light/Dark/System) · 19-brand (Brand helpers, generated logo, currencies, no-op License shim) · 20-datafile (auto-save to file) · 21-setup (first-run wizard) · 99-boot (generic seeds, start).

## Hard rules
- Everything dynamic: dropdown values come from Settings > Master Lists, never hard-coded in forms. Services start EMPTY; the owner adds them.
- Company name/logo/contact/currency live in `Store.s.settings.company` / `.currency`; use `Brand.*`, `brandLogo()`, `money()`, `curCode()`. Never hard-code a company name, currency or country.
- Customer code = first letter of name + next number for that letter (Ali=A1, Ahmad=A2, Bilal=B1).
- IDs from stored counters: TSK-0001, EMP-001, INV-0001, DOC-0001 (prefix configurable).
- Passwords never plain text; vault passwords AES-GCM encrypted with a key from the Vault PIN.
- Roles with scope `assigned` see only their assigned clients in EVERY query.
- Escape all user text before HTML (`html` tagged template escapes by default).
- Permissions are data (editable matrix), not if-statements on role names.
- Must work from `file://` in Chrome/Edge, offline, 1,000+ records.

## Cloud, multi-company (current design)
- First screen = company Sign up / Sign in (`App.showGate`, `showCompanySignup`, `showCompanyLogin`). After company sign-in, employees use the normal login (`showLogin`) against the users inside that company's state.
- `api/sync.js` (Vercel function + Upstash Redis; env KV_REST_API_URL/TOKEN, CRM_SECRET). Keys: crm:co:<companyId> -> {ws, salt, h2}; crm:state:<ws>; crm:meta:<ws>; crm:blob:<ws>:<vid>.
- `src/js/22-cloud.js`: company account, versioned whole-state sync (conflict = newer cloud copy wins, local snapshot kept), document files in cloud (max 3 MB), local browser copy is only a cache.
- No backup/restore/auto-save-file UI (removed on purpose). Tests: `node scripts/cloud-test.mjs`, `node scripts/dev-server.mjs` + `python3 scripts/e2e-cloud.py`.

## Credentials Vault & invoice print (latest)
- Vault credentials are typed: `settings.credTypes` (starter set in `DEFAULT_CRED_TYPES`, editable in Vault > Credential types). Each type = list of fields (text/email/url/password/PIN); password + PIN fields are always AES-GCM encrypted. Records keep `typeId`, `layout` (field snapshot), `fields`, `secrets`. Old records (portal/username/secret/extra) are upgraded on the fly by `Vault.upgrade()`.
- Printed documents use `--print-accent` = dominant colour of the company logo (`Brand.printColor()`, cached in `company.logoColor`; falls back to the theme brand colour). Invoices have no signature block and no "Balance Due".

## Invoice client search, email, password eye (latest)
- Invoice form: Client is a searchable box (`Invoices.bindClientPicker`) — filters by name, code, phone, email, company while typing.
- `Invoices.email(inv)`: composer (To / Subject / Message) with Open email app (mailto), Gmail, Copy and Print/PDF buttons; optionally marks a Draft as Sent and logs to the client timeline. Buttons: invoice list row + invoice detail page. mailto cannot attach files, so the PDF is saved via Print / PDF and attached by hand.
- `bindPwToggle(root)` (03-ui.js): every `input[type=password]` in forms and dialogs (vault credentials, Vault PIN setup/change/unlock) gets a show/hide eye button.

## Accounts: Cash in Hand & banks (latest)
- `src/js/24-accounts.js`: `Store.s.accounts` ({id,name,type cash|bank,opening,notes}); `Cash in Hand` (id `acc_cash`) is seeded by `Accounts.ensure()` and cannot be deleted. Payments store `accountId` (required in the Record payment dialog), expenses store optional `accountId` (Paid from). Balance = opening + payments - expenses (`Accounts.balance`). UI: Invoices & Payments > Accounts tab (balances, add/edit bank account, per-account ledger).

## Visual layer: clean modern design (latest)
- `src/css/10-clean.css` (after 00-base.css): Inter font (Google Fonts link in src/index.html, falls back to system fonts offline), white cards (14px radius, soft shadow, 24px padding, lift -3px on hover), white sidebar 240px / header 64px in Light mode, spec status colours, 56px table rows. Default colour mode is Light; Dark still works.
- Colour variables: `--theme-color` (theme brand) and `--theme-rgb` ("R, G, B" for `rgba(var(--theme-rgb), a)`), set per theme in `Theme.css()` via `hexRgb()` (18-themes.js). Every accent follows the theme / colour picker.
- `src/js/25-motion.js`: on a page change only (not on refresh/typing) adds `#main.anim-in` → cards fadeInUp 0.4s staggered 0.08s, KPI numbers count up (final text = original text), progress bars and chart bars grow, line chart draws in.
- Charts: `Charts.bars(data, { type: 'area' })` draws a smooth line with soft area fill (dashboard revenue); bars elsewhere. Minimal axes (3 labels + baseline). `themeSeries()` = chart palette led by the theme colour.
- Dashboard KPI trend badges only where a real comparison exists: Total clients (new this month vs last), Completed tasks (period vs previous equal period), Revenue (this month vs last).

## Messaging: scheduled WhatsApp + e-mail (latest)
- UI `src/js/25-messaging.js` (+ `src/css/10-messaging.css`), module/permission key `messaging`, route `#/messaging` (tabs Overview, Scheduler, Contacts, Templates, Connections; task page `#/messaging/task/<id>`). Message templates live in `settings.axTemplates` (defaults `AX_TEMPLATES`).
- Contacts, tasks and connection settings are NOT in the synced CRM state: they live on the server via `api/ax.js` (same company token), so the sender can update statuses while nobody has the CRM open without causing sync conflicts. Keys: `crm:ax:cfg:<ws>` (secrets AES-GCM encrypted, never returned), `crm:ax:contacts:<ws>`, hash `crm:ax:tasks:<ws>`, set `crm:ax:active`, lock `crm:ax:lock:<ws>`.
- Sender: `api/_ax/engine.js` (one company at a time under a lock, one message at a time with `gapSec` pause, marks `sending` before each send so a crash never double-sends). Runs from `api/ax-cron.js` (CRON_SECRET; Vercel Cron or cron-job.org) and from any open CRM window (`AX.beat`, every 15 s, only when a task is due).
- WhatsApp providers in `api/_ax/whatsapp.js` (meta / ultramsg / greenapi / custom). E-mail: dependency-free SMTP client `api/_ax/smtp.js` (ssl / starttls / none). Formal text + branded HTML e-mail in `api/_ax/compose.js` (greeting "Dear {salutation} {name},", closing line, sign-off, signature; brand comes from the company profile).
- Task status: draft, scheduled (shown as Pending), running, completed, cancelled. Delivery status per contact and channel: pending, sending, sent, failed, skipped. Started tasks cannot be edited (duplicate instead).
- The module has no brand of its own: plain `pageHead('Messaging', ...)` and the company's own theme/logo/name, like every other module (universal CRM). Old route `#/auraxperts` redirects; the old role permission key `auraxperts` is migrated to `messaging` in `Seed.ensure`.
- Build inlines `url(asset:<file>)` in CSS from `src/assets` as data URIs (single-file app).
- Background refreshes skip re-rendering while a Connections form has unsaved typing (`AX.dirty`).
- Tests: `node scripts/ax-test.mjs` (API, fakes in `scripts/fake-services.mjs`), `node scripts/ax-e2e.mjs [shotsDir]` (browser).

## Messaging v2: attachments, repeat, inbox, receipts (latest)
- Public endpoint `api/ax-hook.js` (HMAC-signed links via `sig()` in `_ax/core.js`): `?w&k` WhatsApp webhook (UltraMsg / Green-API / Meta incl. GET verification / custom; `parseHook`), `?a=f` attachment download, `?a=o` e-mail open pixel. Public base URL = `cfg.baseUrl` (pushed by the browser from `location.origin`).
- Attachments: `file_upload` -> `crm:ax:file:<ws>:<id>` (base64, max 3 MB, 5 per task); e-mail multipart/mixed; WhatsApp `sendWhatsAppFile` (link). Files deleted only when no task references them.
- Repeat: `task.repeat {every, until, count, anchorDay}`; engine `spawnNext` creates the next round (new code, `seriesId`, `occurrence`, `prevId`/`nextId`) after a round completes; `nextRun` clamps to month end.
- Receipts: provider message id -> `crm:ax:msg:<ws>`; webhooks/pixel write `crm:ax:dstat:<ws>` (never the task, to avoid racing the sender); `foldStatuses` moves them into `log[cid][ch].ds` (delivered/read/opened) under the company lock; `get` also merges them in memory.
- Inbox: hash `crm:ax:in:<ws>` + `crm:ax:unread:<ws>`; WhatsApp replies via webhook, e-mail replies via `_ax/imap.js` (`pollMailbox`, every ~2 min from cron/tick, only from known contacts, starts from "now", BODY.PEEK). `send_reply` sends immediately (e-mail keeps In-Reply-To). UI tab Inbox, unread badge on the nav item.
- Cancel while sending: `crm:ax:cancel:<ws>:<taskId>` checked right before each message. Meta `mode: auto` falls back to the approved template on 24-hour-window errors (131047 etc.).
- Tests: `node scripts/ax-test2.mjs` (fake IMAP in `scripts/fake-services.mjs`).

## Messaging: Evolution API (free, self-hosted WhatsApp) (latest)
- Provider `evolution` in `api/_ax/whatsapp.js` (apikey header; `/message/sendText|sendMedia/<instance>`), plus `evoState` / `evoConnect` (creates the instance if missing, returns the QR as a data URL) / `evoSetWebhook` (v2 body, falls back to v1). API actions `wa_state`, `wa_connect`, `wa_hook`. Before each text, `evoCheckNumber` (`/chat/whatsappNumbers`) fails clearly when the number is not on WhatsApp; the number actually used is saved as `log[cid].wa.to`. Webhook parsing for `messages.upsert` / `messages.update` (v1 + v2, `@lid` via `senderPn`) in `parseHook`.
- UI: default provider; "Connect WhatsApp" opens a QR window that polls `wa_state`; "Set up automatically" sets the webhook; badge shows the real link state (`AX.checkEvo`, at most once a minute).
- Server kit for owners: `whatsapp-server/` (docker-compose with Evolution + Postgres + Redis, env.example, optional Caddy HTTPS, Roman-Urdu guide FREE_WHATSAPP_SETUP.txt). Tests: `node scripts/ax-test3.mjs` (fake Evolution in `scripts/fake-services.mjs`).
- Webhook diagnostics: every webhook call is logged in `crm:ax:hooklog:<ws>` (last 15: provider, replies added, receipts matched, sample); Connections shows "Last webhook received". Action `hook_test` POSTs `{type:'ping'}` to the app's own public webhook link from the server and detects Vercel Deployment Protection (401/403). Bodies may be JSON, JSON strings or form-encoded (`readBody`).
- New replies: `AX.checkUnread` (action `unread`, every 30 s) shows a toast, a bell notification (type `reply`) and the menu badge.

## Messaging: bulk send (latest)
- `AX.bulk(presetCrmIds)` (25-messaging.js): pick many CRM clients (search, tag, business type, "has WhatsApp/e-mail", select all shown). Next = silent `contacts_import` (upsert by crmId / e-mail / phone, no duplicates) + `AX.openTask(null, {contactIds, sendNow: true})`. Entry points: "Bulk send" on the Messaging page, and "Send message" in the Clients bulk bar (added by wrapping `Views.clients.render`).
- Task form "When": Send now (scheduleAt = now, confirm when more than 1 contact, then `AX.beat()`) or Schedule. Big lists go out one by one through the existing engine (`tick` with `more`, cron); max 1,000 contacts per task.
- Test: `node scripts/ax-bulk-e2e.mjs [shotsDir]`.
- Deliverability: EHLO uses the "Send from" domain, every bulk e-mail has `List-Unsubscribe` (mailto reply-to/from), open-tracking pixel is OFF unless `cfg.trackOpens === true`, and saving an e-mail connection whose "Send from" domain differs from the login asks for confirmation (DMARC/spam warning).
