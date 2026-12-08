// Refilwe Edge Function: quotation-public-action
//
// Public endpoint behind the client's secure quotation link. Validates the
// token server side and performs the client actions:
//   view     - returns the quotation payload; transitions Sent to Viewed
//   accept   - locks the quotation, records acceptance, links or creates the
//              project in 'Awaiting Deposit', emails client and studio
//   decline  - records the decline and client feedback, alerts the studio
//   revision - records a revision request, alerts the studio
//
// Deploy with JWT verification disabled (the token IS the credential):
//   supabase functions deploy quotation-public-action --no-verify-jwt
// Secrets: RESEND_API_KEY, OWNER_EMAIL, FROM_EMAIL (optional), PUBLIC_SITE_URL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderEmail, sendEmail } from '../_shared/email.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const TOKEN_RE = /^[a-f0-9]{64}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CLIENT_VISIBLE_STATUSES = ['Sent', 'Viewed', 'Accepted', 'Declined'];
const ACTIONABLE_STATUSES = ['Sent', 'Viewed'];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

function fmtMoney(currency: string, value: unknown): string {
  const n = Number(value == null ? 0 : value);
  try {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: currency || 'ZAR' }).format(n);
  } catch (_e) {
    return `${currency || 'ZAR'} ${n.toFixed(2)}`;
  }
}

function publicQuotationPayload(quotation: Record<string, unknown>, items: Array<Record<string, unknown>>, client: Record<string, unknown> | null) {
  return {
    reference: quotation.quotation_reference,
    title: quotation.quotation_title,
    description: quotation.project_description,
    currency: quotation.currency,
    subtotal: quotation.subtotal,
    discount: quotation.discount,
    taxAmount: quotation.tax_amount,
    total: quotation.total_amount,
    depositPercentage: quotation.deposit_percentage,
    depositAmount: quotation.deposit_amount,
    balanceAmount: quotation.balance_amount,
    validityDate: quotation.validity_date,
    paymentTerms: quotation.payment_terms,
    revisionTerms: quotation.revision_terms,
    usageLicenceSummary: quotation.usage_licence_summary,
    status: quotation.quotation_status,
    sentAt: quotation.sent_at,
    acceptedAt: quotation.accepted_at,
    items,
    client: client
      ? { name: (client.full_name as string) || (client.organisation as string) || 'The client', organisation: client.organisation, email: client.email }
      : null
  };
}

