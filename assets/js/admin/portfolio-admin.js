/* Portfolio management: add, edit, publish, unpublish, replace and delete
 * audio samples. Published samples stream from the public folder of the
 * portfolio-audio bucket; drafts stay private.
 */
import { requireAdmin } from '/assets/js/admin/auth.js';
import {
  mountShell, el, fmtDate, badge, toast,
  openDrawer, closeDrawer, emptyState, setupNote, escapeHtml
} from '/assets/js/admin/admin-ui.js';
import { isConfigured, publicAudioUrl } from '/assets/js/supabase.js';

let supabase = null;
let samples = [];
let categories = [];

const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

function slugify(text) {
  return String(text || '').toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'sample';
}

function categoryName(id) {
  const c = categories.find((x) => x.id === id);
  return c ? c.name : 'Uncategorised';
}

function renderTable() {
  const root = document.getElementById('portfolio-root');
  root.innerHTML = '';
  if (samples.length === 0) {
    root.appendChild(emptyState('No audio samples yet. Add the first recording with the New sample button.'));
    return;
  }
  const wrap = el(`<div class="table-wrap"><table class="admin-table">
    <thead><tr><th>Title</th><th>Category</th><th>Order</th><th>Duration</th><th>State</th><th>Updated</th></tr></thead>
    <tbody data-rows></tbody></table></div>`);
  const tbody = wrap.querySelector('[data-rows]');
  samples.forEach((s) => {
    const tr = el(`<tr tabindex="0" role="button" aria-label="Edit sample ${escapeHtml(s.title)}">
      <td>${escapeHtml(s.title)} ${s.featured ? '<span class="badge badge--gold">Featured</span>' : ''}</td>
      <td>${escapeHtml(categoryName(s.category_id))}</td>
      <td class="mono">${s.display_order == null ? '' : s.display_order}</td>
      <td class="mono">${s.duration_seconds ? s.duration_seconds + 's' : ''}</td>
      <td>${s.published ? badge('Published') : badge('Draft')}</td>
      <td class="mono">${fmtDate(s.updated_at)}</td></tr>`);
    const open = () => openSample(s);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    tbody.appendChild(tr);
  });
  root.appendChild(wrap);
}

function readDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', () => {
      URL.revokeObjectURL(url);
      resolve(Math.round(audio.duration) || null);
    });
    audio.addEventListener('error', () => {
      URL.revokeObjectURL(url);
      resolve(null);
    });
    audio.src = url;
  });
}

