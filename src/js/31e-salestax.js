/* ==========================================================================
   31e-salestax.js — Sales Tax.
   A) Client returns: each client's sales tax registrations (FBR, PRA, SRB,
      KPRA, BRA, ICT …) and the monthly / quarterly returns the firm files for
      them: sales, output tax, purchases, input tax, carry-forward, payable,
      due date, status (data awaited → filed → paid), PSID / CPR, reminders,
      WhatsApp to the client, reports, CSV export.
   B) Our sales tax: the firm's own output tax (from its invoices) and input
      tax (from vendor bills), month by month, with the filing record.
   Data: Store.s.stRegs, Store.s.stReturns, Store.s.stOwn,
         Store.s.settings.salesTax. Self-installing; other modules unchanged.
   ========================================================================== */
const ST_AUTH = [
  { id: 'FBR', name: 'FBR (Federal – goods)', day: 18, rate: 18 },
  { id: 'PRA', name: 'PRA (Punjab – services)', day: 18, rate: 16 },
  { id: 'SRB', name: 'SRB (Sindh – services)', day: 18, rate: 15 },
  { id: 'KPRA', name: 'KPRA (KP – services)', day: 15, rate: 15 },
  { id: 'BRA', name: 'BRA (Balochistan – services)', day: 15, rate: 15 },
  { id: 'ICT', name: 'ICT (Islamabad – services)', day: 18, rate: 15 },
  { id: 'OTHER', name: 'Other', day: 18, rate: 0 }
];
const ST_STATUS = [
  { id: 'pending', name: 'Data awaited', tone: 'amber' },
  { id: 'received', name: 'Data received', tone: 'blue' },
  { id: 'prepared', name: 'Prepared', tone: '#7c3aed' },
  { id: 'filed', name: 'Filed', tone: 'green', done: true },
  { id: 'paid', name: 'Filed & paid', tone: 'green', done: true },
  { id: 'nil', name: 'Nil return filed', tone: 'grey', done: true }
];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const SalesTax = {
  ensure() {
    const s = Store.s; ['stRegs', 'stReturns', 'stOwn'].forEach((k) => { if (!Array.isArray(s[k])) s[k] = []; });
    s.settings.salesTax = Object.assign({ includePct: true, authority: 'FBR', dueDay: 18 }, s.settings.salesTax || {});
  },
  auth(id) { return ST_AUTH.find((a) => a.id === id) || ST_AUTH[ST_AUTH.length - 1]; },
  status(id) { return ST_STATUS.find((x) => x.id === id) || ST_STATUS[0]; },
  isDone(r) { return !!this.status(r.status).done; },
  authOpts() { return ST_AUTH.map((a) => ({ value: a.id, label: a.name })); },
  statusOpts() { return ST_STATUS.map((x) => ({ value: x.id, label: x.name })); },
  clientName(id) { const c = id && DB.client(id); return c ? c.name : '—'; },
  periodLabel(r) { const reg = this.reg(r.regId); return (reg && reg.frequency === 'quarterly' ? 'Qtr to ' : '') + monthLabel(r.period); },
  prevMonth() { return monthKey(addMonths(today().slice(0, 7) + '-01', -1)); },

  /* ---------- visibility: staff who see only their clients see only those registrations / returns ---------- */
  canSeeClient(id) { return !Auth.assignedOnly() || Auth.clients().some((c) => c.id === id); },
  regs() { return (Store.s.stRegs || []).filter((g) => this.canSeeClient(g.clientId) || (Auth.memberId() && g.assignedTo === Auth.memberId())); },
  reg(id) { return (Store.s.stRegs || []).find((g) => g.id === id); },
  returns() { return (Store.s.stReturns || []).filter((r) => this.canSeeClient(r.clientId) || (Auth.memberId() && r.assignedTo === Auth.memberId())); },
  ret(id) { return (Store.s.stReturns || []).find((r) => r.id === id); },

  /* ---------- the return's figures ---------- */
  calc(r) {
    const out = r2(r.outputTax) + r2(r.furtherTax); const net = r2(out - r2(r.inputTax) - r2(r.carryIn) + r2(r.adjust));
    return { out, net, payable: Math.max(0, net), carryOut: Math.max(0, -net), paid: r2(r.paidAmount) };
  },
  dueFor(reg, period) { const mk = monthKey(addMonths(period + '-01', 1)); const last = new Date(+mk.slice(0, 4), +mk.slice(5), 0).getDate(); return `${mk}-${pad(Math.min(Number(reg.dueDay) || this.auth(reg.authority).day, last), 2)}`; },
  isLate(r) { return !this.isDone(r) && r.due && r.due < today(); },
  dueIn(r) { return r.due ? daysBetween(today(), r.due) : null; },
  dueCell(r) {
    if (!r.due) return html`<span class="muted">—</span>`;
    if (this.isDone(r)) return html`${fmtDate(r.due)}${r.filedOn ? html`<br><small class="muted">Filed ${fmtDate(r.filedOn)}</small>` : ''}`;
    const d = this.dueIn(r);
    return html`${fmtDate(r.due)}<br><small class="${d < 0 ? 'late-txt' : d <= 3 ? 'st-soon' : 'muted'}">${d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'Due today' : `in ${d} day${d === 1 ? '' : 's'}`}</small>`;
  },
  statusBadge(r) { const s = this.status(r.status); return badge(this.isLate(r) ? `${s.name} · late` : s.name, this.isLate(r) ? 'red' : s.tone); },
  /* A period is due for a registration: every month, or for quarterly filers the quarter's last month. */
  periodApplies(reg, period) { return reg.frequency !== 'quarterly' || [3, 6, 9, 12].includes(+period.slice(5)); },
  lastReturn(reg, before) { return (Store.s.stReturns || []).filter((r) => r.regId === reg.id && (!before || r.period < before)).sort((a, b) => b.period.localeCompare(a.period))[0]; },

  /* ---------- registration form ---------- */
  openReg(g, preset = {}) {
    const v0 = g ? clone(g) : Object.assign({ authority: 'FBR', frequency: 'monthly', dueDay: 18, rate: 18, active: true, regDate: '' }, preset);
    const m = formModal({
      title: g ? 'Edit sales tax registration' : 'New sales tax registration', size: 'lg', submit: g ? 'Save' : 'Add registration',
      intro: 'One registration per client per tax authority. Returns are created from these every month.',
      fields: [
        { name: 'clientId', label: 'Client', type: 'select', options: clientOpts, required: true },
        { name: 'authority', label: 'Tax authority', type: 'select', options: this.authOpts(), required: true },
        { name: 'strn', label: 'STRN / registration no.', required: true },
        { name: 'ntn', label: 'NTN (optional)' },
        { name: 'frequency', label: 'Return period', type: 'select', required: true, options: [{ value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }] },
        { name: 'dueDay', label: 'Return due on (day of next month)', type: 'number', min: 1, step: 1, required: true, help: 'e.g. 18 = 18th of the following month. Check the authority\'s current date.' },
        { name: 'rate', label: 'Standard rate %', type: 'number', min: 0, step: '0.01', help: 'Used to fill output tax from sales. You can change it on each return.' },
        { name: 'regDate', label: 'Registered on', type: 'date' },
        { name: 'assignedTo', label: 'Prepared by (staff)', type: 'select', options: memberOpts, placeholder: '— Client\'s staff —' },
        { name: 'portal', label: 'Portal user / login hint (no passwords)', help: 'Keep passwords in the Credential Vault.' },
        { name: 'notes', label: 'Notes', type: 'textarea', full: true, rows: 2 },
        { name: 'active', label: 'Active (create returns for this registration)', type: 'checkbox', full: true }
      ],
      values: v0,
      onSubmit: (v) => {
        const d = Number(v.dueDay); if (!(d >= 1 && d <= 31)) return { dueDay: 'Enter a day between 1 and 31.' };
        if (v.rate !== '' && Number(v.rate) > 100) return { rate: 'A rate cannot be more than 100%.' };
        v.strn = String(v.strn || '').trim();
        const dup = (Store.s.stRegs || []).find((x) => x !== g && x.clientId === v.clientId && x.authority === v.authority);
        if (dup) return { authority: 'This client already has a registration with this authority.' };
        if (Auth.assignedOnly() && !Auth.clients().some((c) => c.id === v.clientId)) return { clientId: 'You can only add registrations for your own clients.' };
        Store.commit((s) => {
          if (g) { Object.assign(g, v, { dueDay: d, rate: v.rate === '' ? '' : Number(v.rate) }); Rec.stamp(g); } else s.stRegs.push(Rec.stamp(Object.assign({ id: uid('str') }, v, { dueDay: d, rate: v.rate === '' ? '' : Number(v.rate) }), true));
          Timeline.add(v.clientId, 'status', `Sales tax registration ${g ? 'updated' : 'added'}: ${this.auth(v.authority).id} ${v.strn}`);
        });
        Auth.audit(g ? 'edit' : 'create', 'salestax', `Sales tax registration ${this.auth(v.authority).id} ${v.strn} for ${this.clientName(v.clientId)}`);
        toast(g ? 'Registration saved' : 'Registration added');
        if (!g) setTimeout(() => this.offerFirst(v), 200);
      }
    });
    /* Choosing an authority fills its usual due day and rate (only when creating). */
    if (!g) { const f = m.el.querySelector('form'); f.authority.onchange = () => { const a = this.auth(f.authority.value); f.dueDay.value = a.day; f.rate.value = a.rate || ''; }; }
    return m;
  },
  async offerFirst(v) {
    const g = (Store.s.stRegs || []).find((x) => x.clientId === v.clientId && x.authority === v.authority); if (!g || !g.active) return;
    const p = this.prevMonth(); if (!this.periodApplies(g, p) || this.lastReturn(g)) return;
    if (await confirmDlg(`Create the ${monthLabel(p)} return for ${this.clientName(g.clientId)} now? (due ${fmtDate(this.dueFor(g, p))})`, { ok: 'Create return', title: 'First return' })) this.generate(p, [g]);
  },

  /* ---------- create returns for a period ---------- */
  generate(period, only) {
    const regs = (only || this.regs()).filter((g) => g.active !== false && this.periodApplies(g, period) && DB.client(g.clientId));
    const have = new Set((Store.s.stReturns || []).filter((r) => r.period === period).map((r) => r.regId));
    const todo = regs.filter((g) => !have.has(g.id));
    if (!todo.length) { toast(regs.length ? `All ${monthLabel(period)} returns already exist` : 'No active registrations for this period', 'warn'); return 0; }
    Store.commit((s) => todo.forEach((g) => {
      const prev = this.lastReturn(g, period); const c = DB.client(g.clientId) || {};
      s.stReturns.push(Rec.stamp({ id: uid('stx'), regId: g.id, clientId: g.clientId, authority: g.authority, period, due: this.dueFor(g, period), status: 'pending', rate: g.rate === '' || g.rate === undefined ? this.auth(g.authority).rate : Number(g.rate),
        sales: '', outputTax: '', furtherTax: '', purchases: '', inputTax: '', adjust: '', carryIn: prev ? this.calc(prev).carryOut : '', paidAmount: '', psid: '', cpr: '', filedOn: '', paidOn: '', notes: '', assignedTo: g.assignedTo || c.assignedTo || '' }, true));
    }));
    Auth.audit('create', 'salestax', `Created ${todo.length} sales tax return(s) for ${monthLabel(period)}`);
    toast(`${todo.length} return(s) created for ${monthLabel(period)}`);
    return todo.length;
  },

  /* ---------- return form with live calculation ---------- */
  openReturn(r) {
    const g = this.reg(r.regId) || {}; const canE = Auth.can('salestax', 'edit');
    const box = html`<div class="st-calc" data-calc></div>`;
    const m = formModal({
      title: `${this.clientName(r.clientId)} · ${this.auth(r.authority).id} · ${this.periodLabel(r)}`, size: 'lg', submit: canE ? 'Save return' : 'Close',
      intro: html`STRN <b>${g.strn || '—'}</b> · due <b>${fmtDate(r.due)}</b>${g.portal ? html` · portal: ${g.portal}` : ''}`,
      fields: [
        { type: 'section', label: 'Figures for the period' },
        { name: 'sales', label: `Taxable sales / services (${curCode()})`, type: 'money', min: 0 },
        { name: 'rate', label: 'Rate %', type: 'number', min: 0, step: '0.01' },
        { name: 'outputTax', label: 'Output tax', type: 'money', min: 0, help: 'Filled from sales × rate; you can type the exact figure.' },
        { name: 'furtherTax', label: 'Further / extra tax (optional)', type: 'money', min: 0 },
        { name: 'purchases', label: `Taxable purchases (${curCode()})`, type: 'money', min: 0 },
        { name: 'inputTax', label: 'Input tax (admissible)', type: 'money', min: 0 },
        { name: 'carryIn', label: 'Credit brought forward', type: 'money', min: 0, help: 'Filled from the last return\'s carry-forward.' },
        { name: 'adjust', label: 'Other adjustment (+ / −)', type: 'number', step: '0.01' },
        { type: 'html', full: true, html: box },
        { type: 'section', label: 'Filing & payment' },
        { name: 'status', label: 'Status', type: 'select', options: this.statusOpts(), required: true },
        { name: 'assignedTo', label: 'Prepared by', type: 'select', options: memberOpts, placeholder: '— Not assigned —' },
        { name: 'due', label: 'Due date', type: 'date', required: true },
        { name: 'filedOn', label: 'Filed on', type: 'date' },
        { name: 'psid', label: 'PSID' }, { name: 'cpr', label: 'CPR / payment receipt no.' },
        { name: 'paidAmount', label: `Tax paid (${curCode()})`, type: 'money', min: 0 }, { name: 'paidOn', label: 'Paid on', type: 'date' },
        { name: 'notes', label: 'Notes', type: 'textarea', full: true, rows: 2 }
      ],
      values: r,
      onSubmit: (v) => {
        if (!canE) return;
        if (['filed', 'paid', 'nil'].includes(v.status) && !v.filedOn) v.filedOn = today();
        if (v.status === 'paid' && v.paidAmount === '') return { paidAmount: 'Enter the tax paid (0 if nothing was payable).' };
        if (v.status === 'paid' && !v.paidOn) v.paidOn = v.filedOn || today();
        const was = r.status;
        Store.commit(() => { Object.assign(r, v); Rec.stamp(r); if (was !== v.status) Timeline.add(r.clientId, 'status', `Sales tax return ${this.auth(r.authority).id} ${monthLabel(r.period)}: ${this.status(v.status).name}`); });
        Auth.audit('edit', 'salestax', `Sales tax return ${this.auth(r.authority).id} ${monthLabel(r.period)} for ${this.clientName(r.clientId)} — ${this.status(v.status).name}, payable ${money(this.calc(r).payable)}`);
        toast('Return saved');
      }
    });
    const f = m.el.querySelector('form'); let outTouched = r.outputTax !== '' && r.outputTax !== undefined && r2(r.outputTax) !== r2(r2(r.sales) * r2(r.rate) / 100);
    const num = (n) => (f[n].value === '' ? 0 : Number(f[n].value) || 0);
    const paint = () => {
      const c = this.calc({ outputTax: num('outputTax'), furtherTax: num('furtherTax'), inputTax: num('inputTax'), carryIn: num('carryIn'), adjust: num('adjust') });
      m.el.querySelector('[data-calc]').innerHTML = String(html`<div class="st-sum"><span>Output tax <b>${money(c.out)}</b></span><span>− Input tax <b>${money(num('inputTax'))}</b></span><span>− Brought forward <b>${money(num('carryIn'))}</b></span>${num('adjust') ? html`<span>± Adjustment <b>${money(num('adjust'))}</b></span>` : ''}<span class="st-net ${c.payable ? 'pay' : 'cr'}">${c.payable ? html`Tax payable <b>${money(c.payable)}</b>` : html`Carry forward <b>${money(c.carryOut)}</b>`}</span></div>`);
    };
    const fill = () => { if (!outTouched && f.sales.value !== '') f.outputTax.value = r2(num('sales') * num('rate') / 100); paint(); };
    f.outputTax.addEventListener('input', () => { outTouched = f.outputTax.value !== ''; paint(); });
    ['sales', 'rate'].forEach((n) => f[n].addEventListener('input', fill));
    ['furtherTax', 'inputTax', 'carryIn', 'adjust'].forEach((n) => f[n].addEventListener('input', paint));
    f.status.addEventListener('change', () => { if (f.status.value === 'paid' && f.paidAmount.value === '') f.paidAmount.value = this.calc({ outputTax: num('outputTax'), furtherTax: num('furtherTax'), inputTax: num('inputTax'), carryIn: num('carryIn'), adjust: num('adjust') }).payable; });
    if (!canE) $$('input,select,textarea', f).forEach((x) => { x.disabled = true; });
    paint();
    return m;
  },
  waText(r) {
    const c = this.calc(r); const co = (Store.s.settings.company || {}).name || '';
    const lines = [`Dear ${this.clientName(r.clientId)},`, '', `Your ${this.auth(r.authority).id} sales tax return for ${this.periodLabel(r)}:`];
    if (this.isDone(r)) lines.push(`Status: ${this.status(r.status).name}${r.filedOn ? ' on ' + fmtDate(r.filedOn) : ''}.`);
    else if (r.status === 'pending') lines.push(`Please send your sales and purchase invoices for ${this.periodLabel(r)}. The return is due on ${fmtDate(r.due)}.`);
    else lines.push(`Due date: ${fmtDate(r.due)}.`);
    if (r.status !== 'pending') lines.push(c.payable ? `Tax payable: ${money(c.payable)}${r.psid ? ` (PSID ${r.psid})` : ''}.` : `No tax payable. Credit carried forward: ${money(c.carryOut)}.`);
    if (r.cpr) lines.push(`CPR: ${r.cpr}`);
    lines.push('', 'Regards,', co);
    return lines.join('\n');
  },

  /* ---------- lists ---------- */
  filtered(f) {
    const q = String(f.q || '').trim();
    return this.returns().filter((r) => {
      if (f.period && r.period !== f.period) return false;
      if (f.auth && r.authority !== f.auth) return false;
      if (f.staff && (f.staff === '__none' ? r.assignedTo : r.assignedTo !== f.staff)) return false;
      if (f.status === '__open' && this.isDone(r)) return false;
      if (f.status === '__late' && !this.isLate(r)) return false;
      if (f.status && !f.status.startsWith('__') && r.status !== f.status) return false;
      if (q) { const c = DB.client(r.clientId) || {}; const g = this.reg(r.regId) || {}; if (!textMatch(q, c.name, c.code, c.businessName, g.strn, r.psid, r.cpr, r.notes)) return false; }
      return true;
    });
  },
  kpis(period) {
    const all = this.returns(); const P = all.filter((r) => r.period === period);
    const open = all.filter((r) => !this.isDone(r));
    return { n: P.length, done: P.filter((r) => this.isDone(r)).length, pend: P.filter((r) => !this.isDone(r)).length,
      late: open.filter((r) => this.isLate(r)).length, week: open.filter((r) => { const d = this.dueIn(r); return d !== null && d >= 0 && d <= 7; }).length,
      payable: sum(P, (r) => this.calc(r).payable), paid: sum(P, (r) => this.calc(r).paid), regs: this.regs().filter((g) => g.active !== false).length };
  },
  retCols() {
    const canE = Auth.can('salestax', 'edit');
    return [
      { key: 'client', label: 'Client', get: (r) => this.clientName(r.clientId), render: (r) => { const c = DB.client(r.clientId); const g = this.reg(r.regId) || {}; return html`${c ? html`<a href="#/clients/${c.code}"><b>${c.name}</b></a>` : html`<span class="muted">Deleted client</span>`}<br><small class="muted">${g.strn || ''}</small>`; } },
      { key: 'authority', label: 'Authority', render: (r) => badge(this.auth(r.authority).id, 'blue') },
      { key: 'period', label: 'Period', render: (r) => this.periodLabel(r) },
      { key: 'due', label: 'Due', get: (r) => r.due, render: (r) => this.dueCell(r) },
      { key: 'out', label: 'Output tax', cls: 'num', get: (r) => this.calc(r).out, render: (r) => (r.sales === '' && r.outputTax === '' ? html`<span class="muted">—</span>` : money(this.calc(r).out)) },
      { key: 'inp', label: 'Input tax', cls: 'num', get: (r) => r2(r.inputTax), render: (r) => (r.inputTax === '' ? html`<span class="muted">—</span>` : money(r.inputTax)) },
      { key: 'pay', label: 'Payable', cls: 'num', get: (r) => this.calc(r).payable, render: (r) => { const c = this.calc(r); return c.payable ? html`<b>${money(c.payable)}</b>` : c.carryOut ? html`<small class="muted">C/F ${money(c.carryOut)}</small>` : html`<span class="muted">—</span>`; } },
      { key: 'status', label: 'Status', get: (r) => ST_STATUS.indexOf(this.status(r.status)), render: (r) => (canE ? html`<select class="inp sm st-sel st-${this.isLate(r) ? 'late' : r.status}" data-act-change="st:status" data-id="${r.id}" aria-label="Status">${ST_STATUS.map((x) => html`<option value="${x.id}" ${x.id === r.status ? raw('selected') : ''}>${x.name}</option>`)}</select>` : this.statusBadge(r)) },
      { key: 'staff', label: 'Staff', get: (r) => DB.memberName(r.assignedTo), render: (r) => (r.assignedTo ? DB.memberName(r.assignedTo) : html`<span class="muted">—</span>`) },
      { key: 'a', label: '', sort: false, cls: 'act', render: (r) => html`<div class="row-acts">${btn('', 'st:open', { id: r.id, icon: canE ? 'edit' : 'eye', cls: 'icon-btn sm', title: canE ? 'Open / edit' : 'View' })}${btn('', 'st:wa', { id: r.id, icon: 'wa', cls: 'icon-btn sm', title: 'WhatsApp the client' })}${Auth.can('salestax', 'delete') ? btn('', 'st:del', { id: r.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' }) : ''}</div>` }
    ];
  },
  regCols() {
    const canE = Auth.can('salestax', 'edit');
    return [
      { key: 'client', label: 'Client', get: (g) => this.clientName(g.clientId), render: (g) => { const c = DB.client(g.clientId); return c ? html`<a href="#/clients/${c.code}"><b>${c.name}</b></a><br><small class="muted">${c.code}</small>` : html`<span class="muted">Deleted client</span>`; } },
      { key: 'authority', label: 'Authority', render: (g) => badge(this.auth(g.authority).id, 'blue') },
      { key: 'strn', label: 'STRN', render: (g) => html`<b>${g.strn}</b>${g.ntn ? html`<br><small class="muted">NTN ${g.ntn}</small>` : ''}` },
      { key: 'frequency', label: 'Returns', render: (g) => `${g.frequency === 'quarterly' ? 'Quarterly' : 'Monthly'} · ${g.dueDay}th` },
      { key: 'rate', label: 'Rate', cls: 'num', render: (g) => (g.rate === '' || g.rate === undefined ? '—' : `${g.rate}%`) },
      { key: 'staff', label: 'Staff', get: (g) => DB.memberName(g.assignedTo), render: (g) => (g.assignedTo ? DB.memberName(g.assignedTo) : html`<span class="muted">Client's staff</span>`) },
      { key: 'last', label: 'Last return', get: (g) => (this.lastReturn(g) || {}).period || '', render: (g) => { const r = this.lastReturn(g); return r ? html`${monthLabel(r.period)} ${this.statusBadge(r)}` : html`<span class="muted">None yet</span>`; } },
      { key: 'active', label: 'Active', render: (g) => (g.active !== false ? badge('Active', 'green') : badge('Inactive', 'grey')) },
      { key: 'a', label: '', sort: false, cls: 'act', render: (g) => html`<div class="row-acts">${canE ? btn('', 'st:reg-edit', { id: g.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}${Auth.can('salestax', 'delete') ? btn('', 'st:reg-del', { id: g.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' }) : ''}</div>` }
    ];
  },

  /* ---------- page ---------- */
  tabs() {
    const late = this.returns().filter((r) => this.isLate(r)).length;
    const t = [['returns', 'Client returns', late || undefined], ['regs', 'Registrations', this.regs().length]];
    if (Own.canSee()) t.push(['own', 'Our sales tax']);
    t.push(['reports', 'Reports']);
    return t;
  },
  render() {
    this.ensure();
    const f = vs('salestax', { tab: 'returns', period: this.prevMonth() }); const canC = Auth.can('salestax', 'create');
    const tab = this.tabs().some(([id]) => id === f.tab) ? f.tab : 'returns';
    const period = f.period || this.prevMonth();
    const actions = html`${Auth.can('salestax', 'export') && tab !== 'own' ? btn('Export', 'st:export', { icon: 'download', cls: 'ghost' }) : ''}${canC ? btn('New registration', 'st:reg-new', { icon: 'plus', cls: tab === 'regs' ? 'primary' : 'ghost' }) : ''}${canC && tab === 'returns' ? btn(`Create ${monthLabel(period)} returns`, 'st:generate', { icon: 'plus', cls: 'primary' }) : ''}`;
    const head = pageHead('Sales Tax', `Clients' sales tax returns${Own.canSee() ? ' and your own sales tax' : ''}${Auth.assignedOnly() ? ' · your clients' : ''}`, actions);
    const K = this.kpis(period);
    const kp = html`<div class="kpis st-kpis">
      <div class="kpi"><small>${monthLabel(period)} returns</small><b>${K.n}</b><em>${K.regs} active registration(s)</em></div>
      <div class="kpi"><small>Filed</small><b>${K.done}</b><em>${K.n ? Math.round(K.done * 100 / K.n) : 0}% done</em></div>
      <div class="kpi ${K.pend ? 'warn' : ''}"><small>Not filed yet</small><b>${K.pend}</b><em>${K.week} due in 7 days (all periods)</em></div>
      <div class="kpi ${K.late ? 'warn' : ''}"><small>Late returns</small><b>${K.late}</b><em>All periods</em></div>
      <div class="kpi"><small>Tax payable · ${monthLabel(period)}</small><b>${money(K.payable)}</b><em>Paid ${money(K.paid)}</em></div></div>`;
    let body = '';
    if (tab === 'returns') {
      const rows = this.filtered(f); const st = tstate('st-ret'); const sel = st.sel.size; const canE = Auth.can('salestax', 'edit');
      body = html`<div class="card filters">${fInput('salestax.q', 'Search client, STRN, PSID, CPR…')}
        <label class="inp-date"><span>Period</span><input class="inp" type="month" value="${f.period || ''}" data-vs="salestax.period"></label>
        ${fSelect('salestax.auth', 'All authorities', this.authOpts())}${fSelect('salestax.status', 'All statuses', [{ value: '__open', label: 'Not filed yet' }, { value: '__late', label: 'Late' }].concat(this.statusOpts()))}
        ${Auth.assignedOnly() ? '' : fSelect('salestax.staff', 'All staff', [{ value: '__none', label: 'Not assigned' }].concat(memberOpts()))}</div>
        ${sel ? html`<div class="bulk card"><b>${sel} selected</b>${canE ? html`${btn('Data received', 'st:bulk', { cls: 'sm', extra: raw('data-to="received"') })}${btn('Mark filed', 'st:bulk', { cls: 'sm', extra: raw('data-to="filed"') })}${btn('Nil return', 'st:bulk', { cls: 'sm', extra: raw('data-to="nil"') })}${Auth.assignedOnly() ? '' : btn('Assign to', 'st:bulk-assign', { cls: 'sm' })}` : ''}${Auth.can('salestax', 'export') ? btn('Export selected', 'st:export', { cls: 'sm', extra: raw('data-sel="1"') }) : ''}${Auth.can('salestax', 'delete') ? btn('Delete', 'st:bulk-del', { cls: 'sm danger' }) : ''}${btn('Clear', 'st:bulk-clear', { cls: 'sm ghost' })}</div>` : ''}
        <div class="card p0 st-tbl">${dataTable('st-ret', { rows, cols: this.retCols(), selectable: true, rowCls: (r) => (this.isLate(r) ? 'st-late' : ''), empty: this.regs().length
          ? emptyState(`No returns for ${f.period ? monthLabel(f.period) : 'these filters'}`, f.period ? `Press “Create ${monthLabel(f.period)} returns” to make one return for every active registration.` : 'Change or clear the filters.', canC && f.period ? btn(`Create ${monthLabel(f.period)} returns`, 'st:generate', { icon: 'plus', cls: 'primary' }) : '')
          : emptyState('No sales tax registrations yet', 'Add each client\'s sales tax registration (FBR, PRA, SRB, KPRA, BRA…). Returns are then created every month in one click.', canC ? btn('New registration', 'st:reg-new', { icon: 'plus', cls: 'primary' }) : '') })}</div>
        <p class="muted sm">The period is the tax month (e.g. returns for ${monthLabel(this.prevMonth())} are filed in ${monthLabel(monthKey(today()))}). Clear the period to see every month.</p>`;
    } else if (tab === 'regs') {
      const q = String(f.rq || '').trim(); const rows = this.regs().filter((g) => (!f.auth || g.authority === f.auth) && (!q || textMatch(q, this.clientName(g.clientId), g.strn, g.ntn, (DB.client(g.clientId) || {}).code)));
      body = html`<div class="card filters">${fInput('salestax.rq', 'Search client, STRN, NTN…')}${fSelect('salestax.auth', 'All authorities', this.authOpts())}</div>
        <div class="card p0 st-tbl">${dataTable('st-reg', { rows, cols: this.regCols(), empty: emptyState('No registrations', 'Add a client\'s sales tax registration to start tracking their returns.', canC ? btn('New registration', 'st:reg-new', { icon: 'plus', cls: 'primary' }) : '') })}</div>`;
    } else if (tab === 'own') body = Own.render();
    else body = this.reports();
    return html`${head}${tab === 'own' ? '' : kp}${tabsBar('salestax', this.tabs(), tab)}${body}`;
  },
  reports() {
    const all = this.returns(); const months = []; for (let i = 5; i >= 0; i--) months.push(monthKey(addMonths(this.prevMonth() + '-01', -i)));
    const trend = months.map((m) => { const P = all.filter((r) => r.period === m); return { label: monthLabel(m), value: Math.round(sum(P, (r) => this.calc(r).payable)), tip: `${monthLabel(m)}: ${P.length} returns, ${P.filter((r) => this.isDone(r)).length} filed, payable ${money(sum(P, (r) => this.calc(r).payable))}` }; });
    const byAuth = ST_AUTH.map((a) => { const it = all.filter((r) => r.authority === a.id); return { id: a.id, name: a.name, n: it.length, done: it.filter((r) => this.isDone(r)).length, late: it.filter((r) => this.isLate(r)).length, pay: sum(it, (r) => this.calc(r).payable), paid: sum(it, (r) => this.calc(r).paid), regs: this.regs().filter((g) => g.authority === a.id && g.active !== false).length }; }).filter((x) => x.n || x.regs);
    const staff = Object.entries(groupBy(all.filter((r) => !this.isDone(r)), (r) => r.assignedTo || '')).map(([id, it]) => ({ id: id || 'none', name: id ? DB.memberName(id) : 'Not assigned', open: it.length, late: it.filter((r) => this.isLate(r)).length, pay: sum(it, (r) => this.calc(r).payable) })).sort((a, b) => b.open - a.open);
    const filed = months.map((m) => { const P = all.filter((r) => r.period === m); return { label: monthLabel(m), value: P.filter((r) => this.isDone(r)).length }; });
    return html`<div class="st-rep"><div class="grid2">
      <div class="card"><div class="card-h"><h3>Clients' tax payable per month</h3><small class="muted">Last 6 tax periods</small></div>${Charts.bars(trend, { h: 220, fmt: (v) => moneyShort(v) })}</div>
      <div class="card"><div class="card-h"><h3>Returns filed per month</h3></div>${Charts.bars(filed, { h: 220 })}</div></div>
      <div class="card p0"><div class="card-h st-pad"><h3>By tax authority</h3><small class="muted">All periods</small></div>${dataTable('st-rep-auth', { rows: byAuth, cols: [
        { key: 'name', label: 'Authority', render: (x) => html`<b>${x.name}</b>` }, { key: 'regs', label: 'Active registrations', cls: 'num' }, { key: 'n', label: 'Returns', cls: 'num' }, { key: 'done', label: 'Filed', cls: 'num' },
        { key: 'late', label: 'Late', cls: 'num', render: (x) => (x.late ? html`<b class="late-txt">${x.late}</b>` : '0') }, { key: 'pay', label: 'Tax payable', cls: 'num', render: (x) => money(x.pay) }, { key: 'paid', label: 'Tax paid', cls: 'num', render: (x) => money(x.paid) }], empty: emptyState('No returns yet', '') })}</div>
      <div class="card p0"><div class="card-h st-pad"><h3>Work in hand by staff</h3><small class="muted">Returns not filed yet</small></div>${dataTable('st-rep-staff', { rows: staff, cols: [
        { key: 'name', label: 'Staff', render: (x) => html`<b>${x.name}</b>` }, { key: 'open', label: 'Not filed', cls: 'num' }, { key: 'late', label: 'Late', cls: 'num', render: (x) => (x.late ? html`<b class="late-txt">${x.late}</b>` : '0') }, { key: 'pay', label: 'Tax payable', cls: 'num', render: (x) => money(x.pay) }], empty: emptyState('All returns are filed', '') })}</div></div>`;
  },
  exportRows(rows) {
    const H = ['Client code', 'Client', 'Authority', 'STRN', 'Period', 'Due date', 'Status', 'Taxable sales', 'Rate %', 'Output tax', 'Further tax', 'Taxable purchases', 'Input tax', 'Brought forward', 'Adjustment', 'Tax payable', 'Carry forward', 'PSID', 'CPR', 'Tax paid', 'Paid on', 'Filed on', 'Staff', 'Notes'];
    const R = rows.slice().sort((a, b) => b.period.localeCompare(a.period) || this.clientName(a.clientId).localeCompare(this.clientName(b.clientId))).map((r) => { const c = DB.client(r.clientId) || {}; const g = this.reg(r.regId) || {}; const k = this.calc(r);
      return [c.code || '', c.name || '', this.auth(r.authority).id, g.strn || '', r.period, r.due, this.status(r.status).name, r.sales, r.rate, k.out - r2(r.furtherTax), r.furtherTax, r.purchases, r.inputTax, r.carryIn, r.adjust, k.payable, k.carryOut, r.psid, r.cpr, r.paidAmount, r.paidOn, r.filedOn, r.assignedTo ? DB.memberName(r.assignedTo) : '', r.notes]; });
    return [H, R];
  }
};

