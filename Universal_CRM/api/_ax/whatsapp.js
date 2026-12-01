// WhatsApp senders. Every company links its own number with one of these providers:
//   meta     — official WhatsApp Business Cloud API (Meta). Free-form text only reaches people who wrote to you
//              in the last 24 h. Modes: text, template (approved Message Template) or auto (text first, and the
//              approved template automatically when Meta refuses free text outside the 24-hour window).
//   ultramsg — UltraMsg: link your normal WhatsApp / WhatsApp Business by scanning a QR code.
//   greenapi — Green-API: link your normal WhatsApp by scanning a QR code.
//   evolution — Evolution API (free, open source, runs on your own server): link your WhatsApp by QR code.
//   custom   — any other gateway that accepts an HTTP POST with JSON.

/* Phone -> international digits only. Local numbers starting with 0 get the company country code. */
export function normPhone(p, dial) {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) return d.slice(1).replace(/\D/g, '');
  d = d.replace(/\D/g, '');
  if (d.startsWith('00')) return d.slice(2);
  const cc = String(dial || '').replace(/\D/g, '');
  if (d.startsWith('0') && /^\d{1,4}$/.test(cc)) return cc + d.replace(/^0+/, ''); // a full phone number typed as "country code" is ignored
  return d;
}

const jsonStr = (s) => JSON.stringify(String(s ?? '')).slice(1, -1);
async function readJson(r) { const t = await r.text(); try { return JSON.parse(t); } catch { return { raw: t.slice(0, 300) }; } }
const fail = (msg, code) => { const e = new Error(String(msg || 'WhatsApp provider error').slice(0, 300)); if (code) e.code = code; throw e; };
const isImage = (type) => /^image\/(jpe?g|png|webp|gif)$/i.test(type || '');

/* ---------- Meta (Cloud API) ---------- */
async function metaPost(wa, body) {
  const url = `https://graph.facebook.com/${wa.apiVersion || 'v21.0'}/${encodeURIComponent(wa.phoneNumberId)}/messages`;
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + wa.token, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp', recipient_type: 'individual' }, body)) });
  const j = await readJson(r);
  if (!r.ok || j.error) { const er = j.error || {}; fail('Meta: ' + (er.error_user_msg || er.message || j.raw || r.status) + (er.code ? ` (code ${er.code})` : ''), er.code); }
  return { id: (j.messages && j.messages[0] && j.messages[0].id) || '' };
}
function metaTemplate(wa, to, vars) {
  const params = String(wa.templateParams || '').split('|').map((x) => x.trim()).filter(Boolean)
    .map((x) => ({ type: 'text', text: fill(x, vars).slice(0, 1000) || '-' }));
  return { to, type: 'template', template: { name: wa.templateName, language: { code: wa.templateLang || 'en' }, components: params.length ? [{ type: 'body', parameters: params }] : [] } };
}
/* Meta error codes that mean "outside the 24-hour customer service window: use a template". */
const OUTSIDE_WINDOW = [131047, 131026, 470];

/* wa: decrypted WhatsApp config. Returns {id, via}. Throws with a readable message on failure. */
export async function sendWhatsApp(wa, to, text, vars = {}) {
  if (!to || to.length < 8) fail('Invalid WhatsApp number');
  const p = wa.provider;
  if (p === 'meta') {
    if (!wa.phoneNumberId || !wa.token) fail('WhatsApp (Meta) is not fully configured');
    if (wa.mode === 'template') return Object.assign(await metaPost(wa, metaTemplate(wa, to, vars)), { via: 'template' });
    try { return Object.assign(await metaPost(wa, { to, type: 'text', text: { preview_url: false, body: text } }), { via: 'text' }); }
    catch (e) {
      if (wa.mode === 'auto' && wa.templateName && (OUTSIDE_WINDOW.includes(Number(e.code)) || /re-?engagement|24 ?hour|outside.*window/i.test(e.message))) return Object.assign(await metaPost(wa, metaTemplate(wa, to, vars)), { via: 'template' });
      throw e;
    }
  }
  if (p === 'ultramsg') {
    if (!wa.instanceId || !wa.token) fail('UltraMsg is not fully configured');
    await ultraCheckNumber(wa, to);
    return ultra(wa, 'chat', { to: '+' + to, body: text });
  }
  if (p === 'greenapi') {
    if (!wa.instanceId || !wa.token) fail('Green-API is not fully configured');
    return green(wa, 'sendMessage', { chatId: to + '@c.us', message: text });
  }
  if (p === 'evolution') {
    await evoCheckNumber(wa, to);
    const j = await evo(wa, 'POST', `/message/sendText/${encodeURIComponent(wa.instanceId)}`, { number: to, text });
    return { id: (j.key && j.key.id) || j.id || '' };
  }
  if (p === 'custom') return custom(wa, wa.bodyTemplate || '{"phone":"{phone}","message":"{message}"}', { phone: to, message: text, name: vars.name || '' });
  fail('WhatsApp is not connected. Open Messaging › Connections.');
}

