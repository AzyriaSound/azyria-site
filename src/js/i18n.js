// i18n.js — la lingua del sito. I testi nel codice e nelle pagine sono in inglese, la lingua principale.
// Per aggiungerne una: un file lang-xx.js con le stesse voci di lang-it.js e una riga qui sotto.
import { tagLabel, tagLabels } from './tags.js';
import { TAGS_EN } from './tags-en.js';

export const SITE_LANGUAGES = { en: 'English', it: 'Italiano' };
const LOCALES = { en: 'en-GB', it: 'it-IT' };
const STORE = 'azyria_lang';

function savedLanguage() {
  try {
    const code = localStorage.getItem(STORE);
    return Object.hasOwn(SITE_LANGUAGES, code) ? code : 'en';
  } catch {
    return 'en';
  }
}

export const lang = savedLanguage();
export const locale = LOCALES[lang];

let texts = {};
if (lang !== 'en') {
  try {
    texts = (await import(`./lang-${lang}.js`)).default;
  } catch (err) {
    console.warn('Lingua non disponibile, resta l’inglese:', err);
  }
}

// t('{n} songs', { n: 3 }). Una voce senza traduzione resta in inglese.
export const t = (text, values = {}) =>
  (texts[text] ?? text).replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? whole);

// I tag nel database sono in italiano: qui cambia solo il nome mostrato.
export const tagName = (tag) => lang === 'it' ? tagLabel(tag) : TAGS_EN[tagLabel(tag)] ?? tagLabel(tag);
export const tagNames = (tags) => [...new Set(tagLabels(tags).map(tagName))];

// Le risposte del server sono in italiano: nelle altre lingue si mostra la versione conosciuta o quella generica.
const SERVER = {
  'Email non valida': 'This email address doesn’t look right.',
  'Telefono non valido': 'This phone number doesn’t look right.',
  'Telefono: scrivi il numero senza prefisso, che si sceglie dal menu': 'Enter the phone number without the country code, which you pick from the menu.',
  'Data non valida': 'This date isn’t valid.',
  'Questo tipo di evento non è più disponibile: ricarica la pagina e scegline un altro': 'This type of event is no longer available. Reload the page and pick another one.',
  'Hai già inviato più richieste, riprova più tardi': 'You’ve already sent several requests. Try again later.',
  'Troppe iscrizioni in questo momento, riprova più tardi': 'Too many sign-ups right now. Try again later.',
  'Verifica anti-spam non riuscita, riprova': 'The anti-spam check failed. Try again.',
  'Ordine non trovato': 'We can’t find this order.',
  'File non disponibile': 'This file isn’t available.',
  'Accedi per vedere i tuoi acquisti': 'Sign in to see your purchases.',
};
export const serverText = (message, fallback) =>
  lang === 'it' ? message || fallback : SERVER[message] ? t(SERVER[message]) : fallback;

// Traduce testi e attributi già presenti nella pagina.
function translatePage() {
  document.documentElement.lang = lang;
  if (lang === 'en') return;
  document.title = t(document.title);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.data.trim().replace(/\s+/g, ' ');
    if (text && Object.hasOwn(texts, text)) node.data = node.data.replace(/\S[\s\S]*\S|\S/, () => texts[text]);
  }
  for (const name of ['aria-label', 'placeholder', 'alt', 'data-ok']) {
    document.querySelectorAll(`[${name}]`).forEach((node) => node.setAttribute(name, t(node.getAttribute(name))));
  }
}

function setupMenu() {
  document.querySelectorAll('[data-language]').forEach((select) => {
    select.replaceChildren(...Object.entries(SITE_LANGUAGES).map(([code, name]) => new Option(name, code)));
    select.value = lang;
    select.addEventListener('change', () => {
      try { localStorage.setItem(STORE, select.value); } catch { return; }
      location.reload();
    });
  });
}

// Il backoffice usa alcune funzioni comuni ma resta in italiano: non ha il menu della lingua.
if (document.querySelector('[data-language]')) {
  translatePage();
  setupMenu();
}
