// song-files.js — legge i dati di un brano da MP3, .json e .lrc e li riscrive nell'MP3
import MP3Tag from './vendor/mp3tag.js';
import { hasTimes, languageName, LANGUAGES, parseLrc, songLines, toLrc } from './lyrics.js';
import { cleanTags } from './text.js';

// Nei tag MP3 le lingue hanno tre lettere, sul sito due.
const ISO3 = {
  it: 'ita', en: 'eng', es: 'spa', fr: 'fra', de: 'deu', pt: 'por', la: 'lat', sc: 'srd', ar: 'ara', el: 'ell',
  ja: 'jpn', ko: 'kor', nl: 'nld', pl: 'pol', ro: 'ron', ru: 'rus', sq: 'sqi', tr: 'tur', uk: 'ukr', zh: 'zho', 'zh-TW': 'zho',
};
const ISO2 = { ...Object.fromEntries(Object.entries(ISO3).map(([two, three]) => [three, two])), zho: 'zh', fre: 'fr', ger: 'de', gre: 'el', dut: 'nl', rum: 'ro', alb: 'sq', chi: 'zh' };

function readLanguage(value) {
  const text = String(value ?? '').trim();
  const code = LANGUAGES.find((c) => c.toLowerCase() === text.toLowerCase()) ?? ISO2[text.toLowerCase()];
  if (code) return code;
  // Anche il nome per esteso: "Italiano", "Neapolitan"...
  return LANGUAGES.find((c) => ['it', 'en'].some((l) => languageName(c, l).toLowerCase() === text.toLowerCase())) ?? null;
}

// Il commento di Suno ("made with suno; ...") non è una descrizione.
const isSunoNote = (text) => /made with suno/i.test(text);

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

export function readMp3(buffer) {
  const { v2 = {}, title } = parse(buffer).tags;
  const found = { title: (v2.TIT2 || title || '').trim() };

  for (const { text } of v2.USLT ?? []) sortLyrics(found, text);
  // format 2: i tempi sono in millisecondi, l'unico caso convertibile
  const sylt = (v2.SYLT ?? []).find((frame) => frame.format === 2 && frame.data?.length);
  if (sylt) {
    found.synced ||= toLrc(sylt.data.map(({ time, line }) => ({ time: time / 1000, text: line.trim() })));
  }

  // La lingua dichiarata accanto al testo non conta: Suno scrive "eng" anche per i brani italiani.
  found.language = readLanguage(v2.TLAN);

  const custom = Object.fromEntries((v2.TXXX ?? []).map((f) => [f.description.toLowerCase(), f.text]));
  const comment = (v2.COMM ?? []).map((f) => f.text).find((text) => text && !isSunoNote(text));
  found.tags = cleanTags(custom.descrizione || custom.description || comment || '');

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

// Riscrive i dati dentro l'MP3 senza toccare l'audio. Restituisce il nuovo file.
export function writeMp3(buffer, song, cover) {
  const original = new Uint8Array(MP3Tag.getAudioBuffer(buffer));
  const mp3 = parse(buffer);
  const v2 = mp3.tags.v2 ??= {};
  mp3.tags.v2Details ??= { version: [3, 0] };
  const language = ISO3[song.language] ?? (song.language?.length === 3 ? song.language : 'und');

  const put = (frame, value) => { if (value) v2[frame] = value; else delete v2[frame]; };
  put('TIT2', song.title);
  put('TPE1', song.artist);
  put('TLAN', song.language && language);
  put('USLT', song.lyrics && [{ language, descriptor: '', text: song.lyrics }]);
  put('SYLT', hasTimes(song.synced_lyrics) && [{
    language, format: 2, type: 1, descriptor: '',
    data: songLines(song).filter((line) => !line.gap).map(({ time, text }) => ({ time: Math.round(time * 1000), line: text })),
  }]);
  put('COMM', song.tags?.length && [{ language, descriptor: '', text: song.tags.join(', ') }]);
  if (cover) v2.APIC = [{ format: cover.type, type: 3, description: 'Cover', data: [...cover.bytes] }];

  mp3.save({ id3v1: { include: false }, id3v2: { include: true, version: 3 } });
  if (mp3.error) throw new Error('Metadati MP3 non salvati: ' + mp3.error);

  // È il file in vendita: si accetta solo se l'audio è rimasto identico.
  const audio = new Uint8Array(MP3Tag.getAudioBuffer(mp3.buffer));
  if (audio.length !== original.length || audio.some((byte, i) => byte !== original[i])) {
    throw new Error('l’audio risulterebbe modificato, file lasciato com’era');
  }
  return new Blob([mp3.buffer], { type: 'audio/mpeg' });
}
