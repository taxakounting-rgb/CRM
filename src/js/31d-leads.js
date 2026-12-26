/* ==========================================================================
   31d-leads.js — Leads (lead generation & sales pipeline).
   Capture leads (form, quick add, CSV import), track source / campaign,
   stages (New → Contacted → Qualified → Proposal → Negotiation → Won / Lost),
   Hot / Warm / Cold rating, automatic lead score, owner, value, next follow-up,
   activity log (calls, WhatsApp, email, meetings, notes), duplicate check
   against leads and clients, pipeline board (drag & drop), follow-up planner,
   reports (funnel, sources, owners, lost reasons, monthly trend), bulk
   actions, CSV export, Recycle Bin, reminders, Ctrl+K search, and one-click
   "Convert to client". Self-installs: no other module file is changed.
   ========================================================================== */
const LEAD_STAGES = [
  { id: 'new', name: 'New', color: '#64748b', p: 10 },
  { id: 'contacted', name: 'Contacted', color: '#2563eb', p: 20 },
  { id: 'qualified', name: 'Qualified', color: '#0891b2', p: 40 },
  { id: 'proposal', name: 'Proposal Sent', color: '#7c3aed', p: 60 },
  { id: 'negotiation', name: 'Negotiation', color: '#d97706', p: 80 },
  { id: 'won', name: 'Won', color: '#16a34a', p: 100, closed: true },
  { id: 'lost', name: 'Lost', color: '#dc2626', p: 0, closed: true }
];
const LEAD_RATINGS = [{ id: 'hot', name: 'Hot', tone: 'red' }, { id: 'warm', name: 'Warm', tone: 'amber' }, { id: 'cold', name: 'Cold', tone: 'blue' }];
const LEAD_ACTS = { call: ['Call', 'phone'], whatsapp: ['WhatsApp', 'wa'], email: ['Email', 'mail'], meeting: ['Meeting', 'calendar'], note: ['Note', 'edit'], followup: ['Follow-up', 'calendar'], stage: ['Stage', 'check'], created: ['Created', 'plus'], converted: ['Converted', 'clients'] };
const LEAD_CONTACT_ACTS = ['call', 'whatsapp', 'email', 'meeting'];

Lists.defs.leadSources = 'Lead Sources';
Lists.defs.lostReasons = 'Lost Reasons';
if (typeof LIST_META !== 'undefined') { LIST_META.leadSources = { color: true }; LIST_META.lostReasons = {}; }
if (typeof LIST_USAGE !== 'undefined') { LIST_USAGE.leadSources = [['leads', 'source']]; LIST_USAGE.lostReasons = [['leads', 'lostReason']]; (LIST_USAGE.services = LIST_USAGE.services || []).push(['leads', 'service']); }

