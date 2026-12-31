// uploads.js — la coda dei caricamenti e la sua finestra: avanzamento, pausa, ripresa e annullamento.
// Ridurre la finestra cambia solo ciò che si vede: la coda va avanti comunque.
import { ask } from './ask.js';
import { $, el } from './ui.js';

const box = $('#uploads');
const list = $('#uList');
const jobs = []; // { name, run, state, text, progress, control, row }
let running = false;
let paused = false;
let pause = new AbortController(); // interrompe il trasferimento in corso quando si mette in pausa
let wake = null; // fa ripartire chi aspetta la fine della pausa

const OPEN = ['waiting', 'running'];
const open = () => jobs.filter((job) => OPEN.includes(job.state));
export const uploading = () => open().length > 0;

export class Cancelled extends Error {}

// --- Trasferimenti ---
// XMLHttpRequest, perché fetch non dice quanti byte sono già partiti.
function transfer({ method = 'GET', url, headers = {}, body, responseType = '' }, signals, onProgress) {
  return new Promise((done, fail) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    request.responseType = responseType;
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    const stop = () => request.abort();
    for (const signal of signals) signal.addEventListener('abort', stop);
    (body ? request.upload : request).onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    request.onload = () => done(request);
    request.onerror = () => fail(new Error('connessione interrotta'));
    request.onabort = () => fail(new Error('interrotto'));
    request.onloadend = () => { for (const signal of signals) signal.removeEventListener('abort', stop); };
    if (signals.some((signal) => signal.aborted)) stop(), fail(new Error('interrotto'));
    else request.send(body);
  });
}

// Ciò che un brano può fare mentre è in coda.
function tools(job) {
  const check = async () => {
    while (paused && !job.control.signal.aborted) {
      await new Promise((done) => { wake = done; });
    }
    if (job.control.signal.aborted) throw new Cancelled('Annullato');
  };
  const show = (text, progress) => {
    job.text = text;
    if (progress !== undefined) job.progress = progress;
    paint(job);
  };
  return {
    // Da chiamare tra un passaggio e l'altro: aspetta se c'è la pausa, esce se è stato annullato.
    async step(text, progress) {
      await check();
      show(text, progress);
    },
    // Solo il testo, senza fermarsi: per i passaggi che non si possono interrompere.
    say: show,
    // options è una funzione, così dopo una pausa lunga l'accesso si rinnova. Un trasferimento in pausa riparte da capo.
    async send(options, text, from, to) {
      for (;;) {
        await check();
        show(text, from);
        const { signal } = pause;
        try {
          return await transfer(await options(), [job.control.signal, signal], (part) => show(text, from + part * (to - from)));
        } catch (err) {
          if (job.control.signal.aborted) throw new Cancelled('Annullato');
          if (!signal.aborted) throw err;
        }
      }
    },
  };
}

// --- Coda: un brano alla volta ---
// kind: 'upload' oppure 'tag', 'publish' e 'download', che lavorano su brani già nel backoffice. Vedi KINDS.
export function addUpload(name, run, { onEnd, kind = 'upload' } = {}) {
  const job = { name, run, onEnd, kind, state: 'waiting', text: 'In attesa', progress: 0, control: new AbortController() };
  if (!uploading()) clearEnded();
  job.row = jobRow(job);
  jobs.push(job);
  list.append(job.row);
  box.hidden = false;
  paint(job);
  work();
}

function clearEnded() {
  for (const job of jobs.splice(0)) job.row.remove();
  $('#uNote').textContent = '';
}

export function noteUpload(text) {
  $('#uNote').textContent = [$('#uNote').textContent, text].filter(Boolean).join(' ');
}

