/* Refilwe quotation document renderer.
 *
 * One source of truth for how a quotation looks:
 *   - renderQuotationHtml(): the HTML document used by the admin preview and
 *     the public acceptance page.
 *   - downloadQuotationPdf(): the branded PDF (jsPDF with embedded Cinzel
 *     Bold and Fauna One Regular, self hosted in /assets/fonts).
 *
 * The visual language follows the brand sheet: slate header band, goldenrod
 * details, sunset orange for the deposit emphasis, boysenberry for the
 * secure link. No decorative icons, no em dashes.
 */

const BRAND = {
  slate: [42, 95, 100],
  slateDeep: [31, 71, 75],
  sunset: [244, 81, 64],
  boysenberry: [146, 39, 100],
  crimson: [242, 95, 136],
  gold: [251, 189, 47],
  paper: [248, 246, 241],
  ink: [32, 35, 35],
  grey: [119, 119, 119],
  hairline: [218, 216, 208]
};

export function formatMoney(currency, amount) {
  const n = Number(amount == null ? 0 : amount);
  try {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: currency || 'ZAR' }).format(n);
  } catch (e) {
    return `${currency || 'ZAR'} ${n.toFixed(2)}`;
  }
}

function fmtDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'long', day: 'numeric' });
}

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function asNumber(v) {
  const n = Number(v == null ? 0 : v);
  return isFinite(n) ? n : 0;
}

/* Summarised quotation model shared by HTML and PDF renderers. */
export function summariseQuotation(quotation, items) {
  const currency = quotation.currency || 'ZAR';
  return {
    reference: quotation.quotation_reference || 'QT-PENDING',
    title: quotation.quotation_title || 'Voice over project',
    description: quotation.project_description || '',
    currency,
    items: (items || []).map((it) => ({
      description: it.description || '',
      quantity: asNumber(it.quantity),
      unit: it.unit || 'item',
      unitPrice: asNumber(it.unit_price != null ? it.unit_price : it.unitPrice),
      lineTotal: asNumber(it.line_total != null ? it.line_total : it.lineTotal)
    })),
    subtotal: asNumber(quotation.subtotal),
    discount: asNumber(quotation.discount),
    taxAmount: asNumber(quotation.tax_amount != null ? quotation.tax_amount : quotation.taxAmount),
    total: asNumber(quotation.total_amount != null ? quotation.total_amount : quotation.totalAmount),
    depositPercentage: asNumber(quotation.deposit_percentage != null ? quotation.deposit_percentage : quotation.depositPercentage),
    depositAmount: asNumber(quotation.deposit_amount != null ? quotation.deposit_amount : quotation.depositAmount),
    balanceAmount: asNumber(quotation.balance_amount != null ? quotation.balance_amount : quotation.balanceAmount),
    issueDate: fmtDate(quotation.created_at || new Date().toISOString()),
    validityDate: fmtDate(quotation.validity_date),
    paymentTerms: quotation.payment_terms || '',
    revisionTerms: quotation.revision_terms || '',
    usageLicenceSummary: quotation.usage_licence_summary || '',
    status: quotation.quotation_status || 'Draft'
  };
}

/* HTML document (preview + public page) ---------------------------------- */

