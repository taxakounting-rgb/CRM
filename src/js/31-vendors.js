/* ==========================================================================
   31-vendors.js — Vendor bills (accounts payable) inside Invoices & Payments.
   Vendors (suppliers) with opening balance, payment terms, tax no., bank
   details; vendor bills (vendor's invoice no., items by expense category,
   discount, tax, due date from terms, optional project / client, attached
   scan or PDF); vendor payments from Cash in Hand or a bank account with
   optional withholding tax; payables aging; vendor statement; print bill and
   payment voucher; reminders for bills due; CSV / Excel export.
   Vendor payments reduce account balances and count as expenses in Revenue &
   profit; bills linked to a project count as project cost.
   Data: Store.s.vendors, Store.s.bills, Store.s.billPayments.
   ========================================================================== */
const BILL_STATUSES = ['Draft', 'Unpaid', 'Partially Paid', 'Paid', 'Overdue', 'Cancelled'];
const Payables = {
  ensure() { const s = Store.s; ['vendors', 'bills', 'billPayments'].forEach((k) => { if (!Array.isArray(s[k])) s[k] = []; }); s.settings.prefixes = Object.assign({ bill: 'BILL-', vpay: 'VP-', vend: 'V-' }, s.settings.prefixes || {}); },
  canSee() { return Auth.can('invoices') && !Auth.assignedOnly(); },
  vendors() { return Store.s.vendors || []; },
  vendor(id) { return this.vendors().find((v) => v.id === id); },
  vendorName(id) { const v = this.vendor(id); return v ? v.name : '—'; },
  vendorOpts(all) { return this.vendors().filter((v) => all || v.active !== false).slice().sort((a, b) => a.name.localeCompare(b.name)).map((v) => ({ value: v.id, label: `${v.name} (${v.code})` })); },
  bills() { return Store.s.bills || []; },
  bill(id) { return this.bills().find((b) => b.id === id); },
  pays(b) { return (Store.s.billPayments || []).filter((p) => p.billId === b.id); },
  total(b) { return DB.invTotal(b); },
  paid(b) { return sum(this.pays(b), (p) => (Number(p.amount) || 0) + (Number(p.wht) || 0)); },
  balance(b) { return b.status === 'Cancelled' ? 0 : Math.max(0, Math.round((this.total(b).total - this.paid(b)) * 100) / 100); },
  status(b) {
    if (b.status === 'Draft' || b.status === 'Cancelled') return b.status;
    const t = this.total(b).total; const p = this.paid(b);
    if (t > 0 && p >= t - 0.005) return 'Paid'; if (b.due && b.due < today()) return 'Overdue'; return p > 0 ? 'Partially Paid' : 'Unpaid';
  },
  tone(st) { return ({ Unpaid: 'blue', 'Partially Paid': 'amber', Paid: 'green', Overdue: 'red', Draft: 'grey', Cancelled: 'grey' })[st] || 'grey'; },
  live(b) { return !['Draft', 'Cancelled'].includes(b.status); },
  vendorBills(v) { return this.bills().filter((b) => b.vendorId === v.id); },
  vendorPays(v) { return (Store.s.billPayments || []).filter((p) => p.vendorId === v.id); },
  vendorBalance(v) { return Math.round(((Number(v.opening) || 0) + sum(this.vendorBills(v).filter((b) => this.live(b)), (b) => this.total(b).total) - sum(this.vendorPays(v), (p) => (Number(p.amount) || 0) + (Number(p.wht) || 0))) * 100) / 100; },
  dueHint(b) { const st = this.status(b); if (!['Unpaid', 'Partially Paid', 'Overdue'].includes(st) || !b.due) return ''; const d = daysBetween(today(), b.due); return d < 0 ? `${-d} day${d === -1 ? '' : 's'} overdue` : d === 0 ? 'due today' : `due in ${d} day${d === 1 ? '' : 's'}`; },
  kpis() {
    const open = this.bills().filter((b) => this.live(b) && this.balance(b) > 0); const mk = monthKey(today());
    return { payable: sum(open, (b) => this.balance(b)) + sum(this.vendors(), (v) => Math.max(0, (Number(v.opening) || 0) - this.openingPaid(v))),
      overdue: open.filter((b) => this.status(b) === 'Overdue'), week: open.filter((b) => b.due >= today() && daysBetween(today(), b.due) <= 7),
      paidMonth: sum((Store.s.billPayments || []).filter((p) => monthKey(p.date) === mk), (p) => (Number(p.amount) || 0) + (Number(p.wht) || 0)) };
  },
  openingPaid(v) { return sum(this.vendorPays(v).filter((p) => !p.billId), (p) => (Number(p.amount) || 0) + (Number(p.wht) || 0)); },
  aging() {
    const out = {};
    this.bills().filter((b) => this.live(b)).forEach((b) => { const bal = this.balance(b); if (bal <= 0) return; const d = daysBetween(b.due || b.date, today()); const k = d <= 0 ? 'cur' : d <= 30 ? 'a' : d <= 60 ? 'b' : d <= 90 ? 'c' : 'd'; const r = out[b.vendorId] = out[b.vendorId] || { id: b.vendorId, vendorId: b.vendorId, cur: 0, a: 0, b: 0, c: 0, d: 0, total: 0 }; r[k] += bal; r.total += bal; });
    this.vendors().forEach((v) => { const ob = Math.max(0, (Number(v.opening) || 0) - this.openingPaid(v)); if (ob > 0) { const r = out[v.id] = out[v.id] || { id: v.id, vendorId: v.id, cur: 0, a: 0, b: 0, c: 0, d: 0, total: 0 }; r.d += ob; r.total += ob; } });
    return Object.values(out);
  },

  /* ---------- vendor form ---------- */
  openVendor(v, opts = {}) {
    formModal({ title: v ? `Edit vendor · ${v.code}` : 'New vendor', size: 'lg', submit: v ? 'Save changes' : 'Add vendor',
      fields: [
        { name: 'name', label: 'Vendor / supplier name', required: true, validate: (x) => this.vendors().some((y) => y !== v && y.name.trim().toLowerCase() === String(x).trim().toLowerCase()) ? 'A vendor with this name already exists' : '' },
        { name: 'contact', label: 'Contact person' }, { name: 'phone', label: 'Phone / WhatsApp', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
        { name: 'supplies', label: 'Supplies / service (e.g. rent, software, printing)' }, { name: 'taxNo', label: 'Tax / registration no. (NTN, STRN, VAT…)' },
        { name: 'payTerms', label: 'Payment terms', type: 'select', options: PAY_TERMS.filter((t) => t.id !== 'custom').map((t) => ({ value: t.id, label: t.name })), placeholder: '— Choose —' },
        { name: 'opening', label: `Opening balance payable (${curCode()})`, type: 'money', help: 'What you already owed this vendor before using the CRM.' },
        { name: 'address', label: 'Address', type: 'textarea', rows: 2, full: true }, { name: 'bank', label: 'Bank details (for paying the vendor)', type: 'textarea', rows: 2, full: true },
        { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, full: true }, { name: 'active', label: 'Active vendor', type: 'checkbox' }
      ],
      values: v ? clone(v) : { active: true, payTerms: 'net30', opening: 0 },
      onSubmit: (x) => {
        x.opening = Number(x.opening) || 0; x.name = String(x.name).trim();
        if (v) { const d = Auth.diff(v, x); Store.commit(() => { Object.assign(v, x); Rec.stamp(v); }); Auth.audit('edit', 'invoices', `Vendor ${v.code} ${v.name} edited`, { recordId: v.id, old: d.old, new: d.new }); toast('Vendor saved'); if (opts.onSaved) opts.onSaved(v); return; }
        const r = Rec.stamp(Object.assign({ id: uid('vd') }, x), true);
        Store.commit((s) => { r.code = Store.next('vend'); s.vendors.push(r); });
        Auth.audit('create', 'invoices', `Vendor ${r.code} ${r.name} added`, { recordId: r.id }); toast(`Vendor ${r.name} added`);
        if (opts.onSaved) opts.onSaved(r);
      } });
  },

  /* ---------- bill form ---------- */
  openBill(b, preset = {}) {
    if (!this.vendors().length && !b) { toast('Add a vendor first', 'info'); this.openVendor(null, { onSaved: (v) => setTimeout(() => this.openBill(null, Object.assign({}, preset, { vendorId: v.id })), 250) }); return; }
    const isNew = !b; const S = Store.s.settings;
    const v0 = b ? clone(b) : Object.assign({ date: today(), items: [{ desc: '', category: '', qty: 1, rate: 0 }], discount: 0, taxPct: 0, files: [] }, preset);
    if (!v0.payTerms) { const vd = this.vendor(v0.vendorId); v0.payTerms = (vd && vd.payTerms) || 'net30'; }
    if (!v0.due) v0.due = v0.payTerms === 'custom' ? addDays(v0.date, 30) : payTermsDue(v0.payTerms, v0.date);
    let files = (v0.files || []).slice(); const newFiles = [];
    const catOpts = (sel) => html`<option value="">— Category —</option>${Lists.options('expenseCategories', sel)}`;
    const row = (it) => html`<tr><td><input class="inp sm" data-k="desc" value="${it.desc}" placeholder="What was bought / the service" aria-label="Description"></td><td><select class="inp sm" data-k="category" aria-label="Category">${catOpts(it.category)}</select></td><td><input class="inp sm num" type="number" min="0" step="any" data-k="qty" value="${it.qty}" aria-label="Qty"></td><td><input class="inp sm num" type="number" min="0" step="any" data-k="rate" value="${it.rate}" aria-label="Rate"></td><td class="num nowrap" data-amt></td><td><button type="button" class="icon-btn sm" data-rm aria-label="Remove line">${icon('close')}</button></td></tr>`;
    const projOpts = (typeof Projects !== 'undefined' ? Projects.visible().filter((p) => !p.archived || p.id === v0.projectId) : []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }));
    Modal.open({ title: isNew ? 'New vendor bill' : `Edit ${b.number}`, size: 'xl',
      body: html`<form class="grid-form" data-bill novalidate>
        <div class="fld"><span>Vendor<b class="req">*</b></span><div class="row-acts" style="justify-content:flex-start;flex-wrap:nowrap"><select class="inp" name="vendorId" aria-label="Vendor" style="flex:1"><option value="">— Choose vendor —</option>${this.vendorOpts(false).concat(v0.vendorId && !this.vendorOpts(false).some((o) => o.value === v0.vendorId) ? this.vendorOpts(true).filter((o) => o.value === v0.vendorId) : []).map((o) => html`<option value="${o.value}" ${o.value === v0.vendorId ? raw('selected') : ''}>${o.label}</option>`)}</select><button type="button" class="btn sm ghost" data-newv title="Add a new vendor">${icon('plus')}<span>New</span></button></div></div>
        ${fieldHTML({ name: 'vendorRef', label: "Vendor's invoice / bill no.", placeholder: 'As printed on the vendor invoice' }, v0.vendorRef || '')}
        ${fieldHTML({ name: 'date', label: 'Bill date', type: 'date', required: true }, v0.date)}
        ${fieldHTML({ name: 'payTerms', label: 'Payment terms', type: 'select', options: PAY_TERMS.map((t) => ({ value: t.id, label: t.name })), required: true }, v0.payTerms)}
        ${fieldHTML({ name: 'due', label: 'Due date', type: 'date', required: true }, v0.due)}
        ${fieldHTML({ name: 'projectId', label: 'Project (optional — counts as project cost)', type: 'select', options: projOpts, placeholder: '— None —' }, v0.projectId || '')}
        ${fieldHTML({ name: 'clientId', label: 'For client (optional, e.g. to recharge)', type: 'select', options: clientOpts, placeholder: '— None —' }, v0.clientId || '')}
        <div class="full"><table class="tbl lines"><thead><tr><th>Item</th><th>Expense category</th><th class="num">Qty</th><th class="num">Rate (${curCode()})</th><th class="num">Amount</th><th></th></tr></thead><tbody data-lines>${v0.items.map(row)}</tbody></table><button type="button" class="btn sm ghost" data-add>${icon('plus')}<span>Add line</span></button></div>
        ${fieldHTML({ name: 'discount', label: `Discount (${curCode()})`, type: 'money', min: 0 }, v0.discount)}
        ${fieldHTML({ name: 'taxPct', label: 'Tax % charged by the vendor', type: 'number', min: 0, step: '0.01' }, v0.taxPct)}
        ${fieldHTML({ name: 'notes', label: 'Notes (internal)', type: 'textarea', full: true, rows: 2 }, v0.notes || '')}
        <div class="fld full"><span>Attach the vendor invoice (scan, photo or PDF · max ${typeof Cloud !== 'undefined' && Cloud.maxFileMB ? Cloud.maxFileMB() : 3} MB each)</span><input class="inp" type="file" multiple data-files accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv"><div class="bill-files" data-flist></div></div>
        <div class="full totals" data-totals></div><p class="err full" data-e></p></form>`,
      foot: html`<button type="button" class="btn ghost" data-close>Cancel</button>${isNew || b.status === 'Draft' ? html`<button type="button" class="btn ghost" data-save="Draft">Save as draft</button>` : ''}<button type="button" class="btn primary" data-save="Unpaid">${isNew || b.status === 'Draft' ? 'Save bill' : 'Save changes'}</button>`,
      onMount: (el, m) => {
        const form = el.querySelector('[data-bill]'); const tb = el.querySelector('[data-lines]'); const err = el.querySelector('[data-e]');
        const read = () => $$('tr', tb).map((tr) => ({ desc: $('[data-k=desc]', tr).value.trim(), category: $('[data-k=category]', tr).value, qty: Number($('[data-k=qty]', tr).value) || 0, rate: Number($('[data-k=rate]', tr).value) || 0 }));
        const recalc = () => { const items = read(); $$('tr', tb).forEach((tr, i) => { $('[data-amt]', tr).textContent = money(items[i].qty * items[i].rate); }); const t = DB.invTotal({ items, discount: form.discount.value, taxPct: form.taxPct.value }); el.querySelector('[data-totals]').innerHTML = String(html`<div>Subtotal <b>${money(t.sub)}</b></div><div>Discount <b>− ${money(t.disc)}</b></div><div>Tax <b>${money(t.tax)}</b></div><div class="grand">Bill total <b>${money(t.total)}</b></div>`); };
        const drawFiles = () => { el.querySelector('[data-flist]').innerHTML = String(html`${files.map((f, i) => html`<span class="bill-file">${icon('documents')} ${f.name} <small class="muted">${fmtSize(f.size)}</small><button type="button" class="icon-btn sm" data-rmf="o${i}" aria-label="Remove">${icon('close')}</button></span>`)}${newFiles.map((f, i) => html`<span class="bill-file new">${icon('upload')} ${f.name} <small class="muted">${fmtSize(f.size)}</small><button type="button" class="icon-btn sm" data-rmf="n${i}" aria-label="Remove">${icon('close')}</button></span>`)}`); };
        el.querySelector('[data-files]').addEventListener('change', (e) => { const max = (typeof Cloud !== 'undefined' && Cloud.maxFileMB ? Cloud.maxFileMB() : 3) * 1048576; [...e.target.files].forEach((f) => { if (f.size > max) toast(`${f.name} is larger than ${max / 1048576} MB`, 'warn'); else newFiles.push(f); }); e.target.value = ''; drawFiles(); });
        el.querySelector('[data-flist]').addEventListener('click', (e) => { const x = e.target.closest('[data-rmf]'); if (!x) return; const k = x.dataset.rmf; if (k[0] === 'o') files.splice(+k.slice(1), 1); else newFiles.splice(+k.slice(1), 1); drawFiles(); });
        tb.addEventListener('input', recalc); tb.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { if ($$('tr', tb).length > 1) e.target.closest('tr').remove(); recalc(); } });
        el.querySelector('[data-add]').onclick = () => { tb.insertAdjacentHTML('beforeend', String(row({ desc: '', category: '', qty: 1, rate: 0 }))); };
        form.addEventListener('input', recalc); recalc(); drawFiles(); bindFormExtras(form);
        const syncDue = () => { const id = form.payTerms.value; const custom = id === 'custom' || !id; form.due.closest('label').style.display = custom ? '' : 'none'; if (!custom && form.date.value) form.due.value = payTermsDue(id, form.date.value); };
        form.payTerms.addEventListener('change', syncDue); form.date.addEventListener('input', syncDue); form.date.addEventListener('change', syncDue); syncDue();
        form.vendorId.addEventListener('change', () => { const vd = this.vendor(form.vendorId.value); if (vd && vd.payTerms) { form.payTerms.value = vd.payTerms; syncDue(); } });
        el.querySelector('[data-newv]').onclick = () => this.openVendor(null, { onSaved: (vd) => { form.vendorId.insertAdjacentHTML('beforeend', String(html`<option value="${vd.id}">${vd.name} (${vd.code})</option>`)); form.vendorId.value = vd.id; form.vendorId.dispatchEvent(new Event('change')); } });
        $$('[data-save]', el).forEach((btn0) => {
          btn0.onclick = async () => {
            const items = read().filter((i) => i.desc || i.rate); const status = btn0.dataset.save;
            const vals = { vendorId: form.vendorId.value, vendorRef: form.vendorRef.value.trim(), date: form.date.value, payTerms: form.payTerms.value, due: form.due.value, projectId: form.projectId.value, clientId: form.clientId.value, discount: Number(form.discount.value) || 0, taxPct: Number(form.taxPct.value) || 0, notes: form.notes.value.trim(), items };
            const dupRef = vals.vendorRef && this.bills().find((x) => x !== b && x.vendorId === vals.vendorId && x.status !== 'Cancelled' && String(x.vendorRef || '').toLowerCase() === vals.vendorRef.toLowerCase());
            const e = !vals.vendorId ? 'Choose a vendor.' : !items.length ? 'Add at least one line.' : items.some((i) => !i.desc) ? 'Every line needs a description.' : !vals.date ? 'Enter the bill date.' : vals.due < vals.date ? 'Due date is before the bill date.' : dupRef ? `This vendor invoice no. is already entered as ${dupRef.number}.` : (!isNew && this.paid(b) > DB.invTotal(vals).total) ? `Payments already made (${money(this.paid(b))}) are more than the new total.` : '';
            if (e) { err.textContent = e; return; }
            btn0.disabled = true; const up = [];
            try { for (const f of newFiles) { const vid = uid('v'); await Docs.saveBlob(vid, f); up.push({ vid, name: f.name, size: f.size, type: f.type || '', at: new Date().toISOString() }); } }
            catch (x) { btn0.disabled = false; err.textContent = 'A file could not be saved: ' + x.message; return; }
            vals.files = files.concat(up);
            if (isNew) {
              const r = Rec.stamp(Object.assign({ id: uid('bl'), status }, vals), true);
              Store.commit((s) => { r.number = Store.next('bill'); s.bills.push(r); if (r.clientId) Timeline.add(r.clientId, 'invoice', `Vendor bill ${r.number} from ${this.vendorName(r.vendorId)} — ${money(this.total(r).total)}`); });
              Auth.audit('create', 'invoices', `Vendor bill ${r.number} from ${this.vendorName(r.vendorId)}${r.vendorRef ? ` (${r.vendorRef})` : ''} — ${money(this.total(r).total)}${status === 'Draft' ? ' (draft)' : ''}`, { recordId: r.id });
              toast(`${r.number} saved`); m.close(); location.hash = '#/invoices/bill/' + r.number;
            } else {
              const old = { total: this.total(b).total, due: b.due, status: b.status };
              Store.commit(() => { Object.assign(b, vals); if (b.status === 'Draft' && status === 'Unpaid') b.status = 'Unpaid'; Rec.stamp(b); });
              Auth.audit('edit', 'invoices', `Vendor bill ${b.number} edited`, { recordId: b.id, old, new: { total: this.total(b).total, due: b.due, status: b.status } });
              toast('Bill saved'); m.close();
            }
          };
        });
      } });
  },

  /* ---------- pay a bill ---------- */
  pay(b) {
    const bal = this.balance(b); if (bal <= 0) { toast('This bill is fully paid', 'info'); return; }
    formModal({ title: `Pay ${b.number} · ${this.vendorName(b.vendorId)}`, size: 'md', submit: 'Save payment',
      intro: html`<p>Bill total <b>${money(this.total(b).total)}</b> · paid <b>${money(this.paid(b))}</b> · balance <b>${money(bal)}</b></p>`,
      fields: [
        { name: 'amount', label: `Amount paid (${curCode()})`, type: 'money', required: true, min: 0.01 },
        { name: 'wht', label: `Withholding tax deducted (${curCode()}, optional)`, type: 'money', min: 0, help: 'Tax you keep and deposit with the tax authority. It settles the bill but does not leave your account.', validate: (x, all) => (Number(all.amount) || 0) + (Number(x) || 0) > bal + 0.005 ? `Amount + tax is more than the balance (${money(bal)})` : '' },
        { name: 'date', label: 'Payment date', type: 'date', required: true },
        { name: 'method', label: 'Method', type: 'select', list: 'paymentMethods', required: true },
        { name: 'accountId', label: 'Paid from', type: 'select', options: () => Accounts.opts().map((o) => Object.assign({}, o, { label: `${o.label} — balance ${money(Accounts.balance(Accounts.get(o.value)))}` })), required: true },
        { name: 'ref', label: 'Cheque / transaction no.' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, full: true }
      ],
      values: { amount: bal, wht: 0, date: today(), method: (Lists.all('paymentMethods')[0] || {}).id, accountId: Accounts.CASH },
      onSubmit: (x) => {
        x.amount = Number(x.amount) || 0; x.wht = Number(x.wht) || 0;
        const acc = Accounts.get(x.accountId); const after = acc ? Accounts.balance(acc) - x.amount : 0;
        const p = Rec.stamp(Object.assign({ id: uid('vp'), billId: b.id, vendorId: b.vendorId }, x), true);
        Store.commit((s) => { p.number = Store.next('vpay'); if (b.status === 'Draft') b.status = 'Unpaid'; s.billPayments.push(p); });
        Auth.audit('create', 'invoices', `Vendor payment ${p.number} ${money(x.amount)}${x.wht ? ` + tax ${money(x.wht)}` : ''} for ${b.number} (${this.vendorName(b.vendorId)}) from ${Accounts.name(x.accountId)}`, { recordId: b.id, new: x });
        toast(`${this.balance(b) === 0 ? `${b.number} is now fully paid` : 'Part payment saved'} · ${money(x.amount)} from ${Accounts.name(x.accountId)}${after < 0 ? ' (account balance is now negative)' : ''}`, after < 0 ? 'warn' : 'ok');
      } });
    setTimeout(() => Accounts.linkMethod(), 0);
  },

  /* ---------- printing ---------- */
  printBill(b) {
    const v = this.vendor(b.vendorId) || {}; const t = this.total(b); const ps = this.pays(b);
    printHTML(`Bill ${b.number}`, html`<div class="invoice-print">${printHeader('VENDOR BILL', `${b.number}${b.vendorRef ? ' · vendor invoice ' + b.vendorRef : ''}`)}
      ${kv([['Vendor', `${v.name || ''} (${v.code || ''})`], ['Vendor tax no.', v.taxNo], ['Bill date', fmtDate(b.date)], ['Due date', fmtDate(b.due)], ['Status', this.status(b)], ['Project', b.projectId ? (DB.project(b.projectId) || {}).name : ''], ['Client', binCName(b.clientId)]])}
      <table class="ptbl"><thead><tr><th>#</th><th>Item</th><th>Category</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${b.items.map((it, i) => html`<tr><td>${i + 1}</td><td>${it.desc}</td><td>${it.category ? Lists.name('expenseCategories', it.category) : ''}</td><td class="num">${it.qty}</td><td class="num">${money(it.rate)}</td><td class="num">${money(it.qty * it.rate)}</td></tr>`)}</tbody></table>
      <table class="ptot"><tr><td>Subtotal</td><td>${money(t.sub)}</td></tr>${t.disc ? html`<tr><td>Discount</td><td>− ${money(t.disc)}</td></tr>` : ''}${t.tax ? html`<tr><td>Tax (${b.taxPct}%)</td><td>${money(t.tax)}</td></tr>` : ''}<tr class="g"><td>Total</td><td>${money(t.total)}</td></tr><tr><td>Paid</td><td>${money(this.paid(b))}</td></tr><tr><td>Balance</td><td>${money(this.balance(b))}</td></tr></table>
      ${ps.length ? html`<h4>Payments</h4><table class="ptbl"><tr><th>Voucher</th><th>Date</th><th>From</th><th>Ref</th><th class="num">Paid</th><th class="num">Tax withheld</th></tr>${ps.map((p) => html`<tr><td>${p.number}</td><td>${fmtDate(p.date)}</td><td>${Accounts.name(p.accountId)}</td><td>${p.ref || ''}</td><td class="num">${money(p.amount)}</td><td class="num">${p.wht ? money(p.wht) : ''}</td></tr>`)}</table>` : ''}
      ${b.notes ? html`<p>${b.notes}</p>` : ''}<div class="p-foot">${printFooter()}</div></div>`);
  },
  voucher(p) {
    const b = this.bill(p.billId) || {}; const v = this.vendor(p.vendorId) || {};
    printHTML(`Voucher ${p.number}`, html`<div class="invoice-print">${printHeader('PAYMENT VOUCHER', p.number)}${kv([['Voucher no.', p.number], ['Date', fmtDate(p.date)], ['Paid to', `${v.name || ''} (${v.code || ''})`], ['Against bill', `${b.number || '—'}${b.vendorRef ? ' · vendor invoice ' + b.vendorRef : ''}`], ['Amount paid', money(p.amount)], ['Tax withheld', p.wht ? money(p.wht) : ''], ['Total settled', money((Number(p.amount) || 0) + (Number(p.wht) || 0))], ['Method', Lists.name('paymentMethods', p.method)], ['Paid from', Accounts.name(p.accountId)], ['Cheque / transaction no.', p.ref], ['Notes', p.notes]])}
      <div class="p-sign">Prepared by</div><div class="p-sign">Approved by</div><div class="p-sign">Received by</div><div class="p-foot">${printFooter()}</div></div>`);
  },
  ledger(v) {
    const rows = [];
    if (Number(v.opening)) rows.push({ date: String(v.createdAt || '').slice(0, 10) || today(), ref: '—', desc: 'Opening balance', cr: Number(v.opening), dr: 0, at: '' });
    this.vendorBills(v).filter((b) => this.live(b)).forEach((b) => rows.push({ date: b.date, ref: b.number, desc: `Bill${b.vendorRef ? ' ' + b.vendorRef : ''}: ${b.items.map((i) => i.desc).join(', ').slice(0, 80)}`, cr: this.total(b).total, dr: 0, at: b.createdAt || '' }));
    this.vendorPays(v).forEach((p) => rows.push({ date: p.date, ref: p.number, desc: `Payment${p.billId ? ' for ' + ((this.bill(p.billId) || {}).number || '') : ''} from ${Accounts.name(p.accountId)}${p.wht ? ` (tax withheld ${money(p.wht)})` : ''}`, cr: 0, dr: (Number(p.amount) || 0) + (Number(p.wht) || 0), at: p.createdAt || '' }));
    rows.sort((a, b) => (a.date === b.date ? (a.at > b.at ? 1 : -1) : (a.date > b.date ? 1 : -1)));
    let bal = 0; rows.forEach((r) => { bal += r.cr - r.dr; r.bal = bal; }); return rows;
  },
  printStatement(v) {
    const rows = this.ledger(v);
    printHTML(`Statement ${v.code}`, html`${printHeader('Vendor Statement', `${v.code} · ${v.name} · as of ${fmtDate(today())}`)}<table class="ptbl"><tr><th>Date</th><th>Ref</th><th>Description</th><th class="num">Billed</th><th class="num">Paid</th><th class="num">Balance</th></tr>${rows.map((r) => html`<tr><td>${fmtDate(r.date)}</td><td>${r.ref}</td><td>${r.desc}</td><td class="num">${r.cr ? money(r.cr) : ''}</td><td class="num">${r.dr ? money(r.dr) : ''}</td><td class="num">${money(r.bal)}</td></tr>`)}</table><table class="ptot"><tr class="g"><td>Balance payable</td><td>${money(this.vendorBalance(v))}</td></tr></table><div class="p-foot">${printFooter()}</div>`);
    Auth.audit('export', 'invoices', `Vendor statement printed: ${v.code} ${v.name}`, { recordId: v.id });
  },
  async openFile(f) {
    let b = null; try { b = await Docs.blob({ current: f.vid }, f.vid); } catch (e) { toast(e.message, 'err'); return; }
    const url = URL.createObjectURL(b); const t = f.type || b.type || '';
    const view = t.startsWith('image/') ? html`<img class="pv-img" src="${url}" alt="${f.name}">` : t === 'application/pdf' ? html`<iframe class="pv-pdf" src="${url}" title="${f.name}"></iframe>` : html`<div class="empty">${icon('documents')}<p>No preview for this file type.</p></div>`;
    Modal.open({ title: f.name, size: 'xl', body: view, foot: html`<button type="button" class="btn primary" data-dl>${icon('download')}<span>Download</span></button>`, onMount: (el) => { el.querySelector('[data-dl]').onclick = () => downloadFile(f.name, b); }, onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000) });
  },

  /* ---------- tables ---------- */
  billTable(rows, key) {
    const canPay = Auth.can('invoices', 'edit');
    return dataTable(key, { rows, rowCls: (b) => this.status(b) === 'Overdue' ? 'row-late' : '',
      empty: emptyState('No vendor bills', 'Enter the bills you receive from suppliers to track what you owe and when to pay.', Auth.can('invoices', 'create') ? btn('New bill', 'bill:new', { cls: 'primary', icon: 'plus' }) : ''),
      cols: [
        { key: 'number', label: 'Bill', render: (b) => html`<a class="code" href="#/invoices/bill/${b.number}">${b.number}</a>${b.vendorRef ? html`<br><small class="muted">${b.vendorRef}</small>` : ''}${(b.files || []).length ? html` <span title="${b.files.length} attachment(s)">📎</span>` : ''}` },
        { key: 'vendor', label: 'Vendor', get: (b) => this.vendorName(b.vendorId), render: (b) => { const v = this.vendor(b.vendorId); return v ? html`<a href="#/invoices/vendor/${v.code}">${v.name}</a>` : '—'; } },
        { key: 'date', label: 'Bill date', render: (b) => fmtDate(b.date) },
        { key: 'due', label: 'Due', get: (b) => b.due, render: (b) => html`${fmtDate(b.due)}${this.dueHint(b) ? html`<br><small class="${this.status(b) === 'Overdue' ? 'late-txt' : 'muted'}">${this.dueHint(b)}</small>` : ''}` },
        { key: 'total', label: 'Total', cls: 'num', get: (b) => this.total(b).total, render: (b) => money(this.total(b).total) },
        { key: 'bal', label: 'Balance', cls: 'num', get: (b) => this.balance(b), render: (b) => html`<b>${money(this.balance(b))}</b>` },
        { key: 'status', label: 'Status', get: (b) => this.status(b), render: (b) => badge(this.status(b), this.tone(this.status(b))) },
        { key: 'a', label: '', sort: false, cls: 'act', render: (b) => html`<div class="row-acts">${canPay && this.balance(b) > 0 && b.status !== 'Cancelled' ? btn('', 'bill:pay', { id: b.id, icon: 'invoices', cls: 'icon-btn sm', title: 'Record payment' }) : ''}${btn('', 'bill:print', { id: b.id, icon: 'print', cls: 'icon-btn sm', title: 'Print' })}${canPay ? btn('', 'bill:edit', { id: b.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}</div>` }
      ] });
  },
  payTable(rows, key) {
    return dataTable(key, { rows, empty: emptyState('No vendor payments yet'),
      cols: [
        { key: 'number', label: 'Voucher', render: (p) => html`<code>${p.number}</code>` }, { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
        { key: 'vendor', label: 'Vendor', get: (p) => this.vendorName(p.vendorId), render: (p) => { const v = this.vendor(p.vendorId); return v ? html`<a href="#/invoices/vendor/${v.code}">${v.name}</a>` : '—'; } },
        { key: 'bill', label: 'Bill', get: (p) => (this.bill(p.billId) || {}).number, render: (p) => { const b = this.bill(p.billId); return b ? html`<a href="#/invoices/bill/${b.number}">${b.number}</a>` : '—'; } },
        { key: 'acc', label: 'Paid from', get: (p) => Accounts.name(p.accountId), render: (p) => Accounts.name(p.accountId) }, { key: 'method', label: 'Method', get: (p) => Lists.name('paymentMethods', p.method), render: (p) => Lists.name('paymentMethods', p.method) }, { key: 'ref', label: 'Reference' },
        { key: 'wht', label: 'Tax withheld', cls: 'num', get: (p) => Number(p.wht) || 0, render: (p) => (p.wht ? money(p.wht) : '') },
        { key: 'amount', label: 'Paid', cls: 'num', get: (p) => Number(p.amount), render: (p) => html`<b>${money(p.amount)}</b>` },
        { key: 'a', label: '', sort: false, cls: 'act', render: (p) => html`<div class="row-acts">${btn('', 'vpay:print', { id: p.id, icon: 'print', cls: 'icon-btn sm', title: 'Print voucher' })}${Auth.can('invoices', 'delete') ? btn('', 'vpay:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete payment' }) : ''}</div>` }
      ] });
  },

  /* ---------- pages ---------- */
  tabs() {
    const invs = Auth.byClient(Store.s.invoices); const pays = Auth.byClient(Store.s.payments);
    const tabs = [['invoices', 'Invoices', invs.length], ['payments', 'Payments', pays.length], ['aging', 'Receivables aging'], ['ledger', 'Client ledger']];
    if (!Auth.assignedOnly() && License.has('expenses')) tabs.push(['expenses', 'Expenses'], ['profit', 'Revenue & profit']);
    if (!Auth.assignedOnly()) tabs.splice(2, 0, ['accounts', 'Accounts']);
    return this.addTabs(tabs);
  },
  addTabs(tabs) {
    if (!this.canSee()) return tabs; const i = tabs.findIndex(([id]) => id === 'expenses'); const due = this.kpis().overdue.length;
    tabs.splice(i < 0 ? tabs.length : i, 0, ['bills', 'Vendor bills', due || undefined], ['vendors', 'Vendors', this.vendors().length]);
    return tabs;
  },
  page(f) {
    const K = this.kpis(); const canC = Auth.can('invoices', 'create');
    const head = pageHead('Invoices & Payments', `Vendor bills, payables and supplier payments (${curCode()})`, html`${Auth.can('invoices', 'export') && f.tab === 'bills' ? btn('Export', 'bill:export', { cls: 'ghost', icon: 'download' }) : ''}${Auth.can('invoices', 'export') && f.tab === 'vendors' ? btn('Export', 'vend:export', { cls: 'ghost', icon: 'download' }) : ''}${canC ? btn('Add vendor', 'vend:new', { cls: f.tab === 'vendors' ? 'primary' : 'ghost', icon: 'plus' }) : ''}${canC ? btn('New bill', 'bill:new', { cls: f.tab === 'vendors' ? 'ghost' : 'primary', icon: 'plus' }) : ''}`);
    const kp = html`<div class="kpis sm4"><div class="kpi"><small>Total payable</small><b>${money(K.payable)}</b></div><div class="kpi ${K.overdue.length ? 'warn' : ''}"><small>Overdue bills</small><b>${money(sum(K.overdue, (b) => this.balance(b)))}</b><em>${K.overdue.length} bill(s)</em></div><div class="kpi"><small>Due in the next 7 days</small><b>${money(sum(K.week, (b) => this.balance(b)))}</b><em>${K.week.length} bill(s)</em></div><div class="kpi"><small>Paid to vendors this month</small><b>${money(K.paidMonth)}</b></div></div>`;
    let body = '';
    if (f.tab === 'vendors') {
      const rows = this.vendors().filter((v) => (f.vinact || v.active !== false) && textMatch(f.vq, v.name, v.code, v.contact, v.phone, v.email, v.supplies, v.taxNo));
      body = html`<div class="card filters">${fInput('invoices.vq', 'Search vendor, phone, tax no…')}<label class="chk"><input type="checkbox" data-act-change="vend:inact" ${f.vinact ? raw('checked') : ''}> <span>Show inactive</span></label><span class="grow"></span><b>Payable ${money(sum(rows, (v) => Math.max(0, this.vendorBalance(v))))}</b></div>
        <div class="card p0">${dataTable('vendors', { rows, empty: emptyState('No vendors yet', 'Add the suppliers you buy from: landlord, software, printing, utilities…', canC ? btn('Add vendor', 'vend:new', { cls: 'primary', icon: 'plus' }) : ''), cols: [
          { key: 'code', label: 'Code', render: (v) => html`<code>${v.code}</code>` },
          { key: 'name', label: 'Vendor', render: (v) => html`<a href="#/invoices/vendor/${v.code}"><b>${v.name}</b></a>${v.active === false ? html` ${badge('Inactive', 'grey')}` : ''}${v.supplies ? html`<br><small class="muted">${v.supplies}</small>` : ''}` },
          { key: 'contact', label: 'Contact', get: (v) => v.contact || v.phone, render: (v) => html`${v.contact || ''}${v.phone ? html`<br><small class="muted">${v.phone}</small>` : ''}${v.email ? html`<br><small class="muted">${v.email}</small>` : ''}` },
          { key: 'open', label: 'Open bills', cls: 'num', get: (v) => this.vendorBills(v).filter((b) => this.live(b) && this.balance(b) > 0).length },
          { key: 'over', label: 'Overdue', cls: 'num', get: (v) => sum(this.vendorBills(v).filter((b) => this.status(b) === 'Overdue'), (b) => this.balance(b)), render: (v) => { const x = sum(this.vendorBills(v).filter((b) => this.status(b) === 'Overdue'), (b) => this.balance(b)); return x ? html`<span class="late-txt">${money(x)}</span>` : ''; } },
          { key: 'bal', label: 'Balance payable', cls: 'num', get: (v) => this.vendorBalance(v), render: (v) => html`<b>${money(this.vendorBalance(v))}</b>` },
          { key: 'a', label: '', sort: false, cls: 'act', render: (v) => html`<div class="row-acts">${canC ? btn('', 'bill:new', { icon: 'plus', cls: 'icon-btn sm', title: 'New bill', extra: `data-vendor="${esc(v.id)}"` }) : ''}${btn('', 'vend:statement', { id: v.id, icon: 'print', cls: 'icon-btn sm', title: 'Statement' })}${Auth.can('invoices', 'edit') ? btn('', 'vend:edit', { id: v.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}</div>` }] })}</div>`;
    } else {
      const view = f.bview || 'list';
      const seg = html`<div class="seg">${[['list', 'Bills'], ['payments', 'Payments made'], ['aging', 'Payables aging']].map(([id, l]) => html`<button type="button" class="${view === id ? 'on' : ''}" data-vs-set="invoices.bview" data-val="${id}">${l}</button>`)}</div>`;
      if (view === 'payments') {
        const rows = (Store.s.billPayments || []).filter((p) => textMatch(f.bq, this.vendorName(p.vendorId), p.number, p.ref, (this.bill(p.billId) || {}).number) && (!f.bvendor || p.vendorId === f.bvendor) && inRange(p.date, f.bfrom, f.bto));
        body = html`<div class="card filters">${seg}${fInput('invoices.bq', 'Search vendor, voucher, reference…')}${fSelect('invoices.bvendor', 'All vendors', this.vendorOpts(true))}${fDate('invoices.bfrom', 'From')}${fDate('invoices.bto', 'To')}<span class="grow"></span><b>Total ${money(sum(rows, (p) => p.amount))}</b></div><div class="card p0">${this.payTable(rows, 'billpays')}</div>`;
      } else if (view === 'aging') {
        const rows = this.aging(); const T = (k) => sum(rows, (r) => r[k]);
        body = html`<div class="card filters">${seg}</div><div class="kpis sm4">${[['Not yet due', 'cur'], ['1–30 days', 'a'], ['31–60 days', 'b'], ['61–90 days', 'c'], ['Over 90 days', 'd']].map(([l, k]) => html`<div class="kpi ${k !== 'cur' && T(k) ? 'warn' : ''}"><small>${l}</small><b>${money(T(k))}</b></div>`)}</div>
          <div class="card p0">${dataTable('payaging', { rows, empty: emptyState('Nothing payable', 'All vendor bills are paid.'), cols: [
            { key: 'v', label: 'Vendor', get: (r) => this.vendorName(r.vendorId), render: (r) => { const v = this.vendor(r.vendorId) || {}; return html`<a href="#/invoices/vendor/${v.code}">${v.code} · ${v.name}</a>`; } },
            ...[['cur', 'Not due'], ['a', '1–30'], ['b', '31–60'], ['c', '61–90'], ['d', '90+']].map(([k, l]) => ({ key: k, label: l, cls: 'num', render: (r) => html`<span class="${k !== 'cur' && r[k] ? 'late-txt' : ''}">${r[k] ? money(r[k]) : ''}</span>` })),
            { key: 'total', label: 'Total', cls: 'num', render: (r) => html`<b>${money(r.total)}</b>` },
            { key: 'x', label: '', sort: false, render: (r) => btn('Statement', 'vend:statement', { id: r.vendorId, cls: 'sm ghost' }) }] })}</div>`;
      } else {
        const rows = this.bills().filter((b) => textMatch(f.bq, b.number, b.vendorRef, this.vendorName(b.vendorId), b.notes, ...b.items.map((i) => i.desc)) && (!f.bstatus || this.status(b) === f.bstatus) && (!f.bvendor || b.vendorId === f.bvendor) && (!f.bcat || b.items.some((i) => i.category === f.bcat)) && inRange(b.date, f.bfrom, f.bto));
        body = html`<div class="card filters">${seg}${fInput('invoices.bq', 'Search bill no., vendor, item…')}${fSelect('invoices.bstatus', 'All statuses', BILL_STATUSES.map((s) => ({ value: s, label: s })))}${fSelect('invoices.bvendor', 'All vendors', this.vendorOpts(true))}${fSelect('invoices.bcat', 'All categories', listOpts('expenseCategories'))}${fDate('invoices.bfrom', 'From')}${fDate('invoices.bto', 'To')}<span class="grow"></span><b>Balance ${money(sum(rows, (b) => this.balance(b)))}</b></div><div class="card p0">${this.billTable(rows, 'bills')}</div>`;
      }
    }
    return html`${head}${kp}${tabsBar('invoices', this.tabs(), f.tab)}${body}`;
  },
  billDetail(no) {
    const b = this.bills().find((x) => x.number === no); if (!b || !this.canSee()) return emptyState('Bill not found');
    const v = this.vendor(b.vendorId) || {}; const t = this.total(b); const st = this.status(b); const ps = this.pays(b); const can = Auth.can('invoices', 'edit');
    return html`<div class="crumbs"><a href="#/invoices" data-vs-set="invoices.tab" data-val="bills">Vendor bills</a> › ${b.number}</div>
      <div class="card"><div class="row-between wrap"><div><h1>${b.number} ${badge(st, this.tone(st))}</h1><p class="muted"><a href="#/invoices/vendor/${v.code}">${v.code} · ${v.name}</a>${b.vendorRef ? ` · vendor invoice ${b.vendorRef}` : ''} · bill date ${fmtDate(b.date)} · due ${fmtDate(b.due)}${this.dueHint(b) ? ` · ${this.dueHint(b)}` : ''}</p>
        ${b.projectId || b.clientId ? html`<p class="sm">${b.projectId && DB.project(b.projectId) ? html`Project: <a href="#/projects/${DB.project(b.projectId).code}">${DB.project(b.projectId).name}</a> ` : ''}${b.clientId && DB.client(b.clientId) ? html`· Client: <a href="#/clients/${DB.client(b.clientId).code}">${binCName(b.clientId)}</a>` : ''}</p>` : ''}</div>
      <div class="row-acts">${can && this.balance(b) > 0 && st !== 'Cancelled' ? btn('Record payment', 'bill:pay', { id: b.id, cls: 'primary', icon: 'invoices' }) : ''}${can && b.status === 'Draft' ? btn('Mark as received', 'bill:open', { id: b.id, cls: 'ghost' }) : ''}${btn('Print / PDF', 'bill:print', { id: b.id, icon: 'print', cls: 'ghost' })}${can ? btn('Edit', 'bill:edit', { id: b.id, icon: 'edit', cls: 'ghost' }) : ''}${Auth.can('invoices', 'create') ? btn('Duplicate', 'bill:dup', { id: b.id, icon: 'copy', cls: 'ghost' }) : ''}${can && !ps.length ? btn(b.status === 'Cancelled' ? 'Reopen' : 'Cancel bill', 'bill:cancel', { id: b.id, cls: 'ghost' }) : ''}${Auth.can('invoices', 'delete') ? btn('', 'bill:del', { id: b.id, icon: 'trash', cls: 'icon-btn danger-txt', title: 'Delete bill' }) : ''}</div></div></div>
      <div class="grid-31"><div class="card"><table class="tbl"><thead><tr><th>#</th><th>Item</th><th>Category</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${b.items.map((it, i) => html`<tr><td>${i + 1}</td><td>${it.desc}</td><td>${it.category ? Lists.name('expenseCategories', it.category) : html`<span class="muted">—</span>`}</td><td class="num">${it.qty}</td><td class="num">${money(it.rate)}</td><td class="num">${money(it.qty * it.rate)}</td></tr>`)}</tbody></table>
        <div class="totals"><div>Subtotal <b>${money(t.sub)}</b></div><div>Discount <b>− ${money(t.disc)}</b></div><div>Tax (${b.taxPct || 0}%) <b>${money(t.tax)}</b></div><div class="grand">Total <b>${money(t.total)}</b></div><div>Paid <b>${money(this.paid(b))}</b></div><div>Balance <b>${money(this.balance(b))}</b></div></div>${b.notes ? html`<p class="muted">${b.notes}</p>` : ''}
        ${(b.files || []).length ? html`<h3>Attachments</h3><div class="bill-files">${b.files.map((f, i) => html`<button type="button" class="bill-file" data-act="bill:file" data-id="${b.id}" data-i="${i}">${icon('documents')} ${f.name} <small class="muted">${fmtSize(f.size)}</small></button>`)}</div>` : ''}</div>
      <div class="card"><h3>Payments</h3>${progress(t.total ? this.paid(b) / t.total * 100 : 0, 'green')}${ps.length ? html`<ul class="list">${ps.map((p) => html`<li class="row-between"><span><b>${money(p.amount)}</b>${p.wht ? html` + tax ${money(p.wht)}` : ''} · ${Lists.name('paymentMethods', p.method)} ← ${Accounts.name(p.accountId)}<br><small class="muted">${p.number} · ${fmtDate(p.date)}${p.ref ? ' · ' + p.ref : ''}</small></span><span class="row-acts">${btn('', 'vpay:print', { id: p.id, icon: 'print', cls: 'icon-btn sm', title: 'Print voucher' })}${Auth.can('invoices', 'delete') ? btn('', 'vpay:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete payment' }) : ''}</span></li>`)}</ul>` : html`<p class="muted sm">No payments yet.</p>`}</div></div>`;
  },
  vendorDetail(code) {
    const v = this.vendors().find((x) => x.code === code); if (!v || !this.canSee()) return emptyState('Vendor not found');
    const bills = this.vendorBills(v); const pays = this.vendorPays(v); const led = this.ledger(v).slice().reverse(); const can = Auth.can('invoices', 'edit');
    const billed = sum(bills.filter((b) => this.live(b)), (b) => this.total(b).total); const over = sum(bills.filter((b) => this.status(b) === 'Overdue'), (b) => this.balance(b));
    const phone = String(v.phone || '').replace(/\D/g, '');
    return html`<div class="crumbs"><a href="#/invoices" data-vs-set="invoices.tab" data-val="vendors">Vendors</a> › ${v.code}</div>
      <div class="card"><div class="row-between wrap"><div><h1>${v.name} <code>${v.code}</code> ${v.active === false ? badge('Inactive', 'grey') : ''}</h1><p class="muted">${[v.supplies, v.contact, v.phone, v.email].filter(Boolean).join(' · ')}</p></div>
        <div class="row-acts">${Auth.can('invoices', 'create') ? btn('New bill', 'bill:new', { cls: 'primary', icon: 'plus', extra: `data-vendor="${esc(v.id)}"` }) : ''}${btn('Statement', 'vend:statement', { id: v.id, cls: 'ghost', icon: 'print' })}${phone ? html`<a class="btn wa" href="https://wa.me/${phone}" target="_blank" rel="noopener">${icon('wa')}<span>WhatsApp</span></a>` : ''}${v.email ? html`<a class="btn ghost" href="mailto:${v.email}">${icon('mail')}<span>Email</span></a>` : ''}${can ? btn('Edit', 'vend:edit', { id: v.id, cls: 'ghost', icon: 'edit' }) : ''}${Auth.can('invoices', 'delete') ? btn('', 'vend:del', { id: v.id, icon: 'trash', cls: 'icon-btn danger-txt', title: 'Delete vendor' }) : ''}</div></div></div>
      <div class="kpis sm4"><div class="kpi"><small>Total billed</small><b>${money(billed)}</b></div><div class="kpi"><small>Paid (incl. tax withheld)</small><b>${money(sum(pays, (p) => (Number(p.amount) || 0) + (Number(p.wht) || 0)))}</b></div><div class="kpi"><small>Balance payable</small><b>${money(this.vendorBalance(v))}</b></div><div class="kpi ${over ? 'warn' : ''}"><small>Overdue</small><b>${money(over)}</b></div></div>
      <div class="grid-31"><div><div class="card p0"><div style="padding:14px 16px"><h3 style="margin:0">Bills</h3></div>${this.billTable(bills, 'vbills')}</div>
        <div class="card p0"><div style="padding:14px 16px"><h3 style="margin:0">Statement</h3></div>${led.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Ref</th><th>Description</th><th class="num">Billed</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead><tbody>${led.map((r) => html`<tr><td>${fmtDate(r.date)}</td><td><code>${r.ref}</code></td><td>${r.desc}</td><td class="num">${r.cr ? money(r.cr) : ''}</td><td class="num">${r.dr ? money(r.dr) : ''}</td><td class="num"><b>${money(r.bal)}</b></td></tr>`)}</tbody></table></div>` : html`<p class="muted" style="padding:0 16px 16px">No transactions yet.</p>`}</div></div>
      <div class="card"><h3>Details</h3>${kv([['Tax / registration no.', v.taxNo], ['Payment terms', (PAY_TERMS.find((t) => t.id === v.payTerms) || {}).name || ''], ['Opening balance', Number(v.opening) ? money(v.opening) : ''], ['Address', v.address], ['Bank details', v.bank], ['Notes', v.notes]])}
        <h3 class="mt">Recent payments</h3>${pays.length ? html`<ul class="list">${pays.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8).map((p) => html`<li class="row-between"><span>${money(p.amount)} · ${fmtDate(p.date)}<br><small class="muted">${p.number} · ${Accounts.name(p.accountId)}</small></span>${btn('', 'vpay:print', { id: p.id, icon: 'print', cls: 'icon-btn sm', title: 'Voucher' })}</li>`)}</ul>` : html`<p class="muted sm">No payments yet.</p>`}</div></div>`;
  },
  /* Vendor payments as expense-like rows for Revenue & profit (split by the bill's item categories). */
  expenseRows() {
    const out = [];
    (Store.s.billPayments || []).forEach((p) => {
      const b = this.bill(p.billId); const amt = (Number(p.amount) || 0) + (Number(p.wht) || 0); if (!amt) return;
      const items = b ? b.items.filter((i) => i.qty * i.rate > 0) : []; const tot = sum(items, (i) => i.qty * i.rate);
      if (!items.length || !tot) { out.push({ id: p.id, date: p.date, category: '', amount: amt, vendor: true }); return; }
      const by = {}; items.forEach((i) => { by[i.category || ''] = (by[i.category || ''] || 0) + i.qty * i.rate; });
      Object.entries(by).forEach(([c, x]) => out.push({ id: p.id + c, date: p.date, category: c, amount: amt * x / tot, vendor: true }));
    });
    return out;
  }
};

/* ---------- Numbering ---------- */
const _pyNext = Store.next;
Store.next = function (kind) {
  const m = { bill: ['bill', 4, 'BILL-'], vpay: ['vpay', 4, 'VP-'], vend: ['vend', 3, 'V-'] }[kind];
  if (!m) return _pyNext.call(this, kind);
  const [k, w, d] = m; this.s.counters[k] = (this.s.counters[k] || 0) + 1;
  return ((this.s.settings.prefixes || {})[k] ?? d) + pad(this.s.counters[k], w);
};

/* ---------- Invoices & Payments page: two more tabs + detail routes ---------- */
const _pyRender = Views.invoices.render;
Views.invoices.render = function (params) {
  if (params[0] === 'bill' && params[1]) return Payables.billDetail(params[1]);
  if (params[0] === 'vendor' && params[1]) return Payables.vendorDetail(params[1]);
  const f = vs('invoices', { tab: 'invoices' });
  if (['bills', 'vendors'].includes(f.tab)) { if (Payables.canSee()) return Payables.page(f); f.tab = 'invoices'; }
  const out = _pyRender.call(this, params); if (params[0] || !Payables.canSee()) return out;
  /* Add the Vendor bills / Vendors buttons to the existing tab bar (before Expenses). */
  const s = String(out); const add = String(html`${[['bills', 'Vendor bills', Payables.kpis().overdue.length || undefined], ['vendors', 'Vendors', Payables.vendors().length]].map(([id, label, count]) => html`<button type="button" role="tab" class="tab" data-vs-set="invoices.tab" data-val="${id}" aria-selected="false">${label}${count !== undefined ? html` <span class="cnt">${count}</span>` : ''}</button>`)}`);
  const exp = s.indexOf('data-val="expenses"'); let res;
  if (exp > 0) { const at = s.lastIndexOf('<button', exp); res = s.slice(0, at) + add + s.slice(at); }
  else res = s.replace(/(<div class="tabs" role="tablist">[\s\S]*?)(<\/div>)/, (m0, a, b) => a + add + b);
  return raw(res);
};

/* ---------- Money accounts: vendor payments leave the account ---------- */
const _pySpent = Accounts.spent; Accounts.spent = function (a) { return _pySpent.call(this, a) + sum((Store.s.billPayments || []).filter((p) => p.accountId === a.id), (p) => p.amount); };
const _pyUsage = Accounts.usage; Accounts.usage = function (a) { return _pyUsage.call(this, a) + (Store.s.billPayments || []).filter((p) => p.accountId === a.id).length; };
const _pyLedger = Accounts.ledger;
Accounts.ledger = function (a) {
  const vp = (Store.s.billPayments || []).filter((p) => p.accountId === a.id); const rows = _pyLedger.call(this, a); if (!vp.length) return rows;
  const list = rows.slice().reverse();
  vp.forEach((p) => { const b = Payables.bill(p.billId) || {}; list.push({ id: p.id, date: p.date, ref: p.number, desc: `Vendor payment: ${Payables.vendorName(p.vendorId)}${b.number ? ' · ' + b.number : ''} (${Lists.name('paymentMethods', p.method)})`, in: 0, out: Number(p.amount) || 0, at: p.createdAt || '' }); });
  list.sort((x, y) => (x.date === y.date ? (x.at > y.at ? 1 : -1) : (x.date > y.date ? 1 : -1)));
  let bal = 0; list.forEach((r) => { bal += r.in - r.out; r.bal = bal; }); return list.reverse();
};
/* ---------- Revenue & profit: vendor payments count as expenses ---------- */
const _pyProfit = Expenses.profit;
Expenses.profit = function () {
  const orig = this.list; const extra = Payables.expenseRows(); this.list = function () { return orig.call(this).concat(extra); };
  try { return _pyProfit.call(this); } finally { this.list = orig; }
};
/* ---------- Projects: bills linked to a project are project cost ---------- */
if (typeof Projects !== 'undefined') {
  const _pyFin = Projects.fin;
  Projects.fin = function (p) {
    const f = _pyFin.call(this, p); const bl = (Store.s.bills || []).filter((b) => b.projectId === p.id && Payables.live(b)); if (!bl.length) return f;
    const amt = sum(bl, (b) => Payables.total(b).total);
    return Object.assign(f, { vendorBills: amt, bills: bl, expenses: f.expenses + amt, spent: f.spent + amt, margin: f.value - (f.spent + amt), profit: f.received - (f.spent + amt), budgetPct: f.budget ? (f.spent + amt) / f.budget * 100 : 0 });
  };
}
/* ---------- Reminders: bills due in 3 days or overdue ---------- */
const _pyGen = Notify.generate;
Notify.generate = function () {
  const r = _pyGen.apply(this, arguments);
  if (!Auth.user || !Payables.canSee()) return r; const me = Auth.user.id; const t0 = today(); let added = 0;
  Payables.bills().filter((b) => Payables.live(b) && Payables.balance(b) > 0 && b.due).forEach((b) => {
    const d = daysBetween(t0, b.due); const v = Payables.vendorName(b.vendorId);
    if (d < 0) { if (this.push(me, 'invoice', `Vendor bill overdue: ${b.number}`, `${v} — ${money(Payables.balance(b))} was due ${fmtDate(b.due)}`, '#/invoices/bill/' + b.number, `bill:${b.id}:${b.due}`)) added++; }
    else if (d <= 3) { if (this.push(me, 'invoice', `Pay ${v} ${d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`}`, `${b.number} — ${money(Payables.balance(b))} due ${fmtDate(b.due)}`, '#/invoices/bill/' + b.number, `billdue:${b.id}:${b.due}`)) added++; }
  });
  if (added) { Store.scheduleSave(); App.renderChrome(); }
  return r;
};
/* ---------- Ctrl+K finds vendors and bills ---------- */
const _pySearch = Palette.search;
Palette.search = function (q) {
  const out = _pySearch.apply(this, arguments); if (!q || !Payables.canSee()) return out; const m = (...v) => textMatch(q, ...v);
  Payables.vendors().filter((v) => m(v.name, v.code, v.phone, v.email)).slice(0, 5).forEach((v) => out.push({ kind: 'Vendor', title: `${v.code} · ${v.name}`, sub: `Payable ${money(Payables.vendorBalance(v))}`, href: '#/invoices/vendor/' + v.code }));
  Payables.bills().filter((b) => m(b.number, b.vendorRef, Payables.vendorName(b.vendorId))).slice(0, 5).forEach((b) => out.push({ kind: 'Bill', title: `${b.number}${b.vendorRef ? ' · ' + b.vendorRef : ''}`, sub: `${Payables.vendorName(b.vendorId)} · ${money(Payables.total(b).total)} · ${Payables.status(b)}`, href: '#/invoices/bill/' + b.number }));
  return out;
};
const _pyEnter = App.enter; App.enter = function () { Payables.ensure(); return _pyEnter.apply(this, arguments); };

