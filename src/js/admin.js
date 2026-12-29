// admin.js — logica del backoffice con grafica del prototipo
import { fetchEventTypes, publicUrl, supabase } from './api.js';
import { TAGS } from './config.js';
import { hasTimes, languageOptions, parseLrc } from './lyrics.js';
import { mergeDetails, plainText, readJson, readMp3, writeMp3 } from './song-files.js';
import { allTags, cleanTags, escapeHtml as esc, tagKey } from './text.js';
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
let songs = []; // tutti i brani in limbo e pubblicati, senza quelli eliminati
let wizItem = null; // brano aperto nella scheda di modifica
let wizCover = null; // nuova copertina scelta, già alleggerita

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
  loadSongs();
  loadTypes();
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

// --- Caricamento ---
const filesInput = $('#files-input');
const uploadStatus = $('#upload-status');
const TYPES = { mp3: 'audio/mpeg', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const extension = (name) => name.split('.').pop().toLowerCase();
const baseName = (name) => name.split('/').pop().replace(/\.[^.]+$/, '');

// Gli ZIP vengono aperti: da qui in poi contano solo i file che contengono.
async function collectFiles(list) {
  const files = [];
  for (const file of list) {
    if (extension(file.name) !== 'zip') {
      files.push({ name: file.name, blob: file });
      continue;
    }
    const zip = await JSZip.loadAsync(file);
    for (const entry of Object.values(zip.files)) {
      // macOS aggiunge agli ZIP copie di servizio che non sono brani
      if (entry.dir || /(^|\/)(__MACOSX\/|\.)/.test(entry.name)) continue;
      files.push({ name: entry.name, blob: await entry.async('blob') });
    }
  }
  return files;
}

// Un gruppo per ogni MP3: gli altri file si abbinano per nome. Con un solo MP3 sono tutti suoi.
function groupFiles(files) {
  const mp3s = files.filter((f) => extension(f.name) === 'mp3');
  const others = files.filter((f) => extension(f.name) !== 'mp3');
  const used = new Set();
  const groups = mp3s.map((mp3) => {
    const find = (...types) => {
      const file = others.find((f) => types.includes(extension(f.name))
        && (mp3s.length === 1 || tagKey(baseName(f.name)) === tagKey(baseName(mp3.name))));
      if (file) used.add(file);
      return file?.blob;
    };
    return { name: baseName(mp3.name), mp3: mp3.blob, json: find('json'), lrc: find('lrc'), image: find('jpg', 'jpeg', 'png', 'webp') };
  });
  return { groups, unused: others.filter((f) => !used.has(f)).map((f) => f.name) };
}

async function freeSlug(title) {
  const base = title.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'brano';
  for (let n = 0; ; n++) {
    const slug = n ? `${base}-${n}` : base;
    const { data, error } = await supabase.from('songs').select('id').eq('slug', slug).maybeSingle();
    if (error) throw error;
    if (!data) return slug;
  }
}

async function uploadTo(bucket, path, blob) {
  const { error } = await supabase.storage.from(bucket)
    .upload(path, blob, { upsert: true, contentType: blob.type });
  if (error) throw error;
}

async function importSong(group, status) {
  const mp3 = new Blob([group.mp3], { type: TYPES.mp3 });
  const lrc = group.lrc && await group.lrc.text();
  if (lrc && !hasTimes(lrc)) throw new Error('il file .lrc non contiene tempi');
  const details = mergeDetails(
    readMp3(await mp3.arrayBuffer()),
    lrc && { synced: lrc.trim() },
    group.json && readJson(await group.json.text()),
    { title: group.name },
  );

  const slug = await freeSlug(details.title);
  status('caricamento in Limbo...');
  await uploadTo('limbo', `${slug}.mp3`, mp3);
  const stream = await uploadStream(slug, mp3, (n) => status(`preparazione versione streaming... ${n}%`));

  let coverPath = null;
  const image = group.image ? new Blob([group.image], { type: TYPES.jpg }) : details.cover;
  if (image) {
    coverPath = `${slug}.jpg`;
    await uploadTo('limbo', coverPath, await lightCover(image));
  }

  const { data, error } = await supabase.from('songs').insert({
    slug,
    title: details.title,
    status: 'limbo',
    tags: cleanTags(details.tags, allTags(songs)),
    language: details.language ?? null,
    lyrics: details.lyrics ?? null,
    synced_lyrics: details.synced ?? null,
    story: details.story ?? null,
    stream_path: stream.path,
    duration_s: stream.duration,
    master_path: `${slug}.mp3`,
    cover_path: coverPath,
    source: 'upload',
  }).select('id').single();
  if (error) throw error;
  return data.id;
}

filesInput.addEventListener('change', async () => {
  const list = [...filesInput.files];
  filesInput.value = ''; // così si può riscegliere lo stesso file dopo un errore
  if (!list.length) return;
  filesInput.disabled = true;
  uploadStatus.textContent = 'Lettura dei file...';

  const loaded = [];
  const problems = [];
  try {
    const { groups, unused } = groupFiles(await collectFiles(list));
    if (!groups.length) problems.push('Serve almeno un file MP3.');
    else if (unused.length) problems.push(`File senza un MP3 con lo stesso nome: ${unused.join(', ')}.`);
    for (const group of groups) {
      try {
        loaded.push(await importSong(group, (text) => { uploadStatus.textContent = `${group.name}: ${text}`; }));
      } catch (err) {
        console.error(err);
        problems.push(`${group.name}: ${err.message}.`);
      }
    }
  } catch (err) {
    console.error(err);
    problems.push('Errore: ' + err.message);
  }
  filesInput.disabled = false;

  const done = loaded.length === 1 ? '1 brano caricato in Limbo.' : loaded.length ? `${loaded.length} brani caricati in Limbo.` : '';
  uploadStatus.textContent = [done, ...problems].filter(Boolean).join(' ');
  await loadSongs();
  // Con un solo brano si passa subito al controllo dei dati letti.
  if (loaded.length === 1) openWiz(loaded[0]);
});

// --- Bottone Drive (simulato) ---
$('#drive-btn')?.addEventListener('click', () => {
  toast('Simulazione: in produzione i file arrivano dalla Drive API tramite il tuo server.');
});

// --- Elenchi dei brani ---
async function loadSongs() {
  const { data, error } = await supabase.from('songs').select('*').neq('status', 'removed')
    .order('published_at', { ascending: false }).order('created_at', { ascending: false });
  if (error) {
    for (const id of ['#limbo', '#published']) $(id).replaceChildren(inboxRow('Errore: ' + error.message));
    return;
  }
  songs = data;
  const limbo = songs.filter((s) => s.status === 'limbo');
  const published = songs.filter((s) => s.status === 'published');
  $('#limboN').textContent = limbo.length;
  $('#limboEmpty').classList.toggle('hidden', limbo.length > 0);
  $('#publishedN').textContent = published.length;
  $('#limbo').innerHTML = limbo.map((s) => songItem(s, 'Controlla e pubblica')).join('');
  $('#published').innerHTML = published.map((s) => songItem(s, 'Modifica')).join('');
  loadInstrumentals();
}

// Ciò che manca si vede già dall'elenco.
function missing(song) {
  return [
    !song.lyrics && !song.synced_lyrics && 'testo',
    !hasTimes(song.synced_lyrics) && 'testo sincronizzato',
    !song.language && 'lingua',
    !song.tags?.length && 'tag',
    !song.cover_path && 'copertina',
  ].filter(Boolean);
}

function songItem(song, action) {
  const gaps = missing(song);
  return `
    <li class="flex flex-wrap items-center justify-end gap-3 p-3 rounded-xl bg-[var(--card)]">
      <div class="min-w-0 basis-full sm:basis-0 grow">
        <p class="font-bold truncate">${esc(song.title)}</p>
        <p class="text-xs text-zinc-400">${esc(gaps.length ? 'Manca: ' + gaps.join(', ') : 'Dati completi')}</p>
      </div>
      <button type="button" class="preview-btn shrink-0 w-10 h-10 rounded-full bg-[var(--card2)] flex items-center justify-center active:scale-95 transition" data-id="${song.id}" aria-label="Ascolta ${esc(song.title)}">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
      </button>
      <button type="button" class="wiz-btn shrink-0 bg-[var(--violet)] font-bold rounded-full px-4 py-2 text-sm active:scale-95 transition" data-id="${song.id}">${action}</button>
      <button type="button" class="del-btn shrink-0 rounded-full border border-red-500/50 text-red-300 font-bold px-4 py-2 text-sm active:scale-95 transition" data-id="${song.id}" aria-label="Elimina ${esc(song.title)}">Elimina</button>
    </li>`;
}

// Un solo ascolto alla volta: un secondo tocco lo ferma.
const preview = new Audio();
async function togglePreview(id) {
  if (preview.dataset.id === id && !preview.paused) {
    preview.pause();
    return;
  }
  const song = songs.find((s) => s.id === id);
  if (!song?.stream_path) return;
  try {
    preview.src = await songUrl(song, 'stream', song.stream_path);
    preview.dataset.id = id;
    await preview.play();
  } catch (err) {
    if (err.name !== 'AbortError') toast('Anteprima non disponibile: ' + err.message);
  }
}

// I file di un brano in limbo stanno tutti nel bucket privato limbo.
const songUrl = (song, bucket, path) =>
  song.status === 'limbo' ? limboUrl(path) : publicUrl(bucket, path);

for (const id of ['#limbo', '#published']) {
  $(id).addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (button?.matches('.wiz-btn')) openWiz(button.dataset.id);
    if (button?.matches('.preview-btn')) togglePreview(button.dataset.id);
    if (button?.matches('.del-btn')) askDelete(button.dataset.id);
  });
}

