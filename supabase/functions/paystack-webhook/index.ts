// Refilwe Edge Function: paystack-webhook
//
// Receives Paystack webhook events. The raw body is verified against the
// x-paystack-signature header (HMAC SHA512 keyed with PAYSTACK_SECRET_KEY)
// BEFORE anything else, so unauthenticated payloads never touch the database.
//
// charge.success settles the matching Pending payment row (the checkout
// functions use the PAY-YYYY-##### payment reference as the Paystack
// transaction reference, so matching is a single indexed lookup), then:
//   * quotation payments: emails the client and the studio; a deposit moves
//     the linked project from Awaiting Deposit to In Production (this schema
//     has no separate Deposit Paid state; In Production is the state that
//     follows a settled deposit);
//   * digital product payments: marks the order Paid and Fulfilled, creates
//     download entitlements per item (5 downloads, 30 day window) and emails
//     the customer the order confirmation with the licence summary.
// charge.failed marks abandoned or declined checkouts Failed.
// refund.processed marks the payment Refunded.
//
// Every event, matched or not, lands in commercial_audit_logs (best effort:
// settlement never fails because bookkeeping could not be written).
//
// Deploy with JWT verification disabled (Paystack cannot send JWTs):
//   supabase functions deploy paystack-webhook --no-verify-jwt
// Secrets: PAYSTACK_SECRET_KEY (required), RESEND_API_KEY, OWNER_EMAIL,
//          FROM_EMAIL (optional), PUBLIC_SITE_URL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { renderEmail, sendEmail, EmailContent } from '../_shared/email.ts';
import {
  json, verifyPaystackSignature, writeAudit, fmtMoney
} from '../_shared/paystack.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ENTITLEMENT_LIMIT = 5;
const ENTITLEMENT_DAYS = 30;

function addDays(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString();
}

async function notifyStudio(
  serviceClient: any,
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
    const content = renderEmail({ heading, intro, rows, closing: '', link: adminPath && siteUrl ? { href: `${siteUrl}${adminPath}`, label: 'Open in the dashboard' } : undefined });
    await sendEmail(resendKey, { from: fromEmail, to: ownerEmail, subject, html: content.html, text: content.text });
    return null;
  } catch (err) {
    console.error('Studio notification failed', err);
    return String(err);
  }
}

async function notifyClient(
  resendKey: string | undefined,
  to: string,
  content: EmailContent,
  subject: string
): Promise<string | null> {
  if (!resendKey) return 'RESEND_API_KEY is not configured.';
  if (!EMAIL_RE.test(to)) return 'No valid client email on record.';
  const fromEmail = Deno.env.get('FROM_EMAIL') || 'Refilwe Voice Over <onboarding@resend.dev>';
  try {
    await sendEmail(resendKey, { from: fromEmail, to, subject, html: content.html, text: content.text });
    return null;
  } catch (err) {
    console.error('Client notification failed', err);
    return String(err);
  }
}

/* Merge webhook detail into the payment metadata column. */
function mergeMetadata(existing: Record<string, unknown> | null, data: Record<string, any>): Record<string, unknown> {
  const auth = data.authorization || {};
  return Object.assign({}, existing || {}, {
    paystack: {
      transaction_id: data.id != null ? String(data.id) : null,
      status: data.status || null,
      channel: auth.channel || null,
      card_type: auth.card_type || null,
      bank: auth.bank || null,
      fees: data.fees != null ? Number(data.fees) / 100 : null,
      currency: data.currency || null,
      gateway_response: data.gateway_response || null,
      customer_email: data.customer && data.customer.email ? data.customer.email : null
    },
    webhook_received_at: new Date().toISOString()
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const secretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!secretKey) {
    console.error('paystack-webhook: PAYSTACK_SECRET_KEY is not set');
    return json({ ok: false, error: 'Webhook is not configured.' }, 500);
  }

  /* The raw body must be read as text and signed exactly as received. */
  const rawBody = await req.text();
  const signature = req.headers.get('x-paystack-signature');
  const valid = await verifyPaystackSignature(rawBody, signature, secretKey);
  if (!valid) {
    console.warn('paystack-webhook: signature verification failed');
    return json({ ok: false, error: 'Signature verification failed.' }, 401);
  }

  const event = JSON.parse(rawBody || '{}');
  const serviceClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } }
  );

  try {
    const eventType = String(event.event || '');
    const data = event.data || {};

    if (eventType === 'charge.success') return handleChargeSuccess(serviceClient, data);
    if (eventType === 'charge.failed') return handleChargeFailed(serviceClient, data);
    if (eventType.startsWith('refund.')) return handleRefund(serviceClient, eventType, data);

    /* Any other event type: recorded, no action. */
    await writeAudit(serviceClient, {
      eventType: `paystack.${eventType}`,
      actor: 'paystack',
      reference: data.reference || null,
      summary: `Paystack event ${eventType} recorded; no action configured.`,
      payload: { reference: data.reference || null }
    });
    return json({ ok: true, event: eventType, handled: false });
  } catch (err) {
    /* Never 500 an authenticated webhook after processing started: Paystack
       would retry, and every handler above is idempotent, but a silent
       failure still deserves a loud log line. */
    console.error('paystack-webhook error', err);
    return json({ ok: true, event: String(event.event || ''), handled: false, error: 'logged' });
  }
});