export function renderQuotationHtml({ quotation, items, settings, client, secureUrl }) {
  const q = summariseQuotation(quotation, items);
  const s = settings || {};
  const money = (v) => formatMoney(q.currency, v);

  const itemRows = q.items.map((it) => `
    <tr>
      <td class="qdoc__td qdoc__td--desc">${esc(it.description)}</td>
      <td class="qdoc__td qdoc__td--num">${it.quantity}</td>
      <td class="qdoc__td qdoc__td--unit">${esc(it.unit)}</td>
      <td class="qdoc__td qdoc__td--num">${money(it.unitPrice)}</td>
      <td class="qdoc__td qdoc__td--num qdoc__td--strong">${money(it.lineTotal)}</td>
    </tr>`).join('');

  const discountRow = q.discount > 0 ? `
    <div class="qdoc__total-row"><span>Discount</span><span>${money(-q.discount)}</span></div>` : '';
  const taxRow = q.taxAmount > 0 ? `
    <div class="qdoc__total-row"><span>Tax</span><span>${money(q.taxAmount)}</span></div>` : '';

  const termsBlock = (heading, body) => body ? `
    <section class="qdoc__terms">
      <h3>${esc(heading)}</h3>
      <p>${esc(body)}</p>
    </section>` : '';

  const contactBits = [
    s.contactEmail ? esc(s.contactEmail) : '',
    s.contactPhone ? esc(s.contactPhone) : '',
    s.website ? esc(s.website) : ''
  ].filter(Boolean).join(' &middot; ');

  return `
  <article class="qdoc">
    <header class="qdoc__head">
      <div>
        <span class="qdoc__wordmark">REFILWE<i>.</i></span>
        <span class="qdoc__tagline">Voice Over Artist</span>
      </div>
      <div class="qdoc__docref">
        <span class="qdoc__doclabel">Quotation</span>
        <span class="qdoc__ref">${esc(q.reference)}</span>
      </div>
    </header>

    <div class="qdoc__meta">
      <div class="qdoc__meta-block">
        <h4>Prepared for</h4>
        <p class="qdoc__client">${esc(client && client.name ? client.name : 'The client')}</p>
        ${client && client.organisation ? `<p class="qdoc__muted">${esc(client.organisation)}</p>` : ''}
        ${client && client.email ? `<p class="qdoc__muted">${esc(client.email)}</p>` : ''}
        ${contactBits ? `<p class="qdoc__muted">${contactBits}</p>` : ''}
      </div>
      <div class="qdoc__meta-block qdoc__meta-block--right">
        <p><span>Issue date</span><strong>${esc(q.issueDate || 'Date of issue')}</strong></p>
        <p><span>Valid until</span><strong>${esc(q.validityDate || 'As stated on the covering email')}</strong></p>
        <p><span>Currency</span><strong>${esc(q.currency)}</strong></p>
        <p><span>Status</span><strong>${esc(q.status)}</strong></p>
      </div>
    </div>

    <h2 class="qdoc__title">${esc(q.title)}</h2>
    ${q.description ? `<p class="qdoc__desc">${esc(q.description)}</p>` : ''}

    <div class="qdoc__table-wrap"><table class="qdoc__table">
      <thead>
        <tr>
          <th class="qdoc__th qdoc__th--desc">Description</th>
          <th class="qdoc__th qdoc__th--num">Qty</th>
          <th class="qdoc__th qdoc__th--unit">Unit</th>
          <th class="qdoc__th qdoc__th--num">Unit price</th>
          <th class="qdoc__th qdoc__th--num">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table></div>

    <div class="qdoc__totals">
      <div class="qdoc__total-row"><span>Subtotal</span><span>${money(q.subtotal)}</span></div>
      ${discountRow}
      ${taxRow}
      <div class="qdoc__total-row qdoc__total-row--grand"><span>Total</span><span>${money(q.total)}</span></div>
      <div class="qdoc__total-row qdoc__total-row--deposit"><span>Deposit due on acceptance (${q.depositPercentage}%)</span><span>${money(q.depositAmount)}</span></div>
      <div class="qdoc__total-row"><span>Balance on delivery</span><span>${money(q.balanceAmount)}</span></div>
    </div>

    ${termsBlock('Payment terms', q.paymentTerms)}
    ${termsBlock('Revisions', q.revisionTerms)}
    ${termsBlock('Usage licence summary', q.usageLicenceSummary)}

    ${secureUrl ? `<p class="qdoc__link">View and accept this quotation online:<br><span>${esc(secureUrl)}</span></p>` : ''}

    <footer class="qdoc__foot">
      <span>${esc(s.studioName || 'Refilwe Voice Over')}${contactBits ? ' &middot; ' + contactBits : ''}</span>
      <span>${esc(q.reference)}</span>
    </footer>
  </article>`;
}

/* PDF generation (jsPDF with embedded brand fonts) ------------------------ */

const JSPDF_CDN = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';

let jsPdfPromise = null;
function loadJsPdf() {
  if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  if (!jsPdfPromise) {
    jsPdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = JSPDF_CDN;
      script.onload = () => resolve(window.jspdf.jsPDF);
      script.onerror = () => reject(new Error('The PDF library could not be loaded. Check your connection and try again.'));
      document.head.appendChild(script);
    });
  }
  return jsPdfPromise;
}

function fontToBase64(url) {
  return fetch(url)
    .then((r) => { if (!r.ok) throw new Error('Font file missing'); return r.arrayBuffer(); })
    .then((buf) => {
      let binary = '';
      const bytes = new Uint8Array(buf);
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    });
}