async function work() {
  if (running) return;
  running = true;
  // Chi tiene un "lock" non viene sospeso da Chrome quando risparmia energia.
  let release;
  navigator.locks?.request('caricamento-brani', { mode: 'shared' }, () => new Promise((done) => { release = done; }))
    .catch((err) => console.warn('Lock non disponibile:', err));

  for (let job; (job = jobs.find(({ state }) => state === 'waiting'));) {
    job.state = 'running';
    paint(job);
    try {
      job.text = await job.run(tools(job)) || 'Caricato in Limbo';
      job.state = 'done';
      job.progress = 1;
    } catch (err) {
      job.state = err instanceof Cancelled ? 'cancelled' : 'failed';
      job.text = err instanceof Cancelled ? 'Annullato' : `Non riuscito: ${err.message}`;
      if (job.state === 'failed') console.error(err);
    }
    paint(job);
    await job.onEnd?.(job.state);
  }

  release?.();
  running = false;
  setPaused(false);
}

function setPaused(value) {
  if (paused === value) return;
  paused = value;
  if (paused) {
    pause.abort();
  } else {
    pause = new AbortController();
    wake?.();
    wake = null;
  }
  for (const job of jobs) paint(job);
}

function cancelJob(job) {
  if (!OPEN.includes(job.state)) return;
  job.control.abort();
  if (job.state === 'waiting') {
    job.state = 'cancelled';
    job.text = 'Annullato';
    job.onEnd?.('cancelled');
  }
  paint(job);
  wake?.(); // anche in pausa si può annullare
  wake = null;
}

export function cancelUploads() {
  for (const job of open()) cancelJob(job);
}

// Le operazioni con "whole", una volta iniziate su un brano, si portano a termine.
const KINDS = {
  upload: { title: 'Caricamento', ended: 'terminato', cancel: 'Annulla il caricamento' },
  tag: {
    title: 'Modifica dei tag', ended: 'terminata', cancel: 'Annulla la modifica', whole: true,
    ask: 'la modifica dei tag', note: 'I brani già aggiornati restano così, e quello in corso può finire. Gli altri tengono i tag di prima.',
    done: 'Modifica dei tag annullata.',
  },
  publish: {
    title: 'Pubblicazione', ended: 'terminata', cancel: 'Annulla la pubblicazione', whole: true,
    ask: 'la pubblicazione', note: 'I brani già pubblicati restano sul sito, e quello in corso può finire. Gli altri restano nel Limbo.',
    done: 'Pubblicazione annullata.',
  },
  download: {
    title: 'Download', ended: 'terminato', cancel: 'Annulla il download',
    ask: 'il download', note: 'Lo ZIP non verrà salvato: per averlo dovrai ricominciare.',
    done: 'Download annullato.',
  },
};
const MIXED = { title: 'Operazioni', ended: 'terminate', cancel: 'Annulla tutto', ask: 'le operazioni', note: 'Ciò che è già finito resta così, e il brano in corso può finire.', done: 'Operazioni annullate.' };
const kindOf = (list) => (list.every(({ kind }) => kind === list[0]?.kind) ? KINDS[list[0]?.kind ?? 'upload'] : MIXED);

// Mentre si decide, i caricamenti vanno avanti.
function askCancel(asked) {
  const one = asked.length === 1 && asked[0];
  const kind = kindOf(asked);
  if (kind.ask) {
    ask({
      title: one ? `Annullare ${kind.ask} di "${one.name}"?` : `Annullare ${kind.ask} di ${asked.length} brani?`,
      text: kind.note,
      button: kind.cancel,
      cancel: 'Continua',
      run: () => {
        asked.forEach(cancelJob);
        return kind.done;
      },
    });
    return;
  }
  ask({
    title: one ? `Annullare il caricamento di "${one.name}"?` : `Annullare il caricamento di ${asked.length} brani?`,
    text: one
      ? 'Il brano non arriverà nel Limbo. Per averlo dovrai caricarlo di nuovo.'
      : 'I brani già caricati restano nel Limbo. Gli altri dovrai caricarli di nuovo.',
    button: one ? 'Annulla il caricamento' : 'Annulla i caricamenti',
    cancel: 'Continua a caricare',
    run: () => {
      const left = asked.filter((job) => OPEN.includes(job.state));
      if (!left.length) throw new Error('Troppo tardi: il caricamento è già finito.');
      left.forEach(cancelJob);
      return left.length === 1 ? `Caricamento di "${left[0].name}" annullato.` : `${left.length} caricamenti annullati.`;
    },
  });
}