const Leads = {
  ensure() {
    const s = Store.s; if (!s) return;
    if (!Array.isArray(s.leads)) s.leads = [];
    s.lists = s.lists || {};
    if (!Array.isArray(s.lists.leadSources)) s.lists.leadSources = Seed.L('ls', [['Website', { color: '#2563eb' }], ['Facebook', { color: '#1d4ed8' }], ['Instagram', { color: '#db2777' }], ['Google Ads', { color: '#ea580c' }], ['WhatsApp', { color: '#16a34a' }], ['Referral', { color: '#7c3aed' }], ['Walk-in', { color: '#0891b2' }], ['Cold Call', { color: '#64748b' }], ['LinkedIn', { color: '#0e7490' }], ['Email Campaign', { color: '#d97706' }], ['Other', { color: '#94a3b8' }]]);
    if (!Array.isArray(s.lists.lostReasons)) s.lists.lostReasons = Seed.L('lr', ['Price too high', 'Chose a competitor', 'No response', 'Not interested', 'No budget', 'Wrong contact / spam', 'Timing not right', 'Other']);
    s.settings.prefixes = Object.assign({ lead: 'LD-' }, s.settings.prefixes || {});
  },
  all() { return Store.s.leads || []; },
  get(id) { return this.all().find((l) => l.id === id); },
  byCode(code) { return this.all().find((l) => l.code === code); },
  /* Staff with "assigned only" roles see the leads they own or created. */
  mine() {
    const me = Auth.memberId(); const un = Auth.user && Auth.user.username;
    return this.all().filter((l) => (!Auth.assignedOnly() || (me && l.assignedTo === me) || l.createdBy === un) && (!UIState.branch || !l.branch || l.branch === UIState.branch));
  },
  visible(l) { return !!l && this.mine().includes(l); },
  stage(id) { return LEAD_STAGES.find((s) => s.id === id) || LEAD_STAGES[0]; },
  rating(id) { return LEAD_RATINGS.find((r) => r.id === id); },
  isOpen(l) { return !this.stage(l.stage).closed; },
  stageBadge(l) { const s = this.stage(l.stage); return badge(s.name, s.color); },
  ratingBadge(l) { const r = this.rating(l.rating); return r ? badge(r.name, r.tone) : html`<span class="muted">—</span>`; },
  val(l) { return Number(l.value) || 0; },
  title(l) { return l.company && l.company !== l.name ? `${l.name} · ${l.company}` : l.name; },
  followDue(l) { return this.isOpen(l) && l.followUp ? daysBetween(today(), l.followUp) : null; },
  /* Lead score 0–100 from rating, contact details, value, stage, activity and follow-up discipline. */
  score(l) {
    let s = { hot: 30, warm: 15, cold: 0 }[l.rating] || 5;
    if (l.phone || l.whatsapp) s += 10; if (l.email) s += 5; if (l.company) s += 5;
    if (this.val(l) > 0) s += 10;
    s += Math.round(this.stage(l.stage).p * 0.25);
    const acts = (l.activities || []).filter((a) => LEAD_CONTACT_ACTS.includes(a.type));
    s += Math.min(15, acts.length * 3);
    if (l.lastContact && daysBetween(String(l.lastContact).slice(0, 10), today()) <= 7) s += 5;
    const d = this.followDue(l); if (d !== null && d < 0) s -= 10;
    if (l.stage === 'won') s = 100; if (l.stage === 'lost') s = 0;
    return Math.max(0, Math.min(100, s));
  },
  scoreCell(l) { const v = this.score(l); return html`<span class="ld-score ${v >= 70 ? 'hi' : v >= 40 ? 'mid' : 'lo'}" title="Lead score">${v}</span>`; },
  followCell(l) {
    if (!this.isOpen(l)) return html`<span class="muted">—</span>`;
    if (!l.followUp) return html`<span class="muted sm">Not set</span>`;
    const d = this.followDue(l);
    return html`<span class="${d < 0 ? 'late-txt' : ''}">${fmtDate(l.followUp)}</span>${d < 0 ? html` ${badge('Overdue', 'red')}` : d === 0 ? html` ${badge('Today', 'amber')}` : ''}`;
  },
  normPhone(v) { const d = String(v || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : ''; },
  normMail(v) { return String(v || '').trim().toLowerCase(); },
  /* Duplicates among all leads and all clients (not only visible ones). */
  dups(v, selfId) {
    const out = []; const ph = [v.phone, v.whatsapp].map((x) => this.normPhone(x)).filter(Boolean); const em = this.normMail(v.email);
    const hitP = (...xs) => xs.some((x) => { const n = this.normPhone(x); return n && ph.includes(n); });
    this.all().forEach((l) => { if (l.id === selfId) return; if (hitP(l.phone, l.whatsapp) || (em && this.normMail(l.email) === em)) out.push(`lead ${l.code} · ${l.name}`); });
    Store.s.clients.forEach((c) => { if (hitP(c.mobile, c.whatsapp) || (em && this.normMail(c.email) === em)) out.push(`client ${c.code} · ${c.name}`); });
    return out;
  },
  stageOpts() { return LEAD_STAGES.map((s) => ({ value: s.id, label: s.name })); },
  ratingOpts() { return LEAD_RATINGS.map((r) => ({ value: r.id, label: r.name })); },
  ownerOpts() { return Auth.assignedOnly() ? memberOpts().filter((o) => o.value === Auth.memberId()) : memberOpts(); },
  fields(isNew) {
    return [
      { type: 'section', label: 'Contact' },
      { name: 'name', label: 'Lead / contact name', required: true, placeholder: 'e.g. Ahmed Khan' },
      { name: 'company', label: 'Company / business', placeholder: 'Optional' },
      { name: 'phone', label: 'Phone', type: 'mobile', validate: (v, all) => (!v && !all.email && !all.whatsapp ? 'Enter a phone, WhatsApp or email' : '') },
      { name: 'whatsapp', label: 'WhatsApp', type: 'mobile', help: 'Leave blank to use phone' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'city', label: 'City / area' },
      { name: 'address', label: 'Address', type: 'textarea', rows: 2, full: true },
      { type: 'section', label: 'Opportunity' },
      { name: 'source', label: 'Lead source', type: 'select', list: 'leadSources', required: true },
      { name: 'campaign', label: 'Campaign / ad / referred by', placeholder: 'e.g. Facebook – Tax season ad' },
      { name: 'service', label: 'Interested in', type: 'select', list: 'services' },
      { name: 'value', label: `Estimated value (${curCode()})`, type: 'money', min: 0 },
      { name: 'stage', label: 'Stage', type: 'select', options: this.stageOpts(), required: true },
      { name: 'rating', label: 'Rating', type: 'select', options: this.ratingOpts(), required: true },
      { name: 'assignedTo', label: 'Lead owner', type: 'select', options: () => this.ownerOpts(), required: Auth.assignedOnly() },
      { name: 'branch', label: 'Branch', type: 'select', list: 'branches' },
      { name: 'followUp', label: 'Next follow-up', type: 'date' },
      { name: 'closeDate', label: 'Expected close date', type: 'date' },
      { name: 'tags', label: 'Tags', type: 'multi', list: 'tags', full: true },
      { name: 'notes', label: 'Requirement / notes', type: 'textarea', rows: 3, full: true, placeholder: isNew ? 'What does the lead need? Budget, timeline, decision maker…' : '' }
    ];
  },
  addAct(l, type, text, extra = {}) {
    l.activities = l.activities || [];
    l.activities.unshift(Object.assign({ id: uid('la'), type, text, at: new Date().toISOString(), by: Auth.user ? Auth.user.name : 'System', userId: Auth.user ? Auth.user.id : '' }, extra));
    if (LEAD_CONTACT_ACTS.includes(type)) l.lastContact = new Date().toISOString();
  },
  _dupSig: '',
  open(l, preset = {}) {
    const isNew = !l; if (isNew && !Auth.can('leads', 'create')) return;
    const vals = l ? clone(l) : Object.assign({ stage: 'new', rating: 'warm', source: (Lists.all('leadSources')[0] || {}).id, assignedTo: Auth.memberId() || '', followUp: addDays(today(), 1), branch: UIState.branch || '' }, preset);
    this._dupSig = '';
    formModal({
      title: isNew ? 'New lead' : `Edit lead ${l.code}`, size: 'lg', fields: this.fields(isNew), values: vals, submit: isNew ? 'Save lead' : 'Save',
      intro: isNew ? html`<p class="muted sm">A lead number (e.g. ${(Store.s.settings.prefixes || {}).lead || 'LD-'}0001) is given automatically. Duplicate phone / email numbers are checked against all leads and clients.</p>` : '',
      onSubmit: (v) => {
        if (Auth.assignedOnly() && v.assignedTo && v.assignedTo !== Auth.memberId()) return { assignedTo: 'You can only assign leads to yourself.' };
        const d = this.dups(v, l && l.id); const sig = JSON.stringify([v.phone, v.whatsapp, v.email]);
        if (d.length && this._dupSig !== sig) { this._dupSig = sig; return { [v.phone ? 'phone' : v.whatsapp ? 'whatsapp' : 'email']: `Possible duplicate: already a ${d.slice(0, 2).join(', ')}${d.length > 2 ? ` (+${d.length - 2} more)` : ''}. Press Save again to keep it anyway.` }; }
        if (v.stage === 'lost' && (!l || l.stage !== 'lost')) { v.stage = l ? l.stage : 'new'; this._pendingLost = true; }
        if (isNew) {
          const rec = Rec.stamp(Object.assign({ id: uid('ld'), activities: [], clientId: '' }, v), true);
          Store.commit((s) => { rec.code = Store.next('lead'); rec.stageAt = rec.createdAt; this.addAct(rec, 'created', `Lead created (source: ${Lists.name('leadSources', rec.source)})`); if (rec.stage !== 'new') this.addAct(rec, 'stage', `Stage set to ${this.stage(rec.stage).name}`); s.leads.unshift(rec); });
          Auth.audit('create', 'leads', `Created lead ${rec.code} ${rec.name}`, { recordId: rec.id, new: v });
          toast(`Lead ${rec.code} created`);
          if (rec.assignedTo) Notify.toMember(rec.assignedTo, 'assignment', 'New lead assigned to you', `${rec.code} · ${this.title(rec)}`, '#/leads/' + rec.code);
          if (this._pendingLost) { this._pendingLost = false; setTimeout(() => this.markLost(rec), 50); }
          if (rec.stage === 'won' && !rec.clientId) setTimeout(() => this.askConvert(rec), 50);
        } else {
          const df = Auth.diff(l, v); const st0 = l.stage; const owner0 = l.assignedTo;
          Store.commit(() => {
            if (v.stage !== st0) { this.addAct(l, 'stage', `Stage changed: ${this.stage(st0).name} → ${this.stage(v.stage).name}`); v.stageAt = new Date().toISOString(); if (v.stage === 'won') v.wonAt = v.stageAt; if (!this.stage(v.stage).closed) v.lostReason = ''; }
            if (v.followUp !== l.followUp && v.followUp) this.addAct(l, 'followup', `Follow-up set for ${fmtDate(v.followUp)}`);
            Object.assign(l, v); Rec.stamp(l);
          });
          Auth.audit('edit', 'leads', `Edited lead ${l.code}`, { recordId: l.id, old: df.old, new: df.new });
          if (v.assignedTo && v.assignedTo !== owner0) Notify.toMember(v.assignedTo, 'assignment', 'Lead assigned to you', `${l.code} · ${this.title(l)}`, '#/leads/' + l.code);
          toast('Lead updated');
          if (this._pendingLost) { this._pendingLost = false; setTimeout(() => this.markLost(l), 50); }
          if (v.stage === 'won' && st0 !== 'won' && !l.clientId) setTimeout(() => this.askConvert(l), 50);
        }
      }
    });
  },
  /* Stage change from the board, the detail page or bulk actions. */
  setStage(l, st, quiet) {
    if (!l || !st || l.stage === st) return;
    if (st === 'lost') return this.markLost(l);
    const old = l.stage;
    Store.commit(() => { l.stage = st; l.stageAt = new Date().toISOString(); if (st === 'won') l.wonAt = l.stageAt; if (!this.stage(st).closed) l.lostReason = ''; this.addAct(l, 'stage', `Stage changed: ${this.stage(old).name} → ${this.stage(st).name}`); Rec.stamp(l); });
    Auth.audit('edit', 'leads', `${l.code} stage: ${this.stage(old).name} → ${this.stage(st).name}`, { recordId: l.id, old: { stage: old }, new: { stage: st } });
    if (!quiet) toast(`${l.code} → ${this.stage(st).name}`);
    if (st === 'won' && !l.clientId && !quiet) this.askConvert(l);
  },
  async askConvert(l) {
    if (l.clientId || !Auth.can('clients', 'create')) return;
    if (await confirmDlg(html`<b>${l.code} · ${this.title(l)}</b> is marked as <b>Won</b>. Create a client from this lead now?`, { title: 'Lead won', ok: 'Convert to client' })) this.convert(l);
  },
  markLost(l) {
    formModal({
      title: `Mark ${l.code} as lost`, submit: 'Mark as lost',
      fields: [{ name: 'lostReason', label: 'Reason', type: 'select', list: 'lostReasons', required: true }, { name: 'note', label: 'Details', type: 'textarea', full: true, rows: 3 }],
      values: { lostReason: l.lostReason || '' },
      onSubmit: (v) => {
        const old = l.stage;
        Store.commit(() => { l.stage = 'lost'; l.stageAt = new Date().toISOString(); l.lostAt = l.stageAt; l.lostReason = v.lostReason; l.followUp = ''; this.addAct(l, 'stage', `Marked as lost: ${Lists.name('lostReasons', v.lostReason)}${v.note ? ' — ' + v.note : ''}`); Rec.stamp(l); });
        Auth.audit('edit', 'leads', `${l.code} marked as lost (${Lists.name('lostReasons', v.lostReason)})`, { recordId: l.id, old: { stage: old }, new: { stage: 'lost', lostReason: v.lostReason } });
        toast(`${l.code} marked as lost`);
      }
    });
  },
  /* Log a call / WhatsApp / email / meeting / note and plan the next follow-up. */
  logActivity(l, type = 'call') {
    const types = ['call', 'whatsapp', 'email', 'meeting', 'note'].map((k) => ({ value: k, label: LEAD_ACTS[k][0] }));
    const nextStage = l.stage === 'new' ? 'contacted' : l.stage;
    formModal({
      title: `Log activity · ${l.code} ${l.name}`, submit: 'Save activity',
      fields: [
        { name: 'type', label: 'Activity', type: 'select', options: types, required: true },
        { name: 'outcome', label: 'Outcome', type: 'select', options: ['Spoke to lead', 'Interested', 'Asked to call back', 'Sent details / proposal', 'Meeting fixed', 'No answer', 'Not interested'].map((x) => ({ value: x, label: x })) },
        { name: 'text', label: 'Notes', type: 'textarea', full: true, rows: 3, required: true, placeholder: 'What was discussed?' },
        { name: 'stage', label: 'Move to stage', type: 'select', options: LEAD_STAGES.filter((s) => s.id !== 'lost').map((s) => ({ value: s.id, label: s.name })), required: true },
        { name: 'followUp', label: 'Next follow-up', type: 'date', help: 'Leave blank if no follow-up is needed' },
        { name: 'rating', label: 'Rating', type: 'select', options: this.ratingOpts(), required: true }
      ],
      values: { type, stage: nextStage, followUp: addDays(today(), 2), rating: l.rating || 'warm' },
      onSubmit: (v) => {
        const old = l.stage;
        Store.commit(() => {
          this.addAct(l, v.type, `${v.outcome ? v.outcome + ' — ' : ''}${v.text}`);
          if (v.stage !== old) { this.addAct(l, 'stage', `Stage changed: ${this.stage(old).name} → ${this.stage(v.stage).name}`); l.stage = v.stage; l.stageAt = new Date().toISOString(); if (v.stage === 'won') l.wonAt = l.stageAt; }
          if (v.followUp !== l.followUp) { l.followUp = v.followUp; if (v.followUp) this.addAct(l, 'followup', `Follow-up set for ${fmtDate(v.followUp)}`); }
          l.rating = v.rating; Rec.stamp(l);
        });
        Auth.audit('edit', 'leads', `${LEAD_ACTS[v.type][0]} logged for ${l.code}`, { recordId: l.id });
        toast('Activity saved');
        if (v.stage === 'won' && old !== 'won' && !l.clientId) this.askConvert(l);
      }
    });
  },
  schedule(l) {
    formModal({
      title: `Follow-up · ${l.code} ${l.name}`, submit: 'Schedule',
      fields: [{ name: 'date', label: 'Follow-up date', type: 'date', required: true, validate: (v) => (v && v < today() ? 'Pick today or a later date' : '') }, { name: 'note', label: 'What to do', type: 'textarea', full: true, rows: 2, placeholder: 'e.g. Call back with price' }],
      values: { date: l.followUp && l.followUp >= today() ? l.followUp : addDays(today(), 1), note: l.followNote || '' },
      onSubmit: (v) => {
        Store.commit(() => { l.followUp = v.date; l.followNote = v.note; this.addAct(l, 'followup', `Follow-up set for ${fmtDate(v.date)}${v.note ? ' — ' + v.note : ''}`); Rec.stamp(l); });
        Auth.audit('edit', 'leads', `Follow-up for ${l.code} set to ${fmtDate(v.date)}`, { recordId: l.id });
        toast(`Follow-up set for ${fmtDate(v.date)}`);
      }
    });
  },
  waNo(l) { return Contact.waNumber(l.whatsapp || l.phone); },
  contact(l, ch) {
    if (ch === 'call') { if (!l.phone && !l.whatsapp) return toast('This lead has no phone number.', 'warn'); location.href = 'tel:' + String(l.phone || l.whatsapp).replace(/[^\d+]/g, ''); setTimeout(() => this.logActivity(l, 'call'), 400); return; }
    const co = (Store.s.settings.company || {}).name || '';
    const target = ch === 'whatsapp' ? (l.whatsapp || l.phone) : l.email;
    if (!target) return toast(ch === 'whatsapp' ? 'This lead has no WhatsApp / phone number.' : 'This lead has no email address.', 'warn');
    const body = `Dear ${l.name},\n\nThank you for your interest${l.service ? ' in ' + Lists.name('services', l.service) : ''}.${co ? ` This is ${Auth.user.name} from ${co}.` : ''}\n\n`;
    Modal.open({
      title: ch === 'whatsapp' ? 'Send WhatsApp message' : 'Send email', size: 'md',
      body: html`<p class="muted sm">To: <b>${l.name}</b> · ${target}</p>${ch === 'email' ? html`<label class="fld"><span>Subject</span><input data-subj value="${co ? co + ' — ' : ''}${l.service ? Lists.name('services', l.service) : 'Your enquiry'}"></label>` : ''}<label class="fld"><span>Message</span><textarea rows="7" data-body>${body}</textarea></label>`,
      foot: html`<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-send>${ch === 'whatsapp' ? icon('wa') : icon('mail')}<span>${ch === 'whatsapp' ? 'Open WhatsApp' : 'Open email app'}</span></button>`,
      onMount: (el, m) => {
        el.querySelector('[data-send]').onclick = () => {
          const b = el.querySelector('[data-body]').value;
          if (ch === 'whatsapp') window.open('https://wa.me/' + this.waNo(l) + '?text=' + encodeURIComponent(b), '_blank', 'noopener');
          else location.href = 'mailto:' + encodeURIComponent(target) + '?subject=' + encodeURIComponent(el.querySelector('[data-subj]').value) + '&body=' + encodeURIComponent(b);
          Store.commit(() => { this.addAct(l, ch, `${ch === 'whatsapp' ? 'WhatsApp' : 'Email'} sent: ${b.replace(/\s+/g, ' ').trim().slice(0, 140)}`); if (l.stage === 'new') { l.stage = 'contacted'; l.stageAt = new Date().toISOString(); this.addAct(l, 'stage', 'Stage changed: New → Contacted'); } Rec.stamp(l); });
          Auth.audit('edit', 'leads', `${ch === 'whatsapp' ? 'WhatsApp' : 'Email'} sent to lead ${l.code}`, { recordId: l.id });
          m.close();
        };
      }
    });
  },
  /* Creates a client from the lead (same rules as "New client") and marks the lead Won. */
  convert(l) {
    if (l.clientId && DB.client(l.clientId)) { location.hash = '#/clients/' + DB.client(l.clientId).code; return; }
    if (!Auth.can('clients', 'create')) return toast('Your role cannot create clients.', 'warn');
    if (!License.allow('clients')) return;
    if (typeof SaaSUI !== 'undefined' && SaaSUI.limitOk && !SaaSUI.limitOk('clients')) return;
    const biz = l.company && l.company.trim();
    const vals = {
      name: biz || l.name, father: biz ? l.name : '', mobile: l.phone || l.whatsapp || '', whatsapp: l.whatsapp || '', email: l.email || '',
      address: [l.address, l.city].filter(Boolean).join(', '), businessName: biz || '', regDate: today(),
      status: Lists.idByName('clientStatuses', 'Active') || (Lists.all('clientStatuses')[0] || {}).id,
      branch: l.branch || (Lists.all('branches')[0] || {}).id, assignedTo: l.assignedTo || (Auth.assignedOnly() ? Auth.memberId() : ''), tags: (l.tags || []).slice()
    };
    formModal({
      title: `Convert ${l.code} to client`, size: 'lg', fields: Clients.fields(), values: vals, submit: 'Create client',
      intro: html`<p class="muted sm">Details are copied from the lead. The lead is marked <b>Won</b> and linked to the new client.</p>`,
      onSubmit: (v) => {
        const dup = Clients.dupErrors(v); if (Object.keys(dup).length) return dup;
        if (Auth.assignedOnly() && v.assignedTo !== Auth.memberId()) return { assignedTo: 'You can only assign clients to yourself.' };
        const rec = Rec.stamp(Object.assign({ id: uid('c'), archived: false, leadId: l.id }, v), true); const old = l.stage;
        Store.commit((s) => {
          rec.code = Store.clientCode(v.name); s.clients.push(rec);
          Timeline.add(rec.id, 'created', `Client created with code ${rec.code} (converted from lead ${l.code}, source: ${Lists.name('leadSources', l.source)})`);
          if (l.notes) Timeline.add(rec.id, 'note', `Lead notes: ${l.notes}`);
          l.clientId = rec.id; l.convertedAt = new Date().toISOString(); l.followUp = '';
          if (old !== 'won') { l.stage = 'won'; l.stageAt = l.convertedAt; l.wonAt = l.convertedAt; this.addAct(l, 'stage', `Stage changed: ${this.stage(old).name} → Won`); }
          this.addAct(l, 'converted', `Converted to client ${rec.code} · ${rec.name}`); Rec.stamp(l);
        });
        Auth.audit('create', 'clients', `Created client ${rec.code} ${rec.name} from lead ${l.code}`, { recordId: rec.id, new: v });
        Auth.audit('edit', 'leads', `Lead ${l.code} converted to client ${rec.code}`, { recordId: l.id });
        if (rec.assignedTo) Notify.toMember(rec.assignedTo, 'assignment', 'New client assigned', `${rec.code} · ${rec.name} has been assigned to you.`, '#/clients/' + rec.code);
        toast(`Client ${rec.code} created from ${l.code}`);
        setTimeout(() => { location.hash = '#/clients/' + rec.code; }, 30);
      }
    });
  },
  async del(l) {
    if (!(await confirmDlg(html`Delete lead <b>${l.code} · ${l.name}</b>?<br><small class="muted">It goes to the Recycle Bin and can be restored.</small>`, { danger: true, ok: 'Delete' }))) return;
    Rec.remove('leads', l, `Lead ${l.code} ${l.name}`, 'leads');
    if (/^#\/leads\/./.test(location.hash)) location.hash = '#/leads';
  },
  /* ---------- Filtering ---------- */
  filtered(f, opts = {}) {
    const mk = f.period === 'month' ? monthKey(today()) : '';
    return this.mine().filter((l) => textMatch(f.q, l.code, l.name, l.company, l.phone, l.whatsapp, l.email, l.city, l.campaign, l.notes) &&
      (!f.stage || l.stage === f.stage) && (opts.noStage || !f.open || this.isOpen(l)) && (!f.source || l.source === f.source) && (!f.rating || l.rating === f.rating) &&
      (!f.owner || (f.owner === '__none' ? !l.assignedTo : l.assignedTo === f.owner)) && (!f.service || l.service === f.service) && (!f.tag || (l.tags || []).includes(f.tag)) &&
      inRange(l.createdAt, f.from, f.to) && (!mk || monthKey(l.createdAt) === mk));
  },
  kpis(rows) {
    const mk = monthKey(today()); const open = rows.filter((l) => this.isOpen(l));
    const won = rows.filter((l) => l.stage === 'won'); const lost = rows.filter((l) => l.stage === 'lost');
    const wonM = won.filter((l) => monthKey(l.wonAt || l.stageAt || l.updatedAt) === mk);
    const due = open.filter((l) => l.followUp && l.followUp <= today());
    return {
      total: rows.length, open: open.length, newM: rows.filter((l) => monthKey(l.createdAt) === mk).length,
      pipe: sum(open, (l) => this.val(l)), weighted: sum(open, (l) => this.val(l) * this.stage(l.stage).p / 100),
      wonM: sum(wonM, (l) => this.val(l)), wonMn: wonM.length, conv: won.length + lost.length ? Math.round(won.length * 100 / (won.length + lost.length)) : 0,
      due: due.length, over: due.filter((l) => l.followUp < today()).length
    };
  },
  kpiBar(rows) {
    const K = this.kpis(rows);
    return html`<div class="kpis ld-kpis">
      <div class="kpi"><small>Open leads</small><b>${K.open}</b><em>${K.total} total</em></div>
      <div class="kpi"><small>New this month</small><b>${K.newM}</b></div>
      <div class="kpi"><small>Pipeline value</small><b>${money(K.pipe)}</b><em>Weighted ${money(Math.round(K.weighted))}</em></div>
      <div class="kpi"><small>Won this month</small><b>${money(K.wonM)}</b><em>${K.wonMn} lead(s)</em></div>
      <div class="kpi"><small>Conversion rate</small><b>${K.conv}%</b><em>Won ÷ closed</em></div>
      <div class="kpi ${K.over ? 'warn' : ''}"><small>Follow-ups due</small><b>${K.due}</b><em>${K.over} overdue</em></div></div>`;
  },
  filterBar(f, withStage = true) {
    return html`<div class="card filters">${fInput('leads.q', 'Search name, company, phone, email, campaign…')}
      ${withStage ? fSelect('leads.stage', 'All stages', this.stageOpts()) : ''}${fSelect('leads.source', 'All sources', listOpts('leadSources'))}${fSelect('leads.rating', 'All ratings', this.ratingOpts())}
      ${Auth.assignedOnly() ? '' : fSelect('leads.owner', 'All owners', [{ value: '__none', label: 'Unassigned' }].concat(memberOpts()))}${fSelect('leads.service', 'All services', listOpts('services'))}${Lists.all('tags').length ? fSelect('leads.tag', 'All tags', listOpts('tags')) : ''}
      ${fDate('leads.from', 'Created from')}${fDate('leads.to', 'to')}
      ${withStage ? html`<label class="chk"><input type="checkbox" data-vs="leads.open" ${f.open ? raw('checked') : ''}> <span>Open leads only</span></label>` : ''}
      ${savedFiltersBar('leads')}</div>`;
  },
  cols() {
    const canE = Auth.can('leads', 'edit');
    return [
      { key: 'code', label: 'Lead no.', render: (l) => html`<a class="code" href="#/leads/${l.code}">${l.code}</a>` },
      { key: 'name', label: 'Lead', render: (l) => html`<a href="#/leads/${l.code}"><b>${l.name}</b></a>${l.company || l.service ? html`<br><small class="muted">${[l.company, l.service ? Lists.name('services', l.service) : ''].filter(Boolean).join(' · ')}</small>` : ''}${l.clientId && DB.client(l.clientId) ? html`<br><small>${icon('clients')} <a href="#/clients/${DB.client(l.clientId).code}">${DB.client(l.clientId).code}</a></small>` : ''}` },
      { key: 'phone', label: 'Contact', get: (l) => l.phone || l.email, render: (l) => html`${l.phone || l.whatsapp || ''}${l.email ? html`<br><small class="muted">${l.email}</small>` : ''}` },
      { key: 'source', label: 'Source', get: (l) => Lists.name('leadSources', l.source), render: (l) => html`${listBadge('leadSources', l.source)}${l.campaign ? html`<br><small class="muted">${l.campaign}</small>` : ''}` },
      { key: 'stage', label: 'Stage', get: (l) => LEAD_STAGES.indexOf(this.stage(l.stage)), render: (l) => html`${this.stageBadge(l)} ${this.ratingBadge(l)}${l.stage === 'lost' && l.lostReason ? html`<br><small class="muted">${Lists.name('lostReasons', l.lostReason)}</small>` : ''}` },
      { key: 'value', label: 'Value', cls: 'num', get: (l) => this.val(l), render: (l) => (this.val(l) ? money(this.val(l)) : html`<span class="muted">—</span>`) },
      { key: 'score', label: 'Score', cls: 'num', get: (l) => this.score(l), render: (l) => this.scoreCell(l) },
      { key: 'assignedTo', label: 'Owner', get: (l) => DB.memberName(l.assignedTo), render: (l) => (l.assignedTo ? DB.memberName(l.assignedTo) : html`<span class="muted">Unassigned</span>`) },
      { key: 'followUp', label: 'Follow-up', get: (l) => (this.isOpen(l) ? l.followUp || '9999' : '9999z'), render: (l) => this.followCell(l) },
      { key: 'a', label: '', sort: false, cls: 'act', render: (l) => html`<div class="row-acts">${btn('', 'lead:call', { id: l.id, icon: 'phone', cls: 'icon-btn sm', title: 'Call' })}${btn('', 'lead:wa', { id: l.id, icon: 'wa', cls: 'icon-btn sm', title: 'WhatsApp' })}${canE ? btn('', 'lead:log', { id: l.id, icon: 'check', cls: 'icon-btn sm', title: 'Log activity' }) : ''}</div>` }
    ];
  },
  /* ---------- Views ---------- */
  tabs(rows) {
    const due = rows.filter((l) => this.isOpen(l) && l.followUp && l.followUp <= today()).length;
    return [['list', 'All leads', rows.length], ['pipeline', 'Pipeline'], ['followups', 'Follow-ups', due || undefined], ['reports', 'Reports']];
  },
  render(params) {
    if (params && params[0]) return this.detail(params[0]);
    const f = vs('leads', { tab: 'list', open: false }); const tab = ['list', 'pipeline', 'followups', 'reports'].includes(f.tab) ? f.tab : 'list';
    const mine = this.mine(); const canC = Auth.can('leads', 'create');
    const actions = html`${LeadHook.canManage() ? btn('Connect Meta / website', 'lead:connect', { icon: 'send', cls: 'ghost' }) : ''}${canC ? (License.has('csv_import') ? btn('Import CSV', 'lead:import', { icon: 'upload', cls: 'ghost' }) : License.lock('csv_import')) : ''}${Auth.can('leads', 'export') ? btn('Export', 'lead:export', { icon: 'download', cls: 'ghost' }) : ''}${canC ? btn('New lead', 'lead:new', { icon: 'plus', cls: 'primary' }) : ''}`;
    const head = pageHead('Leads', `Capture, follow up and convert enquiries into clients${Auth.assignedOnly() ? ' · your leads' : ''}`, actions);
    let body = '';
    if (tab === 'list') {
      const rows = this.filtered(f); const st = tstate('leads'); const sel = st.sel.size; const canE = Auth.can('leads', 'edit');
      body = html`${this.filterBar(f)}
        ${sel ? html`<div class="bulk card"><b>${sel} selected</b>${canE ? html`${Auth.assignedOnly() ? '' : btn('Assign to', 'lead:bulk-assign', { cls: 'sm' })}${btn('Change stage', 'lead:bulk-stage', { cls: 'sm' })}${btn('Set follow-up', 'lead:bulk-follow', { cls: 'sm' })}` : ''}${Auth.can('leads', 'export') ? btn('Export selected', 'lead:bulk-export', { cls: 'sm' }) : ''}${Auth.can('leads', 'delete') ? btn('Delete', 'lead:bulk-delete', { cls: 'sm danger' }) : ''}${btn('Clear', 'lead:bulk-clear', { cls: 'sm ghost' })}</div>` : ''}
        <div class="card p0 ld-tbl">${dataTable('leads', { rows, cols: this.cols(), selectable: true, rowCls: (l) => (this.followDue(l) !== null && this.followDue(l) < 0 ? 'ld-late' : ''), empty: emptyState(mine.length ? 'No leads match these filters' : 'No leads yet', mine.length ? 'Change or clear the filters.' : 'Add your first enquiry, or import a list from Facebook / Google / Excel (CSV).', canC ? btn('New lead', 'lead:new', { cls: 'primary', icon: 'plus' }) : '') })}</div>`;
    } else if (tab === 'pipeline') body = html`${this.filterBar(f, false)}${this.board(this.filtered(f, { noStage: true }))}`;
    else if (tab === 'followups') body = this.planner(this.filtered(Object.assign({}, f, { stage: '' }), { noStage: true }));
    else body = html`<div class="card filters">${fSelect('leads.source', 'All sources', listOpts('leadSources'))}${Auth.assignedOnly() ? '' : fSelect('leads.owner', 'All owners', [{ value: '__none', label: 'Unassigned' }].concat(memberOpts()))}${fDate('leads.from', 'Created from')}${fDate('leads.to', 'to')}</div>${this.reports(this.filtered(Object.assign({}, f, { q: '', stage: '', rating: '', service: '', tag: '' }), { noStage: true }))}`;
    return html`${head}${this.kpiBar(mine)}${tabsBar('leads', this.tabs(mine), tab)}${body}`;
  },
  board(rows) {
    const canE = Auth.can('leads', 'edit');
    return html`<div class="kanban ld-board">${LEAD_STAGES.map((s) => {
      const items = rows.filter((l) => l.stage === s.id).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      return html`<div class="kcol" data-ld-drop="${s.id}"><div class="kcol-h"><i style="background:${s.color}"></i><b>${s.name}</b><span class="cnt">${items.length}</span></div><div class="ld-colsum muted sm">${money(sum(items, (l) => this.val(l)))}</div><div class="kcol-b">${items.slice(0, 80).map((l) => html`<div class="kcard ${this.followDue(l) !== null && this.followDue(l) < 0 ? 'late' : ''}" draggable="${canE}" data-ld-drag="${l.id}">
        <div class="row-between"><a class="code" href="#/leads/${l.code}">${l.code}</a>${this.ratingBadge(l)}</div>
        <a href="#/leads/${l.code}" class="strong">${l.name}</a>${l.company ? html`<div class="muted sm">${l.company}</div>` : ''}
        <div class="row-between sm"><span>${listBadge('leadSources', l.source)}</span><b>${this.val(l) ? money(this.val(l)) : ''}</b></div>
        <div class="row-between sm"><span class="muted">${l.assignedTo ? DB.memberName(l.assignedTo).split(' ')[0] : 'Unassigned'}</span><span>${this.isOpen(l) && l.followUp ? html`<span class="${this.followDue(l) < 0 ? 'late-txt' : 'muted'}">${icon('calendar')} ${fmtDate(l.followUp)}</span>` : ''}</span></div>
        ${canE ? html`<select class="inp sm only-m" data-act-change="lead:stage" data-id="${l.id}" aria-label="Move to">${LEAD_STAGES.map((x) => html`<option value="${x.id}" ${x.id === l.stage ? raw('selected') : ''}>${x.name}</option>`)}</select>` : ''}</div>`)}${items.length > 80 ? html`<p class="muted sm">+${items.length - 80} more (use filters)</p>` : ''}</div></div>`;
    })}</div><p class="muted sm">Drag a card to another column to change its stage. Dropping on <b>Lost</b> asks for a reason; <b>Won</b> offers to create the client.</p>`;
  },
  planner(rows) {
    const open = rows.filter((l) => this.isOpen(l)); const t0 = today();
    const groups = [
      ['Overdue', open.filter((l) => l.followUp && l.followUp < t0).sort((a, b) => a.followUp.localeCompare(b.followUp)), 'red'],
      ['Today', open.filter((l) => l.followUp === t0), 'amber'],
      ['Next 7 days', open.filter((l) => l.followUp > t0 && daysBetween(t0, l.followUp) <= 7).sort((a, b) => a.followUp.localeCompare(b.followUp)), 'blue'],
      ['Later', open.filter((l) => l.followUp && daysBetween(t0, l.followUp) > 7).sort((a, b) => a.followUp.localeCompare(b.followUp)), 'grey'],
      ['No follow-up planned', open.filter((l) => !l.followUp).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), 'grey']
    ];
    const canE = Auth.can('leads', 'edit');
    const item = (l) => html`<li class="ld-fu"><div class="ld-fu-m"><a href="#/leads/${l.code}"><b>${l.name}</b></a> <span class="code">${l.code}</span>${l.company ? html` <span class="muted sm">· ${l.company}</span>` : ''}<br>
      <small class="muted">${this.stage(l.stage).name} · ${Lists.name('leadSources', l.source)} · ${l.assignedTo ? DB.memberName(l.assignedTo) : 'Unassigned'}${l.followUp ? ' · ' + fmtDate(l.followUp) : ''}${l.followNote ? ' — ' + l.followNote : ''}</small></div>
      <div class="row-acts">${this.ratingBadge(l)}${btn('', 'lead:call', { id: l.id, icon: 'phone', cls: 'icon-btn sm', title: 'Call' })}${btn('', 'lead:wa', { id: l.id, icon: 'wa', cls: 'icon-btn sm', title: 'WhatsApp' })}${canE ? btn('Log activity', 'lead:log', { id: l.id, cls: 'sm primary' }) : ''}${canE ? btn('Reschedule', 'lead:follow', { id: l.id, cls: 'sm ghost' }) : ''}</div></li>`;
    if (!open.length) return emptyState('No open leads', 'Follow-ups of open leads show here.');
    return html`<div class="ld-plan">${groups.filter(([, items]) => items.length).map(([label, items, tone]) => html`<div class="card"><div class="card-h"><h3>${label}</h3>${badge(String(items.length), tone)}</div><ul class="ld-fus">${items.slice(0, 100).map(item)}</ul>${items.length > 100 ? html`<p class="muted sm">+${items.length - 100} more</p>` : ''}</div>`)}</div>`;
  },
  reports(rows) {
    if (!rows.length) return emptyState('No leads to report on', 'Reports fill in as you add leads.');
    const pct = (a, b) => (b ? Math.round(a * 100 / b) : 0);
    const funnel = LEAD_STAGES.map((s) => { const it = rows.filter((l) => l.stage === s.id); return { label: s.name, value: it.length, sub: money(sum(it, (l) => this.val(l))), color: s.color }; });
    const srcs = Lists.all('leadSources').map((x) => ({ x, it: rows.filter((l) => l.source === x.id) })).filter((r) => r.it.length);
    const other = rows.filter((l) => !Lists.get('leadSources', l.source)); if (other.length) srcs.push({ x: { name: 'Not set', color: '#94a3b8' }, it: other });
    const stat = (it) => { const w = it.filter((l) => l.stage === 'won'); const ls = it.filter((l) => l.stage === 'lost'); return { n: it.length, open: it.filter((l) => this.isOpen(l)).length, won: w.length, lost: ls.length, conv: pct(w.length, w.length + ls.length), wonV: sum(w, (l) => this.val(l)), pipe: sum(it.filter((l) => this.isOpen(l)), (l) => this.val(l)) }; };
    const srcRows = srcs.map((r) => Object.assign({ id: r.x.id || 'none', name: r.x.name, color: r.x.color }, stat(r.it))).sort((a, b) => b.n - a.n);
    const owners = groupBy(rows, (l) => l.assignedTo || ''); const ownRows = Object.entries(owners).map(([id, it]) => Object.assign({ id: id || 'none', name: id ? DB.memberName(id) : 'Unassigned' }, stat(it))).sort((a, b) => b.n - a.n);
    const months = []; for (let i = 5; i >= 0; i--) months.push(monthKey(addMonths(today().slice(0, 7) + '-01', -i)));
    const trend = months.map((m) => ({ label: monthLabel(m), value: rows.filter((l) => monthKey(l.createdAt) === m).length, tip: `${monthLabel(m)}: ${rows.filter((l) => monthKey(l.createdAt) === m).length} new, ${rows.filter((l) => l.stage === 'won' && monthKey(l.wonAt || l.stageAt) === m).length} won` }));
    const lost = rows.filter((l) => l.stage === 'lost'); const reasons = Object.entries(groupBy(lost, (l) => l.lostReason || '')).map(([id, it]) => ({ label: id ? Lists.name('lostReasons', id) : 'Not given', value: it.length })).sort((a, b) => b.value - a.value);
    const tbl = (key, data, first) => dataTable(key, { rows: data, cols: [
      { key: 'name', label: first, render: (r) => html`${r.color ? html`<i class="ld-dot" style="background:${r.color}"></i>` : ''}<b>${r.name}</b>` },
      { key: 'n', label: 'Leads', cls: 'num' }, { key: 'open', label: 'Open', cls: 'num' }, { key: 'won', label: 'Won', cls: 'num' }, { key: 'lost', label: 'Lost', cls: 'num' },
      { key: 'conv', label: 'Conversion', cls: 'num', render: (r) => `${r.conv}%` }, { key: 'pipe', label: 'Open pipeline', cls: 'num', render: (r) => money(r.pipe) }, { key: 'wonV', label: 'Won value', cls: 'num', render: (r) => html`<b>${money(r.wonV)}</b>` }] });
    return html`<div class="grid2">
      <div class="card"><div class="card-h"><h3>Pipeline funnel</h3><small class="muted">Leads per stage · value</small></div>${Charts.hbars(funnel, { fmt: (v) => `${v} lead${v === 1 ? '' : 's'}` })}</div>
      <div class="card"><div class="card-h"><h3>Leads by source</h3></div>${Charts.donut(srcRows.map((r) => ({ label: r.name, value: r.n, color: r.color || '#94a3b8' })), { center: String(rows.length), sub: 'leads' })}</div></div>
      <div class="grid2"><div class="card"><div class="card-h"><h3>New leads per month</h3></div>${Charts.bars(trend, { h: 220 })}</div>
      <div class="card"><div class="card-h"><h3>Why leads were lost</h3><small class="muted">${lost.length} lost</small></div>${Charts.hbars(reasons)}</div></div>
      <div class="card p0"><div class="card-h ld-pad"><h3>Source performance</h3><small class="muted">Which channels bring clients</small></div>${tbl('lead-src', srcRows, 'Source')}</div>
      <div class="card p0"><div class="card-h ld-pad"><h3>Owner performance</h3></div>${tbl('lead-own', ownRows, 'Owner')}</div>`;
  },
  steps(l) {
    const flow = LEAD_STAGES.filter((s) => s.id !== 'lost'); const cur = flow.findIndex((s) => s.id === l.stage); const canE = Auth.can('leads', 'edit');
    return html`<div class="ld-steps ${l.stage === 'lost' ? 'lost' : ''}">${flow.map((s, i) => html`<button type="button" class="ld-step ${i < cur ? 'done' : ''} ${i === cur ? 'on' : ''}" ${canE ? raw(`data-act="lead:step" data-id="${esc(l.id)}" data-st="${s.id}"`) : raw('disabled')} title="${canE ? 'Move to ' + s.name : s.name}">${s.name}</button>`)}${l.stage === 'lost' ? html`<span class="ld-step lostmark">Lost</span>` : ''}</div>`;
  },
  detail(code) {
    const l = this.byCode(code);
    if (!l || !this.visible(l)) return emptyState('Lead not found', 'It may have been deleted, converted elsewhere or is not visible to you.', btn('All leads', 'nav', { extra: 'data-href="#/leads"', cls: 'primary' }));
    const canE = Auth.can('leads', 'edit'); const c = l.clientId && DB.client(l.clientId); const d = this.followDue(l);
    const acts = l.activities || []; const audit = Store.s.audit.filter((a) => a.recordId === l.id).slice(0, 8);
    return html`<div class="crumbs"><a href="#/leads">Leads</a> › ${l.code}</div>
      <div class="card"><div class="row-between wrap"><div><h1>${l.name} <span class="code big">${l.code}</span></h1><p class="muted">${l.company ? html`${l.company} · ` : ''}${Lists.name('leadSources', l.source)}${l.campaign ? ` · ${l.campaign}` : ''} · ${this.stageBadge(l)} ${this.ratingBadge(l)}</p></div>
        <div class="row-acts">${btn('Call', 'lead:call', { id: l.id, icon: 'phone', cls: 'ghost' })}${btn('WhatsApp', 'lead:wa', { id: l.id, icon: 'wa', cls: 'wa' })}${btn('', 'lead:email', { id: l.id, icon: 'mail', cls: 'icon-btn', title: 'Email' })}
          ${canE ? btn('Log activity', 'lead:log', { id: l.id, icon: 'check', cls: 'primary' }) : ''}
          ${c ? btn(`Client ${c.code}`, 'nav', { icon: 'clients', cls: 'ghost', extra: `data-href="#/clients/${esc(c.code)}"` }) : (canE && Auth.can('clients', 'create') && l.stage !== 'lost' ? btn('Convert to client', 'lead:convert', { id: l.id, icon: 'clients', cls: 'ghost' }) : '')}
          ${canE && l.stage !== 'lost' && !c ? btn('Mark lost', 'lead:lost', { id: l.id, cls: 'ghost danger-txt' }) : ''}
          ${canE ? btn('', 'lead:edit', { id: l.id, icon: 'edit', cls: 'icon-btn', title: 'Edit lead' }) : ''}${Auth.can('leads', 'delete') ? btn('', 'lead:del', { id: l.id, icon: 'trash', cls: 'icon-btn danger-txt', title: 'Delete lead' }) : ''}</div></div>
        ${this.steps(l)}
        ${d !== null && d < 0 ? html`<div class="note err">Follow-up is overdue by ${-d} day${d === -1 ? '' : 's'} (${fmtDate(l.followUp)}).</div>` : ''}
        ${c ? html`<div class="note ok">Converted to client <a href="#/clients/${c.code}"><b>${c.code} · ${c.name}</b></a> on ${fmtDate(l.convertedAt)}.</div>` : ''}
        ${l.stage === 'lost' ? html`<div class="note warn">Lost${l.lostReason ? ': ' + Lists.name('lostReasons', l.lostReason) : ''}${l.lostAt ? ` on ${fmtDate(l.lostAt)}` : ''}. ${canE ? html`<a href="#" data-act="lead:step" data-id="${l.id}" data-st="contacted">Reopen this lead</a>` : ''}</div>` : ''}
        ${kv([['Phone', l.phone ? html`<a href="tel:${String(l.phone).replace(/[^\d+]/g, '')}">${l.phone}</a>` : ''], ['WhatsApp', l.whatsapp || (l.phone ? html`<span class="muted">same as phone</span>` : '')], ['Email', l.email ? html`<a href="mailto:${l.email}">${l.email}</a>` : ''], ['City / area', l.city], ['Address', l.address],
          ['Interested in', l.service ? Lists.name('services', l.service) : ''], ['Estimated value', this.val(l) ? money(this.val(l)) : ''], ['Lead score', this.scoreCell(l)], ['Owner', l.assignedTo ? DB.memberName(l.assignedTo) : 'Unassigned'], ['Branch', l.branch ? Lists.name('branches', l.branch) : ''],
          ['Next follow-up', this.followCell(l)], ['Expected close', l.closeDate ? fmtDate(l.closeDate) : ''], ['Last contact', l.lastContact ? `${fmtDateTime(l.lastContact)} (${timeAgo(l.lastContact)})` : html`<span class="muted">Not contacted yet</span>`],
          ['Tags', (l.tags || []).length ? html`${l.tags.map((t) => listBadge('tags', t))}` : ''], ['Created', `${fmtDateTime(l.createdAt)} by ${l.createdBy || '—'}`]])}
        ${l.notes ? html`<div class="desc">${l.notes}</div>` : ''}</div>
      <div class="grid2"><div class="card"><div class="card-h"><h3>Activity</h3><small class="muted">${acts.length}</small></div>
        ${canE ? html`<form class="inline-form" data-ld-note="${l.id}"><input class="inp" name="text" placeholder="Add a quick note…" aria-label="Note"><button class="btn sm primary">Add note</button></form>` : ''}
        <ul class="ld-tl">${acts.map((a) => html`<li class="t-${a.type}"><span class="ld-tl-ic">${icon((LEAD_ACTS[a.type] || LEAD_ACTS.note)[1])}</span><div><b>${(LEAD_ACTS[a.type] || LEAD_ACTS.note)[0]}</b> <small class="muted">${fmtDateTime(a.at)} · ${a.by}</small><p>${a.text}</p></div></li>`)}</ul></div>
      <div class="card"><div class="card-h"><h3>Follow-up</h3>${canE && this.isOpen(l) ? btn(l.followUp ? 'Reschedule' : 'Schedule', 'lead:follow', { id: l.id, cls: 'sm ghost', icon: 'calendar' }) : ''}</div>
        ${this.isOpen(l) ? (l.followUp ? html`<p><b>${fmtDate(l.followUp)}</b> ${d < 0 ? badge('Overdue', 'red') : d === 0 ? badge('Today', 'amber') : html`<span class="muted">in ${d} day${d === 1 ? '' : 's'}</span>`}</p>${l.followNote ? html`<p class="muted">${l.followNote}</p>` : ''}` : html`<p class="muted">No follow-up planned. Leads without a next step are easy to lose.</p>`) : html`<p class="muted">This lead is closed.</p>`}
        ${canE ? html`<label class="fld"><span>Stage</span><select class="inp" data-act-change="lead:stage" data-id="${l.id}" aria-label="Stage">${LEAD_STAGES.map((x) => html`<option value="${x.id}" ${x.id === l.stage ? raw('selected') : ''}>${x.name}</option>`)}</select></label>` : ''}
        <h3 class="mt">Change history</h3><ul class="list sm">${audit.map((a) => html`<li><b>${a.user}</b> — ${a.summary} <small class="muted">${timeAgo(a.at)}</small></li>`)}</ul></div></div>`;
  },
  mount(root, params) {
    LeadHook.pull();
    if (params && params[0]) {
      const l = this.byCode(params[0]); const nf = l && root.querySelector('[data-ld-note]');
      if (nf) nf.onsubmit = (e) => { e.preventDefault(); const v = nf.text.value.trim(); if (!v) return; Store.commit(() => { this.addAct(l, 'note', v); Rec.stamp(l); }); Auth.audit('edit', 'leads', `Note added to ${l.code}`, { recordId: l.id }); };
      return;
    }
    let dragId = null;
    $$('[data-ld-drag]', root).forEach((c) => {
      c.addEventListener('dragstart', (e) => { dragId = c.dataset.ldDrag; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      c.addEventListener('dragend', () => c.classList.remove('dragging'));
    });
    $$('[data-ld-drop]', root).forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', () => col.classList.remove('over'));
      col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('over'); const l = this.get(dragId || e.dataTransfer.getData('text/plain')); dragId = null; if (l && Auth.can('leads', 'edit')) this.setStage(l, col.dataset.ldDrop); });
    });
  },
  /* ---------- Export / import ---------- */
  exportRows(rows) {
    const H = ['Lead No', 'Name', 'Company', 'Phone', 'WhatsApp', 'Email', 'City', 'Address', 'Source', 'Campaign', 'Interested In', 'Value', 'Stage', 'Rating', 'Score', 'Owner', 'Branch', 'Next Follow-up', 'Expected Close', 'Lost Reason', 'Client', 'Tags', 'Notes', 'Last Contact', 'Created'];
    return [H, rows.map((l) => [l.code, l.name, l.company, l.phone, l.whatsapp, l.email, l.city, l.address, Lists.name('leadSources', l.source), l.campaign, l.service ? Lists.name('services', l.service) : '', this.val(l) || '', this.stage(l.stage).name, (this.rating(l.rating) || {}).name || '', this.score(l), l.assignedTo ? DB.memberName(l.assignedTo) : '', l.branch ? Lists.name('branches', l.branch) : '', l.followUp, l.closeDate, l.lostReason ? Lists.name('lostReasons', l.lostReason) : '', l.clientId ? (DB.client(l.clientId) || {}).code || '' : '', (l.tags || []).map((t) => Lists.name('tags', t)).join('; '), l.notes, l.lastContact ? fmtDateTime(l.lastContact) : '', fmtDate(l.createdAt)])];
  },
  importTargets: [['name', 'Name *'], ['company', 'Company'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['city', 'City'], ['address', 'Address'], ['source', 'Source'], ['campaign', 'Campaign'], ['service', 'Interested In'], ['value', 'Value'], ['stage', 'Stage'], ['rating', 'Rating'], ['assignedTo', 'Owner'], ['followUp', 'Next Follow-up'], ['notes', 'Notes']],
  toDate(v) { v = String(v || '').trim(); if (!v) return ''; if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10); const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); if (m) return `${m[3]}-${pad(m[2], 2)}-${pad(m[1], 2)}`; const d = new Date(v); return isNaN(d) ? '' : d.toISOString().slice(0, 10); },
  importLead(o, newSources) {
    const byName = (arr, v) => { const n = String(v || '').trim().toLowerCase(); const x = arr.find((s) => s.name.toLowerCase() === n || s.id === n); return x ? x.id : ''; };
    let source = Lists.idByName('leadSources', o.source);
    if (!source && o.source) { const k = o.source.trim().toLowerCase(); source = newSources[k] || (newSources[k] = uid('ls')); }
    if (!source) source = Lists.idByName('leadSources', 'Other') || (Lists.all('leadSources')[0] || {}).id || '';
    const team = Auth.team(); const owner = o.assignedTo ? (team.find((m) => m.name.toLowerCase() === o.assignedTo.trim().toLowerCase() || (m.code && m.code.toLowerCase() === o.assignedTo.trim().toLowerCase())) || {}).id || '' : '';
    return {
      name: o.name, company: o.company || '', phone: o.phone || '', whatsapp: o.whatsapp || '', email: (o.email || '').toLowerCase(), city: o.city || '', address: o.address || '',
      source, campaign: o.campaign || '', service: Lists.idByName('services', o.service), value: Number(String(o.value || '').replace(/[^\d.]/g, '')) || '',
      stage: byName(LEAD_STAGES, o.stage) || 'new', rating: byName(LEAD_RATINGS, o.rating) || 'warm', assignedTo: Auth.assignedOnly() ? Auth.memberId() : owner,
      followUp: this.toDate(o.followUp), notes: o.notes || '', tags: [], branch: UIState.branch || ''
    };
  }
};

