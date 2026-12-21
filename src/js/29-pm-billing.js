/* ==========================================================================
   29-pm-billing.js — Milestone / phase based billing for projects
   Total fee → billing stages (phases and milestones, each a % of the fee or a
   fixed amount) → mark a stage complete → invoice is created automatically
   (Draft, linked to the project and the stage) → send to the client by email /
   WhatsApp / PDF → record the payment → stage shows Paid.
   Billing schedule card, billing plan editor, client statement, WhatsApp
   summary, "Ready to invoice" list on the Projects dashboard.
   ========================================================================== */

const PMBill = {
  fee(p) { return Number(p.budget) || 0; },
  /* Amount of a stage: % of the total fee, or a fixed amount. */
  amt(x, p) { return x.billBy === 'pct' ? Math.round(this.fee(p) * (Number(x.pct) || 0)) / 100 : Number(x.amount) || 0; },
  liveInv(o) { const i = o && o.invoiceId ? DB.invoice(o.invoiceId) : null; return i && i.status !== 'Cancelled' ? i : null; },
  phasePct(p, x) { const ts = Projects.tasks(p).filter((t) => t.phaseId === x.id); const ms = (p.milestones || []).filter((m) => m.phaseId === x.id); const tot = ts.length + ms.length; return tot ? Math.round((ts.filter((t) => Lists.isDone(t.status)).length + ms.filter((m) => m.done).length) / tot * 100) : null; },
  /* All billing stages of a project, in date order. */
  stages(p) {
    const out = [];
    (p.phases || []).forEach((x) => { const a = this.amt(x, p); if (a > 0) out.push({ kind: 'phase', o: x, name: x.name, amount: a, done: !!x.done, doneAt: x.doneAt, date: x.end || x.start || '', inv: this.liveInv(x), work: this.phasePct(p, x) }); });
    (p.milestones || []).forEach((m) => { const a = this.amt(m, p); if (a > 0) out.push({ kind: 'ms', o: m, name: m.name, amount: a, done: !!m.done, doneAt: m.doneAt, date: m.due || '', inv: this.liveInv(m), work: null }); });
    return out.map((x, i) => Object.assign(x, { i })).sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.kind === b.kind ? a.i - b.i : a.kind === 'phase' ? -1 : 1));
  },
  find(p, kind, id) { return this.stages(p).find((s) => s.kind === kind && s.o.id === id); },
  sum(p) {
    const st = this.stages(p); const fee = this.fee(p); const inv = st.filter((s) => s.inv);
    const invoiced = sum(inv, (s) => s.amount); const planned = sum(st, (s) => s.amount);
    const received = sum(inv, (s) => Math.min(DB.invPaid(s.inv), DB.invTotal(s.inv).total));
    const billedTotal = sum(inv, (s) => DB.invTotal(s.inv).total);
    return { st, fee, planned, invoiced, received, billedTotal, outstanding: Math.max(0, billedTotal - received), remaining: Math.max(0, (fee || planned) - invoiced), ready: st.filter((s) => s.done && !s.inv), gap: fee ? Math.round((fee - planned) * 100) / 100 : 0 };
  },
  stageLabel(s) { return s.kind === 'phase' ? 'Phase' : 'Milestone'; },

  /* ---------- create the invoice for a completed stage ---------- */
  createInvoice(p, s, { quiet } = {}) {
    if (!Auth.can('invoices', 'create')) { toast('Your role cannot create invoices', 'warn'); return null; }
    if (s.inv) return s.inv;
    if (!p.clientId || !DB.client(p.clientId)) { toast('Set a client on the project first', 'warn'); return null; }
    const S = Store.s.settings; const days = Number(S.invoiceDueDays) || 15; const term = (PAY_TERMS.find((t) => t.days === days) || {}).id || 'custom';
    const tc = (S.tcTemplates || []).find((t) => t.isDefault); const info = this.sum(p); const fee = info.fee;
    const idx = info.st.indexOf(info.st.find((x) => x.o.id === s.o.id)) + 1;
    const prev = info.invoiced; const after = Math.max(0, (fee || info.planned) - prev - s.amount);
    const notes = [`Project ${p.code}: ${p.name}`, `${this.stageLabel(s)} ${idx} of ${info.st.length}: ${s.name}${fee ? ` (${Math.round(s.amount / fee * 1000) / 10}% of the total fee)` : ''}`, fee ? `Total fee ${money(fee)} · invoiced before ${money(prev)} · remaining after this invoice ${money(after)}` : ''].filter(Boolean).join('\n');
    const rec = Rec.stamp({ id: uid('i'), projectId: p.id, stageId: s.o.id, stageKind: s.kind, clientId: p.clientId, date: today(), due: term === 'custom' ? addDays(today(), days) : payTermsDue(term, today()), payTerms: term, status: 'Draft', items: [{ desc: `${p.name} — ${this.stageLabel(s)} ${idx}: ${s.name}`, service: '', qty: 1, rate: s.amount }], discount: 0, taxPct: Number(S.defaultTaxPct) || 0, notes, tcTemplateId: tc ? tc.id : '', tcText: tc ? tc.text || '' : '' }, true);
    Store.commit((st) => { rec.number = Store.next('inv'); st.invoices.push(rec); s.o.invoiceId = rec.id; Rec.stamp(p); Timeline.add(p.clientId, 'invoice', `Invoice ${rec.number} created for ${p.code} ${this.stageLabel(s).toLowerCase()} "${s.name}" — ${money(DB.invTotal(rec).total)}`); });
    Auth.audit('create', 'invoices', `Invoice ${rec.number} for ${p.code} ${this.stageLabel(s).toLowerCase()} "${s.name}" — ${money(DB.invTotal(rec).total)}`, { recordId: rec.id });
    if (p.managerId && p.managerId !== Auth.memberId()) Notify.toMember(p.managerId, 'project', `Invoice ${rec.number} created`, `${p.code} · ${s.name} — ${money(DB.invTotal(rec).total)} (draft, ready to send)`, '#/invoices/' + rec.number);
    if (!quiet) toast(`Invoice ${rec.number} created for "${s.name}"`);
    return rec;
  },
  /* Called by the automation engine when a milestone or phase becomes complete. */
  onStageDone(e) {
    const p = DB.project(e.p); if (!p) return;
    const s = this.find(p, e.type === 'phase_done' ? 'phase' : 'ms', e.id); if (!s || s.inv) return;
    if (p.autoInvoice === false || !Auth.can('invoices', 'create')) { this.readyNote(p, s); return; }
    const inv = this.createInvoice(p, s, { quiet: true }); if (!inv) return;
    setTimeout(() => this.sendDlg(p, inv, s), 250);
  },
  readyNote(p, s) {
    toast(`"${s.name}" is complete — ready to invoice ${money(s.amount)}`, 'info', { timeout: 6000 });
    PM.notifyMembers([p.managerId].filter((x) => x && x !== Auth.memberId()), `Ready to invoice: ${s.name}`, `${p.code} · ${p.name} — ${money(s.amount)}`, '#/projects/' + p.code, `rdy:${s.o.id}`);
  },
  /* After an invoice is created: send it to the client. */
  sendDlg(p, inv, s) {
    const c = DB.client(inv.clientId) || {}; const t = DB.invTotal(inv); const info = this.sum(p);
    Modal.open({ title: `Invoice ${inv.number} is ready`, size: 'lg',
      body: html`<div class="bill-ready"><div class="bill-ok">✅</div><div><h3>${this.stageLabel(s)} complete: ${s.name}</h3><p>Invoice <b>${inv.number}</b> for <b>${c.name || ''}</b> — <b>${money(t.total)}</b>${t.tax ? html` <small class="muted">(incl. tax ${money(t.tax)})</small>` : ''} was created as a <b>Draft</b>.</p>
        <p class="muted sm">Invoiced so far ${money(info.invoiced)}${info.fee ? html` of ${money(info.fee)} · remaining ${money(info.remaining)}` : ''}.</p></div></div>
        <p class="sm">Send it to the client now:</p>`,
      foot: html`<button type="button" class="btn ghost" data-k="later">Later</button><button type="button" class="btn ghost" data-k="open">Open / edit</button><span class="grow"></span><button type="button" class="btn ghost" data-k="pdf">${icon('print')}<span>PDF</span></button><button type="button" class="btn wa" data-k="wa">${icon('wa')}<span>WhatsApp</span></button><button type="button" class="btn primary" data-k="mail">${icon('mail')}<span>Email</span></button>`,
      onMount: (el, m) => {
        el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-k]'); if (!b) return; const k = b.dataset.k; m.close();
          setTimeout(() => {
            if (k === 'mail') Invoices.email(inv);
            else if (k === 'wa') { if (inv.status === 'Draft') { Store.commit(() => { inv.status = 'Sent'; }); Auth.audit('edit', 'invoices', `${inv.number} sent by WhatsApp`, { recordId: inv.id }); } Actions['inv:wa']({ dataset: { id: inv.id } }); }
            else if (k === 'pdf') Invoices.printInvoice(inv);
            else if (k === 'open') location.hash = '#/invoices/' + inv.number;
          }, 200);
        });
      } });
  },

  /* ---------- billing schedule card ---------- */
  statusBadge(inv) { const st = DB.invStatus(inv); return badge(st, statusTone(st)); },
  card(p, { compact } = {}) {
    if (!Auth.can('invoices')) return '';
    const I = this.sum(p); const canMg = PM.canManage(p); const canInv = Auth.can('invoices', 'create'); const canPay = Auth.can('invoices', 'edit');
    const head = html`<div class="row-between wrap"><h3>Milestone billing ${p.autoInvoice === false ? badge('Auto-invoice off', 'grey') : badge('Auto-invoice on', 'green')}</h3><div class="row-acts">${canMg ? btn('Billing plan', 'bl:plan', { id: p.id, cls: I.st.length ? 'ghost sm' : 'primary sm', icon: 'edit' }) : ''}${I.st.length ? html`${btn('Statement', 'bl:print', { id: p.id, cls: 'ghost sm', icon: 'print' })}${btn('WhatsApp', 'bl:wa', { id: p.id, cls: 'ghost sm', icon: 'wa' })}` : ''}</div></div>`;
    if (!I.st.length) return html`<div class="card bill-card">${head}<p class="muted sm">Bill this project in stages: set the total fee, split it into phases or milestones (% or amount). When a stage is marked complete, its invoice is created automatically and you can send it to the client right away.</p></div>`;
    const pctOf = (a) => (I.fee ? ` · ${Math.round(a / I.fee * 1000) / 10}%` : '');
    return html`<div class="card bill-card">${head}
      <div class="bill-kpis"><div><small>Total fee</small><b>${money(I.fee || I.planned)}</b></div><div><small>Invoiced so far</small><b>${money(I.invoiced)}</b></div><div><small>Received</small><b class="ok">${money(I.received)}</b></div><div><small>Outstanding</small><b class="${I.outstanding ? 'warn' : ''}">${money(I.outstanding)}</b></div><div><small>Remaining to invoice</small><b>${money(I.remaining)}</b></div></div>
      <div class="bill-bar" title="Received / invoiced / total"><i class="rc" style="width:${I.fee || I.planned ? Math.min(100, I.received / (I.fee || I.planned) * 100) : 0}%"></i><i class="iv" style="width:${I.fee || I.planned ? Math.min(100, Math.max(0, I.invoiced - I.received) / (I.fee || I.planned) * 100) : 0}%"></i></div>
      ${I.gap ? html`<p class="note warn sm">Stages add up to ${money(I.planned)} but the total fee is ${money(I.fee)} (${I.gap > 0 ? 'not allocated' : 'over by'} ${money(Math.abs(I.gap))}). ${canMg ? 'Adjust it in Billing plan.' : ''}</p>` : ''}
      ${I.ready.length ? html`<p class="note sm">🔔 ${I.ready.length} completed stage(s) not invoiced yet.</p>` : ''}
      <div class="tbl-wrap"><table class="tbl bill-tbl"><thead><tr><th>#</th><th>Stage</th><th class="num">Amount</th><th>Work</th><th>Invoice</th><th class="act"></th></tr></thead><tbody>
      ${I.st.map((s, i) => { const inv = s.inv; const bal = inv ? DB.invBalance(inv) : 0;
        return html`<tr class="${s.done ? 'st-done' : ''}"><td>${i + 1}</td><td><b>${s.name}</b><br><small class="muted">${this.stageLabel(s)}${s.date ? ' · ' + fmtDate(s.date) : ''}</small></td>
          <td class="num nowrap"><b>${money(s.amount)}</b><br><small class="muted">${s.o.billBy === 'pct' ? `${s.o.pct}% of fee` : pctOf(s.amount).replace(' · ', '')}</small></td>
          <td class="nowrap">${s.done ? html`<span class="ok-txt">Complete ✅</span><br><small class="muted">${fmtDate(s.doneAt)}</small>` : html`<span>Pending ⏳</span>${s.work !== null ? html`<br><small class="muted">${s.work}% of work done${s.work === 100 ? ' — ready to complete' : ''}</small>` : ''}`}</td>
          <td class="nowrap">${inv ? html`<a href="#/invoices/${inv.number}">${inv.number}</a> ${this.statusBadge(inv)}<br><small class="muted">${money(DB.invTotal(inv).total)}${bal && DB.invStatus(inv) !== 'Draft' ? ` · due ${money(bal)}` : ''}</small>` : s.done ? html`<span class="late-txt">Not invoiced</span>` : html`<span class="muted">—</span>`}</td>
          <td class="act"><div class="row-acts show">
            ${!s.done && canMg ? btn('Mark complete', 'bl:done', { id: p.id, cls: 'primary sm', extra: `data-k="${s.kind}" data-s="${esc(s.o.id)}"` }) : ''}
            ${s.done && !inv && canInv ? btn('Create invoice', 'bl:inv', { id: p.id, cls: 'primary sm', icon: 'invoices', extra: `data-k="${s.kind}" data-s="${esc(s.o.id)}"` }) : ''}
            ${inv ? html`${btn('', 'inv:email', { id: inv.id, cls: 'icon-btn sm', icon: 'mail', title: 'Email to client' })}${btn('', 'bl:invwa', { id: inv.id, cls: 'icon-btn sm', icon: 'wa', title: 'Send by WhatsApp' })}${btn('', 'inv:print', { id: inv.id, cls: 'icon-btn sm', icon: 'print', title: 'Print / PDF' })}${canPay && bal > 0 ? btn('Record payment', 'inv:pay', { id: inv.id, cls: DB.invStatus(inv) === 'Draft' ? 'ghost sm' : 'primary sm' }) : ''}` : ''}
            ${s.done && canMg ? btn('', 'bl:undo', { id: p.id, cls: 'icon-btn sm', icon: 'close', title: 'Reopen stage', extra: `data-k="${s.kind}" data-s="${esc(s.o.id)}"` }) : ''}
          </div></td></tr>`; })}
      </tbody><tfoot><tr class="tot"><td></td><td>Total</td><td class="num">${money(I.planned)}</td><td>${I.st.filter((s) => s.done).length}/${I.st.length} complete</td><td colspan="2">${I.st.filter((s) => s.inv && DB.invStatus(s.inv) === 'Paid').length} paid</td></tr></tfoot></table></div>
      ${compact ? '' : html`<p class="muted sm">Mark a stage complete → its invoice is created (Draft) and the send dialog opens. Email marks it as Sent; record the payment when the client pays and the stage shows Paid. Tax % and payment terms come from Settings.</p>`}</div>`;
  },

  /* ---------- billing plan editor ---------- */
  planDlg(p) {
    const rows = (p.phases || []).map((x) => ({ id: x.id, name: x.name, billBy: x.billBy || 'amount', pct: x.pct || '', amount: x.amount || '', end: x.end || '', locked: !!this.liveInv(x) }));
    if (!rows.length) rows.push({ id: '', name: '', billBy: 'pct', pct: '', amount: '', end: p.due || '' });
    const msBill = (p.milestones || []).filter((m) => Number(m.amount) > 0);
    const row = (r) => html`<tr data-row data-id="${r.id}"><td><input class="inp sm" data-f="name" value="${r.name}" placeholder="e.g. Books review & reconciliation" aria-label="Stage name" ${r.locked ? raw('readonly') : ''}></td>
      <td><select class="inp sm" data-f="billBy" aria-label="Bill by" ${r.locked ? raw('disabled') : ''}><option value="pct" ${r.billBy === 'pct' ? raw('selected') : ''}>% of fee</option><option value="amount" ${r.billBy !== 'pct' ? raw('selected') : ''}>Amount</option></select></td>
      <td><input class="inp sm num" type="number" min="0" step="any" data-f="val" value="${r.billBy === 'pct' ? r.pct : r.amount}" aria-label="Value" ${r.locked ? raw('readonly') : ''}></td><td class="num nowrap" data-amt></td>
      <td><input class="inp sm" type="date" data-f="end" value="${r.end}" aria-label="Target date"></td><td>${r.locked ? html`<small class="muted">invoiced</small>` : html`<button type="button" class="icon-btn sm" data-rm aria-label="Remove">${icon('close')}</button>`}</td></tr>`;
    Modal.open({ title: `Billing plan · ${p.code}`, size: 'xl',
      body: html`<form class="grid-form" data-plan novalidate>
        <label class="fld"><span>Total fee (${curCode()})<b class="req">*</b></span><input class="inp" type="number" min="0" step="any" name="fee" value="${p.budget || ''}"></label>
        <label class="chk" style="align-self:end"><input type="checkbox" name="auto" ${p.autoInvoice !== false ? raw('checked') : ''}> <span>Create the invoice automatically when a stage is completed</span></label>
        <div class="full"><div class="row-acts" style="justify-content:flex-start;margin-bottom:8px"><small class="muted">Quick split:</small>${[[[100], '100%'], [[50, 50], '50 / 50'], [[30, 40, 30], '30 / 40 / 30'], [[25, 25, 25, 25], '4 × 25%']].map(([a, l]) => html`<button type="button" class="btn ghost sm" data-split="${a.join(',')}">${l}</button>`)}</div>
          <table class="tbl lines"><thead><tr><th>Phase / stage</th><th>Bill by</th><th class="num">% or amount</th><th class="num">Amount</th><th>Target date</th><th></th></tr></thead><tbody data-rows>${rows.map(row)}</tbody></table>
          <button type="button" class="btn sm ghost" data-add>${icon('plus')}<span>Add phase</span></button></div>
        <div class="full bill-alloc" data-alloc></div>
        ${msBill.length ? html`<p class="full muted sm">Also billed: ${msBill.map((m) => `${m.name} (${money(m.amount)})`).join(', ')} — milestone amounts are edited on the milestone.</p>` : ''}
        <p class="err full" data-e></p></form>`,
      foot: html`<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-save>Save billing plan</button>`,
      onMount: (el, m) => {
        const form = el.querySelector('[data-plan]'); const tb = el.querySelector('[data-rows]');
        const read = () => $$('[data-row]', tb).map((tr) => ({ tr, id: tr.dataset.id, name: $('[data-f=name]', tr).value.trim(), billBy: $('[data-f=billBy]', tr).value, val: Number($('[data-f=val]', tr).value) || 0, end: $('[data-f=end]', tr).value }));
        const calc = () => {
          const fee = Number(form.fee.value) || 0; let tot = 0;
          read().forEach((r) => { const a = r.billBy === 'pct' ? Math.round(fee * r.val) / 100 : r.val; tot += a; $('[data-amt]', r.tr).textContent = money(a); });
          tot += sum(msBill, (x) => Number(x.amount) || 0);
          const left = Math.round((fee - tot) * 100) / 100;
          el.querySelector('[data-alloc]').innerHTML = String(html`<div class="${left === 0 ? 'ok-txt' : 'late-txt'}">Allocated <b>${money(tot)}</b>${fee ? ` (${Math.round(tot / fee * 1000) / 10}%)` : ''} of ${money(fee)} · ${left === 0 ? 'fully allocated ✓' : left > 0 ? `${money(left)} not allocated yet` : `over by ${money(-left)}`}</div>`);
        };
        tb.addEventListener('input', calc); tb.addEventListener('change', calc); form.fee.addEventListener('input', calc);
        tb.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { e.target.closest('tr').remove(); calc(); } });
        el.querySelector('[data-add]').onclick = () => { tb.insertAdjacentHTML('beforeend', String(row({ id: '', name: '', billBy: 'pct', pct: '', amount: '', end: p.due || '' }))); calc(); };
        el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-split]'); if (!b) return; const parts = b.dataset.split.split(',').map(Number);
          let rs = read().filter((r) => !$('[data-f=name]', r.tr).readOnly);
          while (rs.length < parts.length) { tb.insertAdjacentHTML('beforeend', String(row({ id: '', name: '', billBy: 'pct', pct: '', amount: '', end: p.due || '' }))); rs = read().filter((r) => !$('[data-f=name]', r.tr).readOnly); }
          const st0 = p.start || today(); const span = Math.max(parts.length, daysBetween(st0, p.due || addDays(st0, 30)));
          rs.forEach((r, i) => { if (i < parts.length && (!$('[data-f=end]', r.tr).value || $('[data-f=end]', r.tr).value === (p.due || ''))) $('[data-f=end]', r.tr).value = addDays(st0, Math.round(span * (i + 1) / parts.length)); });
          rs.forEach((r, i) => { $('[data-f=billBy]', r.tr).value = 'pct'; $('[data-f=val]', r.tr).value = i < parts.length ? parts[i] : 0; if (!$('[data-f=name]', r.tr).value) $('[data-f=name]', r.tr).value = `Phase ${i + 1}`; });
          calc();
        });
        calc();
        el.querySelector('[data-save]').onclick = () => {
          const fee = Number(form.fee.value) || 0; const rs = read(); const err = el.querySelector('[data-e]');
          if (!fee) { err.textContent = 'Enter the total fee.'; return; }
          if (rs.some((r) => !r.name)) { err.textContent = 'Every phase needs a name.'; return; }
          if (rs.some((r) => r.billBy === 'pct' && (r.val < 0 || r.val > 100))) { err.textContent = 'A percentage must be 0 to 100.'; return; }
          const keep = new Set(rs.map((r) => r.id).filter(Boolean)); const removed = (p.phases || []).filter((x) => !keep.has(x.id));
          let prevEnd = '';
          Store.commit(() => {
            p.budget = fee; p.autoInvoice = form.auto.checked; if (!p.billing || p.billing === 'fixed') p.billing = 'milestone';
            p.phases = p.phases || [];
            removed.forEach((x) => { Projects.tasks(p).forEach((t) => { if (t.phaseId === x.id) t.phaseId = ''; }); (p.milestones || []).forEach((mm) => { if (mm.phaseId === x.id) mm.phaseId = ''; }); });
            const next = rs.map((r, i) => {
              let x = p.phases.find((y) => y.id === r.id);
              if (!x) x = { id: uid('ph'), start: prevEnd ? addDays(prevEnd, 1) : p.start || today(), color: themeSeries()[(i + 2) % 8] };
              const locked = !!this.liveInv(x);
              if (!locked) Object.assign(x, { name: r.name, billBy: r.billBy, pct: r.billBy === 'pct' ? r.val : '', amount: r.billBy === 'amount' ? r.val : '' });
              x.end = r.end || x.end || p.due || addDays(x.start, 30); if (x.start > x.end) x.start = x.end; prevEnd = x.end; return x;
            });
            p.phases = next; Rec.stamp(p);
          });
          Auth.audit('edit', 'projects', `${p.code}: billing plan saved (fee ${money(fee)}, ${rs.length} phase(s))`, { recordId: p.id });
          toast('Billing plan saved'); m.close();
        };
      } });
  },

  /* ---------- complete / reopen a stage ---------- */
  async complete(p, kind, id) {
    const s = this.find(p, kind, id); if (!s) return;
    if (kind === 'phase') {
      const open = Projects.tasks(p).filter((t) => t.phaseId === id && !Lists.isDone(t.status)).length;
      if (open && !(await confirmDlg(html`<b>${s.name}</b> still has ${open} open task(s). Mark the phase complete anyway?`, { ok: 'Mark complete' }))) return;
      Store.commit(() => { s.o.done = true; s.o.doneAt = today(); Rec.stamp(p); Timeline.add(p.clientId, 'task', `Phase completed: ${p.code} ${s.name}`); });
    } else Store.commit(() => { s.o.done = true; s.o.doneAt = today(); Rec.stamp(p); Timeline.add(p.clientId, 'task', `Milestone reached: ${p.code} ${s.name}`); });
    Auth.audit('edit', 'projects', `${p.code}: ${this.stageLabel(s).toLowerCase()} "${s.name}" completed`, { recordId: p.id });
    PM.notifyMembers(Projects.team(p).map((x) => x.id).filter((x) => x !== Auth.memberId()), `${this.stageLabel(s)} complete: ${s.name}`, `${p.code} · ${p.name}`, '#/projects/' + p.code);
  },
  async reopen(p, kind, id) {
    const s = this.find(p, kind, id); if (!s) return;
    if (!(await confirmDlg(html`Reopen <b>${s.name}</b>?${s.inv ? html`<br><small class="muted">Invoice ${s.inv.number} stays as it is — cancel it in Invoices if needed.</small>` : ''}`, { ok: 'Reopen' }))) return;
    Store.commit(() => { s.o.done = false; s.o.doneAt = ''; Rec.stamp(p); });
    Auth.audit('edit', 'projects', `${p.code}: ${this.stageLabel(s).toLowerCase()} "${s.name}" reopened`, { recordId: p.id });
  },

  /* ---------- statement (print) and WhatsApp summary ---------- */
  text(p) {
    const I = this.sum(p); const line = '━━━━━━━━━━━━━━━━━━━━━━';
    const L = [`Project: ${(DB.client(p.clientId) || {}).name || ''} — ${p.name}`, line, `Total Fee: ${money(I.fee || I.planned)}`, ''];
    I.st.forEach((s, i) => { L.push(`${this.stageLabel(s)} ${i + 1}: ${s.name}`, `   ${s.done ? 'Complete ✅' : 'Pending ⏳'} → ${s.inv ? `Invoice ${s.inv.number}: ` : 'Invoice: '}${money(s.amount)}${s.inv ? ` (${DB.invStatus(s.inv)})` : ''}`); });
    L.push(line, `Invoiced So Far: ${money(I.invoiced)}`, `Received: ${money(I.received)}`, `Remaining: ${money(I.remaining)}`);
    const co = Store.s.settings.company || {}; if (co.bank) L.push('', 'Payment details:', co.bank);
    L.push('', co.name || ''); return L.join('\n');
  },
  print(p) {
    const I = this.sum(p); const c = DB.client(p.clientId) || {};
    printHTML(`Billing ${p.code}`, html`${printHeader('Billing schedule', `${p.name} · ${fmtDate(today())}`)}
      ${kv([['Client', `${c.code || ''} ${c.name || ''}`], ['Project', `${p.code} · ${p.name}`], ['Total fee', money(I.fee || I.planned)]])}
      <table class="ptbl"><thead><tr><th>#</th><th>Stage</th><th>Status</th><th>Invoice</th><th class="num">Amount</th><th class="num">Paid</th></tr></thead><tbody>
      ${I.st.map((s, i) => html`<tr><td>${i + 1}</td><td>${s.name}</td><td>${s.done ? 'Complete' + (s.doneAt ? ' ' + fmtDate(s.doneAt) : '') : 'Pending'}</td><td>${s.inv ? `${s.inv.number} (${DB.invStatus(s.inv)})` : '—'}</td><td class="num">${money(s.amount)}</td><td class="num">${s.inv ? money(Math.min(DB.invPaid(s.inv), DB.invTotal(s.inv).total)) : ''}</td></tr>`)}</tbody></table>
      <table class="ptot"><tr><td>Invoiced so far</td><td>${money(I.invoiced)}</td></tr><tr><td>Received</td><td>${money(I.received)}</td></tr><tr class="g"><td>Remaining to invoice</td><td>${money(I.remaining)}</td></tr></table>
      <div class="p-foot">${printFooter()}</div>`);
    Auth.audit('export', 'projects', `${p.code}: billing schedule printed`, { recordId: p.id });
  },
  /* Section for the downloadable client report (plain HTML string). */
  reportHTML(p) {
    const I = this.sum(p); if (!I.st.length) return ''; const H = (x) => esc(x);
    return `<h2>Billing schedule</h2><div class="card"><p><b>Total fee: ${H(money(I.fee || I.planned))}</b></p><table><tr><th>Stage</th><th>Status</th><th>Invoice</th><th>Amount</th></tr>${I.st.map((s) => `<tr><td>${H(s.name)}</td><td><span class="b ${s.done ? 'ok' : 'wait'}">${s.done ? 'Complete' : 'Pending'}</span></td><td>${s.inv ? `${H(s.inv.number)} <span class="b ${DB.invStatus(s.inv) === 'Paid' ? 'ok' : DB.invStatus(s.inv) === 'Overdue' ? 'late' : 'wait'}">${H(DB.invStatus(s.inv))}</span>` : '—'}</td><td>${H(money(s.amount))}</td></tr>`).join('')}</table><p>Invoiced so far: <b>${H(money(I.invoiced))}</b> · Received: <b>${H(money(I.received))}</b> · Remaining: <b>${H(money(I.remaining))}</b></p></div>`;
  },
  /* All completed-but-not-invoiced stages across projects. */
  readyAll() { return [].concat(...Projects.visible().filter((p) => !p.archived).map((p) => this.sum(p).ready.map((s) => ({ p, s })))); }
};

