// Builds the personalised, formal WhatsApp text and the professional HTML e-mail for one contact.
import { fill } from './whatsapp.js';

const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function longDate(d = new Date(), tz) {
  try { return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz || 'UTC' }).format(d); }
  catch { return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '#1d4ed8');
const safeUrl = (u) => { u = String(u || '').trim(); if (!u) return ''; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; return /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : ''; };

/* Placeholder values for one contact. */
export function varsFor(contact, task, cfg) {
  const b = (cfg && cfg.brand) || {}; const sig = (cfg && cfg.signature) || {};
  const name = String(contact.name || '').trim();
  return {
    name, full_name: name, first_name: name.split(/\s+/)[0] || '', salutation: contact.salutation || '',
    client_company: contact.company || '', company: b.name || '', our_company: b.name || '',
    task: (task && task.title) || '', date: longDate(new Date(), cfg && cfg.tz),
    phone: b.phone || '', email: b.email || '', website: b.website || '', address: b.address || '',
    sender: sig.name || '', designation: sig.title || ''
  };
}
export function greeting(v) {
  const who = [v.salutation, v.name].filter(Boolean).join(' ');
  return who ? `Dear ${who},` : 'Dear Sir / Madam,';
}

/* Formal WhatsApp text: greeting, message, courteous closing, signature block. */
export function composeWhatsApp(task, contact, cfg) {
  const v = varsFor(contact, task, cfg); const b = cfg.brand || {}; const sig = cfg.signature || {};
  const body = fill(task.body, v).trim();
  if (task.formal === false) return body;
  const closing = fill(sig.closing ?? 'Should you require any further information, please do not hesitate to contact us.', v).trim();
  const lines = [greeting(v), '', body];
  if (closing) lines.push('', closing);
  lines.push('', sig.signOff || 'Kind regards,');
  if (sig.name) lines.push(sig.name + (sig.title ? `\n${sig.title}` : ''));
  if (b.name) lines.push(`*${b.name}*`);
  const contactLine = [b.phone, b.website].filter(Boolean).join(' | ');
  if (contactLine) lines.push(contactLine);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/* Professional e-mail: subject, plain-text part and branded responsive HTML part. */
/* extra: {pixelUrl, attachments:[{name}]} */
export function composeEmail(task, contact, cfg, extra = {}) {
  const v = varsFor(contact, task, cfg); const b = cfg.brand || {}; const sig = cfg.signature || {};
  const subject = fill(task.subject || task.title, v).trim();
  const body = fill(task.body, v).trim();
  const formal = task.formal !== false;
  const closing = formal ? fill(sig.closing ?? 'Should you require any further information, please do not hesitate to contact us.', v).trim() : '';
  const signOff = sig.signOff || 'Kind regards,';
  const color = safeColor(b.color);
  const site = safeUrl(b.website);

  const textParts = [];
  if (formal) textParts.push(greeting(v), '');
  textParts.push(body);
  if (closing) textParts.push('', closing);
  if (formal) { textParts.push('', signOff); [sig.name, sig.title, b.name, b.phone, b.email, b.website, b.address].filter(Boolean).forEach((x) => textParts.push(x)); }
  const files = (extra.attachments || task.attachments || []).map((a) => a.name).filter(Boolean);
  if (files.length) textParts.push('', 'Attachments: ' + files.join(', '));
  const text = textParts.join('\n');

  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.6">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const contactBits = [b.phone ? esc(b.phone) : '', b.email ? `<a href="mailto:${esc(b.email)}" style="color:${color};text-decoration:none">${esc(b.email)}</a>` : '', site ? `<a href="${esc(site)}" style="color:${color};text-decoration:none">${esc(b.website)}</a>` : ''].filter(Boolean).join(' &nbsp;|&nbsp; ');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;-webkit-text-size-adjust:100%">
<span style="display:none!important;opacity:0;color:transparent;max-height:0;overflow:hidden">${esc(body.slice(0, 120))}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e5e7eb;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#1f2937;font-size:15px">
<tr><td style="background:${color};padding:22px 32px"><div style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:.2px">${esc(b.name || '')}</div>${b.tagline ? `<div style="font-size:13px;color:#ffffff;opacity:.85;margin-top:2px">${esc(b.tagline)}</div>` : ''}</td></tr>
<tr><td style="padding:30px 32px 8px">
<div style="font-size:12px;color:#6b7280;margin-bottom:18px">${esc(v.date)}</div>
${formal ? `<p style="margin:0 0 16px;line-height:1.6">${esc(greeting(v))}</p>` : ''}
${paras}
${files.length ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px"><tr><td style="padding:10px 14px;background:#f5f3ff;border:1px solid #e4defc;border-radius:8px;font-size:13px;color:#374151">&#128206; <strong>Attached:</strong> ${files.map(esc).join(', ')}</td></tr></table>` : ''}
${closing ? `<p style="margin:0 0 14px;line-height:1.6">${esc(closing)}</p>` : ''}
${formal ? `<p style="margin:22px 0 4px;line-height:1.6">${esc(signOff)}</p>
<p style="margin:0 0 24px;line-height:1.5">${sig.name ? `<strong>${esc(sig.name)}</strong><br>` : ''}${sig.title ? `<span style="color:#4b5563">${esc(sig.title)}</span><br>` : ''}${b.name ? `<span style="color:${color};font-weight:600">${esc(b.name)}</span>` : ''}</p>` : ''}
</td></tr>
<tr><td style="padding:18px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.6">
${contactBits ? `<div>${contactBits}</div>` : ''}${b.address ? `<div>${esc(b.address)}</div>` : ''}
<div style="margin-top:8px;color:#9ca3af">This e-mail was sent to ${esc(contact.email || '')}${b.name ? ` by ${esc(b.name)}` : ''}. It is intended only for the addressee and may contain confidential information.</div>
</td></tr></table></td></tr></table>${extra.pixelUrl ? `<img src="${esc(extra.pixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">` : ''}</body></html>`;
  return { subject, text, html };
}
