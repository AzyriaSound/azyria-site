// bulk-publish.js — pubblicazione di più brani del Limbo, nell'ordine scelto
import { chosen, count, enqueue, hasOwnTags, mustWait, paintPicks } from './bulk.js';
import { ORDERS } from './song-order.js';
import { $, el } from './ui.js';

const dialog = $('#pub');
const list = $('#pbList');
let app; // { order, problem, publish }: vedi setupBulkPublish
let fresh = []; // brani mai usciti, dal primo all'ultimo del catalogo
let back = []; // brani già usciti in passato: riprendono la loro data

export const publishOrderChanged = () => dialog.open && $('#pbSort').value === 'hand';

function open() {
  const limbo = chosen().filter(({ status }) => status === 'limbo');
  if (!limbo.length || mustWait(limbo)) return;
  const blocked = limbo.map((song) => [song, app.problem(song)]).filter(([, problem]) => problem);
  const ready = limbo.filter((song) => !app.problem(song));
  fresh = ready.filter((song) => !song.published_at);
  back = ready.filter((song) => song.published_at);

  $('#pbTitle').textContent = ready.length ? `Pubblicare ${count(ready.length)}?` : 'Nessun brano da pubblicare';
  const reasons = new Map();
  for (const [{ title }, problem] of blocked) reasons.set(problem, [...(reasons.get(problem) ?? []), title]);
  $('#pbBlocked').hidden = !blocked.length;
  $('#pbBlocked').replaceChildren(
    el('p', 'font-bold', `${count(blocked.length)} non si ${blocked.length === 1 ? 'può' : 'possono'} ancora pubblicare. Per la lingua puoi usare "Modifica i tag" su più brani insieme.`),
    ...[...reasons].map(([problem, titles]) => el('p', 'mt-1 max-h-20 overflow-y-auto', `${problem} ${titles.join(', ')}`)),
  );
  $('#pbOrder').hidden = !fresh.length;
  $('#pbBack').hidden = !back.length;
  $('#pbBack').textContent = `Già usciti in passato, tornano al posto che avevano nel catalogo: ${back.map(({ title }) => title).join(', ')}.`;
  const bare = ready.filter((song) => !hasOwnTags(song)).length;
  $('#pbNote').textContent = ready.length
    ? `Saranno subito visibili e in vendita sul sito.${bare ? ` Senza tag: ${count(bare)}.` : ''}` : '';
  $('#pbApply').hidden = !ready.length;
  $('#pbApply').textContent = `Pubblica ${count(ready.length)}`;
  $('#pbSort').value = app.order();
  sort();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function sort() {
  const order = ORDERS[$('#pbSort').value];
  if (order) fresh.sort(order);
  list.replaceChildren(...fresh.map(row));
  number();
}

function row(song) {
  const li = el('li', 'pub-row');
  li.dataset.id = song.id;
  const handle = el('button', 'pub-handle', '⠿');
  handle.type = 'button';
  handle.setAttribute('aria-label', `Sposta ${song.title}: trascina, oppure usa le frecce su e giù`);
  const place = el('input', 'fld');
  Object.assign(place, { type: 'number', min: 1, max: fresh.length });
  place.setAttribute('aria-label', `Posizione di ${song.title}`);
  li.append(handle, place, el('span', 'text-sm font-bold break-words', song.title));
  return li;
}

const number = () => [...list.children].forEach((li, i) => { li.querySelector('input').value = i + 1; });

// L'ordine vero è quello delle righe: dopo ogni spostamento si rilegge da lì.
function moved() {
  const byId = new Map(fresh.map((song) => [song.id, song]));
  fresh = [...list.children].map((li) => byId.get(li.dataset.id));
  $('#pbSort').value = 'hand';
  number();
}

function moveTo(li, index) {
  const others = [...list.children].filter((other) => other !== li);
  list.insertBefore(li, others[Math.max(0, Math.min(others.length, index))] ?? null);
  moved();
}

// Trascinamento, con il dito o con il mouse. Vicino ai bordi la finestra scorre da sola.
function drag(e) {
  const handle = e.target.closest('.pub-handle');
  if (!handle || e.button) return;
  e.preventDefault();
  const li = handle.closest('li');
  let y = e.clientY;
  let frame;
  let changed = false;
  li.classList.add('dragging');
  const follow = () => {
    const box = dialog.getBoundingClientRect();
    if (y < box.top + 60) dialog.scrollTop -= 12;
    else if (y > box.bottom - 170) dialog.scrollTop += 12;
    const next = [...list.children].find((other) => {
      const { top, height } = other.getBoundingClientRect();
      return other !== li && y < top + height / 2;
    }) ?? null;
    const after = li.nextElementSibling;
    if (next !== after) {
      list.insertBefore(li, next);
      changed = true;
    }
    frame = requestAnimationFrame(follow);
  };
  const move = (event) => { if (event.pointerId === e.pointerId) y = event.clientY; };
  const stop = (event) => {
    if (event.pointerId !== e.pointerId) return;
    cancelAnimationFrame(frame);
    for (const name of ['pointerup', 'pointercancel']) window.removeEventListener(name, stop);
    window.removeEventListener('pointermove', move);
    li.classList.remove('dragging');
    if (changed) moved();
  };
  window.addEventListener('pointermove', move);
  for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, stop);
  frame = requestAnimationFrame(follow);
}

// Le date si decidono ora, un millesimo di secondo l'una dall'altra: una pausa, un errore o un
// nuovo tentativo non cambiano l'ordine. Si parte dall'ultimo, così il primo esce per ultimo.
function publish() {
  const now = Date.now();
  const plan = [
    ...back.map((song) => [song]),
    ...fresh.map((song, i) => [song, new Date(now - i).toISOString()]).reverse(),
  ];
  for (const [song, date] of plan) {
    enqueue(song, 'publish', async (job) => {
      await job.step('Pubblicazione', 0);
      return await app.publish(song.id, date, (text) => job.say(text, 0.5)) ? 'Pubblicato' : 'Era già pubblicato';
    });
  }
  dialog.close();
  paintPicks();
}

// order(): ordine scelto negli elenchi. problem(song): perché non si può pubblicare, o ''.
// publish(id, date, say): pubblica il brano; false se era già uscito.
export function setupBulkPublish(options) {
  app = options;
  $('#bulkPublish').addEventListener('click', open);
  $('#pbSort').addEventListener('change', sort);
  $('#pbCancel').addEventListener('click', () => dialog.close());
  $('#pbApply').addEventListener('click', publish);
  list.addEventListener('pointerdown', drag);
  list.addEventListener('change', ({ target }) => {
    const li = target.closest('li');
    if (Number.isInteger(target.valueAsNumber)) moveTo(li, target.valueAsNumber - 1);
    else number();
    target.focus();
  });
  list.addEventListener('keydown', (e) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step || !e.target.matches('.pub-handle')) return;
    e.preventDefault();
    const li = e.target.closest('li');
    moveTo(li, [...list.children].indexOf(li) + step);
    e.target.focus();
  });
}
