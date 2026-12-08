// Refilwe Edge Function: create-paystack-checkout
//
// Opens a Paystack checkout for one of two credentials the caller already
// holds:
//   * a quotation public token (deposit, or the balance once the deposit is
//     settled) on an ACCEPTED quotation;
//   * an order reference for a digital product order that is still unpaid.
//
// The function decides the amount and the payment type server side, records
// a Pending payment row whose PAY-YYYY-##### reference doubles as the
// Paystack transaction reference (so the webhook can match events without a
// separate lookup), initializes the transaction and returns the hosted
// authorization_url.
//
// Deploy with JWT verification disabled (the token or reference IS the
// credential):
//   supabase functions deploy create-paystack-checkout --no-verify-jwt
// Secrets: PAYSTACK_SECRET_KEY (required), PUBLIC_SITE_URL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  CORS_HEADERS, json, initializePaystackTransaction, writeAudit, fmtMoney
} from '../_shared/paystack.ts';

const TOKEN_RE = /^[a-f0-9]{64}$/i;
const ORDER_REF_RE = /^ORD-\d{4}-\d{5}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function num(value: unknown): number {
  return Number(value == null ? 0 : value);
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
    const secretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
    if (!secretKey) {
      return json({ ok: false, error: 'Online payment is not connected yet. Please contact the studio to arrange payment.' }, 503);
    }

    const body = await req.json().catch(() => null);
    const token = String(body?.token ?? '').trim();
    const orderReference = String(body?.orderReference ?? '').trim();

    if (token && ORDER_REF_RE.test(token)) {
      /* Allow a stray order reference sent in the token field. */
      return checkoutOrder(serviceClient, secretKey, token);
    }
    if (token) return checkoutQuotation(serviceClient, secretKey, token);
    if (orderReference) return checkoutOrder(serviceClient, secretKey, orderReference);
    return json({ ok: false, error: 'A quotation link or an order reference is required.' }, 400);
  } catch (err) {
    console.error('create-paystack-checkout error', err);
    const message = err instanceof Error ? err.message : 'The checkout could not be started. Please try again in a moment.';
    return json({ ok: false, error: message }, 500);
  }
});

/* Quotation deposit or balance -------------------------------------------------- */

