// ui.js — piccoli elementi comuni a player, playlist e condivisione
import { t } from './i18n.js';
import { publicUrl } from './api.js';

export const $ = (sel) => document.querySelector(sel);
export const fmt = (s) => s ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '–:––';
// cover_url: indirizzo temporaneo dei brani nel Limbo, che non sono pubblici. Lo aggiunge il backoffice.
// Senza copertina si mostra il logo di KIKI.
export const LOGO_COVER = `${location.origin}/img/cover.png`;
export const coverUrl = (song) => song?.cover_url ?? (song?.cover_path ? publicUrl('covers', song.cover_path) : LOGO_COVER);

const fill = (d, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const line = (d, size = 22, extra = '') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;
const HEART = 'M12 20.5s-7.5-4.6-9.3-9.1C1.4 8 3.4 4.8 6.7 4.8c2.2 0 3.9 1.2 5.3 3.2 1.4-2 3.1-3.2 5.3-3.2 3.3 0 5.3 3.2 4 6.6-1.8 4.5-9.3 9.1-9.3 9.1z';
const LOOP = '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>';

export const ICON = {
  play: fill('M8 5v14l11-7z'),
  pause: fill('M6 5h4v14H6zM14 5h4v14h-4z'),
  prev: fill('M6 6h2v12H6zM9.5 12 18 18V6z', 24),
  next: fill('M16 6h2v12h-2zM6 18l8.5-6L6 6z', 24),
  shuffle: line('<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>'),
  repeat: line(LOOP),
  repeatOne: line(LOOP, 22, '<text x="12" y="15" font-size="8.5" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">1</text>'),
  lyrics: line('<path d="M4 6h16M4 12h10M4 18h13"/>'),
  queue: line('<path d="M3 6h12M3 12h12M3 18h7M18 18V7l3 2"/><circle cx="16" cy="18" r="2"/>'),
  volume: line('<path d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>'),
  heart: line(`<path d="${HEART}"/>`),
  heartOn: fill(HEART),
  more: fill('M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'),
  up: line('<path d="M12 19V5M5 12l7-7 7 7"/>', 18),
  remove: line('<path d="M6 6l12 12M18 6 6 18"/>', 18),
};

// Crea un elemento. I testi passano sempre da textContent, mai come HTML.
export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function iconButton(icon, label, onClick, className = 'text-zinc-300') {
  const button = el('button', `shrink-0 p-2 active:scale-90 transition ${className}`);
  button.type = 'button';
  button.innerHTML = ICON[icon];
  button.setAttribute('aria-label', label);
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

export function songRow(song, { onPlay, playing = false, buttons = [] }) {
  const li = el('li', 'row');
  const main = el('button', 'row-main');
  main.type = 'button';
  main.setAttribute('aria-label', t('Play {title}', { title: song.title }));
  main.addEventListener('click', onPlay);
  const img = el('img', 'thumb');
  img.alt = '';
  img.src = coverUrl(song);
  const text = el('span', 'min-w-0');
  text.append(
    el('span', `block font-bold truncate ${playing ? 'accent-text' : ''}`, song.title),
    el('span', 'block note', song.duration_s ? fmt(song.duration_s) : song.artist),
  );
  main.append(img, text);
  li.append(main, ...buttons);
  return li;
}

// Chiusura con la ×, con un tocco fuori e con Esc (gestito dal browser).
export function setupDialog(dialog) {
  // Una selezione di testo che finisce fuori dalla finestra non deve chiuderla.
  let pressed = null;
  dialog.addEventListener('pointerdown', (e) => { pressed = e.target; });
  dialog.addEventListener('click', (e) => {
    if ((e.target === dialog && pressed === dialog) || e.target.closest('[data-close]')) dialog.close();
  });
  return dialog;
}

export const show = (dialog) => { if (!dialog.open) dialog.showModal(); };

let toastTimer;
export function toast(message) {
  const box = $('#toast');
  box.textContent = message;
  clearTimeout(toastTimer);
  // Come popover resta visibile anche sopra le finestre aperte.
  if (box.showPopover) {
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
    toastTimer = setTimeout(() => box.hidePopover(), 2600);
  } else {
    box.removeAttribute('popover');
    box.hidden = false;
    toastTimer = setTimeout(() => { box.hidden = true; }, 2600);
  }
}

export function readStore(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('Salvataggio non riuscito:', err);
    return false;
  }
}

export async function share(title, url) {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // la persona ha annullato
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(t('Link copied'));
  } catch {
    prompt(t('Copy the link:'), url);
  }
}

export const songLink = (song) => `${location.origin}/brano/${encodeURIComponent(song.slug || song.id)}`;
