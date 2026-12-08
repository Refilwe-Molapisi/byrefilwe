// Refilwe Edge Function: download-product
//
// The customer's download portal behind an order reference and email pair.
// Two actions in one endpoint (the reference plus email IS the credential):
//   list     returns the order, its items with their licence snapshots and
//            the state of every download entitlement;
//   download verifies one entitlement (not revoked, not expired, downloads
//            remaining), increments the counter atomically against the
//            stored value, and returns a 60 second signed URL to the audio
//            master in the private project-deliverables bucket.
//
// There is deliberately no public read path to download_entitlements or to
// the product files: everything runs through this function with the service
// role.
//
// Deploy with JWT verification disabled (the reference and email are the
// credential):
//   supabase functions deploy download-product --no-verify-jwt
// Secrets: none beyond the bundled Supabase service role variables.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { CORS_HEADERS, json, writeAudit } from '../_shared/paystack.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SIGNED_URL_SECONDS = 60;
const ENTITLEMENT_DAYS = 30;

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
    const orderReference = String(body?.orderReference ?? '').trim();
    const email = String(body?.email ?? '').trim();
    const entitlementId = String(body?.entitlementId ?? '').trim();

    if (!/^ORD-\d{4}-\d{5}$/i.test(orderReference)) {
      return json({ ok: false, error: 'Enter an order reference in the format ORD-YYYY-NNNNN.' }, 400);
    }
    if (!EMAIL_RE.test(email)) {
      return json({ ok: false, error: 'Enter the email address used for the purchase.' }, 400);
    }

    const { data: order, error: orderError } = await serviceClient
      .from('orders')
      .select('*')
      .ilike('order_reference', orderReference)
      .maybeSingle();
    if (orderError || !order || String(order.customer_email || '').toLowerCase() !== email.toLowerCase()) {
      return json({ ok: false, error: 'No order matches that reference and email address.' }, 404);
    }

    const { data: items } = await serviceClient
      .from('order_items')
      .select('id, product_id, product_name_snapshot, unit_price, line_total, licence_snapshot')
      .eq('order_id', order.id);

    if (!entitlementId) return renderPortal(serviceClient, order, items || []);
    return serveDownload(serviceClient, order, email, entitlementId);
  } catch (err) {
    console.error('download-product error', err);
    return json({ ok: false, error: 'The request could not be completed. Please try again in a moment.' }, 500);
  }
});

/* Portal view ---------------------------------------------------------------- */

async function renderPortal(
  serviceClient: any,
  order: Record<string, any>,
  items: Array<Record<string, any>>
): Promise<Response> {
  const { data: entitlements } = await serviceClient
    .from('download_entitlements')
    .select('id, product_id, download_limit, download_count, expires_at, revoked, created_at')
    .eq('order_id', order.id);

  const productName = new Map(items.map((it: any) => [it.product_id, it.product_name_snapshot]));
  const licenceFor = new Map(items.map((it: any) => [it.product_id, it.licence_snapshot || {}]));

  const ents = (entitlements || []).map((e: any) => ({
    entitlementId: e.id,
    productId: e.product_id,
    productName: productName.get(e.product_id) || 'Audio product',
    downloadLimit: e.download_limit,
    downloadCount: e.download_count,
    remaining: Math.max(0, Number(e.download_limit) - Number(e.download_count)),
    expiresAt: e.expires_at,
    revoked: Boolean(e.revoked),
    licence: licenceFor.get(e.product_id) || {}
  }));

  return json({
    ok: true,
    action: 'list',
    order: {
      reference: order.order_reference,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      total: order.total_amount,
      currency: order.currency,
      paymentStatus: order.payment_status,
      orderStatus: order.order_status,
      placedAt: order.created_at
    },
    items: (items || []).map((it: any) => ({
      productName: it.product_name_snapshot,
      unitPrice: it.unit_price,
      licence: it.licence_snapshot || {}
    })),
    entitlements: ents
  });
}

/* Download ------------------------------------------------------------------- */

