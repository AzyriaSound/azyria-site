// player.js — player audio basato su URL reali di Supabase Storage
import { publicUrl } from './api.js';

let audio = null;
let queue = [];
let currentIndex = 0;

export function initPlayer() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'metadata';
  audio.addEventListener('ended', () => {
    if (currentIndex < queue.length - 1) {
      currentIndex++;
      playTrack(queue[currentIndex]);
    }
  });
  return audio;
}

export function setQueue(songs) {
  queue = songs;
  currentIndex = 0;
}

export function playTrack(song) {
  if (!audio) initPlayer();
  if (!song.stream_path) {
    console.warn('Brano senza stream_path:', song.title);
    return;
  }
  audio.src = publicUrl('stream', song.stream_path);
  audio.play().catch(err => console.warn('Riproduzione bloccata:', err));

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: 'Azyria',
      album: 'Note Sintetiche',
      artwork: song.cover_path
        ? [{ src: publicUrl('covers', song.cover_path), sizes: '800x800', type: 'image/jpeg' }]
        : [],
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      if (currentIndex > 0) { currentIndex--; playTrack(queue[currentIndex]); }
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      if (currentIndex < queue.length - 1) { currentIndex++; playTrack(queue[currentIndex]); }
    });
  }
}

export function playAll(songs) {
  setQueue(songs);
  if (songs.length > 0) playTrack(songs[0]);
}

export function togglePlay() {
  if (!audio) return;
  if (audio.paused) audio.play();
  else audio.pause();
}
