// grazie.js — conferma del pagamento, download e richiesta su misura
import { supabase } from './api.js';
import { rememberPurchase } from './owned.js';

const params = new URLSearchParams(window.location.search);
const sessionId = params.get('session_id');
const statusEl = document.querySelector('#status');
const downloadSection = document.querySelector('#download-section');
const requestSection = document.querySelector('#request-section');
const requestForm = document.querySelector('#request-form');
const requestStatus = document.querySelector('#request-status');

// Si svuota solo al ritorno da un pagamento, non riaprendo la pagina dall'account.
function clearCart() {
  if (!sessionStorage.getItem('azyria_checkout')) return;
  sessionStorage.removeItem('azyria_checkout');
  localStorage.removeItem('azyria_cart');
}

function downloadRow({ title, url }) {
  const li = document.createElement('li');
  li.className = 'mt-3';
  const el = document.createElement(url ? 'a' : 'p');
  el.className = url
    ? 'block text-center bg-[var(--accent)] text-black font-bold rounded-full py-3 px-4 active:scale-95 transition'
    : 'text-sm text-zinc-300';
  el.textContent = url ? `Scarica ${title}` : `${title}: file non disponibile, contattaci.`;
  if (url) el.href = url;
  li.append(el);
  return li;
}

if (!sessionId) {
  statusEl.textContent = 'Sessione di pagamento mancante.';
} else {
  let attempts = 0;
  const maxAttempts = 15;

  // L'ordine si legge solo dal server: la tabella orders non è pubblica.
  async function checkOrder() {
    const { data, error } = await supabase.functions.invoke('claim-download', {
      body: { sessionId },
    });

    if (data?.status === 'paid') {
      statusEl.textContent = 'Pagamento confermato!';

      clearCart();

      if (data.downloads.length) {
        // Così il catalogo, in questo browser, li mostra come già acquistati.
        rememberPurchase(sessionId, data.downloads.filter((d) => d.songId));
        document.querySelector('#downloads').replaceChildren(...data.downloads.map(downloadRow));
        downloadSection.classList.remove('hidden');
      }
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
      statusEl.textContent = 'Non riusciamo a recuperare il tuo ordine. Ricarica la pagina o contattaci.';
    } else {
      statusEl.textContent = 'Pagamento in elaborazione. Ricarica la pagina tra poco.';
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

  requestStatus.textContent = 'Invio in corso...';
  const { data, error } = await supabase.functions.invoke('submit-request', {
    body: { sessionId, description: desc },
  });

  if (error) {
    requestStatus.textContent = 'Errore: ' + (error.message || 'sconosciuto');
    return;
  }
  if (data?.error) {
    requestStatus.textContent = 'Errore: ' + data.error;
    return;
  }

  requestStatus.textContent = 'Richiesta inviata! Ti contatteremo presto.';
  requestForm.reset();
  requestForm.querySelector('button').disabled = true;
});
