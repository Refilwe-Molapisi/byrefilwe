/* Quotation preview: renders the current editor draft (session storage) or a
 * saved quotation (by id) as the branded document, with PDF download and
 * browser printing.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import { mountShell, el, setupNote, escapeHtml } from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';
import { renderQuotationHtml, downloadQuotationPdf, formatMoney } from '/assets/js/quotation-document.js';

const S = window.REFILWE_STUDIO || {};
const root = document.getElementById('preview-root');
const params = new URLSearchParams(window.location.search);

function readDraft() {
  try {
    const raw = sessionStorage.getItem('refilweQuotationDraft');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.quotation) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

async function fetchSaved(id, supabase) {
  const { data: quotation, error } = await supabase.from('quotations').select('*').eq('id', id).single();
  if (error || !quotation) return null;
  const { data: items } = await supabase
    .from('quotation_line_items')
    .select('*')
    .eq('quotation_id', id)
    .order('display_order');
  let client = null;
  if (quotation.client_id) {
    const { data: c } = await supabase
      .from('clients')
      .select('full_name, email, organisation')
      .eq('id', quotation.client_id)
      .single();
    client = c ? { name: c.full_name || c.organisation || 'Client', organisation: c.organisation, email: c.email } : null;
  }
  return { quotation, items: items || [], client };
}

function render({ quotation, items, client }) {
  const secureUrl = location.origin + '/quote/' + (quotation.public_token || 'preview');
  root.innerHTML = renderQuotationHtml({
    quotation,
    items,
    settings: S,
    client,
    secureUrl
  });
  document.querySelector('[data-preview-note]').textContent =
    quotation.quotation_reference
      ? `Previewing ${quotation.quotation_reference}. The PDF matches this document.`
      : 'Previewing an unsaved draft. Save it in the editor to email or store it.';
  document.querySelector('[data-download]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await downloadQuotationPdf({ quotation, items, settings: S, client, secureUrl });
    } catch (err) {
      toastError(err.message || 'The PDF could not be generated.');
    }
    btn.disabled = false;
  });
  document.querySelector('[data-print]').addEventListener('click', () => window.print());
}

function toastError(message) {
  const note = document.querySelector('[data-preview-note]');
  note.textContent = message;
  note.style.color = 'var(--boysenberry)';
}

async function main() {
  mountShell('quotations', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  const back = document.querySelector('[data-back]');
  back.href = params.get('id')
    ? `/admin/quotation-editor?id=${encodeURIComponent(params.get('id'))}`
    : '/admin/quotation-editor';

  const draft = readDraft();
  if (draft && (!params.get('id') || !isConfigured())) {
    render(draft);
    return;
  }

  const id = params.get('id') || (draft && draft.quotation && draft.quotation.id);
  if (!isConfigured()) {
    root.appendChild(setupNote());
    return;
  }

  const { supabase } = await requireAdmin();
  if (!supabase) return;

  if (!id) {
    root.appendChild(el('<div class="note-strip"><strong>Nothing to preview yet.</strong> Open the quotation editor, add line items and choose Preview document.</div>'));
    return;
  }

  const saved = await fetchSaved(id, supabase);
  if (!saved) {
    root.appendChild(el(`<div class="note-strip"><strong>Quotation not found.</strong> ${escapeHtml('The record may have been deleted.')}</div>`));
    return;
  }
  render(saved);
}

main();
