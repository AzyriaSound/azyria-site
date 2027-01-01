// admin.js — logica del backoffice con grafica del prototipo
import { fetchEventTypes, fetchTagLists, publicUrl, supabase } from './api.js';
import { cleanLrc, hasTimes, languageOptions, parseLrc } from './lyrics.js';
import { mergeDetails, plainText, readJson, readMp3, writeMp3 } from './song-files.js';
import { allTags, categoryOf, CATEGORIES, cleanTags, englishName, isFixed, mainTag, needsVoice, OTHER, songTags, setTagLists, sortTags, tagKey, tagLabel } from './tags.js';
import { searchFor, setupSearch } from './search.js';
import { ORDERS } from './song-order.js';
import { escapeHtml as esc } from './text.js';
import { el, ICON, LOGO_COVER, toast } from './ui.js';
import { translate } from './i18n.js';
import { currentSong, playingSong, playList, setupPlayer, stopSong, toggleSong, updateSongs } from './player.js';
import { setupLibrary, updateLibrary } from './library.js';
import { closeSongCard, openSongCard, setupSongCard } from './song-card.js';
import { driveReady, driveRequest, loadDrive, pickFromDrive } from './drive.js';
import { encodeMp3 } from './encoder.js';
import { ask } from './ask.js';
import { setupBulkDownload } from './bulk-download.js';
import { publishOrderChanged, setupBulkPublish } from './bulk-publish.js';
import { bulkChanged, paintPicks, setupBulk, updating } from './bulk.js';
import { addUpload, cancelUploads, noteUpload, uploading } from './uploads.js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';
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
let order = 'newest'; // ordine degli elenchi dei brani
let query = ''; // testo cercato negli elenchi
let drafts = new Map(); // bozze dei brani pubblicati, per id del brano
let wizItem = null; // brano aperto nella scheda di modifica
let changingFile = false; // sostituzione di un file già sul sito
let wizOpened = ''; // contenuto della scheda appena aperta, per sapere se è cambiata
let wizCover = null; // nuova copertina scelta, già alleggerita; false se quella attuale va tolta
let wizShown = null; // copertina all'apertura della scheda: { url }, che arriva poco dopo, o null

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
  $('#site-player').hidden = false;
  setMenuAdmin(true);
  loadTags().then(loadSongs);
  loadTypes();
  loadInbox();
  if (driveReady) loadDrive().catch((err) => console.warn('Google Drive:', err.message));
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
  if (uploading() && !confirm('Ci sono brani ancora in lavorazione: uscendo si annullano. Uscire?')) return;
  cancelUploads();
  await supabase.auth.signOut();
  loginSection.hidden = false;
  adminSection.hidden = true;
  stopSong();
  $('#site-player').hidden = true;
  setMenuAdmin(false);
  setMenu(false);
});

// --- Versione leggera per lo streaming ---
// Il bucket stream è pubblico: ci va solo questa copia, mai il master in vendita.
async function encodeStream(masterBlob, step) {
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const pcm = await ctx.decodeAudioData(await masterBlob.arrayBuffer())
    .catch(() => { throw new Error('Il file non contiene un audio leggibile'); });
  const masterKbps = (masterBlob.size * 8) / pcm.duration / 1000;
  const blob = await encodeMp3(pcm, masterKbps > 160 ? 128 : 96, step);
  if (blob.size >= masterBlob.size) {
    throw new Error('Il master è già troppo compresso: caricane uno di qualità più alta');
  }
  return { blob, duration: Math.round(pcm.duration) };
}

async function uploadStream(slug, masterBlob) {
  const { blob, duration } = await encodeStream(masterBlob);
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
// Il titolo di un brano è il nome del suo file MP3. macOS separa gli accenti dalle lettere: qui si riuniscono.
const titleFrom = (name) => baseName(name).normalize('NFC').trim();

// macOS aggiunge agli ZIP copie di servizio che non sono brani.
async function openZip(blob) {
  const zip = await JSZip.loadAsync(blob);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !/(^|\/)(__MACOSX\/|\.)/.test(entry.name));
  return Promise.all(entries.map(async (entry) => ({ name: entry.name, blob: await entry.async('blob') })));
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
      return file;
    };
    return { name: baseName(mp3.name), mp3, json: find('json'), lrc: find('lrc'), image: find('jpg', 'jpeg', 'png', 'webp') };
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

// Un file di Google Drive si scarica solo quando tocca al suo brano; quelli del computer sono già qui.
async function fileOf(file, job, from, to) {
  if (!file) return null;
  if (!file.blob) {
    const answer = await job.send(() => driveRequest(file), `Download da Google Drive: ${file.name}`, from, to);
    if (answer.status !== 200) throw new Error(`Google Drive non ha dato il file "${file.name}" (errore ${answer.status})`);
    file.blob = answer.response;
  }
  return file.blob;
}

