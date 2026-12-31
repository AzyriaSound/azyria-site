// bulk-select.js — selezione dei brani tramite tag: con "and" li hanno tutti, con "or" ne basta uno
import { count } from './bulk.js';
import { allTags, categoryOf, CATEGORIES, OTHER, songTags, sortTags, tagLabel } from './tags.js';
import { $, el } from './ui.js';

const dialog = $('#byTag');
const tags = new Set(); // tag scelti nella finestra
let app; // { songs, shown, picked, select }: vedi setupTagSelect
let list = []; // brani dell'elenco da cui si è aperta: [brano, i suoi tag]
let every = false; // true: and, false: or

const songsOf = (status) => {
  const known = allTags(app.songs());
  return app.shown().filter((song) => song.status === status).map((song) => [song, songTags(song, known)]);
};

export function paintTagSelect() {
  for (const button of document.querySelectorAll('[data-by-tag]')) {
    button.disabled = !songsOf(button.dataset.byTag).some(([, own]) => own.length);
  }
}

const matching = () => (tags.size
  ? list.filter(([, own]) => [...tags][every ? 'every' : 'some']((tag) => own.includes(tag))).map(([song]) => song)
  : []);

function open(status) {
  list = songsOf(status);
  tags.clear();
  $('#btTitle').textContent = status === 'limbo' ? 'Seleziona nel Limbo tramite tag' : 'Seleziona tra i pubblicati tramite tag';
  const counts = new Map();
  for (const [, own] of list) for (const tag of own) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const present = sortTags(counts.keys(), { ownGenres: false });
  $('#btTags').replaceChildren(...[...CATEGORIES.map(({ name }) => name), OTHER].flatMap((name) => {
    const own = present.filter((tag) => categoryOf(tag) === name);
    if (!own.length) return [];
    const chips = el('div', 'flex flex-wrap gap-2 mt-2');
    chips.append(...own.map((tag) => {
      const button = el('button', 'chip', `${tagLabel(tag)} · ${counts.get(tag)}`);
      button.type = 'button';
      button.dataset.tag = tag;
      return button;
    }));
    return [el('p', 'text-xs font-bold text-zinc-400 mt-4', name), chips];
  }));
  paint();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function paint() {
  for (const button of dialog.querySelectorAll('[data-tag]')) button.setAttribute('aria-pressed', tags.has(button.dataset.tag));
  for (const button of dialog.querySelectorAll('[data-match]')) button.setAttribute('aria-pressed', (button.dataset.match === 'and') === every);
  $('#btHelp').textContent = every ? 'Seleziona i brani che hanno tutti i tag scelti.' : 'Seleziona i brani che hanno almeno uno dei tag scelti.';
  const found = matching();
  const before = app.picked();
  $('#btNote').textContent = !tags.size ? 'Scegli uno o più tag.'
    : [[...tags].map(tagLabel).join(every ? ' and ' : ' or ') + '.',
      found.length ? found.map(({ title }) => title).join(', ') + '.' : 'Nessun brano corrisponde.',
      found.length && before ? `Si ${found.length === 1 ? 'aggiunge' : 'aggiungono'} alla selezione attuale (${before}).` : ''].filter(Boolean).join(' ');
  $('#btApply').disabled = !found.length;
  $('#btApply').textContent = found.length ? `Seleziona ${count(found.length)}` : 'Seleziona';
}

// songs(): i brani. shown(): quelli in elenco. picked(): quanti sono già selezionati. select(brani): li aggiunge alla selezione.
export function setupTagSelect(options) {
  app = options;
  for (const button of document.querySelectorAll('[data-by-tag]')) {
    button.addEventListener('click', () => open(button.dataset.byTag));
  }
  dialog.addEventListener('click', ({ target }) => {
    const match = target.closest('[data-match]')?.dataset.match;
    const tag = target.closest('[data-tag]')?.dataset.tag;
    if (match) every = match === 'and';
    else if (tag) tags[tags.has(tag) ? 'delete' : 'add'](tag);
    else return;
    paint();
  });
  $('#btCancel').addEventListener('click', () => dialog.close());
  $('#btApply').addEventListener('click', () => {
    app.select(matching());
    dialog.close();
  });
}
