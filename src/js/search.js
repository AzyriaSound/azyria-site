// search.js — ricerca testuale nei brani, uguale nel catalogo e nel backoffice.
// Cerca in titolo, artista, tag, storia e testo, senza badare a maiuscole, accenti e punteggiatura.
import { tagName } from './i18n.js';
import { parseLrc, songLines } from './lyrics.js';

const plain = (text) => ` ${String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;

const indexed = new WeakMap(); // brano: i suoi testi già pronti

function textsOf(song) {
  if (!indexed.has(song)) {
    const tags = song.tags ?? [];
    // Come nel player, senza le indicazioni tra parentesi quadre.
    const lines = song.lyrics ? songLines({ lyrics: song.lyrics }) : parseLrc(song.synced_lyrics ?? '');
    indexed.set(song, {
      // I tag valgono sia come sono salvati sia con il nome che si vede nella lingua scelta.
      main: plain([song.title, song.artist, ...tags, ...tags.map(tagName)].join(' ')),
      long: plain([song.story, ...lines.map(({ text }) => text)].join(' ')),
    });
  }
  return indexed.get(song);
}

// Nei testi lunghi si cerca dall'inizio delle parole, altrimenti "sol" troverebbe ogni "solo" e "consola".
// Non vale per le scritture che non separano le parole, come cinese e giapponese.
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;

// Restituisce la prova da fare su ogni brano: deve contenere tutte le parole cercate, in qualunque ordine.
export function searchFor(query) {
  const words = plain(query).split(' ').filter(Boolean);
  return (song) => {
    if (!words.length) return true;
    const { main, long } = textsOf(song);
    return words.every((word) => main.includes(word) || long.includes(NO_SPACES.test(word) ? word : ` ${word}`));
  };
}

// Il campo aspetta una breve pausa mentre si scrive. Con Invio si chiude la tastiera del telefono.
export function setupSearch(input, onSearch) {
  input.value = ''; // Firefox, ricaricando, ricorda la ricerca di prima
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => onSearch(input.value), 150);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
}
