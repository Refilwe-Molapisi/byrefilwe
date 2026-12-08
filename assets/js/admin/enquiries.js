/* Enquiry management: list, search, filter, detail drawer, status updates,
 * internal notes, secure attachment downloads, client creation and
 * conversion of an enquiry into a project.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtDateTime, fmtMoney, badge, toast,
  openDrawer, closeDrawer, emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured, invokeAdminFunction } from '/assets/js/supabase.js';

export const ENQUIRY_STATUSES = [
  'New', 'Reviewed', 'Awaiting Client Response', 'Quoted',
  'Accepted', 'Declined', 'Converted to Project', 'Archived'
];

let supabase = null;
let enquiries = [];
let statusFilter = '';
let searchTerm = '';

function statusSelectHtml(selected) {
  const options = ENQUIRY_STATUSES.map((s) =>
    `<option value="${s}" ${s === selected ? 'selected' : ''}>${s}</option>`).join('');
  return `<select data-role="status-select" aria-label="Enquiry status">${options}</select>`;
}

function visibleEnquiries() {
  return enquiries.filter((e) => {
    if (statusFilter && e.status !== statusFilter) return false;
    if (!searchTerm) return true;
    const hay = [e.reference_number, e.full_name, e.email, e.organisation, e.project_type]
      .join(' ').toLowerCase();
    return hay.includes(searchTerm);
  });
}

function renderTable() {
  const root = document.getElementById('enquiries-root');
  const rows = visibleEnquiries();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState('No enquiries match the current search and filter.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr>
      <th>Reference</th><th>Name</th><th>Project type</th><th>Received</th><th>Status</th>
    </tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((e) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open enquiry ${escapeHtml(e.reference_number || '')}">
      <td class="mono">${escapeHtml(e.reference_number || 'Pending')}</td>
      <td>${escapeHtml(e.full_name || '')}<div class="muted" style="font-size:0.8rem;">${escapeHtml(e.organisation || '')}</div></td>
      <td>${escapeHtml(e.project_type || '')}</td>
      <td class="mono">${fmtDateTime(e.created_at)}</td>
      <td>${badge(e.status)}</td></tr>`);
    const open = () => openEnquiry(e);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

async function refresh() {
  const root = document.getElementById('enquiries-root');
  root.innerHTML = '';
  root.appendChild(el('<p class="muted">Loading enquiries.</p>'));
  const { data, error } = await supabase
    .from('enquiries')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    root.innerHTML = '';
    root.appendChild(el(`<div class="note-strip"><strong>Enquiries could not be loaded.</strong> ${escapeHtml(error.message)}</div>`));
    return;
  }
  enquiries = data || [];
  renderTable();
}

async function downloadAttachment(attachment) {
  try {
    const { data, error } = await supabase.storage
      .from('enquiry-attachments')
      .createSignedUrl(attachment.storage_path, 600);
    if (error || !data) throw error || new Error('No signed URL returned');
    window.open(data.signedUrl, '_blank', 'noopener');
  } catch (err) {
    toast('The file could not be opened securely. ' + (err.message || ''), 'error');
  }
}

async function loadAttachments(enquiryId, container) {
  const { data, error } = await supabase
    .from('enquiry_attachments')
    .select('*')
    .eq('enquiry_id', enquiryId)
    .order('created_at', { ascending: true });
  container.innerHTML = '<h3>Attachments</h3>';
  if (error) {
    container.appendChild(el(`<p class="muted">Attachments could not be loaded: ${escapeHtml(error.message)}</p>`));
    return;
  }
  if (!data || data.length === 0) {
    container.appendChild(el('<p class="muted">No files were attached to this enquiry.</p>'));
    return;
  }
  const list = el('<ul class="panel-list"></ul>');
  data.forEach((a) => {
    const size = a.file_size ? ` (${(a.file_size / (1024 * 1024)).toFixed(2)} MB)` : '';
    const li = el(`<li><span>${escapeHtml(a.file_name)}${size}</span></li>`);
    const btn = el('<button type="button" class="btn btn--outline">Download securely</button>');
    btn.addEventListener('click', () => downloadAttachment(a));
    li.appendChild(btn);
    list.appendChild(li);
  });
  container.appendChild(list);
}

function detailRows(e) {
  const rows = [
    ['Reference', e.reference_number || 'Generated on save'],
    ['Received', fmtDateTime(e.created_at)],
    ['Name', e.full_name],
    ['Email', e.email],
    ['Organisation', e.organisation || 'Not provided'],
    ['Project type', e.project_type],
    ['Script available', e.script_available],
    ['Estimated length', [e.estimated_word_count ? `${e.estimated_word_count} words` : null, e.estimated_duration || null].filter(Boolean).join(' or ') || 'Not provided'],
    ['Intended usage', e.intended_usage],
    ['Preferred delivery', fmtDate(e.preferred_delivery_date)],
    ['Source', e.source],
    ['Last updated', fmtDateTime(e.updated_at)]
  ];
  return `<dl class="detail-list">${rows.map(([k, v]) =>
    `<li><dt>${k}</dt><dd>${escapeHtml(v == null || v === '' ? 'Not provided' : String(v))}</dd></li>`).join('')}</dl>
    <h3>Project description</h3>
    <p>${escapeHtml(e.project_description || 'Not provided')}</p>
    ${e.additional_information ? `<h3>Additional information</h3><p>${escapeHtml(e.additional_information)}</p>` : ''}`;
}

function openEnquiry(e) {
  const body = el('<div></div>');
  body.innerHTML = detailRows(e);

  const attachments = el('<div data-attachments></div>');
  body.appendChild(attachments);
  loadAttachments(e.id, attachments);

  /* Status and notes */
  body.appendChild(el('<h3>Status and internal notes</h3>'));
  const statusRow = el(`<div class="inline-actions">${statusSelectHtml(e.status)}<button type="button" class="btn btn--primary" data-save-status>Update status</button></div>`);
  body.appendChild(statusRow);
  statusRow.querySelector('[data-save-status]').addEventListener('click', async () => {
    const next = statusRow.querySelector('[data-role="status-select"]').value;
    try {
      const { error } = await supabase.from('enquiries').update({ status: next }).eq('id', e.id);
      if (error) throw error;
      e.status = next;
      toast(`Status updated to ${next}.`);
      renderTable();
    } catch (err) {
      toast('The status could not be updated. ' + (err.message || ''), 'error');
    }
  });

  const notesField = el(`<div class="field"><label for="notes-area">Internal notes, never shown to clients</label>
    <textarea id="notes-area" rows="3" placeholder="Notes for the studio only.">${escapeHtml(e.internal_notes || '')}</textarea></div>`);
  const saveNotes = el('<button type="button" class="btn btn--outline" data-save-notes>Save notes</button>');
  body.appendChild(notesField);
  body.appendChild(saveNotes);
  saveNotes.addEventListener('click', async () => {
    try {
      const { error } = await supabase.from('enquiries')
        .update({ internal_notes: notesField.querySelector('textarea').value })
        .eq('id', e.id);
      if (error) throw error;
      e.internal_notes = notesField.querySelector('textarea').value;
      toast('Internal notes saved.');
    } catch (err) {
      toast('Notes could not be saved. ' + (err.message || ''), 'error');
    }
  });

  /* Conversion actions */
  body.appendChild(el('<h3>Convert the enquiry</h3>'));
  const convertWrap = el(`<div class="inline-actions">
    <button type="button" class="btn btn--outline" data-create-client>Create or link client</button>
    <a class="btn btn--outline" href="/admin/quotation-editor?enquiry=${encodeURIComponent(e.id)}" data-draft-quote>Draft quotation</a>
  </div>`);
  body.appendChild(convertWrap);
  const clientMsg = el('<p class="muted" data-client-msg style="margin-top:0.6rem;"></p>');
  body.appendChild(clientMsg);

  let client = null;
  async function ensureClient() {
    clientMsg.textContent = 'Checking for an existing client record.';
    const email = (e.email || '').trim();
    if (email) {
      const { data: existing } = await supabase
        .from('clients')
        .select('*')
        .ilike('email', email)
        .limit(1);
      if (existing && existing.length > 0) {
        client = existing[0];
        clientMsg.textContent = `Linked to the existing client record for ${client.full_name || client.email}.`;
        showProjectForm();
        return;
      }
    }
    const { data: created, error } = await supabase
      .from('clients')
      .insert({
        full_name: e.full_name || '',
        email: email,
        organisation: e.organisation || null,
        notes: `Created from enquiry ${e.reference_number || ''}`,
        client_status: 'lead'
      })
      .select()
      .single();
    if (error) {
      clientMsg.textContent = 'The client record could not be created: ' + error.message;
      return;
    }
    client = created;
    clientMsg.textContent = `Client record created for ${client.full_name || client.email}.`;
    showProjectForm();
  }

  function showProjectForm() {
    const existing = convertWrap.querySelector('[data-project-form]');
    if (existing) return;
    const form = el(`<div data-project-form style="margin-top:1.2rem;">
      <div class="field"><label for="p-name">Project name</label>
        <input type="text" id="p-name" value="${escapeHtml((e.project_type || 'New project') + ' for ' + (e.organisation || e.full_name || 'client'))}"></div>
      <div class="field"><label for="p-fee">Agreed fee in ZAR, optional</label>
        <input type="number" id="p-fee" min="0" step="0.01" placeholder="For example, 4500"></div>
      <div class="field"><label for="p-deadline">Deadline, optional</label>
        <input type="date" id="p-deadline"></div>
      <button type="button" class="btn btn--primary" data-convert>Convert to project</button>
    </div>`);
    convertWrap.appendChild(form);
    form.querySelector('[data-convert]').addEventListener('click', async () => {
      if (!client) {
        clientMsg.textContent = 'Create or link the client record first.';
        return;
      }
      const btn = form.querySelector('[data-convert]');
      btn.disabled = true;
      try {
        const feeRaw = form.querySelector('#p-fee').value;
        const { error } = await supabase.from('projects').insert({
          client_id: client.id,
          enquiry_id: e.id,
          project_name: form.querySelector('#p-name').value.trim() || 'Untitled project',
          project_type: e.project_type || 'Other',
          project_description: e.project_description || '',
          script_details: e.script_available || null,
          usage_scope: e.intended_usage || null,
          agreed_fee: feeRaw === '' ? null : Number(feeRaw),
          deadline: form.querySelector('#p-deadline').value || null,
          project_status: 'Awaiting Quote',
          internal_notes: `Converted from enquiry ${e.reference_number || ''}`
        });
        if (error) throw error;
        await supabase.from('enquiries').update({ status: 'Converted to Project' }).eq('id', e.id);
        toast('The project has been created. Find it under Projects.');
        convertWrap.querySelector('[data-project-form]').remove();
        clientMsg.textContent = 'Converted to a project. The enquiry is now marked accordingly.';
        e.status = 'Converted to Project';
        renderTable();
      } catch (err) {
        toast('Conversion failed. ' + (err.message || ''), 'error');
        btn.disabled = false;
      }
    });
  }

  convertWrap.querySelector('[data-create-client]').addEventListener('click', ensureClient);

  /* Deliberate client email */
  body.appendChild(el('<h3>Email the client</h3>'));
  const emailWrap = el(`<div>
    <div class="field"><label for="email-to">Recipient</label><input type="email" id="email-to" value="${escapeHtml(e.email || '')}"></div>
    <div class="field"><label for="email-msg">Message</label><textarea id="email-msg" rows="3" placeholder="A short, deliberate update to the client."></textarea></div>
    <button type="button" class="btn btn--outline" data-send-email>Send update email</button>
  </div>`);
  body.appendChild(emailWrap);
  emailWrap.querySelector('[data-send-email]').addEventListener('click', async () => {
    const to = emailWrap.querySelector('#email-to').value.trim();
    const message = emailWrap.querySelector('#email-msg').value.trim();
    if (!to || !message) {
      toast('A recipient and a message are needed before sending.', 'error');
      return;
    }
    const btn = emailWrap.querySelector('[data-send-email]');
    btn.disabled = true;
    try {
      await invokeAdminFunction(supabase, 'send-status-email', {
        to,
        subject: `Update on your enquiry ${e.reference_number || ''}`,
        enquiryReference: e.reference_number || null,
        message
      });
      toast('The update email has been sent.');
      emailWrap.querySelector('#email-msg').value = '';
    } catch (err) {
      toast('The email could not be sent. ' + (err.message || ''), 'error');
    }
    btn.disabled = false;
  });

  openDrawer(`Enquiry ${e.reference_number || ''}`, body);
}

async function main() {
  mountShell('enquiries', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  if (!isConfigured()) {
    document.getElementById('enquiries-root').appendChild(setupNote());
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const filter = document.querySelector('[data-status-filter]');
  ENQUIRY_STATUSES.forEach((s) => {
    const opt = el(`<option value="${s}">${s}</option>`);
    filter.appendChild(opt);
  });
  filter.addEventListener('change', () => { statusFilter = filter.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-refresh]').addEventListener('click', refresh);

  await refresh();

  const refParam = new URLSearchParams(window.location.search).get('ref');
  if (refParam) {
    const match = enquiries.find((e) => e.reference_number === refParam);
    if (match) openEnquiry(match);
  }
}

main();
