// Minimal SMTP client (no npm dependencies). Works with Gmail (App Password), Outlook/Office 365,
// Zoho, Hostinger, cPanel mail, etc.  security: 'ssl' (port 465), 'starttls' (port 587), 'none' (local relay).
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

export class Smtp {
  constructor(o) { this.o = o; this.buf = ''; this.waiters = []; this.sock = null; }

  _attach(sock) {
    this.sock = sock; sock.setEncoding('utf8');
    sock.on('data', (d) => { this.buf += d; this._pump(); });
    sock.on('error', (e) => { this.err = e; this._fail(e); });
    sock.on('close', () => this._fail(new Error('Mail server closed the connection')));
  }
  _fail(e) { const w = this.waiters; this.waiters = []; w.forEach((x) => x.rej(e)); }
  /* Resolves with one complete (possibly multi-line) reply: {code, text}. */
  _pump() {
    while (this.waiters.length) {
      const lines = this.buf.split('\r\n'); let end = -1;
      for (let i = 0; i < lines.length - 1; i++) { if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) { end = i; break; } }
      if (end < 0) return;
      const reply = lines.slice(0, end + 1); this.buf = lines.slice(end + 1).join('\r\n');
      const w = this.waiters.shift(); w.res({ code: Number(reply[end].slice(0, 3)), text: reply.map((l) => l.slice(4)).join('\n') });
    }
  }
  _read() { return new Promise((res, rej) => { this.waiters.push({ res, rej }); this._pump(); }); }
  async cmd(line, expect) {
    if (line !== null) this.sock.write(line + '\r\n');
    const r = await this._read();
    const ok = Array.isArray(expect) ? expect.includes(r.code) : r.code === expect;
    if (!ok) { const e = new Error(`Mail server: ${r.code} ${r.text}`.slice(0, 300)); e.code = r.code; throw e; }
    return r;
  }

  async open() {
    const { host, port, security = 'ssl', timeoutMs = 20000 } = this.o;
    const p = Number(port) || (security === 'ssl' ? 465 : 587);
    await new Promise((res, rej) => {
      const s = security === 'ssl' ? tls.connect({ host, port: p, servername: host }, res) : net.connect({ host, port: p }, res);
      s.once('error', rej); s.setTimeout(timeoutMs, () => s.destroy(new Error('Mail server did not answer in time'))); this._attach(s);
    });
    await this.cmd(null, 220);
    const helo = 'EHLO ' + (this.o.heloName || ((String(this.o.fromEmail || this.o.user || '').split('@')[1] || '').replace(/[^\w.-]/g, '')) || 'localhost');
    let r = await this.cmd(helo, 250);
    if (security === 'starttls') {
      await this.cmd('STARTTLS', 220);
      const raw = this.sock; raw.removeAllListeners('data'); raw.removeAllListeners('close'); raw.removeAllListeners('error');
      await new Promise((res, rej) => { const s = tls.connect({ socket: raw, servername: host }, res); s.once('error', rej); this.buf = ''; this._attach(s); });
      r = await this.cmd(helo, 250);
    }
    if (this.o.user) {
      if (/AUTH[ =][^\n]*PLAIN/i.test(r.text)) await this.cmd('AUTH PLAIN ' + Buffer.from(`\0${this.o.user}\0${this.o.pass || ''}`).toString('base64'), 235);
      else {
        await this.cmd('AUTH LOGIN', 334);
        await this.cmd(Buffer.from(this.o.user).toString('base64'), 334);
        await this.cmd(Buffer.from(this.o.pass || '').toString('base64'), 235);
      }
    }
  }

  /* msg: {from, fromName, to, toName, replyTo, subject, text, html} */
  async send(msg) {
    const raw = buildMime(msg);
    await this.cmd(`MAIL FROM:<${msg.from}>`, 250);
    await this.cmd(`RCPT TO:<${msg.to}>`, [250, 251]);
    await this.cmd('DATA', 354);
    const body = raw.replace(/\r?\n/g, '\r\n').split('\r\n').map((l) => (l.startsWith('.') ? '.' + l : l)).join('\r\n');
    const r = await this.cmd(body + '\r\n.', 250);
    return { id: (r.text.match(/[\w.@<>-]{6,}/) || [''])[0] };
  }
  async reset() { try { await this.cmd('RSET', 250); } catch { /* ignore */ } }
  async close() { try { this.sock.write('QUIT\r\n'); } catch { /* ignore */ } try { this.sock.end(); this.sock.destroy(); } catch { /* ignore */ } }
}

/* ---------- MIME ---------- */
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trim();
const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const addr = (email, name) => (name ? `"${encWord(String(name).replace(/["\\\r\n]/g, ''))}" <${email}>` : `<${email}>`);
const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

/* m: {from, fromName, to, toName, replyTo, subject, text, html, inReplyTo, attachments:[{name,type,data(base64)}]} */
export function buildMime(m) {
  const id = () => 'ax_' + randomUUID().replace(/-/g, '');
  const domain = (String(m.from).split('@')[1] || 'crm.local').replace(/[^\w.-]/g, '');
  const alt = id(); const mixed = id();
  const atts = (m.attachments || []).filter((a) => a && a.data);
  const ref = m.inReplyTo ? clean(m.inReplyTo).replace(/^<?/, '<').replace(/>?$/, '>') : '';
  const h = [
    `From: ${addr(clean(m.from), clean(m.fromName))}`,
    `To: ${addr(clean(m.to), clean(m.toName))}`,
    m.replyTo ? `Reply-To: ${addr(clean(m.replyTo))}` : '',
    `Subject: ${encWord(clean(m.subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${m.messageId || `<${randomUUID()}@${domain}>`}`,
    ref ? `In-Reply-To: ${ref}` : '', ref ? `References: ${ref}` : '',
    !ref && m.unsubscribe ? `List-Unsubscribe: <mailto:${clean(m.unsubscribe)}?subject=Unsubscribe>` : '',
    'MIME-Version: 1.0'
  ].filter(Boolean);
  const altPart = [`Content-Type: multipart/alternative; boundary="${alt}"`, '',
    `--${alt}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(m.text || ''),
    `--${alt}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(m.html || ''),
    `--${alt}--`];
  if (!atts.length) return [...h, ...altPart, ''].join('\r\n');
  const fname = (n) => encWord(String(n || 'file').replace(/["\\\r\n]/g, '_'));
  const parts = atts.map((a) => [`--${mixed}`, `Content-Type: ${clean(a.type) || 'application/octet-stream'}; name="${fname(a.name)}"`, `Content-Disposition: attachment; filename="${fname(a.name)}"`, 'Content-Transfer-Encoding: base64', '', String(a.data).replace(/\s+/g, '').replace(/.{1,76}/g, '$&\r\n').trim()].join('\r\n'));
  return [...h, `Content-Type: multipart/mixed; boundary="${mixed}"`, '', `--${mixed}`, ...altPart, ...parts, `--${mixed}--`, ''].join('\r\n');
}

export const validEmail = (v) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(String(v || ''));
