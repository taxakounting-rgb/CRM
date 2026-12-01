// Test doubles: an in-memory Upstash-compatible Redis REST server, a plain SMTP server and a WhatsApp gateway.
import http from 'node:http';
import net from 'node:net';

export function startFakeRedis() {
  const kv = new Map(); const exp = new Map();
  const alive = (k) => { if (exp.has(k) && exp.get(k) < Date.now()) { kv.delete(k); exp.delete(k); } return kv.has(k); };
  const run = (c) => {
    const [cmd, k, ...a] = c; const C = String(cmd).toUpperCase();
    switch (C) {
      case 'GET': return alive(k) ? kv.get(k) : null;
      case 'SET': { const nx = a.includes('NX'); if (nx && alive(k)) return null; kv.set(k, String(a[0])); const ei = a.indexOf('EX'); if (ei >= 0) exp.set(k, Date.now() + Number(a[ei + 1]) * 1000); else exp.delete(k); return 'OK'; }
      case 'DEL': return kv.delete(k) ? 1 : 0;
      case 'INCR': { const n = Number(alive(k) ? kv.get(k) : 0) + 1; kv.set(k, String(n)); return n; }
      case 'EXPIRE': exp.set(k, Date.now() + Number(a[0]) * 1000); return 1;
      case 'HSET': { const h = alive(k) ? kv.get(k) : new Map(); for (let i = 0; i < a.length; i += 2) h.set(String(a[i]), String(a[i + 1])); kv.set(k, h); return 1; }
      case 'HGET': return alive(k) ? (kv.get(k).get(String(a[0])) ?? null) : null;
      case 'HGETALL': return alive(k) ? [...kv.get(k)].flat() : [];
      case 'HDEL': return alive(k) && kv.get(k).delete(String(a[0])) ? 1 : 0;
      case 'SADD': { const s = alive(k) ? kv.get(k) : new Set(); a.forEach((x) => s.add(String(x))); kv.set(k, s); return 1; }
      case 'SREM': { if (alive(k)) a.forEach((x) => kv.get(k).delete(String(x))); return 1; }
      case 'SMEMBERS': return alive(k) ? [...kv.get(k)] : [];
      default: throw new Error('fake redis: unsupported ' + C);
    }
  };
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { let out; try { out = { result: run(JSON.parse(b)) }; } catch (e) { out = { error: e.message }; } res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(out)); }); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, kv, close: () => srv.close() })));
}

export function startFakeSmtp({ user = 'mailer@test.local', pass = 'Secret123' } = {}) {
  const mails = [];
  const srv = net.createServer((s) => {
    s.setEncoding('utf8'); let buf = ''; let data = false; let cur = null; let authStep = 0; let authed = false; let u = '';
    const w = (l) => s.write(l + '\r\n');
    w('220 fake.smtp ready');
    s.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; mails.push(cur); w('250 2.0.0 Ok queued as Q' + mails.length); } else cur.raw += (line.startsWith('..') ? line.slice(1) : line) + '\n'; continue; }
        if (authStep === 1) { u = Buffer.from(line, 'base64').toString(); authStep = 2; w('334 UGFzc3dvcmQ6'); continue; }
        if (authStep === 2) { authStep = 0; if (u === user && Buffer.from(line, 'base64').toString() === pass) { authed = true; w('235 ok'); } else w('535 5.7.8 Authentication failed'); continue; }
        const up = line.toUpperCase();
        if (up.startsWith('EHLO')) { w('250-fake.smtp'); w('250-AUTH LOGIN'); w('250 8BITMIME'); }
        else if (up === 'AUTH LOGIN') { authStep = 1; w('334 VXNlcm5hbWU6'); }
        else if (up.startsWith('MAIL FROM')) { if (!authed) { w('530 auth required'); continue; } cur = { from: line.slice(10), to: [], raw: '' }; w('250 ok'); }
        else if (up.startsWith('RCPT TO')) { if (/bounce/.test(line)) { w('550 5.1.1 No such user'); continue; } cur.to.push(line.slice(8)); w('250 ok'); }
        else if (up === 'DATA') { data = true; w('354 go'); }
        else if (up === 'RSET') { cur = null; w('250 ok'); }
        else if (up === 'QUIT') { w('221 bye'); s.end(); }
        else w('502 unknown');
      }
    });
    s.on('error', () => {});
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ port: srv.address().port, mails, user, pass, close: () => srv.close() })));
}

