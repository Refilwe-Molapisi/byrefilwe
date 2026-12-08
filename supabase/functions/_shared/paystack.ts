/* Shared Paystack plumbing for Refilwe Edge Functions: CORS, signature
 * verification (HMAC SHA512 over the raw webhook body), transaction
 * initialisation and best effort audit logging.
 */

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

const PAYSTACK_API = 'https://api.paystack.co';

function hex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** String comparison that does not leak the position of a mismatch. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify the x-paystack-signature header: HMAC SHA512 of the exact raw
 * request body, keyed with PAYSTACK_SECRET_KEY, hex encoded. Webhook bodies
 * must be read as text before JSON parsing so the bytes are identical.
 */
export async function verifyPaystackSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): Promise<boolean> {
  if (!signatureHeader) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  return timingSafeEqual(hex(new Uint8Array(mac)), signatureHeader.trim().toLowerCase());
}

export interface PaystackInitParams {
  email: string;
  /** Minor units: the amount already multiplied by 100. */
  amountMinorUnits: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, unknown>;
}

export interface PaystackInitResult {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
}

/**
 * Initialize a Paystack transaction. Throws with a visitor safe message on
 * failure; the details land in the server logs.
 */
export async function initializePaystackTransaction(
  secretKey: string,
  params: PaystackInitParams
): Promise<PaystackInitResult> {
  const res = await fetch(`${PAYSTACK_API}/transaction/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      email: params.email,
      amount: params.amountMinorUnits,
      currency: params.currency,
      reference: params.reference,
      callback_url: params.callbackUrl,
      metadata: params.metadata
    })
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.status !== true || !payload.data) {
    const detail = payload && payload.message ? String(payload.message) : `HTTP ${res.status}`;
    console.error('Paystack initialize failed', detail);
    throw new Error('The payment gateway declined the transaction. Please try again in a moment.');
  }
  return {
    authorizationUrl: String(payload.data.authorization_url),
    accessCode: String(payload.data.access_code || ''),
    reference: String(payload.data.reference || params.reference)
  };
}

/**
 * Best effort audit row. A missing audit table (migration 008 not run yet)
 * degrades to a console warning instead of breaking payment processing:
 * settlement must never fail because bookkeeping could not be recorded.
 */
export async function writeAudit(
  serviceClient: { from: (table: string) => any },
  row: {
    eventType: string;
    entityType?: string | null;
    entityId?: string | null;
    reference?: string | null;
    actor?: string | null;
    summary?: string | null;
    payload?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    const { error } = await serviceClient
      .from('commercial_audit_logs')
      .insert({
        event_type: row.eventType,
        entity_type: row.entityType || null,
        entity_id: row.entityId || null,
        reference: row.reference || null,
        actor: row.actor || 'system',
        summary: row.summary || null,
        payload: row.payload || {}
      });
    if (error) throw error;
  } catch (err) {
    console.warn('commercial_audit_logs insert failed (run migration 008)', err);
  }
}

export function fmtMoney(currency: string, value: unknown): string {
  const n = Number(value == null ? 0 : value);
  try {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: currency || 'ZAR' }).format(n);
  } catch (_e) {
    return `${currency || 'ZAR'} ${n.toFixed(2)}`;
  }
}
