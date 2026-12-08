/* Public client quotation page (/quote/<token>).
 *
 * Validates the secure link through the quotation-public-action edge
 * function, renders the branded document and runs the acceptance workflow:
 * an explicit confirmation checkbox, accept, request a revision or decline
 * with optional feedback. Once a quotation is accepted, the page offers the
 * Paystack checkout for the deposit (and the balance once the deposit is
 * settled); the amount and type are decided server side. All state changes
 * happen server side; the client can never alter pricing or terms.
 */
import { callPublicFunction } from '/assets/js/supabase.js';
import { renderQuotationHtml, downloadQuotationPdf, formatMoney } from '/assets/js/quotation-document.js';

const S = window.REFILWE_STUDIO || {};
const root = document.getElementById('quote-root');

function readToken() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  /* /quote/<token> */
  if (segments.length >= 2 && segments[0] === 'quote') return segments[1];
  const params = new URLSearchParams(window.location.search);
  return params.get('token') || '';
}

function returnedFromPayment() {
  return new URLSearchParams(window.location.search).get('payment') === 'success';
}

function setStatePanel({ heading, message }) {
  root.innerHTML = `
    <div class="quote-state">
      <h1>${heading}</h1>
      <p class="muted">${message}</p>
      <p><a class="btn btn--outline" href="/contact">Contact the studio</a></p>
    </div>`;
}

function statusBanner(status, q) {
  if (status === 'Accepted') {
    return `
      <div class="quote-banner quote-banner--accepted">
        <strong>This quotation has been accepted.</strong>
        <p>The studio has been notified. Pay the deposit of ${q.depositDisplay} below to secure your dates; production begins once it is settled.</p>
      </div>`;
  }
  if (status === 'Declined') {
    return `
      <div class="quote-banner quote-banner--declined">
        <strong>This quotation has been declined.</strong>
        <p>The studio has been notified. If anything has changed, you are welcome to start a new enquiry at any time.</p>
      </div>`;
  }
  return '';
}

function paymentReturnBanner() {
  if (!returnedFromPayment()) return '';
  return `
    <div class="quote-banner quote-banner--accepted" data-payment-return>
      <strong>Thank you, your payment has been submitted.</strong>
      <p>The payment is being confirmed with the studio and a confirmation email will follow. You can safely leave this page; your quotation stays available at this link.</p>
    </div>`;
}