/* ---------- Actions ---------- */
const billOf = (a) => Payables.bill(a.dataset.id); const vendOf = (a) => Payables.vendor(a.dataset.id);
act('bill:new', (a) => { Payables.ensure(); Payables.openBill(null, a && a.dataset && a.dataset.vendor ? { vendorId: a.dataset.vendor } : {}); });
act('bill:edit', (a) => { const b = billOf(a); if (b) Payables.openBill(b); });
act('bill:pay', (a) => { const b = billOf(a); if (b) Payables.pay(b); });
act('bill:print', (a) => { const b = billOf(a); if (b) Payables.printBill(b); });
act('bill:file', (a) => { const b = billOf(a); const f = b && (b.files || [])[+a.dataset.i]; if (f) Payables.openFile(f); });
act('bill:open', (a) => { const b = billOf(a); if (!b) return; Store.commit(() => { b.status = 'Unpaid'; Rec.stamp(b); }); Auth.audit('edit', 'invoices', `Vendor bill ${b.number} marked as received`, { recordId: b.id }); });
act('bill:cancel', async (a) => {
  const b = billOf(a); if (!b) return; const cancel = b.status !== 'Cancelled';
  if (cancel && !(await confirmDlg(html`Cancel bill <b>${b.number}</b>? It stays on record but is not payable.`, { ok: 'Cancel bill' }))) return;
  Store.commit(() => { b.status = cancel ? 'Cancelled' : 'Unpaid'; Rec.stamp(b); }); Auth.audit('edit', 'invoices', `Vendor bill ${b.number} ${cancel ? 'cancelled' : 'reopened'}`, { recordId: b.id });
});
act('bill:dup', (a) => { const b = billOf(a); if (b) Payables.openBill(null, { vendorId: b.vendorId, items: clone(b.items), discount: b.discount, taxPct: b.taxPct, projectId: b.projectId, clientId: b.clientId, notes: b.notes, payTerms: b.payTerms }); });
act('bill:del', async (a) => {
  const b = billOf(a); if (!b) return; const ps = Payables.pays(b);
  if (!(await confirmDlg(html`Delete bill <b>${b.number}</b>${ps.length ? html` and its ${ps.length} payment(s)` : ''}?<br><small class="muted">It goes to the Recycle Bin and can be restored.</small>`, { danger: true, ok: 'Delete' }))) return;
  Bin.removeWith('bills', b, `Vendor bill ${b.number}${ps.length ? ` with ${ps.length} payment(s)` : ''}`, 'invoices', { payments: ps }, (s) => { s.billPayments = s.billPayments.filter((p) => p.billId !== b.id); });
  vs('invoices').tab = 'bills'; location.hash = '#/invoices';
});
act('vpay:print', (a) => { const p = (Store.s.billPayments || []).find((x) => x.id === a.dataset.id); if (p) Payables.voucher(p); });
act('vpay:del', async (a) => { const p = (Store.s.billPayments || []).find((x) => x.id === a.dataset.id); if (p && (await confirmDlg(`Delete vendor payment ${p.number} of ${money(p.amount)}? The money goes back to ${Accounts.name(p.accountId)}.`, { danger: true, ok: 'Delete' }))) Rec.remove('billPayments', p, `Vendor payment ${p.number}`, 'invoices'); });
act('vend:new', () => { Payables.ensure(); Payables.openVendor(null, { onSaved: (v) => { location.hash = '#/invoices/vendor/' + v.code; } }); });
act('vend:edit', (a) => { const v = vendOf(a); if (v) Payables.openVendor(v); });
act('vend:statement', (a) => { const v = vendOf(a); if (v) Payables.printStatement(v); });
act('vend:inact', (a) => { vs('invoices').vinact = a.checked; Router.refresh(); });
act('vend:del', async (a) => {
  const v = vendOf(a); if (!v) return; const n = Payables.vendorBills(v).length + Payables.vendorPays(v).length;
  if (n) { toast(`${v.name} has ${n} bill(s) / payment(s). Mark the vendor inactive instead, or delete those first.`, 'warn', { timeout: 7000 }); return; }
  if (!(await confirmDlg(html`Delete vendor <b>${v.name}</b>?`, { danger: true, ok: 'Delete' }))) return;
  Bin.removeWith('vendors', v, `Vendor ${v.code} ${v.name}`, 'invoices'); vs('invoices').tab = 'vendors'; location.hash = '#/invoices';
});
act('bill:export', () => {
  const H = ['Bill', 'Vendor invoice no.', 'Vendor', 'Bill date', 'Due', 'Items', 'Subtotal', 'Discount', 'Tax', 'Total', 'Paid', 'Balance', 'Status', 'Project', 'Client'];
  const R = Payables.bills().map((b) => { const t = Payables.total(b); return [b.number, b.vendorRef || '', Payables.vendorName(b.vendorId), b.date, b.due, b.items.map((i) => i.desc).join('; '), t.sub, t.disc, t.tax, t.total, Payables.paid(b), Payables.balance(b), Payables.status(b), b.projectId ? (DB.project(b.projectId) || {}).name : '', binCName(b.clientId)]; });
  downloadFile(`vendor-bills-${today()}.xls`, toXLS('Vendor bills', H, R), 'application/vnd.ms-excel'); downloadFile(`vendor-bills-${today()}.csv`, toCSV(H, R), 'text/csv');
  Auth.audit('export', 'invoices', `${R.length} vendor bills exported`);
});
act('vend:export', () => {
  const H = ['Code', 'Vendor', 'Contact', 'Phone', 'Email', 'Supplies', 'Tax no.', 'Payment terms', 'Opening', 'Balance payable', 'Active'];
  const R = Payables.vendors().map((v) => [v.code, v.name, v.contact, v.phone, v.email, v.supplies, v.taxNo, (PAY_TERMS.find((t) => t.id === v.payTerms) || {}).name || '', Number(v.opening) || 0, Payables.vendorBalance(v), v.active === false ? 'No' : 'Yes']);
  downloadFile(`vendors-${today()}.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'invoices', `${R.length} vendors exported`);
});
