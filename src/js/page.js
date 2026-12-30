// page.js — pagine di solo testo: la lingua e, se è automatica, i testi lunghi della Bio
import { automatic, lang } from './i18n.js';

const clean = (text) => text.trim().replace(/\s+/g, ' ');

// Stesso elenco preparato da scripts/texts.js: paragrafi e titoli interi, e la spiegazione dei sette principi.
async function translateBio() {
  const res = await fetch(`/lingua/${lang}/bio`);
  if (!res.ok) throw new Error(`Traduzione non disponibile (${res.status})`);
  const { texts } = await res.json();
  document.querySelectorAll('[data-long] :is(p, h2, h3)').forEach((node) => {
    const translated = texts[clean(node.textContent)];
    if (translated) node.textContent = translated;
  });
  document.querySelectorAll('[data-long] li').forEach(({ lastChild }) => {
    lastChild.data = texts[clean(lastChild.data)] ?? lastChild.data;
  });
  document.querySelectorAll('[data-long]').forEach((node) => { node.lang = lang; });
}

if (automatic && document.querySelector('[data-long]')) {
  translateBio().catch((err) => console.warn('Resta il testo inglese:', err));
}
