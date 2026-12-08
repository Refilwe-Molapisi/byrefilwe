/* Quotation list: search, filter and open the editor for a quotation. */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtMoney, badge, toast,
  emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

export const QUOTATION_STATUSES = [
  'Draft', 'Sent', 'Viewed', 'Accepted', 'Declined', 'Expired', 'Cancelled'
];

const STATUS_CLASS = {
  'Draft': 'badge--grey',
  'Sent': 'badge--gold',
  'Viewed': 'badge--crimson',
  'Accepted': 'badge--slate',
  'Declined': 'badge--berry',
  'Expired': 'badge--grey',
  'Cancelled': 'badge--grey'
};

function statusBadge(status) {
  return `<span class="badge ${STATUS_CLASS[status] || ''}">${escapeHtml(status || 'Draft')}</span>`;
}

let supabase = null;
let quotations = [];
let clients = [];
let statusFilter = '';
let searchTerm = '';

function clientLabel(id) {
  const c = clients.find((x) => x.id === id);
  if (!c) return 'No client linked';
  return c.organisation || c.full_name || c.email || 'Client';
}

function visible() {
  return quotations.filter((q) => {
    if (statusFilter && q.quotation_status !== statusFilter) return false;
    if (!searchTerm) return true;
    return [q.quotation_reference, q.quotation_title, clientLabel(q.client_id)]
      .join(' ').toLowerCase().includes(searchTerm);
  });
}

function renderTable() {
  const root = document.getElementById('quotations-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState(searchTerm || statusFilter
      ? 'No quotations match the current search and filter.'
      : 'No quotations yet. Create the first quotation with the New quotation button.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr>
      <th>Reference</th><th>Title</th><th>Client</th><th>Total</th><th>Valid until</th><th>Status</th><th>Updated</th>
    </tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((q) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open quotation ${escapeHtml(q.quotation_reference || '')}">
      <td class="mono">${escapeHtml(q.quotation_reference || 'Pending')}</td>
      <td>${escapeHtml(q.quotation_title || '')}</td>
      <td>${escapeHtml(clientLabel(q.client_id))}</td>
      <td class="mono">${fmtMoney(q.total_amount)}</td>
      <td class="mono">${fmtDate(q.validity_date)}</td>
      <td>${statusBadge(q.quotation_status)}</td>
      <td class="mono">${fmtDate(q.updated_at)}</td></tr>`);
    const open = () => { window.location.href = `/admin/quotation-editor?id=${q.id}`; };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

async function load() {
  const [qRes, cRes] = await Promise.all([
    supabase.from('quotations').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('clients').select('id, full_name, email, organisation').order('created_at', { ascending: false }).limit(500)
  ]);
  if (qRes.error) throw qRes.error;
  quotations = qRes.data || [];
  if (!cRes.error) clients = cRes.data || [];
}

async function main() {
  mountShell('quotations', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  if (!isConfigured()) {
    document.getElementById('quotations-root').appendChild(setupNote());
    document.querySelector('[data-new-quotation]').disabled = true;
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const filter = document.querySelector('[data-status-filter]');
  QUOTATION_STATUSES.forEach((s) => filter.appendChild(el(`<option value="${s}">${s}</option>`)));
  filter.addEventListener('change', () => { statusFilter = filter.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-new-quotation]').addEventListener('click', () => {
    window.location.href = '/admin/quotation-editor';
  });
  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    try {
      await load();
      renderTable();
    } catch (err) {
      toast('Quotations could not be refreshed. ' + (err.message || ''), 'error');
    }
  });

  try {
    await load();
    renderTable();
  } catch (err) {
    document.getElementById('quotations-root').appendChild(el(
      `<div class="note-strip"><strong>Quotations could not be loaded.</strong> ${escapeHtml(err.message)} If this mentions a missing table, run the 005_quotations.sql migration first.</div>`
    ));
  }
}

main();
