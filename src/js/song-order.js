// song-order.js — i quattro ordini degli elenchi di brani, uguali nel catalogo e nel backoffice.
import { lang } from './i18n.js';

// Conta la prima pubblicazione; un brano mai uscito vale dal suo caricamento.
const dateOf = (song) => new Date(song.published_at ?? song.created_at);
const byDate = (a, b) => dateOf(a) - dateOf(b);
const byTitle = (a, b) => a.title.localeCompare(b.title, lang, { sensitivity: 'base', numeric: true });

export const ORDERS = {
  newest: (a, b) => byDate(b, a),
  oldest: byDate,
  az: byTitle,
  za: (a, b) => byTitle(b, a),
};