export function startFakeWa() {
  const msgs = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const j = JSON.parse(b || '{}'); res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-api-key'] !== 'wa-key') { res.statusCode = 401; return res.end(JSON.stringify({ error: 'bad key' })); }
    msgs.push({ at: Date.now(), ...j }); res.end(JSON.stringify({ id: 'wamid.' + msgs.length }));
  }); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}/send`, msgs, close: () => srv.close() })));
}

/* Plain IMAP server with one INBOX. mails: [{raw}] — push more to simulate new mail. */
export function startFakeImap({ user = 'mailer@test.local', pass = 'Secret123' } = {}) {
  const mails = []; const uidValidity = 777;
  const srv = net.createServer((s) => {
    let buf = ''; const w = (l) => s.write(l + '\r\n');
    w('* OK fake IMAP ready');
    s.on('data', (d) => {
      buf += d.toString('latin1'); let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, cmd, ...rest] = line.split(' '); const C = String(cmd || '').toUpperCase(); const arg = rest.join(' ');
        if (C === 'LOGIN') { const m = arg.match(/^"(.*)" "(.*)"$/); if (m && m[1] === user && m[2] === pass) w(`${tag} OK logged in`); else w(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`); }
        else if (C === 'EXAMINE' || C === 'SELECT') { w(`* ${mails.length} EXISTS`); w(`* OK [UIDVALIDITY ${uidValidity}] ok`); w(`* OK [UIDNEXT ${mails.length + 1}] ok`); w(`${tag} OK [READ-ONLY] done`); }
        else if (C === 'UID' && /^SEARCH UID (\d+):\*/i.test(arg)) { const from = Number(arg.match(/(\d+):\*/)[1]); const u = mails.map((m, k) => k + 1).filter((x) => x >= from); if (!u.length && mails.length) u.push(mails.length); w(`* SEARCH ${u.join(' ')}`.trim()); w(`${tag} OK done`); }
        else if (C === 'UID' && /^FETCH (\d+)/i.test(arg)) { const uid = Number(arg.match(/^FETCH (\d+)/i)[1]); const m = mails[uid - 1]; if (m) { const b = Buffer.from(m.raw, 'utf8'); s.write(`* ${uid} FETCH (UID ${uid} BODY[]<0> {${b.length}}\r\n`); s.write(b); s.write(')\r\n'); } w(`${tag} OK done`); }
        else if (C === 'LOGOUT') { w('* BYE'); w(`${tag} OK bye`); s.end(); }
        else w(`${tag} BAD unknown`);
      }
    });
    s.on('error', () => {});
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ port: srv.address().port, mails, user, pass, close: () => srv.close() })));
}

/* Evolution API double (v2 routes, apikey header). link(name) simulates scanning the QR code. */
export function startFakeEvolution({ apikey = 'evo-key' } = {}) {
  const inst = {}; const sent = []; let n = 0;
  const QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const j = (code, o) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    if (req.headers.apikey !== apikey) return j(401, { status: 401, error: 'Unauthorized', response: { message: 'Unauthorized' } });
    const body = b ? JSON.parse(b) : {}; const u = decodeURIComponent(req.url); let m;
    if ((m = u.match(/^\/instance\/connectionState\/(.+)$/))) return inst[m[1]] ? j(200, { instance: { instanceName: m[1], state: inst[m[1]].state } }) : j(404, { status: 404, error: 'Not Found', response: { message: [`The "${m[1]}" instance does not exist`] } });
    if (u === '/instance/create' && req.method === 'POST') { if (inst[body.instanceName]) return j(403, { response: { message: ['This name is already in use.'] } }); inst[body.instanceName] = { state: 'connecting' }; return j(201, { instance: { instanceName: body.instanceName, status: 'created' }, hash: 'inst-token', qrcode: { base64: QR, code: '2@abc' } }); }
    if ((m = u.match(/^\/instance\/connect\/(.+)$/))) { if (!inst[m[1]]) return j(404, { response: { message: ['not found'] } }); return inst[m[1]].state === 'open' ? j(200, { instance: { instanceName: m[1], state: 'open' } }) : j(200, { pairingCode: 'WZYEH1YY', code: '2@abc', base64: QR, count: 1 }); }
    if ((m = u.match(/^\/webhook\/set\/(.+)$/))) { if (!body.webhook) return j(400, { response: { message: ['webhook is required'] } }); inst[m[1]].webhook = body.webhook; return j(201, { webhook: body.webhook }); }
    if ((m = u.match(/^\/chat\/whatsappNumbers\/(.+)$/))) return j(200, (body.numbers || []).map((x) => ({ exists: /^(92|44|971)\d{8,}$/.test(x), jid: x + '@s.whatsapp.net', number: x })));
    if ((m = u.match(/^\/message\/(sendText|sendMedia)\/(.+)$/))) {
      if (!inst[m[2]] || inst[m[2]].state !== 'open') return j(400, { status: 400, error: 'Bad Request', response: { message: ['Connection Closed'] } });
      const id = 'BAE5' + String(++n).padStart(4, '0'); sent.push(Object.assign({ kind: m[1], id }, body));
      return j(201, { key: { remoteJid: body.number + '@s.whatsapp.net', fromMe: true, id }, status: 'PENDING' });
    }
    j(404, { response: { message: ['Cannot ' + req.method + ' ' + u] } });
  }); });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, inst, sent, link: (name) => { inst[name].state = 'open'; }, close: () => srv.close() })));
}
