/* Quotation builder and editor.
 *
 * Dynamic line items with live totals, client and enquiry or project links,
 * commercial configuration, status management, draft preview and the Send
 * action that dispatches the branded email through the send-quotation edge
 * function. The database trigger recalculates all money figures on save, so
 * the values shown here are a live preview of authoritative numbers.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDateTime, toast,
  openDrawer, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured, invokeAdminFunction } from '/assets/js/supabase.js';
import { formatMoney } from '/assets/js/quotation-document.js';

const STATUSES = ['Draft', 'Sent', 'Viewed', 'Accepted', 'Declined', 'Expired', 'Cancelled'];
const S = window.REFILWE_STUDIO || {};

let supabase = null;
let quotationId = null;
let currentRow = null;
let clients = [];
let enquiries = [];
let projects = [];
let items = [];

/* Root is built by the editor so the shell stays untouched. */
const root = document.getElementById('editor-root');

function optionList(list, label) {
  return `<option value="">${label}</option>` + list.map((row) => {
    const name = row.organisation || row.full_name || row.project_name || row.reference_number || 'Record';
    const extra = row.email ? ` (${row.email})` : row.reference_number ? ` (${row.reference_number})` : '';
    return `<option value="${row.id}">${escapeHtml((name + extra).trim())}</option>`;
  }).join('');
}

function buildForm() {
  root.innerHTML = `
    <div class="form-panel">
      <form data-quotation-form novalidate>
        <h3>Linked records</h3>
        <div class="form-grid">
          <div class="field">
            <label for="q-client">Client</label>
            <select id="q-client" data-client>${optionList(clients, 'No client linked')}</select>
            <p class="field-hint">Select an existing client, or leave empty for a quick quotation.</p>
          </div>
          <div class="field">
            <label for="q-enquiry">Originating enquiry</label>
            <select id="q-enquiry" data-enquiry>${optionList(enquiries, 'None')}</select>
          </div>
          <div class="field">
            <label for="q-project">Linked project</label>
            <select id="q-project" data-project>${optionList(projects, 'None')}</select>
          </div>
          <div class="field">
            <label for="q-currency">Currency</label>
            <input type="text" id="q-currency" data-currency value="${escapeHtml(S.defaultCurrency || 'ZAR')}" maxlength="3">
          </div>
        </div>

        <h3>Quotation details</h3>
        <div class="form-grid">
          <div class="field field--full">
            <label for="q-title">Quotation title <span class="req">*</span></label>
            <input type="text" id="q-title" data-title placeholder="For example, Corporate narration series for the annual report">
          </div>
          <div class="field field--full">
            <label for="q-desc">Scope description</label>
            <textarea id="q-desc" data-desc rows="3" placeholder="What is being quoted: reads, usage, session direction, deliverables."></textarea>
          </div>
        </div>

        <h3>Line items</h3>
        <div class="table-wrap"><table class="admin-table" style="min-width: 560px;">
          <thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Unit price</th><th>Line total</th><th></th></tr></thead>
          <tbody data-items></tbody>
        </table></div>
        <div class="inline-actions" style="margin-top: 0.8rem;">
          <button type="button" class="btn btn--outline" data-add-item>Add line item</button>
        </div>

        <h3>Commercial terms</h3>
        <div class="form-grid">
          <div class="field">
            <label for="q-discount">Discount</label>
            <input type="number" id="q-discount" data-discount min="0" step="0.01" value="0">
          </div>
          <div class="field">
            <label for="q-tax">Tax amount</label>
            <input type="number" id="q-tax" data-tax min="0" step="0.01" value="0">
          </div>
          <div class="field">
            <label for="q-deposit-pct">Deposit percentage</label>
            <input type="number" id="q-deposit-pct" data-deposit-pct min="0" max="100" step="0.01" value="${S.defaultDepositPercentage != null ? S.defaultDepositPercentage : 50}">
          </div>
          <div class="field">
            <label for="q-validity">Valid until</label>
            <input type="date" id="q-validity" data-validity>
          </div>
        </div>
        <div class="panel" data-totals style="margin-top: 1.2rem;"></div>

        <h3>Terms text</h3>
        <div class="form-grid">
          <div class="field field--full">
            <label for="q-payment-terms">Payment terms</label>
            <textarea id="q-payment-terms" data-payment-terms rows="3">${escapeHtml(S.paymentTerms || '')}</textarea>
          </div>
          <div class="field field--full">
            <label for="q-revision-terms">Revision terms</label>
            <textarea id="q-revision-terms" data-revision-terms rows="3">${escapeHtml(S.revisionTerms || '')}</textarea>
          </div>
          <div class="field field--full">
            <label for="q-licence">Usage licence summary</label>
            <textarea id="q-licence" data-licence rows="3">${escapeHtml(S.usageLicenceSummary || '')}</textarea>
          </div>
        </div>

        <h3>Status</h3>
        <div class="form-grid">
          <div class="field">
            <label for="q-status">Quotation status</label>
            <select id="q-status" data-status>${STATUSES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
            <p class="field-hint" data-status-hint>Send the quotation with the Send action so the client receives the secure link.</p>
          </div>
        </div>
        <p class="muted" data-timestamps style="font-size: 0.85rem;"></p>

        <div class="form-foot" style="margin-top: 1.6rem;">
          <button type="button" class="btn btn--primary" data-save>Save quotation</button>
          <button type="button" class="btn btn--outline" data-preview>Preview document</button>
          <button type="button" class="btn btn--gold" data-send disabled>Send to client</button>
          <button type="button" class="btn btn--outline" data-delete hidden>Delete</button>
          <p class="form-status" data-form-status role="status" aria-live="polite"></p>
        </div>
      </form>
    </div>`;
}

