/* Project management: list, search, filter, create and edit with client and
 * enquiry links, fees, deposits, deadlines and status workflow.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtMoney, badge, toast,
  openDrawer, closeDrawer, emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

const PROJECT_STATUSES = [
  'Awaiting Quote', 'Quote Sent', 'Awaiting Deposit', 'In Production',
  'Awaiting Review', 'Revision Requested', 'Completed', 'Cancelled'
];

let supabase = null;
let projects = [];
let clients = [];
let statusFilter = '';
let searchTerm = '';

function visible() {
  return projects.filter((p) => {
    if (statusFilter && p.project_status !== statusFilter) return false;
    if (!searchTerm) return true;
    return [p.project_name, p.project_reference].join(' ').toLowerCase().includes(searchTerm);
  });
}

function clientName(id) {
  const c = clients.find((x) => x.id === id);
  return c ? (c.full_name || c.email || 'Client') : 'No client linked';
}

function renderTable() {
  const root = document.getElementById('projects-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState('No projects match the current view. Projects are created here or by converting an enquiry.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr><th>Reference</th><th>Project</th><th>Client</th><th>Fee</th><th>Balance</th><th>Deadline</th><th>Status</th></tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((p) => {
    const balance = (Number(p.agreed_fee) || 0) - (Number(p.deposit_amount) || 0);
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open project ${escapeHtml(p.project_name || '')}">
      <td class="mono">${escapeHtml(p.project_reference || 'Pending')}</td>
      <td>${escapeHtml(p.project_name || '')}</td>
      <td>${escapeHtml(clientName(p.client_id))}</td>
      <td class="mono">${fmtMoney(p.agreed_fee)}</td>
      <td class="mono">${fmtMoney(p.agreed_fee == null ? null : balance)}</td>
      <td class="mono">${fmtDate(p.deadline)}</td>
      <td>${badge(p.project_status)}</td></tr>`);
    const open = () => openProject(p);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

function formHtml(p, clientOptions, enquiryOptions) {
  const opt = (v, label, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  return `
    <div class="field"><label for="pj-name">Project name</label>
      <input type="text" id="pj-name" value="${escapeHtml(p.project_name || '')}"></div>
    <div class="field"><label for="pj-client">Client</label>
      <select id="pj-client"><option value="">No client linked</option>
      ${clientOptions.map((c) => opt(c.id, `${c.full_name || ''} ${c.email ? '(' + c.email + ')' : ''}`, c.id === p.client_id)).join('')}
      </select></div>
    <div class="field"><label for="pj-enquiry">Originating enquiry</label>
      <select id="pj-enquiry"><option value="">None</option>
      ${enquiryOptions.map((e) => opt(e.id, `${e.reference_number || ''} ${e.full_name || ''}`, e.id === p.enquiry_id)).join('')}
      </select></div>
    <div class="field"><label for="pj-type">Project type</label>
      <input type="text" id="pj-type" value="${escapeHtml(p.project_type || '')}"></div>
    <div class="field"><label for="pj-desc">Project description</label>
      <textarea id="pj-desc" rows="3">${escapeHtml(p.project_description || '')}</textarea></div>
    <div class="field"><label for="pj-script">Script details</label>
      <textarea id="pj-script" rows="2">${escapeHtml(p.script_details || '')}</textarea></div>
    <div class="field"><label for="pj-usage">Usage scope</label>
      <input type="text" id="pj-usage" value="${escapeHtml(p.usage_scope || '')}"></div>
    <div class="field"><label for="pj-fee">Agreed fee in ZAR</label>
      <input type="number" id="pj-fee" min="0" step="0.01" value="${p.agreed_fee == null ? '' : p.agreed_fee}"></div>
    <div class="field"><label for="pj-deposit">Deposit amount in ZAR</label>
      <input type="number" id="pj-deposit" min="0" step="0.01" value="${p.deposit_amount == null ? '' : p.deposit_amount}"></div>
    <div class="field"><label for="pj-status">Project status</label>
      <select id="pj-status">${PROJECT_STATUSES.map((s) => opt(s, s, s === p.project_status)).join('')}</select></div>
    <div class="field"><label for="pj-deadline">Deadline</label>
      <input type="date" id="pj-deadline" value="${p.deadline || ''}"></div>
    <div class="field"><label for="pj-notes">Internal notes</label>
      <textarea id="pj-notes" rows="2">${escapeHtml(p.internal_notes || '')}</textarea></div>`;
}

function collectForm(p, body) {
  const val = (sel) => body.querySelector(sel).value.trim();
  const numOrNull = (sel) => {
    const v = val(sel);
    return v === '' ? null : Number(v);
  };
  return {
    project_name: val('#pj-name') || 'Untitled project',
    client_id: val('#pj-client') || null,
    enquiry_id: val('#pj-enquiry') || null,
    project_type: val('#pj-type') || null,
    project_description: val('#pj-desc') || null,
    script_details: val('#pj-script') || null,
    usage_scope: val('#pj-usage') || null,
    agreed_fee: numOrNull('#pj-fee'),
    deposit_amount: numOrNull('#pj-deposit'),
    project_status: val('#pj-status') || 'Awaiting Quote',
    deadline: val('#pj-deadline') || null,
    internal_notes: val('#pj-notes') || null
  };
}

async function openProject(p) {
  const body = el('<div></div>');
  body.innerHTML = formHtml(p, clients, p._enquiryOptions || []) + `
    <div class="inline-actions" style="margin-top:1.2rem;">
      <button type="button" class="btn btn--primary" data-save>Save changes</button>
    </div>
    <h3>Related enquiry and deliverables</h3>
    <div data-related><p class="muted">Loading related records.</p></div>`;

  body.querySelector('[data-save]').addEventListener('click', async () => {
    try {
      const payload = collectForm(p, body);
      const { data, error } = await supabase.from('projects').update(payload).eq('id', p.id).select().single();
      if (error) throw error;
      Object.assign(p, data);
      toast('Project saved. The balance recalculates automatically.');
      renderTable();
    } catch (err) {
      toast('The project could not be saved. ' + (err.message || ''), 'error');
    }
  });

  const related = body.querySelector('[data-related]');
  if (p.enquiry_id) {
    const { data: eq } = await supabase.from('enquiries').select('*').eq('id', p.enquiry_id).single();
    if (eq) {
      related.appendChild(el(`<p><span class="mono">${escapeHtml(eq.reference_number || '')}</span> ${escapeHtml(eq.full_name || '')} ${badge(eq.status)}</p>`));
    }
  } else {
    related.appendChild(el('<p class="muted">No originating enquiry is linked to this project.</p>'));
  }
  const { data: deliverables, error } = await supabase
    .from('deliverables')
    .select('*')
    .eq('project_id', p.id)
    .order('created_at', { ascending: false });
  if (error) {
    related.appendChild(el('<p class="muted">Deliverables could not be loaded.</p>'));
  } else if (!deliverables || deliverables.length === 0) {
    related.appendChild(el('<p class="muted">No deliverables recorded yet. Final files can be registered here as they are produced.</p>'));
  } else {
    const ul = el('<ul class="panel-list"></ul>');
    deliverables.forEach((d) => {
      const li = el(`<li><span>${escapeHtml(d.file_name)} <span class="muted">${fmtDate(d.created_at)}</span></span></li>`);
      const btn = el('<button type="button" class="btn btn--outline">Open securely</button>');
      btn.addEventListener('click', async () => {
        try {
          const { data, error } = await supabase.storage
            .from('project-deliverables')
            .createSignedUrl(d.storage_path, 600);
          if (error || !data) throw error || new Error('No signed URL');
          window.open(data.signedUrl, '_blank', 'noopener');
        } catch (err) {
          toast('The file could not be opened. ' + (err.message || ''), 'error');
        }
      });
      li.appendChild(btn);
      ul.appendChild(li);
    });
    related.appendChild(ul);
  }

  openDrawer(p.project_name || 'Project', body);
}

function openNewProjectForm() {
  const body = el('<div></div>');
  body.innerHTML = formHtml({}, clients, []) + `
    <button type="button" class="btn btn--primary" data-create style="margin-top:1.2rem;">Create project</button>
    <p class="field-hint" style="margin-top:0.8rem;">Projects converted from enquiries already carry their client and enquiry links.</p>`;
  body.querySelector('[data-create]').addEventListener('click', async () => {
    try {
      const payload = collectForm({}, body);
      const { data, error } = await supabase.from('projects').insert(payload).select().single();
      if (error) throw error;
      projects.unshift(data);
      toast('Project created.');
      renderTable();
      closeDrawer();
    } catch (err) {
      toast('The project could not be created. ' + (err.message || ''), 'error');
    }
  });
  openDrawer('New project', body);
}

async function load() {
  const [pRes, cRes] = await Promise.all([
    supabase.from('projects').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('clients').select('*').order('created_at', { ascending: false }).limit(500)
  ]);
  if (!pRes.error) projects = pRes.data || [];
  if (!cRes.error) clients = cRes.data || [];
}

async function main() {
  mountShell('projects', import('/assets/js/supabase.js').then((m) => m.getSupabase()));
  if (!isConfigured()) {
    document.getElementById('projects-root').appendChild(setupNote());
    document.querySelector('[data-new-project]').disabled = true;
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }
  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const filter = document.querySelector('[data-status-filter]');
  PROJECT_STATUSES.forEach((s) => filter.appendChild(el(`<option value="${s}">${s}</option>`)));
  filter.addEventListener('change', () => { statusFilter = filter.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-new-project]').addEventListener('click', openNewProjectForm);
  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    await load();
    renderTable();
  });

  await load();
  renderTable();

  const refParam = new URLSearchParams(window.location.search).get('ref');
  if (refParam) {
    const match = projects.find((p) => p.project_reference === refParam);
    if (match) openProject(match);
  }
}

main();