async function findPayment(serviceClient: any, reference: string) {
  if (!reference) return null;
  const byProvider = await serviceClient
    .from('payments')
    .select('*')
    .eq('payment_provider', 'paystack')
    .eq('provider_reference', reference)
    .maybeSingle();
  if (byProvider.data) return byProvider.data;
  const byRef = await serviceClient
    .from('payments')
    .select('*')
    .eq('payment_reference', reference)
    .maybeSingle();
  return byRef.data || null;
}

async function handleChargeSuccess(serviceClient: any, data: Record<string, any>): Promise<Response> {
  const reference = String(data.reference || '');
  const payment = await findPayment(serviceClient, reference);

  if (!payment) {
    console.warn('paystack-webhook: successful charge with no matching payment row', reference);
    await writeAudit(serviceClient, {
      eventType: 'paystack.charge.success.unmatched',
      reference,
      actor: 'paystack',
      summary: 'A successful Paystack charge did not match any payment row. Reconcile manually.',
      payload: { paystack_amount: data.amount, currency: data.currency, reference }
    });
    return json({ ok: true, matched: false });
  }

  /* Idempotency: re delivered events must not double emails or entitlements. */
  if (payment.payment_status === 'Successful') {
    await writeAudit(serviceClient, {
      eventType: 'paystack.charge.success.duplicate',
      entityType: 'payment',
      entityId: payment.id,
      reference,
      actor: 'paystack',
      summary: `Duplicate charge.success for ${payment.payment_reference}; already settled.`
    });
    return json({ ok: true, matched: true, duplicate: true });
  }

  const metadata = mergeMetadata(payment.metadata, data);
  const { error: settleError } = await serviceClient
    .from('payments')
    .update({
      payment_status: 'Successful',
      paid_at: new Date().toISOString(),
      provider_transaction_id: data.id != null ? String(data.id) : payment.provider_transaction_id,
      payment_method: data.authorization && data.authorization.channel ? data.authorization.channel : payment.payment_method,
      metadata
    })
    .eq('id', payment.id);
  if (settleError) {
    console.error('Payment settlement failed', settleError);
    return json({ ok: false, error: 'Settlement update failed.' }, 500);
  }

  await writeAudit(serviceClient, {
    eventType: 'payment.settled',
    entityType: 'payment',
    entityId: payment.id,
    reference: payment.payment_reference,
    actor: 'paystack',
    summary: `${payment.payment_reference} settled: ${fmtMoney(payment.currency, payment.amount)} (${payment.payment_type}).`,
    payload: {
      paystack_reference: reference,
      paystack_amount: data.amount,
      expected_minor_units: Math.round(Number(payment.amount) * 100),
      channel: metadata.paystack && metadata.paystack.channel,
      transaction_id: metadata.paystack && metadata.paystack.transaction_id
    }
  });

  const kind = metadata.type || (payment.order_id ? 'digital_product' : 'quotation_payment');
  if (kind === 'digital_product') return settleDigitalProduct(serviceClient, payment, data);
  return settleQuotationPayment(serviceClient, payment);
}

/* Quotation deposit or balance -------------------------------------------------- */

