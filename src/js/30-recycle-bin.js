/* ==========================================================================
   30-recycle-bin.js — Recycle Bin for every deleted record.
   Deleting a client, credential, task, invoice (with its payments), payment,
   expense, document / file, team member, user, service record, deadline, note,
   project, bank account, messaging contact, vendor, vendor bill or vendor
   payment moves it to Store.s.trash instead of erasing it. From the Recycle Bin
   page it can be viewed, restored (with the client / invoice / vendor it needs)
   or deleted for good. Items are removed automatically after
   settings.binDays (default 30, 0 = keep until emptied). Document files stay
   in storage until the document is deleted for good.
   ========================================================================== */
const binCName = (id) => { const c = id && DB.client(id); return c ? `${c.code} · ${c.name}` : ''; };
const BIN_TYPES = {
  clients: { label: 'Client', module: 'clients', name: (x) => `${x.code || ''} · ${x.name || ''}`, sub: (x) => [x.mobile || x.phone, x.email, x.businessName].filter(Boolean).join(' · '), link: (x) => '#/clients/' + x.code, code: 'client' },
  creds: { label: 'Credential', module: 'vault', name: (x) => (typeof Vault !== 'undefined' && Vault.typeName ? Vault.typeName(x) : 'Credential'), sub: (x) => binCName(x.clientId), link: () => '#/vault' },
  tasks: { label: 'Task', module: 'tasks', name: (x) => `${x.code || ''} · ${x.title || ''}`, sub: (x) => binCName(x.clientId), link: (x) => '#/tasks/' + x.code, code: 'task' },
  invoices: { label: 'Invoice', module: 'invoices', name: (x) => x.number, sub: (x) => [binCName(x.clientId), money(DB.invTotal(x).total)].filter(Boolean).join(' · '), link: (x) => '#/invoices/' + x.number, code: 'inv', field: 'number' },
  payments: { label: 'Payment received', module: 'invoices', name: (x) => x.number || 'Payment', sub: (x) => [money(x.amount), binCName(x.clientId), (DB.invoice(x.invoiceId) || {}).number].filter(Boolean).join(' · '), code: 'rcpt', field: 'number' },
  expenses: { label: 'Expense', module: 'invoices', name: (x) => x.number || 'Expense', sub: (x) => [money(x.amount), Lists.name('expenseCategories', x.category), x.payee].filter(Boolean).join(' · '), code: 'exp', field: 'number' },
  documents: { label: 'Document', module: 'documents', name: (x) => `${x.code || ''} ${x.name || ''}`.trim(), sub: (x) => [binCName(x.clientId), x.projectId ? (DB.project(x.projectId) || {}).name : '', `${(x.versions || []).length} version(s)`].filter(Boolean).join(' · '), link: () => '#/documents', code: 'doc' },
  team: { label: 'Team member', module: 'team', name: (x) => `${x.code || ''} · ${x.name || ''}`, sub: (x) => [Lists.name('designations', x.designation), x.email].filter((v) => v && v !== '—').join(' · '), link: () => '#/team', code: 'emp' },
  users: { label: 'User', module: 'users', name: (x) => `${x.name || ''} (${x.username})`, sub: (x) => (Auth.role(x) || {}).name || '' },
  services: { label: 'Service record', module: 'services', name: (x) => Lists.name('services', x.service), sub: (x) => [binCName(x.clientId), x.period].filter(Boolean).join(' · '), link: () => '#/services' },
  compliance: { label: 'Deadline', module: 'compliance', name: (x) => x.name, sub: (x) => Lists.name('authorities', x.authority), link: () => '#/compliance' },
  notes: { label: 'Client note', module: 'clients', name: (x) => String(x.text || '').slice(0, 80), sub: (x) => binCName(x.clientId) },
  projects: { label: 'Project', module: 'projects', name: (x) => `${x.code || ''} · ${x.name || ''}`, sub: (x) => binCName(x.clientId), link: (x) => '#/projects/' + x.code, code: 'prj' },
  accounts: { label: 'Bank account', module: 'invoices', name: (x) => x.name, sub: (x) => (x.type === 'bank' ? 'Bank account' : 'Cash') },
  axContacts: { label: 'Messaging contact', module: 'messaging', name: (x) => x.name, sub: (x) => [x.phone, x.email, x.company].filter(Boolean).join(' · ') },
  vendors: { label: 'Vendor', module: 'invoices', name: (x) => `${x.code || ''} · ${x.name || ''}`, sub: (x) => [x.phone, x.email].filter(Boolean).join(' · '), code: 'vend' },
  bills: { label: 'Vendor bill', module: 'invoices', name: (x) => `${x.number}${x.vendorRef ? ' (' + x.vendorRef + ')' : ''}`, sub: (x) => [(typeof Payables !== 'undefined' ? Payables.vendorName(x.vendorId) : ''), typeof Payables !== 'undefined' ? money(Payables.total(x).total) : ''].filter(Boolean).join(' · '), code: 'bill', field: 'number' },
  billPayments: { label: 'Vendor payment', module: 'invoices', name: (x) => x.number, sub: (x) => [money(x.amount), typeof Payables !== 'undefined' ? Payables.vendorName(x.vendorId) : ''].filter(Boolean).join(' · '), code: 'vpay', field: 'number' }
};
/* Record fields never shown in the preview. */
const BIN_HIDE = /^(password|pass|hash|salt|pwHash|secret|secrets|totp|twofa|photo|logo|layout|key|iv|cipher|token|_.*)$/i;

