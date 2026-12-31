// lyrics.js — testi, tempi e lingue. Usato dalle pagine e dal codice in worker/:
// le righe devono risultare identiche nei due posti, perché la traduzione le segue una per una.

const TIME = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const OFFSET = /\[offset:\s*([+-]?\d+)\s*\]/i;

// Le indicazioni tra parentesi quadre non fanno parte del testo: [Verse 1], **[STROFA 3]**, "parole [sussurrato]",
// anche spezzate su più righe. Al loro posto resta CUE, per distinguere una riga che conteneva solo
// un'indicazione, che sparisce, da una riga vuota, che separa due strofe.
const CUE = '\u0000';
const SECTION = '\u0003'; // si aggiunge a CUE per i titoli delle strofe
const SECTION_NAME = /^\s*(?:(?:final|last|pre|post)[\s-]*)?(?:verse|chorus|bridge|refrain|hook|outro|strofa|ritornello|coro|ponte|finale|estrofa|estribillo|puente|refrão|couplet|strophe)\s*\d*\s*(?:$|[:–—-])/i;
const withoutCues = (text) => text
  .replace(/[*_]*\[([^[\]]{0,300})\][*_]*:?/g, (_, name) => (SECTION_NAME.test(name) ? CUE + SECTION : CUE))
  .replace(/^[ \t]*[*_]*\[[^[\]\n]*$/gm, CUE); // parentesi mai chiusa: va via solo la sua riga
const MARKS = /[\u0000\u0003]/g;
const wasCue = (row) => row.includes(CUE) && !row.replace(MARKS, '').trim();
const clean = (row) => row.replace(MARKS, ' ').replace(/\s+/g, ' ').trim();

const seconds = (min, sec) => Number(min) * 60 + Number(sec.replace(':', '.'));

export const hasTimes = (text) => /^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+/m.test(text ?? '');

// Legge un file .lrc: una riga può avere più tempi, quando il ritornello si ripete.
// Le righe vuote separano le strofe: restano con il tempo della riga che segue e gap = true.
export function parseLrc(lrc) {
  const shift = Number(OFFSET.exec(lrc)?.[1] ?? 0) / 1000;
  const lines = [];
  let gap = false;
  // I tempi hanno anch'essi le parentesi quadre: si mettono da parte mentre si tolgono le indicazioni.
  const kept = withoutCues(lrc.replace(TIME, '\u0001$1:$2\u0002')).replace(/\u0001(.*?)\u0002/g, '[$1]');
  for (const row of kept.split(/\r?\n/)) {
    const times = [...row.matchAll(TIME)];
    if (!times.length) {
      gap ||= !row.trim() || wasCue(row);
      continue;
    }
    const said = row.replace(TIME, '').replace(/<\d{1,3}:[\d.:]+>/g, '');
    if (wasCue(said)) { gap = true; continue; }
    const text = clean(said);
    for (const [, min, sec] of times) {
      const time = Math.max(0, seconds(min, sec) - shift);
      if (gap) lines.push({ time, text: '', gap });
      lines.push({ time, text });
    }
    gap = false;
  }
  // Una sola riga vuota tra le strofe, nessuna all'inizio.
  return lines.sort((a, b) => a.time - b.time).filter((line, i, all) => !line.gap || all[i - 1]?.text);
}

// Intestazioni che i programmi per i sottotitoli aggiungono da soli: [ti:...], [re: Subtitle Edit], [ve: 1.0]...
const HEADER = /^\[?(?:ti|ar|al|au|by|re|ve|la|lr|id|length|offset|tool|encoder|#)\s*:/i;
const isHeader = (row) => HEADER.test(row) && row.startsWith('[') && row.endsWith(']');

export const withoutHeaders = (text) => text.split(/\r?\n/).filter((row) => !isHeader(row.trim())).join('\n').trim();

const stamp = (time) => {
  const cents = Math.round(time * 100);
  const two = (n) => String(n).padStart(2, '0');
  return `${two(Math.floor(cents / 6000))}:${two(Math.floor(cents / 100) % 60)}.${two(cents % 100)}`;
};

// Un .lrc che inizia dal primo verso, senza intestazioni. Lo spostamento dichiarato con [offset:]
// passa nei tempi: togliendo solo la riga, il testo andrebbe fuori sincrono.
export function cleanLrc(lrc) {
  if (!hasTimes(lrc)) return withoutHeaders(lrc ?? '');
  const shift = Number(OFFSET.exec(lrc)?.[1] ?? 0) / 1000;
  const rows = withoutHeaders(lrc.replace(/^\uFEFF/, '')).split('\n').map((row) => row.trimEnd());
  const first = rows.findIndex((row) => {
    const text = row.replace(TIME, '').trim();
    return row.search(TIME) >= 0 && text && !wasCue(withoutCues(text)) && !HEADER.test(text);
  });
  const kept = (first < 0 ? rows : rows.slice(first)).join('\n').trim();
  if (!shift) return kept;
  const moved = (min, sec) => stamp(Math.max(0, seconds(min, sec) - shift));
  return kept.replace(TIME, (_, min, sec) => `[${moved(min, sec)}]`)
    .replace(/<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g, (_, min, sec) => `<${moved(min, sec)}>`);
}

const words = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/['’‘`]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

// Confronta le parole dei due testi, in ordine: così un verso si ritrova anche se in uno dei due
// è unito a un altro, spezzato o scritto un po' diversamente.
// Per ogni riga sincronizzata dà il numero della riga del testo normale, null se non si trova.
function matchRows(rows, plain) {
  const a = rows.flatMap((row, i) => row.map((word) => [word, i]));
  const b = plain.flatMap((line, i) => line.words.map((word) => [word, i]));
  const wide = b.length + 1;
  const best = new Uint16Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * wide + j] = a[i][0] === b[j][0]
        ? best[(i + 1) * wide + j + 1] + 1
        : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
    }
  }
  const found = rows.map(() => []);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i][0] === b[j][0]) found[a[i++][1]].push(b[j++][1]);
    else if (best[(i + 1) * wide + j] >= best[i * wide + j + 1]) i++;
    else j++;
  }
  // Con poche parole in comune la somiglianza è un caso. Altrimenti conta la riga con più parole.
  const count = (list, n) => list.filter((x) => x === n).length;
  return found.map((list, i) => (list.length && list.length >= rows[i].length / 2
    ? list.reduce((top, n) => (count(list, n) > count(list, top) ? n : top))
    : null));
}