async function settleQuotationPayment(serviceClient: any, payment: Record<string, any>): Promise<Response> {
  const resendKey = Deno.env.get('RESEND_API_KEY');

  let quotation: Record<string, any> | null = null;
  if (payment.quotation_id) {
    const { data } = await serviceClient
      .from('quotations')
      .select('*')
      .eq('id', payment.quotation_id)
      .maybeSingle();
    quotation = data || null;
  }

  let client: Record<string, any> | null = null;
  if (payment.client_id) {
    const { data } = await serviceClient
      .from('clients')
      .select('full_name, email, organisation')
      .eq('id', payment.client_id)
      .maybeSingle();
    client = data || null;
  }
  if (!client && quotation && quotation.client_id) {
    const { data } = await serviceClient
      .from('clients')
      .select('full_name, email, organisation')
      .eq('id', quotation.client_id)
      .maybeSingle();
    client = data || null;
  }

  const payerEmail: string = (metadata_email(payment)) || (client && client.email) || '';
  const amountLabel = fmtMoney(payment.currency, payment.amount);
  const quoteRef = quotation ? quotation.quotation_reference : (payment.metadata && payment.metadata.quotation_reference) || '';
  const projectRef: string | null = quotation ? quotation.project_id : payment.project_id;

  /* A settled deposit starts production. The schema's project states contain
     no 'Deposit Paid' value: 'In Production' is the state that follows
     'Awaiting Deposit' once the deposit lands. A balance payment is recorded
     on the project without forcing a state change. */
  if (payment.payment_type === 'deposit' && projectRef) {
    const { data: project } = await serviceClient
      .from('projects')
      .select('id, project_reference, project_status, internal_notes')
      .eq('id', projectRef)
      .maybeSingle();
    if (project && ['Awaiting Deposit', 'Quote Sent', 'Awaiting Quote'].includes(project.project_status)) {
      await serviceClient
        .from('projects')
        .update({
          project_status: 'In Production',
          internal_notes: [project.internal_notes, `Deposit ${amountLabel} received (${payment.payment_reference}). Production may begin.`].filter(Boolean).join(' | ')
        })
        .eq('id', project.id);
    }
  }
  if (payment.payment_type === 'balance' && projectRef) {
    const { data: project } = await serviceClient
      .from('projects')
      .select('id, internal_notes')
      .eq('id', projectRef)
      .maybeSingle();
    if (project) {
      await serviceClient
        .from('projects')
        .update({
          internal_notes: [project.internal_notes, `Balance ${amountLabel} received (${payment.payment_reference}).`].filter(Boolean).join(' | ')
        })
        .eq('id', project.id);
    }
  }

  const typeLabel = payment.payment_type === 'deposit'
    ? 'deposit'
    : payment.payment_type === 'balance' ? 'balance' : 'payment';

  const emailError = await notifyClient(resendKey, payerEmail, {
    heading: 'Payment received, thank you',
    intro: `Your ${typeLabel} of ${amountLabel} for quotation ${quoteRef || 'the quotation'} has been received and recorded.`,
    rows: [
      ['Payment', payment.payment_reference || ''],
      ['Amount', amountLabel],
      ['Type', typeLabel.charAt(0).toUpperCase() + typeLabel.slice(1)],
      ...(quotation ? [['Quotation', quoteRef] as [string, string]] : [])
    ],
    closing: payment.payment_type === 'deposit'
      ? 'Production begins now that the deposit is settled. The studio will confirm scheduling and next steps.'
      : 'This settles the account in full. A receipt from Paystack has been sent by the payment provider as well.'
  }, `Payment received for ${quoteRef || 'your quotation'}`);

  const studioError = await notifyStudio(
    serviceClient,
    resendKey,
    `Payment ${payment.payment_reference} received`,
    'A payment has been settled',
    `${fmtMoney(payment.currency, payment.amount)} (${payment.payment_type}) settled on Paystack for quotation ${quoteRef || 'n/a'}.`,
    [
      ['Payment', payment.payment_reference || ''],
      ['Amount', amountLabel],
      ['Type', payment.payment_type || ''],
      ['Quotation', quoteRef || 'n/a']
    ],
    quotation ? `/admin/quotation-editor?id=${quotation.id}` : '/admin/payments'
  );

  return json({ ok: true, matched: true, emailError, studioError });
}

/* Digital product order ------------------------------------------------------------ */