const Bin = {
  ensure() { const s = Store.s; if (!Array.isArray(s.trash)) s.trash = []; if (s.settings && s.settings.binDays === undefined) s.settings.binDays = 30; },
  all() { this.ensure(); return Store.s.trash; },
  days() { const d = Number((Store.s.settings || {}).binDays); return Number.isFinite(d) ? d : 30; },
  type(e) { return BIN_TYPES[e.coll] || { label: 'Record', module: e.module || 'settings', name: () => e.label || 'Record', sub: () => '' }; },
  name(e) { try { return this.type(e).name(e.item) || e.label; } catch (err) { return e.label || 'Record'; } },
  sub(e) { try { return this.type(e).sub(e.item) || ''; } catch (err) { return ''; } },
  expiresIn(e) { const d = this.days(); return d ? Math.max(0, d - daysBetween(String(e.deletedAt).slice(0, 10), today())) : null; },
  /* Items this user may see: module permission + assigned-client scope. */
  visible() {
    return this.all().filter((e) => Auth.can(this.type(e).module) && this.scopeOk(e));
  },
  /* Assigned-only roles / branch view: only records of their own clients (also when that client is in the bin). */
  scopeOk(e) {
    const x = e.item || {}; if (!Auth.assignedOnly() && !UIState.branch) return true;
    const own = (c) => !!c && (!Auth.assignedOnly() || c.assignedTo === Auth.memberId()) && (!UIState.branch || c.branch === UIState.branch);
    if (e.coll === 'clients') return own(x);
    if (!x.clientId) return !Auth.assignedOnly() && !UIState.branch;
    if (Auth.canSeeClient(x.clientId)) return true;
    const ce = this.all().find((b) => b.coll === 'clients' && b.item && b.item.id === x.clientId); return !!ce && own(ce.item);
  },
  entry(coll, item, label, module, extra) {
    return { id: uid('bin'), coll, item, label: label || '', module: module || this.type({ coll }).module, extra: extra || null, idx: Array.isArray(Store.s[coll]) ? Store.s[coll].indexOf(item) : -1, deletedAt: new Date().toISOString(), deletedBy: Auth.user ? Auth.user.name : 'System', deletedById: Auth.user ? Auth.user.id : '' };
  },
  add(e) { const t = this.all(); t.unshift(e); if (t.length > 3000) t.splice(3000).forEach((x) => this.dropFiles(x)); return e; },
  /* Remove a record from its collection into the bin. mutate(s) runs extra changes in the same commit. */
  removeWith(coll, item, label, module, extra, mutate) {
    const arr = Store.s[coll]; const idx = arr ? arr.indexOf(item) : -1; if (idx < 0) return null;
    const e = this.entry(coll, item, label, module, extra);
    Store.commit((s) => { if (mutate) mutate(s); s[coll].splice(s[coll].indexOf(item), 1); this.add(e); });
    Auth.audit('delete', module, `Deleted ${label} (moved to the Recycle Bin)`, { recordId: item.id, old: extra ? Object.assign({ record: item }, extra) : item });
    this.toastDeleted(e);
    return e;
  },
  toastDeleted(e) {
    toast(`${e.label || this.type(e).label} moved to the Recycle Bin`, 'ok', { timeout: 6000, undo: () => this.restore(e, { undo: true }) });
  },
  /* Bin entries this one needs (its client / invoice / vendor / bill / project is also in the bin). */
  needs(e) {
    const x = e.item || {}; const out = []; const find = (coll, id) => id && this.all().find((b) => b.coll === coll && b.item && b.item.id === id);
    [['clients', x.clientId], ['invoices', e.coll === 'payments' ? x.invoiceId : ''], ['vendors', x.vendorId], ['bills', e.coll === 'billPayments' ? x.billId : ''], ['projects', e.coll === 'tasks' || e.coll === 'documents' ? x.projectId : '']]
      .forEach(([c, id]) => { const b = find(c, id); if (b && b !== e) out.push(b); });
    return out;
  },
  /* Make a restored record's code / number unique again if a new record took it meanwhile. */
  fixCode(e) {
    const T = this.type(e); const f = T.field || 'code'; const x = e.item; if (!T.code || !x[f]) return '';
    if (!(Store.s[e.coll] || []).some((y) => y !== x && y[f] === x[f])) return '';
    const old = x[f]; x[f] = T.code === 'client' ? Store.clientCode(x.name) : Store.next(T.code); return ` (its number ${old} was in use, now ${x[f]})`;
  },
  canRestore() { return Auth.can('recyclebin', 'edit'); },
  async restore(e, opts = {}) {
    if (!this.all().includes(e)) return false;
    if (!opts.undo && !this.canRestore()) { toast('Your role cannot restore from the Recycle Bin', 'warn'); return false; }
    const T = this.type(e); const x = e.item;
    if (!opts.undo && !opts.noDeps) {
      const need = this.needs(e);
      if (need.length && await confirmDlg(html`<b>${this.name(e)}</b> belongs to ${need.map((n) => html`<b>${this.type(n).label.toLowerCase()} ${this.name(n)}</b>`)}, which ${need.length > 1 ? 'are' : 'is'} also in the Recycle Bin. Restore ${need.length > 1 ? 'them' : 'it'} too?`, { ok: 'Restore both' })) {
        for (const n of need) await this.restore(n, { noDeps: true, quiet: true });
      }
    }
    if (e.coll === 'axContacts') {
      if (typeof AX === 'undefined') { toast('Messaging is not available', 'warn'); return false; }
      const j = await AX.run('contact_save', { contact: x }); if (!j) return false;
      Store.commit(() => { this.all().splice(this.all().indexOf(e), 1); });
      Auth.audit('restore', 'messaging', `Restored messaging contact ${x.name}`); if (!opts.quiet) toast(`Contact ${x.name} restored`); return true;
    }
    const arr = Store.s[e.coll]; if (!Array.isArray(arr)) { toast('This kind of record cannot be restored in this version', 'err'); return false; }
    if (arr.some((y) => y.id === x.id)) { Store.commit(() => { this.all().splice(this.all().indexOf(e), 1); }); if (!opts.quiet) toast('This record already exists — removed from the bin', 'info'); return true; }
    if (e.coll === 'users' && arr.some((u) => String(u.username).toLowerCase() === String(x.username).toLowerCase())) { toast(`Username "${x.username}" is now used by another user. Rename that user first.`, 'err', { timeout: 7000 }); return false; }
    let note = '';
    Store.commit((s) => {
      note = this.fixCode(e);
      s[e.coll].splice(e.idx >= 0 ? Math.min(e.idx, s[e.coll].length) : s[e.coll].length, 0, x);
      const ex = e.extra || {};
      if (e.coll === 'invoices' && ex.payments) ex.payments.forEach((p) => { if (!s.payments.some((y) => y.id === p.id)) s.payments.push(p); });
      if (e.coll === 'bills' && ex.payments) { s.billPayments = s.billPayments || []; ex.payments.forEach((p) => { if (!s.billPayments.some((y) => y.id === p.id)) s.billPayments.push(p); }); }
      if (e.coll === 'projects' && ex.tasks) s.tasks.forEach((t) => { if (ex.tasks.includes(t.id) && !t.projectId) t.projectId = x.id; });
      if (x.clientId && ['invoices', 'tasks', 'documents', 'services', 'creds', 'projects'].includes(e.coll)) Timeline.add(x.clientId, 'status', `${T.label} ${this.name(e)} restored from the Recycle Bin`);
      this.all().splice(this.all().indexOf(e), 1);
    });
    Auth.audit('restore', e.module || T.module, `${opts.undo ? 'Undo delete' : 'Restored from the Recycle Bin'}: ${T.label} ${this.name(e)}${note}`, { recordId: x.id });
    if (!opts.quiet) toast(`${T.label} ${this.name(e)} restored${note}`, 'ok', { timeout: note ? 7000 : 3200 });
    return true;
  },
  /* Files that belong only to this bin entry (document versions, bill attachments). */
  dropFiles(e) {
    const vids = []; const x = e.item || {};
    if (e.coll === 'documents') (x.versions || []).forEach((v) => vids.push(v.vid));
    if (e.coll === 'bills') (x.files || []).forEach((f) => vids.push(f.vid));
    const live = new Set(); (Store.s.documents || []).forEach((d) => (d.versions || []).forEach((v) => live.add(v.vid))); (Store.s.bills || []).forEach((b) => (b.files || []).forEach((f) => live.add(f.vid)));
    vids.filter((v) => v && !live.has(v)).forEach((v) => { IDB.del('blobs', v).catch(() => {}); if (typeof Cloud !== 'undefined' && Cloud.delBlob) Cloud.delBlob(v).catch(() => {}); });
  },
  purge(list, why) {
    if (!list.length) return;
    Store.commit(() => { const t = this.all(); list.forEach((e) => { const i = t.indexOf(e); if (i >= 0) t.splice(i, 1); }); });
    list.forEach((e) => this.dropFiles(e));
    Auth.audit('delete', 'recyclebin', `${why || 'Deleted for good'}: ${list.length > 3 ? `${list.length} item(s)` : list.map((e) => `${this.type(e).label} ${this.name(e)}`).join(', ')}`);
  },
  /* Remove items older than the retention period (runs on sign-in and every hour). */
  autoPurge() {
    if (!Store.s || !Auth.user) return; this.ensure(); const d = this.days(); if (!d) return;
    const old = this.all().filter((e) => daysBetween(String(e.deletedAt).slice(0, 10), today()) >= d);
    if (old.length) this.purge(old, `Removed after ${d} days in the Recycle Bin`);
  },
  /* ---------- views ---------- */
  preview(e) {
    const x = e.item || {}; const T = this.type(e);
    const label = (k) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/ Id$/, '');
    const val = (k, v) => {
      if (v === null || v === undefined || v === '') return null;
      if (k === 'clientId') return binCName(v) || v; if (k === 'assignedTo' || k === 'managerId' || k === 'ownerId' || k === 'memberId') return DB.memberName(v);
      if (k === 'accountId') return Accounts.name(v); if (k === 'vendorId' && typeof Payables !== 'undefined') return Payables.vendorName(v); if (k === 'invoiceId') return (DB.invoice(v) || {}).number || v; if (k === 'projectId') return (DB.project(v) || {}).name || v; if (k === 'roleId') return (Store.s.roles.find((r) => r.id === v) || {}).name || v;
      if (Array.isArray(v)) return v.length ? `${v.length} item(s)` : null;
      if (typeof v === 'object') return null; if (typeof v === 'boolean') return v ? 'Yes' : 'No';
      if (/(At|^date|^due|^start|^expiry)$/.test(k) && /^\d{4}-\d\d-\d\d/.test(v)) return String(v).length > 10 ? fmtDateTime(v) : fmtDate(v);
      return String(v).length > 300 ? String(v).slice(0, 300) + '…' : String(v);
    };
    const rows = Object.keys(x).filter((k) => !BIN_HIDE.test(k) && k !== 'id').map((k) => [label(k), val(k, x[k])]).filter(([, v]) => v !== null);
    if (e.coll === 'creds' && x.fields) Object.entries(x.fields).forEach(([k, v]) => { if (v && typeof v !== 'object') rows.push([k, String(v)]); });
    const items = Array.isArray(x.items) && x.items.length ? html`<table class="tbl"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th></tr></thead><tbody>${x.items.map((it) => html`<tr><td>${it.desc || Lists.name('services', it.service)}</td><td class="num">${it.qty}</td><td class="num">${money(it.rate)}</td></tr>`)}</tbody></table>` : '';
    const ex = e.extra || {}; const exTxt = [ex.payments && ex.payments.length ? `${ex.payments.length} payment(s) will be restored with it` : '', ex.tasks && ex.tasks.length ? `${ex.tasks.length} task(s) will be linked again` : ''].filter(Boolean);
    Modal.open({ title: `${T.label}: ${this.name(e)}`, size: 'lg',
      body: html`<p class="muted sm">Deleted by <b>${e.deletedBy}</b> on ${fmtDateTime(e.deletedAt)}${this.expiresIn(e) !== null ? ` · removed for good in ${this.expiresIn(e)} day(s)` : ''}.${e.coll === 'creds' ? ' Passwords stay encrypted.' : ''}</p>${exTxt.length ? html`<p class="note sm">${exTxt.join(' · ')}.</p>` : ''}${kv(rows)}${items}`,
      foot: html`<button type="button" class="btn ghost" data-close>Close</button>${Auth.can('recyclebin', 'delete') ? btn('Delete forever', 'bin:purge', { id: e.id, cls: 'ghost danger-txt', icon: 'trash' }) : ''}${this.canRestore() ? btn('Restore', 'bin:restore', { id: e.id, cls: 'primary', icon: 'restore' }) : ''}` });
  },
  settings() {
    formModal({ title: 'Recycle Bin settings', size: 'sm', submit: 'Save',
      fields: [{ name: 'binDays', label: 'Keep deleted items for (days)', type: 'number', min: 0, max: 3650, required: true, help: '0 = keep until the bin is emptied. Older items are deleted for good automatically.' }],
      values: { binDays: this.days() },
      onSubmit: (v) => { const d = Math.max(0, Math.round(Number(v.binDays) || 0)); Store.commit((s) => { s.settings.binDays = d; }); Auth.audit('edit', 'settings', `Recycle Bin keeps items for ${d || 'unlimited'} days`); toast('Saved'); this.autoPurge(); } });
  },
  render() {
    const f = vs('bin', {}); const all = this.visible(); const st = tstate('bin');
    const types = [...new Set(all.map((e) => e.coll))].map((c) => ({ value: c, label: this.type({ coll: c }).label })).sort((a, b) => a.label.localeCompare(b.label));
    const people = [...new Set(all.map((e) => e.deletedBy))].sort().map((p) => ({ value: p, label: p }));
    const rows = all.filter((e) => (!f.type || e.coll === f.type) && (!f.by || e.deletedBy === f.by) && inRange(String(e.deletedAt).slice(0, 10), f.from, f.to) && textMatch(f.q, this.name(e), this.sub(e), e.label, this.type(e).label, e.deletedBy));
    const canR = this.canRestore(); const canP = Auth.can('recyclebin', 'delete'); const d = this.days();
    const soon = all.filter((e) => { const n = this.expiresIn(e); return n !== null && n <= 3; }).length;
    const counts = {}; all.forEach((e) => { counts[e.coll] = (counts[e.coll] || 0) + 1; });
    return html`${pageHead('Recycle Bin', d ? `Deleted records are kept here for ${d} days, then removed for good. Restore anything deleted by mistake.` : 'Deleted records are kept here until the bin is emptied.', html`${Auth.can('settings', 'edit') ? btn('Settings', 'bin:settings', { cls: 'ghost', icon: 'settings' }) : ''}${Auth.can('recyclebin', 'export') && all.length ? btn('Export', 'bin:export', { cls: 'ghost', icon: 'download' }) : ''}${canP && all.length ? btn('Empty bin', 'bin:empty', { cls: 'ghost danger-txt', icon: 'trash' }) : ''}`)}
      <div class="kpis sm4"><div class="kpi"><small>Items in the bin</small><b>${all.length}</b></div><div class="kpi"><small>Deleted today</small><b>${all.filter((e) => String(e.deletedAt).slice(0, 10) === today()).length}</b></div><div class="kpi ${soon ? 'warn' : ''}"><small>Removed for good within 3 days</small><b>${soon}</b></div><div class="kpi"><small>Kept for</small><b>${d ? d + ' days' : 'Until emptied'}</b></div></div>
      ${types.length > 1 ? html`<div class="bin-chips"><button type="button" class="bin-chip ${!f.type ? 'on' : ''}" data-vs-set="bin.type" data-val="">All <b>${all.length}</b></button>${types.map((t) => html`<button type="button" class="bin-chip ${f.type === t.value ? 'on' : ''}" data-vs-set="bin.type" data-val="${t.value}">${t.label} <b>${counts[t.value]}</b></button>`)}</div>` : ''}
      <div class="card filters">${fInput('bin.q', 'Search name, number, client…')}${fSelect('bin.type', 'All types', types)}${fSelect('bin.by', 'Deleted by anyone', people)}${fDate('bin.from', 'From')}${fDate('bin.to', 'To')}</div>
      ${st.sel.size ? html`<div class="bulk card"><b>${st.sel.size} selected</b>${canR ? btn('Restore selected', 'bin:restoresel', { cls: 'sm primary', icon: 'restore' }) : ''}${canP ? btn('Delete forever', 'bin:purgesel', { cls: 'sm danger' }) : ''}${btn('Clear', 'bin:clearsel', { cls: 'sm ghost' })}</div>` : ''}
      <div class="card p0">${dataTable('bin', { rows, selectable: canR || canP,
        empty: emptyState(all.length ? 'Nothing matches the filters' : 'The Recycle Bin is empty', all.length ? 'Change the filters to see more.' : 'Deleted clients, credentials, invoices, tasks, documents and other records appear here and can be restored.'),
        cols: [
          { key: 'type', label: 'Type', get: (e) => this.type(e).label, render: (e) => badge(this.type(e).label, 'grey') },
          { key: 'name', label: 'Record', get: (e) => this.name(e), render: (e) => html`<a href="#" data-act="bin:view" data-id="${e.id}"><b>${this.name(e)}</b></a>${this.sub(e) ? html`<br><small class="muted">${this.sub(e)}</small>` : ''}${e.extra && e.extra.payments && e.extra.payments.length ? html`<br><small class="muted">+ ${e.extra.payments.length} payment(s)</small>` : ''}` },
          { key: 'deletedBy', label: 'Deleted by' },
          { key: 'deletedAt', label: 'Deleted on', render: (e) => fmtDateTime(e.deletedAt) },
          { key: 'exp', label: 'Removed in', get: (e) => this.expiresIn(e) ?? 99999, render: (e) => { const n = this.expiresIn(e); return n === null ? html`<span class="muted">—</span>` : html`<span class="${n <= 3 ? 'late-txt' : ''}">${n} day${n === 1 ? '' : 's'}</span>`; } },
          { key: 'a', label: '', sort: false, cls: 'act', render: (e) => html`<div class="row-acts show">${btn('', 'bin:view', { id: e.id, icon: 'eye', cls: 'icon-btn sm', title: 'View' })}${canR ? btn('Restore', 'bin:restore', { id: e.id, cls: 'sm primary', icon: 'restore' }) : ''}${canP ? btn('', 'bin:purge', { id: e.id, icon: 'trash', cls: 'icon-btn sm danger-txt', title: 'Delete forever' }) : ''}</div>` }
        ] })}</div>`;
  }
};

