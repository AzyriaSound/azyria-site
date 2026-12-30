// account.js — accesso di chi compra e download dei brani acquistati
import { locale, serverText, t } from './i18n.js';
import { supabase, publicUrl } from './api.js';

const $ = (sel) => document.querySelector(sel);
const fmtDate = (iso) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

let currentUserId = null;

async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;
  let message = t('The service isn’t available right now. Try again shortly.');
  try { message = serverText((await error.context.json()).error, message); } catch { /* risposta non JSON */ }
  throw new Error(message);
}

// --- Accesso ---
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('#login-form button');
  const status = $('#login-status');
  const email = $('#email').value.trim();

  button.disabled = true;
  status.textContent = t('Sending…');
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${location.origin}/account.html` },
  });
  button.disabled = false;

  if (error) {
    status.textContent = error.status === 429
      ? t('Too many attempts. Wait a few minutes and try again.')
      : t('We couldn’t send the link. Check the email address and try again.');
    console.warn('Accesso non riuscito:', error);
    return;
  }
  status.textContent = t('We’ve sent a link to {email}. Open it to sign in, and check your spam folder too.', { email });
});

$('#logout').addEventListener('click', () => supabase.auth.signOut({ scope: 'local' }));

// --- Acquisti ---
function songRow(song) {
  const li = document.createElement('li');
  li.className = 'list-card';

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
  date.className = 'note';
  date.textContent = t('Bought on {date}', { date: fmtDate(song.purchased_at) });
  text.append(title, date);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shrink-0 btn-accent btn px-4 py-2 text-sm';
  button.textContent = t('Download');
  button.setAttribute('aria-label', t('Download {title}', { title: song.title }));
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
  li.className = 'list-card justify-between';
  const text = document.createElement('p');
  text.className = 'text-sm';
  text.textContent = t('Custom song, {date}', { date: fmtDate(order.purchased_at) });
  li.append(text);

  if (order.sent) {
    const tag = document.createElement('span');
    tag.className = 'tag shrink-0';
    tag.textContent = t('Request sent');
    li.append(tag);
  } else {
    const link = document.createElement('a');
    link.className = 'chip shrink-0';
    link.href = `/grazie.html?session_id=${encodeURIComponent(order.sessionId)}`;
    link.textContent = t('Describe the song');
    li.append(link);
  }
  return li;
}

async function loadPurchases() {
  const status = $('#purchases-status');
  status.textContent = t('Loading…');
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
  $('#login-status').textContent = t('This link has expired or has already been used. Ask for a new one.');
  history.replaceState(null, '', location.pathname);
}

// Le chiamate a Supabase dentro questo evento lo bloccherebbero: si rimandano.
supabase.auth.onAuthStateChange((_event, session) => setTimeout(() => render(session)));

// Tornando su questa pagina senza ricaricarla, l'elenco si aggiorna.
window.addEventListener('azyria:page', (e) => { if (e.detail === 'account' && currentUserId) loadPurchases(); });