async function serveDownload(
  serviceClient: any,
  order: Record<string, any>,
  email: string,
  entitlementId: string
): Promise<Response> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entitlementId)) {
    return json({ ok: false, error: 'This download is not valid.' }, 400);
  }
  if (order.payment_status !== 'Paid' || order.order_status !== 'Fulfilled') {
    return json({ ok: false, error: 'This order is not paid yet. Downloads unlock the moment payment is confirmed.' }, 409);
  }

  const { data: entitlement } = await serviceClient
    .from('download_entitlements')
    .select('id, order_id, customer_email, product_id, download_limit, download_count, expires_at, revoked')
    .eq('id', entitlementId)
    .maybeSingle();
  if (!entitlement || entitlement.order_id !== order.id
    || String(entitlement.customer_email || '').toLowerCase() !== email.toLowerCase()) {
    return json({ ok: false, error: 'This download is not valid for this order.' }, 404);
  }
  if (entitlement.revoked) {
    await deny(serviceClient, order, entitlement, 'revoked');
    return json({ ok: false, error: 'This download has been revoked by the studio. Please contact the studio for help.' }, 403);
  }
  if (entitlement.expires_at && new Date(entitlement.expires_at).getTime() <= Date.now()) {
    await deny(serviceClient, order, entitlement, 'expired');
    return json({ ok: false, error: 'The download window for this order has closed. Please contact the studio.' }, 410);
  }
  if (Number(entitlement.download_count) >= Number(entitlement.download_limit)) {
    await deny(serviceClient, order, entitlement, 'limit_reached');
    return json({ ok: false, error: 'The download limit for this order has been reached. Please contact the studio.' }, 409);
  }

  /* Atomic increment against the stored count: two simultaneous downloads
     can never both pass the limit check. */
  let granted = false;
  let current = Number(entitlement.download_count);
  for (let attempt = 0; attempt < 3 && !granted; attempt++) {
    const { data: updated, error } = await serviceClient
      .from('download_entitlements')
      .update({ download_count: current + 1 })
      .eq('id', entitlement.id)
      .eq('download_count', current)
      .select('download_count')
      .maybeSingle();
    if (!error && updated) granted = true;
    else {
      const { data: fresh } = await serviceClient
        .from('download_entitlements')
        .select('download_count, download_limit')
        .eq('id', entitlement.id)
        .maybeSingle();
      if (!fresh) break;
      current = Number(fresh.download_count);
      if (current >= Number(fresh.download_limit)) break;
    }
  }
  if (!granted) {
    return json({ ok: false, error: 'The download limit for this order has been reached. Please contact the studio.' }, 409);
  }

  const { data: product } = await serviceClient
    .from('audio_products')
    .select('product_name, product_file_path')
    .eq('id', entitlement.product_id)
    .maybeSingle();
  if (!product || !product.product_file_path) {
    console.error('Entitlement points to a product with no stored master', entitlement.product_id);
    /* Roll the counter back so an honest attempt is not consumed by a
       broken record. */
    await serviceClient
      .from('download_entitlements')
      .update({ download_count: current })
      .eq('id', entitlement.id);
    return json({ ok: false, error: 'The audio master for this product is not in place yet. Please contact the studio.' }, 500);
  }

  const { data: signed, error: signError } = await serviceClient.storage
    .from('project-deliverables')
    .createSignedUrl(product.product_file_path, SIGNED_URL_SECONDS, { download: true });
  if (signError || !signed || !signed.signedUrl) {
    console.error('Signed URL creation failed', signError);
    await serviceClient
      .from('download_entitlements')
      .update({ download_count: current })
      .eq('id', entitlement.id);
    return json({ ok: false, error: 'The download could not be prepared. Please try again in a moment.' }, 500);
  }

  await writeAudit(serviceClient, {
    eventType: 'download.granted',
    entityType: 'download_entitlement',
    entityId: entitlement.id,
    reference: order.order_reference,
    actor: email,
    summary: `Download granted for ${product.product_name} (${current + 1}/${entitlement.download_limit}).`,
    payload: { product_id: entitlement.product_id, remaining: Number(entitlement.download_limit) - (current + 1) }
  });

  return json({
    ok: true,
    action: 'download',
    url: signed.signedUrl,
    fileName: product.product_name,
    expiresIn: SIGNED_URL_SECONDS,
    remaining: Math.max(0, Number(entitlement.download_limit) - (current + 1))
  });
}

async function deny(
  serviceClient: any,
  order: Record<string, any>,
  entitlement: Record<string, any>,
  reason: string
): Promise<void> {
  await writeAudit(serviceClient, {
    eventType: 'download.denied',
    entityType: 'download_entitlement',
    entityId: entitlement.id,
    reference: order.order_reference,
    actor: 'download',
    summary: `Download refused (${reason}).`,
    payload: { reason }
  });
}
