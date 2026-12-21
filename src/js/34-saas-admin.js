/* ==========================================================================
   34-saas-admin.js — "SaaS Control": AuraXperts' owner area.
   Runs ONLY on its own page /control (dist/control.html, built with
   window.AX_CONTROL = 1; shell in 35-control.js). It is not part of any
   company's CRM: no sidebar item, no #/saasctl route inside /app. Opens with
   the owner password (SAAS_ADMIN_PASSWORD); every action is checked again on
   the server (api/saas.js adm_*). Pages: Dashboard, Companies (+ company
   detail: overview, subscription with start date + duration + auto stop,
   employees, activity, payments, data), Payments, Activity, Plans, Settings,
   Owner log. Inside the CRM this file only hides "Subscription" for
   AuraXperts' own (owner) company.
   ========================================================================== */
if (!ICONS.server) ICONS.server = 'M4 3h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm0 10h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zm3-7a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm0 10a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z';
const SC_DAY = 864e5;
const SC_CTL = !!window.AX_CONTROL;
const SC_TYPES = { signup: ['Sign up', 'blue'], login: ['Sign in', 'green'], login_failed: ['Failed sign-in', 'red'], save: ['Working', 'grey'], change: ['Records', 'blue'], file: ['File upload', 'grey'], payment: ['Payment', 'amber'], limit: ['Plan limit', 'amber'], blocked: ['Blocked', 'red'], password: ['Password', 'amber'], owner: ['AuraXperts', 'black'] };