function openSample(s) {
  const isNew = !s.id;
  const body = el('<div></div>');
  body.innerHTML = `
    <div class="field"><label for="smp-title">Title</label>
      <input type="text" id="smp-title" value="${escapeHtml(s.title || '')}"></div>
    <div class="field"><label for="smp-slug">Slug, used in the database record</label>
      <input type="text" id="smp-slug" value="${escapeHtml(s.slug || '')}"></div>
    <div class="field"><label for="smp-cat">Category</label>
      <select id="smp-cat">${categories.map((c) =>
        `<option value="${c.id}" ${c.id === s.category_id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="smp-desc">Description shown under the sample</label>
      <textarea id="smp-desc" rows="3">${escapeHtml(s.description || '')}</textarea></div>
    <div class="field"><label for="smp-order">Display order</label>
      <input type="number" id="smp-order" value="${s.display_order == null ? 0 : s.display_order}"></div>
    <div class="field checkbox-row">
      <input type="checkbox" id="smp-featured" ${s.featured ? 'checked' : ''}>
      <label for="smp-featured">Featured sample</label>
    </div>
    <div class="field checkbox-row">
      <input type="checkbox" id="smp-published" ${s.published ? 'checked' : ''}>
      <label for="smp-published">Published, visible on the public portfolio</label>
    </div>
    <div class="field"><label for="smp-file">Audio file ${isNew ? '(required)' : '(leave empty to keep the current recording)'}</label>
      <input type="file" id="smp-file" accept="${AUDIO_EXT.map((e) => '.' + e).join(',')}">
      <p class="field-hint" data-file-info>${s.audio_storage_path ? 'Current file: ' + escapeHtml(s.audio_storage_path) : 'No file stored yet.'}</p></div>
    <button type="button" class="btn btn--primary" data-save style="margin-top:1rem;">${isNew ? 'Add sample' : 'Save changes'}</button>
    ${!isNew ? '<button type="button" class="btn btn--outline" data-delete style="margin-top:0.8rem;">Delete sample and file</button>' : ''}`;

  const fileInput = body.querySelector('#smp-file');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    const info = body.querySelector('[data-file-info]');
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!AUDIO_EXT.includes(ext)) {
      info.textContent = `"${file.name}" is not a supported audio type. Allowed: ${AUDIO_EXT.join(', ')}.`;
      fileInput.value = '';
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      info.textContent = `"${file.name}" is larger than 25 MB. Compress the file to MP3 or M4A first.`;
      fileInput.value = '';
      return;
    }
    const dur = await readDuration(file);
    info.textContent = `Selected: ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB${dur ? ', about ' + dur + ' seconds' : ''}). The duration is saved automatically.`;
    info.dataset.duration = dur || '';
  });

  body.querySelector('[data-save]').addEventListener('click', async () => {
    const btn = body.querySelector('[data-save]');
    btn.disabled = true;
    try {
      const title = body.querySelector('#smp-title').value.trim();
      if (!title) throw new Error('A title is required.');
      const slug = slugify(body.querySelector('#smp-slug').value.trim() || title);
      const categoryId = body.querySelector('#smp-cat').value;
      const published = body.querySelector('#smp-published').checked;
      const featured = body.querySelector('#smp-featured').checked;
      const displayOrder = Number(body.querySelector('#smp-order').value) || 0;
      const description = body.querySelector('#smp-desc').value.trim();
      const file = fileInput.files && fileInput.files[0];
      let storagePath = s.audio_storage_path || null;
      let duration = s.duration_seconds || null;

      if (isNew && !file) throw new Error('An audio file is required for a new sample.');

      if (file) {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        const folder = published ? 'public' : 'drafts';
        const path = `${folder}/${slug}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('portfolio-audio')
          .upload(path, file, { contentType: file.type || `audio/${ext}`, upsert: false });
        if (upErr) throw new Error('Upload failed: ' + upErr.message);
        /* remove any previous file that belonged to a different publish state */
        if (storagePath && storagePath !== path) {
          await supabase.storage.from('portfolio-audio').remove([storagePath]);
        }
        storagePath = path;
        duration = body.querySelector('[data-file-info]').dataset.duration
          ? Number(body.querySelector('[data-file-info]').dataset.duration)
          : await readDuration(file);
      } else if (s.audio_storage_path && (s.published !== published)) {
        /* publish state changed without a new file: move between folders */
        const current = s.audio_storage_path;
        const fileName = current.split('/').pop();
        const target = `${published ? 'public' : 'drafts'}/${fileName}`;
        if (current !== target) {
          const { error: moveErr } = await supabase.storage
            .from('portfolio-audio')
            .move(current, target);
          if (!moveErr) storagePath = target;
          else {
            toast('The audio file could not be moved to its new state. The record was not changed.', 'error');
            throw moveErr;
          }
        }
      }

      if (isNew) {
        const { data, error } = await supabase.from('audio_samples').insert({
          title, slug, description, category_id: categoryId,
          audio_storage_path: storagePath, duration_seconds: duration,
          display_order: displayOrder, featured, published
        }).select().single();
        if (error) throw error;
        samples.unshift(data);
        toast('The sample has been added.');
      } else {
        const { data, error } = await supabase.from('audio_samples').update({
          title, slug, description, category_id: categoryId,
          audio_storage_path: storagePath, duration_seconds: duration,
          display_order: displayOrder, featured, published
        }).eq('id', s.id).select().single();
        if (error) throw error;
        Object.assign(s, data);
        toast('The sample has been saved.');
      }
      renderTable();
      closeDrawer();
    } catch (err) {
      toast(err.message || 'The sample could not be saved.', 'error');
      btn.disabled = false;
    }
  });

  if (!isNew) {
    body.querySelector('[data-delete]').addEventListener('click', async () => {
      if (!window.confirm('Delete this sample and its audio file? This cannot be undone.')) return;
      try {
        if (s.audio_storage_path) {
          await supabase.storage.from('portfolio-audio').remove([s.audio_storage_path]);
        }
        const { error } = await supabase.from('audio_samples').delete().eq('id', s.id);
        if (error) throw error;
        samples = samples.filter((x) => x.id !== s.id);
        toast('The sample has been deleted.');
        renderTable();
        closeDrawer();
      } catch (err) {
        toast('Deletion failed. ' + (err.message || ''), 'error');
      }
    });
  }

  if (!isNew && s.audio_storage_path) {
    const listen = el('<button type="button" class="btn btn--outline" data-listen style="margin-top:0.8rem;">Preview recording</button>');
    listen.addEventListener('click', () => {
      window.open(publicAudioUrl(s.audio_storage_path), '_blank', 'noopener');
    });
    body.appendChild(listen);
  }

  openDrawer(isNew ? 'New sample' : s.title || 'Sample', body);
}

async function load() {
  const [sRes, cRes] = await Promise.all([
    supabase.from('audio_samples').select('*').order('display_order', { ascending: true }),
    supabase.from('portfolio_categories').select('*').order('display_order', { ascending: true })
  ]);
  if (sRes.error) throw sRes.error;
  if (cRes.error) throw cRes.error;
  samples = sRes.data || [];
  categories = cRes.data || [];
}

async function main() {
  mountShell('portfolio', import('/assets/js/supabase.js').then((m) => m.getSupabase()));
  if (!isConfigured()) {
    document.getElementById('portfolio-root').appendChild(setupNote());
    document.querySelector('[data-new-sample]').disabled = true;
    document.querySelector('[data-refresh]').disabled = true;
    return;
  }
  const { supabase: sb } = await requireAdmin();
  if (!sb) return;
  supabase = sb;

  document.querySelector('[data-new-sample]').addEventListener('click', () => openSample({}));
  document.querySelector('[data-refresh]').addEventListener('click', async () => {
    await load();
    renderTable();
  });

  try {
    await load();
    if (categories.length === 0) {
      document.getElementById('portfolio-root').appendChild(el(
        '<div class="note-strip"><strong>No categories found.</strong> Run the seed migration (004_seed.sql) so the public categories exist before adding samples.</div>'
      ));
      return;
    }
    renderTable();
  } catch (err) {
    document.getElementById('portfolio-root').appendChild(el(
      `<div class="note-strip"><strong>Portfolio records could not be loaded.</strong> ${escapeHtml(err.message)}</div>`
    ));
  }
}

main();
