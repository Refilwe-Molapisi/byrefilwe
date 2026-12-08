/* Administrative authentication guard (Supabase Auth).
 * - requireAdmin(): protects dashboard pages, redirects to the login page
 *   and denies access when the signed-in user has no administrator profile.
 * - checkExistingSession(): used by the login page to skip re-auth.
 */
import { getSupabase, isConfigured } from '/assets/js/supabase.js';

export async function requireAdmin() {
  const supabase = await getSupabase();
  if (!supabase) {
    return { supabase: null, blocked: 'unconfigured' };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const session = sessionData && sessionData.session;
  if (!session) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace(`/admin/login?next=${next}`);
    return { supabase, blocked: 'no-session' };
  }
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role')
    .eq('id', session.user.id)
    .single();
  if (error || !profile || profile.role !== 'admin') {
    await supabase.auth.signOut();
    window.location.replace('/admin/login?error=denied');
    return { supabase, blocked: 'not-admin' };
  }
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      window.location.replace('/admin/login');
    }
  });
  return { supabase, blocked: null, profile, user: session.user };
}

export async function checkExistingSession() {
  const supabase = await getSupabase();
  if (!supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const session = sessionData && sessionData.session;
  if (!session) return { supabase, session: null };
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', session.user.id)
    .single();
  return { supabase, session, profile };
}

export { isConfigured };
