// bulk.js — selezione di più brani nel backoffice e modifica dei loro tag tutti insieme.
// La scelta tramite tag è in bulk-select.js, la pubblicazione dei brani scelti in bulk-publish.js.
import { paintTagSelect, setupTagSelect } from './bulk-select.js';
import { languageOptions } from './lyrics.js';
import { ORDERS } from './song-order.js';
import { allTags, categoryOf, CATEGORIES, cleanTags, isFixed, mainTag, OTHER, songTags, sortTags, tagLabel } from './tags.js';
import { $, el, toast } from './ui.js';
import { addUpload, noteUpload } from './uploads.js';

const dialog = $('#bulk');
const bar = $('#bulkBar');
const picked = new Set(); // id dei brani scelti
const pending = new Set(); // id dei brani in coda: finché non hanno finito non si modificano da altre parti
let app; // { songs, drafts, busy, save, reload }: vedi setupBulk
let plan; // { add, remove, copied }: i tag scelti nella finestra; copied sono quelli aggiunti copiando un brano

export const updating = (id) => (id ? pending.has(id) : pending.size > 0);
export const bulkChanged = () => dialog.open && (plan.add.length > 0 || plan.remove.length > 0 || !!$('#bLang').value || !!$('#bNew').value.trim());

// Lingua e "Strumentale" seguono i dati del brano: da qui non si aggiungono come tag. I dialetti sì.
const isFree = (tag) => !isFixed(tag) || categoryOf(tag) === 'Dialetto';

export const hasOwnTags = (song) => (song.tags ?? []).some((tag) => tag !== mainTag(song));
export const chosen = () => app.songs().filter(({ id }) => picked.has(id));
export const count = (n) => (n === 1 ? '1 brano' : `${n} brani`);

// --- Selezione ---
// Dopo ogni ridisegno degli elenchi: un brano che non c'è più non resta selezionato.
export function paintPicks() {
  const ids = new Set(app.songs().map(({ id }) => id));
  for (const id of picked) if (!ids.has(id)) picked.delete(id);
  for (const box of document.querySelectorAll('.pick')) box.checked = picked.has(box.dataset.id);
  for (const button of document.querySelectorAll('[data-pick]')) {
    const list = pickList(button);
    const all = list.length > 0 && list.every(({ id }) => picked.has(id));
    button.disabled = !list.length;
    button.setAttribute('aria-pressed', all);
    button.textContent = `${button.dataset.pick === 'untagged' ? 'Senza tag' : 'Tutti'} (${list.length})`;
  }
  paintTagSelect();
  bar.hidden = !picked.size;
  const ready = chosen().filter(({ status }) => status === 'limbo').length;
  $('#bulkPublish').hidden = !ready;
  $('#bulkPublish').textContent = `Pubblica (${ready})`;
  const visible = new Set(app.shown().map(({ id }) => id));
  const hidden = [...picked].filter((id) => !visible.has(id)).length;
  $('#bulkN').textContent = (picked.size === 1 ? '1 selezionato' : `${picked.size} selezionati`)
    + (hidden ? ` · ${hidden} nascosti` : '');
}

const pickList = ({ dataset }) => app.shown().filter((song) =>
  song.status === dataset.list && (dataset.pick === 'all' || !hasOwnTags(song)));

// --- Finestra ---
function chip(tag, text, mode) {
  const button = el('button', 'chip', text);
  button.type = 'button';
  button.dataset.tag = tag;
  button.dataset.mode = mode;
  return button;
}

export function mustWait(list) {
  if (!app.busy() && !list.some(({ id }) => pending.has(id))) return false;
  toast('Aspetta che finisca il salvataggio in corso.');
  return true;
}

