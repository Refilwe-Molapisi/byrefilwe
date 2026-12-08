/* Audio shop: dynamic catalogue, licence tiers and Paystack checkout.
 *
 * While the backend is not connected the page keeps an honest preparation
 * notice with the placeholder catalogue. Once connected it reads active
 * licences and published products from Supabase, previews each product with
 * the signature waveform player, prices each licence tier, and hands
 * checkout to the create-shop-order edge function and Paystack's hosted
 * payment page. Amounts are computed server side; this page only displays.
 */
import { isConfigured, getSupabase, callPublicFunction, publicAudioUrl } from '/assets/js/supabase.js';
import { createAudioPlayer } from '/assets/js/audio-player.js';
import { formatMoney } from '/assets/js/quotation-document.js';
import { PRODUCTS, sampleById, PLACEHOLDER_NOTE } from '/assets/js/data.js';
import '/assets/js/site.js';

const grid = document.getElementById('product-grid');
const stateEl = document.getElementById('shop-state');
const termsEl = document.getElementById('licence-terms');

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function setState(message) {
  if (!stateEl) return;
  if (!message) {
    stateEl.hidden = true;
    stateEl.querySelector('p').textContent = '';
  } else {
    stateEl.hidden = false;
    stateEl.querySelector('p').textContent = message;
  }
}

/* Preparation mode ---------------------------------------------------------- */

function renderPreparation() {
  setState('The shop is in preparation. The catalogue below describes the planned products so the structure is visible while the first collections are recorded, priced and licensed. Nothing is available for purchase yet, and no checkout exists on the site.');
  PRODUCTS.forEach((product) => {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.innerHTML = `
      <span class="chip chip--gold">In preparation</span>
      <h3>${escapeHtml(product.title)}</h3>
      <p class="product-card__desc">${escapeHtml(product.description)}</p>
      <ul class="product-card__meta">
        <li><span>Price</span><span class="ph" title="Placeholder, pricing to be confirmed">${escapeHtml(product.price)}</span></li>
        <li><span>Licence</span><span>${escapeHtml(product.licence)}</span></li>
      </ul>`;
    const preview = sampleById(product.preview);
    if (preview) {
      card.appendChild(createAudioPlayer({
        src: preview.src,
        title: 'Preview',
        category: 'Sample audio',
        note: PLACEHOLDER_NOTE,
        compact: true
      }).root);
    }
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'btn btn--outline';
    action.disabled = true;
    action.textContent = 'Purchase unavailable during setup';
    card.appendChild(action);
    grid.appendChild(card);
  });
  renderStaticTerms();
}

function renderStaticTerms() {
  if (!termsEl) return;
  termsEl.innerHTML = `
    <article class="licence-term">
      <h3>How licensing will work</h3>
      <p>Each product will carry one or more licence tiers: Personal for a single creator, Standard Commercial for one business, and Extended Commercial for agencies and products distributed for sale. Every purchase records the tier's permitted uses, prohibited uses, media, territory and duration in a licence certificate that stays with the order.</p>
      <p>No tier permits resale or redistribution of the audio files themselves, inclusion in sample packs, stock libraries or templates, or the use of the recordings to train, clone or synthesise a voice. The recordings remain the property of the studio; a licence grants usage, not ownership.</p>
    </article>`;
}

/* Live catalogue ------------------------------------------------------------ */

let licences = [];

function tierPrice(product, licence) {
  return Math.round((Number(product.price || 0) + Number(licence.price_adjustment || 0)) * 100) / 100;
}