// --- Versioni strumentali ---
// Il file va subito nel bucket privato dei master: si scarica solo dopo l'acquisto.
function loadInstrumentals() {
  const published = songs.filter((s) => s.status === 'published');
  $('#instrumentals').replaceChildren(
    ...(published.length ? published.map(instrumentalRow) : [inboxRow('', 'Ancora nessun brano pubblicato.')]));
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
      const tagged = writeMp3(await file.arrayBuffer(), instrumentalDetails(song), await currentCover(song));
      await uploadTo('masters', path, tagged);
      const { error: dbErr } = await supabase.from('songs')
        .update({ instrumental_path: path }).eq('id', song.id);
      if (dbErr) throw dbErr;
      toast(`Strumentale di "${song.title}" in vendita.`);
    } catch (err) {
      toast('Errore: ' + err.message);
    }
    loadSongs();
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
      ? inboxRow(`${p.type || 'Evento'} · ${r.name || ''}`, [p.organization, r.email, p.phone, p.date && `per il ${p.date}`, `ricevuta ${when(r.created_at)}`].filter(Boolean).join(' · '), p.message)
      : inboxRow('Canzone su misura', `${r.email} · ricevuta ${when(r.created_at)}`, p.description);
  });
  show('#contacts', '#conN', contacts, (c) =>
    inboxRow(c.email, [c.name, c.consent_at && `consenso ${when(c.consent_at)}`].filter(Boolean).join(' · ')));
}

