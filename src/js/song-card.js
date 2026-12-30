// song-card.js — scheda del brano: copertina, storia, testo e comandi. È la stessa nel catalogo e nel backoffice.
import { createLyricsView } from './lyrics-view.js';
import { t, tagNames } from './i18n.js';
import { openAddTo, paintLikes } from './library.js';
import { enqueue, onTime, openNowPlaying, playFromTime, playNext } from './player.js';
import { escapeHtml as esc } from './text.js';
import { $, coverUrl, share, songLink } from './ui.js';

let openedSong = null; // brano mostrato nella scheda
let lyrics = null; // testo nella scheda
let page = null; // ciò che cambia tra catalogo e backoffice

// page: find(id), play(id) dal suo elenco, listIds() i brani in vista, download(song, box) i pulsanti in fondo.
export function setupSongCard(options) {
  page = options;
  $('#mClose').addEventListener('click', closeSongCard);

  $('#mPlay').addEventListener('click', () => {
    if (!openedSong) return;
    page.play(openedSong.id);
    becomePlayer();
  });
  $('#mNext').addEventListener('click', () => playNext(openedSong.id));
  $('#mQueue').addEventListener('click', () => enqueue(openedSong.id));
  $('#mAdd').addEventListener('click', () => openAddTo(openedSong));

  $('#mShare').addEventListener('click', () => share(`${openedSong.title} · ${openedSong.artist}`, songLink(openedSong)));

  lyrics = createLyricsView($('#mLyrics'), {
    onSeek: (time) => {
      const ids = page.listIds(openedSong);
      playFromTime(openedSong, ids.includes(openedSong.id) ? ids : [openedSong.id], time);
    },
  });
  // Il testo della scheda segue la musica quando suona proprio quel brano.
  onTime((song, time) => lyrics.tick(song && song === openedSong ? time : -1));

  // Una selezione di testo che finisce fuori dalla scheda non deve chiuderla.
  let pressed = null;
  $('#modal').addEventListener('pointerdown', (e) => { pressed = e.target; });
  $('#modal').addEventListener('click', (e) => {
    if (e.target === $('#modal') && pressed === $('#modal')) closeSongCard();
  });

  document.addEventListener('keydown', (e) => {
    // Con una finestra aperta sopra la scheda, Esc chiude solo quella.
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeSongCard();
  });
  window.addEventListener('azyria:page', closeSongCard);
}

export function openSongCard(id) {
  const song = page.find(id);
  if (!song) return;

  openedSong = song;

  $('#mCover').src = coverUrl(song);
  $('#mTitle').textContent = song.title;
  $('#mTags').innerHTML = tagNames(song.tags).map(t => `<span class="tag">${esc(t)}</span>`).join('');
  $('#mStory').textContent = song.story ?? '';
  $('#mStoryBox').hidden = !song.story?.trim();

  $('#mArtist').textContent = t('by {artist}', { artist: song.artist });
  $('#mLyricsBox').hidden = !lyrics.show(song);
  $('#mShare').hidden = song.status === 'limbo'; // il link non funzionerebbe
  page.download(song, $('#mDl'));

  $('#mLike').dataset.like = song.id;
  paintLikes();

  $('#modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

// La scheda si trasforma nel player: dove il browser lo permette, la copertina si sposta al suo posto.
function becomePlayer() {
  const swap = () => { closeSongCard(); openNowPlaying(); };
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    swap();
    return;
  }
  document.documentElement.classList.add('morph');
  const transition = document.startViewTransition(swap);
  transition.ready.catch(() => {}); // senza animazione il cambio avviene comunque
  transition.finished.finally(() => document.documentElement.classList.remove('morph'));
}

export function closeSongCard() {
  $('#modal').classList.add('hidden');
  document.body.style.overflow = '';
}
