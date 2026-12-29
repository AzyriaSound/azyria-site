// text.js — testi e tag: funzioni senza legami con la pagina

export const escapeHtml = (text) => String(text ?? '')
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// "mystic", "Mystic" e "MYSTIC" sono lo stesso filtro.
export const tagKey = (tag) => tag.toLocaleLowerCase('it').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Accetta un elenco o un testo separato da virgole. I tag già in uso mantengono la loro grafia.
export function cleanTags(value, known = []) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,;\n]/);
  const spelling = new Map(known.map((tag) => [tagKey(tag), tag]));
  const tags = new Map();
  for (const item of list) {
    const tag = String(item).trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    // Una frase intera non è un tag: capita quando la descrizione contiene un testo.
    if (!tag || tag.length > 40) continue;
    const key = tagKey(tag);
    if (!tags.has(key)) tags.set(key, spelling.get(key) ?? tag.charAt(0).toLocaleUpperCase('it') + tag.slice(1));
  }
  return [...tags.values()];
}

// Tutti i tag dei brani, senza doppioni e in ordine alfabetico.
export const allTags = (songs) =>
  cleanTags(songs.flatMap((song) => song.tags ?? [])).sort((a, b) => a.localeCompare(b, 'it'));
