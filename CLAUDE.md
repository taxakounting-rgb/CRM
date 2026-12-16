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
00-core Store/Lists/money (currency from Settings) · 01-crypto · 02-auth (roles, permission matrix, audit) · 03-ui · 04-router (shell, login, lock) · 05-common · 06-clients · 07-vault · 08-team · 09-tasks · 10-services · 11-compliance (generic "Deadlines") · 12-invoices · 13-documents · 14-notifications · 15-dashboard · 16-reports · 17-settings · 18-themes (23 presets + custom builder, Light/Dark/System) · 19-brand (Brand helpers, generated logo, currencies, no-op License shim) · 20-datafile (auto-save to file) · 21-setup (first-run wizard) · 23-projects (Project Management) · 99-boot (generic seeds, start).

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

## Project Management (latest)
- `src/js/23-projects.js` + `src/css/20-projects.css`. Statuses and categories are Master Lists: `projectStatuses` (item `done:true` = Completed, `kind: 'hold'|'cancelled'|'open'`) and `projectCategories`. `Projects.migrate()` (run from `Seed.ensure`) upgrades old projects whose status was a plain name ("Active" -> "In Progress").
- Project record: `{id, code, name, clientId, managerId, members[], category, priority, status, start, due, color, progressMode auto|manual, progressManual, estHours, healthOverride '', billing fixed|hourly|nonbill, budget, rate, costRate, description, goals, archived, completedAt, milestones[{id,name,due,ownerId,amount,done,doneAt,invoiceId,notes}], risks[{id,type Risk|Issue,title,prob 1-3,impact 1-3,ownerId,status Open|Mitigating|Closed,due,mitigation}], updates[{id,at,by,health,text,next,blockers,pct}], timeLog[{id,date,min,memberId,note,billable}]}`.
- Progress = done tasks + done milestones / total (or manual %). Health (`Projects.health`) = manual override or automatic from deadline, schedule gap (time used vs work done), overdue milestones/tasks, budget used, hours vs estimate, open high risks.
- Money (`Projects.fin`): hours = task time logs + project time log; cost = hours x costRate + expenses with `projectId`; value = budget (fixed) or billable hours x rate (hourly); invoices with `projectId`. `Invoices.open(null, {projectId, items, onCreated})` and `Expenses.open(null, {projectId})` link records to a project.
- Views: list tabs Cards / Table / Board (drag between statuses) / Timeline (Gantt) / Workload; detail tabs Overview, Tasks (list + board), Milestones, Gantt, Team, Time & Budget, Risks & Issues, Updates, Activity (audit entries of the project and its tasks). Templates in `settings.projectTemplates` (save from a project, pick in New project). Client 360 has a Projects tab; Ctrl+K finds projects.

## Project Management Pro (v0.4.0, latest)
- Files: `26-pm-core.js` (engine), `27-pm-views.js` (project workspace screens), `28-pm-hub.js` (Projects page tabs) + styles appended to `20-projects.css`. Other modules untouched except small hooks in 23-projects.js.
- Data: `Store.s.pm` = {goals[{id,name,level,team,period,ownerId,keyResults[{id,name,start,target,current,unit}],reviews[]}], portfolios[], taskTemplates[], resources{memberId:{hoursWeek,skills[],off[{from,to,note}]}}, customFields{project[],task[]}, automations[{id,name,active,trigger,when,projectId,action,value,msg}], reports[], settings{budgetAlertPct,reminderDays,storageMB,autoReport,slackUrl,slackAll}, fired{}}. `PM.ensure()` creates it (called from Projects.migrate and App.enter).
- Project extras: tags[], portfolioId, goalId, workflow[taskStatus ids], roles{memberId:manager|member|viewer}, alloc{memberId:%}, sprints[{id,name,goal,start,end,status planned|active|closed,committedPoints,completedPoints,retro}], phases[{id,name,color,start,end}], discussion[comment], links[], folders[], proposal{text,amount,validUntil,status}, currency{code,rate}, paymentLink, meetingLink, repoUrl, timers{userId}, cf{}. Milestones: phaseId, approval{status pending|approved|rejected}.
- Task extras (project tasks only): parentId, dependsOn[], assignees[], estHours, points, sprintId, phaseId, pRecur/pRecurUntil/pNextId, skill, meetingLink, links[], clientVisible, goalId, cf{}; comments get visibility, reactions, parentId. Documents get projectId, folder, visibility.
- Permissions: `PM.canSee / canManage / canWork` (project role + role matrix). `Projects.visible()` = client scope + projects where the user is on the team.
- Automations run in `PM.observe()` (Bus 'change' diff) and `PM.sweep()` (every 10 min, deduped in pm.fired). Test: scratchpad Playwright flows (create, tasks, all tabs, sprints, Gantt drag, files, client report, hub tabs, goals, portfolio, reports, setup, import).