function itemRowHtml(item, index) {
  return `
    <tr data-item-row="${index}">
      <td><input type="text" data-item-desc value="${escapeHtml(item.description || '')}" placeholder="What is being quoted" style="width: 100%; min-width: 180px;"></td>
      <td><input type="number" data-item-qty value="${item.quantity != null ? item.quantity : 1}" min="0.01" step="0.01" style="width: 72px;"></td>
      <td><input type="text" data-item-unit value="${escapeHtml(item.unit || 'item')}" style="width: 84px;"></td>
      <td><input type="number" data-item-price value="${item.unit_price != null ? item.unit_price : 0}" min="0" step="0.01" style="width: 104px;"></td>
      <td class="mono" data-item-total style="white-space: nowrap;"></td>
      <td style="white-space: nowrap;">
        <button type="button" class="btn btn--outline" data-move-up title="Move up" style="padding: 0.35em 0.7em;">Up</button>
        <button type="button" class="btn btn--outline" data-move-down title="Move down" style="padding: 0.35em 0.7em;">Down</button>
        <button type="button" class="btn btn--outline" data-remove style="padding: 0.35em 0.7em;">Remove</button>
      </td>
    </tr>`;
}

function renderItems() {
  const tbody = root.querySelector('[data-items]');
  tbody.innerHTML = items.map((it, i) => itemRowHtml(it, i)).join('');
  tbody.querySelectorAll('[data-item-row]').forEach((tr) => {
    const i = Number(tr.dataset.itemRow);
    tr.querySelector('[data-item-desc]').addEventListener('input', () => { items[i].description = tr.querySelector('[data-item-desc]').value; recalc(); });
    tr.querySelector('[data-item-qty]').addEventListener('input', () => { items[i].quantity = Number(tr.querySelector('[data-item-qty]').value) || 0; recalc(); });
    tr.querySelector('[data-item-unit]').addEventListener('input', () => { items[i].unit = tr.querySelector('[data-item-unit]').value; });
    tr.querySelector('[data-item-price]').addEventListener('input', () => { items[i].unit_price = Number(tr.querySelector('[data-item-price]').value) || 0; recalc(); });
    tr.querySelector('[data-move-up]').addEventListener('click', () => moveItem(i, -1));
    tr.querySelector('[data-move-down]').addEventListener('click', () => moveItem(i, 1));
    tr.querySelector('[data-remove]').addEventListener('click', () => { items.splice(i, 1); renderItems(); recalc(); });
  });
  recalc();
}

function moveItem(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= items.length) return;
  const [row] = items.splice(index, 1);
  items.splice(next, 0, row);
  renderItems();
}

function val(selector) {
  const elx = root.querySelector(selector);
  return elx ? elx.value.trim() : '';
}

function numVal(selector) {
  const v = parseFloat(val(selector));
  return isFinite(v) ? v : 0;
}

function computeTotals() {
  const withTotals = items.map((it) => ({ ...it, line_total: Math.round((it.quantity || 0) * (it.unit_price || 0) * 100) / 100 }));
  const subtotal = Math.round(withTotals.reduce((sum, it) => sum + it.line_total, 0) * 100) / 100;
  const discount = numVal('[data-discount]');
  const tax = numVal('[data-tax]');
  const pct = numVal('[data-deposit-pct]');
  const total = Math.round((subtotal - discount + tax) * 100) / 100;
  const deposit = Math.round(total * pct) / 100;
  const balance = Math.round((total - deposit) * 100) / 100;
  return { withTotals, subtotal, discount, tax, pct, total, deposit, balance };
}

