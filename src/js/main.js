// main.js — catalogo, scheda del brano e avvio della pagina
import { fetchPublishedSongs, fetchPublicStats } from './api.js';
import { addToCart, cartButton, openCart, paintCartButtons, setupCart } from './cart.js';
import { createLyricsView } from './lyrics-view.js';
import { t, tagName, tagNames } from './i18n.js';
import { setupFilm } from './film.js';
import { enqueue, markPlaying, onTime, openNowPlaying, playFromTime, playList, playNext, setupPlayer, toggleSong } from './player.js';
import { openAddTo, paintLikes, setupLibrary } from './library.js';
import { allTags, byName, categoryOf, songTags, usedCategories } from './tags.js';
import { escapeHtml as esc } from './text.js';
import { $, coverUrl, el, ICON, share, songLink } from './ui.js';

// --- Stato ---
let allSongs = [];
let visibleSongs = [];
let activeTags = new Set();
let openCategory = null; // categoria di filtri aperta
let openedSong = null; // brano mostrato nella scheda
let lyrics = null; // testo nella scheda del brano

// --- Init ---
async function init() {
  await loadCatalog();
  setupPlayer(allSongs, () => visibleSongs.map((s) => s.id));
  setupModal();
  setupLibrary(allSongs, openModal);
  setupDonate();
  setupCart(allSongs);
  setupPlayAll();
  setupFilm();
  setupFilters();
  setupFilterArrows();
  loadStats();
  openSharedSong();
  window.addEventListener('azyria:page', () => closeModal());
}

async function loadCatalog() {
  allSongs = await fetchPublishedSongs();
  const known = allTags(allSongs);
  for (const song of allSongs) song.tags = songTags(song, known);
  applyFilter();
}

// Nella stessa categoria basta uno dei tag scelti; tra categorie diverse servono tutte: Rap o Trap, e Napoletano.
function applyFilter() {
  const wanted = new Set([...activeTags].map(categoryOf));
  visibleSongs = allSongs.filter((song) => {
    const matched = new Set(song.tags.filter((tag) => activeTags.has(tag)).map(categoryOf));
    return matched.size === wanted.size;
  });
  renderFilters();
  renderCatalog();
}

function filterChip(text, key, { pressed, expanded, className = 'chip', label } = {}) {
  const chip = el('button', className, text);
  chip.type = 'button';
  chip.dataset.key = key;
  if (pressed !== undefined) chip.setAttribute('aria-pressed', pressed);
  if (expanded !== undefined) chip.setAttribute('aria-expanded', expanded);
  if (label) chip.setAttribute('aria-label', label);
  return chip;
}

// Prima le categorie, poi i tag di quella aperta e sotto i filtri attivi, da togliere con un tocco.
function renderFilters() {
  const focused = document.activeElement?.closest('#filterBox')
    && [document.activeElement.parentElement.id, document.activeElement.dataset.key];
  const categories = usedCategories(allSongs);
  const active = [...activeTags];

  $('#filters').replaceChildren(...categories.map(({ name }) => {
    const count = active.filter((tag) => categoryOf(tag) === name).length;
    const chip = filterChip(count ? `${tagName(name)} · ${count}` : tagName(name), name, { expanded: name === openCategory, className: 'chip category' });
    chip.classList.toggle('used', count > 0);
    chip.setAttribute('aria-controls', 'filterTags');
    return chip;
  }));

  const open = categories.find(({ name }) => name === openCategory);
  $('#filterTags').hidden = !open;
  $('#filterTags').setAttribute('aria-label', openCategory ? tagName(openCategory) : '');
  $('#filterTags').replaceChildren(...(open?.tags ?? []).sort((a, b) => byName(tagName(a), tagName(b))).map((tag) =>
    filterChip(tagName(tag), tag, { pressed: activeTags.has(tag) })));

  $('#filterActive').hidden = !active.length;
  $('#filterActive').replaceChildren(...active.map((tag) =>
    filterChip(`${tagName(tag)} ×`, tag, { className: 'tag cursor-pointer !text-sm !px-3 !py-1', label: t('Remove the filter {tag}', { tag: tagName(tag) }) })),
  filterChip(t('Clear filters'), '', { className: 'text-sm underline underline-offset-2 text-zinc-300 px-2 py-1' }));

  if (focused) [...$('#' + focused[0]).children].find((chip) => chip.dataset.key === focused[1])?.focus({ preventScroll: true });
}

