/* Shared administrative UI helpers: shell, badges, drawer, toast, formatting.
 * The admin area keeps the Refilwe brand but stays deliberately utilitarian.
 */

const ADMIN_LINKS = [
  { href: '/admin/', label: 'Overview', key: 'overview' },
  { href: '/admin/enquiries', label: 'Enquiries', key: 'enquiries' },
  { href: '/admin/quotations', label: 'Quotations', key: 'quotations' },
  { href: '/admin/payments', label: 'Payments', key: 'payments' },
  { href: '/admin/clients', label: 'Clients', key: 'clients' },
  { href: '/admin/projects', label: 'Projects', key: 'projects' },
  { href: '/admin/portfolio', label: 'Portfolio', key: 'portfolio' },
  { href: '/admin/products', label: 'Shop products', key: 'products' },
  { href: '/admin/orders', label: 'Shop orders', key: 'orders' }
];

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function fmtDate(value) {
  if (!value) return 'Not set';
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtDateTime(value) {
  if (!value) return 'Not set';
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' })
    + ', ' + d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });
}

export function fmtMoney(value) {
  if (value === null || value === undefined || value === '') return 'Not set';
  const n = Number(value);
  if (isNaN(n)) return String(value);
  return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(n);
}

/* Deliberate status colour mapping: no decorative meaning, just readable
 * state at a glance. */
const BADGE_CLASS = {
  'new': 'badge--sunset',
  'awaiting client response': 'badge--gold',
  'awaiting quote': 'badge--gold',
  'awaiting deposit': 'badge--gold',
  'quote sent': 'badge--berry',
  'quoted': 'badge--berry',
  'accepted': 'badge--slate',
  'in production': 'badge--sunset',
  'awaiting review': 'badge--crimson',
  'revision requested': 'badge--crimson',
  'reviewed': 'badge--slate',
  'converted to project': 'badge--slate',
  'completed': 'badge--slate',
  'declined': 'badge--grey',
  'cancelled': 'badge--grey',
  'archived': 'badge--grey',
  'active': 'badge--slate',
  'inactive': 'badge--grey',
  'lead': 'badge--gold'
};

export function badge(status) {
  const key = String(status || '').toLowerCase();
  return `<span class="badge ${BADGE_CLASS[key] || ''}">${escapeHtml(String(status || 'Unknown'))}</span>`;
}

export function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
export function toast(message, type = 'success') {
  let t = document.querySelector('.toast');
  if (!t) {
    t = el(`<div class="toast" role="status" aria-live="polite"></div>`);
    document.body.appendChild(t);
  }
  t.dataset.type = type;
  t.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4200);
}

/* Right hand drawer for detail views and edit forms. */
export function openDrawer(title, bodyEl) {
  closeDrawer();
  const overlay = el('<div class="drawer-overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="drawer__head">
        <h2>${escapeHtml(title)}</h2>
        <button type="button" class="drawer__close">Close</button>
      </div>
      <div class="drawer__body"></div>
    </aside>`);
  drawer.querySelector('.drawer__body').appendChild(bodyEl);
  const close = () => { closeDrawer(); };
  drawer.querySelector('.drawer__close').addEventListener('click', close);
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', drawer._esc = (e) => { if (e.key === 'Escape') close(); });
  document.body.appendChild(overlay);
  document.body.appendChild(drawer);
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => drawer.classList.add('is-open'));
  drawer.querySelector('.drawer__close').focus();
  return drawer;
}

export function closeDrawer() {
  document.querySelectorAll('.drawer').forEach((d) => {
    if (d._esc) document.removeEventListener('keydown', d._esc);
    d.remove();
  });
  document.querySelectorAll('.drawer-overlay').forEach((o) => o.remove());
  document.body.style.overflow = '';
}

/* Administrative shell: injects the sidebar next to the page's own
 * <main class="admin-main"> content. */
export function mountShell(activeKey, supabasePromise) {
  const host = document.querySelector('[data-admin-shell]');
  if (!host) return null;
  const main = host.querySelector('.admin-main');
  const links = ADMIN_LINKS.map((l) => {
    const current = l.key === activeKey ? ' aria-current="page"' : '';
    return `<a href="${l.href}"${current}>${l.label}</a>`;
  }).join('');
  const aside = el(`
    <aside class="admin-side">
      <a class="wordmark" href="/admin/" aria-label="Refilwe administration">
        <span class="wordmark__name">REFILWE.</span>
        <span class="wordmark__tag">Administration</span>
      </a>
      <nav class="admin-nav" aria-label="Administration">${links}</nav>
      <div class="admin-side__foot">
        <a href="/">View the website</a>
        <button type="button" class="admin-logout" data-logout>Sign out</button>
      </div>
    </aside>`);
  host.insertBefore(aside, main);

  aside.querySelector('[data-logout]').addEventListener('click', async () => {
    try {
      const sb = supabasePromise ? await supabasePromise : null;
      if (sb) await sb.auth.signOut();
    } catch (e) { /* still redirect */ }
    window.location.href = '/admin/login';
  });
  return main;
}

export function emptyState(text) {
  return el(`<div class="note-strip">${text}</div>`);
}

export function setupNote() {
  return el(`
    <div class="setup-note">
      <h2>The Supabase backend is not connected yet</h2>
      <p>This area becomes functional once the site configuration is complete:</p>
      <ol>
        <li>Create the Supabase project and run the SQL migrations in <code>supabase/migrations/</code>.</li>
        <li>Fill in <code>assets/js/config.js</code> with the project URL and anon key.</li>
        <li>Create the administrator user in Supabase Authentication and link it to a <code>profiles</code> row.</li>
      </ol>
      <p>Step by step instructions are in the repository README.</p>
    </div>`);
}
