/* ==========================================================================
   34-owner-nav.js — AuraXperts' own (owner) company needs no "Subscription"
   page: it has no plan and never expires (server: env SAAS_OWNER_COMPANY or
   the platform's owner-company list). This CRM build has no SaaS Control
   page; owner tools are not part of the CRM.
   ========================================================================== */
(() => {
  const nav0 = Router.nav;
  Router.nav = function () {
    let items = nav0.apply(this, arguments);
    if (SaaS.platformOwner()) items = items.filter((x) => x.mod !== 'billing');
    return items;
  };
})();