// --- Tipi di evento del modulo per prenotare ---
const typeList = $('#typeList');

function typeRow(name = '') {
  const li = document.createElement('li');
  li.className = 'flex items-center gap-2';
  const input = document.createElement('input');
  Object.assign(input, { value: name, required: true, maxLength: 50, className: 'fld min-w-0 flex-1' });
  input.style.marginTop = 0;
  input.setAttribute('aria-label', 'Tipo di evento');
  const button = (text, label, onClick) => {
    const b = document.createElement('button');
    Object.assign(b, { type: 'button', textContent: text, className: 'chip shrink-0' });
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  };
  li.append(
    input,
    button('↑', 'Sposta su', () => li.previousElementSibling?.before(li)),
    button('×', 'Togli dal menu', () => li.remove()),
  );
  return li;
}

async function loadTypes() {
  try {
    typeList.replaceChildren(...(await fetchEventTypes()).map(typeRow));
  } catch (err) {
    $('#typeStatus').textContent = 'Errore: ' + err.message;
  }
}

$('#typeAdd').addEventListener('click', () => {
  const row = typeRow();
  typeList.append(row);
  row.querySelector('input').focus();
});

$('#types').addEventListener('submit', async (e) => {
  e.preventDefault();
  const names = [...typeList.querySelectorAll('input')].map((input) => input.value.trim());
  if (!names.length || names.includes('')) {
    $('#typeStatus').textContent = names.length ? 'C’è una voce vuota.' : 'Serve almeno una voce.';
    return;
  }
  e.submitter.disabled = true;
  const { error } = await supabase.rpc('set_event_types', { names });
  e.submitter.disabled = false;
  $('#typeStatus').textContent = !error ? 'Voci salvate: il modulo è già aggiornato.'
    : error.code === '23505' ? 'La stessa voce compare due volte.' : 'Errore: ' + error.message;
});

