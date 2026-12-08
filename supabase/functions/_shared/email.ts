/* Shared email rendering and Resend delivery for Refilwe Edge Functions.
 * The template is clean and restrained, following the Refilwe colour
 * direction where email clients allow (inline styles only, serif fallbacks).
 */

export interface EmailContent {
  heading: string;
  intro: string;
  rows?: Array<[string, string]>;
  body?: string;
  closing: string;
  reference?: string;
  /* Optional call to action rendered as a restrained button in HTML and as
     a plain URL in the text version. */
  link?: { href: string; label: string };
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const rows = content.rows || [];
  const rowsHtml = rows
    .map(
      ([k, v]) => `
        <tr>
          <td style="padding:8px 0;color:#2A5F64;text-transform:uppercase;letter-spacing:0.08em;font-size:11px;width:180px;vertical-align:top;">${esc(k)}</td>
          <td style="padding:8px 0;color:#202323;font-size:14px;vertical-align:top;">${esc(v)}</td>
        </tr>`
    )
    .join('');

  const referenceHtml = content.reference
    ? `<p style="margin:16px 0;color:#202323;font-size:14px;">Enquiry reference: <strong style="color:#922764;letter-spacing:0.08em;">${esc(content.reference)}</strong></p>`
    : '';

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#F8F6F1;font-family:'Fauna One',Georgia,'Times New Roman',serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F6F1;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid rgba(42,95,100,0.22);">
        <tr><td style="background:#2A5F64;padding:20px 28px;">
          <span style="font-family:'Cinzel',Georgia,serif;font-weight:bold;color:#F8F6F1;font-size:18px;letter-spacing:0.22em;">REFILWE<span style="color:#F45140;">.</span></span><br>
          <span style="color:rgba(248,246,241,0.7);font-size:11px;letter-spacing:0.28em;text-transform:uppercase;">Voice Over Artist</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 12px;font-family:'Cinzel',Georgia,serif;font-weight:bold;color:#2A5F64;font-size:20px;line-height:1.3;">${esc(content.heading)}</h1>
          ${referenceHtml}
          <p style="margin:12px 0;color:#202323;font-size:14px;line-height:1.7;">${esc(content.intro)}</p>
          ${content.body ? `<p style="margin:12px 0;color:#202323;font-size:14px;line-height:1.7;">${esc(content.body).replace(/\n/g, '<br>')}</p>` : ''}
          ${rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border-top:1px solid rgba(42,95,100,0.22);">${rowsHtml}</table>` : ''}
          ${content.link ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 4px;"><tr><td align="center"><a href="${esc(content.link.href)}" style="display:inline-block;background:#F45140;color:#FFFFFF;text-decoration:none;font-family:Georgia,serif;font-size:14px;padding:12px 26px;border-radius:3px;">${esc(content.link.label)}</a></td></tr></table>` : ''}
          <p style="margin:16px 0 0;color:#202323;font-size:14px;line-height:1.7;">${esc(content.closing)}</p>
        </td></tr>
        <tr><td style="background:#202323;padding:16px 28px;color:rgba(248,246,241,0.65);font-size:12px;">
          Refilwe, independent voiceover artist. This mailbox sends enquiry correspondence; replies reach the studio.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const textParts = [content.heading, content.reference ? `Enquiry reference: ${content.reference}` : '', content.intro]
    .concat(rows.map(([k, v]) => `${k}: ${v}`))
    .concat(content.body ? [content.body] : [])
    .concat(content.link ? [`${content.link.label}: ${content.link.href}`] : [])
    .concat([content.closing]);
  const text = textParts.filter(Boolean).join('\n\n');

  return { html, text };
}

export async function sendEmail(
  apiKey: string,
  message: { from: string; to: string; subject: string; html: string; text: string; replyTo?: string }
): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: message.from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { reply_to: message.replyTo } : {})
    })
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Resend delivery failed (${res.status}): ${detail.slice(0, 300)}`);
  }
}
