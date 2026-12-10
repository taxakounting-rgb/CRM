/* ==========================================================================
   27-pm-views.js — Project workspace screens (extends 23-projects.js)
   Project task editor & quick view (sub-tasks, dependencies, assignees,
   checklist, comments with @mentions / reactions / client visibility, files),
   Tasks tab (tree list, bulk actions, board), Sprints & backlog (burn-down,
   burn-up, velocity, retrospective), Phases, interactive Gantt (drag, resize,
   dependency arrows, critical path), Calendar, Discussion, Files, Client tab
   (proposal, approvals, client report), team roles & allocation, timers.
   ========================================================================== */

const PMV = {
  /* ---------- small helpers ---------- */
  avs(ids, size = 24) { return html`<span class="av-stack">${ids.map((id) => DB.member(id)).filter(Boolean).map((m) => html`<span data-tip="${m.name}">${avatar(m.name, m.photo, size)}</span>`)}</span>`; },
  taskOpts(p, exclude) { const bad = new Set(exclude ? [exclude.id, ...PMV.descendants(exclude)] : []); return Projects.tasks(p).filter((t) => !bad.has(t.id)).map((t) => ({ value: t.id, label: `${t.code} · ${t.title}` })); },
  descendants(t) { const out = []; const walk = (x) => Store.s.tasks.filter((c) => c.parentId === x.id).forEach((c) => { if (!out.includes(c.id)) { out.push(c.id); walk(c); } }); walk(t); return out; },
  sprintOpts(p) { return (p.sprints || []).filter((s) => s.status !== 'closed').map((s) => ({ value: s.id, label: s.name + (s.status === 'active' ? ' (active)' : '') })); },
  phaseOpts(p) { return (p.phases || []).map((x) => ({ value: x.id, label: x.name })); },
  phaseName(p, id) { const x = (p.phases || []).find((y) => y.id === id); return x ? x.name : ''; },
  sprintName(p, id) { const x = (p.sprints || []).find((y) => y.id === id); return x ? x.name : ''; },
  pts(t) { return Number(t.points) || 0; },
  linkIcon(url) { return /github\.com/i.test(url) ? 'GitHub' : /gitlab/i.test(url) ? 'GitLab' : /drive\.google|docs\.google/i.test(url) ? 'Google Drive' : /dropbox/i.test(url) ? 'Dropbox' : /onedrive|sharepoint|1drv/i.test(url) ? 'OneDrive' : /zoom\.us/i.test(url) ? 'Zoom' : /meet\.google/i.test(url) ? 'Google Meet' : /teams\.microsoft/i.test(url) ? 'Teams' : 'Link'; },
  safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; },
  /* Re-render a modal body while it is open, whenever data changes. */
  live(el, draw) { el.innerHTML = String(draw()); const off = Bus.on('change', () => { if (document.body.contains(el)) el.innerHTML = String(draw()); else off(); }); return off; },

  /* ---------- SVG line chart (burn-down / burn-up) ---------- */
  lines(series, labels, { h = 230, fmt = (v) => v } = {}) {
    const vals = [].concat(...series.map((s) => s.data.filter((v) => v !== null && v !== undefined)));
    if (!vals.length || !labels.length) return html`<div class="chart-empty muted">No data yet</div>`;
    const W = 640, P = { l: 36, r: 12, t: 12, b: 26 }; const max = niceMax(Math.max(1, ...vals)); const n = Math.max(1, labels.length - 1);
    const X = (i) => P.l + (W - P.l - P.r) * i / n; const Y = (v) => P.t + (h - P.t - P.b) * (1 - v / max);
    let s = `<svg viewBox="0 0 ${W} ${h}" class="chart pm-lines" role="img" aria-label="Line chart">`;
    [0, 0.5, 1].forEach((f) => { s += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(max * f)}" y2="${Y(max * f)}" class="grid"/><text x="${P.l - 6}" y="${Y(max * f) + 4}" text-anchor="end" class="ax">${esc(fmt(Math.round(max * f)))}</text>`; });
    const step = Math.max(1, Math.ceil(labels.length / 8)); labels.forEach((l, i) => { if (i % step === 0 || i === labels.length - 1) s += `<text x="${X(i)}" y="${h - 6}" text-anchor="middle" class="ax">${esc(l)}</text>`; });
    series.forEach((se) => { const pts = se.data.map((v, i) => (v === null || v === undefined ? null : [X(i), Y(v)])).filter(Boolean); if (!pts.length) return; s += `<polyline fill="none" stroke="${esc(se.color)}" stroke-width="2.5" ${se.dash ? 'stroke-dasharray="6 5"' : ''} points="${pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ')}"/>`; pts.forEach((p, i) => { s += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${esc(se.color)}" class="hit" data-tip="${esc(se.name)}: ${esc(fmt(se.data.filter((v) => v !== null && v !== undefined)[i]))}"/>`; }); });
    s += '</svg>';
    return html`<div class="pm-chart">${raw(s)}<ul class="legend inline">${series.map((se) => html`<li><i style="background:${se.color}"></i><span>${se.name}</span></li>`)}</ul></div>`;
  },

  /* ---------- project task editor ---------- */
  taskFields(p, t, isNew) {
    const tpls = PM.d.taskTemplates || []; const skills = PM.skills();
    return [
      isNew && tpls.length ? { name: 'tplId', label: 'Start from task template', type: 'select', options: tpls.map((x) => ({ value: x.id, label: x.name })), placeholder: '— Blank task —', full: true } : null,
      { name: 'title', label: 'Title', required: !(isNew && tpls.length), full: true },
      { name: 'status', label: 'Status', type: 'select', options: PM.workflow(p).map((s) => ({ value: s.id, label: s.name })), required: true },
      { name: 'priority', label: 'Priority', type: 'select', list: 'priorities', required: true },
      { name: 'assignedTo', label: 'Owner (main assignee)', type: 'select', options: memberOpts, required: true },
      { name: 'assignees', label: 'Also assigned to', type: 'multi', options: memberOpts, full: true },
      skills.length ? { name: 'skill', label: 'Skill needed', type: 'select', options: skills.map((x) => ({ value: x, label: x })), placeholder: '— Any —', help: 'Used for skill-based suggestions and auto-assign.' } : null,
      { name: 'parentId', label: 'Parent task (makes this a sub-task)', type: 'select', options: () => this.taskOpts(p, t), placeholder: '— Top-level task —' },
      { name: 'start', label: 'Start date', type: 'date' },
      { name: 'due', label: 'Due date', type: 'date', required: true, validate: (v, a) => (a.start && v && v < a.start ? 'Due date is before start date' : '') },
      { name: 'estHours', label: 'Estimated hours', type: 'number', min: 0, step: '0.25' },
      { name: 'points', label: 'Story points', type: 'number', min: 0 },
      (p.phases || []).length ? { name: 'phaseId', label: 'Phase', type: 'select', options: () => this.phaseOpts(p), placeholder: '— No phase —' } : null,
      (p.sprints || []).some((s) => s.status !== 'closed') ? { name: 'sprintId', label: 'Sprint', type: 'select', options: () => this.sprintOpts(p), placeholder: '— Backlog —' } : null,
      { name: 'dependsOn', label: 'Depends on (must finish first)', type: 'multi', options: () => this.taskOpts(p, t), full: true },
      { name: 'pRecur', label: 'Repeat', type: 'select', options: PM_RECUR, placeholder: 'Does not repeat' },
      { name: 'pRecurUntil', label: 'Repeat until (optional)', type: 'date' },
      { name: 'meetingLink', label: 'Meeting link (Zoom / Meet / Teams)', type: 'url', placeholder: 'https://' },
      (PM.d.goals || []).length ? { name: 'goalId', label: 'Supports goal / OKR', type: 'select', options: () => PM.d.goals.map((g) => ({ value: g.id, label: g.name })), placeholder: '— None —' } : null,
      { name: 'clientVisible', label: 'Visible to client (client report)', type: 'checkbox' },
      { name: 'description', label: 'Description', type: 'textarea', full: true, rows: 3 },
      { name: 'links', label: 'Links (GitHub / GitLab issue, Drive file…) one per line', type: 'textarea', full: true, rows: 2 },
      isNew ? { name: 'checklist', label: 'Checklist (one item per line)', type: 'textarea', full: true, rows: 3 } : null,
      ...PM.cfFields('task')
    ].filter(Boolean);
  },
  openTask(p, t, preset = {}) {
    const isNew = !t;
    const base = Object.assign({ status: PM.workflow(p)[0] ? PM.workflow(p)[0].id : Lists.firstStatus(), priority: Lists.idByName('priorities', 'Medium') || (Lists.all('priorities')[0] || {}).id, start: today(), due: p.due && p.due < addDays(today(), 7) && p.due >= today() ? p.due : addDays(today(), 7), assignedTo: p.managerId || Auth.memberId() || '', assignees: [], dependsOn: [] }, preset);
    const v = t ? Object.assign(clone(t), { links: (t.links || []).join('\n') }, PM.cfIn(t, 'task')) : base;
    const m = formModal({
      title: isNew ? `New task in ${p.code}` : `Edit ${t.code}`, size: 'lg', submit: isNew ? 'Create task' : 'Save task', fields: this.taskFields(p, t, isNew), values: v,
      onSubmit: (vals) => {
        const tpl = vals.tplId ? PM.d.taskTemplates.find((x) => x.id === vals.tplId) : null; delete vals.tplId;
        if (tpl) { if (!vals.title) vals.title = tpl.title; if (!vals.description) vals.description = tpl.description || ''; if (!vals.estHours && tpl.estHours) vals.estHours = tpl.estHours; if (!vals.points && tpl.points) vals.points = tpl.points; if (tpl.days && isNew) vals.due = addDays(vals.start || today(), tpl.days); }
        if (!vals.title) return { title: 'Give the task a title (or choose a template)' };
        const me = t ? t.id : '__new';
        if ((vals.dependsOn || []).some((id) => id === me || (t && PM.wouldCycle(t.id, id)))) return { dependsOn: 'This would create a loop of dependencies.' };
        vals.links = String(vals.links || '').split('\n').map((x) => x.trim()).filter((x) => /^https?:\/\//i.test(x));
        vals.assignees = (vals.assignees || []).filter((x) => x !== vals.assignedTo);
        if (vals.estHours === '') delete vals.estHours; if (vals.points === '') delete vals.points;
        const cf = PM.cfOut(vals); const cl = String(vals.checklist || '').split('\n').map((x) => x.trim()).filter(Boolean); delete vals.checklist;
        const warn = PM.overloaded(vals.assignedTo);
        if (isNew) {
          const rec = Rec.stamp(Object.assign({ id: uid('t'), projectId: p.id, clientId: p.clientId, comments: [], timeLog: [], subtasks: (tpl ? tpl.checklist || [] : []).concat(cl).map((x) => ({ id: uid('s'), text: x, done: false })) }, vals, { cf }), true);
          Store.commit((s) => { rec.code = Store.next('task'); if (Lists.isDone(rec.status)) rec.completedAt = today(); s.tasks.push(rec); });
          Auth.audit('create', 'tasks', `Created task ${rec.code} ${rec.title} in ${p.code}`, { recordId: rec.id });
          Tasks.notifyAssignee(rec, 'New task assigned'); PM.notifyMembers(rec.assignees, 'Task shared with you', `${rec.code} · ${rec.title} (${p.code}) — due ${fmtDate(rec.due)}`, '#/tasks/' + rec.code);
          toast(`${rec.code} created`); if (warn.length) toast(`${DB.memberName(vals.assignedTo)} may be overloaded: ${warn.join(', ')}`, 'warn', { timeout: 6000 });
        } else {
          const d = Auth.diff(t, vals); const newStatus = vals.status; vals.status = t.status; const reass = vals.assignedTo !== t.assignedTo; const newOnes = vals.assignees.filter((x) => !(t.assignees || []).includes(x));
          Store.commit(() => { Object.assign(t, vals); t.cf = Object.assign({}, t.cf || {}, cf); Rec.stamp(t); });
          if (newStatus !== t.status) Tasks.setStatus(t, newStatus, true);
          Auth.audit('edit', 'tasks', `Edited task ${t.code}`, { recordId: t.id, old: d.old, new: d.new });
          if (reass) { Tasks.notifyAssignee(t, 'Task reassigned to you'); if (warn.length) toast(`${DB.memberName(vals.assignedTo)} may be overloaded: ${warn.join(', ')}`, 'warn', { timeout: 6000 }); }
          PM.notifyMembers(newOnes, 'Task shared with you', `${t.code} · ${t.title} (${p.code})`, '#/tasks/' + t.code);
          toast('Task updated');
        }
      }
    });
    const form = m.el.querySelector('form');
    if (form.elements.skill) { const hint = document.createElement('small'); hint.className = 'help full'; form.elements.skill.closest('label').appendChild(hint); const show = () => { const s = PM.suggest(p, form.elements.skill.value); hint.textContent = s.length ? 'Suggested: ' + s.slice(0, 3).map((x) => `${x.m.name} (${x.load} open${x.off ? ', on leave' : ''}${x.skill && form.elements.skill.value ? ', has skill' : ''})`).join(' · ') : ''; }; form.elements.skill.addEventListener('change', () => { show(); const best = PM.suggest(p, form.elements.skill.value).find((x) => !x.off); if (best && isNew) form.elements.assignedTo.value = best.m.id; }); show(); }
  },
  saveTaskTpl(t) {
    formModal({ title: 'Save task as template', size: 'sm', submit: 'Save template', fields: [{ name: 'name', label: 'Template name', required: true }], values: { name: t.title },
      onSubmit: (v) => { Store.commit(() => { PM.d.taskTemplates.push({ id: uid('ttpl'), name: v.name, title: t.title, description: t.description || '', estHours: t.estHours || '', points: t.points || '', days: t.start && t.due ? Math.max(0, daysBetween(t.start, t.due)) : 7, checklist: (t.subtasks || []).map((s) => s.text) }); }); Auth.audit('create', 'projects', `Task template "${v.name}" saved`); toast('Task template saved'); } });
  },
  dupTask(t) {
    const n = Rec.stamp(Object.assign(clone(t), { id: uid('t'), title: t.title + ' (copy)', status: Lists.firstStatus(), completedAt: '', comments: [], timeLog: [], running: null, pNextId: '', subtasks: (t.subtasks || []).map((s) => ({ id: uid('s'), text: s.text, done: false })) }), true);
    Store.commit((s) => { n.code = Store.next('task'); s.tasks.push(n); });
    Auth.audit('create', 'tasks', `Duplicated ${t.code} as ${n.code}`, { recordId: n.id }); toast(`${n.code} created`); return n;
  },
  delTask(t) {
    const kids = this.descendants(t);
    confirmDlg(html`Delete <b>${t.code} ${t.title}</b>?${kids.length ? html`<br><small class="muted">${kids.length} sub-task(s) become top-level tasks.</small>` : ''}`, { danger: true, ok: 'Delete' }).then((ok) => {
      if (!ok) return; Modal.closeAll();
      Store.commit((s) => { s.tasks.forEach((x) => { if (x.parentId === t.id) x.parentId = t.parentId || ''; if ((x.dependsOn || []).includes(t.id)) x.dependsOn = x.dependsOn.filter((y) => y !== t.id); }); });
      Rec.remove('tasks', t, `Task ${t.code}`, 'tasks');
    });
  },

  /* Quick view of a project task (modal) */
  viewTask(t) {
    const p = DB.project(t.projectId); if (!p) { location.hash = '#/tasks/' + t.code; return; }
    Modal.open({ title: `${t.code} · ${p.code}`, size: 'xl', body: html`<div data-ptv></div>`, foot: html`<a class="btn ghost" href="#/tasks/${t.code}" data-close>Open full task page</a><span class="grow"></span><button type="button" class="btn primary" data-close>Close</button>`,
      onMount: (el) => { const box = el.querySelector('[data-ptv]'); const off = this.live(box, () => (DB.task(t.id) ? this.taskBody(DB.task(t.id), p) : emptyState('Task deleted'))); this._off = off; this.bindComposer(box); },
      onClose: () => { if (this._off) this._off(); } });
  },
  taskBody(t, p) {
    const can = PM.canWork(p); const st = t.subtasks || []; const kids = this.children(t); const deps = PM.deps(t); const blocked = PM.blockedBy(t); const logged = PM.logged(t);
    const succ = Projects.tasks(p).filter((x) => (x.dependsOn || []).includes(t.id)); const docs = (Store.s.documents || []).filter((d) => d.taskId === t.id);
    return html`<div class="ptv">
      <div class="ptv-main">
        <h2 class="${Lists.isDone(t.status) ? 'done-txt' : ''}">${t.title}</h2>
        <div class="chips">${listBadge('taskStatuses', t.status)}${listBadge('priorities', t.priority)}${blocked.length ? badge('🔒 Blocked', 'red') : ''}${t.pRecur ? badge('↻ ' + (PM_RECUR.find((r) => r.value === t.pRecur) || {}).label, 'blue') : ''}${t.clientVisible ? badge('Client-visible', 'grey') : ''}${t.parentId && DB.task(t.parentId) ? html`<span class="muted sm">Sub-task of <a href="#" data-act="pt:view" data-id="${t.parentId}">${DB.task(t.parentId).code}</a></span>` : ''}</div>
        ${t.description ? html`<p class="pre">${t.description}</p>` : ''}
        ${blocked.length ? html`<div class="note warn">Waiting for: ${blocked.map((d) => html`<a href="#" data-act="pt:view" data-id="${d.id}">${d.code} ${d.title}</a> `)}</div>` : ''}
        <div class="ptv-sec"><div class="row-between"><h4>Checklist ${st.length ? `(${st.filter((s) => s.done).length}/${st.length})` : ''}</h4></div>${st.length ? progress(st.filter((s) => s.done).length / st.length * 100, 'green') : ''}
          <ul class="checklist">${st.map((s) => html`<li><label class="chk"><input type="checkbox" data-act="pt:sub" data-id="${t.id}" data-sub="${s.id}" ${s.done ? raw('checked') : ''} ${can ? '' : raw('disabled')}> <span class="${s.done ? 'done-txt' : ''}">${s.text}</span></label>${can ? html`<button type="button" class="icon-btn sm" data-act="pt:subdel" data-id="${t.id}" data-sub="${s.id}" aria-label="Remove item">${icon('close')}</button>` : ''}</li>`)}</ul>
          ${can ? html`<form class="inline-form" data-ptv-sub="${t.id}"><input class="inp" name="text" placeholder="Add checklist item…" aria-label="New checklist item"><button class="btn sm">Add</button></form>` : ''}</div>
        <div class="ptv-sec"><div class="row-between"><h4>Sub-tasks (${kids.length})</h4>${can ? btn('Add sub-task', 'pt:addsub', { id: t.id, cls: 'ghost sm', icon: 'plus' }) : ''}</div>
          ${kids.length ? html`<ul class="list sm">${kids.map((k) => html`<li class="row-between"><a href="#" data-act="pt:view" data-id="${k.id}" class="${Lists.isDone(k.status) ? 'done-txt' : ''}">${k.code} · ${k.title}</a><span>${listBadge('taskStatuses', k.status)}</span></li>`)}</ul>` : html`<p class="muted sm">No sub-tasks.</p>`}</div>
        <div class="ptv-sec"><h4>Comments (${(t.comments || []).length})</h4>${this.thread(t.comments || [], { kind: 'task', id: t.id, can: true })}${this.composer('task', t.id, `${t.code}`)}</div>
      </div>
      <aside class="ptv-side">
        ${kv([['Project', html`<a href="#/projects/${p.code}" data-close>${p.code} ${p.name}</a>`], ['Owner', DB.memberName(t.assignedTo)], (t.assignees || []).length ? ['Also assigned', this.avs(t.assignees)] : null, ['Start', fmtDate(t.start)], ['Due', html`<span class="${DB.isOverdue(t) ? 'late-txt' : ''}">${fmtDate(t.due)}</span>`], ['Time', `${logged.toFixed(1)} h${t.estHours ? ` of ${t.estHours} h` : ''}`], t.points ? ['Story points', t.points] : null, t.phaseId ? ['Phase', this.phaseName(p, t.phaseId)] : null, t.sprintId ? ['Sprint', this.sprintName(p, t.sprintId)] : null, t.skill ? ['Skill', t.skill] : null].concat(PM.cfShow(t, 'task')))}
        ${t.estHours ? progress(logged / t.estHours * 100, logged > t.estHours ? 'red' : 'blue') : ''}
        ${deps.length ? html`<h4>Depends on</h4><ul class="list sm">${deps.map((d) => html`<li><a href="#" data-act="pt:view" data-id="${d.id}">${d.code} ${d.title}</a> ${Lists.isDone(d.status) ? badge('Done', 'green') : badge('Open', 'amber')}</li>`)}</ul>` : ''}
        ${succ.length ? html`<h4>Blocks</h4><ul class="list sm">${succ.map((d) => html`<li><a href="#" data-act="pt:view" data-id="${d.id}">${d.code} ${d.title}</a></li>`)}</ul>` : ''}
        ${t.meetingLink && this.safeUrl(t.meetingLink) ? html`<a class="btn ghost sm block" href="${t.meetingLink}" target="_blank" rel="noopener">${icon('calendar')}<span>Join meeting (${this.linkIcon(t.meetingLink)})</span></a>` : ''}
        ${(t.links || []).filter((u) => this.safeUrl(u)).map((u) => html`<a class="ext-link" href="${u}" target="_blank" rel="noopener">↗ ${this.linkIcon(u)}: ${u.replace(/^https?:\/\//, '').slice(0, 48)}</a>`)}
        <h4>Files (${docs.length})</h4>${docs.length ? html`<ul class="list sm">${docs.map((d) => html`<li class="row-between"><a href="#" data-act="pf:preview" data-id="${d.id}">${d.name}</a><small class="muted">v${d.versions.length}</small></li>`)}</ul>` : ''}
        ${can ? btn('Attach file', 'pf:upload', { id: p.id, cls: 'ghost sm', icon: 'upload', extra: `data-task="${esc(t.id)}"` }) : ''}
        <div class="ptv-acts">${can ? html`${btn('Edit', 'pt:edit', { id: t.id, cls: 'primary sm', icon: 'edit' })}${btn('Duplicate', 'pt:dup', { id: t.id, cls: 'ghost sm', icon: 'copy' })}${btn('Save as template', 'pt:tpl', { id: t.id, cls: 'ghost sm' })}${t.running ? '' : btn('Start timer', 'pm:timer', { id: p.id, cls: 'ghost sm', icon: 'timer', extra: `data-task="${esc(t.id)}"` })}` : ''}${Auth.can('tasks', 'delete') ? btn('Delete', 'pt:del', { id: t.id, cls: 'ghost sm danger-txt', icon: 'trash' }) : ''}</div>
      </aside></div>`;
  },
  children(t) { return Store.s.tasks.filter((x) => x.parentId === t.id); },

  /* ---------- comments / discussion (shared) ---------- */
  thread(items, { kind, id, can, pid }) {
    const top = items.filter((c) => !c.parentId); const kids = groupBy(items.filter((c) => c.parentId), (c) => c.parentId);
    const one = (c, reply) => { const mine = Auth.user && c.userId === Auth.user.id; const rx = c.reactions || {};
      return html`<li class="cm ${reply ? 'reply' : ''} ${c.visibility === 'client' ? 'cm-client' : ''}">${avatar(c.by, '', 30)}<div class="cm-b"><div class="cm-h"><b>${c.by}</b> <small class="muted">${timeAgo(c.at)}</small>${c.visibility === 'client' ? badge('Client-visible', 'blue') : c.visibility === 'internal' ? badge('Internal', 'grey') : ''}${c.edited ? html` <small class="muted">(edited)</small>` : ''}</div>
        <p class="pre">${raw(this.mentionHTML(c.text))}</p>
        <div class="cm-f">${PM_REACTIONS.map((e) => { const who = rx[e] || []; return who.length || can ? html`<button type="button" class="rx ${Auth.user && who.includes(Auth.user.id) ? 'on' : ''}" data-act="cm:react" data-kind="${kind}" data-id="${id}" data-cm="${c.id}" data-e="${e}" ${who.length ? '' : raw('data-empty')} data-tip="${who.map((u) => (DB.user(u) || {}).name || '').join(', ') || 'React'}">${e}${who.length ? html` <small>${who.length}</small>` : ''}</button>` : ''; })}
          ${!reply && can ? html`<button type="button" class="lnk" data-act="cm:reply" data-kind="${kind}" data-id="${id}" data-cm="${c.id}">Reply</button>` : ''}${mine ? html`<button type="button" class="lnk" data-act="cm:edit" data-kind="${kind}" data-id="${id}" data-cm="${c.id}">Edit</button><button type="button" class="lnk danger-txt" data-act="cm:del" data-kind="${kind}" data-id="${id}" data-cm="${c.id}">Delete</button>` : ''}</div>
        ${(kids[c.id] || []).length ? html`<ul class="cm-list">${kids[c.id].map((k) => one(k, true))}</ul>` : ''}</div></li>`; };
    return top.length ? html`<ul class="cm-list">${top.map((c) => one(c))}</ul>` : html`<p class="muted sm">No comments yet.</p>`;
  },
  mentionHTML(text) { let s = esc(text); Auth.team().forEach((m) => { if (!m.name) return; const n = esc(m.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); s = s.replace(new RegExp('@' + n + '(?![\\w])', 'gi'), (x) => `<b class="mention">${x}</b>`); }); return s; },
  composer(kind, id, where) {
    return html`<form class="composer" data-composer="${kind}" data-id="${id}" data-where="${where}"><textarea class="inp" name="text" rows="2" placeholder="Write a comment… type @ to mention someone" aria-label="Comment"></textarea><div class="mention-pop" hidden></div>
      <div class="row-between"><select class="inp sm" name="visibility" aria-label="Who can see this"><option value="internal">Internal (team only)</option><option value="client">Client-visible</option></select><button class="btn primary sm" type="submit">Post</button></div></form>`;
  },
  bindComposer(root) {
    root.addEventListener('submit', (e) => {
      const f = e.target.closest('[data-composer]'); if (!f) return; e.preventDefault();
      const text = f.text.value.trim(); if (!text) return;
      const arr = this.commentArr(f.dataset.composer, f.dataset.id); if (!arr) return;
      const c = { id: uid('cm'), by: Auth.user.name, userId: Auth.user.id, at: new Date().toISOString(), text, visibility: f.visibility.value, reactions: {}, parentId: f.dataset.parent || '' };
      Store.commit(() => { arr.list.push(c); if (arr.stamp) Rec.stamp(arr.stamp); });
      PM.mentions(text, arr.link, f.dataset.where || '');
      if (arr.notify) PM.notifyMembers(arr.notify.filter((x) => x !== Auth.memberId()), `New comment · ${f.dataset.where}`, `${Auth.user.name}: ${text.slice(0, 120)}`, arr.link);
      Auth.audit('create', arr.module, `Comment on ${f.dataset.where}`, { recordId: arr.recId });
    });
    root.addEventListener('input', (e) => {
      const ta = e.target; if (ta.name !== 'text' || !ta.closest('[data-composer]')) return;
      const pop = ta.parentNode.querySelector('.mention-pop'); const m = ta.value.slice(0, ta.selectionStart).match(/@([\w ]{0,20})$/);
      if (!m) { pop.hidden = true; return; }
      const q = m[1].toLowerCase(); const hits = Auth.team().filter((x) => x.name.toLowerCase().startsWith(q) || x.name.toLowerCase().includes(' ' + q)).slice(0, 6);
      if (!hits.length) { pop.hidden = true; return; }
      pop.innerHTML = hits.map((x) => `<button type="button" data-mname="${esc(x.name)}">@${esc(x.name)}</button>`).join(''); pop.hidden = false;
      pop.onclick = (ev) => { const b = ev.target.closest('[data-mname]'); if (!b) return; const pos = ta.selectionStart; const before = ta.value.slice(0, pos).replace(/@([\w ]{0,20})$/, '@' + b.dataset.mname + ' '); ta.value = before + ta.value.slice(pos); pop.hidden = true; ta.focus(); };
    });
  },
  commentArr(kind, id) {
    if (kind === 'task') { const t = DB.task(id); if (!t) return null; t.comments = t.comments || []; const p = DB.project(t.projectId); return { list: t.comments, stamp: t, link: '#/tasks/' + t.code, module: 'tasks', recId: t.id, notify: PM.assignees(t).concat(p ? [p.managerId] : []) }; }
    const p = DB.project(id); if (!p) return null; p.discussion = p.discussion || []; return { list: p.discussion, stamp: p, link: '#/projects/' + p.code, module: 'projects', recId: p.id, notify: Projects.team(p).map((m) => m.id) };
  },

  /* ---------- Tasks tab ---------- */
  tabTasks(p, { tasks }) {
    const f = vs('pd'); const mode = f.tmode || 'list'; const can = PM.canWork(p); const sel = tstate('ptasks').sel;
    let rows = tasks.filter((t) => textMatch(f.tq, t.code, t.title, t.description) && (!f.tas || PM.isFor(t, f.tas)) && (!f.tst || t.status === f.tst) && (!f.tsp || (f.tsp === '_none' ? !t.sprintId : t.sprintId === f.tsp)) && (!f.tph || t.phaseId === f.tph) && (f.tdone || !Lists.isDone(t.status) || f.tst));
    const cp = PM.cpm(tasks); const ids = new Set(rows.map((t) => t.id)); [...sel].forEach((id) => { if (!ids.has(id)) sel.delete(id); });
    const head = html`<div class="row-between wrap"><div class="seg">${[['list', 'List', 'list'], ['board', 'Board', 'kanban']].map(([id, l, ic]) => html`<button type="button" class="btn sm ${mode === id ? 'primary' : 'ghost'}" data-vs-set="pd.tmode" data-val="${id}">${icon(ic)}<span>${l}</span></button>`)}</div>
      <div class="row-acts">${can ? btn('Import', 'pm:import', { id: p.id, cls: 'ghost sm', icon: 'upload' }) : ''}${btn('Export', 'pm:texport', { id: p.id, cls: 'ghost sm', icon: 'download' })}${can && Auth.can('tasks', 'create') ? btn('Add task', 'pt:new', { id: p.id, cls: 'primary sm', icon: 'plus' }) : ''}</div></div>
      <div class="filters-inline">${fInput('pd.tq', 'Search tasks…')}${fSelect('pd.tas', 'Anyone', memberOpts())}${fSelect('pd.tst', 'All statuses', PM.workflow(p).map((s) => ({ value: s.id, label: s.name })))}${(p.sprints || []).length ? fSelect('pd.tsp', 'All sprints', [{ value: '_none', label: 'Backlog (no sprint)' }].concat((p.sprints || []).map((s) => ({ value: s.id, label: s.name })))) : ''}${(p.phases || []).length ? fSelect('pd.tph', 'All phases', this.phaseOpts(p)) : ''}<label class="chk sm"><input type="checkbox" data-vs="pd.tdone" ${f.tdone ? raw('checked') : ''}> <span>Show completed</span></label></div>`;
    if (!tasks.length) return html`<div class="card">${head}${emptyState('No tasks yet', 'Break the project into tasks, sub-tasks and checklists, then assign them.')}</div>`;
    if (mode === 'board') {
      const cols = PM.workflow(p);
      return html`<div class="card">${head}</div><div class="kanban">${cols.map((s) => { const items = rows.filter((t) => t.status === s.id); return html`<div class="kcol" data-drop="${s.id}"><div class="kcol-h"><i style="background:${s.color || '#888'}"></i><b>${s.name}</b><span class="cnt">${items.length}${sum(items, this.pts) ? ` · ${sum(items, this.pts)} pts` : ''}</span></div><div class="kcol-b">${items.map((t) => html`<div class="kcard ${DB.isOverdue(t) ? 'late' : ''}" draggable="${can}" data-drag="${t.id}"><div class="row-between"><a class="code" href="#" data-act="pt:view" data-id="${t.id}">${t.code}</a>${listBadge('priorities', t.priority)}</div><a href="#" data-act="pt:view" data-id="${t.id}" class="strong">${PM.blockedBy(t).length ? '🔒 ' : ''}${t.title}</a>${(t.subtasks || []).length ? html`<small class="muted">☑ ${(t.subtasks || []).filter((x) => x.done).length}/${t.subtasks.length}</small>` : ''}<div class="row-between sm">${this.avs(PM.assignees(t), 22)}<span class="${DB.isOverdue(t) ? 'late-txt' : 'muted'}">${fmtDate(t.due)}${t.points ? ` · ${t.points} pts` : ''}</span></div></div>`)}</div></div>`; })}</div>`;
    }
    const tree = PM.tree(rows); const ws = PM.workflow(p);
    return html`<div class="card p0"><div class="pad">${head}</div>
      ${sel.size && can ? html`<div class="bulk pad"><b>${sel.size} selected</b>
        <select class="inp sm" data-act-change="pb:status" data-id="${p.id}" aria-label="Set status"><option value="">Set status…</option>${ws.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select>
        <select class="inp sm" data-act-change="pb:assign" data-id="${p.id}" aria-label="Assign"><option value="">Assign to…</option>${memberOpts().map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>
        <select class="inp sm" data-act-change="pb:priority" data-id="${p.id}" aria-label="Priority"><option value="">Priority…</option>${Lists.options('priorities')}</select>
        ${(p.sprints || []).length ? html`<select class="inp sm" data-act-change="pb:sprint" data-id="${p.id}" aria-label="Move to sprint"><option value="">Move to sprint…</option><option value="_none">Backlog</option>${this.sprintOpts(p).map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>` : ''}
        ${(p.phases || []).length ? html`<select class="inp sm" data-act-change="pb:phase" data-id="${p.id}" aria-label="Move to phase"><option value="">Move to phase…</option><option value="_none">No phase</option>${this.phaseOpts(p).map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>` : ''}
        ${btn('Duplicate', 'pb:dup', { id: p.id, cls: 'sm ghost', icon: 'copy' })}${Auth.can('tasks', 'delete') ? btn('Delete', 'pb:del', { id: p.id, cls: 'sm danger' }) : ''}${btn('Clear', 'pb:clear', { cls: 'sm ghost' })}</div>` : ''}
      <div class="tbl-wrap"><table class="tbl ptl"><thead><tr><th class="cb"><input type="checkbox" aria-label="Select all" data-act="pb:all" data-id="${p.id}" ${rows.length && rows.every((t) => sel.has(t.id)) ? raw('checked') : ''}></th><th>Task</th><th>Assignees</th><th>Priority</th><th>Due</th><th class="num">Hours</th><th class="num">Pts</th><th>Status</th><th></th></tr></thead><tbody>
      ${tree.map(({ t, lvl }) => { const late = DB.isOverdue(t); const blk = PM.blockedBy(t); const st = t.subtasks || []; const lg = PM.logged(t);
        return html`<tr class="${Lists.isDone(t.status) ? 'row-done' : ''}"><td class="cb"><input type="checkbox" data-act="pb:sel" data-id="${t.id}" ${sel.has(t.id) ? raw('checked') : ''} aria-label="Select task"></td>
          <td><div class="tt" style="padding-left:${lvl * 22}px">${lvl ? html`<span class="tree-l">└</span>` : ''}<a href="#" class="code" data-act="pt:view" data-id="${t.id}">${t.code}</a> <a href="#" data-act="pt:view" data-id="${t.id}" class="${Lists.isDone(t.status) ? 'done-txt' : 'strong'}">${t.title}</a>
            ${blk.length ? html`<span class="tflag red" data-tip="Waiting for ${blk.map((x) => x.code).join(', ')}">🔒</span>` : ''}${cp.critical.has(t.id) ? html`<span class="tflag red" data-tip="On the critical path">◆ CP</span>` : ''}${t.pRecur ? html`<span class="tflag" data-tip="Repeats">↻</span>` : ''}${st.length ? html`<span class="tflag" data-tip="Checklist">☑ ${st.filter((x) => x.done).length}/${st.length}</span>` : ''}${(t.comments || []).length ? html`<span class="tflag" data-tip="Comments">💬 ${t.comments.length}</span>` : ''}${t.sprintId ? html`<span class="tflag" data-tip="Sprint">${this.sprintName(p, t.sprintId)}</span>` : ''}${t.phaseId ? html`<span class="tflag" data-tip="Phase">${this.phaseName(p, t.phaseId)}</span>` : ''}</div></td>
          <td>${this.avs(PM.assignees(t), 24)}</td><td>${listBadge('priorities', t.priority)}</td><td class="nowrap ${late ? 'late-txt' : ''}">${fmtDate(t.due)}</td>
          <td class="num nowrap ${t.estHours && lg > t.estHours ? 'late-txt' : ''}">${lg.toFixed(1)}${t.estHours ? ` / ${t.estHours}` : ''}</td><td class="num">${t.points || ''}</td>
          <td>${can ? html`<select class="inp sm" data-act-change="prj:taskstatus" data-id="${t.id}" aria-label="Task status">${ws.concat(ws.some((s) => s.id === t.status) ? [] : [Lists.get('taskStatuses', t.status)].filter(Boolean)).map((s) => html`<option value="${s.id}" ${s.id === t.status ? raw('selected') : ''}>${s.name}</option>`)}</select>` : listBadge('taskStatuses', t.status)}</td>
          <td class="act">${can ? btn('', 'pt:addsub', { id: t.id, icon: 'plus', cls: 'icon-btn sm', title: 'Add sub-task' }) : ''}${can ? btn('', 'pt:edit', { id: t.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' }) : ''}</td></tr>`; })}
      </tbody></table></div><div class="pad muted sm">${rows.length} task(s) · ${sum(rows, this.pts)} story points · ${(sum(rows, (t) => Number(t.estHours) || 0)).toFixed(1)} h estimated</div></div>`;
  },
  bulk(p, fn, label) {
    const ids = [...tstate('ptasks').sel]; const ts = ids.map((id) => DB.task(id)).filter((t) => t && t.projectId === p.id); if (!ts.length) return;
    fn(ts); Auth.audit('edit', 'tasks', `Bulk ${label} on ${ts.length} task(s) in ${p.code}`); toast(`${label}: ${ts.length} task(s)`);
  },

  /* ---------- Sprints & backlog ---------- */
  tabSprints(p, { tasks }) {
    const can = PM.canManage(p); const sp = (p.sprints || []).slice(); const active = sp.find((s) => s.status === 'active');
    const backlog = tasks.filter((t) => !Lists.isDone(t.status) && (!t.sprintId || (sp.find((s) => s.id === t.sprintId) || {}).status === 'closed'));
    const closed = sp.filter((s) => s.status === 'closed'); const vel = closed.map((s) => ({ label: s.name, value: Number(s.completedPoints) || 0 }));
    const avgVel = closed.length ? Math.round(sum(closed, (s) => Number(s.completedPoints) || 0) / closed.length) : 0;
    const spCard = (s) => { const ts = tasks.filter((t) => t.sprintId === s.id); const pts = sum(ts, (t) => this.pts(t) || 1); const done = sum(ts.filter((t) => Lists.isDone(t.status)), (t) => this.pts(t) || 1);
      return html`<div class="card sprint ${s.status}"><div class="row-between wrap"><div><h3>${s.name} ${badge(s.status === 'active' ? 'Active' : s.status === 'closed' ? 'Completed' : 'Planned', s.status === 'active' ? 'green' : s.status === 'closed' ? 'grey' : 'blue')}</h3><p class="muted sm">${fmtDate(s.start)} → ${fmtDate(s.end)}${s.goal ? ` · Goal: ${s.goal}` : ''}</p></div>
        <div class="row-acts">${can && s.status === 'planned' ? btn('Start sprint', 'sp:start', { id: p.id, cls: 'primary sm', extra: `data-s="${esc(s.id)}"` }) : ''}${can && s.status === 'active' ? btn('Complete sprint', 'sp:complete', { id: p.id, cls: 'primary sm', extra: `data-s="${esc(s.id)}"` }) : ''}${s.status === 'closed' ? btn('Retrospective', 'sp:retro', { id: p.id, cls: 'ghost sm', extra: `data-s="${esc(s.id)}"` }) : ''}${can ? btn('', 'sp:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit sprint', extra: `data-s="${esc(s.id)}"` }) : ''}${can && s.status !== 'active' ? btn('', 'sp:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete sprint', extra: `data-s="${esc(s.id)}"` }) : ''}</div></div>
        ${progress(pts ? done / pts * 100 : 0, 'green')}<p class="muted sm">${done}/${pts} points done · ${ts.filter((t) => Lists.isDone(t.status)).length}/${ts.length} tasks${s.status === 'closed' ? ` · velocity ${s.completedPoints || 0}` : ''}</p>
        ${s.status === 'active' ? this.burn(p, s, tasks) : ''}
        ${ts.length && s.status !== 'closed' ? html`<ul class="list sm">${ts.map((t) => html`<li class="row-between"><span><a href="#" data-act="pt:view" data-id="${t.id}" class="${Lists.isDone(t.status) ? 'done-txt' : ''}">${t.code} · ${t.title}</a> <small class="muted">${DB.memberName(t.assignedTo)}</small></span><span>${t.points ? badge(t.points + ' pts', 'grey') : ''} ${listBadge('taskStatuses', t.status)}</span></li>`)}</ul>` : ''}</div>`; };
    return html`<div class="kpis sm4"><div class="kpi"><small>Sprints</small><b>${sp.length}</b><em>${closed.length} completed</em></div><div class="kpi"><small>Average velocity</small><b>${avgVel}</b><em>points per sprint</em></div><div class="kpi"><small>Backlog</small><b>${backlog.length}</b><em>${sum(backlog, (t) => this.pts(t))} points</em></div><div class="kpi"><small>Active sprint</small><b>${active ? active.name : '—'}</b><em>${active ? `ends ${fmtDate(active.end)}` : 'none running'}</em></div></div>
      <div class="row-between" style="margin-bottom:12px"><h3>Sprints</h3>${can ? btn('New sprint', 'sp:new', { id: p.id, cls: 'primary sm', icon: 'plus' }) : ''}</div>
      ${sp.filter((s) => s.status !== 'closed').map(spCard)}${sp.length ? '' : html`<div class="card">${emptyState('No sprints yet', 'Plan work in time-boxed sprints (for example 2 weeks). Add story points to tasks to track velocity.')}</div>`}
      <div class="grid-2"><div class="card"><div class="row-between"><h3>Backlog (${backlog.length})</h3>${PM.canWork(p) ? btn('Add task', 'pt:new', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}</div>
        ${backlog.length ? html`<ul class="list sm">${backlog.sort((a, b) => (Number(b.priority === Lists.idByName('priorities', 'Urgent')) - Number(a.priority === Lists.idByName('priorities', 'Urgent'))) || ((a.due || '') > (b.due || '') ? 1 : -1)).map((t) => html`<li class="row-between"><span><a href="#" data-act="pt:view" data-id="${t.id}">${t.code} · ${t.title}</a> ${listBadge('priorities', t.priority)}</span><span class="row-acts"><input class="inp sm pts-in" type="number" min="0" value="${t.points || ''}" placeholder="pts" data-act-change="sp:pts" data-id="${t.id}" aria-label="Story points" ${PM.canWork(p) ? '' : raw('disabled')}>${can && this.sprintOpts(p).length ? html`<select class="inp sm" data-act-change="sp:move" data-id="${t.id}" aria-label="Move to sprint"><option value="">→ Sprint</option>${this.sprintOpts(p).map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>` : ''}</span></li>`)}</ul>` : html`<p class="muted sm">Backlog is empty.</p>`}</div>
        <div class="card"><h3>Velocity</h3>${vel.length ? Charts.bars(vel, { h: 200 }) : html`<p class="muted sm">Complete a sprint to see velocity.</p>`}
          ${closed.length ? html`<h4>Completed sprints</h4><ul class="list sm">${closed.slice().reverse().map((s) => html`<li class="row-between"><span>${s.name} <small class="muted">${fmtDate(s.end)}</small></span><span>${s.completedPoints || 0}/${s.committedPoints || 0} pts ${btn('Retro', 'sp:retro', { id: p.id, cls: 'ghost sm', extra: `data-s="${esc(s.id)}"` })}</span></li>`)}</ul>` : ''}</div></div>`;
  },
  burnData(p, s, tasks) {
    const ts = tasks.filter((t) => t.sprintId === s.id); const w = (t) => this.pts(t) || 1; const total = sum(ts, w);
    const days = []; for (let d = s.start; d <= s.end && days.length < 120; d = addDays(d, 1)) days.push(d);
    const n = Math.max(1, days.length - 1);
    const remain = days.map((d) => (d > today() ? null : total - sum(ts.filter((t) => Lists.isDone(t.status) && t.completedAt && t.completedAt <= d), w)));
    return { days, total, ideal: days.map((d, i) => Math.round((total - total * i / n) * 10) / 10), remain, done: remain.map((r) => (r === null ? null : total - r)), scope: days.map(() => total) };
  },
  burn(p, s, tasks) {
    const b = this.burnData(p, s, tasks); const lab = b.days.map((d) => d.slice(8) + ' ' + MONTHS[+d.slice(5, 7) - 1]);
    return html`<div class="grid-2 burn"><div><h4>Burn-down</h4>${this.lines([{ name: 'Ideal', color: '#9aa1ad', data: b.ideal, dash: true }, { name: 'Remaining', color: '#e34948', data: b.remain }], lab)}</div><div><h4>Burn-up</h4>${this.lines([{ name: 'Scope', color: '#9aa1ad', data: b.scope, dash: true }, { name: 'Completed', color: '#1baf7a', data: b.done }], lab)}</div></div>`;
  },
  sprintOpen(p, s) {
    const last = (p.sprints || []).slice(-1)[0]; const st = s ? s.start : last && last.end ? addDays(last.end, 1) : today();
    formModal({ title: s ? 'Edit sprint' : 'New sprint', size: 'md', submit: 'Save sprint',
      fields: [{ name: 'name', label: 'Sprint name', required: true }, { name: 'goal', label: 'Sprint goal', full: true }, { name: 'start', label: 'Start', type: 'date', required: true }, { name: 'end', label: 'End', type: 'date', required: true, validate: (v, a) => (v < a.start ? 'End is before start' : '') }],
      values: s ? clone(s) : { name: `Sprint ${(p.sprints || []).length + 1}`, start: st, end: addDays(st, 13) },
      onSubmit: (v) => { Store.commit(() => { p.sprints = p.sprints || []; if (s) Object.assign(s, v); else p.sprints.push(Object.assign({ id: uid('sp'), status: 'planned' }, v)); Rec.stamp(p); }); Auth.audit(s ? 'edit' : 'create', 'projects', `${p.code}: sprint "${v.name}" ${s ? 'edited' : 'created'}`, { recordId: p.id }); toast('Sprint saved'); } });
  },
  sprintComplete(p, s) {
    const ts = Projects.tasks(p).filter((t) => t.sprintId === s.id); const open = ts.filter((t) => !Lists.isDone(t.status)); const nexts = (p.sprints || []).filter((x) => x.status === 'planned' && x.id !== s.id);
    formModal({ title: `Complete ${s.name}`, size: 'md', submit: 'Complete sprint', intro: html`<p>${ts.length - open.length} of ${ts.length} tasks done. ${open.length} unfinished task(s).</p>`,
      fields: [open.length ? { name: 'moveTo', label: 'Move unfinished tasks to', type: 'select', options: [{ value: '', label: 'Backlog' }].concat(nexts.map((x) => ({ value: x.id, label: x.name }))), placeholder: 'Backlog' } : null, { type: 'section', label: 'Retrospective' }, { name: 'well', label: 'What went well', type: 'textarea', full: true, rows: 2 }, { name: 'improve', label: 'What to improve', type: 'textarea', full: true, rows: 2 }, { name: 'actions', label: 'Action items', type: 'textarea', full: true, rows: 2 }].filter(Boolean),
      values: {},
      onSubmit: (v) => {
        const w = (t) => this.pts(t) || 1;
        Store.commit(() => { s.status = 'closed'; s.closedAt = today(); s.committedPoints = sum(ts, w); s.completedPoints = sum(ts.filter((t) => Lists.isDone(t.status)), w); s.retro = { well: v.well, improve: v.improve, actions: v.actions, by: Auth.user.name, at: new Date().toISOString() }; open.forEach((t) => { t.sprintId = v.moveTo || ''; Rec.stamp(t); }); Rec.stamp(p); });
        Auth.audit('edit', 'projects', `${p.code}: sprint "${s.name}" completed (${s.completedPoints}/${s.committedPoints} pts)`, { recordId: p.id }); toast(`${s.name} completed · velocity ${s.completedPoints}`);
      } });
  },
  retro(p, s) {
    const r = s.retro || {};
    formModal({ title: `Retrospective · ${s.name}`, size: 'md', submit: 'Save notes', fields: [{ name: 'well', label: 'What went well', type: 'textarea', full: true, rows: 3 }, { name: 'improve', label: 'What to improve', type: 'textarea', full: true, rows: 3 }, { name: 'actions', label: 'Action items', type: 'textarea', full: true, rows: 3 }], values: r,
      onSubmit: (v) => { if (!PM.canManage(p)) return false; Store.commit(() => { s.retro = Object.assign({}, r, v, { by: Auth.user.name, at: new Date().toISOString() }); Rec.stamp(p); }); toast('Retrospective saved'); } });
  },

  /* ---------- Phases ---------- */
  phasesCard(p) {
    const can = PM.canManage(p); const ph = (p.phases || []).slice().sort((a, b) => ((a.start || '') > (b.start || '') ? 1 : -1)); const tasks = Projects.tasks(p);
    return html`<div class="card"><div class="row-between"><h3>Phases</h3>${can ? btn('Add phase', 'ph:new', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}</div>
      ${ph.length ? html`<div class="phase-row">${ph.map((x) => { const ts = tasks.filter((t) => t.phaseId === x.id); const ms = (p.milestones || []).filter((m) => m.phaseId === x.id); const tot = ts.length + ms.length; const dn = ts.filter((t) => Lists.isDone(t.status)).length + ms.filter((m) => m.done).length; const pct = tot ? Math.round(dn / tot * 100) : 0;
        return html`<div class="phase" style="--pc:${x.color || 'var(--theme-color, var(--brand))'}"><div class="row-between"><b>${x.name}</b>${can ? html`<span class="row-acts show">${btn('', 'ph:edit', { id: p.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit', extra: `data-ph="${esc(x.id)}"` })}${btn('', 'ph:del', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete', extra: `data-ph="${esc(x.id)}"` })}</span>` : ''}</div><small class="muted">${fmtDate(x.start)} → ${fmtDate(x.end)}</small>${progress(pct, pct === 100 ? 'green' : 'blue')}<small>${pct}% · ${ts.length} tasks · ${ms.length} milestones</small></div>`; })}</div>` : html`<p class="muted sm">Split a long project into phases (for example Discovery → Design → Build → Launch). Tasks and milestones can be linked to a phase.</p>`}</div>`;
  },
  phaseOpen(p, x) {
    const last = (p.phases || []).slice(-1)[0];
    formModal({ title: x ? 'Edit phase' : 'New phase', size: 'md', submit: 'Save phase', fields: [{ name: 'name', label: 'Phase name', required: true }, { name: 'color', label: 'Colour', type: 'color' }, { name: 'start', label: 'Start', type: 'date', required: true }, { name: 'end', label: 'End', type: 'date', required: true, validate: (v, a) => (v < a.start ? 'End is before start' : '') }, { name: 'notes', label: 'Notes / deliverables', type: 'textarea', full: true, rows: 2 }],
      values: x ? clone(x) : { start: last && last.end ? addDays(last.end, 1) : p.start || today(), end: p.due || addDays(today(), 30), color: themeSeries()[((p.phases || []).length + 2) % 8] },
      onSubmit: (v) => { Store.commit(() => { p.phases = p.phases || []; if (x) Object.assign(x, v); else p.phases.push(Object.assign({ id: uid('ph') }, v)); Rec.stamp(p); }); Auth.audit(x ? 'edit' : 'create', 'projects', `${p.code}: phase "${v.name}" saved`, { recordId: p.id }); toast('Phase saved'); } });
  },

  /* ---------- Gantt (interactive) ---------- */
  tabGantt(p, { tasks }) {
    const f = vs('pd'); const cp = PM.cpm(tasks); const zoom = Number(f.gz) || 1; const can = PM.canWork(p);
    const trow = (t) => { const st = Lists.get('taskStatuses', t.status); const sub = t.subtasks || []; return { id: t.id, kind: 'task', label: `${t.code} ${t.title}`, sub: DB.memberName(t.assignedTo), href: '#/tasks/' + t.code, start: t.start || t.due, end: t.due, pct: Lists.isDone(t.status) ? 100 : sub.length ? sub.filter((x) => x.done).length / sub.length * 100 : 0, color: (st && st.color) || '#2a78d6', late: DB.isOverdue(t), done: Lists.isDone(t.status), crit: cp.critical.has(t.id), deps: (t.dependsOn || []), indent: t.parentId ? 1 : 0, tip: `${t.code} ${t.title}: ${fmtDate(t.start)} → ${fmtDate(t.due)} · ${st ? st.name : ''}${cp.critical.has(t.id) ? ' · critical path' : ''}` }; };
    const mrow = (m) => ({ id: m.id, kind: 'ms', label: `◆ ${m.name}`, sub: m.done ? 'Done' : 'Milestone', end: m.due, milestone: true, color: '#6250d6', late: Projects.msLate(m), done: m.done, tip: `${m.name} — ${fmtDate(m.due)}` });
    const ordered = PM.tree(tasks).map((x) => x.t);
    let rows = [{ label: p.name, sub: 'Project', start: p.start, end: p.due, pct: Projects.pct(p), color: p.color, late: Projects.isLate(p), tip: `${fmtDate(p.start)} → ${fmtDate(p.due)}`, group: true }];
    const ph = (p.phases || []).slice().sort((a, b) => ((a.start || '') > (b.start || '') ? 1 : -1));
    ph.forEach((x) => { rows.push({ label: `▸ ${x.name}`, sub: 'Phase', start: x.start, end: x.end, color: x.color, pct: 0, tip: `${x.name}: ${fmtDate(x.start)} → ${fmtDate(x.end)}`, group: true }); rows = rows.concat((p.milestones || []).filter((m) => m.phaseId === x.id).map(mrow), ordered.filter((t) => t.phaseId === x.id).map(trow)); });
    rows = rows.concat((p.milestones || []).filter((m) => !ph.some((x) => x.id === m.phaseId)).map(mrow), ordered.filter((t) => !ph.some((x) => x.id === t.phaseId)).map(trow));
    const conflicts = tasks.filter((t) => PM.depConflict(t).length);
    return html`<div class="card"><div class="row-between wrap"><h3>Gantt chart</h3><div class="row-acts"><small class="muted">${can ? 'Drag a bar to move it, drag its right edge to change the end date. ' : ''}Arrows = dependencies · red outline = critical path</small>
      <div class="seg">${[[1, 'Months'], [2, 'Weeks'], [4, 'Days']].map(([z, l]) => html`<button type="button" class="btn sm ${zoom === z ? 'primary' : 'ghost'}" data-vs-set="pd.gz" data-val="${z}">${l}</button>`)}</div>${btn('Print', 'pg:print', { cls: 'ghost sm', icon: 'print' })}</div></div>
      ${Gantt.render(rows, { zoom, interactive: can, pid: p.id })}</div>
      <div class="grid-2"><div class="card"><h3>Critical path ${cp.length ? html`<small class="muted">(${cp.length} days)</small>` : ''}</h3>${cp.chain.length ? html`<ol class="cp-list">${cp.chain.map((t) => html`<li><a href="#" data-act="pt:view" data-id="${t.id}">${t.code} ${t.title}</a> <small class="muted">${fmtDate(t.start)} → ${fmtDate(t.due)}</small></li>`)}</ol><p class="muted sm">A delay on any of these tasks delays the whole project.</p>` : html`<p class="muted sm">Link tasks with "Depends on" to calculate the critical path.</p>`}</div>
        <div class="card"><h3>Schedule conflicts</h3>${conflicts.length ? html`<ul class="list sm">${conflicts.map((t) => html`<li><a href="#" data-act="pt:view" data-id="${t.id}">${t.code} ${t.title}</a> starts ${fmtDate(t.start)} but waits for ${PM.depConflict(t).map((d) => `${d.code} (due ${fmtDate(d.due)})`).join(', ')}</li>`)}</ul>` : html`<p class="muted sm">No task starts before the tasks it depends on are due.</p>`}
          ${(() => { const sl = tasks.filter((t) => !Lists.isDone(t.status) && cp.slack.get(t.id) > 0 && (t.dependsOn || []).length); return sl.length ? html`<h4>Float (slack)</h4><ul class="list sm">${sl.slice(0, 8).map((t) => html`<li>${t.code} ${t.title}: <b>${cp.slack.get(t.id)}</b> day(s) of float</li>`)}</ul>` : ''; })()}</div></div>`;
  },
  mountGantt(root, p) {
    const g = root.querySelector('.gantt[data-gpid]'); if (!g) return;
    const inner = g.querySelector('.g-inner'); const from = g.dataset.from; const span = Number(g.dataset.span);
    /* dependency arrows */
    const draw = () => {
      const old = inner.querySelector('svg.g-arrows'); if (old) old.remove();
      const ir = inner.getBoundingClientRect(); const pos = {};
      $$('[data-gid]', inner).forEach((b) => { const r = b.getBoundingClientRect(); pos[b.dataset.gid] = { l: r.left - ir.left, r: r.right - ir.left, y: r.top - ir.top + r.height / 2 }; });
      let s = `<svg class="g-arrows" width="${inner.scrollWidth}" height="${inner.scrollHeight}" aria-hidden="true"><defs><marker id="garr" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--muted)"/></marker></defs>`;
      $$('[data-gid][data-deps]', inner).forEach((b) => { const to = pos[b.dataset.gid]; (b.dataset.deps || '').split(',').filter(Boolean).forEach((id) => { const fr = pos[id]; if (!fr || !to) return; const x1 = fr.r, y1 = fr.y, x2 = to.l, y2 = to.y; const mx = Math.max(x1 + 10, Math.min(x2 - 10, x1 + 18)); s += `<path d="M${x1},${y1} H${mx} V${y2} H${x2 - 2}" class="g-arr ${x2 < x1 ? 'bad' : ''}" marker-end="url(#garr)"/>`; }); });
      inner.insertAdjacentHTML('beforeend', s + '</svg>');
    };
    requestAnimationFrame(draw);
    if (g.dataset.interactive !== '1') return;
    /* drag to move / resize */
    let drag = null;
    inner.addEventListener('pointerdown', (e) => {
      const bar = e.target.closest('[data-gid][data-gkind]'); if (!bar || e.button !== 0) return;
      const track = bar.closest('.g-track'); const w = track.getBoundingClientRect().width; e.preventDefault();
      drag = { bar, kind: bar.dataset.gkind, id: bar.dataset.gid, x: e.clientX, ppd: w / span, resize: !!e.target.closest('.g-h'), left: parseFloat(bar.style.left), width: parseFloat(bar.style.width), moved: 0 };
      bar.setPointerCapture(e.pointerId); bar.classList.add('dragging');
    });
    inner.addEventListener('pointermove', (e) => {
      if (!drag) return; const dx = e.clientX - drag.x; drag.moved = Math.round(dx / drag.ppd);
      const pctPer = 100 / span;
      if (drag.resize) drag.bar.style.width = Math.max(pctPer, drag.width + drag.moved * pctPer) + '%'; else drag.bar.style.left = (drag.left + drag.moved * pctPer) + '%';
      drag.bar.dataset.tipx = `${drag.moved > 0 ? '+' : ''}${drag.moved} day(s)`; drag.bar.title = drag.bar.dataset.tipx;
    });
    const end = () => {
      if (!drag) return; const d = drag; drag = null; d.bar.classList.remove('dragging'); if (!d.moved) { draw(); return; }
      if (d.kind === 'task') { const t = DB.task(d.id); if (!t) return; const old = { start: t.start, due: t.due }; Store.commit(() => { if (d.resize) { t.due = addDays(t.due, d.moved); if (t.start && t.due < t.start) t.due = t.start; } else { if (t.start) t.start = addDays(t.start, d.moved); t.due = addDays(t.due, d.moved); } Rec.stamp(t); }); Auth.audit('edit', 'tasks', `${t.code} rescheduled on the Gantt chart`, { recordId: t.id, old, new: { start: t.start, due: t.due } }); toast(`${t.code}: ${fmtDate(t.start)} → ${fmtDate(t.due)}`); }
      else if (d.kind === 'ms') { const m = (p.milestones || []).find((x) => x.id === d.id); if (!m) return; Store.commit(() => { m.due = addDays(m.due, d.moved); Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: milestone "${m.name}" moved to ${m.due}`, { recordId: p.id }); toast(`${m.name}: ${fmtDate(m.due)}`); }
    };
    inner.addEventListener('pointerup', end); inner.addEventListener('pointercancel', end);
  },

  /* ---------- Calendar (project or portfolio) ---------- */
  events(projects) {
    const ev = [];
    projects.forEach((p) => {
      if (p.due) ev.push({ id: 'pd' + p.id, date: p.due, title: `⚑ ${p.name} deadline`, cls: 'pdl', href: '#/projects/' + p.code, desc: p.code });
      (p.milestones || []).forEach((m) => ev.push({ id: 'ms' + m.id, date: m.due, title: `◆ ${m.name}`, cls: 'ms' + (m.done ? ' done' : Projects.msLate(m) ? ' late' : ''), href: '#/projects/' + p.code, desc: `${p.code} milestone`, ms: m.id, pid: p.id }));
      (p.sprints || []).filter((s) => s.status !== 'closed').forEach((s) => ev.push({ id: 'sp' + s.id, date: s.end, title: `⟳ ${s.name} ends`, cls: 'sp', href: '#/projects/' + p.code, desc: p.code }));
      (p.phases || []).forEach((x) => ev.push({ id: 'ph' + x.id, date: x.end, title: `▸ ${x.name} ends`, cls: 'ph', href: '#/projects/' + p.code, desc: p.code }));
      Projects.tasks(p).forEach((t) => ev.push({ id: 't' + t.id, date: t.due, start: t.start, title: t.title, code: t.code, cls: 'task' + (DB.isOverdue(t) ? ' late' : Lists.isDone(t.status) ? ' done' : ''), tid: t.id, desc: `${t.code} · ${p.code} · ${DB.memberName(t.assignedTo)}` }));
    });
    return ev.filter((e) => e.date);
  },
  calendar(projects, key) {
    const f = vs(key); const base = f.cm || monthKey(today()); const [y, m] = base.split('-').map(Number);
    const startDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; const days = new Date(y, m, 0).getDate();
    const ev = this.events(projects).filter((e) => (f.cshow || 'all') === 'all' || (f.cshow === 'tasks' ? e.tid : !e.tid));
    const byDay = groupBy(ev.filter((e) => monthKey(e.date) === base), (e) => e.date);
    const cells = []; for (let i = 0; i < startDow; i++) cells.push(null); for (let d = 1; d <= days; d++) cells.push(`${base}-${pad(d, 2)}`); while (cells.length % 7) cells.push(null);
    const prev = monthKey(addMonths(base + '-01', -1)), next = monthKey(addMonths(base + '-01', 1));
    const can = Auth.can('tasks', 'edit');
    return html`<div class="card"><div class="cal-h">${btn('‹', 'nav', { cls: 'ghost sm', extra: `data-vs-set="${key}.cm" data-val="${prev}"` })}<h3>${MONTHS[m - 1]} ${y}</h3>${btn('›', 'nav', { cls: 'ghost sm', extra: `data-vs-set="${key}.cm" data-val="${next}"` })}${btn('Today', 'nav', { cls: 'ghost sm', extra: `data-vs-set="${key}.cm" data-val="${monthKey(today())}"` })}
      <span class="grow"></span><div class="seg">${[['all', 'Everything'], ['tasks', 'Tasks'], ['dates', 'Milestones & deadlines']].map(([id, l]) => html`<button type="button" class="btn sm ${(f.cshow || 'all') === id ? 'primary' : 'ghost'}" data-vs-set="${key}.cshow" data-val="${id}">${l}</button>`)}</div>${btn('Export .ics', 'pm:ics', { cls: 'ghost sm', icon: 'calendar', extra: `data-key="${esc(key)}"`, title: 'Import into Google Calendar / Outlook / Apple Calendar' })}</div>
      <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => html`<div class="cal-dow">${d}</div>`)}${cells.map((d) => (d ? html`<div class="cal-d ${d === today() ? 'today' : ''}" data-pcal-day="${d}"><span class="cal-n">${+d.slice(8)}</span>${(byDay[d] || []).slice(0, 5).map((e) => (e.tid ? html`<a href="#" data-act="pt:view" data-id="${e.tid}" class="cal-t pm-ev ${e.cls}" draggable="${can}" data-pcal-drag="${e.tid}" title="${e.desc}">${e.title}</a>` : html`<a href="${e.href}" class="cal-t pm-ev ${e.cls}" title="${e.desc}">${e.title}</a>`))}${(byDay[d] || []).length > 5 ? html`<small class="muted">+${byDay[d].length - 5} more</small>` : ''}</div>` : html`<div class="cal-d empty"></div>`))}</div>
      <p class="muted sm">${can ? 'Drag a task to another day to change its due date. ' : ''}Use "Export .ics" to add these dates to Google Calendar, Outlook or Apple Calendar.</p></div>`;
  },
  mountCalendar(root) {
    let id = null;
    $$('[data-pcal-drag]', root).forEach((c) => c.addEventListener('dragstart', (e) => { id = c.dataset.pcalDrag; e.dataTransfer.setData('text/plain', id); }));
    $$('[data-pcal-day]', root).forEach((d) => {
      d.addEventListener('dragover', (e) => { if (id) { e.preventDefault(); d.classList.add('over'); } });
      d.addEventListener('dragleave', () => d.classList.remove('over'));
      d.addEventListener('drop', (e) => { e.preventDefault(); d.classList.remove('over'); const t = DB.task(id); id = null; if (!t) return; const old = t.due; const diff = daysBetween(t.due, d.dataset.pcalDay); Store.commit(() => { t.due = d.dataset.pcalDay; if (t.start) { t.start = addDays(t.start, diff); } Rec.stamp(t); }); Auth.audit('edit', 'tasks', `${t.code} due date moved`, { recordId: t.id, old: { due: old }, new: { due: t.due } }); toast(`${t.code} due ${fmtDate(t.due)}`); });
    });
  },

  /* ---------- Team tab (roles, allocation, availability) ---------- */
  tabTeam(p, { tasks }) {
    const team = Projects.team(p); const entries = Projects.timeEntries(p); const can = PM.canManage(p);
    const others = Auth.team().filter((m) => !team.some((x) => x.id === m.id));
    return html`<div class="card p0"><div class="pad row-between wrap"><h3>Project team (${team.length})</h3>${can && others.length ? html`<select class="inp sm" data-act-change="tm:add" data-id="${p.id}" aria-label="Add member"><option value="">+ Add team member…</option>${others.map((m) => html`<option value="${m.id}">${m.name}</option>`)}</select>` : ''}</div>
      ${team.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th>Project role</th><th class="num">Allocation</th><th class="num">Open</th><th class="num">Done</th><th class="num">Overdue</th><th class="num">Hours</th><th>Skills / availability</th><th></th></tr></thead><tbody>
      ${team.map((m) => { const mt = tasks.filter((t) => PM.isFor(t, m.id)); const hrs = sum(entries.filter((e) => e.memberId === m.id), (e) => e.min) / 60; const role = PM.projRole(p, m.id) || 'member'; const warn = PM.overloaded(m.id); const r = PM.res(m.id);
        return html`<tr><td><span class="row-c">${avatar(m.name, m.photo, 30)} <span><b>${m.name}</b>${warn.length ? html`<br><small class="late-txt">⚠ ${warn.join(', ')}</small>` : ''}</span></span></td>
          <td>${m.id === p.managerId ? badge('Project manager', 'blue') : can ? html`<select class="inp sm" data-act-change="tm:role" data-id="${p.id}" data-m="${m.id}" aria-label="Project role">${PM_PROJ_ROLES.filter((x) => x.value !== 'manager' || true).map((o) => html`<option value="${o.value}" ${o.value === role ? raw('selected') : ''}>${o.label}</option>`)}</select>` : (PM_PROJ_ROLES.find((x) => x.value === role) || {}).label}</td>
          <td class="num">${can ? html`<input class="inp sm pts-in" type="number" min="0" max="200" value="${(p.alloc || {})[m.id] || ''}" placeholder="%" data-act-change="tm:alloc" data-id="${p.id}" data-m="${m.id}" aria-label="Allocation %">` : `${(p.alloc || {})[m.id] || 0}%`}<br><small class="${PM.allocation(m.id) > 100 ? 'late-txt' : 'muted'}">${PM.allocation(m.id)}% total</small></td>
          <td class="num">${mt.filter((t) => !Lists.isDone(t.status)).length}</td><td class="num">${mt.filter((t) => Lists.isDone(t.status)).length}</td><td class="num ${mt.some((t) => DB.isOverdue(t)) ? 'late-txt' : ''}">${mt.filter((t) => DB.isOverdue(t)).length}</td><td class="num">${hrs.toFixed(1)}</td>
          <td><small>${(r.skills || []).join(', ') || html`<span class="muted">—</span>`}<br>${PM.isOff(m.id, today()) ? badge('On leave', 'amber') : html`<span class="muted">${r.hoursWeek} h/week</span>`}</small></td>
          <td class="act">${m.email ? html`<a class="icon-btn sm" href="mailto:${m.email}" title="Email">${icon('mail')}</a>` : ''}${can && m.id !== p.managerId && (p.members || []).includes(m.id) ? btn('', 'tm:rm', { id: p.id, icon: 'close', cls: 'icon-btn sm', title: 'Remove from team', extra: `data-m="${esc(m.id)}"` }) : ''}</td></tr>`; })}
      </tbody></table></div>` : emptyState('No team members', 'Add people to the project team.')}</div>
      <p class="muted sm">Project role: <b>Manager</b> can change project settings · <b>Member</b> works on tasks · <b>Viewer</b> can only look. Allocation = share of the person's time planned for this project (over 100% in total = over-allocated). Skills, working hours and leave are set in Projects › Resources.</p>`;
  },

  /* ---------- Files ---------- */
  docs(p) { return (Store.s.documents || []).filter((d) => d.projectId === p.id); },
  usedMB(p) { return sum(this.docs(p), (d) => sum(d.versions || [], (v) => v.size)) / 1048576; },
  folders(p) { return [...new Set([].concat(p.folders || [], this.docs(p).map((d) => d.folder || 'General')))].filter(Boolean).sort(); },
  tabFiles(p) {
    const f = vs('pd'); const can = PM.canWork(p); const fold = f.ff || ''; const docs = this.docs(p).filter((d) => (!fold || (d.folder || 'General') === fold) && textMatch(f.fq, d.name, d.folder, d.notes));
    const used = this.usedMB(p); const lim = Number(PM.d.settings.storageMB) || 0; const links = p.links || [];
    return html`<div class="files-l"><div class="card rep-nav"><h4>Folders</h4><button type="button" class="rep-it ${!fold ? 'on' : ''}" data-vs-set="pd.ff" data-val="">All files <span class="cnt">${this.docs(p).length}</span></button>${this.folders(p).map((x) => html`<button type="button" class="rep-it ${fold === x ? 'on' : ''}" data-vs-set="pd.ff" data-val="${x}">📁 ${x} <span class="cnt">${this.docs(p).filter((d) => (d.folder || 'General') === x).length}</span></button>`)}${can ? btn('New folder', 'pf:folder', { id: p.id, cls: 'ghost sm', icon: 'plus' }) : ''}
        <div class="store"><small class="muted">Storage used</small>${progress(lim ? used / lim * 100 : 0, lim && used > lim * 0.9 ? 'red' : 'blue')}<small>${used.toFixed(1)} MB${lim ? ` of ${lim} MB` : ''}</small></div></div>
      <div><div class="card"><div class="row-between wrap"><div class="row-acts">${fInput('pd.fq', 'Search files…')}</div><div class="row-acts">${can ? btn('Add link', 'pf:link', { id: p.id, cls: 'ghost sm', icon: 'plus', title: 'Google Drive, Dropbox, OneDrive, GitHub…' }) : ''}${can && Auth.can('documents', 'create') !== false ? btn('Upload files', 'pf:upload', { id: p.id, cls: 'primary sm', icon: 'upload', extra: `data-folder="${esc(fold)}"` }) : ''}</div></div>
        ${docs.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Folder</th><th>Version</th><th class="num">Size</th><th>Uploaded</th><th>Task</th><th></th></tr></thead><tbody>${docs.sort((a, b) => ((a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1)).map((d) => { const v = Docs.cur(d); const t = d.taskId ? DB.task(d.taskId) : null; return html`<tr><td><a href="#" data-act="pf:preview" data-id="${d.id}" class="strong">${d.name}</a>${d.visibility === 'client' ? html` ${badge('Client-visible', 'blue')}` : ''}</td><td>${d.folder || 'General'}</td><td>v${d.versions.length}</td><td class="num">${fmtSize(v.size || 0)}</td><td><small>${fmtDate(v.at)} · ${v.by || ''}</small></td><td>${t ? html`<a href="#" data-act="pt:view" data-id="${t.id}">${t.code}</a>` : ''}</td>
          <td class="act">${btn('', 'pf:preview', { id: d.id, icon: 'eye', cls: 'icon-btn sm', title: 'Preview' })}${btn('', 'pf:versions', { id: d.id, icon: 'documents', cls: 'icon-btn sm', title: 'Version history' })}${btn('', 'pf:dl', { id: d.id, icon: 'download', cls: 'icon-btn sm', title: 'Download' })}${can ? btn('', 'pf:edit', { id: d.id, icon: 'edit', cls: 'icon-btn sm', title: 'Folder / visibility' }) : ''}${can && Auth.can('documents', 'delete') !== false ? btn('', 'pf:del', { id: d.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' }) : ''}</td></tr>`; })}</tbody></table></div>` : emptyState('No files here', 'Upload briefs, scope documents, designs or deliverables. A new upload with the same name becomes a new version.')}</div>
        ${links.length || can ? html`<div class="card"><h3>Linked files (cloud drives & repositories)</h3>${links.length ? html`<ul class="list">${links.map((l) => html`<li class="row-between"><span>${badge(this.linkIcon(l.url), 'grey')} <a href="${this.safeUrl(l.url) || '#'}" target="_blank" rel="noopener">${l.title || l.url}</a> <small class="muted">${l.folder || ''}</small></span>${can ? btn('', 'pf:unlink', { id: p.id, icon: 'trash', cls: 'icon-btn sm', title: 'Remove link', extra: `data-l="${esc(l.id)}"` }) : ''}</li>`)}</ul>` : html`<p class="muted sm">Paste links to Google Drive, Dropbox, OneDrive, SharePoint, GitHub or GitLab so the team finds everything in one place.</p>`}</div>` : ''}</div></div>`;
  },
  upload(p, preset = {}) {
    const folders = this.folders(p);
    Modal.open({ title: `Upload to ${p.code}`, size: 'md',
      body: html`<form class="grid-form" novalidate><label class="fld full"><span>Files<b class="req">*</b></span><input type="file" name="files" multiple required></label>
        <label class="fld"><span>Folder</span><input name="folder" list="pf-folders" value="${preset.folder || (folders[0] || 'General')}"><datalist id="pf-folders">${folders.concat(['General', 'Scope & Brief', 'Designs', 'Deliverables', 'Contracts']).filter((x, i, a) => a.indexOf(x) === i).map((x) => html`<option value="${x}">`)}</datalist></label>
        ${fieldHTML({ name: 'taskId', label: 'Attach to task', type: 'select', options: () => this.taskOpts(p), placeholder: '— Project only —' }, preset.taskId || '')}
        ${fieldHTML({ name: 'visibility', label: 'Who can see it', type: 'select', options: [{ value: 'internal', label: 'Internal (team)' }, { value: 'client', label: 'Client-visible (client report)' }] }, 'internal')}
        ${fieldHTML({ name: 'notes', label: 'Notes', type: 'textarea', full: true, rows: 2 }, '')}<p class="muted sm full">Same file name in the same folder = saved as a new version. Max ${Docs.maxMB()} MB per file.</p><p class="err full" data-e></p></form>`,
      foot: html`<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-up>Upload</button>`,
      onMount: (el, m) => {
        const form = el.querySelector('form'); bindFormExtras(form);
        el.querySelector('[data-up]').onclick = async () => {
          const files = Array.from(form.files.files); const e = el.querySelector('[data-e]'); if (!files.length) { e.textContent = 'Choose at least one file.'; return; }
          const lim = Number(PM.d.settings.storageMB) || 0; const add = sum(files, (x) => x.size) / 1048576;
          if (lim && this.usedMB(p) + add > lim) { e.textContent = `Project storage limit is ${lim} MB (used ${this.usedMB(p).toFixed(1)} MB). Remove files or raise the limit in Projects › Setup.`; return; }
          if (typeof License !== 'undefined' && License.allow && !License.allow('storageMB', add)) return;
          if (!(await Docs.checkSizes(files))) return;
          const b = el.querySelector('[data-up]'); b.disabled = true; b.textContent = 'Uploading…';
          const folder = form.folder.value.trim() || 'General'; const cat = Lists.idByName('docCategories', 'Other') || (Lists.all('docCategories')[0] || {}).id || '';
          try {
            let nv = 0, nn = 0;
            for (const f of files) {
              const vid = uid('v'); await Docs.saveBlob(vid, f); const ver = { vid, name: f.name, size: f.size, type: f.type || 'application/octet-stream', at: new Date().toISOString(), by: Auth.user.name, note: form.notes.value.trim() || 'Upload' };
              const ex = this.docs(p).find((d) => d.name === f.name && (d.folder || 'General') === folder);
              if (ex) { Store.commit(() => { ex.versions.push(ver); ex.current = vid; Rec.stamp(ex); }); nv++; }
              else { const r = Rec.stamp({ id: uid('d'), name: f.name, versions: [ver], current: vid, log: [], category: cat, clientId: p.clientId, projectId: p.id, taskId: form.taskId.value, folder, visibility: form.visibility.value, notes: form.notes.value.trim() }, true); Store.commit((s) => { r.code = Store.next('doc'); s.documents.push(r); }); nn++; }
            }
            Auth.audit('create', 'documents', `${p.code}: ${nn} file(s) uploaded, ${nv} new version(s)`, { recordId: p.id });
            PM.notifyMembers(Projects.team(p).map((x) => x.id), `New file(s) in ${p.code}`, files.map((x) => x.name).join(', ').slice(0, 140), '#/projects/' + p.code);
            toast(`${nn} uploaded${nv ? `, ${nv} new version(s)` : ''}`); m.close();
          } catch (err) { e.textContent = 'Upload failed: ' + (err.message || 'storage error'); b.disabled = false; b.textContent = 'Upload'; }
        };
      } });
  },

  /* ---------- Discussion ---------- */
  tabDiscussion(p) {
    const f = vs('pd'); const vis = f.dv || ''; const items = (p.discussion || []).filter((c) => !vis || c.visibility === vis || (c.parentId && vis));
    return html`<div class="grid-31"><div class="card"><div class="row-between wrap"><h3>Discussion</h3><div class="seg">${[['', 'All'], ['internal', 'Internal'], ['client', 'Client-visible']].map(([id, l]) => html`<button type="button" class="btn sm ${vis === id ? 'primary' : 'ghost'}" data-vs-set="pd.dv" data-val="${id}">${l}</button>`)}</div></div>
      ${this.composer('project', p.id, `${p.code} discussion`)}<div data-disc>${this.thread(items.slice().reverse().filter((c) => !c.parentId).concat(items.filter((c) => c.parentId)), { kind: 'project', id: p.id, can: true })}</div></div>
      <div class="card"><h3>How it works</h3><ul class="hl-why"><li>Type <b>@name</b> to notify a team member.</li><li><b>Internal</b> notes stay with the team. <b>Client-visible</b> messages are included in the client report.</li><li>React with emoji, reply in threads, edit or delete your own messages.</li><li>Everyone on the project team is notified of new messages.</li></ul>
        ${p.meetingLink && this.safeUrl(p.meetingLink) ? html`<a class="btn primary block" href="${p.meetingLink}" target="_blank" rel="noopener">${icon('calendar')}<span>Join project meeting</span></a>` : ''}<div class="row-acts" style="margin-top:8px"><a class="btn ghost sm" href="https://meet.google.com/new" target="_blank" rel="noopener">New Google Meet</a><a class="btn ghost sm" href="https://zoom.us/start/videomeeting" target="_blank" rel="noopener">New Zoom</a></div></div></div>`;
  },

  /* ---------- Client tab: proposal, approvals, client report ---------- */
  tabClient(p) {
    const c = DB.client(p.clientId) || {}; const pr = p.proposal || {}; const can = PM.canManage(p);
    const appr = (p.milestones || []).filter((m) => m.approval); const prTone = { accepted: 'green', rejected: 'red', sent: 'blue', draft: 'grey' }[pr.status || 'draft'];
    return html`<div class="note">Clients do not log in to this CRM. Share progress safely with the <b>client report</b> (a single page file with only client-visible information), by email or WhatsApp, and record their approvals here.</div>
      <div class="grid-2"><div class="card"><div class="row-between"><h3>Proposal ${pr.status ? badge(pr.status[0].toUpperCase() + pr.status.slice(1), prTone) : ''}</h3>${can ? btn(pr.text ? 'Edit' : 'Write proposal', 'cp:edit', { id: p.id, cls: 'ghost sm', icon: 'edit' }) : ''}</div>
        ${pr.text ? html`<p class="pre">${pr.text}</p>${kv([['Amount', pr.amount ? money(pr.amount) : ''], ['Valid until', fmtDate(pr.validUntil)], pr.decidedAt ? ['Decision', `${pr.status} on ${fmtDate(pr.decidedAt)}${pr.note ? ' — ' + pr.note : ''}`] : null])}
          <div class="row-acts" style="justify-content:flex-start;margin-top:10px">${btn('Print / PDF', 'cp:print', { id: p.id, cls: 'ghost sm', icon: 'print' })}${can && pr.status !== 'accepted' ? btn('Mark as sent', 'cp:sent', { id: p.id, cls: 'ghost sm' }) : ''}${can && pr.status !== 'accepted' ? btn('Client accepted', 'cp:decide', { id: p.id, cls: 'primary sm', extra: 'data-d="accepted"' }) : ''}${can && pr.status !== 'rejected' && pr.status !== 'accepted' ? btn('Client rejected', 'cp:decide', { id: p.id, cls: 'ghost sm danger-txt', extra: 'data-d="rejected"' }) : ''}</div>` : html`<p class="muted sm">Write the scope, price and terms, print it as PDF for the client and record the acceptance.</p>`}</div>
      <div class="card"><h3>Client approvals</h3>${appr.length ? html`<ul class="list">${appr.map((m) => html`<li class="row-between"><span><b>${m.name}</b><br><small class="muted">${fmtDate(m.due)}${m.approval.note ? ' · ' + m.approval.note : ''}</small></span><span>${badge({ pending: 'Waiting for client', approved: 'Approved', rejected: 'Changes requested' }[m.approval.status] || m.approval.status, { pending: 'amber', approved: 'green', rejected: 'red' }[m.approval.status])} ${can && m.approval.status === 'pending' ? html`${btn('Approved', 'ap:decide', { id: p.id, cls: 'ghost sm', extra: `data-ms="${esc(m.id)}" data-d="approved"` })}${btn('Changes', 'ap:decide', { id: p.id, cls: 'ghost sm', extra: `data-ms="${esc(m.id)}" data-d="rejected"` })}` : ''}</span></li>`)}</ul>` : html`<p class="muted sm">Open the Milestones tab and choose "Ask client approval" on a deliverable.</p>`}</div></div>
      <div class="card"><h3>Share with ${c.name || 'the client'}</h3><div class="row-acts" style="justify-content:flex-start">${btn('Download client report', 'cp:report', { id: p.id, cls: 'primary', icon: 'download' })}${btn('WhatsApp summary', 'cp:wa', { id: p.id, cls: 'wa', icon: 'wa' })}${btn('Email summary', 'cp:mail', { id: p.id, cls: 'ghost', icon: 'mail' })}</div>
        ${kv([['Client contact', [c.name, c.email, c.mobile].filter(Boolean).join(' · ')], ['Payment link', p.paymentLink && this.safeUrl(p.paymentLink) ? html`<a href="${p.paymentLink}" target="_blank" rel="noopener">${p.paymentLink}</a>` : html`<span class="muted">Add one in Edit project (shown in the client report)</span>`], ['Client-visible items', `${Projects.tasks(p).filter((t) => t.clientVisible).length} tasks · ${this.docs(p).filter((d) => d.visibility === 'client').length} files · ${(p.discussion || []).filter((x) => x.visibility === 'client').length} messages`]])}</div>`;
  },
  summaryText(p) {
    const c = DB.client(p.clientId) || {}; const ms = (p.milestones || []).slice().sort((a, b) => (a.due > b.due ? 1 : -1)); const nx = ms.find((m) => !m.done);
    return `Dear ${c.name || 'Client'},\n\nProject update — ${p.name} (${p.code})\nProgress: ${Projects.pct(p)}%\nStatus: ${Projects.statusName(p.status)}\nDeadline: ${fmtDate(p.due)}\n${nx ? `Next milestone: ${nx.name} (${fmtDate(nx.due)})\n` : ''}${ms.filter((m) => m.approval && m.approval.status === 'pending').length ? `Waiting for your approval: ${ms.filter((m) => m.approval && m.approval.status === 'pending').map((m) => m.name).join(', ')}\n` : ''}${(p.updates || [])[0] ? `\n${p.updates[0].text}\n` : ''}\nKind regards,\n${(Store.s.settings.company || {}).name || ''}`;
  },
  clientReport(p) {
    const c = DB.client(p.clientId) || {}; const co = Store.s.settings.company || {}; const acc = Brand.printColor ? Brand.printColor() : '#1d64c8';
    const ms = (p.milestones || []).slice().sort((a, b) => (a.due > b.due ? 1 : -1)); const tasks = Projects.tasks(p).filter((t) => t.clientVisible);
    const ups = (p.updates || []).slice(0, 5); const msgs = (p.discussion || []).filter((x) => x.visibility === 'client'); const files = this.docs(p).filter((d) => d.visibility === 'client');
    const invs = (Store.s.invoices || []).filter((i) => i.projectId === p.id && !['Draft', 'Cancelled'].includes(i.status)); const pr = p.proposal || {};
    const mail = (subj, body) => `mailto:${encodeURIComponent(co.email || '')}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
    const H = (s) => esc(s);
    const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${H(p.name)} — project report</title><style>
      body{font-family:Inter,Segoe UI,Arial,sans-serif;margin:0;background:#f4f5f7;color:#111}main{max-width:860px;margin:0 auto;padding:28px 18px}header{display:flex;justify-content:space-between;gap:16px;align-items:center;border-bottom:4px solid ${H(acc)};padding-bottom:14px}
      h1{margin:16px 0 4px;font-size:24px}h2{font-size:16px;margin:26px 0 10px;color:${H(acc)}}.card{background:#fff;border-radius:12px;padding:16px 18px;margin:12px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}.muted{color:#666;font-size:13px}
      .bar{height:10px;background:#e5e7eb;border-radius:6px;overflow:hidden}.bar i{display:block;height:100%;background:${H(acc)}}table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:8px;border-bottom:1px solid #eee}
      .b{display:inline-block;padding:2px 8px;border-radius:20px;font-size:12px;font-weight:600;background:#eef}.ok{background:#e3f7ee;color:#11734b}.wait{background:#fff4dc;color:#8a5a00}.late{background:#fde8e8;color:#b42318}a.btn{display:inline-block;padding:7px 12px;border-radius:8px;background:${H(acc)};color:#fff;text-decoration:none;font-size:13px;margin:4px 6px 0 0}a.btn.g{background:#fff;color:#333;border:1px solid #ccc}
      .pre{white-space:pre-wrap}footer{margin-top:30px;color:#777;font-size:12px;text-align:center}</style></head><body><main>
      <header><div>${co.logo ? `<img src="${H(co.logo)}" alt="" style="max-height:60px">` : `<b style="font-size:20px">${H(co.name || '')}</b>`}</div><div class="muted" style="text-align:right">${H(co.name || '')}<br>${H([co.phone, co.email].filter(Boolean).join(' · '))}</div></header>
      <h1>${H(p.name)}</h1><div class="muted">${H(p.code)} · Prepared for ${H(c.name || '')} · ${H(fmtDate(today()))}</div>
      <div class="card"><b>Progress: ${Projects.pct(p)}%</b> <span class="muted">· ${H(Projects.statusName(p.status))} · ${H(fmtDate(p.start))} → ${H(fmtDate(p.due))}</span><div class="bar" style="margin-top:8px"><i style="width:${Projects.pct(p)}%"></i></div></div>
      ${ups.length ? `<h2>Latest updates</h2>${ups.map((u) => `<div class="card"><div class="muted">${H(fmtDate(u.at))}</div><p class="pre">${H(u.text)}</p>${u.next ? `<p><b>Next:</b> ${H(u.next)}</p>` : ''}</div>`).join('')}` : ''}
      ${ms.length ? `<h2>Milestones & deliverables</h2><div class="card"><table><tr><th>Deliverable</th><th>Due</th><th>Status</th><th></th></tr>${ms.map((m) => `<tr><td>${H(m.name)}</td><td>${H(fmtDate(m.due))}</td><td><span class="b ${m.done ? 'ok' : Projects.msLate(m) ? 'late' : 'wait'}">${m.done ? 'Done' : 'Planned'}</span>${m.approval ? ` <span class="b ${m.approval.status === 'approved' ? 'ok' : m.approval.status === 'rejected' ? 'late' : 'wait'}">${H({ pending: 'Awaiting your approval', approved: 'Approved', rejected: 'Changes requested' }[m.approval.status] || '')}</span>` : ''}</td><td>${m.approval && m.approval.status === 'pending' ? `<a class="btn" href="${H(mail(`Approved: ${p.name} — ${m.name}`, `I approve the deliverable "${m.name}" for ${p.name} (${p.code}).`))}">Approve</a><a class="btn g" href="${H(mail(`Changes requested: ${p.name} — ${m.name}`, `Please make these changes to "${m.name}" (${p.code}):\n\n`))}">Request changes</a>` : ''}</td></tr>`).join('')}</table></div>` : ''}
      ${tasks.length ? `<h2>Work items</h2><div class="card"><table><tr><th>Task</th><th>Due</th><th>Status</th></tr>${tasks.map((t) => `<tr><td>${H(t.title)}</td><td>${H(fmtDate(t.due))}</td><td>${H(Lists.name('taskStatuses', t.status))}</td></tr>`).join('')}</table></div>` : ''}
      ${pr.text && pr.status !== 'draft' ? `<h2>Proposal</h2><div class="card"><p class="pre">${H(pr.text)}</p>${pr.amount ? `<p><b>Amount:</b> ${H(money(pr.amount))}</p>` : ''}${pr.status === 'sent' ? `<a class="btn" href="${H(mail(`Proposal accepted: ${p.name}`, `We accept the proposal for ${p.name} (${p.code}).`))}">Accept proposal</a><a class="btn g" href="${H(mail(`Proposal: ${p.name}`, 'We have some questions about the proposal:\n\n'))}">Ask a question</a>` : `<span class="b ok">${H(pr.status)}</span>`}</div>` : ''}
      ${typeof PMBill !== 'undefined' ? PMBill.reportHTML(p) : ''}
      ${invs.length ? `<h2>Invoices</h2><div class="card"><table><tr><th>Invoice</th><th>Date</th><th>Total</th><th>Balance</th><th>Status</th></tr>${invs.map((i) => `<tr><td>${H(i.number)}</td><td>${H(fmtDate(i.date))}</td><td>${H(money(DB.invTotal(i).total))}</td><td>${H(money(DB.invBalance(i)))}</td><td>${H(DB.invStatus(i))}</td></tr>`).join('')}</table>${p.paymentLink && this.safeUrl(p.paymentLink) ? `<a class="btn" href="${H(p.paymentLink)}" target="_blank" rel="noopener">Pay online</a>` : ''}${co.bank ? `<p class="muted pre">${H(co.bank)}</p>` : ''}</div>` : ''}
      ${files.length ? `<h2>Shared files</h2><div class="card"><ul>${files.map((d) => `<li>${H(d.name)} <span class="muted">(v${d.versions.length}, ${H(fmtDate(Docs.cur(d).at))})</span></li>`).join('')}</ul><p class="muted">Ask us for any file you need.</p></div>` : ''}
      ${msgs.length ? `<h2>Messages</h2>${msgs.slice(-15).map((m) => `<div class="card"><b>${H(m.by)}</b> <span class="muted">${H(fmtDate(m.at))}</span><p class="pre">${H(m.text)}</p></div>`).join('')}` : ''}
      <p><a class="btn" href="${H(mail(`Re: ${p.name} (${p.code})`, ''))}">Reply to the team</a></p><footer>${H(co.name || '')} · generated ${H(fmtDateTime(new Date().toISOString()))}</footer></main></body></html>`;
    downloadFile(`${p.code}-client-report.html`, page, 'text/html');
    Auth.audit('export', 'projects', `${p.code}: client report downloaded`, { recordId: p.id });
  },
  printProposal(p) {
    const pr = p.proposal || {}; const c = DB.client(p.clientId) || {};
    printHTML(`Proposal ${p.code}`, html`${printHeader('Proposal', `${p.name} · ${fmtDate(today())}`)}<p><b>Prepared for:</b> ${c.name || ''}${c.businessName ? ' — ' + c.businessName : ''}</p><div style="white-space:pre-wrap;font-size:13px;line-height:1.6">${pr.text || ''}</div>
      ${(p.milestones || []).length ? html`<h3>Deliverables</h3><table class="ptbl"><thead><tr><th>Deliverable</th><th>Target date</th><th class="num">Amount</th></tr></thead><tbody>${(p.milestones || []).map((m) => html`<tr><td>${m.name}</td><td>${fmtDate(m.due)}</td><td class="num">${m.amount ? money(m.amount) : ''}</td></tr>`)}</tbody></table>` : ''}
      ${pr.amount ? html`<table class="ptot"><tr class="g"><td>Total</td><td>${money(pr.amount)}</td></tr></table>` : ''}${pr.validUntil ? html`<p>Valid until ${fmtDate(pr.validUntil)}.</p>` : ''}
      <div style="display:flex;justify-content:space-between;margin-top:60px"><div class="p-sign" style="margin:0">For ${(Store.s.settings.company || {}).name || ''}</div><div class="p-sign" style="margin:0">Accepted by client (name, signature, date)</div></div><div class="p-foot">${printFooter()}</div>`);
  },

  /* ---------- timer card + extra finance bits ---------- */
  timerCard(p) {
    const r = PM.running(p); const ts = Projects.tasks(p).filter((t) => !Lists.isDone(t.status));
    return html`<div class="card timer-card ${r ? 'on' : ''}"><div class="row-between wrap"><div class="row-c">${icon('timer')}<b>${r ? html`Timer running <span data-timer="${r.start}">00:00:00</span>` : 'Time tracking'}</b>${r && r.taskId && DB.task(r.taskId) ? html`<small class="muted">on ${DB.task(r.taskId).code}</small>` : ''}</div>
      <div class="row-acts">${r ? btn('Stop & log', 'pm:timerstop', { id: p.id, cls: 'danger sm' }) : html`<select class="inp sm" data-ptimer-task="${p.id}" aria-label="Task for timer"><option value="">Whole project</option>${ts.map((t) => html`<option value="${t.id}">${t.code} ${t.title}</option>`)}</select>${btn('Start timer', 'pm:timer', { id: p.id, cls: 'primary sm', icon: 'timer' })}`}${btn('Timesheet', 'pm:goto', { cls: 'ghost sm', extra: 'data-tab="timesheets"' })}</div></div></div>`;
  },
  currencyCard(p) {
    if (!p.currency || !p.currency.code || !Number(p.currency.rate)) return '';
    const f = Projects.fin(p); const r = Number(p.currency.rate); const c = (n) => `${p.currency.code} ${numFmt.format(Math.round(n * r))}`;
    return html`<div class="card"><h3>In client currency (${p.currency.code})</h3><p class="muted sm">1 ${curCode()} = ${r} ${p.currency.code}</p>${kv([['Contract / billable value', c(f.value)], ['Invoiced', c(f.invoiced)], ['Received', c(f.received)], ['Unbilled', c(f.unbilled)]])}</div>`;
  },
  accountingCSV(p, kind) {
    const invs = (Store.s.invoices || []).filter((i) => i.projectId === p.id && i.status !== 'Cancelled'); const c = DB.client(p.clientId) || {};
    if (!invs.length) { toast('No invoices linked to this project yet', 'warn'); return; }
    const rows = []; let H;
    if (kind === 'xero') { H = ['ContactName', 'InvoiceNumber', 'Reference', 'InvoiceDate', 'DueDate', 'Description', 'Quantity', 'UnitAmount', 'TaxType', 'Currency']; invs.forEach((i) => (i.items || []).forEach((it) => rows.push([c.name || '', i.number, p.code, i.date, i.due, it.desc, it.qty, it.rate, i.taxPct ? 'Tax on Sales' : 'Tax Exempt', curCode()]))); }
    else { H = ['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'Terms', 'Memo', 'Item(Product/Service)', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount']; invs.forEach((i) => (i.items || []).forEach((it) => rows.push([i.number, c.name || '', i.date, i.due, '', p.code + ' ' + p.name, Lists.name('services', it.service) !== '—' ? Lists.name('services', it.service) : 'Services', it.desc, it.qty, it.rate, Math.round(it.qty * it.rate * 100) / 100]))); }
    downloadFile(`${p.code}-${kind}-invoices.csv`, toCSV(H, rows), 'text/csv'); Auth.audit('export', 'projects', `${p.code}: invoices exported for ${kind}`, { recordId: p.id });
  }
};

/* ---------- Wire tabs into the project workspace ---------- */
ProjectDetail.tab_tasks = (p, ctx) => PMV.tabTasks(p, ctx);
ProjectDetail.tab_sprints = (p, ctx) => PMV.tabSprints(p, ctx);
ProjectDetail.tab_gantt = (p, ctx) => PMV.tabGantt(p, ctx);
ProjectDetail.tab_calendar = (p) => PMV.calendar([p], 'pd');
ProjectDetail.tab_team = (p, ctx) => PMV.tabTeam(p, ctx);
ProjectDetail.tab_files = (p) => PMV.tabFiles(p);
ProjectDetail.tab_discussion = (p) => PMV.tabDiscussion(p);
ProjectDetail.tab_client = (p) => PMV.tabClient(p);
const _pmMs = ProjectDetail.tab_milestones; ProjectDetail.tab_milestones = function (p, ctx) { return html`${PMV.phasesCard(p)}${_pmMs.call(this, p, ctx)}`; };
const _pmFin = ProjectDetail.tab_finance; ProjectDetail.tab_finance = function (p, ctx) { return html`${PMV.timerCard(p)}${_pmFin.call(this, p, ctx)}${PMV.currencyCard(p)}${Auth.can('invoices') ? html`<div class="card"><h3>Accounting export</h3><p class="muted sm">Download this project's invoices in a layout QuickBooks Online and Xero can import.</p><div class="row-acts" style="justify-content:flex-start">${btn('QuickBooks CSV', 'pm:acc', { id: p.id, cls: 'ghost sm', icon: 'download', extra: 'data-k="quickbooks"' })}${btn('Xero CSV', 'pm:acc', { id: p.id, cls: 'ghost sm', icon: 'download', extra: 'data-k="xero"' })}</div></div>` : ''}`; };
ProjectDetail.mount = function (root) {
  const tab = vs('pd').tab; const p = DB.projectByCode(vs('pd').code); if (!p) return;
  if (tab === 'tasks' && vs('pd').tmode === 'board') Views.tasks.mount(root, []);
  if (tab === 'gantt') PMV.mountGantt(root, p);
  if (tab === 'calendar') PMV.mountCalendar(root);
  if (tab === 'discussion' || tab === 'tasks') PMV.bindComposer(root);
  $$('[data-timer]', root).forEach((el) => { const st = new Date(el.dataset.timer).getTime(); const tick = () => { if (!document.body.contains(el)) return clearInterval(iv); const s = Math.floor((Date.now() - st) / 1000); el.textContent = `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}`; }; const iv = setInterval(tick, 1000); tick(); });
};

/* ---------- Actions ---------- */
const ptOf = (a) => DB.task(a.dataset.id);
act('pt:new', (a) => { const p = prjOf(a); if (p) PMV.openTask(p); });
act('pt:view', (a, e) => { if (e) e.preventDefault(); const t = ptOf(a); if (!t) return; Modal.closeAll(); PMV.viewTask(t); });
act('pt:edit', (a) => { const t = ptOf(a); const p = t && DB.project(t.projectId); if (p) { Modal.closeAll(); PMV.openTask(p, t); } else if (t) Tasks.open(t); });
act('pt:addsub', (a) => { const t = ptOf(a); const p = t && DB.project(t.projectId); if (p) { Modal.closeAll(); PMV.openTask(p, null, { parentId: t.id, phaseId: t.phaseId || '', sprintId: t.sprintId || '', due: t.due, assignedTo: t.assignedTo }); } });
act('pt:dup', (a) => { const t = ptOf(a); if (t) { const n = PMV.dupTask(t); Modal.closeAll(); PMV.viewTask(n); } });
act('pt:tpl', (a) => { const t = ptOf(a); if (t) PMV.saveTaskTpl(t); });
act('pt:del', (a) => { const t = ptOf(a); if (t) PMV.delTask(t); });
act('pt:sub', (a) => { const t = ptOf(a); const s = t && (t.subtasks || []).find((x) => x.id === a.dataset.sub); if (s) Store.commit(() => { s.done = a.checked; Rec.stamp(t); }); });
act('pt:subdel', (a) => { const t = ptOf(a); if (t) Store.commit(() => { t.subtasks = (t.subtasks || []).filter((x) => x.id !== a.dataset.sub); Rec.stamp(t); }); });
document.addEventListener('submit', (e) => { const f = e.target.closest && e.target.closest('[data-ptv-sub]'); if (!f) return; e.preventDefault(); const t = DB.task(f.dataset.ptvSub); const v = f.text.value.trim(); if (!t || !v) return; Store.commit(() => { t.subtasks = t.subtasks || []; t.subtasks.push({ id: uid('s'), text: v, done: false }); Rec.stamp(t); }); });
/* bulk */
act('pb:sel', (a) => { const s = tstate('ptasks').sel; if (a.checked) s.add(a.dataset.id); else s.delete(a.dataset.id); Router.refresh(); });
act('pb:all', (a) => { const s = tstate('ptasks').sel; $$('[data-act="pb:sel"]').forEach((c) => { if (a.checked) s.add(c.dataset.id); else s.delete(c.dataset.id); }); Router.refresh(); });
act('pb:clear', () => { tstate('ptasks').sel.clear(); Router.refresh(); });
act('pb:status', (a) => { const p = prjOf(a); if (p && a.value) PMV.bulk(p, (ts) => ts.forEach((t) => Tasks.setStatus(t, a.value, true)), `status → ${Lists.name('taskStatuses', a.value)}`); });
act('pb:assign', (a) => { const p = prjOf(a); if (p && a.value) PMV.bulk(p, (ts) => { Store.commit(() => ts.forEach((t) => { t.assignedTo = a.value; Rec.stamp(t); })); ts.forEach((t) => Tasks.notifyAssignee(t, 'Task assigned to you')); }, `assigned to ${DB.memberName(a.value)}`); });
act('pb:priority', (a) => { const p = prjOf(a); if (p && a.value) PMV.bulk(p, (ts) => Store.commit(() => ts.forEach((t) => { t.priority = a.value; Rec.stamp(t); })), 'priority changed'); });
act('pb:sprint', (a) => { const p = prjOf(a); if (p && a.value) PMV.bulk(p, (ts) => Store.commit(() => ts.forEach((t) => { t.sprintId = a.value === '_none' ? '' : a.value; Rec.stamp(t); })), 'moved'); });
act('pb:phase', (a) => { const p = prjOf(a); if (p && a.value) PMV.bulk(p, (ts) => Store.commit(() => ts.forEach((t) => { t.phaseId = a.value === '_none' ? '' : a.value; Rec.stamp(t); })), 'moved to phase'); });
act('pb:dup', (a) => { const p = prjOf(a); if (p) PMV.bulk(p, (ts) => ts.forEach((t) => PMV.dupTask(t)), 'duplicated'); });
act('pb:del', async (a) => { const p = prjOf(a); const n = tstate('ptasks').sel.size; if (!p || !n) return; if (!(await confirmDlg(`Delete ${n} selected task(s)?`, { danger: true, ok: 'Delete' }))) return; const ids = new Set(tstate('ptasks').sel); const gone = Store.s.tasks.filter((t) => ids.has(t.id)); Store.commit((s) => { s.tasks = s.tasks.filter((t) => !ids.has(t.id)); s.tasks.forEach((t) => { if (ids.has(t.parentId)) t.parentId = ''; if ((t.dependsOn || []).some((d) => ids.has(d))) t.dependsOn = t.dependsOn.filter((d) => !ids.has(d)); }); }); tstate('ptasks').sel.clear(); Auth.audit('delete', 'tasks', `Bulk deleted ${gone.length} task(s) in ${p.code}: ${gone.map((t) => t.code).join(', ')}`); toast(`${gone.length} task(s) deleted`, 'ok', { undo: () => Store.commit((s) => { s.tasks.push(...gone); }) }); });
/* sprints */
const spOf = (a) => { const p = prjOf(a); return p && (p.sprints || []).find((s) => s.id === a.dataset.s); };
act('sp:new', (a) => { const p = prjOf(a); if (p) PMV.sprintOpen(p); });
act('sp:edit', (a) => { const p = prjOf(a); const s = spOf(a); if (s) PMV.sprintOpen(p, s); });
act('sp:start', (a) => { const p = prjOf(a); const s = spOf(a); if (!s) return; if ((p.sprints || []).some((x) => x.status === 'active')) { toast('Complete the active sprint first', 'warn'); return; } Store.commit(() => { s.status = 'active'; s.startedAt = today(); if (!s.start || s.start > today()) s.start = today(); Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: sprint "${s.name}" started`, { recordId: p.id }); PM.notifyMembers(Projects.team(p).map((m) => m.id), `Sprint started: ${s.name}`, `${p.code} · until ${fmtDate(s.end)}${s.goal ? ' · ' + s.goal : ''}`, '#/projects/' + p.code); toast('Sprint started'); });
act('sp:complete', (a) => { const p = prjOf(a); const s = spOf(a); if (s) PMV.sprintComplete(p, s); });
act('sp:retro', (a) => { const p = prjOf(a); const s = spOf(a); if (s) PMV.retro(p, s); });
act('sp:del', async (a) => { const p = prjOf(a); const s = spOf(a); if (!s) return; if (!(await confirmDlg(html`Delete <b>${s.name}</b>? Its tasks go back to the backlog.`, { danger: true, ok: 'Delete' }))) return; Store.commit(() => { Projects.tasks(p).forEach((t) => { if (t.sprintId === s.id) t.sprintId = ''; }); p.sprints = p.sprints.filter((x) => x.id !== s.id); Rec.stamp(p); }); });
act('sp:move', (a) => { const t = ptOf(a); if (t && a.value) { Store.commit(() => { t.sprintId = a.value; Rec.stamp(t); }); toast(`${t.code} added to sprint`); } });
act('sp:pts', (a) => { const t = ptOf(a); if (t) Store.commit(() => { t.points = a.value === '' ? '' : Math.max(0, Number(a.value) || 0); Rec.stamp(t); }); });
/* phases */
const phOf = (a) => { const p = prjOf(a); return p && (p.phases || []).find((x) => x.id === a.dataset.ph); };
act('ph:new', (a) => { const p = prjOf(a); if (p) PMV.phaseOpen(p); });
act('ph:edit', (a) => { const p = prjOf(a); const x = phOf(a); if (x) PMV.phaseOpen(p, x); });
act('ph:del', async (a) => { const p = prjOf(a); const x = phOf(a); if (!x) return; if (!(await confirmDlg(html`Delete phase <b>${x.name}</b>? Tasks and milestones stay, without a phase.`, { danger: true, ok: 'Delete' }))) return; Store.commit(() => { Projects.tasks(p).forEach((t) => { if (t.phaseId === x.id) t.phaseId = ''; }); (p.milestones || []).forEach((m) => { if (m.phaseId === x.id) m.phaseId = ''; }); p.phases = p.phases.filter((y) => y.id !== x.id); Rec.stamp(p); }); });
/* team */
act('tm:add', (a) => { const p = prjOf(a); if (!p || !a.value) return; Store.commit(() => { p.members = (p.members || []).concat(a.value); Rec.stamp(p); }); PM.notifyMembers([a.value], 'Added to a project team', `${p.code} · ${p.name}`, '#/projects/' + p.code); toast(`${DB.memberName(a.value)} added`); });
act('tm:rm', (a) => { const p = prjOf(a); if (!p) return; Store.commit(() => { p.members = (p.members || []).filter((x) => x !== a.dataset.m); if (p.roles) delete p.roles[a.dataset.m]; if (p.alloc) delete p.alloc[a.dataset.m]; Rec.stamp(p); }); });
act('tm:role', (a) => { const p = prjOf(a); if (!p) return; Store.commit(() => { p.roles = p.roles || {}; p.roles[a.dataset.m] = a.value; if (!(p.members || []).includes(a.dataset.m)) p.members = (p.members || []).concat(a.dataset.m); Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: ${DB.memberName(a.dataset.m)} is now ${a.value}`, { recordId: p.id }); });
act('tm:alloc', (a) => { const p = prjOf(a); if (!p) return; Store.commit(() => { p.alloc = p.alloc || {}; p.alloc[a.dataset.m] = Math.max(0, Math.min(200, Number(a.value) || 0)); Rec.stamp(p); }); const tot = PM.allocation(a.dataset.m); if (tot > 100) toast(`${DB.memberName(a.dataset.m)} is over-allocated: ${tot}%`, 'warn'); });
/* timer */
act('pm:timer', (a) => { const p = prjOf(a); if (!p) return; const sel = document.querySelector(`[data-ptimer-task="${p.id}"]`); PM.startTimer(p, a.dataset.task || (sel ? sel.value : '')); });
act('pm:timerstop', (a) => { const p = prjOf(a); if (p) PM.stopTimer(p); });
/* files */
const pfOf = (a) => (Store.s.documents || []).find((d) => d.id === a.dataset.id);
act('pf:upload', (a) => { const p = prjOf(a); if (p) PMV.upload(p, { folder: a.dataset.folder, taskId: a.dataset.task }); });
act('pf:preview', (a, e) => { if (e) e.preventDefault(); const d = pfOf(a); if (d) { Modal.closeAll(); Docs.preview(d); } });
act('pf:versions', (a) => { const d = pfOf(a); if (d) Docs.versions(d); });
act('pf:dl', (a) => { const d = pfOf(a); if (d) Docs.download(d); });
act('pf:edit', (a) => { const d = pfOf(a); const p = d && DB.project(d.projectId); if (!p) return; formModal({ title: d.name, size: 'sm', fields: [{ name: 'folder', label: 'Folder', required: true }, { name: 'visibility', label: 'Who can see it', type: 'select', options: [{ value: 'internal', label: 'Internal (team)' }, { value: 'client', label: 'Client-visible' }] }, { name: 'taskId', label: 'Task', type: 'select', options: () => PMV.taskOpts(p), placeholder: '— Project only —' }], values: { folder: d.folder || 'General', visibility: d.visibility || 'internal', taskId: d.taskId || '' }, onSubmit: (v) => { Store.commit(() => { Object.assign(d, v); Rec.stamp(d); }); toast('Saved'); } }); });
act('pf:del', async (a) => { const d = pfOf(a); if (!d) return; if (!(await confirmDlg(html`Delete <b>${d.name}</b> and all its versions?`, { danger: true, ok: 'Delete' }))) return; Rec.remove('documents', d, `File ${d.name}`, 'documents', () => setTimeout(() => { if (!Store.s.documents.includes(d)) d.versions.forEach((v) => { IDB.del('blobs', v.vid).catch(() => {}); if (Cloud.delBlob) Cloud.delBlob(v.vid).catch(() => {}); }); }, 7000)); });
act('pf:folder', async (a) => { const p = prjOf(a); if (!p) return; const n = await promptDlg('New folder', 'Folder name'); if (!n) return; Store.commit(() => { p.folders = [...new Set((p.folders || []).concat(n.trim()))]; }); vs('pd').ff = n.trim(); Router.refresh(); });
act('pf:link', (a) => { const p = prjOf(a); if (!p) return; formModal({ title: 'Add a linked file or repository', size: 'md', fields: [{ name: 'title', label: 'Title', required: true }, { name: 'url', label: 'Link (Google Drive, Dropbox, OneDrive, GitHub…)', type: 'url', required: true }, { name: 'folder', label: 'Folder (optional)' }], onSubmit: (v) => { Store.commit(() => { p.links = (p.links || []).concat({ id: uid('lk'), title: v.title, url: v.url, folder: v.folder, by: Auth.user.name, at: new Date().toISOString() }); Rec.stamp(p); }); toast('Link added'); } }); });
act('pf:unlink', (a) => { const p = prjOf(a); if (p) Store.commit(() => { p.links = (p.links || []).filter((l) => l.id !== a.dataset.l); }); });
/* comments */
const cmFind = (a) => { const arr = PMV.commentArr(a.dataset.kind, a.dataset.id); return arr && { arr, c: arr.list.find((x) => x.id === a.dataset.cm) }; };
act('cm:react', (a) => { const r = cmFind(a); if (!r || !r.c) return; Store.commit(() => { r.c.reactions = r.c.reactions || {}; const l = r.c.reactions[a.dataset.e] || []; const me = Auth.user.id; r.c.reactions[a.dataset.e] = l.includes(me) ? l.filter((x) => x !== me) : l.concat(me); }, { allowRO: true }); });
act('cm:del', async (a) => { const r = cmFind(a); if (!r || !r.c || r.c.userId !== Auth.user.id) return; if (!(await confirmDlg('Delete this comment?', { danger: true, ok: 'Delete' }))) return; Store.commit(() => { const ids = new Set([r.c.id].concat(r.arr.list.filter((x) => x.parentId === r.c.id).map((x) => x.id))); for (let i = r.arr.list.length - 1; i >= 0; i--) if (ids.has(r.arr.list[i].id)) r.arr.list.splice(i, 1); }); });
act('cm:edit', async (a) => { const r = cmFind(a); if (!r || !r.c || r.c.userId !== Auth.user.id) return; const v = await promptDlg('Edit comment', 'Comment', { value: r.c.text }); if (v === null || !v.trim()) return; Store.commit(() => { r.c.text = v.trim(); r.c.edited = true; }); });
act('cm:reply', (a) => { const box = a.closest('.cm-b'); if (!box || box.querySelector('[data-composer]')) return; box.insertAdjacentHTML('beforeend', String(PMV.composer(a.dataset.kind, a.dataset.id, 'reply'))); const f = box.querySelector('[data-composer]'); f.dataset.parent = a.dataset.cm; f.dataset.where = a.dataset.kind === 'task' ? (DB.task(a.dataset.id) || {}).code : `${(DB.project(a.dataset.id) || {}).code} discussion`; f.text.focus(); });
/* client */
act('cp:edit', (a) => { const p = prjOf(a); if (!p) return; const pr = p.proposal || {}; formModal({ title: 'Proposal', size: 'lg', submit: 'Save proposal', fields: [{ name: 'text', label: 'Proposal (scope, approach, timeline, terms)', type: 'textarea', full: true, rows: 10, required: true }, { name: 'amount', label: `Amount (${curCode()})`, type: 'money', min: 0 }, { name: 'validUntil', label: 'Valid until', type: 'date' }], values: Object.assign({ text: pr.text || [p.description, p.goals ? 'Deliverables:\n' + p.goals : ''].filter(Boolean).join('\n\n'), amount: pr.amount || p.budget || '' }, pr), onSubmit: (v) => { Store.commit(() => { p.proposal = Object.assign({ status: 'draft' }, pr, v); Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: proposal saved`, { recordId: p.id }); toast('Proposal saved'); } }); });
act('cp:print', (a) => { const p = prjOf(a); if (p) PMV.printProposal(p); });
act('cp:sent', (a) => { const p = prjOf(a); if (p) { Store.commit(() => { p.proposal.status = 'sent'; p.proposal.sentAt = today(); }); toast('Proposal marked as sent'); } });
act('cp:decide', (a) => { const p = prjOf(a); if (!p) return; const d = a.dataset.d; formModal({ title: d === 'accepted' ? 'Client accepted the proposal' : 'Client rejected the proposal', size: 'sm', fields: [{ name: 'note', label: 'Note (who, how)', type: 'textarea', full: true, rows: 2 }, d === 'accepted' ? { name: 'apply', label: 'Set project budget to the proposal amount and start the project', type: 'checkbox' } : null].filter(Boolean), values: { apply: true }, onSubmit: (v) => { Store.commit(() => { Object.assign(p.proposal, { status: d, decidedAt: today(), note: v.note }); if (v.apply) { if (p.proposal.amount) p.budget = p.proposal.amount; const ip = Lists.idByName('projectStatuses', 'In Progress'); if (ip && Projects.kind(p.status) === 'open') { const was = p.status; p.status = ip; Projects.onStatus(p, was); } } Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: proposal ${d}`, { recordId: p.id }); PM.notifyMembers([p.managerId], `Proposal ${d}: ${p.name}`, v.note || '', '#/projects/' + p.code); toast(`Proposal ${d}`); } }); });
act('ap:ask', (a) => { const p = prjOf(a); const m = p && (p.milestones || []).find((x) => x.id === a.dataset.ms); if (!m) return; Store.commit(() => { m.approval = { status: 'pending', at: new Date().toISOString(), by: Auth.user.name }; Rec.stamp(p); }); toast('Marked as waiting for client approval (shown in the client report)'); });
act('ap:decide', (a) => { const p = prjOf(a); const m = p && (p.milestones || []).find((x) => x.id === a.dataset.ms); if (!m) return; formModal({ title: `${a.dataset.d === 'approved' ? 'Approved' : 'Changes requested'}: ${m.name}`, size: 'sm', fields: [{ name: 'note', label: 'Client feedback / how it was received', type: 'textarea', full: true, rows: 3 }], onSubmit: (v) => { Store.commit(() => { m.approval = Object.assign({}, m.approval, { status: a.dataset.d, decidedAt: new Date().toISOString(), note: v.note, recordedBy: Auth.user.name }); if (a.dataset.d === 'approved' && !m.done) { m.done = true; m.doneAt = today(); } Rec.stamp(p); }); Auth.audit('edit', 'projects', `${p.code}: client ${a.dataset.d} "${m.name}"`, { recordId: p.id }); PM.notifyMembers([p.managerId, m.ownerId], `Client ${a.dataset.d === 'approved' ? 'approved' : 'requested changes on'} ${m.name}`, v.note || p.name, '#/projects/' + p.code); toast('Saved'); } }); });
act('cp:report', (a) => { const p = prjOf(a); if (p) PMV.clientReport(p); });
act('cp:wa', (a) => { const p = prjOf(a); if (!p) return; const c = DB.client(p.clientId) || {}; const num = String(c.mobile || '').replace(/\D/g, ''); window.open(`https://wa.me/${num}?text=${encodeURIComponent(PMV.summaryText(p))}`, '_blank', 'noopener'); });
act('cp:mail', (a) => { const p = prjOf(a); if (!p) return; const c = DB.client(p.clientId) || {}; location.href = `mailto:${encodeURIComponent(c.email || '')}?subject=${encodeURIComponent(`Project update: ${p.name}`)}&body=${encodeURIComponent(PMV.summaryText(p))}`; });
/* misc */
act('pm:acc', (a) => { const p = prjOf(a); if (p) PMV.accountingCSV(p, a.dataset.k); });
act('pg:print', () => { const g = document.querySelector('.gantt'); if (g) printHTML('Gantt chart', html`${printHeader('Gantt chart', vs('pd').code || '')}${raw(g.outerHTML)}<div class="p-foot">${printFooter()}</div>`); });
act('pm:ics', (a) => { const key = a.dataset.key; const ps = key === 'pd' ? [DB.projectByCode(vs('pd').code)].filter(Boolean) : Views.projects.filtered(); downloadFile(`project-calendar-${today()}.ics`, PM.ics(PMV.events(ps).map((e) => ({ id: e.id, date: e.date, title: e.code ? `${e.code} ${e.title}` : e.title, desc: e.desc })), 'Projects'), 'text/calendar'); toast('Calendar file downloaded: import it in Google Calendar (Settings › Import), Outlook or Apple Calendar'); });
act('pm:texport', (a) => { const p = prjOf(a); if (!p) return; const H = ['Code', 'Title', 'Parent', 'Status', 'Priority', 'Assignee', 'Also assigned', 'Start', 'Due', 'Estimate h', 'Logged h', 'Story points', 'Sprint', 'Phase', 'Depends on', 'Checklist', 'Description']; const R = PM.tree(Projects.tasks(p)).map(({ t }) => [t.code, t.title, t.parentId ? (DB.task(t.parentId) || {}).code : '', Lists.name('taskStatuses', t.status), Lists.name('priorities', t.priority), DB.memberName(t.assignedTo), (t.assignees || []).map((x) => DB.memberName(x)).join('; '), t.start, t.due, t.estHours || '', PM.logged(t).toFixed(2), t.points || '', PMV.sprintName(p, t.sprintId), PMV.phaseName(p, t.phaseId), PM.deps(t).map((d) => d.code).join('; '), (t.subtasks || []).map((s) => (s.done ? '[x] ' : '[ ] ') + s.text).join(' | '), t.description || '']); downloadFile(`${p.code}-tasks.csv`, toCSV(H, R), 'text/csv'); Auth.audit('export', 'projects', `${p.code}: ${R.length} tasks exported`); });
act('pm:goto', (a) => { vs('projects', { tab: 'cards' }).tab = a.dataset.tab; Modal.closeAll(); if (location.hash === '#/projects') Router.refresh(); else location.hash = '#/projects'; });