/* ---------- B) Our own sales tax: output tax from our invoices, input tax from vendor bills ---------- */
const Own = {
  canSee() { return Auth.can('invoices') && !Auth.assignedOnly() && Auth.can('salestax'); },
  cfg() { return Store.s.settings.salesTax || {}; },
  /* Taxes that count as sales tax: the ones chosen in the settings, else any tax named GST / sales tax / VAT. */
  counts(line) { const ids = this.cfg().taxIds; return Array.isArray(ids) ? ids.includes(line.id) : /sales|gst|vat|\bst\b/i.test(line.name || ''); },
  invTax(inv) {
    const t = DB.invTotal(inv);
    const tax = sum(t.lines.filter((l, i) => this.counts(Object.assign({ id: ((inv.taxes || [])[i] || {}).id }, l))), (l) => l.amt) + (this.cfg().includePct !== false ? t.pctTax : 0);
    return { taxable: tax ? Math.max(0, t.sub - t.disc) : 0, tax: r2(tax) };
  },
  billTax(b) { const t = DB.invTotal(b); return { taxable: t.tax ? Math.max(0, t.sub - t.disc) : 0, tax: r2(t.tax) }; },
  invs(mk) { return (Store.s.invoices || []).filter((i) => !['Draft', 'Cancelled'].includes(i.status) && monthKey(i.date) === mk); },
  bills(mk) { return (Store.s.bills || []).filter((b) => !['Draft', 'Cancelled'].includes(b.status) && monthKey(b.date) === mk); },
  rec(mk) { return (Store.s.stOwn || []).find((x) => x.period === mk); },
  month(mk) {
    const inv = this.invs(mk).map((i) => Object.assign({ i }, this.invTax(i))).filter((x) => x.tax);
    const bil = this.bills(mk).map((b) => Object.assign({ b }, this.billTax(b))).filter((x) => x.tax);
    const rec = this.rec(mk) || {}; const out = r2(sum(inv, (x) => x.tax)); const inp = r2(sum(bil, (x) => x.tax));
    const net = r2(out - inp - r2(rec.carryIn) + r2(rec.adjust));
    return { mk, inv, bil, rec, sales: sum(inv, (x) => x.taxable), out, purch: sum(bil, (x) => x.taxable), inp, net, payable: Math.max(0, net), carryOut: Math.max(0, -net) };
  },
  due(mk) { const n = monthKey(addMonths(mk + '-01', 1)); const last = new Date(+n.slice(0, 4), +n.slice(5), 0).getDate(); return `${n}-${pad(Math.min(Number(this.cfg().dueDay) || 18, last), 2)}`; },
  /* Tax year July–June (Pakistan); the label is the year it ends. */
  years() { const y = +today().slice(0, 4) + (+today().slice(5, 7) >= 7 ? 1 : 0); return [y, y - 1, y - 2].map((x) => ({ value: String(x), label: `Tax year ${x - 1}-${String(x).slice(2)}` })); },
  render() {
    const f = vs('salestax'); const yr = +(f.year || this.years()[0].value);
    const months = []; for (let i = 0; i < 12; i++) { const mk = `${i < 6 ? yr - 1 : yr}-${pad(((i + 6) % 12) + 1, 2)}`; if (mk <= monthKey(today())) months.push(mk); }
    const rows = months.map((mk) => Object.assign({ id: mk }, this.month(mk))).reverse();
    const c = this.cfg(); const canE = Auth.can('salestax', 'edit');
    const taxes = Taxes.all(); const chosen = taxes.filter((t) => this.counts(t));
    const tot = { out: sum(rows, (r) => r.out), inp: sum(rows, (r) => r.inp), pay: sum(rows, (r) => r.payable), paid: sum(rows, (r) => r2(r.rec.paidAmount)) };
    return html`<div class="card st-own-h"><div><b>${(Store.s.settings.company || {}).name || 'Your company'}</b> · ${SalesTax.auth(c.authority).name}${c.strn ? html` · STRN <b>${c.strn}</b>` : html` · <span class="muted">STRN not set</span>`} · returns due on the ${c.dueDay || 18}th<br>
        <small class="muted">Output tax = ${chosen.length ? chosen.map((t) => t.name).join(', ') : 'no saved tax yet'}${c.includePct !== false ? ' + “Tax %” on invoices' : ''}, from your invoices (not Draft / Cancelled). Input tax = tax on your vendor bills.</small></div>
        <div class="row"><select class="inp" data-vs="salestax.year" aria-label="Tax year">${this.years().map((o) => html`<option value="${o.value}" ${o.value === String(yr) ? raw('selected') : ''}>${o.label}</option>`)}</select>${canE ? btn('Settings', 'st:own-cfg', { icon: 'settings', cls: 'ghost sm' }) : ''}</div></div>
      <div class="kpis st-kpis"><div class="kpi"><small>Output tax (year)</small><b>${money(tot.out)}</b></div><div class="kpi"><small>Input tax (year)</small><b>${money(tot.inp)}</b></div><div class="kpi"><small>Net payable (year)</small><b>${money(tot.pay)}</b></div><div class="kpi"><small>Paid (year)</small><b>${money(tot.paid)}</b></div>
        <div class="kpi ${rows.some((r) => r.mk < monthKey(today()) && !['filed', 'paid', 'nil'].includes(r.rec.status) && this.due(r.mk) < today() && (r.out || r.inp)) ? 'warn' : ''}"><small>Months not filed</small><b>${rows.filter((r) => r.mk < monthKey(today()) && (r.out || r.inp) && !['filed', 'paid', 'nil'].includes(r.rec.status)).length}</b><em>with sales tax entries</em></div></div>
      <div class="card p0 st-tbl">${dataTable('st-own', { rows, cols: [
        { key: 'mk', label: 'Month', render: (r) => html`<b>${monthLabel(r.mk)}</b><br><small class="muted">due ${fmtDate(this.due(r.mk))}</small>` },
        { key: 'sales', label: 'Taxable sales', cls: 'num', render: (r) => money(r.sales) }, { key: 'out', label: 'Output tax', cls: 'num', render: (r) => html`${money(r.out)}<br><small class="muted">${r.inv.length} invoice(s)</small>` },
        { key: 'purch', label: 'Taxable purchases', cls: 'num', render: (r) => money(r.purch) }, { key: 'inp', label: 'Input tax', cls: 'num', render: (r) => html`${money(r.inp)}<br><small class="muted">${r.bil.length} bill(s)</small>` },
        { key: 'payable', label: 'Payable', cls: 'num', render: (r) => (r.payable ? html`<b>${money(r.payable)}</b>` : r.carryOut ? html`<small class="muted">C/F ${money(r.carryOut)}</small>` : '—') },
        { key: 'st', label: 'Status', sort: false, render: (r) => { if (r.mk === monthKey(today())) return badge('Current month', 'grey'); const s = r.rec.status; if (s) return badge(SalesTax.status(s).name + (r.rec.cpr ? ' · CPR ' + r.rec.cpr : ''), SalesTax.status(s).tone); if (!r.out && !r.inp) return badge('No tax entries', 'grey'); return this.due(r.mk) < today() ? badge('Not filed · late', 'red') : badge('Not filed', 'amber'); } },
        { key: 'a', label: '', sort: false, cls: 'act', render: (r) => btn(canE ? 'Open' : 'View', 'st:own-open', { cls: 'sm ghost', extra: raw(`data-mk="${r.mk}"`) }) }] })}</div>`;
  },
  open(mk) {
    const M = this.month(mk); const canE = Auth.can('salestax', 'edit'); const rec = M.rec;
    const prev = this.rec(monthKey(addMonths(mk + '-01', -1)));
    const tbl = (rows, cols) => (rows.length ? html`<div class="tbl-wrap"><table class="tbl sm"><thead><tr>${cols.map(([h, , c]) => html`<th class="${c || ''}">${h}</th>`)}</tr></thead><tbody>${rows.map((x) => html`<tr>${cols.map(([, fn, c]) => html`<td class="${c || ''}">${fn(x)}</td>`)}</tr>`)}</tbody></table></div>` : html`<p class="muted sm">None</p>`);
    const body = html`<div class="kpis st-kpis"><div class="kpi"><small>Output tax</small><b>${money(M.out)}</b></div><div class="kpi"><small>Input tax</small><b>${money(M.inp)}</b></div><div class="kpi"><small>${M.payable ? 'Payable' : 'Carry forward'}</small><b>${money(M.payable || M.carryOut)}</b><em>after brought forward / adjustment</em></div></div>
      <h4 class="form-sec">Sales invoices with sales tax (${M.inv.length})</h4>${tbl(M.inv, [['Invoice', (x) => html`<a href="#/invoices/${x.i.number}" data-close>${x.i.number}</a>`], ['Date', (x) => fmtDate(x.i.date)], ['Client', (x) => SalesTax.clientName(x.i.clientId)], ['Taxable', (x) => money(x.taxable), 'num'], ['Tax', (x) => money(x.tax), 'num']])}
      <h4 class="form-sec">Vendor bills with tax (${M.bil.length})</h4>${tbl(M.bil, [['Bill', (x) => x.b.number], ['Date', (x) => fmtDate(x.b.date)], ['Vendor', (x) => (typeof Payables !== 'undefined' ? Payables.vendorName(x.b.vendorId) : '')], ['Vendor inv.', (x) => x.b.vendorRef || ''], ['Taxable', (x) => money(x.taxable), 'num'], ['Tax', (x) => money(x.tax), 'num']])}
      <h4 class="form-sec">Filing record</h4>
      <form class="grid-form" data-own novalidate>
        ${fieldHTML({ name: 'carryIn', label: 'Credit brought forward', type: 'money', min: 0, help: prev ? 'Last month\'s carry-forward is filled in.' : '' }, rec.carryIn !== undefined ? rec.carryIn : (prev ? this.month(prev.period).carryOut : ''))}
        ${fieldHTML({ name: 'adjust', label: 'Other adjustment (+ / −)', type: 'number', step: '0.01' }, rec.adjust)}
        ${fieldHTML({ name: 'status', label: 'Status', type: 'select', placeholder: 'Not filed', options: SalesTax.statusOpts().filter((o) => ['prepared', 'filed', 'paid', 'nil'].includes(o.value)) }, rec.status || '')}
        ${fieldHTML({ name: 'filedOn', label: 'Filed on', type: 'date' }, rec.filedOn)}
        ${fieldHTML({ name: 'psid', label: 'PSID' }, rec.psid)}${fieldHTML({ name: 'cpr', label: 'CPR no.' }, rec.cpr)}
        ${fieldHTML({ name: 'paidAmount', label: `Tax paid (${curCode()})`, type: 'money', min: 0 }, rec.paidAmount)}${fieldHTML({ name: 'paidOn', label: 'Paid on', type: 'date' }, rec.paidOn)}
        ${fieldHTML({ name: 'notes', label: 'Notes', type: 'textarea', full: true, rows: 2 }, rec.notes)}</form>`;
    Modal.open({ title: `Our sales tax · ${monthLabel(mk)}`, size: 'lg', body,
      foot: html`${Auth.can('salestax', 'export') ? btn('Export CSV', 'st:own-export', { cls: 'ghost', extra: raw(`data-mk="${mk}"`) }) : ''}<span class="grow"></span><button type="button" class="btn ghost" data-close>Close</button>${canE ? html`<button type="button" class="btn primary" data-save>Save</button>` : ''}`,
      onMount: (el, m) => {
        const form = el.querySelector('[data-own]'); if (!canE) $$('input,select,textarea', form).forEach((x) => { x.disabled = true; });
        const sv = el.querySelector('[data-save]'); if (!sv) return;
        sv.onclick = () => {
          const fields = ['carryIn', 'adjust', 'status', 'filedOn', 'psid', 'cpr', 'paidAmount', 'paidOn', 'notes'].map((n) => ({ name: n, type: ['carryIn', 'paidAmount'].includes(n) ? 'money' : n === 'adjust' ? 'number' : 'text' }));
          const v = readForm(form, fields); if (['filed', 'paid', 'nil'].includes(v.status) && !v.filedOn) v.filedOn = today(); if (v.status === 'paid' && !v.paidOn) v.paidOn = v.filedOn;
          Store.commit((s) => { let r = s.stOwn.find((x) => x.period === mk); if (!r) s.stOwn.push(r = Rec.stamp({ id: uid('sto'), period: mk }, true)); Object.assign(r, v); Rec.stamp(r); });
          Auth.audit('edit', 'salestax', `Own sales tax ${monthLabel(mk)}: ${v.status ? SalesTax.status(v.status).name : 'not filed'}${v.cpr ? ', CPR ' + v.cpr : ''}`);
          toast('Saved'); m.close();
        };
      } });
  },
  openCfg() {
    const c = this.cfg(); const taxes = Taxes.all();
    formModal({ title: 'Our sales tax settings', size: 'md', submit: 'Save',
      fields: [
        { name: 'authority', label: 'Our tax authority', type: 'select', options: SalesTax.authOpts(), required: true },
        { name: 'strn', label: 'Our STRN' },
        { name: 'dueDay', label: 'Return due on (day of next month)', type: 'number', min: 1, step: 1, required: true },
        { type: 'html', full: true, html: taxes.length ? html`<div class="fld full"><span>Which invoice taxes are sales tax?</span><div class="multi">${taxes.map((t) => html`<label class="pill-chk"><input type="checkbox" data-st-tax value="${t.id}" ${this.counts(t) ? raw('checked') : ''}> ${t.name} (${Taxes.label(t)})</label>`)}</div><small class="help">Taxes are made in Settings › Taxes.</small></div>` : html`<p class="muted sm full">No saved taxes yet. Add your sales tax in Settings › Taxes so it can be added to invoices.</p>` },
        { name: 'includePct', label: 'Also count the “Tax %” field on invoices', type: 'checkbox', full: true }
      ],
      values: { authority: c.authority || 'FBR', strn: c.strn || '', dueDay: c.dueDay || 18, includePct: c.includePct !== false },
      onSubmit: (v, form) => {
        const d = Number(v.dueDay); if (!(d >= 1 && d <= 31)) return { dueDay: 'Enter a day between 1 and 31.' };
        const ids = taxes.length ? $$('[data-st-tax]', form.closest('.modal') || document).filter((x) => x.checked).map((x) => x.value) : undefined;
        Store.commit((s) => { s.settings.salesTax = Object.assign({}, s.settings.salesTax, { authority: v.authority, strn: v.strn, dueDay: d, includePct: !!v.includePct }, ids ? { taxIds: ids } : {}); });
        Auth.audit('edit', 'settings', 'Sales tax settings updated'); toast('Saved');
      } });
  }
};