// Il testo sincronizzato spesso arriva in un blocco unico: le strofe si prendono dal testo normale.
// Tempi e parole non cambiano. Se i due testi non si somigliano, o quello normale è anch'esso
// un blocco unico, restano le strofe del testo sincronizzato.
export function withVerses(lines, lyrics) {
  const plain = [];
  let verse = 0;
  for (const { text } of songLines({ lyrics })) {
    if (text) plain.push({ words: words(text), verse });
    else verse++;
  }
  const sung = lines.filter((line) => line.text);
  if (!verse || !sung.length) return lines;

  const rows = sung.map((line) => words(line.text));
  const place = matchRows(rows, plain);
  if (place.filter((n) => n !== null).length < sung.length / 2) return lines;
  const group = place.map((n) => (n === null ? null : `0/${plain[n].verse}`));

  // I tratti [inizio, fine) di righe non trovate.
  const missing = () => {
    const runs = [];
    group.forEach((g, i) => {
      if (g !== null) return;
      if (i && group[i - 1] === null) runs.at(-1)[1]++;
      else runs.push([i, i + 1]);
    });
    return runs;
  };

  // Di solito sono un ritornello ripetuto, scritto una volta sola: le sue strofe si cercano in tutto il testo.
  missing().forEach(([from, to], round) => {
    const again = matchRows(rows.slice(from, to), plain);
    if (again.filter((n) => n !== null).length < 2) return;
    again.forEach((n, i) => {
      if (n === null) return;
      place[from + i] = n;
      group[from + i] = `${round + 1}/${plain[n].verse}`;
    });
  });

  // Le altre restano con la strofa di prima, a meno che il testo sincronizzato abbia lì uno stacco
  // suo o che alla strofa dopo manchino proprio le prime righe.
  const own = sung.map((line) => !!lines[lines.indexOf(line) - 1]?.gap);
  for (const [from, to] of missing()) {
    const [before, after] = [group[from - 1], group[to]];
    const verseStart = to < sung.length ? plain.findIndex((line) => line.verse === plain[place[to]].verse) : 0;
    const absent = to < sung.length ? place[to] - verseStart : 0;
    const ownGap = own.slice(from, to + 1).includes(true);
    let now = before ?? after ?? 'inizio';
    for (let i = from; i < to; i++) {
      if (before !== after) {
        if (own[i]) now = own.slice(i + 1, to + 1).includes(true) ? `stacco ${i}` : after ?? `stacco ${i}`;
        else if (!ownGap && after && to - i <= absent) now = after;
      }
      group[i] = now;
    }
  }

  return sung.flatMap((line, i) => (i && group[i] !== group[i - 1] ? [{ time: line.time, text: '', gap: true }, line] : [line]));
}

