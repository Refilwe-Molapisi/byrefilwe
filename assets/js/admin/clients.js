/* Client management: list, search, create and edit, and a view of each
 * client's related enquiries and projects.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, badge, toast,
  openDrawer, emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

const CLIENT_STATUSES = ['lead', 'active', 'inactive'];

let supabase = null;
let clients = [];
let searchTerm = '';

function visible() {
  if (!searchTerm) return clients;
  return clients.filter((c) => [c.full_name, c.email, c.organisation].join(' ').toLowerCase().includes(searchTerm));
}

function renderTable() {
  const root = document.getElementById('clients-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState(searchTerm
      ? 'No clients match the current search.'
      : 'No clients yet. Clients are created here or from an enquiry when a relationship is established.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr><th>Name</th><th>Email</th><th>Organisation</th><th>Telephone</th><th>Status</th><th>Since</th></tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((c) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Open client ${escapeHtml(c.full_name || '')}">
      <td>${escapeHtml(c.full_name || 'Unnamed')}</td>
      <td>${escapeHtml(c.email || '')}</td>
      <td>${escapeHtml(c.organisation || '')}</td>
      <td class="mono">${escapeHtml(c.telephone || '')}</td>
      <td>${badge(c.client_status)}</td>
      <td class="mono">${fmtDate(c.created_at)}</td></tr>`);
    const open = () => openClient(c);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

async function openClient(c) {
  const body = el('<div></div>');
  body.innerHTML = `
    <div class="field"><label for="cl-name">Full name</label><input type="text" id="cl-name" value="${escapeHtml(c.full_name || '')}"></div>
    <div class="field"><label for="cl-email">Email</label><input type="email" id="cl-email" value="${escapeHtml(c.email || '')}"></div>
    <div class="field"><label for="cl-org">Organisation</label><input type="text" id="cl-org" value="${escapeHtml(c.organisation || '')}"></div>
    <div class="field"><label for="cl-tel">Telephone</label><input type="text" id="cl-tel" value="${escapeHtml(c.telephone || '')}"></div>
    <div class="field"><label for="cl-status">Client status</label><select id="cl-status">
      ${CLIENT_STATUSES.map((s) => `<option value="${s}" ${s === (c.client_status || 'lead') ? 'selected' : ''}>${s}</option>`).join('')}
    </select></div>
    <div class="field"><label for="cl-notes">Notes</label><textarea id="cl-notes" rows="3">${escapeHtml(c.notes || '')}</textarea></div>
    <div class="inline-actions" style="margin-top:1.2rem;">
      <button type="button" class="btn btn--primary" data-save>Save changes</button>
    </div>
    <h3>History</h3>
    <div data-history><p class="muted">Loading history.</p></div>`;

  body.querySelector('[data-save]').addEventListener('click', async () => {
    try {
      const { error } = await supabase.from('clients').update({
        full_name: body.querySelector('#cl-name').value.trim(),
        email: body.querySelector('#cl-email').value.trim(),
        organisation: body.querySelector('#cl-org').value.trim() || null,
        telephone: body.querySelector('#cl-tel').value.trim() || null,
        client_status: body.querySelector('#cl-status').value,
        notes: body.querySelector('#cl-notes').value
      }).eq('id', c.id);
      if (error) throw error;
      Object.assign(c, {
        full_name: body.querySelector('#cl-name').value.trim(),
        email: body.querySelector('#cl-email').value.trim(),
        organisation: body.querySelector('#cl-org').value.trim() || null,
        telephone: body.querySelector('#cl-tel').value.trim() || null,
        client_status: body.querySelector('#cl-status').value,
        notes: body.querySelector('#cl-notes').value
      });
      toast('Client details saved.');
      renderTable();
    } catch (err) {
      toast('Changes could not be saved. ' + (err.message || ''), 'error');
    }
  });

  const historyEl = body.querySelector('[data-history]');
  const [{ data: projects, error: pError }, { data: enquiries, error: eError }] = await Promise.all([
    supabase.from('projects').select('*').eq('client_id', c.id).order('created_at', { ascending: false }),
    supabase.from('enquiries').select('*').ilike('email', c.email || '').order('created_at', { ascending: false }).limit(20)
  ]);
  historyEl.innerHTML = '';
  if (pError || eError) {
    historyEl.appendChild(el('<p class="muted">History could not be loaded.</p>'));
  } else {
    historyEl.appendChild(el('<h4>Projects</h4>'));
    if (!projects || projects.length === 0) {
      historyEl.appendChild(el('<p class="muted">No projects for this client yet.</p>'));
    } else {
      const ul = el('<ul class="panel-list"></ul>');
      projects.forEach((p) => {
        ul.appendChild(el(`<li><span>${escapeHtml(p.project_name)} <span class="muted">${escapeHtml(p.project_reference || '')}</span></span>${badge(p.project_status)}</li>`));
      });
      historyEl.appendChild(ul);
    }
    historyEl.appendChild(el('<h4>Enquiries</h4>'));
    if (!enquiries || enquiries.length === 0) {
      historyEl.appendChild(el('<p class="muted">No enquiries found for this email address.</p>'));
    } else {
      const ul = el('<ul class="panel-list"></ul>');
      enquiries.forEach((e) => {
        ul.appendChild(el(`<li><span>${escapeHtml(e.reference_number || 'Enquiry')} <span class="muted">${fmtDate(e.created_at)}</span></span>${badge(e.status)}</li>`));
      });
      historyEl.appendChild(ul);
    }
  }

  openDrawer(c.full_name || 'Client', body);
}

function openNewClientForm() {
  const body = el(`<div>
    <div class="field"><label for="nc-name">Full name</label><input type="text" id="nc-name"></div>
    <div class="field"><label for="nc-email">Email</label><input type="email" id="nc-email"></div>
    <div class="field"><label for="nc-org">Organisation</label><input type="text" id="nc-org"></div>
    <div class="field"><label for="nc-tel">Telephone</label><input type="text" id="nc-tel"></div>
    <div class="field"><label for="nc-notes">Notes</label><textarea id="nc-notes" rows="3"></textarea></div>
    <p class="field-hint">A client with the same email address will not be created twice.</p>
    <button type="button" class="btn btn--primary" data-create style="margin-top:1.2rem;">Create client</button>
  </div>`);
  body.querySelector('[data-create]').addEventListener('click', async () => {
    const email = body.querySelector('#nc-email').value.trim();
    const name = body.querySelector('#nc-name').value.trim();
    if (!name || !email) {
      toast('A name and an email address are required.', 'error');
      return;
    }
    try {
      const { data: existing } = await supabase.from('clients').select('id').ilike('email', email).limit(1);
      if (existing && existing.length > 0) {
        toast('A client with that email address already exists.', 'error');
        return;
      }
      const { data: created, error } = await supabase.from('clients').insert({
        full_name: name,
        email,
        organisation: body.querySelector('#nc-org').value.trim() || null,
        telephone: body.querySelector('#nc-tel').value.trim() || null,
        notes: body.querySelector('#nc-notes').value || null,
        client_status: 'active'
      }).select().single();
      if (error) throw error;
      clients.unshift(created);
      toast('Client created.');
      renderTable();
      closeDrawer();
    } catch (err) {
      toast('The client could not be created. ' + (err.message || ''), 'error');
    }
  });
  openDrawer('New client', body);
}

async function main() {
  mountShell('clients', import('/assets/js/supabase.js').then((m) => m.getSupabase()));
  if (!isConfigured()) {
    document.getElementById('clients-root').appendChild(setupNote());
    document.querySelector('[data-new-client]').disabled = true;
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }
  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  document.querySelector('[data-new-client]').addEventListener('click', openNewClientForm);
  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    await load();
    renderTable();
  });
  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  await load();
  renderTable();
}

async function load() {
  const { data, error } = await supabase
    .from('clients')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (!error) clients = data || [];
}

main();
