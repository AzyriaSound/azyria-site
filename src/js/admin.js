// admin.js — logica del backoffice con grafica del prototipo
import { supabase, publicUrl } from './api.js';
import { TAGS } from './config.js';

// --- Riferimenti DOM ---
const $ = (sel) => document.querySelector(sel);
const loginForm = $('#login-form');
const loginError = $('#login-error');
const loginSection = $('#login-section');
const adminSection = $('#admin-section');
const logoutBtn = $('#logout');

// --- Stato ---
let limboItems = []; // brani in limbo (con status='limbo')
let wizItem = null;
let wizImg = null;

// --- Toast ---
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3200);
}

// --- Sessione ---
async function checkSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const { data: adminRow } = await supabase
    .from('admins')
    .select('user_id')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (adminRow) {
    showAdmin();
  } else {
    loginError.textContent = 'Accesso negato: utente non admin';
    await supabase.auth.signOut();
  }
}

function showAdmin() {
  loginSection.hidden = true;
  adminSection.hidden = false;
  logoutBtn.hidden = false;
  loadLimbo();
}

// --- Login ---
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.textContent = '';
  const email = $('#email').value;
  const password = $('#password').value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    loginError.textContent = error.message;
    return;
  }
  await checkSession();
});

// --- Logout ---
logoutBtn.addEventListener('click', async () => {
  await supabase.auth.signOut();
  loginSection.hidden = false;
  adminSection.hidden = true;
  logoutBtn.hidden = true;
});

// --- Upload ZIP ---
const zipInput = $('#zip-input');
const uploadStatus = $('#upload-status');

zipInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  uploadStatus.textContent = 'Lettura ZIP...';

  try {
    const zip = await JSZip.loadAsync(file);
    const files = Object.keys(zip.files).filter(name => !zip.files[name].dir);

    const mp3File = files.find(f => f.endsWith('.mp3'));
    const jsonFile = files.find(f => f.endsWith('.json'));
    const jpgFile = files.find(f => f.endsWith('.jpg') || f.endsWith('.jpeg'));

    if (!mp3File || !jsonFile) {
      uploadStatus.textContent = 'ZIP deve contenere almeno un MP3 e un JSON';
      return;
    }

    const jsonText = await zip.file(jsonFile).async('string');
    const meta = JSON.parse(jsonText);

    const mp3Blob = await zip.file(mp3File).async('blob');
    let coverBlob = null;
    if (jpgFile) coverBlob = await zip.file(jpgFile).async('blob');

    let baseSlug = (meta.title || 'senza-titolo')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    let slug = baseSlug;
    let counter = 1;
    while (true) {
      const { data: existing } = await supabase
        .from('songs')
        .select('id')
        .eq('slug', slug)
        .maybeSingle();
      if (!existing) break;
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    uploadStatus.textContent = 'Caricamento in limbo...';

    const mp3Path = `${slug}.mp3`;
    const { error: mp3Err } = await supabase.storage
      .from('limbo')
      .upload(mp3Path, mp3Blob, { upsert: true });
    if (mp3Err) throw mp3Err;

    let coverPath = null;
    if (coverBlob) {
      coverPath = `${slug}.jpg`;
      const { error: coverErr } = await supabase.storage
        .from('limbo')
        .upload(coverPath, coverBlob, { upsert: true });
      if (coverErr) throw coverErr;
    }

    const { error: dbErr } = await supabase.from('songs').insert({
      slug,
      title: meta.title,
      status: 'limbo',
      tags: meta.tags || [],
      story: meta.story || null,
      lyrics_it: meta.lyrics_it || null,
      lyrics_en: meta.lyrics_en || null,
      stream_path: mp3Path,
      master_path: mp3Path,
      cover_path: coverPath,
      source: 'upload',
    });
    if (dbErr) throw dbErr;

    uploadStatus.textContent = `Brano "${meta.title}" caricato in Limbo.`;
    loadLimbo();
    toast(`"${meta.title}" caricato in Limbo`);
  } catch (err) {
    console.error(err);
    uploadStatus.textContent = 'Errore: ' + err.message;
    toast('Errore: ' + err.message);
  }
});

// --- Bottone Drive (simulato) ---
$('#drive-btn')?.addEventListener('click', () => {
  toast('Simulazione: in produzione i file arrivano dalla Drive API tramite il tuo server.');
});