const SaaSCtl = {
  tok: sessionStorage.getItem('ax_ctl') || '', c: {}, busy: {},
  st: { q: '', fs: '', fp: '', ptab: 'pending', at: '', aq: '', coTab: 'overview', cat: 'all', cuser: '', cq: '' },
  allowed() { return SaaS.platformOwner() && SaaS.isOwner(); },
  canOpen() { return !!(Auth.user && SaaS.isOwner() && Cloud.linked()); },
  me() { return Cloud.st.co || ''; },
  async call(body) {
    try { return await SaaS.call(Object.assign({}, body, { token: this.tok })); }
    catch (e) { if (e.status === 401 && e.code === 'auth') { this.lock(); toast('Owner session ended. Unlock SaaS Control again.', 'warn'); } throw e; }
  },
  lock() { this.tok = ''; this.c = {}; sessionStorage.removeItem('ax_ctl'); Router.refresh(); },
  /* Cached load: returns data, or null while loading (then re-renders). */
  need(key, body) {
    if (this.c[key]) return this.c[key];
    if (!this.busy[key]) {
      this.busy[key] = true;
      this.call(body).then((j) => { this.c[key] = j; }).catch((e) => { this.c[key] = { error: e.message }; }).finally(() => { this.busy[key] = false; Router.refresh(); });
    }
    return null;
  },
  drop(...keys) { if (!keys.length) this.c = {}; else Object.keys(this.c).forEach((k) => { if (keys.some((x) => k === x || k.startsWith(x + ':'))) delete this.c[k]; }); },
  cur() { return (this.c.cos && this.c.cos.currency) || (this.c.home && this.c.home.currency) || SaaS.cur(); },
  money(n) { return `${this.cur()} ${Math.round(Number(n) || 0).toLocaleString('en-US')}`; },
  d8(t) { if (!t) return ''; const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`; },
  ms(v) { return v ? new Date(v + 'T00:00:00').getTime() : 0; },
  date(t) { return t ? fmtDate(new Date(t)) : '—'; },
  when(t) { return t ? html`<span title="${fmtDateTime(new Date(t))}">${timeAgo(new Date(t))}</span>` : html`<span class="muted">never</span>`; },
  badge(s, legacy, owner) { if (owner) return badge('AuraXperts', 'black'); if (legacy) return badge('Lifetime', 'grey'); return SaaS.statusBadge(s); },
  end(sub) { return sub.status === 'trial' ? sub.trialEnds : sub.status === 'scheduled' ? sub.start : sub.periodEnd; },
  tbl(head, rows, empty = 'Nothing here yet.') { return rows.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr>${head.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>` : html`<p class="muted">${empty}</p>`; },
  download(name, text, type = 'application/json') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); },
  pw() { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint8Array(10)); return 'Ax' + Array.from(r, (x) => c[x % c.length]).join('') + '9'; },
  pwOk(p) { return p.length >= 8 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p); },
  load(el) { return html`<div class="card">${skeleton(6)}</div>`; },
  err(j) { return html`<div class="note warn">${icon('lock')} ${j.error} ${btn('Try again', 'sc:reload', { cls: 'sm' })}</div>`; },

  /* ---------------- page ---------------- */
  render(p) {
    if (!this.tok) return this.unlock();
    const page = p[0] || 'home';
    const tabs = [['home', 'Dashboard', 'dashboard'], ['companies', 'Companies', 'clients'], ['users', 'All users', 'team'], ['clients', 'All clients', 'clients'], ['payments', 'Payments', 'invoices'], ['activity', 'Activity', 'timer'], ['plans', 'Plans & pricing', 'crown'], ['settings', 'Settings', 'settings'], ['log', 'Owner log', 'audit']];
    const pend = this.c.home && this.c.home.pending;
    const cur = page === 'co' ? (p[2] === 'user' ? 'users' : p[2] === 'client' ? 'clients' : 'companies') : page;
    const body = ({ home: () => this.home(), companies: () => this.companies(), co: () => this.company(p[1], p[2], p[3]), users: () => this.users(), clients: () => this.clientsAll(), payments: () => this.payments(), activity: () => this.activity(), plans: () => this.plans(), settings: () => this.settings(), log: () => this.ownerLog() })[page];
    if (SC_CTL) return html`${pageHead(html`${(tabs.find((t) => t[0] === cur) || ['', 'Company'])[1]}`, '', html`${btn('New company', 'sc:new', { cls: 'primary', icon: 'plus' })}${btn('Refresh', 'sc:reload', { cls: 'ghost', icon: 'timer' })}`)}${body ? body() : emptyState('Page not found', '')}`;
    return html`${pageHead(html`${icon('server')} SaaS Control`, 'AuraXperts owner area: every company, employee, subscription and activity. Only you can see this page.',
      html`${btn('New company', 'sc:new', { cls: 'primary', icon: 'plus' })}${btn('Refresh', 'sc:reload', { cls: 'ghost', icon: 'timer' })}${btn('Lock', 'sc:lock', { cls: 'ghost', icon: 'lock', title: 'Lock SaaS Control' })}`)}
      <nav class="tabs sc-tabs">${tabs.map(([k, l, ic]) => html`<a class="tab ${cur === k ? 'on' : ''}" href="#/saasctl${k === 'home' ? '' : '/' + k}">${icon(ic)} ${l}${k === 'payments' && pend ? html` <span class="cnt sc-hot">${pend}</span>` : ''}</a>`)}</nav>
      ${SC_CTL || SaaS.platformOwner() ? '' : html`<div class="note warn sc-ownnote">${icon('server')}<span>This company (<b>${this.me()}</b>) is not marked as AuraXperts' own company yet, so SaaS Control is not in its sidebar and it still has a plan. ${btn('Make it the owner company', 'sc:owner', { cls: 'sm primary', id: this.me(), extra: 'data-on="1"' })}</span></div>`}
      ${body ? body() : emptyState('Page not found', '')}`;
  },
  unlock() {
    return html`<div class="sc-unlock card"><div class="sc-lockic">${icon('server')}</div><h2>SaaS Control</h2><p class="muted">AuraXperts owner area, separate from every company's CRM. Enter the owner password (SAAS_ADMIN_PASSWORD) to continue.</p>
      <form id="sc-unlock" novalidate class="grid-form"><label class="fld full"><span>Owner password</span><input type="password" name="pw" autocomplete="current-password" required autofocus></label><p class="err full" data-e></p><button class="btn primary block full" type="submit">${icon('lock')} Unlock</button></form></div>`;
  },
  mount(main, p) {
    const f = main.querySelector('#sc-unlock');
    if (f) {
      bindPwToggle(main);
      f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector('button[type=submit]'); b.disabled = true; try { const j = await SaaS.call({ action: 'adm_login', password: f.pw.value, from: SC_CTL ? 'control' : 'crm' }); this.tok = j.token; sessionStorage.setItem('ax_ctl', j.token); if (Auth.user) Auth.audit('saas_unlock', 'settings', 'Unlocked SaaS Control'); Router.refresh(); } catch (x) { f.querySelector('[data-e]').textContent = x.message; b.disabled = false; } };
      return;
    }
    const on = (sel, ev, fn) => { const el = main.querySelector(sel); if (el) el[ev] = fn; };
    on('#sc-q', 'oninput', (e) => { this.st.q = e.target.value; Router.refresh(); });
    on('#sc-fs', 'onchange', (e) => { this.st.fs = e.target.value; Router.refresh(); });
    on('#sc-fp', 'onchange', (e) => { this.st.fp = e.target.value; Router.refresh(); });
    on('#sc-at', 'onchange', (e) => { this.st.at = e.target.value; Router.refresh(); });
    on('#sc-aq', 'oninput', (e) => { this.st.aq = e.target.value; Router.refresh(); });
    on('#sc-cat', 'onchange', (e) => { this.st.cat = e.target.value; Router.refresh(); });
    on('#sc-cuser', 'onchange', (e) => { this.st.cuser = e.target.value; Router.refresh(); });
    on('#sc-cq', 'oninput', (e) => { this.st.cq = e.target.value; Router.refresh(); });
    const sf = main.querySelector('#sc-sub'); if (sf) this.bindSub(sf, p[1]);
    const pf = main.querySelector('#sc-plans'); if (pf) this.bindPlans(main);
    const gf = main.querySelector('#sc-set'); if (gf) this.bindSettings(gf);
  },

  /* ---------------- dashboard ---------------- */
  home() {
    const o = this.need('home', { action: 'adm_overview' }); if (!o) return this.load(); if (o.error) return this.err(o);
    const k = (label, val, ic, href, tone = '', sub = '') => html`<a class="kpi ${tone}" href="${href}"><span class="kpi-ic">${icon(ic)}</span><small>${label}</small><b>${val}</b>${sub ? html`<span class="kpi-foot"><em>${sub}</em></span>` : ''}</a>`;
    const cos = '#/saasctl/companies';
    return html`<div class="kpis">${k('Companies', o.total, 'clients', cos)}${k('Active (paid)', o.active, 'check', cos, '', 'paying customers')}${k('On free trial', o.trial, 'timer', cos)}${k('Ending in 7 days', o.expiring.length, 'calendar', cos, o.expiring.length ? 'warn' : '')}${k('Expired · suspended', `${o.expired} · ${o.suspended}`, 'lock', cos, o.expired + o.suspended ? 'amber' : '')}${k('Payments to verify', o.pending, 'invoices', '#/saasctl/payments', o.pending ? 'warn' : '')}</div>
      <div class="kpis">${k('Monthly recurring revenue', this.money(o.mrr), 'reports', cos, '', 'MRR from active plans')}${k('Revenue this month', this.money(o.revenueMonth), 'invoices', '#/saasctl/payments')}${k('Total revenue', this.money(o.revenueAll), 'invoices', '#/saasctl/payments')}${k('Starts later', o.scheduled || 0, 'calendar', cos)}</div>
      <div class="sc-grid">
        <div class="card"><div class="card-h"><h3>Ending soon</h3><span class="muted sm">trial or plan ends within 7 days</span></div>${this.tbl(['Company', 'Plan', 'Ends', ''], o.expiring.map((x) => html`<tr><td><a href="#/saasctl/co/${x.id}"><b>${x.name}</b></a><div class="muted sm">${x.id}</div></td><td>${x.planName} ${SaaS.statusBadge(x.status)}</td><td>${this.date(x.end)}<div class="muted sm">${x.daysLeft} day${x.daysLeft === 1 ? '' : 's'} left</div></td><td class="r">${btn('+30 days', 'sc:extend', { cls: 'sm', id: x.id, extra: 'data-days="30"' })}</td></tr>`), 'No subscription ends in the next 7 days.')}</div>
        <div class="card"><div class="card-h"><h3>New companies</h3><span class="muted sm">last 6 months</span></div>${Charts.bars(o.signups.map((m) => ({ label: MONTHS[+m.k.slice(5) - 1], value: m.n, tip: `${m.n} new` })), { h: 210 })}</div>
        <div class="card"><div class="card-h"><h3>Latest activity</h3><a class="sm" href="#/saasctl/activity">All activity →</a></div>${this.feed(o.feed, true)}</div>
        <div class="card"><div class="card-h"><h3>Latest payments</h3><a class="sm" href="#/saasctl/payments">Payments →</a></div>${this.tbl(['Company', 'Amount', 'Status'], o.recent.map((x) => html`<tr><td><a href="#/saasctl/co/${x.co}"><b>${x.company}</b></a><div class="muted sm">${x.planName} · ${x.cycle} · ${this.date(x.at)}</div></td><td>${this.money(x.paid)}</td><td>${this.payBadge(x.status)}</td></tr>`), 'No payments yet.')}</div>
      </div>${o.mail ? '' : html`<div class="note warn">${icon('mail')} E-mail is not set up on the server (MAIL_* variables), so reminders and receipts are not e-mailed.</div>`}`;
  },
  feed(list, withCo) {
    if (!list || !list.length) return html`<p class="muted">No activity yet.</p>`;
    return html`<ul class="sc-feed">${list.map((a) => { const t = SC_TYPES[a.type] || [a.type, 'grey']; return html`<li><span class="sc-dot b-${t[1]}"></span><div><div>${withCo ? html`<a href="#/saasctl/co/${a.co}"><b>${a.co}</b></a> · ` : ''}${a.text}</div><div class="muted sm">${badge(t[0], t[1])} ${this.when(a.at)}</div></div></li>`; })}</ul>`;
  },
  payBadge(s) { return badge(({ pending: 'To verify', approved: 'Approved', rejected: 'Rejected' })[s] || s, ({ pending: 'amber', approved: 'green', rejected: 'red' })[s] || 'grey'); },

  /* ---------------- companies ---------------- */
  companies() {
    const j = this.need('cos', { action: 'adm_companies' }); if (!j) return this.load(); if (j.error) return this.err(j);
    const q = this.st.q.toLowerCase();
    const rows = j.companies.filter((c) => (!q || [c.id, c.name, c.email, c.phone, c.note].join(' ').toLowerCase().includes(q)) && (!this.st.fp || c.sub.plan === this.st.fp) && (!this.st.fs || (this.st.fs === 'legacy' ? c.sub.legacy && !c.owner : this.st.fs === 'ending' ? c.sub.daysLeft !== null && c.sub.daysLeft <= 7 && ['trial', 'active', 'past_due'].includes(c.sub.status) : c.sub.status === this.st.fs && !c.sub.legacy)));
    const opt = (v, l, cur) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
    return html`<div class="card"><div class="sc-filters"><input type="search" id="sc-q" placeholder="Search name, username, e-mail, phone, note" value="${this.st.q}">
        <select id="sc-fs">${[['', 'All statuses'], ['active', 'Active (paid)'], ['trial', 'Free trial'], ['ending', 'Ending in 7 days'], ['scheduled', 'Starts later'], ['past_due', 'Payment due'], ['expired', 'Expired'], ['suspended', 'Suspended'], ['legacy', 'Lifetime (old accounts)']].map(([v, l]) => opt(v, l, this.st.fs))}</select>
        <select id="sc-fp">${opt('', 'All plans', this.st.fp)}${j.plans.map((x) => opt(x.id, x.name, this.st.fp))}</select>
        <span class="grow"></span><span class="muted sm">${rows.length} of ${j.companies.length}</span>${btn('Export CSV', 'sc:csv', { cls: 'sm ghost', icon: 'download' })}</div>
      ${this.tbl(['Company', 'Plan', 'Status', 'Start', 'Ends', 'Employees', 'Clients', 'Storage', 'Last active'], rows.map((c) => { const end = this.end(c.sub); return html`<tr class="sc-row" data-act="nav" data-href="#/saasctl/co/${c.id}"><td><b>${c.name}</b><div class="muted sm">${c.id}${c.email ? ' · ' + c.email : ''}${c.phone ? ' · ' + c.phone : ''}</div></td><td>${c.sub.planName}${c.sub.cycle ? html`<div class="muted sm">${c.sub.cycle}</div>` : ''}</td><td>${this.badge(c.sub.status, c.sub.legacy, c.owner)}</td><td>${c.sub.start ? this.date(c.sub.start) : this.date(c.created)}</td><td>${end ? html`${this.date(end)}<div class="muted sm">${c.sub.daysLeft} day${c.sub.daysLeft === 1 ? '' : 's'} left</div>` : html`<span class="muted">—</span>`}</td><td>${c.users}${c.sub.limits.users ? html`<span class="muted"> / ${c.sub.limits.users}</span>` : ''}</td><td>${c.clients}${c.sub.limits.clients ? html`<span class="muted"> / ${c.sub.limits.clients}</span>` : ''}</td><td>${SaaS.size(c.storage)}</td><td>${this.when(Math.max(c.lastSave || 0, c.lastLogin || 0))}</td></tr>`; }), 'No company matches.')}</div>`;
  },

  /* ---------------- one company ---------------- */
  company(id, tab, sub) {
    const c = this.need('co:' + id, { action: 'adm_company', id }); if (!c) return this.load(); if (c.error) return this.err(c);
    tab = tab || 'overview'; const s = c.sub; const end = this.end(s);
    const tabs = [['overview', 'Overview'], ['subscription', 'Subscription'], ['employees', 'Employees', c.users.length], ['clients', 'Clients', c.counts.clients], ['records', 'All records'], ['activity', 'Activity'], ['payments', 'Payments', c.payments.length], ['data', 'Data']];
    const susp = (c.raw && c.raw.status) === 'suspended';
    return html`<div class="card sc-cohead"><div class="sc-coav">${avatar(c.name, '', 52)}</div><div class="grow"><h2>${c.name} ${this.badge(s.status, s.legacy, c.owner)}</h2>
        <p class="muted">${c.id} · ${s.planName}${end ? html` · ${s.status === 'scheduled' ? 'starts' : 'ends'} ${this.date(end)} (${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'})` : ''} · joined ${this.date(c.created)} · last active ${this.when(Math.max(c.lastSave || 0, c.lastLogin || 0))}</p></div>
        <div class="sc-coact">${c.owner ? '' : (susp ? btn('Resume', 'sc:resume', { cls: 'primary sm', id: c.id, icon: 'check' }) : btn('Suspend', 'sc:suspend', { cls: 'danger sm', id: c.id, icon: 'lock' }))}${btn(c.owner ? 'Remove owner' : 'Make owner company', 'sc:owner', { cls: 'sm ghost', id: c.id, icon: 'server', extra: c.owner ? '' : 'data-on="1"', title: 'AuraXperts\' own company: no plan, never expires' })}${btn('Company password', 'sc:copw', { cls: 'sm', id: c.id, icon: 'key' })}${btn('Export data', 'sc:export', { cls: 'sm ghost', id: c.id, icon: 'download' })}${c.owner ? '' : btn('', 'sc:delete', { cls: 'sm ghost', id: c.id, icon: 'trash', title: 'Delete company' })}</div></div>
      <nav class="tabs">${tabs.map(([k, l, n]) => html`<a class="tab ${tab === k ? 'on' : ''}" href="#/saasctl/co/${c.id}/${k}">${l}${n !== undefined ? html` <span class="cnt">${n}</span>` : ''}</a>`)}</nav>
      ${this['co_' + tab] ? this['co_' + tab](c, sub) : ''}`;
  },
  co_overview(c) {
    const s = c.sub; const pr = c.profile;
    const bar = (label, used, lim, fmt = (x) => Number(x).toLocaleString('en-US')) => { const pct = lim ? Math.min(100, Math.round((used / lim) * 100)) : 0; return html`<div class="saas-use"><div class="row-between"><span>${label}</span><b>${fmt(used)} <span class="muted">/ ${lim ? fmt(lim) : 'Unlimited'}</span></b></div>${lim ? progress(pct, pct >= 90 ? 'red' : pct >= 75 ? 'amber' : '') : html`<div class="prog"><i style="width:100%;opacity:.25"></i></div>`}</div>`; };
    return html`<div class="sc-grid">
      <div class="card"><div class="card-h"><h3>Company profile</h3></div>${kv([['Company name', pr.name], ['Contact person', pr.contact], ['E-mail', pr.email ? html`<a href="mailto:${pr.email}">${pr.email}</a>` : ''], ['Phone', pr.phone ? html`<a href="tel:${pr.phone}">${pr.phone}</a>` : ''], ['Website', pr.website], ['Address', pr.address], ['Country', pr.country], ['Industry', pr.industry], ['Tax no.', pr.ntn], ['Currency', pr.currency], ['Setup finished', c.setupDone ? 'Yes' : html`<span class="muted">Not yet: the company has not finished the first-run setup</span>`]])}</div>
      <div class="card"><div class="card-h"><h3>Subscription</h3>${btn('Change', 'nav', { cls: 'sm', extra: `data-href="#/saasctl/co/${c.id}/subscription"` })}</div>${kv([['Plan', s.planName], ['Status', this.badge(s.status, s.legacy, c.owner)], ['Billing', s.cycle ? (s.cycle === 'yearly' ? 'Yearly' : 'Monthly') : '—'], ['Start date', this.date(s.start)], [s.status === 'trial' ? 'Trial ends' : 'End date', this.date(s.status === 'trial' ? s.trialEnds : s.periodEnd)], ['Days left', s.daysLeft === null ? '—' : s.daysLeft], ['At the end', s.legacy ? '—' : s.endAction === 'block' ? 'Block sign-in (suspend)' : 'Read-only'], ['Grace days', s.legacy ? '—' : s.grace], ['Company sign-ins', `${c.logins || 0} · last ${c.lastLogin ? fmtDateTime(new Date(c.lastLogin)) : 'never'}`]])}</div>
      <div class="card"><div class="card-h"><h3>Usage</h3></div>${bar('Employees', c.counts.users, s.limits.users)}${bar('Clients', c.counts.clients, s.limits.clients)}${bar('File storage', c.storage, s.limits.storageMB * 1048576, SaaS.size)}</div>
      <div class="card"><div class="card-h"><h3>Private note</h3><span class="muted sm">only AuraXperts sees this</span></div><textarea id="sc-note" rows="5" class="sc-note" placeholder="e.g. Paid by cheque, contact Mr. Ali for renewals">${c.note}</textarea><div class="r">${btn('Save note', 'sc:note', { cls: 'sm primary', id: c.id })}</div></div>
    </div>`;
  },
  co_subscription(c) {
    const r = c.raw || {}; const s = c.sub;
    if (c.owner) return html`<div class="card"><p>This is AuraXperts' own company. It never expires and has every feature.</p></div>`;
    const plans = (this.c.cos && this.c.cos.plans) || (c.plans || []);
    const days = r.days || (r.periodEnd && r.start ? Math.round((r.periodEnd + 1000 - r.start) / SC_DAY) : 30);
    const st = r.status || (s.legacy ? 'active' : s.status);
    const opt = (v, l, cur) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
    return html`<div class="sc-grid"><form class="card" id="sc-sub" novalidate><div class="card-h"><h3>Subscription settings</h3>${this.badge(s.status, s.legacy)}</div>
      <div class="grid-form">
        <label class="fld"><span>Plan</span><select name="plan">${plans.map((p) => opt(p.id, p.name, s.plan))}</select></label>
        <label class="fld"><span>Status</span><select name="status">${opt('active', 'Active (paid)', st)}${opt('trial', 'Free trial', st)}${opt('suspended', 'Suspended (blocked now)', st)}${opt('cancelled', 'Cancelled (read-only now)', st)}</select></label>
        <label class="fld"><span>Billing</span><select name="cycle">${opt('monthly', 'Monthly', r.cycle || 'monthly')}${opt('yearly', 'Yearly', r.cycle)}</select></label>
        <label class="fld" data-only="trial"><span>Trial ends</span><input type="date" name="trialEnds" value="${this.d8(r.trialEnds)}"></label>
        <label class="fld" data-only="paid"><span>Start date</span><input type="date" name="start" value="${this.d8(r.start || r.paidAt || Date.now())}"><small class="help">The day the subscription starts. A future date keeps the CRM read-only until then.</small></label>
        <label class="fld" data-only="paid"><span>Duration (days)</span><input type="number" name="days" min="1" max="3660" value="${days}"><div class="sc-presets">${[[30, '1 month'], [90, '3 months'], [180, '6 months'], [365, '1 year']].map(([d, l]) => html`<button type="button" class="btn sm ghost" data-days="${d}">${l}</button>`)}</div></label>
        <div class="fld full sc-endbox" data-only="paid"><span>Ends on</span><b data-endtxt></b></div>
        <div class="fld full"><span>When it ends</span><label class="chk"><input type="radio" name="endAction" value="readonly" ${s.endAction !== 'block' ? 'checked' : ''}> Make the CRM read-only (they can still see and export their data)</label><label class="chk"><input type="radio" name="endAction" value="block" ${s.endAction === 'block' ? 'checked' : ''}> Stop the account completely (sign-in blocked until renewed)</label></div>
        <label class="fld"><span>Grace days after the end</span><input type="number" name="grace" min="0" max="60" value="${r.grace ?? ''}" placeholder="platform default (${(this.c.cfg && this.c.cfg.cfg && this.c.cfg.cfg.graceDays) ?? 'settings'})"><small class="help">0 = stops on the end date exactly.</small></label>
      </div><p class="err" data-e></p><div class="r">${btn('Save subscription', 'sc:subsave', { cls: 'primary', id: c.id, icon: 'check' })}</div></form>
      <div class="card"><div class="card-h"><h3>Quick actions</h3></div><p class="muted sm">Adds days to the current end date (or to today if it has already ended).</p><div class="sc-presets">${[[7, '+7 days'], [30, '+30 days'], [90, '+3 months'], [365, '+1 year']].map(([d, l]) => btn(l, 'sc:extend', { cls: 'sm', id: c.id, extra: `data-days="${d}"` }))}</div>
        <hr><h4>How it works</h4><ul class="sc-help"><li>The subscription runs from the <b>start date</b> for the number of <b>days</b> you set.</li><li>On the end date it stops by itself: read-only, or fully blocked if you chose that.</li><li>The company gets an e-mail 7 days and 1 day before the end, and when it stops.</li><li>Approving a payment in Payments extends it automatically by a month or a year.</li></ul></div></div>`;
  },
  bindSub(f) {
    const up = () => {
      const st = f.status.value; const trial = st === 'trial';
      f.querySelectorAll('[data-only]').forEach((x) => { x.style.display = (x.dataset.only === 'trial') === trial ? '' : 'none'; });
      const s = this.ms(f.start.value); const d = +f.days.value || 0;
      f.querySelector('[data-endtxt]').textContent = s && d ? `${fmtDate(new Date(s + d * SC_DAY - 1000))} (${d} days)` : '—';
    };
    f.status.onchange = up; f.start.oninput = up; f.days.oninput = up;
    f.querySelectorAll('[data-days]').forEach((b) => { b.onclick = () => { f.days.value = b.dataset.days; up(); }; });
    up();
  },
  co_employees(c) {
    return html`<div class="card"><div class="card-h"><h3>Employees of ${c.name}</h3><span class="muted sm">every user account inside this company's CRM</span></div>
      ${this.tbl(['Employee', 'Role', 'Contact', 'Status', '2FA', 'Last sign-in', ''], c.users.map((u) => html`<tr class="sc-row" data-act="nav" data-href="#/saasctl/co/${c.id}/user/${u.id}"><td>${avatar(u.name, '', 30)} <b>${u.name}</b><div class="muted sm">${u.username}${u.code ? ' · ' + u.code : ''}</div></td><td>${u.role}</td><td>${u.email || html`<span class="muted">—</span>`}${u.phone ? html`<div class="muted sm">${u.phone}</div>` : ''}</td><td>${badge(u.status, statusTone(u.status))}${u.mustChange ? html`<div class="muted sm">must change password</div>` : ''}</td><td>${u.twofa ? badge('On', 'green') : html`<span class="muted">Off</span>`}</td><td>${u.lastLogin ? this.when(u.lastLogin) : html`<span class="muted">never</span>`}</td>
        <td class="r sc-nowrap">${u.status === 'locked' ? btn('Unlock', 'sc:user', { cls: 'sm', id: c.id, extra: `data-uid="${u.id}" data-op="unlock"` }) : btn('Lock', 'sc:user', { cls: 'sm ghost', id: c.id, extra: `data-uid="${u.id}" data-op="lock"` })}${btn('Reset password', 'sc:userpw', { cls: 'sm ghost', id: c.id, extra: `data-uid="${u.id}"` })}${u.twofa ? btn('2FA off', 'sc:user', { cls: 'sm ghost', id: c.id, extra: `data-uid="${u.id}" data-op="2fa_off"` }) : ''}</td></tr>`), c.setupDone ? 'No employees.' : 'No employees yet: the company has not finished the first-run setup.')}
      <p class="muted sm">Changes are saved into the company's CRM at once and written to its Audit Log as "AuraXperts support".</p></div>`;
  },
  co_activity(c) {
    const server = c.activity.map((a) => ({ at: a.at, who: 'Company', kind: 'server', type: a.type, text: a.text }));
    const crm = c.audit.map((a) => ({ at: new Date(a.at).getTime(), who: a.user, kind: 'crm', type: a.action, text: a.summary, module: a.module }));
    const users = [...new Set(crm.map((x) => x.who))].sort();
    const q = this.st.cq.toLowerCase();
    const list = [...server, ...crm].filter((x) => (this.st.cat === 'all' || x.kind === this.st.cat) && (!this.st.cuser || x.who === this.st.cuser) && (!q || `${x.who} ${x.type} ${x.text} ${x.module || ''}`.toLowerCase().includes(q))).sort((a, b) => b.at - a.at).slice(0, 400);
    const opt = (v, l, cur) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
    return html`<div class="card"><div class="sc-filters"><select id="sc-cat">${opt('all', 'All activity', this.st.cat)}${opt('crm', 'Employee actions (inside the CRM)', this.st.cat)}${opt('server', 'Account events (sign-ins, payments, blocks)', this.st.cat)}</select>
        <select id="sc-cuser">${opt('', 'All employees', this.st.cuser)}${users.map((u) => opt(u, u, this.st.cuser))}</select><input type="search" id="sc-cq" placeholder="Search activity" value="${this.st.cq}"><span class="grow"></span><span class="muted sm">${list.length} shown</span></div>
      ${this.tbl(['When', 'Who', 'What', 'Details'], list.map((x) => { const t = x.kind === 'server' ? (SC_TYPES[x.type] || [x.type, 'grey']) : [x.type.replace(/_/g, ' '), 'grey']; return html`<tr><td class="sc-nowrap">${fmtDateTime(new Date(x.at))}<div class="muted sm">${timeAgo(new Date(x.at))}</div></td><td>${x.kind === 'server' ? html`<span class="muted">${x.who}</span>` : html`<b>${x.who}</b>`}</td><td>${badge(t[0], t[1])}${x.module ? html`<div class="muted sm">${x.module}</div>` : ''}</td><td>${x.text}</td></tr>`; }), 'No activity recorded yet.')}</div>`;
  },
  co_payments(c) { return html`<div class="card">${this.payTable(c.payments, false)}</div>`; },
  co_data(c) {
    const n = c.counts; const items = [['Employees', n.users, 'team'], ['Clients', n.clients, 'clients'], ['Tasks', n.tasks, 'tasks'], ['Projects', n.projects, 'projects'], ['Invoices', n.invoices, 'invoices'], ['Payments received', n.payments, 'invoices'], ['Expenses', n.expenses, 'reports'], ['Vendors', n.vendors, 'team'], ['Vendor bills', n.bills, 'invoices'], ['Documents', n.documents, 'documents'], ['Saved logins (vault)', n.credentials, 'vault'], ['Deadlines', n.deadlines, 'calendar']];
    return html`<div class="kpis">${items.map(([l, v, ic]) => html`<div class="kpi"><span class="kpi-ic">${icon(ic)}</span><small>${l}</small><b>${v}</b></div>`)}</div>
      <div class="card">${kv([['File storage used', SaaS.size(c.storage)], ['Data version', c.version], ['Last saved', c.lastSave ? fmtDateTime(new Date(c.lastSave)) : '—']])}<p class="muted sm">Vault passwords stay encrypted with the company's own PIN: AuraXperts cannot read them.</p>${btn('Download full data (JSON)', 'sc:export', { cls: 'primary', id: c.id, icon: 'download' })}</div>`;
  },

  /* ---------------- payments ---------------- */
  payments() {
    const j = this.need('pays', { action: 'adm_payments' }); if (!j) return this.load(); if (j.error) return this.err(j);
    const t = this.st.ptab; const n = (k) => (k === 'all' ? j.payments.length : j.payments.filter((p) => p.status === k).length);
    return html`<div class="tabs">${[['pending', 'To verify'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']].map(([k, l]) => html`<button type="button" class="tab ${t === k ? 'on' : ''}" data-act="sc:ptab" data-id="${k}">${l} <span class="cnt">${n(k)}</span></button>`)}</div>
      <div class="card">${this.payTable(j.payments.filter((p) => t === 'all' || p.status === t), true)}</div>`;
  },
  payTable(list, withCo) {
    const m = { bank: 'Bank transfer', jazzcash: 'JazzCash', easypaisa: 'Easypaisa' };
    return this.tbl(['Date', withCo ? 'Company' : '', 'Plan', 'Amount', 'Method · reference', 'Status', ''].filter(Boolean), list.map((p) => html`<tr><td>${this.date(p.at)}</td>${withCo ? html`<td><a href="#/saasctl/co/${p.co}"><b>${p.company}</b></a><div class="muted sm">${p.co}${p.payer ? ' · paid by ' + p.payer : ''}</div></td>` : ''}<td>${p.planName} · ${p.cycle}</td><td><b>${this.money(p.paid)}</b>${p.paid !== p.amount ? html`<div class="muted sm">price ${this.money(p.amount)}</div>` : ''}</td><td>${m[p.method] || 'Other'}<div class="muted sm">${p.ref}</div>${p.note ? html`<div class="muted sm">${p.note}</div>` : ''}</td><td>${this.payBadge(p.status)}${p.receipt ? html`<div class="muted sm">${p.receipt}</div>` : ''}${p.reason ? html`<div class="muted sm">${p.reason}</div>` : ''}</td>
      <td class="r sc-nowrap">${p.hasProof || p.proof ? btn('Screenshot', 'sc:proof', { cls: 'sm ghost', id: p.id, icon: 'eye' }) : ''}${p.status === 'pending' ? html`${btn('Approve', 'sc:approve', { cls: 'sm primary', id: p.id })}${btn('Reject', 'sc:reject', { cls: 'sm danger', id: p.id })}` : ''}</td></tr>`), 'No payments here.');
  },

  /* ---------------- activity (all companies) ---------------- */
  activity() {
    const j = this.need('feed', { action: 'adm_activity' }); if (!j) return this.load(); if (j.error) return this.err(j);
    const q = this.st.aq.toLowerCase(); const list = j.feed.filter((a) => (!this.st.at || a.type === this.st.at) && (!q || `${a.co} ${a.text}`.toLowerCase().includes(q)));
    return html`<div class="card"><div class="sc-filters"><select id="sc-at"><option value="">All events</option>${Object.entries(SC_TYPES).map(([k, [l]]) => html`<option value="${k}" ${this.st.at === k ? 'selected' : ''}>${l}</option>`)}</select><input type="search" id="sc-aq" placeholder="Search company or text" value="${this.st.aq}"><span class="grow"></span><span class="muted sm">${list.length} events (latest 600)</span></div>
      ${this.tbl(['When', 'Company', 'Event', 'Details'], list.map((a) => { const t = SC_TYPES[a.type] || [a.type, 'grey']; return html`<tr><td class="sc-nowrap">${fmtDateTime(new Date(a.at))}<div class="muted sm">${timeAgo(new Date(a.at))}</div></td><td><a href="#/saasctl/co/${a.co}"><b>${a.co}</b></a></td><td>${badge(t[0], t[1])}</td><td>${a.text}</td></tr>`; }), 'No activity yet.')}
      <p class="muted sm">For what each employee did inside a company's CRM, open the company › Activity.</p></div>`;
  },

  /* ---------------- plans ---------------- */
  plans() {
    const j = this.need('cfg', { action: 'adm_cfg_get' }); if (!j) return this.load(); if (j.error) return this.err(j);
    const c = this.draft || (this.draft = JSON.parse(JSON.stringify(j.cfg)));
    const card = (p, i) => html`<div class="card sc-plan" data-i="${i}"><div class="card-h"><h3>${p.name || 'Plan'}</h3>${btn('Remove', 'sc:planrm', { cls: 'sm ghost', id: String(i), icon: 'trash' })}</div>
      <div class="grid-form"><label class="fld"><span>Plan ID</span><input name="id" value="${p.id}"></label><label class="fld"><span>Name</span><input name="name" value="${p.name}"></label>
      <label class="fld full"><span>Short description</span><input name="tagline" value="${p.tagline}"></label>
      <label class="fld"><span>Price / month</span><input type="number" name="monthly" value="${p.monthly}"></label><label class="fld"><span>Price / year</span><input type="number" name="yearly" value="${p.yearly}"></label>
      <label class="fld"><span>Employees (0 = unlimited)</span><input type="number" name="users" value="${p.users}"></label><label class="fld"><span>Clients (0 = unlimited)</span><input type="number" name="clients" value="${p.clients}"></label>
      <label class="fld"><span>Storage MB (0 = unlimited)</span><input type="number" name="storageMB" value="${p.storageMB}"></label><div class="fld"><label class="chk"><input type="checkbox" name="popular" ${p.popular ? 'checked' : ''}> "Most popular"</label><label class="chk"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}> Show to customers</label></div></div>
      <p class="muted sm">Premium features in this plan</p><div class="sc-feats">${j.features.map((f) => html`<label class="chk"><input type="checkbox" data-f="${f.k}" ${(p.features || []).includes(f.k) ? 'checked' : ''}> ${f.l}</label>`)}</div></div>`;
    return html`<div id="sc-plans"><div class="card"><div class="grid-form"><label class="fld"><span>Currency</span><input id="sc-cur" value="${c.currency}"></label><label class="fld"><span>Free trial (days)</span><input type="number" id="sc-td" value="${c.trialDays}"></label><label class="fld"><span>Trial gives the plan</span><select id="sc-tp">${c.plans.map((p) => html`<option value="${p.id}" ${c.trialPlan === p.id ? 'selected' : ''}>${p.name}</option>`)}</select></label><label class="fld"><span>Grace days after a plan ends</span><input type="number" id="sc-gd" value="${c.graceDays}"></label></div>
      <p class="muted sm">These plans show on the website, in every company's Subscription page, and decide each company's limits and features.</p></div>
      <div class="sc-plans">${c.plans.map(card)}</div><div class="sc-bar">${btn('Add plan', 'sc:planadd', { cls: 'ghost', icon: 'plus' })}<span class="grow"></span>${btn('Discard changes', 'sc:plandiscard', { cls: 'ghost' })}${btn('Save plans', 'sc:plansave', { cls: 'primary', icon: 'check' })}</div></div>`;
  },
  readPlans(main) {
    const c = this.draft; const v = (el, n) => el.querySelector(`[name=${n}]`);
    c.plans = [...main.querySelectorAll('.sc-plan')].map((el) => ({ id: v(el, 'id').value, name: v(el, 'name').value, tagline: v(el, 'tagline').value, monthly: +v(el, 'monthly').value, yearly: +v(el, 'yearly').value, users: +v(el, 'users').value, clients: +v(el, 'clients').value, storageMB: +v(el, 'storageMB').value, popular: v(el, 'popular').checked, active: v(el, 'active').checked, features: [...el.querySelectorAll('[data-f]:checked')].map((x) => x.dataset.f) }));
    Object.assign(c, { currency: main.querySelector('#sc-cur').value, trialDays: +main.querySelector('#sc-td').value, trialPlan: main.querySelector('#sc-tp').value, graceDays: +main.querySelector('#sc-gd').value });
    return c;
  },
  bindPlans(main) { main.querySelectorAll('#sc-plans input, #sc-plans select').forEach((el) => { el.addEventListener('change', () => this.readPlans(main)); }); },

  /* ---------------- settings ---------------- */
  settings() {
    const j = this.need('cfg', { action: 'adm_cfg_get' }); if (!j) return this.load(); if (j.error) return this.err(j);
    const c = j.cfg; const p = c.payment, s = c.support, a = c.announcement;
    const f = (n, l, v, full, ph = '') => html`<label class="fld ${full ? 'full' : ''}"><span>${l}</span><input name="${n}" value="${v}" placeholder="${ph}"></label>`;
    return html`<form id="sc-set" novalidate>${j.mail ? html`<div class="note ok">${icon('mail')} E-mail is connected: companies get payment, receipt and renewal e-mails from AuraXperts.</div>` : html`<div class="note warn">${icon('mail')} E-mail is not set up yet (MAIL_* variables in Vercel).</div>`}
      <div class="card"><div class="card-h"><h3>How customers pay you</h3></div><div class="grid-form">${f('bankTitle', 'Account title', p.bankTitle)}${f('bankName', 'Bank', p.bankName)}${f('bankAccount', 'Account number', p.bankAccount)}${f('iban', 'IBAN', p.iban)}${f('jazzcash', 'JazzCash number + name', p.jazzcash)}${f('easypaisa', 'Easypaisa number + name', p.easypaisa)}<label class="fld full"><span>Instructions shown with the payment form</span><textarea name="pnote" rows="2">${p.note}</textarea></label></div></div>
      <div class="card"><div class="card-h"><h3>Support contacts</h3><span class="muted sm">website footer + every company's Subscription page</span></div><div class="grid-form">${f('semail', 'Support e-mail', s.email)}${f('sphone', 'Phone', s.phone)}${f('swa', 'WhatsApp number', s.whatsapp)}${f('shours', 'Support hours', s.hours)}</div></div>
      <div class="card"><div class="card-h"><h3>Announcement in every company's CRM</h3></div><label class="chk"><input type="checkbox" name="aon" ${a.on ? 'checked' : ''}> Show this message at the top of every company's CRM</label><div class="grid-form">${f('atext', 'Message', a.text, true, 'e.g. New feature: project templates are now available!')}<label class="fld"><span>Style</span><select name="alvl">${[['info', 'Information (blue)'], ['warn', 'Warning (amber)'], ['ok', 'Good news (green)']].map(([k, l]) => html`<option value="${k}" ${a.level === k ? 'selected' : ''}>${l}</option>`)}</select></label></div></div>
      <div class="sc-bar"><span class="grow"></span>${btn('Save settings', 'sc:setsave', { cls: 'primary', icon: 'check' })}</div></form>${this.ownersCard()}`;
  },
  bindSettings() {},
  ownersCard() {
    const o = this.need('owners', { action: 'adm_owners' }); if (!o) return ''; if (o.error) return this.err(o);
    const all = [...new Set([...o.env, ...o.saved])];
    return html`<div class="card"><div class="card-h"><h3>AuraXperts owner companies</h3><span class="muted sm">AuraXperts' own companies: no plan, no Subscription page, never expire</span></div>
      ${this.tbl(['Company username', 'Set in', ''], all.map((id) => html`<tr><td><a href="#/saasctl/co/${id}"><b>${id}</b></a>${id === this.me() ? html` <span class="muted sm">(this company)</span>` : ''}</td><td>${o.env.includes(id) ? 'Vercel (SAAS_OWNER_COMPANY)' : 'SaaS Control'}</td><td class="r">${o.env.includes(id) ? '' : btn('Remove', 'sc:owner', { cls: 'sm ghost', id })}</td></tr>`), 'No owner company yet.')}
      <div class="sc-filters" style="margin-top:12px"><input id="sc-ownid" placeholder="Company username, e.g. auraxperts" value="${all.includes(this.me()) ? '' : this.me()}">${btn('Make owner company', 'sc:ownadd', { cls: 'sm primary' })}</div></div>`;
  },

  /* ---------------- owner log ---------------- */
  ownerLog() {
    const j = this.need('olog', { action: 'adm_ownerlog' }); if (!j) return this.load(); if (j.error) return this.err(j);
    return html`<div class="card"><div class="card-h"><h3>Owner log</h3><span class="muted sm">every change made by AuraXperts (latest 500)</span></div>${this.tbl(['When', 'Company', 'Change'], j.log.map((x) => html`<tr><td class="sc-nowrap">${fmtDateTime(new Date(x.at))}</td><td>${x.co ? html`<a href="#/saasctl/co/${x.co}">${x.co}</a>` : html`<span class="muted">platform</span>`}</td><td>${x.text}</td></tr>`), 'Nothing yet.')}</div>`;
  },

  /* ---------------- dialogs ---------------- */
  newCompany() {
    const cfg = this.c.cfg && this.c.cfg.cfg; const plans = (cfg && cfg.plans) || (this.c.cos && this.c.cos.plans) || (SaaS.data && SaaS.data.plans) || [];
    const pw = this.pw(); const today = this.d8(Date.now());
    const m = Modal.open({ title: 'Register a new company', size: 'lg', body: html`<form id="sc-nf" class="grid-form" novalidate>
        <label class="fld"><span>Company name<b class="req">*</b></span><input name="name" required autofocus></label>
        <label class="fld"><span>Company username<b class="req">*</b></span><input name="id" autocapitalize="none" placeholder="e.g. zed-traders"><small class="help">They sign in with this. 3-30 letters, numbers, dot, dash.</small></label>
        <label class="fld"><span>Contact person</span><input name="contact"></label><label class="fld"><span>E-mail</span><input name="email" type="email"></label>
        <label class="fld"><span>Phone</span><input name="phone"></label>
        <label class="fld"><span>Company password<b class="req">*</b></span><input name="pw" type="text" value="${pw}" autocomplete="off" spellcheck="false" data-pwsel><small class="help">Generated for you. Give it to the company with the username.</small></label>
        <h4 class="full">Subscription</h4>
        <label class="fld"><span>Plan</span><select name="plan">${plans.map((p) => html`<option value="${p.id}" ${p.popular ? 'selected' : ''}>${p.name}</option>`)}</select></label>
        <label class="fld"><span>Type</span><select name="status"><option value="active">Paid subscription</option><option value="trial">Free trial</option></select></label>
        <label class="fld"><span>Start date</span><input type="date" name="start" value="${today}"></label>
        <label class="fld"><span>Duration (days)</span><input type="number" name="days" min="1" value="30"><div class="sc-presets">${[[14, '14 days'], [30, '1 month'], [90, '3 months'], [365, '1 year']].map(([d, l]) => html`<button type="button" class="btn sm ghost" data-days="${d}">${l}</button>`)}</div></label>
        <label class="fld"><span>Billing</span><select name="cycle"><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label>
        <label class="fld"><span>When it ends</span><select name="endAction"><option value="readonly">Read-only</option><option value="block">Stop the account (block sign-in)</option></select></label>
        <div class="fld full sc-endbox"><span>Ends on</span><b data-endtxt></b></div>
        <label class="fld full"><span>Private note</span><textarea name="note" rows="2"></textarea></label>
        <label class="chk full"><input type="checkbox" name="welcome" checked> E-mail the username and plan details to the company (the password is NOT e-mailed)</label>
        <p class="err full" data-e></p></form>`,
      foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-ok>Create company</button>` });
    const f = m.el.querySelector('#sc-nf'); this.pwSel(m.el);
    const up = () => { const s = this.ms(f.start.value), d = +f.days.value || 0; m.el.querySelector('[data-endtxt]').textContent = s && d ? fmtDate(new Date(s + d * SC_DAY - 1000)) : '—'; };
    f.start.oninput = up; f.days.oninput = up; f.querySelectorAll('[data-days]').forEach((b) => { b.onclick = () => { f.days.value = b.dataset.days; up(); }; }); up();
    f.name.oninput = () => { if (!f.id.dataset.touched) f.id.value = f.name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30); };
    f.id.oninput = () => { f.id.dataset.touched = '1'; };
    m.el.querySelector('[data-ok]').onclick = async (e) => {
      const err = m.el.querySelector('[data-e]'); err.textContent = ''; const id = f.id.value.trim().toLowerCase(); const pass = f.pw.value.trim();
      if (!f.name.value.trim()) { err.textContent = 'Enter the company name.'; return; }
      if (!/^[a-z0-9._-]{3,30}$/.test(id)) { err.textContent = 'Company username: 3-30 letters, numbers, dot, dash or underscore.'; return; }
      if (!this.pwOk(pass)) { err.textContent = 'Password: 8+ characters with upper and lower case letters and a number.'; return; }
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Creating…';
      try {
        const salt = Crypto.newSalt(); const hash = await Crypto.hashPassword(pass, salt);
        await this.call({ action: 'adm_create', id, name: f.name.value, contact: f.contact.value, email: f.email.value, phone: f.phone.value, salt, hash, plan: f.plan.value, status: f.status.value, start: this.ms(f.start.value), days: +f.days.value, cycle: f.cycle.value, endAction: f.endAction.value, note: f.note.value, welcome: f.welcome.checked });
        m.close(); this.drop('cos', 'home', 'feed', 'olog'); location.hash = '#/saasctl/co/' + id;
        this.creds(f.name.value, id, pass);
      } catch (x) { err.textContent = x.message; b.disabled = false; b.textContent = 'Create company'; }
    };
  },
  creds(name, id, pass) {
    const text = `AuraXperts CRM\nCompany: ${name}\nOpen: ${location.origin}/app\nCompany username: ${id}\nCompany password: ${pass}\n\nChoose "Sign in (existing company)". A short setup then asks for your company details and your first administrator.`;
    const m = Modal.open({ title: 'Company created', size: 'sm', body: html`<p>Give these sign-in details to <b>${name}</b>:</p><pre class="sc-creds">${text}</pre>`, foot: html`<button type="button" class="btn" data-close>Done</button><button type="button" class="btn primary" data-copy>${icon('copy')} Copy</button>` });
    m.el.querySelector('[data-copy]').onclick = () => { navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast('Select the text and copy it.', 'warn')); };
  },
  /* The password box is visible text; clicking it selects the suggested password so typing replaces it (never appends to it). */
  pwSel(root) { const i = root.querySelector('[data-pwsel]'); if (i) { i.addEventListener('focus', () => i.select()); i.addEventListener('mouseup', (e) => e.preventDefault(), { once: true }); } },
  pwDialog(title, note, fn) {
    const pw = this.pw();
    const m = Modal.open({ title, size: 'sm', body: html`<form class="grid-form" novalidate><label class="fld full"><span>New password</span><input name="pw" type="text" value="${pw}" autocomplete="off" spellcheck="false" data-pwsel><small class="help">${note}</small></label><p class="err full" data-e></p></form>`, foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-ok>Save password</button>` });
    this.pwSel(m.el);
    m.el.querySelector('[data-ok]').onclick = async (e) => {
      const v = m.el.querySelector('[name=pw]').value.trim(); const err = m.el.querySelector('[data-e]');
      if (!this.pwOk(v)) { err.textContent = '8+ characters with upper and lower case letters and a number.'; return; }
      e.currentTarget.disabled = true;
      try { const salt = Crypto.newSalt(); const hash = await Crypto.hashPassword(v, salt); await fn(salt, hash); m.close(); const t = `New password: ${v}`; Modal.open({ title: 'Password changed', size: 'sm', body: html`<p>Give the new password to the person:</p><pre class="sc-creds">${t}</pre>`, foot: html`<button type="button" class="btn primary" data-close>Done</button>` }); }
      catch (x) { err.textContent = x.message; e.currentTarget.disabled = false; }
    };
  },
  async update(id, body, msg) { await this.call(Object.assign({ action: 'adm_update', id }, body)); toast(msg || 'Saved.'); this.drop('co:' + id, 'cos', 'home', 'olog', 'feed'); Router.refresh(); }
};

