/* Enquiry form wiring, shared by the Work With Me page (full form) and the
 * Contact page (simple form). Handles client-side validation, attachment
 * checks, duplicate-submit prevention and the success state.
 *
 * Submission goes to the submit-enquiry Supabase Edge Function through
 * supabase.js. While the backend is not configured, the form reports that
 * honestly instead of pretending to succeed.
 */
import { submitEnquiry } from '/assets/js/supabase.js';

const MAX_FILES = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['pdf', 'doc', 'docx', 'txt', 'rtf', 'md', 'mp3', 'wav', 'm4a', 'aac', 'ogg'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function fieldError(form, name, message) {
  const input = form.querySelector(`[name="${name}"]`);
  const errEl = form.querySelector(`[data-error-for="${name}"]`);
  if (input) input.setAttribute('aria-invalid', 'true');
  if (errEl) {
    errEl.textContent = message;
    errEl.classList.add('is-visible');
  }
}

function clearErrors(form) {
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
  form.querySelectorAll('.field-error.is-visible').forEach((el) => {
    el.classList.remove('is-visible');
    el.textContent = '';
  });
}

function validate(form, full) {
  clearErrors(form);
  const errors = [];
  const value = (name) => {
    const el = form.querySelector(`[name="${name}"]`);
    return el ? String(el.value || '').trim() : '';
  };

  if (!value('fullName')) { fieldError(form, 'fullName', 'Please provide your name.'); errors.push('fullName'); }
  if (!value('email')) { fieldError(form, 'email', 'Please provide an email address.'); errors.push('email'); }
  else if (!EMAIL_RE.test(value('email'))) { fieldError(form, 'email', 'That email address does not look valid.'); errors.push('email'); }

  if (full) {
    if (!value('projectType')) { fieldError(form, 'projectType', 'Please choose the type of project.'); errors.push('projectType'); }
    if (!value('projectDescription')) { fieldError(form, 'projectDescription', 'Please describe the project briefly.'); errors.push('projectDescription'); }
    if (!value('scriptAvailable')) { fieldError(form, 'scriptAvailable', 'Please tell us whether a script exists yet.'); errors.push('scriptAvailable'); }
    if (!value('intendedUsage')) { fieldError(form, 'intendedUsage', 'Please select how the audio will be used.'); errors.push('intendedUsage'); }
  } else {
    if (!value('message')) { fieldError(form, 'message', 'Please write a short message.'); errors.push('message'); }
  }

  return errors;
}

function validateFiles(form) {
  const input = form.querySelector('input[type="file"]');
  const problemsEl = form.querySelector('[data-file-problems]');
  if (!input) return true;
  const files = Array.from(input.files || []);
  const problems = [];
  if (files.length > MAX_FILES) problems.push(`Please attach at most ${MAX_FILES} files.`);
  files.forEach((f) => {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) problems.push(`"${f.name}" is not a supported file type.`);
    if (f.size > MAX_FILE_BYTES) problems.push(`"${f.name}" is larger than 10 MB.`);
  });
  if (problemsEl) {
    problemsEl.textContent = problems.join(' ');
  }
  return problems.length === 0;
}

function renderFileList(form) {
  const input = form.querySelector('input[type="file"]');
  const listEl = form.querySelector('[data-file-list]');
  if (!input || !listEl) return;
  const files = Array.from(input.files || []);
  listEl.innerHTML = '';
  files.forEach((f, idx) => {
    const li = document.createElement('li');
    const sizeKb = f.size > 1024 * 1024 ? `${(f.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(f.size / 1024)} KB`;
    li.innerHTML = `<span>${f.name} (${sizeKb})</span>`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      const dt = new DataTransfer();
      Array.from(input.files).forEach((file, i) => { if (i !== idx) dt.items.add(file); });
      input.files = dt.files;
      renderFileList(form);
    });
    li.appendChild(remove);
    listEl.appendChild(li);
  });
}

function successPanel(form, reference) {
  const panel = form.closest('.form-panel') || form.parentElement;
  const success = document.createElement('div');
  success.className = 'success-panel';
  success.innerHTML = `
    <h3>Thank you, the enquiry has been received.</h3>
    ${reference ? `<p class="success-ref">${reference}</p>` : ''}
    <p class="measure" style="margin-inline:auto;">This is the enquiry reference. Keep it for follow up correspondence. A confirmation email has been sent to the address provided, and the studio will respond after reviewing the details.</p>`;
  panel.innerHTML = '';
  panel.appendChild(success);
  panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function handleSubmit(form, full, statusEl, event) {
  event.preventDefault();
  if (form.dataset.submitting === 'true') return;
  const errors = validate(form, full);
  const filesOk = validateFiles(form);
  if (errors.length || !filesOk) {
    statusEl.dataset.state = 'error';
    statusEl.textContent = 'Please correct the highlighted fields and try again.';
    const firstInvalid = form.querySelector('[aria-invalid]');
    if (firstInvalid) firstInvalid.focus();
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  form.dataset.submitting = 'true';
  if (submitBtn) { submitBtn.disabled = true; submitBtn.setAttribute('aria-disabled', 'true'); }
  statusEl.dataset.state = 'busy';
  statusEl.textContent = 'Sending the enquiry, please wait a moment.';

  const fd = new FormData();
  fd.append('source', full ? 'work_with_me' : 'contact');
  const map = {
    fullName: 'fullName',
    email: 'email',
    organisation: 'organisation',
    projectType: 'projectType',
    projectDescription: 'projectDescription',
    scriptAvailable: 'scriptAvailable',
    estimatedWordCount: 'estimatedWordCount',
    estimatedDuration: 'estimatedDuration',
    intendedUsage: 'intendedUsage',
    preferredDeliveryDate: 'preferredDeliveryDate',
    additionalInformation: 'additionalInformation',
    message: 'message'
  };
  Object.entries(map).forEach(([name, key]) => {
    const el = form.querySelector(`[name="${name}"]`);
    if (el && String(el.value || '').trim() !== '') fd.append(key, String(el.value).trim());
  });
  const fileInput = form.querySelector('input[type="file"]');
  if (fileInput) {
    Array.from(fileInput.files || []).forEach((f) => fd.append('attachments', f, f.name));
  }

  try {
    const result = await submitEnquiry(fd);
    successPanel(form, result && result.reference);
  } catch (err) {
    statusEl.dataset.state = 'error';
    statusEl.textContent = err.message || 'The enquiry could not be submitted. Please try again.';
    if (err.fieldErrors) {
      Object.entries(err.fieldErrors).forEach(([field, message]) => fieldError(form, field, message));
    }
    form.dataset.submitting = 'false';
    if (submitBtn) { submitBtn.disabled = false; submitBtn.removeAttribute('aria-disabled'); }
  }
}

export function initEnquiryForms() {
  document.querySelectorAll('form[data-enquiry-form]').forEach((form) => {
    const full = form.dataset.mode === 'full';
    const statusEl = form.querySelector('[data-form-status]');
    form.addEventListener('submit', (e) => handleSubmit(form, full, statusEl, e));
    const fileInput = form.querySelector('input[type="file"]');
    if (fileInput) {
      fileInput.addEventListener('change', () => {
        renderFileList(form);
        validateFiles(form);
      });
    }
  });
}
