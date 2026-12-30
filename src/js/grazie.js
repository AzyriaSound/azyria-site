// grazie.js — conferma del pagamento, download e richiesta su misura
import { serverText, t } from './i18n.js';
import { supabase } from './api.js';
import { rememberPurchase } from './owned.js';

// Si svuota solo al ritorno da un pagamento, non riaprendo la pagina dall'account.
function clearCart() {
  if (!sessionStorage.getItem('azyria_checkout')) return;
  sessionStorage.removeItem('azyria_checkout');
  localStorage.removeItem('azyria_cart');
}

function downloadRow({ title: name, url }) {
  // Il server aggiunge "(strumentale)" al titolo.
  const title = name.replace(/ \(strumentale\)$/, () => ` (${t('instrumental')})`);
  const li = document.createElement('li');
  li.className = 'mt-3';
  const el = document.createElement(url ? 'a' : 'p');
  el.className = url
    ? 'block text-center btn-accent btn py-3 px-4'
    : 'text-sm text-zinc-300';
  el.textContent = url ? t('Download {title}', { title }) : t('{title}: this file isn’t available, contact us.', { title });
  if (url) el.href = url;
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

        clearCart();

        if (data.downloads.length) {
          // Così il catalogo, in questo browser, li mostra come già acquistati.
          rememberPurchase(sessionId, data.downloads.filter((d) => d.songId));
          downloadSection.querySelector('#downloads').replaceChildren(...data.downloads.map(downloadRow));
          downloadSection.classList.remove('hidden');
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