## Milestone / phase billing (v0.5.0, latest)
- `src/js/29-pm-billing.js` (`PMBill`) + `.bill-*` styles at the end of `20-projects.css`. Billing type `milestone` added to `PRJ_BILLING`; project field `autoInvoice` (default true).
- Billing stages = phases and milestones with an amount: `billBy 'pct'|'amount'`, `pct`, `amount`, `done`, `doneAt`, `invoiceId`. Fee = `p.budget`. `PMBill.sum(p)` → fee, planned, invoiced (pre-tax stage amounts with a live invoice), received, outstanding, remaining.
- `26-pm-core.js` fires `phase_done`; `PM.builtin` calls `PMBill.onStageDone` for `milestone_done` / `phase_done` → `createInvoice` (Draft, `projectId`, `stageId`, `stageKind`, Settings tax/due days/default T&C) → `sendDlg` (Email via `Invoices.email`, WhatsApp via `inv:wa`, PDF). Auto-invoice off → "ready to invoice" toast + manager notification.
- Card wraps `ProjectDetail.tab_finance` / `tab_milestones`; `PMV.phasesCard` / `PMV.phaseOpen` overridden; billing section in `PMV.clientReport`; "Ready to invoice" on `PMHub.tab_dashboard`. Actions `bl:*`. Test: scratchpad t5.cjs.

## Recycle Bin + Vendor bills (v0.6.0, latest)
- `src/js/30-recycle-bin.js` (`Bin`): `Store.s.trash[{id, coll, item, label, module, extra, idx, deletedAt, deletedBy}]`. `Rec.remove` is overridden to move records into the bin (Undo toast still works). `inv:del` (with payments), `prj:del` (task links), `acc:del`, messaging `ax:ct-del` / `ax:ct-bulkdel` (copy kept; restore = `contact_save`) are re-registered to use `Bin.removeWith`. Restore re-inserts at the old position, brings back extras, offers to restore the client / invoice / vendor / bill / project the record needs, renumbers if the code was taken. Document files are kept until purge (`Bin.dropFiles`). Retention `settings.binDays` (default 30, 0 = forever), `Bin.autoPurge` on sign-in + hourly. Page `#/bin` (Views.bin), module `recyclebin` in MODULES (view = see, edit = restore, delete = delete forever / empty, export); `binSeedPerms` gives roles with any delete right view+restore once. Assigned-only roles see only their own clients' records (`Bin.scopeOk`).
- `src/js/31-vendors.js` (`Payables`): `Store.s.vendors[{id, code V-001, name, contact, phone, email, supplies, taxNo, payTerms, opening, address, bank, notes, active}]`, `Store.s.bills[{id, number BILL-0001, vendorId, vendorRef, date, payTerms, due, items[{desc, category (expenseCategories), qty, rate}], discount, taxPct, projectId, clientId, notes, files[{vid,name,size,type}], status Draft|Unpaid|Cancelled}]` (shown status adds Paid / Partially Paid / Overdue), `Store.s.billPayments[{id, number VP-0001, billId, vendorId, date, amount, wht, method, accountId, ref, notes}]`. Counters via `Store.next('bill'|'vpay'|'vend')`.
- Invoices & Payments gets tabs `bills` (Bills / Payments made / Payables aging) and `vendors`; routes `#/invoices/bill/<no>` and `#/invoices/vendor/<code>`. Vendor payments reduce `Accounts.spent` / ledger, count as expenses in Revenue & profit (`Payables.expenseRows`), bills with `projectId` add to `Projects.fin` cost, reminders in `Notify.generate`, Ctrl+K finds vendors/bills. Hidden for assigned-only roles. Styles: `src/css/30-payables.css`. Test: scratchpad t6.cjs.

