// i18n.js — la lingua del sito. I testi nel codice e nelle pagine sono in inglese, la lingua principale.
// L'italiano è scritto a mano in lang-it.js. Le altre lingue le traduce il codice in worker/ una volta sola:
// la traduzione si scarica quando si sceglie la lingua e resta nel browser, così le pagine si aprono subito.
import { AUTOMATIC_LANGUAGES, languageName } from './lyrics.js';
import { SERVER } from './server-texts.js';
import { cleanTags, NATIVE_NAMES, sortTags, tagLabel } from './tags.js';
import { TAGS_EN } from './tags-en.js';

const STORE = 'azyria_lang';
const STORE_TEXTS = 'azyria_lang_texts'; // { lang, texts }
const RIGHT_TO_LEFT = ['ar', 'fa', 'he', 'ur'];
const LOCALES = { en: 'en-GB', it: 'it-IT' };

const isAutomatic = (code) => AUTOMATIC_LANGUAGES.includes(code);

function savedTexts(code) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_TEXTS));
    return saved?.lang === code && saved.texts ? saved.texts : null;
  } catch {
    return null;
  }
}

async function downloadTexts(code) {
  const res = await fetch(`/lingua/${code}/ui`);
  if (!res.ok) throw new Error(`Traduzione non disponibile (${res.status})`);
  const { texts } = await res.json();
  localStorage.setItem(STORE_TEXTS, JSON.stringify({ lang: code, texts }));
}

function savedLanguage() {
  if (!document.querySelector('[data-language]')) return 'it'; // il backoffice è solo in italiano
  try {
    const code = localStorage.getItem(STORE);
    return code === 'it' || (isAutomatic(code) && savedTexts(code)) ? code : 'en';
  } catch {
    return 'en';
  }
}

export const lang = savedLanguage();
export const automatic = isAutomatic(lang);
export const locale = LOCALES[lang] ?? lang;

let texts = {};
if (automatic) {
  texts = savedTexts(lang);
  // Se i testi del sito sono cambiati, la versione nuova vale dalla pagina successiva.
  downloadTexts(lang).catch((err) => console.warn('Traduzione non aggiornata:', err));
} else if (lang === 'it') {
  try {
    texts = (await import('./lang-it.js')).default;
  } catch (err) {
    console.warn('Italiano non disponibile, resta l’inglese:', err);
  }
}

// t('{n} songs', { n: 3 }). Una voce senza traduzione resta in inglese.
export const t = (text, values = {}) =>
  (texts[text] ?? text).replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole);

// I tag nel database sono in italiano: qui cambia solo il nome mostrato.
export const tagName = (tag) => lang === 'it' ? tagLabel(tag) : t(TAGS_EN[tagLabel(tag)] ?? tagLabel(tag));
// L'ordine alfabetico segue i nomi nella lingua scelta. ownGenres: vedi sortTags.
export const tagNames = (tags, ownGenres = false) =>
  [...new Set(sortTags(cleanTags(tags ?? []), { ownGenres, nameOf: tagName }).map(tagName))];

// Le risposte del server sono in italiano: nelle altre lingue si mostra la versione conosciuta o quella generica.
export const serverText = (message, fallback) =>
  lang === 'it' ? message || fallback : SERVER[message] ? t(SERVER[message]) : fallback;

// Traduce testi e attributi già presenti in un pezzo di pagina.
export function translate(root) {
  if (lang === 'en') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.data.trim().replace(/\s+/g, ' ');
    if (text && Object.hasOwn(texts, text)) node.data = node.data.replace(/\S[\s\S]*\S|\S/, () => texts[text]);
  }
  for (const name of ['aria-label', 'placeholder', 'alt', 'data-ok']) {
    [root, ...root.querySelectorAll(`[${name}]`)].filter((node) => node.hasAttribute(name))
      .forEach((node) => node.setAttribute(name, t(node.getAttribute(name))));
  }
}

function translatePage() {
  document.documentElement.lang = lang;
  if (RIGHT_TO_LEFT.includes(lang)) document.documentElement.dir = 'rtl';
  document.title = t(document.title);
  translate(document.body);
}

// Ogni lingua con il suo nome: Deutsch, Español... Le due scritte a mano stanno in cima.
function menuOptions() {
  const nameOf = (code) => NATIVE_NAMES[code] ?? languageName(code, code);
  const others = AUTOMATIC_LANGUAGES.map((code) => ({ code, name: nameOf(code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [{ code: 'en', name: 'English' }, { code: 'it', name: 'Italiano' }, ...others];
}

function setupMenu() {
  document.querySelectorAll('[data-language]').forEach((select) => {
    select.replaceChildren(...menuOptions().map(({ code, name }) => new Option(name, code)));
    select.value = lang;
    select.addEventListener('change', async () => {
      const code = select.value;
      try {
        if (isAutomatic(code)) {
          // La prima volta che qualcuno sceglie una lingua la traduzione può richiedere qualche secondo.
          select.disabled = true;
          select.selectedOptions[0].textContent += ' …';
          await downloadTexts(code);
        }
        localStorage.setItem(STORE, code);
        location.reload();
      } catch (err) {
        console.warn(err);
        select.disabled = false;
        select.replaceChildren(...menuOptions().map((option) => new Option(option.name, option.code)));
        select.value = lang;
        alertBox(select, t('This language isn’t available right now. Try again shortly.'));
      }
    });
  });
}

function alertBox(select, message) {
  select.parentElement.querySelector('[role=status]')?.remove();
  const note = document.createElement('span');
  note.setAttribute('role', 'status');
  note.className = 'language-note';
  note.textContent = message;
  select.after(note);
  setTimeout(() => note.remove(), 5000);
}

// Il backoffice non ha il menu della lingua: traduce da solo i pezzi presi dal sito.
if (document.querySelector('[data-language]')) {
  translatePage();
  setupMenu();
  if (automatic) {
    const note = document.createElement('p');
    note.className = 'note text-center py-3';
    note.textContent = t('Automatic translation');
    document.body.append(note);
  }
}
