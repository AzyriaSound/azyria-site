// player.js — riproduzione, coda, casuale, ripetizione e schermata "In riproduzione"
import { publicUrl, supabase } from './api.js';
import { createLyricsView } from './lyrics-view.js';
import { t, tagNames } from './i18n.js';
import { $, coverUrl, el, fmt, ICON, iconButton, readStore, setupDialog, show, songRow, toast, writeStore } from './ui.js';

const STORE = 'azyria_player';
const PLAYING = 'azyria_playing'; // la musica suonava quando la pagina è stata ricaricata o lasciata
const MIN_LISTEN_SECONDS = 30;

let songs = [];
let audio = null;
let queue = []; // id dei brani, nell'ordine in cui suonano
let base = []; // stesso contenuto nell'ordine originale, per quando si spegne il casuale
let qi = -1;
let shuffle = false;
let repeat = 'off'; // off | all | one
let lyrics = null; // testo che scorre con la musica
let resumeAt = 0; // punto da cui riprendere un brano ripristinato
let waiting = null; // brano di cui si aspetta l'indirizzo: { play } dice se poi deve partire
let prepared = null; // prossimo brano: { id, url, at, warm }, pronto prima che finisca quello in corso
let retried = null; // brano già ricaricato dopo un errore, e il punto in cui era
let failures = 0; // brani saltati di fila
let streamUrl = (song) => publicUrl('stream', song.stream_path);
let counting = true; // gli ascolti dal backoffice non si contano

const find = (id) => songs.find((s) => s.id === id);
export const currentSong = () => find(queue[qi]) ?? null;

// --- Conteggio degli ascolti ---
// Codice casuale che vive solo in questa pagina: non si salva nel browser e non riconosce chi torna.
const visitorId = crypto.randomUUID();
const recordedSongIds = new Set();
// Ascolto in corso: brano in riproduzione, secondi effettivi, ultima posizione letta.
let listen = { song: null, seconds: 0, lastTime: null, sent: false };

async function recordPlay(song) {
  if (recordedSongIds.has(song.id)) return;
  recordedSongIds.add(song.id);
  try {
    const { error } = await supabase.functions.invoke('record-play', {
      body: { songId: song.id, visitorId },
    });
    if (error) throw error;
  } catch (error) {
    recordedSongIds.delete(song.id);
    console.warn('Registrazione ascolto non riuscita:', error);
  }
}

function startListen(song) {
  listen = { song, seconds: 0, lastTime: null, sent: false };
}

// Somma solo l'avanzamento reale dell'audio: pause e salti non contano.
function trackListen() {
  if (!counting || !listen.song || listen.sent) return;

  if (audio.seeking) {
    listen.lastTime = null;
    return;
  }

  const now = audio.currentTime;
  // La velocità di riproduzione non deve gonfiare i secondi ascoltati.
  if (listen.lastTime !== null && now > listen.lastTime) {
    listen.seconds += (now - listen.lastTime) / audio.playbackRate;
  }
  listen.lastTime = now;

  if (listen.seconds >= MIN_LISTEN_SECONDS) {
    listen.sent = true;
    recordPlay(listen.song);
  }
}

// --- Coda ---
function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Avvia un elenco di brani. Con il casuale attivo il brano scelto resta il primo.
export function playList(ids, from = 0, { random } = {}) {
  if (!ids.length) return;
  const playing = currentSong()?.id;
  if (random !== undefined) shuffle = random;
  base = [...ids];
  if (shuffle) {
    const first = random ? Math.floor(Math.random() * ids.length) : from;
    queue = [ids[first], ...shuffled(ids.filter((_, i) => i !== first))];
    from = 0;
  } else {
    queue = [...ids];
  }
  // Lo stesso brano continua da dov'è: cambia solo ciò che verrà dopo.
  if (queue[from] === playing && !audio.ended && !audio.error) {
    qi = from;
    start();
    changed();
    return;
  }
  playAt(from);
}

export function playNext(id) {
  if (qi < 0) { playList([id]); return; }
  const here = base.indexOf(queue[qi]);
  queue.splice(qi + 1, 0, id);
  base.splice(here + 1, 0, id);
  toast(t('It will play after this song'));
  changed();
}

