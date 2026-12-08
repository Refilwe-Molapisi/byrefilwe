/* Shop product management: add, edit, publish and delete audio products.
 * Storage conventions:
 *   preview audio  -> portfolio-audio bucket, folder public/shop/ (streams
 *                     publicly once uploaded there, like the portfolio)
 *   audio master   -> project-deliverables bucket, folder shop/ (private;
 *                     customers only ever receive short signed URLs)
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, fmtMoney, toast,
  openDrawer, closeDrawer, emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured } from '/assets/js/supabase.js';

let supabase = null;
let products = [];
let categories = [];

const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];
const MASTER_MAX_MB = 80;
const PREVIEW_MAX_MB = 25;
const STATES = ['Draft', 'Published', 'Unpublished', 'Archived'];

const STATE_CLASS = {
  'Draft': 'badge--grey',
  'Published': 'badge--slate',
  'Unpublished': 'badge--gold',
  'Archived': 'badge--grey'
};

function stateBadge(state) {
  return `<span class="badge ${STATE_CLASS[state] || ''}">${escapeHtml(state || 'Draft')}</span>`;
}

function slugify(text) {
  return String(text || '').toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'product';
}

function categoryName(id) {
  const c = categories.find((x) => x.id === id);
  return c ? c.name : 'Uncategorised';
}

function visible() {
  const term = searchTerm.trim().toLowerCase();
  return products.filter((p) => {
    if (statusFilter && p.publication_status !== statusFilter) return false;
    if (!term) return true;
    return [p.product_name, p.slug].join(' ').toLowerCase().includes(term);
  });
}

let searchTerm = '';
let statusFilter = '';

function renderTable() {
  const root = document.getElementById('products-root');
  const rows = visible();
  root.innerHTML = '';
  if (rows.length === 0) {
    root.appendChild(emptyState(searchTerm || statusFilter
      ? 'No products match the current search and filter.'
      : 'No products yet. Add the first product with the New product button.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr><th>Product</th><th>Category</th><th>Base price</th><th>State</th><th>Updated</th></tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  rows.forEach((p) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Edit product ${escapeHtml(p.product_name)}">
      <td>${escapeHtml(p.product_name)} ${p.featured ? '<span class="badge badge--gold">Featured</span>' : ''}</td>
      <td>${escapeHtml(categoryName(p.category_id))}</td>
      <td class="mono">${fmtMoney(p.price)}</td>
      <td>${stateBadge(p.publication_status)}</td>
      <td class="mono">${fmtDate(p.updated_at)}</td></tr>`);
    const open = () => openProduct(p);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

function checkAudioFile(file, maxMb) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!AUDIO_EXT.includes(ext)) {
    return `"${file.name}" is not a supported audio type. Allowed: ${AUDIO_EXT.join(', ')}.`;
  }
  if (file.size > maxMb * 1024 * 1024) {
    return `"${file.name}" is larger than ${maxMb} MB.`;
  }
  return '';
}

function fileHint(labelText, currentPath) {
  return `
    <div class="field"><label>${labelText}</label>
      <input type="file" accept="${AUDIO_EXT.map((e) => '.' + e).join(',')}">
      <p class="field-hint" data-hint>${currentPath ? 'Current file: ' + escapeHtml(currentPath) : 'No file stored yet.'}</p></div>`;
}

function openProduct(p) {
  const isNew = !p.id;
  const body = el('<div></div>');
  body.innerHTML = `
    <div class="field"><label for="prd-name">Product name</label>
      <input type="text" id="prd-name" value="${escapeHtml(p.product_name || '')}"></div>
    <div class="field"><label for="prd-slug">Slug, used for storage paths</label>
      <input type="text" id="prd-slug" value="${escapeHtml(p.slug || '')}"></div>
    <div class="field"><label for="prd-cat">Category</label>
      <select id="prd-cat"><option value="">No category</option>${categories.map((c) =>
        `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="prd-short">Short description shown on the product card</label>
      <textarea id="prd-short" rows="2">${escapeHtml(p.short_description || '')}</textarea></div>
    <div class="field"><label for="prd-full">Full description</label>
      <textarea id="prd-full" rows="4">${escapeHtml(p.full_description || '')}</textarea></div>
    <div class="field"><label for="prd-price">Base price in ZAR, before the licence tier addition</label>
      <input type="number" id="prd-price" min="0" step="0.01" value="${p.price == null ? '' : p.price}"></div>
    <div class="field"><label for="prd-order">Display order</label>
      <input type="number" id="prd-order" value="${p.display_order == null ? 0 : p.display_order}"></div>
    <div class="field"><label for="prd-state">Publication state</label>
      <select id="prd-state">${STATES.map((s) =>
        `<option value="${s}" ${s === (p.publication_status || 'Draft') ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field checkbox-row">
      <input type="checkbox" id="prd-featured" ${p.featured ? 'checked' : ''}>
      <label for="prd-featured">Featured product</label>
    </div>
    ${fileHint('Preview track, streamed on the public shop page' + (isNew ? ' (optional)' : ' (leave empty to keep the current one)'), p.preview_audio_path)}
    ${fileHint('Audio master, delivered to buyers through signed URLs' + (isNew ? ' (required)' : ' (leave empty to keep the current one)'), p.product_file_path)}
    <button type="button" class="btn btn--primary" data-save style="margin-top:1rem;">${isNew ? 'Add product' : 'Save changes'}</button>
    ${!isNew ? '<button type="button" class="btn btn--outline" data-delete style="margin-top:0.8rem;">Delete product</button>' : ''}`;

  const fileInputs = body.querySelectorAll('input[type="file"]');
  fileInputs.forEach((input, idx) => {
    const hint = input.parentElement.querySelector('[data-hint]');
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const problem = checkAudioFile(file, idx === 0 ? PREVIEW_MAX_MB : MASTER_MAX_MB);
      if (problem) {
        hint.textContent = problem;
        input.value = '';
      } else {
        hint.textContent = `Selected: ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB).`;
      }
    });
  });

  body.querySelector('[data-save]').addEventListener('click', async () => {
    const btn = body.querySelector('[data-save]');
    btn.disabled = true;
    try {
      const name = body.querySelector('#prd-name').value.trim();
      if (!name) throw new Error('A product name is required.');
      const slug = slugify(body.querySelector('#prd-slug').value.trim() || name);
      const price = Number(body.querySelector('#prd-price').value);
      if (isNaN(price) || price < 0) throw new Error('A base price of zero or more is required.');
      const state = body.querySelector('#prd-state').value;
      const categoryId = body.querySelector('#prd-cat').value || null;
      const featured = body.querySelector('#prd-featured').checked;
      const displayOrder = Number(body.querySelector('#prd-order').value) || 0;
      const shortDescription = body.querySelector('#prd-short').value.trim();
      const fullDescription = body.querySelector('#prd-full').value.trim();

      const [previewInput, masterInput] = fileInputs;
      let previewPath = p.preview_audio_path || null;
      let masterPath = p.product_file_path || null;

      const previewFile = previewInput.files && previewInput.files[0];
      if (previewFile) {
        const ext = (previewFile.name.split('.').pop() || '').toLowerCase();
        const path = `public/shop/${slug}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('portfolio-audio')
          .upload(path, previewFile, { contentType: previewFile.type || `audio/${ext}`, upsert: false });
        if (upErr) throw new Error('Preview upload failed: ' + upErr.message);
        if (previewPath && previewPath !== path) {
          await supabase.storage.from('portfolio-audio').remove([previewPath]).catch(() => {});
        }
        previewPath = path;
      }

      const masterFile = masterInput.files && masterInput.files[0];
      if (masterFile) {
        const ext = (masterFile.name.split('.').pop() || '').toLowerCase();
        const path = `shop/${slug}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('project-deliverables')
          .upload(path, masterFile, { contentType: masterFile.type || `audio/${ext}`, upsert: false });
        if (upErr) throw new Error('Master upload failed: ' + upErr.message);
        if (masterPath && masterPath !== path) {
          await supabase.storage.from('project-deliverables').remove([masterPath]).catch(() => {});
        }
        masterPath = path;
      }
      if (isNew && !masterPath) throw new Error('An audio master file is required for a new product: buyers download it after payment.');

      const record = {
        product_name: name,
        slug,
        category_id: categoryId,
        short_description: shortDescription || null,
        full_description: fullDescription || null,
        price,
        currency: p.currency || 'ZAR',
        publication_status: state,
        featured,
        display_order: displayOrder,
        preview_audio_path: previewPath,
        product_file_path: masterPath
      };

      if (isNew) {
        const { data, error } = await supabase.from('audio_products').insert(record).select().single();
        if (error) throw error;
        products.unshift(data);
        toast('The product has been added.');
      } else {
        const { data, error } = await supabase.from('audio_products').update(record).eq('id', p.id).select().single();
        if (error) throw error;
        Object.assign(p, data);
        toast('The product has been saved.');
      }
      renderTable();
      closeDrawer();
    } catch (err) {
      toast(err.message || 'The product could not be saved.', 'error');
      btn.disabled = false;
    }
  });

  if (!isNew) {
    body.querySelector('[data-delete]').addEventListener('click', async () => {
      if (!window.confirm('Delete this product and its stored files? Products that appear in orders cannot be deleted; archive those instead.')) return;
      try {
        if (p.preview_audio_path) {
          await supabase.storage.from('portfolio-audio').remove([p.preview_audio_path]).catch(() => {});
        }
        if (p.product_file_path) {
          await supabase.storage.from('project-deliverables').remove([p.product_file_path]).catch(() => {});
        }
        const { error } = await supabase.from('audio_products').delete().eq('id', p.id);
        if (error) {
          if (/foreign key|violates/i.test(error.message)) {
            throw new Error('This product appears in existing orders, so it cannot be deleted. Set its state to Archived instead.');
          }
          throw error;
        }
        products = products.filter((x) => x.id !== p.id);
        toast('The product has been deleted.');
        renderTable();
        closeDrawer();
      } catch (err) {
        toast(err.message || 'Deletion failed.', 'error');
      }
    });
  }

  openDrawer(isNew ? 'New product' : p.product_name || 'Product', body);
}

async function load() {
  const [pRes, cRes] = await Promise.all([
    supabase.from('audio_products').select('*').order('display_order', { ascending: true }).limit(300),
    supabase.from('portfolio_categories').select('*').order('display_order', { ascending: true })
  ]);
  if (pRes.error) throw pRes.error;
  products = pRes.data || [];
  categories = cRes.error ? [] : (cRes.data || []);
}

async function main() {
  mountShell('products', import('/assets/js/supabase.js').then((m) => m.getSupabase()));

  if (!isConfigured()) {
    document.getElementById('products-root').appendChild(setupNote());
    document.querySelector('[data-new-product]').disabled = true;
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }

  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  const filter = document.querySelector('[data-status-filter]');
  STATES.forEach((s) => filter.appendChild(el(`<option value="${s}">${s}</option>`)));
  filter.addEventListener('change', () => { statusFilter = filter.value; renderTable(); });

  const search = document.querySelector('[data-search]');
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderTable(); });

  document.querySelector('[data-new-product]').addEventListener('click', () => openProduct({}));
  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    try {
      await load();
      renderTable();
    } catch (err) {
      toast('Products could not be refreshed. ' + (err.message || ''), 'error');
    }
  });

  try {
    await load();
    if (products.length === 0 && categories.length === 0) {
      document.getElementById('products-root').appendChild(el(
        '<div class="note-strip"><strong>No categories found.</strong> Run the seed migration (004_seed.sql) so the categories exist before adding products.</div>'
      ));
    }
    renderTable();
  } catch (err) {
    document.getElementById('products-root').appendChild(el(
      `<div class="note-strip"><strong>Products could not be loaded.</strong> ${escapeHtml(err.message)} If this mentions a missing table, run the 007_audio_commerce.sql migration first.</div>`
    ));
  }
}

main();