/* ---------- Every Rec.remove() now goes to the bin ---------- */
Rec.remove = function (coll, item, label, module, after) {
  const e = Bin.removeWith(coll, item, label, module);
  /* Document files must stay while the document is in the bin: skip the old "delete the file" callback. */
  if (e && after && coll !== 'documents') after(item);
};

/* ---------- Deletes that did not use Rec.remove ---------- */
act('inv:del', async (a) => {
  const i = invOf(a); if (!i) return; const p = Store.s.payments.filter((x) => x.invoiceId === i.id);
  if (!(await confirmDlg(html`Delete invoice <b>${i.number}</b>${p.length ? html` and its ${p.length} payment(s)` : ''}?<br><small class="muted">It goes to the Recycle Bin and can be restored.</small>`, { danger: true, ok: 'Delete' }))) return;
  Bin.removeWith('invoices', i, `Invoice ${i.number}${p.length ? ` with ${p.length} payment(s)` : ''}`, 'invoices', { payments: p }, (s) => { s.payments = s.payments.filter((x) => x.invoiceId !== i.id); });
  location.hash = '#/invoices';
});
act('prj:del', async (a) => {
  const p = prjOf(a); if (!p) return; const linked = Projects.tasks(p).map((t) => t.id);
  if (!(await confirmDlg(html`Delete project <b>${p.name}</b>?${linked.length ? html`<br><small class="muted">${linked.length} linked task(s) stay in Tasks but are unlinked from the project.</small>` : ''}<br><small class="muted">It goes to the Recycle Bin and can be restored.</small>`, { danger: true, ok: 'Delete' }))) return;
  Bin.removeWith('projects', p, `Project ${p.code} "${p.name}"`, 'projects', { tasks: linked }, (s) => { s.tasks.forEach((t) => { if (t.projectId === p.id) delete t.projectId; }); });
  location.hash = '#/projects';
});
act('acc:del', async (a) => {
  const acc = Accounts.get(a.dataset.id); if (!acc || acc.system) return;
  if (Accounts.usage(acc)) { toast(`"${acc.name}" has ${Accounts.usage(acc)} transaction(s) and cannot be deleted`, 'warn'); return; }
  if (!(await confirmDlg(html`Delete account <b>${acc.name}</b>?`, { danger: true, ok: 'Delete' }))) return;
  vs('invoices').acc = ''; Bin.removeWith('accounts', acc, `Account "${acc.name}"`, 'invoices');
});
/* Messaging contacts live on the messaging server: keep a copy in the bin, restore = save it back. */
const binAxDel = async (list) => {
  if (!list.length) return false;
  if (!(await AX.run('contact_del', { ids: list.map((c) => c.id) }))) return false;
  const es = list.map((c) => Bin.entry('axContacts', clone(c), `Contact ${c.name}`, 'messaging'));
  Store.commit(() => { es.forEach((e) => Bin.add(e)); });
  Auth.audit('delete', 'messaging', `Deleted ${list.length === 1 ? 'contact ' + list[0].name : list.length + ' contacts'} (moved to the Recycle Bin)`);
  if (es.length === 1) Bin.toastDeleted(es[0]); else toast(`${es.length} contacts moved to the Recycle Bin`, 'ok', { timeout: 6000, undo: async () => { for (const e of es) await Bin.restore(e, { undo: true, quiet: true }); toast('Contacts restored'); } });
  return true;
};
act('ax:ct-del', async (a) => { const c = AX.contact(a.dataset.id); if (c && (await confirmDlg(html`Delete contact <b>${c.name}</b>?`, { danger: true, ok: 'Delete' }))) await binAxDel([c]); });
act('ax:ct-bulkdel', async () => { const st = tstate('ax-contacts'); const ids = [...st.sel]; if (!(await confirmDlg(`Delete ${ids.length} contact(s)?`, { danger: true, ok: 'Delete' }))) return; if (await binAxDel(ids.map((id) => AX.contact(id)).filter(Boolean))) st.sel.clear(); });

