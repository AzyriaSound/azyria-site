// admin.js — logica del backoffice con grafica del prototipo
import { supabase } from './api.js';
import { TAGS } from './config.js';
import JSZip from './vendor/jszip.js';

// --- Riferimenti DOM ---
const $ = (sel) => document.querySelector(sel);
const loginForm = $('#login-form');
const loginError = $('#login-error');
const loginSection = $('#login-section');
const adminSection = $('#admin-section');
const logoutBtn = $('#logout');
const menuBtn = $('#menu-btn');
const menuPanel = $('#menu-panel');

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

// --- Menu ---
function setMenu(open) {
  menuPanel.hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
}

// Dashboard e logout compaiono solo dopo l'accesso
function setMenuAdmin(isAdmin) {
  $('#menu-dashboards').hidden = !isAdmin;
  $('#menu-logout').hidden = !isAdmin;
}

menuBtn.addEventListener('click', () => setMenu(menuPanel.hidden));
menuPanel.addEventListener('click', (e) => {
  if (e.target.closest('a')) setMenu(false);
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#menu')) setMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || menuPanel.hidden) return;
  setMenu(false);
  menuBtn.focus();
});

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
  setMenuAdmin(true);
  loadLimbo();
  loadInstrumentals();
  loadInbox();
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
  setMenuAdmin(false);
  setMenu(false);
});

// --- Versione leggera per lo streaming ---
// Il bucket stream è pubblico: ci va solo questa copia, mai il master in vendita.
async function encodeStream(masterBlob, onProgress) {
  const { Mp3Encoder } = await import('./vendor/lamejs.js');
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const pcm = await ctx.decodeAudioData(await masterBlob.arrayBuffer());
  const masterKbps = (masterBlob.size * 8) / pcm.duration / 1000;
  const encoder = new Mp3Encoder(2, 44100, masterKbps > 160 ? 128 : 96);

  const toInt16 = (channel) => {
    const out = new Int16Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      const v = Math.max(-1, Math.min(1, channel[i]));
      out[i] = v < 0 ? v * 32768 : v * 32767;
    }
    return out;
  };
  const left = toInt16(pcm.getChannelData(0));
  const right = pcm.numberOfChannels > 1 ? toInt16(pcm.getChannelData(1)) : left;

  const BLOCK = 1152 * 200;
  const parts = [];
  for (let i = 0; i < left.length; i += BLOCK) {
    parts.push(encoder.encodeBuffer(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK)));
    onProgress?.(Math.round((i / left.length) * 100));
    await new Promise((done) => setTimeout(done)); // lascia aggiornare la pagina
  }
  parts.push(encoder.flush());

  const blob = new Blob(parts, { type: 'audio/mpeg' });
  if (blob.size >= masterBlob.size) {
    throw new Error('Il master è già troppo compresso: caricane uno di qualità più alta');
  }
  return { blob, duration: Math.round(pcm.duration) };
}

async function uploadStream(slug, masterBlob, onProgress) {
  const { blob, duration } = await encodeStream(masterBlob, onProgress);
  const path = `${slug}-stream.mp3`;
  const { error } = await supabase.storage
    .from('limbo')
    .upload(path, blob, { upsert: true, contentType: 'audio/mpeg' });
  if (error) throw error;
  return { path, duration };
}

// Il Limbo è privato: per ascoltare o vedere un file serve un link firmato.
async function limboUrl(path) {
  const { data, error } = await supabase.storage.from('limbo').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

// WhatsApp ignora le anteprime sopra i 600 KB: le copertine pesanti si riducono prima dell'invio.
const MAX_COVER_BYTES = 500 * 1024;
async function lightCover(blob) {
  if (blob.type === 'image/jpeg' && blob.size <= MAX_COVER_BYTES) return blob;
  const image = await createImageBitmap(blob);
  const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0e0e12'; // sfondo del sito, per le immagini trasparenti
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  let light;
  for (const quality of [0.88, 0.75, 0.6]) {
    light = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (!light) throw new Error('Copertina non leggibile');
    if (light.size <= MAX_COVER_BYTES) break;
  }
  return light;
}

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

    // I file estratti dallo ZIP non hanno un tipo: va indicato qui.
    const mp3Blob = new Blob([await zip.file(mp3File).async('blob')], { type: 'audio/mpeg' });
    let coverBlob = null;
    if (jpgFile) coverBlob = await lightCover(new Blob([await zip.file(jpgFile).async('blob')], { type: 'image/jpeg' }));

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

    const stream = await uploadStream(slug, mp3Blob, (n) => {
      uploadStatus.textContent = `Preparazione versione streaming... ${n}%`;
    });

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
      stream_path: stream.path,
      duration_s: stream.duration,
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
        limboUrl(song.stream_path)
          .then(url => new Audio(url).play())
          .catch(err => toast('Anteprima non disponibile: ' + err.message));
      }
      return;
    }
  };
}

// --- Versioni strumentali ---
// Il file va subito nel bucket privato dei master: si scarica solo dopo l'acquisto.
async function loadInstrumentals() {
  const { data, error } = await supabase.from('songs')
    .select('id, slug, title, instrumental_path').eq('status', 'published')
    .order('published_at', { ascending: false });
  $('#instrumentals').replaceChildren(
    ...(error ? [inboxRow('Errore: ' + error.message)]
      : data.length ? data.map(instrumentalRow) : [inboxRow('', 'Ancora nessun brano pubblicato.')]));
}

