// Refilwe Edge Function: send-quotation
//
// Administrator action. Generates (or refreshes) the secure public token,
// marks the quotation as Sent, and emails the client a branded message with
// the quotation summary and a secure link to view and accept online.
//
// Deploy with JWT verification ON (default):
//   supabase functions deploy send-quotation
// Secrets: RESEND_API_KEY, OWNER_EMAIL, FROM_EMAIL (optional), PUBLIC_SITE_URL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderEmail, sendEmail } from '../_shared/email.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BLOCKED_STATUSES = ['Accepted', 'Declined', 'Cancelled'];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fmtMoney(currency: string, value: unknown): string {
  const n = Number(value == null ? 0 : value);
  try {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: currency || 'ZAR' }).format(n);
  } catch (_e) {
    return `${currency || 'ZAR'} ${n.toFixed(2)}`;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceClient = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false }
  });

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) return json({ ok: false, error: 'Sign in required.' }, 401);

    const { data: userData, error: userError } = await serviceClient.auth.getUser(token);
    if (userError || !userData?.user) return json({ ok: false, error: 'The sign in could not be verified.' }, 401);

    const { data: profile } = await serviceClient
      .from('profiles')
      .select('id, role')
      .eq('id', userData.user.id)
      .single();
    if (!profile || profile.role !== 'admin') {
      return json({ ok: false, error: 'Only administrators may send quotations.' }, 403);
    }

    const body = await req.json().catch(() => null);
    const quotationId = String(body?.quotationId ?? '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(quotationId)) {
      return json({ ok: false, error: 'A valid quotation id is required.' }, 400);
    }
    const validityDays = Math.min(90, Math.max(1, Number(body?.validityDays) || 14));

    const { data: quotation, error: qError } = await serviceClient
      .from('quotations')
      .select('*')
      .eq('id', quotationId)
      .single();
    if (qError || !quotation) {
      return json({ ok: false, error: 'The quotation could not be found.' }, 404);
    }
    if (BLOCKED_STATUSES.includes(quotation.quotation_status)) {
      return json({ ok: false, error: `A quotation in state ${quotation.quotation_status} cannot be sent.` }, 409);
    }

    const { data: lineItems } = await serviceClient
      .from('quotation_line_items')
      .select('description, quantity, unit, unit_price, line_total')
      .eq('quotation_id', quotationId)
      .order('display_order');

    let client = null;
    if (quotation.client_id) {
      const { data: c } = await serviceClient
        .from('clients')
        .select('full_name, email, organisation')
        .eq('id', quotation.client_id)
        .single();
      client = c;
    }

    const recipient = String(body?.recipientEmail ?? '').trim() || (client ? client.email || '' : '');
    if (!EMAIL_RE.test(recipient)) {
      return json({ ok: false, error: 'A valid recipient email address is required. Link a client with an email, or provide one.' }, 400);
    }

    /* Resolve the public site URL: secret first, then the calling origin. */
    const siteUrl = (Deno.env.get('PUBLIC_SITE_URL') || req.headers.get('origin') || '').replace(/\/+$/, '');
    if (!siteUrl) {
      return json({ ok: false, error: 'The public site URL is not configured. Set the PUBLIC_SITE_URL secret.' }, 500);
    }

    const outboundToken = quotation.public_token || newToken();
    const expiresAt = new Date(Date.now() + validityDays * 86400000).toISOString();

    const { error: updateError } = await serviceClient
      .from('quotations')
      .update({
        public_token: outboundToken,
        token_expires_at: expiresAt,
        quotation_status: 'Sent',
        sent_at: new Date().toISOString()
      })
      .eq('id', quotationId);
    if (updateError) {
      return json({ ok: false, error: 'The quotation could not be marked as sent.' }, 500);
    }
    const finalUrl = `${siteUrl}/quote/${outboundToken}`;

    const resendKey = Deno.env.get('RESEND_API_KEY');
    let emailError: string | null = null;
    if (resendKey) {
      try {
        const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';
        const validity = new Date(expiresAt).toLocaleDateString('en-ZA', { year: 'numeric', month: 'long', day: 'numeric' });
        const content = renderEmail({
          heading: 'Your quotation from Refilwe',
          intro: `Thank you for the opportunity to quote. The quotation ${quotation.quotation_reference} for "${quotation.quotation_title}" is ready for your review.`,
          rows: [
            ['Quotation', quotation.quotation_reference || ''],
            ['Project', quotation.quotation_title || ''],
            ['Total', fmtMoney(quotation.currency, quotation.total_amount)],
            ['Deposit on acceptance', fmtMoney(quotation.currency, quotation.deposit_amount)],
            ['Valid until', validity]
          ],
          closing: 'The secure link opens the full quotation, with the itemised breakdown, the payment and revision terms, and the usage licence summary. You can accept, request a revision or decline online. The link expires on ' + validity + '.',
          link: { href: finalUrl, label: 'View and accept the quotation' }
        });
        await sendEmail(resendKey, {
          from: fromEmail,
          to: recipient,
          subject: `Quotation ${quotation.quotation_reference}: ${quotation.quotation_title}`,
          html: content.html,
          text: content.text
        });
      } catch (mailFailure) {
        emailError = String(mailFailure);
        console.error('Quotation email delivery failed', mailFailure);
      }
    } else {
      emailError = 'RESEND_API_KEY is not configured.';
      console.warn('RESEND_API_KEY is not set; the quotation email was skipped.');
    }

    return json({
      ok: true,
      reference: quotation.quotation_reference,
      token: outboundToken,
      expiresAt,
      secureUrl: finalUrl,
      emailError
    });
  } catch (err) {
    console.error('send-quotation error', err);
    return json({ ok: false, error: 'The quotation could not be sent. Please try again in a moment.' }, 500);
  }
});