// Only on /control (35-control.js renders it); no route inside a company's CRM.
if (SC_CTL) Views.saasctl = { perm: 'saasctl', allow: () => true, render: (p) => SaaSCtl.render(p), mount: (main, p) => SaaSCtl.mount(main, p) };

const scRun = (fn) => async (a, ev) => { try { await fn(a, ev); } catch (e) { toast(e.message, 'err'); } };
act('sc:reload', () => { SaaSCtl.drop(); SaaSCtl.draft = null; Router.refresh(); });
act('sc:lock', () => SaaSCtl.lock());
act('sc:owner', scRun(async (a) => {
  const id = a.dataset.id; const on = !!a.dataset.on;
  if (!(await confirmDlg(on ? `Make "${id}" an AuraXperts owner company? It has no plan, no Subscription page and never expires.` : `Remove "${id}" as an owner company? It goes back to a normal plan.`, { ok: on ? 'Make owner' : 'Remove', danger: !on }))) return;
  await SaaSCtl.call({ action: 'adm_owner_set', id, on }); toast(on ? 'Done. It is now an AuraXperts owner company.' : 'Removed.');
  SaaSCtl.drop(); if (!SC_CTL && id === SaaSCtl.me()) { await License.load(); App.renderChrome(); } Router.refresh();
}));
act('sc:ownadd', (a) => { const v = ($('#sc-ownid') || {}).value || ''; if (!v.trim()) return; a.dataset.id = v.trim().toLowerCase(); a.dataset.on = '1'; Actions['sc:owner'](a); });
act('sc:new', () => SaaSCtl.newCompany());
act('sc:ptab', (a) => { SaaSCtl.st.ptab = a.dataset.id; Router.refresh(); });
act('sc:extend', scRun(async (a) => SaaSCtl.update(a.dataset.id, { extendDays: +a.dataset.days }, `Extended by ${a.dataset.days} days.`)));
act('sc:suspend', scRun(async (a) => { if (await confirmDlg(`Suspend "${a.dataset.id}"? The company and all its employees are blocked at once, until you resume it.`, { danger: true, ok: 'Suspend' })) await SaaSCtl.update(a.dataset.id, { status: 'suspended' }, 'Company suspended.'); }));
act('sc:resume', scRun(async (a) => { const c = SaaSCtl.c['co:' + a.dataset.id]; const raw = (c && c.raw) || {}; await SaaSCtl.update(a.dataset.id, { status: raw.trialEnds && !raw.periodEnd ? 'trial' : 'active' }, 'Company is active again.'); }));
act('sc:note', scRun(async (a) => SaaSCtl.update(a.dataset.id, { note: $('#sc-note').value }, 'Note saved.')));
act('sc:subsave', scRun(async (a) => {
  const f = $('#sc-sub'); const err = f.querySelector('[data-e]'); err.textContent = '';
  const trial = f.status.value === 'trial'; const body = { plan: f.plan.value, status: f.status.value, cycle: f.cycle.value, endAction: f.querySelector('[name=endAction]:checked').value, grace: f.grace.value };
  if (trial) { if (!f.trialEnds.value) { err.textContent = 'Choose the trial end date.'; return; } body.trialEnds = SaaSCtl.ms(f.trialEnds.value) + SC_DAY - 1000; }
  else if (f.status.value === 'active') { if (!f.start.value || !(+f.days.value > 0)) { err.textContent = 'Choose the start date and the number of days.'; return; } body.start = SaaSCtl.ms(f.start.value); body.days = +f.days.value; }
  await SaaSCtl.update(a.dataset.id, body, 'Subscription saved.');
}));
act('sc:copw', (a) => SaaSCtl.pwDialog('Change company password', 'The company signs in with this password on every computer. Computers already signed in stay signed in.', (salt, hash) => SaaSCtl.call({ action: 'adm_co_password', id: a.dataset.id, salt, hash }).then(() => SaaSCtl.drop('olog'))));
act('sc:user', scRun(async (a) => {
  const op = a.dataset.op; const txt = { lock: 'Lock this employee? They cannot sign in until unlocked.', unlock: 'Unlock this employee?', '2fa_off': 'Turn off two-step verification for this employee (for example, they lost their phone)?' }[op];
  if (!(await confirmDlg(txt, { danger: op === 'lock', ok: 'Yes' }))) return;
  await SaaSCtl.call({ action: 'adm_user', id: a.dataset.id, uid: a.dataset.uid, op }); toast('Done.'); SaaSCtl.drop('co:' + a.dataset.id, 'olog'); Router.refresh();
}));
act('sc:userpw', (a) => SaaSCtl.pwDialog('Reset employee password', 'They must choose their own new password at the next sign-in.', (salt, hash) => SaaSCtl.call({ action: 'adm_user', id: a.dataset.id, uid: a.dataset.uid, op: 'password', salt, hash }).then(() => { SaaSCtl.drop('co:' + a.dataset.id, 'olog'); Router.refresh(); })));
act('sc:export', scRun(async (a) => { const j = await SaaSCtl.call({ action: 'adm_export', id: a.dataset.id }); SaaSCtl.download(`${a.dataset.id}-crm-data-${SaaSCtl.d8(Date.now())}.json`, JSON.stringify(j.state, null, 1)); }));
act('sc:delete', scRun(async (a) => {
  const id = a.dataset.id; let ok = false;
  const m = Modal.open({ title: 'Delete company forever', size: 'sm', body: html`<p>This deletes <b>${id}</b> with ALL its data, employees and files. It cannot be undone.</p><label class="fld"><span>Type the company username to confirm</span><input name="c" autocomplete="off"></label><p class="err" data-e></p>`, foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn danger" data-ok>Delete forever</button>` });
  m.el.querySelector('[data-ok]').onclick = async () => { try { await SaaSCtl.call({ action: 'adm_delete', id, confirm: m.el.querySelector('[name=c]').value.trim() }); ok = true; m.close(); toast('Company deleted.'); SaaSCtl.drop(); location.hash = '#/saasctl/companies'; } catch (x) { m.el.querySelector('[data-e]').textContent = x.message; } };
  return ok;
}));
act('sc:proof', scRun(async (a) => { const v = await SaaSCtl.call({ action: 'adm_payimg', id: a.dataset.id }); Modal.open({ title: 'Payment screenshot', size: 'lg', body: v.data ? html`<img class="sc-proof" src="data:${v.type};base64,${v.data}" alt="Payment screenshot">` : html`<p class="muted">No image.</p>` }); }));
act('sc:approve', scRun(async (a) => {
  const p = ((SaaSCtl.c.pays || {}).payments || []).concat(...Object.keys(SaaSCtl.c).filter((k) => k.startsWith('co:')).map((k) => SaaSCtl.c[k].payments || [])).find((x) => x.id === a.dataset.id);
  if (!(await confirmDlg(p ? `Approve ${p.company}: ${p.planName} (${p.cycle}) for ${SaaSCtl.money(p.paid)}? The plan is activated or extended and a receipt is e-mailed.` : 'Approve this payment?', { ok: 'Approve' }))) return;
  await SaaSCtl.call({ action: 'adm_pay_decide', id: a.dataset.id, approve: true }); toast('Approved. Plan activated.'); SaaSCtl.drop(); Router.refresh();
}));
act('sc:reject', (a) => {
  const m = Modal.open({ title: 'Reject payment', size: 'sm', body: html`<label class="fld"><span>Reason (the company sees this)</span><input name="r" value="We could not find this transaction."></label><p class="err" data-e></p>`, foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn danger" data-ok>Reject</button>` });
  m.el.querySelector('[data-ok]').onclick = async () => { try { await SaaSCtl.call({ action: 'adm_pay_decide', id: a.dataset.id, approve: false, reason: m.el.querySelector('[name=r]').value }); m.close(); toast('Rejected.'); SaaSCtl.drop(); Router.refresh(); } catch (x) { m.el.querySelector('[data-e]').textContent = x.message; } };
});
act('sc:csv', () => {
  const j = SaaSCtl.c.cos; if (!j) return; const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Company', 'Username', 'E-mail', 'Phone', 'Plan', 'Status', 'Billing', 'Start', 'Ends', 'Days left', 'Employees', 'Clients', 'Storage MB', 'Joined', 'Last active', 'Note']].concat(j.companies.map((c) => [c.name, c.id, c.email, c.phone, c.sub.planName, c.owner ? 'owner' : c.sub.legacy ? 'lifetime' : c.sub.status, c.sub.cycle, SaaSCtl.d8(c.sub.start), SaaSCtl.d8(SaaSCtl.end(c.sub)), c.sub.daysLeft ?? '', c.users, c.clients, (c.storage / 1048576).toFixed(1), SaaSCtl.d8(c.created), SaaSCtl.d8(Math.max(c.lastSave || 0, c.lastLogin || 0)), c.note]));
  SaaSCtl.download(`auraxperts-companies-${SaaSCtl.d8(Date.now())}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
});
act('sc:planadd', () => { const main = $('#main'); const c = SaaSCtl.readPlans(main); c.plans.push({ id: 'plan' + (c.plans.length + 1), name: 'New plan', tagline: '', monthly: 0, yearly: 0, users: 5, clients: 500, storageMB: 1024, features: [], popular: false, active: true }); Router.refresh(); });
act('sc:planrm', scRun(async (a) => { if (!(await confirmDlg('Remove this plan? Companies on it move to the last plan in the list.', { danger: true, ok: 'Remove' }))) return; const c = SaaSCtl.readPlans($('#main')); c.plans.splice(+a.dataset.id, 1); Router.refresh(); }));
act('sc:plandiscard', () => { SaaSCtl.draft = null; Router.refresh(); });
act('sc:plansave', scRun(async () => { const c = SaaSCtl.readPlans($('#main')); const r = await SaaSCtl.call({ action: 'adm_cfg_set', cfg: c }); SaaSCtl.c.cfg.cfg = r.cfg; SaaSCtl.draft = null; SaaSCtl.drop('cos', 'home', 'olog'); toast('Plans saved. The website and every company now use them.'); Router.refresh(); }));
act('sc:setsave', scRun(async () => {
  const f = $('#sc-set'); const v = (n) => f.querySelector(`[name=${n}]`).value; const cur = SaaSCtl.c.cfg.cfg;
  const next = Object.assign({}, cur, { payment: { bankTitle: v('bankTitle'), bankName: v('bankName'), bankAccount: v('bankAccount'), iban: v('iban'), jazzcash: v('jazzcash'), easypaisa: v('easypaisa'), note: v('pnote') }, support: { email: v('semail'), phone: v('sphone'), whatsapp: v('swa'), hours: v('shours') }, announcement: { on: f.querySelector('[name=aon]').checked, text: v('atext'), level: v('alvl') } });
  const r = await SaaSCtl.call({ action: 'adm_cfg_set', cfg: next }); SaaSCtl.c.cfg.cfg = r.cfg; SaaSCtl.drop('olog'); toast('Settings saved.'); Router.refresh();
}));

/* CRM sidebar: AuraXperts' own (owner) company needs no "Subscription" page. SaaS Control is never in the CRM. */
(() => {
  const nav0 = Router.nav;
  Router.nav = function () {
    let items = nav0.apply(this, arguments);
    if (SaaS.platformOwner()) items = items.filter((x) => x.mod !== 'billing');
    return items;
  };
  // Signing out of the CRM also locks SaaS Control.
  const out0 = Auth.logout && Auth.logout.bind(Auth);
  if (out0) Auth.logout = function (...a) { SaaSCtl.tok = ''; SaaSCtl.c = {}; sessionStorage.removeItem('ax_ctl'); return out0(...a); };
})();
