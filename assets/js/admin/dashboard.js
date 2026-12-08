/* Administrative overview: real counts and recent records from Supabase.
 * No fabricated statistics are ever shown here.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import { mountShell, el, fmtDate, badge, setupNote, escapeHtml } from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

const ACTIVE_PROJECT = ['Awaiting Deposit', 'In Production', 'Awaiting Review', 'Revision Requested'];

async function count(supabase, query) {
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

async function main() {
  const mainEl = mountShell('overview', import('/assets/js/supabase.js').then((m) => m.getSupabase()));
  const root = document.getElementById('overview-root');
  const sub = document.querySelector('[data-sub]');

  if (!isConfigured()) {
    if (sub) sub.textContent = 'The backend is not connected yet.';
    root.appendChild(setupNote());
    return;
  }

  const { supabase, profile } = await requireAdmin();
  if (!supabase) return;

  if (profile && profile.full_name) {
    if (sub) sub.textContent = `Signed in as ${profile.full_name}. Figures come from live database records.`;
  }

  root.appendChild(el('<div class="stat-grid" data-stats></div>'));
  root.appendChild(el('<div class="overview-columns" style="display:grid;gap:1.4rem;grid-template-columns:repeat(2,minmax(0,1fr));"></div>'));

  try {
    const stats = root.querySelector('[data-stats]');
    stats.innerHTML = '<div class="stat-card"><div class="stat-card__num">Loading</div><div class="stat-card__label">Reading the database</div></div>';

    const [totalEnquiries, newEnquiries, activeProjects, completedProjects] = await Promise.all([
      count(supabase, supabase.from('enquiries').select('*', { count: 'exact', head: true })),
      count(supabase, supabase.from('enquiries').select('*', { count: 'exact', head: true }).eq('status', 'New')),
      count(supabase, supabase.from('projects').select('*', { count: 'exact', head: true }).in('project_status', ACTIVE_PROJECT)),
      count(supabase, supabase.from('projects').select('*', { count: 'exact', head: true }).eq('project_status', 'Completed'))
    ]);

    stats.innerHTML = '';
    stats.appendChild(el(`
      <div class="stat-card"><div class="stat-card__num">${totalEnquiries}</div><div class="stat-card__label">Total enquiries</div></div>`));
    stats.appendChild(el(`
      <div class="stat-card"><div class="stat-card__num"><em>${newEnquiries}</em></div><div class="stat-card__label">New enquiries</div></div>`));
    stats.appendChild(el(`
      <div class="stat-card"><div class="stat-card__num">${activeProjects}</div><div class="stat-card__label">Active projects</div></div>`));
    stats.appendChild(el(`
      <div class="stat-card"><div class="stat-card__num">${completedProjects}</div><div class="stat-card__label">Completed projects</div></div>`));

    /* Quotations exist only after the 005 migration has run; missing table
       degrades gracefully instead of breaking the overview. */
    try {
      const openQuotations = await count(
        supabase,
        supabase.from('quotations').select('*', { count: 'exact', head: true }).in('quotation_status', ['Draft', 'Sent', 'Viewed'])
      );
      stats.appendChild(el(`
        <div class="stat-card"><div class="stat-card__num">${openQuotations}</div><div class="stat-card__label">Open quotations</div></div>`));
    } catch (e) {
      stats.appendChild(el(`
        <div class="stat-card"><div class="stat-card__num">n/a</div><div class="stat-card__label">Open quotations, run the 005 migration</div></div>`));
    }

    const columns = root.querySelector('.overview-columns');

    const recentCard = el('<div class="panel"><h2>Recent enquiries</h2><ul class="panel-list" data-recent></ul></div>');
    const recentList = recentCard.querySelector('[data-recent]');
    columns.appendChild(recentCard);

    const deadlineCard = el('<div class="panel"><h2>Upcoming deadlines</h2><ul class="panel-list" data-deadlines></ul></div>');
    const deadlineList = deadlineCard.querySelector('[data-deadlines]');
    columns.appendChild(deadlineCard);

    const { data: recent, error: recentError } = await supabase
      .from('enquiries')
      .select('id, reference_number, full_name, project_type, status, created_at')
      .order('created_at', { ascending: false })
      .limit(5);
    if (recentError) throw recentError;
    if (!recent || recent.length === 0) {
      recentList.innerHTML = '<li><span class="muted">No enquiries have been received yet.</span></li>';
    } else {
      recent.forEach((r) => {
        const li = el(`<li><span><a href="/admin/enquiries?ref=${encodeURIComponent(r.reference_number || '')}">${escapeHtml(r.reference_number || 'No reference')}</a> ${escapeHtml(r.full_name || '')}</span>${badge(r.status)}</li>`);
        recentList.appendChild(li);
      });
    }

    const today = new Date().toISOString().slice(0, 10);
    const { data: deadlines, error: deadlineError } = await supabase
      .from('projects')
      .select('id, project_reference, project_name, project_status, deadline')
      .not('deadline', 'is', null)
      .gte('deadline', today)
      .not('project_status', 'in', '(Completed,Cancelled)')
      .order('deadline', { ascending: true })
      .limit(5);
    if (deadlineError) throw deadlineError;
    if (!deadlines || deadlines.length === 0) {
      deadlineList.innerHTML = '<li><span class="muted">No upcoming project deadlines.</span></li>';
    } else {
      deadlines.forEach((d) => {
        const li = el(`<li><span><a href="/admin/projects?ref=${encodeURIComponent(d.project_reference || '')}">${escapeHtml(d.project_name || d.project_reference || '')}</a> <span class="muted">due ${fmtDate(d.deadline)}</span></span>${badge(d.project_status)}</li>`);
        deadlineList.appendChild(li);
      });
    }
  } catch (err) {
    root.appendChild(el(`<div class="note-strip" data-type="error"><strong>The overview could not be loaded.</strong> ${escapeHtml(err.message || 'Unknown database error.')}</div>`));
  }
}

main();