/* ---------- Wire into the project screens ---------- */
(() => {
  const fin = ProjectDetail.tab_finance; ProjectDetail.tab_finance = function (p, ctx) { return html`${PMBill.card(p)}${fin.call(this, p, ctx)}`; };
  const ms = ProjectDetail.tab_milestones; ProjectDetail.tab_milestones = function (p, ctx) { return html`${p.billing === 'milestone' || PMBill.stages(p).length ? PMBill.card(p, { compact: true }) : ''}${ms.call(this, p, ctx)}`; };
  const ov = ProjectDetail.tab_overview; ProjectDetail.tab_overview = function (p, ctx) { const I = Auth.can('invoices') ? PMBill.sum(p) : null; return html`${I && I.ready.length ? html`<div class="note warn">🔔 ${I.ready.map((s) => s.name).join(', ')} ${I.ready.length > 1 ? 'are' : 'is'} complete but not invoiced. <button type="button" class="link-btn" data-vs-set="pd.tab" data-val="finance">Open billing →</button></div>` : ''}${ov.call(this, p, ctx)}`; };
  /* Phases: show the billing amount, completion and invoice. */
  PMV.phasesCard = function (p) {
    const can = PM.canManage(p); const ph = (p.phases || []).slice().sort((a, b) => ((a.start || '') > (b.start || '') ? 1 : -1)); const money_ = Auth.can('invoices');
    return html`<div class="card"><div class="row-between"><h3>Phases</h3><div class="row-acts">${can && money_ ? btn('Billing plan', 'bl:plan', { id: p.id, cls: 'ghost sm', icon: 'edit' }) : ''}${can ? btn('Add phase', 'ph:new', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}</div></div>
      ${ph.length ? html`<div class="phase-row">${ph.map((x) => { const w = PMBill.phasePct(p, x); const pct = x.done ? 100 : w || 0; const a = PMBill.amt(x, p); const inv = PMBill.liveInv(x); const ts = Projects.tasks(p).filter((t) => t.phaseId === x.id);
        return html`<div class="phase ${x.done ? 'done' : ''}" style="--pc:${x.color || 'var(--theme-color, var(--brand))'}"><div class="row-between"><b>${x.name}</b>${can ? html`<span class="row-acts show">${btn('', 'ph:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit', extra: `data-ph="${esc(x.id)}"` })}${inv ? '' : btn('', 'ph:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete', extra: `data-ph="${esc(x.id)}"` })}</span>` : ''}</div>
          <small class="muted">${fmtDate(x.start)} → ${fmtDate(x.end)}</small>${progress(pct, pct === 100 ? 'green' : 'blue')}<small>${x.done ? html`<span class="ok-txt">Complete ✅ ${fmtDate(x.doneAt)}</span>` : `${w === null ? 'No tasks linked' : w + '% of work'} · ${ts.length} tasks`}</small>
          ${a && money_ ? html`<div class="row-between sm"><b>${money(a)}</b>${inv ? html`<a href="#/invoices/${inv.number}">${inv.number}</a> ${PMBill.statusBadge(inv)}` : x.done ? html`<span class="late-txt">Not invoiced</span>` : ''}</div>` : ''}
          ${can && !x.done ? btn('Mark complete', 'bl:done', { id: p.id, cls: 'ghost sm', extra: `data-k="phase" data-s="${esc(x.id)}"` }) : ''}</div>`; })}</div>` : html`<p class="muted sm">Split a long project into phases (for example Discovery → Design → Build → Launch). Tasks and milestones can be linked to a phase, and each phase can carry part of the fee.</p>`}</div>`;
  };
  /* Phase dialog: billing fields. */
  const phOpen = PMV.phaseOpen;
  PMV.phaseOpen = function (p, x) {
    if (!Auth.can('invoices')) return phOpen.call(this, p, x);
    const locked = x && PMBill.liveInv(x);
    formModal({ title: x ? 'Edit phase' : 'New phase', size: 'md', submit: 'Save phase',
      fields: [{ name: 'name', label: 'Phase name', required: true }, { name: 'color', label: 'Colour', type: 'color' }, { name: 'start', label: 'Start', type: 'date', required: true }, { name: 'end', label: 'End', type: 'date', required: true, validate: (v, a) => (v < a.start ? 'End is before start' : '') },
        { type: 'section', label: 'Billing for this phase' }, locked ? { type: 'html', html: html`<p class="muted sm">Invoiced as ${locked.number} — the amount can no longer change.</p>`, full: true } : null,
        locked ? null : { name: 'billBy', label: 'Bill by', type: 'select', options: [{ value: 'pct', label: `% of total fee (${money(PMBill.fee(p))})` }, { value: 'amount', label: `Fixed amount (${curCode()})` }] },
        locked ? null : { name: 'pct', label: '% of total fee', type: 'number', min: 0, max: 100, step: 'any' }, locked ? null : { name: 'amount', label: `Amount (${curCode()})`, type: 'money', min: 0 },
        { name: 'notes', label: 'Notes / deliverables', type: 'textarea', full: true, rows: 2 }].filter(Boolean),
      values: x ? Object.assign({ billBy: 'amount' }, clone(x)) : { billBy: 'pct', start: ((p.phases || []).slice(-1)[0] || {}).end ? addDays(p.phases.slice(-1)[0].end, 1) : p.start || today(), end: p.due || addDays(today(), 30), color: themeSeries()[((p.phases || []).length + 2) % 8] },
      onSubmit: (v) => {
        if (!locked) { if (v.billBy === 'pct') v.amount = ''; else v.pct = ''; } else { delete v.billBy; delete v.pct; delete v.amount; }
        Store.commit(() => { p.phases = p.phases || []; if (x) Object.assign(x, v); else p.phases.push(Object.assign({ id: uid('ph') }, v)); Rec.stamp(p); });
        Auth.audit(x ? 'edit' : 'create', 'projects', `${p.code}: phase "${v.name}" saved`, { recordId: p.id }); toast('Phase saved');
      } });
  };
  /* Projects dashboard: "Ready to invoice" list. */
  const dash = PMHub.tab_dashboard;
  PMHub.tab_dashboard = function () {
    const r = Auth.can('invoices') ? PMBill.readyAll() : [];
    return html`${r.length ? html`<div class="card bill-ready-list"><div class="row-between"><h3>🔔 Ready to invoice (${r.length})</h3><b>${money(sum(r, (x) => x.s.amount))}</b></div><ul class="list">${r.map(({ p, s }) => html`<li class="row-between"><span><a href="#/projects/${p.code}">${p.code} ${p.name}</a> · ${s.name} <small class="muted">${PMBill.stageLabel(s)} complete ${fmtDate(s.doneAt)}</small></span><span class="row-acts"><b>${money(s.amount)}</b>${Auth.can('invoices', 'create') ? btn('Create invoice', 'bl:inv', { id: p.id, cls: 'primary sm', extra: `data-k="${s.kind}" data-s="${esc(s.o.id)}"` }) : ''}</span></li>`)}</ul></div>` : ''}${dash.call(this)}`;
  };
})();

