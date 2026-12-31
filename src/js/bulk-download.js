// bulk-download.js — download di più brani in un unico ZIP
import { chosen, count } from './bulk.js';
import { $, el } from './ui.js';
import { addUpload } from './uploads.js';
import { crc32, MAX_ZIP, zip } from './zip.js';

const dialog = $('#down');
let app; // { files, fresh, name, save }: vedi setupBulkDownload
let songs = [];

const wanted = () => [...dialog.querySelectorAll('input:checked')].map(({ value }) => value);

function open() {
  songs = chosen();
  if (!songs.length) return;
  $('#dwTitle').textContent = `Scarica ${count(songs.length)}`;
  // Le stesse voci della finestra File. Gli strumentali ne hanno meno: vanno dopo, così l'ordine resta quello.
  const kinds = new Map();
  for (const song of [...songs].sort((a, b) => a.is_instrumental - b.is_instrumental)) {
    for (const { label, get } of app.files(song)) kinds.set(label, (kinds.get(label) ?? 0) + (get ? 1 : 0));
  }
  $('#dwKinds').replaceChildren(...[...kinds].map(([label, n], i) => {
    const row = el('label', 'flex items-center gap-3 py-2 cursor-pointer has-[:disabled]:opacity-50');
    const box = el('input', 'w-5 h-5');
    Object.assign(box, { type: 'checkbox', value: label, checked: i === 0 && n > 0, disabled: !n });
    row.append(box, el('span', '', `${label} · ${n}`));
    return row;
  }));
  paint();
  dialog.showModal();
}

const paint = () => { $('#dwApply').disabled = !wanted().length; };

// Un file che non c'è più non deve impedire di scaricare gli altri; la connessione caduta invece ferma tutto.
const isMissing = (err) => Number(err.statusCode) === 404 || /not found/i.test(err.message);

function start() {
  const labels = wanted();
  const list = songs;
  const name = list.length === 1 ? `${app.name(list[0].title)}.zip` : `KIKI - ${count(list.length)}.zip`;
  const ready = new Map(); // id del brano: i suoi file. Resta tra un tentativo e l'altro: "Riprova" continua da qui.
  const missing = new Set();
  let size = 0;
  dialog.close();
  addUpload(name, async (job) => {
    for (const [i, { id, title }] of list.entries()) {
      if (ready.has(id)) continue;
      const doing = `${i + 1} di ${list.length} · ${title}${size ? ` · ${megabytes(size)}` : ''}`;
      await job.step(doing, i / list.length);
      const song = await app.fresh(id); // può essere cambiato mentre aspettava
      const files = [];
      if (!song) missing.add(title);
      const chosenFiles = song ? app.files(song).filter(({ label, get }) => get && labels.includes(label)) : [];
      for (const [n, file] of chosenFiles.entries()) {
        await job.step(doing, (i + n / chosenFiles.length) / list.length);
        try {
          const blob = await file.get();
          files.push({ name: file.name, blob, crc: await crc32(blob) });
        } catch (err) {
          if (!isMissing(err)) throw err;
          console.warn('File non trovato:', file.name, err);
          missing.add(file.name);
        }
      }
      size += files.reduce((sum, { blob }) => sum + blob.size, 0);
      if (size > MAX_ZIP) throw new Error('i file scelti sono troppi per un solo ZIP: scarica meno brani alla volta.');
      ready.set(id, song ? { stem: app.name(song.title), files } : { stem: '', files });
    }
    await job.step('Preparazione dello ZIP', 0.99);
    const all = unique([...ready.values()]);
    if (!all.length) throw new Error('nessun file trovato.');
    app.save(zip(all), name);
    return `ZIP pronto, lo trovi nei download · ${megabytes(size)}${missing.size ? `. Non trovati: ${[...missing].join(', ')}` : ''}`;
  }, { kind: 'download' });
}

const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

// Due brani con lo stesso titolo: i file del secondo diventano "Titolo (2).mp3", "Titolo (2).jpg"...
// Maiuscole e minuscole non bastano a distinguerli: su Windows e Mac sarebbero lo stesso file.
function unique(groups) {
  const used = new Set();
  return groups.flatMap(({ stem, files }) => {
    let names;
    for (let n = 1; !names || names.some((name) => used.has(name.toLowerCase())); n++) {
      names = files.map(({ name }) => (n === 1 ? name : `${stem} (${n})${name.slice(stem.length)}`));
    }
    for (const name of names) used.add(name.toLowerCase());
    return files.map((file, i) => ({ ...file, name: names[i] }));
  });
}

// files(song): i file di un brano, come nella finestra File. fresh(id): i suoi dati attuali, null se non c'è più.
// name(titolo): il titolo come nome di file. save(blob, nome): fa partire il download.
export function setupBulkDownload(options) {
  app = options;
  $('#bulkDown').addEventListener('click', open);
  $('#dwKinds').addEventListener('change', paint);
  $('#dwCancel').addEventListener('click', () => dialog.close());
  $('#dwApply').addEventListener('click', start);
}