export function enqueue(id) {
  if (qi < 0) { playList([id]); return; }
  queue.push(id);
  base.push(id);
  toast(t('Added to the queue'));
  changed();
}

function dropFromBase(id) {
  const i = base.lastIndexOf(id);
  if (i >= 0) base.splice(i, 1);
}

function removeAt(i) {
  dropFromBase(queue.splice(i, 1)[0]);
  if (i < qi) qi--;
  changed();
}

function moveUp(i) {
  [queue[i - 1], queue[i]] = [queue[i], queue[i - 1]];
  if (!shuffle) base = [...queue];
  changed();
}

function toggleShuffle() {
  shuffle = !shuffle;
  if (qi >= 0) {
    const id = queue[qi];
    if (shuffle) {
      // I brani già suonati restano dove sono: si mescola solo ciò che viene dopo.
      queue = [...queue.slice(0, qi + 1), ...shuffled(queue.slice(qi + 1))];
    } else {
      queue = [...base];
      qi = Math.max(0, base.indexOf(id));
    }
  }
  toast(shuffle ? t('Shuffle on') : t('Playing in order'));
  changed();
}

function cycleRepeat() {
  repeat = { off: 'all', all: 'one', one: 'off' }[repeat];
  toast({ off: t('Repeat off'), all: t('Repeating the whole queue'), one: t('Repeating this song') }[repeat]);
  changed();
}

// --- Riproduzione ---
function load(song) {
  startListen(song);
  resumeAt = 0;
  waiting = null;
  const ready = (url) => {
    audio.src = url;
    audio.playbackRate = Number($('#nSpeed').value);
  };
  // Un indirizzo già pronto fa partire il brano subito: a schermo spento il telefono non aspetta.
  const url = (prepared?.id === song.id && fresh(prepared) && prepared.url) || streamUrl(song);
  if (typeof url === 'string') { ready(url); return; }

  // Brano privato: l'indirizzo arriva dal server. Intanto quello di prima tace.
  silence();
  const mine = waiting = { play: false };
  url.then((found) => {
    if (waiting !== mine) return; // nel frattempo è stato scelto un altro brano
    waiting = null;
    ready(found);
    if (mine.play) start();
  }).catch((err) => {
    if (waiting !== mine) return;
    waiting = null;
    console.warn('Brano non disponibile:', err);
    toast('Brano non disponibile in questo momento');
  });
}

// Gli indirizzi privati valgono un'ora.
const fresh = ({ at }) => Date.now() - at < 50 * 60 * 1000;

function followingIndex() {
  if (qi < 0 || repeat === 'one') return -1;
  if (qi < queue.length - 1) return qi + 1;
  return repeat === 'all' ? 0 : -1;
}

// Prima l'indirizzo del prossimo brano, poi, verso la fine di quello in corso, anche i suoi primi secondi.
function prepareNext() {
  const song = find(queue[followingIndex()]);
  if (!song) return;
  if (prepared?.id !== song.id || !fresh(prepared)) {
    const mine = prepared = { id: song.id, url: null, at: Date.now(), warm: null };
    Promise.resolve(streamUrl(song)).then((url) => { mine.url = url; })
      .catch((err) => console.warn('Prossimo brano non preparato:', err));
  }
  if (prepared.url && !prepared.warm && audio.duration - audio.currentTime < 30 && !navigator.connection?.saveData) {
    prepared.warm = new Audio();
    prepared.warm.preload = 'auto';
    prepared.warm.src = prepared.url;
  }
}

function silence() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

function playAt(i) {
  qi = (i + queue.length) % queue.length;
  const song = currentSong();
  if (!song) return;
  load(song);
  start();
  changed();
}

// Ricarica il brano in corso e lo riporta dov'era: dopo un errore o un indirizzo scaduto.
function reload() {
  const at = audio.currentTime || resumeAt;
  const kept = listen;
  prepared = null;
  load(currentSong());
  resumeAt = at;
  listen = { ...kept, lastTime: null };
}

function start() {
  if (audio.error && currentSong()) reload();
  // Su iPhone la musica suona anche con la suoneria spenta e a schermo bloccato.
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* non supportata */ }
  if (waiting) { waiting.play = true; tellState('playing'); return; }
  audio.play().catch((err) => {
    // Cambiare brano in fretta interrompe il precedente: non è un errore.
    if (err.name === 'AbortError') return;
    console.warn('Riproduzione bloccata:', err);
    if (audio.paused) tellState('paused');
  });
}

