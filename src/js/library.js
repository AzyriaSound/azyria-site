// library.js — preferiti, playlist e menu del brano. Tutto resta in questo browser.
import { t } from './i18n.js';
import { currentSong, enqueue, playList, playNext } from './player.js';
import { $, el, ICON, iconButton, readStore, setupDialog, share, show, songLink, songRow, toast, writeStore } from './ui.js';

const STORE = 'azyria_library';
const FAVORITES = 'preferiti';
const MAX_NAME = 60;
const MAX_SHARED = 100;

let songs = [];
let library = { likes: [], playlists: [] }; // playlists: { id, name, songs: [id] }
let menuSong = null;
let opened = null; // playlist mostrata: { id } propria, oppure { shared, name, songs } da un link

const find = (id) => songs.find((s) => s.id === id);
const present = (ids) => ids.map(find).filter(Boolean);
const isLiked = (id) => library.likes.includes(id);
const count = (n) => t(n === 1 ? '{n} song' : '{n} songs', { n });
const cleanName = (text) => String(text ?? '').trim().slice(0, MAX_NAME);

function read() {
  const saved = readStore(STORE, {});
  const ids = (list) => Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  return {
    likes: ids(saved.likes),
    playlists: (Array.isArray(saved.playlists) ? saved.playlists : [])
      .filter((p) => p?.id && p.name)
      .map((p) => ({ id: p.id, name: cleanName(p.name), songs: ids(p.songs) })),
  };
}

function save() {
  if (!writeStore(STORE, library)) toast(t('Your browser doesn’t allow saving playlists'));
  render();
}

function createPlaylist(name, ids = []) {
  const playlist = { id: crypto.randomUUID(), name: cleanName(name), songs: ids };
  library.playlists.push(playlist);
  save();
  return playlist;
}

function toggleLike(id) {
  library.likes = isLiked(id) ? library.likes.filter((x) => x !== id) : [id, ...library.likes];
  toast(isLiked(id) ? t('Added to favourites') : t('Removed from favourites'));
  save();
}

// --- Cuori ---
export function paintLikes() {
  document.querySelectorAll('[data-like]').forEach((button) => {
    const id = button.dataset.like || currentSong()?.id;
    const on = !!id && isLiked(id);
    button.innerHTML = on ? ICON.heartOn : ICON.heart;
    button.setAttribute('aria-pressed', on);
    button.setAttribute('aria-label', on ? t('Remove from favourites') : t('Add to favourites'));
  });
}

// --- Elenco nella pagina ---
function playlistRow(name, ids, onOpen) {
  const li = el('li');
  const button = el('button', 'w-full list-card text-left active:scale-95 transition');
  button.type = 'button';
  const icon = el('span', 'w-11 h-11 rounded-lg bg-[var(--card2)] shrink-0 flex items-center justify-center accent-text');
  icon.innerHTML = name === t('Favourites') ? ICON.heartOn : ICON.play;
  const text = el('span', 'min-w-0');
  text.append(el('span', 'block font-bold truncate', name), el('span', 'block note', count(present(ids).length)));
  button.append(icon, text);
  button.addEventListener('click', onOpen);
  li.append(button);
  return li;
}

function render() {
  // L'elenco delle playlist c'è solo nella home, non nel backoffice.
  $('#playlists')?.replaceChildren(
    playlistRow(t('Favourites'), library.likes, () => openPlaylist({ id: FAVORITES })),
    ...library.playlists.map((p) => playlistRow(p.name, p.songs, () => openPlaylist({ id: p.id }))),
  );
  paintLikes();
  if ($('#playlist').open) renderPlaylist();
}

// --- Finestra di una playlist ---
function view() {
  if (opened.shared) return opened;
  if (opened.id === FAVORITES) return { name: t('Favourites'), songs: library.likes };
  return library.playlists.find((p) => p.id === opened.id);
}

function openPlaylist(target) {
  opened = target;
  renderPlaylist();
  show($('#playlist'));
}

function renderPlaylist() {
  const playlist = view();
  if (!playlist) { $('#playlist').close(); return; }
  const list = present(playlist.songs);
  const own = !opened.shared && opened.id !== FAVORITES;

  $('#plName').textContent = playlist.name;
  $('#plInfo').textContent = opened.shared ? t('{count} · shared with you', { count: count(list.length) }) : count(list.length);
  $('#plEmpty').hidden = list.length > 0;
  $('#plPlay').disabled = $('#plShuffle').disabled = !list.length;
  $('#plShare').hidden = !list.length;
  $('#plSave').hidden = !opened.shared || !list.length;
  $('#plRename').hidden = $('#plDelete').hidden = !own;

  const ids = list.map((s) => s.id);
  $('#plSongs').replaceChildren(...list.map((song, i) => songRow(song, {
    playing: song.id === currentSong()?.id,
    onPlay: () => playList(ids, i),
    buttons: opened.shared ? [] : [
      ...(i > 0 ? [iconButton('up', t('Move up {title}', { title: song.title }), () => {
        const order = playlist.songs.filter(find);
        [order[i - 1], order[i]] = [order[i], order[i - 1]];
        if (own) playlist.songs = order; else library.likes = order;
        save();
      })] : []),
      iconButton('remove', t('Remove {title}', { title: song.title }), () => {
        if (own) playlist.songs = playlist.songs.filter((id) => id !== song.id);
        else library.likes = library.likes.filter((id) => id !== song.id);
        save();
      }),
    ],
  })));
}

