/* Customer order portal (/shop/order?ref=ORD-...&email=...).
 *
 * Reads the order through the download-product edge function with the
 * reference and email pair as the credential. Shows the order state, the
 * licence certificate captured at purchase time and one download panel per
 * purchased product, each with its remaining download count. The download
 * itself is a 60 second signed URL issued by the function.
 */
import { isConfigured, callPublicFunction } from '/assets/js/supabase.js';
import { formatMoney } from '/assets/js/quotation-document.js';
import '/assets/js/site.js';

const root = document.getElementById('order-root');

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function readParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    ref: (params.get('ref') || '').trim(),
    email: (params.get('email') || '').trim()
  };
}

function fmtDate(value) {
  if (!value) return 'No expiry';
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'long', day: 'numeric' });
}

function paymentChip(status) {
  const key = String(status || '').toLowerCase();
  if (key === 'paid') return '<span class="chip chip--slate">Paid</span>';
  if (key === 'pending') return '<span class="chip chip--gold">Payment pending</span>';
  if (key === 'failed' || key === 'cancelled') return `<span class="chip chip--crimson">${escapeHtml(status)}</span>`;
  return `<span class="chip">${escapeHtml(status || 'Unknown')}</span>`;
}

function setRoot(html) {
  root.innerHTML = html;
}

function statePanel(heading, message, withForm = true) {
  setRoot(`
    <div class="order-state">
      <h2>${escapeHtml(heading)}</h2>
      <p class="muted">${escapeHtml(message)}</p>
      ${withForm ? lookupFormHtml() : '<p><a class="btn btn--outline" href="/contact">Contact the studio</a></p>'}
    </div>`);
  if (withForm) wireLookupForm();
}

function lookupFormHtml(ref = '', email = '') {
  return `
    <form class="order-lookup" data-lookup novalidate>
      <div class="field">
        <label for="ol-ref">Order reference</label>
        <input type="text" id="ol-ref" placeholder="ORD-2026-00031" value="${escapeHtml(ref)}">
      </div>
      <div class="field">
        <label for="ol-email">Email used for the purchase</label>
        <input type="email" id="ol-email" autocomplete="email" value="${escapeHtml(email)}">
      </div>
      <div class="order-lookup__actions">
        <button type="submit" class="btn btn--primary">Open my order</button>
        <p class="form-status" data-lookup-status role="status" aria-live="polite" style="align-self:center;"></p>
      </div>
    </form>`;
}

function wireLookupForm() {
  const form = root.querySelector('[data-lookup]');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = form.querySelector('[data-lookup-status]');
    const ref = form.querySelector('#ol-ref').value.trim();
    const email = form.querySelector('#ol-email').value.trim();
    status.dataset.state = 'busy';
    status.textContent = 'Opening the order.';
    try {
      const data = await callPublicFunction('download-product', { orderReference: ref, email });
      renderPortal(data, { ref, email });
    } catch (err) {
      status.dataset.state = 'error';
      status.textContent = err.message || 'The order could not be opened.';
    }
  });
}

function licenceCertificate(licence) {
  if (!licence || !licence.licence_name) {
    return '<p class="muted">The licence certificate for this item will appear once the order is processed.</p>';
  }
  const row = (label, value) => value ? `
    <div class="order-licence__row">
      <span>${escapeHtml(label)}</span>
      <span>${escapeHtml(value)}</span>
    </div>` : '';
  return `
    <div class="order-licence">
      <h3>Licence certificate</h3>
      ${row('Licence', licence.licence_name)}
      ${row('Territory', licence.territory)}
      ${row('Duration', licence.licence_duration)}
      ${row('Media covered', licence.permitted_media)}
      ${row('Permitted use', licence.permitted_usage)}
      ${row('Prohibited use', licence.prohibited_usage)}
    </div>`;
}