let fallbackQueue = () => [];
export function toggle() {
  if (qi < 0) playList(fallbackQueue());
  else if (audio.paused) start();
  else audio.pause();
}

// Pausa o ripresa se il brano è quello in corso. Restituisce false per gli altri.
export function toggleSong(id) {
  if (currentSong()?.id !== id || audio.error) return false;
  toggle();
  return true;
}

function next() {
  if (qi < 0) toggle();
  else playAt(qi + 1);
}

function previous() {
  if (qi < 0) toggle();
  else if (audio.currentTime > 3) audio.currentTime = 0;
  else playAt(qi - 1);
}

function onEnded() {
  if (repeat === 'one') {
    startListen(currentSong());
    audio.currentTime = 0;
    start();
  } else if (followingIndex() >= 0) playAt(followingIndex());
}

// Con il telefono in tasca nessuno può ripremere play: prima si riprova, poi si passa al brano dopo.
function onError() {
  const song = currentSong();
  if (!audio.getAttribute('src') || !song) return;
  if (audio.paused || !navigator.onLine) { // senza rete si riparte quando torna
    toast('Brano non disponibile in questo momento');
  } else if (retried?.id !== song.id) {
    retried = { id: song.id, at: audio.currentTime || resumeAt };
    start();
  } else {
    toast('Brano non disponibile in questo momento');
    if (followingIndex() >= 0 && ++failures < queue.length) playAt(followingIndex());
    else audio.pause();
  }
}

function onOnline() {
  if (!currentSong() || waiting || audio.paused || (!audio.error && audio.readyState > 2)) return;
  reload();
  start();
}

// --- Controlli del dispositivo: notifica e schermata di blocco sui telefoni, tasti e pannelli multimediali sui computer ---
const session = navigator.mediaSession;

function tellState(state) {
  if (session) session.playbackState = state;
}

// Senza la posizione la barra di avanzamento del dispositivo non compare o resta ferma.
function tellPosition() {
  if (!session?.setPositionState) return;
  const { duration, currentTime, playbackRate } = audio;
  try {
    if (duration > 0 && Number.isFinite(duration)) {
      session.setPositionState({ duration, playbackRate, position: Math.min(currentTime, duration) });
    } else session.setPositionState();
  } catch { /* valori non ancora pronti */ }
}

let told = ''; // si ripete solo quando cambia: su alcuni telefoni la notifica lampeggia
function tellSong(song) {
  if (!session) return;
  const image = song && (coverUrl(song) || `${location.origin}/img/icon-180.png`);
  const now = song ? [song.id, song.title, song.artist, image].join('\n') : '';
  if (now === told) return;
  told = now;
  session.metadata = song ? new MediaMetadata({
    title: song.title,
    artist: song.artist,
    album: 'KIKI – Slopify the Air',
    artwork: [{ src: image, sizes: coverUrl(song) ? '512x512' : '180x180' }],
  }) : null;
}

function setupDevice() {
  if (!session) return;
  const actions = {
    play: start,
    pause: () => audio.pause(),
    stop: () => audio.pause(),
    previoustrack: previous,
    nexttrack: next,
    seekto: (d) => {
      if (d.fastSeek && audio.fastSeek) audio.fastSeek(d.seekTime);
      else seekTo(d.seekTime);
    },
  };
  // Su iPhone e Mac i salti di 10 secondi prenderebbero il posto di brano precedente e successivo.
  if (!/^(Mac|iP)/.test(navigator.platform)) {
    actions.seekbackward = (d) => seekTo(audio.currentTime - (d.seekOffset || 10));
    actions.seekforward = (d) => seekTo(audio.currentTime + (d.seekOffset || 10));
  }
  for (const [name, handler] of Object.entries(actions)) {
    try { session.setActionHandler(name, handler); } catch { /* non supportata */ }
  }
  for (const event of ['loadedmetadata', 'durationchange', 'playing', 'pause', 'seeked', 'ratechange', 'emptied']) {
    audio.addEventListener(event, tellPosition);
  }
  audio.addEventListener('play', () => tellState('playing'));
  // Tra un brano e l'altro non è una vera pausa: il telefono non deve chiudere i controlli.
  audio.addEventListener('pause', () => {
    if (!audio.ended || (repeat !== 'one' && followingIndex() < 0)) tellState('paused');
  });
}