/* ---------- Numbering: LD-0001 ---------- */
const _ldNext = Store.next;
Store.next = function (kind) {
  if (kind !== 'lead') return _ldNext.apply(this, arguments);
  this.s.counters.lead = (this.s.counters.lead || 0) + 1;
  return ((this.s.settings.prefixes || {}).lead ?? 'LD-') + pad(this.s.counters.lead, 4);
};

/* ---------- Actions ---------- */
const ldOf = (a) => Leads.get(a.dataset.id);
const selLeads = () => Array.from(tstate('leads').sel).map((id) => Leads.get(id)).filter((l) => l && Leads.visible(l));
act('lead:new', () => Leads.open());
act('lead:edit', (a) => { const l = ldOf(a); if (l) Leads.open(l); });
act('lead:del', (a) => { const l = ldOf(a); if (l) Leads.del(l); });
act('lead:log', (a) => { const l = ldOf(a); if (l) Leads.logActivity(l); });
act('lead:follow', (a) => { const l = ldOf(a); if (l) Leads.schedule(l); });
act('lead:call', (a) => { const l = ldOf(a); if (l) Leads.contact(l, 'call'); });
act('lead:wa', (a) => { const l = ldOf(a); if (l) Leads.contact(l, 'whatsapp'); });
act('lead:email', (a) => { const l = ldOf(a); if (l) Leads.contact(l, 'email'); });
act('lead:convert', (a) => { const l = ldOf(a); if (l) Leads.convert(l); });
act('lead:lost', (a) => { const l = ldOf(a); if (l) Leads.markLost(l); });
act('lead:stage', (a) => { const l = ldOf(a); if (l && Auth.can('leads', 'edit')) { const v = a.value; if (v === 'lost') a.value = l.stage; Leads.setStage(l, v); } });
act('lead:step', (a, e) => { if (e) e.preventDefault(); const l = ldOf(a); if (l && Auth.can('leads', 'edit')) Leads.setStage(l, a.dataset.st); });
act('lead:export', () => { const f = vs('leads'); const [H, R] = Leads.exportRows(Leads.filtered(f, { noStage: f.tab !== 'list' })); downloadFile(`leads-${today()}.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'leads', `Exported ${R.length} leads (CSV)`); });
act('lead:bulk-export', () => { const [H, R] = Leads.exportRows(selLeads()); downloadFile(`leads-selected-${today()}.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'leads', `Exported ${R.length} selected leads`); });
act('lead:bulk-clear', () => { tstate('leads').sel.clear(); Router.refresh(); });
act('lead:bulk-assign', () => {
  const ls = selLeads(); if (!ls.length) return;
  formModal({ title: `Assign ${ls.length} lead(s)`, submit: 'Assign', fields: [{ name: 'to', label: 'Lead owner', type: 'select', options: memberOpts, required: true }], onSubmit: (v) => {
    Store.commit(() => ls.forEach((l) => { if (l.assignedTo !== v.to) { l.assignedTo = v.to; Leads.addAct(l, 'note', `Owner changed to ${DB.memberName(v.to)}`); Rec.stamp(l); } }));
    Auth.audit('edit', 'leads', `${ls.length} leads assigned to ${DB.memberName(v.to)}`);
    Notify.toMember(v.to, 'assignment', `${ls.length} lead(s) assigned to you`, ls.slice(0, 5).map((l) => l.code).join(', ') + (ls.length > 5 ? '…' : ''), '#/leads');
    tstate('leads').sel.clear(); toast(`${ls.length} lead(s) assigned`);
  } });
});
act('lead:bulk-stage', () => {
  const ls = selLeads(); if (!ls.length) return;
  formModal({ title: `Change stage of ${ls.length} lead(s)`, submit: 'Change stage', fields: [{ name: 'st', label: 'New stage', type: 'select', options: LEAD_STAGES.map((s) => ({ value: s.id, label: s.name })), required: true }, { name: 'lostReason', label: 'Lost reason (when moving to Lost)', type: 'select', list: 'lostReasons' }],
    onSubmit: (v) => {
      if (v.st === 'lost' && !v.lostReason) return { lostReason: 'Choose why these leads were lost' };
      Store.commit(() => ls.forEach((l) => { if (l.stage === v.st) return; const old = l.stage; l.stage = v.st; l.stageAt = new Date().toISOString(); if (v.st === 'won') l.wonAt = l.stageAt; if (v.st === 'lost') { l.lostReason = v.lostReason; l.lostAt = l.stageAt; l.followUp = ''; } else if (!Leads.stage(v.st).closed) l.lostReason = ''; Leads.addAct(l, 'stage', `Stage changed: ${Leads.stage(old).name} → ${Leads.stage(v.st).name}${v.st === 'lost' ? ' (' + Lists.name('lostReasons', v.lostReason) + ')' : ''}`); Rec.stamp(l); }));
      Auth.audit('edit', 'leads', `${ls.length} leads moved to ${Leads.stage(v.st).name}`); tstate('leads').sel.clear(); toast(`${ls.length} lead(s) moved to ${Leads.stage(v.st).name}`);
    } });
});
act('lead:bulk-follow', () => {
  const ls = selLeads().filter((l) => Leads.isOpen(l)); if (!ls.length) return toast('Only open leads can have a follow-up.', 'warn');
  formModal({ title: `Follow-up for ${ls.length} lead(s)`, submit: 'Schedule', fields: [{ name: 'date', label: 'Follow-up date', type: 'date', required: true }, { name: 'note', label: 'What to do', type: 'text' }], values: { date: addDays(today(), 1) }, onSubmit: (v) => {
    Store.commit(() => ls.forEach((l) => { l.followUp = v.date; l.followNote = v.note; Leads.addAct(l, 'followup', `Follow-up set for ${fmtDate(v.date)}${v.note ? ' — ' + v.note : ''}`); Rec.stamp(l); }));
    Auth.audit('edit', 'leads', `Follow-up ${fmtDate(v.date)} set for ${ls.length} leads`); tstate('leads').sel.clear(); toast('Follow-ups scheduled');
  } });
});
act('lead:bulk-delete', async () => {
  const ls = selLeads(); if (!ls.length) return;
  if (!(await confirmDlg(html`Delete <b>${ls.length}</b> lead(s)?<br><small class="muted">They go to the Recycle Bin and can be restored.</small>`, { danger: true, ok: 'Delete' }))) return;
  const es = ls.map((l) => Bin.entry('leads', l, `Lead ${l.code} ${l.name}`, 'leads'));
  Store.commit((s) => { const ids = new Set(ls.map((l) => l.id)); s.leads = s.leads.filter((l) => !ids.has(l.id)); es.forEach((e) => Bin.add(e)); });
  Auth.audit('delete', 'leads', `Deleted ${ls.length} leads (moved to the Recycle Bin)`);
  tstate('leads').sel.clear();
  toast(`${ls.length} lead(s) moved to the Recycle Bin`, 'ok', { timeout: 6000, undo: async () => { for (const e of es) await Bin.restore(e, { undo: true, quiet: true }); toast('Leads restored'); } });
});
act('lead:import-tpl', () => {
  downloadFile('leads-import-template.csv', toCSV(Leads.importTargets.map(([, h]) => h.replace(' *', '')), [['Ahmed Khan', 'Khan Traders', '0300 1234567', '', 'ahmed@example.com', 'Lahore', '', 'Facebook', 'Tax season ad', '', '25000', 'New', 'Hot', '', '', 'Needs monthly bookkeeping']]), 'text/csv');
});
act('lead:import', () => {
  if (!License.need('csv_import') || !Auth.can('leads', 'create')) return;
  const targets = Leads.importTargets;
  Modal.open({
    title: 'Import leads from CSV', size: 'lg',
    body: html`<div data-step1><p>Choose a CSV file (Excel → Save as CSV, Facebook / Google lead export, etc.). The first row must contain column headers.</p><input type="file" accept=".csv,text/csv" data-file><p class="help">New sources in the file are added to Settings › Master Lists › Lead Sources. Rows whose phone or email already exists as a lead or client are skipped.</p>${btn('Download template', 'lead:import-tpl', { cls: 'sm ghost', icon: 'download' })}</div><div data-step2 hidden></div>`,
    foot: html`<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-go disabled>Import</button>`,
    onMount: (el, m) => {
      let rows = [], head = [], map = {}, plan = { ok: [], dup: 0, bad: 0 };
      const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
      const alias = { name: ['name', 'fullname', 'leadname', 'contactname', 'contact', 'customername'], company: ['company', 'companyname', 'business', 'businessname', 'organization'], phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'cell', 'contactnumber'], whatsapp: ['whatsapp', 'whatsappnumber'], email: ['email', 'emailaddress'], city: ['city', 'area', 'location'], address: ['address'], source: ['source', 'leadsource', 'platform', 'channel'], campaign: ['campaign', 'campaignname', 'adname', 'ad', 'referredby'], service: ['service', 'interestedin', 'interest', 'product'], value: ['value', 'amount', 'budget', 'estimatedvalue', 'dealvalue'], stage: ['stage', 'status'], rating: ['rating', 'temperature', 'priority'], assignedTo: ['owner', 'assignedto', 'leadowner', 'salesperson'], followUp: ['nextfollowup', 'followup', 'followupdate'], notes: ['notes', 'note', 'requirement', 'message', 'comments', 'remarks'] };
      const build = () => {
        const seenP = new Set(), seenE = new Set(); plan = { ok: [], dup: 0, bad: 0 };
        rows.forEach((r) => {
          const o = {}; Object.entries(map).forEach(([k, i]) => { if (i !== '') o[k] = String(r[+i] || '').trim(); });
          if (!o.name && o.company) o.name = o.company;
          if (!o.name || (!o.phone && !o.email && !o.whatsapp)) { plan.bad++; return; }
          const p = Leads.normPhone(o.phone || o.whatsapp); const e = Leads.normMail(o.email);
          if ((p && seenP.has(p)) || (e && seenE.has(e)) || Leads.dups(o).length) { plan.dup++; return; }
          if (p) seenP.add(p); if (e) seenE.add(e); plan.ok.push(o);
        });
        const s2 = el.querySelector('[data-step2]');
        s2.innerHTML = String(html`<h4>Match the columns</h4><div class="form-grid">${targets.map(([k, lbl]) => html`<label class="fld"><span>${lbl}</span><select data-map="${k}"><option value="">— Skip —</option>${head.map((h, i) => html`<option value="${i}" ${String(map[k]) === String(i) ? raw('selected') : ''}>${h}</option>`)}</select></label>`)}</div>
          <div class="note ${plan.ok.length ? 'ok' : 'warn'}"><b>${plan.ok.length}</b> lead(s) will be imported${plan.dup ? html` · <b>${plan.dup}</b> duplicate(s) skipped` : ''}${plan.bad ? html` · <b>${plan.bad}</b> row(s) without a name or phone / email skipped` : ''}.</div>`);
        s2.hidden = false; el.querySelector('[data-go]').disabled = !plan.ok.length;
        $$('[data-map]', s2).forEach((s) => { s.onchange = () => { map[s.dataset.map] = s.value; build(); }; });
      };
      el.querySelector('[data-file]').onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return;
        const all = parseCSV(await file.text()); if (all.length < 2) { toast('The file has no data rows.', 'warn'); return; }
        if (all.length > 5001) { toast('Import up to 5,000 rows at a time.', 'warn'); return; }
        head = all[0].map((h) => h.trim()); rows = all.slice(1); map = {};
        targets.forEach(([k]) => { const i = head.findIndex((h) => (alias[k] || [k]).includes(norm(h))); map[k] = i >= 0 ? String(i) : ''; });
        build();
      };
      el.querySelector('[data-go]').onclick = () => {
        if (!plan.ok.length) return; const newSources = {}; const recs = plan.ok.map((o) => Leads.importLead(o, newSources));
        Store.commit((s) => {
          Object.entries(newSources).forEach(([name, id]) => { const orig = plan.ok.find((o) => String(o.source || '').trim().toLowerCase() === name); s.lists.leadSources.push({ id, name: orig ? orig.source.trim() : name, color: '#94a3b8' }); });
          recs.forEach((v) => { const rec = Rec.stamp(Object.assign({ id: uid('ld'), activities: [], clientId: '' }, v), true); rec.code = Store.next('lead'); rec.stageAt = rec.createdAt; Leads.addAct(rec, 'created', 'Lead imported from CSV'); s.leads.unshift(rec); });
        });
        Auth.audit('create', 'leads', `Imported ${recs.length} leads from CSV${plan.dup ? ` (${plan.dup} duplicates skipped)` : ''}`);
        toast(`${recs.length} lead(s) imported`); m.close();
      };
    }
  });
});

