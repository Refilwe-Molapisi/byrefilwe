/* Supabase integration layer for the Refilwe site.
 * Loads supabase-js lazily only when the site is configured, so the public
 * pages keep working (with local placeholder content) before the backend is
 * connected.
 */

const CDN_MODULE = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

let clientPromise = null;

function cfg() {
  return (typeof window !== 'undefined' && window.REFILWE_CONFIG) || {};
}

export function isConfigured() {
  const c = cfg();
  return Boolean(c.supabaseUrl && c.supabaseAnonKey);
}

/** Returns a supabase-js client, or null when the site is not configured. */
export function getSupabase() {
  if (!isConfigured()) return Promise.resolve(null);
  if (!clientPromise) {
    clientPromise = import(/* @vite-ignore */ CDN_MODULE)
      .then((mod) => mod.createClient(cfg().supabaseUrl, cfg().supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          storageKey: 'refilwe-admin-session'
        }
      }))
      .catch((err) => {
        clientPromise = null;
        throw err;
      });
  }
  return clientPromise;
}

export function functionsBase() {
  const c = cfg();
  return c.functionsBase || `${c.supabaseUrl.replace(/\/+$/, '')}/functions/v1`;
}

/**
 * Submit an enquiry (with optional attachments) to the submit-enquiry
 * Edge Function. Throws an Error with a visitor-safe message on failure.
 * @param {FormData} formData
 * @returns {Promise<{ok: boolean, reference: string}>}
 */
export async function submitEnquiry(formData) {
  if (!isConfigured()) {
    throw new Error('Online submission is not connected yet. Please use the contact details on the contact page.');
  }
  const headers = {
    apikey: cfg().supabaseAnonKey,
    Authorization: `Bearer ${cfg().supabaseAnonKey}`
  };
  let res;
  try {
    res = await fetch(`${functionsBase()}/submit-enquiry`, { method: 'POST', headers, body: formData });
  } catch (e) {
    throw new Error('The enquiry could not be sent. Please check your connection and try again.');
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* non JSON response */ }
  if (!res.ok || !data || !data.ok) {
    const msg = (data && data.error) || 'The enquiry could not be submitted. Please try again in a moment.';
    const err = new Error(msg);
    if (data && data.fieldErrors) err.fieldErrors = data.fieldErrors;
    throw err;
  }
  return data;
}

/**
 * Call a public Edge Function (no signed-in user). The function itself is
 * the security boundary; for quotation actions the token in the payload is
 * the credential.
 * @param {string} name function slug
 * @param {any} payload JSON body
 */
export async function callPublicFunction(name, payload) {
  if (!isConfigured()) {
    throw new Error('The online quotation service is not connected yet. Please contact the studio instead.');
  }
  const headers = {
    'Content-Type': 'application/json',
    apikey: cfg().supabaseAnonKey
  };
  let res;
  try {
    res = await fetch(`${functionsBase()}/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload || {})
    });
  } catch (e) {
    throw new Error('The request could not be sent. Please check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error((data && data.error) || 'The request could not be completed.');
  }
  return data;
}

/**
 * Call an administrator-only Edge Function with the current access token.
 * @param {string} name function slug
 * @param {any} payload JSON body
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 */
export async function invokeAdminFunction(supabase, name, payload) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData && sessionData.session && sessionData.session.access_token;
  const res = await fetch(`${functionsBase()}/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg().supabaseAnonKey,
      Authorization: `Bearer ${token || ''}`
    },
    body: JSON.stringify(payload || {})
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error((data && data.error) || 'The request could not be completed.');
  }
  return data;
}

/** Fetch published portfolio samples from Supabase, or null if unconfigured. */
export async function fetchPublishedSamples() {
  const supabase = await getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('audio_samples')
    .select('id, title, slug, description, duration_seconds, featured, display_order, audio_storage_path, category_id, portfolio_categories!inner(name, slug, display_order)')
    .eq('published', true)
    .order('display_order', { ascending: true });
  if (error) throw error;
  return (data || []).map((row) => ({
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description || '',
    duration: row.duration_seconds || null,
    featured: Boolean(row.featured),
    category: (row.portfolio_categories && row.portfolio_categories.slug) || 'other',
    categoryName: (row.portfolio_categories && row.portfolio_categories.name) || 'Other creative work',
    src: publicAudioUrl(row.audio_storage_path)
  }));
}

/** Public streaming URL for a file in the portfolio-audio bucket. */
export function publicAudioUrl(storagePath) {
  const base = cfg().supabaseUrl.replace(/\/+$/, '');
  return `${base}/storage/v1/object/public/portfolio-audio/${storagePath}`;
}
