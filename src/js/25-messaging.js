/* ==========================================================================
   25-messaging.js — Messaging: scheduled WhatsApp + e-mail messaging.
   The company links its own WhatsApp and e-mail once (Connections). Then you add
   contacts, create a task (message + contacts + date/time) and the server sends
   every contact its own personalised, formal message / professional e-mail at
   that time, one by one, without anyone pressing a button. Each task and each
   contact shows Pending / Sent / Failed.
   Data lives on the server (/api/ax), not in the synced CRM state, so the
   sender can update statuses while nobody has the CRM open.
   Message templates (Store.s.settings.axTemplates) are normal CRM settings.
   ========================================================================== */
const AX_DEFAULT_CLOSING = 'Should you require any further information, please do not hesitate to contact us.';
const AX_VARS = [['{name}', 'Full name'], ['{first_name}', 'First name'], ['{client_company}', 'Contact\'s company'], ['{task}', 'Task title'], ['{date}', 'Today\'s date'], ['{company}', 'Your company'], ['{phone}', 'Your phone'], ['{sender}', 'Your name']];
const AX_TEMPLATES = [
  { id: 'axt_doc', name: 'Document request', subject: 'Request for documents: {task}', body: 'We are writing to request the documents required to proceed with {task}.\n\nWe would be grateful if you could share them with us at your earliest convenience, so that we may complete the work within the agreed timeline.' },
  { id: 'axt_deadline', name: 'Deadline reminder', subject: 'Reminder: {task}', body: 'This is a courteous reminder that the deadline for {task} is approaching.\n\nKindly ensure that any pending information is provided in good time, so that everything can be completed and submitted without delay.' },
  { id: 'axt_payment', name: 'Payment reminder', subject: 'Payment reminder: {task}', body: 'We would like to remind you that the payment for {task} is now due.\n\nIf you have already arranged the payment, please accept our thanks and disregard this message. Otherwise, we would appreciate it if the payment could be made at your earliest convenience.' },
  { id: 'axt_thanks', name: 'Thank you for your purchase', subject: 'Thank you for choosing {company}', body: 'Thank you for choosing {company}. We sincerely appreciate your trust in our services.\n\nOur team will be in touch shortly regarding the next steps. We look forward to serving you.' },
  { id: 'axt_meeting', name: 'Meeting confirmation', subject: 'Meeting confirmation: {task}', body: 'We are pleased to confirm our meeting regarding {task}.\n\nShould the proposed time not suit you, kindly let us know and we will be happy to arrange an alternative.' },
  { id: 'axt_done', name: 'Work completed', subject: 'Completed: {task}', body: 'We are pleased to inform you that {task} has been completed successfully.\n\nThe relevant details and documents will be shared with you shortly. Thank you for your cooperation throughout the process.' },
  { id: 'axt_update', name: 'Service update', subject: 'An update regarding {task}', body: 'We would like to share an update regarding {task}.\n\nPlease review the information at your convenience and let us know if you have any questions.' },
  { id: 'axt_greet', name: 'Seasonal greetings', subject: 'Warm greetings from {company}', body: 'On behalf of everyone at {company}, we extend our warmest greetings to you and your family.\n\nThank you for your continued trust and support. We look forward to working with you in the year ahead.' }
];
const AX_STATUS = { scheduled: ['Pending', 'amber'], running: ['Sending…', 'blue'], completed: ['Completed', 'green'], cancelled: ['Cancelled', 'grey'], draft: ['Draft', 'grey'] };
const AX_REPEAT = [{ value: 'none', label: 'Does not repeat' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'quarterly', label: 'Every 3 months' }, { value: 'yearly', label: 'Every year' }];
const AX_REPEAT_SHORT = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
const AX_IMAP = { 'smtp.gmail.com': 'imap.gmail.com', 'smtp.office365.com': 'outlook.office365.com', 'smtp.zoho.com': 'imap.zoho.com', 'smtp.hostinger.com': 'imap.hostinger.com', 'smtp.mail.yahoo.com': 'imap.mail.yahoo.com' };
const AX_MAX_FILE = 3 * 1024 * 1024;
const AX_DSTATUS = { pending: ['Pending', 'amber'], sending: ['Sending', 'blue'], sent: ['Sent', 'green'], failed: ['Failed', 'red'], skipped: ['Skipped', 'grey'] };
const AX_PROVIDERS = [
  { value: 'evolution', label: 'Evolution API (free — your own server, link by QR code)' },
  { value: 'ultramsg', label: 'UltraMsg (link your WhatsApp by QR code)' },
  { value: 'greenapi', label: 'Green-API (link your WhatsApp by QR code)' },
  { value: 'meta', label: 'WhatsApp Business Cloud API (official, Meta)' },
  { value: 'custom', label: 'Other gateway (HTTP / JSON)' }
];
const AX_MAIL_PRESETS = { gmail: ['smtp.gmail.com', 465, 'ssl'], outlook: ['smtp.office365.com', 587, 'starttls'], zoho: ['smtp.zoho.com', 465, 'ssl'], hostinger: ['smtp.hostinger.com', 465, 'ssl'], yahoo: ['smtp.mail.yahoo.com', 465, 'ssl'] };

