// grazie.js — conferma del pagamento, download e richiesta su misura
import { serverText, t } from './i18n.js';
import { supabase } from './api.js';
import { purchaseLink, rememberPurchase } from './owned.js';

// Vero solo al ritorno da un pagamento, non riaprendo o ricaricando la pagina: allora si svuota il carrello.
function justPaid() {
  if (!sessionStorage.getItem('azyria_checkout')) return false;
  sessionStorage.removeItem('azyria_checkout');
  localStorage.removeItem('azyria_cart');
  return true;
}

const PAUSE = 3000; // un download avviato prima che il precedente sia partito lo annullerebbe
const say = (text) => { document.querySelector('#download-status').textContent = text; };

async function download(sessionId, item, source) {
  say(t('Preparing your download…'));
  try {
    location.href = await purchaseLink(sessionId, item, source);
    say('');
    return true;
  } catch (err) {
    console.warn('Download non riuscito:', err);
    say(t('The download isn’t available right now. Try again shortly.'));
    return false;
  }
}

// A pagamento confermato i file si scaricano da soli, uno dopo l'altro. Se uno non parte ci sono i pulsanti.
async function downloadAll(sessionId, items) {
  for (const [i, item] of items.entries()) {
    if (i) await new Promise((resolve) => setTimeout(resolve, PAUSE));
    if (!await download(sessionId, item, 'automatico')) return;
  }
}

function downloadRow(sessionId, item) {
  // Il server aggiunge "(strumentale)" al titolo.
  const title = item.title.replace(/ \(strumentale\)$/, () => ` (${t('instrumental')})`);
  const li = document.createElement('li');
  li.className = 'mt-3';
  const el = document.createElement(item.available ? 'button' : 'p');
  if (item.available) {
    el.type = 'button';
    el.className = 'block w-full text-center btn-accent btn py-3 px-4 disabled:opacity-50';
    el.textContent = t('Download {title}', { title });
    el.addEventListener('click', async () => {
      el.disabled = true;
      await download(sessionId, item, 'grazie');
      el.disabled = false;
    });
  } else {
    el.className = 'text-sm text-zinc-300';
    el.textContent = t('{title}: this file isn’t available, contact us.', { title });
  }
  li.append(el);
  return li;
}

// Si ripete a ogni apertura della pagina, anche quando ci si arriva senza ricaricare.
export function start() {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('session_id');
  const statusEl = document.querySelector('#status');
  const downloadSection = document.querySelector('#download-section');
  const requestSection = document.querySelector('#request-section');
  const requestForm = document.querySelector('#request-form');
  const requestStatus = document.querySelector('#request-status');

  if (!sessionId) {
    statusEl.textContent = t('The payment session is missing.');
  } else {
    let attempts = 0;
    const maxAttempts = 15;

    // L'ordine si legge solo dal server: la tabella orders non è pubblica.
    async function checkOrder() {
      const { data, error } = await supabase.functions.invoke('claim-download', {
        body: { sessionId },
      });

      if (data?.status === 'paid') {
        statusEl.textContent = t('Payment confirmed!');

        const automatic = justPaid();

        if (data.downloads.length) {
          // Così il catalogo, in questo browser, li mostra come già acquistati.
          rememberPurchase(sessionId, data.downloads.filter((d) => d.songId));
          downloadSection.querySelector('#downloads').replaceChildren(...data.downloads.map((d) => downloadRow(sessionId, d)));
          downloadSection.classList.remove('hidden');
          if (automatic) downloadAll(sessionId, data.downloads.filter((d) => d.available));
        }
        window.dispatchEvent(new Event('azyria:purchase')); // il carrello aperto in questa pagina si aggiorna
        if (data.custom) {
          requestForm.dataset.sessionId = sessionId;
          requestSection.classList.remove('hidden');
        }
        return;
      }

      attempts++;
      if (attempts < maxAttempts) {
        setTimeout(checkOrder, 2000);
      } else if (error) {
        statusEl.textContent = t('We can’t retrieve your order. Reload the page or contact us.');
      } else {
        statusEl.textContent = t('Your payment is being processed. Reload the page shortly.');
      }
    }

    checkOrder();
  }

  // Invio richiesta brano su misura
  requestForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sessionId = requestForm.dataset.sessionId;
    const desc = document.querySelector('#req-desc').value.trim();
    if (!desc) return;

    requestStatus.textContent = t('Sending…');
    const { data, error } = await supabase.functions.invoke('submit-request', {
      body: { sessionId, description: desc },
    });

    if (error) {
      requestStatus.textContent = t('Couldn’t send it. Try again later.');
      return;
    }
    if (data?.error) {
      requestStatus.textContent = serverText(data.error, t('Couldn’t send it. Try again later.'));
      return;
    }

    requestStatus.textContent = t('Request sent! We’ll be in touch soon.');
    requestForm.reset();
    requestForm.querySelector('button').disabled = true;
  });
}

start();