function setupFilters() {
  $('#filterBox').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-key]');
    if (!chip) return;
    const { key } = chip.dataset;
    if (chip.parentElement.id === 'filters') {
      openCategory = openCategory === key ? null : key;
      renderFilters();
      return;
    }
    if (!key) activeTags.clear();
    else if (!activeTags.delete(key)) activeTags.add(key);
    applyFilter();
  });
}

// Con il mouse la fila delle categorie si scorre con le frecce.
function setupFilterArrows() {
  const row = $('#filters');
  const touchOnly = matchMedia('(hover: none) and (pointer: coarse)');
  const paint = () => {
    const [prev, next] = [$('#fPrev'), $('#fNext')];
    // Lo spazio delle frecce si conta sempre, altrimenti comparendo e sparendo cambierebbero il risultato.
    const room = row.parentElement.clientWidth;
    const hidden = touchOnly.matches || row.scrollWidth <= room;
    prev.hidden = next.hidden = hidden;
    // Nelle lingue che si leggono da destra scrollLeft è negativo.
    const done = Math.abs(row.scrollLeft);
    prev.disabled = done < 2;
    next.disabled = done + row.clientWidth > row.scrollWidth - 2;
  };
  const move = (way) => row.scrollBy({
    left: way * (document.dir === 'rtl' ? -1 : 1) * row.clientWidth * 0.8,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
  $('#fPrev').addEventListener('click', () => move(-1));
  $('#fNext').addEventListener('click', () => move(1));
  row.addEventListener('scroll', paint, { passive: true });
  touchOnly.addEventListener('change', paint);
  new ResizeObserver(paint).observe(row.parentElement);
  document.fonts?.ready.then(paint);
  paint();
}

function renderCatalog() {
  const container = $('#catalog');
  const empty = $('#empty');
  const count = $('#count');

  if (!container) return;

  if (count) count.textContent = t(visibleSongs.length === 1 ? '{n} song' : '{n} songs', { n: visibleSongs.length });
  if (empty) empty.classList.toggle('hidden', visibleSongs.length > 0);

  container.innerHTML = visibleSongs.map(s => `
    <article id="c${s.id}" class="song">
      <button class="play-cover relative block w-full active:scale-95 transition" data-id="${s.id}" aria-label="${esc(t('Play {title}', { title: s.title }))}">
        <img src="${esc(coverUrl(s))}" alt="${esc(t('Cover of {title}', { title: s.title }))}" class="song-cover">
        <span class="play-icon play-round absolute right-3 bottom-3">${ICON.play}</span>
      </button>
      <div class="p-4">
        <div class="flex flex-wrap gap-1">${tagNames(s.tags, true).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <div class="flex items-start gap-1 mt-2">
          <h3 class="text-lg font-bold flex-1 min-w-0">${esc(s.title)}</h3>
          <button type="button" data-like="${s.id}" class="shrink-0 icon-btn icon-btn-s accent-text"></button>
          <button type="button" data-menu="${s.id}" aria-label="${esc(t('More actions for {title}', { title: s.title }))}" class="shrink-0 icon-btn icon-btn-s text-zinc-300">${ICON.more}</button>
        </div>
        <p class="muted mt-1 line-clamp-3">${esc(s.story)}</p>
        <div class="flex items-center justify-between gap-3 mt-3">
          <button class="open-modal text-sm font-bold link active:scale-95 transition" data-id="${s.id}">${esc(t('Song details'))}</button>
          ${s.master_path ? cartButton('download', s.id, 'chip active:scale-95') : ''}
        </div>
      </div>
    </article>
  `).join('');

  paintCartButtons();
  paintLikes();
  markPlaying();

  const dlSelect = document.querySelector('#dlSong');

  if (dlSelect) {
    dlSelect.innerHTML = visibleSongs.map(s =>
      `<option value="${s.id}">${esc(s.title)}</option>`
    ).join('');
  }

  container.onclick = (e) => {
    const playBtn = e.target.closest('.play-cover');

    if (playBtn) {
      // Il brano in corso va in pausa e riprende, gli altri partono.
      if (!toggleSong(playBtn.dataset.id)) playFrom(playBtn.dataset.id);
      return;
    }

    const modalBtn = e.target.closest('.open-modal');

    if (modalBtn) {
      openModal(modalBtn.dataset.id);
      return;
    }
  };
}

function playFrom(id) {
  const ids = visibleSongs.map(s => s.id);
  if (ids.includes(id)) playList(ids, ids.indexOf(id));
  else playList([id]);
}

function playAll() {
  playList(visibleSongs.map(s => s.id));
}

// --- Modale ---
function setupModal() {
  $('#mClose').addEventListener('click', closeModal);

  $('#mPlay').addEventListener('click', () => {
    if (!openedSong) return;
    playFrom(openedSong.id);
    becomePlayer();
  });
  $('#mNext').addEventListener('click', () => playNext(openedSong.id));
  $('#mQueue').addEventListener('click', () => enqueue(openedSong.id));
  $('#mAdd').addEventListener('click', () => openAddTo(openedSong));

  $('#mShare').addEventListener('click', () => share(`${openedSong.title} · ${openedSong.artist}`, songLink(openedSong)));

  lyrics = createLyricsView($('#mLyrics'), {
    onSeek: (time) => {
      const ids = visibleSongs.map(s => s.id);
      playFromTime(openedSong, ids.includes(openedSong.id) ? ids : [openedSong.id], time);
    },
  });
  // Il testo della scheda segue la musica quando suona proprio quel brano.
  onTime((song, time) => lyrics.tick(song && song === openedSong ? time : -1));

  // Una selezione di testo che finisce fuori dalla scheda non deve chiuderla.
  let pressed = null;
  $('#modal').addEventListener('pointerdown', (e) => { pressed = e.target; });
  $('#modal').addEventListener('click', (e) => {
    if (e.target === $('#modal') && pressed === $('#modal')) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    // Con una finestra aperta sopra la scheda, Esc chiude solo quella.
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeModal();
  });
}

function openModal(id) {
  const song = allSongs.find(s => s.id === id);

  if (!song) return;

  openedSong = song;

  $('#mCover').src = coverUrl(song);
  $('#mTitle').textContent = song.title;
  $('#mTags').innerHTML = tagNames(song.tags).map(t => `<span class="tag">${esc(t)}</span>`).join('');
  $('#mStory').textContent = song.story || '—';

  $('#mArtist').textContent = t('by {artist}', { artist: song.artist });
  $('#mLyricsBox').hidden = !lyrics.show(song);
  renderModalDownload(song);

  $('#mLike').dataset.like = song.id;
  paintLikes();

  $('#modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

// La scheda si trasforma nel player: dove il browser lo permette, la copertina si sposta al suo posto.
function becomePlayer() {
  const swap = () => { closeModal(); openNowPlaying(); };
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    swap();
    return;
  }
  document.documentElement.classList.add('morph');
  const transition = document.startViewTransition(swap);
  transition.ready.catch(() => {}); // senza animazione il cambio avviene comunque
  transition.finished.finally(() => document.documentElement.classList.remove('morph'));
}

// Link condiviso: /brano/nome-del-brano apre la scheda (i primi link erano /?brano=...).
function openSharedSong() {
  const [, section, slug] = location.pathname.split('/');
  const key = section === 'brano' ? decodeURIComponent(slug) : new URLSearchParams(location.search).get('brano');
  if (!key) return;
  history.replaceState(null, '', '/');
  const song = allSongs.find(s => s.slug === key || s.id === key);
  if (song) openModal(song.id);
}

function closeModal() {
  $('#modal').classList.add('hidden');
  document.body.style.overflow = '';
}

function renderModalDownload(song) {
  const style = 'w-full font-bold rounded-full py-3 active:scale-95 transition';
  $('#mDl').innerHTML = [
    song.master_path && cartButton('download', song.id, `${style} bg-[var(--accent)] text-black`),
    song.instrumental_path && cartButton('strumentale', song.id, `${style} bg-[var(--card2)] mt-2`),
  ].filter(Boolean).join('');
  paintCartButtons();
}

// --- Donazioni: mettono il prodotto nel carrello e lo aprono ---
function setupDonate() {
  $('#donate-1')?.addEventListener('click', () => {
    const songId = $('#dlSong')?.value;
    if (!songId) return;
    addToCart('download', songId);
    openCart();
  });

  $('#donate-5')?.addEventListener('click', () => {
    addToCart('canzone');
    openCart();
  });
}

// --- Statistiche ---
async function loadStats() {
  try {
    const stats = await fetchPublicStats();

    $('#st-songs').textContent = stats.songs ?? 0;
    $('#st-plays').textContent = stats.plays ?? 0;
  } catch (e) {
    console.warn('Statistiche non disponibili:', e);
  }
}

function setupPlayAll() {
  document.querySelectorAll('.play-all').forEach((button) => button.addEventListener('click', playAll));
}

// --- Avvio ---
init();
