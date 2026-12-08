/* Refilwe site configuration.
 *
 * Fill these two values in after creating your own Supabase project:
 *   supabaseUrl:      "https://YOUR-PROJECT-REF.supabase.co"
 *   supabaseAnonKey:  "eyJ..." (the public anon key, safe for frontend use)
 *
 * Keep the anon key public-safe. Never place a service role key or any
 * Resend credentials here. Secrets belong in Supabase Edge Function secrets.
 *
 * While these are empty the site runs in content-only mode: the portfolio
 * falls back to the local placeholder catalogue and forms report honestly
 * that the backend is not yet connected.
 */
window.REFILWE_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  /* Optional override for Edge Functions base URL. Defaults to
     `${supabaseUrl}/functions/v1` when empty. */
  functionsBase: ''
};