/* ---------- Actions ---------- */
act('bl:plan', (a) => { const p = prjOf(a); if (p) PMBill.planDlg(p); });
act('bl:done', (a) => { const p = prjOf(a); if (p) PMBill.complete(p, a.dataset.k, a.dataset.s); });
act('bl:undo', (a) => { const p = prjOf(a); if (p) PMBill.reopen(p, a.dataset.k, a.dataset.s); });
act('bl:inv', (a) => { const p = prjOf(a); const s = p && PMBill.find(p, a.dataset.k, a.dataset.s); if (!s) return; const inv = PMBill.createInvoice(p, s, { quiet: true }); if (inv) PMBill.sendDlg(p, inv, s); });
act('bl:print', (a) => { const p = prjOf(a); if (p) PMBill.print(p); });
act('bl:wa', (a) => { const p = prjOf(a); if (!p) return; const c = DB.client(p.clientId) || {}; window.open(`https://wa.me/${String(c.mobile || c.phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(PMBill.text(p))}`, '_blank', 'noopener'); });
act('bl:invwa', (a) => { const inv = DB.invoice(a.dataset.id); if (!inv) return; if (inv.status === 'Draft') { Store.commit(() => { inv.status = 'Sent'; }); Auth.audit('edit', 'invoices', `${inv.number} sent by WhatsApp`, { recordId: inv.id }); } Actions['inv:wa']({ dataset: { id: inv.id } }); });
