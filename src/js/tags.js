// tags.js — le categorie dei tag. Backoffice, catalogo, metadati MP3 e anteprime usano questo elenco.
// Nel database e nella Descrizione dell'MP3 i tag restano un elenco unico: la categoria si ricava da qui,
// perciò ogni tag deve comparire una volta sola. Chi sta in due categorie porta una precisazione
// tra parentesi, che sul sito non si vede (HIDDEN).

import { TAGS_EN } from './tags-en.js';

const az = (text) => text.split(', ').sort((a, b) => a.localeCompare(b, 'it'));

const HIDDEN = / \((?:momento d’ascolto|tipo di brano)\)$/;

// Codice usato per testi e traduzioni, nome originale, nome inglese. Le prime cinque restano in cima.
const FIRST_LANGUAGES = [['it', 'Italiano'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['pt', 'Português']];
const OTHER_LANGUAGES = [
  ['de', 'Deutsch', 'German'], ['ro', 'Română', 'Romanian'], ['nl', 'Nederlands', 'Dutch'], ['sv', 'Svenska', 'Swedish'],
  ['no', 'Norsk', 'Norwegian'], ['da', 'Dansk', 'Danish'], ['fi', 'Suomi', 'Finnish'], ['is', 'Íslenska', 'Icelandic'],
  ['ga', 'Gaeilge', 'Irish'], ['ca', 'Català', 'Catalan'], ['eu', 'Euskara', 'Basque'], ['gl', 'Galego', 'Galician'],
  ['pl', 'Polski', 'Polish'], ['cs', 'Čeština', 'Czech'], ['sk', 'Slovenčina', 'Slovak'], ['sl', 'Slovenščina', 'Slovenian'],
  ['hr', 'Hrvatski', 'Croatian'], ['hu', 'Magyar', 'Hungarian'], ['sq', 'Shqip', 'Albanian'], ['et', 'Eesti', 'Estonian'],
  ['lv', 'Latviešu', 'Latvian'], ['lt', 'Lietuvių', 'Lithuanian'], ['mt', 'Malti', 'Maltese'], ['tr', 'Türkçe', 'Turkish'],
  ['vi', 'Tiếng Việt', 'Vietnamese'], ['id', 'Bahasa Indonesia', 'Indonesian'], ['fil', 'Filipino', 'Filipino'],
  ['mi', 'Te reo Māori', 'Māori'], ['sw', 'Kiswahili', 'Swahili'], ['yo', 'Yorùbá', 'Yoruba'], ['zu', 'isiZulu', 'Zulu'], ['qu', 'Runasimi', 'Quechua'],
  ['la', 'Latina', 'Latin'], ['eo', 'Esperanto', 'Esperanto'], ['el', 'Ελληνικά', 'Greek'], ['ru', 'Русский', 'Russian'],
  ['uk', 'Українська', 'Ukrainian'], ['bg', 'Български', 'Bulgarian'], ['sr', 'Српски', 'Serbian'], ['ar', 'العربية', 'Arabic'],
  ['he', 'עברית', 'Hebrew'], ['fa', 'فارسی', 'Persian'], ['hi', 'हिन्दी', 'Hindi'], ['bn', 'বাংলা', 'Bengali'],
  ['pa', 'ਪੰਜਾਬੀ', 'Punjabi'], ['ta', 'தமிழ்', 'Tamil'], ['ur', 'اردو', 'Urdu'], ['sa', 'संस्कृतम्', 'Sanskrit'],
  ['zh', '中文', 'Chinese'], ['ja', '日本語', 'Japanese'], ['ko', '한국어', 'Korean'], ['th', 'ไทย', 'Thai'],
  ['bo', 'བོད་སྐད་', 'Tibetan'], ['am', 'አማርኛ', 'Amharic'], ['ka', 'ქართული', 'Georgian'], ['hy', 'Հայերեն', 'Armenian'],
].sort((a, b) => a[2].localeCompare(b[2], 'en'))
  .map(([code, name, english]) => [code, name === english ? name : `${name} (${english})`, name, english]);

// Nomi originali, per il menu della lingua: non tutti i browser li conoscono.
export const NATIVE_NAMES = Object.fromEntries([...FIRST_LANGUAGES, ...OTHER_LANGUAGES.map(([code, , name]) => [code, name])]);

const LANGUAGE_TAGS = new Map([
  ...[...FIRST_LANGUAGES, ...OTHER_LANGUAGES].map(([code, tag]) => [code, tag]),
  ['nap', 'Napoletano'], ['scn', 'Siciliano'], ['sc', 'Sardo'],
]);

const INSTRUMENTAL = 'Strumentale';

// groups: titoletti che si vedono solo nel backoffice. mixed: nel catalogo i gruppi si fondono in ordine alfabetico.
export const CATEGORIES = [
  { name: 'Lingua', tags: [...FIRST_LANGUAGES, ...OTHER_LANGUAGES].map(([, tag]) => tag) },
  {
    name: 'Dialetto',
    mixed: true,
    groups: {
      Nord: az('Valdostano, Piemontese, Genovese, Milanese, Bergamasco, Trentino, Ladino, Veneto, Friulano, Triestino, Emiliano, Romagnolo'),
      Centro: az('Toscano, Umbro, Marchigiano, Romanesco'),
      'Sud e isole': az('Abruzzese, Molisano, Napoletano, Barese, Salentino, Lucano, Calabrese, Siciliano, Sardo'),
    },
  },
  { name: 'Genere', tags: az('Pop, Rock, Hip Hop, Rap, Trap, R&B, Soul, Funk, Jazz, Blues, Elettronica, House, Techno, Trance, Drum and Bass, Dubstep, Ambient, Metal, Punk, Indie, Alternative, Folk, Country, Reggae, Dub, Ska, Latin, Afrobeats, Disco, Classica, Opera, Gospel, World, Cantautorato, Colonna sonora, New Age, Sperimentale') },
  {
    name: 'Generi intermedi',
    groups: {
      Ambient: az('Dark Ambient'),
      Classica: az('Neoclassica'),
      Dub: az('Psydub'),
      Elettronica: az('Chillout, Downtempo, Folktronica, Industrial, Synthwave'),
      Folk: az('Indie Folk, Neofolk'),
      'Hip Hop': az('Boom Bap, Lo-fi Hip Hop, Trip Hop'),
      House: az('Afro House, Deep House, Tech House'),
      Jazz: az('Acid Jazz, Electro Swing, Jazz Fusion'),
      Latin: az('Bossa Nova, Flamenco Fusion, Reggaeton'),
      Metal: az('Folk Metal, Nu Metal, Symphonic Metal'),
      Pop: az('Dance Pop, Dream Pop, Electro Pop, Indie Pop, Latin Pop, Synth Pop'),
      Rap: az('Conscious Rap, Pop Rap'),
      Reggae: az('Dancehall'),
      Rock: az('Blues Rock, Folk Rock, Hard Rock, Indie Rock, Pop Rock, Post Rock, Punk Rock, Rap Rock, Rock Progressivo, Rock Psichedelico'),
      Soul: az('Neo Soul'),
      Techno: az('Melodic Techno'),
      Trance: az('Psytrance'),
      Trap: az('Drill, Emo Trap'),
    },
  },
  { name: 'Mood', tags: az('Felice, Energico, Euforico, Motivante, Romantico, Sensuale, Dolce, Nostalgico, Malinconico, Triste, Rabbioso, Ribelle, Oscuro, Inquietante, Misterioso, Epico, Drammatico, Rilassante, Sereno, Sognante, Ipnotico, Introspettivo, Ironico, Speranzoso') },
  { name: 'Spiritualità ed esoterismo', tags: az('Misticismo, Esoterismo, Sciamanesimo, Ayahuasca, Piante Sacre, Icaros, Medicine Music, Cerimonia, Rituale, Mantra, Kirtan, Meditazione, Trance Sciamanica, Alchimia, Ermetismo, Gnosticismo, Cabala, Tarocchi, Astrologia, Numerologia, Magia, Paganesimo, Sufismo, Buddhismo, Induismo, Guarigione, Risveglio, Natura Sacra, Cosmo') },
  { name: 'Tipo di brano', tags: az('Originale, Cover, Remix, Strumentale, Acustico, Live, Demo, A cappella, Duetto, Parlato, Radio Edit, Versione estesa, Intro, Interludio, Colonna sonora (tipo di brano), Brano su richiesta') },
  { name: 'Tema del testo', tags: az('Amore, Amicizia, Famiglia, Libertà, Società, Politica, Satira, Natura, Viaggio, Morte e Rinascita, Lavoro, Città') },
  { name: 'Momento d’ascolto', tags: az('Allenamento, Studio, Lavoro (momento d’ascolto), Guida, Festa, Relax, Sonno, Yoga, Cena') },
  { name: 'Voce', tags: ['Maschile', 'Femminile', 'Mista', 'Coro'] },
  { name: 'Ritmo', tags: ['Lento', 'Medio', 'Veloce'] },
  { name: 'Strumento in evidenza', tags: az('Chitarra, Pianoforte, Basso, Violino, Fiati, Synth, Tamburo, Handpan, Flauto, Didgeridoo') },
  { name: 'Atmosfera sonora', tags: ['Antica', 'Anni ’60', 'Anni ’70', 'Anni ’80', 'Anni ’90', 'Anni 2000', 'Contemporanea', 'Futuristica'] },
  { name: 'Contenuto', tags: ['Esplicito', 'Adatto a tutti'] },
  { name: 'Anno', tags: ['2025', '2026'] },
];
for (const category of CATEGORIES) {
  category.tags ??= Object.values(category.groups).flat();
  if (category.mixed) category.tags.sort((a, b) => a.localeCompare(b, 'it'));
}
export const OTHER = 'Altri tag'; // i tag dei brani che non sono in elenco

// "mystic", "Mystic" e "MYSTIC" sono lo stesso tag.
export const tagKey = (tag) => tag.toLocaleLowerCase('it').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Per i tag in elenco valgono anche "PopRock", "pop-rock" e "Anni 60".
const looseKey = (tag) => tagKey(tag).replace(/[\s'’‘-]/g, '');

// Elenchi di partenza: dal backoffice ogni categoria può averne uno suo (tabella tag_lists).
const BUILT_IN = new Map(CATEGORIES.map(({ name, tags, groups }) => [name, { tags: [...tags], groups }]));

// Le lingue e "Strumentale" seguono i dati del brano: non si rinominano e non si tolgono.
const FIXED = new Set([...LANGUAGE_TAGS.values(), INSTRUMENTAL]);
export const isFixed = (tag) => FIXED.has(tag);

const LISTED = new Map();
const customEnglish = new Map(); // nomi inglesi scritti nel backoffice
export const englishName = (label) => customEnglish.get(label) ?? TAGS_EN[label];

function indexTags() {
  LISTED.clear();
  for (const { name, tags } of CATEGORIES) {
    for (const tag of tags) LISTED.set(looseKey(tag), { tag, category: name });
  }
  // Una lingua si riconosce anche dal solo nome originale o inglese, se non è già un altro tag ("Latin" è un genere).
  for (const [, tag, ...names] of OTHER_LANGUAGES) {
    for (const name of names) {
      if (!LISTED.has(looseKey(name))) LISTED.set(looseKey(name), { tag, category: 'Lingua' });
    }
  }
}
indexTags();

// lists: [{ category, tags: [{ name, en }] }]. Chi non c'è torna all'elenco di partenza.
export function setTagLists(lists) {
  customEnglish.clear();
  for (const category of CATEGORIES) {
    const base = BUILT_IN.get(category.name);
    const custom = lists.find((list) => list.category === category.name)?.tags;
    for (const { name, en } of custom ?? []) if (en) customEnglish.set(tagLabel(name), en);
    category.tags = custom ? [...new Set([...base.tags.filter(isFixed), ...custom.map(({ name }) => name)])] : [...base.tags];
    // Voce, Ritmo e simili hanno un ordine loro; negli altri elenchi i tag nuovi vanno al loro posto.
    if (custom && base.tags.every((tag, i) => !i || base.tags[i - 1].localeCompare(tag, 'it') <= 0)) category.tags.sort(byName);
    if (!base.groups) continue;
    const grouped = Object.entries(base.groups).map(([title, tags]) => [title, tags.filter((tag) => category.tags.includes(tag))]);
    const known = new Set(grouped.flatMap(([, tags]) => tags));
    grouped.push(['Aggiunti', category.tags.filter((tag) => !known.has(tag))]);
    category.groups = Object.fromEntries(grouped.filter(([, tags]) => tags.length));
  }
  indexTags();
}

export const categoryOf = (tag) => LISTED.get(looseKey(tag))?.category ?? OTHER;

// Ordine alfabetico dei nomi mostrati: "Anni ’60" viene prima di "Anni 2000".
const names = new Intl.Collator('it', { numeric: true });
export const byName = (a, b) => names.compare(a.replace(/['’‘]/g, ''), b.replace(/['’‘]/g, ''));

const CATEGORY_ORDER = new Map([...CATEGORIES.map(({ name }) => name), OTHER].map((name, index) => [name, index]));

// L'ordine dei tag, uno solo per tutto il sito: prima quello delle categorie, poi quello alfabetico.
// ownGenres: i tag di "Genere" restano nell'ordine in cui sono stati aggiunti (MP3 e catalogo).
// nameOf: il nome su cui ordinare, se si mostra una traduzione.
export function sortTags(tags, { ownGenres = true, nameOf = tagLabel } = {}) {
  return [...tags].sort((a, b) => {
    const category = categoryOf(a);
    const distance = CATEGORY_ORDER.get(category) - CATEGORY_ORDER.get(categoryOf(b));
    return distance || (ownGenres && category === 'Genere' ? 0 : byName(nameOf(a), nameOf(b)));
  });
}

// Accetta un elenco o un testo separato da virgole. I tag già in uso mantengono la loro grafia.
export function cleanTags(value, known = []) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,;\n]/);
  const spelling = new Map(known.map((tag) => [tagKey(tag), tag]));
  const tags = new Map();
  for (const item of list) {
    const text = String(item).trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    // Una frase intera non è un tag: capita quando la descrizione contiene un testo.
    if (!text || text.length > 40) continue;
    const tag = LISTED.get(looseKey(text))?.tag ?? spelling.get(tagKey(text)) ?? text.charAt(0).toLocaleUpperCase('it') + text.slice(1);
    if (!tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }
  return [...tags.values()];
}

// Tutti i tag dei brani, senza doppioni e in ordine alfabetico.
export const allTags = (songs) =>
  cleanTags(songs.flatMap((song) => song.tags ?? [])).sort((a, b) => a.localeCompare(b, 'it'));

// Lingua del testo e "Strumentale" sono già dati del brano: il loro tag li segue sempre.
export const mainTag = (song) =>
  song.is_instrumental ? INSTRUMENTAL : LANGUAGE_TAGS.get(song.language === 'zh-TW' ? 'zh' : song.language) ?? null;

// Un brano nato strumentale non ha una lingua né un dialetto.
export const needsVoice = (tag) => ['Lingua', 'Dialetto'].includes(categoryOf(tag));

export function songTags(song, known = []) {
  const main = mainTag(song);
  const tags = cleanTags(song.tags ?? [], known).filter((tag) =>
    song.is_instrumental ? !needsVoice(tag) : tag !== INSTRUMENTAL);
  return sortTags(main && !tags.includes(main) ? [...tags, main] : tags);
}

// Se il file non dichiara la lingua, vale il tag, purché sia uno solo.
export function languageFromTags(tags) {
  const codes = [...LANGUAGE_TAGS].filter(([, tag]) => tags.includes(tag)).map(([code]) => code);
  return codes.length === 1 ? codes[0] : null;
}

export const tagLabel = (tag) => tag.replace(HIDDEN, '');

// Le categorie usate dai brani, ognuna con i soli tag presenti, nell'ordine dell'elenco.
export function usedCategories(songs) {
  const used = allTags(songs);
  return [...CATEGORIES, { name: OTHER, tags: used.filter((tag) => categoryOf(tag) === OTHER) }]
    .map(({ name, tags }) => ({ name, tags: tags.filter((tag) => used.includes(tag)) }))
    .filter(({ tags }) => tags.length);
}