function recalc() {
  const t = computeTotals();
  const currency = val('[data-currency]') || 'ZAR';
  root.querySelectorAll('[data-item-row]').forEach((tr) => {
    const i = Number(tr.dataset.itemRow);
    tr.querySelector('[data-item-total]').textContent = formatMoney(currency, t.withTotals[i].line_total);
  });
  root.querySelector('[data-totals]').innerHTML = `
    <div style="display:flex;justify-content:space-between;padding:0.35em 0;"><span>Subtotal</span><strong>${formatMoney(currency, t.subtotal)}</strong></div>
    <div style="display:flex;justify-content:space-between;padding:0.35em 0;"><span>Discount</span><strong>${formatMoney(currency, t.discount)}</strong></div>
    <div style="display:flex;justify-content:space-between;padding:0.35em 0;"><span>Tax</span><strong>${formatMoney(currency, t.tax)}</strong></div>
    <div style="display:flex;justify-content:space-between;padding:0.5em 0;border-top:1px solid var(--line-strong);font-family:var(--font-head);font-weight:700;color:var(--slate);"><span>Total</span><span>${formatMoney(currency, t.total)}</span></div>
    <div style="display:flex;justify-content:space-between;padding:0.35em 0;color:var(--sunset);"><span>Deposit (${t.pct}%)</span><strong>${formatMoney(currency, t.deposit)}</strong></div>
    <div style="display:flex;justify-content:space-between;padding:0.35em 0;color:var(--grey);"><span>Balance on delivery</span><strong>${formatMoney(currency, t.balance)}</strong></div>`;
}

function collectPayload() {
  return {
    client_id: val('[data-client]') || null,
    enquiry_id: val('[data-enquiry]') || null,
    project_id: val('[data-project]') || null,
    quotation_title: val('[data-title]'),
    project_description: val('[data-desc]') || null,
    currency: (val('[data-currency]') || 'ZAR').toUpperCase(),
    discount: numVal('[data-discount]'),
    tax_amount: numVal('[data-tax]'),
    deposit_percentage: numVal('[data-deposit-pct]'),
    validity_date: val('[data-validity]') || null,
    payment_terms: val('[data-payment-terms]') || null,
    revision_terms: val('[data-revision-terms]') || null,
    usage_licence_summary: val('[data-licence]') || null,
    quotation_status: val('[data-status]') || 'Draft'
  };
}

function stashDraft() {
  const t = computeTotals();
  const draft = {
    quotation: {
      ...collectPayload(),
      id: quotationId,
      quotation_reference: currentRow ? currentRow.quotation_reference : null,
      subtotal: t.subtotal,
      total_amount: t.total,
      deposit_amount: t.deposit,
      balance_amount: t.balance,
      created_at: currentRow ? currentRow.created_at : new Date().toISOString()
    },
    items: t.withTotals
  };
  sessionStorage.setItem('refilweQuotationDraft', JSON.stringify(draft));
}

async function save() {
  const status = root.querySelector('[data-form-status]');
  const payload = collectPayload();
  if (!payload.quotation_title) {
    status.dataset.state = 'error';
    status.textContent = 'A quotation title is required.';
    return;
  }
  if (!items.length || items.every((it) => !(it.description || '').trim())) {
    status.dataset.state = 'error';
    status.textContent = 'Add at least one line item with a description.';
    return;
  }
  status.dataset.state = 'busy';
  status.textContent = 'Saving.';
  try {
    const cleanItems = items
      .filter((it) => (it.description || '').trim())
      .map((it, i) => ({
        description: it.description.trim(),
        quantity: it.quantity || 1,
        unit: (it.unit || 'item').trim() || 'item',
        unit_price: it.unit_price || 0,
        display_order: i
      }));
    let row;
    if (quotationId) {
      const { data, error } = await supabase.from('quotations').update(payload).eq('id', quotationId).select().single();
      if (error) throw error;
      row = data;
      await supabase.from('quotation_line_items').delete().eq('quotation_id', quotationId);
    } else {
      const { data, error } = await supabase.from('quotations').insert(payload).select().single();
      if (error) throw error;
      row = data;
      quotationId = row.id;
      history.replaceState(null, '', `/admin/quotation-editor?id=${row.id}`);
    }
    const { data: insertedItems, error: itemError } = await supabase
      .from('quotation_line_items').insert(cleanItems.map((it) => ({ ...it, quotation_id: row.id }))).select();
    if (itemError) throw itemError;
    currentRow = row;
    items = insertedItems || cleanItems;
    fillTimestamps(row);
    document.querySelector('[data-editor-title]').textContent = `Edit ${row.quotation_reference}`;
    root.querySelector('[data-send]').disabled = false;
    root.querySelector('[data-delete]').hidden = false;
    /* re-read the authoritative money columns written by the database */
    renderItems();
    recalc();
    status.dataset.state = '';
    status.textContent = '';
    toast(`Quotation ${row.quotation_reference} saved.`);
  } catch (err) {
    status.dataset.state = 'error';
    status.textContent = 'Save failed. ' + (err.message || '');
  }
}

