// lyrics-view.js — testo di un brano con menu delle lingue; con i tempi segue la musica
import { lang, t } from './i18n.js';
import { languageName, languageOptions, songLines } from './lyrics.js';
import { el, readStore, toast, writeStore } from './ui.js';

const STORE = 'azyria_lyrics_language';
const translations = new Map(); // "id/lingua" → righe, valide finché la pagina è aperta

async function fetchTranslation(song, language) {
  const key = `${song.id}/${language}`;
  if (!translations.has(key)) {
    const res = await fetch(`/traduzione/${encodeURIComponent(song.slug || song.id)}/${language}`);
    if (!res.ok) throw new Error(`Traduzione non disponibile (${res.status})`);
    translations.set(key, (await res.json()).lines);
  }
  return translations.get(key);
}

// onSeek rende le righe sincronizzate cliccabili. Restituisce { show, tick }.
export function createLyricsView(root, { onSeek } = {}) {
  let song = null;
  let lines = [];
  let nodes = [];
  let active = -1;
  let touchedAt = 0;

  const label = el('label', 'flex items-center justify-between gap-3 mt-4 muted', t('Lyrics language'));
  const select = el('select', 'select min-w-0');
  label.append(select);
  const note = el('p', 'note');
  note.setAttribute('role', 'status');
  const copy = el('button', 'chip shrink-0 ml-auto active:scale-95', t('Copy lyrics'));
  copy.type = 'button';
  const bar = el('div', 'flex items-center justify-between gap-3 mt-2');
  bar.append(note, copy);
  const box = el('div', 'lyrics mt-2');
  root.append(label, bar, box);
  root.hidden = true;

  // Chi scorre il testo a mano non viene riportato subito alla riga cantata.
  for (const event of ['wheel', 'touchmove']) box.addEventListener(event, () => { touchedAt = Date.now(); }, { passive: true });

  // Copia ciò che si vede: l'originale o la traduzione.
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(nodes.map((node) => node.textContent).join('\n').trim());
      toast(t('Lyrics copied'));
    } catch {
      toast(t('Couldn’t copy. Select the lyrics and copy them.'));
    }
  });

  // Selezionare il testo non deve spostare la musica: né trascinando, né con il doppio clic,
  // né con il clic che toglie la selezione.
  const selecting = () => {
    const selection = getSelection();
    return !selection.isCollapsed && selection.containsNode(box, true);
  };
  let hadSelection = false;
  let seekTimer;
  box.addEventListener('pointerdown', () => { hadSelection = selecting(); }, true);
  function seekOnClick(e, time) {
    clearTimeout(seekTimer);
    if (hadSelection || selecting() || e.detail > 1) return;
    // Con il mouse si aspetta un attimo, per capire se arriva un secondo clic.
    seekTimer = setTimeout(() => { touchedAt = 0; onSeek(time); }, e.pointerType === 'touch' ? 0 : 250);
  }

  select.addEventListener('change', () => {
    writeStore(STORE, select.value);
    paint();
  });

  function paintLines(texts) {
    const synced = !!onSeek && lines[0]?.time != null;
    box.toggleAttribute('data-synced', synced);
    nodes = texts.map((text, i) => {
      // Non un <button>: il suo testo non si può selezionare.
      const node = el('div', 'lyrics-line', text);
      if (!text) node.append(el('br')); // così la riga vuota resta anche nel testo copiato
      if (synced && text) {
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
        node.addEventListener('click', (e) => seekOnClick(e, lines[i].time));
        node.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          touchedAt = 0;
          onSeek(lines[i].time);
        });
      }
      return node;
    });
    box.replaceChildren(...nodes);
    const now = active;
    active = -1;
    mark(now);
  }

  async function paint() {
    const [shownSong, language] = [song, select.value];
    const original = lines.map((line) => line.text);
    note.textContent = '';
    if (!language) { paintLines(original); return; }
    box.lang = language;
    if (!translations.has(`${song.id}/${language}`)) {
      note.textContent = t('Translating: {language}…', { language: languageName(language, lang) });
      paintLines(original);
    }
    let texts;
    try {
      texts = await fetchTranslation(song, language);
    } catch (err) {
      console.warn(err);
    }
    // Nel frattempo possono essere cambiati il brano o la lingua.
    if (song !== shownSong || select.value !== language) return;
    if (texts?.length === lines.length) {
      note.textContent = t('Automatic translation');
      paintLines(texts);
    } else {
      note.textContent = t('The translation isn’t available right now. Here are the original lyrics.');
    }
  }

  function mark(i) {
    if (i === active) return;
    nodes[active]?.removeAttribute('aria-current');
    active = i;
    const node = nodes[i];
    if (!node) return;
    node.setAttribute('aria-current', 'true');
    if (Date.now() - touchedAt < 4000 || selecting()) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: node.offsetTop - (box.clientHeight - node.offsetHeight) / 2, behavior: smooth ? 'smooth' : 'auto' });
  }

  return {
    // Mostra il testo del brano. Restituisce false se il brano non ne ha uno.
    show(next) {
      if (next === song) return lines.length > 0;
      song = next;
      lines = songLines(song);
      active = -1;
      root.hidden = !lines.length;
      box.scrollTop = 0;
      if (!lines.length) return false;

      const own = song.language ? ` (${languageName(song.language, lang)})` : '';
      select.replaceChildren(
        new Option(t('Original') + own, ''),
        ...languageOptions(lang).filter(({ code }) => code !== song.language).map(({ code, name }) => new Option(name, code)),
      );
      select.value = readStore(STORE, '') || '';
      if (select.selectedIndex < 0) select.value = '';
      paint();
      return true;
    },
    tick(time) {
      if (!onSeek || lines[0]?.time == null) return;
      let i = -1;
      while (i + 1 < lines.length && lines[i + 1].time <= time + 0.15) i++;
      mark(i);
    },
  };
}
