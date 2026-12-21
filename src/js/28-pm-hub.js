/* ==========================================================================
   28-pm-hub.js — Projects hub screens (tabs on the Projects page)
   Executive dashboard, calendar, timesheets, resources (capacity, skills,
   leave, utilisation), goals & OKRs, portfolios, report builder, and
   Setup (automations, custom fields, task templates, alerts, webhooks,
   import from Excel / CSV / Trello / Asana / Jira, JSON export).
   ========================================================================== */

const PM_HUB_TABS = [['dashboard', 'Dashboard'], ['cards', 'Cards'], ['table', 'Table'], ['board', 'Board'], ['timeline', 'Timeline'], ['calendar', 'Calendar'], ['workload', 'Workload'], ['timesheets', 'Timesheets'], ['resources', 'Resources'], ['goals', 'Goals & OKRs'], ['portfolios', 'Portfolios'], ['reports', 'Reports'], ['setup', 'Setup']];
const PM_FILTER_TABS = ['cards', 'table', 'board', 'timeline', 'calendar'];

const PMHub = {
  open() { return Projects.visible().filter((p) => Projects.isOpen(p)); },
  allTasks(ps) { const ids = new Set(ps.map((p) => p.id)); return Store.s.tasks.filter((t) => ids.has(t.projectId)); },
  /* All time entries across visible projects (project log + task logs). */
  entries(ps = Projects.visible()) { return [].concat(...ps.map((p) => Projects.timeEntries(p).map((e) => Object.assign({ p }, e)))); },

  /* ---------- Executive dashboard ---------- */
  tab_dashboard() {
    const live = Projects.visible().filter((p) => !p.archived); const open = live.filter((p) => Projects.isOpen(p)); const tasks = this.allTasks(live);
    const hs = groupBy(open, (p) => Projects.health(p).key); const canMoney = Auth.can('invoices'); const fins = canMoney ? open.map((p) => ({ p, f: Projects.fin(p) })) : [];
    const done = tasks.filter((t) => Lists.isDone(t.status)); const rate = tasks.length ? Math.round(done.length / tasks.length * 100) : 0;
    const onTime = done.filter((t) => t.completedAt && t.due && t.completedAt <= t.due).length; const late = tasks.filter((t) => DB.isOverdue(t));
        const ms = [].concat(...open.map((p) => (p.milestones || []).filter((m) => !m.done).map((m) => ({ p, m })))).sort((a, b) => (a.m.due > b.m.due ? 1 : -1)).slice(0, 8);
    const risks = [].concat(...open.map((p) => (p.risks || []).filter((r) => r.status !== 'Closed').map((r) => ({ p, r })))).sort((a, b) => Projects.sev(b.r) - Projects.sev(a.r)).slice(0, 6);
    const team = Auth.team().map((m) => { const mt = tasks.filter((t) => PM.isFor(t, m.id)); const d = mt.filter((t) => Lists.isDone(t.status) && t.completedAt >= addDays(today(), -30)); return { m, open: mt.filter((t) => !Lists.isDone(t.status)).length, done: d.length, late: mt.filter((t) => DB.isOverdue(t)).length }; }).filter((x) => x.open || x.done).sort((a, b) => b.done - a.done).slice(0, 8);
    return html`<div class="kpis">
        <div class="kpi"><small>Active projects</small><b>${open.length}</b><em>${live.filter((p) => Projects.kind(p.status) === 'done').length} completed</em></div>
        <div class="kpi"><small>Task completion</small><b>${rate}%</b><em>${done.length}/${tasks.length} tasks</em></div>
        <div class="kpi"><small>On-time delivery</small><b>${done.length ? Math.round(onTime / done.length * 100) : 0}%</b><em>done before due date</em></div>
        <div class="kpi ${late.length ? 'warn' : ''}"><small>Overdue tasks</small><b>${late.length}</b></div>
        ${canMoney ? html`<div class="kpi"><small>Budget vs actual</small><b>${moneyShort(sum(fins, (x) => x.f.spent))}</b><em>of ${moneyShort(sum(fins, (x) => x.f.budget))} budget</em></div><div class="kpi"><small>Unbilled</small><b>${moneyShort(sum(fins, (x) => x.f.unbilled))}</b><em>${moneyShort(sum(fins, (x) => x.f.received))} received</em></div>` : ''}
      </div>
      ${(() => { const hp = live.filter((p) => ['open', 'hold'].includes(Projects.kind(p.status))); const n = Math.min(5, hp.length); /* chart height follows the health list so both cards end level (no gap) */ return html`<div class="pmd-row">${this.healthCard(hp)}${this.weekCard(done, tasks, Math.max(240, Math.min(460, 400 - 58 * (5 - n) + (hp.length > 5 ? 34 : 0))))}</div>`; })()}
      ${this.statusStrip(live, canMoney)}
      ${canMoney && fins.length ? html`<div class="card"><h3>Budget vs actual (active projects)</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Project</th><th class="num">Budget</th><th class="num">Spent</th><th>Used</th><th class="num">Invoiced</th><th class="num">Margin</th></tr></thead><tbody>${fins.filter((x) => x.f.budget || x.f.spent).sort((a, b) => b.f.budgetPct - a.f.budgetPct).map(({ p, f }) => html`<tr><td><a href="#/projects/${p.code}">${p.code} ${p.name}</a></td><td class="num">${money(f.budget)}</td><td class="num ${f.budget && f.spent > f.budget ? 'late-txt' : ''}">${money(f.spent)}</td><td style="min-width:130px"><div class="tbl-prog">${progress(f.budgetPct, f.budgetPct > 100 ? 'red' : f.budgetPct > 85 ? 'amber' : 'green')}<small>${Math.round(f.budgetPct)}%</small></div></td><td class="num">${money(f.invoiced)}</td><td class="num ${f.margin < 0 ? 'late-txt' : ''}">${money(f.margin)}</td></tr>`)}</tbody></table></div></div>` : ''}
      <div class="grid-3"><div class="card"><h3>Upcoming milestones</h3>${ms.length ? html`<ul class="ms-list">${ms.map(({ p, m }) => html`<li class="${Projects.msLate(m) ? 'late' : ''}"><i class="ms-dia"></i><div><a href="#/projects/${p.code}"><b>${m.name}</b></a><small class="muted">${p.code} · ${fmtDate(m.due)}</small></div></li>`)}</ul>` : html`<p class="muted sm">No open milestones.</p>`}</div>
        <div class="card"><h3>Top risks</h3>${risks.length ? html`<ul class="list sm">${risks.map(({ p, r }) => html`<li class="row-between"><span><a href="#/projects/${p.code}">${r.title}</a><br><small class="muted">${p.code} · ${r.type}</small></span>${Projects.sevBadge(r)}</li>`)}</ul>` : html`<p class="muted sm">No open risks.</p>`}</div>
        <div class="card"><h3>Team performance (30 days)</h3>${team.length ? html`<table class="tbl sm"><thead><tr><th>Member</th><th class="num">Done</th><th class="num">Open</th><th class="num">Late</th></tr></thead><tbody>${team.map((x) => html`<tr><td>${x.m.name}</td><td class="num">${x.done}</td><td class="num">${x.open}</td><td class="num ${x.late ? 'late-txt' : ''}">${x.late}</td></tr>`)}</tbody></table>` : html`<p class="muted sm">No assigned project tasks yet.</p>`}</div></div>`;
  },

  /* ---------- Dashboard: portfolio health (score gauge, distribution, projects needing attention) ---------- */
  healthCard(open) {
    const rows = open.map((p) => ({ p, h: Projects.health(p), pct: Projects.pct(p) }));
    const act = rows.filter((r) => r.h.key !== 'hold'); const W = { on: 100, risk: 55, off: 15 };
    const score = act.length ? Math.round(sum(act, (r) => W[r.h.key] ?? 60) / act.length) : null;
    const band = score === null ? { t: 'No active projects', c: 'var(--muted)' } : score >= 80 ? { t: 'Healthy', c: PRJ_HEALTH.on.color } : score >= 55 ? { t: 'Needs attention', c: PRJ_HEALTH.risk.color } : { t: 'Critical', c: PRJ_HEALTH.off.color };
    const R = 74, C = Math.PI * R; const frac = score === null ? 0 : score / 100;
    const gauge = `<svg viewBox="0 0 190 112" class="pmd-gauge" role="img" aria-label="Portfolio health score ${score ?? 0} of 100"><path d="M21,100 A${R},${R} 0 0 1 169,100" class="g-track"/>${frac > 0 ? `<path d="M21,100 A${R},${R} 0 0 1 169,100" class="g-val" style="stroke:${band.c};stroke-dasharray:${(C * frac).toFixed(1)} ${C.toFixed(1)}"/>` : ''}<text x="95" y="86" text-anchor="middle" class="g-num">${score === null ? '—' : score}</text><text x="95" y="106" text-anchor="middle" class="g-sub">of 100</text></svg>`;
    const keys = ['on', 'risk', 'off', 'hold']; const cnt = (k) => rows.filter((r) => r.h.key === k).length; const tot = rows.length || 1;
    const order = { off: 0, risk: 1, on: 2, hold: 3 };
    const list = rows.slice().sort((x, y) => (order[x.h.key] - order[y.h.key]) || (x.pct - y.pct)).slice(0, 5);
    const due = (p) => { if (!p.due) return html`<span class="muted">No deadline</span>`; const d = daysBetween(today(), p.due); return d < 0 ? html`<span class="late-txt">${-d} day${d === -1 ? '' : 's'} late</span>` : d === 0 ? html`<span class="warn-txt">Due today</span>` : html`<span class="muted">${d} day${d === 1 ? '' : 's'} left</span>`; };
    return html`<div class="card pmd-card pmd-health"><div class="card-h"><h3>Portfolio health</h3><small class="muted">${open.length} active project${open.length === 1 ? '' : 's'}</small></div>
      <div class="pmd-h-top"><div class="pmd-g-wrap">${raw(gauge)}<span class="pmd-band" style="--bc:${band.c}">${band.t}</span></div>
        <div class="pmd-dist"><div class="pmd-seg" role="img" aria-label="Health distribution">${keys.map((k) => cnt(k) ? html`<i class="hit" style="flex:${cnt(k)};background:${PRJ_HEALTH[k].color}" data-tip="${PRJ_HEALTH[k].label}: ${cnt(k)}"></i>` : '')}${rows.length ? '' : html`<i style="flex:1;background:var(--line)"></i>`}</div>
          <div class="pmd-legend">${keys.map((k) => html`<button type="button" class="pmd-lg" data-act="pmd:health" data-k="${k}"><i style="background:${PRJ_HEALTH[k].color}"></i><span>${PRJ_HEALTH[k].label}</span><b>${cnt(k)}</b><small>${Math.round(cnt(k) / tot * 100)}%</small></button>`)}</div></div></div>
      ${list.length ? html`<div class="pmd-plist"><div class="pmd-ph"><span>Project</span><span>Progress</span><span>Deadline</span></div>${list.map(({ p, h, pct }) => html`<a class="pmd-p" href="#/projects/${p.code}"><span class="pmd-pn"><i style="background:${PRJ_HEALTH[h.key].color}" title="${PRJ_HEALTH[h.key].label}"></i><span><b>${p.name}</b><small class="muted">${p.code}${h.reasons.length ? ' · ' + h.reasons[0] : h.key === 'on' ? ' · On schedule' : ''}</small></span></span><span class="pmd-pp"><span class="pmd-bar"><em style="width:${pct}%;background:${PRJ_HEALTH[h.key].color}"></em></span><b>${pct}%</b></span><span class="pmd-pd">${due(p)}</span></a>`)}</div>
        ${rows.length > list.length ? html`<button type="button" class="link-btn pmd-more" data-act="pmd:health" data-k="">View all ${rows.length} projects →</button>` : ''}` : html`<p class="muted sm">No active projects yet.</p>`}</div>`;
  },
  /* ---------- Dashboard: tasks completed per week (area chart like the main dashboard) ---------- */
  weekCard(done, tasks, chartH = 320) {
    const N = 12; const weeks = [];
    for (let i = N - 1; i >= 0; i--) { const end = addDays(today(), -i * 7); const st = addDays(end, -6); const v = done.filter((t) => t.completedAt && t.completedAt.slice(0, 10) >= st && t.completedAt.slice(0, 10) <= end).length; weeks.push({ label: `${+st.slice(8)} ${MONTHS[+st.slice(5, 7) - 1]}`, value: v, tip: `Week of ${fmtDate(st)}: ${v} task${v === 1 ? '' : 's'} completed` }); }
    const last4 = sum(weeks.slice(-4), (w) => w.value), prev4 = sum(weeks.slice(-8, -4), (w) => w.value); const tr = prev4 ? Math.round((last4 - prev4) / prev4 * 100) : (last4 ? 100 : 0);
    const total = sum(weeks, (w) => w.value); const openT = tasks.filter((t) => !Lists.isDone(t.status)).length;
    return html`<div class="card pmd-card pmd-week"><div class="card-h"><h3>Tasks completed per week</h3><small class="muted">${weeks[0].label} – ${weeks[N - 1].label}</small></div>
      <div class="pmd-stats"><div><small>This week</small><b>${weeks[N - 1].value}</b></div><div><small>Last 4 weeks</small><b>${last4}</b>${last4 || prev4 ? html`<span class="pmd-tr ${tr >= 0 ? 'up' : 'down'}">${tr >= 0 ? '▲' : '▼'} ${Math.abs(tr)}%</span>` : ''}</div><div><small>Avg / week</small><b>${(total / N).toFixed(1)}</b></div><div><small>Still open</small><b>${openT}</b></div></div>
      <div class="pmd-chart">${Charts.bars(weeks, { h: chartH, type: 'area' })}</div></div>`;
  },
  /* ---------- Dashboard: status pipeline (full width, no empty gap) ---------- */
  statusStrip(live, canMoney) {
    const st = Lists.all('projectStatuses').map((s) => { const ps = live.filter((p) => p.status === s.id); return { s, n: ps.length, val: sum(ps, (p) => Number(p.budget) || 0) }; });
    const used = st.filter((x) => x.n); const tot = sum(used, (x) => x.n) || 1;
    return html`<div class="card pmd-pipe"><div class="card-h"><h3>Project pipeline</h3><small class="muted">${live.length} project${live.length === 1 ? '' : 's'} by status${canMoney ? ` · ${moneyShort(sum(used, (x) => x.val))} total value` : ''}</small></div>
      <div class="pmd-seg lg">${used.length ? used.map((x) => html`<i class="hit" style="flex:${x.n};background:${x.s.color || 'var(--theme-color, var(--brand))'}" data-tip="${x.s.name}: ${x.n}"></i>`) : html`<i style="flex:1;background:var(--line)"></i>`}</div>
      <div class="pmd-tiles">${st.map((x) => html`<button type="button" class="pmd-tile ${x.n ? '' : 'zero'}" data-act="pmd:status" data-id="${x.s.id}" style="--sc:${x.s.color || 'var(--theme-color, var(--brand))'}"><span class="pmd-tn"><i></i>${x.s.name}</span><b>${x.n}</b><small>${Math.round(x.n / tot * 100)}%${canMoney && x.val ? ' · ' + moneyShort(x.val) : ''}</small></button>`)}</div></div>`;
  },

  /* ---------- Timesheets ---------- */
  tab_timesheets() {
    const f = vs('ts', { per: 'week', off: 0 }); const per = f.per; const off = Number(f.off) || 0;
    let from, to;
    if (per === 'month') { from = monthKey(addMonths(today(), off)) + '-01'; to = addDays(addMonths(from, 1), -1); }
    else { const d = new Date(today() + 'T00:00:00'); const dow = (d.getDay() + 6) % 7; from = addDays(today(), -dow + off * 7); to = addDays(from, 6); }
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const mine = Auth.assignedOnly() ? Auth.memberId() : '';
    const all = this.entries().filter((e) => e.date >= from && e.date <= to && (!mine || e.memberId === mine) && (!f.m || e.memberId === f.m) && (!f.p || e.p.id === f.p) && (f.bill !== 'bill' || e.billable) && (f.bill !== 'non' || !e.billable));
    const ppl = [...new Set(all.map((e) => e.memberId || ''))];
    const H = (m) => (m / 60);
    const rows = ppl.map((mid) => { const es = all.filter((e) => (e.memberId || '') === mid); const cap = mid ? PM.dayHours(mid) : 8; const per_ = days.map((d) => H(sum(es.filter((e) => e.date === d), (e) => e.min))); const tot = sum(per_, (x) => x); const expected = days.filter((d) => ![0, 6].includes(new Date(d + 'T00:00:00').getDay()) && !(mid && PM.isOff(mid, d))).length * cap; return { mid, name: mid ? DB.memberName(mid) : 'Unassigned', per: per_, tot, bill: H(sum(es.filter((e) => e.billable), (e) => e.min)), ot: Math.max(0, tot - expected), otDays: per_.filter((h) => h > cap).length, expected }; });
    const totals = days.map((_, i) => sum(rows, (r) => r.per[i]));
    const label = per === 'month' ? `${MONTHS[+from.slice(5, 7) - 1]} ${from.slice(0, 4)}` : `${fmtDate(from)} – ${fmtDate(to)}`;
    const byProj = groupBy(all, (e) => e.p.code);
    return html`<div class="card"><div class="cal-h">${btn('‹', 'nav', { cls: 'ghost sm', extra: `data-vs-set="ts.off" data-val="${off - 1}"` })}<h3>${label}</h3>${btn('›', 'nav', { cls: 'ghost sm', extra: `data-vs-set="ts.off" data-val="${off + 1}"` })}${off ? btn('Current', 'nav', { cls: 'ghost sm', extra: 'data-vs-set="ts.off" data-val="0"' }) : ''}
        <div class="seg">${[['week', 'Week'], ['month', 'Month']].map(([id, l]) => html`<button type="button" class="btn sm ${per === id ? 'primary' : 'ghost'}" data-vs-set="ts.per" data-val="${id}">${l}</button>`)}</div><span class="grow"></span>
        ${mine ? '' : fSelect('ts.m', 'Everyone', memberOpts())}${fSelect('ts.p', 'All projects', Projects.projectOpts())}${fSelect('ts.bill', 'Billable + non-billable', [{ value: 'bill', label: 'Billable only' }, { value: 'non', label: 'Non-billable only' }])}
        ${btn('Add entry', 'ts:add', { cls: 'primary sm', icon: 'plus' })}${btn('CSV', 'ts:exp', { cls: 'ghost sm', icon: 'download', extra: 'data-k="csv"' })}${btn('Excel', 'ts:exp', { cls: 'ghost sm', icon: 'download', extra: 'data-k="xls"' })}${btn('PDF', 'ts:exp', { cls: 'ghost sm', icon: 'print', extra: 'data-k="pdf"' })}</div>
      <div class="kpis sm4"><div class="kpi"><small>Total hours</small><b>${sum(rows, (r) => r.tot).toFixed(1)}</b></div><div class="kpi"><small>Billable</small><b>${sum(rows, (r) => r.bill).toFixed(1)}</b><em>${sum(rows, (r) => r.tot) ? Math.round(sum(rows, (r) => r.bill) / sum(rows, (r) => r.tot) * 100) : 0}%</em></div><div class="kpi"><small>Non-billable</small><b>${(sum(rows, (r) => r.tot) - sum(rows, (r) => r.bill)).toFixed(1)}</b></div><div class="kpi ${sum(rows, (r) => r.ot) ? 'amber' : ''}"><small>Overtime</small><b>${sum(rows, (r) => r.ot).toFixed(1)}</b><em>hours above capacity</em></div></div>
      ${rows.length ? html`<div class="tbl-wrap"><table class="tbl ts-grid"><thead><tr><th>Member</th>${days.map((d) => html`<th class="num ${[0, 6].includes(new Date(d + 'T00:00:00').getDay()) ? 'wkend' : ''}">${per === 'week' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(new Date(d + 'T00:00:00').getDay() + 6) % 7] + ' ' : ''}${+d.slice(8)}</th>`)}<th class="num">Total</th><th class="num">Billable</th><th class="num">Overtime</th></tr></thead><tbody>
        ${rows.map((r) => html`<tr><td class="nowrap"><b>${r.name}</b></td>${r.per.map((h, i) => html`<td class="num ${r.mid && h > PM.dayHours(r.mid) ? 'late-txt' : ''} ${r.mid && PM.isOff(r.mid, days[i]) ? 'off-day' : ''}">${h ? h.toFixed(1) : ''}</td>`)}<td class="num"><b>${r.tot.toFixed(1)}</b><br><small class="muted">of ${r.expected.toFixed(0)}</small></td><td class="num">${r.bill.toFixed(1)}</td><td class="num ${r.ot ? 'late-txt' : ''}">${r.ot ? r.ot.toFixed(1) : ''}</td></tr>`)}
        <tr class="tot"><td>Total</td>${totals.map((h) => html`<td class="num">${h ? h.toFixed(1) : ''}</td>`)}<td class="num"><b>${sum(rows, (r) => r.tot).toFixed(1)}</b></td><td class="num">${sum(rows, (r) => r.bill).toFixed(1)}</td><td class="num">${sum(rows, (r) => r.ot).toFixed(1)}</td></tr></tbody></table></div>` : emptyState('No time logged in this period', 'Log time on a project, use the timer, or add an entry here.')}</div>
      ${Object.keys(byProj).length ? html`<div class="grid-2"><div class="card"><h3>Hours by project</h3>${Charts.hbars(Object.entries(byProj).map(([k, v]) => ({ label: k + ' ' + v[0].p.name, value: Math.round(sum(v, (e) => e.min) / 6) / 10 })).sort((a, b) => b.value - a.value), { fmt: (v) => v + ' h' })}</div>
        <div class="card"><h3>Entries</h3><div class="tbl-wrap" style="max-height:340px"><table class="tbl sm"><thead><tr><th>Date</th><th>Who</th><th>Project</th><th>Work</th><th class="num">h</th></tr></thead><tbody>${all.slice(0, 200).map((e) => html`<tr><td class="nowrap">${fmtDate(e.date)}</td><td>${e.who}</td><td><a href="#/projects/${e.p.code}">${e.p.code}</a></td><td>${e.task ? e.task.code + ' ' : ''}${e.note || ''}${e.billable ? '' : html` ${badge('Non-billable', 'grey')}`}</td><td class="num">${(e.min / 60).toFixed(2)}</td></tr>`)}</tbody></table></div></div></div>` : ''}`;
  },
  tsData() {
    const f = vs('ts'); const per = f.per || 'week'; const off = Number(f.off) || 0; let from, to;
    if (per === 'month') { from = monthKey(addMonths(today(), off)) + '-01'; to = addDays(addMonths(from, 1), -1); } else { const dow = (new Date(today() + 'T00:00:00').getDay() + 6) % 7; from = addDays(today(), -dow + off * 7); to = addDays(from, 6); }
    const mine = Auth.assignedOnly() ? Auth.memberId() : '';
    const rows = this.entries().filter((e) => e.date >= from && e.date <= to && (!mine || e.memberId === mine) && (!f.m || e.memberId === f.m) && (!f.p || e.p.id === f.p)).sort((a, b) => (a.date > b.date ? 1 : -1));
    return { from, to, H: ['Date', 'Member', 'Project', 'Task', 'Work', 'Hours', 'Billable'], R: rows.map((e) => [e.date, e.who, `${e.p.code} ${e.p.name}`, e.task ? e.task.code : '', e.note || '', (e.min / 60).toFixed(2), e.billable ? 'Yes' : 'No']) };
  },

  /* ---------- Resources ---------- */
  tab_resources() {
    const team = Auth.team(); const can = Auth.can('projects', 'edit') && !Auth.assignedOnly(); const since = addDays(today(), -28);
    const ents = this.entries(Projects.all());
    const days = []; for (let i = 0; i < 28; i++) days.push(addDays(today(), i));
    const rows = team.map((m) => { const r = PM.res(m.id); const hrs = sum(ents.filter((e) => e.memberId === m.id && e.date >= since), (e) => e.min) / 60; const cap4 = (Number(r.hoursWeek) || 40) * 4; return { m, r, hrs, util: cap4 ? Math.round(hrs / cap4 * 100) : 0, alloc: PM.allocation(m.id), load: PM.openLoad(m.id), warn: PM.overloaded(m.id) }; });
    const skills = PM.skills();
    return html`<div class="kpis sm4"><div class="kpi"><small>People</small><b>${team.length}</b></div><div class="kpi ${rows.filter((r) => r.alloc > 100).length ? 'warn' : ''}"><small>Over-allocated</small><b>${rows.filter((r) => r.alloc > 100).length}</b><em>above 100% across projects</em></div><div class="kpi"><small>Avg. utilisation (4 wks)</small><b>${rows.length ? Math.round(sum(rows, (r) => r.util) / rows.length) : 0}%</b><em>logged ÷ capacity</em></div><div class="kpi"><small>On leave today</small><b>${rows.filter((r) => PM.isOff(r.m.id, today())).length}</b></div></div>
      <div class="card p0"><div class="pad row-between"><h3>Capacity, skills & allocation</h3><small class="muted">Allocation = % of time planned on each project (set in the project's Team tab)</small></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Member</th><th class="num">Hours / week</th><th>Skills</th><th>Allocation</th><th>Utilisation (4 wks)</th><th class="num">Open tasks</th><th>Warnings</th><th></th></tr></thead><tbody>
        ${rows.map((x) => html`<tr><td><span class="row-c">${avatar(x.m.name, x.m.photo, 28)} <b>${x.m.name}</b></span></td><td class="num">${x.r.hoursWeek}</td><td>${(x.r.skills || []).map((s) => badge(s, 'grey'))}</td>
          <td style="min-width:140px"><div class="tbl-prog">${progress(Math.min(100, x.alloc), x.alloc > 100 ? 'red' : x.alloc > 85 ? 'amber' : 'green')}<small>${x.alloc}%</small></div><small class="muted">${Projects.all().filter((p) => (p.alloc || {})[x.m.id] && Projects.isOpen(p)).map((p) => `${p.code} ${p.alloc[x.m.id]}%`).join(' · ')}</small></td>
          <td style="min-width:130px"><div class="tbl-prog">${progress(Math.min(100, x.util), x.util > 100 ? 'red' : 'blue')}<small>${x.util}%</small></div><small class="muted">${x.hrs.toFixed(1)} h</small></td><td class="num">${x.load}</td><td>${x.warn.length ? html`<small class="late-txt">⚠ ${x.warn.join(', ')}</small>` : html`<small class="muted">—</small>`}</td>
          <td class="act">${can || x.m.id === Auth.memberId() ? btn('', 'rs:edit', { id: x.m.id, icon: 'edit', cls: 'icon-btn sm', title: 'Capacity, skills & leave' }) : ''}</td></tr>`)}</tbody></table></div></div>
      <div class="card"><div class="row-between"><h3>Availability (next 4 weeks)</h3><small class="muted"><i class="lg off"></i> leave / time off · <i class="lg due"></i> tasks due</small></div><div class="tbl-wrap"><table class="tbl avail"><thead><tr><th>Member</th>${days.map((d) => html`<th class="${[0, 6].includes(new Date(d + 'T00:00:00').getDay()) ? 'wkend' : ''}">${+d.slice(8)}<br><small>${['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(d + 'T00:00:00').getDay()]}</small></th>`)}</tr></thead><tbody>
        ${rows.map((x) => html`<tr><td class="nowrap">${x.m.name}</td>${days.map((d) => { const off = PM.isOff(x.m.id, d); const n = Store.s.tasks.filter((t) => t.projectId && t.due === d && PM.isFor(t, x.m.id) && !Lists.isDone(t.status)).length; return html`<td class="av-c ${off ? 'off' : n ? 'due' : ''} ${[0, 6].includes(new Date(d + 'T00:00:00').getDay()) ? 'wkend' : ''}" title="${off ? 'On leave' : n ? n + ' task(s) due' : ''}">${n && !off ? n : ''}</td>`; })}</tr>`)}</tbody></table></div></div>
      <div class="card"><h3>Skill matrix</h3>${skills.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Skill</th><th>People</th><th class="num">Open tasks needing it</th></tr></thead><tbody>${skills.map((s) => html`<tr><td><b>${s}</b></td><td>${team.filter((m) => (PM.res(m.id).skills || []).includes(s)).map((m) => m.name).join(', ') || html`<span class="late-txt">Nobody</span>`}</td><td class="num">${Store.s.tasks.filter((t) => t.skill === s && !Lists.isDone(t.status)).length}</td></tr>`)}</tbody></table></div>` : html`<p class="muted sm">Add skills to people (edit button above). Tasks can then ask for a skill and get assignee suggestions.</p>`}</div>`;
  },
  resEdit(m) {
    const r = PM.res(m.id);
    formModal({ title: `${m.name} · capacity & leave`, size: 'md', submit: 'Save', fields: [{ name: 'hoursWeek', label: 'Working hours per week', type: 'number', min: 0, max: 100, required: true }, { name: 'skills', label: 'Skills (comma separated)', full: true, placeholder: 'e.g. Design, Tax, React, Audit' }, { name: 'off', label: 'Leave / time off — one per line: YYYY-MM-DD to YYYY-MM-DD note', type: 'textarea', full: true, rows: 4 }],
      values: { hoursWeek: r.hoursWeek, skills: (r.skills || []).join(', '), off: (r.off || []).map((o) => `${o.from} to ${o.to || o.from}${o.note ? ' ' + o.note : ''}`).join('\n') },
      onSubmit: (v) => {
        const off = []; let bad = '';
        String(v.off || '').split('\n').map((x) => x.trim()).filter(Boolean).forEach((line) => { const mm = line.match(/^(\d{4}-\d{2}-\d{2})(?:\s*(?:to|-|–)\s*(\d{4}-\d{2}-\d{2}))?\s*(.*)$/); if (!mm) bad = line; else off.push({ from: mm[1], to: mm[2] || mm[1], note: mm[3] || '' }); });
        if (bad) return { off: `Could not read "${bad}". Use 2026-12-24 to 2026-12-31 Holiday` };
        Store.commit(() => { PM.d.resources[m.id] = { hoursWeek: Number(v.hoursWeek) || 40, skills: String(v.skills || '').split(',').map((x) => x.trim()).filter(Boolean), off }; });
        Auth.audit('edit', 'projects', `Resource settings saved for ${m.name}`); toast('Saved');
      } });
  },

  /* ---------- Goals & OKRs ---------- */
  goalPct(g) {
    const krs = g.keyResults || [];
    if (krs.length) return Math.round(sum(krs, (k) => { const s = Number(k.start) || 0, t = Number(k.target) || 0, c = Number(k.current) || 0; return t === s ? (c >= t ? 100 : 0) : Math.max(0, Math.min(100, (c - s) / (t - s) * 100)); }) / krs.length);
    const ps = Projects.all().filter((p) => p.goalId === g.id); const ts = Store.s.tasks.filter((t) => t.goalId === g.id);
    const parts = ps.map((p) => Projects.pct(p)).concat(ts.length ? [ts.filter((t) => Lists.isDone(t.status)).length / ts.length * 100] : []);
    return parts.length ? Math.round(sum(parts, (x) => x) / parts.length) : 0;
  },
  periods() { const y = +today().slice(0, 4); const out = []; [y - 1, y, y + 1].forEach((yy) => { out.push({ value: String(yy), label: `${yy} (annual)` }); [1, 2, 3, 4].forEach((q) => out.push({ value: `${yy}-Q${q}`, label: `${yy} Q${q}` })); }); return out; },
  tab_goals() {
    const f = vs('goals'); const can = Auth.can('projects', 'edit') && !Auth.assignedOnly(); const y = today().slice(0, 4); const q = `${y}-Q${Math.floor((+today().slice(5, 7) - 1) / 3) + 1}`;
    const per = f.per === undefined ? '' : f.per;
    const goals = PM.d.goals.filter((g) => (!per || g.period === per || (per.length === 4 && String(g.period || '').startsWith(per))) && (!f.lvl || g.level === f.lvl));
    const tone = (p) => (p >= 70 ? 'green' : p >= 40 ? 'amber' : 'red');
    return html`<div class="row-between wrap" style="margin-bottom:12px"><div class="row-acts">${fSelect('goals.per', 'All periods', this.periods())}${fSelect('goals.lvl', 'Company & team', [{ value: 'company', label: 'Company goals' }, { value: 'team', label: 'Team goals' }])}${btn('This quarter', 'nav', { cls: 'ghost sm', extra: `data-vs-set="goals.per" data-val="${q}"` })}</div>${can ? btn('New goal', 'gl:new', { cls: 'primary sm', icon: 'plus' }) : ''}</div>
      ${goals.length ? html`<div class="kpis sm4"><div class="kpi"><small>Goals</small><b>${goals.length}</b></div><div class="kpi"><small>Average progress</small><b>${Math.round(sum(goals, (g) => this.goalPct(g)) / goals.length)}%</b></div><div class="kpi"><small>On track (≥70%)</small><b>${goals.filter((g) => this.goalPct(g) >= 70).length}</b></div><div class="kpi ${goals.filter((g) => this.goalPct(g) < 40).length ? 'amber' : ''}"><small>Behind (<40%)</small><b>${goals.filter((g) => this.goalPct(g) < 40).length}</b></div></div>
        <div class="goal-grid">${goals.map((g) => { const pc = this.goalPct(g); const ps = Projects.all().filter((p) => p.goalId === g.id); const ts = Store.s.tasks.filter((t) => t.goalId === g.id); const last = (g.reviews || [])[0];
          return html`<div class="card goal"><div class="row-between"><div><h3>${g.name}</h3><small class="muted">${g.level === 'team' ? `Team goal${g.team ? ' · ' + g.team : ''}` : 'Company goal'} · ${g.period || ''}${g.ownerId ? ' · ' + DB.memberName(g.ownerId) : ''}</small></div><b class="goal-pct ${tone(pc)}">${pc}%</b></div>${progress(pc, tone(pc))}
            ${g.description ? html`<p class="sm pre">${g.description}</p>` : ''}
            ${(g.keyResults || []).length ? html`<h4>Key results</h4><ul class="kr-list">${g.keyResults.map((k) => { const s = Number(k.start) || 0, t = Number(k.target) || 0, c = Number(k.current) || 0; const kp = t === s ? (c >= t ? 100 : 0) : Math.max(0, Math.min(100, Math.round((c - s) / (t - s) * 100))); return html`<li><div class="row-between"><span>${k.name}</span><span class="row-acts">${can ? html`<input class="inp sm pts-in" type="number" value="${k.current}" data-act-change="gl:kr" data-id="${g.id}" data-kr="${k.id}" aria-label="Current value">` : html`<b>${k.current}</b>`}<small class="muted">/ ${k.target} ${k.unit || ''}</small></span></div>${progress(kp, tone(kp))}</li>`; })}</ul>` : ''}
            ${ps.length || ts.length ? html`<h4>Linked work</h4><ul class="list sm">${ps.map((p) => html`<li class="row-between"><a href="#/projects/${p.code}">${p.code} ${p.name}</a><small>${Projects.pct(p)}%</small></li>`)}${ts.slice(0, 6).map((t) => html`<li class="row-between"><a href="#" data-act="pt:view" data-id="${t.id}">${t.code} ${t.title}</a>${listBadge('taskStatuses', t.status)}</li>`)}</ul>` : html`<p class="muted sm">Link projects (Edit project › Goal) or tasks (task › Supports goal) to drive progress.</p>`}
            ${last ? html`<p class="sm muted">Last review ${fmtDate(last.at)} by ${last.by}: <b>${last.score}/10</b> ${last.note ? '— ' + last.note : ''}</p>` : ''}
            <div class="row-acts">${can ? html`${btn('Review', 'gl:review', { id: g.id, cls: 'ghost sm' })}${btn('', 'gl:edit', { id: g.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' })}${btn('', 'gl:del', { id: g.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' })}` : ''}</div></div>`; })}</div>` : html`<div class="card">${emptyState('No goals yet', 'Set company and team goals for the quarter or year, add measurable key results (OKRs) and link projects and tasks to them.', can ? btn('New goal', 'gl:new', { cls: 'primary', icon: 'plus' }) : '')}</div>`}`;
  },
  goalOpen(g) {
    const y = today().slice(0, 4); const q = `${y}-Q${Math.floor((+today().slice(5, 7) - 1) / 3) + 1}`;
    formModal({ title: g ? 'Edit goal' : 'New goal', size: 'lg', submit: 'Save goal',
      fields: [{ name: 'name', label: 'Objective', required: true, full: true }, { name: 'level', label: 'Level', type: 'select', options: [{ value: 'company', label: 'Company goal' }, { value: 'team', label: 'Team goal' }], required: true }, { name: 'team', label: 'Team / department (team goals)' }, { name: 'period', label: 'Period', type: 'select', options: this.periods(), required: true }, { name: 'ownerId', label: 'Owner', type: 'select', options: memberOpts, placeholder: '— Not set —' }, { name: 'description', label: 'Why it matters', type: 'textarea', full: true, rows: 2 },
        { name: 'krs', label: 'Key results — one per line: name | start | target | unit   (e.g. New clients | 0 | 20 | clients)', type: 'textarea', full: true, rows: 4 }],
      values: g ? Object.assign(clone(g), { krs: (g.keyResults || []).map((k) => [k.name, k.start, k.target, k.unit].join(' | ')).join('\n') }) : { level: 'company', period: q },
      onSubmit: (v) => {
        const old = g ? g.keyResults || [] : [];
        const krs = String(v.krs || '').split('\n').map((x) => x.trim()).filter(Boolean).map((line) => { const [name, start, target, unit] = line.split('|').map((x) => (x || '').trim()); const prev = old.find((k) => k.name === name); return { id: prev ? prev.id : uid('kr'), name, start: Number(start) || 0, target: target === '' || target === undefined ? 100 : Number(target) || 0, unit: unit || '', current: prev ? prev.current : Number(start) || 0 }; });
        delete v.krs;
        Store.commit(() => { if (g) Object.assign(g, v, { keyResults: krs }); else PM.d.goals.push(Object.assign({ id: uid('gl'), reviews: [], createdAt: new Date().toISOString() }, v, { keyResults: krs })); });
        Auth.audit(g ? 'edit' : 'create', 'projects', `Goal "${v.name}" saved`); toast('Goal saved');
      } });
  },

  /* ---------- Portfolios ---------- */
  tab_portfolios() {
    const can = Auth.can('projects', 'edit') && !Auth.assignedOnly(); const pfs = PM.d.portfolios; const canMoney = Auth.can('invoices');
    const vis = Projects.visible(); const none = vis.filter((p) => !p.archived && !pfs.some((x) => x.id === p.portfolioId));
    const card = (pf, ps) => { const open = ps.filter((p) => Projects.isOpen(p)); const fins = canMoney ? ps.map((p) => Projects.fin(p)) : []; const hs = groupBy(open, (p) => Projects.health(p).key); const pc = ps.length ? Math.round(sum(ps, (p) => Projects.pct(p)) / ps.length) : 0; const goals = [...new Set(ps.map((p) => p.goalId).filter(Boolean))].map((id) => PM.d.goals.find((g) => g.id === id)).filter(Boolean);
      return html`<div class="card pf-card"><div class="row-between"><div><h3>${pf ? pf.name : 'Not in a portfolio'}</h3>${pf && pf.description ? html`<small class="muted">${pf.description}</small>` : ''}</div>${pf && can ? html`<span class="row-acts show">${btn('', 'pf2:edit', { id: pf.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' })}${btn('', 'pf2:del', { id: pf.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' })}</span>` : ''}</div>
        <div class="kpis sm4"><div class="kpi"><small>Projects</small><b>${ps.length}</b><em>${open.length} active</em></div><div class="kpi"><small>Avg. progress</small><b>${pc}%</b></div><div class="kpi"><small>Health</small><b class="hl-mini">${['on', 'risk', 'off'].map((k) => html`<span style="color:${PRJ_HEALTH[k].color}" data-tip="${PRJ_HEALTH[k].label}">● ${(hs[k] || []).length}</span> `)}</b></div>${canMoney ? html`<div class="kpi ${pf && pf.budget && sum(fins, (f) => f.spent) > pf.budget ? 'warn' : ''}"><small>Budget / spent</small><b>${moneyShort(pf && Number(pf.budget) ? pf.budget : sum(fins, (f) => f.budget))}</b><em>${moneyShort(sum(fins, (f) => f.spent))} spent</em></div>` : ''}</div>
        ${pf && pf.strategy ? html`<p class="sm"><b>Strategic objective:</b> ${pf.strategy}</p>` : ''}${goals.length ? html`<p class="sm"><b>Aligned goals:</b> ${goals.map((g) => html`${badge(`${g.name} · ${this.goalPct(g)}%`, 'blue')} `)}</p>` : ''}
        ${ps.length ? html`<div class="tbl-wrap"><table class="tbl sm"><thead><tr><th>Project</th><th>Status</th><th>Health</th><th>Progress</th><th>Deadline</th>${canMoney ? html`<th class="num">Budget used</th>` : ''}</tr></thead><tbody>${ps.map((p) => { const f = canMoney ? Projects.fin(p) : null; return html`<tr><td><a href="#/projects/${p.code}">${p.code} ${p.name}</a></td><td>${Projects.statusBadge(p.status)}</td><td>${Projects.healthBadge(p)}</td><td><div class="tbl-prog">${progress(Projects.pct(p))}<small>${Projects.pct(p)}%</small></div></td><td class="${Projects.isLate(p) ? 'late-txt' : ''}">${fmtDate(p.due)}</td>${canMoney ? html`<td class="num">${f.budget ? Math.round(f.budgetPct) + '%' : '—'}</td>` : ''}</tr>`; })}</tbody></table></div>` : html`<p class="muted sm">No projects yet. Choose this portfolio in Edit project.</p>`}</div>`; };
    return html`<div class="row-between" style="margin-bottom:12px"><span class="muted">Group projects into portfolios (programmes, departments or strategic themes) to compare health, progress and money across them.</span>${can ? btn('New portfolio', 'pf2:new', { cls: 'primary sm', icon: 'plus' }) : ''}</div>
      ${pfs.map((pf) => card(pf, vis.filter((p) => p.portfolioId === pf.id && !p.archived)))}${none.length ? card(null, none) : ''}`;
  },
  pfOpen(pf) {
    formModal({ title: pf ? 'Edit portfolio' : 'New portfolio', size: 'md', submit: 'Save', fields: [{ name: 'name', label: 'Portfolio name', required: true, full: true }, { name: 'description', label: 'Description', full: true }, { name: 'strategy', label: 'Strategic objective', type: 'textarea', full: true, rows: 2 }, { name: 'ownerId', label: 'Owner', type: 'select', options: memberOpts, placeholder: '— Not set —' }, { name: 'budget', label: `Portfolio budget (${curCode()})`, type: 'money', min: 0 }, { name: 'projects', label: 'Projects in this portfolio', type: 'multi', options: () => Projects.projectOpts(), full: true }],
      values: pf ? Object.assign(clone(pf), { projects: Projects.all().filter((p) => p.portfolioId === pf.id).map((p) => p.id) }) : {},
      onSubmit: (v) => { const ids = v.projects || []; delete v.projects; let rec = pf; Store.commit(() => { if (pf) Object.assign(pf, v); else { rec = Object.assign({ id: uid('pf') }, v); PM.d.portfolios.push(rec); } Projects.all().forEach((p) => { if (ids.includes(p.id)) p.portfolioId = rec.id; else if (p.portfolioId === rec.id) p.portfolioId = ''; }); }); Auth.audit(pf ? 'edit' : 'create', 'projects', `Portfolio "${v.name}" saved`); toast('Portfolio saved'); } });
  },

  /* ---------- Report builder ---------- */
  RDS: {
    projects: { label: 'Projects', cols: { code: 'Code', name: 'Project', client: 'Client', status: 'Status', health: 'Health', manager: 'Manager', category: 'Category', portfolio: 'Portfolio', start: 'Start', due: 'Deadline', pct: 'Progress %', tasks: 'Tasks', openTasks: 'Open tasks', lateTasks: 'Overdue tasks', hours: 'Hours', estHours: 'Est. hours', budget: 'Budget', spent: 'Spent', budgetPct: 'Budget used %', invoiced: 'Invoiced', received: 'Received', margin: 'Margin', risks: 'Open risks' }, money: ['budget', 'spent', 'invoiced', 'received', 'margin'] },
    tasks: { label: 'Project tasks', cols: { code: 'Code', title: 'Task', project: 'Project', assignee: 'Assignee', status: 'Status', priority: 'Priority', start: 'Start', due: 'Due', completed: 'Completed', late: 'Overdue', onTime: 'On time', est: 'Est. hours', logged: 'Logged hours', points: 'Points', sprint: 'Sprint', phase: 'Phase' } },
    time: { label: 'Time entries', cols: { date: 'Date', member: 'Member', project: 'Project', task: 'Task', note: 'Work', hours: 'Hours', billable: 'Billable', month: 'Month' } },
    team: { label: 'Team performance', cols: { member: 'Member', open: 'Open tasks', done: 'Done', late: 'Overdue', onTime: 'On-time %', hours: 'Hours (period)', billable: 'Billable hours', util: 'Utilisation %' } },
    risks: { label: 'Risks & issues', cols: { project: 'Project', type: 'Type', title: 'Title', severity: 'Severity', owner: 'Owner', status: 'Status', due: 'Resolve by', mitigation: 'Mitigation' } },
    milestones: { label: 'Milestones', cols: { project: 'Project', name: 'Milestone', due: 'Due', owner: 'Owner', done: 'Done', late: 'Overdue', amount: 'Amount', approval: 'Client approval' }, money: ['amount'] }
  },
  PRESETS: [
    { id: 'progress', name: 'Project progress', ds: 'projects', cols: ['code', 'name', 'client', 'status', 'health', 'pct', 'openTasks', 'lateTasks', 'due'], group: '' },
    { id: 'completion', name: 'Task completion rate', ds: 'tasks', cols: ['project', 'code', 'title', 'assignee', 'status', 'due', 'completed', 'onTime'], group: 'project' },
    { id: 'team', name: 'Team performance', ds: 'team', cols: ['member', 'open', 'done', 'late', 'onTime', 'hours', 'billable', 'util'], group: '' },
    { id: 'budget', name: 'Time & budget', ds: 'projects', cols: ['code', 'name', 'hours', 'estHours', 'budget', 'spent', 'budgetPct', 'invoiced', 'margin'], group: '' },
    { id: 'time', name: 'Time by member & month', ds: 'time', cols: ['member', 'month', 'project', 'hours', 'billable'], group: 'member' },
    { id: 'risks', name: 'Risk register', ds: 'risks', cols: ['project', 'type', 'title', 'severity', 'owner', 'status', 'due', 'mitigation'], group: '' }
  ],
  rows(cfg) {
    const f = cfg; const ps = Projects.visible().filter((p) => (!f.project || p.id === f.project) && (f.archived || !p.archived) && (!f.portfolio || p.portfolioId === f.portfolio));
    const inR = (d) => (!f.from || (d && d >= f.from)) && (!f.to || (d && d <= f.to));
    const canMoney = Auth.can('invoices');
    if (f.ds === 'projects') return ps.filter((p) => inR(p.due) || (!f.from && !f.to)).map((p) => { const fi = canMoney ? Projects.fin(p) : {}; const t = Projects.tasks(p); return { code: p.code, name: p.name, client: (DB.client(p.clientId) || {}).name || '', status: Projects.statusName(p.status), health: PRJ_HEALTH[Projects.health(p).key].label, manager: p.managerId ? DB.memberName(p.managerId) : '', category: p.category ? Lists.name('projectCategories', p.category) : '', portfolio: (PM.d.portfolios.find((x) => x.id === p.portfolioId) || {}).name || '', start: p.start, due: p.due, pct: Projects.pct(p), tasks: t.length, openTasks: t.filter((x) => !Lists.isDone(x.status)).length, lateTasks: t.filter((x) => DB.isOverdue(x)).length, hours: +(Projects.minutes(p) / 60).toFixed(2), estHours: Number(p.estHours) || '', budget: fi.budget, spent: fi.spent === undefined ? '' : Math.round(fi.spent), budgetPct: fi.budget ? Math.round(fi.budgetPct) : '', invoiced: fi.invoiced, received: fi.received, margin: fi.margin === undefined ? '' : Math.round(fi.margin), risks: (p.risks || []).filter((r) => r.status !== 'Closed').length }; });
    if (f.ds === 'tasks') return [].concat(...ps.map((p) => Projects.tasks(p).filter((t) => (!f.member || PM.isFor(t, f.member)) && (inR(t.due) || (!f.from && !f.to))).map((t) => ({ code: t.code, title: t.title, project: p.code, assignee: DB.memberName(t.assignedTo), status: Lists.name('taskStatuses', t.status), priority: Lists.name('priorities', t.priority), start: t.start, due: t.due, completed: t.completedAt || '', late: DB.isOverdue(t) ? 'Yes' : '', onTime: Lists.isDone(t.status) ? (t.completedAt && t.due && t.completedAt <= t.due ? 'Yes' : 'No') : '', est: Number(t.estHours) || '', logged: +PM.logged(t).toFixed(2), points: t.points || '', sprint: PMV.sprintName(p, t.sprintId), phase: PMV.phaseName(p, t.phaseId) }))));
    if (f.ds === 'time') return this.entries(ps).filter((e) => inR(e.date) && (!f.member || e.memberId === f.member)).map((e) => ({ date: e.date, member: e.who, project: e.p.code, task: e.task ? e.task.code : '', note: e.note || '', hours: +(e.min / 60).toFixed(2), billable: e.billable ? +(e.min / 60).toFixed(2) : 0, month: monthKey(e.date) }));
    if (f.ds === 'team') { const ts = this.allTasks(ps); const en = this.entries(ps).filter((e) => inR(e.date)); return Auth.team().filter((m) => !f.member || m.id === f.member).map((m) => { const mt = ts.filter((t) => PM.isFor(t, m.id)); const dn = mt.filter((t) => Lists.isDone(t.status) && (inR(t.completedAt) || (!f.from && !f.to))); const me = en.filter((e) => e.memberId === m.id); const hrs = sum(me, (e) => e.min) / 60; const wk = f.from && f.to ? Math.max(1, daysBetween(f.from, f.to) / 7) : 4; return { member: m.name, open: mt.filter((t) => !Lists.isDone(t.status)).length, done: dn.length, late: mt.filter((t) => DB.isOverdue(t)).length, onTime: dn.length ? Math.round(dn.filter((t) => t.completedAt && t.due && t.completedAt <= t.due).length / dn.length * 100) : '', hours: +hrs.toFixed(2), billable: +(sum(me.filter((e) => e.billable), (e) => e.min) / 60).toFixed(2), util: Math.round(hrs / ((Number(PM.res(m.id).hoursWeek) || 40) * wk) * 100) }; }); }
    if (f.ds === 'risks') return [].concat(...ps.map((p) => (p.risks || []).filter((r) => inR(r.due) || (!f.from && !f.to)).map((r) => ({ project: p.code, type: r.type, title: r.title, severity: Projects.sev(r), owner: r.ownerId ? DB.memberName(r.ownerId) : '', status: r.status, due: r.due || '', mitigation: r.mitigation || '' }))));
    if (f.ds === 'milestones') return [].concat(...ps.map((p) => (p.milestones || []).filter((m) => inR(m.due) || (!f.from && !f.to)).map((m) => ({ project: p.code, name: m.name, due: m.due, owner: m.ownerId ? DB.memberName(m.ownerId) : '', done: m.done ? 'Yes' : '', late: Projects.msLate(m) ? 'Yes' : '', amount: canMoney ? Number(m.amount) || 0 : '', approval: m.approval ? m.approval.status : '' }))));
    return [];
  },
  cfg() { const f = vs('rep', { ds: 'projects', cols: '', group: '', preset: 'progress' }); const ds = this.RDS[f.ds] ? f.ds : 'projects'; const cols = (f.cols ? f.cols.split(',') : (this.PRESETS.find((x) => x.id === f.preset && x.ds === ds) || {}).cols || Object.keys(this.RDS[ds].cols).slice(0, 8)).filter((c) => this.RDS[ds].cols[c] && (Auth.can('invoices') || !(this.RDS[ds].money || []).includes(c))); return Object.assign({}, f, { ds, cols }); },
  table(cfg) {
    const rows = this.rows(cfg); const D = this.RDS[cfg.ds]; const num = (c) => rows.length && rows.every((r) => r[c] === '' || typeof r[c] === 'number');
    let groups = cfg.group && D.cols[cfg.group] ? groupBy(rows, (r) => r[cfg.group] || '—') : { '': rows };
    const totals = (rs) => cfg.cols.map((c) => (num(c) && !['pct', 'budgetPct', 'onTime', 'util', 'severity'].includes(c) ? Math.round(sum(rs, (r) => Number(r[c]) || 0) * 100) / 100 : ''));
    return { rows, groups, totals, num, D };
  },
  tab_reports() {
    const cfg = this.cfg(); const D = this.RDS[cfg.ds]; const { rows, groups, totals, num } = this.table(cfg); const saved = PM.d.reports || [];
    const chartCol = cfg.cols.find((c) => num(c) && c !== cfg.group); const labCol = cfg.group || cfg.cols.find((c) => !num(c));
    const chartData = chartCol && labCol ? Object.entries(groupBy(rows, (r) => r[labCol] || '—')).map(([k, v]) => ({ label: String(k).slice(0, 18), value: Math.round(sum(v, (r) => Number(r[chartCol]) || 0) * 10) / 10 })).sort((a, b) => b.value - a.value).slice(0, 12) : [];
    return html`<div class="rep-layout"><div class="card rep-nav"><h4>Ready-made reports</h4>${this.PRESETS.map((p) => html`<button type="button" class="rep-it ${vs('rep').preset === p.id && !vs('rep').cols ? 'on' : ''}" data-act="rp:preset" data-id="${p.id}">${p.name}</button>`)}
        ${saved.length ? html`<h4>Saved reports</h4>${saved.map((r) => html`<div class="row-between"><button type="button" class="rep-it" data-act="rp:load" data-id="${r.id}">${r.name}</button>${btn('', 'rp:del', { id: r.id, icon: 'close', cls: 'icon-btn sm', title: 'Delete' })}</div>`)}` : ''}</div>
      <div><div class="card"><h3>Report builder</h3><div class="filters-inline">
          <select class="inp" data-act-change="rp:ds" aria-label="Data">${Object.entries(this.RDS).map(([k, d]) => html`<option value="${k}" ${k === cfg.ds ? raw('selected') : ''}>${d.label}</option>`)}</select>
          ${fSelect('rep.project', 'All projects', Projects.projectOpts())}${PM.d.portfolios.length ? fSelect('rep.portfolio', 'All portfolios', PM.d.portfolios.map((x) => ({ value: x.id, label: x.name }))) : ''}${fSelect('rep.member', 'Everyone', memberOpts())}${fDate('rep.from', 'From')}${fDate('rep.to', 'To')}
          <select class="inp" data-act-change="rp:group" aria-label="Group by"><option value="">No grouping</option>${Object.entries(D.cols).map(([k, l]) => html`<option value="${k}" ${k === cfg.group ? raw('selected') : ''}>Group by ${l}</option>`)}</select></div>
        <details class="rep-cols"><summary>Columns (${cfg.cols.length})</summary><div class="chk-grid">${Object.entries(D.cols).filter(([k]) => Auth.can('invoices') || !(D.money || []).includes(k)).map(([k, l]) => html`<label class="chk sm"><input type="checkbox" data-act="rp:col" data-id="${k}" ${cfg.cols.includes(k) ? raw('checked') : ''}> <span>${l}</span></label>`)}</div></details>
        <div class="row-acts" style="justify-content:flex-start">${btn('CSV', 'rp:exp', { cls: 'ghost sm', icon: 'download', extra: 'data-k="csv"' })}${btn('Excel', 'rp:exp', { cls: 'ghost sm', icon: 'download', extra: 'data-k="xls"' })}${btn('Print / PDF', 'rp:exp', { cls: 'ghost sm', icon: 'print', extra: 'data-k="pdf"' })}${btn('Save report', 'rp:save', { cls: 'ghost sm', icon: 'plus' })}${btn('Export all data (JSON)', 'pm:json', { cls: 'ghost sm', icon: 'download' })}</div></div>
        ${chartData.length > 1 ? html`<div class="card"><h3>${D.cols[chartCol]} by ${D.cols[labCol]}</h3>${Charts.bars(chartData, { h: 200 })}</div>` : ''}
        <div class="card p0"><div class="tbl-wrap"><table class="tbl"><thead><tr>${cfg.cols.map((c) => html`<th class="${num(c) ? 'num' : ''}">${D.cols[c]}</th>`)}</tr></thead><tbody>
          ${Object.entries(groups).map(([g, rs]) => html`${cfg.group ? html`<tr class="grp"><td colspan="${cfg.cols.length}"><b>${D.cols[cfg.group]}: ${g}</b> <small class="muted">(${rs.length})</small></td></tr>` : ''}${rs.slice(0, 500).map((r) => html`<tr>${cfg.cols.map((c) => html`<td class="${num(c) ? 'num' : ''}">${(D.money || []).includes(c) && r[c] !== '' ? money(r[c]) : ['start', 'due', 'date', 'completed'].includes(c) && r[c] ? fmtDate(r[c]) : r[c]}</td>`)}</tr>`)}${cfg.group ? html`<tr class="sub">${totals(rs).map((v, i) => html`<td class="num">${i === 0 && v === '' ? 'Subtotal' : v === '' ? '' : (D.money || []).includes(cfg.cols[i]) ? money(v) : v}</td>`)}</tr>` : ''}`)}
          ${rows.length ? html`<tr class="tot">${totals(rows).map((v, i) => html`<td class="num">${i === 0 && v === '' ? 'Total' : v === '' ? '' : (D.money || []).includes(cfg.cols[i]) ? money(v) : v}</td>`)}</tr>` : html`<tr><td colspan="${cfg.cols.length}" class="muted center">No rows for these filters</td></tr>`}
        </tbody></table></div><div class="pad muted sm">${rows.length} row(s)</div></div></div></div>`;
  },
  exportRep(kind) {
    const cfg = this.cfg(); const D = this.RDS[cfg.ds]; const rows = this.rows(cfg); const name = (this.PRESETS.find((p) => p.id === vs('rep').preset) || {}).name || D.label;
    const H = cfg.cols.map((c) => D.cols[c]); const R = rows.map((r) => cfg.cols.map((c) => r[c]));
    if (kind === 'csv') downloadFile(`${name.replace(/\W+/g, '-').toLowerCase()}-${today()}.csv`, toCSV(H, R), 'text/csv');
    else if (kind === 'xls') downloadFile(`${name.replace(/\W+/g, '-').toLowerCase()}-${today()}.xls`, toXLS(name, H, R), 'application/vnd.ms-excel');
    else printHTML(name, html`${printHeader(name, `${D.label}${cfg.from || cfg.to ? ` · ${fmtDate(cfg.from)} – ${fmtDate(cfg.to)}` : ''} · ${fmtDate(today())}`)}<table class="ptbl small"><thead><tr>${H.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${R.map((r) => html`<tr>${r.map((v) => html`<td>${v}</td>`)}</tr>`)}</tbody></table><div class="p-foot">${printFooter()}</div>`);
    Auth.audit('export', 'projects', `Report "${name}" exported (${kind}, ${rows.length} rows)`);
  },

  /* ---------- Setup ---------- */
  tab_setup() {
    if (!Auth.can('projects', 'edit') || Auth.assignedOnly()) return html`<div class="card">${emptyState('Setup is for managers', 'Ask an administrator to change project settings.')}</div>`;
    const S = PM.d.settings; const rules = PM.d.automations; const cfp = PM.cf('project'); const cft = PM.cf('task'); const tt = PM.d.taskTemplates;
    const trig = (v) => (PM_TRIGGERS.find((x) => x.value === v) || {}).label || v; const acn = (v) => (PM_ACTIONS.find((x) => x.value === v) || {}).label || v;
    return html`<div class="grid-2"><div class="card"><h3>Alerts & notifications</h3>
        <form class="grid-form" data-pm-settings>
          <label class="fld"><span>Budget alert at (% used)</span><input class="inp" type="number" name="budgetAlertPct" min="1" max="200" value="${S.budgetAlertPct}"></label>
          <label class="fld"><span>Remind before deadlines (days)</span><input class="inp" type="number" name="reminderDays" min="0" max="30" value="${S.reminderDays}"></label>
          <label class="fld"><span>File storage limit per project (MB, 0 = none)</span><input class="inp" type="number" name="storageMB" min="0" value="${S.storageMB}"></label>
          <label class="fld"><span>Default webhook (Slack / Zapier / Make)</span><input class="inp" type="url" name="slackUrl" placeholder="https://hooks.slack.com/…" value="${S.slackUrl}"></label>
          <label class="chk full"><input type="checkbox" name="autoReport" ${S.autoReport ? raw('checked') : ''}> <span>Write an automatic weekly status update on each active project</span></label>
          <label class="chk full"><input type="checkbox" name="slackAll" ${S.slackAll ? raw('checked') : ''}> <span>Also send every project notification to the webhook</span></label>
          <div class="full row-acts" style="justify-content:flex-start"><button class="btn primary sm" type="submit">Save settings</button>${btn('Test webhook', 'pms:test', { cls: 'ghost sm' })}${btn('Enable desktop notifications', 'pms:push', { cls: 'ghost sm', icon: 'bell' })}</div></form>
        <p class="muted sm">In-app notifications are always on (bell icon). Desktop notifications show while the CRM is open in the browser. Email & WhatsApp: use the Email / WhatsApp buttons on a project's Client tab, or connect a webhook to Zapier / Make to forward alerts by email, SMS or Slack.</p></div>
      <div class="card"><div class="row-between"><h3>Automation rules (if → then)</h3>${btn('New rule', 'au:new', { cls: 'primary sm', icon: 'plus' })}</div>
        <ul class="list">${rules.map((r) => html`<li class="row-between"><span><label class="chk sm"><input type="checkbox" data-act="au:toggle" data-id="${r.id}" ${r.active ? raw('checked') : ''}> <b>${r.name}</b></label><br><small class="muted">If ${trig(r.trigger).toLowerCase()}${r.when ? ` (${r.trigger === 'task_status' ? Lists.name('taskStatuses', r.when) : r.when})` : ''}${r.projectId ? ` in ${(DB.project(r.projectId) || {}).code || '?'}` : ''} → ${acn(r.action).toLowerCase()}</small></span><span class="row-acts show">${btn('', 'au:edit', { id: r.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit' })}${btn('', 'au:del', { id: r.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' })}</span></li>`)}</ul>
        <p class="muted sm">Built in: recurring project tasks create their next copy when completed; dependent tasks warn when started early; overdue, deadline, milestone and sprint reminders.</p></div></div>
      <div class="grid-2"><div class="card"><div class="row-between"><h3>Custom fields</h3>${btn('Add field', 'cf:new', { cls: 'primary sm', icon: 'plus' })}</div>
        ${['project', 'task'].map((k) => html`<h4>${k === 'project' ? 'Project' : 'Project task'} fields</h4>${(k === 'project' ? cfp : cft).length ? html`<ul class="list sm">${(k === 'project' ? cfp : cft).map((f) => html`<li class="row-between"><span><b>${f.label}</b> <small class="muted">${(PM_CF_TYPES.find((x) => x.value === f.type) || {}).label}${f.required ? ' · required' : ''}${f.options && f.options.length ? ' · ' + f.options.join(', ') : ''}</small></span><span class="row-acts show">${btn('', 'cf:edit', { id: f.id, icon: 'edit', cls: 'icon-btn sm', title: 'Edit', extra: `data-k="${k}"` })}${btn('', 'cf:del', { id: f.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete', extra: `data-k="${k}"` })}</span></li>`)}</ul>` : html`<p class="muted sm">None.</p>`}`)}
        <p class="muted sm">Custom statuses, categories and priorities: Settings › Master Lists (Project Statuses, Task Statuses). Each project can use its own task workflow (Edit project › Task workflow).</p></div>
      <div class="card"><div class="row-between"><h3>Templates</h3>${btn('Project templates', 'prj:templates', { cls: 'ghost sm', icon: 'grid' })}</div><h4>Task templates</h4>
        ${tt.length ? html`<ul class="list sm">${tt.map((x) => html`<li class="row-between"><span><b>${x.name}</b> <small class="muted">${(x.checklist || []).length} checklist items · ${x.days || 0} days${x.estHours ? ' · ' + x.estHours + ' h' : ''}</small></span>${btn('', 'tt:del', { id: x.id, icon: 'trash', cls: 'icon-btn sm', title: 'Delete' })}</li>`)}</ul>` : html`<p class="muted sm">Open any project task and choose "Save as template".</p>`}</div></div>
      <div class="grid-2"><div class="card"><h3>Import tasks</h3><p class="muted sm">Excel (.xlsx), CSV, Trello (board JSON), Asana / Jira / ClickUp / Monday CSV exports. Columns are matched automatically (title, description, start, due, assignee, status, priority, story points, estimate, parent, sprint, epic/phase, checklist).</p>${btn('Import into a project…', 'pm:import', { cls: 'primary sm', icon: 'upload' })}
        <h3 style="margin-top:18px">Export</h3><div class="row-acts" style="justify-content:flex-start">${btn('All project data (JSON)', 'pm:json', { cls: 'ghost sm', icon: 'download' })}${btn('Projects (CSV)', 'prj:export', { cls: 'ghost sm', icon: 'download' })}${btn('Calendar (.ics)', 'pm:ics', { cls: 'ghost sm', icon: 'calendar', extra: 'data-key="projects"' })}</div></div>
      <div class="card"><h3>Security & access</h3><ul class="hl-why"><li>Role permissions (Admin, Manager, Staff, Viewer…) are in Settings › Users & Roles — they decide who can create, edit, delete and export projects.</li><li>Inside a project each person has a project role: Manager, Member or Viewer (project › Team tab).</li><li>Staff with "assigned clients only" see only their clients' projects and projects where they are on the team.</li><li>Every change is written to the audit log (Settings › Audit log) and the project's Activity tab.</li><li>Clients never log in: share the client report file instead.</li></ul></div></div>`;
  },
  ruleOpen(r) {
    formModal({ title: r ? 'Edit automation' : 'New automation', size: 'md', submit: 'Save rule',
      fields: [{ name: 'name', label: 'Rule name', required: true, full: true }, { name: 'trigger', label: 'When (trigger)', type: 'select', options: PM_TRIGGERS, required: true }, { name: 'when', label: 'Condition', help: 'Status trigger: pick the status below. Budget: % (e.g. 80). Task created: "unassigned" = only tasks without owner.' }, { name: 'whenStatus', label: 'Status (for "moves to a status")', type: 'select', list: 'taskStatuses', placeholder: '— Any —' }, { name: 'projectId', label: 'Only in project', type: 'select', options: () => Projects.projectOpts(), placeholder: '— All projects —' },
        { name: 'action', label: 'Then (action)', type: 'select', options: PM_ACTIONS, required: true }, { name: 'value', label: 'Action value', help: 'Set status / priority / assign: choose below. Webhook: URL (empty = default webhook).' }, { name: 'valStatus', label: 'Status to set', type: 'select', list: 'taskStatuses', placeholder: '—' }, { name: 'valPriority', label: 'Priority to set', type: 'select', list: 'priorities', placeholder: '—' }, { name: 'valMember', label: 'Assign to', type: 'select', options: memberOpts, placeholder: '—' },
        { name: 'msg', label: 'Message ({task} {project} {status} {assignee} {due} {from} {to} {pct} {milestone})', type: 'textarea', full: true, rows: 2 }, { name: 'active', label: 'Active', type: 'checkbox' }],
      values: r ? Object.assign(clone(r), { whenStatus: r.trigger === 'task_status' ? r.when : '', valStatus: r.action === 'set_status' ? r.value : '', valPriority: r.action === 'set_priority' ? r.value : '', valMember: r.action === 'assign' ? r.value : '' }) : { active: true, trigger: 'task_status', action: 'notify_pm' },
      onSubmit: (v) => {
        if (v.trigger === 'task_status') v.when = v.whenStatus || '';
        if (v.action === 'set_status') v.value = v.valStatus; else if (v.action === 'set_priority') v.value = v.valPriority; else if (v.action === 'assign') v.value = v.valMember;
        if (['set_status', 'set_priority', 'assign'].includes(v.action) && !v.value) return { [v.action === 'set_status' ? 'valStatus' : v.action === 'set_priority' ? 'valPriority' : 'valMember']: 'Choose a value' };
        ['whenStatus', 'valStatus', 'valPriority', 'valMember'].forEach((k) => delete v[k]);
        Store.commit(() => { if (r) Object.assign(r, v); else PM.d.automations.push(Object.assign({ id: uid('ar') }, v)); });
        Auth.audit(r ? 'edit' : 'create', 'projects', `Automation "${v.name}" saved`); toast('Rule saved');
      } });
  },
  cfOpen(kind, f) {
    formModal({ title: f ? 'Edit custom field' : 'New custom field', size: 'sm', submit: 'Save', fields: [f ? null : { name: 'kind', label: 'For', type: 'select', options: [{ value: 'project', label: 'Projects' }, { value: 'task', label: 'Project tasks' }], required: true }, { name: 'label', label: 'Field name', required: true }, { name: 'type', label: 'Type', type: 'select', options: PM_CF_TYPES, required: true }, { name: 'options', label: 'Dropdown choices (comma separated)', full: true }, { name: 'required', label: 'Required', type: 'checkbox' }].filter(Boolean),
      values: f ? Object.assign(clone(f), { options: (f.options || []).join(', ') }) : { kind: kind || 'project', type: 'text' },
      onSubmit: (v) => { const k = f ? kind : v.kind; delete v.kind; v.options = String(v.options || '').split(',').map((x) => x.trim()).filter(Boolean); if (v.type === 'select' && !v.options.length) return { options: 'Add at least one choice' }; Store.commit(() => { if (f) Object.assign(f, v); else PM.d.customFields[k].push(Object.assign({ id: uid('cf') }, v)); }); toast('Field saved'); } });
  },

  /* ---------- Import ---------- */
  importDlg(p0) {
    Modal.open({ title: 'Import tasks', size: 'lg',
      body: html`<form class="grid-form" novalidate>${p0 ? html`<input type="hidden" name="projectId" value="${p0.id}">` : fieldHTML({ name: 'projectId', label: 'Into project', type: 'select', options: Projects.projectOpts(), required: true }, '')}
        <label class="fld full"><span>File (.xlsx, .csv, Trello .json)</span><input type="file" name="file" accept=".xlsx,.csv,.json,.txt"></label><div class="full" data-prev></div><p class="err full" data-e></p></form>`,
      foot: html`<button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-go disabled>Import</button>`,
      onMount: (el, m) => {
        let parsed = null; const e = el.querySelector('[data-e]'); const prev = el.querySelector('[data-prev]'); const go = el.querySelector('[data-go]');
        el.querySelector('[name=file]').onchange = async (ev) => {
          const file = ev.target.files[0]; e.textContent = ''; parsed = null; go.disabled = true; prev.innerHTML = ''; if (!file) return;
          try {
            let rows;
            if (/\.xlsx$/i.test(file.name)) rows = await PM.readXLSX(await file.arrayBuffer());
            else if (/\.json$/i.test(file.name)) rows = PM.trelloRows(JSON.parse(await file.text()));
            else rows = parseCSV(await file.text());
            rows = rows.filter((r) => r.some((c) => String(c || '').trim()));
            if (rows.length < 2) throw new Error('No data rows found');
            parsed = PM.mapRows(rows); if (parsed.C.title < 0) throw new Error('No title / task name column found. First row must be column headings.');
            const found = Object.entries(parsed.C).filter(([, i]) => i >= 0).map(([k, i]) => `${k} ← "${parsed.head[i]}"`);
            prev.innerHTML = String(html`<p class="sm"><b>${parsed.data.length}</b> task(s) found. Columns: ${found.join(' · ')}</p><div class="tbl-wrap" style="max-height:220px"><table class="tbl sm"><tbody>${parsed.data.slice(0, 8).map((r) => html`<tr>${r.slice(0, 7).map((c) => html`<td>${String(c || '').slice(0, 40)}</td>`)}</tr>`)}</tbody></table></div>`);
            go.disabled = false;
          } catch (err) { e.textContent = 'Could not read the file: ' + err.message; }
        };
        go.onclick = () => {
          const pid = el.querySelector('[name=projectId]').value; const p = DB.project(pid); if (!p) { e.textContent = 'Choose a project.'; return; } if (!parsed) return;
          const n = this.doImport(p, parsed); m.close(); toast(`${n} task(s) imported into ${p.code}`); location.hash = '#/projects/' + p.code; vs('pd').tab = 'tasks'; Router.refresh();
        };
      } });
  },
  doImport(p, { C, data }) {
    const g = (r, k) => (C[k] >= 0 ? String(r[C[k]] ?? '').trim() : '');
    const byKey = {}; const byTitle = {}; const made = []; const phaseIds = {}; const sprintIds = {};
    Store.commit((s) => {
      p.phases = p.phases || []; p.sprints = p.sprints || [];
      data.forEach((r) => {
        const title = g(r, 'title'); if (!title) return;
        const due = PM.normDate(g(r, 'due')) || p.due || addDays(today(), 7); const start = PM.normDate(g(r, 'start')) || (due < today() ? due : today());
        let phaseId = ''; const ph = g(r, 'phase'); if (ph) { if (!phaseIds[ph]) { const ex = p.phases.find((x) => x.name === ph); if (ex) phaseIds[ph] = ex.id; else { const x = { id: uid('ph'), name: ph, start: p.start || today(), end: p.due || addDays(today(), 30), color: themeSeries()[p.phases.length % 8] }; p.phases.push(x); phaseIds[ph] = x.id; } } phaseId = phaseIds[ph]; }
        let sprintId = ''; const sp = g(r, 'sprint').split(/[,;]/).pop().trim(); if (sp) { if (!sprintIds[sp]) { const ex = p.sprints.find((x) => x.name === sp); if (ex) sprintIds[sp] = ex.id; else { const x = { id: uid('sp'), name: sp, status: 'planned', start: start, end: addDays(start, 13) }; p.sprints.push(x); sprintIds[sp] = x.id; } } sprintId = sprintIds[sp]; }
        const st = PM.matchStatus(g(r, 'status'));
        const t = Rec.stamp({ id: uid('t'), title: title.slice(0, 200), description: g(r, 'desc'), projectId: p.id, clientId: p.clientId, assignedTo: PM.matchMember(g(r, 'assignee')) || p.managerId || Auth.memberId() || '', priority: PM.matchPriority(g(r, 'priority')), status: st, start: start > due ? due : start, due, points: Number(g(r, 'points')) || '', estHours: Number(String(g(r, 'est')).replace(/[^\d.]/g, '')) || '', phaseId, sprintId, comments: [], timeLog: [], subtasks: g(r, 'checklist').split(/\s*[|\n;]\s*/).filter(Boolean).map((x) => ({ id: uid('s'), text: x.replace(/^\[.?\]\s*/, ''), done: /^\[x\]/i.test(x) })), _parent: g(r, 'parent') }, true);
        if (Lists.isDone(st)) t.completedAt = today();
        t.code = Store.next('task'); s.tasks.push(t); made.push(t); const k = g(r, 'key'); if (k) byKey[k] = t; byTitle[title.toLowerCase()] = t;
      });
      made.forEach((t) => { if (t._parent) { const par = byKey[t._parent] || byTitle[t._parent.toLowerCase()]; if (par && par !== t) t.parentId = par.id; } delete t._parent; });
      Rec.stamp(p);
    });
    Auth.audit('import', 'projects', `${made.length} task(s) imported into ${p.code}`, { recordId: p.id });
    return made.length;
  }
};

/* ---------- Actions ---------- */
act('ts:add', () => { const ps = Projects.projectOpts(); if (!ps.length) { toast('Create a project first', 'warn'); return; } formModal({ title: 'Add time entry', size: 'sm', submit: 'Log time', fields: [{ name: 'projectId', label: 'Project', type: 'select', options: ps, required: true }, { name: 'date', label: 'Date', type: 'date', required: true }, { name: 'hours', label: 'Hours', type: 'number', min: 0.05, step: '0.25', required: true }, { name: 'memberId', label: 'Team member', type: 'select', options: memberOpts, required: true }, { name: 'billable', label: 'Billable', type: 'checkbox' }, { name: 'note', label: 'Work done', type: 'textarea', full: true, rows: 2 }], values: { date: today(), memberId: Auth.memberId() || '', billable: true }, onSubmit: (v) => { const p = DB.project(v.projectId); if (!p) return; Store.commit(() => { p.timeLog = p.timeLog || []; p.timeLog.push({ id: uid('pt'), date: v.date, min: Math.max(1, Math.round(Number(v.hours) * 60)), memberId: v.memberId, note: v.note, billable: !!v.billable, by: Auth.user.name, at: new Date().toISOString() }); Rec.stamp(p); }); Auth.audit('create', 'projects', `${p.code}: ${v.hours} h logged for ${DB.memberName(v.memberId)}`, { recordId: p.id }); toast(`${v.hours} h logged`); } }); });
act('ts:exp', (a) => { const d = PMHub.tsData(); const nm = `timesheet-${d.from}-to-${d.to}`; if (a.dataset.k === 'csv') downloadFile(nm + '.csv', toCSV(d.H, d.R), 'text/csv'); else if (a.dataset.k === 'xls') downloadFile(nm + '.xls', toXLS('Timesheet', d.H, d.R), 'application/vnd.ms-excel'); else printHTML('Timesheet', html`${printHeader('Timesheet', `${fmtDate(d.from)} – ${fmtDate(d.to)}`)}<table class="ptbl small"><thead><tr>${d.H.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${d.R.map((r) => html`<tr>${r.map((v) => html`<td>${v}</td>`)}</tr>`)}</tbody></table><p><b>Total: ${sum(d.R, (r) => Number(r[5])).toFixed(2)} h</b> (billable ${sum(d.R.filter((r) => r[6] === 'Yes'), (r) => Number(r[5])).toFixed(2)} h)</p><div class="p-foot">${printFooter()}</div>`); Auth.audit('export', 'projects', `Timesheet exported (${d.R.length} entries)`); });
act('rs:edit', (a) => { const m = DB.member(a.dataset.id); if (m) PMHub.resEdit(m); });
const glOf = (a) => PM.d.goals.find((g) => g.id === a.dataset.id);
act('gl:new', () => PMHub.goalOpen());
act('gl:edit', (a) => { const g = glOf(a); if (g) PMHub.goalOpen(g); });
act('gl:del', async (a) => { const g = glOf(a); if (!g) return; if (!(await confirmDlg(html`Delete goal <b>${g.name}</b>?`, { danger: true, ok: 'Delete' }))) return; Store.commit((s) => { PM.d.goals = PM.d.goals.filter((x) => x.id !== g.id); s.projects.forEach((p) => { if (p.goalId === g.id) p.goalId = ''; }); s.tasks.forEach((t) => { if (t.goalId === g.id) t.goalId = ''; }); }); Auth.audit('delete', 'projects', `Goal "${g.name}" deleted`); });
act('gl:kr', (a) => { const g = glOf(a); const k = g && (g.keyResults || []).find((x) => x.id === a.dataset.kr); if (k) { Store.commit(() => { k.current = Number(a.value) || 0; }); Auth.audit('edit', 'projects', `Goal "${g.name}": ${k.name} = ${k.current}`); } });
act('gl:review', (a) => { const g = glOf(a); if (!g) return; formModal({ title: `Review · ${g.name}`, size: 'sm', submit: 'Save review', intro: html`<p>Current progress <b>${PMHub.goalPct(g)}%</b>.</p>`, fields: [{ name: 'score', label: 'Score (0-10)', type: 'number', min: 0, max: 10, required: true }, { name: 'note', label: 'What went well / what to change', type: 'textarea', full: true, rows: 3 }], values: { score: Math.round(PMHub.goalPct(g) / 10) }, onSubmit: (v) => { Store.commit(() => { g.reviews = [{ at: new Date().toISOString(), by: Auth.user.name, score: Number(v.score), note: v.note, pct: PMHub.goalPct(g) }].concat(g.reviews || []); }); toast('Review saved'); } }); });
act('pf2:new', () => PMHub.pfOpen());
act('pf2:edit', (a) => { const pf = PM.d.portfolios.find((x) => x.id === a.dataset.id); if (pf) PMHub.pfOpen(pf); });
act('pf2:del', async (a) => { const pf = PM.d.portfolios.find((x) => x.id === a.dataset.id); if (!pf) return; if (!(await confirmDlg(html`Delete portfolio <b>${pf.name}</b>? Projects stay.`, { danger: true, ok: 'Delete' }))) return; Store.commit((s) => { PM.d.portfolios = PM.d.portfolios.filter((x) => x.id !== pf.id); s.projects.forEach((p) => { if (p.portfolioId === pf.id) p.portfolioId = ''; }); }); });
act('rp:preset', (a) => { const p = PMHub.PRESETS.find((x) => x.id === a.dataset.id); const f = vs('rep'); Object.assign(f, { preset: p.id, ds: p.ds, cols: '', group: p.group }); Router.refresh(); });
act('rp:ds', (a) => { Object.assign(vs('rep'), { ds: a.value, cols: '', group: '', preset: '' }); Router.refresh(); });
act('rp:group', (a) => { vs('rep').group = a.value; Router.refresh(); });
act('rp:col', (a) => { const cfg = PMHub.cfg(); let cols = cfg.cols.slice(); if (a.checked && !cols.includes(a.dataset.id)) cols.push(a.dataset.id); if (!a.checked) cols = cols.filter((c) => c !== a.dataset.id); vs('rep').cols = cols.join(',') || cfg.cols[0]; Router.refresh(); });
act('rp:exp', (a) => PMHub.exportRep(a.dataset.k));
act('rp:save', async () => { const n = await promptDlg('Save report', 'Report name'); if (!n) return; const f = vs('rep'); const cfg = PMHub.cfg(); Store.commit(() => { PM.d.reports = PM.d.reports || []; PM.d.reports.push({ id: uid('rp'), name: n, ds: cfg.ds, cols: cfg.cols.join(','), group: cfg.group || '', project: f.project || '', member: f.member || '', from: f.from || '', to: f.to || '' }); }); toast('Report saved'); });
act('rp:load', (a) => { const r = (PM.d.reports || []).find((x) => x.id === a.dataset.id); if (!r) return; Object.assign(vs('rep'), { preset: '', ds: r.ds, cols: r.cols, group: r.group, project: r.project, member: r.member, from: r.from, to: r.to }); Router.refresh(); });
act('rp:del', (a) => Store.commit(() => { PM.d.reports = (PM.d.reports || []).filter((x) => x.id !== a.dataset.id); }));
act('pm:json', () => PM.exportJSON(Projects.visible()));
act('pm:import', (a) => PMHub.importDlg(a.dataset.id ? DB.project(a.dataset.id) : null));
const auOf = (a) => PM.d.automations.find((r) => r.id === a.dataset.id);
act('au:new', () => PMHub.ruleOpen());
act('au:edit', (a) => { const r = auOf(a); if (r) PMHub.ruleOpen(r); });
act('au:toggle', (a) => { const r = auOf(a); if (r) Store.commit(() => { r.active = a.checked; }); });
act('au:del', async (a) => { const r = auOf(a); if (!r) return; if (!(await confirmDlg(html`Delete rule <b>${r.name}</b>?`, { danger: true, ok: 'Delete' }))) return; Store.commit(() => { PM.d.automations = PM.d.automations.filter((x) => x.id !== r.id); }); });
act('cf:new', () => PMHub.cfOpen());
act('cf:edit', (a) => { const f = PM.cf(a.dataset.k).find((x) => x.id === a.dataset.id); if (f) PMHub.cfOpen(a.dataset.k, f); });
act('cf:del', async (a) => { const f = PM.cf(a.dataset.k).find((x) => x.id === a.dataset.id); if (!f) return; if (!(await confirmDlg(html`Delete field <b>${f.label}</b>? Saved values are hidden.`, { danger: true, ok: 'Delete' }))) return; Store.commit(() => { PM.d.customFields[a.dataset.k] = PM.cf(a.dataset.k).filter((x) => x.id !== f.id); }); });
act('tt:del', (a) => Store.commit(() => { PM.d.taskTemplates = PM.d.taskTemplates.filter((x) => x.id !== a.dataset.id); }));
act('pms:test', () => { if (!PM.d.settings.slackUrl) { toast('Save a webhook URL first', 'warn'); return; } PM.slack(`Test message from ${Brand.appName()} projects`); toast('Test sent (check Slack / Zapier / Make)'); });
act('pms:push', async () => { if (!('Notification' in window)) { toast('This browser does not support desktop notifications', 'warn'); return; } const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Desktop notifications enabled' : 'Permission not given', r === 'granted' ? 'ok' : 'warn'); });
document.addEventListener('submit', (e) => {
  const f = e.target.closest && e.target.closest('[data-pm-settings]'); if (!f) return; e.preventDefault();
  Store.commit(() => { Object.assign(PM.d.settings, { budgetAlertPct: Number(f.budgetAlertPct.value) || 80, reminderDays: Math.max(0, Number(f.reminderDays.value) || 0), storageMB: Math.max(0, Number(f.storageMB.value) || 0), slackUrl: /^https:\/\//i.test(f.slackUrl.value.trim()) ? f.slackUrl.value.trim() : '', autoReport: f.autoReport.checked, slackAll: f.slackAll.checked }); const r = PM.d.automations.find((x) => x.trigger === 'budget_pct' && !x.projectId); if (r) r.when = String(PM.d.settings.budgetAlertPct); });
  Auth.audit('edit', 'settings', 'Project settings saved'); toast('Project settings saved');
});

/* Desktop (browser) notification for new in-app project notifications while the app is open. */
(() => {
  const _push = Notify.push; let last = 0;
  Notify.push = function (userId, type, title, body, link, key) {
    const r = _push.apply(this, arguments);
    try {
      if (Store.s && PM.d.settings.slackAll && ['project', 'assignment'].includes(type)) PM.slack(`${title}: ${body}`);
      if (Auth.user && userId === Auth.user.id && 'Notification' in window && Notification.permission === 'granted' && document.hidden && Date.now() - last > 3000) { last = Date.now(); new Notification(title, { body: String(body || '').slice(0, 180) }); }
    } catch (e) { /* ignore */ }
    return r;
  };
})();

act('pmd:health', (a) => { const f = vs('projects'); f.tab = 'table'; f.health = a.dataset.k || ''; f.status = ''; Router.refresh(); });
act('pmd:status', (a) => { const f = vs('projects'); f.tab = 'table'; f.status = a.dataset.id || ''; f.health = ''; Router.refresh(); });
