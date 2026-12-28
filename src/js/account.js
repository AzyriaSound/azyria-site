// account.js — accesso di chi compra e download dei brani acquistati
import { supabase, publicUrl } from './api.js';

const $ = (sel) => document.querySelector(sel);
const fmtDate = (iso) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });

let currentUserId = null;

async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;
  let message = 'Servizio non disponibile, riprova tra poco.';
  try { message = (await error.context.json()).error || message; } catch { /* risposta non JSON */ }
  throw new Error(message);
}

// --- Accesso ---
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('#login-form button');
  const status = $('#login-status');
  const email = $('#email').value.trim();

  button.disabled = true;
  status.textContent = 'Invio in corso...';
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${location.origin}/account.html` },
  });
  button.disabled = false;

  if (error) {
    status.textContent = error.status === 429
      ? 'Troppi tentativi. Aspetta qualche minuto e riprova.'
      : 'Non riusciamo a inviare il link. Controlla l’email e riprova.';
    console.warn('Accesso non riuscito:', error);
    return;
  }
  status.textContent = `Ti abbiamo inviato un link a ${email}. Aprilo per entrare; controlla anche lo spam.`;
});

$('#logout').addEventListener('click', () => supabase.auth.signOut({ scope: 'local' }));

// --- Acquisti ---
function songRow(song) {
  const li = document.createElement('li');
  li.className = 'flex items-center gap-3 p-3 rounded-xl bg-[var(--card)]';

  const img = document.createElement('img');
  img.alt = '';
  img.className = 'w-14 h-14 rounded-lg bg-zinc-800 shrink-0 object-cover';
  if (song.cover_path) img.src = publicUrl('covers', song.cover_path);

  const text = document.createElement('div');
  text.className = 'min-w-0 flex-1';
  const title = document.createElement('p');
  title.className = 'font-bold truncate';
  title.textContent = song.title;
  const date = document.createElement('p');
  date.className = 'text-xs text-zinc-400';
  date.textContent = `Acquistato il ${fmtDate(song.purchased_at)}`;
  text.append(title, date);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shrink-0 bg-[var(--accent)] text-black font-bold rounded-full px-4 py-2 text-sm active:scale-95 transition';
  button.textContent = 'Scarica';
  button.setAttribute('aria-label', `Scarica ${song.title}`);
  button.addEventListener('click', async () => {
    button.disabled = true;
    $('#purchases-status').textContent = '';
    try {
      const { url } = await invoke('my-purchases', { songId: song.id, kind: song.kind });
      location.href = url;
    } catch (err) {
      $('#purchases-status').textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });

  li.append(img, text, button);
  return li;
}

function customRow(order) {
  const li = document.createElement('li');
  li.className = 'flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--card)]';
  const text = document.createElement('p');
  text.className = 'text-sm';
  text.textContent = `Canzone su misura del ${fmtDate(order.purchased_at)}`;
  li.append(text);

  if (order.sent) {
    const tag = document.createElement('span');
    tag.className = 'tag shrink-0';
    tag.textContent = 'Richiesta inviata';
    li.append(tag);
  } else {
    const link = document.createElement('a');
    link.className = 'chip shrink-0';
    link.href = `/grazie.html?session_id=${encodeURIComponent(order.sessionId)}`;
    link.textContent = 'Descrivi la canzone';
    li.append(link);
  }
  return li;
}

async function loadPurchases() {
  const status = $('#purchases-status');
  status.textContent = 'Caricamento...';
  try {
    const { songs, custom } = await invoke('my-purchases', {});
    $('#songs').replaceChildren(...songs.map(songRow));
    $('#custom').replaceChildren(...custom.map(customRow));
    $('#custom-section').hidden = !custom.length;
    $('#no-songs').hidden = songs.length > 0;
    status.textContent = '';
  } catch (err) {
    status.textContent = err.message;
  }
}

// --- Sessione ---
function render(session) {
  const user = session?.user ?? null;
  $('#login-section').hidden = !!user;
  $('#account-section').hidden = !user;
  $('#logout').hidden = !user;

  // L'evento si ripete a ogni rinnovo della sessione: si ricarica solo se cambia persona.
  if (user?.id === currentUserId) return;
  currentUserId = user?.id ?? null;
  $('#songs').replaceChildren();
  $('#custom').replaceChildren();
  if (user) {
    $('#account-email').textContent = user.email;
    loadPurchases();
  }
}

// Link scaduto o già usato: Supabase riporta l'errore nell'indirizzo.
if (new URLSearchParams(location.hash.slice(1)).has('error')) {
  $('#login-status').textContent = 'Il link è scaduto o è già stato usato. Richiedine uno nuovo.';
  history.replaceState(null, '', location.pathname);
}

// Le chiamate a Supabase dentro questo evento lo bloccherebbero: si rimandano.
supabase.auth.onAuthStateChange((_event, session) => setTimeout(() => render(session)));