// Il link contiene nome e brani: funziona senza account e senza salvare nulla sul server.
function playlistLink({ name, songs: ids }) {
  const query = new URLSearchParams({
    playlist: name,
    brani: present(ids).slice(0, MAX_SHARED).map((s) => s.slug || s.id).join(','),
  });
  return `${location.origin}/?${query}`;
}

// --- Aggiunta a una playlist ---
export function openAddTo(song) {
  menuSong = song;
  $('#addSong').textContent = song.title;
  $('#addName').value = '';
  renderAddTo();
  show($('#addTo'));
}

function renderAddTo() {
  $('#addList').replaceChildren(...library.playlists.map((p) => {
    const li = el('li');
    const label = el('label', 'row row-3 cursor-pointer');
    const box = el('input', 'w-5 h-5 shrink-0 accent-green-500');
    box.type = 'checkbox';
    box.checked = p.songs.includes(menuSong.id);
    box.addEventListener('change', () => {
      p.songs = box.checked ? [...p.songs, menuSong.id] : p.songs.filter((id) => id !== menuSong.id);
      save();
    });
    label.append(box, el('span', 'font-bold min-w-0 break-words', p.name));
    li.append(label);
    return li;
  }));
}

// --- Menu del brano ---
function openMenu(song) {
  menuSong = song;
  $('#menuTitle').textContent = song.title;
  $('#songMenu [data-action=share]').hidden = song.status === 'limbo'; // il link non funzionerebbe
  show($('#songMenu'));
}

function openSharedLink() {
  const params = new URLSearchParams(location.search);
  if (!params.has('playlist') || !params.has('brani')) return;
  const ids = params.get('brani').split(',').slice(0, MAX_SHARED)
    .flatMap((key) => songs.find((s) => s.slug === key || s.id === key)?.id ?? []);
  history.replaceState(null, '', location.pathname);
  openPlaylist({ shared: true, name: cleanName(params.get('playlist')) || 'Playlist', songs: [...new Set(ids)] });
}

// Elenco dei brani ricaricato nel backoffice.
export function updateLibrary(list) {
  songs = list;
  render();
}

export function setupLibrary(published, openSong) {
  songs = published;
  library = read();
  ['#playlist', '#addTo', '#songMenu'].forEach((id) => setupDialog($(id)));

  document.addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    if (like) {
      const id = like.dataset.like || currentSong()?.id;
      if (id) toggleLike(id);
      return;
    }
    const more = e.target.closest('[data-menu]');
    if (more) {
      const song = more.dataset.menu ? find(more.dataset.menu) : currentSong();
      if (song) openMenu(song);
    }
  });

  const menu = {
    next: (song) => playNext(song.id),
    queue: (song) => enqueue(song.id),
    add: openAddTo,
    share: (song) => share(`${song.title} · ${song.artist}`, songLink(song)),
    open: (song) => { $('#now').close(); $('#playlist').close(); openSong(song.id); },
  };
  $('#songMenu').addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    $('#songMenu').close();
    menu[action](menuSong);
  });

  $('#newPlaylist')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = cleanName($('#newName').value);
    if (!name) return;
    $('#newName').value = '';
    openPlaylist({ id: createPlaylist(name).id });
  });
  $('#addNew').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = cleanName($('#addName').value);
    if (!name) return;
    createPlaylist(name, [menuSong.id]);
    $('#addTo').close();
    toast(t('Added to “{name}”', { name }));
  });

  const ids = () => present(view().songs).map((s) => s.id);
  $('#plPlay').addEventListener('click', () => playList(ids(), 0, { random: false }));
  $('#plShuffle').addEventListener('click', () => playList(ids(), 0, { random: true }));
  $('#plShare').addEventListener('click', () => share(t('{name} · a playlist of songs by Azyria', { name: view().name }), playlistLink(view())));
  $('#plSave').addEventListener('click', () => {
    opened = { id: createPlaylist(opened.name, opened.songs).id };
    renderPlaylist();
    toast(t('Playlist saved'));
  });
  $('#plRename').addEventListener('click', () => {
    const name = cleanName(prompt(t('New playlist name:'), view().name));
    if (!name) return;
    view().name = name;
    save();
  });
  $('#plDelete').addEventListener('click', () => {
    if (!confirm(t('Delete the playlist “{name}”?', { name: view().name }))) return;
    library.playlists = library.playlists.filter((p) => p.id !== opened.id);
    save();
  });

  window.addEventListener('azyria:song', () => {
    paintLikes();
    if ($('#playlist').open) renderPlaylist();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === STORE) { library = read(); render(); }
  });

  render();
  openSharedLink();
}
