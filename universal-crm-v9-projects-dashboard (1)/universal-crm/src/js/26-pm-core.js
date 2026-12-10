/* ==========================================================================
   26-pm-core.js — Project Management engine (extends 23-projects.js)
   Data namespace Store.s.pm, project tasks (sub-tasks, dependencies, several
   assignees, estimates, story points, sprints, phases, recurrence), critical
   path, automation rules, reminders & alerts, resources/capacity, timers,
   custom fields, webhooks (Slack / Zapier / Make), import & export helpers.
   Only project data is touched; the rest of the CRM works as before.
   ========================================================================== */

const PM_TRIGGERS = [
  { value: 'task_created', label: 'A task is created in a project' },
  { value: 'task_status', label: 'A task moves to a status' },
  { value: 'checklist_complete', label: 'All checklist items of a task are ticked' },
  { value: 'task_assigned', label: 'A task is (re)assigned' },
  { value: 'due_extended', label: 'A task deadline is moved later' },
  { value: 'task_overdue', label: 'A task becomes overdue' },
  { value: 'milestone_done', label: 'A milestone is completed' },
  { value: 'phase_done', label: 'A phase is completed' },
  { value: 'budget_pct', label: 'Project budget used reaches a %' }
];
const PM_ACTIONS = [
  { value: 'set_status', label: 'Set task status' },
  { value: 'set_priority', label: 'Set task priority' },
  { value: 'assign', label: 'Assign task to a person' },
  { value: 'auto_assign', label: 'Auto-assign to the least busy project member' },
  { value: 'notify_pm', label: 'Notify the project manager' },
  { value: 'notify_assignee', label: 'Notify the task assignee(s)' },
  { value: 'notify_team', label: 'Notify the whole project team' },
  { value: 'add_comment', label: 'Add a comment to the task' },
  { value: 'webhook', label: 'Send to a webhook (Slack / Zapier / Make)' }
];
const PM_RECUR = [{ value: '', label: 'Does not repeat' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Every weekday (Mon-Fri)' }, { value: 'weekly', label: 'Every week' }, { value: 'biweekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' }];
const PM_CF_TYPES = [{ value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'select', label: 'Dropdown' }, { value: 'checkbox', label: 'Yes / No' }];
const PM_PROJ_ROLES = [{ value: 'manager', label: 'Manager' }, { value: 'member', label: 'Member' }, { value: 'viewer', label: 'Viewer (read only)' }];
const PM_REACTIONS = ['👍', '❤️', '🎉', '😄', '👀', '✅'];

const PM = {
  /* ---------- data namespace ---------- */
  ensure() {
    const s = Store.s; if (!s) return;
    s.pm = s.pm || {};
    const d = { goals: [], taskTemplates: [], resources: {}, portfolios: [], fired: {}, customFields: { project: [], task: [] } };
    Object.keys(d).forEach((k) => { if (s.pm[k] === undefined) s.pm[k] = d[k]; });
    s.pm.customFields.project = s.pm.customFields.project || []; s.pm.customFields.task = s.pm.customFields.task || [];
    s.pm.settings = Object.assign({ budgetAlertPct: 80, reminderDays: 2, storageMB: 250, autoReport: false, slackUrl: '', weekStart: 1 }, s.pm.settings || {});
    if (!Array.isArray(s.pm.automations)) s.pm.automations = this.defaultRules();
  },
  get d() { if (!Store.s.pm || !Store.s.pm.settings) this.ensure(); return Store.s.pm; },
  defaultRules() {
    const review = Lists.idByName('taskStatuses', 'Under Review') || Lists.doneStatus() || '';
    return [
      { id: uid('ar'), name: 'Checklist finished → move task to review', active: true, trigger: 'checklist_complete', projectId: '', when: '', action: 'set_status', value: review, msg: '' },
      { id: uid('ar'), name: 'Deadline moved later → tell the project manager', active: true, trigger: 'due_extended', projectId: '', when: '', action: 'notify_pm', value: '', msg: '{task} deadline moved from {from} to {to} in {project}' },
      { id: uid('ar'), name: 'Task overdue → alert the project manager', active: true, trigger: 'task_overdue', projectId: '', when: '', action: 'notify_pm', value: '', msg: '{task} in {project} is overdue (due {due})' },
      { id: uid('ar'), name: 'Budget threshold reached → alert the project manager', active: true, trigger: 'budget_pct', projectId: '', when: '80', action: 'notify_pm', value: '', msg: '{project} has used {pct}% of its budget' },
      { id: uid('ar'), name: 'New unassigned task → auto-assign least busy member', active: false, trigger: 'task_created', projectId: '', when: 'unassigned', action: 'auto_assign', value: '', msg: '' }
    ];
  },

  /* ---------- permissions inside a project ---------- */
  projRole(p, mid = Auth.memberId()) { if (!mid) return ''; if (p.managerId === mid) return 'manager'; return (p.roles || {})[mid] || ((p.members || []).includes(mid) ? 'member' : ''); },
  canManage(p) { if (!Auth.can('projects', 'edit')) return false; if (!Auth.assignedOnly()) return true; return this.projRole(p) === 'manager'; },
  canWork(p) { if (!Auth.can('tasks', 'edit') && !Auth.can('projects', 'edit')) return false; if (!Auth.assignedOnly()) return true; const r = this.projRole(p); if (r === 'viewer') return false; return r === 'manager' || r === 'member' || Auth.canSeeClient(p.clientId); },
  canSee(p) { if (!p) return false; if (!p.clientId || Auth.canSeeClient(p.clientId)) return true; const r = this.projRole(p); return !!r; },

  /* ---------- tasks ---------- */
  assignees(t) { return [...new Set([t.assignedTo, ...(t.assignees || [])].filter(Boolean))]; },
  isFor(t, mid) { return !!mid && this.assignees(t).includes(mid); },
  children(t, all) { return (all || Store.s.tasks).filter((x) => x.parentId === t.id); },
  deps(t) { return (t.dependsOn || []).map((id) => DB.task(id)).filter(Boolean); },
  blockedBy(t) { return this.deps(t).filter((d) => !Lists.isDone(d.status)); },
  depConflict(t) { return this.deps(t).filter((d) => d.due && t.start && t.start <= d.due && !Lists.isDone(d.status)); },
  logged(t) { return sum(t.timeLog || [], (l) => l.min) / 60 + sum((DB.project(t.projectId) || {}).timeLog || [], (l) => (l.taskId === t.id ? l.min : 0)) / 60; },
  /* Order a project's tasks as a tree: parents first, children indented after them. */
  tree(tasks) {
    const ids = new Set(tasks.map((t) => t.id)); const out = [];
    const byParent = groupBy(tasks.filter((t) => t.parentId && ids.has(t.parentId)), (t) => t.parentId);
    const sortF = (a, b) => (Lists.isDone(a.status) - Lists.isDone(b.status)) || ((a.due || '') > (b.due || '') ? 1 : -1);
    const walk = (t, lvl, seen) => { if (seen.has(t.id)) return; seen.add(t.id); out.push({ t, lvl }); (byParent[t.id] || []).slice().sort(sortF).forEach((c) => walk(c, lvl + 1, seen)); };
    const seen = new Set(); tasks.filter((t) => !t.parentId || !ids.has(t.parentId)).sort(sortF).forEach((t) => walk(t, 0, seen));
    tasks.forEach((t) => { if (!seen.has(t.id)) out.push({ t, lvl: 0 }); });
    return out;
  },
  /* Would linking `from` to depend on `to` create a loop? */
  wouldCycle(taskId, depId) {
    const seen = new Set(); const stack = [depId];
    while (stack.length) { const id = stack.pop(); if (id === taskId) return true; if (seen.has(id)) continue; seen.add(id); const t = DB.task(id); if (t) stack.push(...(t.dependsOn || [])); }
    return false;
  },
  /* Critical path (CPM) over tasks with start/due; returns critical ids, slack days, length. */
  cpm(tasks) {
    const ids = new Set(tasks.map((t) => t.id)); const byId = new Map(tasks.map((t) => [t.id, t]));
    const dur = (t) => Math.max(1, t.start && t.due && t.due >= t.start ? daysBetween(t.start, t.due) + 1 : 1);
    const preds = (t) => (t.dependsOn || []).filter((id) => ids.has(id));
    const hasDeps = tasks.some((t) => preds(t).length); const order = []; const st = {};
    const visit = (t) => { if (st[t.id]) return; st[t.id] = 1; preds(t).forEach((id) => visit(byId.get(id))); st[t.id] = 2; order.push(t); };
    tasks.forEach(visit);
    const ES = {}, EF = {}; order.forEach((t) => { ES[t.id] = Math.max(0, ...preds(t).map((id) => EF[id] || 0)); EF[t.id] = ES[t.id] + dur(t); });
    const L = Math.max(0, ...order.map((t) => EF[t.id]));
    const succ = {}; order.forEach((t) => preds(t).forEach((id) => { (succ[id] = succ[id] || []).push(t.id); }));
    const LF = {}, LS = {}; order.slice().reverse().forEach((t) => { LF[t.id] = Math.min(L, ...(succ[t.id] || []).map((id) => LS[id])); LS[t.id] = LF[t.id] - dur(t); });
    const slack = new Map(order.map((t) => [t.id, LS[t.id] - ES[t.id]]));
    const critical = new Set(hasDeps ? order.filter((t) => slack.get(t.id) === 0 && (preds(t).length || (succ[t.id] || []).length)).map((t) => t.id) : []);
    return { critical, slack, length: L, chain: order.filter((t) => critical.has(t.id)) };
  },
  /* Next date for project-task recurrence */
  nextDate(d, every) {
    if (!d) return d;
    if (every === 'daily') return addDays(d, 1);
    if (every === 'weekdays') { let x = addDays(d, 1); while ([0, 6].includes(new Date(x + 'T00:00:00').getDay())) x = addDays(x, 1); return x; }
    if (every === 'weekly') return addDays(d, 7);
    if (every === 'biweekly') return addDays(d, 14);
    if (every === 'monthly') return addMonths(d, 1);
    return d;
  },
  spawnRecur(t) {
    if (!t.pRecur || t.pNextId || t.recurrence) return;
    const n = Object.assign(clone(t), { id: uid('t'), status: Lists.firstStatus(), completedAt: '', start: this.nextDate(t.start, t.pRecur), due: this.nextDate(t.due, t.pRecur), comments: [], timeLog: [], running: null, pNextId: '', pPrevId: t.id, subtasks: (t.subtasks || []).map((s) => ({ id: uid('s'), text: s.text, done: false })) });
    if (t.pRecurUntil && n.due > t.pRecurUntil) return;
    Rec.stamp(n, true); n.code = Store.next('task'); Store.s.tasks.push(n); t.pNextId = n.id;
    Auth.audit('create', 'tasks', `Recurring project task ${n.code} created from ${t.code}`, { recordId: n.id });
  },
  workflow(p) { const all = Lists.all('taskStatuses'); const w = (p && p.workflow || []).filter((id) => all.some((s) => s.id === id)); return w.length ? w.map((id) => all.find((s) => s.id === id)) : all; },

  /* ---------- custom fields ---------- */
  cf(kind) { return (this.d.customFields[kind] || []); },
  cfFields(kind) {
    return this.cf(kind).map((f) => {
      const base = { name: 'cf_' + f.id, label: f.label, required: !!f.required };
      if (f.type === 'select') return Object.assign(base, { type: 'select', options: (f.options || []).map((o) => ({ value: o, label: o })) });
      if (f.type === 'checkbox') return Object.assign(base, { type: 'checkbox', required: false });
      return Object.assign(base, { type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text' });
    });
  },
  cfIn(rec, kind) { const o = {}; this.cf(kind).forEach((f) => { o['cf_' + f.id] = (rec.cf || {})[f.id]; }); return o; },
  cfOut(vals) { const cf = {}; Object.keys(vals).forEach((k) => { if (k.startsWith('cf_')) { cf[k.slice(3)] = vals[k]; delete vals[k]; } }); return cf; },
  cfShow(rec, kind) { return this.cf(kind).filter((f) => (rec.cf || {})[f.id] !== undefined && (rec.cf || {})[f.id] !== '').map((f) => { const v = rec.cf[f.id]; return [f.label, f.type === 'date' ? fmtDate(v) : f.type === 'checkbox' ? (v ? 'Yes' : 'No') : String(v)]; }); },

  /* ---------- resources ---------- */
  res(mid) { return Object.assign({ hoursWeek: 40, skills: [], off: [] }, this.d.resources[mid] || {}); },
  dayHours(mid) { return (Number(this.res(mid).hoursWeek) || 40) / 5; },
  isOff(mid, d) { return (this.res(mid).off || []).some((o) => d >= o.from && d <= (o.to || o.from)); },
  skills() { return [...new Set([].concat(...Object.values(this.d.resources || {}).map((r) => r.skills || [])))].sort(); },
  openLoad(mid) { return Store.s.tasks.filter((t) => this.isFor(t, mid) && !Lists.isDone(t.status)).length; },
  allocation(mid) { return sum(Projects.all().filter((p) => Projects.isOpen(p)), (p) => Number((p.alloc || {})[mid]) || 0); },
  capacity() { return Number(Store.s.settings.capacity) || 15; },
  overloaded(mid) { const r = []; const n = this.openLoad(mid); if (n >= this.capacity()) r.push(`${n} open tasks (capacity ${this.capacity()})`); const a = this.allocation(mid); if (a > 100) r.push(`allocated ${a}% across projects`); if (this.isOff(mid, today())) r.push('on leave today'); return r; },
  /* Best people for a task: matching skill, then lowest load, never on leave. */
  suggest(p, skill) {
    const pool = (p ? Projects.team(p) : Auth.team()).concat(Auth.team()).filter((m, i, a) => a.findIndex((x) => x.id === m.id) === i);
    return pool.map((m) => ({ m, skill: !skill || (this.res(m.id).skills || []).includes(skill), load: this.openLoad(m.id), off: this.isOff(m.id, today()) }))
      .sort((a, b) => (b.skill - a.skill) || (a.off - b.off) || (a.load - b.load)).slice(0, 6);
  },

  /* ---------- timers (one running project timer per user) ---------- */
  running(p) { return (p.timers || {})[Auth.user && Auth.user.id]; },
  startTimer(p, taskId = '') { Store.commit(() => { p.timers = p.timers || {}; p.timers[Auth.user.id] = { start: new Date().toISOString(), taskId, memberId: Auth.memberId() || p.managerId || '' }; }); toast('Timer started'); },
  stopTimer(p) {
    const r = this.running(p); if (!r) return;
    const min = Math.max(1, Math.round((Date.now() - new Date(r.start).getTime()) / 60000));
    Store.commit(() => { p.timeLog = p.timeLog || []; p.timeLog.push({ id: uid('pt'), date: r.start.slice(0, 10), min, memberId: r.memberId, taskId: r.taskId || '', note: 'Timer', billable: p.billing !== 'nonbill', by: Auth.user.name, at: new Date().toISOString() }); delete p.timers[Auth.user.id]; Rec.stamp(p); });
    Auth.audit('create', 'projects', `${p.code}: timer stopped, ${(min / 60).toFixed(2)} h logged`, { recordId: p.id });
    toast(`${(min / 60).toFixed(2)} h logged`);
  },

  /* ---------- webhooks: Slack (payload=JSON) or Zapier / Make (form fields) ---------- */
  webhook(url, payload) {
    if (!/^https:\/\/[^\s]+$/i.test(url || '')) return;
    const slack = /hooks\.slack\.com\//i.test(url);
    const body = slack ? 'payload=' + encodeURIComponent(JSON.stringify({ text: payload.text })) : new URLSearchParams(Object.entries(payload).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')])).toString();
    try { fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }).catch(() => {}); } catch (e) { /* offline */ }
  },
  slack(text) { const u = this.d.settings.slackUrl; if (u) this.webhook(u, { text }); },

  /* ---------- notifications ---------- */
  notifyMembers(ids, title, body, link, key) {
    [...new Set(ids.filter(Boolean))].forEach((mid) => { const u = Store.s.users.find((x) => x.memberId === mid && x.status === 'active'); if (u && (!Auth.user || u.id !== Auth.user.id)) Notify.push(u.id, 'project', title, body, link, key || ''); });
  },
  mentions(text, link, where) {
    const found = Auth.team().filter((m) => m.name && new RegExp('@' + m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])', 'i').test(text));
    found.forEach((m) => { const u = Store.s.users.find((x) => x.memberId === m.id && x.status === 'active'); if (u && u.id !== Auth.user.id) Notify.push(u.id, 'mention', `${Auth.user.name} mentioned you`, `${where}: ${text.slice(0, 140)}`, link); });
    return found.length;
  },
  fill(tpl, v) { return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? v[k] : m)); },

  /* ---------- automation engine ---------- */
  snap: null, snapOf: null, busy: false,
  snapshot() {
    const t = new Map(); Store.s.tasks.forEach((x) => { if (!x.projectId) return; const st = x.subtasks || []; t.set(x.id, { s: x.status, a: x.assignedTo, d: x.due, cl: st.length > 0 && st.every((y) => y.done) }); });
    const m = new Map(); Projects.all().forEach((p) => (p.milestones || []).forEach((y) => m.set(y.id, { done: !!y.done, p: p.id })));
    const ph = new Map(); Projects.all().forEach((p) => (p.phases || []).forEach((y) => ph.set(y.id, { done: !!y.done, p: p.id })));
    return { t, m, ph };
  },
  observe() {
    if (!Store.s || !Auth.user || this.busy) return;
    const cur = this.snapshot();
    if (!this.snap || this.snapOf !== Store.s) { this.snap = cur; this.snapOf = Store.s; return; }
    const ev = [];
    cur.t.forEach((v, id) => {
      const o = this.snap.t.get(id);
      if (!o) { const t = DB.task(id); if (t && t.createdBy === Auth.user.username) ev.push({ type: 'task_created', id }); return; }
      if (o.s !== v.s) ev.push({ type: 'task_status', id, from: o.s, to: v.s });
      if (v.cl && !o.cl) ev.push({ type: 'checklist_complete', id });
      if (o.a !== v.a && v.a) ev.push({ type: 'task_assigned', id });
      if (o.d && v.d && v.d > o.d) ev.push({ type: 'due_extended', id, from: o.d, to: v.d });
    });
    cur.m.forEach((v, id) => { const o = this.snap.m.get(id); if (o && !o.done && v.done) ev.push({ type: 'milestone_done', id, p: v.p }); });
    cur.ph.forEach((v, id) => { const o = (this.snap.ph || new Map()).get(id); if (o && !o.done && v.done) ev.push({ type: 'phase_done', id, p: v.p }); });
    this.snap = cur;
    if (!ev.length) return;
    this.busy = true;
    try { ev.forEach((e) => { try { this.builtin(e); this.handle(e); } catch (err) { console.warn('PM rule failed', err); } }); }
    finally { this.busy = false; this.snap = this.snapshot(); }
  },
  /* Behaviour that is always on: recurrence and dependency warnings. */
  builtin(e) {
    if ((e.type === 'milestone_done' || e.type === 'phase_done') && typeof PMBill !== 'undefined') PMBill.onStageDone(e);
    const t = e.id && DB.task(e.id); if (!t) return;
    if (e.type === 'task_status' && Lists.isDone(e.to) && !Lists.isDone(e.from) && t.pRecur) Store.commit(() => this.spawnRecur(t), { silent: true });
    if (e.type === 'task_status' && e.to !== Lists.firstStatus()) { const b = this.blockedBy(t); if (b.length) toast(`${t.code} depends on ${b.map((x) => x.code).join(', ')}, which ${b.length > 1 ? 'are' : 'is'} not finished yet`, 'warn', { timeout: 6000 }); }
  },
  ctx(e) {
    const t = e.id ? DB.task(e.id) : null; const p = DB.project(t ? t.projectId : e.p); if (!p) return null;
    const m = e.type === 'milestone_done' ? (p.milestones || []).find((x) => x.id === e.id) : e.type === 'phase_done' ? (p.phases || []).find((x) => x.id === e.id) : null;
    return { t, p, m, vars: { task: t ? `${t.code} ${t.title}` : m ? m.name : '', project: `${p.code} ${p.name}`, status: t ? Lists.name('taskStatuses', t.status) : '', due: t ? fmtDate(t.due) : '', assignee: t ? DB.memberName(t.assignedTo) : '', from: e.from ? (e.type === 'due_extended' ? fmtDate(e.from) : Lists.name('taskStatuses', e.from)) : '', to: e.to ? (e.type === 'due_extended' ? fmtDate(e.to) : Lists.name('taskStatuses', e.to)) : '', pct: e.pct || '', user: Auth.user ? Auth.user.name : '' } };
  },
  handle(e) {
    const c = this.ctx(e); if (!c) return;
    this.d.automations.filter((r) => r.active && r.trigger === e.type && (!r.projectId || r.projectId === c.p.id)).forEach((r) => {
      if (e.type === 'task_status' && r.when && r.when !== e.to) return;
      if (e.type === 'task_created' && r.when === 'unassigned' && c.t && c.t.assignedTo) return;
      if (e.type === 'budget_pct' && Number(r.when || 80) > Number(e.pct)) return;
      this.act(r, c, e);
    });
  },
  act(r, c, e) {
    const { t, p, vars } = c; const msg = this.fill(r.msg || `${r.name}: {task} ({project})`, vars); const link = t ? '#/tasks/' + t.code : '#/projects/' + p.code;
    const title = `⚙ ${r.name}`;
    if (r.action === 'set_status' && t && r.value && t.status !== r.value) { Tasks.setStatus(t, r.value); toast(`Automation: ${t.code} → ${Lists.name('taskStatuses', r.value)}`); }
    else if (r.action === 'set_priority' && t && r.value) Store.commit(() => { t.priority = r.value; Rec.stamp(t); });
    else if (r.action === 'assign' && t && r.value) { Store.commit(() => { t.assignedTo = r.value; Rec.stamp(t); }); Tasks.notifyAssignee(t, 'Task assigned to you (automation)'); }
    else if (r.action === 'auto_assign' && t) { const pick = this.suggest(p, t.skill).filter((x) => !x.off)[0]; if (pick) { Store.commit(() => { t.assignedTo = pick.m.id; Rec.stamp(t); }); Tasks.notifyAssignee(t, 'Task assigned to you (automation)'); toast(`Automation: ${t.code} assigned to ${pick.m.name}`); } }
    else if (r.action === 'notify_pm') this.notifyMembers([p.managerId], title, msg, link);
    else if (r.action === 'notify_assignee' && t) this.notifyMembers(this.assignees(t), title, msg, link);
    else if (r.action === 'notify_team') this.notifyMembers(Projects.team(p).map((m) => m.id), title, msg, link);
    else if (r.action === 'add_comment' && t) Store.commit(() => { t.comments = t.comments || []; t.comments.push({ id: uid('cm'), by: 'Automation', userId: '', at: new Date().toISOString(), text: msg }); });
    else if (r.action === 'webhook') this.webhook(r.value, { event: e.type, rule: r.name, text: msg, project: p.code, projectName: p.name, task: t ? t.code : '', taskTitle: t ? t.title : '', status: vars.status, due: t ? t.due : '', link: location.origin + location.pathname + link });
    Auth.audit('edit', 'projects', `Automation "${r.name}" ran on ${t ? t.code : p.code}`, { recordId: t ? t.id : p.id });
  },
  /* Periodic checks (overdue, budget, reminders, auto status report). Dedupe keys in pm.fired. */
  sweep() {
    if (!Store.s || !Auth.user || Auth.locked || !Store.s.projects) return;
    const f = this.d.fired; const t0 = today(); let changed = false; const fire = (k) => { if (f[k]) return false; f[k] = t0; changed = true; return true; };
    const open = Projects.all().filter((p) => Projects.isOpen(p) && this.canSee(p));
    open.forEach((p) => {
      Projects.tasks(p).forEach((t) => { if (DB.isOverdue(t) && fire(`od:${t.id}:${t.due}`)) { this.busy = true; try { this.handle({ type: 'task_overdue', id: t.id }); } finally { this.busy = false; } } });
      const fin = Projects.fin(p); if (fin.budget) { const pct = Math.round(fin.budgetPct); [50, 75, 80, 90, 100].filter((x) => pct >= x).forEach((x) => { if (fire(`bud:${p.id}:${x}`)) { this.busy = true; try { this.handle({ type: 'budget_pct', p: p.id, pct: x }); } finally { this.busy = false; } } }); }
      const rd = Number(this.d.settings.reminderDays) || 2;
      (p.milestones || []).forEach((m) => { const n = m.due ? daysBetween(t0, m.due) : 99; if (!m.done && n >= 0 && n <= rd && fire(`ms:${m.id}:${m.due}`)) this.notifyMembers([m.ownerId, p.managerId], `Milestone due ${n === 0 ? 'today' : `in ${n} day(s)`}`, `${p.code} · ${m.name} — ${fmtDate(m.due)}`, '#/projects/' + p.code); });
      if (p.due) { const n = daysBetween(t0, p.due); if (n >= 0 && n <= 7 && fire(`pd:${p.id}:${p.due}`)) this.notifyMembers([p.managerId], `Project deadline ${n === 0 ? 'today' : `in ${n} day(s)`}`, `${p.code} · ${p.name} is ${Projects.pct(p)}% complete`, '#/projects/' + p.code); }
      (p.sprints || []).filter((s) => s.status === 'active' && s.end).forEach((s) => { const n = daysBetween(t0, s.end); if (n >= 0 && n <= 1 && fire(`sp:${s.id}:${s.end}`)) this.notifyMembers(Projects.team(p).map((m) => m.id), `Sprint ends ${n === 0 ? 'today' : 'tomorrow'}`, `${p.code} · ${s.name}`, '#/projects/' + p.code); });
      Projects.tasks(p).forEach((t) => { (t.assignees || []).filter((mid) => mid !== t.assignedTo).forEach((mid) => { const n = t.due ? daysBetween(t0, t.due) : 99; if (!Lists.isDone(t.status) && n <= rd && fire(`as:${t.id}:${mid}:${t.due}`)) this.notifyMembers([mid], n < 0 ? `Overdue: ${t.code}` : `Due soon: ${t.code}`, `${t.title} — ${fmtDate(t.due)}`, '#/tasks/' + t.code); }); });
      if (this.d.settings.autoReport && this.canManage(p)) { const last = (p.updates || []).find((u) => u.auto); if (!last || daysBetween(last.at.slice(0, 10), t0) >= 7) { Store.commit(() => { p.updates = p.updates || []; p.updates.unshift(this.autoUpdate(p)); }, { silent: true }); changed = true; } }
    });
    const keys = Object.keys(f); if (keys.length > 4000) keys.slice(0, keys.length - 3000).forEach((k) => delete f[k]);
    if (changed) { Store.scheduleSave(); if (App.renderChrome) App.renderChrome(); }
  },
  autoUpdate(p) {
    const h = Projects.health(p); const tasks = Projects.tasks(p); const wk = addDays(today(), -7);
    const doneWk = tasks.filter((t) => Lists.isDone(t.status) && t.completedAt >= wk).length; const late = tasks.filter((t) => DB.isOverdue(t)).length;
    const nextMs = (p.milestones || []).filter((m) => !m.done).sort((a, b) => (a.due > b.due ? 1 : -1))[0];
    return { id: uid('pu'), auto: true, at: new Date().toISOString(), by: 'Automatic weekly report', pct: Projects.pct(p), health: ['on', 'risk', 'off'].includes(h.key) ? h.key : 'on', text: `Progress ${Projects.pct(p)}% (${Projects.elapsed(p)}% of time used). ${doneWk} task(s) completed in the last 7 days, ${tasks.filter((t) => !Lists.isDone(t.status)).length} open, ${late} overdue.${h.reasons.length ? ' Watch: ' + h.reasons.join('; ') + '.' : ''}`, next: nextMs ? `Next milestone: ${nextMs.name} (${fmtDate(nextMs.due)})` : '', blockers: '' };
  },

  /* ---------- import ---------- */
  /* Minimal .xlsx reader (first sheet) using the browser's built-in deflate decoder. */
  async readXLSX(buf) {
    const u8 = new Uint8Array(buf); const dv = new DataView(buf); let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Not a valid .xlsx file');
    const n = dv.getUint16(eocd + 10, true); let off = dv.getUint32(eocd + 16, true); const files = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(off + 10, true); const csize = dv.getUint32(off + 20, true); const nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true); const lo = dv.getUint32(off + 42, true);
      const name = new TextDecoder().decode(u8.slice(off + 46, off + 46 + nl)); files[name] = { method, csize, lo }; off += 46 + nl + el + cl;
    }
    const read = async (name) => {
      const f = files[name]; if (!f) return '';
      const lnl = dv.getUint16(f.lo + 26, true), lel = dv.getUint16(f.lo + 28, true); const data = u8.slice(f.lo + 30 + lnl + lel, f.lo + 30 + lnl + lel + f.csize);
      if (f.method === 0) return new TextDecoder().decode(data);
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read .xlsx. Save the sheet as CSV and import that.');
      const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return await new Response(s).text();
    };
    const parse = (x) => new DOMParser().parseFromString(x, 'application/xml');
    const ss = parse(await read('xl/sharedStrings.xml') || '<sst/>'); const shared = Array.from(ss.getElementsByTagName('si')).map((si) => Array.from(si.getElementsByTagName('t')).map((t) => t.textContent).join(''));
    const sheetName = Object.keys(files).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0]; if (!sheetName) throw new Error('No sheet found in the workbook');
    const sh = parse(await read(sheetName)); const rows = [];
    const colIdx = (ref) => { const l = ref.replace(/\d+/g, ''); let n2 = 0; for (const ch of l) n2 = n2 * 26 + ch.charCodeAt(0) - 64; return n2 - 1; };
    Array.from(sh.getElementsByTagName('row')).forEach((r) => { const row = []; Array.from(r.getElementsByTagName('c')).forEach((c) => { const t = c.getAttribute('t'); const v = c.getElementsByTagName('v')[0]; let val = v ? v.textContent : ''; if (t === 's') val = shared[+val] || ''; else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent).join(''); else if (/^\d{5}(\.\d+)?$/.test(val) && /date|due|start|end|deadline/i.test('')) val = val; row[colIdx(c.getAttribute('r') || 'A1')] = val; }); rows.push(Array.from(row, (x) => x ?? '')); });
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  },
  /* Turn any date text (2026-12-05, 05/12/2026, Dec 5 2026, Excel serial) into yyyy-mm-dd. */
  normDate(v) {
    v = String(v || '').trim(); if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    if (/^\d{5}(\.\d+)?$/.test(v)) return isoDate(new Date(Math.round((Number(v) - 25569) * 864e5) + new Date().getTimezoneOffset() * 60000));
    const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/); if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; const a = +m[1], b = +m[2]; const [dd, mm] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b]; return `${y}-${pad(mm, 2)}-${pad(dd, 2)}`; }
    const d = new Date(v); return isNaN(d) ? '' : isoDate(d);
  },
  /* Map rows from Excel / CSV / Asana / Jira / ClickUp / Monday exports to project tasks. */
  mapRows(rows) {
    const head = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const C = {
      title: col('title', 'task', 'task name', 'name', 'summary', 'card name', 'item', 'subject'),
      desc: col('description', 'notes', 'details', 'card description', 'desc'),
      due: col('due', 'due date', 'deadline', 'end', 'end date', 'finish', 'due on'),
      start: col('start', 'start date', 'start on', 'begin'),
      assignee: col('assignee', 'assigned to', 'owner', 'assignee email', 'members', 'responsible', 'person'),
      status: col('status', 'state', 'list', 'list name', 'column', 'stage', 'section/column', 'section'),
      priority: col('priority', 'importance'),
      points: col('story points', 'points', 'story point estimate', 'estimate (points)'),
      est: col('estimate', 'estimated hours', 'original estimate', 'hours', 'time estimate'),
      parent: col('parent', 'parent task', 'parent summary', 'parent id', 'parent name'),
      key: col('id', 'key', 'issue key', 'task id', 'card id'),
      sprint: col('sprint', 'iteration'),
      phase: col('phase', 'epic', 'epic link', 'epic name', 'milestone', 'group'),
      checklist: col('checklist', 'checklist items', 'subtasks')
    };
    return { C, head, data: rows.slice(1) };
  },
  matchMember(v) { v = String(v || '').trim().toLowerCase(); if (!v) return ''; const first = v.split(/[,;]/)[0].trim(); const m = Store.s.team.find((x) => (x.name || '').toLowerCase() === first || (x.email || '').toLowerCase() === first || (first.length > 2 && (x.name || '').toLowerCase().includes(first))); return m ? m.id : ''; },
  matchStatus(v) {
    v = String(v || '').trim().toLowerCase(); if (!v) return Lists.firstStatus();
    const ex = Lists.all('taskStatuses').find((s) => s.name.toLowerCase() === v); if (ex) return ex.id;
    if (/done|complete|closed|resolved|finished/.test(v)) return Lists.doneStatus();
    if (/review|qa|test/.test(v)) return Lists.idByName('taskStatuses', 'Under Review') || Lists.firstStatus();
    if (/progress|doing|active|started|working/.test(v)) return Lists.idByName('taskStatuses', 'In Progress') || Lists.firstStatus();
    if (/wait|block|hold/.test(v)) return Lists.idByName('taskStatuses', 'Waiting on Client') || Lists.firstStatus();
    return Lists.firstStatus();
  },
  matchPriority(v) { v = String(v || '').trim().toLowerCase(); if (!v) return Lists.idByName('priorities', 'Medium') || ''; const ex = Lists.all('priorities').find((s) => s.name.toLowerCase() === v); if (ex) return ex.id; if (/crit|block|highest|urgent|p0|p1/.test(v)) return Lists.idByName('priorities', 'Urgent') || Lists.idByName('priorities', 'High'); if (/high|major|p2/.test(v)) return Lists.idByName('priorities', 'High'); if (/low|minor|trivial|lowest|p4/.test(v)) return Lists.idByName('priorities', 'Low'); return Lists.idByName('priorities', 'Medium') || ''; },
  /* Trello board JSON export → rows (title, desc, due, list, labels, checklist). */
  trelloRows(j) {
    const lists = new Map((j.lists || []).map((l) => [l.id, l.name])); const mem = new Map((j.members || []).map((m) => [m.id, m.fullName || m.username]));
    const cl = groupBy(j.checklists || [], (c) => c.idCard);
    const rows = [['title', 'description', 'due', 'status', 'assignee', 'checklist', 'phase']];
    (j.cards || []).filter((c) => !c.closed).forEach((c) => rows.push([c.name, c.desc || '', c.due || '', c.dueComplete ? 'Done' : lists.get(c.idList) || '', (c.idMembers || []).map((id) => mem.get(id)).filter(Boolean).join(', '), [].concat(...(cl[c.id] || []).map((x) => (x.checkItems || []).map((i) => i.name))).join(' | '), (c.labels || []).map((l) => l.name).filter(Boolean)[0] || '']));
    return rows;
  },

  /* ---------- export ---------- */
  ics(events, name) {
    const fmt = (d) => d.replace(/-/g, ''); const st = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CRM//Projects//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${name}`];
    events.filter((e) => e.date).forEach((e) => { lines.push('BEGIN:VEVENT', `UID:${e.id}@crm`, `DTSTAMP:${st}`, `DTSTART;VALUE=DATE:${fmt(e.date)}`, `DTEND;VALUE=DATE:${fmt(addDays(e.end || e.date, 1))}`, `SUMMARY:${String(e.title).replace(/[,;\\]/g, (c) => '\\' + c).replace(/\n/g, ' ')}`, `DESCRIPTION:${String(e.desc || '').replace(/[,;\\]/g, (c) => '\\' + c).replace(/\n/g, '\\n')}`, 'END:VEVENT'); });
    lines.push('END:VCALENDAR'); return lines.join('\r\n');
  },
  gcalLink(title, d, desc = '') { const f = (x) => x.replace(/-/g, ''); return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(d)}/${f(addDays(d, 1))}&details=${encodeURIComponent(desc)}`; },
  exportJSON(projects) {
    const ids = new Set(projects.map((p) => p.id));
    const data = { exportedAt: new Date().toISOString(), app: Brand.appName(), currency: curCode(), projects: projects.map((p) => Object.assign({}, p, { timers: undefined })), tasks: Store.s.tasks.filter((t) => ids.has(t.projectId)), invoices: (Store.s.invoices || []).filter((i) => ids.has(i.projectId)), expenses: (Store.s.expenses || []).filter((x) => ids.has(x.projectId)), documents: (Store.s.documents || []).filter((d) => ids.has(d.projectId)).map((d) => ({ id: d.id, code: d.code, name: d.name, folder: d.folder, projectId: d.projectId, versions: d.versions.map((v) => ({ name: v.name, size: v.size, at: v.at, by: v.by })) })), goals: this.d.goals };
    downloadFile(`projects-data-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
    Auth.audit('export', 'projects', `Exported ${projects.length} project(s) as JSON`);
  }
};

/* ---------- wiring ---------- */
Bus.on('change', () => { try { PM.observe(); } catch (e) { console.warn(e); } });
setInterval(() => { try { PM.sweep(); } catch (e) { console.warn(e); } }, 10 * 60000);
const _pmEnter = App.enter;
App.enter = function () { const r = _pmEnter.apply(this, arguments); setTimeout(() => { try { PM.ensure(); PM.snap = null; PM.observe(); PM.sweep(); } catch (e) { console.warn(e); } }, 1500); return r; };