/* file: {url (public, signed), name, type}. Sent after the text message. */
export async function sendWhatsAppFile(wa, to, file, caption = '') {
  const p = wa.provider; const img = isImage(file.type);
  if (p === 'meta') {
    const media = img ? { link: file.url, caption } : { link: file.url, filename: file.name, caption };
    return metaPost(wa, { to, type: img ? 'image' : 'document', [img ? 'image' : 'document']: media });
  }
  if (p === 'ultramsg') return img ? ultra(wa, 'image', { to: '+' + to, image: file.url, caption }) : ultra(wa, 'document', { to: '+' + to, document: file.url, filename: file.name, caption });
  if (p === 'greenapi') return green(wa, 'sendFileByUrl', { chatId: to + '@c.us', urlFile: file.url, fileName: file.name, caption });
  if (p === 'evolution') { const j = await evo(wa, 'POST', `/message/sendMedia/${encodeURIComponent(wa.instanceId)}`, { number: to, mediatype: img ? 'image' : 'document', mimetype: file.type || 'application/octet-stream', caption, media: file.url, fileName: file.name }); return { id: (j.key && j.key.id) || '' }; }
  if (p === 'custom') {
    if (wa.fileBodyTemplate) return custom(wa, wa.fileBodyTemplate, { phone: to, file_url: file.url, file_name: file.name, caption, message: caption });
    return custom(wa, wa.bodyTemplate || '{"phone":"{phone}","message":"{message}"}', { phone: to, message: `${file.name}: ${file.url}` });
  }
  fail('WhatsApp is not connected.');
}

