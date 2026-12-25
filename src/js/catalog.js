// catalog.js — rendering del catalogo e gestione filtri
import { supabase, fetchPublishedSongs, fetchSongsByAnyTag, publicUrl } from './api.js';
import { playAll } from './player.js';

export async function renderCatalog(containerSelector) {
  const container = document.querySelector(containerSelector);
  if (!container) return;

  const songs = await fetchPublishedSongs();
  renderSongs(container, songs);
  renderStats();
}

export function renderSongs(container, songs) {
  if (!songs.length) {
    container.innerHTML = '<p>Nessun brano pubblicato al momento.</p>';
    return;
  }
  container.innerHTML = songs.map(song => `
    <article class="song-card" data-slug="${song.slug}">
      <img src="${song.cover_path ? publicUrl('covers', song.cover_path) : ''}"
           alt="Copertina di ${song.title}"
           loading="lazy" width="800" height="800">
      <h3>${song.title}</h3>
      <p class="story">${song.story ?? ''}</p>
      <div class="tags">
        ${(song.tags ?? []).map(t => `<span class="tag">${t}</span>`).join('')}
      </div>
      <button class="play-single" data-slug="${song.slug}">▶ Ascolta</button>
      <button class="donate-btn" data-song-id="${song.id}" data-song-title="${song.title}">Dona 1 € — Scarica</button>
    </article>
  `).join('');

  container.querySelectorAll('.play-single').forEach(btn => {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.slug;
      const song = songs.find(s => s.slug === slug);
      if (song) playAll([song]);
    });
  });

  container.querySelectorAll('.donate-btn').forEach(btn => {
    btn.addEventListener('click', () => donate(btn.dataset.songId, btn.dataset.songTitle));
  });
}

// --- Pagamento download 1 € ---
async function donate(songId, songTitle) {
  try {
    const { data, error } = await supabase.functions.invoke('create-checkout', {
      body: { kind: 'download', songId },
    });

    if (error) {
      alert('Errore: ' + error.message);
      return;
    }
    if (data?.error) {
      alert('Errore: ' + data.error);
      return;
    }
    if (data?.url) {
      window.location.href = data.url;
    }
  } catch (err) {
    console.error(err);
    alert('Errore: ' + err.message);
  }
}

export async function applyTagFilter(tags) {
  let songs;
  if (tags.length === 0) {
    songs = await fetchPublishedSongs();
  } else {
    songs = await fetchSongsByAnyTag(tags);
  }
  const container = document.querySelector('#catalog');
  if (container) renderSongs(container, songs);
}

async function renderStats() {
  const el = document.querySelector('#stats');
  if (!el) return;
  try {
    const { fetchPublicStats } = await import('./api.js');
    const stats = await fetchPublicStats();
    el.textContent = `${stats.songs} brani · ${stats.plays} ascolti`;
  } catch (e) {
    console.warn('Statistiche non disponibili:', e);
  }
}