export async function downloadQuotationPdf({ quotation, items, settings, client, secureUrl, fileName }) {
  const JsPDF = await loadJsPdf();
  const [cinzelB64, faunaB64] = await Promise.all([
    fontToBase64('/assets/fonts/Cinzel-Bold.ttf'),
    fontToBase64('/assets/fonts/FaunaOne-Regular.ttf')
  ]);

  const q = summariseQuotation(quotation, items);
  const s = settings || {};
  const money = (v) => formatMoney(q.currency, v);

  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 16, RIGHT = W - M;

  doc.addFileToVFS('Cinzel-Bold.ttf', cinzelB64);
  doc.addFont('Cinzel-Bold.ttf', 'Cinzel-Bold', 'normal');
  doc.addFileToVFS('FaunaOne-Regular.ttf', faunaB64);
  doc.addFont('FaunaOne-Regular.ttf', 'FaunaOne', 'normal');

  const CIN = 'Cinzel-Bold';
  const FAU = 'FaunaOne';

  function drawHeader(band = 30) {
    doc.setFillColor(...BRAND.slate);
    doc.rect(0, 0, W, band, 'F');
    doc.setTextColor(248, 246, 241);
    doc.setFont(CIN, 'normal');
    doc.setFontSize(band > 20 ? 17 : 12);
    doc.text('REFILWE', M, band * 0.45 + 2);
    const nameW = doc.getTextWidth('REFILWE');
    doc.setTextColor(...BRAND.gold);
    doc.text('.', M + nameW, band * 0.45 + 2);
    doc.setFont(FAU, 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(215, 222, 220);
    doc.setCharSpace(1.4);
    doc.text('VOICE OVER ARTIST', M + 0.2, band * 0.45 + 6.5);
    doc.setCharSpace(0);
    if (band > 20) {
      doc.setFont(FAU, 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...BRAND.gold);
      doc.setCharSpace(2.6);
      doc.text('QUOTATION', RIGHT, band * 0.32);
      doc.setCharSpace(0);
      doc.setFontSize(11.5);
      doc.setTextColor(248, 246, 241);
      doc.text(q.reference, RIGHT, band * 0.62, { align: 'right' });
    } else {
      doc.setFont(FAU, 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(248, 246, 241);
      doc.text(q.reference, RIGHT, band * 0.55, { align: 'right' });
    }
  }

  function ensureSpace(needed, after) {
    if (y + needed > H - 22) {
      doc.addPage();
      drawHeader(14);
      y = 26 + (after || 0);
      return true;
    }
    return false;
  }

  function label(text, x, yy, color = BRAND.slate, align = 'left') {
    doc.setFont(FAU, 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(...color);
    doc.setCharSpace(1.6);
    doc.text(text.toUpperCase(), x, yy, { align });
    doc.setCharSpace(0);
  }

  /* Header */
  drawHeader(30);
  let y = 44;

  /* Meta blocks */
  label('Prepared for', M, y);
  doc.setFont(FAU, 'normal'); doc.setFontSize(11); doc.setTextColor(...BRAND.ink);
  const clientName = (client && client.name) ? client.name : 'The client';
  doc.text(clientName, M, y + 6);
  let metaY = y + 10.5;
  doc.setFontSize(8.6); doc.setTextColor(...BRAND.grey);
  if (client && client.organisation) { doc.text(client.organisation, M, metaY); metaY += 4.6; }
  if (client && client.email) { doc.text(client.email, M, metaY); metaY += 4.6; }
  const contactBits = [s.contactEmail, s.contactPhone, s.website].filter(Boolean).join('  ·  ');
  if (contactBits) { doc.text(contactBits, M, metaY); metaY += 4.6; }

  const metaRows = [
    ['Issue date', q.issueDate || 'Date of issue'],
    ['Valid until', q.validityDate || 'As stated on the covering email'],
    ['Currency', q.currency]
  ];
  let metaRY = y + 6;
  metaRows.forEach(([k, v]) => {
    label(k, RIGHT, metaRY, BRAND.grey, 'right');
    doc.setFont(FAU, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...BRAND.ink);
    doc.text(String(v), RIGHT, metaRY + 4.4, { align: 'right' });
    metaRY += 9.6;
  });

  y = Math.max(metaY, metaRY) + 4;

  /* Title + description */
  doc.setFont(CIN, 'normal'); doc.setFontSize(14.5); doc.setTextColor(...BRAND.slate);
  const titleLines = doc.splitTextToSize(q.title, W - 2 * M);
  doc.text(titleLines, M, y + 4);
  y += 4 + titleLines.length * 6.4;
  if (q.description) {
    doc.setFont(FAU, 'normal'); doc.setFontSize(9); doc.setTextColor(...BRAND.ink);
    const descLines = doc.splitTextToSize(q.description, W - 2 * M);
    doc.text(descLines.slice(0, 6), M, y + 1.5);
    y += 1.5 + Math.min(descLines.length, 6) * 4.6;
  }
  y += 4;

  /* Items table */
  const col = { desc: M, qty: 116, unit: 130, price: 152, total: RIGHT };
  function tableHeader() {
    doc.setFillColor(...BRAND.slate);
    doc.rect(M, y, W - 2 * M, 8, 'F');
    doc.setFont(FAU, 'normal'); doc.setFontSize(7.4); doc.setTextColor(248, 246, 241);
    doc.setCharSpace(1.2);
    doc.text('DESCRIPTION', col.desc + 2.4, y + 5.2);
    doc.text('QTY', col.qty, y + 5.2);
    doc.text('UNIT', col.unit, y + 5.2);
    doc.text('UNIT PRICE', col.price, y + 5.2);
    doc.text('TOTAL', col.total - 2.4, y + 5.2, { align: 'right' });
    doc.setCharSpace(0);
    y += 8;
  }
  tableHeader();

  q.items.forEach((it) => {
    doc.setFont(FAU, 'normal'); doc.setFontSize(8.8); doc.setTextColor(...BRAND.ink);
    const lines = doc.splitTextToSize(it.description, col.qty - col.desc - 5);
    const rowH = Math.max(7.4, lines.length * 4.2 + 3.2);
    if (y + rowH > H - 22) { doc.addPage(); drawHeader(14); y = 26; tableHeader(); }
    doc.text(lines, col.desc + 2.4, y + 4.6);
    doc.text(String(it.quantity), col.qty, y + 4.6);
    doc.text(it.unit, col.unit, y + 4.6);
    doc.text(money(it.unitPrice), col.price, y + 4.6);
    doc.text(money(it.lineTotal), col.total - 2.4, y + 4.6, { align: 'right' });
    doc.setDrawColor(...BRAND.hairline);
    doc.setLineWidth(0.15);
    doc.line(M, y + rowH, RIGHT, y + rowH);
    y += rowH;
  });
  y += 4;

  /* Totals */
  function totalRow(labelText, value, opts = {}) {
    doc.setFont(opts.head ? CIN : FAU, 'normal');
    doc.setFontSize(opts.head ? 10.5 : 9);
    doc.setTextColor(...(opts.color || BRAND.ink));
    doc.text(labelText, RIGHT - 34, y, { align: 'left' });
    doc.text(value, RIGHT, y, { align: 'right' });
    y += 6.2;
  }
  if (y + 40 > H - 22) { doc.addPage(); drawHeader(14); y = 26; }
  totalRow('Subtotal', money(q.subtotal), { color: BRAND.grey });
  if (q.discount > 0) totalRow('Discount', '-' + money(q.discount), { color: BRAND.boysenberry });
  if (q.taxAmount > 0) totalRow('Tax', money(q.taxAmount), { color: BRAND.grey });
  doc.setDrawColor(...BRAND.slate); doc.setLineWidth(0.35);
  doc.line(RIGHT - 34, y - 4.4, RIGHT, y - 4.4);
  totalRow('Total', money(q.total), { head: true, color: BRAND.slate });
  totalRow(`Deposit due on acceptance (${q.depositPercentage}%)`, money(q.depositAmount), { color: BRAND.sunset });
  totalRow('Balance on delivery', money(q.balanceAmount), { color: BRAND.grey });
  y += 3;

  /* Terms */
  const terms = [
    ['Payment terms', q.paymentTerms],
    ['Revisions', q.revisionTerms],
    ['Usage licence summary', q.usageLicenceSummary]
  ].filter(([, body]) => body);

  terms.forEach(([heading, body]) => {
    ensureSpace(26);
    doc.setFont(CIN, 'normal'); doc.setFontSize(10); doc.setTextColor(...BRAND.slate);
    doc.text(heading, M, y);
    y += 2.4;
    doc.setFont(FAU, 'normal'); doc.setFontSize(8.4); doc.setTextColor(...BRAND.ink);
    const lines = doc.splitTextToSize(body, W - 2 * M);
    doc.text(lines, M, y + 3);
    y += 3 + lines.length * 4.1 + 4;
  });

  /* Secure link */
  if (secureUrl) {
    ensureSpace(14);
    doc.setFont(FAU, 'normal'); doc.setFontSize(8.6); doc.setTextColor(...BRAND.boysenberry);
    const linkLines = doc.splitTextToSize('View and accept this quotation online: ' + secureUrl, W - 2 * M);
    doc.text(linkLines, M, y + 2);
    y += 2 + linkLines.length * 4.2;
  }

  /* Footers */
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BRAND.hairline); doc.setLineWidth(0.2);
    doc.line(M, 285, RIGHT, 285);
    doc.setFont(FAU, 'normal'); doc.setFontSize(7.4); doc.setTextColor(...BRAND.grey);
    doc.text(s.studioName || 'Refilwe Voice Over', M, 289.5);
    doc.text(`${q.reference}  ·  Page ${p} of ${pages}`, RIGHT, 289.5, { align: 'right' });
  }

  doc.save(fileName || `Refilwe-Quotation-${q.reference}.pdf`);
}
