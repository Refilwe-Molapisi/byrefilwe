/* Portfolio page logic.
 * Loads published samples from Supabase when the site is configured,
 * otherwise falls back to the local placeholder catalogue. Renders the
 * category selector and the sample rows with the signature audio player.
 */
import { createAudioPlayer } from '/assets/js/audio-player.js';
import { SAMPLES, CATEGORIES } from '/assets/js/data.js';
import { fetchPublishedSamples } from '/assets/js/supabase.js';
import '/assets/js/site.js';

let samples = SAMPLES.slice();
let activeCategory = 'all';

const catNav = document.getElementById('cat-nav');
const list = document.getElementById('sample-list');
const emptyNote = document.getElementById('portfolio-empty');

function categoryName(slug) {
  const cat = CATEGORIES.find((c) => c.slug === slug);
  return cat ? cat.name : 'Other creative work';
}

function renderCatNav() {
  const counts = {};
  samples.forEach((s) => { counts[s.category] = (counts[s.category] || 0) + 1; });
  const items = [{ slug: 'all', name: 'All samples', count: samples.length }]
    .concat(CATEGORIES.map((c) => ({ slug: c.slug, name: c.name, count: counts[c.slug] || 0 })));
  catNav.innerHTML = '';
  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(activeCategory === item.slug));
    btn.innerHTML = `${item.name}<span class="cat-count">${item.count}</span>`;
    btn.addEventListener('click', () => {
      activeCategory = item.slug;
      const url = new URL(window.location.href);
      if (item.slug === 'all') url.searchParams.delete('category'); else url.searchParams.set('category', item.slug);
      history.replaceState(null, '', url);
      renderCatNav();
      renderSamples();
    });
    catNav.appendChild(btn);
  });
}

function renderSamples() {
  list.innerHTML = '';
  const visible = activeCategory === 'all' ? samples : samples.filter((s) => s.category === activeCategory);
  emptyNote.hidden = visible.length > 0;
  visible.forEach((sample, i) => {
    const row = document.createElement('article');
    row.className = 'sample-row';

    const meta = document.createElement('div');
    meta.className = 'sample-row__meta';
    const chips = [];
    if (sample.featured) chips.push('<span class="chip chip--gold">Featured</span>');
    chips.push(`<span class="chip">${categoryName(sample.category)}</span>`);
    meta.innerHTML = `
      <span class="sample-index">0${i + 1}</span>
      <h3>${sample.title}</h3>
      <p>${sample.description || ''}</p>
      <div>${chips.join(' ')}</div>`;

    const playerWrap = document.createElement('div');
    playerWrap.appendChild(createAudioPlayer({
      src: sample.src,
      title: sample.title,
      category: categoryName(sample.category),
      note: sample.placeholderNote || ''
    }).root);

    row.appendChild(meta);
    row.appendChild(playerWrap);
    list.appendChild(row);
  });
}

function readCategoryFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const cat = params.get('category');
  if (cat && (cat === 'all' || CATEGORIES.some((c) => c.slug === cat))) {
    activeCategory = cat;
  }
}

async function init() {
  readCategoryFromUrl();
  renderCatNav();
  renderSamples();

  try {
    const remote = await fetchPublishedSamples();
    if (remote && remote.length > 0) {
      samples = remote;
      if (activeCategory !== 'all' && !CATEGORIES.some((c) => c.slug === activeCategory)) activeCategory = 'all';
      renderCatNav();
      renderSamples();
    }
  } catch (err) {
    /* keep local catalogue when the backend is unreachable */
    console.warn('Portfolio: could not load samples from the database, using the local catalogue.', err);
  }
}

init();