/* ---------- Plug into the app ---------- */
if (!ICONS.leads) ICONS.leads = 'M15 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z';
if (!MODULES.some(([m]) => m === 'leads')) { const i = MODULES.findIndex(([m]) => m === 'clients'); MODULES.splice(i < 0 ? MODULES.length : i + 1, 0, ['leads', 'Leads']); }
if (typeof BIN_TYPES !== 'undefined') BIN_TYPES.leads = { label: 'Lead', module: 'leads', name: (x) => `${x.code || ''} · ${x.name || ''}`, sub: (x) => [x.company, x.phone || x.email, LEAD_STAGES.some((s) => s.id === x.stage) ? Leads.stage(x.stage).name : ''].filter(Boolean).join(' · '), link: (x) => '#/leads/' + x.code, code: 'lead' };
Views.leads = { perm: 'leads', render: (p) => Leads.render(p), mount: (root, p) => Leads.mount(root, p), onNew() { if (Auth.can('leads', 'create')) Leads.open(); } };
const _ldNav = Router.nav;
Router.nav = function () {
  const items = _ldNav.apply(this, arguments);
  if (Auth.can('leads') && !items.some((x) => x.mod === 'leads')) { let i = items.findIndex((x) => x.mod === 'clients'); i = i < 0 ? 1 : i + 1; items.splice(i, 0, { mod: 'leads', label: 'Leads', ic: 'leads', href: '#/leads' }); }
  return items;
};
/* Once per company: each role gets the same Leads rights it has for Clients. */
function leadSeedPerms() {
  const s = Store.s; if (!s || !s.roles || !s.settings) return; Leads.ensure(); if (s.settings.leadPermsSeeded) return;
  s.roles.forEach((r) => { if (r.all) return; r.perms = r.perms || {}; if (r.perms.leads) return; const c = r.perms.clients || {}; r.perms.leads = { view: !!c.view, create: !!c.create, edit: !!c.edit, delete: !!c.delete, export: !!c.export }; });
  s.settings.leadPermsSeeded = true; Store.saveNow();
}
const _ldEnter = App.enter;
App.enter = function () { leadSeedPerms(); return _ldEnter.apply(this, arguments); };
/* Reminders: my follow-ups due today or overdue. */
const _ldGen = Notify.generate;
Notify.generate = function () {
  const r = _ldGen.apply(this, arguments);
  if (!Auth.user || !Auth.can('leads') || !Array.isArray(Store.s.leads)) return r;
  const me = Auth.user.id; const mid = Auth.memberId(); const un = Auth.user.username; const t0 = today(); let added = 0;
  Leads.mine().filter((l) => Leads.isOpen(l) && l.followUp && l.followUp <= t0 && ((mid && l.assignedTo === mid) || (!l.assignedTo && l.createdBy === un))).forEach((l) => {
    if (this.push(me, 'followup', `Lead follow-up ${l.followUp < t0 ? 'overdue' : 'today'}: ${l.code}`, `${Leads.title(l)}${l.followNote ? ' — ' + l.followNote : ''}`, '#/leads/' + l.code, `lead:${l.id}:${l.followUp}`)) added++;
  });
  if (added) { Store.scheduleSave(); App.renderChrome(); }
  return r;
};
/* Ctrl+K finds leads. */
const _ldSearch = Palette.search;
Palette.search = function (q) {
  const out = _ldSearch.apply(this, arguments); if (!q || !Auth.can('leads') || !Array.isArray(Store.s.leads)) return out;
  Leads.mine().filter((l) => textMatch(q, l.code, l.name, l.company, l.phone, l.whatsapp, l.email)).slice(0, 6).forEach((l) => out.push({ kind: 'Lead', title: `${l.code} · ${l.name}`, sub: [l.company, Leads.stage(l.stage).name, l.phone || l.email].filter(Boolean).join(' · '), href: '#/leads/' + l.code }));
  return out;
};