function retry(job) {
  Object.assign(job, { state: 'waiting', text: 'In attesa', progress: 0, control: new AbortController() });
  paint(job);
  work();
}

// --- Finestra ---
function jobRow(job) {
  const row = el('li', 'py-3 border-b border-zinc-800');
  const line = el('div', 'flex items-center gap-2');
  const action = el('button', 'chip shrink-0');
  action.type = 'button';
  action.addEventListener('click', () => (job.state === 'failed' ? retry(job) : askCancel([job])));
  line.append(el('p', 'font-bold truncate flex-1 min-w-0', job.name), action);
  const bar = el('progress', 'upload-bar');
  bar.max = 1;
  bar.setAttribute('aria-label', `Avanzamento di ${job.name}`);
  row.append(line, el('p', 'text-xs text-zinc-400 mt-1 break-words'), bar);
  return row;
}

function paint(job) {
  const [line, text, bar] = job.row.children;
  const action = line.lastElementChild;
  const failed = job.state === 'failed';
  action.hidden = !failed && (KINDS[job.kind].whole ? job.state !== 'waiting' : !OPEN.includes(job.state));
  action.textContent = failed ? 'Riprova' : '×';
  action.setAttribute('aria-label', `${failed ? 'Riprova' : 'Annulla'}: ${job.name}`);
  text.textContent = paused && job.state === 'running' ? `In pausa · ${job.text}` : job.text;
  text.classList.toggle('text-red-300', failed);
  bar.value = job.progress;
  bar.hidden = !OPEN.includes(job.state);
  paintTotal();
}

function paintTotal() {
  const counted = jobs.filter(({ state }) => state !== 'cancelled');
  const done = counted.filter(({ state }) => state === 'done').length;
  const failed = counted.filter(({ state }) => state === 'failed').length;
  const active = uploading();
  const total = counted.reduce((sum, { state, progress }) => sum + (state === 'failed' ? 1 : progress), 0) / (counted.length || 1);
  const kind = kindOf(jobs);
  $('#uTitle').textContent = `${kind.title} ${active ? (paused ? 'in pausa' : 'in corso') : kind.ended}`;
  $('#uCancel').textContent = kind.cancel;
  $('#uCount').textContent = [`${done} di ${counted.length} completati`, active && `${Math.round(total * 100)}%`,
    failed && `${failed} non riusciti`].filter(Boolean).join(' · ');
  $('#uTotal').value = total;
  $('#uTotal').hidden = $('#uActions').hidden = !active;
  $('#uPause').textContent = paused ? 'Riprendi' : 'Metti in pausa';
  $('#uClose').hidden = active;
}

function setMinimized(value) {
  $('#uBody').hidden = value;
  $('#uMin').textContent = value ? '▴' : '▾';
  $('#uMin').setAttribute('aria-expanded', !value);
  $('#uMin').setAttribute('aria-label', value ? 'Riapri la finestra dei caricamenti' : 'Riduci la finestra dei caricamenti');
}

$('#uHead').addEventListener('click', (e) => {
  if (!e.target.closest('#uClose')) setMinimized(!$('#uBody').hidden);
});
$('#uClose').addEventListener('click', () => { box.hidden = true; clearEnded(); });
$('#uPause').addEventListener('click', () => setPaused(!paused));
$('#uCancel').addEventListener('click', () => {
  askCancel(open());
});
setMinimized(false);

// La finestra sta sempre sopra la barra del player, che cambia altezza.
const player = document.querySelector('.player');
if (player) new ResizeObserver(() => { box.style.bottom = `${player.offsetHeight + 8}px`; }).observe(player);
