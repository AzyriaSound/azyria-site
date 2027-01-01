// router.js — passa da una pagina all'altra senza ricaricare, così la musica non si interrompe.
// Le pagine restano file HTML normali: aperte da sole funzionano senza questo codice.
// Ogni pagina ha il contenuto in <div data-view="nome">. Quelle già viste restano nascoste e tornano com'erano.
import { t, translate } from './i18n.js';

const PAGES = { '/': 'home', '/index': 'home', '/bio': 'bio', '/account': 'account', '/privacy': 'privacy', '/terms': 'terms', '/grazie': 'grazie' };
const MODULES = {
  home: () => Promise.all([import('./main.js'), import('./forms.js')]),
  bio: () => import('./page.js'),
  account: () => import('./account.js'),
  grazie: () => import('./grazie.js'),
};

const cleanPath = (path) => path.replace(/\.html$/, '');
const pageOf = (url) => PAGES[cleanPath(url.pathname)];
const viewOf = (name) => document.querySelector(`[data-view="${name}"]`);
const hasPlayer = () => !!document.querySelector('.player');

let current = document.querySelector('[data-view]').dataset.view;
viewOf(current).dataset.title = document.title;
const started = new Set([current]);

// Posizione di scorrimento di ogni passo della cronologia, per il tasto Indietro.
const positions = new Map();
let entry = history.state?.key;

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Pagina non disponibile (${res.status})`);
  const page = new DOMParser().parseFromString(await res.text(), 'text/html');
  const view = page.querySelector('[data-view]');
  view.dataset.title = t(page.title);
  view.hidden = true;
  // Dalla home arrivano anche il player e le finestre, che stanno fuori dal contenuto.
  const extras = view.dataset.view === 'home' ? [...page.body.children].filter((node) => !node.matches('.topbar, [data-view], script')) : [];
  view.querySelectorAll('video').forEach((video) => { video.preload = 'none'; });
  [view, ...extras].forEach(translate);
  return { view, extras };
}

function insert({ view, extras }) {
  viewOf(current).after(view);
  document.body.append(...extras);
}

async function startModules(name) {
  const again = started.has(name);
  started.add(name);
  const module = await MODULES[name]?.();
  if (again) module?.start?.(); // la pagina "grazie" riparte a ogni apertura
}

function show(name) {
  const old = current;
  current = name;
  const view = viewOf(name);
  if (old !== name) {
    viewOf(old).hidden = true;
    if (old === 'grazie') viewOf(old).remove(); // ogni pagamento ha la sua
  }
  view.hidden = false;
  document.title = view.dataset.title;
  document.querySelectorAll('.site-nav a').forEach((link) => {
    if (pageOf(new URL(link.href)) === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  // Chi usa un lettore di schermo riparte dall'inizio del nuovo contenuto.
  view.tabIndex = -1;
  view.focus({ preventScroll: true });
  window.dispatchEvent(new CustomEvent('azyria:page', { detail: name }));
}

function scrollFor(url, top) {
  const target = url.hash.length > 1 && document.getElementById(decodeURIComponent(url.hash.slice(1)));
  if (top === undefined && target) target.scrollIntoView({ behavior: 'instant' });
  else scrollTo({ top: top ?? 0, behavior: 'instant' });
}

let turn = 0; // se si clicca altro mentre una pagina arriva, vale l'ultimo clic
async function go(url, { back = false } = {}) {
  const mine = ++turn;
  const name = pageOf(url);
  positions.set(entry, scrollY);
  try {
    const page = viewOf(name) ? null : await download(url);
    if (mine !== turn) return;
    history.scrollRestoration = 'manual';
    if (!back) history.pushState({ key: crypto.randomUUID() }, '', cleanPath(url.pathname) + url.search + url.hash);
    entry = history.state?.key;
    if (page) insert(page);
    show(name);
    scrollFor(url, back ? positions.get(entry) : undefined);
    if (page) await startModules(name);
  } catch (err) {
    console.warn('Si apre la pagina nel modo normale:', err);
    location.assign(url);
  }
}

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href]');
  if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  if (link.target || link.hasAttribute('download') || link.origin !== location.origin) return;
  const url = new URL(link.href);
  // Senza player non c'è musica da proteggere: la pagina si apre nel modo normale.
  if (!pageOf(url) || !hasPlayer()) return;
  const here = cleanPath(url.pathname) === cleanPath(location.pathname) && url.search === location.search;
  if (url.hash && here) return; // punto della stessa pagina: ci pensa il browser
  e.preventDefault();
  if (here) scrollTo({ top: 0 });
  else go(url);
});

window.addEventListener('popstate', () => {
  const url = new URL(location.href);
  if (!pageOf(url)) return;
  if (pageOf(url) === current && current !== 'grazie') {
    positions.set(entry, scrollY);
    entry = history.state?.key;
    if (history.scrollRestoration === 'manual') scrollFor(url, positions.get(entry));
  } else go(url, { back: true });
});
// Dopo una ricarica la posizione la ritrova il browser.
window.addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });

// Pagina ricaricata mentre la musica suonava: si riprende il player anche qui.
if (!hasPlayer() && sessionStorage.getItem('azyria_playing')) {
  download('/').then((home) => { insert(home); return startModules('home'); })
    .catch((err) => console.warn('Player non disponibile in questa pagina:', err));
}
