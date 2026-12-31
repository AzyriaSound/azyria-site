// film.js — il filmato in cima alla home: parte senza audio e si ferma sul logo
import { t } from './i18n.js';
import { pauseSong } from './player.js';
import { $ } from './ui.js';

export function setupFilm() {
  const film = $('#film');
  const button = $('#filmSound');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const paint = () => {
    button.textContent = t(film.ended ? 'Replay the film' : film.muted || film.paused ? 'Hear the film' : 'Mute the film');
  };
  button.addEventListener('click', () => {
    if (film.ended || film.muted || film.paused) {
      // Con l'audio si riparte dall'inizio, e la musica del player lascia spazio.
      pauseSong();
      film.muted = false;
      film.currentTime = 0;
      film.play().catch((err) => console.warn('Filmato non avviato:', err));
    } else {
      film.muted = true;
    }
    paint();
  });
  for (const event of ['play', 'pause', 'ended', 'volumechange']) film.addEventListener(event, paint);
  // Quando parte un brano il filmato torna muto.
  window.addEventListener('azyria:play', () => { film.muted = true; });
  // Il filmato suona e si muove solo quando si guarda la home.
  const watch = () => {
    if (document.hidden || film.closest('[hidden]')) {
      film.pause();
      film.muted = true;
    } else if (!still && !film.ended) film.play().catch(() => {}); // se il browser non lo permette resta l'immagine
  };
  window.addEventListener('azyria:page', watch);
  document.addEventListener('visibilitychange', watch);
  watch();
  paint();
}
