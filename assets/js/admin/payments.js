/* Payments overview: every Paystack transaction with reconciliation stats.
 * Figures are computed from real payment rows only; nothing is estimated.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtDateTime, fmtMoney, toast,
  emptyState, setupNote, escapeHtml, openDrawer
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

const PAYMENT_STATUSES = ['Pending', 'Processing', 'Successful', 'Failed', 'Cancelled', 'Refunded', 'Partially Refunded'];
const PAYMENT_TYPES = [
  ['deposit', 'Deposit'],
  ['balance', 'Balance'],
  ['full', 'Full'],
  ['digital_product', 'Digital product']
];

const STATUS_CLASS = {
  'Pending': 'badge--gold',
  'Processing': 'badge--crimson',
  'Successful': 'badge--slate',
  'Failed': 'badge--berry',
  'Cancelled': 'badge--grey',
  'Refunded': 'badge--grey',
  'Partially Refunded': 'badge--grey'
};

function statusBadge(status) {
  return `<span class="badge ${STATUS_CLASS[status] || ''}">${escapeHtml(status || 'Unknown')}</span>`;
}

function typeLabel(type) {
  const found = PAYMENT_TYPES.find(([key]) => key === type);
  return found ? found[1] : (type || 'Unclassified');
}

let supabase = null;
let payments = [];
let clients = [];
let orders = [];
let quotationRefs = new Map();
let orderRefs = new Map();
let statusFilter = '';
let typeFilter = '';
let searchTerm = '';

function payerLabel(p) {
  const client = clients.find((c) => c.id === p.client_id);
  if (client) return client.organisation || client.full_name || client.email;
  const order = orders.find((o) => o.id === p.order_id);
  if (order) return order.customer_name || order.customer_email;
  const meta = p.metadata || {};
  if (meta.payer_email) return meta.payer_email;
  return 'No payer recorded';
}

function quotationLabel(p) {
  if (p.quotation_id && quotationRefs.has(p.quotation_id)) return quotationRefs.get(p.quotation_id);
  const meta = p.metadata || {};
  return meta.quotation_reference || '';
}

function orderLabel(p) {
  if (p.order_id && orderRefs.has(p.order_id)) return orderRefs.get(p.order_id);
  const meta = p.metadata || {};
  return meta.order_reference || '';
}

function settledDate(p) {
  return p.paid_at || p.updated_at || p.created_at;
}

function visible() {
  return payments.filter((p) => {
    if (statusFilter && p.payment_status !== statusFilter) return false;
    if (typeFilter && p.payment_type !== typeFilter) return false;
    if (!searchTerm) return true;
    return [p.payment_reference, p.provider_reference, payerLabel(p),
      quotationLabel(p), orderLabel(p)].join(' ').toLowerCase().includes(searchTerm);
  });
}

function renderStats() {
  const stats = document.querySelector('[data-stats]');
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const yearStart = new Date(now.getFullYear(), 0, 1).getTime();

  const settled = payments.filter((p) => p.payment_status === 'Successful');
  const sumMtd = settled
    .filter((p) => new Date(settledDate(p)).getTime() >= monthStart)
    .reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const sumYtd = settled
    .filter((p) => new Date(settledDate(p)).getTime() >= yearStart)
    .reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const pendingDeposits = payments.filter((p) => p.payment_status === 'Pending' && p.payment_type === 'deposit');
  const pendingSum = pendingDeposits.reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const failed = payments.filter((p) => p.payment_status === 'Failed').length;

  stats.innerHTML = '';
  stats.appendChild(el(`
    <div class="stat-card"><div class="stat-card__num">${fmtMoney('ZAR', sumMtd)}</div>
    <div class="stat-card__label">Settled this month</div></div>`));
  stats.appendChild(el(`
    <div class="stat-card"><div class="stat-card__num">${fmtMoney('ZAR', sumYtd)}</div>
    <div class="stat-card__label">Settled this year</div></div>`));
  stats.appendChild(el(`
    <div class="stat-card"><div class="stat-card__num"><em>${fmtMoney('ZAR', pendingSum)}</em></div>
    <div class="stat-card__label">Pending deposits (${pendingDeposits.length})</div></div>`));
  stats.appendChild(el(`
    <div class="stat-card"><div class="stat-card__num">${failed}</div>
    <div class="stat-card__label">Failed attempts</div></div>`));
}

function openPayment(p) {
  const meta = p.metadata || {};
  const ps = meta.paystack || {};
  const body = el('<div></div>');
  const rows = [
    ['Reference', p.payment_reference || 'Pending'],
    ['Status', p.payment_status || ''],
    ['Amount', fmtMoney(p.currency, p.amount)],
    ['Type', typeLabel(p.payment_type)],
    ['Provider', p.payment_provider || ''],
    ['Paystack reference', p.provider_reference || 'Not returned'],
    ['Transaction id', p.provider_transaction_id || 'Not received'],
    ['Channel', p.payment_method || 'Not recorded'],
    ['Client / payer', payerLabel(p)],
    ['Quotation', quotationLabel(p) || 'None'],
    ['Order', orderLabel(p) || 'None'],
    ['Created', fmtDateTime(p.created_at)],
    ['Settled', p.paid_at ? fmtDateTime(p.paid_at) : 'Not settled'],
    ['Gateway response', ps.gateway_response || 'Not received']
  ].map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v == null ? '' : v))}</dd>`).join('');
  body.innerHTML = `<dl class="detail-list">${rows}</dl>
    <h3>Raw webhook metadata</h3>
    <p class="muted" style="font-size:0.85rem;overflow-wrap:anywhere;">${escapeHtml(JSON.stringify(meta, null, 2))}</p>`;
  openDrawer(p.payment_reference || 'Payment detail', body);
}

function renderTable() {
  const root = document.getElementById('payments-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState(searchTerm || statusFilter || typeFilter
      ? 'No payments match the current search and filters.'
      : 'No payments yet. A payment row appears when a client opens the deposit checkout or a shop order is placed.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr>
      <th>Reference</th><th>Date</th><th>Client / payer</th><th>Amount</th><th>Type</th><th>Status</th>
    </tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((p) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open payment ${escapeHtml(p.payment_reference || '')}">
      <td class="mono">${escapeHtml(p.payment_reference || 'Pending')}</td>
      <td class="mono">${fmtDateTime(p.paid_at || p.created_at)}</td>
      <td>${escapeHtml(payerLabel(p))}</td>
      <td class="mono">${fmtMoney(p.currency, p.amount)}</td>
      <td>${escapeHtml(typeLabel(p.payment_type))}</td>
      <td>${statusBadge(p.payment_status)}</td></tr>`);
    const open = () => openPayment(p);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

async function load() {
  const [pRes, cRes, oRes, qRes] = await Promise.all([
    supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(300),
    supabase.from('clients').select('id, full_name, email, organisation').limit(500),
    supabase.from('orders').select('id, order_reference, customer_name, customer_email').limit(500),
    supabase.from('quotations').select('id, quotation_reference').limit(500)
  ]);
  if (pRes.error) throw pRes.error;
  payments = pRes.data || [];
  clients = cRes.error ? [] : (cRes.data || []);
  orders = oRes.error ? [] : (oRes.data || []);
  quotationRefs = new Map((qRes.error ? [] : (qRes.data || [])).map((q) => [q.id, q.quotation_reference]));
  orderRefs = new Map(orders.map((o) => [o.id, o.order_reference]));
}

async function main() {
  mountShell('payments', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  if (!isConfigured()) {
    document.getElementById('payments-root').appendChild(setupNote());
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const statusSelect = document.querySelector('[data-status-filter]');
  PAYMENT_STATUSES.forEach((s) => statusSelect.appendChild(el(`<option value="${s}">${s}</option>`)));
  statusSelect.addEventListener('change', () => { statusFilter = statusSelect.value; renderTable(); });

  const typeSelect = document.querySelector('[data-type-filter]');
  PAYMENT_TYPES.forEach(([value, label]) => typeSelect.appendChild(el(`<option value="${value}">${label}</option>`)));
  typeSelect.addEventListener('change', () => { typeFilter = typeSelect.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    try {
      await load();
      renderStats();
      renderTable();
    } catch (err) {
      toast('Payments could not be refreshed. ' + (err.message || ''), 'error');
    }
  });

  try {
    await load();
    renderStats();
    renderTable();
  } catch (err) {
    document.getElementById('payments-root').appendChild(el(
      `<div class="note-strip"><strong>Payments could not be loaded.</strong> ${escapeHtml(err.message)} If this mentions a missing table, run the 006_paystack_payments.sql migration first.</div>`
    ));
  }
}

main();