async function sendTo(job, bucket, path, blob, text, from, to) {
  const answer = await job.send(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('accesso scaduto: entra di nuovo nel backoffice');
    return {
      method: 'POST',
      url: `${SUPABASE_URL}/storage/v1/object/${bucket}/${encodeURIComponent(path)}`,
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}`, 'Content-Type': blob.type, 'x-upsert': 'true' },
      body: blob,
      responseType: 'json',
    };
  }, text, from, to);
  if (answer.status >= 400) throw new Error(answer.response?.message ?? `il server ha risposto ${answer.status}`);
}

// job: i passaggi in cui il brano può fermarsi, vedi uploads.js. I numeri sono la parte di lavoro già fatta.
async function importSong(group, job) {
  await job.step('Lettura del file', 0);
  const start = group.mp3.blob ? 0 : 0.25;
  const mp3 = new Blob([await fileOf(group.mp3, job, 0, 0.22)], { type: TYPES.mp3 });
  const lrc = await (await fileOf(group.lrc, job, 0.22, 0.23))?.text();
  if (lrc && !hasTimes(lrc)) throw new Error('il file .lrc non contiene tempi');
  const json = await (await fileOf(group.json, job, 0.23, 0.24))?.text();
  const picture = await fileOf(group.image, job, 0.24, start);
  const details = mergeDetails(
    { title: titleFrom(group.mp3.name) },
    readMp3(await mp3.arrayBuffer()),
    lrc && { synced: cleanLrc(lrc) },
    json && readJson(json),
  );

  await job.step('Preparazione della versione per l’ascolto', start);
  const slug = await freeSlug(details.title);
  const encodingEnd = start + (1 - start) * 0.45;
  const stream = await encodeStream(mp3, (n) =>
    job.step(`Preparazione della versione per l’ascolto: ${n}%`, start + (encodingEnd - start) * (n / 100)));

  const image = picture ? new Blob([picture], { type: TYPES.jpg }) : details.cover;
  const cover = image ? await lightCover(image) : null;

  // Senza testo e con il tag Strumentale, il brano nasce già come strumentale.
  const kind = {
    is_instrumental: !details.lyrics && !details.synced && !!details.tags?.includes('Strumentale'),
    language: details.language ?? null,
  };
  if (kind.is_instrumental) kind.language = null;
  const song = {
    ...kind,
    title: details.title,
    artist: 'Azyria',
    tags: songTags({ ...kind, tags: details.tags }, allTags(songs)),
    lyrics: details.lyrics ?? null,
    synced_lyrics: details.synced ?? null,
    story: details.story ?? null,
  };
  const files = [
    [`${slug}-stream.mp3`, stream.blob],
    cover && [`${slug}.jpg`, cover],
    [`${slug}.mp3`, writeMp3(await mp3.arrayBuffer(), song, cover && await coverBytes(cover))],
  ].filter(Boolean);

  // Se ci si ferma prima di salvare il brano, nel Limbo non deve restare nessun suo file.
  try {
    const size = files.reduce((sum, [, blob]) => sum + blob.size, 0);
    let from = encodingEnd;
    for (const [path, blob] of files) {
      const to = from + (0.98 - encodingEnd) * (blob.size / size);
      await sendTo(job, 'limbo', path, blob, 'Caricamento in Limbo', from, to);
      from = to;
    }
    await job.step('Salvataggio del brano', 0.98);
  } catch (err) {
    const { error } = await supabase.storage.from('limbo').remove(files.map(([path]) => path));
    if (error) console.warn('File rimasti nel Limbo:', error);
    throw err;
  }
  const { data, error } = await supabase.from('songs').insert({
    slug,
    ...song,
    status: 'limbo',
    stream_path: `${slug}-stream.mp3`,
    duration_s: stream.duration,
    master_path: `${slug}.mp3`,
    cover_path: cover && `${slug}.jpg`,
    source: 'upload',
  }).select('id').single();
  if (!error) return data.id;
  // Se si è persa solo la risposta il brano c'è già: riprovando se ne creerebbe un altro.
  const { data: saved } = await supabase.from('songs').select('id').eq('slug', slug).maybeSingle();
  if (!saved) throw error;
  return saved.id;
}

const driveBtn = $('#drive-btn');

// files: [{ name, blob }], oppure { name, driveId } per ciò che si trova ancora su Google Drive.
// Prima si aprono gli ZIP, perché i loro file si possono abbinare a quelli scelti fuori.
function importFiles(files) {
  uploadStatus.textContent = '';
  const isZip = ({ name }) => extension(name) === 'zip';
  const zips = files.filter(isZip);
  let found = files.filter((file) => !isZip(file));
  if (!zips.length) {
    queueSongs(found);
    return;
  }
  let left = zips.length;
  for (const zip of zips) {
    addUpload(zip.name, async (job) => {
      await job.step('Lettura del file ZIP', 0);
      const blob = await fileOf(zip, job, 0, 0.9);
      await job.step('Apertura del file ZIP', 0.9);
      found.push(...await openZip(blob));
      return 'ZIP letto';
    }, {
      // Uno ZIP non riuscito non ferma gli altri file; se si riprova, i suoi brani si aggiungono dopo.
      onEnd: () => {
        left -= 1;
        if (left > 0 || !found.length) return;
        queueSongs(found);
        found = [];
      },
    });
  }
}

function queueSongs(files) {
  const { groups, unused } = groupFiles(files);
  for (const group of groups) {
    let id = null;
    addUpload(group.name, async (job) => { id = await importSong(group, job); }, {
      onEnd: async (state) => {
        if (state !== 'done') return;
        await loadSongs();
        // Con un solo brano si passa subito al controllo dei dati letti, se non si sta facendo altro.
        const busy = !$('#wiz').classList.contains('hidden') || document.querySelector('dialog[open]');
        if (groups.length === 1 && !uploading() && !busy) openWiz(id);
      },
    });
  }
  const problem = !groups.length ? 'Serve almeno un file MP3.'
    : unused.length ? `File senza un MP3 con lo stesso nome: ${unused.join(', ')}.` : '';
  if (!problem) return;
  uploadStatus.textContent = problem;
  noteUpload(problem);
}

filesInput.addEventListener('change', () => {
  const list = [...filesInput.files];
  filesInput.value = ''; // così si può riscegliere lo stesso file dopo un errore
  if (list.length) importFiles(list.map((file) => ({ name: file.name, blob: file })));
});

// --- Google Drive ---
if (!driveReady) $('#drive-note').textContent = 'Da attivare: manca il collegamento con Google';

driveBtn.addEventListener('click', async () => {
  if (!driveReady) {
    toast('Il collegamento con Google Drive non è ancora attivo.');
    return;
  }
  driveBtn.disabled = true;
  try {
    const files = await pickFromDrive();
    if (files.length) importFiles(files);
  } catch (err) {
    console.error(err);
    uploadStatus.textContent = 'Google Drive: ' + err.message;
  }
  driveBtn.disabled = false;
});

// --- Elenchi dei brani ---
async function loadSongs() {
  const [{ data, error }, saved] = await Promise.all([
    supabase.from('songs').select('*').neq('status', 'removed'),
    supabase.from('song_drafts').select('*'),
  ]);
  if (saved.error) toast('Bozze non disponibili: ' + saved.error.message);
  else drafts = new Map(saved.data.map((draft) => [draft.song_id, draft]));
  if (error) {
    for (const id of ['#limbo', '#published']) $(id).replaceChildren(inboxRow('Errore: ' + error.message));
    return;
  }
  songs = data;
  paintSongs();
  return true;
}

// Tutti gli elenchi, e la musica, seguono l'ordine scelto.
function paintSongs() {
  songs.sort(ORDERS[order]);
  paintLists();
  loadInstrumentals();
  refreshPlayer();
}

const shown = () => songs.filter(searchFor(query)); // i brani che corrispondono alla ricerca

function paintLists() {
  const found = shown();
  for (const [status, action, none] of [
    ['limbo', 'Controlla e pubblica', 'Il Limbo è vuoto.'],
    ['published', 'Modifica', 'Nessun brano pubblicato.'],
  ]) {
    const all = songs.filter((s) => s.status === status).length;
    const list = found.filter((s) => s.status === status);
    $(`#${status}N`).textContent = query.trim() ? `${list.length} di ${all}` : all;
    $(`#${status}`).innerHTML = list.map((s) => songItem(s, action)).join('');
    $(`#${status}Empty`).textContent = all ? 'Nessun brano corrisponde alla ricerca.' : none;
    $(`#${status}Empty`).classList.toggle('hidden', list.length > 0);
  }
  paintPreview();
  paintPicks();
}

// La ricerca è una sola per i due elenchi, come l'ordine.
const searchFields = [...document.querySelectorAll('.song-search')];
for (const field of searchFields) {
  setupSearch(field, (text) => {
    query = text;
    for (const other of searchFields) if (other !== field) other.value = text;
    paintLists();
  });
}

const sortMenus = [...document.querySelectorAll('.song-sort')];
for (const menu of sortMenus) {
  menu.value = order; // Firefox, ricaricando, ricorda la scelta di prima
  menu.addEventListener('change', () => {
    order = menu.value;
    for (const other of sortMenus) other.value = order;
    paintSongs();
  });
}

// Il tag della lingua si aggiunge da solo: non basta a descrivere il brano.
const hasOwnTags = (song) => (song.tags ?? []).some((tag) => tag !== mainTag(song));

// Ciò che manca si vede già dall'elenco.
function missing(song) {
  const sung = !song.is_instrumental;
  return [
    sung && !song.lyrics && !song.synced_lyrics && 'testo',
    sung && !hasTimes(song.synced_lyrics) && 'testo sincronizzato',
    sung && !song.language && 'lingua',
    !hasOwnTags(song) && 'tag',
    !song.cover_path && 'copertina',
  ].filter(Boolean);
}

function songItem(song, action) {
  const gaps = missing(song);
  return `
    <li class="flex flex-wrap items-center justify-end gap-3 p-3 rounded-xl bg-[var(--card)]">
      <label class="flex items-center gap-3 min-w-0 basis-full sm:basis-0 grow cursor-pointer">
        <input type="checkbox" class="pick" data-id="${song.id}" aria-label="Seleziona ${esc(song.title)}">
        <span class="min-w-0">
        <span class="block font-bold truncate">${esc(song.title)}</span>
        <span class="block text-xs text-zinc-400">${esc((drafts.has(song.id) ? 'Bozza da pubblicare · ' : '') + (song.is_instrumental ? 'Strumentale · ' : '') + (gaps.length ? 'Manca: ' + gaps.join(', ') : 'Dati completi'))}</span>
        </span>
      </label>
      <button type="button" class="preview-btn shrink-0 w-10 h-10 rounded-full bg-[var(--card2)] flex items-center justify-center active:scale-95 transition" data-id="${song.id}"></button>
      <button type="button" class="wiz-btn shrink-0 bg-[var(--violet)] font-bold rounded-full px-4 py-2 text-sm active:scale-95 transition" data-id="${song.id}">${action}</button>
      <button type="button" class="files-btn chip shrink-0 active:scale-95" data-id="${song.id}" aria-label="File di ${esc(song.title)}: scarica o cambia">File</button>
      ${song.status === 'published' ? `<button type="button" class="limbo-btn chip shrink-0 active:scale-95 disabled:opacity-50" data-id="${song.id}" aria-label="Riporta ${esc(song.title)} nel Limbo">Nel Limbo</button>` : ''}
      <button type="button" class="del-btn shrink-0 rounded-full border border-red-500/50 text-red-300 font-bold px-4 py-2 text-sm active:scale-95 transition" data-id="${song.id}" aria-label="Elimina ${esc(song.title)}">Elimina</button>
    </li>`;
}

// --- Player ---
// È lo stesso del catalogo, copiato da index.html durante la build. Qui suona anche i brani nel Limbo e non conta gli ascolti.
let playerReady = false;

function refreshPlayer() {
  if (playerReady) {
    updateSongs(playerSongs());
    updateLibrary(playerSongs());
  } else {
    playerReady = true;
    translate($('#site-player'));
    setupPlayer(playerSongs(), () => listOf('published'), { stream: (song) => songUrl(song, 'stream', song.stream_path), count: false });
    setupLibrary(playerSongs(), openSongCard);
    setupSongCard({
      find: (id) => playerSongs().find((s) => s.id === id),
      play: (id) => playInList(id),
      listIds: (song) => listOf(song.status),
      download: paintEditButton,
    });
  }
  loadLimboCovers();
}

// Come nel catalogo, i tag si vedono completi e nell'ordine del sito. L'elenco del backoffice resta com'è nel database.
const playerSongs = () => songs.map((s) => ({ ...s, tags: songTags(s, allTags(songs)) }));