function openBulk() {
  const list = chosen();
  if (!list.length) return;
  if (mustWait(list)) return;
  plan = { add: [], remove: [], copied: [] };
  $('#bTitle').textContent = `Tag di ${count(list.length)}`;
  $('#bSongs').textContent = list.map(({ title }) => title).join(', ');
  $('#bLang').value = '';
  $('#bNew').value = '';

  const others = allTags(app.songs()).filter((tag) => categoryOf(tag) === OTHER);
  $('#bAdd').replaceChildren(...[...CATEGORIES, { name: OTHER, tags: others }].flatMap(({ name, tags }) => {
    const free = tags.filter(isFree);
    if (!free.length) return [];
    const box = el('details', 'rounded-xl border border-zinc-700 mt-2');
    const chips = el('div', 'flex flex-wrap gap-2 px-3 pt-1 pb-3');
    chips.append(...free.map((tag) => chip(tag, tagLabel(tag), 'add')));
    box.dataset.name = name;
    box.append(el('summary', 'cursor-pointer text-sm font-bold p-3', name), chips);
    return [box];
  }));

  // Prima i brani pubblicati, in ordine alfabetico.
  const sources = app.songs().filter((song) => (song.tags ?? []).some(isFree)).sort(ORDERS.az);
  $('#bFrom').replaceChildren(new Option(sources.length ? 'Nessun brano' : 'Nessun brano ha tag da copiare', ''),
    ...[['Pubblicati', 'published'], ['Limbo', 'limbo']].flatMap(([label, status]) => {
      const options = sources.filter((song) => song.status === status).map(({ id, title }) => new Option(title, id));
      if (!options.length) return [];
      const group = el('optgroup');
      group.label = label;
      group.append(...options);
      return [group];
    }));
  $('#bFrom').disabled = !sources.length;

  // Si può togliere solo ciò che i brani scelti hanno, tranne il tag che segue la lingua.
  const counts = new Map();
  for (const song of list) {
    for (const tag of song.tags ?? []) if (tag !== mainTag(song)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const present = sortTags(counts.keys(), { ownGenres: false });
  $('#bRemove').replaceChildren(...present.map((tag) => chip(tag, `${tagLabel(tag)} · ${counts.get(tag)}`, 'remove')));
  $('#bNone').hidden = present.length > 0;
  setMode('add');
  paintPlan();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function setMode(mode) {
  for (const button of dialog.querySelectorAll('[data-pane]')) button.setAttribute('aria-pressed', button.dataset.pane === mode);
  $('#bAddPane').hidden = mode !== 'add';
  $('#bRemovePane').hidden = mode !== 'remove';
}

// I tag dell'altro brano si aggiungono a quelli già scelti e si possono ritoccare.
// Cambiando brano se ne vanno quelli del precedente, non quelli scelti a mano.
function copyFrom() {
  const source = app.songs().find(({ id }) => id === $('#bFrom').value);
  const kept = plan.add.filter((tag) => !plan.copied.includes(tag));
  plan.copied = cleanTags(source?.tags ?? [], allTags(app.songs())).filter((tag) => isFree(tag) && !kept.includes(tag));
  plan.add = [...kept, ...plan.copied];
  plan.remove = plan.remove.filter((tag) => !plan.copied.includes(tag));
  setMode('add');
  paintPlan();
}

// Un tag scritto a mano vale come uno scelto con i pulsanti.
function written() {
  const tags = cleanTags($('#bNew').value, allTags(app.songs()));
  return { tags: tags.filter(isFree), fixed: tags.filter((tag) => !isFree(tag)) };
}

const request = () => ({
  add: [...new Set([...plan.add, ...written().tags])],
  remove: plan.remove,
  language: $('#bLang').value,
});

// I dati nuovi di un brano. Un brano strumentale non prende né la lingua né un dialetto.
function change(song, { add, remove, language }) {
  const next = { ...song };
  if (language && !song.is_instrumental) next.language = language;
  const tags = (song.tags ?? []).filter((tag) => !remove.includes(tag) && !(next.language !== song.language && tag === mainTag(song)));
  return { language: next.language, tags: songTags({ ...next, tags: [...tags, ...add] }, allTags(app.songs())) };
}

const differs = (song, values) =>
  values.language !== song.language || JSON.stringify(values.tags) !== JSON.stringify(songTags(song, allTags(app.songs())));

// Una bozza può avere tag suoi: senza aggiornarla, pubblicandola tornerebbero quelli di prima.
const withDraft = (song) => ({ ...song, ...app.drafts().get(song.id)?.changes });
const affected = (wanted) => chosen().filter((song) =>
  differs(song, change(song, wanted)) || differs(withDraft(song), change(withDraft(song), wanted)));

function paintPlan() {
  const wanted = request();
  for (const button of dialog.querySelectorAll('[data-tag]')) {
    button.setAttribute('aria-pressed', plan[button.dataset.mode].includes(button.dataset.tag));
  }
  for (const box of $('#bAdd').children) {
    const n = box.querySelectorAll('[aria-pressed=true]').length;
    box.firstElementChild.textContent = n ? `${box.dataset.name} · ${n}` : box.dataset.name;
  }
  const list = affected(wanted);
  const { fixed } = written();
  const relabel = wanted.language ? chosen().filter((s) => !s.is_instrumental && s.language && s.language !== wanted.language).length : 0;
  const silent = chosen().filter((s) => s.is_instrumental).length;
  const voice = wanted.language || wanted.add.some((tag) => categoryOf(tag) === 'Dialetto');
  const names = (tags) => tags.map(tagLabel).join(', ');
  $('#bSummary').replaceChildren(...[
    wanted.language && `Lingua: ${$('#bLang').selectedOptions[0].text}.`,
    wanted.add.length && `Da aggiungere: ${names(wanted.add)}.`,
    wanted.remove.length && `Da togliere: ${names(wanted.remove)}.`,
    relabel && `Attenzione: ${count(relabel)} con un’altra lingua, che verrà cambiata.`,
    voice && silent && `Lingua e dialetto non si aggiungono ai brani strumentali (${silent}).`,
    fixed.length && `${names(fixed)}: la lingua si sceglie dal menu, "Strumentale" dalla scheda del brano.`,
    bulkChanged() && !list.length && 'I brani scelti sono già così.',
  ].filter(Boolean).map((text) => el('p', 'mt-1', text)));
  $('#bApply').disabled = !list.length || fixed.length > 0;
  $('#bApply').textContent = list.length ? `Applica a ${count(list.length)}` : 'Applica';
}

// Finché un brano è in coda non si modifica da altre parti. Gli elenchi si rileggono una volta sola, alla fine.
export function enqueue({ id, title }, kind, run) {
  pending.add(id);
  picked.delete(id);
  addUpload(title, (job) => {
    pending.add(id); // anche quando si riprova
    return run(job);
  }, {
    kind,
    onEnd: async () => {
      pending.delete(id);
      if (!pending.size) await app.reload();
    },
  });
}

// Ogni brano è un'operazione della coda: la pagina resta usabile e la finestra mostra a che punto è.
function apply() {
  const wanted = request();
  const list = affected(wanted);
  const skipped = picked.size - list.length;
  for (const song of list) {
    enqueue(song, 'tag', async (job) => {
      await job.step('Aggiornamento dei tag', 0);
      await app.save(song.id, (from) => change(from, wanted), (text) => job.say(text, 0.5));
      return 'Tag aggiornati';
    });
  }
  if (skipped) noteUpload(`${count(skipped)} già a posto.`);
  picked.clear();
  dialog.close();
  paintPicks();
}

// songs() e drafts(): i dati attuali. shown(): i brani che la ricerca lascia in elenco. busy(): un altro salvataggio è in corso.
// save(id, change, say): applica le modifiche a brano, MP3 e bozza. reload(): rilegge gli elenchi.
export function setupBulk(options) {
  app = options;
  $('#bLang').append(new Option('Non cambiare', ''), ...languageOptions().map(({ code, name }) => new Option(name, code)));

  document.addEventListener('change', ({ target }) => {
    if (!target.matches('.pick')) return;
    picked[target.checked ? 'add' : 'delete'](target.dataset.id);
    paintPicks();
  });
  for (const button of document.querySelectorAll('[data-pick]')) {
    button.addEventListener('click', () => {
      const list = pickList(button);
      const all = list.every(({ id }) => picked.has(id));
      for (const { id } of list) picked[all ? 'delete' : 'add'](id);
      paintPicks();
    });
  }
  setupTagSelect({
    songs: app.songs,
    shown: app.shown,
    picked: () => picked.size,
    select(list) {
      for (const { id } of list) picked.add(id);
      paintPicks();
    },
  });
  $('#bulkOpen').addEventListener('click', openBulk);
  $('#bulkClear').addEventListener('click', () => { picked.clear(); paintPicks(); });

  dialog.addEventListener('click', ({ target }) => {
    const pane = target.closest('[data-pane]')?.dataset.pane;
    if (pane) setMode(pane);
    const button = target.closest('[data-tag]');
    if (!button) return;
    const { tag, mode } = button.dataset;
    const other = mode === 'add' ? 'remove' : 'add';
    plan[other] = plan[other].filter((t) => t !== tag);
    plan.copied = plan.copied.filter((t) => t !== tag); // toccato a mano: non segue più il brano copiato
    plan[mode] = plan[mode].includes(tag) ? plan[mode].filter((t) => t !== tag) : [...plan[mode], tag];
    paintPlan();
  });
  $('#bNew').addEventListener('input', paintPlan);
  $('#bLang').addEventListener('change', paintPlan);
  $('#bFrom').addEventListener('change', copyFrom);
  $('#bCancel').addEventListener('click', () => dialog.close());
  $('#bApply').addEventListener('click', apply);
}