const AX = {
  API: '/api/ax',
  d: null, loading: false, err: '', last: 0, ticking: false, timer: null, inbox: null, inboxAt: 0, mailTick: 0,

  ready() { return Cloud.linked(); },
  async api(action, body = {}) {
    const r = await fetch(this.API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action, token: Cloud.st.token }, body)) });
    let j = {}; try { j = await r.json(); } catch (e) { /* non-JSON */ }
    if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; throw e; }
    return j;
  },
  sig: '', dirty: false,
  /* force: re-render even if a settings form has unsaved typing (used right after a save). */
  async load(quiet, force) {
    if (!this.ready()) return;
    // A load right after a save must not be skipped (or answered by an older background request that started before the save).
    if (this.loading) { if (!force) return; try { await this.loadP; } catch { /* ignore */ } if (this.loading) return; }
    let done; this.loadP = new Promise((r) => { done = r; });
    try { await this._load(quiet, force); } finally { done(); }
  },
  async _load(quiet, force) {
    this.loading = true; let changed = false;
    try {
      const d = await this.api('get'); this.err = ''; this.last = Date.now(); this.skew = d.now - Date.now();
      const sig = JSON.stringify([d.cfg, d.contacts, d.tasks, d.cron, d.hookLog, d.unread, d.imap]); changed = sig !== this.sig || !this.d; this.sig = sig; this.d = d;
      this.syncBrand(); this.checkEvo();
    } catch (e) { this.err = e.message; if (!quiet) toast(e.message, 'err'); changed = true; }
    this.loading = false;
    // Background refreshes never wipe what someone is typing in a settings form.
    if ((changed || force) && (force || !this.dirty) && Router.cur.name === 'messaging') { this.dirty = false; Router.refresh(); }
  },
  async run(action, body, okMsg) {
    // The form being saved is no longer "unsaved"; if someone types in another settings form while this runs, keep their typing (no forced re-render).
    this.dirty = false;
    try { const j = await this.api(action, body); this.sig = ''; await this.load(true, !this.dirty); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); if (okMsg) toast(okMsg); return j; } // the page re-renders on the next frame; say "saved" only after that
    catch (e) { toast(e.message, 'err', { timeout: 7000 }); return null; }
  },
  tasks() { return (this.d && this.d.tasks) || []; },
  contacts() { return (this.d && this.d.contacts) || []; },
  cfg() { return (this.d && this.d.cfg) || {}; },
  task(id) { return this.tasks().find((t) => t.id === id); },
  contact(id) { return this.contacts().find((c) => c.id === id); },
  groups() { return [...new Set(this.contacts().map((c) => c.group).filter(Boolean))].sort(); },
  isDue(t) { return (t.status === 'scheduled' || t.status === 'running') && Date.parse(t.scheduleAt) <= Date.now() + (this.skew || 0); },
  live(t) { return t.status === 'scheduled' || t.status === 'running'; },
  waOk() { const w = this.cfg().wa || {}; if (w.provider === 'evolution' && this.evo.state && this.evo.state !== 'open') return false; return !!(w.provider && w.enabled !== false && (w.provider === 'custom' ? w.url : w.hasToken)); },
  /* Evolution API: real link state of the phone (checked at most once a minute). */
  evo: { state: '', at: 0 },
  async checkEvo(force) {
    const w = this.cfg().wa || {};
    if (w.provider !== 'evolution' || !w.hasToken) { this.evo = { state: '', at: 0 }; return; }
    if (!force && Date.now() - this.evo.at < 60000) return;
    this.evo.at = Date.now();
    let st = ''; try { st = (await this.api('wa_state')).state; } catch (e) { st = 'error'; this.evo.err = e.message; }
    if (st !== this.evo.state) { this.evo.state = st; if (Router.cur.name === 'messaging' && !this.dirty) Router.refresh(); }
  },
  waLabel() {
    const w = this.cfg().wa || {};
    if (w.provider === 'evolution' && w.hasToken) return ({ open: ['Connected', 'green'], connecting: ['Scan the QR code', 'amber'], close: ['Phone not linked', 'amber'], missing: ['Phone not linked', 'amber'], error: ['Server not reachable', 'red'] })[this.evo.state] || ['Checking…', 'grey'];
    return this.waOk() ? ['Connected', 'green'] : ['Not connected', 'grey'];
  },
  mailOk() { const e = this.cfg().email || {}; return !!(e.host && e.fromEmail && e.enabled !== false); },
  templates() { const t = Store.s.settings.axTemplates; return Array.isArray(t) ? t : AX_TEMPLATES; },

  /* Brand for messages = CRM company profile; pushed to the server whenever it changes. */
  brand() {
    const c = Brand.company();
    return { name: c.name || '', phone: c.phone || '', email: c.email || '', website: c.website || '', address: c.address || '', dialCode: /^\d{1,4}$/.test(String(c.dialCode || '').replace(/\D/g, '')) ? String(c.dialCode).replace(/\D/g, '') : '', color: Brand.printColor(), tagline: (this.cfg().brand || {}).tagline || '' };
  },
  syncBrand() {
    if (!Auth.user || !Auth.can('messaging', 'edit')) return;
    const want = this.brand(); const have = this.cfg().brand || {};
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const diff = ['name', 'phone', 'email', 'website', 'address', 'dialCode', 'color'].some((k) => String(have[k] || '') !== String(want[k] || ''));
    const patch = {};
    if (diff) patch.brand = want;
    if (!this.cfg().tz && tz) patch.tz = tz;
    if (/^https?:/.test(location.origin) && this.cfg().baseUrl !== location.origin) patch.baseUrl = location.origin;
    if (!this.cfg().signature && Auth.user) patch.signature = { name: Auth.user.name, title: '', signOff: 'Kind regards,', closing: AX_DEFAULT_CLOSING };
    if (Object.keys(patch).length) this.api('cfg_save', { cfg: patch }).then((j) => { if (this.d) this.d.cfg = j.cfg; }).catch(() => {});
  },

  /* Heartbeat: while a CRM window is open it also nudges the sender for due tasks. */
  start() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.beat(), 15000);
    setTimeout(() => this.beat(true), 1500);
  },
  async beat(first) {
    if (!Auth.user || Auth.locked || !this.ready() || !Auth.can('messaging')) return;
    const onView = Router.cur.name === 'messaging';
    if (first || !this.d || (onView && Date.now() - this.last > 60000) || Date.now() - this.last > 300000) await this.load(true);
    if (onView && vs('messaging').tab === 'inbox' && Date.now() - this.inboxAt > 20000) await this.loadInbox(true);
    if (Date.now() - (this.unreadAt || 0) > 30000) await this.checkUnread();
    const mailDue = !!(this.cfg().imap && this.cfg().imap.enabled) && Date.now() - this.mailTick > 120000;
    if (this.ticking || (!this.tasks().some((t) => this.isDue(t)) && !mailDue)) return;
    if (mailDue) this.mailTick = Date.now();
    this.ticking = true;
    try { let r; let n = 0; do { r = await this.api('tick'); n++; } while (r && r.more && n < 5); } catch (e) { /* the server cron will retry */ }
    this.ticking = false; await this.load(true);
    if (onView && vs('messaging').tab === 'inbox') await this.loadInbox(true);
  },
  unread() { return this.inbox ? this.inbox.unread : ((this.d && this.d.unread) || 0); },
  /* Cheap check every 30 s; on new replies: menu badge, toast, bell and browser notification. */
  async checkUnread() {
    this.unreadAt = Date.now();
    let n; try { n = (await this.api('unread')).unread; } catch (e) { return; }
    const before = this.lastUnread; this.lastUnread = n;
    if (this.d) this.d.unread = n; if (this.inbox) this.inbox.unread = n;
    if (before === undefined || n <= before) { App.renderChrome(); return; }
    await this.loadInbox(true);
    const fresh = ((this.inbox && this.inbox.items) || []).filter((x) => !x.read && !(this.notified || (this.notified = new Set())).has(x.id)).slice(0, 3);
    fresh.forEach((x) => {
      this.notified.add(x.id);
      const c = this.contact(x.contactId); const who = c ? c.name : (x.name || x.from);
      const txt = String(x.text || (x.media ? '[' + x.media + ']' : '')).slice(0, 90);
      toast(`New ${x.ch === 'wa' ? 'WhatsApp' : 'e-mail'} reply from ${who}: ${txt}`, 'info', { timeout: 8000 });
      Notify.push(Auth.user.id, 'reply', `New reply from ${who}`, txt, '#/messaging', 'axin:' + x.id);
    });
    App.renderChrome();
  },
  async loadInbox(quiet) {
    if (!this.ready()) return;
    try {
      const j = await this.api('inbox'); const sig = JSON.stringify(j.items) + j.unread;
      const changed = sig !== this.inboxSig; this.inboxSig = sig; this.inbox = j; this.inboxAt = Date.now(); if (this.d) this.d.unread = j.unread;
      if (changed && Router.cur.name === 'messaging' && (!this.dirty)) Router.refresh();
      else App.renderChrome();
    } catch (e) { if (!quiet) toast(e.message, 'err'); }
  },
  hookUrl() { const h = this.d && this.d.hook; return h ? `${location.origin}/api/ax-hook?w=${h.w}&k=${h.k}` : ''; },

  /* ---------- small renderers ---------- */
  stBadge(t) {
    const [l, tone] = AX_STATUS[t.status] || [t.status, 'grey'];
    if (t.status === 'completed' && t.stats && t.stats.failed) return html`${badge('Completed', 'green')} ${badge(`${t.stats.failed} failed`, 'red')}`;
    if (t.status === 'scheduled' && this.isDue(t)) return badge('Due now', 'blue');
    return badge(l, tone);
  },
  dBadge(d) {
    if (!d) return html`<span class="muted">—</span>`;
    if (d.s === 'sent' && d.ds) { const L = { delivered: ['✓✓ Delivered', 'grey'], read: ['✓✓ Read', 'blue'], opened: ['Opened', 'blue'] }[d.ds] || ['Sent', 'green']; return html`<span ${d.err ? raw(`data-tip="${esc(d.err)}"`) : ''} class="ax-ds ${d.ds}">${badge(L[0], L[1])}</span><br><small class="muted">${fmtDateTime(d.dsAt || d.at)}</small>`; }
    const [l, tone] = AX_DSTATUS[d.s] || [d.s, 'grey']; return html`<span ${d.err ? raw(`data-tip="${esc(d.err)}"`) : ''}>${badge(l, tone)}</span>${d.at && d.s !== 'pending' ? html`<br><small class="muted">${fmtDateTime(d.at)}</small>` : ''}`; },
  rep(t) { return t.repeat && AX_REPEAT_SHORT[t.repeat.every] ? html`<span class="ax-pill rp" title="Repeats ${AX_REPEAT_SHORT[t.repeat.every].toLowerCase()}${t.repeat.until ? ' until ' + fmtDate(t.repeat.until) : ''}">↻ ${AX_REPEAT_SHORT[t.repeat.every]}</span>` : ''; },
  chans(t) { return html`<span class="ax-ch">${this.rep(t)}${(t.attachments || []).length ? html`<span class="ax-pill at" title="${(t.attachments || []).map((a) => a.name).join(', ')}">📎 ${(t.attachments || []).length}</span>` : ''}${t.channels.wa ? html`<span class="ax-pill wa" title="WhatsApp">${icon('wa')} WhatsApp</span>` : ''}${t.channels.em ? html`<span class="ax-pill em" title="E-mail">${icon('mail')} E-mail</span>` : ''}</span>`; },
  prog(t) { const s = t.stats || {}; const done = (s.sent || 0) + (s.failed || 0) + (s.skipped || 0); return html`${progress(s.total ? done / s.total * 100 : 0, s.failed ? 'red' : 'green')}<small class="muted">${s.sent || 0} sent${s.read ? ` · ${s.read} read` : s.delivered ? ` · ${s.delivered} delivered` : ''} · ${s.pending || 0} pending${s.failed ? ` · ${s.failed} failed` : ''}${s.skipped ? ` · ${s.skipped} skipped` : ''}</small>`; },
  when(iso) { const d = new Date(iso); return isNaN(d) ? '—' : fmtDateTime(d); },
  rel(iso) { const ms = Date.parse(iso) - Date.now(); if (isNaN(ms)) return ''; const a = Math.abs(ms) / 60000; const s = a < 60 ? Math.round(a) + ' min' : a < 1440 ? Math.round(a / 60) + ' h' : Math.round(a / 1440) + ' days'; return ms > 0 ? 'in ' + s : s + ' ago'; },

  /* ---------- Task form ---------- */
  openTask(t, preset = {}) {
    if (!this.contacts().length) { toast('Add contacts first (Contacts tab).', 'warn'); vs('messaging').tab = 'contacts'; location.hash = '#/messaging'; Router.refresh(); return; }
    const isNew = !t || preset.duplicate || preset.template;
    const base = t ? clone(t) : {};
    const at = t && !isNew ? new Date(t.scheduleAt) : new Date(Date.now() + 15 * 60000);
    const v = {
      title: preset.duplicate ? base.title + ' (copy)' : base.title || '', subject: base.subject || '', body: base.body || '',
      wa: t ? !!base.channels.wa : this.waOk() || !this.mailOk(), em: t ? !!base.channels.em : this.mailOk(), formal: t ? base.formal !== false : true,
      date: isoDate(at), time: `${pad(at.getHours(), 2)}:${pad(at.getMinutes(), 2)}`,
      repeat: (base.repeat && base.repeat.every) || '', until: (base.repeat && base.repeat.until) || '',
      now: isNew && !!preset.sendNow
    };
    const files = clone(base.attachments || []).map((a) => ({ id: a.id, name: a.name, size: a.size, type: a.type }));
    const picked = new Set(preset.contactIds || (t ? (t.recipients || []).map((r) => r.cid) : []));
    const pick = { q: '', g: '' };
    const tplOpts = this.templates().map((x) => ({ value: x.id, label: x.name }));
    const fields = [
      { name: 'title', label: 'Task title', required: true, full: true, placeholder: 'e.g. Tax return documents — December', help: 'Used in the message as {task}.' },
      { name: 'tpl', label: 'Start from a formal template (optional)', type: 'select', options: tplOpts, placeholder: '— Write my own —', full: true },
      { type: 'html', name: '', html: html`<span class="fld-l">Send by<b class="req">*</b></span><div class="ax-chk"><label class="pill-chk"><input type="checkbox" name="wa" ${v.wa ? raw('checked') : ''}><span>${icon('wa')} WhatsApp</span></label><label class="pill-chk"><input type="checkbox" name="em" ${v.em ? raw('checked') : ''}><span>${icon('mail')} E-mail</span></label></div>${!this.waOk() || !this.mailOk() ? html`<small class="help">${!this.waOk() ? 'WhatsApp is not connected yet. ' : ''}${!this.mailOk() ? 'E-mail is not connected yet. ' : ''}Set it up in the Connections tab.</small>` : ''}` },
      { type: 'html', name: '', full: true, html: html`<span class="fld-l">When</span><div class="ax-chk ax-when"><label class="pill-chk"><input type="radio" name="when" value="now" ${v.now ? raw('checked') : ''}><span>Send now</span></label><label class="pill-chk"><input type="radio" name="when" value="later" ${v.now ? '' : raw('checked')}><span>Schedule for a date and time</span></label></div>` },
      { name: 'date', label: 'Send on (date)', type: 'date', required: true },
      { name: 'time', label: 'At (time)', type: 'time', required: true, help: 'Your local time. Messages go out one after another from this time.' },
      { name: 'repeat', label: 'Repeat', type: 'select', options: AX_REPEAT.slice(1), placeholder: 'Does not repeat', help: 'After each round is sent, the next one is scheduled automatically.' },
      { name: 'until', label: 'Repeat until (optional)', type: 'date', help: 'Leave blank to repeat until you stop it.' },
      { name: 'subject', label: 'E-mail subject', full: true, placeholder: 'e.g. Reminder: {task}' },
      { name: 'body', label: 'Message', type: 'textarea', rows: 7, required: true, full: true, placeholder: 'Write only the main message. The greeting (Dear Mr. Ali,) and the formal sign-off with your name and company are added automatically.' },
      { type: 'html', name: '', html: html`<div class="ax-vars"><small class="muted">Insert:</small>${AX_VARS.map(([k, l]) => html`<button type="button" class="chip-b ax-var" data-var="${k}" title="${l}">${k}</button>`)}</div>`, full: true },
      { type: 'html', name: '', full: true, html: html`<span class="fld-l">Attachments <span class="muted">(optional)</span></span><div class="ax-files" data-files></div><label class="btn sm ghost ax-attach">${icon('upload')}<span>Attach files</span><input type="file" multiple hidden data-fadd accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"></label><small class="help">PDF, images, Word, Excel. Up to 5 files, 3 MB each. On WhatsApp they follow the message; in the e-mail they are attached.</small>` },
      { name: 'formal', label: 'Add formal greeting, closing line and signature automatically (recommended)', type: 'checkbox', full: true },
      { type: 'html', name: '', full: true, html: html`<span class="fld-l">Contacts<b class="req">*</b> <span class="muted" data-pcount></span></span><div class="ax-pick"><div class="ax-pick-bar"><input class="inp" type="search" placeholder="Search name, phone, e-mail, company…" data-pq aria-label="Search contacts">${this.groups().length ? html`<select class="inp" data-pg aria-label="Group"><option value="">All groups</option>${this.groups().map((g) => html`<option>${g}</option>`)}</select>` : ''}<button type="button" class="btn sm ghost" data-pall>Select all shown</button><button type="button" class="btn sm ghost" data-pnone>Clear</button></div><div class="ax-pick-list" data-plist></div></div>` }
    ];
    const m = formModal({
      title: isNew ? 'New scheduled task' : `Edit ${t.code}`, size: 'lg', fields, values: v,
      submit: isNew ? 'Schedule task' : 'Save changes',
      extraFoot: html`<button type="button" class="btn ghost" data-preview>${icon('eye')}<span>Preview</span></button><button type="button" class="btn ghost" data-draft>Save as draft</button>`,
      onSubmit: async (vals, form) => submit(vals, form, false)
    });
    const el = m.el; const form = el.querySelector('form');
    const collect = (vals, form2) => {
      const f = form2 || form; const now = f.elements.when && f.elements.when.value === 'now';
      const at2 = now ? new Date(Date.now() + (this.skew || 0)) : new Date(`${vals.date}T${vals.time || '09:00'}`);
      return { id: t && !isNew ? t.id : '', title: vals.title, subject: vals.subject, body: vals.body, formal: vals.formal, channels: { wa: f.elements.wa.checked, em: f.elements.em.checked }, scheduleAt: isNaN(at2) ? '' : at2.toISOString(), contactIds: [...picked], createdBy: Auth.user.name, updatedBy: Auth.user.name, repeat: { every: vals.repeat || 'none', until: vals.repeat ? vals.until : '' }, attachments: files.filter((x) => x.id) };
    };
    const submit = async (vals, f, draft) => {
      const task = collect(vals, f); const errs = {};
      if (!task.channels.wa && !task.channels.em) { toast('Choose WhatsApp, E-mail or both', 'warn'); return false; }
      if (task.channels.em && !vals.subject) errs.subject = 'E-mail needs a subject';
      if (!task.scheduleAt) errs.date = 'Choose a valid date and time';
      if (!draft && Date.parse(task.scheduleAt) < Date.now() - 5 * 60000) errs.time = 'This time is in the past. Choose a time from now on.';
      if (vals.repeat && vals.until && vals.until < vals.date) errs.until = 'Must be on or after the first send date';
      if (files.some((x) => !x.id)) { toast('Please wait until the files have uploaded', 'warn'); return false; }
      if (Object.keys(errs).length) return errs;
      if (!picked.size) { toast('Select at least one contact', 'warn'); return false; }
      task.draft = draft;
      const sendNow = !draft && form.elements.when && form.elements.when.value === 'now';
      if (sendNow && picked.size > 1 && !(await confirmDlg(html`Send <b>${task.title}</b> to <b>${picked.size} contacts</b> now?`, { ok: 'Send now' }))) return false;
      const j = await this.run('task_save', { task }, draft ? 'Saved as draft' : sendNow ? `Sending now to ${picked.size} contact(s)` : `Scheduled for ${this.when(task.scheduleAt)} · ${picked.size} contact(s)`);
      if (j && sendNow) setTimeout(() => this.beat(), 300);
      if (!j) return false;
      Auth.audit(isNew ? 'create' : 'edit', 'messaging', `${draft ? 'Draft' : 'Scheduled'} ${j.task.code} "${j.task.title}" for ${picked.size} contact(s)`, { recordId: j.task.id });
      if (isNew) location.hash = '#/messaging/task/' + j.task.id;
    };
    // send now / schedule
    const whenUi = () => { const now = form.elements.when.value === 'now'; ['date', 'time'].forEach((k) => { const x = form.elements[k].closest('.fld') || form.elements[k].parentElement; if (x) x.hidden = now; }); const b = el.querySelector('[data-save]'); if (b && isNew) { const sp = b.querySelector('span') || b; sp.textContent = now ? 'Send now' : 'Schedule task'; } };
    $$('[name=when]', form).forEach((r) => r.addEventListener('change', whenUi)); whenUi();
    // contact picker
    const list = el.querySelector('[data-plist]'); const cnt = el.querySelector('[data-pcount]');
    const shown = () => this.contacts().filter((c) => (!pick.g || c.group === pick.g) && textMatch(pick.q, c.name, c.phone, c.email, c.company, c.group)).sort((a, b) => a.name.localeCompare(b.name));
    const draw = () => {
      const rows = shown().slice(0, 400);
      list.innerHTML = String(rows.length ? html`${rows.map((c) => html`<label class="ax-pick-it"><input type="checkbox" value="${c.id}" ${picked.has(c.id) ? raw('checked') : ''}><span><b>${[c.salutation, c.name].filter(Boolean).join(' ')}</b>${c.company ? html` <small class="muted">· ${c.company}</small>` : ''}<br><small class="muted">${c.phone ? html`${icon('wa', 'xs')} ${c.phone}` : ''} ${c.email ? html`${icon('mail', 'xs')} ${c.email}` : ''}</small></span>${c.group ? html`<span class="chip">${c.group}</span>` : ''}</label>`)}` : html`<p class="muted pad">No contacts match.</p>`);
      cnt.textContent = `(${picked.size} selected)`;
      const pa = el.querySelector('[data-pall]'); if (pa) pa.textContent = `Select all shown (${shown().length})`;
    };
    list.addEventListener('change', (e) => { const i = e.target; if (i.type !== 'checkbox') return; if (i.checked) picked.add(i.value); else picked.delete(i.value); cnt.textContent = `(${picked.size} selected)`; });
    el.querySelector('[data-pq]').addEventListener('input', (e) => { pick.q = e.target.value; draw(); });
    const pg = el.querySelector('[data-pg]'); if (pg) pg.addEventListener('change', () => { pick.g = pg.value; draw(); });
    el.querySelector('[data-pall]').onclick = () => { shown().forEach((c) => picked.add(c.id)); draw(); };
    el.querySelector('[data-pnone]').onclick = () => { picked.clear(); draw(); };
    draw();
    // attachments: upload as soon as they are chosen
    const fbox = el.querySelector('[data-files]');
    const drawFiles = () => { fbox.innerHTML = String(html`${files.map((x, i) => html`<span class="ax-file ${x.id ? '' : 'up'}">📎 <b>${x.name}</b> <small class="muted">${x.id ? fmtSize(x.size || 0) : 'uploading…'}</small>${x.id ? html`<button type="button" class="chip-x" data-frm="${i}" aria-label="Remove ${x.name}">×</button>` : ''}</span>`)}`); };
    fbox.addEventListener('click', (e) => { const b = e.target.closest('[data-frm]'); if (b) { files.splice(+b.dataset.frm, 1); drawFiles(); } });
    el.querySelector('[data-fadd]').addEventListener('change', async (e) => {
      const list = Array.from(e.target.files || []); e.target.value = '';
      for (const f of list) {
        if (files.length >= 5) { toast('Up to 5 files per task', 'warn'); break; }
        if (f.size > AX_MAX_FILE) { toast(`${f.name} is larger than 3 MB`, 'warn'); continue; }
        const item = { name: f.name, size: f.size, type: f.type }; files.push(item); drawFiles();
        try {
          const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(f); });
          const j = await this.api('file_upload', { name: f.name, type: f.type || 'application/octet-stream', data });
          Object.assign(item, j.file);
        } catch (err) { files.splice(files.indexOf(item), 1); toast(`${f.name}: ${err.message}`, 'err'); }
        drawFiles();
      }
    });
    drawFiles();
    // templates + placeholders
    form.elements.tpl.addEventListener('change', () => {
      const x = this.templates().find((y) => y.id === form.elements.tpl.value); if (!x) return;
      if ((form.elements.body.value.trim() || form.elements.subject.value.trim()) && !window.confirm('Replace the current subject and message with this template?')) return;
      form.elements.subject.value = x.subject || ''; form.elements.body.value = x.body || ''; if (!form.elements.title.value) form.elements.title.value = x.name;
    });
    let lastFocus = form.elements.body;
    [form.elements.body, form.elements.subject].forEach((i) => i.addEventListener('focus', () => { lastFocus = i; }));
    el.querySelectorAll('[data-var]').forEach((b) => b.onclick = () => { const i = lastFocus; const s = i.selectionStart ?? i.value.length; i.value = i.value.slice(0, s) + b.dataset.var + i.value.slice(i.selectionEnd ?? s); i.focus(); i.selectionStart = i.selectionEnd = s + b.dataset.var.length; });
    el.querySelector('[data-preview]').onclick = () => { const task = collect(readForm(form, fields)); const c = this.contact([...picked][0]) || this.contacts()[0]; this.preview(task, c); };
    el.querySelector('[data-draft]').onclick = async () => { const vals = readForm(form, fields); const errs = validateForm(vals, fields); if (Object.keys(errs).length) { showErrors(form, errs); return; } const r = await submit(vals, form, true); if (r && typeof r === 'object') showErrors(form, r); else if (r !== false) m.close(); };
  },

  async preview(task, contact) {
    let p; try { p = await this.api('preview', { task, contact, brand: this.brand() }); } catch (e) { toast(e.message, 'err'); return; }
    Modal.open({
      title: `Preview for ${contact ? contact.name : 'a contact'}`, size: 'lg',
      body: html`<div class="ax-prev">${task.channels.wa ? html`<div><h4>${icon('wa')} WhatsApp</h4><div class="ax-wa"><div class="ax-bubble">${waFormat(p.wa)}</div></div></div>` : ''}
        ${task.channels.em ? html`<div><h4>${icon('mail')} E-mail</h4><p class="sm"><b>Subject:</b> ${p.email.subject}</p><iframe class="ax-mail" sandbox="" title="E-mail preview" srcdoc="${p.email.html}"></iframe></div>` : ''}</div>`,
      foot: html`<button type="button" class="btn primary" data-close>Close</button>`
    });
  },

  /* ---------- Reply / direct message (sent immediately) ---------- */
  reply({ item, contact } = {}) {
    const c = contact || (item && this.contact(item.contactId)) || (item ? { name: item.name || item.from, phone: item.ch === 'wa' ? item.from : '', email: item.ch === 'em' ? item.from : '' } : null);
    if (!c) return;
    const chs = [];
    if (c.phone) chs.push({ value: 'wa', label: 'WhatsApp · ' + c.phone + (this.waOk() ? '' : ' (not connected)') });
    if (c.email) chs.push({ value: 'em', label: 'E-mail · ' + c.email + (this.mailOk() ? '' : ' (not connected)') });
    if (!chs.length) { toast('This contact has no WhatsApp number or e-mail', 'warn'); return; }
    const ch0 = item ? item.ch : chs[0].value;
    const subj = item && item.subject ? (/^re:/i.test(item.subject) ? item.subject : 'Re: ' + item.subject) : '';
    const m = formModal({
      title: `${item ? 'Reply to' : 'Message'} ${[c.salutation, c.name].filter(Boolean).join(' ')}`, size: 'md', submit: 'Send now',
      intro: item ? html`<div class="ax-quote"><small class="muted">${item.ch === 'wa' ? 'WhatsApp' : 'E-mail'} · ${fmtDateTime(item.at)}</small><div>${item.text}</div></div>` : '',
      fields: [
        { name: 'ch', label: 'Send by', type: 'select', options: chs, required: true },
        { name: 'subject', label: 'E-mail subject', full: true },
        { name: 'text', label: 'Message', type: 'textarea', rows: 6, required: true, full: true },
        { name: 'formal', label: 'Add formal greeting and signature', type: 'checkbox', full: true }
      ],
      values: { ch: ch0, subject: subj, formal: true },
      onSubmit: async (v) => {
        if (v.ch === 'em' && !v.subject) return { subject: 'E-mail needs a subject' };
        const j = await this.run('send_reply', { inboxId: item ? item.id : '', contactId: c.id || '', ch: v.ch, subject: v.subject, text: v.text, formal: v.formal, by: Auth.user.name }, 'Sent');
        if (!j) return false;
        Auth.audit('create', 'messaging', `${item ? 'Replied to' : 'Messaged'} ${c.name} by ${v.ch === 'wa' ? 'WhatsApp' : 'e-mail'}`);
        await this.loadInbox(true);
      }
    });
    const f = m.el.querySelector('form'); const sw = () => { f.elements.subject.closest('.fld').hidden = f.elements.ch.value !== 'em'; };
    f.elements.ch.addEventListener('change', sw); sw();
  },

  /* ---------- Contact form ---------- */
  openContact(c) {
    formModal({
      title: c ? `Edit contact · ${c.name}` : 'New contact', size: 'md',
      fields: [
        { name: 'salutation', label: 'Title', type: 'select', options: ['Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Prof.', 'Engr.', 'Sir', 'Madam'].map((x) => ({ value: x, label: x })), placeholder: '— None —' },
        { name: 'name', label: 'Full name', required: true },
        { name: 'phone', label: 'WhatsApp number', type: 'mobile', help: 'With country code, e.g. +92 300 1234567. Numbers starting with 0 use the country code from Settings › Company.' },
        { name: 'email', label: 'E-mail', type: 'email' },
        { name: 'company', label: 'Company / organisation' },
        { name: 'group', label: 'Group', placeholder: 'e.g. Customers, Suppliers, VIP', help: 'Lets you pick a whole group in a task.' },
        { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, full: true }
      ],
      values: c ? clone(c) : {},
      onSubmit: async (v) => {
        if (!v.phone && !v.email) return { phone: 'Add a WhatsApp number or an e-mail' };
        const j = await this.run('contact_save', { contact: Object.assign({}, c || {}, v) }, c ? 'Contact updated' : 'Contact added');
        if (!j) return false;
        Auth.audit(c ? 'edit' : 'create', 'messaging', `${c ? 'Edited' : 'Added'} contact ${v.name}`);
      }
    });
  },
  importCrm() {
    const list = Auth.clients().filter((c) => (c.whatsapp || c.mobile || c.email));
    if (!list.length) { toast('No CRM clients with a phone or e-mail yet', 'warn'); return; }
    const contacts = list.map((c) => ({ name: c.name, phone: c.whatsapp || c.mobile || '', email: c.email || '', company: c.businessName || '', group: Lists.name('businessTypes', c.businessType) !== '—' ? Lists.name('businessTypes', c.businessType) : 'CRM clients', crmId: c.id, source: 'crm' }));
    return confirmDlg(`Import ${contacts.length} client(s) from the CRM into Messaging contacts? Existing contacts with the same phone or e-mail are kept (missing details are filled in).`, { ok: 'Import' }).then(async (ok) => {
      if (!ok) return; const j = await this.run('contacts_import', { contacts }); if (j) { toast(`${j.added} added · ${j.updated} updated${j.skipped ? ` · ${j.skipped} skipped` : ''}`); Auth.audit('create', 'messaging', `Imported ${j.added} contact(s) from CRM clients`); }
    });
  },
  /* Bulk send: tick many CRM clients (select all / tag / type / search), they are added to Messaging
     contacts (existing ones are matched, nothing is duplicated) and a task opens with all of them picked. */
  bulk(preset = []) {
    const all = Auth.clients().filter((c) => !c.archived).sort((a, b) => a.name.localeCompare(b.name));
    const ph = (c) => c.whatsapp || c.mobile || '';
    const sel = new Set(preset); const st = { q: '', tag: '', type: '', need: 'any' };
    const has = (c) => st.need === 'wa' ? !!ph(c) : st.need === 'em' ? !!c.email : !!(ph(c) || c.email);
    const shown = () => all.filter((c) => (!st.tag || (c.tags || []).includes(st.tag)) && (!st.type || c.businessType === st.type) && textMatch(st.q, c.name, c.code, c.email, c.mobile, c.whatsapp, c.businessName));
    const tags = Lists.all('tags').filter((t) => all.some((c) => (c.tags || []).includes(t.id)));
    const types = Lists.all('businessTypes').filter((t) => all.some((c) => c.businessType === t.id));
    Modal.open({
      title: 'Bulk send: choose clients', size: 'lg',
      body: html`<p class="muted sm">Tick the clients (or "Select all"), then press Next. You write one message and every client gets their own personalised copy by WhatsApp and/or e-mail, now or at a time you choose.</p>
        <div class="ax-bulk-f"><input class="inp" type="search" placeholder="Search name, code, phone, e-mail…" data-bq aria-label="Search clients">
        ${tags.length ? html`<select class="inp" data-btag aria-label="Tag"><option value="">All tags</option>${tags.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select>` : ''}
        ${types.length ? html`<select class="inp" data-btype aria-label="Business type"><option value="">All types</option>${types.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select>` : ''}
        <select class="inp" data-bneed aria-label="Must have"><option value="any">With WhatsApp or e-mail</option><option value="wa">With WhatsApp</option><option value="em">With e-mail</option></select></div>
        <div class="row-between wrap ax-bulk-bar"><label class="chk"><input type="checkbox" data-ball> <span data-balll>Select all</span></label><span><b data-bcount>0</b> selected <button type="button" class="btn sm ghost" data-bclear>Clear</button></span></div>
        <div class="tbl-wrap ax-bulk-list"><table class="tbl"><thead><tr><th class="cb"></th><th>Client</th><th>WhatsApp</th><th>E-mail</th><th>Tags</th></tr></thead><tbody data-brows></tbody></table></div>`,
      foot: html`<span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-bnext disabled>${icon('send')}<span data-bnextl>Next: write message</span></button>`,
      onMount: (el, m) => {
        const q = (x) => el.querySelector(x);
        const draw = () => {
          const rows = shown(); const ok = rows.filter(has);
          q('[data-brows]').innerHTML = String(rows.length ? html`${rows.slice(0, 1500).map((c) => { const can = has(c); return html`<tr class="${can ? '' : 'ax-off'}"><td class="cb"><input type="checkbox" data-bid="${c.id}" ${sel.has(c.id) && can ? raw('checked') : ''} ${can ? '' : raw('disabled')} aria-label="Select ${c.name}"></td><td><b>${c.name}</b> <code>${c.code || ''}</code>${c.businessName ? html`<br><small class="muted">${c.businessName}</small>` : ''}</td><td>${ph(c) || html`<small class="muted">—</small>`}</td><td>${c.email || html`<small class="muted">—</small>`}</td><td>${(c.tags || []).map((t) => listBadge('tags', t))}</td></tr>`; })}` : html`<tr><td colspan="5" class="muted">No clients match.</td></tr>`);
          const n = all.filter((c) => sel.has(c.id) && has(c)).length; q('[data-bcount]').textContent = n;
          const on = ok.length > 0 && ok.every((c) => sel.has(c.id)); q('[data-ball]').checked = on; q('[data-ball]').indeterminate = !on && ok.some((c) => sel.has(c.id));
          q('[data-balll]').textContent = `Select all${st.q || st.tag || st.type ? ' shown' : ''} (${ok.length})`;
          q('[data-bnext]').disabled = !n; q('[data-bnextl]').textContent = n ? `Next: write message for ${n}` : 'Next: write message';
          $$('[data-bid]', el).forEach((b) => b.onchange = () => { if (b.checked) sel.add(b.dataset.bid); else sel.delete(b.dataset.bid); draw(); });
        };
        q('[data-bq]').oninput = (e) => { st.q = e.target.value; draw(); };
        if (q('[data-btag]')) q('[data-btag]').onchange = (e) => { st.tag = e.target.value; draw(); };
        if (q('[data-btype]')) q('[data-btype]').onchange = (e) => { st.type = e.target.value; draw(); };
        q('[data-bneed]').onchange = (e) => { st.need = e.target.value; draw(); };
        q('[data-ball]').onchange = (e) => { shown().filter(has).forEach((c) => (e.target.checked ? sel.add(c.id) : sel.delete(c.id))); draw(); };
        q('[data-bclear]').onclick = () => { sel.clear(); draw(); };
        q('[data-bnext]').onclick = async () => {
          const chosen = all.filter((c) => sel.has(c.id) && has(c));
          if (chosen.length > 1000) { toast('One task can have up to 1,000 contacts. Narrow the list or make two tasks.', 'warn'); return; }
          const b = q('[data-bnext]'); b.disabled = true; q('[data-bnextl]').textContent = 'Preparing…';
          const contacts = chosen.map((c) => ({ name: c.name, phone: ph(c), email: c.email || '', company: c.businessName || '', group: Lists.name('businessTypes', c.businessType) !== '—' ? Lists.name('businessTypes', c.businessType) : 'CRM clients', crmId: c.id, source: 'crm' }));
          let j = null; try { j = await this.api('contacts_import', { contacts }); this.sig = ''; await this.load(true, true); } catch (e) { toast(e.message, 'err'); }
          if (!j) { b.disabled = false; draw(); return; }
          const byCrm = new Map(this.contacts().filter((c) => c.crmId).map((c) => [c.crmId, c.id]));
          const key = (x) => [String(x.email || '').toLowerCase(), String(x.phone || '').replace(/\D/g, '').slice(-10)];
          const ids = chosen.map((c) => byCrm.get(c.id) || (this.contacts().find((x) => { const [e1, p1] = key(x), [e2, p2] = key({ email: c.email, phone: ph(c) }); return (e2 && e1 === e2) || (p2.length >= 7 && p1 === p2); }) || {}).id).filter(Boolean);
          if (j.added) Auth.audit('create', 'messaging', `Bulk send: added ${j.added} CRM client(s) to Messaging contacts`);
          m.close(); this.openTask(null, { contactIds: [...new Set(ids)], sendNow: true });
        };
        draw(); q('[data-bq]').focus();
      }
    });
  },
  importCsv() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.csv,text/csv';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return; const rows = parseCSV(await f.text()); if (rows.length < 2) { toast('The file has no rows', 'warn'); return; }
      const H = rows[0].map((h) => h.trim().toLowerCase());
      const col = (...names) => H.findIndex((h) => names.some((n) => h === n || h.includes(n)));
      const ix = { name: col('name', 'full name'), phone: col('whatsapp', 'phone', 'mobile', 'number'), email: col('email', 'e-mail'), company: col('company', 'organisation', 'organization'), salutation: col('title', 'salutation'), group: col('group', 'category') };
      if (ix.name < 0) { toast('The CSV needs a "Name" column (plus Phone and/or Email)', 'warn'); return; }
      const contacts = rows.slice(1).map((r) => Object.fromEntries(Object.entries(ix).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] || '').trim()])));
      const j = await this.run('contacts_import', { contacts }); if (j) toast(`${j.added} added · ${j.updated} updated${j.skipped ? ` · ${j.skipped} skipped (no name / phone / e-mail)` : ''}`, 'ok', { timeout: 6000 });
    };
    inp.click();
  },

  /* ---------- Template form (stored in CRM settings) ---------- */
  openTemplate(i) {
    const list = this.templates(); const x = i === undefined ? null : list[i];
    formModal({
      title: x ? `Edit template · ${x.name}` : 'New message template', size: 'lg',
      fields: [{ name: 'name', label: 'Template name', required: true, full: true }, { name: 'subject', label: 'E-mail subject', full: true }, { name: 'body', label: 'Message', type: 'textarea', rows: 7, required: true, full: true, help: 'Write the main message only; the greeting and signature are added when sending. Placeholders: ' + AX_VARS.map((v) => v[0]).join(' ') }],
      values: x ? clone(x) : {},
      onSubmit: (v) => {
        Store.commit((s) => { if (!Array.isArray(s.settings.axTemplates)) s.settings.axTemplates = clone(AX_TEMPLATES); if (x) Object.assign(s.settings.axTemplates[i], v); else s.settings.axTemplates.push(Object.assign({ id: uid('axt_') }, v)); });
        Auth.audit(x ? 'edit' : 'create', 'messaging', `Message template "${v.name}" saved`); toast('Template saved');
      }
    });
  }
};

