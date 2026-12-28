
// main.js — collega la grafica del prototipo ai moduli reali
import { supabase, fetchPublishedSongs, fetchSongsByAnyTag, fetchSongsByAllTags, publicUrl, fetchPublicStats } from './api.js';
import { TAGS } from './config.js';
import { hasPlayStatsConsent, initPlayStatsConsent } from './consent.js';

// --- Stato ---
let allSongs = [];
let visibleSongs = [];
let activeTags = new Set();
let filterMode = 'any';
let audio = null;
let queue = [];
let qi = -1;
let currentSong = null;
let lang = 'it';

const MIN_LISTEN_SECONDS = 30;
const recordedSongIds = new Set();
// Ascolto in corso: brano in riproduzione, secondi effettivi, ultima posizione letta.
let listen = { song: null, seconds: 0, lastTime: null, sent: false };
let visitorId = null;

const $ = (sel) => document.querySelector(sel);
const fmt = (s) => s ? Math.floor(s/60) + ':' + String(Math.floor(s%60)).padStart(2, '0') : '–:––';
const IC_PLAY = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const IC_PAUSE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

// --- Identificatore temporaneo e registrazione ascolti ---
function getVisitorId() {
  if (visitorId) return visitorId;

  visitorId = sessionStorage.getItem('azyria_visitor_id');

  if (!visitorId) {
    visitorId = crypto.randomUUID();
    sessionStorage.setItem('azyria_visitor_id', visitorId);
  }

  return visitorId;
}

async function recordPlay(song) {
  if (!hasPlayStatsConsent() || !song?.id || recordedSongIds.has(song.id)) return;

  recordedSongIds.add(song.id);

  try {
    const { error } = await supabase.functions.invoke('record-play', {
      body: {
        songId: song.id,
        visitorId: getVisitorId(),
      },
    });

    if (error) {
      recordedSongIds.delete(song.id);
      console.warn('Registrazione ascolto non riuscita:', error);
    }
  } catch (error) {
    recordedSongIds.delete(song.id);
    console.warn('Errore durante la registrazione ascolto:', error);
  }
}

function startListen(song) {
  listen = { song, seconds: 0, lastTime: null, sent: false };
}

// Somma solo l'avanzamento reale dell'audio: pause e salti non contano.
function trackListen() {
  if (!listen.song || listen.sent) return;

  // Senza consenso non si conta nulla: si parte da zero quando viene dato.
  if (!hasPlayStatsConsent()) {
    startListen(listen.song);
    return;
  }

  if (audio.seeking) {
    listen.lastTime = null;
    return;
  }

  const now = audio.currentTime;
  if (listen.lastTime !== null && now > listen.lastTime) {
    listen.seconds += now - listen.lastTime;
  }
  listen.lastTime = now;

  if (listen.seconds >= MIN_LISTEN_SECONDS) {
    listen.sent = true;
    recordPlay(listen.song);
  }
}

