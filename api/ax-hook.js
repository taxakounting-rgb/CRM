// Messaging public endpoint (no login; every link is signed with an HMAC):
//   POST/GET ?w=<ws>&k=<key>          WhatsApp provider webhook: replies + delivered / read receipts
//                                     (UltraMsg, Green-API, Meta Cloud API, or a custom gateway)
//   GET  ?a=f&w&id&k                  attachment download (WhatsApp providers fetch files from here)
//   GET  ?a=o&w&t&c&k                 e-mail open pixel ("Opened" status)
import { configured, redis, getJ, setJ, K, sigOk } from './_ax/core.js';
import { recordStatus, addInbound, loadCfg } from './_ax/engine.js';

export const config = { maxDuration: 30 };
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const okWs = (w) => /^[0-9a-f-]{36}$/i.test(String(w || ''));

function query(req) { if (req.query && Object.keys(req.query).length) return req.query; try { return Object.fromEntries(new URL(req.url, 'http://x').searchParams); } catch { return {}; } }
function send(res, code, body, type = 'application/json') { res.statusCode = code; res.setHeader('Content-Type', type); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }

const WA_STATUS = { delivered: 'delivered', device: 'delivered', read: 'read', played: 'read', failed: 'failed', noaccount: 'failed', notinwhatsapp: 'failed' };

/* Turn any provider's webhook body into {statuses:[{id,s,err}], messages:[{pid,from,name,text,media}]} */
export function parseHook(b) {
  const out = { statuses: [], messages: [] };
  if (!b || typeof b !== 'object') return out;
  const chatNum = (x) => String(x || '').replace(/@.*/, '').replace(/\D/g, '');
  // Meta Cloud API
  if (b.object === 'whatsapp_business_account' || Array.isArray(b.entry)) {
    (b.entry || []).forEach((e) => (e.changes || []).forEach((c) => {
      const v = c.value || {}; const names = {}; (v.contacts || []).forEach((x) => { names[x.wa_id] = x.profile && x.profile.name; });
      (v.statuses || []).forEach((s) => out.statuses.push({ id: s.id, s: WA_STATUS[String(s.status).toLowerCase()] || '', err: s.errors && s.errors[0] ? (s.errors[0].title || s.errors[0].message) : '' }));
      (v.messages || []).forEach((m) => out.messages.push({ pid: m.id, from: m.from, name: names[m.from] || '', text: (m.text && m.text.body) || (m.button && m.button.text) || (m.interactive && JSON.stringify(m.interactive).slice(0, 200)) || (m[m.type] && m[m.type].caption) || '', media: m.type !== 'text' ? m.type : '', at: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : '' }));
    }));
    return out;
  }
  // Evolution API (v1 / v2): {event:'messages.upsert'|'messages.update', instance, data:{...}|[...]}
  if (typeof b.event === 'string' && b.data !== undefined && !b.event_type) {
    const ev = b.event.toLowerCase().replace(/_/g, '.'); const list = Array.isArray(b.data) ? b.data : [b.data];
    const EVO = { delivery_ack: 'delivered', read: 'read', played: 'read', error: 'failed', 3: 'delivered', 4: 'read', 5: 'read', 0: 'failed' };
    for (const d of list) {
      if (!d || typeof d !== 'object') continue;
      if (ev === 'messages.update') {
        const st = d.status !== undefined ? d.status : (d.update && d.update.status);
        out.statuses.push({ id: d.keyId || (d.key && d.key.id) || d.messageId || '', s: EVO[String(st).toLowerCase()] || '' });
      } else if (ev === 'messages.upsert') {
        const k = d.key || {}; if (k.fromMe) continue;
        let jid = String(k.remoteJid || '');
        if (/@g\.us$|@broadcast$|@newsletter$/.test(jid)) continue;
        if (/@lid$/.test(jid)) jid = k.senderPn || k.remoteJidAlt || d.senderPn || '';
        const m = d.message || {};
        const text = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || ['imageMessage', 'videoMessage', 'documentMessage', 'documentWithCaptionMessage'].map((x) => m[x] && (m[x].caption || m[x].fileName)).find(Boolean) || (m.buttonsResponseMessage && m.buttonsResponseMessage.selectedDisplayText) || (m.listResponseMessage && m.listResponseMessage.title) || '';
        const type = String(d.messageType || Object.keys(m)[0] || '');
        if (jid) out.messages.push({ pid: k.id || '', from: chatNum(jid), name: d.pushName || '', text, media: /conversation|extendedText/i.test(type) ? '' : type.replace(/Message$/, ''), at: d.messageTimestamp ? new Date(Number(d.messageTimestamp) * 1000).toISOString() : '' });
      }
    }
    return out;
  }
  // Green-API
  if (b.typeWebhook) {
    if (b.typeWebhook === 'outgoingMessageStatus') out.statuses.push({ id: b.idMessage, s: WA_STATUS[String(b.status).toLowerCase()] || '', err: b.description || '' });
    if (b.typeWebhook === 'incomingMessageReceived') {
      const sd = b.senderData || {}; const md = b.messageData || {};
      if (!/@g\.us$/.test(sd.chatId || '')) out.messages.push({ pid: b.idMessage, from: chatNum(sd.chatId || sd.sender), name: sd.senderName || sd.chatName || '', text: (md.textMessageData && md.textMessageData.textMessage) || (md.extendedTextMessageData && md.extendedTextMessageData.text) || (md.fileMessageData && (md.fileMessageData.caption || md.fileMessageData.fileName)) || '', media: md.typeMessage && !/text/i.test(md.typeMessage) ? md.typeMessage.replace('Message', '') : '', at: b.timestamp ? new Date(b.timestamp * 1000).toISOString() : '' });
    }
    return out;
  }
  // UltraMsg
  if (b.event_type && b.data) {
    const d = b.data;
    if (b.event_type === 'message_ack') out.statuses.push({ id: d.id, s: WA_STATUS[String(d.ack).toLowerCase()] || '' });
    if (b.event_type === 'message_received' && !d.fromMe && !/@g\.us$/.test(d.from || '')) out.messages.push({ pid: d.id, from: chatNum(d.from), name: d.pushname || d.notifyName || '', text: d.body && d.type === 'chat' ? d.body : (d.caption || d.body || ''), media: d.type && d.type !== 'chat' ? d.type : '', at: d.time ? new Date(d.time * 1000).toISOString() : '' });
    return out;
  }
  // Custom gateway: {type:'status', id, status} or {type:'message', id, from, name, text}
  if (b.type === 'status' || (b.status && b.id && !b.text)) out.statuses.push({ id: b.id, s: WA_STATUS[String(b.status).toLowerCase()] || '', err: b.error || '' });
  else if (b.from && (b.text || b.message)) out.messages.push({ pid: b.id || '', from: chatNum(b.from), name: b.name || '', text: b.text || b.message || '' });
  return out;
}

