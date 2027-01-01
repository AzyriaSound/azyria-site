// cart.js — carrello: resta nel browser finché non si paga
import { supabase } from './api.js';
import { PRICES } from './config.js';
import { lang, locale, serverText, t } from './i18n.js';
import { downloadOwned, isOwned, setupOwned } from './owned.js';

const KEY = 'azyria_cart';
const MAX_ITEMS = 20; // come nel server
// Versione del testo sul diritto di recesso, in index.html: se cambia, va aggiornata anche in _shared/consent.ts.
const CONSENT_VERSION = '2027-01-01';
const $ = (sel) => document.querySelector(sel);
const euro = (n) => n.toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: n % 1 ? 2 : 0 });

const hasFiles = () => items.some((i) => i.kind !== 'canzone');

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
    say(t('You already own {name}. You can download it from the song list.', { name: nameOf({ kind, songId }) }));
    return;
  }
  if (items.length >= MAX_ITEMS) {
    openCart();
    say(t('Your cart is full: {max} items at most.', { max: MAX_ITEMS }));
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
  if (kind === 'canzone') return t('Custom song');
  const title = songs.find((s) => s.id === songId)?.title ?? t('Song');
  return kind === 'strumentale' ? t('{title} (instrumental)', { title }) : title;
}

const DETAILS = {
  download: t('MP3 song'),
  strumentale: t('MP3 instrumental version'),
  canzone: t('You describe it right after paying'),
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
  li.className = 'row row-3';
  const text = document.createElement('div');
  text.className = 'min-w-0 flex-1';
  const name = document.createElement('p');
  name.className = 'font-bold break-words';
  name.textContent = nameOf(item);
  const detail = document.createElement('p');
  detail.className = 'note';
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
  const label = `${t(items.length === 1 ? '{n} item' : '{n} items', { n: items.length })} · ${euro(total)}`;

  $('#cartOpen').hidden = !items.length;
  $('#cartOpenText').textContent = label;
  $('#cartItems').replaceChildren(...items.map((i) => row(i, t('Remove'), () => removeFromCart(i))));
  $('#cartEmpty').hidden = items.length > 0;
  $('#cartPay').hidden = !items.length;
  $('#cartPay').textContent = t('Pay {total}', { total: euro(total) });

  // La casella riguarda solo i file MP3. Non è mai già spuntata.
  $('#cartConsentBox').hidden = !hasFiles();
  if (!hasFiles()) $('#cartConsent').checked = false;

  const extra = suggestions();
  $('#cartMore').replaceChildren(...extra.map((i) => row(i, t('Add'), () => addToCart(i.kind, i.songId))));
  $('#cartMoreBox').hidden = !extra.length;

  // I pulsanti del catalogo mostrano se il prodotto è già acquistato o nel carrello.
  document.querySelectorAll('[data-cart]').forEach(paintButton);
}

function paintButton(button) {
  const { cart: kind, id } = button.dataset;
  const owned = isOwned(kind, id);
  button.classList.toggle('owned', owned);
  if (owned) {
    button.textContent = kind === 'strumentale' ? t('✓ Instrumental is yours · Download') : t('✓ Yours · Download');
    return;
  }
  const added = inCart(kind, id || null);
  const what = kind === 'strumentale' ? t('Instrumental') : t('Add to cart');
  button.textContent = added ? t('✓ In your cart') : `${what} · ${euro(PRICES[kind])}`;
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
  if (hasFiles() && !$('#cartConsent').checked) {
    say(t('To continue, tick the box about the right of withdrawal.'));
    $('#cartConsent').focus();
    return;
  }
  const button = $('#cartPay');
  button.disabled = true;
  say(t('Opening the payment page…'));
  try {
    const { data, error } = await supabase.functions.invoke('create-checkout', {
      body: { items, lang, ...(hasFiles() && { consent: CONSENT_VERSION }) },
    });
    let reply = data;
    if (error) {
      try { reply = await error.context.json(); } catch { reply = null; }
    }

    const drop = reply?.owned ?? reply?.unavailable;
    if (drop) {
      const names = drop.map(nameOf).join(', ');
      save(items.filter((i) => !drop.some((d) => same(d, i))));
      say(reply.owned
        ? t('You already own: {names}. You’ll find it in “My songs”, so it’s been removed from the cart.', { names })
        : t('No longer available: {names}. It’s been removed from the cart.', { names }));
    } else if (reply?.url) {
      // La pagina "grazie" svuota il carrello solo se il pagamento è partito da qui.
      sessionStorage.setItem('azyria_checkout', '1');
      location.href = reply.url;
      return;
    } else {
      say(serverText(reply?.error, t('Payment isn’t available right now. Try again shortly.')));
    }
  } catch (err) {
    console.warn('Pagamento non avviato:', err);
    say(t('Payment isn’t available right now. Try again shortly.'));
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

  // Pagamento confermato nella pagina "grazie": il carrello salvato è già vuoto. Va riletto prima che lo aggiorni owned.js.
  window.addEventListener('azyria:purchase', () => { items = read(); render(); });
  // Ciò che risulta già acquistato non si paga due volte.
  const dropOwned = () => save(items.filter((i) => !isOwned(i.kind, i.songId)));
  dropOwned();
  setupOwned(dropOwned);

  $('#cartOpen').addEventListener('click', openCart);
  $('#cartClose').addEventListener('click', () => $('#cart').close());
  $('#cart').addEventListener('click', (e) => { if (e.target === $('#cart')) $('#cart').close(); });
  $('#cartPay').addEventListener('click', pay);
  $('#cartConsent').checked = false; // alcuni browser la ripristinano ricaricando la pagina
  $('#cartConsent').addEventListener('change', () => say(''));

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
    $('#cartConsent').checked = false;
    say('');
    render();
  });

  if (location.hash === '#carrello') {
    history.replaceState(null, '', location.pathname);
    openCart();
  }
}