function instrumentalRow(song) {
  const li = inboxRow(song.title, song.instrumental_path ? 'In vendita' : 'Non caricata');
  const label = document.createElement('label');
  label.className = 'chip inline-block mt-2';
  label.textContent = song.instrumental_path ? 'Sostituisci MP3' : 'Carica MP3';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.mp3,audio/mpeg';
  input.className = 'sr-only';
  input.setAttribute('aria-label', `${label.textContent} strumentale di ${song.title}`);
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    if (!/\.mp3$/i.test(file.name)) {
      toast('Serve un file MP3.');
      return;
    }
    input.disabled = true;
    toast('Caricamento della versione strumentale...');
    try {
      const path = `${song.slug}-strumentale.mp3`;
      const { error: upErr } = await supabase.storage.from('masters')
        .upload(path, new Blob([file], { type: 'audio/mpeg' }), { upsert: true });
      if (upErr) throw upErr;
      const { error: dbErr } = await supabase.from('songs')
        .update({ instrumental_path: path }).eq('id', song.id);
      if (dbErr) throw dbErr;
      toast(`Strumentale di "${song.title}" in vendita.`);
    } catch (err) {
      toast('Errore: ' + err.message);
    }
    loadInstrumentals();
  });
  label.append(input);
  li.append(label);
  return li;
}

// --- Richieste e iscrizioni ---
// I testi arrivano dal pubblico: si inseriscono solo con textContent, mai come HTML.
function inboxRow(title, meta, body) {
  const li = document.createElement('li');
  li.className = 'p-3 rounded-xl bg-[var(--card)]';
  [[title, 'font-bold break-words'], [meta, 'text-xs text-zinc-400 break-words'], [body, 'text-sm mt-2 whitespace-pre-wrap break-words']]
    .forEach(([text, className]) => {
      if (!text) return;
      const p = document.createElement('p');
      p.className = className;
      p.textContent = text;
      li.append(p);
    });
  return li;
}

async function loadInbox() {
  const when = (iso) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
  const [requests, contacts] = await Promise.all([
    supabase.from('requests').select('kind, name, email, payload, created_at', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('contacts').select('name, email, consent_at', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(100),
  ]);

  const show = (list, counter, result, toRow) => {
    $(counter).textContent = result.count ?? '';
    const rows = result.error ? [inboxRow('Errore: ' + result.error.message)] : result.data.map(toRow);
    $(list).replaceChildren(...(rows.length ? rows : [inboxRow('', 'Ancora nulla.')]));
  };

  show('#requests', '#reqN', requests, (r) => {
    const p = r.payload || {};
    return r.kind === 'evento'
      ? inboxRow(`${p.type || 'Evento'} · ${r.name || ''}`, [r.email, p.date && `per il ${p.date}`, `ricevuta ${when(r.created_at)}`].filter(Boolean).join(' · '), p.message)
      : inboxRow('Canzone su misura', `${r.email} · ricevuta ${when(r.created_at)}`, p.description);
  });
  show('#contacts', '#conN', contacts, (c) =>
    inboxRow(c.email, [c.name, c.consent_at && `consenso ${when(c.consent_at)}`].filter(Boolean).join(' · ')));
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
  $('#wImg').src = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#22222c"/></svg>');

  if (wizItem.cover_path) {
    const item = wizItem;
    limboUrl(item.cover_path)
      .then(url => { if (wizItem === item && !wizImg) $('#wImg').src = url; })
      .catch(err => console.warn('Copertina non disponibile:', err));
  }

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
    let blob;
    try {
      blob = await lightCover(await (await fetch(wizImg)).blob());
    } catch (err) {
      console.error(err);
      toast('Copertina non leggibile: usa un file JPG o PNG.');
      return;
    }
    const coverPath = `${wizItem.slug}.jpg`;
    const { error: coverErr } = await supabase.storage
      .from('limbo')
      .upload(coverPath, blob, { upsert: true, contentType: blob.type });
    if (coverErr) {
      toast('Errore copertina: ' + coverErr.message);
      return;
    }
    const { error: pathErr } = await supabase
      .from('songs').update({ cover_path: coverPath }).eq('id', wizItem.id);
    if (pathErr) {
      toast('Errore copertina: ' + pathErr.message);
      return;
    }
  }

  // I brani caricati prima di questa versione hanno solo il master
  if (wizItem.stream_path === wizItem.master_path) {
    try {
      toast('Preparazione versione streaming...');
      const { data: master, error: dlErr } = await supabase.storage
        .from('limbo').download(wizItem.master_path);
      if (dlErr) throw dlErr;
      const stream = await uploadStream(wizItem.slug, master);
      const { error: pathErr } = await supabase
        .from('songs')
        .update({ stream_path: stream.path, duration_s: stream.duration })
        .eq('id', wizItem.id);
      if (pathErr) throw pathErr;
      wizItem.stream_path = stream.path;
    } catch (err) {
      toast('Errore versione streaming: ' + err.message);
      return;
    }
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
  loadInstrumentals();
  toast(`"${title}" pubblicato nel catalogo!`);
}

// Niente onclick nell'HTML: la Content-Security-Policy blocca il codice in linea.
$('#wForm').addEventListener('submit', publish);
$('#wClose').addEventListener('click', closeWiz);
$('#wDemo').addEventListener('click', demoFill);
$('#wCov').addEventListener('change', (e) => pickCover(e.target));
$('#wiz').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeWiz(); });

// --- Avvio ---
checkSession();