// --- Init ---
async function init() {
  initPlayStatsConsent();

  await loadCatalog();
  setupPlayer();
  setupModal();
  setupDonate();
  setupPlayAll();
  loadStats();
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
    <article id="c${s.id}" class="rounded-2xl bg-[var(--card)] overflow-hidden ${s.id === currentSong?.id ? 'playing' : ''}">
      <button class="play-cover relative block w-full active:scale-95 transition" data-id="${s.id}" aria-label="Riproduci ${s.title}">
        <img src="${s.cover_path ? publicUrl('covers', s.cover_path) : ''}" alt="Copertina di ${s.title}" class="w-full aspect-square object-cover">
        <span class="absolute right-3 bottom-3 w-12 h-12 rounded-full bg-[var(--accent)] text-black flex items-center justify-center shadow-lg">${IC_PLAY}</span>
      </button>
      <div class="p-4">
        <div class="flex flex-wrap gap-1">${(s.tags || []).map(t => `<span class="tag">${t}</span>`).join('')}</div>
        <h3 class="text-lg font-bold mt-2">${s.title}</h3>
        <p class="text-sm text-zinc-400 mt-1 line-clamp-3">${s.story || ''}</p>
        <button class="open-modal mt-3 text-sm font-bold text-violet-300 underline underline-offset-2 active:scale-95 transition" data-id="${s.id}">Scheda Brano →</button>
      </div>
    </article>
  `).join('');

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

// --- Player ---
function setupPlayer() {
  audio = new Audio();
  audio.preload = 'metadata';

  audio.addEventListener('play', () => {
    $('#pBtn').innerHTML = IC_PAUSE;
    $('#pBtn').setAttribute('aria-label', 'Pausa');
  });

  // Un salto interrompe la misura, che riprende dalla nuova posizione.
  audio.addEventListener('seeking', () => {
    listen.lastTime = null;
  });

  audio.addEventListener('pause', () => {
    $('#pBtn').innerHTML = IC_PLAY;
    $('#pBtn').setAttribute('aria-label', 'Play');
  });

  audio.addEventListener('ended', () => {
    if (qi < queue.length - 1) {
      qi++;
      playQ(qi);
    }
  });

  audio.addEventListener('loadedmetadata', () => {
    $('#tDur').textContent = fmt(audio.duration);
  });

  audio.addEventListener('timeupdate', () => {
    trackListen();
    $('#tNow').textContent = fmt(audio.currentTime);
    if (audio.duration) $('#seek').value = (audio.currentTime / audio.duration) * 1000;
  });

  $('#pBtn').innerHTML = IC_PLAY;

  $('#pBtn').addEventListener('click', () => {
    if (qi < 0) playAll();
    else if (audio.paused) audio.play();
    else audio.pause();
  });

  $('#pPrev').addEventListener('click', () => {
    if (qi < 0) playAll();
    else if (audio.currentTime > 3) audio.currentTime = 0;
    else playQ((qi - 1 + queue.length) % queue.length);
  });

  $('#pNext').addEventListener('click', () => {
    if (qi < 0) playAll();
    else playQ((qi + 1) % queue.length);
  });

  $('#seek').addEventListener('change', (e) => {
    if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration;
  });
}

function playQ(i) {
  if (!queue.length) return;

  qi = (i + queue.length) % queue.length;

  const id = queue[qi];
  const song = allSongs.find(s => s.id === id);

  if (!song) return;

  currentSong = song;
  startListen(song);
  audio.src = publicUrl('stream', song.stream_path);
  audio.play().catch(err => console.warn('Riproduzione bloccata:', err));

  $('#pTitle').textContent = song.title;
  $('#pSub').textContent = (song.tags || []).join(' · ');
  $('#pCover').src = song.cover_path ? publicUrl('covers', song.cover_path) : '';

  document.querySelectorAll('#catalog article').forEach(el =>
    el.classList.toggle('playing', el.id === 'c' + song.id)
  );

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: 'Azyria',
      album: 'Note Sintetiche',
    });

    navigator.mediaSession.setActionHandler('previoustrack', () => $('#pPrev').click());
    navigator.mediaSession.setActionHandler('nexttrack', () => $('#pNext').click());
  }
}

function playFrom(id) {
  queue = visibleSongs.map(s => s.id);

  if (!queue.includes(id)) queue = [id];

  playQ(queue.indexOf(id));
}

function playAll() {
  queue = visibleSongs.map(s => s.id);

  if (!queue.length) return;

  playQ(0);
}

// --- Modale ---
function setupModal() {
  $('#mClose').addEventListener('click', closeModal);

  $('#mPlay').addEventListener('click', () => {
    if (currentSong) playFrom(currentSong.id);
  });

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

  currentSong = song;

  $('#mCover').src = song.cover_path ? publicUrl('covers', song.cover_path) : '';
  $('#mTitle').textContent = song.title;
  $('#mTags').innerHTML = (song.tags || []).map(t => `<span class="tag">${t}</span>`).join('');
  $('#mStory').textContent = song.story || '—';

  setLang(lang);
  renderModalDownload(song);

  $('#modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  $('#modal').classList.add('hidden');
  document.body.style.overflow = '';
}

function setLang(l) {
  lang = l;

  const song = currentSong;

  if (!song) return;

  $('#mLyrics').textContent = (l === 'it' ? song.lyrics_it : song.lyrics_en) || '—';
  $('#lgIt').setAttribute('aria-pressed', l === 'it');
  $('#lgEn').setAttribute('aria-pressed', l === 'en');
}

function renderModalDownload(song) {
  $('#mDl').innerHTML = `
    <button class="donate-inline w-full bg-[var(--accent)] text-black font-bold rounded-full py-3 active:scale-95 transition" data-id="${song.id}">
      Dona 1 € per scaricare l'MP3
    </button>
  `;

  $('#mDl').querySelector('.donate-inline').addEventListener('click', () => {
    closeModal();
    donate(song.id, 'download');
  });
}

// --- Donazioni ---
function setupDonate() {
  $('#donate-1')?.addEventListener('click', () => {
    const sel = $('#dlSong');
    const songId = sel ? sel.value : null;
    donate(songId, 'download');
  });

  $('#donate-5')?.addEventListener('click', () => {
    donate(null, 'canzone');
  });
}

async function donate(songId, kind) {
  try {
    const { data, error } = await supabase.functions.invoke('create-checkout', {
      body: { kind, songId },
    });

    if (error) {
      if (error.context) {
        const body = await error.context.text();
        alert(`Errore ${error.context.status}: ${body}`);
      } else {
        alert('Errore: ' + error.message);
      }

      return;
    }

    if (data?.owned) {
      alert('Hai già acquistato questo brano: lo trovi nel tuo account.');
      window.location.href = '/account.html';
      return;
    }

    if (data?.url) window.location.href = data.url;
  } catch (err) {
    alert('Errore: ' + err.message);
  }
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

// --- Popola select "dlSong" ---
function setupPlayAll() {
  $('#play-all')?.addEventListener('click', playAll);
}

// --- Avvio ---
init();
