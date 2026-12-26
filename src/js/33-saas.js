/* ==========================================================================
   33-saas.js — AuraXperts CRM as a SaaS (subscription plans).
   Replaces the no-op License shim (19-brand.js) with the company's real plan
   from /api/saas: trial / active / past_due / expired (read-only) / suspended,
   plan features (License.has), limits (users, clients, storage), banners, and
   the "Subscription & Billing" page (#/billing): plans, payment by bank /
   JazzCash / Easypaisa with proof, payment history + receipts, support,
   data export. Other modules are untouched: they already ask License.
   ========================================================================== */
if (!ICONS.crown) ICONS.crown = 'M5 16 3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm0 2h14v2H5v-2z';
const SAAS_MOD = { projects: 'projects', messaging: 'messaging' }; // modules that belong to a plan feature
Object.assign(MOD_FEATURE, SAAS_MOD);

const SaaS = {
  API: '/api/saas', data: null, cycle: 'monthly',
  async call(body) {
    const r = await fetch(this.API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch (e) { /* non-JSON */ }
    if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; e.code = j.code || ''; throw e; }
    return j;
  },
  key() { return 'crm_saas_' + (Cloud.st.co || ''); },
  async refresh() {
    if (!Cloud.linked()) { this.data = null; return; }
    try { this.data = await this.call({ action: 'status', token: Cloud.st.token }); try { localStorage.setItem(this.key(), JSON.stringify(this.data)); } catch (e) { /* full */ } }
    catch (e) { if (!this.data) { try { this.data = JSON.parse(localStorage.getItem(this.key()) || 'null'); } catch (x) { this.data = null; } } }
  },
  sub() { return (this.data && this.data.sub) || null; },
  cur() { return (this.data && this.data.currency) || 'PKR'; },
  price(n) { return `${this.cur()} ${Math.round(Number(n) || 0).toLocaleString('en-US')}`; },
  plan(id) { return ((this.data && this.data.plans) || []).find((p) => p.id === id); },
  featLabel(k) { const f = ((this.data && this.data.features) || []).find((x) => x.k === k); return f ? f.l : k; },
  known(k) { return ((this.data && this.data.features) || []).some((x) => x.k === k); },
  /* Cheapest plan that has a feature (for "Upgrade to …" hints). */
  planFor(k) { return ((this.data && this.data.plans) || []).find((p) => (p.features || []).includes(k)); },
  isOwner() { const r = Auth.role(); return !!(r && r.all); },
  size(b) { b = Number(b) || 0; return b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB'; },
  lim(n, unit) { return n ? `${Number(n).toLocaleString('en-US')}${unit ? ' ' + unit : ''}` : 'Unlimited'; },
  statusBadge(s) { return badge(({ trial: 'Free trial', active: 'Active', past_due: 'Payment due', expired: 'Expired', suspended: 'Suspended', scheduled: 'Starts later', owner: 'Active' })[s] || s, ({ trial: 'blue', active: 'green', past_due: 'amber', expired: 'red', suspended: 'red', scheduled: 'amber' })[s] || 'grey'); },
  /* AuraXperts' own company (env SAAS_OWNER_COMPANY on the server). */
  platformOwner() { return !!(this.data && this.data.owner); }
};

/* ---------- The real License (same API the CRM modules already use) ---------- */
Object.assign(License, {
  info: { status: 'owner' },
  isOwner() { return this.info.status === 'owner'; },
  async load() { await SaaS.refresh(); const s = SaaS.sub(); this.info = s ? Object.assign({}, s) : { status: 'owner' }; },
  has(f) { const s = this.info; if (!s.features || !SaaS.known(f)) return true; return s.features.includes(f); },
  limit(k) { return ((this.info.limits || {})[k]) || 0; },
  usage() { const s = Store.s || {}; return { users: (s.users || []).filter((u) => u.status !== 'rejected').length, clients: (s.clients || []).length }; },
  readOnly() { return this.info.status === 'expired' || this.info.status === 'suspended' || this.info.status === 'scheduled'; },
  allow(f) { return this.has(f); },
  need(f) { if (this.has(f)) return true; SaaSUI.upsell(f); return false; },
  lock(f) { const p = SaaS.planFor(f); return html`<a class="saas-lock" href="#/billing">${icon('lock')} ${p ? `Available on the ${p.name} plan` : 'Not in your plan'} · Upgrade</a>`; },
  blocked() { const n = Date.now(); if (this._b && n - this._b < 4000) return; this._b = n; toast(this.info.status === 'suspended' ? 'This company account is suspended. Please contact AuraXperts support.' : 'Your subscription has ended, so your data is read-only. Renew it in Subscription & Billing.', 'warn', { timeout: 7000 }); },
  banner() { return SaaSUI.banner(); },
  guardAct() { return true; }
});

const SaaSUI = {
  banner() {
    if (!Auth.user || Router.cur.name === 'billing') return '';
    const d = SaaS.data; if (!d) return ''; const s = d.sub; const own = SaaS.isOwner(); const out = [];
    const go = (t) => (own ? html`<a class="btn sm primary" href="#/billing">${t}</a>` : '');
    if (d.announcement && d.announcement.text) out.push(html`<div class="saas-bar ${d.announcement.level}">${icon('bell')}<span><b>AuraXperts:</b> ${d.announcement.text}</span></div>`);
    if (s.status === 'trial') out.push(html`<div class="saas-bar info">${icon('crown')}<span><b>Free trial:</b> ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left on the ${s.planName} plan.${own ? '' : ' Ask your administrator to choose a plan.'}</span>${go('Choose a plan')}</div>`);
    else if (s.status === 'past_due') out.push(html`<div class="saas-bar warn">${icon('crown')}<span><b>Payment due:</b> your ${s.planName} plan ended on ${fmtDate(new Date(s.periodEnd))}. Renew within ${d.graceDays || 0} days to keep editing.</span>${go('Renew now')}</div>`);
    else if (s.status === 'expired') out.push(html`<div class="saas-bar err">${icon('lock')}<span><b>Subscription ended:</b> your data is safe but read-only.${own ? ' Renew to keep working.' : ' Ask your administrator to renew the plan.'}</span>${go('Renew now')}</div>`);
    else if (s.status === 'scheduled') out.push(html`<div class="saas-bar warn">${icon('calendar')}<span><b>Subscription starts on ${fmtDate(new Date(s.start))}.</b> Until then your data is read-only.</span></div>`);
    else if (s.status === 'suspended') out.push(html`<div class="saas-bar err">${icon('lock')}<span><b>Account suspended.</b> Please contact AuraXperts support.</span></div>`);
    if (d.pending && own) out.push(html`<div class="saas-bar ok">${icon('check')}<span>Your payment (${d.pending.ref}) was received and is being verified.</span></div>`);
    return out.length ? html`<div class="saas-bars">${out}</div>` : '';
  },
  upsell(f, extra) {
    const p = f ? SaaS.planFor(f) : null;
    Modal.open({ title: 'Upgrade your plan', size: 'sm', body: html`<div class="saas-up">${icon('crown')}<p>${extra || html`<b>${SaaS.featLabel(f)}</b> is not included in your current plan.`}</p>${p ? html`<p class="muted">Available on the <b>${p.name}</b> plan and above.</p>` : ''}</div>`,
      foot: html`<button type="button" class="btn" data-close>Not now</button>${SaaS.isOwner() ? html`<a class="btn primary" href="#/billing" data-close>See plans</a>` : html`<span class="muted sm">Ask your administrator to upgrade.</span>`}` });
  },
  /* Stop "New client" / "New user" before the plan limit, instead of failing at sync. */
  limitOk(k) {
    const lim = License.limit(k); if (!lim) return true;
    if (License.usage()[k] < lim) return true;
    this.upsell(null, html`Your <b>${(SaaS.sub() || {}).planName}</b> plan allows <b>${lim.toLocaleString('en-US')} ${k}</b>, and you have reached it.`);
    return false;
  },

  /* ---------- Subscription & Billing page ---------- */
  render() {
    const d = SaaS.data;
    if (!d) return html`${pageHead('Subscription & Billing', '')}${emptyState('Not connected', 'The subscription details load when the CRM is connected to the cloud.', btn('Try again', 'saas:reload', { cls: 'primary' }))}`;
    const s = d.sub; const u = d.usage || {}; const cyc = SaaS.cycle;
    const end = s.status === 'trial' ? s.trialEnds : s.periodEnd;
    const bar = (label, used, lim, fmt = (x) => Number(x).toLocaleString('en-US')) => { const pct = lim ? Math.min(100, Math.round((used / lim) * 100)) : 0; return html`<div class="saas-use"><div class="row-between"><span>${label}</span><b>${fmt(used)} <span class="muted">/ ${lim ? fmt(lim) : 'Unlimited'}</span></b></div>${lim ? progress(pct, pct >= 90 ? 'red' : pct >= 75 ? 'amber' : '') : html`<div class="prog"><i style="width:100%;opacity:.25"></i></div>`}</div>`; };
    const curPlan = SaaS.plan(s.plan) || { features: s.features };
    // While a bought plan is active the plan options are hidden; they come back as soon as it ends (payment due / expired).
    const planOn = (s.status === 'active' && !s.legacy) || s.status === 'owner';
    const plans = d.plans.map((p) => {
      const isCur = p.id === s.plan && (s.status === 'active' || s.status === 'past_due') && !s.legacy;
      const isTrial = !isCur && p.id === s.plan && s.status === 'trial';
      const isPend = !isCur && (SaaSUI.pays || []).some((x) => x.status === 'pending' && x.plan === p.id);
      const price = cyc === 'yearly' ? p.yearly : p.monthly; const save = p.monthly * 12 - p.yearly;
      return html`<div class="saas-plan ${p.popular ? 'pop' : ''} ${isCur ? 'cur' : ''} ${isPend ? 'pend' : isTrial ? 'trialcur' : ''}">${p.popular ? html`<span class="saas-tag">Most popular</span>` : ''}${isCur ? html`<span class="saas-tag saas-on">${icon('check')} Active</span>` : isPend ? html`<span class="saas-tag saas-on saas-pend">${icon('timer')} Payment verifying</span>` : isTrial ? html`<span class="saas-tag saas-on saas-trial">${icon('timer')} Free trial</span>` : ''}
        <h3>${p.name}${isCur ? html` ${badge('Active', 'green')}` : isPend ? html` ${badge('Verifying', 'amber')}` : isTrial ? html` ${badge('Free trial', 'blue')}` : ''}</h3><p class="muted sm">${p.tagline}</p>
        <div class="saas-price"><b>${SaaS.price(price)}</b><span>/ ${cyc === 'yearly' ? 'year' : 'month'}</span></div>
        ${cyc === 'yearly' && save > 0 ? html`<div class="saas-save">You save ${SaaS.price(save)} a year</div>` : html`<div class="saas-save muted">${SaaS.price(p.yearly)} if paid yearly</div>`}
        <ul class="saas-lims"><li>${icon('team')} ${SaaS.lim(p.users)} users</li><li>${icon('clients')} ${SaaS.lim(p.clients)} clients</li><li>${icon('documents')} ${p.storageMB ? (p.storageMB >= 1024 ? p.storageMB / 1024 + ' GB' : p.storageMB + ' MB') : 'Unlimited'} file storage</li></ul>
        <ul class="saas-feats">${d.features.map((f) => html`<li class="${(p.features || []).includes(f.k) ? '' : 'no'}">${icon((p.features || []).includes(f.k) ? 'check' : 'close')} ${f.l}</li>`)}</ul>
        ${SaaS.isOwner() ? (isCur ? html`<button type="button" class="btn block" data-act="saas:pay" data-id="${p.id}">Renew ${p.name}</button>` : html`<button type="button" class="btn block ${p.popular ? 'primary' : ''}" data-act="saas:pay" data-id="${p.id}">Choose ${p.name}</button>`) : ''}</div>`;
    });
    const pays = SaaSUI.pays || [];
    return html`${pageHead('Subscription & Billing', 'Your AuraXperts CRM plan, usage, payments and receipts.', btn('Refresh', 'saas:reload', { cls: 'ghost', icon: 'timer' }))}
      <div class="saas-top">
        <div class="card saas-now"><div class="card-h"><h3>Current plan</h3>${SaaS.statusBadge(s.status)}</div>
          <div class="saas-pname">${icon('crown')}<b>${s.planName}</b>${s.legacy ? html`<span class="muted sm">(lifetime access)</span>` : ''}</div>
          ${kv([['Company account', d.company], ['Billing cycle', s.cycle ? (s.cycle === 'yearly' ? 'Yearly' : 'Monthly') : (s.status === 'trial' ? 'Free trial' : '—')], end ? [s.status === 'trial' ? 'Trial ends' : 'Renews / ends on', html`${fmtDate(new Date(end))} <span class="muted">(${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left)</span>`] : null, ['Included', html`${(curPlan.features || s.features || []).length + ''} premium features + all core modules`]])}
          ${d.pending ? html`<div class="note ok">${icon('check')} Payment <b>${d.pending.ref}</b> for ${d.pending.planName} (${d.pending.cycle}) is waiting for verification.</div>` : ''}</div>
        <div class="card"><div class="card-h"><h3>Usage</h3></div>${bar('Users', u.users || 0, s.limits.users)}${bar('Clients', u.clients || 0, s.limits.clients)}${bar('File storage', u.storage || 0, s.limits.storageMB * 1048576, SaaS.size)}</div>
        <div class="card"><div class="card-h"><h3>Help &amp; support</h3></div><p class="muted sm">AuraXperts support team${d.support.hours ? html`, ${d.support.hours}` : ''}.</p>
          <div class="saas-sup">${d.support.whatsapp ? html`<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${String(d.support.whatsapp).replace(/\D/g, '')}">${icon('wa')} WhatsApp</a>` : ''}${d.support.email ? html`<a class="btn sm" href="mailto:${d.support.email}">${icon('mail')} ${d.support.email}</a>` : ''}${d.support.phone ? html`<a class="btn sm" href="tel:${d.support.phone}">${icon('phone')} ${d.support.phone}</a>` : ''}${!d.support.whatsapp && !d.support.email && !d.support.phone ? html`<span class="muted sm">Contact details will appear here.</span>` : ''}</div>
          ${SaaS.isOwner() ? html`<hr><p class="muted sm">Your data belongs to you. Download a full copy at any time.</p>${btn('Download all data (Excel / CSV)', 'saas:csv', { cls: 'sm ghost', icon: 'download' })} ${btn('Backup (JSON)', 'saas:export', { cls: 'sm ghost' })}` : ''}</div>
      </div>
      ${planOn ? html`<div class="note ok">${icon('check')} Your <b>${s.planName}</b> plan is active${end ? html` until <b>${fmtDate(new Date(end))}</b>` : ''}. Plan options will show here again when it ends.</div>` : html`<div class="card"><div class="card-h"><h3>Plans</h3><div class="saas-seg">${[['monthly', 'Monthly'], ['yearly', 'Yearly (2 months free)']].map(([k, l]) => html`<button type="button" class="${cyc === k ? 'on' : ''}" data-act="saas:cycle" data-id="${k}">${l}</button>`)}</div></div>
        <p class="muted sm">All plans include: ${d.core.join(' · ')}.</p><div class="saas-plans">${plans}</div></div>`}
      <div class="card"><div class="card-h"><h3>Payments &amp; receipts</h3></div>${pays.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Plan</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th><th></th></tr></thead><tbody>${pays.map((p) => html`<tr><td>${fmtDate(new Date(p.at))}</td><td>${p.planName} · ${p.cycle}</td><td>${SaaS.price(p.paid)}</td><td>${({ bank: 'Bank transfer', jazzcash: 'JazzCash', easypaisa: 'Easypaisa' })[p.method] || 'Other'}</td><td>${p.ref}</td><td>${badge(({ pending: 'Verifying', approved: 'Paid', rejected: 'Rejected' })[p.status] || p.status, ({ pending: 'amber', approved: 'green', rejected: 'red' })[p.status])}${p.status === 'rejected' && p.reason ? html`<div class="muted sm">${p.reason}</div>` : ''}</td><td>${p.status === 'approved' ? btn('Receipt', 'saas:receipt', { cls: 'sm ghost', icon: 'print', id: p.id }) : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">No payments yet.</p>`}</div>`;
  },
  async loadPays() { try { const j = await SaaS.call({ action: 'pay_list', token: Cloud.st.token }); this.pays = j.payments || []; } catch (e) { this.pays = this.pays || []; } },

  payDialog(planId) {
    const d = SaaS.data; const p = SaaS.plan(planId); if (!p) return;
    if (d.pending) { toast('You already have a payment waiting for verification.', 'warn'); return; }
    const pm = d.payment || {}; let cyc = SaaS.cycle; const amt = () => (cyc === 'yearly' ? p.yearly : p.monthly);
    const ways = [pm.bankAccount || pm.iban ? html`<div class="saas-way"><b>${icon('invoices')} Bank transfer</b>${kv([['Account title', pm.bankTitle], ['Bank', pm.bankName], ['Account no.', pm.bankAccount], ['IBAN', pm.iban]])}</div>` : '',
      pm.jazzcash ? html`<div class="saas-way"><b>${icon('phone')} JazzCash</b><span>${pm.jazzcash}</span></div>` : '', pm.easypaisa ? html`<div class="saas-way"><b>${icon('phone')} Easypaisa</b><span>${pm.easypaisa}</span></div>` : ''].filter(Boolean);
    const m = Modal.open({ title: `${p.name} plan: payment`, size: 'lg', body: html`<div class="saas-pay">
        <div><div class="saas-seg">${[['monthly', 'Monthly'], ['yearly', 'Yearly']].map(([k, l]) => html`<button type="button" class="${cyc === k ? 'on' : ''}" data-cyc="${k}">${l}</button>`)}</div>
          <div class="saas-amt"><span>Amount to pay</span><b data-amt>${SaaS.price(amt())}</b></div>
          <h4>1. Send the payment</h4>${ways.length ? ways : html`<div class="note warn">Payment details are not set yet. Please contact AuraXperts support.</div>`}<p class="muted sm">${pm.note}</p></div>
        <form id="saas-pf" class="grid-form" novalidate><h4 class="full">2. Tell us about your payment</h4>
          <label class="fld"><span>Paid with<b class="req">*</b></span><select name="method"><option value="bank">Bank transfer</option><option value="jazzcash">JazzCash</option><option value="easypaisa">Easypaisa</option><option value="other">Other</option></select></label>
          <label class="fld"><span>Amount paid<b class="req">*</b></span><input name="paid" inputmode="decimal" value="${amt()}" readonly tabindex="-1" title="Fixed: the price of the chosen plan" style="opacity:.85;cursor:not-allowed"></label>
          <label class="fld"><span>Transaction ID / reference<b class="req">*</b></span><input name="ref" required placeholder="e.g. TID 01234567890"></label>
          <label class="fld"><span>Paid by (name)</span><input name="payer" placeholder="Account holder name"></label>
          <label class="fld full"><span>Payment screenshot</span><input type="file" name="proof" accept="image/*"><small class="help">Optional, but it helps us verify faster.</small></label>
          <label class="fld full"><span>Note</span><textarea name="note" rows="2"></textarea></label><p class="err full" data-e></p></form></div>`,
      foot: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-submit>Submit payment</button>` });
    const el = m.el;
    el.querySelectorAll('[data-cyc]').forEach((b) => { b.onclick = () => { cyc = b.dataset.cyc; el.querySelectorAll('[data-cyc]').forEach((x) => x.classList.toggle('on', x === b)); el.querySelector('[data-amt]').textContent = SaaS.price(amt()); el.querySelector('[name=paid]').value = amt(); }; });
    el.querySelector('[data-submit]').onclick = async (e) => {
      const f = el.querySelector('#saas-pf'); const err = el.querySelector('[data-e]'); err.textContent = '';
      if (f.ref.value.trim().length < 3) { err.textContent = 'Enter the transaction ID / reference of your payment.'; return; }
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Submitting…';
      try {
        let proof = '', proofType = '';
        if (f.proof.files[0]) { proof = await this.shrink(f.proof.files[0]); proofType = 'image/jpeg'; }
        await SaaS.call({ action: 'pay_submit', token: Cloud.st.token, plan: p.id, cycle: cyc, method: f.method.value, paid: f.paid.value, ref: f.ref.value, payer: f.payer.value, note: f.note.value, proof, proofType });
        m.close(); toast('Thank you! Your payment was submitted. We will activate your plan after verification.', 'ok', { timeout: 7000 });
        await SaaS.refresh(); await this.loadPays(); Router.refresh();
      } catch (ex) { err.textContent = ex.message; b.disabled = false; b.textContent = 'Submit payment'; }
    };
  },
  /* Screenshot -> JPEG, max 1400 px, as base64 (no data: prefix). */
  shrink(file) {
    return new Promise((res, rej) => { const img = new Image(); const url = URL.createObjectURL(file); img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.8).split(',')[1]); }; img.onerror = () => rej(new Error('Please choose an image file.')); img.src = url; });
  },
  receipt(id) {
    const p = (this.pays || []).find((x) => x.id === id); if (!p) return; const c = Brand.company();
    const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to print the receipt.', 'warn'); return; }
    const e = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${e(p.receipt)}</title><style>body{font-family:Segoe UI,Arial,sans-serif;color:#1e1b3a;margin:0;padding:40px}.box{max-width:680px;margin:auto;border:1px solid #e4e1f3;border-radius:14px;overflow:hidden}.h{background:linear-gradient(120deg,#1f1660,#4b2bbf 55%,#8b5cf6);color:#fff;padding:22px 28px;display:flex;justify-content:space-between;align-items:center}.h b{font-size:22px}.h small{display:block;opacity:.8;letter-spacing:2px;font-size:10px;text-transform:uppercase}.c{padding:26px 28px}table{width:100%;border-collapse:collapse;margin:14px 0}td{padding:9px 0;border-bottom:1px solid #eee;font-size:14px}td:last-child{text-align:right;font-weight:600}.paid{display:inline-block;border:2px solid #16a34a;color:#16a34a;font-weight:800;padding:4px 14px;border-radius:8px;letter-spacing:2px}.f{font-size:11px;color:#7a7697;padding:14px 28px;background:#f8f7fd}@media print{body{padding:0}}</style></head><body><div class="box"><div class="h"><div><b>AuraXperts</b><small>AuraXperts CRM · Payment receipt</small></div><div style="text-align:right"><small>Receipt no.</small><b>${e(p.receipt)}</b></div></div><div class="c"><p>Received from <b>${e(c.name || p.company)}</b> (${e(p.co)})${c.address ? '<br>' + e(c.address) : ''}</p><table><tr><td>Subscription</td><td>AuraXperts CRM · ${e(p.planName)} plan (${e(p.cycle)})</td></tr><tr><td>Payment date</td><td>${e(new Date(p.at).toDateString())}</td></tr><tr><td>Verified on</td><td>${e(new Date(p.decidedAt || p.at).toDateString())}</td></tr><tr><td>Paid until</td><td>${p.periodEnd ? e(new Date(p.periodEnd).toDateString()) : '—'}</td></tr><tr><td>Method · reference</td><td>${e(({ bank: 'Bank transfer', jazzcash: 'JazzCash', easypaisa: 'Easypaisa' })[p.method] || 'Other')} · ${e(p.ref)}</td></tr><tr><td style="font-size:16px">Amount received</td><td style="font-size:18px">${e(p.currency)} ${Number(p.paid).toLocaleString('en-US')}</td></tr></table><span class="paid">PAID</span></div><div class="f">This receipt was generated by AuraXperts CRM. Thank you for your business.</div></div><script>setTimeout(function(){print()},300)<\/script></body></html>`);
    w.document.close();
  },
  /* Full company data as CSV files (one per table) in one ZIP, readable in Excel. Passwords, hashes, 2FA and vault secrets are left out. */
  exportCsv() {
    const st = Store.s; const L = (k, id) => { if (!id) return ''; const x = Lists.get(k, id); return x ? x.name : id; };
    const find = (coll, id) => (st[coll] || []).find((x) => x.id === id);
    const ref = {
      clientId: (v) => { const c = find('clients', v); return c ? `${c.code} · ${c.name}` : v; },
      assignedTo: (v) => (find('team', v) || {}).name || v, managerId: (v) => (find('team', v) || {}).name || v, memberId: (v) => (find('team', v) || {}).name || v,
      userId: (v) => (find('users', v) || {}).name || v, roleId: (v) => (find('roles', v) || {}).name || v,
      invoiceId: (v) => (find('invoices', v) || {}).number || v, projectId: (v) => (find('projects', v) || {}).code || v, taskId: (v) => (find('tasks', v) || {}).code || v,
      vendorId: (v) => (find('vendors', v) || {}).name || v, billId: (v) => (find('bills', v) || {}).number || v, accountId: (v) => (find('accounts', v) || {}).name || v
    };
    const lists = { clients: { status: 'clientStatuses', businessType: 'businessTypes', branch: 'branches' }, tasks: { status: 'taskStatuses', priority: 'priorities', service: 'services' }, services: { service: 'services', status: 'serviceStatuses' }, team: { designation: 'designations', department: 'departments', branch: 'branches', status: 'staffStatuses' }, projects: { status: 'projectStatuses', priority: 'priorities', category: 'projectCategories' }, documents: { category: 'docCategories' }, expenses: { category: 'expenseCategories', method: 'paymentMethods', branch: 'branches' }, payments: { method: 'paymentMethods' }, billPayments: { method: 'paymentMethods' }, leads: { source: 'leadSources', service: 'services', lostReason: 'lostReasons', branch: 'branches' } };
    const SKIP = new Set(['hash', 'salt', 'secrets', 'secret', 'totp', 'totpSecret', 'twofa', 'twoFA', 'pin', 'pinHash', 'recovery', 'photo', 'tcText', 'perms']);
    const cell = (v) => { if (v === null || v === undefined) return ''; if (Array.isArray(v)) return v.every((x) => x === null || typeof x !== 'object') ? v.join('; ') : `${v.length} item${v.length === 1 ? '' : 's'}`; if (typeof v === 'object') return JSON.stringify(v); return v; };
    const csv = (rows) => { if (!rows.length) return ''; const cols = []; rows.forEach((r) => Object.keys(r).forEach((k) => { if (!cols.includes(k)) cols.push(k); })); const q = (v) => { const t = String(v ?? ''); return /[",\r\n]/.test(t) || /^[=+\-@]/.test(t) ? '"' + (/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""') + '"' : t; }; return '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\r\n'); };
    const table = (coll, extra) => (st[coll] || []).filter((x) => x && typeof x === 'object').map((x) => { const o = {}; Object.keys(x).forEach((k) => { if (SKIP.has(k)) return; let v = x[k]; if (lists[coll] && lists[coll][k]) v = L(lists[coll][k], v); else if (ref[k] && v) v = ref[k](v); o[k] = cell(v); }); return extra ? Object.assign(o, extra(x)) : o; });
    const files = [];
    const add = (name, rows) => { const t = csv(rows); if (t) files.push([name + '.csv', t]); };
    const NAMES = { users: 'users', team: 'employees', clients: 'clients', tasks: 'tasks', services: 'services', invoices: 'invoices', payments: 'payments_received', accounts: 'accounts', expenses: 'expenses', projects: 'projects', documents: 'documents', creds: 'vault_entries', followups: 'followups', timeline: 'client_timeline', vendors: 'vendors', bills: 'vendor_bills', billPayments: 'vendor_payments', leads: 'leads', stRegs: 'sales_tax_registrations', stReturns: 'sales_tax_returns', stOwn: 'our_sales_tax', compliance: 'compliance_rules', roles: 'roles', audit: 'audit_log' };
    Object.entries(NAMES).forEach(([coll, name]) => {
      if (coll === 'invoices') return add(name, table(coll, (x) => { const t = DB.invTotal(x); return { subtotal: t.sub, tax: Math.round(t.tax), total: t.total, paid: DB.invPaid(x), balance: DB.invBalance(x), current_status: DB.invStatus(x) }; }));
      add(name, table(coll));
    });
    const lines = (coll, numKey, name) => add(name, (st[coll] || []).flatMap((x) => (x.items || []).map((it) => ({ [numKey]: x.number, client: x.clientId ? ref.clientId(x.clientId) : '', vendor: x.vendorId ? ref.vendorId(x.vendorId) : '', service: it.service ? L('services', it.service) : '', description: it.desc || '', qty: it.qty, rate: it.rate, amount: (Number(it.qty) || 0) * (Number(it.rate) || 0) }))));
    lines('invoices', 'invoice', 'invoice_items'); lines('bills', 'bill', 'vendor_bill_items');
    add('master_lists', Object.entries(st.lists || {}).flatMap(([k, arr]) => (Array.isArray(arr) ? arr : []).map((x) => ({ list: k, id: x.id, name: x.name }))));
    if (!files.length) return toast('There is no data to export yet.', 'warn');
    const blob = SaaSUI.zip(files);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${Cloud.company() || 'company'}-crm-data-${new Date().toISOString().slice(0, 10)}.zip`; document.body.appendChild(a); a.click(); a.remove();
    Auth.audit('data_export', 'settings', `Downloaded company data as CSV (${files.length} files)`);
    toast(`Downloaded ${files.length} CSV files in one ZIP.`);
  },
  /* Minimal ZIP writer (files stored without compression): no library needed. */
  zip(files) {
    const enc = new TextEncoder(); const T = SaaSUI._crcT || (SaaSUI._crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
    const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const d = new Date(); const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1); const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = []; const central = []; let off = 0;
    files.forEach(([name, text]) => {
      const nb = enc.encode(name); const data = enc.encode(text); const c = crc(data);
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, c, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, c, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
      parts.push(h, nb, data); central.push(ch, nb); off += 30 + nb.length + data.length;
    });
    const csize = central.reduce((s, x) => s + x.byteLength, 0);
    const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, e], { type: 'application/zip' });
  },
  exportData() {
    const blob = new Blob([JSON.stringify(Store.s, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${Cloud.company() || 'company'}-crm-data-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove();
    Auth.audit('data_export', 'settings', 'Downloaded a full copy of the company data');
  }
};

Views.billing = { perm: 'billing', allow: () => SaaS.isOwner() || Auth.can('settings'), render: () => SaaSUI.render(), mount() { if (!SaaSUI._loaded) { SaaSUI._loaded = true; Promise.all([SaaS.refresh(), SaaSUI.loadPays()]).then(() => { License.info = Object.assign({}, SaaS.sub() || { status: 'owner' }); Router.refresh(); }); } } };
act('saas:reload', async () => { await License.load(); await SaaSUI.loadPays(); App.renderChrome(); Router.refresh(); });
act('saas:cycle', (a) => { SaaS.cycle = a.dataset.id; Router.refresh(); });
act('saas:pay', (a) => SaaSUI.payDialog(a.dataset.id));
act('saas:receipt', (a) => SaaSUI.receipt(a.dataset.id));
act('saas:export', () => SaaSUI.exportData());
act('saas:csv', () => SaaSUI.exportCsv());

/* ---------- Hooks (no change to the other modules) ---------- */
(() => {
  // Sidebar: "Subscription" for the owner; plan-locked modules show a lock and open the plans.
  const nav0 = Router.nav;
  Router.nav = function () {
    const items = nav0.apply(this, arguments); if (!SaaS.data) return items;
    const r = Auth.role();
    Object.entries(SAAS_MOD).forEach(([mod, f]) => {
      if (License.has(f) || items.some((x) => x.mod === mod)) return;
      if (r && (r.all || (r.perms && r.perms[mod] && r.perms[mod].view))) { const label = (MODULES.find(([m]) => m === mod) || [mod, mod])[1]; let i = items.findIndex((x) => x.mod === 'invoices'); if (i < 0) i = items.length; items.splice(i, 0, { mod: 'locked-' + mod, label, ic: 'lock', href: '#/billing' }); }
    });
    if ((SaaS.isOwner() || Auth.can('settings')) && !items.some((x) => x.mod === 'billing')) items.push({ mod: 'billing', label: 'Subscription', ic: 'crown', href: '#/billing' });
    return items;
  };
  // Plan limits before creating users / clients.
  const wrap = (name, k) => { const fn = Actions[name]; if (fn) act(name, (...a) => (SaaSUI.limitOk(k) ? fn(...a) : undefined)); };
  wrap('client:new', 'clients'); wrap('usr:new', 'users');
  // Load the plan right after the company / employee sign-in.
  const enter0 = App.enter;
  App.enter = function (...a) { const r = enter0.apply(this, a); SaaSUI._loaded = false; License.load().then(() => { App.renderChrome(); Router.refresh(); }); return r; };
  // Server said no (plan limit, expired, suspended): explain once instead of "offline".
  const call0 = Cloud.call;
  Cloud.call = async function (body) {
    try { return await call0.call(this, body); } catch (e) {
      if ((e.status === 402 || e.status === 403) && e.data && e.data.code) {
        const n = Date.now(); if (!SaaS._warn || n - SaaS._warn > 30000) { SaaS._warn = n; toast(e.message, 'warn', { timeout: 9000 }); }
        if (body && body.action === 'push') setTimeout(() => { Cloud.status = 'error'; Cloud.refreshChip(); License.load().then(() => Router.refresh()); }, 0);
      }
      throw e;
    }
  };
  // Opening the CRM always shows the Welcome screen first (Sign up / Sign in). Old ?start=... links are ignored.
  const gate0 = App.showGate;
  App.showGate = function (...a) {
    if (new URLSearchParams(location.search).get('start')) history.replaceState(null, '', location.pathname + location.hash);
    return gate0.apply(this, a);
  };
})();