// Al posto dei pulsanti d'acquisto, che qui non servono, la scheda porta alla modifica del brano.
function paintEditButton(song, box) {
  const button = el('button', 'w-full btn-accent btn py-3', 'Modifica il brano');
  button.type = 'button';
  button.addEventListener('click', () => { closeSongCard(); openWiz(song.id); });
  box.replaceChildren(button);
}

// Le copertine nel Limbo sono private: serve un indirizzo temporaneo.
async function loadLimboCovers() {
  const list = songs;
  const covers = list.filter((s) => s.status === 'limbo' && s.cover_path);
  covers.forEach((s) => { s.cover_url = ''; });
  if (!covers.length) return;
  await Promise.all(covers.map(async (s) => {
    try { s.cover_url = await limboUrl(s.cover_path); } catch (err) { console.warn('Copertina non disponibile:', err); }
  }));
  if (list !== songs) return;
  updateSongs(playerSongs());
  updateLibrary(playerSongs());
}

// I brani di una sezione che si possono ascoltare, nell'ordine in cui si vedono.
const listOf = (status) => shown().filter((s) => s.status === status && s.stream_path).map((s) => s.id);

function togglePreview(id) {
  if (toggleSong(id)) return;
  const song = songs.find((s) => s.id === id);
  if (!song?.stream_path) {
    toast('Questo brano non ha un file da ascoltare.');
    return;
  }
  playInList(id);
}

function playInList(id) {
  const ids = listOf(songs.find((s) => s.id === id).status);
  if (ids.includes(id)) playList(ids, ids.indexOf(id));
  else playList([id]); // nascosto dalla ricerca
}

// Nell'elenco il brano in corso ha il contorno giallo e il tasto pausa.
function paintPreview() {
  const active = playingSong()?.id;
  const loaded = currentSong()?.id;
  document.querySelectorAll('.preview-btn').forEach((button) => {
    const { id } = button.dataset;
    button.innerHTML = id === active ? ICON.pause : ICON.play;
    button.setAttribute('aria-label', `${id === active ? 'Metti in pausa' : 'Ascolta'} ${songs.find((s) => s.id === id)?.title ?? ''}`);
    button.closest('li').classList.toggle('playing', id === loaded);
  });
}
window.addEventListener('azyria:state', paintPreview);

// --- File di un brano ---
const filesDialog = $('#files');

const fileName = (text) => text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();

// Le voci della finestra File, sempre nello stesso ordine. get c'è solo se il file esiste.
// I testi sono salvati nel database: il loro file si crea al momento, quindi è sempre aggiornato.
function songFiles(song) {
  const name = fileName(song.title); // come il metadato Titolo dell'MP3
  const stored = (bucket, path) => path && (() => download(bucket, path));
  const text = (content) => content && (async () => new Blob([content], { type: 'text/plain' }));
  const files = {
    master: { label: 'Brano (MP3)', name: `${name}.mp3`, get: stored(masterBucket(song), song.master_path), type: MP3, replace: replaceMaster },
    instrumental: { label: 'Strumentale (MP3)', name: `${name} (instrumental).mp3`, get: stored('masters', song.instrumental_path), type: MP3, replace: replaceInstrumental },
    cover: { label: 'Copertina', name: `${name}.${extension(song.cover_path ?? '') || 'jpg'}`, get: stored(coverBucket(song), song.cover_path), type: IMAGE, replace: replaceCover, remove: removeCover },
    synced: { label: 'Testo sincronizzato (.lrc)', name: `${name}.lrc`, get: text(hasTimes(song.synced_lyrics) && song.synced_lyrics), type: LRC, replace: replaceSynced },
    lyrics: { label: 'Testo (.txt)', name: `${name}.txt`, get: text(song.lyrics), type: TXT, replace: replaceLyrics },
  };
  return song.is_instrumental ? [files.master, files.cover] : Object.values(files);
}

