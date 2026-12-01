// Minimal IMAP client + MIME parser (no npm dependencies) to read replies from the company's mailbox.
// Only new messages from known contacts are copied into the AuraXperts inbox; nothing is changed in the mailbox
// (BODY.PEEK keeps messages unread).
import net from 'node:net';
import tls from 'node:tls';

export class Imap {
  constructor(o) { this.o = o; this.buf = Buffer.alloc(0); this.wait = null; this.n = 0; }
  _attach(s) {
    this.sock = s;
    s.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); if (this.wait) this.wait(); });
    s.on('error', (e) => { this.err = e; if (this.wait) this.wait(); });
    s.on('close', () => { this.closed = true; if (this.wait) this.wait(); });
  }
  async _need(fn) { // resolve when fn() returns non-null
    for (;;) {
      const r = fn(); if (r !== null) return r;
      if (this.err) throw this.err; if (this.closed) throw new Error('Mail server closed the connection');
      await new Promise((res) => { this.wait = () => { this.wait = null; res(); }; });
    }
  }
  _line() { return this._need(() => { const i = this.buf.indexOf('\r\n'); if (i < 0) return null; const l = this.buf.subarray(0, i).toString('latin1'); this.buf = this.buf.subarray(i + 2); return l; }); }
  _bytes(n) { return this._need(() => { if (this.buf.length < n) return null; const b = this.buf.subarray(0, n); this.buf = this.buf.subarray(n); return b; }); }
  /* Read one response item: a line plus any literals inside it. */
  async _item() {
    let line = await this._line(); const lits = [];
    let m;
    while ((m = line.match(/\{(\d+)\}$/))) { lits.push(await this._bytes(Number(m[1]))); line += '\u0000' + (await this._line()); }
    return { line, lits };
  }
  async cmd(text) {
    const tag = 'A' + (++this.n); this.sock.write(`${tag} ${text}\r\n`); const items = [];
    for (;;) {
      const it = await this._item();
      if (it.line.startsWith(tag + ' ')) {
        if (!/^\S+ OK/i.test(it.line)) { const e = new Error('Mail server: ' + it.line.slice(tag.length + 1).slice(0, 200)); throw e; }
        return items;
      }
      items.push(it);
    }
  }
  async open() {
    const { host, port, security = 'ssl', timeoutMs = 20000 } = this.o;
    const p = Number(port) || (security === 'ssl' ? 993 : 143);
    await new Promise((res, rej) => {
      const s = security === 'ssl' ? tls.connect({ host, port: p, servername: host }, res) : net.connect({ host, port: p }, res);
      s.once('error', rej); s.setTimeout(timeoutMs, () => s.destroy(new Error('Mail server did not answer in time'))); this._attach(s);
    });
    const g = await this._line(); if (!/^\* (OK|PREAUTH)/i.test(g)) throw new Error('Mail server: ' + g.slice(0, 200));
    await this.cmd(`LOGIN ${q(this.o.user)} ${q(this.o.pass || '')}`);
  }
  async select(box = 'INBOX') {
    const items = await this.cmd(`EXAMINE ${q(box)}`); const out = {};
    items.forEach(({ line }) => { let m; if ((m = line.match(/UIDVALIDITY (\d+)/i))) out.uidValidity = Number(m[1]); if ((m = line.match(/UIDNEXT (\d+)/i))) out.uidNext = Number(m[1]); });
    return out;
  }
  async searchFrom(uid) {
    const items = await this.cmd(`UID SEARCH UID ${uid}:*`);
    const l = items.find((x) => /^\* SEARCH/i.test(x.line)); if (!l) return [];
    return l.line.replace(/^\* SEARCH/i, '').trim().split(/\s+/).filter(Boolean).map(Number).filter((u) => u >= uid).sort((a, b) => a - b);
  }
  async fetch(uid, maxBytes = 300000) {
    const items = await this.cmd(`UID FETCH ${uid} (UID BODY.PEEK[]<0.${maxBytes}>)`);
    const it = items.find((x) => x.lits.length); return it ? it.lits[0] : null;
  }
  async close() { try { await Promise.race([this.cmd('LOGOUT'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* ignore */ } try { this.sock.destroy(); } catch { /* ignore */ } }
}
const q = (s) => '"' + String(s).replace(/(["\\])/g, '\\$1') + '"';

/* ---------- MIME ---------- */
function decodeBytes(buf, charset) {
  try { return new TextDecoder(String(charset || 'utf-8').toLowerCase().replace(/^(us-)?ascii$/, 'utf-8'), { fatal: false }).decode(buf); }
  catch { return buf.toString('utf8'); }
}
export function decodeWords(s) {
  return String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (m, cs, enc, txt) => {
    try {
      const b = enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
      return decodeBytes(b, cs);
    } catch { return m; }
  });
}
function qp(s) { return Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'); }
function headersOf(raw) {
  const h = {}; raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach((l) => { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(); if (!(k in h)) h[k] = l.slice(i + 1).trim(); } });
  return h;
}
const param = (v, name) => { const m = String(v || '').match(new RegExp(name + '\\s*=\\s*("([^"]*)"|[^;\\s]+)', 'i')); return m ? (m[2] ?? m[1]) : ''; };

/* raw: Buffer of one message. Returns {from, fromName, subject, date, messageId, inReplyTo, text}. */
export function parseMail(raw) {
  const s = raw.toString('latin1');
  const top = part(s);
  const h = top.h;
  const fromRaw = decodeWords(h.from || '');
  const em = (fromRaw.match(/<([^>]+)>/) || fromRaw.match(/([^\s<>"]+@[^\s<>"]+)/) || [])[1] || '';
  return {
    from: em.trim().toLowerCase(), fromName: fromRaw.replace(/<[^>]*>/, '').replace(/"/g, '').trim(),
    subject: decodeWords(h.subject || ''), date: h.date || '', messageId: (h['message-id'] || '').trim(), inReplyTo: (h['in-reply-to'] || '').trim(),
    text: stripQuoted(top.text || '')
  };
}
function part(s) {
  const i = s.search(/\r?\n\r?\n/); const head = i < 0 ? s : s.slice(0, i); const body = i < 0 ? '' : s.slice(i).replace(/^\r?\n\r?\n/, '');
  const h = headersOf(head); const ct = (h['content-type'] || 'text/plain').toLowerCase();
  if (ct.startsWith('multipart/')) {
    const b = param(h['content-type'], 'boundary'); if (!b) return { h, text: '' };
    const pieces = body.split('--' + b).slice(1).filter((p) => !p.startsWith('--')).map((p) => part(p.replace(/^\r?\n/, '')));
    const plain = pieces.find((p) => p.kind === 'plain' && p.text.trim()) || pieces.find((p) => p.text && p.text.trim() && p.kind !== 'html') || pieces.find((p) => p.text && p.text.trim());
    return { h, text: plain ? plain.text : '', kind: plain ? plain.kind : '' };
  }
  if (!ct.startsWith('text/')) return { h, text: '', kind: 'other' };
  const enc = (h['content-transfer-encoding'] || '').toLowerCase();
  const bytes = enc === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64') : enc === 'quoted-printable' ? qp(body) : Buffer.from(body, 'latin1');
  let text = decodeBytes(bytes, param(h['content-type'], 'charset'));
  const html = ct.startsWith('text/html');
  if (html) text = htmlToText(text);
  return { h, text, kind: html ? 'html' : 'plain' };
}
function htmlToText(h) {
  return h.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '').replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+\n/g, '\n');
}
/* Keep only the new reply, not the quoted original message below it. */
export function stripQuoted(t) {
  t = String(t).replace(/\r\n/g, '\n');
  const cuts = [/\n[ \t]*On [^\n]{0,200}(\n[^\n]{0,120})?wrote:[ \t]*\n/i, /\n-{2,}\s*Original Message\s*-{2,}/i, /\n_{8,}\s*\n/, /\nFrom: [^\n]+\n(Sent|Date): /i, /\n[ \t]*>[^\n]*\n[ \t]*>/];
  let end = t.length; cuts.forEach((re) => { const m = ('\n' + t).match(re); if (m && m.index - 1 < end) end = Math.max(0, m.index - 1); });
  return t.slice(0, end).split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
}