function renderQuotation(payload) {
  const q = payload.quotation;
  const secureUrl = window.location.href.split('?')[0];
  q.depositDisplay = formatMoney(q.currency, q.depositAmount);

  root.innerHTML = `
    ${paymentReturnBanner()}
    ${statusBanner(q.status, q)}
    ${renderQuotationHtml({
      quotation: {
        quotation_reference: q.reference,
        quotation_title: q.title,
        project_description: q.description,
        currency: q.currency,
        subtotal: q.subtotal,
        discount: q.discount,
        tax_amount: q.taxAmount,
        total_amount: q.total,
        deposit_percentage: q.depositPercentage,
        deposit_amount: q.depositAmount,
        balance_amount: q.balanceAmount,
        validity_date: q.validityDate,
        payment_terms: q.paymentTerms,
        revision_terms: q.revisionTerms,
        usage_licence_summary: q.usageLicenceSummary,
        quotation_status: q.status,
        created_at: q.sentAt
      },
      items: (q.items || []).map((it) => ({
        description: it.description,
        quantity: it.quantity,
        unit: it.unit,
        unit_price: it.unitPrice,
        line_total: it.lineTotal
      })),
      settings: S,
      client: q.client,
      secureUrl
    })}
    <div class="quote-doc-actions no-print">
      <button type="button" class="btn btn--outline" data-download-pdf>Download PDF</button>
    </div>
    ${q.status === 'Sent' || q.status === 'Viewed' ? `
    <section class="accept-panel no-print" data-accept-panel>
      <h2>Your decision</h2>
      <p class="muted" style="font-size: 0.95rem;">Accepting records your decision with the studio immediately and locks the pricing and terms of this quotation. If you need anything adjusted first, request a revision below.</p>
      <div class="confirm-row">
        <input type="checkbox" id="accept-confirm" data-confirm>
        <label for="accept-confirm">I confirm acceptance of this quotation, including the payment terms, the revision terms and the usage licence summary, and I request that the work proceeds on this basis.</label>
      </div>
      <div class="accept-actions">
        <button type="button" class="btn btn--primary" data-accept disabled>Accept quotation</button>
        <p class="form-status" data-action-status role="status" aria-live="polite" style="align-self:center;"></p>
      </div>
      <div class="alt-actions">
        <p>Not quite right yet? The studio can adjust the quotation before you commit.</p>
        <textarea data-feedback rows="3" placeholder="A short note for the studio: what should change, or why you are declining." style="width:100%;"></textarea>
        <div class="accept-actions">
          <button type="button" class="btn btn--outline" data-revision>Request a revision</button>
          <button type="button" class="btn btn--outline" data-decline>Decline quotation</button>
        </div>
      </div>
    </section>` : ''}
    ${q.status === 'Accepted' ? `
    <section class="accept-panel no-print" data-pay-panel>
      <h2>Pay online</h2>
      <p class="muted" style="font-size: 0.95rem;">The deposit of ${q.depositDisplay} secures your project and starts production. Payment runs on Paystack's secure hosted checkout, and the studio is notified automatically the moment it settles. If the deposit has already been received, this opens the checkout for the outstanding balance.</p>
      <div class="accept-actions">
        <button type="button" class="btn btn--primary" data-pay-deposit>Pay deposit online</button>
        <p class="form-status" data-pay-status role="status" aria-live="polite" style="align-self:center;"></p>
      </div>
    </section>` : ''}`;

  const downloadBtn = root.querySelector('[data-download-pdf]');
  downloadBtn.addEventListener('click', async () => {
    downloadBtn.disabled = true;
    try {
      await downloadQuotationPdf({
        quotation: {
          quotation_reference: q.reference,
          quotation_title: q.title,
          project_description: q.description,
          currency: q.currency,
          subtotal: q.subtotal,
          discount: q.discount,
          tax_amount: q.taxAmount,
          total_amount: q.total,
          deposit_percentage: q.depositPercentage,
          deposit_amount: q.depositAmount,
          balance_amount: q.balanceAmount,
          validity_date: q.validityDate,
          payment_terms: q.paymentTerms,
          revision_terms: q.revisionTerms,
          usage_licence_summary: q.usageLicenceSummary,
          quotation_status: q.status,
          created_at: q.sentAt
        },
        items: (q.items || []).map((it) => ({
          description: it.description,
          quantity: it.quantity,
          unit: it.unit,
          unit_price: it.unitPrice,
          line_total: it.lineTotal
        })),
        settings: S,
        client: q.client,
        secureUrl
      });
    } catch (err) {
      setStatus(err.message || 'The PDF could not be generated.', 'error');
    }
    downloadBtn.disabled = false;
  });

  const panel = root.querySelector('[data-accept-panel]');
  if (panel) {
    const confirmBox = panel.querySelector('[data-confirm]');
    const acceptBtn = panel.querySelector('[data-accept]');
    confirmBox.addEventListener('change', () => {
      acceptBtn.disabled = !confirmBox.checked;
    });

    acceptBtn.addEventListener('click', async () => {
      if (!confirmBox.checked) return;
      acceptBtn.disabled = true;
      setStatus('Recording your acceptance.');
      try {
        await callPublicFunction('quotation-public-action', { token: readToken(), action: 'accept' });
        renderQuotation(await fetchView());
      } catch (err) {
        setStatus(err.message || 'The acceptance could not be recorded.', 'error');
        acceptBtn.disabled = !confirmBox.checked;
      }
    });

    panel.querySelector('[data-revision]').addEventListener('click', async () => {
      setStatus('Sending the revision request.');
      try {
        await callPublicFunction('quotation-public-action', {
          token: readToken(),
          action: 'revision',
          message: panel.querySelector('[data-feedback]').value
        });
        panel.innerHTML = `
          <h2>Revision requested</h2>
          <p class="muted">The studio has been notified and will come back to you with an updated quotation.</p>`;
      } catch (err) {
        setStatus(err.message || 'The request could not be sent.', 'error');
      }
    });

    panel.querySelector('[data-decline]').addEventListener('click', async () => {
      if (!window.confirm('Decline this quotation? The studio will be notified. This cannot be undone online.')) return;
      setStatus('Recording your decision.');
      try {
        await callPublicFunction('quotation-public-action', {
          token: readToken(),
          action: 'decline',
          message: panel.querySelector('[data-feedback]').value
        });
        renderQuotation(await fetchView());
      } catch (err) {
        setStatus(err.message || 'The decision could not be recorded.', 'error');
      }
    });
  }

  const payPanel = root.querySelector('[data-pay-panel]');
  if (payPanel) {
    const payBtn = payPanel.querySelector('[data-pay-deposit]');
    const payStatus = payPanel.querySelector('[data-pay-status]');
    payBtn.addEventListener('click', async () => {
      payBtn.disabled = true;
      payStatus.dataset.state = 'busy';
      payStatus.textContent = 'Opening the secure checkout.';
      try {
        /* The server decides deposit or balance and returns the hosted
           Paystack checkout address. */
        const res = await callPublicFunction('create-paystack-checkout', { token: readToken() });
        window.location.href = res.authorizationUrl;
        return;
      } catch (err) {
        payStatus.dataset.state = 'error';
        payStatus.textContent = err.message || 'The checkout could not be opened.';
        payBtn.disabled = false;
      }
    });
  }
}

async function fetchView() {
  return callPublicFunction('quotation-public-action', { token: readToken(), action: 'view' });
}

function setStatus(message, state) {
  const elx = root.querySelector('[data-action-status]');
  if (!elx) return;
  elx.dataset.state = state || 'busy';
  elx.textContent = message;
}

async function main() {
  const token = readToken();
  if (!token) {
    setStatePanel({
      heading: 'This link is incomplete',
      message: 'The address does not contain a quotation reference. Please use the link from your quotation email, or contact the studio.'
    });
    return;
  }
  try {
    const payload = await fetchView();
    renderQuotation(payload);
  } catch (err) {
    const msg = String(err.message || '');
    if (/not connected/i.test(msg)) {
      setStatePanel({
        heading: 'The online quotation service is not connected yet',
        message: 'The studio is finishing the quotation setup. Please use the copy attached to your email or contact the studio for your quotation.'
      });
    } else {
      setStatePanel({ heading: 'This quotation link is not available', message: msg });
    }
  }
}

main();
