/* ==========================================================================
   23-projects.js — Professional Project Management
   Portfolio views (cards, table, board, timeline/Gantt, workload), project
   detail workspace (overview, tasks, milestones, Gantt, team, time & budget,
   risks & issues, status updates, activity), automatic health score,
   templates, duplicate, archive, billing (invoice hours / milestones),
   linked expenses, CSV export and printable status report.
   Statuses and categories come from Settings › Master Lists.
   ========================================================================== */

const PRJ_HEALTH = {
  on: { label: 'On track', tone: 'green', color: '#1baf7a' },
  risk: { label: 'At risk', tone: 'amber', color: '#eda100' },
  off: { label: 'Off track', tone: 'red', color: '#e34948' },
  done: { label: 'Completed', tone: 'blue', color: '#2a78d6' },
  hold: { label: 'Paused', tone: 'grey', color: '#9a9a9a' }
};
const PRJ_BILLING = [{ value: 'fixed', label: 'Fixed price' }, { value: 'milestone', label: 'Milestone / phase billing' }, { value: 'hourly', label: 'Hourly (time & materials)' }, { value: 'nonbill', label: 'Non-billable / internal' }];
const PRJ_LEVELS = [{ value: '1', label: 'Low' }, { value: '2', label: 'Medium' }, { value: '3', label: 'High' }];
const PRJ_RISK_STATUS = [{ value: 'Open', label: 'Open' }, { value: 'Mitigating', label: 'Mitigating' }, { value: 'Closed', label: 'Closed' }];
const PRJ_TABS = [['overview', 'Overview'], ['tasks', 'Tasks'], ['sprints', 'Sprints'], ['milestones', 'Milestones & Phases'], ['gantt', 'Gantt'], ['calendar', 'Calendar'], ['team', 'Team'], ['finance', 'Time & Budget'], ['risks', 'Risks & Issues'], ['discussion', 'Discussion'], ['files', 'Files'], ['client', 'Client'], ['updates', 'Updates'], ['activity', 'Activity']];