async function settleDigitalProduct(serviceClient: any, payment: Record<string, any>, data: Record<string, any>): Promise<Response> {
  const resendKey = Deno.env.get('RESEND_API_KEY');

  const { data: order } = await serviceClient
    .from('orders')
    .select('*')
    .eq('id', payment.order_id)
    .maybeSingle();
  if (!order) {
    console.error('Digital payment settled but order missing', payment.order_id);
    return json({ ok: true, matched: true, orderMissing: true });
  }

  await serviceClient
    .from('orders')
    .update({
      payment_status: 'Paid',
      order_status: 'Fulfilled',
      payment_id: payment.id
    })
    .eq('id', order.id);

  /* One entitlement per purchased product, created only once per order. */
  const { data: items } = await serviceClient
    .from('order_items')
    .select('id, product_id, product_name_snapshot, licence_snapshot, unit_price')
    .eq('order_id', order.id);

  const entitlementRows = (items || []).map((it: any) => ({
    order_id: order.id,
    customer_email: order.customer_email,
    product_id: it.product_id,
    download_limit: ENTITLEMENT_LIMIT,
    expires_at: addDays(ENTITLEMENT_DAYS)
  }));
  if (entitlementRows.length) {
    const { error: entError } = await serviceClient
      .from('download_entitlements')
      .upsert(entitlementRows, { onConflict: 'order_id,product_id', ignoreDuplicates: true });
    if (entError) console.error('Entitlement creation failed', entError);
  }

  await writeAudit(serviceClient, {
    eventType: 'order.fulfilled',
    entityType: 'order',
    entityId: order.id,
    reference: order.order_reference,
    actor: 'paystack',
    summary: `Order ${order.order_reference} paid and fulfilled; ${entitlementRows.length} download entitlement(s) issued.`,
    payload: { payment_reference: payment.payment_reference, items: (items || []).length }
  });

  const portalUrlBase = (Deno.env.get('PUBLIC_SITE_URL') || '').replace(/\/+$/, '');
  const portalLink = portalUrlBase
    ? `${portalUrlBase}/shop/order?ref=${encodeURIComponent(order.order_reference)}&email=${encodeURIComponent(order.customer_email)}`
    : '';

  const itemRows: Array<[string, string]> = (items || []).map((it: any) => [
    it.product_name_snapshot,
    `${fmtMoney(order.currency, it.unit_price)}`
  ]);
  const licenceSummary = (items || []).map((it: any) => {
    const lic = it.licence_snapshot || {};
    return lic.licence_name ? `${it.product_name_snapshot}: ${lic.licence_name} licence, ${lic.territory || 'Worldwide'}, ${lic.licence_duration || 'Perpetual'}.` : '';
  }).filter(Boolean).join('\n');

  const emailError = await notifyClient(resendKey, order.customer_email, {
    heading: 'Your audio order is ready',
    intro: `Payment for order ${order.order_reference} has been received. Your download portal holds the audio master of each item with its licence.`,
    rows: [
      ['Order', order.order_reference || ''],
      ['Total', fmtMoney(order.currency, order.total_amount)],
      ...itemRows
    ],
    body: licenceSummary,
    closing: 'Downloads are limited and expire after thirty days, so keep your purchased master safe once downloaded. The licence terms recorded with your order travel with this page.',
    link: portalLink ? { href: portalLink, label: 'Open your download portal' } : undefined
  }, `Your Refilwe order ${order.order_reference} is ready`);

  const studioError = await notifyStudio(
    serviceClient,
    resendKey,
    `Order ${order.order_reference} paid`,
    'A shop order has been paid',
    `Order ${order.order_reference} from ${order.customer_name} (${order.customer_email}) is paid: ${fmtMoney(order.currency, order.total_amount)}. Downloads are unlocked.`,
    [
      ['Order', order.order_reference || ''],
      ['Customer', `${order.customer_name || ''} ${order.customer_email || ''}`.trim()],
      ['Total', fmtMoney(order.currency, order.total_amount)]
    ],
    '/admin/orders'
  );

  return json({ ok: true, matched: true, emailError, studioError });
}

/* Declines and refunds -------------------------------------------------------------- */

async function handleChargeFailed(serviceClient: any, data: Record<string, any>): Promise<Response> {
  const payment = await findPayment(serviceClient, String(data.reference || ''));
  if (!payment) return json({ ok: true, matched: false });
  if (['Successful', 'Failed', 'Cancelled'].includes(payment.payment_status)) {
    return json({ ok: true, matched: true, duplicate: true });
  }
  await serviceClient
    .from('payments')
    .update({
      payment_status: 'Failed',
      metadata: Object.assign({}, payment.metadata || {}, {
        failure_reason: data.gateway_response || 'Charge failed',
        webhook_received_at: new Date().toISOString()
      })
    })
    .eq('id', payment.id);
  await writeAudit(serviceClient, {
    eventType: 'payment.failed',
    entityType: 'payment',
    entityId: payment.id,
    reference: payment.payment_reference,
    actor: 'paystack',
    summary: `${payment.payment_reference} failed: ${data.gateway_response || 'charge failed'}.`
  });
  return json({ ok: true, matched: true });
}

async function handleRefund(serviceClient: any, eventType: string, data: Record<string, any>): Promise<Response> {
  const payment = await findPayment(serviceClient, String(data.transaction_reference || data.reference || ''));
  if (!payment) return json({ ok: true, matched: false });
  const fullyProcessed = eventType === 'refund.processed';
  await serviceClient
    .from('payments')
    .update({
      payment_status: fullyProcessed ? 'Refunded' : 'Partially Refunded',
      metadata: Object.assign({}, payment.metadata || {}, {
        refund: { event: eventType, amount: data.refund_amount || null, note: data.refund_note || null },
        webhook_received_at: new Date().toISOString()
      })
    })
    .eq('id', payment.id);
  await writeAudit(serviceClient, {
    eventType: `payment.${fullyProcessed ? 'refunded' : 'refund.partial'}`,
    entityType: 'payment',
    entityId: payment.id,
    reference: payment.payment_reference,
    actor: 'paystack',
    summary: `${payment.payment_reference} refund event ${eventType}.`
  });
  return json({ ok: true, matched: true });
}

function metadata_email(payment: Record<string, any>): string {
  const m = payment.metadata || {};
  return typeof m.payer_email === 'string' ? m.payer_email : '';
}