## Projects dashboard redesign (v0.6.1, latest)
- `PMHub.tab_dashboard` (28-pm-hub.js): the old 3-card grid is replaced by `.pmd-row` = `healthCard` (portfolio health score gauge 0-100: on=100, risk=55, off=15; distribution bar; clickable legend `pmd:health`; worst-first project list with progress + deadline) and `weekCard` (12-week smooth area chart like the main dashboard, height matched to the health list so both cards end level; stats This week / Last 4 weeks with trend / Avg / Still open), then a full-width `statusStrip` "Project pipeline" (segmented bar + status tiles, `pmd:status` opens the Table tab filtered). Styles `.pmd-*` at the end of `20-projects.css`. Test: scratchpad t7.cjs.

## Forgot password by e-mail code (v0.6.2, latest)
- `api/reset.js` (own Vercel function, same Redis + CRM_SECRET as sync.js; sync.js untouched) + `src/js/32-pw-reset.js` (`PwReset`). Setup notes: `PASSWORD_RESET_SETUP.txt`.
- Mail is sent by AuraXperts via `api/_ax/smtp.js` with env `MAIL_HOST, MAIL_PORT, MAIL_SECURITY (ssl|starttls|none), MAIL_USER, MAIL_PASS, MAIL_FROM, MAIL_FROM_NAME` (default "AuraXperts"). `GET /api/reset` → `{configured, mail}`.
- Company: `co_start {id}` → code to `settings.company.email` (else first active Super Admin e-mail); `co_finish {id, code, salt, hash}` replaces salt/h2 on `crm:co:<id>`, clears `crm:rl:<id>`, adds audit `company_password_reset`. Client then runs `Cloud.signIn` with the new password.
- Employee (needs company token): `user_start {token, username|email}` → code to the user's own e-mail (active users only); `user_finish {token, uid, code, salt, hash}` edits the user inside `crm:state:<ws>` (salt, hash, pwChangedAt, mustChange=false, failed/lockUntil reset), audit `password_reset`, bumps meta ver; client `Cloud.reconcile` pulls it.
- Codes: 6 digits, HMAC-hashed in `crm:rst:co:<id>` / `crm:rst:u:<ws>:<uid>`, 15 min, 5 wrong tries, 4 sends per 15 min (`crm:rl:rst:*`).
- UI hooks only: wraps `App.showCompanyLogin` (adds "Forgot company password?") and `App.showLogin` (replaces the old "ask your admin" dialog). Screens reuse auth-card classes. Test: scratchpad man/t8.cjs (SMTP sink man/smtp-sink.mjs).