function fillTimestamps(row) {
  const elx = root.querySelector('[data-timestamps]');
  const bits = [];
  if (row.sent_at) bits.push(`Sent ${fmtDateTime(row.sent_at)}`);
  if (row.accepted_at) bits.push(`Accepted ${fmtDateTime(row.accepted_at)}`);
  if (row.token_expires_at) bits.push(`Link expires ${fmtDateTime(row.token_expires_at)}`);
  elx.textContent = bits.join('  ·  ');
}

async function loadExisting(id) {
  const { data, error } = await supabase.from('quotations').select('*').eq('id', id).single();
  if (error || !data) {
    toast('That quotation could not be found.', 'error');
    return false;
  }
  const { data: rows } = await supabase.from('quotation_line_items').select('*').eq('quotation_id', id).order('display_order');
  currentRow = data;
  items = rows || [];
  quotationId = data.id;
  root.querySelector('[data-client]').value = data.client_id || '';
  root.querySelector('[data-enquiry]').value = data.enquiry_id || '';
  root.querySelector('[data-project]').value = data.project_id || '';
  root.querySelector('[data-currency]').value = data.currency || 'ZAR';
  root.querySelector('[data-title]').value = data.quotation_title || '';
  root.querySelector('[data-desc]').value = data.project_description || '';
  root.querySelector('[data-discount]').value = data.discount != null ? data.discount : 0;
  root.querySelector('[data-tax]').value = data.tax_amount != null ? data.tax_amount : 0;
  root.querySelector('[data-deposit-pct]').value = data.deposit_percentage != null ? data.deposit_percentage : 50;
  root.querySelector('[data-validity]').value = data.validity_date || '';
  root.querySelector('[data-payment-terms]').value = data.payment_terms || '';
  root.querySelector('[data-revision-terms]').value = data.revision_terms || '';
  root.querySelector('[data-licence]').value = data.usage_licence_summary || '';
  root.querySelector('[data-status]').value = data.quotation_status || 'Draft';
  document.querySelector('[data-editor-title]').textContent = `Edit ${data.quotation_reference || 'quotation'}`;
  root.querySelector('[data-send]').disabled = ['Accepted', 'Declined', 'Cancelled'].includes(data.quotation_status);
  root.querySelector('[data-delete]').hidden = false;
  fillTimestamps(data);
  renderItems();
  return true;
}

function prefillFromEnquiry(enquiryId) {
  const enquiry = enquiries.find((e) => e.id === enquiryId);
  if (!enquiry) return;
  const match = clients.find((c) => c.email && c.email.toLowerCase() === (enquiry.email || '').toLowerCase());
  if (match) root.querySelector('[data-client]').value = match.id;
  root.querySelector('[data-title]').value =
    `${enquiry.project_type || 'Voice over project'} for ${enquiry.organisation || enquiry.full_name || 'client'}`;
  root.querySelector('[data-desc]').value = enquiry.project_description || '';
  const expiry = new Date(Date.now() + (S.defaultValidityDays || 14) * 86400000).toISOString().slice(0, 10);
  root.querySelector('[data-validity]').value = expiry;
}

