// text.js — testi: funzioni senza legami con la pagina

export const escapeHtml = (text) => String(text ?? '')
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
