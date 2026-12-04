/* ==========================================================================
   25-motion.js — Visual layer only: page-enter animations.
   On every page change (not on data refreshes or typing in filters):
   • cards fade in + slide up (0.4s), staggered 0.08s per card (CSS: #main.anim-in)
   • KPI numbers count up from 0 to their final text
   • progress bars, chart bars and the line chart animate in (CSS)
   No data or behaviour is changed; the final text is always the original text.
   ========================================================================== */
const Motion = {
  CARDS: '.kpi,.card,.acc-card,.proj-card,.kcol,.rep-tot>span,.ym,.ax-conn',
  NUMS: '.kpi b,.acc-card b,.c360-stats b,.tcard-s b,.rep-tot b,.d-c',
  MAX_STAGGER: 12,
  timer: null,
  reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); },
  /* Run the entry animations for a freshly rendered page */
  enter(root) {
    if (!root || this.reduced()) return;
    let i = 0;
    $$(this.CARDS, root).forEach((el) => {
      if (el.parentElement && el.parentElement.closest('.card,.kpi,.proj-card,.acc-card,.kcol')) return; // only animate the outer card
      el.style.setProperty('--i', Math.min(i++, this.MAX_STAGGER));
    });
    root.classList.remove('anim-in'); void root.offsetWidth; root.classList.add('anim-in');
    clearTimeout(this.timer);
    // Drop the class once everything has played, so later refreshes (typing, saving) do not replay it
    this.timer = setTimeout(() => root.classList.remove('anim-in'), (Math.min(i, this.MAX_STAGGER) * 80) + 1100);
    $$(this.NUMS, root).forEach((el, n) => this.countUp(el, 80 + Math.min(n, this.MAX_STAGGER) * 50));
  },
  /* Count the first number in an element's text from 0 up to its value, keeping prefix / suffix (currency, K, M, %). */
  countUp(el, delay = 0) {
    const final = el.textContent; if (el.children.length) return;
    const m = final.match(/-?\d[\d,]*(?:\.\d+)?/); if (!m) return;
    const target = parseFloat(m[0].replace(/,/g, '')); if (!isFinite(target) || target === 0) return;
    const dec = (m[0].split('.')[1] || '').length; const commas = m[0].includes(',');
    const pre = final.slice(0, m.index), post = final.slice(m.index + m[0].length);
    const fmt = (v) => commas ? v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec);
    const dur = 800; let t0 = 0;
    el.textContent = pre + fmt(0) + post; el.classList.add('counting');
    const step = (ts) => {
      if (!el.isConnected) return;
      if (!t0) t0 = ts;
      const p = Math.min(1, (ts - t0) / dur); const e = 1 - Math.pow(1 - p, 3);
      if (p < 1) { el.textContent = pre + fmt(target * e) + post; requestAnimationFrame(step); } else { el.textContent = final; el.classList.remove('counting'); }
    };
    setTimeout(() => requestAnimationFrame(step), delay);
  }
};
/* Hook into the router: animate only when the page itself changes */
(function () {
  const render = Router.render;
  Router.render = function (first) { render.apply(this, arguments); if (first) Motion.enter($('#main')); };
})();
/* Messaging loads its data after the page opens (skeleton first): play the entrance once that first data arrives. */
if (typeof AX !== 'undefined') {
  const load = AX.load;
  AX.load = async function () { const first = !this.d; const r = await load.apply(this, arguments); if (first && this.d && Router.cur.name === 'messaging') requestAnimationFrame(() => Motion.enter($('#main'))); return r; };
}