// --- Lista Limbo ---
async function loadLimbo() {
  const container = $('#limbo');
  const empty = $('#limboEmpty');
  const count = $('#limboN');
  if (!container) return;

  const { data, error } = await supabase
    .from('songs')
    .select('*')
    .eq('status', 'limbo')
    .order('created_at', { ascending: false });

  if (error) {
    container.innerHTML = `<li class="text-red-400">Errore: ${error.message}</li>`;
    return;
  }

  limboItems = data;
  if (count) count.textContent = data.length;
  if (empty) empty.classList.toggle('hidden', data.length > 0);

  container.innerHTML = data.map(song => `
    <li class="flex items-center gap-3 p-3 rounded-xl bg-[var(--card)]">
      <span class="text-2xl" aria-hidden="true">🎵</span>
      <div class="min-w-0 flex-1">
        <p class="font-bold truncate">${song.title}</p>
        <p class="text-xs text-zinc-400 truncate">${song.slug}.mp3 · ${song.source || 'upload'}</p>
      </div>
      <button class="preview-btn shrink-0 w-10 h-10 rounded-full bg-[var(--card2)] flex items-center justify-center active:scale-95 transition" data-id="${song.id}" aria-label="Anteprima">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
      </button>
      <button class="wiz-btn shrink-0 bg-[var(--violet)] font-bold rounded-full px-4 py-2 text-sm active:scale-95 transition" data-id="${song.id}">Profila Brano</button>
    </li>
  `).join('');

  // Delegazione eventi
  container.onclick = (e) => {
    const wizBtn = e.target.closest('.wiz-btn');
    if (wizBtn) {
      openWiz(wizBtn.dataset.id);
      return;
    }
    const prevBtn = e.target.closest('.preview-btn');
    if (prevBtn) {
      const song = limboItems.find(s => s.id === prevBtn.dataset.id);
      if (song && song.stream_path) {
        const audio = new Audio(publicUrl('limbo', song.stream_path));
        audio.play().catch(err => toast('Anteprima non disponibile: ' + err.message));
      }
      return;
    }
  };
}

// --- Wizard ---
function openWiz(songId) {
  wizItem = limboItems.find(s => s.id === songId);
  if (!wizItem) return;
  wizImg = null;

  $('#wFile').textContent = `${wizItem.slug}.mp3 · ${wizItem.source || 'upload'}`;
  $('#wT').value = wizItem.title || '';
  $('#wLi').value = wizItem.lyrics_it || '';
  $('#wLe').value = wizItem.lyrics_en || '';
  $('#wS').value = wizItem.story || '';
  $('#wCov').value = '';
  $('#wImg').src = wizItem.cover_path
    ? publicUrl('limbo', wizItem.cover_path)
    : 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#22222c"/></svg>');

  const currentTags = (wizItem.tags || []).map(t => t.toLowerCase());
  $('#wTags').innerHTML = TAGS.map(t => `
    <label class="chip flex items-center gap-2">
      <input type="checkbox" name="wtag" value="${t}" class="accent-green-600" ${currentTags.includes(t.toLowerCase()) ? 'checked' : ''}>
      ${t}
    </label>
  `).join('');

  $('#wiz').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeWiz() {
  $('#wiz').classList.add('hidden');
  document.body.style.overflow = '';
}

function pickCover(inp) {
  const f = inp.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => { wizImg = r.result; $('#wImg').src = wizImg; };
  r.readAsDataURL(f);
}

function demoFill() {
  $('#wT').value = 'Rotta verso Ovest';
  $('#wLi').value = 'Seguo il vento oltre il confine,\nla strada è un sogno che non ha fine.';
  $('#wLe').value = 'I follow the wind beyond the border,\nthe road is a dream with no end.';
  $('#wS').value = 'Scritta in un viaggio verso ovest, al tramonto.';
  document.querySelectorAll('[name=wtag]').forEach(c => c.checked = ['Rock', 'Mystic', 'Italian Sounding'].includes(c.value));
}

// --- Pubblicazione (chiama Edge Function publish-song) ---
async function publish(e) {
  e.preventDefault();
  if (!wizItem) return;

  const tags = [...document.querySelectorAll('[name=wtag]:checked')].map(c => c.value);
  if (!tags.length) {
    toast('Seleziona almeno un tag.');
    return;
  }

  const title = $('#wT').value.trim();
  if (!title) {
    toast('Il titolo è obbligatorio.');
    return;
  }

  // Aggiorna i metadati del brano (prima di pubblicare)
  const { error: updErr } = await supabase
    .from('songs')
    .update({
      title,
      tags,
      story: $('#wS').value.trim() || null,
      lyrics_it: $('#wLi').value.trim() || null,
      lyrics_en: $('#wLe').value.trim() || null,
    })
    .eq('id', wizItem.id);

  if (updErr) {
    toast('Errore aggiornamento: ' + updErr.message);
    return;
  }

  // Se è stata caricata una nuova copertina, caricala in limbo
  if (wizImg) {
    const blob = await (await fetch(wizImg)).blob();
    const coverPath = `${wizItem.slug}.jpg`;
    const { error: coverErr } = await supabase.storage
      .from('limbo')
      .upload(coverPath, blob, { upsert: true });
    if (coverErr) {
      toast('Errore copertina: ' + coverErr.message);
      return;
    }
    await supabase.from('songs').update({ cover_path: coverPath }).eq('id', wizItem.id);
  }

  // Chiama la Edge Function publish-song
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    toast('Sessione scaduta, rifai login');
    return;
  }

  const { data, error } = await supabase.functions.invoke('publish-song', {
    body: { songId: wizItem.id },
  });

  if (error) {
    if (error.context) {
      const body = await error.context.text();
      toast(`Errore ${error.context.status}: ${body}`);
    } else {
      toast('Errore: ' + error.message);
    }
    return;
  }
  if (data?.error) {
    toast('Errore: ' + data.error);
    return;
  }

  closeWiz();
  loadLimbo();
  toast(`"${title}" pubblicato nel catalogo!`);
}

// --- Avvio ---
checkSession();
