/* ==========================================================================
   35-control.js — the standalone /control page (AuraXperts SaaS Control).
   Active only when the page was built with window.AX_CONTROL = 1
   (dist/control.html). It never loads a company: no company sign-in, no
   employee login, no local CRM data. Own shell (sidebar + header), own hash
   routes #/saasctl[/...], owner password to unlock (SaaSCtl in
   34-saas-admin.js), auto-lock after 30 minutes without activity.
   In the normal CRM (/app) this file does nothing.
   ========================================================================== */
if (window.AX_CONTROL) (() => {
  const NAV = [['', 'Dashboard', 'dashboard'], ['companies', 'Companies', 'clients'], ['users', 'All users', 'team'], ['clients', 'All clients', 'clients'], ['payments', 'Payments', 'invoices'], ['activity', 'Activity', 'timer'], ['plans', 'Plans & pricing', 'crown'], ['settings', 'Settings', 'settings'], ['log', 'Owner log', 'audit']];
  /* Always the AuraXperts look here, whatever theme a company's CRM uses in this browser (same website, same
     browser storage). Light/dark for this page is kept apart from the CRM's own setting. */
  const AX_SKIN = Object.assign(Theme.makeCustom({ brand: '#6d3df0', side: '#1c1240' }, 'auraxperts', 'AuraXperts', 'AuraXperts SaaS Control'), { hero: '#2c1678' });
  Theme.skin = () => AX_SKIN; Theme.skinId = () => 'auraxperts';
  Theme.mode = () => localStorage.getItem('ctl_mode') || 'light';
  Theme.setMode = (m) => { localStorage.setItem('ctl_mode', m); Theme.apply(); };
  Theme.toggle = () => Theme.setMode(Theme.dark() ? 'light' : 'dark');
  const IDLE = 30 * 60000; let last = Date.now(); let pending = false;
  const Ctl = {
    params() { const h = location.hash.replace(/^#\/?/, ''); const p = h.split('/').filter(Boolean).map(decodeURIComponent); return p[0] === 'saasctl' ? p.slice(1) : null; },
    lockScreen(p) {
      $('#app').innerHTML = String(html`<div class="ctl-lockwrap"><div class="ctl-brand"><img src="/assets/logo.png" alt="AuraXperts" onerror="this.remove()"><span>SaaS Control</span></div><main id="main">${SaaSCtl.unlock()}</main><p class="muted sm ctl-note">${icon('lock')} Private owner area. Not part of any company's CRM.</p></div>`);
      SaaSCtl.mount($('#main'), p); const i = $('#sc-unlock [name=pw]'); if (i) i.focus();
    },
    shell() {
      $('#app').innerHTML = String(html`<div class="shell ctl-shell ${localStorage.getItem('ctl_side') === 'min' ? 'side-min' : ''}">
        <aside class="side" aria-label="SaaS Control navigation"><div class="side-top"><a href="#/saasctl" class="ctl-logo" aria-label="Dashboard"><img src="/assets/mark.png" alt="" onerror="this.remove()"><span><b>AuraXperts</b><small>SaaS Control</small></span></a></div><nav id="sidenav"></nav>
          <div class="side-user ctl-side-foot"><button type="button" class="nav-it" data-act="sc:lock">${icon('lock')}<span>Lock</span></button></div></aside>
        <div class="side-scrim" data-act="side:close"></div>
        <div class="mainwrap"><header class="top" id="topbar"></header><main id="main" tabindex="-1"></main>
        <footer class="foot">AuraXperts SaaS Control · only for the platform owner</footer></div></div>`);
    },
    chrome(p) {
      const cur = p[0] === 'co' ? (p[2] === 'user' ? 'users' : p[2] === 'client' ? 'clients' : 'companies') : (p[0] || ''); const pend = SaaSCtl.c.home && SaaSCtl.c.home.pending;
      $('#sidenav').innerHTML = String(html`${NAV.map(([k, l, ic]) => html`<a href="#/saasctl${k ? '/' + k : ''}" class="nav-it ${cur === k ? 'on' : ''}" title="${l}">${icon(ic)}<span>${l}</span>${k === 'payments' && pend ? html`<em class="nbadge">${pend}</em>` : ''}</a>`)}`);
      $('#topbar').innerHTML = String(html`<button type="button" class="icon-btn only-m" data-act="side:open" aria-label="Open menu">${icon('menu')}</button>
        <div class="ctl-title">${icon('server')} <b>SaaS Control</b> <span class="muted hide-m">every company, employee, subscription and payment</span></div><span class="grow"></span>
        <span class="hide-m">${badge('Owner', 'black')}</span>
        <button type="button" class="icon-btn" data-act="ctl:theme" aria-label="Toggle dark mode" title="Dark / Light">${icon(Theme.dark() ? 'sun' : 'moon')}</button>
        <button type="button" class="btn sm ghost" data-act="sc:lock" title="Lock SaaS Control">${icon('lock')} <span class="hide-m">Lock</span></button>`);
    },
    render(changed) {
      const p = this.params(); if (!p) { location.replace('#/saasctl'); return; }
      Router.cur = { name: 'saasctl', params: p, query: {} };
      if (!SaaSCtl.tok) { if (!$('#sc-unlock')) this.lockScreen(p); return; }
      if (!$('.ctl-shell')) { this.shell(); changed = true; }
      this.chrome(p);
      const main = $('#main');
      // Same as Router.render in the CRM: keep the caret in search boxes, size the charts, page-change animation.
      const ae = document.activeElement; const fid = ae && main.contains(ae) && ae.id; const sel = fid && ae.selectionStart !== undefined ? [ae.selectionStart, ae.selectionEnd] : null;
      main.innerHTML = String(Views.saasctl.render(p)); Views.saasctl.mount(main, p); Charts.hydrate(main);
      if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignore */ } } }
      if (changed && typeof Motion !== 'undefined' && Motion.enter) Motion.enter(main);
      if (changed) { main.scrollTop = 0; window.scrollTo(0, 0); document.body.classList.remove('nav-open'); }
    }
  };
  Router.go = () => Ctl.render(true);
  Router.refresh = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; Ctl.render(false); }); };
  App.renderChrome = () => {};
  act('ctl:theme', () => { Theme.toggle(); Router.refresh(); });
  act('side:toggle', () => { const s = $('.shell'); s.classList.toggle('side-min'); localStorage.setItem('ctl_side', s.classList.contains('side-min') ? 'min' : ''); });
  App.boot = async function () {
    Theme.apply(); document.title = 'SaaS Control · AuraXperts';
    // Plans + currency for the forms (in the CRM these come from the company's status call).
    fetch(SaaS.API).then((r) => r.json()).then((j) => { SaaS.data = { plans: j.plans || [], currency: j.currency }; }).catch(() => {});
    ['click', 'keydown', 'pointermove'].forEach((ev) => document.addEventListener(ev, () => { last = Date.now(); }, { passive: true }));
    setInterval(() => { if (SaaSCtl.tok && Date.now() - last > IDLE) { SaaSCtl.lock(); toast('Locked after 30 minutes without activity.', 'info'); } }, 30000);
    window.addEventListener('hashchange', () => Router.go());
    if (!/^#\/saasctl/.test(location.hash)) history.replaceState(null, '', '#/saasctl');
    Router.go();
  };
})();
