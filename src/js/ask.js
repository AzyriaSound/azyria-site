// ask.js — la finestra di conferma del backoffice
import { $, toast } from './ui.js';

const dialog = $('#del');
let asking = null;

// { title, text, button, run, again, cancel, onEnd }
// Con again le conferme sono due: la prima spiega che cosa succede, la seconda chiede di nuovo.
// run restituisce il messaggio da mostrare alla fine; se fallisce, l'errore resta nella finestra.
export function ask(request) {
  asking = { ...request, sure: !request.again };
  $('#dTitle').textContent = request.title;
  $('#dText').textContent = request.text;
  $('#dConfirm').textContent = request.button;
  $('#dCancel').textContent = request.cancel ?? 'Annulla';
  $('#dStatus').textContent = '';
  dialog.showModal();
}

async function confirmAsked() {
  const buttons = [$('#dConfirm'), $('#dCancel')];
  if (!asking.sure) {
    asking.sure = true;
    $('#dTitle').textContent = 'Conferma di nuovo';
    $('#dText').textContent = asking.again;
    $('#dConfirm').textContent = `Sì, ${asking.button[0].toLowerCase()}${asking.button.slice(1)}`;
    // Una pausa breve: un doppio clic non deve valere come due conferme.
    $('#dConfirm').disabled = true;
    setTimeout(() => { $('#dConfirm').disabled = false; }, 800);
    $('#dCancel').focus();
    return;
  }
  buttons.forEach((b) => { b.disabled = true; });
  $('#dStatus').textContent = '';
  const { run, onEnd } = asking;
  try {
    const message = await run();
    dialog.close();
    toast(message);
  } catch (err) {
    $('#dStatus').textContent = err.message;
  }
  buttons.forEach((b) => { b.disabled = false; });
  onEnd?.();
}

$('#dConfirm').addEventListener('click', confirmAsked);
$('#dCancel').addEventListener('click', () => dialog.close());
// Esc non chiude mentre l'operazione è in corso.
dialog.addEventListener('cancel', (e) => { if ($('#dCancel').disabled) e.preventDefault(); });