// Righe da mostrare. time è null quando il testo non è sincronizzato.
export function songLines(song) {
  if (hasTimes(song.synced_lyrics)) return withVerses(parseLrc(song.synced_lyrics), song.lyrics);
  const lines = [];
  const rows = withoutCues((song.lyrics ?? '').trim()).split(/\r?\n/);
  // Le indicazioni spariscono, gli stacchi no. Il titolo di una strofa ([Verse 2], [Coro]) ne segna sempre uno.
  // Le altre possono stare in mezzo a una strofa: valgono come stacco solo se il testo non ha righe vuote.
  const first = rows.findIndex((row) => row.trim() && !wasCue(row));
  const last = rows.findLastIndex((row) => row.trim() && !wasCue(row));
  const spaced = rows.slice(first, last + 1).some((row) => !row.trim());
  for (const row of rows) {
    if (wasCue(row)) {
      if ((!spaced || row.includes(SECTION)) && lines.at(-1)?.text) lines.push({ time: null, text: '' });
      continue;
    }
    const text = row.includes(CUE) ? clean(row) : row.trim();
    if (!text && !lines.at(-1)?.text) continue; // una sola riga vuota tra le strofe
    lines.push({ time: null, text });
  }
  if (lines.length && !lines.at(-1).text) lines.pop();
  return lines;
}

// Dalle righe al formato .lrc, con una riga vuota tra le strofe
export const toLrc = (lines) => lines.map(({ time, text, gap }) => (gap ? '' : `[${stamp(time)}]${text}`)).join('\n');

// Codici delle lingue proposte nei menu; i nomi li fornisce il browser.
export const LANGUAGES = [
  'it', 'en', 'es', 'fr', 'de', 'pt', 'nap', 'scn', 'sc', 'lmo', 'la', 'af', 'am', 'ar', 'az', 'be', 'bg', 'bn', 'bo', 'bs', 'ca',
  'cs', 'cy', 'da', 'el', 'eo', 'et', 'eu', 'fa', 'fi', 'fil', 'ga', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id',
  'is', 'ja', 'ka', 'kk', 'km', 'kn', 'ko', 'lt', 'lv', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'no',
  'pa', 'pl', 'qu', 'ro', 'ru', 'sa', 'si', 'sk', 'sl', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz',
  'vi', 'yo', 'zh', 'zh-TW', 'zu',
];

// Lingue del sito tradotte in automatico. Restano fuori inglese e italiano, scritti a mano, e i dialetti:
// nelle prove il traduttore sbagliava parole di uso comune. Il māori c'è per i testi dei brani, ma la sua
// traduzione automatica non è stata provata.
export const AUTOMATIC_LANGUAGES = LANGUAGES.filter((code) => !['en', 'it', 'nap', 'scn', 'sc', 'lmo', 'mi'].includes(code));

// Alcuni browser non conoscono i nomi di queste lingue.
const LOCAL_NAMES = {
  it: { nap: 'Napoletano', scn: 'Siciliano', sc: 'Sardo', lmo: 'Lombardo', bo: 'Tibetano' },
  en: { nap: 'Neapolitan', scn: 'Sicilian', sc: 'Sardinian', lmo: 'Lombard', bo: 'Tibetan' },
};

export function languageName(code, inLanguage = 'it') {
  const local = LOCAL_NAMES[inLanguage]?.[code];
  if (local) return local;
  try {
    const name = new Intl.DisplayNames([inLanguage], { type: 'language' }).of(code);
    if (name === code) return LOCAL_NAMES.en[code] ?? code;
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  } catch {
    return code;
  }
}

export const languageOptions = (inLanguage = 'it') => LANGUAGES
  .map((code) => ({ code, name: languageName(code, inLanguage) }))
  .sort((a, b) => a.name.localeCompare(b.name, inLanguage));