// --- Cancellazione di un brano ---
const delDialog = $('#del');
let delItem = null;

async function askDelete(id) {
  const song = songs.find((s) => s.id === id);
  if (!song) return;
  // Le vendite si controllano prima, per dire che cosa succederà davvero.
  const { count, error } = await supabase.from('order_items')
    .select('id', { count: 'exact', head: true }).eq('song_id', id);
  if (error) {
    toast('Errore: ' + error.message);
    return;
  }
  delItem = song;
  $('#dTitle').textContent = `Eliminare "${song.title}"?`;
  $('#dText').textContent = count
    ? 'Questo brano è già stato acquistato: sparirà dal sito e non sarà più in vendita, ma chi lo ha comprato potrà ancora scaricarlo. Non potrai rimetterlo online da qui.'
    : song.status === 'limbo'
      ? 'Il brano e i suoi file saranno cancellati per sempre.'
      : 'Il brano sparirà dal sito. I suoi file, compresa la versione strumentale, e i suoi ascolti saranno cancellati per sempre.';
  $('#dConfirm').textContent = count ? 'Togli dal sito' : 'Elimina per sempre';
  $('#dStatus').textContent = '';
  delDialog.showModal();
}

async function confirmDelete() {
  const song = delItem;
  const buttons = [$('#dConfirm'), $('#dCancel')];
  buttons.forEach((b) => { b.disabled = true; });
  $('#dStatus').textContent = '';
  const { data, error } = await supabase.functions.invoke('delete-song', { body: { songId: song.id } });
  buttons.forEach((b) => { b.disabled = false; });
  if (error) {
    const body = await error.context?.json?.().catch(() => null);
    $('#dStatus').textContent = body?.error ?? error.message;
    loadSongs();
    return;
  }
  if (preview.dataset.id === song.id) preview.pause();
  delDialog.close();
  toast((data.kept ? `"${song.title}" tolto dal sito. Il file resta per chi lo ha comprato o lo sta pagando.` : `"${song.title}" eliminato.`)
    + (data.clean ? '' : ' Un file però è rimasto nell’archivio.'));
  loadSongs();
}

$('#dConfirm').addEventListener('click', confirmDelete);
$('#dCancel').addEventListener('click', () => delDialog.close());
// Esc non chiude mentre la cancellazione è in corso.
delDialog.addEventListener('cancel', (e) => { if ($('#dConfirm').disabled) e.preventDefault(); });

// --- Scheda di modifica: vale per i brani in limbo e per quelli pubblicati ---
const EMPTY_COVER = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#22222c"/></svg>');
const wizStatus = (text) => { $('#wStatus').textContent = text; };

$('#wLang').append(...languageOptions().map(({ code, name }) => new Option(name, code)));

function openWiz(songId) {
  wizItem = songs.find((s) => s.id === songId);
  if (!wizItem) return;
  const item = wizItem;
  const limbo = item.status === 'limbo';
  wizCover = null;
  wizStatus('');

  $('#wTitle').textContent = limbo ? 'Controlla e pubblica' : 'Modifica brano';
  $('#wFile').textContent = limbo ? 'Non ancora pubblicato' : `Pubblicato · /brano/${item.slug}`;
  $('#wPublish').hidden = !limbo;
  $('#wSave').textContent = limbo ? 'Salva senza pubblicare' : 'Salva le modifiche';
  $('#wT').value = item.title || '';
  $('#wA').value = item.artist || 'Azyria';
  $('#wLang').value = item.language || '';
  $('#wL').value = item.lyrics || '';
  $('#wLrc').value = item.synced_lyrics || '';
  $('#wS').value = item.story || '';
  $('#wCov').value = '';
  $('#wLrcFile').value = '';
  $('#wImg').src = EMPTY_COVER;
  if (item.cover_path) {
    Promise.resolve(songUrl(item, 'covers', item.cover_path))
      .then((url) => { if (wizItem === item && !wizCover) $('#wImg').src = url; })
      .catch((err) => console.warn('Copertina non disponibile:', err));
  }
  setTags(item.tags || []);

  $('#wiz').classList.remove('hidden');
  $('#wForm').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

function closeWiz() {
  if ($('#wFields').disabled) return; // salvataggio in corso
  wizItem = null;
  $('#wiz').classList.add('hidden');
  document.body.style.overflow = '';
}

const formTags = () => cleanTags($('#wTags').value, [...allTags(songs), ...TAGS]);

function setTags(tags) {
  $('#wTags').value = tags.join(', ');
  paintTagChips();
}

// Sotto al campo, i tag già usati o suggeriti: un tocco li aggiunge o li toglie.
function paintTagChips() {
  const chosen = new Set(formTags().map(tagKey));
  $('#wTagChips').replaceChildren(...cleanTags([...allTags(songs), ...TAGS]).map((tag) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = tag;
    chip.setAttribute('aria-pressed', chosen.has(tagKey(tag)));
    chip.addEventListener('click', () => {
      const tags = formTags();
      setTags(chosen.has(tagKey(tag)) ? tags.filter((t) => tagKey(t) !== tagKey(tag)) : [...tags, tag]);
    });
    return chip;
  }));
}

