/* Shop order management: order list with licence snapshots and download
 * entitlement control (regenerate or revoke). Payment state is written by
 * the Paystack webhook only; this page never edits money state by hand.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtDateTime, fmtMoney, toast,
  openDrawer, emptyState, setupNote, escapeHtml, badge
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

const PAYMENT_STATES = ['Pending', 'Paid', 'Failed'];
const ENTITLEMENT_DAYS = 30;

let supabase = null;
let orders = [];
let entitlements = [];
let productNames = new Map();
let searchTerm = '';
let paymentFilter = '';

function visible() {
  const term = searchTerm.trim().toLowerCase();
  return orders.filter((o) => {
    if (paymentFilter && o.payment_status !== paymentFilter) return false;
    if (!term) return true;
    return [o.order_reference, o.customer_name, o.customer_email].join(' ').toLowerCase().includes(term);
  });
}

function orderItems(o) {
  return o.order_items || [];
}

function itemsSummary(o) {
  const items = orderItems(o);
  if (items.length === 0) return 'No items';
  const first = items[0].product_name_snapshot;
  return items.length === 1 ? first : `${first} +${items.length - 1} more`;
}

function licencesSummary(o) {
  const names = [...new Set(orderItems(o)
    .map((it) => it.licence_snapshot && it.licence_snapshot.licence_name)
    .filter(Boolean))];
  return names.join(', ') || 'No licence recorded';
}

function renderTable() {
  const root = document.getElementById('orders-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState(searchTerm || paymentFilter
      ? 'No orders match the current search and filter.'
      : 'No shop orders yet. Orders appear here the moment a customer completes checkout on the shop page.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr>
      <th>Reference</th><th>Date</th><th>Customer</th><th>Items</th><th>Licence</th><th>Total</th><th>Payment</th><th>State</th>
    </tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((o) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open order ${escapeHtml(o.order_reference || '')}">
      <td class="mono">${escapeHtml(o.order_reference || 'Pending')}</td>
      <td class="mono">${fmtDate(o.created_at)}</td>
      <td>${escapeHtml(o.customer_name || '')}<br><span class="muted">${escapeHtml(o.customer_email || '')}</span></td>
      <td>${escapeHtml(itemsSummary(o))}</td>
      <td>${escapeHtml(licencesSummary(o))}</td>
      <td class="mono">${fmtMoney(o.currency, o.total_amount)}</td>
      <td>${badge(o.payment_status)}</td>
      <td>${badge(o.order_status)}</td></tr>`);
    const open = () => openOrder(o);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

function entitlementsFor(orderId) {
  return entitlements.filter((e) => e.order_id === orderId);
}

function openOrder(o) {
  const items = orderItems(o);
  const body = el('<div></div>');

  const itemBlocks = items.map((it) => {
    const lic = it.licence_snapshot || {};
    const licRows = [
      ['Licence', lic.licence_name],
      ['Territory', lic.territory],
      ['Duration', lic.licence_duration],
      ['Permitted', lic.permitted_usage],
      ['Prohibited', lic.prohibited_usage],
      ['Media', lic.permitted_media],
      ['Captured at', lic.captured_at ? fmtDateTime(lic.captured_at) : '']
    ].filter(([, v]) => v)
      .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd>`).join('');
    return `
      <h3>${escapeHtml(it.product_name_snapshot)}</h3>
      <p class="muted" style="margin:0 0 0.4rem;">${fmtMoney(o.currency, it.unit_price)} &times; ${it.quantity}</p>
      <dl class="detail-list">${licRows}</dl>`;
  }).join('');

  const entBlocks = entitlementsFor(o.id).map((e) => {
    const remaining = Math.max(0, Number(e.download_limit) - Number(e.download_count));
    const label = productNames.get(e.product_id) || 'Audio product';
    return `
      <div class="entitlement-row" data-entitlement="${escapeHtml(e.id)}">
        <div>
          <strong>${escapeHtml(label)}</strong>
          <p class="muted" style="margin:0.2rem 0 0;">
            ${remaining} of ${e.download_limit} downloads left,
            ${e.revoked ? '<strong>revoked</strong>' : 'active'},
            ${e.expires_at ? 'window closes ' + escapeHtml(fmtDate(e.expires_at)) : 'no expiry'}
          </p>
        </div>
        <div class="inline-actions" style="margin:0;">
          <button type="button" class="btn btn--outline" data-regenerate>Regenerate</button>
          ${e.revoked ? '' : '<button type="button" class="btn btn--outline" data-revoke>Revoke</button>'}
        </div>
      </div>`;
  }).join('');

  body.innerHTML = `
    <dl class="detail-list">
      <dt>Order</dt><dd>${escapeHtml(o.order_reference || 'Pending')}</dd>
      <dt>Customer</dt><dd>${escapeHtml(o.customer_name || '')}</dd>
      <dt>Email</dt><dd>${escapeHtml(o.customer_email || '')}</dd>
      <dt>Total</dt><dd>${fmtMoney(o.currency, o.total_amount)}</dd>
      <dt>Payment</dt><dd>${escapeHtml(o.payment_status || '')}</dd>
      <dt>State</dt><dd>${escapeHtml(o.order_status || '')}</dd>
      <dt>Placed</dt><dd>${fmtDateTime(o.created_at)}</dd>
      <dt>Payment record</dt><dd>${o.payment_id ? 'Linked payment row' : 'Not linked'}</dd>
    </dl>
    <h3>Items and licence certificates</h3>
    ${itemBlocks || '<p class="muted">No items recorded.</p>'}
    <h3>Download entitlements</h3>
    ${entBlocks || '<p class="muted">Entitlements are created automatically when the Paystack webhook confirms payment.</p>'}`;

  body.querySelectorAll('[data-entitlement]').forEach((row) => {
    const id = row.dataset.entitlement;
    const regen = row.querySelector('[data-regenerate]');
    const revoke = row.querySelector('[data-revoke]');
    if (regen) {
      regen.addEventListener('click', async () => {
        regen.disabled = true;
        const { error } = await supabase.from('download_entitlements').update({
          download_count: 0,
          revoked: false,
          expires_at: new Date(Date.now() + ENTITLEMENT_DAYS * 86400000).toISOString()
        }).eq('id', id);
        if (error) {
          toast('The entitlement could not be regenerated. ' + error.message, 'error');
          regen.disabled = false;
          return;
        }
        toast('Downloads reset: five fresh downloads and a thirty day window.');
        await refresh();
        const fresh = orders.find((x) => x.id === o.id);
        if (fresh) openOrder(fresh);
      });
    }
    if (revoke) {
      revoke.addEventListener('click', async () => {
        if (!window.confirm('Revoke downloads for this entitlement? The customer portal will refuse further downloads.')) return;
        revoke.disabled = true;
        const { error } = await supabase.from('download_entitlements').update({ revoked: true }).eq('id', id);
        if (error) {
          toast('The entitlement could not be revoked. ' + error.message, 'error');
          revoke.disabled = false;
          return;
        }
        toast('The entitlement has been revoked.');
        await refresh();
        const fresh = orders.find((x) => x.id === o.id);
        if (fresh) openOrder(fresh);
      });
    }
  });

  openDrawer(o.order_reference || 'Order', body);
}

async function refresh() {
  const [oRes, eRes, pRes] = await Promise.all([
    supabase.from('orders')
      .select('*, order_items(id, product_id, product_name_snapshot, quantity, unit_price, line_total, licence_snapshot)')
      .order('created_at', { ascending: false }).limit(200),
    supabase.from('download_entitlements').select('*').order('created_at', { ascending: false }).limit(500),
    supabase.from('audio_products').select('id, product_name').limit(500)
  ]);
  if (oRes.error) throw oRes.error;
  orders = oRes.data || [];
  entitlements = eRes.error ? [] : (eRes.data || []);
  productNames = new Map((pRes.error ? [] : (pRes.data || [])).map((p) => [p.id, p.product_name]));
}

async function main() {
  mountShell('orders', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  if (!isConfigured()) {
    document.getElementById('orders-root').appendChild(setupNote());
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const filter = document.querySelector('[data-payment-filter]');
  PAYMENT_STATES.forEach((s) => filter.appendChild(el(`<option value="${s}">${s}</option>`)));
  filter.addEventListener('change', () => { paymentFilter = filter.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    try {
      await refresh();
      renderTable();
    } catch (err) {
      toast('Orders could not be refreshed. ' + (err.message || ''), 'error');
    }
  });

  try {
    await refresh();
    renderTable();
  } catch (err) {
    document.getElementById('orders-root').appendChild(el(
      `<div class="note-strip"><strong>Orders could not be loaded.</strong> ${escapeHtml(err.message)} If this mentions a missing table, run the 007_audio_commerce.sql migration first.</div>`
    ));
  }
}

main();