/* ---------- Recycle Bin page actions ---------- */
const binOf = (a) => Bin.all().find((e) => e.id === a.dataset.id);
act('bin:view', (a, ev) => { if (ev) ev.preventDefault(); const e = binOf(a); if (e) Bin.preview(e); });
act('bin:restore', async (a) => { const e = binOf(a); if (!e) return; if (await Bin.restore(e)) Modal.closeAll(); });
act('bin:purge', async (a) => { const e = binOf(a); if (!e || !(await confirmDlg(html`Delete <b>${Bin.name(e)}</b> for good? This cannot be undone.`, { danger: true, ok: 'Delete forever' }))) return; Modal.closeAll(); Bin.purge([e]); toast('Deleted for good'); });
act('bin:clearsel', () => { tstate('bin').sel.clear(); Router.refresh(); });
act('bin:restoresel', async () => {
  const st = tstate('bin'); const list = Bin.all().filter((e) => st.sel.has(e.id)); let n = 0;
  for (const e of list) if (Bin.all().includes(e) && await Bin.restore(e, { quiet: true })) n++;
  st.sel.clear(); toast(`${n} of ${list.length} item(s) restored`); Router.refresh();
});
act('bin:purgesel', async () => {
  const st = tstate('bin'); const list = Bin.all().filter((e) => st.sel.has(e.id));
  if (!list.length || !(await confirmDlg(html`Delete <b>${list.length}</b> item(s) for good? This cannot be undone.`, { danger: true, ok: 'Delete forever' }))) return;
  Bin.purge(list); st.sel.clear(); toast(`${list.length} item(s) deleted for good`);
});
act('bin:empty', async () => {
  const list = Bin.visible(); if (!list.length) return;
  if (!(await confirmDlg(html`Empty the Recycle Bin? <b>${list.length}</b> item(s) will be deleted for good. This cannot be undone.`, { danger: true, ok: 'Empty bin' }))) return;
  Bin.purge(list, 'Recycle Bin emptied'); toast('Recycle Bin emptied');
});
act('bin:settings', () => Bin.settings());
act('bin:export', () => {
  const H = ['Type', 'Record', 'Details', 'Deleted by', 'Deleted on', 'Removed in (days)'];
  downloadFile(`recycle-bin-${today()}.csv`, toCSV(H, Bin.visible().map((e) => [Bin.type(e).label, Bin.name(e), Bin.sub(e), e.deletedBy, fmtDateTime(e.deletedAt), Bin.expiresIn(e) ?? ''])), 'text/csv');
  Auth.audit('export', 'recyclebin', 'Recycle Bin list exported');
});