/* ---------- actions ---------- */
const stSel = () => [...tstate('st-ret').sel].map((id) => SalesTax.ret(id)).filter(Boolean);
act('st:reg-new', () => { if (Auth.can('salestax', 'create')) SalesTax.openReg(); });
act('st:reg-edit', (a) => { const g = SalesTax.reg(a.dataset.id); if (g && Auth.can('salestax', 'edit')) SalesTax.openReg(g); });
act('st:reg-del', async (a) => {
  const g = SalesTax.reg(a.dataset.id); if (!g || !Auth.can('salestax', 'delete')) return;
  const n = (Store.s.stReturns || []).filter((r) => r.regId === g.id).length;
  if (!(await confirmDlg(`Delete the ${SalesTax.auth(g.authority).id} registration ${g.strn} of ${SalesTax.clientName(g.clientId)}?${n ? ` Its ${n} return(s) stay in the list.` : ''}`, { danger: true, ok: 'Delete' }))) return;
  Rec.remove('stRegs', g, `Sales tax registration ${SalesTax.auth(g.authority).id} ${g.strn}`, 'salestax');
});
act('st:generate', async () => {
  if (!Auth.can('salestax', 'create')) return; const f = vs('salestax'); const p = f.period || SalesTax.prevMonth();
  if (!SalesTax.regs().length) { SalesTax.openReg(); return; }
  if (!(await confirmDlg(`Create a ${monthLabel(p)} return for every active registration that does not have one yet? Quarterly filers get one only for the quarter's last month.`, { ok: 'Create returns', title: `${monthLabel(p)} returns` }))) return;
  SalesTax.generate(p);
});
act('st:open', (a) => { const r = SalesTax.ret(a.dataset.id); if (r) SalesTax.openReturn(r); });
act('st:status', (a) => {
  const r = SalesTax.ret(a.dataset.id); if (!r || !Auth.can('salestax', 'edit')) return; const v = a.value; if (v === r.status) return;
  if (v === 'paid') { a.value = r.status; const m = SalesTax.openReturn(r); const f = m.el.querySelector('form'); f.status.value = 'paid'; f.status.dispatchEvent(new Event('change')); return; }
  Store.commit(() => { r.status = v; if (SalesTax.isDone(r) && !r.filedOn) r.filedOn = today(); Rec.stamp(r); Timeline.add(r.clientId, 'status', `Sales tax return ${SalesTax.auth(r.authority).id} ${monthLabel(r.period)}: ${SalesTax.status(v).name}`); });
  Auth.audit('edit', 'salestax', `Sales tax return ${SalesTax.auth(r.authority).id} ${monthLabel(r.period)} for ${SalesTax.clientName(r.clientId)} → ${SalesTax.status(v).name}`);
  toast(`${SalesTax.status(v).name}`);
});
act('st:wa', (a) => {
  const r = SalesTax.ret(a.dataset.id); if (!r) return; const c = DB.client(r.clientId) || {}; const n = Contact.waNumber(c.whatsapp || c.mobile);
  if (!n) { toast('This client has no mobile / WhatsApp number', 'warn'); return; }
  window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(SalesTax.waText(r)), '_blank', 'noopener');
});
act('st:del', async (a) => {
  const r = SalesTax.ret(a.dataset.id); if (!r || !Auth.can('salestax', 'delete')) return;
  if (!(await confirmDlg(`Delete the ${monthLabel(r.period)} ${SalesTax.auth(r.authority).id} return of ${SalesTax.clientName(r.clientId)}?`, { danger: true, ok: 'Delete' }))) return;
  Rec.remove('stReturns', r, `Sales tax return ${SalesTax.auth(r.authority).id} ${monthLabel(r.period)} (${SalesTax.clientName(r.clientId)})`, 'salestax');
});
act('st:bulk', (a) => {
  const to = a.dataset.to; const rows = stSel(); if (!rows.length || !Auth.can('salestax', 'edit')) return;
  Store.commit(() => rows.forEach((r) => { r.status = to; if (SalesTax.isDone(r) && !r.filedOn) r.filedOn = today(); Rec.stamp(r); }));
  Auth.audit('edit', 'salestax', `${rows.length} sales tax return(s) → ${SalesTax.status(to).name}`); tstate('st-ret').sel.clear(); toast(`${rows.length} return(s) updated`);
});
act('st:bulk-assign', () => {
  const rows = stSel(); if (!rows.length) return;
  formModal({ title: `Assign ${rows.length} return(s)`, size: 'sm', submit: 'Assign', fields: [{ name: 'to', label: 'Staff', type: 'select', options: memberOpts, required: true }], onSubmit: (v) => {
    Store.commit(() => rows.forEach((r) => { r.assignedTo = v.to; Rec.stamp(r); })); Auth.audit('edit', 'salestax', `${rows.length} sales tax return(s) assigned to ${DB.memberName(v.to)}`); tstate('st-ret').sel.clear(); toast('Assigned');
  } });
});
act('st:bulk-del', async () => {
  const rows = stSel(); if (!rows.length || !Auth.can('salestax', 'delete')) return;
  if (!(await confirmDlg(`Delete ${rows.length} sales tax return(s)? They go to the Recycle Bin.`, { danger: true, ok: 'Delete' }))) return;
  rows.forEach((r) => Rec.remove('stReturns', r, `Sales tax return ${SalesTax.auth(r.authority).id} ${monthLabel(r.period)} (${SalesTax.clientName(r.clientId)})`, 'salestax'));
  tstate('st-ret').sel.clear();
});
act('st:bulk-clear', () => { tstate('st-ret').sel.clear(); Router.refresh(); });
act('st:export', (a) => {
  if (!Auth.can('salestax', 'export')) return; const f = vs('salestax');
  if (f.tab === 'regs') {
    const H = ['Client code', 'Client', 'Authority', 'STRN', 'NTN', 'Returns', 'Due day', 'Rate %', 'Registered on', 'Staff', 'Active', 'Notes'];
    const R = SalesTax.regs().map((g) => { const c = DB.client(g.clientId) || {}; return [c.code || '', c.name || '', SalesTax.auth(g.authority).id, g.strn, g.ntn, g.frequency, g.dueDay, g.rate, g.regDate, g.assignedTo ? DB.memberName(g.assignedTo) : '', g.active !== false ? 'Yes' : 'No', g.notes]; });
    downloadFile(`sales-tax-registrations-${today()}.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'salestax', `Exported ${R.length} sales tax registrations`); return;
  }
  const rows = a.dataset.sel ? stSel() : f.tab === 'reports' ? SalesTax.returns() : SalesTax.filtered(f);
  const [H, R] = SalesTax.exportRows(rows); downloadFile(`sales-tax-returns-${f.period && !a.dataset.sel ? f.period : today()}.csv`, toCSV(H, R), 'text/csv');
  Auth.audit('export', 'salestax', `Exported ${R.length} sales tax returns`);
});
act('st:own-open', (a) => Own.open(a.dataset.mk));
act('st:own-cfg', () => Own.openCfg());
act('st:own-export', (a) => {
  const M = Own.month(a.dataset.mk); const H = ['Type', 'Number', 'Date', 'Party', 'Party ref', 'Taxable value', 'Sales tax'];
  const R = M.inv.map((x) => ['Sales invoice', x.i.number, x.i.date, SalesTax.clientName(x.i.clientId), '', x.taxable, x.tax]).concat(M.bil.map((x) => ['Vendor bill', x.b.number, x.b.date, typeof Payables !== 'undefined' ? Payables.vendorName(x.b.vendorId) : '', x.b.vendorRef || '', x.taxable, x.tax]));
  R.push(['Total output tax', '', '', '', '', M.sales, M.out], ['Total input tax', '', '', '', '', M.purch, M.inp], [M.payable ? 'Tax payable' : 'Carry forward', '', '', '', '', '', M.payable || M.carryOut]);
  downloadFile(`our-sales-tax-${a.dataset.mk}.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'salestax', `Exported own sales tax ${monthLabel(a.dataset.mk)}`);
});

/* ---------- plug into the app ---------- */
ICONS.salestax = 'M7.5 11C9.43 11 11 9.43 11 7.5S9.43 4 7.5 4 4 5.57 4 7.5 5.57 11 7.5 11zm0-5C8.33 6 9 6.67 9 7.5S8.33 9 7.5 9 6 8.33 6 7.5 6.67 6 7.5 6zM4.0025 18.5832 18.59 3.9955 20.0042 5.4097 5.4167 19.9974zM16.5 13c-1.93 0-3.5 1.57-3.5 3.5s1.57 3.5 3.5 3.5 3.5-1.57 3.5-3.5-1.57-3.5-3.5-3.5zm0 5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z';
if (!MODULES.some(([m]) => m === 'salestax')) { const i = MODULES.findIndex(([m]) => m === 'compliance'); MODULES.splice(i < 0 ? MODULES.length : i + 1, 0, ['salestax', 'Sales Tax']); }
if (typeof BIN_TYPES !== 'undefined') {
  BIN_TYPES.stReturns = { label: 'Sales tax return', module: 'salestax', name: (x) => `${SalesTax.auth(x.authority).id} ${x.period ? monthLabel(x.period) : ''}`, sub: (x) => binCName(x.clientId), link: () => '#/salestax' };
  BIN_TYPES.stRegs = { label: 'Sales tax registration', module: 'salestax', name: (x) => `${SalesTax.auth(x.authority).id} ${x.strn || ''}`, sub: (x) => binCName(x.clientId), link: () => '#/salestax' };
}
Views.salestax = { perm: 'salestax', render: () => SalesTax.render(), onNew() { if (Auth.can('salestax', 'create')) SalesTax.openReg(); } };
const _stNav = Router.nav;
Router.nav = function () {
  const items = _stNav.apply(this, arguments);
  if (Auth.can('salestax') && !items.some((x) => x.mod === 'salestax')) { let i = items.findIndex((x) => x.mod === 'compliance'); i = i < 0 ? items.length : i + 1; items.splice(i, 0, { mod: 'salestax', label: 'Sales Tax', ic: 'salestax', href: '#/salestax' }); }
  return items;
};
/* Once per company: each role gets the Sales Tax rights it has for Deadlines or for Invoices (accounts staff file the firm's own sales tax). */
function stSeedPerms() {
  const s = Store.s; if (!s || !s.roles || !s.settings) return; SalesTax.ensure(); if (s.settings.stPermsSeeded) return;
  s.roles.forEach((r) => { if (r.all) return; r.perms = r.perms || {}; if (r.perms.salestax) return; const c = r.perms.compliance || {}; const i = r.perms.invoices || {}; r.perms.salestax = { view: !!(c.view || i.view), create: !!(c.create || i.create), edit: !!(c.edit || i.edit), delete: !!(c.delete || i.delete), export: !!(c.export || i.export) }; });
  s.settings.stPermsSeeded = true; Store.saveNow();
}
const _stEnter = App.enter;
App.enter = function () { stSeedPerms(); return _stEnter.apply(this, arguments); };
/* Reminders: returns due in 3 days or late — to the staff preparing them (unassigned ones to managers). */
const _stGen = Notify.generate;
Notify.generate = function () {
  const r = _stGen.apply(this, arguments);
  if (!Auth.user || !Auth.can('salestax') || !Array.isArray(Store.s.stReturns)) return r;
  const me = Auth.user.id; const mid = Auth.memberId(); const mgr = !Auth.assignedOnly() && Auth.can('salestax', 'edit'); let added = 0;
  SalesTax.returns().filter((x) => !SalesTax.isDone(x) && x.due && SalesTax.dueIn(x) <= 3 && ((mid && x.assignedTo === mid) || (!x.assignedTo && mgr))).forEach((x) => {
    const late = x.due < today();
    if (this.push(me, 'deadline', `Sales tax return ${late ? 'late' : 'due ' + (x.due === today() ? 'today' : fmtDate(x.due))}: ${SalesTax.auth(x.authority).id}`, `${SalesTax.clientName(x.clientId)} · ${monthLabel(x.period)} · ${SalesTax.status(x.status).name}`, '#/salestax', `stx:${x.id}:${x.due}:${late ? 'l' : 'd'}`)) added++;
  });
  if (added) { Store.scheduleSave(); App.renderChrome(); }
  return r;
};
/* Ctrl+K finds sales tax registrations by client or STRN. */
const _stSearch = Palette.search;
Palette.search = function (q) {
  const out = _stSearch.apply(this, arguments); if (!q || !Auth.can('salestax') || !Array.isArray(Store.s.stRegs)) return out;
  SalesTax.regs().filter((g) => textMatch(q, g.strn, g.ntn)).slice(0, 4).forEach((g) => out.push({ kind: 'Sales tax', title: `${SalesTax.auth(g.authority).id} ${g.strn}`, sub: SalesTax.clientName(g.clientId), href: '#/salestax' }));
  return out;
};