## SaaS: plans, billing, website, owner console (v0.7.0, latest)
- Build output: `dist/index.html` = marketing website (`src/saas/site.html`), `dist/app.html` (+ `Universal_CRM.html`) = CRM, `dist/admin.html` = AuraXperts owner console (`src/saas/admin.html`), `terms.html` / `privacy.html` from `src/saas/legal.tpl.html` + `*.body.html`, `src/saas/assets/**` → `dist/assets/`. Vercel `cleanUrls` serves `/app`, `/admin`, `/terms`, `/privacy`. Website links `/app?start=signup` (opens company sign-up; hook on `App.showGate` in 33-saas.js).
- Server: `api/_saas/lib.js` (cfg in `crm:saas:cfg`: plans [{id,name,tagline,monthly,yearly,users,clients,storageMB (0 = unlimited),features[],popular,active}], currency, trialDays, trialPlan, graceDays, payment, support, announcement; `effective(co,cfg)` → status trial|active|past_due|expired|suspended|cancelled, limits, features; companies without `sub` = legacy, unlimited). `api/saas.js`: public GET (plans), company actions (status, pay_list, pay_submit with proof image), owner actions `adm_*` (token from env `SAAS_ADMIN_PASSWORD`, 12 h; companies, company, update, delete, payments, payimg, pay_decide → receipt AX-00001 + e-mail, cfg_get/set, overview with MRR). Keys: `crm:saas:cos` (index), `crm:saas:pay:<id>`, `crm:saas:payimg:<id>`, `crm:saas:pays`, `crm:saas:copays:<co>`, `crm:saas:blobs:<ws>` (file sizes), `crm:saas:receipt`.
- `api/sync.js` small hooks: signup stores `created` + `sub` (trial); login 403 when suspended; push 402 when expired/over limit and users/clients grew (`co.usage`); blob_put checks storage limit.
- CRM: `src/js/33-saas.js` gives the real `License` (has/limit/readOnly/banner/blocked) so existing `License.*` calls gate features; `SAAS_MOD` locks projects/messaging modules; `Views.billing` (#/billing, Subscription & Billing); limit checks wrap `client:new` / `usr:new`; `Cloud.call` wrapper explains 402/403. Styles `src/css/40-saas.css`.
- Setup notes (Roman Urdu): `SAAS_SETUP.txt`. Tests: scratchpad man/t9.cjs (trial → pay → approve → limits → expired → suspended) and man/t10.cjs (website, sign-up link, owner console).

## SaaS Control: owner module inside the CRM (v0.8.0, latest)
- `src/js/34-saas-admin.js` (`SaaSCtl`, `Views.saasctl` at `#/saasctl[/companies|payments|activity|plans|settings|log|co/<id>/<tab>]`) + `src/css/41-saas-admin.css`. Sidebar item only when `SaaS.platformOwner()` (status response `owner`, server env `SAAS_OWNER_COMPANY` = AuraXperts' company username(s)) AND role `all`; unlocked with `adm_login {password, from:'crm'}` (env `SAAS_ADMIN_PASSWORD`), token in sessionStorage `ax_ctl`, cleared on Lock / sign-out. Owner company: no Subscription page, never expires (`effective(co, cfg, id)` → `owner:true`, all features).
- Subscription fields on `crm:co:<id>.sub`: `start` (ms, browser local midnight), `days`, `periodEnd = start + days*DAY - 1s`, `endAction 'readonly'|'block'` (block → status `suspended` after end + grace), `grace` (null = cfg.graceDays). Status `scheduled` = start in the future (read-only, banner in 33-saas.js). Every `effective()` call passes the company id.
- Activity: `logAct(id,type,text)` (lib.js) → lists `crm:saas:act:<id>` (300) + `crm:saas:feed` (600); types signup, login, login_failed, save (once per 15 min via `once()`), change (users/clients count), file, payment, limit, blocked, password, owner. Hooks in sync.js (signup/login/push/blob_put), reset.js (company reset), saas.js (payments, owner changes). Owner changes also in `crm:saas:ownerlog` (1000). Employee actions come from the company's own `state.audit`.
- New owner actions in api/saas.js: `adm_create` (company + password hash + plan/start/days, state `{}` → setup wizard on first sign-in, optional welcome e-mail without password), `adm_co_password`, `adm_user {op: lock|unlock|password|2fa_off}` (edits state, audit "AuraXperts support", bumps meta ver), `adm_export`, `adm_activity`, `adm_ownerlog`; `adm_company` adds profile, users (2FA, last sign-in), audit, activity, more counts; `adm_overview` adds expiring, feed, scheduled. Reminder e-mails 7 / 1 days before end and when stopped (`remind()`, deduped with `once`). E-mail dates use `fmtDay` (env `SAAS_TZ`, default Asia/Karachi).
- /admin company dialog also has Start date / Duration / When it ends. Test: scratchpad man/t11.cjs (35 checks).

## SaaS Control by link + owner company from the UI (v0.8.1, latest)
- `#/saasctl` is a normal CRM page: `Views.saasctl.allow = SaaSCtl.canOpen()` (signed-in Super Admin of a linked company); the page itself asks for `SAAS_ADMIN_PASSWORD` (unlock screen `#sc-unlock`). Sidebar item when owner company, or when unlocked in this tab.
- Owner companies = env `SAAS_OWNER_COMPANY` + `cfg.ownerCos` (Redis, `ownerCos(cfg)` / `isOwnerCo(id, cfg)` in lib.js). Actions `adm_owners` → {env, saved}, `adm_owner_set {id, on}` (env entries cannot be removed); `adm_cfg_set` keeps ownerCos. UI: yellow note "Make it the owner company" (`sc:owner`), company header button, Settings card `ownersCard()` (`sc:ownadd`). Test: scratchpad man/t12.cjs.
