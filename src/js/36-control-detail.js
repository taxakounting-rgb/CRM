/* ==========================================================================
   36-control-detail.js — SaaS Control deep detail (only on /control).
   Pages: Users (every employee of every company), Clients (every client of
   every company), company tabs Clients + All records, one employee
   (#/saasctl/co/<id>/user/<uid>) and one client (#/saasctl/co/<id>/client/<cid>)
   with every field and every related record. Data comes from api/saas.js
   adm_people / adm_data (read-only; passwords, salts, 2FA secrets and
   encrypted vault secrets are removed on the server). Nothing here runs in
   the CRM (/app).
   ========================================================================== */
if (window.AX_CONTROL) (() => {
  const S = SaaSCtl;
  if (!ICONS['chevron-left']) ICONS['chevron-left'] = 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4-4.6-4.6z';
  const IX = new WeakMap();
  const NAMES = { users: 'Employees (logins)', team: 'Team members', clients: 'Clients', tasks: 'Tasks', services: 'Services', compliance: 'Deadlines', invoices: 'Invoices', payments: 'Payments received', accounts: 'Bank & cash accounts', expenses: 'Expenses', projects: 'Projects', documents: 'Documents', creds: 'Vault logins', notes: 'Notes', timeline: 'Client timeline', followups: 'Follow-ups', notifications: 'Notifications', audit: 'Audit log (every action)', vendors: 'Vendors', bills: 'Vendor bills', billPayments: 'Vendor payments', trash: 'Recycle bin', roles: 'Roles & permissions', savedFilters: 'Saved filters', reportTemplates: 'Report templates', deleted: 'Deleted (old)', settings: 'Settings', lists: 'Master lists', counters: 'Number counters', pm: 'Project management setup', filings: 'Filings' };
  const LABEL = { id: 'ID', assignedTo: 'Assigned to', memberId: 'Team member', typeId: 'Type', cnic: 'CNIC', ntn: 'NTN', url: 'URL', h2: 'H2', vid: 'File ID', twofa: '2FA', totp: '2FA (authenticator)' };
  const COLS = ['code', 'number', 'name', 'title', 'username', 'clientId', 'vendorId', 'projectId', 'assignedTo', 'managerId', 'user', 'action', 'summary', 'status', 'date', 'due', 'amount', 'at', 'createdAt'];
  Object.assign(S.st, { uq: '', uco: '', ust: '', kq: '', kco: '', ccq: '', rq: '', uaq: '' });

  Object.assign(S, {
    people() { return this.need('people', { action: 'adm_people' }); },
    cdata(id) { return this.need('data:' + id, { action: 'adm_data', id }); },
    ix(st) {
      let x = IX.get(st); if (x) return x;
      const by = (a) => new Map((a || []).filter((r) => r && r.id).map((r) => [r.id, r]));
      const lists = new Map(); Object.values(st.lists || {}).forEach((l) => (Array.isArray(l) ? l : []).forEach((r) => r && r.id && lists.set(r.id, r)));
      x = { team: by(st.team), clients: by(st.clients), projects: by(st.projects), users: by(st.users), invoices: by(st.invoices), roles: by(st.roles), vendors: by(st.vendors), accounts: by(st.accounts), tasks: by(st.tasks), lists };
      IX.set(st, x); return x;
    },
    label(k) { if (LABEL[k]) return LABEL[k]; if (/[a-z]Id$/.test(k)) k = k.slice(0, -2); return String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()); },
    cur$(st, n) { const c = (st.settings && st.settings.currency) || {}; return `${c.code || ''} ${Math.round(Number(n) || 0).toLocaleString('en-US')}`.trim(); },
    lname(st, id) { const r = this.ix(st).lists.get(id); return r ? r.name : (id || ''); },
    isDone(st, t) { const r = this.ix(st).lists.get(t.status); return !!(r && r.done) || /^(done|completed|closed)$/i.test(String(t.status || '')); },
    /* One value, made readable: ids → names, dates, links, nested lists and objects. */
    val(st, k, v) {
      if (v === null || v === undefined || v === '') return html`<span class="muted">—</span>`;
      if (typeof v === 'boolean') return v ? 'Yes' : 'No';
      const I = this.ix(st);
      if (typeof v === 'string') {
        if (v === '[hidden]') return html`<span class="muted sc-hid">${icon('lock')} hidden (password / encrypted)</span>`;
        if (v === '[image]') return html`<span class="muted">image</span>`;
        const c = I.clients.get(v); if (c) return html`<a href="#/saasctl/co/${this.curCo}/client/${c.id}">${c.name}</a>${c.code ? html` <span class="muted sm">${c.code}</span>` : ''}`;
        for (const m of ['team', 'projects', 'users', 'roles', 'vendors', 'accounts']) { const r = I[m].get(v); if (r) return m === 'users' ? html`<a href="#/saasctl/co/${this.curCo}/user/${r.id}">${r.name || r.username}</a>` : (r.name || r.title || v); }
        const inv = I.invoices.get(v); if (inv) return inv.number || v;
        const t = I.tasks.get(v); if (t) return html`${t.code ? t.code + ' · ' : ''}${t.title || ''}`;
        const l = I.lists.get(v); if (l) return l.color ? html`<span class="sc-chip" style="--c:${l.color}">${l.name}</span>` : l.name;
        if (/^\d{4}-\d{2}-\d{2}T\d/.test(v)) { const d = new Date(v); if (!isNaN(d)) return html`<span title="${v}">${fmtDateTime(d)}</span>`; }
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
        if (/^https?:\/\/\S+$/.test(v)) return html`<a href="${v}" target="_blank" rel="noopener noreferrer">${v}</a>`;
        return html`<span class="sc-txt">${v}</span>`;
      }
      if (typeof v === 'number') return (/(At|^at|Until|^exp)$/.test(k) && v > 1e11) ? fmtDateTime(new Date(v)) : v.toLocaleString('en-US');
      if (Array.isArray(v)) {
        if (!v.length) return html`<span class="muted">none</span>`;
        if (v.every((x) => x === null || typeof x !== 'object')) return html`${v.map((x, i) => html`${i ? ', ' : ''}${this.val(st, k, x)}`)}`;
        return html`<details class="sc-det"><summary>${v.length} item${v.length === 1 ? '' : 's'}</summary><div class="sc-nest">${v.slice(0, 200).map((x) => html`<div class="sc-nest-it">${x && typeof x === 'object' ? this.fields(st, x) : this.val(st, k, x)}</div>`)}${v.length > 200 ? html`<p class="muted sm">first 200 shown</p>` : ''}</div></details>`;
      }
      if (typeof v === 'object') { const n = Object.keys(v).length; if (!n) return html`<span class="muted">—</span>`; return html`<details class="sc-det"><summary>${n} field${n === 1 ? '' : 's'}</summary><div class="sc-nest">${this.fields(st, v)}</div></details>`; }
      return String(v);
    },
    fields(st, obj, skip = []) { return html`<dl class="sc-dl">${Object.entries(obj || {}).filter(([k]) => !skip.includes(k)).map(([k, v]) => html`<dt>${this.label(k)}</dt><dd>${this.val(st, k, v)}</dd>`)}</dl>`; },
    /* Table of records; a click opens the full record. cols = [[label, fn(record)]] */
    sec(st, coId, title, coll, list, cols, empty = 'Nothing here.', sub = '') {
      const arr = Array.isArray(st[coll]) ? st[coll] : [];
      return html`<div class="card"><div class="card-h"><h3>${title} <span class="cnt">${list.length}</span></h3>${sub ? html`<span class="muted sm">${sub}</span>` : ''}</div>
        ${this.tbl(cols.map((c) => c[0]), list.slice(0, 500).map((x) => html`<tr class="sc-row" data-act="sc:rec" data-co="${coId}" data-coll="${coll}" data-i="${arr.indexOf(x)}">${cols.map((c) => html`<td>${c[1](x)}</td>`)}</tr>`), empty)}${list.length > 500 ? html`<p class="muted sm">first 500 shown</p>` : ''}</div>`;
    },
    kpi(l, v, ic, sub = '') { return html`<div class="kpi"><span class="kpi-ic">${icon(ic)}</span><small>${l}</small><b>${v}</b>${sub ? html`<span class="muted sm">${sub}</span>` : ''}</div>`; },
    opt(v, l, cur) { return html`<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`; },
    back(href, text) { return html`<a class="sc-back" href="${href}">${icon('chevron-left')}${text}</a>`; },

    /* ---------------- Users: every employee of every company ---------------- */
    users() {
      const j = this.people(); if (!j) return this.load(); if (j.error) return this.err(j);
      const q = this.st.uq.toLowerCase(); const wk = Date.now() - 7 * 864e5;
      const rows = j.users.filter((u) => (!this.st.uco || u.co === this.st.uco) && (!this.st.ust || u.status === this.st.ust) && (!q || [u.name, u.username, u.email, u.phone, u.role, u.coName, u.co, u.designation, u.code].join(' ').toLowerCase().includes(q)));
      const sts = [...new Set(j.users.map((u) => u.status).filter(Boolean))].sort();
      return html`<div class="kpis">${this.kpi('All users', j.users.length, 'team', `in ${j.companies.length} companies`)}${this.kpi('Active', j.users.filter((u) => u.status === 'active').length, 'check')}${this.kpi('Signed in last 7 days', j.users.filter((u) => u.lastLogin && new Date(u.lastLogin).getTime() > wk).length, 'timer')}${this.kpi('2FA turned on', j.users.filter((u) => u.twofa).length, 'lock')}${this.kpi('Locked / inactive', j.users.filter((u) => u.status && u.status !== 'active').length, 'lock')}</div>
        <div class="card"><div class="sc-filters"><input type="search" id="sc-uq" placeholder="Search name, username, e-mail, phone, role, company" value="${this.st.uq}">
          <select id="sc-uco">${this.opt('', 'All companies', this.st.uco)}${j.companies.map((c) => this.opt(c.id, c.name, this.st.uco))}</select>
          <select id="sc-ust">${this.opt('', 'All statuses', this.st.ust)}${sts.map((s) => this.opt(s, s, this.st.ust))}</select>
          <span class="grow"></span><span class="muted sm">${rows.length} of ${j.users.length}</span>${btn('Export CSV', 'sc:pcsv', { cls: 'sm ghost', icon: 'download', extra: 'data-kind="users"' })}</div>
        ${this.tbl(['Employee', 'Company', 'Role', 'Contact', 'Status', '2FA', 'Last sign-in'], rows.map((u) => html`<tr class="sc-row" data-act="nav" data-href="#/saasctl/co/${u.co}/user/${u.id}"><td>${avatar(u.name || u.username, '', 30)} <b>${u.name || u.username}</b><div class="muted sm">${u.username}${u.code ? ' · ' + u.code : ''}${u.designation ? ' · ' + u.designation : ''}</div></td><td>${u.coName}<div class="muted sm">${u.co}</div></td><td>${u.role}</td><td>${u.email || html`<span class="muted">—</span>`}${u.phone ? html`<div class="muted sm">${u.phone}</div>` : ''}</td><td>${badge(u.status || '—', statusTone(u.status))}</td><td>${u.twofa ? badge('On', 'green') : html`<span class="muted">Off</span>`}</td><td>${u.lastLogin ? this.when(new Date(u.lastLogin).getTime()) : html`<span class="muted">never</span>`}</td></tr>`), 'No user matches.')}</div>`;
    },
    /* ---------------- Clients: every client of every company ---------------- */
    clientsAll() {
      const j = this.people(); if (!j) return this.load(); if (j.error) return this.err(j);
      const q = this.st.kq.toLowerCase(); const mo = new Date(); mo.setDate(1); mo.setHours(0, 0, 0, 0);
      const rows = j.clients.filter((c) => (!this.st.kco || c.co === this.st.kco) && (!q || [c.name, c.code, c.business, c.mobile, c.email, c.status, c.assigned, c.coName, c.co].join(' ').toLowerCase().includes(q)));
      return html`<div class="kpis">${this.kpi('All clients', j.clients.length, 'clients', `of ${j.companies.length} companies`)}${this.kpi('Added this month', j.clients.filter((c) => c.created && new Date(c.created) >= mo).length, 'plus')}${this.kpi('Archived', j.clients.filter((c) => c.archived).length, 'documents')}${this.kpi('Companies with clients', new Set(j.clients.map((c) => c.co)).size, 'server')}</div>
        <div class="card"><div class="sc-filters"><input type="search" id="sc-kq" placeholder="Search name, code, phone, e-mail, business, staff, company" value="${this.st.kq}">
          <select id="sc-kco">${this.opt('', 'All companies', this.st.kco)}${j.companies.map((c) => this.opt(c.id, c.name, this.st.kco))}</select>
          <span class="grow"></span><span class="muted sm">${rows.length} of ${j.clients.length}</span>${btn('Export CSV', 'sc:pcsv', { cls: 'sm ghost', icon: 'download', extra: 'data-kind="clients"' })}</div>
        ${this.tbl(['Client', 'Company (subscriber)', 'Contact', 'Status', 'Assigned to', 'Added'], rows.slice(0, 1000).map((c) => html`<tr class="sc-row" data-act="nav" data-href="#/saasctl/co/${c.co}/client/${c.id}"><td><b>${c.name}</b><div class="muted sm">${c.code}${c.business && c.business !== c.name ? ' · ' + c.business : ''}${c.archived ? ' · archived' : ''}</div></td><td>${c.coName}<div class="muted sm">${c.co}</div></td><td>${c.mobile || html`<span class="muted">—</span>`}${c.email ? html`<div class="muted sm">${c.email}</div>` : ''}</td><td>${c.status ? badge(c.status, statusTone(c.status)) : ''}</td><td>${c.assigned || html`<span class="muted">—</span>`}</td><td>${c.created ? fmtDate(String(c.created).slice(0, 10)) : '—'}</td></tr>`), 'No client matches.')}${rows.length > 1000 ? html`<p class="muted sm">first 1,000 shown: search or pick a company</p>` : ''}</div>`;
    },

    /* ---------------- company tab: Clients ---------------- */
    co_clients(c) {
      const j = this.cdata(c.id); if (!j) return this.load(); if (j.error) return this.err(j);
      const st = j.data; this.curCo = c.id; const I = this.ix(st); const q = this.st.ccq.toLowerCase();
      const all = st.clients || []; const rows = all.filter((x) => !q || [x.name, x.code, x.businessName, x.mobile, x.email, x.cnic, x.ntn].join(' ').toLowerCase().includes(q));
      const nTasks = (id) => (st.tasks || []).filter((t) => t.clientId === id).length;
      const billed = (id) => (st.invoices || []).filter((i) => i.clientId === id && !/Draft|Cancelled/.test(i.status)).reduce((a, i) => a + DB.invTotal(i).total, 0);
      return html`<div class="card"><div class="sc-filters"><input type="search" id="sc-ccq" placeholder="Search clients of ${c.name}" value="${this.st.ccq}"><span class="grow"></span><span class="muted sm">${rows.length} of ${all.length}</span></div>
        ${this.tbl(['Client', 'Contact', 'Status', 'Assigned to', 'Tasks', 'Billed', 'Added'], rows.map((x) => html`<tr class="sc-row" data-act="nav" data-href="#/saasctl/co/${c.id}/client/${x.id}"><td><b>${x.name}</b><div class="muted sm">${x.code || ''}${x.businessName && x.businessName !== x.name ? ' · ' + x.businessName : ''}${x.archived ? ' · archived' : ''}</div></td><td>${x.mobile || '—'}${x.email ? html`<div class="muted sm">${x.email}</div>` : ''}</td><td>${x.status ? this.val(st, 'status', x.status) : ''}</td><td>${(I.team.get(x.assignedTo) || {}).name || html`<span class="muted">—</span>`}</td><td>${nTasks(x.id)}</td><td>${this.cur$(st, billed(x.id))}</td><td>${x.createdAt ? fmtDate(String(x.createdAt).slice(0, 10)) : '—'}</td></tr>`), 'This company has no clients yet.')}</div>`;
    },
    /* ---------------- company tab: All records ---------------- */
    co_records(c, coll) {
      const j = this.cdata(c.id); if (!j) return this.load(); if (j.error) return this.err(j);
      const st = j.data; this.curCo = c.id;
      const keys = Object.keys(st).filter((k) => (Array.isArray(st[k]) && (!st[k].length || typeof st[k][0] === 'object')) || (st[k] && typeof st[k] === 'object' && !Array.isArray(st[k])));
      const order = Object.keys(NAMES); keys.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      coll = keys.includes(coll) ? coll : 'clients';
      const chips = html`<div class="sc-colls">${keys.map((k) => html`<a class="sc-coll ${k === coll ? 'on' : ''}" href="#/saasctl/co/${c.id}/records/${k}">${NAMES[k] || this.label(k)} <span class="cnt">${Array.isArray(st[k]) ? st[k].length : Object.keys(st[k]).length}</span></a>`)}</div>`;
      const v = st[coll];
      if (!Array.isArray(v)) return html`${chips}<div class="card"><div class="card-h"><h3>${NAMES[coll] || this.label(coll)}</h3></div>${this.fields(st, v || {})}</div>`;
      const q = this.st.rq.toLowerCase(); const list = v.filter((x) => !q || JSON.stringify(x).toLowerCase().includes(q));
      const sample = v.slice(0, 30); const has = (k) => sample.some((x) => x && x[k] !== undefined && x[k] !== '');
      let cols = COLS.filter(has).slice(0, 6); if (!cols.length) cols = Object.keys(sample[0] || {}).filter((k) => k !== 'id').slice(0, 5);
      return html`${chips}<div class="card"><div class="sc-filters"><input type="search" id="sc-rq" placeholder="Search inside ${NAMES[coll] || coll}" value="${this.st.rq}"><span class="grow"></span><span class="muted sm">${list.length} of ${v.length} · click a row for every field</span></div>
        ${this.tbl(cols.map((k) => this.label(k)), list.slice(0, 500).map((x) => html`<tr class="sc-row" data-act="sc:rec" data-co="${c.id}" data-coll="${coll}" data-i="${v.indexOf(x)}">${cols.map((k) => html`<td>${this.val(st, k, x[k])}</td>`)}</tr>`), 'No records.')}${list.length > 500 ? html`<p class="muted sm">first 500 shown: search to narrow</p>` : ''}</div>`;
    },

    /* ---------------- one client of a company ---------------- */
    clientPage(c, cid) {
      const j = this.cdata(c.id); if (!j) return this.load(); if (j.error) return this.err(j);
      const st = j.data; this.curCo = c.id; const I = this.ix(st); const x = (st.clients || []).find((r) => r.id === cid);
      if (!x) return html`${this.back(`#/saasctl/co/${c.id}/clients`, `${c.name} · Clients`)}${emptyState('Client not found', 'It may have been deleted.')}`;
      const of = (k) => (st[k] || []).filter((r) => r && r.clientId === cid);
      const tasks = of('tasks'); const invs = of('invoices'); const invIds = new Set(invs.map((i) => i.id));
      const pays = (st.payments || []).filter((p) => p.clientId === cid || invIds.has(p.invoiceId));
      const billed = invs.filter((i) => !/Draft|Cancelled/.test(i.status)).reduce((a, i) => a + DB.invTotal(i).total, 0); const got = pays.reduce((a, p) => a + (Number(p.amount) || 0), 0);
      const nm = String(x.name || ''); const audit = (st.audit || []).filter((a) => a.recordId === cid || (x.code && (` ${a.summary || ''} `).includes(` ${x.code} `)) || (nm.length > 3 && String(a.summary || '').includes(nm)));
      const open = tasks.filter((t) => !this.isDone(st, t)).length; const m = I.team.get(x.assignedTo);
      const d = (r, k) => this.val(st, k, r[k]);
      return html`${this.back(`#/saasctl/co/${c.id}/clients`, `${c.name} · Clients`)}
        <div class="card sc-cohead"><div class="sc-coav">${avatar(x.name, '', 52)}</div><div class="grow"><h2>${x.name} ${x.status ? this.val(st, 'status', x.status) : ''}${x.archived ? badge('Archived', 'grey') : ''}</h2>
          <p class="muted">${x.code || ''}${x.businessName ? ' · ' + x.businessName : ''} · client of <a href="#/saasctl/co/${c.id}">${c.name}</a>${m ? ' · assigned to ' + m.name : ''}${x.createdAt ? ' · added ' + fmtDate(String(x.createdAt).slice(0, 10)) : ''}</p></div></div>
        <div class="kpis">${this.kpi('Tasks', tasks.length, 'tasks', `${open} open`)}${this.kpi('Projects', of('projects').length, 'projects')}${this.kpi('Billed', this.cur$(st, billed), 'invoices', `${invs.length} invoice${invs.length === 1 ? '' : 's'}`)}${this.kpi('Received', this.cur$(st, got), 'check')}${this.kpi('Balance', this.cur$(st, billed - got), 'reports')}${this.kpi('Documents', of('documents').length, 'documents')}${this.kpi('Vault logins', of('creds').length, 'vault')}</div>
        <div class="card"><div class="card-h"><h3>All client details</h3><span class="muted sm">every field saved for this client</span></div>${this.fields(st, x, ['id'])}</div>
        ${this.sec(st, c.id, 'Tasks', 'tasks', tasks, [['Task', (t) => html`<b>${t.title}</b><div class="muted sm">${t.code || ''}</div>`], ['Status', (t) => d(t, 'status')], ['Assigned', (t) => d(t, 'assignedTo')], ['Due', (t) => d(t, 'due')], ['Priority', (t) => d(t, 'priority')]], 'No tasks.')}
        ${this.sec(st, c.id, 'Projects', 'projects', of('projects'), [['Project', (p) => html`<b>${p.name}</b><div class="muted sm">${p.code || ''}</div>`], ['Status', (p) => d(p, 'status')], ['Manager', (p) => d(p, 'managerId')], ['Due', (p) => d(p, 'due')], ['Budget', (p) => (p.budget ? this.cur$(st, p.budget) : '—')]], 'No projects.')}
        ${this.sec(st, c.id, 'Invoices', 'invoices', invs, [['Invoice', (i) => html`<b>${i.number || ''}</b>`], ['Date', (i) => d(i, 'date')], ['Due', (i) => d(i, 'due')], ['Total', (i) => this.cur$(st, DB.invTotal(i).total)], ['Status', (i) => i.status || '']], 'No invoices.')}
        ${this.sec(st, c.id, 'Payments received', 'payments', pays, [['Date', (p) => d(p, 'date')], ['Amount', (p) => this.cur$(st, p.amount)], ['Invoice', (p) => d(p, 'invoiceId')], ['Method', (p) => d(p, 'method')], ['Account', (p) => d(p, 'accountId')], ['Reference', (p) => p.ref || p.number || '']], 'No payments.')}
        ${this.sec(st, c.id, 'Documents', 'documents', of('documents'), [['Document', (x2) => html`<b>${x2.name || x2.title || ''}</b><div class="muted sm">${x2.code || ''}</div>`], ['Category', (x2) => d(x2, 'category')], ['Date', (x2) => d(x2, 'createdAt')], ['Files', (x2) => String((x2.files || []).length || (x2.vid ? 1 : 0))]], 'No documents.')}
        ${this.sec(st, c.id, 'Vault logins', 'creds', of('creds'), [['Type', (r) => d(r, 'typeId')], ['Saved fields (not secret)', (r) => html`${Object.values(r.fields || {}).filter(Boolean).join(' · ') || '—'}`], ['Website', (r) => d(r, 'url')], ['Password / PIN', () => html`<span class="muted sc-hid">${icon('lock')} encrypted</span>`], ['Notes', (r) => r.notes || '']], 'No saved logins.', 'passwords stay encrypted with the company\'s own Vault PIN')}
        ${this.sec(st, c.id, 'Deadlines', 'compliance', of('compliance'), [['Deadline', (r) => html`<b>${r.title || r.name || ''}</b>`], ['Due', (r) => d(r, 'due')], ['Status', (r) => d(r, 'status')]], 'No deadlines.')}
        ${this.sec(st, c.id, 'Follow-ups', 'followups', of('followups'), [['When', (r) => d(r, r.date ? 'date' : 'due')], ['Note', (r) => r.note || r.text || r.title || ''], ['Done', (r) => (r.done ? 'Yes' : 'No')]], 'No follow-ups.')}
        ${this.sec(st, c.id, 'Timeline & notes', 'timeline', of('timeline').concat(of('notes')), [['When', (r) => d(r, r.at ? 'at' : 'createdAt')], ['By', (r) => r.by || r.user || r.createdBy || ''], ['Entry', (r) => r.text || r.summary || r.title || r.type || '']], 'Nothing logged.')}
        ${this.sec(st, c.id, 'Audit trail for this client', 'audit', audit, [['When', (a) => d(a, 'at')], ['Who', (a) => html`<b>${a.user || ''}</b>`], ['Action', (a) => badge(String(a.action || '').replace(/_/g, ' '), 'grey')], ['Details', (a) => a.summary || '']], 'No audit entries.')}`;
    },

    /* ---------------- one employee of a company ---------------- */
    userPage(c, uid) {
      const j = this.cdata(c.id); if (!j) return this.load(); if (j.error) return this.err(j);
      const st = j.data; this.curCo = c.id; const I = this.ix(st); const u = (st.users || []).find((r) => r.id === uid);
      if (!u) return html`${this.back(`#/saasctl/co/${c.id}/employees`, `${c.name} · Employees`)}${emptyState('Employee not found', 'It may have been deleted.')}`;
      const m = I.team.get(u.memberId) || (st.team || []).find((t) => t.email && u.email && t.email.toLowerCase() === String(u.email).toLowerCase()) || null;
      const role = I.roles.get(u.roleId) || {}; const mid = m && m.id;
      const clients = mid ? (st.clients || []).filter((x) => x.assignedTo === mid) : [];
      const tasks = mid ? (st.tasks || []).filter((t) => t.assignedTo === mid || (t.assignees || []).includes(mid)) : [];
      const projects = mid ? (st.projects || []).filter((p) => p.managerId === mid || (p.members || []).includes(mid)) : [];
      const mine = (a) => a.userId === u.id || (a.user && (a.user === u.username || a.user === u.name));
      const acts = (st.audit || []).filter(mine); const sec = acts.filter((a) => /login|logout|password|2fa|totp|lock|unlock|session/i.test(a.action || ''));
      const today = new Date().toISOString().slice(0, 10); const done = tasks.filter((t) => this.isDone(st, t)).length; const late = tasks.filter((t) => !this.isDone(st, t) && t.due && t.due < today).length;
      const q = this.st.uaq.toLowerCase(); const shown = acts.filter((a) => !q || `${a.action} ${a.module} ${a.summary}`.toLowerCase().includes(q));
      const twofa = !!(u.totp && u.totp.enabled); const d = (r, k) => this.val(st, k, r[k]);
      const perms = role.all ? html`<p>${badge('Full access', 'green')} every module and every action (Super Admin).</p>` : this.tbl(['Module', 'View', 'Create', 'Edit', 'Delete', 'Export'], Object.entries(role.perms || {}).map(([mod, p]) => html`<tr><td><b>${this.label(mod)}</b></td>${['view', 'create', 'edit', 'delete', 'export'].map((k) => html`<td>${p && p[k] ? badge('Yes', 'green') : html`<span class="muted">—</span>`}</td>`)}</tr>`), 'No permissions.');
      return html`${this.back(`#/saasctl/co/${c.id}/employees`, `${c.name} · Employees`)}
        <div class="card sc-cohead"><div class="sc-coav">${avatar(u.name || u.username, '', 52)}</div><div class="grow"><h2>${u.name || u.username} ${badge(u.status || '—', statusTone(u.status))}${twofa ? badge('2FA on', 'green') : ''}</h2>
          <p class="muted">${u.username} · ${role.name || u.roleId || ''} · <a href="#/saasctl/co/${c.id}">${c.name}</a>${u.email ? ' · ' + u.email : ''}${m && m.mobile ? ' · ' + m.mobile : ''} · last sign-in ${u.lastLogin ? fmtDateTime(new Date(u.lastLogin)) : 'never'}</p></div>
          <div class="sc-coact">${u.status === 'locked' ? btn('Unlock', 'sc:user', { cls: 'sm primary', id: c.id, extra: `data-uid="${u.id}" data-op="unlock"` }) : btn('Lock', 'sc:user', { cls: 'sm danger', id: c.id, icon: 'lock', extra: `data-uid="${u.id}" data-op="lock"` })}${btn('Reset password', 'sc:userpw', { cls: 'sm', id: c.id, icon: 'key', extra: `data-uid="${u.id}"` })}${twofa ? btn('Turn 2FA off', 'sc:user', { cls: 'sm ghost', id: c.id, extra: `data-uid="${u.id}" data-op="2fa_off"` }) : ''}</div></div>
        <div class="kpis">${this.kpi('Clients assigned', clients.length, 'clients')}${this.kpi('Open tasks', tasks.length - done, 'tasks', late ? `${late} overdue` : '')}${this.kpi('Tasks done', done, 'check')}${this.kpi('Projects', projects.length, 'projects')}${this.kpi('Actions logged', acts.length, 'audit')}${this.kpi('Sign-ins logged', acts.filter((a) => a.action === 'login').length, 'timer', `${acts.filter((a) => a.action === 'login_failed').length} failed`)}</div>
        <div class="sc-grid"><div class="card"><div class="card-h"><h3>Login account</h3><span class="muted sm">password itself is never shown</span></div>${this.fields(st, u, ['id'])}</div>
          <div class="card"><div class="card-h"><h3>Team profile</h3>${m && m.code ? html`<span class="muted sm">${m.code}</span>` : ''}</div>${m ? this.fields(st, m, ['id', 'photo']) : html`<p class="muted">No team-member profile linked to this login.</p>`}</div></div>
        <div class="card"><div class="card-h"><h3>Role & permissions</h3><span class="muted sm">${role.name || ''}${role.scope ? ' · sees ' + (role.scope === 'assigned' ? 'only assigned clients' : 'all clients') : ''}</span></div>${perms}</div>
        ${this.sec(st, c.id, 'Assigned clients', 'clients', clients, [['Client', (x) => html`<b>${x.name}</b><div class="muted sm">${x.code || ''}</div>`], ['Contact', (x) => x.mobile || x.email || '—'], ['Status', (x) => d(x, 'status')], ['Added', (x) => d(x, 'createdAt')]], 'No clients assigned.')}
        ${this.sec(st, c.id, 'Tasks', 'tasks', tasks, [['Task', (t) => html`<b>${t.title}</b><div class="muted sm">${t.code || ''}</div>`], ['Client', (t) => d(t, 'clientId')], ['Status', (t) => d(t, 'status')], ['Due', (t) => d(t, 'due')], ['Priority', (t) => d(t, 'priority')]], 'No tasks.')}
        ${this.sec(st, c.id, 'Projects', 'projects', projects, [['Project', (p) => html`<b>${p.name}</b><div class="muted sm">${p.code || ''}</div>`], ['Role', (p) => (p.managerId === mid ? 'Manager' : 'Member')], ['Status', (p) => d(p, 'status')], ['Due', (p) => d(p, 'due')]], 'No projects.')}
        ${this.sec(st, c.id, 'Sign-in & security history', 'audit', sec, [['When', (a) => d(a, 'at')], ['Event', (a) => badge(String(a.action || '').replace(/_/g, ' '), /fail|lock/.test(a.action) ? 'red' : 'grey')], ['Details', (a) => a.summary || '']], 'Nothing logged.')}
        <div class="card"><div class="sc-filters"><h3 class="grow" style="margin:0">Everything this employee did <span class="cnt">${acts.length}</span></h3><input type="search" id="sc-uaq" placeholder="Search actions" value="${this.st.uaq}"></div>
          ${this.tbl(['When', 'Action', 'Module', 'Details'], shown.slice(0, 500).map((a) => html`<tr class="sc-row" data-act="sc:rec" data-co="${c.id}" data-coll="audit" data-i="${st.audit.indexOf(a)}"><td class="sc-nowrap">${d(a, 'at')}</td><td>${badge(String(a.action || '').replace(/_/g, ' '), 'grey')}</td><td>${a.module || ''}</td><td>${a.summary || ''}</td></tr>`), 'No actions recorded.')}${shown.length > 500 ? html`<p class="muted sm">first 500 shown</p>` : ''}</div>`;
    }
  });

  /* Employee / client pages live under a company: #/saasctl/co/<id>/user/<uid>, /client/<cid>. */
  const company0 = S.company.bind(S);
  S.company = function (id, tab, sub) {
    if (tab === 'user' || tab === 'client') {
      const c = this.need('co:' + id, { action: 'adm_company', id }); if (!c) return this.load(); if (c.error) return this.err(c);
      return tab === 'user' ? this.userPage(c, sub) : this.clientPage(c, sub);
    }
    return company0(id, tab, sub);
  };
  /* Owner changes to a company also refresh its data view and the Users / Clients pages. */
  const drop0 = S.drop.bind(S);
  S.drop = function (...keys) { const more = []; keys.forEach((k) => { if (String(k).startsWith('co:')) more.push('data:' + k.slice(3), 'people'); if (k === 'cos') more.push('people'); }); return drop0(...keys, ...more); };
  const mount0 = S.mount.bind(S);
  S.mount = function (main, p) {
    mount0(main, p);
    const on = (sel, key) => { const el = main.querySelector(sel); if (!el) return; el[el.tagName === 'SELECT' ? 'onchange' : 'oninput'] = (e) => { this.st[key] = e.target.value; Router.refresh(); }; };
    on('#sc-uq', 'uq'); on('#sc-uco', 'uco'); on('#sc-ust', 'ust'); on('#sc-kq', 'kq'); on('#sc-kco', 'kco'); on('#sc-ccq', 'ccq'); on('#sc-rq', 'rq'); on('#sc-uaq', 'uaq');
  };

  act('sc:rec', (a) => {
    const j = S.c['data:' + a.dataset.co]; if (!j || !j.data) return; const st = j.data; S.curCo = a.dataset.co;
    const arr = st[a.dataset.coll]; const x = Array.isArray(arr) ? arr[+a.dataset.i] : null; if (!x) return;
    const title = `${NAMES[a.dataset.coll] || S.label(a.dataset.coll)}: ${x.code || x.number || x.name || x.title || x.username || x.summary || x.id || ''}`.slice(0, 90);
    const m = Modal.open({ title, size: 'lg', body: html`<div class="sc-recbody">${S.fields(st, x)}</div>`, foot: html`<button type="button" class="btn ghost" data-copy>${icon('copy')} Copy as JSON</button><button type="button" class="btn primary" data-close>Close</button>` });
    m.el.querySelector('[data-copy]').onclick = () => { navigator.clipboard.writeText(JSON.stringify(x, null, 2)).then(() => toast('Copied.')).catch(() => toast('Copy not allowed here.', 'warn')); };
    m.el.addEventListener('click', (e) => { if (e.target.closest('a[href^="#/saasctl"]')) m.close(); });
  });
  act('sc:pcsv', (a) => {
    const j = S.c.people; if (!j || !j.users) return; const kind = a.dataset.kind;
    const cols = kind === 'users' ? ['coName', 'co', 'name', 'username', 'code', 'designation', 'role', 'email', 'phone', 'status', 'twofa', 'lastLogin', 'created'] : ['coName', 'co', 'code', 'name', 'business', 'mobile', 'email', 'status', 'assigned', 'created', 'archived'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = (kind === 'users' ? j.users : j.clients).map((r) => cols.map((k) => q(r[k])).join(','));
    S.download(`auraxperts-all-${kind}-${new Date().toISOString().slice(0, 10)}.csv`, '\ufeff' + [cols.join(','), ...rows].join('\r\n'), 'text/csv');
  });
  /* Settings > Database: where the CRM data lives (Upstash Redis or Supabase) and the one-time copy to Supabase. */
  const owners0 = S.ownersCard.bind(S);
  S.ownersCard = function () { return html`${owners0()}${this.dbCard()}`; };
  S.dbCard = function () {
    const j = this.need('db', { action: 'adm_db_status' }); if (!j) return html`<div class="card">${skeleton(3)}</div>`; if (j.error) return this.err(j);
    const d = j.db, supa = d.mode === 'supabase';
    const n = (x) => (typeof x === 'number' ? html` · <b>${x.toLocaleString('en-US')}</b> keys` : '');
    const row = (name, ok, txt) => html`<tr><td><b>${name}</b></td><td>${ok ? badge('Connected', 'green') : badge('Not ready', 'grey')}</td><td>${txt}</td></tr>`;
    const up = d.upSet ? (d.upErr ? html`<span class="err">${d.upErr}</span>` : html`Vercel Storage${n(d.upKeys)}`) : html`<span class="muted">not set</span>`;
    const sb = d.supaSet ? (d.supaOk ? html`${d.supaHost || 'Supabase project'}${n(d.supaKeys)}` : html`<span class="err">${d.supaErr || 'Not reachable'}</span>${d.supaHost && !String(d.supaErr || '').includes(d.supaHost) ? html` <span class="muted sm">(${d.supaHost})</span>` : ''}`) : html`<span class="muted">SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set in Vercel yet</span>`;
    const next = supa ? html`<div class="note ok">${icon('check')} The CRM is running on Supabase. To go back to Upstash, remove CRM_DB in Vercel and redeploy.</div>`
      : !d.supaSet ? html`<div class="note">${icon('server')} To move to Supabase: create a Supabase project, run <b>supabase/crm_kv.sql</b> in its SQL Editor, add <b>SUPABASE_URL</b> and <b>SUPABASE_SERVICE_ROLE_KEY</b> in Vercel, then redeploy and come back here.</div>`
      : !d.supaOk ? html`<div class="note warn">${icon('server')} Supabase is set in Vercel but not ready yet. Check the URL and key, and run supabase/crm_kv.sql in the Supabase SQL Editor.</div>`
      : html`<div class="note">${icon('server')} Supabase is ready. 1) Copy the data. 2) In Vercel add <b>CRM_DB</b> = <b>supabase</b> and redeploy. Do this at a quiet time: changes made between the copy and the redeploy stay in Upstash.</div>`;
    return html`<div class="card"><div class="card-h"><h3>Database</h3><span class="muted sm">where all company data is stored</span></div>
      <p>Now using: ${supa ? badge('Supabase', 'green') : badge('Upstash Redis', 'blue')}</p>
      ${this.tbl(['Database', 'Status', ''], [row('Upstash Redis', d.upSet && !d.upErr, up), row('Supabase', d.supaOk, sb)])}
      ${next}<div data-dbprog class="muted sm" style="margin:8px 0"></div>
      <div class="sc-bar">${btn('Check again', 'sc:dbtest', { cls: 'ghost' })}<span class="grow"></span>${d.supaOk && d.upSet && !d.upErr ? btn(supa ? 'Copy missing data from Upstash' : 'Copy data to Supabase', 'sc:dbcopy', { cls: supa ? 'ghost' : 'primary', icon: 'upload' }) : ''}</div></div>`;
  };
  act('sc:dbtest', () => { S.drop('db'); Router.refresh(); });
  let copying = false;
  act('sc:dbcopy', async (a) => {
    if (copying) return;
    const d = S.c.db && S.c.db.db; const supa = d && d.mode === 'supabase';
    if (!(await confirmDlg(supa ? 'Copy keys that Supabase does not have yet from Upstash? Data already in Supabase is not changed.' : 'Copy all CRM data from Upstash to Supabase now? Data already in Supabase is replaced by the Upstash copy. Upstash is not changed.', { ok: 'Copy' }))) return;
    copying = true; a.disabled = true;
    const prog = (t) => { const el = document.querySelector('[data-dbprog]'); if (el) el.textContent = t; };
    let cursor = '0', read = 0, written = 0, pages = 0;
    try {
      do {
        const r = await S.call({ action: 'adm_db_copy', cursor });
        cursor = r.cursor; read += r.read; written += r.written; pages++;
        prog(`Copying… ${read.toLocaleString('en-US')} keys read, ${written.toLocaleString('en-US')} written`);
        if (r.done) break;
      } while (pages < 100000);
      toast(`Copy finished: ${written.toLocaleString('en-US')} keys written to Supabase.`);
      S.drop('db', 'olog'); Router.refresh();
      setTimeout(() => prog(`Last copy: ${read.toLocaleString('en-US')} keys read, ${written.toLocaleString('en-US')} written.`), 50);
    } catch (e) { prog('Copy stopped: ' + e.message + ' (press Copy again to continue from the start; copying twice is safe).'); toast(e.message, 'warn'); }
    finally { copying = false; a.disabled = false; }
  });
})();
