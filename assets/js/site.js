/* Site chrome: injects the shared header, mobile navigation and footer on
 * every public page. Each page contains <header data-header></header> and
 * <footer data-footer></footer>.
 */

const NAV_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/about', label: 'About' },
  { href: '/services', label: 'Services' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/work-with-me', label: 'Work With Me' },
  { href: '/shop', label: 'Audio Shop' },
  { href: '/contact', label: 'Contact' }
];

const FOOTER_SERVICE_LINKS = [
  { href: '/services#commercial', label: 'Commercial and advertising' },
  { href: '/services#corporate', label: 'Corporate narration' },
  { href: '/services#educational', label: 'E-learning and educational' },
  { href: '/services#documentary', label: 'Documentary and storytelling' },
  { href: '/services#ivr', label: 'IVR and telephone' }
];

const SOCIALS = [
  {
    name: 'Instagram',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4.4"/><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor" stroke="none"/></svg>'
  },
  {
    name: 'LinkedIn',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.36V9h3.41v1.56h.05c.47-.9 1.63-1.85 3.36-1.85 3.6 0 4.26 2.37 4.26 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.72v20.55C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.72C24 .77 23.2 0 22.22 0z"/></svg>'
  },
  {
    name: 'X',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.65l-5.22-6.82-5.96 6.82H1.68l7.73-8.84L1.25 2.25h6.82l4.71 6.23 5.46-6.23zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64z"/></svg>'
  }
];

function currentPage() {
  const path = window.location.pathname.replace(/index\.html$/, '').replace(/\/+$/, '') || '/';
  return path;
}

function wordmarkHtml(dark) {
  return `
    <a class="wordmark" href="/" aria-label="Refilwe, home">
      <span class="wordmark__name">REFILWE<span>.</span></span>
      <span class="wordmark__tag">Voice Over Artist</span>
    </a>`;
}

function buildHeader(host) {
  const page = currentPage();
  const links = NAV_LINKS.map((l) => {
    const current = l.href === page ? ' aria-current="page"' : '';
    return `<a href="${l.href}"${current}>${l.label}</a>`;
  }).join('');
  host.innerHTML = `
    <a class="skip-link" href="#main">Skip to content</a>
    <div class="site-header__inner container">
      ${wordmarkHtml()}
      <nav class="main-nav" aria-label="Primary">
        ${links}
        <a class="nav-cta" href="/work-with-me">Enquire</a>
      </nav>
      <button class="menu-btn" type="button" aria-haspopup="dialog" aria-expanded="false">Menu</button>
    </div>`;
  const btn = host.querySelector('.menu-btn');
  const overlay = buildMobileNav();
  btn.addEventListener('click', () => openMobileNav(overlay, btn));
}

function buildMobileNav() {
  const page = currentPage();
  const overlay = document.createElement('div');
  overlay.className = 'mobile-nav';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Site navigation');
  const links = NAV_LINKS.map((l) => {
    const current = l.href === page ? ' aria-current="page"' : '';
    return `<li><a href="${l.href}"${current}>${l.label}</a></li>`;
  }).join('');
  overlay.innerHTML = `
    <div class="mobile-nav__top">
      <span class="wordmark__name">REFILWE<span style="color:var(--gold)">.</span></span>
      <button class="mobile-nav__close" type="button">Close</button>
    </div>
    <ul class="mobile-nav__links">${links}</ul>
    <p class="mobile-nav__foot">Independent voiceover, recorded with care.</p>`;
  document.body.appendChild(overlay);
  overlay.querySelector('.mobile-nav__close').addEventListener('click', () => closeMobileNav(overlay));
  overlay.querySelectorAll('.mobile-nav__links a').forEach((a) => {
    a.addEventListener('click', () => closeMobileNav(overlay));
  });
  return overlay;
}

function openMobileNav(overlay, trigger) {
  overlay.classList.add('is-open');
  document.body.style.overflow = 'hidden';
  const closeBtn = overlay.querySelector('.mobile-nav__close');
  closeBtn.addEventListener('keydown', overlay._escHandler = (e) => {
    if (e.key === 'Escape') closeMobileNav(overlay, trigger);
  });
  closeBtn.focus();
}

function closeMobileNav(overlay, trigger) {
  overlay.classList.remove('is-open');
  document.body.style.overflow = '';
  if (overlay._escHandler) {
    overlay.querySelector('.mobile-nav__close').removeEventListener('keydown', overlay._escHandler);
  }
  if (trigger) trigger.focus();
}

function socialLinkHtml(s) {
  return `<a href="#" class="ph" title="Profile link to be added" aria-label="${s.name} profile, link to be added">${s.svg}<span>${s.name}</span></a>`;
}

function buildFooter(host) {
  const nav = NAV_LINKS.map((l) => `<li><a href="${l.href}">${l.label}</a></li>`).join('');
  const services = FOOTER_SERVICE_LINKS.map((l) => `<li><a href="${l.href}">${l.label}</a></li>`).join('');
  const socials = SOCIALS.map(socialLinkHtml).join('');
  const year = new Date().getFullYear();
  host.innerHTML = `
    <div class="site-footer__top">
      <div class="container footer-grid">
        <div class="footer-col footer-col--brand">
          <span class="wordmark__name">REFILWE<span style="color:var(--sunset)">.</span></span>
          <p class="site-footer__intro">Independent voiceover for brands, agencies, producers and organisations. Recorded with care, delivered ready for use.</p>
        </div>
        <div class="footer-col">
          <h3>Navigate</h3>
          <ul>${nav}</ul>
        </div>
        <div class="footer-col">
          <h3>Services</h3>
          <ul>${services}</ul>
        </div>
        <div class="footer-col">
          <h3>Connect</h3>
          <ul>
            <li><a href="/contact">Contact page</a></li>
            <li><a href="/work-with-me">Start an enquiry</a></li>
          </ul>
          <div class="social-row">${socials}</div>
        </div>
      </div>
    </div>
    <div class="site-footer__bottom container">
      <span>&copy; ${year} Refilwe. All rights reserved.</span>
      <span><a href="/admin/">Administrator access</a></span>
    </div>`;
}

export function socialRow() {
  return SOCIALS.map(socialLinkHtml).join('');
}

export function initSiteChrome() {
  const header = document.querySelector('[data-header]');
  const footer = document.querySelector('[data-footer]');
  if (header) buildHeader(header);
  if (footer) buildFooter(footer);
}

/* Auto-initialise when loaded as a plain module on a public page. */
if (typeof document !== 'undefined' && !document.documentElement.hasAttribute('data-chrome-ready')) {
  document.documentElement.setAttribute('data-chrome-ready', '');
  initSiteChrome();
}
