// Refilwe Edge Function: create-shop-order
//
// Places a digital product order and opens the Paystack checkout for it.
// The caller provides a product id, a licence tier id and the customer
// details. The function validates that the product is Published and the
// licence tier is active, prices the order as product price plus licence
// adjustment (never trusting a client side amount), writes the order and its
// immutable licence snapshot, records a Pending payment whose PAY reference
// becomes the Paystack transaction reference, and returns the hosted
// checkout address.
//
// Deploy with JWT verification disabled (public shop checkout):
//   supabase functions deploy create-shop-order --no-verify-jwt
// Secrets: PAYSTACK_SECRET_KEY (required), PUBLIC_SITE_URL (optional)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  CORS_HEADERS, json, initializePaystackTransaction, writeAudit, fmtMoney
} from '../_shared/paystack.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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
      return json({ ok: false, error: 'Online payment is not connected yet. Purchases open once the studio completes payment setup.' }, 503);
    }

    const body = await req.json().catch(() => null);
    const productId = String(body?.productId ?? '').trim();
    const licenceId = String(body?.licenceId ?? '').trim();
    const customerName = String(body?.customerName ?? '').trim().slice(0, 200);
    const customerEmail = String(body?.customerEmail ?? '').trim();

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(licenceId)) {
      return json({ ok: false, error: 'A valid product and licence selection is required.' }, 400);
    }
    if (customerName.length < 2) {
      return json({ ok: false, error: 'Your full name is required.' }, 400);
    }
    if (!EMAIL_RE.test(customerEmail)) {
      return json({ ok: false, error: 'A valid email address is required. Your download link is sent to it.' }, 400);
    }

    const siteUrl = (Deno.env.get('PUBLIC_SITE_URL') || '').replace(/\/+$/, '');
    if (!siteUrl) {
      return json({ ok: false, error: 'The payment return address is not configured. Set the PUBLIC_SITE_URL secret.' }, 500);
    }

    const { data: product } = await serviceClient
      .from('audio_products')
      .select('id, product_name, price, currency, publication_status')
      .eq('id', productId)
      .maybeSingle();
    if (!product || product.publication_status !== 'Published') {
      return json({ ok: false, error: 'This product is not available for purchase.' }, 404);
    }

    const { data: licence } = await serviceClient
      .from('licences')
      .select('*')
      .eq('id', licenceId)
      .eq('active', true)
      .maybeSingle();
    if (!licence) {
      return json({ ok: false, error: 'This licence tier is not available.' }, 404);
    }

    const currency = product.currency || 'ZAR';
    const amount = Math.round((Number(product.price) + Number(licence.price_adjustment || 0)) * 100) / 100;

    /* The order reference is assigned by the ORD-YYYY-##### trigger. */
    const { data: order, error: orderError } = await serviceClient
      .from('orders')
      .insert({
        customer_name: customerName,
        customer_email: customerEmail,
        subtotal: amount,
        discount: 0,
        currency,
        payment_status: 'Pending',
        order_status: 'New'
      })
      .select('id, order_reference')
      .single();
    if (orderError || !order) {
      console.error('Order insert failed', orderError);
      return json({ ok: false, error: 'The order could not be recorded. Please try again in a moment.' }, 500);
    }

    /* The licence snapshot is the certificate: terms captured at purchase
       time, independent of any later change to the licence row. */
    const licenceSnapshot = {
      licence_name: licence.licence_name,
      licence_description: licence.licence_description || null,
      permitted_usage: licence.permitted_usage || null,
      prohibited_usage: licence.prohibited_usage || null,
      permitted_media: licence.permitted_media || null,
      territory: licence.territory || 'Worldwide',
      licence_duration: licence.licence_duration || 'Perpetual',
      price_adjustment: Number(licence.price_adjustment || 0),
      captured_at: new Date().toISOString()
    };

    const { error: itemError } = await serviceClient
      .from('order_items')
      .insert({
        order_id: order.id,
        product_id: product.id,
        product_name_snapshot: product.product_name,
        quantity: 1,
        unit_price: amount,
        licence_id: licence.id,
        licence_snapshot: licenceSnapshot,
        line_total: amount
      });
    if (itemError) {
      console.error('Order item insert failed', itemError);
      await serviceClient.from('orders').update({ payment_status: 'Failed', order_status: 'Cancelled' }).eq('id', order.id);
      return json({ ok: false, error: 'The order could not be recorded. Please try again in a moment.' }, 500);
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
          payer_email: customerEmail
        }
      })
      .select('id, payment_reference')
      .single();
    if (payError || !payment) {
      console.error('Order payment row failed', payError);
      await serviceClient.from('orders').update({ payment_status: 'Failed', order_status: 'Cancelled' }).eq('id', order.id);
      return json({ ok: false, error: 'The payment could not be prepared. Please try again in a moment.' }, 500);
    }

    try {
      const result = await initializePaystackTransaction(secretKey, {
        email: customerEmail,
        amountMinorUnits: Math.round(amount * 100),
        currency,
        reference: payment.payment_reference,
        callbackUrl: `${siteUrl}/shop/order?ref=${encodeURIComponent(order.order_reference)}&email=${encodeURIComponent(customerEmail)}`,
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
        eventType: 'shop.order.created',
        entityType: 'order',
        entityId: order.id,
        reference: order.order_reference,
        actor: customerEmail,
        summary: `Order ${order.order_reference} placed: ${product.product_name} (${licence.licence_name}), ${fmtMoney(currency, amount)}.`,
        payload: {
          product_id: product.id,
          licence_id: licence.id,
          licence_name: licence.licence_name,
          amount,
          currency,
          payment_reference: payment.payment_reference
        }
      });

      return json({
        ok: true,
        authorizationUrl: result.authorizationUrl,
        accessCode: result.accessCode,
        orderReference: order.order_reference,
        paymentReference: payment.payment_reference,
        amount,
        currency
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
      await serviceClient.from('orders').update({ payment_status: 'Failed' }).eq('id', order.id);
      await writeAudit(serviceClient, {
        eventType: 'shop.checkout.failed',
        entityType: 'order',
        entityId: order.id,
        reference: order.order_reference,
        actor: customerEmail,
        summary: `Paystack initialisation failed for order ${order.order_reference}.`,
        payload: { error: String(initError).slice(0, 500) }
      });
      throw initError;
    }
  } catch (err) {
    console.error('create-shop-order error', err);
    const message = err instanceof Error ? err.message : 'The order could not be started. Please try again in a moment.';
    return json({ ok: false, error: message }, 500);
  }
});