async function pickCover(file) {
  if (!file) return;
  try {
    wizCover = await lightCover(file);
    const reader = new FileReader();
    reader.onload = () => { $('#wImg').src = reader.result; };
    reader.readAsDataURL(wizCover);
  } catch (err) {
    console.error(err);
    toast('Copertina non leggibile: usa un file JPG o PNG.');
  }
}

async function pickLrc(file) {
  if (!file) return;
  const text = await file.text();
  if (!hasTimes(text)) {
    toast('Questo file non contiene tempi: serve un .lrc.');
    return;
  }
  $('#wLrc').value = text.trim();
  if (!$('#wL').value.trim()) $('#wL').value = plainText(text);
}

const masterBucket = (song) => song.status === 'limbo' ? 'limbo' : 'masters';

async function download(bucket, path) {
  const { data, error } = await supabase.storage.from(bucket)
    .download(path, {}, { cache: 'no-store' }); // mai una copia vecchia: verrebbe ricaricata al posto di quella giusta
  if (error) throw error;
  return data;
}

// Riempie la scheda con ciò che c'è nell'MP3. Si salva solo dopo il controllo.
async function readFromMp3() {
  const item = wizItem;
  if (!item.master_path) return;
  wizStatus('Lettura del file MP3...');
  try {
    const file = await download(masterBucket(item), item.master_path);
    const found = mergeDetails(readMp3(await file.arrayBuffer()));
    if (wizItem !== item) return;
    const filled = [];
    const put = (id, value, name) => { if (value) { $(id).value = value; filled.push(name); } };
    if (!$('#wT').value.trim()) put('#wT', found.title, 'titolo');
    put('#wL', found.lyrics, 'testo');
    // L'MP3 non conserva le righe vuote: se il resto è uguale, si tiene il testo già impaginato.
    const timed = (lrc) => JSON.stringify(parseLrc(lrc ?? '').filter((line) => !line.gap));
    if (timed(found.synced) !== timed($('#wLrc').value)) put('#wLrc', found.synced, 'testo sincronizzato');
    put('#wLang', found.language, 'lingua');
    put('#wS', found.story, 'storia');
    if (found.tags?.length) { setTags(cleanTags([...formTags(), ...found.tags])); filled.push('tag'); }
    wizStatus(filled.length ? `Letti dal file: ${filled.join(', ')}. Controlla e salva.` : 'Il file MP3 non contiene altri dati.');
  } catch (err) {
    console.error(err);
    wizStatus('Errore: ' + err.message);
  }
}

// La copertina attuale, nel formato che serve per scriverla nell'MP3.
async function currentCover(song) {
  if (!song.cover_path) return null;
  const blob = await download(song.status === 'limbo' ? 'limbo' : 'covers', song.cover_path);
  return coverBytes(blob);
}
const coverBytes = async (blob) => ({
  type: blob.type.startsWith('image/') ? blob.type : 'image/jpeg',
  bytes: new Uint8Array(await blob.arrayBuffer()),
});

const instrumentalDetails = (song) =>
  ({ title: `${song.title} (strumentale)`, artist: song.artist, tags: song.tags, story: song.story, language: null, lyrics: null, synced_lyrics: null });

