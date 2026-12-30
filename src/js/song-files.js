// song-files.js — legge i dati di un brano da MP3, .json e .lrc e li riscrive nell'MP3
import MP3Tag from './vendor/mp3tag.js';
import { hasTimes, languageName, LANGUAGES, parseLrc, songLines, toLrc } from './lyrics.js';
import { cleanTags, languageFromTags, sortTags } from './tags.js';

// Nei tag MP3 le lingue hanno tre lettere, sul sito due.
const ISO3 = {
  af: 'afr', am: 'amh', ar: 'ara', az: 'aze', be: 'bel', bg: 'bul', bn: 'ben', bo: 'bod', bs: 'bos', ca: 'cat', cs: 'ces',
  cy: 'cym', da: 'dan', de: 'deu', el: 'ell', en: 'eng', eo: 'epo', es: 'spa', et: 'est', eu: 'eus', fa: 'fas',
  fi: 'fin', fr: 'fra', ga: 'gle', gl: 'glg', gu: 'guj', he: 'heb', hi: 'hin', hr: 'hrv', hu: 'hun', hy: 'hye',
  id: 'ind', is: 'isl', it: 'ita', ja: 'jpn', ka: 'kat', kk: 'kaz', km: 'khm', kn: 'kan', ko: 'kor', la: 'lat',
  lt: 'lit', lv: 'lav', mk: 'mkd', ml: 'mal', mn: 'mon', mr: 'mar', ms: 'msa', mt: 'mlt', my: 'mya', ne: 'nep',
  nl: 'nld', no: 'nor', pa: 'pan', pl: 'pol', pt: 'por', qu: 'que', ro: 'ron', ru: 'rus', sa: 'san', sc: 'srd', si: 'sin',
  sk: 'slk', sl: 'slv', sq: 'sqi', sr: 'srp', sv: 'swe', sw: 'swa', ta: 'tam', te: 'tel', th: 'tha', tr: 'tur',
  uk: 'ukr', ur: 'urd', uz: 'uzb', vi: 'vie', yo: 'yor', zh: 'zho', zu: 'zul', 'zh-TW': 'zho',
};
// Al ritorno valgono anche i vecchi codici di alcune lingue.
const ISO2 = {
  ...Object.fromEntries(Object.entries(ISO3).map(([two, three]) => [three, two])), zho: 'zh', chi: 'zh', alb: 'sq', arm: 'hy', baq: 'eu',
  bur: 'my', cze: 'cs', dut: 'nl', fre: 'fr', geo: 'ka', ger: 'de', gre: 'el', ice: 'is', mac: 'mk', may: 'ms', per: 'fa', rum: 'ro', slo: 'sk', tib: 'bo', wel: 'cy',
};

function readLanguage(value) {
  const text = String(value ?? '').trim();
  const code = LANGUAGES.find((c) => c.toLowerCase() === text.toLowerCase()) ?? ISO2[text.toLowerCase()];
  if (code) return code;
  // Anche il nome per esteso: "Italiano", "Neapolitan"...
  return LANGUAGES.find((c) => ['it', 'en'].some((l) => languageName(c, l).toLowerCase() === text.toLowerCase())) ?? null;
}

// La "Descrizione" di Kid3, il programma con cui Azyria compila i brani, è il campo TIT3: contiene i tag.
const DESCRIPTION = 'TIT3';
const CUSTOM_DESCRIPTION = /^(descrizione|description)$/i; // lo stesso dato, scritto da altri programmi
const STORY = 'Storia'; // campo libero: per lo storytelling non ne esiste uno standard

function parse(buffer) {
  const mp3 = new MP3Tag(buffer);
  mp3.read();
  if (mp3.error) throw new Error('Metadati MP3 non leggibili: ' + mp3.error);
  return mp3;
}

// Testo normale o sincronizzato: alcuni programmi salvano i tempi nel campo del testo semplice.
function sortLyrics(found, text) {
  if (!text?.trim()) return;
  if (hasTimes(text)) found.synced ||= text.trim();
  else found.lyrics ||= text.trim();
}

// Il campo SYLT ("Testo sincronizzato") non prevede righe vuote: le strofe si ritrovano
// confrontando le righe con quelle del testo normale, che le conserva.
function withParagraphs(lines, lyrics) {
  const key = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const rows = [];
  let gap = false;
  for (const { text } of songLines({ lyrics })) {
    if (text) rows.push({ key: key(text), gap });
    gap = !text;
  }
  let next = 0;
  return toLrc(lines).split('\n').map((row, i) => {
    // Si cerca poco avanti: più in là la stessa riga sarebbe un altro ritornello.
    const step = lines[i].text ? rows.slice(next, next + 8).findIndex((r) => r.key === key(lines[i].text)) : -1;
    if (step < 0) return row;
    next += step + 1;
    return rows[next - 1].gap && i > 0 ? `\n${row}` : row;
  }).join('\n');
}

export function readMp3(buffer) {
  const { v2 = {}, title } = parse(buffer).tags;
  const found = { title: (v2.TIT2 || title || '').trim() };

  for (const { text } of v2.USLT ?? []) sortLyrics(found, text);
  // format 2: i tempi sono in millisecondi, l'unico caso convertibile
  const sylt = (v2.SYLT ?? []).find((frame) => frame.format === 2 && frame.data?.length);
  if (sylt) {
    const lines = sylt.data.map(({ time, line }) => ({ time: time / 1000, text: line.trim() }));
    found.synced ||= withParagraphs(lines, found.lyrics);
  }

  // La lingua dichiarata accanto al testo non conta: Suno scrive "eng" anche per i brani italiani.
  found.language = readLanguage(v2.TLAN);

  const custom = v2.TXXX ?? [];
  found.tags = cleanTags(v2[DESCRIPTION]?.trim() || custom.find((f) => CUSTOM_DESCRIPTION.test(f.description))?.text || '');
  found.language ??= languageFromTags(found.tags);
  found.story = custom.find((f) => f.description === STORY)?.text.trim();

  const picture = v2.APIC?.[0];
  if (picture) found.cover = new Blob([new Uint8Array(picture.data)], { type: picture.format });
  return found;
}