/* Module header: same plain page head as every other module (the company's own theme, logo and name apply). */
function axHead(acts = '') { return pageHead('Messaging', 'Schedule WhatsApp messages and e-mails once — each contact receives their own personalised message at the chosen time.', acts); }
/* Unread replies badge on the menu item. */
const _axChrome = App.renderChrome;
App.renderChrome = function () {
  const r = _axChrome.apply(this, arguments);
  const a = document.querySelector('#sidenav a[href="#/messaging"]'); const n = Auth.user && Auth.can('messaging') ? AX.unread() : 0;
  if (a && n && !a.querySelector('.nbadge')) a.insertAdjacentHTML('beforeend', `<em class="nbadge" title="Unread replies">${n > 99 ? '99+' : n}</em>`);
  return r;
};

/* WhatsApp-style formatting for the preview bubble: *bold*, _italic_, line breaks. */
function waFormat(t) { return raw(esc(t).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>').replace(/\n/g, '<br>')); }

/* ---------- View ---------- */
Views.auraxperts = { perm: 'messaging', render() { setTimeout(() => location.replace('#/messaging'), 0); return skeleton(3); } }; // old links
Views.messaging = {
  perm: 'messaging',
  onNew() { if (Auth.can('messaging', 'create')) AX.openTask(); },
  render(params) {
    if (!AX.ready()) return html`${axHead()}<div class="card"><h3>Needs the hosted app</h3><p>Messaging sends messages from the server, so it works when the CRM is opened from its web address (Vercel) and signed in to your company. It is not available in a local file copy.</p></div>`;
    if (!AX.d) { if (!AX.loading) AX.load(); return html`${axHead()}${AX.err ? html`<div class="note">${AX.err} ${btn('Try again', 'ax:reload', { cls: 'sm' })}</div>` : skeleton(6)}`; }
    if (params[0] === 'task' && params[1]) return this.detail(params[1]);
    const f = vs('messaging', { tab: 'overview' });
    const T = AX.tasks(); const live = T.filter((t) => AX.live(t)).length;
    const tabs = [['overview', 'Overview'], ['tasks', 'Scheduler', live || undefined], ['inbox', 'Inbox', AX.unread() || undefined], ['contacts', 'Contacts', AX.contacts().length], ['templates', 'Templates'], ['connections', 'Connections']];
    const body = this['t_' + f.tab] ? this['t_' + f.tab]() : this.t_overview();
    const acts = html`${btn('', 'ax:reload', { icon: 'timer', cls: 'icon-btn', title: 'Refresh status' })}${Auth.can('messaging', 'create') ? btn('Bulk send', 'ax:bulk', { icon: 'clients', cls: 'ghost' }) : ''}${Auth.can('messaging', 'create') ? btn('New task', 'ax:task-new', { icon: 'plus', cls: 'primary' }) : ''}`;
    return html`${axHead(acts)}${tabsBar('messaging', tabs, f.tab)}<div class="tab-body">${body}</div>`;
  },

  t_overview() {
    const T = AX.tasks(); const sent = sum(T, (t) => (t.stats || {}).sent); const failed = sum(T, (t) => (t.stats || {}).failed);
    const pend = T.filter((t) => t.status === 'scheduled'); const run = T.filter((t) => t.status === 'running'); const done = T.filter((t) => t.status === 'completed');
    const upcoming = T.filter((t) => AX.live(t)).sort((a, b) => a.scheduleAt.localeCompare(b.scheduleAt)).slice(0, 6);
    const recent = done.slice().sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt))).slice(0, 6);
    const conn = (ok, label, tab, txt) => html`<div class="ax-conn ${ok ? 'ok' : ''}">${icon(ok ? 'check' : 'close')}<span><b>${label}</b><br><small>${txt || (ok ? 'Connected' : 'Not connected')}</small></span>${ok ? '' : html`<button type="button" class="btn sm" data-vs-set="messaging.tab" data-val="${tab}">Connect</button>`}</div>`;
    const row = (t) => html`<a class="mini-row" href="#/messaging/task/${t.id}"><div class="mr-main"><b>${t.title}</b><small class="muted">${t.code} · ${(t.recipients || []).length} contact(s) · ${AX.when(t.scheduleAt)}</small></div><div class="mr-side">${AX.stBadge(t)}</div></a>`;
    return html`<div class="kpis sm4"><div class="kpi"><small>Pending tasks</small><b>${pend.length}</b></div><div class="kpi"><small>Completed tasks${run.length ? ` · ${run.length} sending` : ''}</small><b>${done.length}</b></div><div class="kpi ${failed ? 'warn' : ''}"><small>Messages sent · ${sum(T, (t) => (t.stats || {}).read)} read${failed ? ` · ${failed} failed` : ''}</small><b>${sent}</b></div><button type="button" class="kpi ax-kpi-btn ${AX.unread() ? 'warn' : ''}" data-vs-set="messaging.tab" data-val="inbox"><small>Unread replies</small><b>${AX.unread()}</b></button></div>
      <div class="ax-conns">${conn(AX.waOk() && AX.waLabel()[0] === 'Connected', 'WhatsApp', 'connections', AX.waLabel()[0])}${conn(AX.mailOk(), 'E-mail', 'connections')}<div class="ax-conn ${AX.contacts().length ? 'ok' : ''}">${icon('clients')}<span><b>${AX.contacts().length} contacts</b><br><small>${AX.groups().length} group(s)</small></span>${AX.contacts().length ? '' : html`<button type="button" class="btn sm" data-vs-set="messaging.tab" data-val="contacts">Add</button>`}</div></div>
      <div class="grid2"><div class="card"><div class="card-h"><h3>Coming up</h3><button type="button" class="btn sm ghost" data-vs-set="messaging.tab" data-val="tasks">All tasks</button></div>${upcoming.length ? upcoming.map(row) : emptyState('Nothing scheduled', 'Create a task to send messages at a time you choose.', Auth.can('messaging', 'create') ? btn('New task', 'ax:task-new', { cls: 'primary', icon: 'plus' }) : '')}</div>
      <div class="card"><h3>Recently completed</h3>${recent.length ? recent.map(row) : html`<p class="muted">No completed tasks yet.</p>`}</div></div>
      <div class="card ax-how"><h3>How it works</h3><ol><li><b>Connect</b> your WhatsApp and e-mail once (Connections).</li><li><b>Add contacts</b> by hand, from your CRM clients, or from a CSV file.</li><li><b>Create a task</b>: write the message, pick the contacts, choose the date and time.</li><li>At that time the system sends <b>each contact their own message</b>, one by one — formal WhatsApp text and a professional e-mail with your company branding. You watch the status change from <b>Pending</b> to <b>Completed</b>.</li></ol></div>`;
  },

  t_tasks() {
    const f = vs('messaging'); const st = f.st || '';
    let rows = AX.tasks().filter((t) => (!st || (st === 'scheduled' ? AX.live(t) : t.status === st)) && textMatch(f.q, t.title, t.code, t.subject));
    const c = (s) => AX.tasks().filter((t) => (s === 'scheduled' ? AX.live(t) : t.status === s)).length;
    const can = (a) => Auth.can('messaging', a);
    return html`<div class="card filters">${fInput('messaging.q', 'Search task…')}<div class="seg">${[['', 'All', AX.tasks().length], ['scheduled', 'Pending', c('scheduled')], ['completed', 'Completed', c('completed')], ['cancelled', 'Cancelled', c('cancelled')], ['draft', 'Drafts', c('draft')]].map(([v, l, n]) => html`<button type="button" class="${st === v ? 'on' : ''}" data-vs-set="messaging.st" data-val="${v}">${l} <span class="cnt">${n}</span></button>`)}</div></div>
      <div class="card p0">${dataTable('ax-tasks', {
        rows, empty: emptyState('No tasks', 'Create a task: message + contacts + date and time.', can('create') ? btn('New task', 'ax:task-new', { cls: 'primary', icon: 'plus' }) : ''),
        cols: [
          { key: 'code', label: 'ID', render: (t) => html`<a class="code" href="#/messaging/task/${t.id}">${t.code}</a>` },
          { key: 'title', label: 'Task', render: (t) => html`<a href="#/messaging/task/${t.id}" class="strong">${t.title}</a><br>${AX.chans(t)}` },
          { key: 'scheduleAt', label: 'Scheduled for', render: (t) => html`${AX.when(t.scheduleAt)}${AX.live(t) ? html`<br><small class="muted">${AX.rel(t.scheduleAt)}</small>` : ''}` },
          { key: 'n', label: 'Contacts', cls: 'num', get: (t) => (t.recipients || []).length, render: (t) => (t.recipients || []).length },
          { key: 'p', label: 'Progress', sort: false, render: (t) => AX.prog(t) },
          { key: 'status', label: 'Status', render: (t) => AX.stBadge(t) },
          { key: 'x', label: '', sort: false, cls: 'act', render: (t) => html`<span class="row-acts">${can('edit') && ['scheduled', 'draft', 'cancelled'].includes(t.status) && !t.startedAt ? btn('', 'ax:task-edit', { id: t.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}${can('create') ? btn('', 'ax:task-dup', { id: t.id, icon: 'copy', cls: 'icon-btn sm', title: 'Duplicate' }) : ''}${can('delete') && t.status !== 'running' ? btn('', 'ax:task-del', { id: t.id, icon: 'trash', cls: 'icon-btn sm danger-txt', title: 'Delete' }) : ''}</span>` }
        ]
      })}</div>`;
  },

  detail(id) {
    const t = AX.task(id); if (!t) return emptyState('Task not found', 'It may have been deleted.', btn('Back to tasks', 'nav', { extra: 'data-href="#/messaging"' }));
    const can = (a) => Auth.can('messaging', a); const recips = t.recipients || []; const L = t.log || {};
    const byCid = new Map(AX.contacts().map((c) => [c.id, c]));
    const rows = recips.map((r) => Object.assign({ id: r.cid }, r, byCid.get(r.cid) || {}, { log: L[r.cid] || {} }));
    const sfx = vs('axd'); const fs = sfx.f || '';
    const shown = rows.filter((r) => !fs || ['wa', 'em'].some((ch) => r.log[ch] && r.log[ch].s === fs));
    const editable = ['scheduled', 'draft', 'cancelled'].includes(t.status) && !t.startedAt;
    return html`<div class="crumbs"><a href="#/messaging">Messaging</a> › <a href="#/messaging" data-vs-set="messaging.tab" data-val="tasks">Scheduler</a> › ${t.code}</div>
      <div class="card"><div class="row-between wrap"><div><h1>${t.title} ${AX.stBadge(t)}</h1><p class="muted">${t.code} · ${AX.chans(t)} · ${recips.length} contact(s) · scheduled for <b>${AX.when(t.scheduleAt)}</b>${AX.live(t) ? ` (${AX.rel(t.scheduleAt)})` : ''}${t.completedAt ? ` · completed ${AX.when(t.completedAt)}` : ''}${t.createdBy ? ` · by ${t.createdBy}` : ''}</p></div>
        <div class="row-acts">${btn('Preview', 'ax:task-prev', { id: t.id, icon: 'eye', cls: 'ghost' })}
          ${can('edit') && (t.status === 'scheduled' || t.status === 'running') ? btn('Send now', 'ax:task-now', { id: t.id, icon: 'check', cls: 'primary' }) : ''}
          ${can('edit') && editable ? btn('Edit', 'ax:task-edit', { id: t.id, icon: 'edit', cls: 'ghost' }) : ''}
          ${can('edit') && (t.status === 'cancelled' || t.status === 'draft') ? btn(t.status === 'draft' ? 'Schedule' : 'Resume', 'ax:task-resume', { id: t.id, cls: 'ghost' }) : ''}
          ${can('edit') && (t.stats || {}).failed && !AX.live(t) ? btn('Retry failed', 'ax:task-retry', { id: t.id, cls: 'ghost' }) : ''}
          ${can('edit') && t.repeat ? btn('Stop repeating', 'ax:task-norepeat', { id: t.id, cls: 'ghost' }) : ''}
          ${can('edit') && AX.live(t) ? btn('Cancel', 'ax:task-cancel', { id: t.id, cls: 'ghost danger-txt' }) : ''}
          ${can('create') ? btn('', 'ax:task-dup', { id: t.id, icon: 'copy', cls: 'icon-btn', title: 'Duplicate' }) : ''}
          ${can('delete') && t.status !== 'running' ? btn('', 'ax:task-del', { id: t.id, icon: 'trash', cls: 'icon-btn danger-txt', title: 'Delete' }) : ''}</div></div>
        <div class="ax-prog-big">${AX.prog(t)}</div></div>
      <div class="grid-31"><div class="card p0"><div class="row-between" style="padding:12px 16px"><h3 style="margin:0">Delivery status per contact</h3><div class="seg">${[['', 'All'], ['pending', 'Pending'], ['sent', 'Sent'], ['failed', 'Failed'], ['skipped', 'Skipped']].map(([v, l]) => html`<button type="button" class="${fs === v ? 'on' : ''}" data-vs-set="axd.f" data-val="${v}">${l}</button>`)}</div></div>
        ${dataTable('ax-del-' + t.id, { rows: shown, empty: html`<p class="muted pad">No contacts in this view.</p>`, cols: [
          { key: 'name', label: 'Contact', render: (r) => html`<b>${[r.salutation, r.name].filter(Boolean).join(' ')}</b>${r.company ? html`<br><small class="muted">${r.company}</small>` : ''}` },
          ...(t.channels.wa ? [{ key: 'wa', label: 'WhatsApp', sort: false, render: (r) => html`<small class="muted">${r.phone || 'no number'}${r.log.wa && r.log.wa.to ? html` → +${r.log.wa.to}` : ''}</small><br>${AX.dBadge(r.log.wa)}` }] : []),
          ...(t.channels.em ? [{ key: 'em', label: 'E-mail', sort: false, render: (r) => html`<small class="muted">${r.email || 'no e-mail'}</small><br>${AX.dBadge(r.log.em)}` }] : []),
          { key: 'err', label: 'Note', sort: false, render: (r) => html`<small class="late-txt">${[r.log.wa && r.log.wa.err, r.log.em && r.log.em.err].filter(Boolean).join(' · ')}</small>` }
        ] })}</div>
        <div class="card"><h3>Message</h3>${t.channels.em ? html`<p class="sm"><b>Subject:</b> ${t.subject}</p>` : ''}<div class="ax-msg">${t.body}</div>
          ${(t.attachments || []).length ? html`<h4 class="mt">Attachments</h4><div class="ax-files">${t.attachments.map((a) => html`<a class="ax-file" href="${a.link || '#'}" target="_blank" rel="noopener">📎 <b>${a.name}</b> <small class="muted">${fmtSize(a.size || 0)}</small></a>`)}</div>` : ''}
          ${t.repeat || t.prevId || t.nextId ? html`<h4 class="mt">Repeat</h4><p class="sm">${t.repeat ? html`↻ <b>${(AX_REPEAT.find((x) => x.value === t.repeat.every) || {}).label}</b>${t.repeat.until ? ` until ${fmtDate(t.repeat.until)}` : ''}` : 'Repeating stopped.'}${t.occurrence > 1 ? ` · round ${t.occurrence}` : ''}</p><p class="sm">${t.prevId && AX.task(t.prevId) ? html`<a href="#/messaging/task/${t.prevId}">‹ Previous (${AX.task(t.prevId).code})</a> ` : ''}${t.nextId && AX.task(t.nextId) ? html`<a href="#/messaging/task/${t.nextId}">Next (${AX.task(t.nextId).code}, ${AX.when(AX.task(t.nextId).scheduleAt)}) ›</a>` : t.repeat && t.status !== 'completed' ? html`<span class="muted">The next round is scheduled after this one is sent.</span>` : ''}</p>` : ''}
          <p class="muted sm mt">${t.formal !== false ? 'Formal greeting, closing line and signature are added automatically.' : 'Sent exactly as written.'} Placeholders such as {name} are filled in for each contact.</p></div></div>`;
  },

  t_inbox() {
    if (!AX.inbox) { AX.loadInbox(true); return skeleton(5); }
    const f = vs('messaging'); const im = AX.cfg().imap || {}; const can = (a) => Auth.can('messaging', a);
    const items = AX.inbox.items.filter((x) => (f.iu !== '1' || !x.read) && (!f.ich || x.ch === f.ich) && textMatch(f.iq, x.name, x.from, x.text, x.subject));
    const who = (x) => { const c = AX.contact(x.contactId); return c ? [c.salutation, c.name].filter(Boolean).join(' ') : (x.name || x.from); };
    const setupNote = !AX.inbox.items.length ? html`<div class="card"><h3>No replies yet</h3><p>Replies from your contacts appear here automatically:</p><ul class="sm"><li><b>WhatsApp:</b> paste the webhook link from <a href="#/messaging" data-vs-set="messaging.tab" data-val="connections">Connections</a> into your WhatsApp provider. You also get <b>Delivered</b> and <b>Read</b> ticks.</li><li><b>E-mail:</b> switch on <b>Reply inbox</b> in Connections (uses your mailbox, e.g. Gmail IMAP).</li></ul></div>` : '';
    return html`<div class="card filters">${fInput('messaging.iq', 'Search replies…')}<div class="seg"><button type="button" class="${f.iu !== '1' ? 'on' : ''}" data-vs-set="messaging.iu" data-val="">All</button><button type="button" class="${f.iu === '1' ? 'on' : ''}" data-vs-set="messaging.iu" data-val="1">Unread <span class="cnt">${AX.inbox.unread}</span></button></div>${fSelect('messaging.ich', 'All channels', [{ value: 'wa', label: 'WhatsApp' }, { value: 'em', label: 'E-mail' }])}<span class="grow"></span>
        ${im.enabled ? btn('Check e-mail now', 'ax:in-poll', { icon: 'mail', cls: 'ghost sm' }) : ''}${AX.inbox.unread && can('edit') ? btn('Mark all read', 'ax:in-allread', { icon: 'check', cls: 'ghost sm' }) : ''}</div>
      ${setupNote}
      <div class="ax-inbox">${items.map((x) => html`<div class="card ax-in ${x.read ? '' : 'unread'}">
        <div class="ax-in-h">${avatar(who(x), '', 36)}<div class="ax-in-who"><b>${who(x)}</b> ${x.ch === 'wa' ? html`<span class="ax-pill wa">${icon('wa')} WhatsApp</span>` : html`<span class="ax-pill em">${icon('mail')} E-mail</span>`}${x.contactId ? '' : html` <span class="chip">Not in contacts</span>`}<br><small class="muted">${x.from} · ${fmtDateTime(x.at)}</small></div>
          <span class="row-acts">${can('create') ? btn('Reply', 'ax:in-reply', { id: x.id, cls: 'sm primary' }) : ''}${can('edit') ? btn('', x.read ? 'ax:in-unread' : 'ax:in-read', { id: x.id, icon: x.read ? 'mail' : 'check', cls: 'icon-btn sm', title: x.read ? 'Mark as unread' : 'Mark as read' }) : ''}${can('delete') ? btn('', 'ax:in-del', { id: x.id, icon: 'trash', cls: 'icon-btn sm danger-txt', title: 'Delete' }) : ''}</span></div>
        ${x.subject ? html`<p class="sm"><b>${x.subject}</b></p>` : ''}<div class="ax-in-text">${x.text}${x.media ? html` <span class="chip">${x.media}</span>` : ''}</div>
        ${(x.replies || []).map((r) => html`<div class="ax-in-rep"><small class="muted">${r.by || 'You'} replied by ${r.ch === 'wa' ? 'WhatsApp' : 'e-mail'} · ${fmtDateTime(r.at)}</small><div>${r.text}</div></div>`)}
      </div>`)}${!items.length && AX.inbox.items.length ? html`<p class="muted pad">No replies match.</p>` : ''}</div>`;
  },

  t_contacts() {
    const f = vs('messaging'); const sel = tstate('ax-contacts').sel;
    const rows = AX.contacts().filter((c) => (!f.g || c.group === f.g) && textMatch(f.cq, c.name, c.phone, c.email, c.company, c.group));
    const can = (a) => Auth.can('messaging', a);
    return html`<div class="card filters">${fInput('messaging.cq', 'Search name, phone, e-mail…')}${AX.groups().length ? fSelect('messaging.g', 'All groups', AX.groups().map((g) => ({ value: g, label: g }))) : ''}<span class="grow"></span>
        ${can('create') ? html`${btn('From CRM clients', 'ax:ct-crm', { icon: 'clients', cls: 'ghost sm' })}${btn('Import CSV', 'ax:ct-csv', { icon: 'upload', cls: 'ghost sm' })}${btn('Add contact', 'ax:ct-new', { icon: 'plus', cls: 'primary sm' })}` : ''}</div>
      ${sel.size ? html`<div class="bulk card"><b>${sel.size} selected</b>${can('create') ? btn('Create task for selected', 'ax:ct-task', { cls: 'sm primary' }) : ''}${can('delete') ? btn('Delete', 'ax:ct-bulkdel', { cls: 'sm danger' }) : ''}</div>` : ''}
      <div class="card p0">${dataTable('ax-contacts', {
        rows, selectable: true, empty: emptyState('No contacts yet', 'Add contacts by hand, import your CRM clients, or upload a CSV file (columns: Name, Phone, Email, Company, Title, Group).', can('create') ? html`${btn('Import CRM clients', 'ax:ct-crm', { cls: 'ghost' })} ${btn('Add contact', 'ax:ct-new', { cls: 'primary', icon: 'plus' })}` : ''),
        cols: [
          { key: 'name', label: 'Name', render: (c) => html`<b>${[c.salutation, c.name].filter(Boolean).join(' ')}</b>${c.company ? html`<br><small class="muted">${c.company}</small>` : ''}` },
          { key: 'phone', label: 'WhatsApp', render: (c) => c.phone || html`<span class="muted">—</span>` },
          { key: 'email', label: 'E-mail', render: (c) => c.email || html`<span class="muted">—</span>` },
          { key: 'group', label: 'Group', render: (c) => c.group ? html`<span class="chip">${c.group}</span>` : '' },
          { key: 'n', label: 'Tasks', cls: 'num', get: (c) => AX.tasks().filter((t) => (t.recipients || []).some((r) => r.cid === c.id)).length, render: (c) => AX.tasks().filter((t) => (t.recipients || []).some((r) => r.cid === c.id)).length },
          { key: 'x', label: '', sort: false, cls: 'act', render: (c) => html`<span class="row-acts">${can('create') ? btn('', 'ax:ct-msg', { id: c.id, icon: 'send', cls: 'icon-btn sm', title: 'Send a message now' }) : ''}${can('edit') ? btn('', 'ax:ct-edit', { id: c.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}${can('delete') ? btn('', 'ax:ct-del', { id: c.id, icon: 'trash', cls: 'icon-btn sm danger-txt', title: 'Delete' }) : ''}</span>` }
        ]
      })}</div>`;
  },

  t_templates() {
    const list = AX.templates(); const can = Auth.can('messaging', 'edit');
    return html`<div class="row-between"><p class="muted">Ready-made formal messages. Pick one when creating a task, then adjust it. The greeting (e.g. "Dear Mr. Ali Raza,") and your signature are added automatically.</p>${can ? btn('New template', 'ax:tpl-new', { icon: 'plus', cls: 'primary sm' }) : ''}</div>
      <div class="ax-tpls">${list.map((x, i) => html`<div class="card ax-tpl"><div class="row-between"><h3>${x.name}</h3><span class="row-acts">${Auth.can('messaging', 'create') ? btn('Use', 'ax:tpl-use', { id: i, cls: 'sm' }) : ''}${can ? btn('', 'ax:tpl-edit', { id: i, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}${can ? btn('', 'ax:tpl-del', { id: i, icon: 'trash', cls: 'icon-btn sm danger-txt', title: 'Delete' }) : ''}</span></div>${x.subject ? html`<p class="sm"><b>Subject:</b> ${x.subject}</p>` : ''}<p class="ax-msg sm">${x.body}</p></div>`)}</div>`;
  },

  t_connections() {
    const c = AX.cfg(); const wa = c.wa || {}; const em = c.email || {}; const sig = c.signature || {}; const im = c.imap || {}; const ro = !Auth.can('messaging', 'edit');
    const prov = vs('messaging').prov || wa.provider || 'evolution';
    const F = (name, label, val, o = {}) => fieldHTML(Object.assign({ name, label }, o), val);
    const secret = (name, label, has, help) => html`<label class="fld"><span>${label}</span><input name="${name}" type="password" autocomplete="new-password" placeholder="${has ? '•••••••• saved — leave blank to keep' : ''}"><small class="help">${help || ''}</small></label>`;
    const slug = (Brand.name() || 'crm').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'crm';
    const help = {
      evolution: html`<ol class="sm"><li>Evolution API is free, open-source software that runs on your own server (installed once by your administrator).</li><li>Enter the <b>server address</b>, an <b>instance name</b> for this company and the server's <b>API key</b>, then <b>Save</b>.</li><li>Click <b>Connect WhatsApp</b> and scan the QR code with WhatsApp on your phone (Settings › Linked devices › Link a device).</li></ol>`,
      ultramsg: html`<ol class="sm"><li>Create an account at <b>ultramsg.com</b> and create an instance.</li><li>Scan the QR code with WhatsApp on your phone (Linked devices) — this links <b>your own number</b>.</li><li>Copy the <b>Instance ID</b> (e.g. instance12345) and <b>Token</b> here.</li></ol>`,
      greenapi: html`<ol class="sm"><li>Create an account at <b>green-api.com</b> and create an instance.</li><li>Scan the QR code with WhatsApp on your phone (Linked devices).</li><li>Copy <b>idInstance</b>, <b>apiTokenInstance</b> and the <b>apiUrl</b> shown in the console.</li></ol>`,
      meta: html`<ol class="sm"><li>In Meta for Developers create a WhatsApp Business app and add your number.</li><li>Copy the <b>Phone number ID</b> and a <b>permanent access token</b> (System User).</li><li>Meta only allows free text to people who messaged you in the last 24 hours. For reminders to anyone else, create and get approval for a <b>Message Template</b> and choose "Approved template" below.</li></ol>`,
      custom: html`<p class="sm">Any gateway that accepts an HTTP POST with JSON. Use <code>{phone}</code>, <code>{message}</code> and <code>{name}</code> in the body.</p>`
    }[prov];
    const pf = {
      evolution: html`${F('apiUrl', 'Server address', wa.provider === 'evolution' ? wa.apiUrl : '', { full: true, placeholder: 'https://wa.yourdomain.com  or  http://123.45.67.89:8080' })}${F('instanceId', 'Instance name', wa.provider === 'evolution' ? wa.instanceId : slug, { help: 'One per company, e.g. ' + slug })}${secret('token', 'API key', wa.provider === 'evolution' && wa.hasToken, 'AUTHENTICATION_API_KEY of the server')}${wa.provider === 'evolution' && /^http:/i.test(wa.apiUrl || '') && !/localhost|127\.0\.0\.1/.test(wa.apiUrl || '') ? html`<p class="full sm warn-txt">The address uses http:// (not encrypted). It works, but https:// is safer for the API key.</p>` : ''}`,
      ultramsg: html`${F('instanceId', 'Instance ID', wa.provider === 'ultramsg' ? wa.instanceId : '', { placeholder: 'instance12345' })}${secret('token', 'Token', wa.provider === 'ultramsg' && wa.hasToken)}`,
      greenapi: html`${F('instanceId', 'idInstance', wa.provider === 'greenapi' ? wa.instanceId : '', { placeholder: '1101000000' })}${secret('token', 'apiTokenInstance', wa.provider === 'greenapi' && wa.hasToken)}${F('apiUrl', 'apiUrl', wa.provider === 'greenapi' ? wa.apiUrl : '', { placeholder: 'https://1101.api.green-api.com', full: true })}`,
      meta: html`${F('phoneNumberId', 'Phone number ID', wa.phoneNumberId)}${secret('token', 'Permanent access token', wa.provider === 'meta' && wa.hasToken)}${F('mode', 'Message type', wa.mode || 'auto', { type: 'select', options: [{ value: 'auto', label: 'Auto: free text, approved template when needed (recommended)' }, { value: 'text', label: 'Free text only (24-hour window)' }, { value: 'template', label: 'Always the approved template' }] })}${F('templateName', 'Template name', wa.templateName, { placeholder: 'e.g. client_reminder' })}${F('templateLang', 'Template language code', wa.templateLang || 'en', { placeholder: 'en / en_US / ur' })}${F('templateParams', 'Template variables, in order', wa.templateParams || '{name}|{task}', { help: 'Separated by |, e.g. {name}|{task}|{date}' })}`,
      custom: html`${F('url', 'Gateway URL', wa.url, { full: true, placeholder: 'https://api.example.com/send' })}${F('headerName', 'Auth header name', wa.headerName, { placeholder: 'e.g. Authorization or x-api-key' })}${secret('token', 'Auth header value', wa.provider === 'custom' && wa.hasToken)}${F('bodyTemplate', 'JSON body', wa.bodyTemplate || '{"phone":"{phone}","message":"{message}"}', { type: 'textarea', rows: 3, full: true })}${F('fileBodyTemplate', 'JSON body for files (optional)', wa.fileBodyTemplate, { type: 'textarea', rows: 2, full: true, placeholder: '{"phone":"{phone}","url":"{file_url}","filename":"{file_name}"}', help: 'Without it, files are sent as a download link.' })}`
    }[prov];
    const mailPreset = Object.entries(AX_MAIL_PRESETS).find(([, p]) => p[0] === em.host);
    return html`<div class="grid2">
      <div class="card"><div class="card-h"><h3>${icon('wa')} WhatsApp</h3>${badge(AX.waLabel()[0], AX.waLabel()[1])}</div>
        <form data-ax-wa class="grid-form"><label class="fld full"><span>Provider</span><select name="provider" data-ax-prov ${ro ? raw('disabled') : ''}>${AX_PROVIDERS.map((p) => html`<option value="${p.value}" ${p.value === prov ? raw('selected') : ''}>${p.label}</option>`)}</select></label>
        <div class="full note">${help}</div>${pf}
        ${ro ? '' : html`<div class="full row-acts" style="justify-content:flex-start"><button class="btn primary" type="submit">Save WhatsApp</button>${wa.provider === 'evolution' && prov === 'evolution' && wa.hasToken ? html`<button type="button" class="btn" data-act="ax:evo-qr">${icon('wa')}<span>Connect WhatsApp</span></button>` : ''}${wa.provider ? html`<button type="button" class="btn ghost" data-act="ax:test-wa">Send test message</button>` : ''}</div>`}</form>
        ${String(Brand.company().dialCode || '').replace(/\D/g, '').length > 4 ? html`<div class="note err sm"><b>Wrong phone country code:</b> Settings › Company has <b>${Brand.company().dialCode}</b>. It must be only the country code, e.g. <b>92</b> (Pakistan), 44 (UK), 971 (UAE). Numbers starting with 0 cannot be sent until you fix it. <a href="#/settings/company">Fix it now</a></div>` : ''}${!String(Brand.company().dialCode || '').replace(/\D/g, '') && AX.contacts().some((c) => /^\s*0/.test(c.phone || '')) ? html`<div class="note warn sm">Some contact numbers start with 0, but no country code is set. Add it in <a href="#/settings/company">Settings › Company › Phone country code</a> (e.g. 92), otherwise those messages cannot be delivered.</div>` : ''}<p class="muted sm">Numbers starting with 0 get your country code${/^\d{1,4}$/.test(String(Brand.company().dialCode || '').replace(/\D/g, '')) ? html` (<b>+${String(Brand.company().dialCode).replace(/\D/g, '')}</b>)` : ''} from Settings › Company. Keep the gap between messages at 3 seconds or more to protect your number.</p></div>
      <div class="card"><div class="card-h"><h3>${icon('wa')} Replies &amp; read receipts</h3>${badge('WhatsApp webhook', 'blue')}</div>
        <p class="sm">Paste this link into your WhatsApp provider. Then client replies come into the <b>Inbox</b> and every message shows <b>Delivered</b> and <b>Read</b>.</p>
        <div class="ax-copy"><input class="inp" readonly value="${AX.hookUrl()}" aria-label="Webhook link" data-hook-url><button type="button" class="btn sm" data-act="ax:copy" data-copy="${AX.hookUrl()}">${icon('copy')}<span>Copy</span></button></div>
        ${(() => { const L = (AX.d.hookLog || []).filter((x) => x.kind !== 'test'); const last = L[0];
          return html`<div class="ax-hookst ${last ? 'ok' : ''}">${last ? html`${icon('check')} <span><b>Last webhook received ${timeAgo(last.at)}</b> from ${last.kind}${last.messages ? ` · ${last.added || 0} new repl${last.added === 1 ? 'y' : 'ies'}` : ''}${last.statuses ? ` · ${last.matched || 0}/${last.statuses} receipt(s) matched` : ''}${!last.messages && !last.statuses ? ' · nothing usable in it' : ''}</span>` : html`${icon('close')} <span><b>No webhook received yet.</b> Paste the link into your provider, save, then send a WhatsApp to your number from another phone.</span>`}</div>
          <p class="sm">${btn('Check webhook', 'ax:hook-test', { icon: 'search', cls: 'sm' })} <span class="muted">Tests if your WhatsApp provider can reach this link from the internet.</span></p>
          ${last && last.sample ? html`<details class="sm ax-hookraw"><summary>Last data received (for support)</summary><pre>${last.sample}</pre></details>` : ''}`; })()}
        ${{
          ultramsg: html`<ol class="sm"><li>UltraMsg dashboard › your instance › <b>Settings</b> › <b>Webhook URL</b>: paste the link.</li><li>Turn on <b>Webhook on Received</b> and <b>Webhook Message Ack</b>, then save.</li></ol>`,
          greenapi: html`<ol class="sm"><li>Green-API console › your instance › <b>Settings</b> › <b>URL for sending notifications</b>: paste the link.</li><li>Turn on <b>Receive notifications about incoming messages</b> and <b>about sent message statuses</b>.</li></ol>`,
          meta: html`<ol class="sm"><li>Meta for Developers › your app › WhatsApp › <b>Configuration</b> › Webhook › Edit.</li><li><b>Callback URL</b>: the link above. <b>Verify token</b>: <code>${(AX.d.hook || {}).k || ''}</code> ${btn('', 'ax:copy', { icon: 'copy', cls: 'icon-btn sm', title: 'Copy verify token', extra: `data-copy="${esc((AX.d.hook || {}).k || '')}"` })}</li><li>Subscribe to the <b>messages</b> field.</li></ol>`,
          evolution: html`<p class="sm">${btn('Set up automatically', 'ax:evo-hook', { icon: 'check', cls: 'sm primary' })}</p><p class="sm muted">Or by hand: Evolution Manager › your instance › <b>Webhook</b>: paste the link, turn it on, and select the events <b>MESSAGES_UPSERT</b> and <b>MESSAGES_UPDATE</b>.</p>`,
          custom: html`<p class="sm">Ask your gateway to POST JSON to the link: <code>{"type":"message","id","from","name","text"}</code> for replies and <code>{"type":"status","id","status":"delivered|read|failed"}</code> for receipts.</p>`
        }[wa.provider || prov] || ''}</div>
      <div class="card"><div class="card-h"><h3>${icon('mail')} E-mail</h3>${badge(AX.mailOk() ? 'Connected' : 'Not connected', AX.mailOk() ? 'green' : 'grey')}</div>
        <form data-ax-em class="grid-form"><label class="fld full"><span>Mail service</span><select data-ax-mailpreset ${ro ? raw('disabled') : ''}><option value="">Other (enter server details)</option>${[['gmail', 'Gmail / Google Workspace'], ['outlook', 'Outlook / Microsoft 365'], ['zoho', 'Zoho Mail'], ['hostinger', 'Hostinger'], ['yahoo', 'Yahoo']].map(([k, l]) => html`<option value="${k}" ${mailPreset && mailPreset[0] === k ? raw('selected') : ''}>${l}</option>`)}</select><small class="help">Gmail: turn on 2-Step Verification, then create an <b>App password</b> (Google Account › Security › App passwords) and paste it below.</small></label>
          ${F('host', 'SMTP server', em.host, { placeholder: 'smtp.gmail.com' })}${F('port', 'Port', em.port || 465, { type: 'number' })}
          ${F('security', 'Security', em.security || 'ssl', { type: 'select', options: [{ value: 'ssl', label: 'SSL/TLS (465)' }, { value: 'starttls', label: 'STARTTLS (587)' }, { value: 'none', label: 'None (not recommended)' }] })}
          ${F('user', 'Username (usually your e-mail)', em.user)}${secret('pass', 'Password / App password', em.hasPass)}
          ${F('fromEmail', 'Send from (e-mail)', em.fromEmail, { type: 'email' })}${F('fromName', 'Sender name', em.fromName || Brand.name())}${F('replyTo', 'Replies go to (optional)', em.replyTo, { type: 'email' })}
          ${ro ? '' : html`<div class="full row-acts" style="justify-content:flex-start"><button class="btn primary" type="submit">Save e-mail</button>${em.host ? html`<button type="button" class="btn ghost" data-act="ax:test-em">Send test e-mail</button>` : ''}</div>`}</form></div>
      <div class="card"><div class="card-h"><h3>${icon('mail')} Reply inbox (e-mail)</h3>${badge(im.enabled ? 'On' : 'Off', im.enabled ? 'green' : 'grey')}</div>
        <p class="sm">Reads new e-mails from your mailbox every few minutes and puts <b>replies from your contacts</b> into the Inbox. Other e-mails are ignored and nothing in your mailbox is changed.</p>
        <form data-ax-imap class="grid-form"><label class="chk full"><input type="checkbox" name="enabled" ${im.enabled ? raw('checked') : ''} ${ro ? raw('disabled') : ''}> <span>Bring e-mail replies into the Inbox</span></label>
          ${F('host', 'IMAP server', im.host || AX_IMAP[em.host] || '', { placeholder: 'imap.gmail.com' })}${F('port', 'Port', im.port || 993, { type: 'number' })}
          ${F('security', 'Security', im.security || 'ssl', { type: 'select', options: [{ value: 'ssl', label: 'SSL/TLS (993)' }, { value: 'none', label: 'None (not recommended)' }] })}
          ${F('user', 'Username', im.user, { placeholder: 'Same as the sending account' })}${secret('pass', 'Password / App password', im.hasPass, 'Leave blank to use the sending account\'s password.')}
          ${AX.d.imap && (AX.d.imap.at || AX.d.imap.err) ? html`<p class="full sm ${AX.d.imap.err ? 'late-txt' : 'muted'}">${AX.d.imap.err ? 'Last check failed: ' + AX.d.imap.err : 'Last checked ' + timeAgo(AX.d.imap.at)}</p>` : ''}
          <p class="full muted sm">Outlook / Microsoft 365 accounts usually block password sign-in for IMAP; Gmail, Zoho, Hostinger and cPanel mail work with a password or app password.</p>
          ${ro ? '' : html`<div class="full row-acts" style="justify-content:flex-start"><button class="btn primary" type="submit">Save reply inbox</button>${im.host ? html`<button type="button" class="btn ghost" data-act="ax:test-imap">Test connection</button>` : ''}</div>`}</form></div>
      <div class="card"><h3>Signature &amp; formal wording</h3><form data-ax-sig class="grid-form">
          ${F('name', 'Signed by (name)', sig.name)}${F('title', 'Designation', sig.title, { placeholder: 'e.g. Client Relations Manager' })}
          ${F('signOff', 'Sign-off', sig.signOff || 'Kind regards,', { type: 'select', options: ['Kind regards,', 'Best regards,', 'Yours sincerely,', 'Yours faithfully,', 'With warm regards,', 'Thank you,'].map((x) => ({ value: x, label: x })) })}
          ${F('tagline', 'E-mail header tagline (optional)', (c.brand || {}).tagline, { placeholder: 'e.g. Tax & Accounting Advisors' })}
          ${F('closing', 'Closing line', sig.closing ?? AX_DEFAULT_CLOSING, { type: 'textarea', rows: 2, full: true })}
          <p class="full muted sm">Company name, phone, website, address and colour come from Settings › Company and your logo colour.</p>
          ${ro ? '' : html`<div class="full"><button class="btn primary" type="submit">Save signature</button></div>`}</form></div>
      <div class="card"><h3>Automatic sending</h3><form data-ax-opt class="grid-form">${F('gapSec', 'Gap between messages (seconds)', c.gapSec || 3, { type: 'number', min: 1, max: 60, help: 'Messages are sent one by one with this pause.' })}${F('tz', 'Time zone', c.tz || Intl.DateTimeFormat().resolvedOptions().timeZone, { help: 'Used for {date} in messages.' })}<label class="chk full"><input type="checkbox" name="trackOpens" ${c.trackOpens === true ? raw('checked') : ''}> <span>Show when an e-mail is <b>opened</b> (adds an invisible image; some mail apps block or pre-load it, and it can push e-mails to <b>spam</b>, so it is off by default)</span></label>${ro ? '' : html`<div class="full"><button class="btn primary" type="submit">Save</button></div>`}</form>
        <div class="note ${AX.d.cron ? 'ok' : ''}">${AX.d.cron ? html`<b>Server scheduler is set up.</b> Tasks are sent at their time even when nobody has the CRM open.` : html`<b>Finish setup on the server (one time):</b> add <code>CRON_SECRET</code> in Vercel › Settings › Environment Variables and call <code>${location.origin}/api/ax-cron?key=YOUR_SECRET</code> every 5 minutes (e.g. free cron-job.org). Until then tasks are sent while a CRM window is open.`}</div></div>
    </div>`;
  },

  mount(root) {
    AX.dirty = false;
    root.querySelectorAll('[data-ax-wa],[data-ax-em],[data-ax-sig],[data-ax-opt],[data-ax-imap]').forEach((f) => f.addEventListener('input', () => { AX.dirty = true; }));
    const wf = root.querySelector('[data-ax-wa]');
    if (wf) {
      const p = wf.querySelector('[data-ax-prov]'); if (p) p.onchange = () => { vs('messaging').prov = p.value; Router.refresh(); };
      bindPwToggle(wf);
      wf.onsubmit = async (e) => {
        e.preventDefault(); const v = Object.fromEntries(new FormData(wf)); v.provider = p.value;
        const old = AX.cfg().wa || {};
        const keep = ['phoneNumberId', 'mode', 'templateName', 'templateLang', 'templateParams', 'instanceId', 'apiUrl', 'url', 'headerName', 'bodyTemplate', 'fileBodyTemplate'];
        const wa = Object.assign({}, ...keep.map((k) => ({ [k]: v[k] !== undefined ? v[k] : (old.provider === v.provider ? old[k] : '') })), { provider: v.provider, token: v.token || '' });
        if (old.provider && old.provider !== v.provider && !v.token) { toast('Enter the token for the new provider', 'warn'); return; }
        if (await AX.run('cfg_save', { cfg: { wa } }, 'WhatsApp settings saved')) AX.checkEvo(true), Auth.audit('edit', 'messaging', `WhatsApp connection saved (${v.provider})`);
      };
    }
    const ef = root.querySelector('[data-ax-em]');
    if (ef) {
      bindPwToggle(ef);
      const ps = ef.querySelector('[data-ax-mailpreset]');
      if (ps) ps.onchange = () => { const x = AX_MAIL_PRESETS[ps.value]; if (!x) return; ef.elements.host.value = x[0]; ef.elements.port.value = x[1]; ef.elements.security.value = x[2]; if (!ef.elements.user.value) ef.elements.user.focus(); };
      ef.elements.user.addEventListener('change', () => { if (!ef.elements.fromEmail.value && /@/.test(ef.elements.user.value)) ef.elements.fromEmail.value = ef.elements.user.value; });
      ef.onsubmit = async (e) => {
        e.preventDefault(); const v = Object.fromEntries(new FormData(ef));
        if (!v.host || !v.fromEmail) { toast('Enter the SMTP server and the "Send from" address', 'warn'); return; }
        if (!AX.cfg().email || !AX.cfg().email.hasPass) { if (!v.pass && v.user) { toast('Enter the password / app password', 'warn'); return; } }
        const dom = (x) => String(x || '').split('@')[1] || ''; const fd = dom(v.fromEmail).toLowerCase(), ud = dom(v.user).toLowerCase();
        if (fd && ud && fd !== ud && !(await confirmDlg(html`"Send from" (<b>${v.fromEmail}</b>) is on a different domain than the login (<b>${v.user}</b>). Mail servers often put such e-mails in <b>spam</b>. Use the same address in both unless your domain is set up to allow it. Save anyway?`))) return;
        if (await AX.run('cfg_save', { cfg: { email: v } }, 'E-mail settings saved')) Auth.audit('edit', 'messaging', `E-mail connection saved (${v.host})`);
      };
    }
    const sf = root.querySelector('[data-ax-sig]');
    if (sf) sf.onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(sf)); const b = AX.brand(); b.tagline = v.tagline; await AX.run('cfg_save', { cfg: { signature: { name: v.name, title: v.title, signOff: v.signOff, closing: v.closing }, brand: b } }, 'Signature saved'); };
    const of = root.querySelector('[data-ax-opt]');
    if (of) of.onsubmit = async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(of)); await AX.run('cfg_save', { cfg: { gapSec: Number(v.gapSec), tz: v.tz, trackOpens: !!of.elements.trackOpens.checked } }, 'Saved'); };
    const imf = root.querySelector('[data-ax-imap]');
    if (imf) {
      bindPwToggle(imf);
      imf.onsubmit = async (e) => {
        e.preventDefault(); const v = Object.fromEntries(new FormData(imf)); v.enabled = imf.elements.enabled.checked;
        if (v.enabled && !v.host) { toast('Enter the IMAP server', 'warn'); return; }
        if (await AX.run('cfg_save', { cfg: { imap: v } }, v.enabled ? 'Reply inbox switched on. New replies will appear in the Inbox.' : 'Reply inbox saved')) { Auth.audit('edit', 'messaging', `Reply inbox ${v.enabled ? 'on' : 'off'} (${v.host})`); if (v.enabled) AX.api('inbox_poll').catch(() => {}); }
      };
    }
  }
};

/* ---------- Actions ---------- */
const axTask = (a) => AX.task(a.dataset.id);
act('ax:reload', () => AX.load());
act('ax:task-new', () => AX.openTask());
act('ax:bulk', () => AX.bulk());
act('ax:fromclients', () => { const ids = Array.from(tstate('clients').sel); if (!ids.length) return; location.hash = '#/messaging';
  // open the picker only after the Messaging page has rendered (a page change closes open windows)
  let n = 0; const go = () => { if ((Router.cur || {}).name === 'messaging' && !Router.pending) requestAnimationFrame(() => setTimeout(() => AX.bulk(ids), 0)); else if (++n < 60) setTimeout(go, 50); }; setTimeout(go, 50); });
/* Clients page: when clients are ticked, the bulk bar also offers "Send message". */
(() => {
  const base = Views.clients && Views.clients.render; if (!base) return;
  Views.clients.render = function (params) {
    const out = base.apply(this, arguments);
    if ((params && params[0]) || !Auth.can('messaging', 'create') || !AX.ready()) return out;
    const s2 = String(out); const i = s2.indexOf('<div class="bulk card"><b>'); if (i < 0) return out;
    const j = s2.indexOf('</b>', i) + 4;
    return raw(s2.slice(0, j) + String(btn('Send message', 'ax:fromclients', { cls: 'sm primary', icon: 'send' })) + s2.slice(j));
  };
})();
act('ax:task-edit', (a) => { const t = axTask(a); if (t) AX.openTask(t); });
act('ax:task-dup', (a) => { const t = axTask(a); if (t) AX.openTask(t, { duplicate: true }); });
act('ax:task-prev', (a) => { const t = axTask(a); if (t) AX.preview(t, AX.contact((t.recipients[0] || {}).cid) || t.recipients[0]); });
act('ax:task-now', async (a) => {
  const t = axTask(a); if (!t || !(await confirmDlg(html`Start sending <b>${t.title}</b> to ${(t.recipients || []).length} contact(s) now?`, { ok: 'Send now' }))) return;
  toast('Sending… you can keep working; the status updates by itself.', 'info');
  const j = await AX.run('send_now', { id: t.id }); if (j) { Auth.audit('edit', 'messaging', `${t.code} sent now (${j.sent} sent, ${j.failed} failed)`); toast(`${j.sent} sent${j.failed ? ` · ${j.failed} failed` : ''}${j.more ? ' · continuing in the background' : ''}`, j.failed ? 'warn' : 'ok'); if (j.more) AX.beat(); }
});
const axStatus = (to, msg) => async (a) => { const t = axTask(a); if (!t) return; if (to === 'cancel' && !(await confirmDlg(html`Cancel <b>${t.title}</b>? Messages already sent stay sent; the rest will not go out.`, { ok: 'Cancel task', danger: true }))) return; if (await AX.run('task_status', { id: t.id, to }, msg)) Auth.audit('edit', 'messaging', `${t.code}: ${to}`); };
act('ax:task-cancel', axStatus('cancel', 'Task cancelled'));
act('ax:task-resume', axStatus('resume', 'Task scheduled'));
act('ax:task-retry', axStatus('retry', 'Failed messages will be sent again now'));
act('ax:task-del', async (a) => { const t = axTask(a); if (!t || !(await confirmDlg(html`Delete task <b>${t.code} · ${t.title}</b> and its delivery history?`, { danger: true, ok: 'Delete' }))) return; if (await AX.run('task_del', { id: t.id }, 'Task deleted')) { Auth.audit('delete', 'messaging', `Deleted ${t.code} "${t.title}"`); if (Router.cur.params[0] === 'task') location.hash = '#/messaging'; } });
act('ax:task-norepeat', axStatus('norepeat', 'This task will not repeat any more'));
act('ax:ct-msg', (a) => { const c = AX.contact(a.dataset.id); if (c) AX.reply({ contact: c }); });
const axIn = (a) => AX.inbox && AX.inbox.items.find((x) => x.id === a.dataset.id);
act('ax:in-reply', (a) => { const x = axIn(a); if (x) AX.reply({ item: x }); });
act('ax:in-read', async (a) => { await AX.api('inbox_read', { ids: [a.dataset.id] }).catch((e) => toast(e.message, 'err')); AX.loadInbox(true); });
act('ax:in-unread', async (a) => { await AX.api('inbox_read', { ids: [a.dataset.id], unread: true }).catch((e) => toast(e.message, 'err')); AX.loadInbox(true); });
act('ax:in-allread', async () => { await AX.api('inbox_read', { all: true }).catch((e) => toast(e.message, 'err')); AX.loadInbox(true); });
act('ax:in-del', async (a) => { if (!(await confirmDlg('Delete this reply from the inbox?', { danger: true, ok: 'Delete' }))) return; await AX.api('inbox_del', { ids: [a.dataset.id] }).catch((e) => toast(e.message, 'err')); AX.loadInbox(true); });
act('ax:in-poll', async () => { toast('Checking the mailbox…', 'info'); try { const r = await AX.api('inbox_poll'); toast(r.err ? 'Could not read the mailbox: ' + r.err : r.started ? 'Connected. New replies from now on will appear here.' : `${r.added || 0} new repl${r.added === 1 ? 'y' : 'ies'}`, r.err ? 'err' : 'ok', { timeout: 6000 }); } catch (e) { toast(e.message, 'err'); } AX.loadInbox(true); AX.load(true); });
act('ax:evo-qr', async () => {
  let r; try { r = await AX.api('wa_connect'); } catch (e) { toast(e.message, 'err', { timeout: 8000 }); return; }
  if (r.state === 'open') { AX.evo = { state: 'open', at: Date.now() }; Router.refresh(); toast('WhatsApp is connected.'); return; }
  let timer = null; let done = false;
  const m = Modal.open({
    title: 'Connect WhatsApp', size: 'sm',
    body: html`<div class="ax-qr"><p class="sm">On your phone open <b>WhatsApp › Settings › Linked devices › Link a device</b> and scan this code.</p><div class="ax-qr-img" data-qr>${r.qr ? html`<img src="${r.qr}" alt="WhatsApp QR code">` : html`<p class="muted">Waiting for the QR code…</p>`}</div>${r.pairingCode ? html`<p class="sm">Or link with phone number code: <code>${r.pairingCode}</code></p>` : ''}<p class="sm muted" data-qs>Waiting for the scan… The code refreshes by itself.</p></div>`,
    foot: html`<button type="button" class="btn ghost" data-close>Close</button>`,
    onClose: () => { done = true; clearTimeout(timer); }
  });
  let n = 0;
  const poll = async () => {
    if (done) return; n++;
    try {
      const st = await AX.api('wa_state');
      if (st.state === 'open') { done = true; AX.evo = { state: 'open', at: Date.now() }; Router.refresh(); m.close(); toast('WhatsApp connected. You can send a test message now.'); Auth.audit('edit', 'messaging', 'WhatsApp linked (Evolution API)'); return; }
      if (n % 8 === 0) { const q = await AX.api('wa_connect'); if (q.qr) m.el.querySelector('[data-qr]').innerHTML = String(html`<img src="${q.qr}" alt="WhatsApp QR code">`); }
    } catch (e) { const el = m.el.querySelector('[data-qs]'); if (el) el.textContent = e.message; }
    if (n < 60) timer = setTimeout(poll, 3000); else { const el = m.el.querySelector('[data-qs]'); if (el) el.textContent = 'Timed out. Close and click Connect WhatsApp again.'; }
  };
  timer = setTimeout(poll, 3000);
});
act('ax:evo-hook', async () => { if (await AX.run('wa_hook', {}, 'Done. Replies and Delivered / Read ticks will now come in.')) Auth.audit('edit', 'messaging', 'WhatsApp webhook set (Evolution API)'); });
act('ax:hook-test', async () => {
  toast('Checking the webhook link from the internet…', 'info');
  let r; try { r = await AX.api('hook_test'); } catch (e) { toast(e.message, 'err', { timeout: 8000 }); return; }
  const msg = {
    ok: html`<p><b>✓ The webhook link works from the internet.</b></p><p>If replies still do not appear: in your WhatsApp provider check that the link is saved exactly as copied and that the options for <b>received messages</b> and <b>message status / ack</b> are on. Then send a WhatsApp to your number from another phone and look at "Last webhook received".</p>`,
    vercel_protection: html`<p><b>✗ Vercel is blocking outside access to your app</b> (Deployment Protection). Your browser works because you are signed in to Vercel, but WhatsApp providers are refused.</p><p><b>Fix:</b> Vercel › your project › <b>Settings › Deployment Protection</b> › <b>Vercel Authentication</b>: set to <b>Disabled</b> (or "Only Preview Deployments") › Save. Open the CRM from its main address (…vercel.app), copy the webhook link again and paste it into your provider.</p>`,
    unreachable: html`<p><b>✗ The link could not be reached.</b> ${r.detail || ''}</p>`
  }[r.reason] || html`<p><b>✗ The link answered with an error (${r.status}).</b></p><p class="sm muted">${r.detail || ''}</p>`;
  Modal.open({ title: 'Webhook check', size: 'md', body: msg, foot: html`<button type="button" class="btn primary" data-close>OK</button>` });
  AX.load(true);
});
act('ax:test-imap', async () => { toast('Connecting…', 'info'); await AX.run('test_imap', {}, 'Reply inbox connection works.'); });
act('ax:copy', async (a) => { const v = a.dataset.copy || ''; try { await navigator.clipboard.writeText(v); toast('Copied'); } catch (e) { const i = a.parentElement.querySelector('input'); if (i) { i.select(); document.execCommand('copy'); toast('Copied'); } else toast(v, 'info', { timeout: 10000 }); } });
act('ax:ct-new', () => AX.openContact());
act('ax:ct-edit', (a) => { const c = AX.contact(a.dataset.id); if (c) AX.openContact(c); });
act('ax:ct-del', async (a) => { const c = AX.contact(a.dataset.id); if (c && (await confirmDlg(html`Delete contact <b>${c.name}</b>?`, { danger: true, ok: 'Delete' }))) { if (await AX.run('contact_del', { ids: [c.id] }, 'Contact deleted')) Auth.audit('delete', 'messaging', `Deleted contact ${c.name}`); } });
act('ax:ct-bulkdel', async () => { const st = tstate('ax-contacts'); const ids = [...st.sel]; if (!(await confirmDlg(`Delete ${ids.length} contact(s)?`, { danger: true, ok: 'Delete' }))) return; if (await AX.run('contact_del', { ids }, `${ids.length} contact(s) deleted`)) { st.sel.clear(); Auth.audit('delete', 'messaging', `Deleted ${ids.length} contacts`); } });
act('ax:ct-task', () => { const st = tstate('ax-contacts'); AX.openTask(null, { contactIds: [...st.sel] }); });
act('ax:ct-crm', () => AX.importCrm());
act('ax:ct-csv', () => AX.importCsv());
act('ax:tpl-new', () => AX.openTemplate());
act('ax:tpl-edit', (a) => AX.openTemplate(+a.dataset.id));
act('ax:tpl-del', async (a) => { const i = +a.dataset.id; const x = AX.templates()[i]; if (!x || !(await confirmDlg(`Delete template "${x.name}"?`, { danger: true, ok: 'Delete' }))) return; Store.commit((s) => { if (!Array.isArray(s.settings.axTemplates)) s.settings.axTemplates = clone(AX_TEMPLATES); s.settings.axTemplates.splice(i, 1); }); });
act('ax:tpl-use', (a) => { const x = AX.templates()[+a.dataset.id]; if (!x) return; AX.openTask({ title: x.name, subject: x.subject, body: x.body, channels: { wa: AX.waOk() || !AX.mailOk(), em: AX.mailOk() }, formal: true, scheduleAt: new Date(Date.now() + 15 * 60000).toISOString(), recipients: [] }, { template: true }); });
act('ax:test-wa', async () => { const to = await promptDlg('Send a test WhatsApp', 'Your WhatsApp number (with country code)', { value: Auth.user.mobile || Brand.company().phone || '', inputmode: 'tel' }); if (to) { toast('Sending test…', 'info'); await AX.run('test_wa', { to, name: Auth.user.name }, 'Test WhatsApp sent. Check your phone.'); } });
act('ax:test-em', async () => { const to = await promptDlg('Send a test e-mail', 'Send the test to', { value: Auth.user.email || Brand.company().email || '', type: 'email' }); if (to) { toast('Sending test…', 'info'); await AX.run('test_email', { to, name: Auth.user.name }, 'Test e-mail sent. Check the inbox (and spam folder).'); } });

/* Start the heartbeat after sign-in; forget data when the company changes. */
const _axEnter = App.enter;
App.enter = function () { _axEnter.apply(this, arguments); if (Auth.can('messaging')) AX.start(); };
const _axLeave = Cloud.leave;
Cloud.leave = function () { AX.d = null; clearInterval(AX.timer); return _axLeave.apply(this, arguments); };
const _axLogout = Auth.logout;
Auth.logout = function () { AX.d = null; clearInterval(AX.timer); return _axLogout.apply(this, arguments); };
if (typeof NT_ICON !== 'undefined') NT_ICON.reply = 'wa'; // bell icon for new replies
