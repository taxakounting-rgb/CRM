/* ==========================================================================
   31b-client-pick.js — type-to-search for every "Client" dropdown in forms
   (tasks, services, projects, vault, documents, follow-ups, vendor bills…).
   The original <select name="clientId"> stays in the form (hidden), so saving,
   validation and "on change" behaviour are exactly as before; this only adds a
   search box on top of it. Same look as the invoice client picker (.cpick).
   ========================================================================== */
(() => {
  const open0 = Modal.open.bind(Modal);
  Modal.open = function (opts) {
    const m = open0(opts);
    try { m.el.querySelectorAll('select[name="clientId"]').forEach(clientPick); } catch (e) { console.warn(e); }
    return m;
  };

  function clientPick(sel) {
    if (sel.dataset.cpick || sel.disabled) return;
    sel.dataset.cpick = '1';
    const opts = () => [...sel.options].filter((o) => o.value && o.value !== '__add__').map((o) => {
      const c = (typeof DB !== 'undefined' && DB.client && DB.client(o.value)) || {};
      return { value: o.value, label: o.textContent, hay: [o.textContent, c.name, c.code, c.mobile, c.whatsapp, c.email, c.businessName, c.father].join(' ').toLowerCase(), sub: [c.mobile, c.businessName].filter(Boolean).join(' · ') };
    });
    const empty = sel.options[0] && !sel.options[0].value ? sel.options[0].textContent : '';
    const labelOf = (v) => { const o = [...sel.options].find((x) => x.value === v && v); return o ? o.textContent : ''; };

    const box = document.createElement('div'); box.className = 'cpick';
    const q = document.createElement('input');
    q.className = 'inp'; q.type = 'search'; q.autocomplete = 'off'; q.spellcheck = false;
    q.id = (sel.id || 'f_clientId') + '_q';
    q.placeholder = 'Type to search client by name, code, phone…';
    q.setAttribute('aria-label', 'Search client');
    q.value = labelOf(sel.value);
    const list = document.createElement('div'); list.className = 'cpick-list'; list.setAttribute('role', 'listbox'); list.hidden = true;
    box.append(q, list);
    sel.after(box);
    sel.hidden = true; sel.tabIndex = -1;
    const lab = sel.closest('label'); if (lab && lab.htmlFor === sel.id) lab.htmlFor = q.id;
    // Clicking inside the list must not be treated as a click on the <label> (which would refocus the field).
    box.addEventListener('click', (e) => { if (e.target !== q) e.preventDefault(); });

    let items = [], idx = 0;
    const find = (t) => { const w = String(t || '').toLowerCase().split(/\s+/).filter(Boolean); return opts().filter((o) => w.every((x) => o.hay.includes(x))).slice(0, 60); };
    const draw = () => {
      if (!items.length) { list.innerHTML = String(html`<div class="cpick-empty">${q.value.trim() ? 'No client found' : 'No clients yet'}</div>`); list.hidden = false; return; }
      list.innerHTML = items.map((o, i) => String(html`<div class="cpick-it ${i === idx ? 'on' : ''}" role="option" data-i="${i}"><b>${o.label}</b>${o.sub ? html`<small class="muted"> · ${o.sub}</small>` : ''}</div>`)).join('');
      list.hidden = false;
      const on = list.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
    };
    const set = (v) => { if (sel.value !== v) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); } };
    const pick = (o) => { set(o.value); q.value = o.label; list.hidden = true; const f = sel.closest('.fld'); if (f) { f.classList.remove('bad'); const e = f.querySelector('.err'); if (e) e.textContent = ''; } };
    const show = () => { items = find(q.value === labelOf(sel.value) ? '' : q.value); idx = Math.max(0, items.findIndex((o) => o.value === sel.value)); draw(); };

    q.addEventListener('focus', () => { q.select(); show(); });
    q.addEventListener('click', () => { if (list.hidden) show(); });
    q.addEventListener('input', () => { if (!q.value.trim() && !sel.required) set(''); items = find(q.value); idx = 0; draw(); });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) return show(); if (items.length) { idx = (idx + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; draw(); } }
      else if (e.key === 'Enter') { if (!list.hidden) { e.preventDefault(); if (items[idx]) pick(items[idx]); } }
      else if (e.key === 'Escape') { if (!list.hidden) { e.preventDefault(); e.stopPropagation(); list.hidden = true; q.value = labelOf(sel.value); } }
      else if (e.key === 'Tab') { if (!list.hidden && q.value.trim() && q.value !== labelOf(sel.value) && items[idx]) pick(items[idx]); }
    });
    list.addEventListener('mousedown', (e) => { e.preventDefault(); const it = e.target.closest('[data-i]'); if (it) pick(items[+it.dataset.i]); });
    q.addEventListener('blur', () => setTimeout(() => {
      list.hidden = true;
      if (!q.value.trim()) { if (!sel.required) set(''); q.value = sel.required ? labelOf(sel.value) : ''; }
      else q.value = labelOf(sel.value);
      if (!q.value && empty && !sel.required) q.placeholder = empty.replace(/^—\s*|\s*—$/g, '') + ' (type to search)';
    }, 120));
    // Code that sets the select (e.g. a preset client) keeps the box in step.
    sel.addEventListener('change', () => { if (document.activeElement !== q) q.value = labelOf(sel.value); });
  }
})();