export function readJson(text) {
  // "Testo sincronizzato", "testo_sincronizzato" e "testoSincronizzato" sono la stessa chiave.
  const data = {};
  for (const [key, value] of Object.entries(JSON.parse(text))) {
    data[key.toLowerCase().replace(/[^a-z]/g, '')] = value;
  }
  const pick = (...keys) => keys.map((key) => data[key]).find((value) => value != null && value !== '');

  const found = { title: String(pick('titolo', 'title') ?? '').trim() };
  for (const value of [pick('testosincronizzato', 'syncedlyrics', 'lrc'), pick('testi', 'testo', 'lyrics', 'lyricsit')]) {
    sortLyrics(found, Array.isArray(value) ? value.join('\n') : value && String(value));
  }
  found.language = readLanguage(pick('lingua', 'language', 'lang'));
  found.tags = cleanTags(pick('descrizione', 'description', 'tags', 'tag'));
  found.language ??= languageFromTags(found.tags);
  found.story = String(pick('storia', 'story') ?? '').trim();
  return found;
}

// Prima l'MP3, poi il file .lrc, infine il .json: ogni dato viene dal primo che lo contiene.
export function mergeDetails(...sources) {
  const details = {};
  for (const source of sources.filter(Boolean)) {
    for (const [key, value] of Object.entries(source)) {
      const empty = value == null || value === '' || value.length === 0;
      if (!empty && details[key] === undefined) details[key] = value;
    }
  }
  if (details.synced && !details.lyrics) details.lyrics = plainText(details.synced);
  return details;
}

export const plainText = (lrc) => parseLrc(lrc).map((line) => line.text).join('\n').replace(/\n{3,}/g, '\n\n').trim();

const WEBSITE = 'https://slopifytheair.com'; // campo WOAR, che Kid3 chiama "Sito web"

// Riscrive i dati dentro l'MP3 senza toccare l'audio. Restituisce il nuovo file.
// Con source, i metadati di partenza sono quelli di quell'altro MP3.
export function writeMp3(buffer, song, cover, source) {
  const original = new Uint8Array(MP3Tag.getAudioBuffer(buffer));
  const mp3 = parse(buffer);
  if (source) {
    const { v2, v2Details } = parse(source).tags;
    const length = mp3.tags.v2?.TLEN; // la durata dichiarata resta quella di questo audio
    mp3.tags.v2 = { ...v2, TLEN: length };
    if (!length) delete mp3.tags.v2.TLEN;
    mp3.tags.v2Details = v2Details;
  }
  const v2 = mp3.tags.v2 ??= {};
  mp3.tags.v2Details ??= { version: [3, 0] };
  const language = ISO3[song.language] ?? (song.language?.length === 3 ? song.language : 'und');

  const put = (frame, value) => { if (value) v2[frame] = value; else delete v2[frame]; };
  put('TIT2', song.title);
  put('TPE1', song.artist);
  put('WOAR', WEBSITE);
  put('TLAN', song.language && language);
  put('USLT', song.lyrics && [{ language, descriptor: '', text: song.lyrics }]);
  // L'a capo davanti a ogni riga dice ai programmi come Kid3 che la riga è nuova.
  put('SYLT', hasTimes(song.synced_lyrics) && [{
    language, format: 2, type: 1, descriptor: '',
    data: songLines(song).filter((line) => !line.gap).map(({ time, text }) => ({ time: Math.round(time * 1000), line: `\n${text}` })),
  }]);
  const tags = song.tags && sortTags(song.tags).join(', ');
  put(DESCRIPTION, tags);
  // Il commento resta com'è, a meno che contenga i tag: il sito prima li scriveva lì.
  const comments = (v2.COMM ?? []).filter((f) => f.text !== tags);
  put('COMM', comments.length && comments);
  const custom = (v2.TXXX ?? []).filter((f) => f.description !== STORY && !CUSTOM_DESCRIPTION.test(f.description));
  if (song.story) custom.push({ description: STORY, text: song.story });
  put('TXXX', custom.length && custom);
  if (cover) v2.APIC = [{ format: cover.type, type: 3, description: 'Cover', data: [...cover.bytes] }];

  // UTF-16: con la versione 3 dei tag l'UTF-8 non è previsto e alcuni programmi sbagliano gli accenti.
  mp3.save({ encoding: 'utf-16', id3v1: { include: false }, id3v2: { include: true, version: 3 } });
  if (mp3.error) throw new Error('Metadati MP3 non salvati: ' + mp3.error);

  // È il file in vendita: si accetta solo se l'audio è rimasto identico.
  const audio = new Uint8Array(MP3Tag.getAudioBuffer(mp3.buffer));
  if (audio.length !== original.length || audio.some((byte, i) => byte !== original[i])) {
    throw new Error('l’audio risulterebbe modificato, file lasciato com’era');
  }
  return new Blob([mp3.buffer], { type: 'audio/mpeg' });
}