function openSendDialog() {
  if (!quotationId) {
    toast('Save the quotation before sending it.', 'error');
    return;
  }
  const client = clients.find((c) => c.id === val('[data-client]'));
  const body = el(`<div>
    <p class="muted" style="font-size: 0.9rem;">The client receives a branded email with the quotation reference, the total and the deposit, and a secure link that opens the quotation page where they can accept, request a revision or decline. The link expires automatically.</p>
    <div class="field"><label for="sd-email">Recipient email</label>
      <input type="email" id="sd-email" value="${escapeHtml((client && client.email) || '')}" placeholder="Client email address"></div>
    <div class="field"><label for="sd-days">Link validity in days</label>
      <input type="number" id="sd-days" min="1" max="90" value="${S.defaultValidityDays || 14}"></div>
    <button type="button" class="btn btn--primary" data-do-send style="margin-top: 1rem;">Send quotation</button>
    <p class="form-status" data-send-status role="status" aria-live="polite" style="margin-top: 0.8rem;"></p>
  </div>`);
  body.querySelector('[data-do-send]').addEventListener('click', async () => {
    const recipient = body.querySelector('#sd-email').value.trim();
    const days = Number(body.querySelector('#sd-days').value) || (S.defaultValidityDays || 14);
    const statusEl = body.querySelector('[data-send-status]');
    if (!recipient) {
      statusEl.dataset.state = 'error';
      statusEl.textContent = 'A recipient email address is required.';
      return;
    }
    /* Save any edits first so the emailed document matches the form. */
    statusEl.dataset.state = 'busy';
    statusEl.textContent = 'Saving and sending.';
    await save();
    try {
      const result = await invokeAdminFunction(supabase, 'send-quotation', {
        quotationId,
        recipientEmail: recipient,
        validityDays: days
      });
      statusEl.textContent = '';
      toast(`Quotation sent to ${recipient}. The link expires in ${days} days.`);
      closeDrawer();
      const { data: row } = await supabase.from('quotations').select('*').eq('id', quotationId).single();
      if (row) {
        currentRow = row;
        root.querySelector('[data-status]').value = row.quotation_status;
        fillTimestamps(row);
      }
    } catch (err) {
      statusEl.dataset.state = 'error';
      statusEl.textContent = (err.message || 'The email could not be sent.') + ' If this mentions a missing function, deploy send-quotation first.';
    }
  });
  openDrawer(`Send ${currentRow ? currentRow.quotation_reference : 'quotation'}`, body);
}

async function main() {
  mountShell('quotations', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  const params = new URLSearchParams(window.location.search);
  quotationId = params.get('id');
  const prefillEnquiry = params.get('enquiry');
  const prefillClient = params.get('client');

  if (!isConfigured()) {
    root.appendChild(setupNote());
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  /* Reference data */
  const [cRes, eRes, pRes] = await Promise.all([
    supabase.from('clients').select('id, full_name, email, organisation').order('created_at', { ascending: false }).limit(500),
    supabase.from('enquiries').select('id, reference_number, full_name, email, organisation, project_type, project_description').order('created_at', { ascending: false }).limit(200),
    supabase.from('projects').select('id, project_reference, project_name').order('created_at', { ascending: false }).limit(200)
  ]);
  clients = cRes.data || [];
  enquiries = eRes.data || [];
  projects = pRes.data || [];

  buildForm();

  if (quotationId) {
    document.querySelector('[data-editor-title]').textContent = 'Edit quotation';
    const ok = await loadExisting(quotationId);
    if (!ok) {
      root.appendChild(setupNote());
      return;
    }
  } else {
    items = [{ description: '', quantity: 1, unit: 'item', unit_price: 0 }];
    renderItems();
    if (prefillClient) root.querySelector('[data-client]').value = prefillClient;
    if (prefillEnquiry) prefillFromEnquiry(prefillEnquiry);
    const expiry = new Date(Date.now() + (S.defaultValidityDays || 14) * 86400000).toISOString().slice(0, 10);
    root.querySelector('[data-validity]').value = expiry;
  }

  root.querySelector('[data-add-item]').addEventListener('click', () => {
    items.push({ description: '', quantity: 1, unit: 'item', unit_price: 0 });
    renderItems();
    const rows = root.querySelectorAll('[data-item-row]');
    rows[rows.length - 1].querySelector('[data-item-desc]').focus();
  });
  root.querySelector('[data-save]').addEventListener('click', save);
  root.querySelector('[data-preview]').addEventListener('click', () => {
    stashDraft();
    window.open('/admin/quotation-preview', '_blank');
  });
  root.querySelector('[data-send]').addEventListener('click', openSendDialog);
  root.querySelector('[data-delete]').addEventListener('click', async () => {
    if (!quotationId) return;
    if (!window.confirm('Delete this quotation and its line items? This cannot be undone.')) return;
    try {
      await supabase.from('quotations').delete().eq('id', quotationId);
      toast('The quotation has been deleted.');
      window.location.href = '/admin/quotations';
    } catch (err) {
      toast('Deletion failed. ' + (err.message || ''), 'error');
    }
  });
  root.querySelector('[data-status]').addEventListener('change', (e) => {
    const hint = root.querySelector('[data-status-hint]');
    if (e.target.value === 'Accepted') {
      hint.textContent = 'Marking Accepted by hand skips the client link. Prefer the Send action for the full record.';
    } else if (e.target.value === 'Sent') {
      hint.textContent = 'Use the Send to client button so the email, token and timestamp are recorded.';
    } else {
      hint.textContent = '';
    }
  });

  recalc();
}

main();