const seekTo = (seconds) => {
  if (audio.duration) audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
};

// --- Memoria: alla visita successiva si ritrova la coda dov'era ---
function remember() {
  writeStore(STORE, {
    queue, base, qi, shuffle, repeat, volume: audio.volume, time: Math.floor(audio.currentTime) || resumeAt,
  });
}

function restore() {
  const saved = readStore(STORE, null);
  if (!saved || !Array.isArray(saved.queue) || !Array.isArray(saved.base)) return;
  const id = saved.queue[saved.qi];
  shuffle = !!saved.shuffle;
  repeat = ['off', 'all', 'one'].includes(saved.repeat) ? saved.repeat : 'off';
  if (saved.volume >= 0 && saved.volume <= 1) audio.volume = saved.volume;
  // I brani tolti dal catalogo escono anche dalla coda.
  if (!find(id)) return;
  queue = saved.queue.filter(find);
  base = saved.base.filter(find);
  qi = saved.queue.slice(0, saved.qi).filter(find).length;
  load(currentSong());
  resumeAt = Number(saved.time) || 0;
}

// --- Schermo ---
function paintPlaying() {
  const playing = !audio.paused;
  for (const id of ['#pBtn', '#nPlay']) {
    $(id).innerHTML = playing ? ICON.pause : ICON.play;
    $(id).setAttribute('aria-label', t(playing ? 'Pause' : 'Play'));
  }
  paintCovers();
}

// Nel catalogo il brano che suona mostra il tasto pausa.
export const playingSong = () => (audio && !audio.paused ? currentSong() : null);

function paintCovers() {
  const playingId = playingSong()?.id;
  document.querySelectorAll('#catalog .play-cover').forEach((cover) => {
    const { id } = cover.dataset;
    cover.querySelector('.play-icon').innerHTML = id === playingId ? ICON.pause : ICON.play;
    cover.setAttribute('aria-label', t(id === playingId ? 'Pause {title}' : 'Play {title}', { title: find(id)?.title ?? '' }));
  });
  window.dispatchEvent(new CustomEvent('azyria:state')); // per l'elenco del backoffice
}

function paintTime() {
  const { currentTime, duration } = audio;
  const now = audio.readyState ? currentTime : resumeAt;
  lyrics.tick(now);
  for (const listener of timeListeners) listener(currentSong(), now);
  for (const id of ['#tNow', '#nNow']) $(id).textContent = now ? fmt(now) : '0:00';
  for (const id of ['#tDur', '#nDur']) $(id).textContent = duration ? fmt(duration) : fmt(currentSong()?.duration_s);
  for (const id of ['#seek', '#nSeek']) {
    if (!$(id).matches(':active')) $(id).value = duration ? (now / duration) * 1000 : 0;
  }
}

function paintSong() {
  const song = currentSong();
  $('#nEmpty').hidden = !!song;
  $('#nBody').hidden = !song;
  document.querySelectorAll('.player [data-like], .player [data-menu], #pLyrics').forEach((button) => { button.disabled = !song; });
  if (!song) {
    $('#pTitle').textContent = t('Pick a song');
    $('#pSub').textContent = 'Azyria';
    $('#pTags').replaceChildren();
    $('#pCover').src = '/favicon.svg';
    tellSong(null);
    tellState('none');
    return;
  }
  $('#pTitle').textContent = $('#nTitle').textContent = song.title;
  $('#pSub').textContent = song.artist;
  $('#nArtist').textContent = t('by {artist}', { artist: song.artist });
  for (const id of ['#pTags', '#nTags']) $(id).replaceChildren(...tagNames(song.tags).map((tag) => el('span', 'tag', tag)));
  $('#nStory').textContent = song.story ?? '';
  $('#nStoryBox').hidden = !song.story;
  $('#pLyrics').disabled = !lyrics.show(song);
  $('#pCover').src = $('#nCover').src = coverUrl(song);
  document.querySelectorAll('#catalog article').forEach((card) =>
    card.classList.toggle('playing', card.id === 'c' + song.id)
  );
  tellSong(song);
}