async function checkoutQuotation(serviceClient: any, secretKey: string, token: string): Promise<Response> {
  if (!TOKEN_RE.test(token)) {
    return json({ ok: false, error: 'This quotation link is not valid.' }, 400);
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
  if (quotation.quotation_status !== 'Accepted') {
    return json({ ok: false, error: 'Only an accepted quotation can be paid online. Please accept the quotation first, or contact the studio.' }, 409);
  }

  let client: Record<string, unknown> | null = null;
  if (quotation.client_id) {
    const { data: c } = await serviceClient
      .from('clients')
      .select('full_name, email, organisation')
      .eq('id', quotation.client_id)
      .single();
    client = c || null;
  }
  const payerEmail = client && typeof client.email === 'string' ? client.email : '';
  if (!EMAIL_RE.test(payerEmail)) {
    return json({ ok: false, error: 'The studio has no payment email on record for this quotation. Please contact the studio to arrange payment.' }, 400);
  }

  /* What has already been settled on this quotation? */
  const { data: settledRows } = await serviceClient
    .from('payments')
    .select('payment_type, amount, payment_status')
    .eq('quotation_id', quotation.id)
    .eq('payment_status', 'Successful');
  const settled = settledRows || [];
  const settledDeposit = settled.some((p: any) => p.payment_type === 'deposit');
  const settledRest = settled.some((p: any) => p.payment_type === 'balance' || p.payment_type === 'full');

  const deposit = num(quotation.deposit_amount);
  const balance = num(quotation.balance_amount);

  let paymentType = '';
  let amount = 0;
  if (!settledDeposit && deposit > 0) {
    paymentType = 'deposit';
    amount = deposit;
  } else if (!settledRest && balance > 0) {
    paymentType = 'balance';
    amount = balance;
  } else {
    return json({ ok: false, error: 'This quotation is already paid in full. No further payment is due.' }, 409);
  }

  const currency = quotation.currency || 'ZAR';
  const siteUrl = (Deno.env.get('PUBLIC_SITE_URL') || '').replace(/\/+$/, '');
  if (!siteUrl) {
    return json({ ok: false, error: 'The payment return address is not configured. Set the PUBLIC_SITE_URL secret.' }, 500);
  }

  /* The Pending payment row is created first: its PAY reference becomes the
     Paystack transaction reference, which is what the webhook matches on. */
  const { data: payment, error: payError } = await serviceClient
    .from('payments')
    .insert({
      client_id: quotation.client_id,
      project_id: quotation.project_id,
      quotation_id: quotation.id,
      payment_provider: 'paystack',
      amount,
      currency,
      payment_type: paymentType,
      payment_status: 'Pending',
      metadata: {
        source: 'quotation_checkout',
        type: 'quotation_payment',
        quotation_reference: quotation.quotation_reference,
        quotation_title: quotation.quotation_title,
        payer_email: payerEmail
      }
    })
    .select('id, payment_reference')
    .single();
  if (payError || !payment) {
    console.error('Pending payment row failed', payError);
    return json({ ok: false, error: 'The payment could not be prepared. Please try again in a moment.' }, 500);
  }

  try {
    const result = await initializePaystackTransaction(secretKey, {
      email: payerEmail,
      amountMinorUnits: Math.round(amount * 100),
      currency,
      reference: payment.payment_reference,
      callbackUrl: `${siteUrl}/quote/${token}?payment=success`,
      metadata: {
        payment_id: payment.id,
        payment_reference: payment.payment_reference,
        quotation_id: quotation.id,
        quotation_reference: quotation.quotation_reference,
        project_id: quotation.project_id,
        client_id: quotation.client_id,
        type: 'quotation_payment',
        payment_type: paymentType
      }
    });

    await serviceClient
      .from('payments')
      .update({ provider_reference: result.reference })
      .eq('id', payment.id);

    await writeAudit(serviceClient, {
      eventType: 'checkout.created',
      entityType: 'payment',
      entityId: payment.id,
      reference: payment.payment_reference,
      actor: payerEmail,
      summary: `Paystack checkout opened for ${quotation.quotation_reference} (${paymentType}, ${fmtMoney(currency, amount)}).`,
      payload: { quotation_reference: quotation.quotation_reference, payment_type: paymentType, amount, currency }
    });

    return json({
      ok: true,
      authorizationUrl: result.authorizationUrl,
      accessCode: result.accessCode,
      paymentReference: payment.payment_reference,
      amount,
      currency,
      paymentType
    });
  } catch (initError) {
    /* Keep an honest record: the attempt failed before any money moved. */
    await serviceClient
      .from('payments')
      .update({
        payment_status: 'Failed',
        metadata: {
          source: 'quotation_checkout',
          type: 'quotation_payment',
          quotation_reference: quotation.quotation_reference,
          failure: String(initError).slice(0, 500)
        }
      })
      .eq('id', payment.id);
    await writeAudit(serviceClient, {
      eventType: 'checkout.failed',
      entityType: 'payment',
      entityId: payment.id,
      reference: payment.payment_reference,
      actor: payerEmail,
      summary: `Paystack initialisation failed for ${quotation.quotation_reference}.`,
      payload: { error: String(initError).slice(0, 500) }
    });
    throw initError;
  }
}

/* Digital product order --------------------------------------------------------- */

async function checkoutOrder(serviceClient: any, secretKey: string, orderReference: string): Promise<Response> {
  if (!ORDER_REF_RE.test(orderReference.toUpperCase())) {
    return json({ ok: false, error: 'This order reference is not valid.' }, 400);
  }

  const { data: order, error: oError } = await serviceClient
    .from('orders')
    .select('*')
    .ilike('order_reference', orderReference)
    .single();
  if (oError || !order) {
    return json({ ok: false, error: 'This order reference is not valid.' }, 404);
  }
  if (order.payment_status === 'Paid') {
    return json({ ok: false, error: 'This order is already paid. Your downloads are ready on the order page.' }, 409);
  }

  const amount = num(order.total_amount);
  if (amount <= 0) {
    return json({ ok: false, error: 'This order has no amount due. Please contact the studio.' }, 409);
  }
  if (!EMAIL_RE.test(String(order.customer_email || ''))) {
    return json({ ok: false, error: 'This order has no valid customer email. Please contact the studio.' }, 400);
  }

  const currency = order.currency || 'ZAR';
  const siteUrl = (Deno.env.get('PUBLIC_SITE_URL') || '').replace(/\/+$/, '');
  if (!siteUrl) {
    return json({ ok: false, error: 'The payment return address is not configured. Set the PUBLIC_SITE_URL secret.' }, 500);
  }

  const { data: payment, error: payError } = await serviceClient
    .from('payments')
    .insert({
      order_id: order.id,
      payment_provider: 'paystack',
      amount,
      currency,
      payment_type: 'digital_product',
      payment_status: 'Pending',
      metadata: {
        source: 'shop_checkout',
        type: 'digital_product',
        order_reference: order.order_reference,
        payer_email: order.customer_email
      }
    })
    .select('id, payment_reference')
    .single();
  if (payError || !payment) {
    console.error('Pending order payment row failed', payError);
    return json({ ok: false, error: 'The payment could not be prepared. Please try again in a moment.' }, 500);
  }

  try {
    const result = await initializePaystackTransaction(secretKey, {
      email: order.customer_email,
      amountMinorUnits: Math.round(amount * 100),
      currency,
      reference: payment.payment_reference,
      callbackUrl: `${siteUrl}/shop/order?ref=${encodeURIComponent(order.order_reference)}&email=${encodeURIComponent(order.customer_email)}`,
      metadata: {
        payment_id: payment.id,
        payment_reference: payment.payment_reference,
        order_id: order.id,
        order_reference: order.order_reference,
        type: 'digital_product'
      }
    });

    await serviceClient
      .from('payments')
      .update({ provider_reference: result.reference })
      .eq('id', payment.id);

    await writeAudit(serviceClient, {
      eventType: 'checkout.created',
      entityType: 'payment',
      entityId: payment.id,
      reference: payment.payment_reference,
      actor: order.customer_email,
      summary: `Paystack checkout opened for order ${order.order_reference} (${fmtMoney(currency, amount)}).`,
      payload: { order_reference: order.order_reference, amount, currency }
    });

    return json({
      ok: true,
      authorizationUrl: result.authorizationUrl,
      accessCode: result.accessCode,
      paymentReference: payment.payment_reference,
      amount,
      currency,
      paymentType: 'digital_product'
    });
  } catch (initError) {
    await serviceClient
      .from('payments')
      .update({
        payment_status: 'Failed',
        metadata: {
          source: 'shop_checkout',
          type: 'digital_product',
          order_reference: order.order_reference,
          failure: String(initError).slice(0, 500)
        }
      })
      .eq('id', payment.id);
    await writeAudit(serviceClient, {
      eventType: 'checkout.failed',
      entityType: 'payment',
      entityId: payment.id,
      reference: payment.payment_reference,
      actor: order.customer_email,
      summary: `Paystack initialisation failed for order ${order.order_reference}.`,
      payload: { error: String(initError).slice(0, 500) }
    });
    throw initError;
  }
}
