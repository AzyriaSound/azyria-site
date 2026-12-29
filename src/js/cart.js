// cart.js — carrello: resta nel browser finché non si paga
import { supabase } from './api.js';
import { PRICES } from './config.js';
import { downloadOwned, isOwned, setupOwned } from './owned.js';

const KEY = 'azyria_cart';
const MAX_ITEMS = 20; // come nel server
const $ = (sel) => document.querySelector(sel);
const euro = (n) => n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: n % 1 ? 2 : 0 });

let songs = [];
let items = read();

const same = (a, b) => a.kind === b.kind && (a.songId ?? null) === (b.songId ?? null);
export const inCart = (kind, songId = null) => items.some((i) => same(i, { kind, songId }));

function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved.filter((i) => i && i.kind in PRICES) : [];
  } catch {
    return [];
  }
}

function save(next) {
  items = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch (err) {
    console.warn('Carrello non salvato:', err);
  }
  render();
}

export function addToCart(kind, songId = null) {
  if (inCart(kind, songId)) return;
  if (isOwned(kind, songId)) {
    openCart();
    say(`Hai già acquistato ${nameOf({ kind, songId })}: puoi scaricarlo dal catalogo.`);
    return;
  }
  if (items.length >= MAX_ITEMS) {
    openCart();
    say(`Il carrello è pieno: massimo ${MAX_ITEMS} prodotti per volta.`);
    return;
  }
  say('');
  save([...items, { kind, songId }]);
}

function removeFromCart(item) {
  say('');
  save(items.filter((i) => !same(i, item)));
}

const say = (text) => { $('#cartStatus').textContent = text; };

function nameOf({ kind, songId }) {
  if (kind === 'canzone') return 'Canzone su misura';
  const title = songs.find((s) => s.id === songId)?.title ?? 'Brano';
  return kind === 'strumentale' ? `${title} (strumentale)` : title;
}

const DETAILS = {
  download: 'Brano in MP3',
  strumentale: 'Versione strumentale in MP3',
  canzone: 'La descrivi subito dopo il pagamento',
};

// Cosa proporre: strumentali e brani di ciò che si sta già comprando, canzone su misura, altri brani.
function suggestions() {
  const picked = new Set(items.map((i) => i.songId).filter(Boolean));
  const own = songs.filter((s) => picked.has(s.id));
  const list = [
    ...own.filter((s) => s.instrumental_path).map((s) => ({ kind: 'strumentale', songId: s.id })),
    ...own.map((s) => ({ kind: 'download', songId: s.id })),
    { kind: 'canzone', songId: null },
    ...songs.filter((s) => !picked.has(s.id)).slice(0, 3).map((s) => ({ kind: 'download', songId: s.id })),
  ];
  return list.filter((i) => !inCart(i.kind, i.songId) && !isOwned(i.kind, i.songId));
}

function row(item, action, onClick) {
  const li = document.createElement('li');
  li.className = 'flex items-center gap-3 py-3 border-b border-zinc-800';
  const text = document.createElement('div');
  text.className = 'min-w-0 flex-1';
  const name = document.createElement('p');
  name.className = 'font-bold break-words';
  name.textContent = nameOf(item);
  const detail = document.createElement('p');
  detail.className = 'text-xs text-zinc-400';
  detail.textContent = `${DETAILS[item.kind]} · ${euro(PRICES[item.kind])}`;
  text.append(name, detail);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip shrink-0 active:scale-95';
  button.textContent = action;
  button.setAttribute('aria-label', `${action}: ${nameOf(item)}`);
  button.addEventListener('click', onClick);
  li.append(text, button);
  return li;
}

function render() {
  const total = items.reduce((sum, i) => sum + PRICES[i.kind], 0);
  const label = `${items.length} ${items.length === 1 ? 'prodotto' : 'prodotti'} · ${euro(total)}`;

  $('#cartOpen').hidden = !items.length;
  $('#cartOpenText').textContent = label;
  $('#cartItems').replaceChildren(...items.map((i) => row(i, 'Togli', () => removeFromCart(i))));
  $('#cartEmpty').hidden = items.length > 0;
  $('#cartPay').hidden = !items.length;
  $('#cartPay').textContent = `Paga ${euro(total)}`;

  const extra = suggestions();
  $('#cartMore').replaceChildren(...extra.map((i) => row(i, 'Aggiungi', () => addToCart(i.kind, i.songId))));
  $('#cartMoreBox').hidden = !extra.length;

  // I pulsanti del catalogo mostrano se il prodotto è già acquistato o nel carrello.
  document.querySelectorAll('[data-cart]').forEach(paintButton);
}