const Projects = {
  /* ---------- master-list helpers ---------- */
  statusItem(id) { return Lists.get('projectStatuses', id); },
  statusName(id) { const s = this.statusItem(id); return s ? s.name : (id || '—'); },
  kind(id) { const s = this.statusItem(id); if (!s) return 'open'; if (s.done) return 'done'; return s.kind || 'open'; },
  isClosed(p) { const k = this.kind(p.status); return k === 'done' || k === 'cancelled'; },
  isOpen(p) { return !p.archived && this.kind(p.status) === 'open'; },
  statusBadge(id) { const s = this.statusItem(id); return s ? badge(s.name, s.color || 'grey') : badge(id || '—', 'grey'); },
  statusOpts() { return listOpts('projectStatuses'); },
  defaultStatus() { const l = Lists.all('projectStatuses'); return (l.find((x) => (x.kind || 'open') === 'open' && !x.done) || l[0] || {}).id || ''; },
  doneStatus() { return (Lists.all('projectStatuses').find((x) => x.done) || {}).id || ''; },
  kindStatus(kind) { return (Lists.all('projectStatuses').find((x) => x.kind === kind) || {}).id || ''; },

  /* ---------- data ---------- */
  all() { return Store.s.projects || []; },
  visible() { const a = new Set(Auth.byClient(this.all())); return this.all().filter((p) => a.has(p) || (typeof PM !== 'undefined' && !!PM.projRole(p))); },
  tasks(p) { return Store.s.tasks.filter((t) => t.projectId === p.id); },
  member(id) { return DB.member(id); },
  team(p) { const ids = new Set([p.managerId, ...(p.members || [])].filter(Boolean)); this.tasks(p).forEach((t) => { if (t.assignedTo) ids.add(t.assignedTo); }); return Array.from(ids).map((id) => DB.member(id)).filter(Boolean); },
  isLate(p) { return !!(p.due && !this.isClosed(p) && this.kind(p.status) !== 'hold' && p.due < today()); },
  msLate(m) { return !m.done && m.due && m.due < today(); },

  /* Progress: manual %, or done share of tasks + milestones. */
  pct(p) {
    if (p.progressMode === 'manual') return Math.max(0, Math.min(100, Number(p.progressManual) || 0));
    const tasks = this.tasks(p); const ms = p.milestones || [];
    const total = tasks.length + ms.length;
    if (!total) return this.kind(p.status) === 'done' ? 100 : 0;
    const done = tasks.filter((t) => Lists.isDone(t.status)).length + ms.filter((m) => m.done).length;
    return Math.round(done / total * 100);
  },
  /* Share of the planned schedule that has passed (0-100). */
  elapsed(p) {
    if (!p.start || !p.due) return 0; const span = daysBetween(p.start, p.due); if (span <= 0) return today() >= p.due ? 100 : 0;
    return Math.max(0, Math.min(100, Math.round(daysBetween(p.start, today()) / span * 100)));
  },
  minutes(p) { return sum(this.tasks(p), (t) => sum(t.timeLog || [], (l) => l.min)) + sum(p.timeLog || [], (l) => l.min); },
  timeEntries(p) {
    const out = [];
    (p.timeLog || []).forEach((l) => out.push({ id: l.id, date: l.date, min: l.min, who: DB.memberName(l.memberId), memberId: l.memberId, note: l.note, billable: l.billable !== false, src: 'project' }));
    this.tasks(p).forEach((t) => (t.timeLog || []).forEach((l) => out.push({ date: String(l.start || '').slice(0, 10), min: l.min, who: l.by || '—', memberId: t.assignedTo, note: l.note, billable: true, src: 'task', task: t })));
    return out.sort((a, b) => (a.date < b.date ? 1 : -1));
  },
  /* Money: budget, cost (labour at cost rate + linked expenses), billable value, invoiced, received. */
  fin(p) {
    const hours = this.minutes(p) / 60;
    const billHours = (sum(this.timeEntries(p).filter((e) => e.billable), (e) => e.min)) / 60;
    const labour = hours * (Number(p.costRate) || 0);
    const exps = (Store.s.expenses || []).filter((x) => x.projectId === p.id);
    const expenses = sum(exps, (x) => x.amount);
    const invs = (Store.s.invoices || []).filter((i) => i.projectId === p.id && i.status !== 'Cancelled');
    const invoicedAll = sum(invs, (i) => DB.invTotal(i).total);
    const invoiced = sum(invs.filter((i) => i.status !== 'Draft'), (i) => DB.invTotal(i).total);
    const received = sum(invs, (i) => DB.invPaid(i));
    const budget = Number(p.budget) || 0;
    const value = p.billing === 'hourly' ? billHours * (Number(p.rate) || 0) : p.billing === 'nonbill' ? 0 : budget;
    const spent = labour + expenses;
    return {
      hours, billHours, labour, expenses, exps, invs, invoiced, invoicedAll, received, budget, value, spent,
      unbilled: Math.max(0, value - invoicedAll), margin: value - spent, profit: received - spent,
      budgetPct: budget ? spent / budget * 100 : 0, hoursPct: Number(p.estHours) ? hours / Number(p.estHours) * 100 : 0
    };
  },
  /* Health: manual override, else automatic from schedule, deadline, milestones, tasks, budget, hours, risks. */
  health(p) {
    const k = this.kind(p.status);
    if (k === 'done') return { key: 'done', reasons: [] };
    if (k === 'hold' || k === 'cancelled' || p.archived) return { key: 'hold', reasons: [] };
    const reasons = []; let lvl = 0; const bump = (n, why) => { lvl = Math.max(lvl, n); reasons.push(why); };
    if (this.isLate(p)) bump(2, 'Deadline has passed');
    const gap = this.elapsed(p) - this.pct(p);
    if (p.start && p.start <= today() && !this.isLate(p)) { if (gap > 30) bump(2, `Behind schedule (${gap}% behind plan)`); else if (gap > 15) bump(1, `Slightly behind schedule (${gap}% behind plan)`); }
    const lateMs = (p.milestones || []).filter((m) => this.msLate(m)).length; if (lateMs) bump(1, `${lateMs} milestone(s) overdue`);
    const lateT = this.tasks(p).filter((t) => DB.isOverdue(t)).length; if (lateT) bump(lateT >= 3 ? 2 : 1, `${lateT} task(s) overdue`);
    const f = this.fin(p);
    if (f.budget && f.spent > f.budget) bump(2, 'Over budget'); else if (f.budget && f.budgetPct >= 90 && this.pct(p) < 90) bump(1, `${Math.round(f.budgetPct)}% of budget used`);
    if (Number(p.estHours) && f.hours > Number(p.estHours)) bump(1, 'Hours above estimate');
    const hi = (p.risks || []).filter((r) => r.status !== 'Closed' && (Number(r.prob) || 1) * (Number(r.impact) || 1) >= 6).length; if (hi) bump(1, `${hi} high-severity risk/issue(s) open`);
    if (p.healthOverride) return { key: p.healthOverride, reasons: ['Set manually by the project manager'].concat(reasons), manual: true };
    return { key: ['on', 'risk', 'off'][lvl], reasons };
  },
  healthBadge(p, h = this.health(p)) { const x = PRJ_HEALTH[h.key]; return html`<span class="badge b-${x.tone} hl-badge" data-tip="${h.reasons.length ? h.reasons.join(' · ') : x.label}"><i class="hl-dot" style="background:${x.color}"></i>${x.label}</span>`; },

  /* ---------- options ---------- */
  projectOpts(clientId) { return this.visible().filter((p) => !p.archived && (!clientId || p.clientId === clientId)).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` })); },
  managerOpts() { return memberOpts(); },

  /* ---------- migration (older installs stored status names, e.g. "Active") ---------- */
  migrate() {
    const s = Store.s; if (!s.projects) s.projects = [];
    if (!s.lists.projectStatuses) s.lists.projectStatuses = Seed.lists().projectStatuses;
    if (!s.lists.projectCategories) s.lists.projectCategories = Seed.lists().projectCategories;
    if (!s.settings.projectTemplates) s.settings.projectTemplates = [];
    if (typeof PM !== 'undefined') PM.ensure();
    s.projects.forEach((p) => {
      if (p.status && !Lists.get('projectStatuses', p.status)) p.status = Lists.idByName('projectStatuses', p.status) || Lists.idByName('projectStatuses', ({ Active: 'In Progress' })[p.status] || '') || this.defaultStatus();
      if (!p.status) p.status = this.defaultStatus();
      ['milestones', 'risks', 'updates', 'timeLog', 'members'].forEach((k) => { if (!Array.isArray(p[k])) p[k] = []; });
      if (!p.billing) p.billing = 'fixed';
    });
  },

  /* ---------- create / edit ---------- */
  fields(isNew) {
    const tpls = Store.s.settings.projectTemplates || [];
    return [
      { type: 'section', label: 'Basics' },
      isNew && tpls.length ? { name: 'templateId', label: 'Start from template', type: 'select', options: tpls.map((t) => ({ value: t.id, label: `${t.name} (${(t.milestones || []).length} milestones, ${(t.tasks || []).length} tasks)` })), placeholder: '— Blank project —', full: true, help: 'Milestones and tasks are created automatically, with dates counted from the start date.' } : null,
      { name: 'name', label: 'Project name', required: true, full: true },
      { name: 'clientId', label: 'Client', type: 'select', options: clientOpts, required: true },
      { name: 'category', label: 'Category / type', type: 'select', list: 'projectCategories' },
      { name: 'status', label: 'Status', type: 'select', list: 'projectStatuses', required: true },
      { name: 'priority', label: 'Priority', type: 'select', list: 'priorities' },
      { name: 'managerId', label: 'Project manager', type: 'select', options: memberOpts, placeholder: '— Not set —' },
      { name: 'color', label: 'Colour (board & Gantt)', type: 'color' },
      { name: 'members', label: 'Project team', type: 'multi', options: memberOpts, full: true },
      { type: 'section', label: 'Schedule' },
      { name: 'start', label: 'Start date', type: 'date', required: true },
      { name: 'due', label: 'Deadline', type: 'date', required: true, validate: (v, a) => (v && a.start && v < a.start ? 'Deadline cannot be before the start date' : '') },
      { name: 'progressMode', label: 'Progress calculation', type: 'select', options: [{ value: 'auto', label: 'Automatic (tasks + milestones done)' }, { value: 'manual', label: 'Manual percentage' }], required: true },
      { name: 'progressManual', label: 'Manual progress %', type: 'number', min: 0, max: 100, help: 'Used only when progress is manual.', validate: (v) => (v !== '' && (v < 0 || v > 100) ? 'Enter 0 to 100' : '') },
      { name: 'estHours', label: 'Estimated hours', type: 'number', min: 0 },
      { name: 'healthOverride', label: 'Health', type: 'select', options: [{ value: 'on', label: 'On track (manual)' }, { value: 'risk', label: 'At risk (manual)' }, { value: 'off', label: 'Off track (manual)' }], placeholder: 'Automatic (recommended)' },
      { type: 'section', label: 'Budget & billing' },
      { name: 'billing', label: 'Billing type', type: 'select', options: PRJ_BILLING, required: true },
      { name: 'budget', label: `Budget / contract value (${curCode()})`, type: 'money', min: 0 },
      { name: 'autoInvoice', label: 'Milestone billing: create the invoice automatically when a phase / milestone is completed', type: 'checkbox', full: true },
      { name: 'rate', label: `Billing rate per hour (${curCode()})`, type: 'money', min: 0, help: 'For hourly projects: unbilled hours × this rate.' },
      { name: 'costRate', label: `Internal cost per hour (${curCode()})`, type: 'money', min: 0, help: 'Optional. Logged hours × this = labour cost.' },
      { name: 'description', label: 'Description / scope', type: 'textarea', full: true, rows: 3 },
      { name: 'goals', label: 'Goals & deliverables', type: 'textarea', full: true, rows: 2, placeholder: 'One per line' },
      { name: 'currencyCode', label: 'Client currency (optional, e.g. USD)', help: 'Shows the money figures in the client\'s currency too.' },
      { name: 'currencyRate', label: `1 ${curCode()} = ? in client currency`, type: 'number', min: 0, step: 'any' },
      { name: 'budgetAlertPct', label: 'Budget alert at % used (empty = default)', type: 'number', min: 1, max: 200 },
      { name: 'paymentLink', label: 'Online payment link (shown in the client report)', type: 'url', placeholder: 'https://' },
      { type: 'section', label: 'Planning & links' },
      { name: 'tags', label: 'Tags (comma separated)', full: true, placeholder: 'e.g. website, retainer, urgent' },
      typeof PM !== 'undefined' && PM.d.portfolios.length ? { name: 'portfolioId', label: 'Portfolio', type: 'select', options: () => PM.d.portfolios.map((x) => ({ value: x.id, label: x.name })), placeholder: '— None —' } : null,
      typeof PM !== 'undefined' && PM.d.goals.length ? { name: 'goalId', label: 'Supports goal / OKR', type: 'select', options: () => PM.d.goals.map((x) => ({ value: x.id, label: x.name })), placeholder: '— None —' } : null,
      { name: 'workflow', label: 'Task workflow for this project (statuses in order; empty = all task statuses)', type: 'multi', list: 'taskStatuses', options: () => listOpts('taskStatuses'), full: true },
      { name: 'meetingLink', label: 'Meeting link (Zoom / Google Meet / Teams)', type: 'url', placeholder: 'https://' },
      { name: 'repoUrl', label: 'Repository / shared drive link (GitHub, GitLab, Drive…)', type: 'url', placeholder: 'https://' },
      ...(typeof PM !== 'undefined' ? PM.cfFields('project') : [])
    ].filter(Boolean);
  },
  open(proj, preset = {}) {
    const isNew = !proj;
    const v = proj ? clone(proj) : Object.assign({
      status: this.defaultStatus(), priority: Lists.idByName('priorities', 'Medium') || '', start: today(), due: addDays(today(), 30),
      budget: '', billing: 'fixed', autoInvoice: true, progressMode: 'auto', managerId: Auth.memberId() || '', members: [], color: themeSeries()[(this.all().length) % 8]
    }, preset);
    if (isNew && v.clientId && !preset.managerId) { const c = DB.client(v.clientId); if (c && c.assignedTo && !v.managerId) v.managerId = c.assignedTo; }
    if (proj) Object.assign(v, { tags: (proj.tags || []).join(', '), currencyCode: (proj.currency || {}).code || '', currencyRate: (proj.currency || {}).rate || '', workflow: proj.workflow || [], autoInvoice: proj.autoInvoice !== false }, PM.cfIn(proj, 'project'));
    formModal({
      title: isNew ? 'New project' : `Edit ${proj.code}`, size: 'lg', submit: isNew ? 'Create project' : 'Save changes',
      fields: this.fields(isNew), values: v,
      onSubmit: (vals) => {
        if (!Auth.canSeeClient(vals.clientId)) return { clientId: 'Choose one of your clients.' };
        if (vals.progressMode !== 'manual') vals.progressManual = '';
        const tplId = vals.templateId; delete vals.templateId;
        vals.tags = String(vals.tags || '').split(',').map((x) => x.trim()).filter(Boolean);
        vals.currency = vals.currencyCode ? { code: String(vals.currencyCode).trim().toUpperCase().slice(0, 6), rate: Number(vals.currencyRate) || 0 } : null; delete vals.currencyCode; delete vals.currencyRate;
        const cf = PM.cfOut(vals); vals.cf = Object.assign({}, (proj && proj.cf) || {}, cf);
        if (isNew) {
          const rec = Rec.stamp(Object.assign({ id: uid('prj'), milestones: [], risks: [], updates: [], timeLog: [] }, vals), true);
          const tpl = tplId ? (Store.s.settings.projectTemplates || []).find((t) => t.id === tplId) : null;
          let made = 0;
          Store.commit((s) => {
            rec.code = Store.next('prj'); s.projects.push(rec);
            if (tpl) made = this.applyTemplate(rec, tpl);
            Timeline.add(rec.clientId, 'task', `Project ${rec.code} "${rec.name}" created`);
          });
          Auth.audit('create', 'projects', `Project ${rec.code} "${rec.name}" created${tpl ? ` from template "${tpl.name}"` : ''}`, { recordId: rec.id });
          this.notifyTeam(rec, [], '');
          toast(`${rec.code} created${tpl ? ` with ${(tpl.milestones || []).length} milestones and ${made} tasks` : ''}`);
          location.hash = '#/projects/' + rec.code;
        } else {
          const d = Auth.diff(proj, vals); const oldMembers = (proj.members || []).slice(); const oldMgr = proj.managerId; const oldStatus = proj.status;
          Store.commit(() => { Object.assign(proj, vals); Rec.stamp(proj); if (oldStatus !== proj.status) this.onStatus(proj, oldStatus); });
          Auth.audit('edit', 'projects', `Project ${proj.code} edited`, { recordId: proj.id, old: d.old, new: d.new });
          this.notifyTeam(proj, oldMembers, oldMgr);
          toast('Project updated');
        }
      }
    });
  },
  notifyTeam(p, oldMembers, oldMgr) {
    const link = '#/projects/' + p.code;
    if (p.managerId && p.managerId !== oldMgr) Notify.toMember(p.managerId, 'assignment', 'You are the project manager', `${p.code} · ${p.name} — deadline ${fmtDate(p.due)}`, link);
    (p.members || []).filter((m) => !oldMembers.includes(m) && m !== p.managerId).forEach((m) => Notify.toMember(m, 'assignment', 'Added to a project team', `${p.code} · ${p.name}`, link));
  },
  onStatus(p, was) {
    const k = this.kind(p.status);
    if (k === 'done' && !p.completedAt) p.completedAt = today();
    if (k !== 'done') p.completedAt = '';
    Timeline.add(p.clientId, 'status', `Project ${p.code}: ${this.statusName(was)} → ${this.statusName(p.status)}`);
  },
  setStatus(p, status) {
    if (!p || !status || p.status === status) return;
    const was = p.status;
    Store.commit(() => { p.status = status; Rec.stamp(p); this.onStatus(p, was); });
    Auth.audit('edit', 'projects', `Project ${p.code} status: ${this.statusName(was)} → ${this.statusName(status)}`, { recordId: p.id, old: { status: this.statusName(was) }, new: { status: this.statusName(status) } });
    toast(`${p.code} → ${this.statusName(status)}`);
  },

  /* ---------- templates ---------- */
  applyTemplate(p, tpl) {
    const s = Store.s; let n = 0;
    (tpl.milestones || []).forEach((m) => p.milestones.push({ id: uid('ms'), name: m.name, due: addDays(p.start, Number(m.offset) || 0), amount: Number(m.amount) || 0, done: false, notes: m.notes || '' }));
    if (!p.description && tpl.description) p.description = tpl.description;
    const c = DB.client(p.clientId) || {};
    (tpl.tasks || []).forEach((t) => {
      const due = addDays(p.start, Number(t.offset) || 0);
      const rec = Rec.stamp({ id: uid('t'), title: t.title, clientId: p.clientId, projectId: p.id, service: t.service || '', assignedTo: p.managerId || c.assignedTo || '', priority: t.priority || Lists.idByName('priorities', 'Medium') || (Lists.all('priorities')[0] || {}).id, start: addDays(p.start, Math.max(0, (Number(t.offset) || 0) - (Number(t.days) || 0))), due: due < p.start ? p.start : due, status: Lists.firstStatus(), description: t.description || '', subtasks: (t.checklist || []).map((x) => ({ id: uid('s'), text: x, done: false })), comments: [], timeLog: [] }, true);
      rec.code = Store.next('task'); s.tasks.push(rec); n++;
    });
    return n;
  },
  saveTemplate(p) {
    formModal({
      title: 'Save as project template', size: 'sm', submit: 'Save template',
      intro: html`<p class="muted sm">Saves this project's milestones and tasks (titles, priorities, checklists and day offsets from the start date). Clients, people, time and money are not copied.</p>`,
      fields: [{ name: 'name', label: 'Template name', required: true, validate: (v) => ((Store.s.settings.projectTemplates || []).some((t) => t.name.toLowerCase() === v.toLowerCase()) ? 'A template with this name exists' : '') }],
      values: { name: p.name },
      onSubmit: (v) => {
        const off = (d) => (d && p.start ? daysBetween(p.start, d) : 0);
        const tpl = {
          id: uid('ptpl'), name: v.name, description: p.description || '', durationDays: off(p.due), createdAt: new Date().toISOString(),
          milestones: (p.milestones || []).map((m) => ({ name: m.name, offset: off(m.due), amount: Number(m.amount) || 0, notes: m.notes || '' })),
          tasks: this.tasks(p).map((t) => ({ title: t.title, offset: off(t.due), days: t.start && t.due ? Math.max(0, daysBetween(t.start, t.due)) : 0, priority: t.priority, service: t.service || '', description: t.description || '', checklist: (t.subtasks || []).map((x) => x.text) }))
        };
        Store.commit((s) => { s.settings.projectTemplates = s.settings.projectTemplates || []; s.settings.projectTemplates.push(tpl); });
        Auth.audit('create', 'projects', `Project template "${tpl.name}" saved from ${p.code}`);
        toast(`Template "${tpl.name}" saved`);
      }
    });
  },
  templatesDlg() {
    const list = () => { const t = Store.s.settings.projectTemplates || []; return t.length ? html`<ul class="list">${t.map((x) => html`<li class="row-between"><span><b>${x.name}</b><br><small class="muted">${(x.milestones || []).length} milestones · ${(x.tasks || []).length} tasks · ${x.durationDays || 0} days</small></span>${Auth.can('projects', 'edit') ? html`<button type="button" class="btn sm ghost danger-txt" data-tpl-del="${x.id}">${icon('trash')}<span>Delete</span></button>` : ''}</li>`)}</ul>` : emptyState('No templates yet', 'Open any project and choose "Save as template" to reuse its milestones and tasks.'); };
    Modal.open({
      title: 'Project templates', size: 'md', body: html`<div data-tpl-list>${list()}</div>`, foot: html`<span class="grow"></span><button type="button" class="btn primary" data-close>Done</button>`,
      onMount: (el) => {
        el.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-tpl-del]'); if (!b) return;
          const t = (Store.s.settings.projectTemplates || []).find((x) => x.id === b.dataset.tplDel); if (!t) return;
          if (!(await confirmDlg(html`Delete template <b>${t.name}</b>?`, { danger: true, ok: 'Delete' }))) return;
          Store.commit((s) => { s.settings.projectTemplates = s.settings.projectTemplates.filter((x) => x.id !== t.id); });
          Auth.audit('delete', 'projects', `Project template "${t.name}" deleted`);
          el.querySelector('[data-tpl-list]').innerHTML = String(list());
        });
      }
    });
  },
  duplicate(p) {
    formModal({
      title: `Duplicate ${p.code}`, size: 'sm', submit: 'Duplicate',
      fields: [{ name: 'name', label: 'New project name', required: true }, { name: 'clientId', label: 'Client', type: 'select', options: clientOpts, required: true }, { name: 'start', label: 'New start date', type: 'date', required: true, help: 'All milestone and task dates move by the same number of days.' }, { name: 'tasks', label: 'Copy tasks', type: 'checkbox' }],
      values: { name: `${p.name} (copy)`, clientId: p.clientId, start: today(), tasks: true },
      onSubmit: (v) => {
        if (!Auth.canSeeClient(v.clientId)) return { clientId: 'Choose one of your clients.' };
        const shift = p.start ? daysBetween(p.start, v.start) : 0; const mv = (d) => (d ? addDays(d, shift) : d);
        const rec = Rec.stamp(Object.assign(clone(p), { id: uid('prj'), name: v.name, clientId: v.clientId, start: v.start, due: mv(p.due), status: this.defaultStatus(), archived: false, completedAt: '', healthOverride: '', risks: [], updates: [], timeLog: [], milestones: (p.milestones || []).map((m) => Object.assign({}, m, { id: uid('ms'), due: mv(m.due), done: false, doneAt: '', invoiceId: '' })) }), true);
        let n = 0;
        Store.commit((s) => {
          rec.code = Store.next('prj'); s.projects.push(rec);
          if (v.tasks) this.tasks(p).forEach((t) => { const nt = Rec.stamp(Object.assign(clone(t), { id: uid('t'), projectId: rec.id, clientId: v.clientId, status: Lists.firstStatus(), completedAt: '', start: mv(t.start), due: mv(t.due), comments: [], timeLog: [], running: null, nextId: '', prevId: '', subtasks: (t.subtasks || []).map((x) => ({ id: uid('s'), text: x.text, done: false })) }), true); nt.code = Store.next('task'); s.tasks.push(nt); n++; });
        });
        Auth.audit('create', 'projects', `Project ${rec.code} duplicated from ${p.code}`, { recordId: rec.id });
        toast(`${rec.code} created${n ? ` with ${n} tasks` : ''}`);
        location.hash = '#/projects/' + rec.code;
      }
    });
  },

  /* ---------- milestones ---------- */
  msOpen(p, m) {
    const isNew = !m;
    formModal({
      title: isNew ? 'New milestone' : 'Edit milestone', size: 'md', submit: isNew ? 'Add milestone' : 'Save',
      fields: [
        { name: 'name', label: 'Milestone / deliverable', required: true, full: true },
        { name: 'due', label: 'Due date', type: 'date', required: true },
        { name: 'ownerId', label: 'Owner', type: 'select', options: memberOpts, placeholder: '— Not set —' },
        { name: 'amount', label: `Billing amount (${curCode()})`, type: 'money', min: 0, help: 'Optional: amount to invoice when this milestone is reached.' },
        (p.phases || []).length ? { name: 'phaseId', label: 'Phase', type: 'select', options: () => (p.phases || []).map((x) => ({ value: x.id, label: x.name })), placeholder: '— No phase —' } : null,
        { name: 'done', label: 'Completed', type: 'checkbox' },
        { name: 'notes', label: 'Notes / acceptance criteria', type: 'textarea', full: true, rows: 2 }
      ].filter(Boolean),
      values: m ? clone(m) : { due: p.due || today(), ownerId: p.managerId || '' },
      onSubmit: (v) => {
        if (isNew) {
          const rec = Object.assign({ id: uid('ms') }, v, { doneAt: v.done ? today() : '' });
          Store.commit(() => { p.milestones = p.milestones || []; p.milestones.push(rec); Rec.stamp(p); });
          Auth.audit('create', 'projects', `${p.code}: milestone "${rec.name}" added`, { recordId: p.id });
          if (rec.ownerId) Notify.toMember(rec.ownerId, 'assignment', 'Milestone assigned to you', `${p.code} · ${rec.name} — due ${fmtDate(rec.due)}`, '#/projects/' + p.code);
          toast('Milestone added');
        } else {
          Store.commit(() => { if (v.done && !m.done) v.doneAt = today(); if (!v.done) v.doneAt = ''; Object.assign(m, v); Rec.stamp(p); });
          Auth.audit('edit', 'projects', `${p.code}: milestone "${m.name}" edited`, { recordId: p.id });
          toast('Milestone saved');
        }
      }
    });
  },

  /* ---------- risks & issues ---------- */
  riskOpen(p, r) {
    const isNew = !r;
    formModal({
      title: isNew ? 'Log risk / issue' : 'Edit risk / issue', size: 'md', submit: 'Save',
      fields: [
        { name: 'type', label: 'Type', type: 'select', options: [{ value: 'Risk', label: 'Risk (may happen)' }, { value: 'Issue', label: 'Issue (happening now)' }], required: true },
        { name: 'status', label: 'Status', type: 'select', options: PRJ_RISK_STATUS, required: true },
        { name: 'title', label: 'Title', required: true, full: true },
        { name: 'prob', label: 'Probability', type: 'select', options: PRJ_LEVELS, required: true },
        { name: 'impact', label: 'Impact', type: 'select', options: PRJ_LEVELS, required: true },
        { name: 'ownerId', label: 'Owner', type: 'select', options: memberOpts, placeholder: '— Not set —' },
        { name: 'due', label: 'Review / resolve by', type: 'date' },
        { name: 'mitigation', label: 'Mitigation / action plan', type: 'textarea', full: true, rows: 3 }
      ],
      values: r ? clone(r) : { type: 'Risk', status: 'Open', prob: '2', impact: '2', ownerId: p.managerId || '' },
      onSubmit: (v) => {
        if (isNew) { const rec = Object.assign({ id: uid('rk'), at: new Date().toISOString(), by: Auth.user.name }, v); Store.commit(() => { p.risks = p.risks || []; p.risks.unshift(rec); Rec.stamp(p); }); Auth.audit('create', 'projects', `${p.code}: ${v.type.toLowerCase()} "${v.title}" logged`, { recordId: p.id }); if (rec.ownerId) Notify.toMember(rec.ownerId, 'assignment', `${v.type} assigned to you`, `${p.code} · ${v.title}`, '#/projects/' + p.code); }
        else { Store.commit(() => { Object.assign(r, v); Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: ${v.type.toLowerCase()} "${v.title}" updated`, { recordId: p.id }); }
        toast('Saved');
      }
    });
  },
  sev(r) { return (Number(r.prob) || 1) * (Number(r.impact) || 1); },
  sevBadge(r) { const s = this.sev(r); return s >= 6 ? badge(`High · ${s}`, 'red') : s >= 3 ? badge(`Medium · ${s}`, 'amber') : badge(`Low · ${s}`, 'green'); },

  /* ---------- time ---------- */
  logTime(p) {
    formModal({
      title: `Log time on ${p.code}`, size: 'sm', submit: 'Log time',
      fields: [{ name: 'date', label: 'Date', type: 'date', required: true }, { name: 'hours', label: 'Hours', type: 'number', min: 0.05, step: '0.25', required: true }, { name: 'memberId', label: 'Team member', type: 'select', options: memberOpts, required: true }, { name: 'billable', label: 'Billable', type: 'checkbox' }, { name: 'note', label: 'Work done', type: 'textarea', full: true, rows: 2 }],
      values: { date: today(), memberId: Auth.memberId() || p.managerId || '', billable: p.billing !== 'nonbill' },
      onSubmit: (v) => {
        const e = { id: uid('pt'), date: v.date, min: Math.max(1, Math.round(Number(v.hours) * 60)), memberId: v.memberId, note: v.note, billable: !!v.billable, by: Auth.user.name, at: new Date().toISOString() };
        Store.commit(() => { p.timeLog = p.timeLog || []; p.timeLog.push(e); Rec.stamp(p); });
        Auth.audit('create', 'projects', `${p.code}: ${v.hours} h logged for ${DB.memberName(v.memberId)}`, { recordId: p.id });
        toast(`${v.hours} h logged`);
      }
    });
  },

  /* ---------- status update ---------- */
  postUpdate(p) {
    const h = this.health(p);
    formModal({
      title: `Status update · ${p.code}`, size: 'md', submit: 'Post update',
      intro: html`<p class="muted sm">Automatic health right now: ${this.healthBadge(p, h)} · progress <b>${this.pct(p)}%</b>. Updates are kept in the project history and show on the printed report.</p>`,
      fields: [{ name: 'health', label: 'Overall health', type: 'select', options: ['on', 'risk', 'off'].map((k) => ({ value: k, label: PRJ_HEALTH[k].label })), required: true }, { name: 'text', label: 'Summary', type: 'textarea', full: true, rows: 3, required: true, placeholder: 'What happened since the last update?' }, { name: 'next', label: 'Next steps', type: 'textarea', full: true, rows: 2 }, { name: 'blockers', label: 'Blockers / help needed', type: 'textarea', full: true, rows: 2 }],
      values: { health: ['on', 'risk', 'off'].includes(h.key) ? h.key : 'on' },
      onSubmit: (v) => {
        const u = Object.assign({ id: uid('pu'), at: new Date().toISOString(), by: Auth.user.name, pct: this.pct(p) }, v);
        Store.commit(() => { p.updates = p.updates || []; p.updates.unshift(u); Rec.stamp(p); });
        Auth.audit('create', 'projects', `${p.code}: status update posted (${PRJ_HEALTH[v.health].label})`, { recordId: p.id });
        this.team(p).forEach((m) => { if (m.id !== Auth.memberId()) Notify.toMember(m.id, 'project', `Status update: ${p.name}`, `${PRJ_HEALTH[v.health].label} — ${v.text.slice(0, 120)}`, '#/projects/' + p.code); });
        toast('Update posted');
      }
    });
  },

  /* ---------- billing ---------- */
  invoiceProject(p) {
    if (!Auth.can('invoices', 'create')) { toast('Your role cannot create invoices', 'warn'); return; }
    const f = this.fin(p);
    if (!f.unbilled) { toast(p.billing === 'nonbill' ? 'This project is non-billable' : 'Nothing left to invoice on this project', 'warn'); return; }
    const items = p.billing === 'hourly' && Number(p.rate)
      ? [{ desc: `${p.name} — professional services (hours)`, service: '', qty: Math.round(f.unbilled / Number(p.rate) * 100) / 100, rate: Number(p.rate) }]
      : [{ desc: `${p.name} (${p.code})`, service: '', qty: 1, rate: Math.round(f.unbilled) }];
    Invoices.open(null, { clientId: p.clientId, projectId: p.id, items, notes: `Project ${p.code}: ${p.name}` });
  },
  invoiceMilestone(p, m) {
    if (!Auth.can('invoices', 'create')) { toast('Your role cannot create invoices', 'warn'); return; }
    Invoices.open(null, { clientId: p.clientId, projectId: p.id, items: [{ desc: `${p.name} — ${m.name}`, service: '', qty: 1, rate: Number(m.amount) || 0 }], notes: `Project ${p.code}, milestone: ${m.name}`, onCreated: (inv) => { Store.commit(() => { m.invoiceId = inv.id; }); } });
  },

  /* ---------- export & print ---------- */
  exportCSV(rows) {
    const H = ['Code', 'Project', 'Client', 'Category', 'Status', 'Health', 'Manager', 'Priority', 'Start', 'Deadline', 'Progress %', 'Tasks', 'Open tasks', 'Milestones', 'Hours', 'Est. hours', 'Billing', 'Budget', 'Spent', 'Invoiced', 'Received', 'Archived'];
    const R = rows.map((p) => { const c = DB.client(p.clientId) || {}; const f = this.fin(p); const t = this.tasks(p); return [p.code, p.name, c.name || '', p.category ? Lists.name('projectCategories', p.category) : '', this.statusName(p.status), PRJ_HEALTH[this.health(p).key].label, p.managerId ? DB.memberName(p.managerId) : '', p.priority ? Lists.name('priorities', p.priority) : '', p.start, p.due, this.pct(p), t.length, t.filter((x) => !Lists.isDone(x.status)).length, (p.milestones || []).length, f.hours.toFixed(2), p.estHours || '', p.billing, f.budget, Math.round(f.spent), f.invoiced, f.received, p.archived ? 'Yes' : '']; });
    downloadFile(`projects-${today()}.csv`, toCSV(H, R), 'text/csv');
    Auth.audit('export', 'projects', `Exported ${rows.length} projects`);
  },
  print(p) {
    const c = DB.client(p.clientId) || {}; const f = this.fin(p); const h = this.health(p); const tasks = this.tasks(p);
    const open = tasks.filter((t) => !Lists.isDone(t.status)).sort((a, b) => (a.due > b.due ? 1 : -1));
    const last = (p.updates || [])[0]; const risks = (p.risks || []).filter((r) => r.status !== 'Closed');
    const money_ = Auth.can('invoices');
    printHTML(`${p.code} status report`, html`${printHeader('Project status report', `${p.code} · ${p.name} · ${fmtDate(today())}`)}
      ${kv([['Client', `${c.code || ''} ${c.name || ''}`], ['Project manager', DB.memberName(p.managerId)], ['Status', this.statusName(p.status)], ['Health', PRJ_HEALTH[h.key].label + (h.reasons.length ? ' — ' + h.reasons.join('; ') : '')], ['Schedule', `${fmtDate(p.start)} → ${fmtDate(p.due)} (${this.elapsed(p)}% of time used)`], ['Progress', `${this.pct(p)}% (${tasks.filter((t) => Lists.isDone(t.status)).length}/${tasks.length} tasks, ${(p.milestones || []).filter((m) => m.done).length}/${(p.milestones || []).length} milestones)`], ['Hours', `${f.hours.toFixed(1)}${p.estHours ? ' of ' + p.estHours + ' estimated' : ''}`], money_ && f.budget ? ['Budget', `${money(f.spent)} spent of ${money(f.budget)} (${Math.round(f.budgetPct)}%)`] : null, money_ ? ['Invoiced / received', `${money(f.invoiced)} / ${money(f.received)}`] : null])}
      ${last ? html`<h3>Latest update — ${fmtDate(last.at)} (${PRJ_HEALTH[last.health].label})</h3><p style="white-space:pre-wrap">${last.text}</p>${last.next ? html`<p><b>Next steps:</b> ${last.next}</p>` : ''}${last.blockers ? html`<p><b>Blockers:</b> ${last.blockers}</p>` : ''}` : ''}
      ${(p.milestones || []).length ? html`<h3>Milestones</h3><table class="ptbl"><thead><tr><th>Milestone</th><th>Due</th><th>Owner</th><th>Status</th></tr></thead><tbody>${(p.milestones || []).slice().sort((a, b) => (a.due > b.due ? 1 : -1)).map((m) => html`<tr><td>${m.name}</td><td>${fmtDate(m.due)}</td><td>${m.ownerId ? DB.memberName(m.ownerId) : '—'}</td><td>${m.done ? 'Done ' + fmtDate(m.doneAt) : this.msLate(m) ? 'OVERDUE' : 'Planned'}</td></tr>`)}</tbody></table>` : ''}
      ${open.length ? html`<h3>Open tasks (${open.length})</h3><table class="ptbl small"><thead><tr><th>Task</th><th>Assigned</th><th>Due</th><th>Status</th></tr></thead><tbody>${open.slice(0, 60).map((t) => html`<tr><td>${t.code} ${t.title}</td><td>${DB.memberName(t.assignedTo)}</td><td>${fmtDate(t.due)}${DB.isOverdue(t) ? ' (late)' : ''}</td><td>${Lists.name('taskStatuses', t.status)}</td></tr>`)}</tbody></table>` : ''}
      ${risks.length ? html`<h3>Open risks & issues</h3><table class="ptbl small"><thead><tr><th>Type</th><th>Title</th><th>Severity</th><th>Owner</th><th>Mitigation</th></tr></thead><tbody>${risks.map((r) => html`<tr><td>${r.type}</td><td>${r.title}</td><td>${this.sev(r)}</td><td>${r.ownerId ? DB.memberName(r.ownerId) : '—'}</td><td>${r.mitigation || ''}</td></tr>`)}</tbody></table>` : ''}
      <div class="p-foot">${printFooter()}</div>`);
    Auth.audit('export', 'projects', `Printed status report for ${p.code}`, { recordId: p.id });
  },

  /* ---------- card ---------- */
  card(p) {
    const c = DB.client(p.clientId) || {}; const tasks = this.tasks(p); const done = tasks.filter((t) => Lists.isDone(t.status)).length;
    const pct = this.pct(p); const h = this.health(p); const late = this.isLate(p); const mgr = DB.member(p.managerId);
    const nextMs = (p.milestones || []).filter((m) => !m.done).sort((a, b) => (a.due > b.due ? 1 : -1))[0];
    const team = this.team(p).slice(0, 5);
    return html`<div class="proj-card" style="--pc:${p.color || 'var(--theme-color, var(--brand))'}">
      <div class="proj-card-top">
        <div class="grow-min"><a href="#/projects/${p.code}" class="proj-name">${p.name}</a>
          <div class="proj-meta"><code>${p.code}</code> · <a href="#/clients/${c.code}" class="muted">${c.name || '—'}</a>${p.category ? html` · ${Lists.name('projectCategories', p.category)}` : ''}</div></div>
        ${this.statusBadge(p.status)}
      </div>
      <div class="proj-badges">${this.healthBadge(p, h)}${p.priority ? listBadge('priorities', p.priority) : ''}${p.archived ? badge('Archived', 'grey') : ''}</div>
      <div class="proj-progress">${progress(pct, h.key === 'off' ? 'red' : h.key === 'risk' ? 'amber' : pct === 100 ? 'green' : 'blue')}<small><b>${pct}%</b></small></div>
      <div class="proj-stats">
        <span>${icon('tasks')}<b>${done}/${tasks.length}</b> tasks</span>
        <span class="${late ? 'late-txt' : ''}">${icon('calendar')}<b>${fmtDate(p.due)}</b></span>
        ${nextMs ? html`<span class="${this.msLate(nextMs) ? 'late-txt' : ''}" data-tip="Next milestone">◆ ${nextMs.name}</span>` : ''}
      </div>
      <div class="proj-foot"><div class="av-stack">${team.map((m) => html`<span data-tip="${m.name}${m.id === p.managerId ? ' (manager)' : ''}">${avatar(m.name, m.photo, 26)}</span>`)}</div><small class="muted">${mgr ? html`PM: <b>${mgr.name}</b>` : 'No manager'}</small></div>
      <div class="row-acts">
        ${Auth.can('projects', 'edit') ? btn('', 'prj:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}
        ${Auth.can('projects', 'delete') ? btn('', 'prj:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' }) : ''}
      </div>
    </div>`;
  }
};

/* ---------- Gantt / timeline (pure HTML, % positions) ---------- */
const Gantt = {
  /* rows: [{id, kind task|ms, label, sub, href, start, end, pct, color, milestone, late, done, crit, deps[], indent, group, tip}]
     opts.zoom: 1 months, 2 weeks, 4 days (wider) · opts.interactive: drag/resize bars (task + ms rows with id) */
  render(rows, { empty = 'Nothing to show on the timeline yet.', zoom = 1, interactive = false, pid = '' } = {}) {
    const ok = rows.filter((r) => r.start || r.end); if (!ok.length) return emptyState('No dates to plot', empty);
    let from = ok.map((r) => r.start || r.end).sort()[0]; let to = ok.map((r) => r.end || r.start).sort().slice(-1)[0];
    if (today() < from) from = today(); if (today() > to) to = today();
    from = monthKey(from) + '-01'; to = addDays(monthKey(addMonths(monthKey(to) + '-01', 1)) + '-01', -1);
    const span = Math.max(1, daysBetween(from, to) + 1); const x = (d) => Math.max(0, Math.min(100, daysBetween(from, d) / span * 100));
    const months = []; for (let m = from; m <= to; m = addMonths(m, 1)) { const end = addDays(addMonths(m, 1), -1); months.push({ m, l: x(m), w: (Math.min(daysBetween(m, end), daysBetween(m, to)) + 1) / span * 100 }); }
    const weeks = []; if (zoom >= 2) { let d = from; while (new Date(d + 'T00:00:00').getDay() !== 1) d = addDays(d, 1); for (; d <= to; d = addDays(d, 7)) weeks.push({ d, l: x(d) }); }
    const tx = x(today()); const minW = zoom >= 4 ? span * 26 : zoom >= 2 ? span * 9 : Math.max(640, months.length * 90);
    const grid = (zoom >= 2 ? weeks.map((w) => html`<i class="g-grid wk" style="left:${w.l}%"></i>`) : []).concat(months.map((m) => html`<i class="g-grid" style="left:${m.l}%"></i>`));
    return html`<div class="gantt ${interactive ? 'g-int' : ''}" style="--gmin:${Math.round(minW)}px" data-from="${from}" data-span="${span}" ${pid ? raw(`data-gpid="${esc(pid)}"`) : ''} data-interactive="${interactive ? '1' : '0'}"><div class="g-inner">
      <div class="g-row g-head"><div class="g-lab"><b>${ok.length} item(s)</b></div><div class="g-track">${months.map((m) => html`<span class="g-month" style="left:${m.l}%;width:${m.w}%">${MONTHS[+m.m.slice(5, 7) - 1]} ${m.m.slice(2, 4)}</span>`)}${weeks.map((w) => html`<span class="g-wk" style="left:${w.l}%">${+w.d.slice(8)}</span>`)}</div></div>
      ${ok.map((r) => { const s = r.start || r.end; const e = r.end || r.start; const l = x(s); const w = Math.max(0.6, x(addDays(e, 1)) - l); const drag = interactive && r.id && r.kind;
        const attrs = r.id ? raw(`data-gid="${esc(r.id)}"${drag ? ` data-gkind="${esc(r.kind)}"` : ''}${(r.deps || []).length ? ` data-deps="${esc(r.deps.join(','))}"` : ''}`) : '';
        return html`<div class="g-row ${r.late ? 'late' : ''} ${r.done ? 'done' : ''} ${r.crit ? 'crit' : ''} ${r.group ? 'grp' : ''}"><div class="g-lab" style="${r.indent ? 'padding-left:' + (12 + r.indent * 16) + 'px' : ''}">${r.kind === 'task' && r.id ? html`<a href="#" data-act="pt:view" data-id="${r.id}">${r.label}</a>` : r.href ? html`<a href="${r.href}">${r.label}</a>` : html`<span>${r.label}</span>`}${r.sub ? html`<small class="muted">${r.sub}</small>` : ''}</div>
          <div class="g-track">${grid}<i class="g-today" style="left:${tx}%" data-tip="Today"></i>
            ${r.milestone ? html`<span class="g-ms ${drag ? 'drag' : ''}" style="left:${x(e)}%;--gc:${r.color || 'var(--theme-color, var(--brand))'}" data-tip="${r.tip || r.label}" ${attrs}></span>`
              : html`<span class="g-bar ${drag ? 'drag' : ''}" style="left:${l}%;width:${w}%;--gc:${r.color || 'var(--theme-color, var(--brand))'}" data-tip="${r.tip || r.label}" ${attrs}><i style="width:${Math.max(0, Math.min(100, r.pct || 0))}%"></i>${drag ? html`<b class="g-h" aria-hidden="true"></b>` : ''}</span>`}
          </div></div>`; })}
    </div></div>`;
  }
};

/* ---------- Store / DB ---------- */
const _prjOrigLoad = Store.load;
Store.load = async function () { const r = await _prjOrigLoad.call(this); if (!this.s.projects) this.s.projects = []; return r; };
DB.project = (id) => Projects.all().find((p) => p.id === id);
DB.projectByCode = (code) => Projects.all().find((p) => p.code === code);

/* ---------- Views ---------- */
Views.projects = {
  perm: 'projects',
  onNew() { if (Auth.can('projects', 'create')) Projects.open(); },
  filtered() {
    const f = vs('projects', { tab: 'cards' });
    const me = Auth.memberId();
    return Projects.visible().filter((p) => {
      const c = DB.client(p.clientId) || {};
      if (!f.archived && p.archived) return false;
      if (f.q && !textMatch(f.q, p.name, p.code, c.name, c.code, p.description, DB.memberName(p.managerId))) return false;
      if (f.status && p.status !== f.status) return false;
      if (f.client && p.clientId !== f.client) return false;
      if (f.manager && p.managerId !== f.manager) return false;
      if (f.category && p.category !== f.category) return false;
      if (f.priority && p.priority !== f.priority) return false;
      if (f.health && Projects.health(p).key !== f.health) return false;
      if (f.mine && !(p.managerId === me || (p.members || []).includes(me) || Projects.tasks(p).some((t) => PM.isFor(t, me)))) return false;
      if (f.tag && !(p.tags || []).includes(f.tag)) return false;
      if (f.portfolio && p.portfolioId !== f.portfolio) return false;
      if (f.active && Projects.isClosed(p)) return false;
      return true;
    });
  },
  render(params) {
    if (!Store.s.lists.projectStatuses) Store.commit(() => Projects.migrate(), { silent: true });
    if (params[0]) return ProjectDetail.render(params[0]);
    const f = vs('projects', { tab: 'cards' });
    const rows = this.filtered();
    const live = Projects.visible().filter((p) => !p.archived);
    const open = live.filter((p) => Projects.isOpen(p));
    const hs = open.map((p) => Projects.health(p).key);
    const in14 = addDays(today(), 14);
    const msSoon = sum(open, (p) => (p.milestones || []).filter((m) => !m.done && m.due >= today() && m.due <= in14).length);
    const canMoney = Auth.can('invoices');
    const fins = canMoney ? open.map((p) => Projects.fin(p)) : [];
    const avg = open.length ? Math.round(sum(open, (p) => Projects.pct(p)) / open.length) : 0;
    let body;
    if (f.tab === 'table') body = this.table(rows);
    else if (f.tab === 'board') body = this.board(rows);
    else if (f.tab === 'timeline') body = html`<div class="card">${Gantt.render(rows.slice().sort((a, b) => ((a.start || '') > (b.start || '') ? 1 : -1)).map((p) => { const h = Projects.health(p); return { label: p.name, sub: `${p.code} · ${(DB.client(p.clientId) || {}).name || ''}`, href: '#/projects/' + p.code, start: p.start, end: p.due, pct: Projects.pct(p), color: p.color, late: Projects.isLate(p), done: Projects.kind(p.status) === 'done', tip: `${p.name}: ${fmtDate(p.start)} → ${fmtDate(p.due)} · ${Projects.pct(p)}% · ${PRJ_HEALTH[h.key].label}` }; }).concat(f.showMs ? [].concat(...rows.map((p) => (p.milestones || []).map((m) => ({ label: `◆ ${m.name}`, sub: p.code, href: '#/projects/' + p.code, end: m.due, milestone: true, color: p.color, late: Projects.msLate(m), done: m.done, tip: `${p.code} · ${m.name} — ${fmtDate(m.due)}` })))) : []))}
      <label class="chk sm g-opt"><input type="checkbox" data-vs="projects.showMs" ${f.showMs ? raw('checked') : ''}> <span>Show milestones</span></label></div>`;
    else if (f.tab === 'workload') body = this.workload();
    else if (f.tab === 'calendar') body = PMV.calendar(rows, 'projects');
    else if (PMHub['tab_' + f.tab]) { try { body = PMHub['tab_' + f.tab](); } catch (e) { console.warn(e); body = emptyState('Could not load', e.message); } }
    else body = rows.length ? html`<div class="proj-grid">${rows.map((p) => Projects.card(p))}</div>` : emptyState('No projects found', live.length ? 'Try changing the filters.' : 'Create your first project to start planning work.', Auth.can('projects', 'create') ? btn('New project', 'prj:new', { cls: 'primary', icon: 'plus' }) : '');
    return html`
      ${pageHead('Projects', `${open.length} active · ${hs.filter((h) => h !== 'on').length} need attention`, html`
        ${Auth.can('projects', 'edit') ? btn('Templates', 'prj:templates', { cls: 'ghost', icon: 'grid' }) : ''}
        ${Auth.can('tasks', 'create') ? btn('Import', 'pm:import', { cls: 'ghost', icon: 'upload' }) : ''}
        ${Auth.can('projects', 'export') ? btn('Export', 'prj:export', { cls: 'ghost', icon: 'download' }) : ''}
        ${Auth.can('projects', 'create') ? btn('New project', 'prj:new', { cls: 'primary', icon: 'plus' }) : ''}`)}
      <div class="kpis">
        <div class="kpi"><small>Active projects</small><b>${open.length}</b><em>${live.length} total</em></div>
        <div class="kpi"><small>On track</small><b style="color:${PRJ_HEALTH.on.color}">${hs.filter((h) => h === 'on').length}</b><em>avg. progress ${avg}%</em></div>
        <div class="kpi ${hs.filter((h) => h === 'risk').length ? 'amber' : ''}"><small>At risk</small><b>${hs.filter((h) => h === 'risk').length}</b></div>
        <div class="kpi ${hs.filter((h) => h === 'off').length ? 'warn' : ''}"><small>Off track</small><b>${hs.filter((h) => h === 'off').length}</b><em>${open.filter((p) => Projects.isLate(p)).length} past deadline</em></div>
        <div class="kpi"><small>Milestones in 14 days</small><b>${msSoon}</b></div>
        ${canMoney ? html`<div class="kpi"><small>Budget (active)</small><b>${moneyShort(sum(fins, (x) => x.budget))}</b><em>${moneyShort(sum(fins, (x) => x.spent))} spent · ${moneyShort(sum(fins, (x) => x.unbilled))} unbilled</em></div>` : ''}
      </div>
      <div class="pm-tabs">${tabsBar('projects', PM_HUB_TABS.filter(([id]) => id !== 'setup' || (Auth.can('projects', 'edit') && !Auth.assignedOnly())), f.tab)}</div>
      ${!PM_FILTER_TABS.includes(f.tab) ? '' : html`<div class="card filters">
        ${fInput('projects.q', 'Search project, client, manager…')}
        ${fSelect('projects.status', 'All statuses', Projects.statusOpts())}
        ${fSelect('projects.health', 'Any health', Object.entries(PRJ_HEALTH).map(([k, x]) => ({ value: k, label: x.label })))}
        ${fSelect('projects.client', 'All clients', clientOpts())}
        ${fSelect('projects.manager', 'Any manager', memberOpts())}
        ${fSelect('projects.category', 'All categories', listOpts('projectCategories'))}
        ${fSelect('projects.priority', 'All priorities', listOpts('priorities'))}
        ${(() => { const tg = [...new Set([].concat(...Projects.visible().map((p) => p.tags || [])))].sort(); return tg.length ? fSelect('projects.tag', 'Any tag', tg.map((t) => ({ value: t, label: '#' + t }))) : ''; })()}
        ${PM.d.portfolios.length ? fSelect('projects.portfolio', 'All portfolios', PM.d.portfolios.map((x) => ({ value: x.id, label: x.name }))) : ''}
        ${Auth.memberId() ? html`<label class="chk"><input type="checkbox" data-vs="projects.mine" ${f.mine ? raw('checked') : ''}> <span>My projects</span></label>` : ''}
        <label class="chk"><input type="checkbox" data-vs="projects.active" ${f.active ? raw('checked') : ''}> <span>Hide completed</span></label>
        <label class="chk"><input type="checkbox" data-vs="projects.archived" ${f.archived ? raw('checked') : ''}> <span>Show archived</span></label>
        ${savedFiltersBar('projects')}</div>`}
      ${body}`;
  },
  table(rows) {
    const canMoney = Auth.can('invoices');
    const cols = [
      { key: 'code', label: 'Code', render: (p) => html`<a href="#/projects/${p.code}" class="code">${p.code}</a>` },
      { key: 'name', label: 'Project', render: (p) => html`<a href="#/projects/${p.code}" class="strong">${p.name}</a>${p.archived ? html` ${badge('Archived', 'grey')}` : ''}<br><small class="muted">${(DB.client(p.clientId) || {}).name || ''}</small>` },
      { key: 'status', label: 'Status', get: (p) => Projects.statusName(p.status), render: (p) => Projects.statusBadge(p.status) },
      { key: 'health', label: 'Health', get: (p) => ['off', 'risk', 'on', 'hold', 'done'].indexOf(Projects.health(p).key), render: (p) => Projects.healthBadge(p) },
      { key: 'manager', label: 'Manager', get: (p) => DB.memberName(p.managerId), render: (p) => (p.managerId ? DB.memberName(p.managerId) : html`<span class="muted">—</span>`) },
      { key: 'pct', label: 'Progress', get: (p) => Projects.pct(p), render: (p) => html`<div class="tbl-prog">${progress(Projects.pct(p))}<small>${Projects.pct(p)}%</small></div>` },
      { key: 'due', label: 'Deadline', cls: 'nowrap', render: (p) => html`<span class="${Projects.isLate(p) ? 'late-txt' : ''}">${fmtDate(p.due)}</span>` },
      { key: 'hours', label: 'Hours', cls: 'num nowrap', get: (p) => Projects.minutes(p), render: (p) => (Projects.minutes(p) / 60).toFixed(1) + (p.estHours ? ` / ${p.estHours}` : '') }
    ];
    if (canMoney) cols.push({ key: 'budget', label: 'Budget used', cls: 'num nowrap', get: (p) => Projects.fin(p).budgetPct, render: (p) => { const f = Projects.fin(p); return f.budget ? html`<span class="${f.spent > f.budget ? 'late-txt' : ''}">${money(f.spent)} / ${money(f.budget)}</span>` : html`<span class="muted">—</span>`; } });
    return html`<div class="card p0">${dataTable('projects', { rows, cols, empty: emptyState('No projects found', 'Try changing the filters.') })}</div>`;
  },
  board(rows) {
    const canEdit = Auth.can('projects', 'edit');
    return html`<div class="kanban">${Lists.all('projectStatuses').map((s) => { const items = rows.filter((p) => p.status === s.id).sort((a, b) => ((a.due || '') > (b.due || '') ? 1 : -1));
      return html`<div class="kcol" data-pdrop="${s.id}"><div class="kcol-h"><i style="background:${s.color || '#888'}"></i><b>${s.name}</b><span class="cnt">${items.length}</span></div><div class="kcol-b">${items.map((p) => { const pct = Projects.pct(p); const h = Projects.health(p); return html`<div class="kcard pk" draggable="${canEdit}" data-pdrag="${p.id}" style="--pc:${p.color || 'var(--theme-color, var(--brand))'}"><div class="row-between"><a class="code" href="#/projects/${p.code}">${p.code}</a>${Projects.healthBadge(p, h)}</div><a href="#/projects/${p.code}" class="strong">${p.name}</a><small class="muted">${(DB.client(p.clientId) || {}).name || ''}</small>${progress(pct, h.key === 'off' ? 'red' : h.key === 'risk' ? 'amber' : 'blue')}<div class="row-between sm"><span class="${Projects.isLate(p) ? 'late-txt' : 'muted'}">${fmtDate(p.due)}</span><span class="muted">${p.managerId ? DB.memberName(p.managerId) : ''}</span></div></div>`; })}</div></div>`; })}</div>`;
  },
  workload() {
    const since = addDays(today(), -30);
    const open = Projects.visible().filter((p) => Projects.isOpen(p));
    const rows = Auth.team().map((m) => {
      const prj = open.filter((p) => p.managerId === m.id || (p.members || []).includes(m.id) || Projects.tasks(p).some((t) => t.assignedTo === m.id && !Lists.isDone(t.status)));
      const tasks = [].concat(...open.map((p) => Projects.tasks(p))).filter((t) => t.assignedTo === m.id && !Lists.isDone(t.status));
      const mins = sum(open, (p) => sum(Projects.timeEntries(p).filter((e) => e.memberId === m.id && e.date >= since), (e) => e.min));
      return { m, prj, tasks, late: tasks.filter((t) => DB.isOverdue(t)).length, week: tasks.filter((t) => t.due && t.due <= addDays(today(), 7)).length, hours: mins / 60, managed: prj.filter((p) => p.managerId === m.id).length };
    }).filter((r) => r.prj.length || r.tasks.length || r.hours).sort((a, b) => b.tasks.length - a.tasks.length);
    const cap = Number(Store.s.settings.capacity) || 15;
    if (!rows.length) return emptyState('No workload yet', 'Assign team members and tasks to active projects to see who is busy.');
    return html`<div class="grid-2"><div class="card"><h3>Open project tasks per person</h3>${Charts.hbars(rows.map((r) => ({ label: r.m.name, value: r.tasks.length, sub: `${r.late} overdue`, color: r.tasks.length > cap ? '#e34948' : r.tasks.length > cap * 0.8 ? '#eda100' : 'var(--theme-color, var(--brand))' })))}<p class="muted sm">Capacity per person: ${cap} open tasks (Settings › Preferences). Red = overloaded.</p></div>
      <div class="card"><h3>Hours logged on projects (last 30 days)</h3>${Charts.hbars(rows.filter((r) => r.hours).map((r) => ({ label: r.m.name, value: Math.round(r.hours * 10) / 10 })), { fmt: (v) => v + ' h' })}</div></div>
      <div class="card p0"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Team member</th><th class="num">Projects</th><th class="num">Managing</th><th class="num">Open tasks</th><th class="num">Due in 7 days</th><th class="num">Overdue</th><th class="num">Hours (30 d)</th><th>Load</th></tr></thead><tbody>
        ${rows.map((r) => { const load = Math.round(r.tasks.length / cap * 100); return html`<tr><td><span class="row-c">${avatar(r.m.name, r.m.photo, 28)} <b>${r.m.name}</b></span></td><td class="num">${r.prj.length}</td><td class="num">${r.managed}</td><td class="num">${r.tasks.length}</td><td class="num">${r.week}</td><td class="num ${r.late ? 'late-txt' : ''}">${r.late}</td><td class="num">${r.hours.toFixed(1)}</td><td style="min-width:140px"><div class="tbl-prog">${progress(load, load > 100 ? 'red' : load > 80 ? 'amber' : 'green')}<small>${load}%</small></div></td></tr>`; })}
      </tbody></table></div></div>`;
  },
  mount(root, params) {
    if (params[0]) return ProjectDetail.mount(root, params[0]);
    if (vs('projects').tab === 'calendar') PMV.mountCalendar(root);
    let dragId = null;
    $$('[data-pdrag]', root).forEach((c) => { c.addEventListener('dragstart', (e) => { dragId = c.dataset.pdrag; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); }); c.addEventListener('dragend', () => c.classList.remove('dragging')); });
    $$('[data-pdrop]', root).forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', () => col.classList.remove('over'));
      col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('over'); const p = DB.project(dragId || e.dataTransfer.getData('text/plain')); if (p && Auth.can('projects', 'edit')) Projects.setStatus(p, col.dataset.pdrop); dragId = null; });
    });
  }
};

/* ---------- Project detail workspace ---------- */
const ProjectDetail = {
  render(code) {
    const p = DB.projectByCode(code);
    if (!p || !PM.canSee(p)) return emptyState('Project not found', 'This project does not exist or is not visible to you.', btn('Back to projects', 'nav', { extra: 'data-href="#/projects"', cls: 'primary' }));
    const f = vs('pd', { tab: 'overview' }); const tk = 'pm.tab.' + ((Auth.user || {}).id || '');
    if (f.code !== code) { f.code = code; let t = ''; try { t = localStorage.getItem(tk) || ''; } catch (e) { /* private mode */ } f.tab = PRJ_TABS.some((x) => x[0] === t) ? t : 'overview'; tstate('ptasks').sel.clear(); }
    try { localStorage.setItem(tk, f.tab); } catch (e) { /* ignore */ }
    const c = DB.client(p.clientId) || {}; const tasks = Projects.tasks(p); const h = Projects.health(p); const pct = Projects.pct(p);
    const canEdit = PM.canManage(p); const canWork = PM.canWork(p); const run = PM.running(p);
    const tabs = PRJ_TABS.map(([id, l]) => [id, l, id === 'tasks' ? tasks.length : id === 'milestones' ? (p.milestones || []).length : id === 'risks' ? (p.risks || []).filter((r) => r.status !== 'Closed').length : id === 'updates' ? (p.updates || []).length : id === 'discussion' ? (p.discussion || []).length || undefined : id === 'files' ? PMV.docs(p).length + (p.links || []).length || undefined : id === 'sprints' ? (p.sprints || []).filter((x) => x.status !== 'closed').length || undefined : undefined]);
    let body = '';
    try { body = this['tab_' + f.tab] ? this['tab_' + f.tab](p, { c, tasks, h, pct, canEdit }) : ''; } catch (e) { console.warn(e); body = emptyState('Could not load tab', e.message); }
    const mgr = DB.member(p.managerId);
    return html`<div class="crumbs"><a href="#/projects">Projects</a> › ${p.code}</div>
      <div class="card pd-head" style="--pc:${p.color || 'var(--theme-color, var(--brand))'}">
        <div class="row-between wrap">
          <div class="grow-min">
            <h1>${p.name} <span class="code big">${p.code}</span></h1>
            <p class="muted"><a href="#/clients/${c.code}">${c.code || ''} · ${c.name || '—'}</a>${p.category ? html` · ${Lists.name('projectCategories', p.category)}` : ''} · ${fmtDate(p.start)} → <span class="${Projects.isLate(p) ? 'late-txt' : ''}">${fmtDate(p.due)}</span>${mgr ? html` · PM <b>${mgr.name}</b>` : ''}</p>
            <div class="chips">${Projects.statusBadge(p.status)}${Projects.healthBadge(p, h)}${p.priority ? listBadge('priorities', p.priority) : ''}${p.archived ? badge('Archived', 'grey') : ''}${badge((PRJ_BILLING.find((b) => b.value === p.billing) || PRJ_BILLING[0]).label, 'grey')}${(p.tags || []).map((t) => html`<span class="tag">#${t}</span>`)}${PM.projRole(p) && !canEdit ? badge('Your role: ' + PM.projRole(p), 'blue') : ''}</div>
            ${p.meetingLink || p.repoUrl ? html`<div class="chips">${PMV.safeUrl(p.meetingLink) ? html`<a class="btn ghost sm" href="${p.meetingLink}" target="_blank" rel="noopener">${icon('calendar')}<span>Join meeting</span></a>` : ''}${PMV.safeUrl(p.repoUrl) ? html`<a class="btn ghost sm" href="${p.repoUrl}" target="_blank" rel="noopener">↗ <span>${PMV.linkIcon(p.repoUrl)}</span></a>` : ''}</div>` : ''}
          </div>
          <div class="pd-ring">${this.ring(pct, h)}</div>
        </div>
        <div class="pd-acts">
          ${canEdit ? html`<select class="inp sm" data-act-change="prj:setstatus" data-id="${p.id}" aria-label="Change status">${Lists.all('projectStatuses').map((s) => html`<option value="${s.id}" ${s.id === p.status ? raw('selected') : ''}>${s.name}</option>`)}</select>` : ''}
          ${canEdit ? btn('Status update', 'prj:update', { id: p.id, cls: 'primary sm', icon: 'edit' }) : ''}
          ${canWork ? btn('Log time', 'prj:time', { id: p.id, cls: 'ghost sm', icon: 'timer' }) : ''}
          ${canWork ? (run ? html`<button type="button" class="btn danger sm" data-act="pm:timerstop" data-id="${p.id}">${icon('timer')}<span data-timer="${run.start}">00:00:00</span><span>Stop</span></button>` : btn('Start timer', 'pm:timer', { id: p.id, cls: 'ghost sm', icon: 'timer' })) : ''}
          ${canWork && Auth.can('tasks', 'create') ? btn('Add task', 'prj:addtask', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}
          ${btn('Report', 'prj:print', { id: p.id, cls: 'ghost sm', icon: 'print' })}
          ${canEdit ? btn('Edit', 'prj:edit', { id: p.id, cls: 'ghost sm', icon: 'edit' }) : ''}
          <span class="grow"></span>
          ${Auth.can('projects', 'create') ? btn('Duplicate', 'prj:dup', { id: p.id, cls: 'ghost sm', icon: 'copy' }) : ''}
          ${canEdit ? btn('Save as template', 'prj:tplsave', { id: p.id, cls: 'ghost sm', icon: 'grid' }) : ''}
          ${canEdit ? btn(p.archived ? 'Unarchive' : 'Archive', 'prj:archive', { id: p.id, cls: 'ghost sm' }) : ''}
          ${Auth.can('projects', 'delete') ? btn('', 'prj:del', { id: p.id, icon: 'trash', cls: 'icon-btn danger-txt', title: 'Delete project' }) : ''}
        </div>
      </div>
      <div class="pm-tabs">${tabsBar('pd', tabs, f.tab)}</div><div class="tab-body">${body}</div>`;
  },
  ring(pct, h) {
    const C = 2 * Math.PI * 34; const col = PRJ_HEALTH[h.key].color;
    return raw(`<svg viewBox="0 0 84 84" class="ring" role="img" aria-label="${pct}% complete"><circle cx="42" cy="42" r="34" class="ring-bg"/><circle cx="42" cy="42" r="34" class="ring-fg" stroke="${col}" stroke-dasharray="${(C * pct / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 42 42)"/><text x="42" y="47" text-anchor="middle">${pct}%</text></svg>`);
  },

  tab_overview(p, { tasks, h, pct }) {
    const f = Auth.can('invoices') ? Projects.fin(p) : null; const el = Projects.elapsed(p);
    const openT = tasks.filter((t) => !Lists.isDone(t.status)); const lateT = openT.filter((t) => DB.isOverdue(t));
    const ms = (p.milestones || []).slice().sort((a, b) => (a.due > b.due ? 1 : -1)); const nextMs = ms.filter((m) => !m.done).slice(0, 4);
    const last = (p.updates || [])[0]; const daysLeft = p.due ? daysBetween(today(), p.due) : null;
    const statusData = Lists.all('taskStatuses').map((s) => ({ label: s.name, value: tasks.filter((t) => t.status === s.id).length, color: s.color || '#888' }));
    return html`<div class="kpis">
        <div class="kpi"><small>Progress</small><b>${pct}%</b><em>${el}% of time used</em></div>
        <div class="kpi ${daysLeft !== null && daysLeft < 0 && !Projects.isClosed(p) ? 'warn' : ''}"><small>${daysLeft !== null && daysLeft < 0 ? 'Days overdue' : 'Days left'}</small><b>${daysLeft === null ? '—' : Math.abs(daysLeft)}</b><em>deadline ${fmtDate(p.due)}</em></div>
        <div class="kpi ${lateT.length ? 'warn' : ''}"><small>Open tasks</small><b>${openT.length}</b><em>${lateT.length} overdue</em></div>
        <div class="kpi"><small>Milestones</small><b>${ms.filter((m) => m.done).length}/${ms.length}</b><em>${ms.filter((m) => Projects.msLate(m)).length} overdue</em></div>
        <div class="kpi"><small>Hours</small><b>${(Projects.minutes(p) / 60).toFixed(1)}</b><em>${p.estHours ? `of ${p.estHours} estimated` : 'no estimate'}</em></div>
        ${f && f.budget ? html`<div class="kpi ${f.spent > f.budget ? 'warn' : ''}"><small>Budget used</small><b>${Math.round(f.budgetPct)}%</b><em>${money(f.spent)} of ${money(f.budget)}</em></div>` : ''}
      </div>
      <div class="grid-31"><div>
        <div class="card"><div class="row-between"><h3>Health</h3>${Projects.healthBadge(p, h)}</div>
          <div class="sched"><div><small class="muted">Work done</small>${progress(pct, 'blue')}<b>${pct}%</b></div><div><small class="muted">Time used</small>${progress(el, el > pct + 15 ? 'amber' : 'green')}<b>${el}%</b></div>${f && f.budget ? html`<div><small class="muted">Budget used</small>${progress(f.budgetPct, f.budgetPct > 100 ? 'red' : f.budgetPct > 90 ? 'amber' : 'green')}<b>${Math.round(f.budgetPct)}%</b></div>` : ''}</div>
          ${h.reasons.length ? html`<ul class="hl-why">${h.reasons.map((r) => html`<li>${r}</li>`)}</ul>` : html`<p class="muted sm">${h.key === 'on' ? 'No warnings: schedule, milestones, tasks, budget and risks look fine.' : 'Health checks are paused for this status.'}</p>`}
        </div>
        ${last ? html`<div class="card"><div class="row-between"><h3>Latest status update</h3>${badge(PRJ_HEALTH[last.health].label, PRJ_HEALTH[last.health].tone)}</div><p class="pre">${last.text}</p>${last.next ? html`<p><b>Next:</b> ${last.next}</p>` : ''}${last.blockers ? html`<p class="late-txt"><b>Blockers:</b> ${last.blockers}</p>` : ''}<small class="muted">${last.by} · ${timeAgo(last.at)}</small></div>` : ''}
        ${p.description || p.goals ? html`<div class="card"><h3>Scope</h3>${p.description ? html`<p class="pre">${p.description}</p>` : ''}${p.goals ? html`<h4>Goals & deliverables</h4><ul class="goals">${String(p.goals).split('\n').filter((x) => x.trim()).map((g) => html`<li>${icon('check')}<span>${g}</span></li>`)}</ul>` : ''}</div>` : ''}
        <div class="card"><h3>Tasks by status</h3>${Charts.donut(statusData, { center: tasks.length, sub: 'tasks' })}</div>
      </div><div>
        <div class="card"><div class="row-between"><h3>Upcoming milestones</h3>${Auth.can('projects', 'edit') ? btn('', 'ms:new', { id: p.id, icon: 'plus', cls: 'icon-btn sm', title: 'Add milestone' }) : ''}</div>
          ${nextMs.length ? html`<ul class="ms-list">${nextMs.map((m) => html`<li class="${Projects.msLate(m) ? 'late' : ''}"><span class="ms-dia"></span><div><b>${m.name}</b><small class="muted">${fmtDate(m.due)}${Projects.msLate(m) ? ' · overdue' : ''}</small></div></li>`)}</ul>` : html`<p class="muted sm">No open milestones.</p>`}</div>
        <div class="card"><h3>Team</h3><ul class="team-mini">${Projects.team(p).map((m) => html`<li>${avatar(m.name, m.photo, 30)}<span><b>${m.name}</b><small class="muted">${m.id === p.managerId ? 'Project manager' : Lists.name('designations', m.designation)}</small></span></li>`)}</ul>${Projects.team(p).length ? '' : html`<p class="muted sm">No team yet. Edit the project to add people.</p>`}</div>
        <div class="card"><h3>Details</h3>${kv([['Client', html`<a href="#/clients/${(DB.client(p.clientId) || {}).code}">${(DB.client(p.clientId) || {}).name || '—'}</a>`], ['Status', Projects.statusBadge(p.status)], ['Category', p.category ? Lists.name('projectCategories', p.category) : ''], ['Priority', p.priority ? listBadge('priorities', p.priority) : ''], ['Start', fmtDate(p.start)], ['Deadline', fmtDate(p.due)], p.completedAt ? ['Completed', fmtDate(p.completedAt)] : null, ['Billing', (PRJ_BILLING.find((b) => b.value === p.billing) || {}).label], f && p.budget ? ['Budget', money(p.budget)] : null, f && p.billing === 'hourly' ? ['Rate', money(p.rate) + ' / h'] : null, ['Created', `${fmtDate(p.createdAt)} by ${p.createdBy || '—'}`]])}</div>
      </div></div>`;
  },

  tab_tasks(p, { tasks }) {
    const f = vs('pd'); const mode = f.tmode || 'list'; const canEdit = Auth.can('tasks', 'edit');
    const sorted = tasks.slice().sort((a, b) => (Lists.isDone(a.status) - Lists.isDone(b.status)) || ((a.due || '') > (b.due || '') ? 1 : -1));
    const head = html`<div class="row-between wrap"><div class="seg">${[['list', 'List', 'list'], ['board', 'Board', 'kanban']].map(([id, l, ic]) => html`<button type="button" class="btn sm ${mode === id ? 'primary' : 'ghost'}" data-vs-set="pd.tmode" data-val="${id}">${icon(ic)}<span>${l}</span></button>`)}</div>${Auth.can('tasks', 'create') ? btn('Add task', 'prj:addtask', { id: p.id, cls: 'primary sm', icon: 'plus' }) : ''}</div>`;
    if (!tasks.length) return html`<div class="card">${head}${emptyState('No tasks yet', 'Break the project into tasks and assign them to the team.')}</div>`;
    if (mode === 'board') return html`<div class="card">${head}</div>${Views.tasks.kanban(tasks)}`;
    return html`<div class="card p0"><div class="pad">${head}</div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Task</th><th>Assigned to</th><th>Priority</th><th>Due</th><th>Checklist</th><th>Status</th></tr></thead><tbody>
      ${sorted.map((t) => { const late = DB.isOverdue(t); const st = t.subtasks || []; return html`<tr class="${Lists.isDone(t.status) ? 'row-done' : ''}"><td><a href="#/tasks/${t.code}" class="code">${t.code}</a> <a href="#/tasks/${t.code}" class="${Lists.isDone(t.status) ? 'done-txt' : 'strong'}">${t.title}</a></td><td>${DB.memberName(t.assignedTo)}</td><td>${listBadge('priorities', t.priority)}</td><td class="${late ? 'late-txt' : ''}">${fmtDate(t.due)}</td><td>${st.length ? `${st.filter((x) => x.done).length}/${st.length}` : html`<span class="muted">—</span>`}</td>
        <td>${canEdit ? html`<select class="inp sm" data-act-change="prj:taskstatus" data-id="${t.id}" aria-label="Task status">${Lists.all('taskStatuses').map((s) => html`<option value="${s.id}" ${s.id === t.status ? raw('selected') : ''}>${s.name}</option>`)}</select>` : listBadge('taskStatuses', t.status)}</td></tr>`; })}
    </tbody></table></div></div>`;
  },

  tab_milestones(p) {
    const ms = (p.milestones || []).slice().sort((a, b) => (a.due > b.due ? 1 : -1)); const canEdit = PM.canManage(p); const canInv = Auth.can('invoices', 'create');
    return html`<div class="card"><div class="row-between"><h3>Milestones & deliverables</h3>${canEdit ? btn('Add milestone', 'ms:new', { id: p.id, cls: 'primary sm', icon: 'plus' }) : ''}</div>
      ${ms.length ? html`<ul class="ms-timeline">${ms.map((m) => { const inv = m.invoiceId ? DB.invoice(m.invoiceId) : null; return html`<li class="${m.done ? 'done' : Projects.msLate(m) ? 'late' : ''}">
        <label class="ms-chk"><input type="checkbox" data-act="ms:toggle" data-id="${p.id}" data-ms="${m.id}" ${m.done ? raw('checked') : ''} ${canEdit ? '' : raw('disabled')} aria-label="Mark milestone done"></label>
        <div class="grow-min"><b class="${m.done ? 'done-txt' : ''}">${m.name}</b><div class="muted sm">${fmtDate(m.due)}${m.done ? ` · done ${fmtDate(m.doneAt)}` : Projects.msLate(m) ? ` · overdue by ${daysBetween(m.due, today())} day(s)` : ` · in ${daysBetween(today(), m.due)} day(s)`}${m.ownerId ? ` · ${DB.memberName(m.ownerId)}` : ''}</div>${m.notes ? html`<p class="sm pre">${m.notes}</p>` : ''}</div>
        ${m.amount && Auth.can('invoices') ? html`<div class="ms-amt"><b>${money(m.amount)}</b>${inv ? html`<a href="#/invoices/${inv.number}" class="sm">${inv.number} · ${DB.invStatus(inv)}</a>` : canInv ? btn('Invoice', 'ms:invoice', { id: p.id, cls: 'ghost sm', icon: 'invoices', extra: `data-ms="${esc(m.id)}"` }) : ''}</div>` : ''}
        ${m.approval ? badge({ pending: 'Awaiting client', approved: 'Client approved', rejected: 'Changes requested' }[m.approval.status] || '', { pending: 'amber', approved: 'green', rejected: 'red' }[m.approval.status]) : canEdit ? btn('Ask client approval', 'ap:ask', { id: p.id, cls: 'ghost sm', extra: `data-ms="${esc(m.id)}"` }) : ''}
        ${canEdit ? html`<div class="row-acts show">${btn('', 'ms:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit', extra: `data-ms="${esc(m.id)}"` })}${btn('', 'ms:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete', extra: `data-ms="${esc(m.id)}"` })}</div>` : ''}
      </li>`; })}</ul>` : emptyState('No milestones yet', 'Milestones mark key deliverables and payment points. Add the first one.')}</div>`;
  },

  tab_gantt(p, { tasks }) {
    const rows = [{ label: p.name, sub: 'Project', start: p.start, end: p.due, pct: Projects.pct(p), color: p.color, late: Projects.isLate(p), tip: `${fmtDate(p.start)} → ${fmtDate(p.due)}` }]
      .concat((p.milestones || []).map((m) => ({ label: `◆ ${m.name}`, sub: m.done ? 'Done' : 'Milestone', end: m.due, milestone: true, color: '#6250d6', late: Projects.msLate(m), done: m.done, tip: `${m.name} — ${fmtDate(m.due)}` })))
      .concat(tasks.slice().sort((a, b) => ((a.start || a.due || '') > (b.start || b.due || '') ? 1 : -1)).map((t) => { const st = Lists.get('taskStatuses', t.status); const sub = t.subtasks || []; return { label: `${t.code} ${t.title}`, sub: DB.memberName(t.assignedTo), href: '#/tasks/' + t.code, start: t.start || t.due, end: t.due, pct: Lists.isDone(t.status) ? 100 : sub.length ? sub.filter((x) => x.done).length / sub.length * 100 : 0, color: (st && st.color) || '#2a78d6', late: DB.isOverdue(t), done: Lists.isDone(t.status), tip: `${t.code} ${t.title}: ${fmtDate(t.start)} → ${fmtDate(t.due)} · ${st ? st.name : ''}` }; }));
    return html`<div class="card"><div class="row-between"><h3>Gantt chart</h3><small class="muted">Bars = start → due. Fill = progress. ◆ = milestone. Red line = today.</small></div>${Gantt.render(rows)}</div>`;
  },

  tab_team(p, { tasks }) {
    const team = Projects.team(p); const entries = Projects.timeEntries(p);
    if (!team.length) return html`<div class="card">${emptyState('No team members', 'Edit the project to set a manager and team, or assign tasks to people.', Auth.can('projects', 'edit') ? btn('Edit team', 'prj:edit', { id: p.id, cls: 'primary' }) : '')}</div>`;
    return html`<div class="card p0"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>Role</th><th class="num">Open tasks</th><th class="num">Done</th><th class="num">Overdue</th><th class="num">Hours</th><th>Contact</th></tr></thead><tbody>
      ${team.map((m) => { const mt = tasks.filter((t) => t.assignedTo === m.id); const hrs = sum(entries.filter((e) => e.memberId === m.id), (e) => e.min) / 60; return html`<tr><td><span class="row-c">${avatar(m.name, m.photo, 30)} <b>${m.name}</b></span></td><td>${m.id === p.managerId ? badge('Project manager', 'blue') : (p.members || []).includes(m.id) ? 'Team member' : html`<span class="muted">Task assignee</span>`}</td><td class="num">${mt.filter((t) => !Lists.isDone(t.status)).length}</td><td class="num">${mt.filter((t) => Lists.isDone(t.status)).length}</td><td class="num ${mt.some((t) => DB.isOverdue(t)) ? 'late-txt' : ''}">${mt.filter((t) => DB.isOverdue(t)).length}</td><td class="num">${hrs.toFixed(1)}</td><td>${m.email ? html`<a href="mailto:${m.email}">${m.email}</a>` : ''}${m.mobile ? html`<br><small>${m.mobile}</small>` : ''}</td></tr>`; })}
    </tbody></table></div></div>`;
  },

  tab_finance(p) {
    const entries = Projects.timeEntries(p); const canMoney = Auth.can('invoices'); const f = Projects.fin(p); const canEdit = Auth.can('projects', 'edit');
    const byM = groupBy(entries, (e) => e.who || '—');
    const timeCard = html`<div class="card"><div class="row-between"><h3>Time log (${f.hours.toFixed(1)} h${p.estHours ? ` of ${p.estHours} h` : ''})</h3>${canEdit ? btn('Log time', 'prj:time', { id: p.id, cls: 'primary sm', icon: 'timer' }) : ''}</div>
      ${p.estHours ? html`${progress(f.hoursPct, f.hoursPct > 100 ? 'red' : f.hoursPct > 85 ? 'amber' : 'green')}<p class="muted sm">${Math.round(f.hoursPct)}% of estimated hours used</p>` : ''}
      ${Object.keys(byM).length ? Charts.hbars(Object.entries(byM).map(([k, v]) => ({ label: k, value: Math.round(sum(v, (e) => e.min) / 6) / 10 })).sort((a, b) => b.value - a.value), { fmt: (v) => v + ' h' }) : ''}
      ${entries.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Who</th><th>Work</th><th class="num">Hours</th><th></th></tr></thead><tbody>${entries.slice(0, 100).map((e) => html`<tr><td>${fmtDate(e.date)}</td><td>${e.who}</td><td>${e.task ? html`<a href="#/tasks/${e.task.code}">${e.task.code}</a> ` : ''}${e.note || ''}${e.billable ? '' : html` ${badge('Non-billable', 'grey')}`}</td><td class="num">${(e.min / 60).toFixed(2)}</td><td>${e.src === 'project' && canEdit ? btn('', 'ptime:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete entry', extra: `data-e="${esc(e.id)}"` }) : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="muted sm">No time yet. Log time here or with the timer on any task of this project.</p>`}</div>`;
    if (!canMoney) return timeCard;
    const canInv = Auth.can('invoices', 'create');
    return html`<div class="kpis">
        <div class="kpi"><small>${p.billing === 'hourly' ? 'Billable value' : 'Contract value'}</small><b>${money(f.value)}</b><em>${p.billing === 'hourly' ? `${f.billHours.toFixed(1)} h × ${money(p.rate)}` : (PRJ_BILLING.find((b) => b.value === p.billing) || {}).label}</em></div>
        <div class="kpi ${f.budget && f.spent > f.budget ? 'warn' : ''}"><small>Cost to date</small><b>${money(f.spent)}</b><em>labour ${money(f.labour)} + expenses ${money(f.expenses)}</em></div>
        <div class="kpi"><small>Invoiced</small><b>${money(f.invoiced)}</b><em>${money(f.received)} received</em></div>
        <div class="kpi ${f.unbilled ? 'amber' : ''}"><small>Unbilled</small><b>${money(f.unbilled)}</b></div>
        <div class="kpi ${f.margin < 0 ? 'warn' : ''}"><small>Projected margin</small><b>${money(f.margin)}</b><em>${f.value ? Math.round(f.margin / f.value * 100) + '%' : '—'}</em></div>
      </div>
      ${f.budget ? html`<div class="card"><div class="row-between"><h3>Budget</h3><b>${money(f.spent)} / ${money(f.budget)}</b></div>${progress(f.budgetPct, f.budgetPct > 100 ? 'red' : f.budgetPct > 90 ? 'amber' : 'green')}<p class="muted sm">${Math.round(f.budgetPct)}% used · ${money(Math.max(0, f.budget - f.spent))} remaining · work done ${Projects.pct(p)}%</p></div>` : ''}
      <div class="grid-2">${timeCard}<div>
        <div class="card"><div class="row-between"><h3>Invoices</h3>${canInv && f.unbilled ? btn(`Invoice ${moneyShort(f.unbilled)}`, 'prj:invoice', { id: p.id, cls: 'primary sm', icon: 'invoices' }) : ''}</div>
          ${f.invs.length ? html`<ul class="list">${f.invs.map((i) => html`<li class="row-between"><span><a href="#/invoices/${i.number}">${i.number}</a> <small class="muted">${fmtDate(i.date)}</small></span><span>${money(DB.invTotal(i).total)} ${badge(DB.invStatus(i), statusTone(DB.invStatus(i)))}</span></li>`)}</ul>` : html`<p class="muted sm">No invoices linked yet.${p.billing === 'nonbill' ? ' This project is non-billable.' : ''}</p>`}</div>
        <div class="card"><div class="row-between"><h3>Expenses</h3>${canInv ? btn('Add expense', 'prj:expense', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}</div>
          ${f.exps.length ? html`<ul class="list">${f.exps.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((x) => html`<li class="row-between"><span>${Lists.name('expenseCategories', x.category)}<br><small class="muted">${fmtDate(x.date)}${x.payee ? ' · ' + x.payee : ''}</small></span><b>${money(x.amount)}</b></li>`)}</ul>` : html`<p class="muted sm">No expenses linked. Expenses added here count against the budget.</p>`}</div>
      </div></div>`;
  },

  tab_risks(p) {
    const risks = p.risks || []; const canEdit = Auth.can('projects', 'edit'); const open = risks.filter((r) => r.status !== 'Closed');
    const cell = (pr, im) => { const n = open.filter((r) => Number(r.prob) === pr && Number(r.impact) === im).length; const s = pr * im; return html`<div class="rm-c ${s >= 6 ? 'hi' : s >= 3 ? 'md' : 'lo'}" data-tip="Probability ${PRJ_LEVELS[pr - 1].label} × Impact ${PRJ_LEVELS[im - 1].label}">${n || ''}</div>`; };
    return html`<div class="grid-31"><div class="card"><div class="row-between"><h3>Risk & issue register</h3>${canEdit ? btn('Log risk / issue', 'rk:new', { id: p.id, cls: 'primary sm', icon: 'plus' }) : ''}</div>
      ${risks.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Type</th><th>Title</th><th>Severity</th><th>Owner</th><th>Status</th><th>Resolve by</th><th></th></tr></thead><tbody>${risks.slice().sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || Projects.sev(b) - Projects.sev(a)).map((r) => html`<tr class="${r.status === 'Closed' ? 'row-done' : ''}"><td>${badge(r.type, r.type === 'Issue' ? 'red' : 'amber')}</td><td><b>${r.title}</b>${r.mitigation ? html`<br><small class="muted">${r.mitigation}</small>` : ''}</td><td>${Projects.sevBadge(r)}</td><td>${r.ownerId ? DB.memberName(r.ownerId) : '—'}</td><td>${r.status}</td><td class="${r.due && r.due < today() && r.status !== 'Closed' ? 'late-txt' : ''}">${fmtDate(r.due)}</td><td>${canEdit ? html`<span class="row-acts show">${btn('', 'rk:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit', extra: `data-r="${esc(r.id)}"` })}${btn('', 'rk:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete', extra: `data-r="${esc(r.id)}"` })}</span>` : ''}</td></tr>`)}</tbody></table></div>` : emptyState('No risks logged', 'Track what could go wrong (risks) and what is going wrong (issues), with an owner and a plan.')}</div>
      <div class="card"><h3>Risk matrix (open)</h3><div class="rmatrix"><span class="rm-y">Impact →</span>${[3, 2, 1].map((im) => html`<span class="rm-l">${PRJ_LEVELS[im - 1].label}</span>${[1, 2, 3].map((pr) => cell(pr, im))}`)}<span></span>${[1, 2, 3].map((pr) => html`<span class="rm-l c">${PRJ_LEVELS[pr - 1].label}</span>`)}</div><p class="muted sm center">Probability →</p>
        ${kv([['Open risks', open.filter((r) => r.type === 'Risk').length], ['Open issues', open.filter((r) => r.type === 'Issue').length], ['High severity', open.filter((r) => Projects.sev(r) >= 6).length], ['Closed', risks.length - open.length]])}</div></div>`;
  },

  tab_updates(p) {
    const ups = p.updates || [];
    return html`<div class="card"><div class="row-between"><h3>Status updates</h3>${Auth.can('projects', 'edit') ? btn('Post status update', 'prj:update', { id: p.id, cls: 'primary sm', icon: 'edit' }) : ''}</div>
      ${ups.length ? html`<ul class="upd-list">${ups.map((u) => html`<li><span class="upd-dot" style="background:${PRJ_HEALTH[u.health].color}"></span><div><div class="row-between"><b>${PRJ_HEALTH[u.health].label}</b><small class="muted">${fmtDateTime(u.at)} · ${u.by} · ${u.pct}% done</small></div><p class="pre">${u.text}</p>${u.next ? html`<p class="sm"><b>Next steps:</b> ${u.next}</p>` : ''}${u.blockers ? html`<p class="sm late-txt"><b>Blockers:</b> ${u.blockers}</p>` : ''}</div></li>`)}</ul>` : emptyState('No updates yet', 'Post a weekly status update so the team and management know where the project stands.')}</div>`;
  },

  tab_activity(p, { tasks }) {
    const ids = new Set([p.id].concat(tasks.map((t) => t.id)));
    const log = Store.s.audit.filter((a) => ids.has(a.recordId)).slice(0, 80);
    return html`<div class="card"><h3>Activity</h3>${log.length ? html`<ul class="act-log">${log.map((a) => html`<li><span class="muted sm">${fmtDateTime(a.at)}</span><span><b>${a.user}</b> ${a.summary}</span></li>`)}</ul>` : html`<p class="muted">No activity yet.</p>`}</div>`;
  },

  mount(root, code) {
    if ((vs('pd').tab === 'tasks') && vs('pd').tmode === 'board') Views.tasks.mount(root, []);
  }
};

/* ---------- Actions ---------- */
const prjOf = (a) => DB.project(a.dataset.id);
const msOf = (a) => { const p = prjOf(a); return p && (p.milestones || []).find((m) => m.id === a.dataset.ms); };
act('prj:new', (a) => Projects.open(null, a.dataset.client ? { clientId: a.dataset.client } : {}));
act('prj:edit', (a) => { const p = prjOf(a); if (p) Projects.open(p); });
act('prj:setstatus', (a) => { const p = prjOf(a); if (p) Projects.setStatus(p, a.value); });
act('prj:taskstatus', (a) => { const t = DB.task(a.dataset.id); if (t && a.value) { Tasks.setStatus(t, a.value); toast(`${t.code} → ${Lists.name('taskStatuses', a.value)}`); } });
act('prj:addtask', (a) => {
  const p = prjOf(a); if (!p) return;
  if (typeof PMV !== 'undefined') { PMV.openTask(p); return; }
  const wk = addDays(today(), 7); const pre = { clientId: p.clientId, projectId: p.id, due: p.due && p.due >= today() && p.due < wk ? p.due : wk };
  if (p.managerId) pre.assignedTo = p.managerId;
  Tasks.open(null, pre);
});
act('prj:update', (a) => { const p = prjOf(a); if (p) Projects.postUpdate(p); });
act('prj:time', (a) => { const p = prjOf(a); if (p) Projects.logTime(p); });
act('prj:print', (a) => { const p = prjOf(a); if (p) Projects.print(p); });
act('prj:dup', (a) => { const p = prjOf(a); if (p) Projects.duplicate(p); });
act('prj:tplsave', (a) => { const p = prjOf(a); if (p) Projects.saveTemplate(p); });
act('prj:templates', () => Projects.templatesDlg());
act('prj:export', () => Projects.exportCSV(Views.projects.filtered()));
act('prj:invoice', (a) => { const p = prjOf(a); if (p) Projects.invoiceProject(p); });
act('prj:expense', (a) => { const p = prjOf(a); if (p) Expenses.open(null, { projectId: p.id }); });
act('prj:archive', (a) => {
  const p = prjOf(a); if (!p) return;
  Store.commit(() => { p.archived = !p.archived; Rec.stamp(p); });
  Auth.audit('edit', 'projects', `Project ${p.code} ${p.archived ? 'archived' : 'unarchived'}`, { recordId: p.id });
  toast(p.archived ? 'Project archived (hidden from lists)' : 'Project restored');
});
act('prj:del', async (a) => {
  const p = prjOf(a); if (!p) return;
  const n = Projects.tasks(p).length;
  if (!(await confirmDlg(html`Delete project <b>${p.name}</b>?${n ? html`<br><small class="muted">${n} linked task(s) stay in Tasks but are unlinked from the project.</small>` : ''}`, { danger: true, ok: 'Delete' }))) return;
  const idx = Store.s.projects.indexOf(p); const linked = Projects.tasks(p).map((t) => t.id);
  Store.commit((s) => { s.tasks.forEach((t) => { if (t.projectId === p.id) delete t.projectId; }); s.projects.splice(idx, 1); });
  Auth.audit('delete', 'projects', `Deleted project ${p.code} "${p.name}"`, { recordId: p.id, old: { name: p.name, code: p.code } });
  location.hash = '#/projects';
  toast(`Project "${p.name}" deleted`, 'ok', { undo: () => { Store.commit((s) => { s.projects.splice(Math.min(idx, s.projects.length), 0, p); s.tasks.forEach((t) => { if (linked.includes(t.id)) t.projectId = p.id; }); }); Auth.audit('restore', 'projects', `Undo delete: project ${p.code}`, { recordId: p.id }); toast('Restored'); } });
});
act('ms:new', (a) => { const p = prjOf(a); if (p) Projects.msOpen(p); });
act('ms:edit', (a) => { const p = prjOf(a); const m = msOf(a); if (p && m) Projects.msOpen(p, m); });
act('ms:toggle', (a) => {
  const p = prjOf(a); const m = msOf(a); if (!p || !m) return;
  Store.commit(() => { m.done = !m.done; m.doneAt = m.done ? today() : ''; Rec.stamp(p); if (m.done) Timeline.add(p.clientId, 'task', `Milestone reached: ${p.code} ${m.name}`); });
  Auth.audit('edit', 'projects', `${p.code}: milestone "${m.name}" ${m.done ? 'completed' : 'reopened'}`, { recordId: p.id });
  toast(m.done ? `Milestone "${m.name}" completed` : 'Milestone reopened');
});
act('ms:del', async (a) => {
  const p = prjOf(a); const m = msOf(a); if (!p || !m) return;
  if (!(await confirmDlg(html`Delete milestone <b>${m.name}</b>?`, { danger: true, ok: 'Delete' }))) return;
  Store.commit(() => { p.milestones = p.milestones.filter((x) => x.id !== m.id); Rec.stamp(p); });
  Auth.audit('delete', 'projects', `${p.code}: milestone "${m.name}" deleted`, { recordId: p.id });
});
act('ms:invoice', (a) => { const p = prjOf(a); const m = msOf(a); if (p && m) Projects.invoiceMilestone(p, m); });
act('rk:new', (a) => { const p = prjOf(a); if (p) Projects.riskOpen(p); });
act('rk:edit', (a) => { const p = prjOf(a); const r = p && (p.risks || []).find((x) => x.id === a.dataset.r); if (r) Projects.riskOpen(p, r); });
act('rk:del', async (a) => {
  const p = prjOf(a); const r = p && (p.risks || []).find((x) => x.id === a.dataset.r); if (!r) return;
  if (!(await confirmDlg(html`Delete <b>${r.title}</b>?`, { danger: true, ok: 'Delete' }))) return;
  Store.commit(() => { p.risks = p.risks.filter((x) => x.id !== r.id); Rec.stamp(p); });
  Auth.audit('delete', 'projects', `${p.code}: ${r.type.toLowerCase()} "${r.title}" deleted`, { recordId: p.id });
});
act('ptime:del', async (a) => {
  const p = prjOf(a); const e = p && (p.timeLog || []).find((x) => x.id === a.dataset.e); if (!e) return;
  if (!(await confirmDlg('Delete this time entry?', { danger: true, ok: 'Delete' }))) return;
  Store.commit(() => { p.timeLog = p.timeLog.filter((x) => x.id !== e.id); Rec.stamp(p); });
  Auth.audit('delete', 'projects', `${p.code}: time entry (${(e.min / 60).toFixed(2)} h) deleted`, { recordId: p.id });
});

/* ---------- Client 360: Projects tab ---------- */
Client360.tab_projects = function (c) {
  const rows = Projects.all().filter((p) => p.clientId === c.id).sort((a, b) => (a.archived - b.archived) || ((b.start || '') > (a.start || '') ? 1 : -1));
  const add = Auth.can('projects', 'create') ? btn('New project', 'prj:new', { cls: 'primary sm', icon: 'plus', extra: `data-client="${esc(c.id)}"` }) : '';
  if (!rows.length) return html`<div class="card">${emptyState('No projects for this client', 'Plan bigger engagements as projects with milestones, budget and a team.', add)}</div>`;
  return html`<div class="row-between" style="margin-bottom:12px"><span class="muted">${rows.filter((p) => Projects.isOpen(p)).length} active · ${rows.length} total</span>${add}</div><div class="proj-grid">${rows.map((p) => Projects.card(p))}</div>`;
};