/* UltraMsg: is this number on WhatsApp? A wrong number then fails clearly instead of showing "Sent". */
async function ultraCheckNumber(wa, to) {
  let j;
  try { const r = await fetch(`https://api.ultramsg.com/${encodeURIComponent(wa.instanceId)}/contacts/check?` + new URLSearchParams({ token: wa.token, chatId: to + '@c.us', nocache: '' }).toString()); if (!r.ok) return; j = await readJson(r); }
  catch { return; } // check not available: just send
  if (j && String(j.status).toLowerCase() === 'invalid') fail(`+${to} is not on WhatsApp. Check the number and its country code.`);
}
async function ultra(wa, kind, fields) {
  const r = await fetch(`https://api.ultramsg.com/${encodeURIComponent(wa.instanceId)}/messages/${kind}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({ token: wa.token }, fields)).toString()
  });
  const j = await readJson(r);
  if (!r.ok || j.error || !(j.sent === 'true' || j.sent === true)) fail('UltraMsg: ' + (typeof j.error === 'string' ? j.error : JSON.stringify(j.error || j.message || j.raw || r.status)));
  return { id: String(j.id || '') };
}
async function green(wa, method, body) {
  const base = String(wa.apiUrl || 'https://api.green-api.com').replace(/\/+$/, '');
  const r = await fetch(`${base}/waInstance${encodeURIComponent(wa.instanceId)}/${method}/${encodeURIComponent(wa.token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await readJson(r);
  if (!r.ok || !j.idMessage) fail('Green-API: ' + (j.message || j.raw || r.status));
  return { id: j.idMessage };
}
async function custom(wa, tpl, vals) {
  if (!/^https:\/\//i.test(wa.url || '') && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(wa.url || '')) fail('Custom gateway URL must start with https://');
  const body = String(tpl).replace(/\{(phone|message|name|file_url|file_name|caption)\}/g, (m, k) => jsonStr(vals[k] ?? ''));
  try { JSON.parse(body); } catch { fail('Custom gateway body is not valid JSON'); }
  const headers = { 'Content-Type': 'application/json' };
  if (wa.headerName && wa.token) headers[wa.headerName] = wa.token;
  const r = await fetch(wa.url, { method: 'POST', headers, body });
  const j = await readJson(r);
  if (!r.ok) fail(`Gateway HTTP ${r.status}: ${(j.error && (j.error.message || j.error)) || j.message || j.raw || ''}`);
  return { id: String(j.id || j.messageId || j.idMessage || '') };
}

/* ---------- Evolution API ---------- */
const evoBase = (wa) => String(wa.apiUrl || '').trim().replace(/\/+$/, '');
function evoErr(j, code) {
  const r = j && j.response; const m = r && (Array.isArray(r.message) ? r.message.join('; ') : r.message);
  return String(m || (j && (j.message || j.error)) || (j && j.raw) || code);
}
async function evo(wa, method, path, body) {
  const base = evoBase(wa);
  if (!/^https?:\/\/[^\s/]+/i.test(base)) fail('Evolution API: the server address must start with http:// or https://');
  if (!wa.instanceId || !wa.token) fail('Evolution API: enter the instance name and the API key');
  let r;
  try { r = await fetch(base + path, { method, headers: { apikey: wa.token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); }
  catch (e) { fail('Evolution API server cannot be reached (' + (e.cause && e.cause.code || e.message) + '). Is the server running and the port open?'); }
  const j = await readJson(r);
  if (!r.ok) { const e = new Error('Evolution API: ' + evoErr(j, r.status)); e.status = r.status; throw e; }
  return j;
}
/* Ask the server whether the number has WhatsApp, so a wrong number fails clearly instead of showing "Sent". */
export async function evoCheckNumber(wa, to) {
  let j;
  try { j = await evo(wa, 'POST', `/chat/whatsappNumbers/${encodeURIComponent(wa.instanceId)}`, { numbers: [to] }); }
  catch (e) { if (e.status) return null; throw e; } // older servers without this check: just send
  const list = Array.isArray(j) ? j : (j && (j.numbers || j.data)) || [];
  const hit = list.find((x) => String(x.number || x.jid || '').replace(/\D/g, '').endsWith(to.slice(-9))) || list[0];
  if (hit && hit.exists === false) fail(`+${to} is not on WhatsApp. Check the number and its country code.`);
  return hit || null;
}
/* Connection state: 'open' (connected), 'connecting', 'close', or 'missing' (instance not created yet). */
export async function evoState(wa) {
  try { const j = await evo(wa, 'GET', `/instance/connectionState/${encodeURIComponent(wa.instanceId)}`); return ((j.instance || j).state) || 'close'; }
  catch (e) { if (e.status === 404) return 'missing'; throw e; }
}
/* Create the instance if needed and return a fresh QR code to scan (or state 'open' when already linked). */
export async function evoConnect(wa) {
  let state = await evoState(wa);
  if (state === 'missing') {
    const j = await evo(wa, 'POST', '/instance/create', { instanceName: wa.instanceId, qrcode: true, integration: 'WHATSAPP-BAILEYS' });
    const qr = j.qrcode || {};
    if (qr.base64) return { state: 'connecting', qr: qr.base64, pairingCode: qr.pairingCode || '' };
    state = 'connecting';
  }
  if (state === 'open') return { state };
  const j = await evo(wa, 'GET', `/instance/connect/${encodeURIComponent(wa.instanceId)}`);
  if (j.instance && j.instance.state === 'open') return { state: 'open' };
  return { state, qr: j.base64 || (j.qrcode && j.qrcode.base64) || '', pairingCode: j.pairingCode || '' };
}
/* Point the instance's webhook at the CRM (replies + delivered / read). Tries the v2 body, then the v1 body. */
export async function evoSetWebhook(wa, url) {
  const events = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE'];
  try { await evo(wa, 'POST', `/webhook/set/${encodeURIComponent(wa.instanceId)}`, { webhook: { enabled: true, url, webhookByEvents: false, webhookBase64: false, events } }); }
  catch (e) { if (e.status !== 400) throw e; await evo(wa, 'POST', `/webhook/set/${encodeURIComponent(wa.instanceId)}`, { enabled: true, url, webhook_by_events: false, webhook_base64: false, events }); }
  return true;
}

export function waReady(wa) {
  if (!wa || !wa.provider || wa.enabled === false) return false;
  if (wa.provider === 'meta') return !!(wa.phoneNumberId && wa.token && (wa.mode !== 'template' || wa.templateName));
  if (wa.provider === 'custom') return !!wa.url;
  if (wa.provider === 'evolution') return !!(wa.apiUrl && wa.instanceId && wa.token);
  return !!(wa.instanceId && wa.token);
}

/* {name} style placeholders; unknown placeholders are left as typed. */
export function fill(s, vars) { return String(s || '').replace(/\{([a-z_]+)\}/gi, (m, k) => (vars[k.toLowerCase()] !== undefined ? String(vars[k.toLowerCase()]) : m)); }