// Aggiorna i dati dentro gli MP3 in vendita, senza toccare l'audio.
async function retagFiles(song) {
  const cover = await currentCover(song);
  const files = [[masterBucket(song), song.master_path, song], ['masters', song.instrumental_path, instrumentalDetails(song)]];
  for (const [bucket, path, details] of files) {
    if (!path) continue;
    const file = await download(bucket, path);
    await uploadTo(bucket, path, writeMp3(await file.arrayBuffer(), details, cover));
  }
}

function readForm() {
  const synced = $('#wLrc').value.trim();
  const values = {
    title: $('#wT').value.trim(),
    artist: $('#wA').value.trim() || 'Azyria',
    language: $('#wLang').value || null,
    lyrics: $('#wL').value.trim() || (synced ? plainText(synced) : null),
    synced_lyrics: synced || null,
    story: $('#wS').value.trim() || null,
    tags: formTags(),
  };
  if (!values.title) throw new Error('Il titolo è obbligatorio.');
  if (synced && !hasTimes(synced)) throw new Error('Il testo sincronizzato non contiene tempi come [00:12.50].');
  if (values.lyrics && !values.language) throw new Error('Scegli la lingua del testo.');
  return values;
}

async function saveSong(item) {
  const values = readForm();
  const oldCover = item.cover_path;
  if (wizCover) {
    wizStatus('Caricamento della copertina...');
    const limbo = item.status === 'limbo';
    // Un nome nuovo a ogni cambio, altrimenti i browser mostrano ancora quella vecchia.
    values.cover_path = limbo ? `${item.slug}.jpg` : `${item.slug}-${Date.now()}.jpg`;
    await uploadTo(limbo ? 'limbo' : 'covers', values.cover_path, wizCover);
  }

  wizStatus('Salvataggio...');
  const { data, error } = await supabase.from('songs').update(values).eq('id', item.id).select().single();
  if (error) throw error;
  Object.assign(item, data);
  wizCover = null;
  if (oldCover && oldCover !== item.cover_path) {
    const { error: rmErr } = await supabase.storage.from('covers').remove([oldCover]);
    if (rmErr) console.warn('Vecchia copertina non eliminata:', rmErr);
  }

  wizStatus('Aggiornamento del file MP3...');
  try {
    await retagFiles(item);
  } catch (err) {
    console.error(err);
    throw new Error('Dati salvati sul sito, ma il file MP3 non è stato aggiornato: ' + err.message);
  }
}

async function publishSong(item) {
  // I brani caricati con le prime versioni del sito hanno solo il master
  if (item.stream_path === item.master_path) {
    wizStatus('Preparazione versione streaming...');
    const stream = await uploadStream(item.slug, await download('limbo', item.master_path));
    const { error } = await supabase.from('songs')
      .update({ stream_path: stream.path, duration_s: stream.duration }).eq('id', item.id);
    if (error) throw error;
    item.stream_path = stream.path;
  }
  wizStatus('Pubblicazione...');
  const { data, error } = await supabase.functions.invoke('publish-song', { body: { songId: item.id } });
  if (error) {
    const body = await error.context?.json?.().catch(() => null);
    throw new Error(body?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
}

async function submitWiz(e) {
  e.preventDefault();
  const item = wizItem;
  if (!item) return;
  const publishing = e.submitter === $('#wPublish');
  try {
    if (publishing && !formTags().length) throw new Error('Aggiungi almeno un tag.');
    $('#wFields').disabled = true;
    await saveSong(item);
    if (publishing) await publishSong(item);
  } catch (err) {
    console.error(err);
    wizStatus(err.message);
    toast(err.message);
    $('#wFields').disabled = false;
    loadSongs();
    return;
  }
  $('#wFields').disabled = false;
  closeWiz();
  toast(publishing ? `"${item.title}" pubblicato nel catalogo!` : `"${item.title}" aggiornato.`);
  loadSongs();
}

// Niente onclick nell'HTML: la Content-Security-Policy blocca il codice in linea.
$('#wForm').addEventListener('submit', submitWiz);
$('#wClose').addEventListener('click', closeWiz);
$('#wRead').addEventListener('click', readFromMp3);
$('#wTags').addEventListener('input', paintTagChips);
$('#wCov').addEventListener('change', (e) => pickCover(e.target.files[0]));
$('#wLrcFile').addEventListener('change', (e) => pickLrc(e.target.files[0]));
$('#wiz').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeWiz(); });

// --- Avvio ---
checkSession();
