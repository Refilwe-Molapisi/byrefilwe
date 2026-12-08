// Refilwe Edge Function: send-status-email
//
// Sends a deliberate, administrator authored status update to a client.
// Requires a valid Supabase Auth access token belonging to an
// administrator. Deploy with JWT verification ON (default).
//
// Deploy: supabase functions deploy send-status-email
// Secrets: RESEND_API_KEY, FROM_EMAIL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderEmail, sendEmail } from '../_shared/email.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'Method not allowed.' }, 405);
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return json({ ok: false, error: 'Sign in required.' }, 401);
    }

    const url = Deno.env.get('SUPABASE_URL')!;
    const serviceClient = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false }
    });

    const { data: userData, error: userError } = await serviceClient.auth.getUser(token);
    if (userError || !userData?.user) {
      return json({ ok: false, error: 'The sign in could not be verified.' }, 401);
    }

    const { data: profile } = await serviceClient
      .from('profiles')
      .select('id, role, full_name')
      .eq('id', userData.user.id)
      .single();
    if (!profile || profile.role !== 'admin') {
      return json({ ok: false, error: 'Only administrators may send client emails.' }, 403);
    }

    const body = await req.json().catch(() => null);
    const to = String(body?.to ?? '').trim();
    const message = String(body?.message ?? '').trim();
    const subject = String(body?.subject ?? '').trim().slice(0, 200) || 'An update from Refilwe Voice Over';
    const enquiryReference = body?.enquiryReference ? String(body.enquiryReference).slice(0, 40) : null;

    if (!EMAIL_RE.test(to)) {
      return json({ ok: false, error: 'A valid recipient email address is required.' }, 400);
    }
    if (!message) {
      return json({ ok: false, error: 'A message is required.' }, 400);
    }
    if (message.length > 5000) {
      return json({ ok: false, error: 'The message is too long.' }, 400);
    }

    const resendKey = Deno.env.get('RESEND_API_KEY');
    if (!resendKey) {
      return json({ ok: false, error: 'Email sending is not configured. Set the RESEND_API_KEY secret.' }, 500);
    }
    const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';

    const content = renderEmail({
      heading: 'An update on your enquiry',
      intro: 'The studio has an update for you regarding your voiceover enquiry.',
      body: message,
      closing: 'Kind regards,\nRefilwe, independent voiceover artist',
      reference: enquiryReference
    });

    await sendEmail(resendKey, { from: fromEmail, to, subject, html: content.html, text: content.text });
    return json({ ok: true });
  } catch (err) {
    console.error('send-status-email error', err);
    return json({ ok: false, error: 'The email could not be sent. Please try again in a moment.' }, 500);
  }
});