function licenceOptions(product, selectedId) {
  return licences.map((lic) => {
    const adjust = Number(lic.price_adjustment || 0);
    const label = `${lic.licence_name}${adjust > 0 ? ` (${formatMoney('ZAR', adjust)} addition)` : ' (no addition)'}`;
    return `<option value="${lic.id}" ${lic.id === selectedId ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');
}

function updateCardPrice(card, product) {
  const select = card.querySelector('[data-licence]');
  const licence = licences.find((l) => l.id === select.value);
  if (!licence) return;
  card.querySelector('[data-tier-name]').textContent = licence.licence_name;
  card.querySelector('[data-price]').textContent = formatMoney('ZAR', tierPrice(product, licence));
}

function renderProduct(product, categoryNames) {
  const card = document.createElement('article');
  card.className = 'product-card';
  const defaultLicence = licences[0];
  card.innerHTML = `
    <span class="chip chip--slate">${escapeHtml(categoryNames.get(product.category_id) || 'Audio product')}</span>
    <h3>${escapeHtml(product.product_name)}</h3>
    <p class="product-card__desc">${escapeHtml(product.short_description || '')}</p>
    <ul class="product-card__meta">
      <li><span>Selected licence</span><span data-tier-name>${escapeHtml(defaultLicence ? defaultLicence.licence_name : '')}</span></li>
      <li><span>Total</span><span class="mono" data-price>${defaultLicence ? formatMoney('ZAR', tierPrice(product, defaultLicence)) : 'Not priced'}</span></li>
    </ul>
    ${licences.length ? `
    <div class="field shop-licence-field">
      <label for="lic-${product.id}">Licence tier</label>
      <select id="lic-${product.id}" data-licence>${licenceOptions(product, defaultLicence && defaultLicence.id)}</select>
    </div>` : ''}
    <button type="button" class="btn btn--primary" data-buy ${licences.length ? '' : 'disabled'}>Buy licence</button>`;

  if (product.preview_audio_path) {
    card.insertBefore(
      createAudioPlayer({
        src: publicAudioUrl(product.preview_audio_path),
        title: 'Preview',
        category: 'Full length preview',
        compact: true
      }).root,
      card.querySelector('.product-card__meta')
    );
  }

  const select = card.querySelector('[data-licence]');
  if (select) {
    select.addEventListener('change', () => updateCardPrice(card, product));
    updateCardPrice(card, product);
  }
  card.querySelector('[data-buy]').addEventListener('click', () => {
    const licence = licences.find((l) => l.id === (select ? select.value : licences[0] && licences[0].id));
    if (!licence) return;
    openCheckout(product, licence);
  });
  grid.appendChild(card);
}

async function renderCatalogue() {
  setState('Loading the catalogue.');
  const supabase = await getSupabase();
  const [licRes, prodRes] = await Promise.all([
    supabase.from('licences').select('*').eq('active', true).order('price_adjustment', { ascending: true }),
    supabase.from('audio_products').select('*, portfolio_categories(name)').eq('publication_status', 'Published').order('display_order')
  ]);
  if (licRes.error) throw licRes.error;
  if (prodRes.error) throw prodRes.error;
  licences = licRes.data || [];
  const products = (prodRes.data || []).filter((p) => Number(p.price) > 0);

  setState('');
  if (products.length === 0) {
    setState('The catalogue is being prepared. The first products appear here with previews, prices and licence tiers as soon as they are published.');
    renderStaticTerms();
    renderLiveTerms();
    return;
  }

  const categoryNames = new Map((prodRes.data || [])
    .map((p) => [p.category_id, p.portfolio_categories && p.portfolio_categories.name])
    .filter(([id]) => Boolean(id)));
  products.forEach((p) => renderProduct(p, categoryNames));
  renderLiveTerms();
}

/* Plain terms section ----------------------------------------------------------- */

function renderLiveTerms() {
  if (!termsEl || licences.length === 0) return;
  const blocks = licences.map((lic) => `
    <article class="licence-term">
      <h3>${escapeHtml(lic.licence_name)} <span class="muted">${escapeHtml(lic.territory || 'Worldwide')}, ${escapeHtml(lic.licence_duration || 'Perpetual')}</span></h3>
      ${lic.licence_description ? `<p>${escapeHtml(lic.licence_description)}</p>` : ''}
      <p class="licence-term__label">You may</p>
      <p>${escapeHtml(lic.permitted_usage || 'As stated on the product page before purchase.')}</p>
      <p class="licence-term__label">You may not</p>
      <p>${escapeHtml(lic.prohibited_usage || 'As stated on the product page before purchase.')}</p>
      ${lic.permitted_media ? `<p class="licence-term__label">Media covered</p><p>${escapeHtml(lic.permitted_media)}</p>` : ''}
    </article>`).join('');
  termsEl.innerHTML = `${blocks}
    <article class="licence-term">
      <h3>What no licence permits</h3>
      <p>No tier permits resale or redistribution of the audio files themselves, inclusion in sample packs, stock libraries or templates, or the use of the recordings to train machine learning models, clone a voice or synthesise speech from this material. The recordings remain the property of the studio; a licence grants usage, not ownership. If your project needs anything outside these terms, the studio will quote a bespoke licence.</p>
    </article>`;
}

/* Checkout modal ----------------------------------------------------------------- */

let modalState = null;

function closeCheckout() {
  const overlay = document.querySelector('[data-modal-overlay]');
  if (overlay) overlay.remove();
  document.body.style.overflow = '';
  modalState = null;
}

function openCheckout(product, licence) {
  closeCheckout();
  modalState = { product, licence };

  const overlay = document.createElement('div');
  overlay.className = 'shop-modal-overlay';
  overlay.setAttribute('data-modal-overlay', '');
  overlay.innerHTML = `
    <div class="shop-modal" role="dialog" aria-modal="true" aria-labelledby="shop-modal-title">
      <div class="shop-modal__head">
        <h2 id="shop-modal-title">Checkout</h2>
        <button type="button" class="shop-modal__close" data-modal-close>Close</button>
      </div>
      <div class="shop-modal__body">
        <dl class="shop-modal__summary">
          <div><dt>Product</dt><dd>${escapeHtml(product.product_name)}</dd></div>
          <div><dt>Licence tier</dt><dd>${escapeHtml(licence.licence_name)}, ${escapeHtml(licence.territory || 'Worldwide')}, ${escapeHtml(licence.licence_duration || 'Perpetual')}</dd></div>
          <div><dt>Total</dt><dd data-modal-total>${formatMoney('ZAR', tierPrice(product, licence))}</dd></div>
        </dl>
        <div class="field">
          <label for="co-name">Customer full name</label>
          <input type="text" id="co-name" autocomplete="name" placeholder="The person or business buying the licence">
        </div>
        <div class="field">
          <label for="co-email">Customer email</label>
          <input type="email" id="co-email" autocomplete="email" placeholder="Your download link and licence arrive here">
        </div>
        <div class="confirm-row">
          <input type="checkbox" id="co-terms" data-terms>
          <label for="co-terms">I agree to the licence terms above. Digital downloads cannot be returned once delivered.</label>
        </div>
        <p class="form-status" data-modal-status role="status" aria-live="polite"></p>
        <div class="shop-modal__actions">
          <button type="button" class="btn btn--primary" data-modal-submit disabled>Pay with Paystack</button>
          <p class="muted" style="font-size:0.85rem;margin:0;">Payment runs on Paystack's secure hosted checkout. The download portal unlocks the moment payment is confirmed.</p>
        </div>
      </div>
    </div>`;

  const terms = overlay.querySelector('[data-terms]');
  const submit = overlay.querySelector('[data-modal-submit]');
  const status = overlay.querySelector('[data-modal-status]');
  terms.addEventListener('change', () => { submit.disabled = !terms.checked; });
  overlay.querySelector('[data-modal-close]').addEventListener('click', closeCheckout);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeCheckout(); });
  document.addEventListener('keydown', function onEsc(e) {
    if (e.key === 'Escape') { closeCheckout(); document.removeEventListener('keydown', onEsc); }
  });

  submit.addEventListener('click', async () => {
    const name = overlay.querySelector('#co-name').value.trim();
    const email = overlay.querySelector('#co-email').value.trim();
    if (name.length < 2) {
      status.dataset.state = 'error';
      status.textContent = 'Your full name is required.';
      return;
    }
    submit.disabled = true;
    status.dataset.state = 'busy';
    status.textContent = 'Preparing your order and opening Paystack.';
    try {
      const res = await callPublicFunction('create-shop-order', {
        productId: modalState.product.id,
        licenceId: modalState.licence.id,
        customerName: name,
        customerEmail: email
      });
      window.location.href = res.authorizationUrl;
      return;
    } catch (err) {
      status.dataset.state = 'error';
      status.textContent = err.message || 'The order could not be started. Please try again in a moment.';
      submit.disabled = !terms.checked;
    }
  });

  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  overlay.querySelector('#co-name').focus();
}

/* Entry ---------------------------------------------------------------------------- */

async function main() {
  if (!isConfigured()) {
    renderPreparation();
    return;
  }
  try {
    await renderCatalogue();
  } catch (err) {
    console.error('Shop catalogue failed', err);
    grid.innerHTML = '';
    setState('The catalogue could not be loaded. If the licences or products tables are missing, run migrations 007 and 009, then refresh.');
    renderStaticTerms();
  }
}

main();