/* Accept JSON, a JSON string, or form-encoded bodies (some gateways post form fields with JSON inside). */
function readBody(raw) {
  let b = raw;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { try { b = JSON.parse(b || '{}'); } catch { b = Object.fromEntries(new URLSearchParams(b)); } }
  if (b && typeof b.data === 'string' && /^[[{]/.test(b.data.trim())) { try { b.data = JSON.parse(b.data); } catch { /* keep */ } }
  return b || {};
}
function kindOf(b) { return b.object ? 'Meta' : b.typeWebhook ? 'Green-API' : b.event_type ? 'UltraMsg' : (typeof b.event === 'string' && b.data !== undefined) ? 'Evolution API' : (b.type ? 'Custom' : 'Unknown format'); }
async function logHook(ws, e) {
  const log = (await getJ(K.hooklog(ws))) || [];
  log.unshift(Object.assign({ at: new Date().toISOString() }, e)); await setJ(K.hooklog(ws), log.slice(0, 15));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!configured()) return send(res, 503, { error: 'Cloud storage is not configured on the server.' });
  const q = query(req); const ws = q.w;
  try {
    if (req.method === 'GET' && q.a === 'f') { // attachment
      if (!okWs(ws) || !/^[\w-]{6,40}$/.test(q.id || '') || !sigOk(q.k, 'f', ws, q.id)) return send(res, 404, 'Not found', 'text/plain');
      const f = await getJ(K.file(ws, q.id)); if (!f) return send(res, 404, 'Not found', 'text/plain');
      res.setHeader('Content-Disposition', `inline; filename="${String(f.name || 'file').replace(/[^\w.() -]/g, '_')}"`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return send(res, 200, Buffer.from(f.data, 'base64'), f.type || 'application/octet-stream');
    }
    if (req.method === 'GET' && q.a === 'o') { // e-mail opened
      if (okWs(ws) && /^[\w-]{4,40}$/.test(q.t || '') && /^[\w-]{3,40}$/.test(q.c || '') && sigOk(q.k, 'o', ws, q.t, q.c)) await recordStatus(ws, `${q.t}|${q.c}|em`, { s: 'opened', at: new Date().toISOString() });
      return send(res, 200, GIF, 'image/gif');
    }
    if (!okWs(ws) || !sigOk(q.k, 'h', ws)) return send(res, 401, { error: 'Invalid webhook link' });
    if (req.method === 'GET') { // Meta webhook verification (verify token = k)
      if (q['hub.mode'] === 'subscribe' && q['hub.verify_token'] && sigOk(q['hub.verify_token'], 'h', ws)) return send(res, 200, String(q['hub.challenge'] || ''), 'text/plain');
      return send(res, 200, { ok: true, info: 'Webhook is ready.' });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    const b = readBody(req.body);
    if (b && b.type === 'ping') { await logHook(ws, { kind: 'test', statuses: 0, matched: 0, messages: 0, added: 0, sample: '' }); return send(res, 200, { ok: true, pong: true }); }
    const p = parseHook(b);
    let matched = 0, added = 0;
    for (const s of p.statuses) {
      if (!s.id || !s.s) continue;
      const ref = await redis('HGET', K.msg(ws), String(s.id)); if (!ref) continue;
      matched++; await recordStatus(ws, ref, { s: s.s, at: new Date().toISOString(), err: s.err || '' });
    }
    if (p.messages.length) {
      const contacts = (await getJ(K.contacts(ws))) || []; const cfg = await loadCfg(ws);
      for (const m of p.messages) if (m.from && (await addInbound(ws, Object.assign({ ch: 'wa' }, m), contacts, (cfg.brand || {}).dialCode))) added++;
    }
    await logHook(ws, { kind: kindOf(b), statuses: p.statuses.length, matched, messages: p.messages.length, added, sample: JSON.stringify(b).slice(0, 600) });
    return send(res, 200, { ok: true, statuses: p.statuses.length, messages: p.messages.length });
  } catch (e) { return send(res, 500, { error: String(e.message || e).slice(0, 200) }); }
}
