/* ==========================================================================
   25-modules.js — Optional add-on modules.
   Each module lives in its own folder src/modules/<id>/ (module.js + module.css)
   and is listed in src/modules.json; the build adds it to the single HTML file.
   At runtime a module calls CRMModules.register({...}); an administrator can turn
   it on/off per company in Settings › Modules, and open its own settings there.
   Remove a module = delete it from src/modules.json and rebuild.
   ========================================================================== */
const CRMModules = {
  list: [],
  register(def) {
    if (this.list.some((m) => m.id === def.id)) return;
    this.list.push(def);
    if (def.perm && !MODULES.some(([m]) => m === def.perm[0])) MODULES.push(def.perm);
    if (def.icons) Object.assign(ICONS, def.icons);
  },
  get(id) { return this.list.find((m) => m.id === id); },
  enabled(id) { const m = (Store.s && Store.s.settings && Store.s.settings.modules) || {}; return m[id] !== false; },
  set(id, on) {
    const def = this.get(id); if (!def) return;
    Store.commit((s) => { s.settings.modules = Object.assign({}, s.settings.modules, { [id]: !!on }); });
    Auth.audit('edit', 'settings', `Module "${def.name}" turned ${on ? 'on' : 'off'}`);
    if (on && def.onEnable) def.onEnable(); if (!on && def.onDisable) def.onDisable();
    App.renderChrome(); Router.refresh();
  },
  /* Called after Seed.ensure: lets modules add their own data arrays / permissions to old installs. */
  ensure(s) { this.list.forEach((m) => { if (m.ensure) { try { m.ensure(s); } catch (e) { console.warn('module ensure', m.id, e); } } }); }
};

/* Menu: enabled modules appear after the item named in def.nav.after */
(() => {
  const baseNav = Router.nav;
  Router.nav = function () {
    const items = baseNav.call(Router);
    CRMModules.list.forEach((m) => {
      if (!m.nav || !CRMModules.enabled(m.id) || !Auth.can(m.perm ? m.perm[0] : m.id)) return;
      const i = items.findIndex((x) => x.mod === m.nav.after);
      items.splice(i >= 0 ? i + 1 : Math.max(0, items.length - 1), 0, { mod: m.id, label: m.nav.label, ic: m.nav.icon, href: '#/' + m.id });
    });
    return items;
  };
  // Seed is defined later (99-boot.js), so hook it when the app starts.
  const baseBoot = App.boot;
  App.boot = function () {
    const baseEnsure = Seed.ensure;
    Seed.ensure = async function () { await baseEnsure.call(Seed); if (Store.s && Store.s.users && Store.s.users.length) CRMModules.ensure(Store.s); };
    return baseBoot.call(App);
  };
})();

/* Settings › Modules tab */
Views.settings.t_modules = function () {
  const canE = Auth.can('settings', 'edit');
  if (!CRMModules.list.length) return emptyState('No modules installed', 'Add a module folder to src/modules and list it in src/modules.json, then rebuild.');
  return html`<div class="card"><div class="card-h"><h3>Modules</h3></div><p class="muted sm">Turn add-on modules on or off for your company. A module that is off is hidden from the menu and stops running; its data is kept.</p>
    <ul class="list mod-list">${CRMModules.list.map((m) => { const on = CRMModules.enabled(m.id); return html`<li class="row-between wrap">
      <span class="mod-info">${icon(m.nav ? m.nav.icon : 'grid')}<span><b>${m.name}</b> ${badge(on ? 'On' : 'Off', on ? 'green' : 'grey')} <small class="muted">v${m.version || '1.0'}</small><br><small class="muted">${m.description || ''}</small></span></span>
      <span class="row-acts">${m.settings && on && canE ? btn('Settings', 'mod:settings', { id: m.id, cls: 'sm ghost', icon: 'settings' }) : ''}${canE ? btn(on ? 'Turn off' : 'Turn on', 'mod:toggle', { id: m.id, cls: 'sm ' + (on ? 'ghost' : 'primary') }) : ''}</span></li>`; })}</ul></div>`;
};
act('mod:toggle', async (a) => {
  const m = CRMModules.get(a.dataset.id); if (!m) return;
  const on = CRMModules.enabled(m.id);
  if (on && !(await confirmDlg(html`Turn off <b>${m.name}</b>? It will be hidden from the menu and stop running. Its data is kept, and you can turn it on again any time.`, { ok: 'Turn off' }))) return;
  CRMModules.set(m.id, !on); toast(`${m.name} ${on ? 'turned off' : 'turned on'}`);
});
act('mod:settings', (a) => { const m = CRMModules.get(a.dataset.id); if (m && m.settings) m.settings(); });