function saveFile(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function openFiles(id) {
  const song = songs.find((s) => s.id === id);
  if (!song) return;
  const files = songFiles(song).filter((file) => file.get);
  $('#fTitle').textContent = `File di "${song.title}"`;
  $('#fStatus').textContent = '';

  // Un'operazione alla volta, con i pulsanti fermi finché non è finita.
  const run = async (work, doing = 'Preparazione del download...', done = 'Download pronto.', failed = 'Download non riuscito: ') => {
    const buttons = filesDialog.querySelectorAll('li button, li input, #fAll');
    buttons.forEach((b) => { b.disabled = true; });
    $('#fStatus').textContent = doing;
    try {
      await work();
      $('#fStatus').textContent = done;
    } catch (err) {
      console.error(err);
      $('#fStatus').textContent = failed + err.message;
    }
    buttons.forEach((b) => { b.disabled = false; });
  };

  const change = async (replace, chosen) => {
    let changed = false;
    await run(async () => {
      changingFile = true;
      await replace(song, chosen, (text) => { $('#fStatus').textContent = text; }).finally(() => { changingFile = false; });
      changed = true;
    }, 'Lettura del file...', '', 'Non riuscito: ');
    await loadSongs(); // anche dopo un errore: una parte può essere già salvata
    if (!changed) return;
    if (!filesDialog.open) return;
    filesDialog.close();
    openFiles(id);
    $('#fStatus').textContent = 'File aggiornato.';
  };

  $('#fList').replaceChildren(...songFiles(song).map((file) => {
    const li = document.createElement('li');
    li.className = 'flex items-center justify-between gap-3 py-3 border-b border-zinc-800';
    const label = document.createElement('span');
    label.textContent = file.label;
    const actions = document.createElement('span');
    actions.className = 'flex flex-wrap justify-end gap-2';
    // Se il file manca c'è solo "Carica", altrimenti "Cambia" e "Scarica".
    const verb = file.get ? 'Cambia' : 'Carica';
    actions.append(filePicker(verb, `${verb}: ${file.label}`, file.type, (chosen) => change(file.replace, chosen)));
    if (file.get) {
      const button = document.createElement('button');
      Object.assign(button, { type: 'button', className: 'chip shrink-0 active:scale-95 disabled:opacity-50', textContent: 'Scarica' });
      button.setAttribute('aria-label', `Scarica: ${file.label}`);
      button.addEventListener('click', () => run(async () => saveFile(await file.get(), file.name)));
      actions.append(button);
    }
    if (file.get && file.remove) {
      const button = document.createElement('button');
      Object.assign(button, { type: 'button', className: 'chip shrink-0 active:scale-95 disabled:opacity-50', textContent: 'Rimuovi' });
      button.setAttribute('aria-label', `Rimuovi: ${file.label}`);
      button.addEventListener('click', () => ask({
        title: 'Rimuovere la copertina?',
        text: `"${song.title}" mostrerà il logo di KIKI. L'immagine viene eliminata dal sito e dal file MP3: se vuoi tenerne una copia, scaricala prima.`,
        button: 'Rimuovi la copertina',
        run: () => { change(file.remove); return 'Rimozione della copertina...'; }, // l'avanzamento si vede nella finestra dei file
      }));
      actions.append(button);
    }
    li.append(label, actions);
    return li;
  }));
  $('#fAll').hidden = files.length < 2;
  $('#fAll').onclick = () => run(async () => {
    const zip = new JSZip();
    for (const file of files) zip.file(file.name, await file.get());
    // MP3 e immagini sono già compressi: comprimerli di nuovo farebbe solo perdere tempo.
    saveFile(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${fileName(song.title)}.zip`);
  });
  filesDialog.showModal();
}

$('#fClose').addEventListener('click', () => filesDialog.close());

const MP3 = { accept: '.mp3,audio/mpeg', extensions: ['mp3'], needs: 'Serve un file MP3.' };
const IMAGE = { accept: 'image/*' };
const LRC = { accept: '.lrc,.txt', extensions: ['lrc', 'txt'], needs: 'Serve un file .lrc.' };
const TXT = { accept: '.txt,text/plain', extensions: ['txt'], needs: 'Serve un file .txt.' };

// Pulsante che fa scegliere un file dal computer.
function filePicker(text, description, { accept, extensions, needs }, onFile) {
  const label = document.createElement('label');
  label.className = 'chip shrink-0 cursor-pointer active:scale-95 has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2';
  label.textContent = text;
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept, className: 'sr-only' });
  input.setAttribute('aria-label', description);
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    if (!extensions || extensions.includes(extension(file.name))) onFile(file);
    else toast(needs);
  });
  label.append(input);
  return label;
}

// Cambia l'MP3 di un brano e la sua versione per l'ascolto. Il titolo segue il nome del file.
// Gli altri dati del sito valgono più di quelli del file nuovo, che riempie solo quelli mancanti.
async function replaceMaster(song, file, status) {
  const mp3 = new Blob([file], { type: TYPES.mp3 });
  const buffer = await mp3.arrayBuffer();
  const found = mergeDetails(readMp3(buffer));
  const stream = await encodeStream(mp3, (n) => status(`Preparazione versione streaming... ${n}%`));

  const values = { duration_s: stream.duration };
  // Un file scaricato da qui ha "_" al posto dei caratteri vietati nei nomi: il titolo vero resta quello di prima.
  const title = titleFrom(file.name);
  if (title && title !== fileName(song.title)) values.title = title;
  if (!song.story && found.story) values.story = found.story;
  if (!song.is_instrumental) {
    if (!song.language && found.language) values.language = found.language;
    if (!song.lyrics && found.lyrics) values.lyrics = found.lyrics;
    if (!hasTimes(song.synced_lyrics) && found.synced) values.synced_lyrics = found.synced;
  }
  values.tags = songTags({ ...song, ...values, tags: hasOwnTags(song) ? song.tags : found.tags }, allTags(songs));

  // Nomi nuovi: finché il brano non è aggiornato restano in uso i file di prima, e nessuna memoria
  // del browser può far sentire ancora quelli.
  status('Caricamento del nuovo MP3...');
  const limbo = song.status === 'limbo';
  const buckets = { master: masterBucket(song), stream: limbo ? 'limbo' : 'stream' };
  const version = Date.now();
  values.master_path = `${song.slug}-master-${version}.mp3`;
  values.stream_path = `${song.slug}-stream-${version}.mp3`;
  const cover = !song.cover_path && found.cover ? await lightCover(found.cover) : null;
  if (cover) {
    values.cover_path = `${song.slug}-${version}.jpg`;
    await uploadTo(coverBucket(song), values.cover_path, cover);
  }
  await uploadTo(buckets.master, values.master_path,
    writeMp3(buffer, { ...song, ...values }, cover ? await coverBytes(cover) : await currentCover(song)));
  await uploadTo(buckets.stream, values.stream_path, stream.blob);
  const { data, error } = await supabase.from('songs').update(values).eq('id', song.id).select().single();
  if (error) throw error;

  if (currentSong()?.id === song.id) stopSong();
  const old = [[buckets.master, song.master_path], [buckets.stream, song.stream_path]];
  Object.assign(song, data);
  for (const [bucket, path] of old) {
    if (!path) continue;
    const { error: rmErr } = await supabase.storage.from(bucket).remove([path]);
    if (rmErr) console.warn('Vecchio file non eliminato:', path, rmErr);
  }
  // I dati presi dal file nuovo valgono anche per la versione strumentale.
  if (song.instrumental_path) await saveDetails(song, {}, null, status);
}

async function replaceInstrumental(song, file, status = () => {}) {
  status('Caricamento della versione strumentale...');
  const path = `${song.slug}-strumentale.mp3`;
  const sung = song.master_path && await download(masterBucket(song), song.master_path);
  await uploadTo('masters', path,
    writeMp3(await file.arrayBuffer(), instrumentalDetails(song), await currentCover(song), await sung?.arrayBuffer()));
  const { error } = await supabase.from('songs').update({ instrumental_path: path }).eq('id', song.id);
  if (error) throw error;
}

const replaceCover = async (song, file, status) => saveDetails(song, {}, await lightCover(file), status);
const removeCover = (song, _, status) => saveDetails(song, {}, false, status);

const readText = async (file) => (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();

async function replaceSynced(song, file, status) {
  const text = cleanLrc(await readText(file));
  if (!hasTimes(text)) throw new Error('il file non contiene tempi come [00:12.50].');
  await saveDetails(song, { synced_lyrics: text, ...(!song.lyrics && { lyrics: plainText(text) }) }, null, status);
}

async function replaceLyrics(song, file, status) {
  const text = await readText(file);
  if (!text) throw new Error('il file è vuoto.');
  if (hasTimes(text)) throw new Error('il file contiene i tempi: caricalo come testo sincronizzato.');
  await saveDetails(song, { lyrics: text }, null, status);
}

// I file di un brano in limbo stanno tutti nel bucket privato limbo.
const songUrl = (song, bucket, path) =>
  song.status === 'limbo' ? limboUrl(path) : publicUrl(bucket, path);

for (const id of ['#limbo', '#published']) {
  $(id).addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (button?.matches('.wiz-btn')) openWiz(button.dataset.id);
    if (button?.matches('.preview-btn')) togglePreview(button.dataset.id);
    if (button?.matches('.files-btn, .limbo-btn, .del-btn') && waitForQueue(button.dataset.id)) return;
    if (button?.matches('.files-btn')) openFiles(button.dataset.id);
    if (button?.matches('.limbo-btn')) askLimbo(button.dataset.id);
    if (button?.matches('.del-btn')) askDelete(button.dataset.id);
  });
}

// --- Versioni strumentali ---
// Il file va subito nel bucket privato dei master: si scarica solo dopo l'acquisto.
function loadInstrumentals() {
  // Un brano già strumentale non ha una seconda versione, a meno che sia già in vendita.
  const published = songs.filter((s) => s.status === 'published' && (!s.is_instrumental || s.instrumental_path));
  $('#instrumentals').replaceChildren(
    ...(published.length ? published.map(instrumentalRow) : [inboxRow('', 'Nessun brano con testo pubblicato.')]));
}

function instrumentalRow(song) {
  const li = inboxRow(song.title, song.instrumental_path ? 'In vendita' : 'Non caricata');
  const text = song.instrumental_path ? 'Cambia MP3' : 'Carica MP3';
  const label = filePicker(text, `${text} strumentale di ${song.title}`, MP3, async (file) => {
    if (waitForQueue(song.id)) return;
    label.querySelector('input').disabled = true;
    changingFile = true;
    toast('Caricamento della versione strumentale...');
    try {
      await replaceInstrumental(song, file);
      toast(`Strumentale di "${song.title}" in vendita.`);
    } catch (err) {
      toast('Errore: ' + err.message);
    }
    changingFile = false;
    loadSongs();
  });
  label.classList.add('inline-block', 'mt-2');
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

// Una riga per prodotto: del registro contano soprattutto il primo download e quante volte si è ripetuto.
function orderLine({ kind, songs, downloads }, when) {
  if (kind === 'canzone') return 'Canzone su misura';
  const name = `${songs?.title ?? 'Brano'}${kind === 'strumentale' ? ' (strumentale)' : ''}`;
  if (!downloads.length) return `${name}: nessun download registrato`;
  const times = [...downloads].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const first = `${when(times[0].created_at)}${times[0].source === 'automatico' ? ', partito da solo' : ''}`;
  return times.length === 1 ? `${name}: scaricato ${first}`
    : `${name}: scaricato ${times.length} volte, la prima ${first}, l’ultima ${when(times.at(-1).created_at)}`;
}

async function loadInbox() {
  const when = (iso) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
  const [requests, contacts, orders] = await Promise.all([
    supabase.from('requests').select('kind, name, email, payload, created_at', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('contacts').select('name, email, consent_at', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('orders')
      .select('email, amount_cents, created_at, withdrawal_consent_at, order_items(kind, songs(title), downloads(created_at, source))', { count: 'exact' })
      .eq('status', 'paid').order('created_at', { ascending: false }).limit(100),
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
  show('#orders', '#ordN', orders, (o) => {
    const euro = (o.amount_cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
    return inboxRow(`${o.email || 'Senza email'} · ${euro}`,
      [`pagato ${when(o.created_at)}`, o.withdrawal_consent_at && `consenso sul recesso ${when(o.withdrawal_consent_at)}`].filter(Boolean).join(' · '),
      o.order_items.map((item) => orderLine(item, when)).join('\n'));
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

// --- Tag delle categorie ---
let tagLists = null; // elenchi personalizzati già salvati; null finché non sono stati letti
let savingTagList = false;
let tagsOpened = ''; // contenuto dell'elenco appena aperto

async function loadTags() {
  try {
    tagLists = await fetchTagLists();
    buildCategories();
  } catch (err) {
    $('#tlStatus').textContent = 'Elenchi dei tag non disponibili, ricarica la pagina: ' + err.message;
  }
  $('#tlCategory').replaceChildren(...CATEGORIES.map(({ name }) => new Option(name)));
  for (const id of ['#tlCategory', '#tlAdd', '#tlSave']) $(id).disabled = !tagLists;
  openTagList();
}

function tagRow(tag) {
  const li = el('li', 'grid grid-cols-[1fr_1fr_auto] items-center gap-2');
  const field = (value, label, required) => {
    const input = el('input', 'fld min-w-0');
    Object.assign(input, { value, required, maxLength: 40, placeholder: label });
    input.style.marginTop = 0;
    input.setAttribute('aria-label', label);
    return input;
  };
  const label = tag ? tagLabel(tag) : '';
  const remove = el('button', 'chip shrink-0', '×');
  remove.type = 'button';
  remove.setAttribute('aria-label', label ? `Togli ${label}` : 'Togli questo tag');
  remove.addEventListener('click', () => li.remove());
  li.append(field(label, 'Nome', true), field(tag ? englishName(label) ?? '' : '', 'In inglese', false), remove);
  if (tag) li.dataset.tag = tag;
  return li;
}

const tagRows = () => [...$('#tlList').children].map((li) => {
  const [name, en] = [...li.querySelectorAll('input')].map((input) => input.value.trim().replace(/\s+/g, ' '));
  return { old: li.dataset.tag, name, en };
});

function openTagList() {
  const { tags } = CATEGORIES.find(({ name }) => name === $('#tlCategory').value);
  const fixed = tags.filter(isFixed).map(tagLabel);
  $('#tlFixed').textContent = fixed.length ? `Fissi, perché seguono la lingua o il tipo del brano: ${fixed.join(', ')}.` : '';
  $('#tlList').replaceChildren(...tags.filter((tag) => !isFixed(tag)).map(tagRow));
  tagsOpened = JSON.stringify(tagRows());
  $('#tlCategory').dataset.open = $('#tlCategory').value;
}

// Un tag sta in una sola categoria, perché la categoria si ricava dal nome.
function checkTagRows(category, rows) {
  const seen = new Set();
  for (const { old, name } of rows) {
    if (!name) throw new Error('C’è un tag senza nome.');
    if (/[,;#]/.test(name)) throw new Error(`"${name}": virgole, punti e virgola e # non si possono usare.`);
    const key = tagKey(name).replace(/[\s'’‘-]/g, '');
    if (!key) throw new Error(`"${name}" non è un nome valido.`);
    if (seen.has(key)) throw new Error(`"${name}" compare due volte.`);
    seen.add(key);
    if (old && tagLabel(old) === name) continue;
    const owner = categoryOf(name);
    if (isFixed(cleanTags([name])[0]) || (owner !== OTHER && owner !== category)) throw new Error(`"${name}" è già in ${owner}.`);
  }
}

// I nuovi elenchi valgono prima per i brani e poi si salvano: se qualcosa si ferma, basta salvare di nuovo.
async function saveTagList(e) {
  e.preventDefault();
  const status = (text) => { $('#tlStatus').textContent = text; };
  const category = $('#tlCategory').value;
  const controls = [...$('#tagLists').querySelectorAll('input, button, select')];
  const before = tagLists;
  try {
    if (updating()) throw new Error('aspetta che finiscano le operazioni sui brani.');
    const rows = tagRows();
    checkTagRows(category, rows);
    if (!(await loadSongs())) throw new Error('i brani non sono disponibili.'); // con i dati più recenti
    // Il nome completo resta quello di prima se quello mostrato non cambia: "Lavoro (momento d’ascolto)".
    const list = rows.map(({ old, name, en }) => ({ name: old && tagLabel(old) === name ? old : name, ...(en && { en }) }));
    const renamed = new Map(rows.map(({ old }, i) => [old, list[i].name]).filter(([old, name]) => old && old !== name));
    const kept = new Set(rows.map(({ old }) => old));
    const names = new Set(list.map(({ name }) => name));
    const gone = CATEGORIES.find(({ name }) => name === category).tags
      .filter((tag) => !isFixed(tag) && !kept.has(tag) && !names.has(tag) && songs.some((song) => song.tags?.includes(tag)));
    if (gone.length && !confirm(`${gone.map(tagLabel).join(', ')}: ci sono brani con questi tag. Resteranno sui brani, sotto "Altri tag". Continuare?`)) return;

    for (const control of controls) control.disabled = true;
    savingTagList = true;
    const next = [...before.filter((item) => item.category !== category), { category, tags: list }];
    setTagLists(next);
    await retagSongs((tags) => tags.map((tag) => renamed.get(tag) ?? tag), status);
    status('Salvataggio dell’elenco...');
    const { error } = await supabase.from('tag_lists').upsert({ category, tags: list });
    if (error) throw error;
    tagLists = next;
    buildCategories();
    openTagList();
    status('Tag salvati: il sito è già aggiornato.');
  } catch (err) {
    setTagLists(before);
    status('Non riuscito: ' + err.message);
  } finally {
    savingTagList = false;
    for (const control of controls) control.disabled = false;
  }
  loadSongs();
}

// Porta nomi e ordine nuovi in brani, MP3 e bozze che ne hanno bisogno.
async function retagSongs(rename, status) {
  const known = allTags(songs.map((song) => ({ tags: rename(song.tags ?? []) })));
  const update = (song, tags) => songTags({ ...song, tags: rename(tags ?? []) }, known);
  const changed = songs.map((song) => [song, update(song, song.tags)])
    .filter(([song, tags]) => JSON.stringify(tags) !== JSON.stringify(song.tags ?? []));
  for (const [i, [song, tags]] of changed.entries()) {
    await saveDetails(song, { tags }, null, (text) => status(`Brano ${i + 1} di ${changed.length}, "${song.title}": ${text}`));
  }
  for (const draft of drafts.values()) {
    if (!draft.changes.tags) continue;
    const song = { ...songs.find((s) => s.id === draft.song_id), ...draft.changes };
    const changes = { ...draft.changes, tags: update(song, draft.changes.tags) };
    const { error } = await supabase.from('song_drafts').update({ changes }).eq('song_id', draft.song_id);
    if (error) throw error;
    draft.changes = changes;
  }
}

const tagsChanged = () => !!tagsOpened && JSON.stringify(tagRows()) !== tagsOpened;

$('#tagLists').addEventListener('submit', saveTagList);
$('#tlAdd').addEventListener('click', () => {
  const row = tagRow();
  $('#tlList').append(row);
  row.querySelector('input').focus();
});
$('#tlCategory').addEventListener('change', (e) => {
  if (tagsChanged() && !confirm('Le modifiche a questi tag non sono salvate. Vuoi lasciarle perdere?')) {
    e.target.value = e.target.dataset.open;
    return;
  }
  $('#tlStatus').textContent = '';
  openTagList();
});

// --- Più brani insieme: selezione e finestre sono in bulk.js e bulk-publish.js ---
function waitForQueue(id) {
  if (!updating(id)) return false;
  toast('Sto aggiornando questo brano: aspetta che finisca.');
  return true;
}

setupBulk({
  songs: () => songs,
  shown,
  drafts: () => drafts,
  busy: () => changingFile || savingTagList,
  reload: loadSongs,
  // Si parte dai dati più recenti: nel frattempo il brano può essere cambiato.
  async save(id, change, say) {
    const { data: song, error } = await supabase.from('songs').select('*').eq('id', id).single();
    if (error) throw error;
    const pick = (from) => { const { tags, language } = change(from); return { tags, ...(language !== from.language && { language }) }; };
    const draft = drafts.get(id);
    if (draft && ('tags' in draft.changes || 'language' in draft.changes)) {
      const { tags, language } = change({ ...song, ...draft.changes });
      const changes = { ...draft.changes, tags, ...('language' in draft.changes && { language }) };
      const { error: draftError } = await supabase.from('song_drafts').update({ changes }).eq('song_id', id);
      if (draftError) throw draftError;
      draft.changes = changes;
    }
    await saveDetails(song, pick(song), null, say);
    // La scheda si può aprire prima che gli elenchi siano riletti.
    Object.assign(songs.find((s) => s.id === id) ?? {}, song);
  },
});

setupBulkPublish({
  order: () => order,
  problem: publishProblem,
  // Restituisce false se nel frattempo il brano è già uscito.
  async publish(id, publishedAt, say) {
    const { data: song, error } = await supabase.from('songs').select('*').eq('id', id).single();
    if (error) throw error;
    if (song.status !== 'limbo') return false;
    const problem = publishProblem(song);
    if (problem) throw new Error(problem);
    await publishSong(song, say, publishedAt);
    return true;
  },
});

setupBulkDownload({
  files: songFiles,
  name: fileName,
  save: saveFile,
  async fresh(id) {
    const { data, error } = await supabase.from('songs').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  },
});

// Un solo avviso del browser prima di chiudere o ricaricare la pagina, se c'è qualcosa da perdere:
// caricamenti in corso o in pausa, file in sostituzione, modifiche non salvate. Il testo lo sceglie il browser.
// Le bozze salvate non contano: stanno nel database.
window.addEventListener('beforeunload', (e) => {
  if (adminSection.hidden) return;
  if (!uploading() && !changingFile && !wizChanged() && !tagsChanged() && !bulkChanged() && !publishOrderChanged()) return;
  e.preventDefault();
  e.returnValue = true;
});

// --- Eliminare un brano o riportarlo nel Limbo ---
// Toglie un brano dal catalogo senza eliminarlo: si può correggere e pubblicare di nuovo.
function askLimbo(id) {
  const song = songs.find((s) => s.id === id);
  if (!song) return;
  ask({
    title: `Riportare "${song.title}" nel Limbo?`,
    text: 'Il brano sparirà dal sito e non sarà più in vendita finché non lo pubblichi di nuovo. Chi lo ha comprato potrà ancora scaricarlo.',
    again: `Vuoi davvero togliere "${song.title}" dal sito e riportarlo nel Limbo?`,
    button: 'Riporta nel Limbo',
    onEnd: loadSongs,
    run: async () => {
      const { clean } = await callFunction('publish-song', { songId: id, publish: false });
      if (currentSong()?.id === id) stopSong();
      return `"${song.title}" è di nuovo nel Limbo.` + (clean ? '' : ' Un file però è rimasto pubblico: riprova più tardi.');
    },
  });
}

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
  ask({
    title: `Eliminare "${song.title}"?`,
    text: count
      ? 'Questo brano è già stato acquistato: sparirà dal sito e non sarà più in vendita, ma chi lo ha comprato potrà ancora scaricarlo. Non potrai rimetterlo online da qui.'
      : song.status === 'limbo'
        ? 'Il brano e i suoi file saranno cancellati per sempre.'
        : 'Il brano sparirà dal sito. I suoi file, compresa la versione strumentale, e i suoi ascolti saranno cancellati per sempre.',
    again: `Vuoi davvero ${count ? 'togliere' : 'eliminare'} "${song.title}"? Non si può annullare.`,
    button: count ? 'Togli dal sito' : 'Elimina per sempre',
    onEnd: loadSongs,
    run: async () => {
      const { kept, clean } = await callFunction('delete-song', { songId: id });
      await dropDraft(id).catch((err) => console.warn('Bozza non eliminata:', err));
      if (currentSong()?.id === id) stopSong();
      return (kept ? `"${song.title}" tolto dal sito. Il file resta per chi lo ha comprato o lo sta pagando.` : `"${song.title}" eliminato.`)
        + (clean ? '' : ' Un file però è rimasto nell’archivio.');
    },
  });
}

// --- Scheda di modifica: vale per i brani in limbo e per quelli pubblicati ---
const wizStatus = (text) => { $('#wStatus').textContent = text; };

$('#wLang').append(...languageOptions().map(({ code, name }) => new Option(name, code)));

function openWiz(songId) {
  if (waitForQueue(songId)) return;
  wizItem = songs.find((s) => s.id === songId);
  if (!wizItem) return;
  const limbo = wizItem.status === 'limbo';
  const draft = drafts.get(songId);
  const item = { ...wizItem, ...draft?.changes };
  wizCover = null;
  wizStatus('');

  $('#wTitle').textContent = limbo ? 'Controlla e pubblica' : 'Modifica brano';
  $('#wFile').textContent = limbo ? (item.published_at ? 'Riportato nel Limbo: non è sul sito' : 'Non ancora pubblicato') : `Pubblicato · /brano/${item.slug}`;
  $('#wDraft').hidden = !draft;
  $('#wT').value = item.title || '';
  $('#wA').value = item.artist || 'Azyria';
  $(item.is_instrumental ? '#wInstr' : '#wSung').checked = true;
  paintKind();
  $('#wLang').value = item.language || '';
  $('#wL').value = item.lyrics || '';
  $('#wLrc').value = item.synced_lyrics || '';
  $('#wS').value = item.story || '';
  $('#wCov').value = '';
  $('#wLrcFile').value = '';
  wizShown = draft?.cover_path || item.cover_path ? { url: '' } : null;
  paintCover();
  if (wizShown) {
    const shown = wizShown;
    Promise.resolve(draft?.cover_path ? limboUrl(draft.cover_path) : songUrl(item, 'covers', item.cover_path))
      .then((url) => { shown.url = url; if (wizShown === shown) paintCover(); })
      .catch((err) => console.warn('Copertina non disponibile:', err));
  }
  for (const box of $('#wCats').children) openCategory(box, false);
  $('#wTagNote').textContent = '';
  paintOtherTags();
  lastMain = mainTag(formKind());
  voiceTags = [];
  setTags(songTags(item, allTags(songs)));
  resetCopy();
  wizOpened = formState();

  $('#wiz').classList.remove('hidden');
  $('#wForm').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

// Per un brano strumentale i campi dei testi non servono.
function paintKind() {
  $('#wTexts').hidden = $('#wInstr').checked;
  followMain();
  paintCopy();
}

const wizChanged = () => !!wizItem && (wizCover !== null || formState() !== wizOpened);

// La X chiude subito solo se non c'è nulla da perdere.
function leaveWiz() {
  if ($('#wFields').disabled) return; // salvataggio in corso
  if (wizChanged()) $('#leave').showModal();
  else closeWiz();
}

function closeWiz() {
  wizItem = null;
  $('#wiz').classList.add('hidden');
  document.body.style.overflow = '';
}

// Ogni categoria ha un campo di testo e i pulsanti dei suoi tag: contano i campi, i pulsanti li riempiono.
const tagFields = new Map(); // nome della categoria -> campo di testo
let lastMain = null; // tag della lingua, o "Strumentale": segue i campi della scheda
let voiceTags = []; // lingue e dialetti tolti passando a "Strumentale", se si torna indietro

const formKind = () => ({ is_instrumental: $('#wInstr').checked, language: $('#wLang').value });

// "Lavoro" è un tema del testo o un momento d'ascolto secondo il campo in cui è scritto.
function writtenTags() {
  return [...tagFields].flatMap(([name, field]) => {
    const listed = CATEGORIES.find((category) => category.name === name)?.tags ?? [];
    return cleanTags(field.value).map((tag) => listed.find((t) => tagLabel(t) === tagLabel(tag)) ?? tag);
  });
}
const formTags = () => songTags({ ...formKind(), tags: writtenTags() }, allTags(songs));

// I tag tornano nei campi in ordine; quelli di "Genere" restano come sono stati aggiunti.
function setTags(tags) {
  const sorted = sortTags(tags);
  for (const [name, field] of tagFields) {
    field.value = sorted.filter((tag) => categoryOf(tag) === name).map(tagLabel).join(', ');
  }
  paintTags();
}

// Cambiando lingua il tag di quella precedente se ne va.
function followMain() {
  const main = mainTag(formKind());
  let tags = writtenTags();
  if (main !== lastMain) tags = tags.filter((tag) => tag !== lastMain);
  if ($('#wInstr').checked) {
    const voice = tags.filter(needsVoice);
    if (voice.length) voiceTags = voice;
  } else {
    tags.push(...voiceTags);
    voiceTags = [];
  }
  lastMain = main;
  setTags(songTags({ ...formKind(), tags }, allTags(songs)));
}

function tagChip(tag) {
  const chip = el('button', 'chip disabled:opacity-70 disabled:cursor-default', tagLabel(tag));
  chip.type = 'button';
  chip.dataset.tag = tag;
  return chip;
}

// A sinistra il nome, che apre i pulsanti; a destra il campo con i tag separati da virgole.
function categoryBox(name, groups) {
  const box = el('div', 'rounded-xl border border-zinc-700 mt-2');
  box.dataset.category = name;
  const id = `wCat${tagFields.size}`;
  const row = el('div', 'grid grid-cols-[8.5rem_1fr] sm:grid-cols-[13rem_1fr] items-center gap-2 p-2');
  const toggle = el('button', 'text-left text-sm font-bold py-1');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  toggle.append(el('span', 'mark mr-1', '▸'), name);
  const field = el('input', 'fld disabled:opacity-50');
  field.autocomplete = 'off';
  field.setAttribute('aria-label', `${name}: tag separati da virgole`);
  tagFields.set(name, field);
  row.append(toggle, field);
  const chips = el('div', 'pb-1');
  chips.id = id;
  chips.hidden = true;
  for (const [title, tags] of groups) {
    if (title) chips.append(el('p', 'px-3 text-xs text-zinc-400', title));
    const line = el('div', 'flex flex-wrap gap-2 px-3 pt-1 pb-3');
    line.append(...tags.map(tagChip));
    chips.append(line);
  }
  box.append(row, chips);
  return box;
}

function openCategory(box, open) {
  const toggle = box.querySelector('[aria-expanded]');
  toggle.setAttribute('aria-expanded', open);
  toggle.querySelector('.mark').textContent = open ? '▾' : '▸';
  box.lastElementChild.hidden = !open;
}

function buildCategories() {
  tagFields.clear();
  $('#wCats').replaceChildren(...CATEGORIES.map(({ name, tags, groups }) =>
    categoryBox(name, groups ? Object.entries(groups) : [['', tags]])), categoryBox(OTHER, [['', []]]));
}
buildCategories();

// I tag fuori elenco già usati da qualche brano.
function paintOtherTags() {
  const others = allTags(songs).filter((tag) => categoryOf(tag) === OTHER);
  $('#wCats').lastElementChild.lastElementChild.firstElementChild.replaceChildren(...others.map(tagChip));
}

function paintTags() {
  const chosen = formTags();
  for (const chip of $('#wCats').querySelectorAll('[data-tag]')) {
    const { tag } = chip.dataset;
    chip.setAttribute('aria-pressed', chosen.includes(tag));
    // Questi due si cambiano dalla lingua del testo e dalla scelta "Con testo / Strumentale".
    const voiceless = $('#wInstr').checked && needsVoice(tag);
    chip.disabled = tag === lastMain || tag === 'Strumentale' || voiceless;
    chip.title = voiceless ? 'Non serve per un brano strumentale' : chip.disabled ? 'Segue la scelta fatta qui sopra' : '';
  }
  for (const name of ['Lingua', 'Dialetto']) tagFields.get(name).disabled = $('#wInstr').checked;
}

// Finito di scrivere, ogni tag va nella sua categoria: se si sposta, la scheda lo dice.
function tidyTags(e) {
  const from = [...tagFields].find(([, field]) => field === e.target)?.[0];
  if (!from) return;
  const written = cleanTags(e.target.value);
  setTags(formTags());
  const kept = new Set(cleanTags(e.target.value));
  const moved = written.filter((tag) => !kept.has(tag) && categoryOf(tag) !== from);
  $('#wTagNote').textContent = moved.map((tag) => `"${tagLabel(tag)}" è in ${categoryOf(tag)}.`).join(' ');
}

$('#wCats').addEventListener('input', paintTags);
$('#wCats').addEventListener('change', tidyTags);
$('#wCats').addEventListener('click', (e) => {
  const toggle = e.target.closest('[aria-expanded]');
  if (toggle) openCategory(toggle.closest('[data-category]'), toggle.getAttribute('aria-expanded') !== 'true');
  const tag = e.target.closest('[data-tag]')?.dataset.tag;
  if (!tag) return;
  $('#wTagNote').textContent = '';
  const tags = formTags();
  setTags(tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag]);
});

// --- Copia dei dati da un altro brano ---
// Riempie soltanto la scheda: sito e MP3 cambiano quando si salva.
const COPY = [
  { name: 'Titolo', get: (s) => s.title, set: (v) => { $('#wT').value = v; } },
  { name: 'Artista', get: (s) => s.artist, set: (v) => { $('#wA').value = v; } },
  { name: 'Copertina', get: (s) => s.cover_path, set: async (v, s) => pickCover(await download(coverBucket(s), v)) },
  { name: 'Lingua', voice: true, get: (s) => s.language, set: (v) => { $('#wLang').value = v; followMain(); } },
  { name: 'Testo', voice: true, get: (s) => s.lyrics, set: (v) => { $('#wL').value = v; } },
  { name: 'Testo sincronizzato', voice: true, get: (s) => s.synced_lyrics, set: (v) => { $('#wLrc').value = v; } },
  {
    name: 'Tag',
    // Il tag della lingua non si copia da solo: segue la lingua scelta nella scheda.
    get: (s) => hasOwnTags(s) && s.tags.filter((tag) => tag !== mainTag(s)),
    set: (v) => setTags(songTags({ ...formKind(), tags: v }, allTags(songs))),
  },
  { name: 'Storia e ispirazione', get: (s) => s.story, set: (v) => { $('#wS').value = v; } },
];

$('#cFields').append(...COPY.map(({ name }) => {
  const label = el('label', 'flex items-center gap-2 cursor-pointer has-[:disabled]:opacity-50');
  const box = el('input', 'w-4 h-4');
  box.type = 'checkbox';
  label.append(box, name);
  return label;
}));
const copyBoxes = [...$('#cFields').querySelectorAll('input')];
const copySource = () => songs.find((s) => s.id === $('#cSong').value);

function resetCopy() {
  const others = songs.filter((s) => s !== wizItem).sort((a, b) => a.title.localeCompare(b.title, 'it'));
  $('#cSong').replaceChildren(new Option('Scegli il brano', ''), ...others.map((s) => new Option(s.title, s.id)));
  for (const box of copyBoxes) box.checked = false;
  $('#wCopy').open = false;
  paintCopy();
}

// Si possono scegliere solo i dati che l'altro brano ha e che servono a questo.
function paintCopy() {
  const source = copySource();
  copyBoxes.forEach((box, i) => {
    box.disabled = !source || !COPY[i].get(source) || (!!COPY[i].voice && $('#wInstr').checked);
    if (box.disabled) box.checked = false;
  });
  const free = copyBoxes.filter((box) => !box.disabled);
  $('#cAll').disabled = !free.length;
  $('#cAll').checked = free.length > 0 && free.every((box) => box.checked);
  $('#cApply').disabled = !free.some((box) => box.checked);
}

async function copyDetails() {
  const item = wizItem;
  const source = copySource();
  const chosen = COPY.filter((_, i) => copyBoxes[i].checked);
  $('#wFields').disabled = true; // la copertina si scarica: intanto non si può salvare a metà
  wizStatus('Copia dei dati...');
  try {
    for (const { get, set } of chosen) await set(get(source), source);
    if (wizItem === item) wizStatus(`Copiati da "${source.title}": ${chosen.map(({ name }) => name.toLowerCase()).join(', ')}. Controlla e salva.`);
  } catch (err) {
    console.error(err);
    wizStatus('Errore: ' + err.message);
  }
  $('#wFields').disabled = false;
}

// La copertina scelta la disegna pickCover: qui quella di prima, oppure il logo che vedrà chi ascolta.
function paintCover() {
  if (!wizCover) $('#wImg').src = wizCover === null && wizShown ? wizShown.url : LOGO_COVER;
  $('#wNoCov').hidden = !wizCover && !wizShown;
  $('#wNoCov').textContent = wizCover === false ? 'Rimetti la copertina' : 'Rimuovi la copertina';
  $('#wCovNote').hidden = !!wizCover || (wizCover === null && !!wizShown);
}

$('#wNoCov').addEventListener('click', () => {
  wizCover = wizCover === false || !wizShown ? null : false;
  $('#wCov').value = '';
  paintCover();
});

async function pickCover(file) {
  if (!file) return;
  try {
    const cover = await lightCover(file);
    wizCover = cover;
    paintCover();
    const reader = new FileReader();
    reader.onload = () => { if (wizCover === cover) $('#wImg').src = reader.result; };
    reader.readAsDataURL(cover);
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
  $('#wLrc').value = cleanLrc(text);
  if (!$('#wL').value.trim()) $('#wL').value = plainText(text);
}

// Il master di un brano già uscito resta in masters anche se il brano torna nel Limbo.
const masterBucket = (song) => song.published_at ? 'masters' : 'limbo';
const coverBucket = (song) => song.status === 'limbo' ? 'limbo' : 'covers';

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
    if (!$('#wInstr').checked) {
      put('#wL', found.lyrics, 'testo');
      // L'MP3 non conserva le righe vuote: se il resto è uguale, si tiene il testo già impaginato.
      const timed = (lrc) => JSON.stringify(parseLrc(lrc ?? '').filter((line) => !line.gap));
      if (timed(found.synced) !== timed($('#wLrc').value)) put('#wLrc', found.synced, 'testo sincronizzato');
      put('#wLang', found.language, 'lingua');
    }
    followMain();
    put('#wS', found.story, 'storia');
    if (found.tags?.length) { setTags(songTags({ ...formKind(), tags: [...formTags(), ...found.tags] }, allTags(songs))); filled.push('tag'); }
    wizStatus(filled.length ? `Letti dal file: ${filled.join(', ')}. Controlla e salva.` : 'Il file MP3 non contiene altri dati.');
  } catch (err) {
    console.error(err);
    wizStatus('Errore: ' + err.message);
  }
}

// La copertina attuale, nel formato che serve per scriverla nell'MP3.
async function currentCover(song) {
  if (!song.cover_path) return null;
  return coverBytes(await download(coverBucket(song), song.cover_path));
}
const coverBytes = async (blob) => ({
  type: blob.type.startsWith('image/') ? blob.type : 'image/jpeg',
  bytes: new Uint8Array(await blob.arrayBuffer()),
});

// La versione strumentale ha gli stessi metadati del brano, testi compresi: cambia solo il titolo.
const instrumentalDetails = (song) =>
  ({ ...song, title: `${song.title} (instrumental)` });

// Gli MP3 di un brano con i suoi dati dentro, pronti da caricare. L'audio non cambia.
async function tagFiles(song, cover) {
  const files = [];
  let sung; // la versione strumentale riprende i metadati da qui
  if (song.master_path) {
    sung = await (await download(masterBucket(song), song.master_path)).arrayBuffer();
    files.push([masterBucket(song), song.master_path, writeMp3(sung, song, cover)]);
  }
  if (song.instrumental_path) {
    const file = await download('masters', song.instrumental_path);
    files.push(['masters', song.instrumental_path, writeMp3(await file.arrayBuffer(), instrumentalDetails(song), cover, sung)]);
  }
  return files;
}

// Tutte le modifiche ai dati di un brano passano da qui, così sito e MP3 restano uguali.
// Gli MP3 si preparano prima di salvare: se uno non è leggibile, non cambia nulla.
// newCover: la copertina nuova, null per tenere quella attuale, false per toglierla.
async function saveDetails(song, values, newCover, status) {
  const oldCover = song.cover_path;
  const bucket = coverBucket(song);
  status('Preparazione del file MP3...');
  const cover = newCover ? await coverBytes(newCover) : newCover === false ? null : await currentCover(song);
  const files = await tagFiles({ ...song, ...values }, cover);

  status('Salvataggio...');
  if (newCover) {
    // Un nome nuovo a ogni cambio, altrimenti i browser mostrano ancora quella vecchia.
    values.cover_path = `${song.slug}-${Date.now()}.jpg`;
    await uploadTo(bucket, values.cover_path, newCover);
  } else if (newCover === false) values.cover_path = null;
  // Senza valori nuovi si riscrivono solo gli MP3: il database rifiuta un aggiornamento vuoto.
  if (Object.keys(values).length) {
    const { data, error } = await supabase.from('songs').update(values).eq('id', song.id).select().single();
    if (error) throw error;
    Object.assign(song, data);
  }

  try {
    for (const [target, path, blob] of files) await uploadTo(target, path, blob);
  } catch (err) {
    console.error(err);
    throw new Error('Dati salvati sul sito, ma il file MP3 non è stato aggiornato: salva di nuovo. ' + err.message);
  }
  if (newCover !== null && oldCover) {
    const { error: rmErr } = await supabase.storage.from(bucket).remove([oldCover]);
    if (rmErr) console.warn('Vecchia copertina non eliminata:', rmErr);
  }
}

// Ciò che c'è nella scheda, anche se incompleto.
function formValues() {
  const instrumental = $('#wInstr').checked;
  const synced = instrumental ? '' : cleanLrc($('#wLrc').value);
  return {
    is_instrumental: instrumental,
    title: $('#wT').value.trim(),
    artist: $('#wA').value.trim() || 'Azyria',
    language: (!instrumental && $('#wLang').value) || null,
    lyrics: (!instrumental && $('#wL').value.trim()) || (synced ? plainText(synced) : null),
    synced_lyrics: synced || null,
    story: $('#wS').value.trim() || null,
    tags: formTags(),
  };
}

// Per i tag conta solo l'ordine che si può scegliere, quello di "Genere".
const comparable = (value) => JSON.stringify(Array.isArray(value) ? sortTags(value) : value ?? null);
const formState = () => JSON.stringify(Object.values(formValues()).map(comparable));

// Perché un brano non si può pubblicare, se manca qualcosa.
function publishProblem({ title, lyrics, synced_lyrics: synced, language }) {
  if (!title) return 'Il titolo è obbligatorio.';
  if (synced && !hasTimes(synced)) return 'Il testo sincronizzato non contiene tempi come [00:12.50].';
  if (lyrics && !language) return 'Scegli la lingua del testo.';
  return '';
}

// Per una bozza basta il titolo: il resto si può completare dopo.
function readForm(publishing) {
  const values = formValues();
  if (!values.title) throw new Error('Il titolo è obbligatorio.');
  if (!publishing) return values;
  const problem = publishProblem(values);
  if (problem) throw new Error(problem);
  return values;
}

async function saveSong(item, publishing) {
  const draft = drafts.get(item.id);
  const values = readForm(publishing);
  const cover = wizCover ?? (draft?.cover_path ? await download('limbo', draft.cover_path)
    : draft && 'cover_path' in draft.changes ? false : null);
  await saveDetails(item, values, cover, wizStatus);
  wizCover = null;
  await dropDraft(item.id);
}

// Bozza di un brano pubblicato: sito e MP3 restano com'erano finché non si pubblica.
async function saveDraft(item) {
  wizStatus('Salvataggio della bozza...');
  const old = drafts.get(item.id);
  const changes = Object.fromEntries(Object.entries(formValues())
    .filter(([key, value]) => comparable(value) !== comparable(item[key])));
  let coverPath = wizCover === false ? null : old?.cover_path ?? null;
  // Copertina da togliere: lo dice cover_path tra le modifiche, anche se deciso in una bozza precedente.
  if (item.cover_path && (wizCover ?? !(old && 'cover_path' in old.changes)) === false) changes.cover_path = null;
  if (wizCover) {
    coverPath = `${item.slug}-bozza-${Date.now()}.jpg`;
    await uploadTo('limbo', coverPath, wizCover);
  }
  if (!coverPath && !Object.keys(changes).length) {
    await dropDraft(item.id); // la scheda è tornata uguale al brano pubblicato
    return;
  }
  const { error } = await supabase.from('song_drafts')
    .upsert({ song_id: item.id, changes, cover_path: coverPath, updated_at: new Date().toISOString() });
  if (error) throw error;
  if (old?.cover_path && old.cover_path !== coverPath) await removeDraftCover(old.cover_path);
}

async function dropDraft(id) {
  const draft = drafts.get(id);
  if (!draft) return;
  const { error } = await supabase.from('song_drafts').delete().eq('song_id', id);
  if (error) throw new Error('La bozza non è stata eliminata: ' + error.message);
  drafts.delete(id);
  if (draft.cover_path) await removeDraftCover(draft.cover_path);
}

async function removeDraftCover(path) {
  const { error } = await supabase.storage.from('limbo').remove([path]);
  if (error) console.warn('Copertina della bozza non eliminata:', error);
}

function askDropDraft() {
  const { id, title } = wizItem;
  ask({
    title: 'Eliminare la bozza?',
    text: `Le modifiche non pubblicate di "${title}" andranno perse. La versione sul sito non cambia.`,
    again: `Vuoi davvero eliminare la bozza di "${title}"? Non si può annullare.`,
    button: 'Elimina la bozza',
    run: async () => {
      await dropDraft(id);
      closeWiz();
      return 'Bozza eliminata.';
    },
  });
}

async function publishSong(item, status = wizStatus, publishedAt = undefined) {
  // I brani caricati con le prime versioni del sito hanno solo il master
  if (item.stream_path === item.master_path) {
    status('Preparazione versione streaming...');
    const stream = await uploadStream(item.slug, await download(masterBucket(item), item.master_path));
    const { error } = await supabase.from('songs')
      .update({ stream_path: stream.path, duration_s: stream.duration }).eq('id', item.id);
    if (error) throw error;
    item.stream_path = stream.path;
  }
  status('Pubblicazione...');
  await callFunction('publish-song', { songId: item.id, publishedAt });
}

async function callFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;
  const reply = await error.context?.json?.().catch(() => null);
  throw new Error(reply?.error ?? error.message);
}

async function submitWiz(e) {
  e.preventDefault();
  const item = wizItem;
  if (!item) return;
  const publishing = e.submitter === $('#wPublish');
  const limbo = item.status === 'limbo';
  const draft = !limbo && !publishing;
  try {
    if (!draft && $('#wInstr').checked && (item.lyrics || item.synced_lyrics)
      && !confirm('Come brano strumentale perderà il testo e il testo sincronizzato già salvati, anche nel file MP3. Continuare?')) return;
    $('#wFields').disabled = true;
    if (draft) await saveDraft(item);
    else await saveSong(item, publishing);
    if (publishing && limbo) await publishSong(item);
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
  toast(!publishing ? `Bozza di "${item.title}" salvata.` : limbo ? `"${item.title}" pubblicato nel catalogo!` : `"${item.title}" aggiornato sul sito.`);
  loadSongs();
}

// Niente onclick nell'HTML: la Content-Security-Policy blocca il codice in linea.
$('#wForm').addEventListener('submit', submitWiz);
// Invio in un campo non deve pubblicare: si salva solo con i pulsanti.
$('#wForm').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault();
});
$('#wClose').addEventListener('click', leaveWiz);
$('#wDraftDrop').addEventListener('click', askDropDraft);
$('#leave').addEventListener('click', (e) => {
  const choice = e.target.closest('button')?.dataset.leave;
  if (!choice) return;
  $('#leave').close();
  if (choice === 'publish') $('#wForm').requestSubmit($('#wPublish'));
  if (choice === 'draft') $('#wForm').requestSubmit($('#wSave'));
  if (choice === 'discard') closeWiz();
});
$('#wRead').addEventListener('click', readFromMp3);
$('#cSong').addEventListener('change', paintCopy);
$('#cFields').addEventListener('change', paintCopy);
$('#cAll').addEventListener('change', (e) => {
  for (const box of copyBoxes) box.checked = e.target.checked && !box.disabled;
  paintCopy();
});
$('#cApply').addEventListener('click', copyDetails);
for (const id of ['#wSung', '#wInstr']) $(id).addEventListener('change', paintKind);
$('#wLang').addEventListener('change', followMain);
$('#wCov').addEventListener('change', (e) => pickCover(e.target.files[0]));
$('#wLrcFile').addEventListener('change', (e) => pickLrc(e.target.files[0]));

// --- Avvio ---
checkSession();
