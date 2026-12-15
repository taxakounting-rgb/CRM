/* ==========================================================================
   32-pw-reset.js — Forgot password by e-mail code (company + employee).
   Company sign-in screen: "Forgot company password?" -> code to the company e-mail
     (Settings › Company profile, else the Super Admin's e-mail) -> new company password.
   Employee sign-in screen: "Forgot password?" -> code to the employee's own e-mail
     -> new password (saved in the cloud for every computer).
   The e-mail is sent by AuraXperts from the server (api/reset.js). Only salted
   PBKDF2 hashes leave the browser. Other screens are untouched: this file only
   adds the link / replaces the old "ask your admin" dialog.
   ========================================================================== */
const PwReset = {
  API: '/api/reset',
  async call(body) {
    const r = await fetch(this.API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch (e) { /* non-JSON */ }
    if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; e.code = j.code || ''; throw e; }
    return j;
  },
  busy(b, on, text) { if (!b) return; if (on) { b.dataset.t = b.textContent; b.textContent = text; } else b.textContent = b.dataset.t || b.textContent; b.disabled = on; },
  shake(f) { f.classList.add('shake'); setTimeout(() => f.classList.remove('shake'), 400); },
  adminHint() { return html`<p class="sm muted center mt">No e-mail on your account? Ask your <b>Super Admin / Admin</b> to reset it from <b>Settings › Users › Reset password</b>.</p>`; },

  /* Step 1: who are you? kind = 'company' | 'user' */
  ask(kind, prefill = '', msg = '') {
    const co = kind === 'company';
    $('#app').innerHTML = String(App.authFrame(html`<h2>${co ? 'Forgot company password' : 'Forgot password'}</h2>
      <p class="muted">${co ? 'Enter your company username. We will e-mail a 6-digit code to the company e-mail address.' : 'Enter your username or e-mail. We will send a 6-digit code to the e-mail saved on your account.'}</p>
      ${msg ? html`<div class="note err">${msg}</div>` : ''}
      <form id="pr-ask" novalidate>
        <label class="fld"><span>${co ? 'Company username' : 'Username or e-mail'}</span><input name="who" autocomplete="${co ? 'off' : 'username'}" autocapitalize="none" value="${prefill}" required autofocus></label>
        <p class="err" data-e role="alert"></p>
        <button class="btn primary block lg" type="submit">Send code</button>
        <button type="button" class="btn ghost block" data-back>Back to sign in</button>
      </form>${co ? '' : this.adminHint()}`));
    App.bindAuthCommon();
    $('[data-back]').onclick = () => (co ? App.showCompanyLogin() : App.showLogin());
    const f = $('#pr-ask');
    f.onsubmit = async (e) => {
      e.preventDefault(); const err = $('[data-e]'); err.textContent = '';
      const who = f.who.value.trim(); if (!who) { err.textContent = co ? 'Enter the company username.' : 'Enter your username or e-mail.'; return; }
      const b = f.querySelector('button[type=submit]'); this.busy(b, true, 'Sending code…');
      try {
        const j = co ? await this.call({ action: 'co_start', id: who.toLowerCase() }) : await this.call({ action: 'user_start', token: Cloud.st.token, username: who });
        this.verify(kind, who, j);
      } catch (ex) { this.busy(b, false); err.textContent = ex.message; this.shake(f); }
    };
  },

  /* Step 2: code from the e-mail + new password */
  verify(kind, who, sent) {
    const co = kind === 'company';
    $('#app').innerHTML = String(App.authFrame(html`<h2>Check your e-mail</h2>
      <div class="note ok">We sent a 6-digit code to <b>${sent.sentTo}</b>. It is valid for ${sent.minutes || 15} minutes. Also check the Spam / Junk folder.</div>
      <form id="pr-set" novalidate>
        <label class="fld"><span>Verification code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="otp" required autofocus></label>
        <label class="fld"><span>New ${co ? 'company ' : ''}password</span><div class="pw-wrap"><input name="p1" type="password" autocomplete="new-password" data-strength required><button type="button" class="icon-btn" data-pw-eye aria-label="Show password">${icon('eye')}</button></div><div class="pw-meter" data-meter><i></i></div><small class="help">8+ characters with upper &amp; lower case letters and a number.</small></label>
        <label class="fld"><span>Confirm new password</span><input name="p2" type="password" autocomplete="new-password" required></label>
        <p class="err" data-e role="alert"></p>
        <button class="btn primary block lg" type="submit">Reset password</button>
        <div class="row-between"><a href="#" data-resend>Send a new code</a><a href="#" data-back>Back to sign in</a></div>
      </form>`));
    App.bindAuthCommon();
    $('[data-back]').onclick = (e) => { e.preventDefault(); co ? App.showCompanyLogin() : App.showLogin(); };
    let wait = 0; const rs = $('[data-resend]');
    const tick = () => { if (!document.body.contains(rs)) return; if (wait > 0) { rs.textContent = `Send a new code (${wait}s)`; wait--; setTimeout(tick, 1000); } else rs.textContent = 'Send a new code'; };
    wait = 45; tick();
    rs.onclick = async (e) => {
      e.preventDefault(); if (wait > 0) return; const err = $('[data-e]'); err.textContent = '';
      try { const j = co ? await this.call({ action: 'co_start', id: who.toLowerCase() }) : await this.call({ action: 'user_start', token: Cloud.st.token, username: who }); sent = j; toast(`A new code was sent to ${j.sentTo}`); wait = 45; tick(); }
      catch (ex) { err.textContent = ex.message; }
    };
    const f = $('#pr-set');
    f.onsubmit = async (e) => {
      e.preventDefault(); const err = $('[data-e]'); err.textContent = '';
      const code = f.code.value.replace(/\D/g, '');
      if (code.length !== 6) { err.textContent = 'Enter the 6-digit code from the e-mail.'; return; }
      const pe = Auth.policy(f.p1.value); if (pe) { err.textContent = pe; return; }
      if (f.p1.value !== f.p2.value) { err.textContent = 'Passwords do not match.'; return; }
      const b = f.querySelector('button[type=submit]'); this.busy(b, true, 'Saving…');
      try {
        const salt = Crypto.newSalt(); const hash = await Crypto.hashPassword(f.p1.value, salt);
        if (co) {
          const id = who.toLowerCase();
          await this.call({ action: 'co_finish', id, code, salt, hash });
          localStorage.setItem('crm_co_remember', id);
          try { await Cloud.signIn(id, f.p1.value); } catch (ex) { App.showCompanyLogin('Company password changed. Please sign in with your new password.'); return; }
          toast('Company password changed.');
          if (needsSetup()) App.showSetup(); else App.showLogin('signin', 'Company password changed. Now sign in with your own employee login.');
        } else {
          const j = await this.call({ action: 'user_finish', token: Cloud.st.token, uid: sent.uid, code, salt, hash });
          try { await Cloud.reconcile({ ver: j.ver, savedAt: j.savedAt }, false); } catch (ex) { /* next sync brings it */ }
          App.showLogin('signin', 'Your password was changed. Sign in with your new password.');
        }
      } catch (ex) { this.busy(b, false); err.textContent = ex.message; f.code.focus(); this.shake(f); }
    };
  }
};

/* ---- Hooks into the existing sign-in screens (no other change to them) ---- */
(() => {
  const coLogin = App.showCompanyLogin;
  App.showCompanyLogin = function (...a) {
    const r = coLogin.apply(this, a);
    const f = $('#col-form'); const e = f && f.querySelector('[data-e]');
    if (e && !f.querySelector('[data-co-forgot]')) {
      e.insertAdjacentHTML('beforebegin', String(html`<div class="row-between"><span></span><a href="#" data-co-forgot>Forgot company password?</a></div>`));
      f.querySelector('[data-co-forgot]').onclick = (ev) => { ev.preventDefault(); PwReset.ask('company', f.id.value.trim()); };
    }
    return r;
  };
  const empLogin = App.showLogin;
  App.showLogin = function (...a) {
    const r = empLogin.apply(this, a);
    const l = $('[data-forgot]'); const lf = $('#login-form');
    if (l) l.onclick = (ev) => { ev.preventDefault(); PwReset.ask('user', lf ? lf.username.value.trim() : ''); };
    return r;
  };
})();
