/* ==========================================================================
   modules/messaging/module.js — Email + WhatsApp task module (optional add-on).
   Write a task in plain words ("kal 10 baje sab VIP clients ko WhatsApp karo…"),
   AI turns it into a draft, the task is scheduled, runs at its time and shows
   Completed / Failed. Pending list, calendar, per-recipient results.
   Data: Store.s.msgTasks (synced to the cloud with the rest of the CRM).
   Sending: api/messenger.js (SMTP email, WhatsApp Cloud API / Twilio, Claude AI).
   Without a server (file://) or in "manual" mode the CRM opens WhatsApp / the
   email app for each recipient and you mark the task as sent.
   ========================================================================== */
(() => {
  const ID = 'messaging';
  const API = '/api/messenger';
  const STATUS = {
    pending: ['Pending', 'amber'], due: ['Due now', 'blue'], completed: ['Completed', 'green'],
    partial: ['Partly sent', 'amber'], sending: ['Sending…', 'blue'], failed: ['Failed', 'red'], cancelled: ['Cancelled', 'grey'], repeating: ['Repeating', 'blue']
  };
  const CH = { email: 'Email', whatsapp: 'WhatsApp', both: 'Email + WhatsApp' };
  const MAX_R = 500; // recipients per task (same limit on the server)
  const REP = { none: 'Once', daily: 'Every day', weekly: 'Every week', monthly: 'Every month' };

  const M = {
    modes: { ai: false, email: 'manual', whatsapp: 'manual', cronUrl: '' },
    modesAt: 0, lastResults: 0, chat: [], draft: null, input: '', busy: false, notified: new Set(),

    /* ---------- data ---------- */
    all() { return Store.s.msgTasks || []; },
    visible() { const me = Auth.user && Auth.user.username; return this.all().filter((t) => !Auth.assignedOnly() || t.createdBy === me); },
    byId(id) { return this.all().find((t) => t.id === id); },
    server() { return typeof Cloud !== 'undefined' && Cloud.linked(); },
    async api(action, body = {}) {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action, token: Cloud.st.token }, body)) });
      let j = {}; try { j = await r.json(); } catch (e) { /* not JSON */ }
      if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; throw e; }
      return j;
    },
    async loadModes(force) {
      if (!this.server()) { this.modes = { ai: false, email: 'manual', whatsapp: 'manual', cronUrl: '' }; return; }
      if (!force && Date.now() - this.modesAt < 300000) return;
      try { this.modes = await this.api('status'); this.modesAt = Date.now(); } catch (e) { /* keep last */ }
    },

    /* ---------- schedule ---------- */
    step(d, rep) { const x = new Date(d); if (rep === 'daily') x.setUTCDate(x.getUTCDate() + 1); else if (rep === 'weekly') x.setUTCDate(x.getUTCDate() + 7); else if (rep === 'monthly') x.setUTCMonth(x.getUTCMonth() + 1); else return null; return x; },
    dueOcc(t, now = Date.now()) {
      let d = new Date(t.scheduledAt); if (isNaN(d) || d.getTime() > now) return null;
      if (!t.repeat || t.repeat === 'none') return d.toISOString();
      for (let i = 0; i < 5000; i++) { const n = this.step(d, t.repeat); if (!n || n.getTime() > now) break; d = n; }
      return d.toISOString();
    },
    nextOcc(t, now = Date.now()) {
      let d = new Date(t.scheduledAt); if (isNaN(d)) return null;
      if (d.getTime() > now) return d.toISOString();
      if (!t.repeat || t.repeat === 'none') return null;
      for (let i = 0; i < 5000; i++) { d = this.step(d, t.repeat); if (!d) return null; if (d.getTime() > now) return d.toISOString(); }
      return null;
    },
    occIn(t, from, to) {
      const out = []; let d = new Date(t.scheduledAt); if (isNaN(d)) return out;
      for (let i = 0; i < 5000 && d && d.getTime() <= to; i++) { if (d.getTime() >= from) out.push(d.toISOString()); if (!t.repeat || t.repeat === 'none') break; d = this.step(d, t.repeat); }
      return out;
    },
    run(t, occ) { return (t.runs || []).find((r) => r.at === occ); },
    runStatus(r) { if (!r) return null; if (r.sending) return 'sending'; if (r.manualLeft && !r.manualDone) return 'due'; return r.ok || r.manualDone ? 'completed' : r.partial ? 'partial' : 'failed'; },
    status(t) {
      if (t.status === 'cancelled') return 'cancelled';
      const occ = this.dueOcc(t);
      if (!occ) return 'pending';
      const r = this.run(t, occ);
      if (!r) return 'due';
      if (t.repeat && t.repeat !== 'none') return this.runStatus(r) === 'due' ? 'due' : 'repeating';
      return this.runStatus(r);
    },
    lastRun(t) { return (t.runs || []).slice().sort((a, b) => String(b.ranAt).localeCompare(String(a.ranAt)))[0]; },
    /* Channels of a task that have to be sent by hand (manual mode or no server). */
    manualChannels(t) {
      const out = []; const m = this.server() ? this.modes : { email: 'manual', whatsapp: 'manual' };
      if (t.channel !== 'whatsapp' && m.email === 'manual') out.push('email');
      if (t.channel !== 'email' && m.whatsapp === 'manual') out.push('whatsapp');
      return out;
    },
    autoChannels(t) { const man = this.manualChannels(t); return ['email', 'whatsapp'].filter((c) => (t.channel === c || t.channel === 'both') && !man.includes(c)); },

    /* ---------- recipients ---------- */
    phoneOf(c) { return c.whatsapp || c.mobile || ''; },
    fromClient(c) { return { clientId: c.id, code: c.code || '', name: c.name, email: c.email || '', phone: this.phoneOf(c) }; },
    resolve(targets) {
      const out = []; const seen = new Set(); const cls = Auth.clients();
      const add = (r) => { const k = r.clientId || (r.email || '').toLowerCase() || (r.phone || '').replace(/\D/g, '') || r.name; if (!k || seen.has(k)) return; seen.add(k); out.push(r); };
      (targets || []).forEach((t) => {
        if (t.kind === 'client') { const c = cls.find((x) => x.id === t.ref); if (c) add(this.fromClient(c)); else if (t.name) add({ name: t.name, email: t.email || '', phone: t.phone || '' }); }
        else if (t.kind === 'tag') cls.filter((c) => (c.tags || []).includes(t.ref)).forEach((c) => add(this.fromClient(c)));
        else if (t.kind === 'all_clients') cls.forEach((c) => add(this.fromClient(c)));
        else add({ name: t.name || t.email || t.phone || 'Recipient', email: t.email || '', phone: t.phone || '' });
      });
      return out;
    },
    candidates(text) {
      const cls = Auth.clients(); if (cls.length <= 150) return cls;
      const words = String(text).toLowerCase().split(/[^\p{L}\p{N}@.+]+/u).filter((w) => w.length >= 3);
      return cls.filter((c) => words.some((w) => [c.name, c.code, c.email, c.businessName].some((v) => v && String(v).toLowerCase().includes(w)))).slice(0, 150);
    },
    tagsInfo() { const cls = Auth.clients(); return Lists.all('tags').map((t) => ({ id: t.id, name: t.name, count: cls.filter((c) => (c.tags || []).includes(t.id)).length })); },

    /* ---------- AI ---------- */
    async interpret(text) {
      const prev = this.draft ? { title: this.draft.title, channel: this.draft.channel, targets: this.draft.targets, subject: this.draft.subject, message: this.draft.message, scheduled_at: this.draft.scheduled_at, repeat: this.draft.repeat } : null;
      await this.loadModes();
      let d = null, engine = 'rules', warning = '';
      if (this.server() && this.modes.ai) {
        const tagName = (id) => Lists.name('tags', id);
        try {
          d = await this.api('interpret', {
            instruction: text, previousDraft: prev, now: new Date().toString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            company: Brand.name(), totalClients: Auth.clients().length, tags: this.tagsInfo(),
            clients: this.candidates(text).map((c) => ({ id: c.id, code: c.code, name: c.name, email: c.email, phone: this.phoneOf(c), tags: (c.tags || []).map(tagName) }))
          });
          engine = 'claude';
        } catch (e) { warning = 'AI: ' + e.message + '. The simple reader was used instead.'; }
      } else if (this.server()) warning = 'AI key is not set (Settings › Modules › Messaging). The simple reader was used.';
      if (!d) d = this.rules(text, prev);
      d.engine = engine; d.warning = warning;
      d.recipients = this.resolve(d.targets);
      return d;
    },
    /* Simple reader used without AI: names, tags, emails, numbers, times. */
    rules(text, prev) {
      const t = text.toLowerCase();
      const d = prev ? clone(prev) : { title: '', channel: 'whatsapp', targets: [], subject: '', message: '', scheduled_at: '', repeat: 'none', questions: [], summary: '' };
      const wa = /whats\s?app|watsapp|whatsap|\bwa\b/.test(t), em = /e-?mail|\bmail\b/.test(t);
      if (wa && em) d.channel = 'both'; else if (em) d.channel = 'email'; else if (wa) d.channel = 'whatsapp';
      const T = d.targets = d.targets || [];
      const has = (k, r) => T.some((x) => x.kind === k && x.ref === r);
      (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).forEach((e) => T.push({ kind: 'custom', ref: '', name: e.split('@')[0], email: e, phone: '' }));
      (text.match(/\+?\d[\d\s-]{8,14}\d/g) || []).forEach((p) => T.push({ kind: 'custom', ref: '', name: p.trim(), email: '', phone: p.replace(/[\s-]/g, '') }));
      if (/\b(sab|sare|saare|tamam|all)\b.{0,12}\b(client|clients|customer|customers)\b/.test(t) && !has('all_clients', '')) T.push({ kind: 'all_clients', ref: '', name: '', email: '', phone: '' });
      Lists.all('tags').forEach((g) => { if (t.includes(g.name.toLowerCase()) && !has('tag', g.id)) T.push({ kind: 'tag', ref: g.id, name: g.name, email: '', phone: '' }); });
      Auth.clients().forEach((c) => { const n = String(c.name || '').toLowerCase(); const first = n.split(/\s+/)[0]; if (n && (t.includes(n) || (first.length > 2 && new RegExp('\\b' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t)) || (c.code && new RegExp('\\b' + c.code.toLowerCase() + '\\b').test(t))) && !has('client', c.id)) T.push({ kind: 'client', ref: c.id, name: c.name, email: '', phone: '' }); });
      const q = text.match(/["“](.+?)["”]/s);
      if (q) d.message = q[1]; else if (!d.message) d.message = `Dear {name},\n\n${text}\n\n{company}`;
      if (!d.subject && d.channel !== 'whatsapp') d.subject = (text.match(/subject:\s*(.+)/i) || [])[1] || text.slice(0, 60);
      if (!d.title) d.title = text.replace(/["“].*?["”]/gs, '').slice(0, 60).trim() || 'Message task';
      const when = this.parseWhen(t); if (when) d.scheduled_at = when.toISOString();
      if (/daily|\broz\b|har din|every day/.test(t)) d.repeat = 'daily'; else if (/weekly|har hafte|every week/.test(t)) d.repeat = 'weekly'; else if (/monthly|har mahine|every month/.test(t)) d.repeat = 'monthly';
      d.questions = T.length ? [] : ['Kis ko bhejna hai? Client ka naam, tag, email ya number likhein.'];
      d.summary = `${CH[d.channel]} · ${d.scheduled_at ? fmtDateTime(d.scheduled_at) : 'abhi'}${d.repeat !== 'none' ? ' · ' + REP[d.repeat] : ''}`;
      return d;
    },
    parseWhen(t) {
      const now = new Date(); const d = new Date(now);
      if (/\babhi\b|\bnow\b/.test(t)) return null;
      const h = t.match(/(\d+)\s*(ghant|hour)/); if (h) return new Date(now.getTime() + h[1] * 3600e3);
      const mi = t.match(/(\d+)\s*(minute|mint|min)\b/); if (mi) return new Date(now.getTime() + mi[1] * 60e3);
      const rel = /parson|day after/.test(t) ? 2 : /\bkal\b|tomorrow/.test(t) ? 1 : 0; d.setDate(d.getDate() + rel);
      const dm = t.match(/(\d{4})-(\d{2})-(\d{2})/); if (dm) d.setFullYear(+dm[1], +dm[2] - 1, +dm[3]);
      const hm = t.match(/(\d{1,2})(?::(\d{2}))?\s*(baje|bje|am|pm)/);
      if (!hm && !dm && !rel) return null;
      let hr = hm ? +hm[1] : 10; const mn = hm && hm[2] ? +hm[2] : 0;
      if (hm && hr < 12 && (hm[3] === 'pm' || /shaam|sham|raat|dopahar|evening|night/.test(t))) hr += 12;
      d.setHours(hr, mn, 0, 0);
      if (d < now && !rel && !dm) d.setDate(d.getDate() + 1);
      return d;
    },

    /* ---------- saving ---------- */
    nextCode() { const s = Store.s; s.counters.msg = (s.counters.msg || 0) + 1; return 'MSG-' + pad(s.counters.msg, 4); },
    save(vals, existing) {
      const now = new Date().toISOString();
      if (existing) {
        const old = clone(existing);
        Store.commit(() => { Object.assign(existing, vals, { updatedAt: now, updatedBy: Auth.user.username }); });
        Auth.audit('edit', ID, `Message task ${existing.code} edited`, { recordId: existing.id, old: { title: old.title, scheduledAt: old.scheduledAt }, new: { title: vals.title, scheduledAt: vals.scheduledAt } });
        toast(`${existing.code} updated`); return existing;
      }
      const rec = Object.assign({ id: uid('msg'), status: 'active', runs: [], createdAt: now, createdBy: Auth.user.username }, vals);
      Store.commit((s) => { s.msgTasks = s.msgTasks || []; rec.code = this.nextCode(); s.msgTasks.push(rec); });
      Auth.audit('create', ID, `Message task ${rec.code} "${rec.title}" scheduled`, { recordId: rec.id });
      toast(`${rec.code} scheduled for ${fmtDateTime(rec.scheduledAt)}`);
      setTimeout(() => this.tick(), 3500);
      return rec;
    },
    fill(text, r) { return Tpl.fill(text, { name: r.name || '', client: r.name || '', code: r.code || '' }); },

    /* ---------- background runner (while the CRM is open) ---------- */
    async tick() {
      if (!Auth.user || Auth.locked || !CRMModules.enabled(ID) || !Auth.can(ID) || this.busy) return;
      this.busy = true;
      try {
        if (this.server()) {
          await this.loadModes();
          const dueAuto = this.all().some((t) => { const s = this.status(t); return s === 'due' && !this.run(t, this.dueOcc(t)) && this.autoChannels(t).length; }) || this.all().some((t) => (t.runs || []).some((r) => r.sending));
          if (dueAuto && !Cloud.busy) {
            // make sure the server has the latest tasks before it sends
            if (Store.saveTimer) Store.saveNow();
            if (Cloud.timer) { clearTimeout(Cloud.timer); Cloud.timer = null; await Cloud.push(); }
            const r = await this.api('run'); if (r.ran) await this.syncResults(true);
          }
          if (Date.now() - this.lastResults > 60000) await this.syncResults();
        }
        this.notifyManual();
      } catch (e) { /* offline: try again next minute */ }
      this.busy = false;
    },
    async syncResults(announce) {
      if (!this.server()) return;
      const j = await this.api('results'); this.lastResults = Date.now();
      const changes = [];
      (j.results || []).forEach((res) => {
        const t = this.byId(res.taskId); if (!t) return;
        const ex = (t.runs || []).find((r) => r.at === res.at);
        if (!ex) changes.push([t, null, res]); else if (ex.ranAt !== res.ranAt && ex.mode !== 'manual') changes.push([t, ex, res]);
      });
      if (!changes.length) return;
      Store.commit(() => changes.forEach(([t, ex, res]) => {
        const r = Object.assign({}, res); delete r.taskId;
        if (ex) Object.assign(ex, r, { manualDone: ex.manualDone }); else { t.runs = t.runs || []; t.runs.push(r); if (t.runs.length > 400) t.runs.splice(0, t.runs.length - 400); }
      }));
      if (announce) changes.filter(([, , res]) => !res.sending).forEach(([t, , res]) => toast(`${t.code}: ${res.summary}`, res.ok ? 'ok' : 'warn', { timeout: 6000 }));
    },
    notifyManual() {
      this.visible().forEach((t) => {
        if (this.status(t) !== 'due' || !this.manualChannels(t).length) return;
        const occ = this.dueOcc(t); const key = 'msg:' + t.id + ':' + occ;
        if (this.notified.has(key)) return; this.notified.add(key);
        Notify.push(Auth.user.id, 'messaging', `Message due: ${t.code}`, `${t.title}: send it now from the Messaging page.`, '#/messaging?open=' + t.id, key);
      });
    },

    /* ---------- dialogs ---------- */
    editor(d = {}, existing = null) {
      const t = existing || {};
      const recips = clone(existing ? existing.recipients : (d.recipients || []));
      const sched = existing ? existing.scheduledAt : d.scheduled_at;
      const local = (iso) => { if (!iso) return ''; const x = new Date(iso); return isNaN(x) ? '' : `${isoDate(x)}T${pad(x.getHours(), 2)}:${pad(x.getMinutes(), 2)}`; };
      const v = { title: t.title || d.title || '', channel: t.channel || d.channel || 'whatsapp', subject: t.subject ?? d.subject ?? '', message: t.message ?? d.message ?? '', when: local(sched), repeat: t.repeat || d.repeat || 'none' };
      const note = !existing && (d.summary || (d.questions || []).length || d.warning) ? html`<div class="note ${(d.questions || []).length || d.warning ? 'warn' : ''}">${d.engine === 'claude' ? html`<b>AI:</b> ` : ''}${d.summary || ''}${(d.questions || []).length ? html`<br><b>Please check:</b> ${d.questions.join(' · ')}` : ''}${d.warning ? html`<br><small>${d.warning}</small>` : ''}</div>` : '';
      const clientOptions = Auth.clients().slice().sort((a, b) => a.name.localeCompare(b.name));
      Modal.open({
        title: existing ? `Edit ${existing.code}` : 'Check and schedule message', size: 'lg',
        body: html`${note}<form class="grid-form msg-form" novalidate data-msgf>
          <label class="fld full"><span>Title<b class="req">*</b></span><input name="title" value="${v.title}" required><small class="err" data-err-for="title"></small></label>
          <label class="fld"><span>Send by</span><select name="channel">${Object.entries(CH).map(([k, l]) => html`<option value="${k}" ${k === v.channel ? raw('selected') : ''}>${l}</option>`)}</select></label>
          <label class="fld"><span>Repeat</span><select name="repeat">${Object.entries(REP).map(([k, l]) => html`<option value="${k}" ${k === v.repeat ? raw('selected') : ''}>${l}</option>`)}</select></label>
          <div class="fld full"><span>Recipients<b class="req">*</b> <small class="muted" data-rcount></small></span><div class="msg-recips" data-recips></div>
            <div class="msg-add"><input class="inp" list="msg-cl-list" placeholder="Add a client: type name or code" data-addclient><datalist id="msg-cl-list">${clientOptions.map((c) => html`<option value="${c.code} · ${c.name}"></option>`)}</datalist>
            <select class="inp" data-addtag><option value="">Add a client group (tag)…</option><option value="__all">All clients (${clientOptions.length})</option>${this.tagsInfo().map((g) => html`<option value="${g.id}">${g.name} (${g.count})</option>`)}</select>
            <button type="button" class="btn sm ghost" data-addother>${icon('plus')}<span>Other person</span></button></div><small class="err" data-err-for="recipients"></small></div>
          <label class="fld full" data-subj><span>Email subject</span><input name="subject" value="${v.subject}"></label>
          <label class="fld full"><span>Message<b class="req">*</b></span><textarea name="message" rows="7" required>${v.message}</textarea><small class="help">{name} becomes each person's name, {company} your company name.</small><small class="err" data-err-for="message"></small></label>
          <div class="fld"><span>When to send</span><div class="msg-when"><label class="chk"><input type="radio" name="whenMode" value="now" ${v.when ? '' : raw('checked')}> <span>Send now</span></label><label class="chk"><input type="radio" name="whenMode" value="later" ${v.when ? raw('checked') : ''}> <span>Schedule for later</span></label></div>
            <input type="datetime-local" class="inp" name="when" value="${v.when}" aria-label="Send at" data-whenin><small class="err" data-err-for="when"></small></div>
          <div class="fld"><span>How it is sent</span><small class="muted" data-how></small></div>
        </form>`,
        foot: html`<span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-save>${icon('send')}<span data-savel>${existing ? 'Save' : 'Schedule'}</span></button>`,
        onMount: (el, m) => {
          const f = el.querySelector('[data-msgf]');
          const draw = () => {
            const ch = f.channel.value;
            el.querySelector('[data-recips]').innerHTML = String(html`${recips.length ? '' : html`<p class="muted sm">No recipients yet.</p>`}${recips.map((r, i) => html`<div class="msg-rec"><span class="msg-rn"><b>${r.name || '—'}</b>${r.code ? html` <code>${r.code}</code>` : ''}</span>
              <input class="inp sm" placeholder="Email" value="${r.email || ''}" data-ri="${i}" data-rk="email" ${ch === 'whatsapp' ? raw('hidden') : ''}><input class="inp sm" placeholder="WhatsApp number" value="${r.phone || ''}" data-ri="${i}" data-rk="phone" ${ch === 'email' ? raw('hidden') : ''}>
              <button type="button" class="icon-btn sm" data-rdel="${i}" aria-label="Remove">${icon('close')}</button></div>`)}`);
            const missE = ch !== 'whatsapp' ? recips.filter((r) => !r.email).length : 0, missW = ch !== 'email' ? recips.filter((r) => !r.phone).length : 0;
            el.querySelector('[data-rcount]').textContent = `${recips.length} selected${missE ? ` · ${missE} without email` : ''}${missW ? ` · ${missW} without WhatsApp` : ''}`;
            el.querySelector('[data-subj]').hidden = ch === 'whatsapp';
            const now = f.whenMode.value === 'now'; el.querySelector('[data-whenin]').hidden = now;
            el.querySelector('[data-savel]').textContent = existing ? 'Save' : now ? `Send now${recips.length > 1 ? ` to ${recips.length}` : ''}` : `Schedule${recips.length > 1 ? ` for ${recips.length}` : ''}`;
            const man = this.manualChannels({ channel: ch }); const auto = this.autoChannels({ channel: ch });
            el.querySelector('[data-how]').textContent = (auto.length ? `Automatic: ${auto.map((c) => CH[c]).join(', ')}. ` : '') + (man.length ? `By hand: ${man.map((c) => CH[c]).join(', ')} (the CRM opens it for you at the time).` : '');
            $$('[data-ri]', el).forEach((inp) => inp.oninput = () => { recips[+inp.dataset.ri][inp.dataset.rk] = inp.value.trim(); });
            $$('[data-rdel]', el).forEach((b) => b.onclick = () => { recips.splice(+b.dataset.rdel, 1); draw(); });
          };
          const push = (list) => { list.forEach((r) => { if (!recips.some((x) => (r.clientId && x.clientId === r.clientId))) recips.push(r); }); draw(); };
          f.channel.onchange = draw; $$('[name=whenMode]', f).forEach((r) => r.onchange = () => { draw(); if (r.value === 'later' && r.checked && !f.when.value) { const x = new Date(Date.now() + 3600e3); x.setMinutes(0); f.when.value = local(x.toISOString()); } });
          const ac = el.querySelector('[data-addclient]');
          ac.onchange = () => { const code = ac.value.split(' · ')[0].trim(); const c = clientOptions.find((x) => x.code === code); if (c) push([this.fromClient(c)]); ac.value = ''; };
          el.querySelector('[data-addtag]').onchange = (e) => { const v2 = e.target.value; if (v2) push(this.resolve([v2 === '__all' ? { kind: 'all_clients' } : { kind: 'tag', ref: v2 }])); e.target.value = ''; };
          el.querySelector('[data-addother]').onclick = () => { recips.push({ name: 'New person', email: '', phone: '' }); draw(); const ins = $$('.msg-rec', el); const last = ins[ins.length - 1]; if (last) last.querySelector('input:not([hidden])').focus(); };
          draw();
          el.querySelector('[data-save]').onclick = async () => {
            const ch = f.channel.value; const errs = {};
            const list = recips.filter((r) => (ch !== 'whatsapp' && r.email) || (ch !== 'email' && r.phone));
            if (!f.title.value.trim()) errs.title = 'Enter a title';
            if (!list.length) errs.recipients = 'Add at least one person with ' + (ch === 'email' ? 'an email address' : ch === 'whatsapp' ? 'a WhatsApp number' : 'an email or WhatsApp number');
            if (!f.message.value.trim()) errs.message = 'Write the message';
            const bad = recips.find((r) => r.email && Valid.email(r.email)); if (bad) errs.recipients = `Email of ${bad.name} is not valid`;
            const sendNow = f.whenMode.value === 'now';
            const when = sendNow ? new Date() : new Date(f.when.value);
            if (!sendNow && (!f.when.value || isNaN(when))) errs.when = 'Pick the date and time';
            if (Object.keys(errs).length) { showErrors(f, errs); return; }
            if (sendNow && !existing && list.length > 1 && !(await confirmDlg(html`Send <b>${f.title.value.trim()}</b> to <b>${list.length} people</b> now?`, { ok: 'Send now' }))) return;
            const vals = { title: f.title.value.trim(), channel: ch, recipients: list, subject: f.subject.value.trim(), message: f.message.value, scheduledAt: when.toISOString(), repeat: f.repeat.value, instruction: existing ? existing.instruction : (d.instruction || '') };
            const rec = this.save(vals, existing);
            if (!existing) { this.chat.push({ me: false, text: `${rec.code} scheduled: ${fmtDateTime(rec.scheduledAt)}, ${list.length} recipient(s).` }); this.draft = null; }
            m.close();
          };
        }
      });
    },
    /* Pick many contacts at once (select all / by tag / search), then write one message for all of them. */
    bulk(preset = []) {
      const all = Auth.clients().filter((c) => !c.archived).slice().sort((a, b) => a.name.localeCompare(b.name));
      const sel = new Set(preset); const tags = this.tagsInfo().filter((g) => g.count);
      const st = { q: '', tag: '', ch: 'whatsapp' };
      const has = (c) => st.ch === 'email' ? !!c.email : st.ch === 'whatsapp' ? !!this.phoneOf(c) : !!(c.email || this.phoneOf(c));
      const shown = () => all.filter((c) => (!st.tag || (c.tags || []).includes(st.tag)) && textMatch(st.q, c.name, c.code, c.email, c.mobile, c.whatsapp, c.businessName));
      Modal.open({
        title: 'Send to many contacts', size: 'lg',
        body: html`<p class="muted sm">Tick the contacts (or "Select all"), then press Next to write one message for all of them. {name} in the message becomes each person's own name.</p>
          <div class="msg-bulk-f"><select class="inp" data-bch aria-label="Send by">${Object.entries(CH).map(([k, l]) => html`<option value="${k}" ${k === st.ch ? raw('selected') : ''}>${l}</option>`)}</select>
          <input class="inp" type="search" placeholder="Search name, code, phone, email…" data-bq aria-label="Search contacts">
          <select class="inp" data-btag aria-label="Filter by tag"><option value="">All tags</option>${tags.map((g) => html`<option value="${g.id}">${g.name} (${g.count})</option>`)}</select></div>
          <div class="row-between wrap msg-bulk-bar"><label class="chk"><input type="checkbox" data-ball> <span data-balll>Select all</span></label><span><b data-bcount>0</b> selected <button type="button" class="btn sm ghost" data-bclear>Clear</button></span></div>
          <div class="tbl-wrap msg-bulk-list"><table class="tbl"><thead><tr><th class="cb"></th><th>Contact</th><th>Email</th><th>WhatsApp</th><th>Tags</th></tr></thead><tbody data-brows></tbody></table></div>`,
        foot: html`<span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-bnext disabled>${icon('send')}<span data-bnextl>Next: write message</span></button>`,
        onMount: (el, m) => {
          const q = (s2) => el.querySelector(s2);
          const draw = () => {
            const rows = shown(); const ok = rows.filter(has);
            q('[data-brows]').innerHTML = String(rows.length ? html`${rows.slice(0, 1000).map((c) => { const can = has(c); return html`<tr class="${can ? '' : 'msg-off'}"><td class="cb"><input type="checkbox" data-bid="${c.id}" ${sel.has(c.id) && can ? raw('checked') : ''} ${can ? '' : raw('disabled')} aria-label="Select ${c.name}"></td>
              <td><b>${c.name}</b> <code>${c.code || ''}</code></td><td>${c.email || html`<small class="muted">—</small>`}</td><td>${this.phoneOf(c) || html`<small class="muted">—</small>`}</td><td>${(c.tags || []).map((t) => listBadge('tags', t))}</td></tr>`; })}` : html`<tr><td colspan="5" class="muted">No contacts match.</td></tr>`);
            const n = all.filter((c) => sel.has(c.id) && has(c)).length;
            q('[data-bcount]').textContent = n;
            const allOn = ok.length > 0 && ok.every((c) => sel.has(c.id)); q('[data-ball]').checked = allOn; q('[data-ball]').indeterminate = !allOn && ok.some((c) => sel.has(c.id));
            q('[data-balll]').textContent = `Select all${st.q || st.tag ? ' shown' : ''} (${ok.length})`;
            q('[data-bnext]').disabled = !n; q('[data-bnextl]').textContent = n ? `Next: write message for ${n}` : 'Next: write message';
            $$('[data-bid]', el).forEach((b) => b.onchange = () => { if (b.checked) sel.add(b.dataset.bid); else sel.delete(b.dataset.bid); draw(); });
          };
          q('[data-bch]').onchange = (e) => { st.ch = e.target.value; draw(); };
          q('[data-bq]').oninput = (e) => { st.q = e.target.value; draw(); };
          q('[data-btag]').onchange = (e) => { st.tag = e.target.value; draw(); };
          q('[data-ball]').onchange = (e) => { shown().filter(has).forEach((c) => (e.target.checked ? sel.add(c.id) : sel.delete(c.id))); draw(); };
          q('[data-bclear]').onclick = () => { sel.clear(); draw(); };
          q('[data-bnext]').onclick = () => {
            const list = all.filter((c) => sel.has(c.id) && has(c)).map((c) => this.fromClient(c));
            m.close(); this.editor({ channel: st.ch, recipients: list.slice(0, MAX_R), warning: list.length > MAX_R ? `Only the first ${MAX_R} contacts were added (limit for one task). Make a second task for the rest.` : '' });
          };
          draw(); q('[data-bq]').focus();
        }
      });
    },
    detail(t) {
      const st = this.status(t); const occ = this.dueOcc(t); const man = this.manualChannels(t);
      const needHand = st === 'due' && man.length;
      const runs = (t.runs || []).slice().sort((a, b) => String(b.ranAt).localeCompare(String(a.ranAt)));
      const next = this.nextOcc(t);
      const canE = Auth.can(ID, 'edit');
      const doneOnce = t.repeat === 'none' && this.status(t) === 'completed';
      Modal.open({
        title: `${t.code} · ${t.title}`, size: 'lg',
        body: html`<div class="row-acts" style="justify-content:flex-start">${badge(STATUS[st][0], STATUS[st][1])} ${badge(CH[t.channel], 'blue')} ${t.repeat !== 'none' ? badge(REP[t.repeat], 'grey') : ''}</div>
          ${kv([['Scheduled', fmtDateTime(t.scheduledAt)], ['Next send', next ? fmtDateTime(next) : '—'], ['Recipients', `${t.recipients.length}: ` + t.recipients.slice(0, 8).map((r) => r.name).join(', ') + (t.recipients.length > 8 ? '…' : '')], t.subject && t.channel !== 'whatsapp' ? ['Subject', t.subject] : null, ['Created', `${fmtDateTime(t.createdAt)} by ${t.createdBy || ''}`], t.instruction ? ['Your instruction', t.instruction] : null])}
          <div class="msg-pre">${t.message}</div>
          ${needHand ? html`<div class="card msg-manual"><h3>${icon('send')} Send by hand (${man.map((c) => CH[c]).join(' + ')})</h3><p class="muted sm">Click each button: WhatsApp / your email app opens with the message ready. Then press "Mark as sent".</p>
            <ul class="list">${t.recipients.map((r) => html`<li class="row-between wrap"><span><b>${r.name}</b> <small class="muted">${[r.email, r.phone].filter(Boolean).join(' · ')}</small></span><span class="row-acts">
              ${man.includes('whatsapp') && r.phone ? html`<a class="btn sm wa" target="_blank" rel="noopener" href="https://wa.me/${Contact.waNumber(r.phone)}?text=${encodeURIComponent(this.fill(t.message, r))}">${icon('wa')}<span>WhatsApp</span></a>` : ''}
              ${man.includes('email') && r.email ? html`<a class="btn sm ghost" href="mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent(this.fill(t.subject, r))}&body=${encodeURIComponent(this.fill(t.message, r))}">${icon('mail')}<span>Email</span></a>` : ''}</span></li>`)}</ul>
            <div class="row-acts">${btn('Mark as sent', 'msg:manualdone', { id: t.id, cls: 'primary', icon: 'check' })}</div></div>` : ''}
          <h3>Results</h3>${runs.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>When</th><th>Result</th><th>Details</th></tr></thead><tbody>${runs.map((r) => { const rs = this.runStatus(r); return html`<tr><td>${fmtDateTime(r.ranAt)}<br><small class="muted">${r.mode === 'manual' ? 'sent by hand' : r.mode === 'now' ? 'run now' : 'scheduled ' + fmtDateTime(r.at)}</small></td><td>${badge(STATUS[rs][0], STATUS[rs][1])}<br><small>${r.summary || ''}</small></td><td>${(r.results || []).length ? html`<details><summary>${r.results.length} message(s)</summary><ul class="msg-res">${r.results.map((x) => html`<li>${x.ok ? '✅' : x.manual ? (r.manualDone ? '✅' : '✋') : '❌'} ${x.to} <small class="muted">${x.channel} ${x.address || ''}: ${x.manual && r.manualDone ? 'sent by hand' : x.info}</small></li>`)}</ul></details>` : '—'}</td></tr>`; })}</tbody></table></div>` : html`<p class="muted">Not sent yet.</p>`}`,
        foot: html`${Auth.can(ID, 'delete') ? btn('Delete', 'msg:del', { id: t.id, cls: 'ghost danger-txt', icon: 'trash' }) : ''}<span class="grow"></span>
          ${Auth.can(ID, 'create') ? btn('Duplicate', 'msg:dup', { id: t.id, cls: 'ghost' }) : ''}
          ${canE && t.status !== 'cancelled' && !doneOnce ? btn('Cancel task', 'msg:cancel', { id: t.id, cls: 'ghost' }) : ''}${canE && t.status === 'cancelled' ? btn('Restore', 'msg:restore', { id: t.id, cls: 'ghost' }) : ''}
          ${canE && t.status !== 'cancelled' && !doneOnce ? btn('Edit', 'msg:edit', { id: t.id, cls: 'ghost', icon: 'edit' }) : ''}
          ${canE && this.server() && this.autoChannels(t).length && t.status !== 'cancelled' ? btn(doneOnce ? 'Send again' : 'Send now', 'msg:runnow', { id: t.id, cls: 'primary', icon: 'send' }) : ''}`
      });
    },
    settings() {
      if (!M.server()) {
        Modal.open({ title: 'Messaging settings', size: 'md', body: html`<div class="note warn">This copy of the CRM is not connected to the cloud server, so messages are sent by hand: at the scheduled time the CRM opens WhatsApp or your email app with the message ready. To send automatically and use AI, open the CRM from your Vercel link.</div>`, foot: html`<button type="button" class="btn primary" data-close>OK</button>` });
        return;
      }
      const m = Modal.open({ title: 'Messaging settings', size: 'lg', body: html`<p class="muted">Loading…</p>` });
      M.api('config_get').then((j) => {
        const c = j.config || {}; const e = c.email || {}, w = c.whatsapp || {}, a = c.ai || {}, g = c.general || {};
        const body = html`<form class="grid-form" novalidate data-cfg>
          <h4 class="form-sec full">AI (understands your instruction)</h4>
          <label class="fld"><span>Claude API key</span><input name="ai.key" type="password" value="${a.key || ''}" placeholder="${j.modes.aiSource === 'server' ? 'Using the key set on the server' : 'sk-ant-…'}" autocomplete="off"><small class="help">From console.anthropic.com. Leave empty to use the server key, if one is set.</small></label>
          <label class="fld"><span>AI model</span><input name="ai.model" value="${a.model || ''}" placeholder="claude-opus-5-5"></label>
          <h4 class="form-sec full">Email</h4>
          <label class="fld"><span>How to send email</span><select name="email.mode"><option value="manual" ${e.mode !== 'smtp' ? raw('selected') : ''}>By hand (opens email app)</option><option value="smtp" ${e.mode === 'smtp' ? raw('selected') : ''}>Automatic (SMTP, e.g. Gmail)</option></select></label>
          <div class="fld"><span>&nbsp;</span>${btn('Fill Gmail settings', 'msg:gmail', { cls: 'sm ghost' })}</div>
          <label class="fld"><span>SMTP host</span><input name="email.host" value="${e.host || ''}" placeholder="smtp.gmail.com"></label>
          <label class="fld"><span>Port</span><input name="email.port" value="${e.port || ''}" placeholder="465" inputmode="numeric"><small class="help">465 = SSL, 587 = STARTTLS</small></label>
          <label class="fld"><span>Username (email)</span><input name="email.user" value="${e.user || ''}" autocomplete="off"></label>
          <label class="fld"><span>Password / App password</span><input name="email.pass" type="password" value="${e.pass || ''}" autocomplete="new-password"><small class="help">Gmail: Google Account › Security › App passwords.</small></label>
          <label class="fld full"><span>From (name and email)</span><input name="email.from" value="${e.from || ''}" placeholder="${Brand.name() || 'Company'} &lt;you@gmail.com&gt;"></label>
          <h4 class="form-sec full">WhatsApp</h4>
          <label class="fld full"><span>How to send WhatsApp</span><select name="whatsapp.mode"><option value="manual" ${!w.mode || w.mode === 'manual' ? raw('selected') : ''}>By hand (opens WhatsApp with the message)</option><option value="meta" ${w.mode === 'meta' ? raw('selected') : ''}>Automatic: WhatsApp Cloud API (Meta)</option><option value="twilio" ${w.mode === 'twilio' ? raw('selected') : ''}>Automatic: Twilio</option>${[['ultramsg', 'UltraMsg (QR, your own WhatsApp)'], ['greenapi', 'Green-API (QR, your own WhatsApp)'], ['evolution', 'Evolution API (free, own server, QR)'], ['custom', 'Custom gateway (HTTP POST JSON)']].map(([k, l]) => html`<option value="${k}" ${w.mode === k ? raw('selected') : ''}>Automatic: ${l}</option>`)}</select>${c.imported && (c.imported.took || []).length ? html`<small class="help">Connections from the earlier messaging screen were brought over: ${c.imported.took.join(' + ')}.</small>` : ''}</label>
          <label class="fld" data-wa="meta"><span>Meta access token</span><input name="whatsapp.metaToken" type="password" value="${w.metaToken || ''}" autocomplete="off"></label>
          <label class="fld" data-wa="meta"><span>Phone number ID</span><input name="whatsapp.metaPhoneId" value="${w.metaPhoneId || ''}"></label>
          <label class="fld" data-wa="meta"><span>Template name (optional)</span><input name="whatsapp.template" value="${w.template || ''}"><small class="help">Needed to message people who have not written to you in the last 24 hours. The message goes into {{1}}.</small></label>
          <label class="fld" data-wa="meta"><span>Template language</span><input name="whatsapp.templateLang" value="${w.templateLang || ''}" placeholder="en"></label>
          <label class="fld" data-wa="twilio"><span>Twilio Account SID</span><input name="whatsapp.twilioSid" value="${w.twilioSid || ''}"></label>
          <label class="fld" data-wa="twilio"><span>Twilio Auth token</span><input name="whatsapp.twilioToken" type="password" value="${w.twilioToken || ''}" autocomplete="off"></label>
          <label class="fld" data-wa="twilio"><span>Twilio WhatsApp number</span><input name="whatsapp.twilioFrom" value="${w.twilioFrom || ''}" placeholder="+14155238886"></label>
          <label class="fld" data-wa="evolution custom greenapi"><span data-wal>Server address</span><input name="whatsapp.apiUrl" value="${w.apiUrl || ''}" placeholder="https://"></label>
          <label class="fld" data-wa="ultramsg greenapi evolution"><span>Instance ID / name</span><input name="whatsapp.instanceId" value="${w.instanceId || ''}"></label>
          <label class="fld" data-wa="ultramsg greenapi evolution custom"><span>API token / key</span><input name="whatsapp.apiToken" type="password" value="${w.apiToken || ''}" autocomplete="off"></label>
          <label class="fld full" data-wa="custom"><span>Gateway URL (POST)</span><input name="whatsapp.url" value="${w.url || ''}" placeholder="https://your-gateway/send"></label>
          <label class="fld" data-wa="custom"><span>Header name for the token</span><input name="whatsapp.headerName" value="${w.headerName || ''}" placeholder="Authorization"></label>
          <label class="fld full" data-wa="custom"><span>Body (JSON)</span><input name="whatsapp.bodyTemplate" value="${w.bodyTemplate || ''}" placeholder='{"phone":"{phone}","message":"{message}"}'></label>
          <h4 class="form-sec full">Running on time</h4>
          <label class="fld"><span>Skip messages late by more than (hours)</span><input name="general.maxLateHours" value="${g.maxLateHours || ''}" placeholder="24" inputmode="numeric"></label>
          <div class="fld full"><span>Scheduler link</span><div class="msg-cron"><code>${M.modes.cronUrl || '(open this page from your Vercel link)'}</code>${btn('Copy', 'msg:copycron', { cls: 'sm ghost' })}</div><small class="help">While anyone has the CRM open, due messages are sent every minute. To send even when nobody is online, create a free job on cron-job.org that opens this link every minute.</small></div>
          <h4 class="form-sec full">Test</h4>
          <label class="fld"><span>Send a test to (email or number)</span><input name="testTo" autocomplete="off"></label>
          <div class="fld"><span>&nbsp;</span><div class="row-acts" style="justify-content:flex-start">${btn('Test email', 'msg:test', { cls: 'sm ghost', extra: 'data-ch="email"' })}${btn('Test WhatsApp', 'msg:test', { cls: 'sm ghost', extra: 'data-ch="whatsapp"' })}</div><small class="help" data-testres></small></div>
        </form>`;
        m.el.querySelector('.modal-b').innerHTML = String(body);
        const foot = document.createElement('div'); foot.className = 'modal-f';
        foot.innerHTML = String(html`<span class="grow"></span><button type="button" class="btn ghost" data-close>Close</button><button type="button" class="btn primary" data-savecfg>Save settings</button>`);
        m.el.querySelector('.modal').appendChild(foot); foot.querySelector('[data-close]').onclick = () => m.close();
        const f = m.el.querySelector('[data-cfg]'); bindPwToggle(f);
        const showWa = () => $$('[data-wa]', f).forEach((x) => { x.hidden = !x.dataset.wa.split(' ').includes(f.elements['whatsapp.mode'].value); });
        f.elements['whatsapp.mode'].onchange = showWa; showWa();
        const collect = () => { const out = {}; $$('input,select', f).forEach((i) => { const [grp, k] = i.name.split('.'); if (!k) return; (out[grp] = out[grp] || {})[k] = i.value; }); return out; };
        foot.querySelector('[data-savecfg]').onclick = async () => {
          try { const r = await M.api('config_set', { config: collect() }); M.modes = Object.assign({}, M.modes, r.modes); M.modesAt = Date.now(); Auth.audit('edit', ID, 'Messaging settings changed'); toast('Messaging settings saved'); m.close(); Router.refresh(); }
          catch (err) { toast(err.message, 'err'); }
        };
        f._collect = collect;
      }).catch((err) => { m.el.querySelector('.modal-b').innerHTML = String(html`<div class="note err">${err.message}</div>`); });
    }
  };
  window.Messenger = M;

  /* ---------- page ---------- */
  Views.messaging = {
    perm: ID,
    allow() { return Auth.can(ID); },
    onNew() { if (Auth.can(ID, 'create')) M.editor({}); },
    render(params, query) {
      if (!CRMModules.enabled(ID)) return emptyState('Messaging is turned off', 'An administrator can turn it on in Settings › Modules.', Auth.can('settings', 'edit') ? btn('Open Settings › Modules', 'nav', { cls: 'primary', extra: 'data-href="#/settings/modules"' }) : '');
      const f = vs('msg', { tab: 'assign' });
      const list = M.visible(); const st = (t) => M.status(t);
      const cnt = (s) => list.filter((t) => st(t) === s).length;
      const tabs = [['assign', 'Assign with AI'], ['list', 'All tasks', list.length], ['calendar', 'Calendar']];
      const canCfg = Auth.can('settings', 'edit');
      const mode = M.server() ? `AI ${M.modes.ai ? 'on' : 'off'} · Email ${M.modes.email === 'smtp' ? 'automatic' : 'by hand'} · WhatsApp ${M.modes.whatsapp === 'manual' ? 'by hand' : 'automatic (' + M.modes.whatsapp + ')'}` : 'Offline copy: messages are sent by hand';
      let body;
      if (f.tab === 'list') body = this.listTab(list);
      else if (f.tab === 'calendar') body = this.calTab(list);
      else body = this.assignTab(list);
      return html`${pageHead('Messaging', 'Email + WhatsApp tasks: write what to send, to whom and when. It goes out on time.', html`${canCfg ? btn('Settings', 'msg:settings', { cls: 'ghost', icon: 'settings' }) : ''}${Auth.can(ID, 'create') ? btn('Send to many', 'msg:bulk', { cls: 'ghost', icon: 'clients' }) : ''}${Auth.can(ID, 'create') ? btn('New message task', 'msg:new', { cls: 'primary', icon: 'plus' }) : ''}`)}
        <div class="kpis sm4"><div class="kpi"><small>Assigned</small><b>${list.length}</b></div><div class="kpi"><small>Pending</small><b>${cnt('pending') + cnt('repeating')}</b></div><div class="kpi ${cnt('due') + cnt('sending') ? 'warn' : ''}"><small>Due now</small><b>${cnt('due') + cnt('sending')}</b></div><div class="kpi"><small>Completed</small><b>${cnt('completed')}</b></div><div class="kpi ${cnt('failed') ? 'bad' : ''}"><small>Failed</small><b>${cnt('failed') + cnt('partial')}</b></div></div>
        <div class="row-between wrap">${tabsBar('msg', tabs, f.tab)}<small class="muted">${mode}</small></div>${body}`;
    },
    item(t) {
      const s = M.status(t); const next = M.nextOcc(t); const lr = M.lastRun(t);
      return html`<li class="row-between msg-item" data-act="msg:open" data-id="${t.id}"><span><b>${t.title}</b> <code>${t.code}</code><br><small class="muted">${CH[t.channel]} · ${t.recipients.length} recipient(s) · ${s === 'due' ? 'due ' + fmtDateTime(M.dueOcc(t)) : next ? 'next ' + fmtDateTime(next) : fmtDateTime(t.scheduledAt)}${t.repeat !== 'none' ? ' · ' + REP[t.repeat] : ''}${lr ? ' · last: ' + lr.summary : ''}</small></span>${badge(STATUS[s][0], STATUS[s][1])}</li>`;
    },
    assignTab(list) {
      const due = list.filter((t) => ['due', 'sending'].includes(M.status(t)));
      const pend = list.filter((t) => ['pending', 'repeating'].includes(M.status(t))).sort((a, b) => String(M.nextOcc(a)).localeCompare(String(M.nextOcc(b))));
      const ex = ['Kal subah 10 baje sab clients ko WhatsApp karo ke office 25 December ko band rahega', 'Har mahine 1 tareekh ko VIP clients ko payment reminder email karo', 'Abhi Ali ko email karo: meeting 3 baje hai'];
      return html`<div class="grid2"><div><div class="card"><div class="card-h"><h3>${icon('spark')} Tell the AI what to send</h3>${M.chat.length ? btn('New', 'msg:reset', { cls: 'sm ghost' }) : ''}</div>
        <p class="muted sm">Write in Roman Urdu, Urdu or English: what to send, to whom (client names, a tag like VIP, "all clients", or any email/number) and when.</p>
        <div class="msg-chat">${M.chat.map((x) => html`<div class="msg-b ${x.me ? 'me' : ''}">${x.text}</div>`)}</div>
        ${Auth.can(ID, 'create') ? html`<textarea class="inp" rows="3" id="msg-input" placeholder="e.g. ${ex[0]}">${M.input}</textarea>
        <div class="row-acts" style="justify-content:flex-start;margin-top:8px">${btn(M.thinking ? 'Thinking…' : 'Make the task', 'msg:ask', { cls: 'primary', icon: 'spark', extra: M.thinking ? 'disabled' : '' })}${btn('Fill it myself', 'msg:new', { cls: 'ghost' })}</div>
        <div class="chips msg-ex"><small class="muted">Try:</small>${ex.map((e) => html`<button type="button" class="chip-b chip" data-act="msg:example" data-t="${e}">${e}</button>`)}</div>` : html`<p class="muted">Your role can view message tasks but not create them.</p>`}</div></div>
        <div>${due.length ? html`<div class="card"><h3>Due now (${due.length})</h3><ul class="list">${due.map((t) => this.item(t))}</ul></div>` : ''}
        <div class="card"><h3>Pending (${pend.length})</h3>${pend.length ? html`<ul class="list">${pend.slice(0, 30).map((t) => this.item(t))}</ul>` : html`<p class="muted">Nothing scheduled.</p>`}</div></div></div>`;
    },
    listTab(list) {
      const f = vs('msgl', { tab: 'all' });
      const groups = [['all', 'All'], ['pending', 'Pending'], ['due', 'Due now'], ['completed', 'Completed'], ['failed', 'Failed'], ['cancelled', 'Cancelled']];
      const match = (t) => { const s = M.status(t); return f.tab === 'all' || s === f.tab || (f.tab === 'pending' && s === 'repeating') || (f.tab === 'due' && s === 'sending') || (f.tab === 'failed' && s === 'partial'); };
      const rows = list.filter(match).filter((t) => textMatch(f.q, t.title, t.code, t.message, ...t.recipients.map((r) => r.name))).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return html`<div class="card filters">${tabsBar('msgl', groups.map(([k, l]) => [k, l, list.filter((t) => k === 'all' || M.status(t) === k || (k === 'pending' && M.status(t) === 'repeating') || (k === 'due' && M.status(t) === 'sending') || (k === 'failed' && M.status(t) === 'partial')).length]), f.tab)}${fInput('msgl.q', 'Search title, recipient…')}</div>
        <div class="card">${rows.length ? html`<ul class="list">${rows.map((t) => this.item(t))}</ul>` : emptyState('No message tasks here', 'Create one on the "Assign with AI" tab.')}</div>`;
    },
    calTab(list) {
      const f = vs('msg'); const base = f.month || monthKey(today()); const [y, mo] = base.split('-').map(Number);
      const first = new Date(y, mo - 1, 1); const startDow = (first.getDay() + 6) % 7; const days = new Date(y, mo, 0).getDate();
      const from = first.getTime(), to = new Date(y, mo, 1).getTime() - 1; const now = Date.now();
      const ev = {};
      list.forEach((t) => {
        M.occIn(t, from, to).slice(0, 62).forEach((occ) => {
          const r = M.run(t, occ); let s = r ? M.runStatus(r) : t.status === 'cancelled' ? 'cancelled' : new Date(occ).getTime() <= now ? 'due' : 'pending';
          (ev[isoDate(occ)] = ev[isoDate(occ)] || []).push({ t, s, at: occ });
        });
        (t.runs || []).filter((r) => String(r.at).startsWith('now:') && new Date(r.ranAt).getTime() >= from && new Date(r.ranAt).getTime() <= to).forEach((r) => (ev[isoDate(r.ranAt)] = ev[isoDate(r.ranAt)] || []).push({ t, s: M.runStatus(r), at: r.ranAt }));
      });
      const cells = []; for (let i = 0; i < startDow; i++) cells.push(null); for (let d = 1; d <= days; d++) cells.push(`${base}-${pad(d, 2)}`); while (cells.length % 7) cells.push(null);
      const prev = monthKey(addMonths(base + '-01', -1)), next = monthKey(addMonths(base + '-01', 1));
      const tone = { pending: 'pend', repeating: 'pend', due: 'due', sending: 'due', completed: 'done', partial: 'late', failed: 'late', cancelled: 'canc' };
      return html`<div class="card"><div class="cal-h">${btn('‹', 'nav', { cls: 'ghost sm', extra: `data-vs-set="msg.month" data-val="${prev}"` })}<h3>${MONTHS[mo - 1]} ${y}</h3>${btn('›', 'nav', { cls: 'ghost sm', extra: `data-vs-set="msg.month" data-val="${next}"` })}${btn('Today', 'nav', { cls: 'ghost sm', extra: `data-vs-set="msg.month" data-val="${monthKey(today())}"` })}
        <span class="grow"></span><span class="msg-legend">${['pending', 'due', 'completed', 'failed', 'cancelled'].map((s) => html`<i class="msg-dot ${tone[s]}"></i>${STATUS[s][0]} `)}</span></div>
        <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => html`<div class="cal-dow">${d}</div>`)}${cells.map((d) => d ? html`<div class="cal-d ${d === today() ? 'today' : ''}"><span class="row-between"><span class="cal-n">${+d.slice(8)}</span>${Auth.can(ID, 'create') && d >= today() ? html`<button type="button" class="msg-addday" data-act="msg:newday" data-d="${d}" title="New message task on this day">+</button>` : ''}</span>${(ev[d] || []).sort((a, b) => a.at.localeCompare(b.at)).slice(0, 4).map((e) => html`<a href="#" class="cal-t msg-ev ${tone[e.s]}" data-act="msg:open" data-id="${e.t.id}" title="${e.t.code} ${e.t.title}: ${STATUS[e.s][0]}">${new Date(e.at).toTimeString().slice(0, 5)} ${e.t.title}</a>`)}${(ev[d] || []).length > 4 ? html`<small class="muted">+${ev[d].length - 4} more</small>` : ''}</div>` : html`<div class="cal-d off"></div>`)}</div>
        <p class="help">Click a message to see its results. "+" schedules a new message on that day.</p></div>`;
    },
    mount(root, params, query) {
      const i = $('#msg-input', root);
      if (i) { i.oninput = () => { M.input = i.value; }; i.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) Actions['msg:ask'](); }; }
      const ch = $('.msg-chat', root); if (ch) ch.scrollTop = 1e9;
      if (query && query.open) { const t = M.byId(query.open); location.replace('#/messaging'); if (t) setTimeout(() => M.detail(t), 50); }
      M.loadModes().then(() => { if (M.modesAt && Date.now() - M.modesAt < 2000) Router.refresh(); });
    }
  };

  /* ---------- actions ---------- */
  const T = (a) => M.byId(a.dataset.id);
  act('msg:new', () => M.editor({}));
  act('msg:bulk', () => M.bulk());
  act('msg:fromclients', () => { const ids = Array.from(tstate('clients').sel); if (!ids.length) return; location.hash = '#/messaging'; setTimeout(() => M.bulk(ids), 150); });
  /* Clients page: when clients are ticked, the bulk bar also offers "Send message" (no change to the Clients code). */
  if (Views.clients && Views.clients.render) {
    const baseClients = Views.clients.render;
    Views.clients.render = function (params) {
      const out = baseClients.apply(this, arguments);
      if ((params && params[0]) || !CRMModules.enabled(ID) || !Auth.can(ID, 'create')) return out;
      const s2 = String(out); const i = s2.indexOf('<div class="bulk card"><b>'); if (i < 0) return out;
      const j = s2.indexOf('</b>', i) + 4;
      return raw(s2.slice(0, j) + String(btn('Send message', 'msg:fromclients', { cls: 'sm primary', icon: 'send' })) + s2.slice(j));
    };
  }
  act('msg:newday', (a) => { const d = new Date(a.dataset.d + 'T10:00'); M.editor({ scheduled_at: d.toISOString() }); });
  act('msg:open', (a, e) => { if (e) e.preventDefault(); const t = T(a); if (t) M.detail(t); });
  act('msg:edit', (a) => { const t = T(a); if (t) { Modal.closeAll(); M.editor({}, t); } });
  act('msg:dup', (a) => { const t = T(a); if (!t) return; Modal.closeAll(); M.editor({ title: t.title + ' (copy)', channel: t.channel, recipients: t.recipients, subject: t.subject, message: t.message, repeat: t.repeat, scheduled_at: '' }); });
  act('msg:example', (a) => { M.input = a.dataset.t; const i = $('#msg-input'); if (i) { i.value = M.input; i.focus(); } });
  act('msg:reset', () => { M.chat = []; M.draft = null; M.input = ''; Router.refresh(); });
  act('msg:settings', () => M.settings());
  act('msg:ask', async () => {
    const i = $('#msg-input'); const text = (i ? i.value : M.input).trim(); if (!text || M.thinking) return;
    M.chat.push({ me: true, text }); M.input = ''; M.thinking = true; Router.refresh();
    try {
      const d = await M.interpret(text); d.instruction = M.chat.filter((x) => x.me).map((x) => x.text).join('\n'); M.draft = d;
      M.chat.push({ me: false, text: (d.summary || 'Draft ready.') + ((d.questions || []).length ? '\n' + d.questions.join('\n') : '') + `\n→ ${d.recipients.length} recipient(s). Check the draft and press Schedule. To change something, just write it here.` });
      M.thinking = false; Router.refresh(); M.editor(d);
    } catch (e) { M.thinking = false; M.chat.push({ me: false, text: 'Problem: ' + e.message }); Router.refresh(); }
  });
  act('msg:cancel', async (a) => { const t = T(a); if (!t || !(await confirmDlg(html`Cancel <b>${t.code}</b>? It will not be sent.`, { ok: 'Cancel task' }))) return; Store.commit(() => { t.status = 'cancelled'; t.updatedAt = new Date().toISOString(); }); Auth.audit('edit', ID, `Message task ${t.code} cancelled`, { recordId: t.id }); Modal.closeAll(); toast(`${t.code} cancelled`); });
  act('msg:restore', (a) => { const t = T(a); if (!t) return; Store.commit(() => { t.status = 'active'; }); Auth.audit('edit', ID, `Message task ${t.code} restored`, { recordId: t.id }); Modal.closeAll(); toast(`${t.code} restored`); });
  act('msg:del', async (a) => { const t = T(a); if (!t || !(await confirmDlg(html`Delete <b>${t.code} ${t.title}</b> and its results?`, { danger: true, ok: 'Delete' }))) return; Store.commit((s) => { s.msgTasks = s.msgTasks.filter((x) => x.id !== t.id); }); Auth.audit('delete', ID, `Message task ${t.code} deleted`, { recordId: t.id }); Modal.closeAll(); toast('Deleted'); });
  act('msg:manualdone', (a) => {
    const t = T(a); if (!t) return; const occ = M.dueOcc(t) || new Date().toISOString(); const man = M.manualChannels(t);
    Store.commit(() => {
      t.runs = t.runs || []; const ex = M.run(t, occ);
      if (ex) { ex.manualDone = true; ex.summary = (ex.summary || '') + ' · rest sent by hand'; }
      else t.runs.push({ at: occ, ranAt: new Date().toISOString(), mode: 'manual', ok: true, manualDone: true, summary: `Sent by hand by ${Auth.user.username}`, results: t.recipients.flatMap((r) => man.map((c) => ({ to: r.name, address: c === 'email' ? r.email : r.phone, channel: c, ok: true, manual: true, info: 'sent by hand' }))) });
    });
    Auth.audit('edit', ID, `Message task ${t.code} marked as sent`, { recordId: t.id }); Modal.closeAll(); toast(`${t.code} marked as sent`);
  });
  act('msg:runnow', async (a) => {
    const t = T(a); if (!t) return; a.disabled = true;
    try { Store.saveNow(); await Cloud.push(); const r = await M.api('run_task', { taskId: t.id }); await M.syncResults(); Modal.closeAll(); const x = r.results && r.results[0]; toast(`${t.code}: ${x ? x.summary : 'sent'}`, x && x.ok ? 'ok' : 'warn', { timeout: 6000 }); }
    catch (e) { toast(e.message, 'err'); a.disabled = false; }
  });
  act('msg:gmail', () => { const f = $('[data-cfg]'); if (!f) return; f.elements['email.mode'].value = 'smtp'; f.elements['email.host'].value = 'smtp.gmail.com'; f.elements['email.port'].value = '465'; f.elements['email.user'].focus(); });
  act('msg:copycron', () => { if (M.modes.cronUrl && navigator.clipboard) navigator.clipboard.writeText(M.modes.cronUrl).then(() => toast('Link copied')); });
  act('msg:test', async (a) => {
    const f = $('[data-cfg]'); if (!f) return; const to = f.elements.testTo.value.trim(); const out = f.querySelector('[data-testres]');
    if (!to) { out.textContent = 'Enter an email or number first.'; return; }
    out.textContent = 'Saving settings and sending…';
    try { await M.api('config_set', { config: f._collect() }); await M.loadModes(true); const r = await M.api('test', { channel: a.dataset.ch, to }); const x = (r.results || [])[0] || {}; out.textContent = (x.ok ? '✅ ' : '❌ ') + (x.info || r.summary); }
    catch (e) { out.textContent = '❌ ' + e.message; }
  });

  /* ---------- register ---------- */
  CRMModules.register({
    id: ID, name: 'Messaging (Email + WhatsApp tasks)', version: '1.0',
    description: 'Write message tasks in plain words, AI prepares them, they are sent on time by email or WhatsApp. Pending list, calendar and results.',
    perm: [ID, 'Messaging'], nav: { label: 'Messaging', icon: 'send', after: 'tasks' },
    icons: {
      send: 'M2 21 23 12 2 3v7l15 2-15 2z',
      spark: 'M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4zM19 15l1 2.5 2.5 1-2.5 1L19 22l-1-2.5-2.5-1 2.5-1z'
    },
    settings: () => M.settings(),
    ensure(s) {
      if (!s.msgTasks) s.msgTasks = [];
      if (!s.counters.msg) s.counters.msg = s.msgTasks.length;
      (s.roles || []).forEach((r) => { if (!r.all && r.perms && !r.perms[ID]) r.perms[ID] = Object.assign({}, r.perms.tasks || { view: false, create: false, edit: false, delete: false, export: false }); });
    }
  });
  setInterval(() => M.tick(), 30000);
  setTimeout(() => M.tick(), 8000);
})();