/* ---------- Plug into the app ---------- */
if (!ICONS.restore) ICONS.restore = 'M13 3a9 9 0 0 0-9 9H1l3.9 3.9L9 12H6a7 7 0 1 1 2.05 4.95l-1.42 1.42A9 9 0 1 0 13 3zm-1 5v5l4.25 2.52.77-1.28-3.52-2.09V8z';
if (!MODULES.some(([m]) => m === 'recyclebin')) MODULES.push(['recyclebin', 'Recycle Bin']);
Views.bin = { perm: 'recyclebin', render: () => Bin.render() };
const _binNav = Router.nav;
Router.nav = function () {
  const items = _binNav.apply(this, arguments);
  if (Auth.can('recyclebin') && !items.some((x) => x.mod === 'recyclebin')) { let i = items.findIndex((x) => x.mod === 'settings'); if (i < 0) i = items.length; items.splice(i, 0, { mod: 'recyclebin', label: 'Recycle Bin', ic: 'trash', href: '#/bin' }); }
  return items;
};
/* Once: roles that may delete something may also view and restore the bin; roles that edit Settings may also empty it. */
function binSeedPerms() {
  const s = Store.s; if (!s || !s.roles || !s.settings) return; Bin.ensure(); if (s.settings.binPermsSeeded) return;
  s.roles.forEach((r) => {
    if (r.all) return; r.perms = r.perms || {}; if (r.perms.recyclebin) return;
    const canDel = Object.keys(r.perms).some((m) => r.perms[m] && r.perms[m].delete);
    const admin = !!(r.perms.settings && r.perms.settings.edit);
    if (canDel || admin) r.perms.recyclebin = { view: true, create: false, edit: true, delete: admin, export: admin };
  });
  s.settings.binPermsSeeded = true; Store.saveNow();
}
const _binEnter = App.enter;
App.enter = function () { binSeedPerms(); const r = _binEnter.apply(this, arguments); setTimeout(() => Bin.autoPurge(), 1500); return r; };
setInterval(() => Bin.autoPurge(), 60 * 60000);