function paintQueue() {
  for (const id of ['#pShuffle', '#nShuffle']) $(id).setAttribute('aria-pressed', shuffle);
  for (const id of ['#pRepeat', '#nRepeat']) {
    $(id).setAttribute('aria-pressed', repeat !== 'off');
    $(id).innerHTML = repeat === 'one' ? ICON.repeatOne : ICON.repeat;
    $(id).setAttribute('aria-label', { off: t('Repeat: off'), all: t('Repeat: whole queue'), one: t('Repeat: this song') }[repeat]);
  }

  const upcoming = queue.map((id, i) => ({ song: find(id), i })).slice(qi + 1);
  $('#nQueue').replaceChildren(...upcoming.map(({ song, i }) => songRow(song, {
    onPlay: () => playAt(i),
    buttons: [
      ...(i > qi + 1 ? [iconButton('up', t('Move up {title}', { title: song.title }), () => moveUp(i))] : []),
      iconButton('remove', t('Remove {title} from the queue', { title: song.title }), () => removeAt(i)),
    ],
  })));
  $('#nQueueEmpty').hidden = upcoming.length > 0;
  $('#nClear').hidden = !upcoming.length;
}

function changed() {
  paintSong();
  paintCovers();
  paintQueue();
  paintTime();
  remember();
  window.dispatchEvent(new CustomEvent('azyria:song'));
}

// Per il testo nella scheda di un brano: segue la musica solo se è quello che suona.
const timeListeners = [];
export const onTime = (listener) => timeListeners.push(listener);

export function playFromTime(song, ids, time) {
  if (currentSong()?.id !== song.id) playList(ids, Math.max(0, ids.indexOf(song.id)));
  else if (audio.paused) start();
  if (audio.readyState) seekTo(time);
  else resumeAt = time;
}

export const pauseSong = () => audio?.pause();

// Toglie il brano in corso e svuota la coda.
export function stopSong() {
  if (!audio) return;
  waiting = null;
  queue = [];
  base = [];
  qi = -1;
  resumeAt = 0;
  startListen(null);
  silence();
  changed();
}

// Elenco ricaricato dopo una modifica: la musica continua, i brani spariti escono dalla coda.
export function updateSongs(list) {
  songs = list;
  if (qi >= 0 && !currentSong()) { stopSong(); return; }
  qi = qi < 0 ? qi : queue.slice(0, qi).filter(find).length;
  queue = queue.filter(find);
  base = base.filter(find);
  changed();
}

export function openNowPlaying() {
  show($('#now'));
}

// Da chiamare quando il catalogo viene ridisegnato.
export function markPlaying() {
  $('#c' + CSS.escape(currentSong()?.id ?? '-'))?.classList.add('playing');
  if (audio) paintCovers();
}