/* ---------- Online leads: Meta Lead Ads (via Make.com / Zapier), website forms, any tool ----------
   Leads are sent to /api/lead-hook and wait in the company's lead inbox on the server. While the CRM is open
   it collects them every minute, adds them as leads (or adds an activity to the same person's open lead),
   and clears them from the inbox only after the Leads list with them has been saved to the cloud. */
const LeadHook = {
  busy: false, last: 0, info: null,
  ready() { return typeof Cloud !== 'undefined' && Cloud.linked() && !!Auth.user && !!Store.s && Array.isArray(Store.s.users); },
  synced() { return !Store.saveTimer && !Cloud.timer && !Cloud.busy && Cloud.status === 'ok'; },
  canManage() { return Auth.can('settings', 'edit') && Auth.can('leads', 'create'); },
  /* Vercel preview / branch addresses (*.vercel.app) may ask for a Vercel login, so the link always uses the main address there. */
  MAIN: 'https://crm-teal-seven.vercel.app',
  base() { return /\.vercel\.app$/i.test(location.hostname) ? this.MAIN : location.origin; },
  url(i) { return `${this.base()}/api/lead-hook?w=${encodeURIComponent(i.ws)}&k=${encodeURIComponent(i.key)}`; },
  cfg() { return Store.s.settings.leadHook || {}; },
  sourceFor(it, s) {
    let name = String(it.source || '').trim();
    if (!name) { const p = String(it.platform || '').toLowerCase(); name = /ig|insta/.test(p) ? 'Instagram' : /fb|face|meta|messenger/.test(p) || it.form || it.ad || it.campaign ? 'Facebook' : 'Website'; }
    let id = Lists.idByName('leadSources', name);
    if (!id) { id = uid('ls'); s.lists.leadSources.push({ id, name: name.slice(0, 60), color: '#94a3b8' }); }
    return id;
  },
  findOpen(it) {
    const ph = [it.phone, it.whatsapp].map((x) => Leads.normPhone(x)).filter(Boolean); const em = Leads.normMail(it.email);
    return Leads.all().find((l) => Leads.isOpen(l) && ([l.phone, l.whatsapp].some((x) => { const n = Leads.normPhone(x); return n && ph.includes(n); }) || (em && Leads.normMail(l.email) === em)));
  },
  seen() {
    const ids = new Set();
    const add = (l) => { if (!l) return; if (l.extId) ids.add(l.extId); (l.extIds || []).forEach((x) => ids.add(x)); };
    Leads.all().forEach(add); (Store.s.trash || []).forEach((e) => { if (e.coll === 'leads') add(e.item); });
    return ids;
  },
  async pull(force) {
    if (!this.ready() || this.busy) return 0;
    if (!force && Date.now() - this.last < 25000) return 0;
    this.busy = true; this.last = Date.now();
    try {
      const j = await Cloud.call({ action: 'lead_inbox', token: Cloud.st.token }); const items = (j && j.items) || [];
      if (!items.length) return 0;
      Leads.ensure();
      const seen = this.seen(); const done = items.filter((it) => seen.has(it.iid)); const fresh = items.filter((it) => !seen.has(it.iid));
      if (done.length && this.synced()) { try { await Cloud.call({ action: 'lead_ack', token: Cloud.st.token, ids: done.map((it) => it.iid) }); } catch (e) { /* next time */ } }
      if (!fresh.length || (License.readOnly && License.readOnly())) return 0;
      const cfg = this.cfg(); const owner = cfg.owner && DB.member(cfg.owner) ? cfg.owner : ''; const made = []; let again = 0;
      Store.commit((s) => fresh.forEach((it) => {
        const via = [it.form ? `form "${it.form}"` : '', it.ad ? `ad "${it.ad}"` : '', it.campaign && it.campaign !== it.form ? `campaign "${it.campaign}"` : ''].filter(Boolean).join(', ');
        const src = this.sourceFor(it, s); const srcName = Lists.name('leadSources', src);
        const old = this.findOpen(it);
        if (old) {
          old.extIds = (old.extIds || []).concat(it.iid).slice(-50);
          Leads.addAct(old, 'note', `Enquired again online (${srcName}${via ? ', ' + via : ''})${it.notes ? ':\n' + it.notes : ''}`);
          if (!old.followUp || old.followUp > today()) old.followUp = today();
          Rec.stamp(old); again++; return;
        }
        const cl = Store.s.clients.find((c) => { const p = [Leads.normPhone(it.phone), Leads.normPhone(it.whatsapp)].filter(Boolean); return [c.mobile, c.whatsapp].some((x) => Leads.normPhone(x) && p.includes(Leads.normPhone(x))) || (it.email && Leads.normMail(c.email) === Leads.normMail(it.email)); });
        const rec = Rec.stamp({ id: uid('ld'), activities: [], clientId: '', tags: [], extId: it.iid, name: it.name, company: it.company || '', phone: it.phone || '', whatsapp: it.whatsapp || '', email: String(it.email || '').toLowerCase(), city: it.city || '',
          address: '', source: src, campaign: it.campaign || it.form || it.ad || '', service: Lists.idByName('services', it.service) || '', value: Number(String(it.value || '').replace(/[^\d.]/g, '')) || '',
          stage: 'new', rating: cfg.rating || 'warm', assignedTo: owner, branch: '', followUp: today(), closeDate: '', notes: [it.service && !Lists.idByName('services', it.service) ? 'Interested in: ' + it.service : '', it.notes || ''].filter(Boolean).join('\n') }, true);
        rec.createdBy = 'online'; rec.code = Store.next('lead'); rec.stageAt = rec.createdAt;
        Leads.addAct(rec, 'created', `Lead received online (${srcName}${via ? ', ' + via : ''})${cl ? ` — already a client: ${cl.code} · ${cl.name}` : ''}`);
        s.leads.unshift(rec); made.push(rec);
      }));
      if (made.length || again) Auth.audit('create', 'leads', `Online leads received: ${made.length} new${again ? `, ${again} repeat enquiries added to existing leads` : ''}`);
      made.forEach((l) => { if (l.assignedTo) Notify.toMember(l.assignedTo, 'assignment', 'New online lead', `${l.code} · ${Leads.title(l)} (${Lists.name('leadSources', l.source)})`, '#/leads/' + l.code); });
      if (made.length) toast(made.length === 1 ? `New lead received: ${made[0].code} · ${made[0].name}` : `${made.length} new leads received online`, 'ok', { timeout: 7000 });
      else if (again) toast(`${again} repeat enquiry added to an existing lead`, 'info');
      return made.length;
    } catch (e) { return 0; } finally { this.busy = false; }
  },
  async open() {
    if (!this.canManage()) return toast('Only an administrator can connect lead sources.', 'warn');
    if (!this.ready()) return toast('Online leads work when the CRM is connected to the cloud (company sign-in).', 'warn');
    let i; try { i = await Cloud.call({ action: 'lead_hook', token: Cloud.st.token }); } catch (e) { return toast('Could not load the lead link right now. Check the internet and try again.', 'warn'); }
    const cfg = this.cfg(); const link = this.url(i);
    Modal.open({
      title: 'Connect Meta (Facebook / Instagram) leads & website forms', size: 'lg',
      body: html`<p class="muted">Leads from your Facebook / Instagram lead forms, website or any other tool come straight into <b>Leads</b>. Send them to this private link:</p>
        <label class="fld"><span>Your company's lead link (keep it private)</span><div class="ld-link"><input class="inp" readonly value="${link}" data-link aria-label="Lead link"><button type="button" class="btn primary" data-copy>${icon('copy')}<span>Copy</span></button></div></label>
        <div class="form-grid"><label class="fld"><span>Give new online leads to</span><select class="inp" data-owner><option value="">Unassigned</option>${memberOpts().map((o) => html`<option value="${o.value}" ${o.value === cfg.owner ? raw('selected') : ''}>${o.label}</option>`)}</select></label>
          <label class="fld"><span>Rating for new online leads</span><select class="inp" data-rating>${LEAD_RATINGS.map((r) => html`<option value="${r.id}" ${(cfg.rating || 'warm') === r.id ? raw('selected') : ''}>${r.name}</option>`)}</select></label></div>
        <div class="note ok"><b>Meta lead ads in 4 steps (free Make.com account):</b><ol class="ld-steps-list"><li>In Make.com create a scenario. First module: <b>Facebook Lead Ads › Watch New Leads</b>, connect your Facebook account, choose your Page and form.</li><li>Add module <b>HTTP › Make a request</b>. URL: paste the link above. Method: <b>POST</b>. Body type: <b>Application/x-www-form-urlencoded</b>.</li><li>Add fields: <code>name</code>, <code>phone</code>, <code>email</code>, <code>city</code>, <code>campaign</code>, <code>form</code>, <code>platform</code> and map the matching Facebook values. Other questions can be added with any name; they go into the lead's notes.</li><li>Run once, then switch the scenario <b>ON</b>. New leads arrive here within about a minute while the CRM is open (and as soon as anyone opens it).</li></ol></div>
        <p class="help">Website form: post the fields <code>name</code>, <code>phone</code>, <code>email</code>, <code>message</code> to the same link. Add <code>&amp;source=Website</code> to the end of the link to set the source. A person who enquires again is added to their existing open lead instead of a duplicate.</p>`,
      foot: html`<button type="button" class="btn ghost danger-txt" data-reset>Change link</button><span class="grow"></span><button type="button" class="btn ghost" data-test>Send a test lead</button><button type="button" class="btn primary" data-save>Save</button>`,
      onMount: (el, m) => {
        const inp = el.querySelector('[data-link]');
        el.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(inp.value); toast('Link copied'); } catch (e) { inp.select(); document.execCommand('copy'); toast('Link copied'); } };
        const save = (quiet) => { const v = { owner: el.querySelector('[data-owner]').value, rating: el.querySelector('[data-rating]').value }; const c = this.cfg(); if (c.owner !== v.owner || (c.rating || 'warm') !== v.rating) { Store.commit((s) => { s.settings.leadHook = Object.assign({}, s.settings.leadHook, v); }); Auth.audit('edit', 'leads', `Online lead settings: owner ${v.owner ? DB.memberName(v.owner) : 'Unassigned'}, rating ${v.rating}`); } if (!quiet) toast('Saved'); };
        el.querySelector('[data-save]').onclick = () => { save(); m.close(); };
        el.querySelector('[data-test]').onclick = async (e) => {
          const b = e.currentTarget; b.disabled = true; save(true);
          try {
            const r = await fetch(inp.value, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: 'Test Lead (delete me)', phone_number: '+1 555 0100', email: 'test.lead@example.com', platform: 'fb', campaign_name: 'Test campaign', form_name: 'Test form', 'What service do you need?': 'Just testing the connection' }) });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || !j.ok) toast(j.error || 'The test did not reach the CRM.', 'err');
            else { const n = await this.pull(true); toast(n ? 'Test lead received. It is at the top of the Leads list.' : 'Test reached the server. It shows in Leads in a moment.'); }
          } catch (err) { toast('The test did not reach the CRM. Check the internet.', 'err'); }
          b.disabled = false;
        };
        el.querySelector('[data-reset]').onclick = async () => {
          if (!(await confirmDlg('Make a new lead link? The old link stops working at once, so you must paste the new link in Make.com / your website.', { danger: true, ok: 'Make new link' }))) return;
          try { const n = await Cloud.call({ action: 'lead_hook', token: Cloud.st.token, reset: true }); inp.value = this.url(n); Auth.audit('edit', 'leads', 'Online lead link changed'); toast('New link made. Copy it to Make.com / your website.'); } catch (err) { toast('Could not change the link right now.', 'err'); }
        };
      }
    });
  }
};
act('lead:connect', () => LeadHook.open());
setInterval(() => { if (!document.hidden) LeadHook.pull(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) LeadHook.pull(); });
const _ldhEnter = App.enter;
App.enter = function () { const r = _ldhEnter.apply(this, arguments); setTimeout(() => LeadHook.pull(true), 4000); return r; };
