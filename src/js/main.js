// main.js — catalogo, scheda del brano e avvio della pagina
import { fetchPublishedSongs, fetchPublicStats } from './api.js';
import { TAGS } from './config.js';
import { initPlayStatsConsent } from './consent.js';
import { addToCart, cartButton, openCart, paintCartButtons, setupCart } from './cart.js';
import { markPlaying, playList, setupPlayer } from './player.js';
import { paintLikes, setupLibrary } from './library.js';
import { $, coverUrl, ICON, share, songLink } from './ui.js';

// --- Stato ---
let allSongs = [];
let visibleSongs = [];
let activeTags = new Set();
let filterMode = 'any';
let openedSong = null; // brano mostrato nella scheda
let lang = 'it';

// --- Init ---
async function init() {
  initPlayStatsConsent();

  await loadCatalog();
  setupPlayer(allSongs, () => visibleSongs.map((s) => s.id));
  setupModal();
  setupLibrary(allSongs, openModal);
  setupDonate();
  setupCart(allSongs);
  setupPlayAll();
  loadStats();
  openSharedSong();
}

async function loadCatalog() {
  allSongs = await fetchPublishedSongs();
  applyFilter();
}

function applyFilter() {
  const tags = [...activeTags];

  if (!tags.length) {
    visibleSongs = allSongs;
  } else if (filterMode === 'all') {
    visibleSongs = allSongs.filter(s => tags.every(t => (s.tags || []).includes(t)));
  } else {
    visibleSongs = allSongs.filter(s => tags.some(t => (s.tags || []).includes(t)));
  }

  renderFilters();
  renderCatalog();
}

function renderFilters() {
  const container = $('#filters');
  if (!container) return;

  container.innerHTML = `<button class="chip" aria-pressed="${!activeTags.size}" data-tag="all">Tutti</button>` +
    TAGS.map(t => `<button class="chip" aria-pressed="${activeTags.has(t)}" data-tag="${t}">${t}</button>`).join('');

  container.querySelectorAll('.chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tag;

      if (t === 'all') activeTags.clear();
      else if (activeTags.has(t)) activeTags.delete(t);
      else activeTags.add(t);

      applyFilter();
    });
  });
}

function renderCatalog() {
  const container = $('#catalog');
  const empty = $('#empty');
  const count = $('#count');

  if (!container) return;

  if (count) count.textContent = `${visibleSongs.length} ${visibleSongs.length === 1 ? 'brano' : 'brani'}`;
  if (empty) empty.classList.toggle('hidden', visibleSongs.length > 0);

  container.innerHTML = visibleSongs.map(s => `
    <article id="c${s.id}" class="rounded-2xl bg-[var(--card)] overflow-hidden">
      <button class="play-cover relative block w-full active:scale-95 transition" data-id="${s.id}" aria-label="Riproduci ${s.title}">
        <img src="${coverUrl(s)}" alt="Copertina di ${s.title}" class="w-full aspect-square object-cover">
        <span class="absolute right-3 bottom-3 w-12 h-12 rounded-full bg-[var(--accent)] text-black flex items-center justify-center shadow-lg">${ICON.play}</span>
      </button>
      <div class="p-4">
        <div class="flex flex-wrap gap-1">${(s.tags || []).map(t => `<span class="tag">${t}</span>`).join('')}</div>
        <div class="flex items-start gap-1 mt-2">
          <h3 class="text-lg font-bold flex-1 min-w-0">${s.title}</h3>
          <button type="button" data-like="${s.id}" class="shrink-0 p-1 text-[var(--accent)] active:scale-90 transition"></button>
          <button type="button" data-menu="${s.id}" aria-label="Altre azioni per ${s.title}" class="shrink-0 p-1 text-zinc-300 active:scale-90 transition">${ICON.more}</button>
        </div>
        <p class="text-sm text-zinc-400 mt-1 line-clamp-3">${s.story || ''}</p>
        <div class="flex items-center justify-between gap-3 mt-3">
          <button class="open-modal text-sm font-bold text-violet-300 underline underline-offset-2 active:scale-95 transition" data-id="${s.id}">Scheda Brano →</button>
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
      `<option value="${s.id}">${s.title}</option>`
    ).join('');
  }

  container.onclick = (e) => {
    const playBtn = e.target.closest('.play-cover');

    if (playBtn) {
      playFrom(playBtn.dataset.id);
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
    if (openedSong) playFrom(openedSong.id);
  });

  $('#mShare').addEventListener('click', () => share(`${openedSong.title} · Azyria`, songLink(openedSong)));

  $('#lgIt').addEventListener('click', () => setLang('it'));
  $('#lgEn').addEventListener('click', () => setLang('en'));

  $('#modal').addEventListener('click', (e) => {
    if (e.target === $('#modal')) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

function openModal(id) {
  const song = allSongs.find(s => s.id === id);

  if (!song) return;

  openedSong = song;

  $('#mCover').src = coverUrl(song);
  $('#mTitle').textContent = song.title;
  $('#mTags').innerHTML = (song.tags || []).map(t => `<span class="tag">${t}</span>`).join('');
  $('#mStory').textContent = song.story || '—';

  setLang(lang);
  renderModalDownload(song);

  $('#mLike').dataset.like = song.id;
  paintLikes();

  $('#modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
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

function setLang(l) {
  lang = l;

  const song = openedSong;

  if (!song) return;

  $('#mLyrics').textContent = (l === 'it' ? song.lyrics_it : song.lyrics_en) || '—';
  $('#lgIt').setAttribute('aria-pressed', l === 'it');
  $('#lgEn').setAttribute('aria-pressed', l === 'en');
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
  $('#play-all')?.addEventListener('click', playAll);
}

// --- Avvio ---
init();