// Il backoffice passa stream, che per i brani nel Limbo chiede un indirizzo temporaneo, e count: false.
export function setupPlayer(published, visibleIds, { stream, count = true } = {}) {
  if (stream) streamUrl = stream;
  counting = count;
  // Dati lasciati dalla vecchia richiesta di consenso, non più usati.
  try {
    localStorage.removeItem('azyria_play_stats_consent_v1');
    sessionStorage.removeItem('azyria_visitor_id');
  } catch { /* memoria del browser non disponibile */ }

  songs = published;
  fallbackQueue = visibleIds;
  audio = new Audio();
  audio.preload = 'metadata';
  setupDialog($('#now'));
  lyrics = createLyricsView($('#nLyrics'), {
    onSeek: (time) => { seekTo(time); if (audio.paused) start(); },
  });

  audio.addEventListener('play', () => { paintPlaying(); window.dispatchEvent(new CustomEvent('azyria:play')); });
  audio.addEventListener('pause', () => { paintPlaying(); remember(); });
  audio.addEventListener('seeking', () => { listen.lastTime = null; });
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('error', onError);
  window.addEventListener('online', onOnline);
  audio.addEventListener('loadedmetadata', () => {
    if (resumeAt) audio.currentTime = resumeAt;
    resumeAt = 0;
    paintTime();
  });

  let lastSaved = 0;
  audio.addEventListener('timeupdate', () => {
    trackListen();
    paintTime();
    if (!audio.paused) prepareNext();
    if (retried && (retried.id !== currentSong()?.id || audio.currentTime > retried.at + 5)) retried = null;
    if (audio.currentTime > 5) failures = 0;
    if (Math.abs(audio.currentTime - lastSaved) > 5) {
      lastSaved = audio.currentTime;
      remember();
    }
  });

  for (const p of ['#p', '#n']) {
    $(p + 'Prev').innerHTML = ICON.prev;
    $(p + 'Next').innerHTML = ICON.next;
    $(p + 'Shuffle').innerHTML = ICON.shuffle;
  }
  $('.player [data-menu]').innerHTML = ICON.more;
  $('#pLyrics').innerHTML = ICON.lyrics;
  $('#pQueue').innerHTML = ICON.queue;
  $('#pVolumeOpen').innerHTML = ICON.volume;
  for (const id of ['#pBtn', '#nPlay']) $(id).addEventListener('click', toggle);
  for (const id of ['#pPrev', '#nPrev']) $(id).addEventListener('click', previous);
  for (const id of ['#pNext', '#nNext']) $(id).addEventListener('click', next);
  for (const id of ['#seek', '#nSeek']) {
    $(id).addEventListener('change', (e) => seekTo((e.target.value / 1000) * audio.duration));
  }
  for (const id of ['#pShuffle', '#nShuffle']) $(id).addEventListener('click', toggleShuffle);
  for (const id of ['#pRepeat', '#nRepeat']) $(id).addEventListener('click', cycleRepeat);
  for (const id of ['#pSpeed', '#nSpeed']) {
    $(id).addEventListener('change', (e) => {
      $('#pSpeed').value = $('#nSpeed').value = e.target.value;
      audio.playbackRate = Number(e.target.value);
    });
  }
  $('#nClear').addEventListener('click', () => {
    queue.splice(qi + 1).forEach(dropFromBase);
    changed();
  });
  $('#pOpen').addEventListener('click', openNowPlaying);
  // Testo e coda si aprono già al punto giusto della finestra.
  $('#pLyrics').addEventListener('click', () => { openNowPlaying(); $('#nLyrics').scrollIntoView({ block: 'start' }); });
  $('#pQueue').addEventListener('click', () => { openNowPlaying(); $('#nUpNext').scrollIntoView({ block: 'start' }); });

  restore();
  for (const id of ['#pVolume', '#nVolume']) {
    $(id).value = audio.volume * 100;
    $(id).addEventListener('input', (e) => {
      audio.volume = e.target.value / 100;
      $('#pVolume').value = $('#nVolume').value = e.target.value;
    });
    $(id).addEventListener('change', remember);
  }
  // Sul telefono il volume compare toccando l'altoparlante e sparisce toccando altrove.
  const openVolume = (open) => {
    $('#pVolumeBox').toggleAttribute('data-open', open);
    $('#pVolumeOpen').setAttribute('aria-expanded', open);
  };
  $('#pVolumeOpen').addEventListener('click', () => openVolume(!$('#pVolumeBox').hasAttribute('data-open')));
  document.addEventListener('click', (e) => { if (!e.target.closest('#pVolumeOpen, #pVolumeBox')) openVolume(false); });
  // Su iPhone il volume si regola solo con i tasti: il comando non farebbe nulla.
  const probe = new Audio();
  probe.volume = 0.5;
  $('#nVolumeBox').hidden = $('#pVolumeBox').hidden = $('#pVolumeOpen').hidden = probe.volume !== 0.5;

  setupDevice();

  // Tastiera: spazio per play e pausa, frecce per spostarsi di 10 secondi.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, select, button, [role=button], a, summary, [contenteditable]')) return;
    if (e.key === ' ') toggle();
    else if (e.key === 'ArrowRight') seekTo(audio.currentTime + 10);
    else if (e.key === 'ArrowLeft') seekTo(audio.currentTime - 10);
    else return;
    e.preventDefault();
  });

  // Cambio lingua, ricarica o ritorno dal pagamento: la musica riprende da dov'era, se il browser lo permette.
  const resume = () => {
    if (sessionStorage.getItem(PLAYING) && currentSong()) start();
    sessionStorage.removeItem(PLAYING);
  };
  window.addEventListener('pagehide', () => {
    if (audio.paused) return;
    remember();
    sessionStorage.setItem(PLAYING, '1');
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) resume(); });
  resume();

  paintPlaying();
  paintSong();
  paintQueue();
  paintTime();
}