function paintButton(button) {
  const { cart: kind, id } = button.dataset;
  const owned = isOwned(kind, id);
  button.classList.toggle('owned', owned);
  if (owned) {
    button.textContent = kind === 'strumentale' ? '✓ Strumentale già tua · Scarica' : '✓ Già tuo · Scarica';
    return;
  }
  const added = inCart(kind, id || null);
  const what = kind === 'strumentale' ? 'Strumentale' : 'Aggiungi al carrello';
  button.textContent = added ? '✓ Nel carrello' : `${what} · ${euro(PRICES[kind])}`;
}

// HTML di un pulsante "aggiungi", da usare nelle schede dei brani. Un secondo tocco apre il carrello.
// Se il prodotto è già acquistato, il pulsante lo scarica.
export const cartButton = (kind, songId, className) =>
  `<button type="button" data-cart="${kind}" data-id="${songId}" class="${className}"></button>`;

export const paintCartButtons = () => document.querySelectorAll('[data-cart]').forEach(paintButton);

export function openCart() {
  if (!$('#cart').open) $('#cart').showModal();
}

async function pay() {
  const button = $('#cartPay');
  button.disabled = true;
  say('Apertura del pagamento...');
  try {
    const { data, error } = await supabase.functions.invoke('create-checkout', { body: { items } });
    let reply = data;
    if (error) {
      try { reply = await error.context.json(); } catch { reply = null; }
    }

    const drop = reply?.owned ?? reply?.unavailable;
    if (drop) {
      const names = drop.map(nameOf).join(', ');
      save(items.filter((i) => !drop.some((d) => same(d, i))));
      say(reply.owned
        ? `Hai già acquistato: ${names}. Lo trovi in “I miei brani”, quindi l’ho tolto dal carrello.`
        : `Non più disponibile: ${names}. L’ho tolto dal carrello.`);
    } else if (reply?.url) {
      // La pagina "grazie" svuota il carrello solo se il pagamento è partito da qui.
      sessionStorage.setItem('azyria_checkout', '1');
      location.href = reply.url;
      return;
    } else {
      say(reply?.error ?? 'Pagamento non disponibile, riprova tra poco.');
    }
  } catch (err) {
    console.warn('Pagamento non avviato:', err);
    say('Pagamento non disponibile, riprova tra poco.');
  }
  button.disabled = false;
}

export function setupCart(published) {
  songs = published;
  // Un brano ritirato dal catalogo, o senza più la strumentale, esce dal carrello.
  save(items.filter((i) => {
    if (i.kind === 'canzone') return true;
    const song = songs.find((s) => s.id === i.songId);
    return !!song && (i.kind !== 'strumentale' || !!song.instrumental_path);
  }));

  // Ciò che risulta già acquistato non si paga due volte.
  const dropOwned = () => save(items.filter((i) => !isOwned(i.kind, i.songId)));
  dropOwned();
  setupOwned(dropOwned);

  $('#cartOpen').addEventListener('click', openCart);
  $('#cartClose').addEventListener('click', () => $('#cart').close());
  $('#cart').addEventListener('click', (e) => { if (e.target === $('#cart')) $('#cart').close(); });
  $('#cartPay').addEventListener('click', pay);

  document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-cart]');
    if (!button) return;
    const { cart: kind, id } = button.dataset;
    if (isOwned(kind, id)) downloadOwned(kind, id);
    else if (inCart(kind, id || null)) openCart();
    else addToCart(kind, id || null);
  });

  // Carrello modificato in un'altra scheda, o ritorno da Stripe con il tasto Indietro.
  window.addEventListener('storage', (e) => { if (e.key === KEY) { items = read(); render(); } });
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    items = read();
    $('#cartPay').disabled = false;
    say('');
    render();
  });

  if (location.hash === '#carrello') {
    history.replaceState(null, '', location.pathname);
    openCart();
  }
}
