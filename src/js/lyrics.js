// lyrics.js — testi, tempi e lingue. Usato dalle pagine e dal codice in worker/:
// le righe devono risultare identiche nei due posti, perché la traduzione le segue una per una.

const TIME = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const SECTION = /^\[[^\]]*\]$/; // [Verse 1], [Chorus]...

const seconds = (min, sec) => Number(min) * 60 + Number(sec.replace(':', '.'));

export const hasTimes = (text) => /^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+/m.test(text ?? '');

// Legge un file .lrc: una riga può avere più tempi, quando il ritornello si ripete.
// Le righe vuote separano le strofe: restano con il tempo della riga che segue e gap = true.
export function parseLrc(lrc) {
  const shift = Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(lrc)?.[1] ?? 0) / 1000;
  const lines = [];
  let gap = false;
  for (const row of lrc.split(/\r?\n/)) {
    const times = [...row.matchAll(TIME)];
    if (!times.length) {
      gap ||= !row.trim() || SECTION.test(row.trim());
      continue;
    }
    const text = row.replace(TIME, '').replace(/<\d{1,3}:[\d.:]+>/g, '').replace(/\s+/g, ' ').trim();
    if (SECTION.test(text)) { gap = true; continue; }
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

// Righe da mostrare. time è null quando il testo non è sincronizzato.
export function songLines(song) {
  if (hasTimes(song.synced_lyrics)) return parseLrc(song.synced_lyrics);
  const lines = [];
  for (const row of (song.lyrics ?? '').split(/\r?\n/)) {
    const text = row.trim();
    if (SECTION.test(text)) continue;
    if (!text && !lines.at(-1)?.text) continue; // una sola riga vuota tra le strofe
    lines.push({ time: null, text });
  }
  if (lines.length && !lines.at(-1).text) lines.pop();
  return lines;
}

// Da [secondi, testo] al formato .lrc
export function toLrc(lines) {
  return lines.map(({ time, text }) => {
    const cents = Math.round(time * 100);
    const two = (n) => String(n).padStart(2, '0');
    return `[${two(Math.floor(cents / 6000))}:${two(Math.floor(cents / 100) % 60)}.${two(cents % 100)}]${text}`;
  }).join('\n');
}

// Codici delle lingue proposte nei menu; i nomi li fornisce il browser.
export const LANGUAGES = [
  'it', 'en', 'es', 'fr', 'de', 'pt', 'nap', 'scn', 'sc', 'lmo', 'la', 'af', 'am', 'ar', 'az', 'be', 'bg', 'bn', 'bo', 'bs', 'ca',
  'cs', 'cy', 'da', 'el', 'eo', 'et', 'eu', 'fa', 'fi', 'fil', 'ga', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id',
  'is', 'ja', 'ka', 'kk', 'km', 'kn', 'ko', 'lt', 'lv', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt', 'my', 'ne', 'nl', 'no',
  'pa', 'pl', 'qu', 'ro', 'ru', 'sa', 'si', 'sk', 'sl', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz',
  'vi', 'yo', 'zh', 'zh-TW', 'zu',
];

// Lingue del sito tradotte in automatico. Restano fuori inglese e italiano, scritti a mano, e i dialetti:
// nelle prove il traduttore sbagliava parole di uso comune.
export const AUTOMATIC_LANGUAGES = LANGUAGES.filter((code) => !['en', 'it', 'nap', 'scn', 'sc', 'lmo'].includes(code));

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