function renderPortal(data, credentials) {
  const order = data.order;
  const paid = order.paymentStatus === 'Paid';
  const unPaid = !paid && order.orderStatus !== 'Fulfilled';

  const entitlementBlocks = (data.entitlements || []).map((ent) => {
    const downloadsOpen = paid && !ent.revoked && ent.remaining > 0
      && (!ent.expiresAt || new Date(ent.expiresAt).getTime() > Date.now());
    let stateLine;
    if (ent.revoked) stateLine = '<span class="chip chip--crimson">Revoked by the studio</span>';
    else if (ent.remaining <= 0) stateLine = '<span class="chip chip--crimson">Download limit reached</span>';
    else if (ent.expiresAt && new Date(ent.expiresAt).getTime() <= Date.now()) {
      stateLine = '<span class="chip chip--crimson">Download window closed</span>';
    } else stateLine = `<span class="chip chip--gold">${ent.remaining} of ${ent.downloadLimit} downloads remaining</span>`;

    return `
      <article class="order-download" data-entitlement="${escapeHtml(ent.entitlementId)}">
        <div class="order-download__head">
          <h3>${escapeHtml(ent.productName)}</h3>
          ${stateLine}
        </div>
        ${licenceCertificate(ent.licence)}
        <div class="order-download__actions">
          <button type="button" class="btn btn--primary" data-download ${downloadsOpen ? '' : 'disabled'}>Download audio master</button>
          <p class="muted" style="font-size:0.85rem;margin:0;">The link opens a secure copy that expires in sixty seconds. Downloads close on ${escapeHtml(fmtDate(ent.expiresAt))}.</p>
        </div>
        <p class="form-status" data-dl-status role="status" aria-live="polite"></p>
      </article>`;
  }).join('');

  const itemsList = (data.items || []).map((it) => `
    <li><span>${escapeHtml(it.productName)}</span><span class="mono">${formatMoney(order.currency, it.unitPrice)}</span></li>`).join('');

  setRoot(`
    <div class="order-summary">
      <div class="order-summary__head">
        <div>
          <h2>Order ${escapeHtml(order.reference)}</h2>
          <p class="muted">Placed ${escapeHtml(fmtDate(order.placedAt))} for ${escapeHtml(order.customerName)}.</p>
        </div>
        <div class="order-summary__chips">
          ${paymentChip(order.paymentStatus)}
          ${order.orderStatus === 'Fulfilled' ? '<span class="chip chip--slate">Fulfilled</span>' : `<span class="chip">${escapeHtml(order.orderStatus || '')}</span>`}
        </div>
      </div>
      <ul class="order-summary__items">${itemsList}
        <li><span><strong>Total</strong></span><span class="mono"><strong>${formatMoney(order.currency, order.total)}</strong></span></li>
      </ul>
      ${unPaid ? `
      <div class="order-paynow">
        <p><strong>${order.paymentStatus === 'Failed' ? 'The payment attempt failed.' : 'The payment has not been confirmed yet.'}</strong>
        Downloads unlock the moment payment is confirmed, usually within a minute of completing checkout.</p>
        <button type="button" class="btn btn--primary" data-paynow>Complete payment</button>
        <p class="form-status" data-paynow-status role="status" aria-live="polite"></p>
      </div>` : ''}
    </div>
    ${entitlementBlocks || '<div class="note-strip">Download panels appear as soon as the order is fulfilled.</div>'}
    <p class="order-footer-note">Your licence certificate above is the record of the terms captured when you purchased. Keep your downloaded masters safe; download windows close automatically.</p>`);

  const payNow = root.querySelector('[data-paynow]');
  if (payNow) {
    payNow.addEventListener('click', async () => {
      payNow.disabled = true;
      const status = root.querySelector('[data-paynow-status]');
      status.dataset.state = 'busy';
      status.textContent = 'Opening the secure checkout.';
      try {
        const res = await callPublicFunction('create-paystack-checkout', { orderReference: credentials.ref });
        window.location.href = res.authorizationUrl;
        return;
      } catch (err) {
        status.dataset.state = 'error';
        status.textContent = err.message || 'The checkout could not be opened.';
        payNow.disabled = false;
      }
    });
  }

  root.querySelectorAll('[data-download]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const block = btn.closest('[data-entitlement]');
      const status = block.querySelector('[data-dl-status]');
      btn.disabled = true;
      status.dataset.state = 'busy';
      status.textContent = 'Preparing the secure link.';
      try {
        const res = await callPublicFunction('download-product', {
          orderReference: credentials.ref,
          email: credentials.email,
          entitlementId: block.dataset.entitlement
        });
        status.textContent = 'Download opened. This link expires in sixty seconds.';
        status.dataset.state = 'ok';
        window.location.href = res.url;
        setTimeout(async () => {
          try {
            const fresh = await callPublicFunction('download-product', {
              orderReference: credentials.ref,
              email: credentials.email
            });
            renderPortal(fresh, credentials);
          } catch (e) { /* keep the current view */ }
        }, 1800);
      } catch (err) {
        status.dataset.state = 'error';
        status.textContent = err.message || 'The download could not be prepared.';
        btn.disabled = false;
      }
    });
  });
}

async function main() {
  if (!isConfigured()) {
    statePanel('The order portal is not connected yet',
      'The studio is finishing the shop setup. Once purchases open, your order reference and email will open your downloads here.');
    return;
  }
  const { ref, email } = readParams();
  if (!ref || !email) {
    statePanel('Find your order',
      'Enter the order reference from your confirmation email and the email address you purchased with.');
    return;
  }
  setRoot('<p class="muted" data-loading>Loading your order.</p>');
  try {
    const data = await callPublicFunction('download-product', { orderReference: ref, email });
    renderPortal(data, { ref, email });
  } catch (err) {
    statePanel('This order could not be opened', err.message || 'Check the reference and email address, then try again.');
  }
}

main();