async function notifyStudio(
  serviceClient: ReturnType<typeof createClient>,
  resendKey: string | undefined,
  subject: string,
  heading: string,
  intro: string,
  rows: Array<[string, string]>,
  adminPath?: string
): Promise<string | null> {
  const ownerEmail = Deno.env.get('OWNER_EMAIL');
  const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';
  if (!resendKey || !ownerEmail || !EMAIL_RE.test(ownerEmail)) {
    return 'RESEND_API_KEY or OWNER_EMAIL is not configured.';
  }
  try {
    const siteUrl = (Deno.env.get('PUBLIC_SITE_URL') || '').replace(/\/+$/, '');
    const content = renderEmail({
      heading,
      intro,
      rows,
      closing: adminPath && siteUrl
        ? `Open the record: ${siteUrl}${adminPath}`
        : 'Open the administration dashboard to review the record.',
      link: adminPath && siteUrl ? { href: `${siteUrl}${adminPath}`, label: 'Open in the dashboard' } : undefined
    });
    await sendEmail(resendKey, { from: fromEmail, to: ownerEmail, subject, html: content.html, text: content.text });
    return null;
  } catch (err) {
    console.error('Studio notification failed', err);
    return String(err);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const serviceClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } }
  );

  try {
    const body = await req.json().catch(() => null);
    const token = String(body?.token ?? '');
    const action = String(body?.action ?? 'view');
    const message = String(body?.message ?? '').trim().slice(0, 2000);

    if (!TOKEN_RE.test(token)) {
      return json({ ok: false, error: 'This quotation link is not valid.' }, 400);
    }
    if (!['view', 'accept', 'decline', 'revision'].includes(action)) {
      return json({ ok: false, error: 'Unsupported action.' }, 400);
    }

    const { data: quotation, error: qError } = await serviceClient
      .from('quotations')
      .select('*')
      .eq('public_token', token)
      .single();
    if (qError || !quotation) {
      return json({ ok: false, error: 'This quotation link is not valid.' }, 404);
    }
    if (quotation.token_expires_at && new Date(quotation.token_expires_at).getTime() <= Date.now()) {
      return json({ ok: false, error: 'This quotation link has expired. Please contact the studio for a fresh copy.' }, 410);
    }
    if (!CLIENT_VISIBLE_STATUSES.includes(quotation.quotation_status)) {
      return json({ ok: false, error: 'This quotation is not available for online viewing.' }, 403);
    }

    const resendKey = Deno.env.get('RESEND_API_KEY');
    const { data: lineItems } = await serviceClient
      .from('quotation_line_items')
      .select('description, quantity, unit, unit_price, line_total')
      .eq('quotation_id', quotation.id)
      .order('display_order');
    const items = lineItems || [];

    let client: Record<string, unknown> | null = null;
    if (quotation.client_id) {
      const { data: c } = await serviceClient
        .from('clients')
        .select('full_name, email, organisation')
        .eq('id', quotation.client_id)
        .single();
      client = c || null;
    }

    if (action === 'view') {
      if (quotation.quotation_status === 'Sent') {
        await serviceClient.from('quotations').update({ quotation_status: 'Viewed' }).eq('id', quotation.id);
        quotation.quotation_status = 'Viewed';
      }
      return json({
        ok: true,
        action: 'view',
        quotation: publicQuotationPayload(quotation, items, client)
      });
    }

    if (action === 'accept') {
      if (quotation.quotation_status === 'Accepted') {
        return json({
          ok: true,
          action: 'accept',
          alreadyAccepted: true,
          quotation: publicQuotationPayload(quotation, items, client)
        });
      }
      if (!ACTIONABLE_STATUSES.includes(quotation.quotation_status)) {
        return json({ ok: false, error: 'This quotation can no longer be accepted online.' }, 409);
      }

      const now = new Date().toISOString();
      const { error: acceptError } = await serviceClient
        .from('quotations')
        .update({ quotation_status: 'Accepted', accepted_at: now })
        .eq('id', quotation.id);
      if (acceptError) {
        return json({ ok: false, error: 'The acceptance could not be recorded. Please try again.' }, 500);
      }
      quotation.quotation_status = 'Accepted';
      quotation.accepted_at = now;

      /* Link or create the project in Awaiting Deposit status. */
      let projectPath: string | null = null;
      let projectLinkError: string | null = null;
      try {
        if (quotation.project_id) {
          const { data: project } = await serviceClient
            .from('projects')
            .select('id, project_reference, internal_notes')
            .eq('id', quotation.project_id)
            .single();
          if (project) {
            await serviceClient
              .from('projects')
              .update({
                project_status: 'Awaiting Deposit',
                agreed_fee: quotation.total_amount,
                deposit_amount: quotation.deposit_amount,
                internal_notes: [project.internal_notes, `Accepted quotation ${quotation.quotation_reference}: deposit ${fmtMoney(quotation.currency, quotation.deposit_amount)} due before production.`].filter(Boolean).join(' | ')
              })
              .eq('id', project.id);
            projectPath = `/admin/projects?ref=${encodeURIComponent(project.project_reference || '')}`;
          }
        } else {
          let clientId = quotation.client_id;
          if (!clientId && quotation.enquiry_id) {
            const { data: enquiry } = await serviceClient
              .from('enquiries')
              .select('id, full_name, email, organisation')
              .eq('id', quotation.enquiry_id)
              .single();
            if (enquiry && enquiry.email) {
              const { data: existing } = await serviceClient
                .from('clients')
                .select('id')
                .ilike('email', enquiry.email)
                .limit(1);
              if (existing && existing.length > 0) {
                clientId = existing[0].id;
              } else {
                const { data: created, error: clientError } = await serviceClient
                  .from('clients')
                  .insert({
                    full_name: enquiry.full_name || '',
                    email: enquiry.email,
                    organisation: enquiry.organisation || null,
                    notes: `Created from accepted quotation ${quotation.quotation_reference}`,
                    client_status: 'active'
                  })
                  .select('id')
                  .single();
                if (clientError) throw clientError;
                clientId = created.id;
              }
            }
          }
          if (!clientId) {
            projectLinkError = 'The quotation has no client record. The studio will create the project manually.';
          } else {
            let projectType = 'Voice over project';
            if (quotation.enquiry_id) {
              const { data: enquiry } = await serviceClient
                .from('enquiries')
                .select('project_type')
                .eq('id', quotation.enquiry_id)
                .single();
              if (enquiry && enquiry.project_type) projectType = enquiry.project_type;
            }
            const { data: project, error: projectError } = await serviceClient
              .from('projects')
              .insert({
                client_id: clientId,
                enquiry_id: quotation.enquiry_id,
                project_name: quotation.quotation_title,
                project_type: projectType,
                project_description: quotation.project_description,
                usage_scope: quotation.usage_licence_summary,
                agreed_fee: quotation.total_amount,
                deposit_amount: quotation.deposit_amount,
                project_status: 'Awaiting Deposit',
                deadline: quotation.validity_date,
                internal_notes: `Created from accepted quotation ${quotation.quotation_reference}.`
              })
              .select('id, project_reference')
              .single();
            if (projectError) throw projectError;
            await serviceClient.from('quotations').update({ project_id: project.id }).eq('id', quotation.id);
            projectPath = `/admin/projects?ref=${encodeURIComponent(project.project_reference || '')}`;
          }
        }
      } catch (linkFailure) {
        console.error('Project linkage after acceptance failed', linkFailure);
        projectLinkError = 'The acceptance was recorded, but the project could not be linked automatically. Please review it in the dashboard.';
      }

      /* Client confirmation + studio alert. */
      let emailError: string | null = null;
      if (resendKey) {
        const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';
        const clientEmail = client && client.email ? String(client.email) : '';
        try {
          if (EMAIL_RE.test(clientEmail)) {
            const confirmation = renderEmail({
              heading: 'Quotation accepted, thank you',
              intro: `Your acceptance of quotation ${quotation.quotation_reference} for "${quotation.quotation_title}" has been recorded.`,
              rows: [
                ['Quotation', quotation.quotation_reference || ''],
                ['Total', fmtMoney(quotation.currency, quotation.total_amount)],
                ['Deposit due', fmtMoney(quotation.currency, quotation.deposit_amount)]
              ],
              closing: 'The studio will confirm scheduling and provide payment details for the deposit. Production begins once the deposit is received.'
            });
            await sendEmail(resendKey, {
              from: fromEmail,
              to: clientEmail,
              subject: `Quotation ${quotation.quotation_reference} accepted`,
              html: confirmation.html,
              text: confirmation.text
            });
          }
        } catch (mailFailure) {
          console.error('Client confirmation failed', mailFailure);
          emailError = String(mailFailure);
        }
        emailError = emailError || await notifyStudio(
          serviceClient,
          resendKey,
          `Quotation ${quotation.quotation_reference} accepted`,
          'A quotation has been accepted',
          `${client && client.organisation ? client.organisation : client && client.name ? client.name : 'A client'} accepted quotation ${quotation.quotation_reference} for ${fmtMoney(quotation.currency, quotation.total_amount)}. The deposit of ${fmtMoney(quotation.currency, quotation.deposit_amount)} is now due before production.`,
          [
            ['Quotation', quotation.quotation_reference || ''],
            ['Title', quotation.quotation_title || ''],
            ['Total', fmtMoney(quotation.currency, quotation.total_amount)],
            ['Deposit due', fmtMoney(quotation.currency, quotation.deposit_amount)]
          ],
          projectPath || `/admin/quotation-editor?id=${quotation.id}`
        );
      } else {
        emailError = 'RESEND_API_KEY is not configured; notifications were skipped.';
      }

      return json({
        ok: true,
        action: 'accept',
        quotation: publicQuotationPayload(quotation, items, client),
        projectLinkError,
        emailError
      });
    }

    if (action === 'decline') {
      if (!ACTIONABLE_STATUSES.includes(quotation.quotation_status)) {
        return json({ ok: false, error: 'This quotation can no longer be changed online.' }, 409);
      }
      await serviceClient
        .from('quotations')
        .update({ quotation_status: 'Declined', client_response_note: message || null })
        .eq('id', quotation.id);
      quotation.quotation_status = 'Declined';
      const emailError = resendKey
        ? await notifyStudio(
          serviceClient,
          resendKey,
          `Quotation ${quotation.quotation_reference} declined`,
          'A quotation has been declined',
          `Quotation ${quotation.quotation_reference} for "${quotation.quotation_title}" was declined by the client.${message ? ' Their feedback: ' + message : ''}`,
          [['Quotation', quotation.quotation_reference || ''], ['Title', quotation.quotation_title || '']],
          `/admin/quotation-editor?id=${quotation.id}`
        )
        : 'RESEND_API_KEY is not configured; notifications were skipped.';
      return json({
        ok: true,
        action: 'decline',
        quotation: publicQuotationPayload(quotation, items, client),
        emailError
      });
    }

    /* action === 'revision' */
    if (!ACTIONABLE_STATUSES.includes(quotation.quotation_status)) {
      return json({ ok: false, error: 'This quotation can no longer be changed online.' }, 409);
    }
    await serviceClient
      .from('quotations')
      .update({ client_response_note: message || null })
      .eq('id', quotation.id);
    const emailError = resendKey
      ? await notifyStudio(
        serviceClient,
        resendKey,
        `Revision requested on ${quotation.quotation_reference}`,
        'A revision request has arrived',
        `The client requested a revision on quotation ${quotation.quotation_reference} for "${quotation.quotation_title}".${message ? ' Their note: ' + message : ''}`,
        [['Quotation', quotation.quotation_reference || ''], ['Title', quotation.quotation_title || '']],
        `/admin/quotation-editor?id=${quotation.id}`
      )
      : 'RESEND_API_KEY is not configured; notifications were skipped.';
    return json({
      ok: true,
      action: 'revision',
      quotation: publicQuotationPayload(quotation, items, client),
      emailError
    });
  } catch (err) {
    console.error('quotation-public-action error', err);
    return json({ ok: false, error: 'The request could not be completed. Please try again in a moment.' }, 500);
  }
});
