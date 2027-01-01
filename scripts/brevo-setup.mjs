// Chiamato da brevo-setup.sh. Su stdout scrive solo gli id; i messaggi vanno su stderr.
import { createInterface } from 'node:readline/promises';
import { button, layout, line, note, paragraph, title } from '../supabase/functions/_shared/email.mjs';

const API = process.env.BREVO_API_URL ?? 'https://api.brevo.com/v3';
const LIST = 'Newsletter Azyria';
const TEMPLATE = 'Conferma iscrizione newsletter Azyria';
const SENDER = 'KIKI – Slopify the Air';
const say = (...a) => console.error(...a);

async function brevo(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(API + path, {
    method,
    headers: { 'api-key': process.env.BREVO_API_KEY.trim(), accept: 'application/json', 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Brevo ha risposto ${res.status}: ${data.message ?? 'nessun dettaglio'}`);
  return data;
}

async function all(path, key) {
  const found = [];
  for (;;) {
    const page = (await brevo(`${path}?limit=50&offset=${found.length}`))[key] ?? [];
    found.push(...page);
    if (page.length < 50) return found;
  }
}

async function pickSender() {
  const senders = ((await brevo('/senders')).senders ?? []).filter((s) => s.active);
  if (!senders.length) throw new Error('In Brevo non c’è nessun mittente verificato: aggiungine uno e rilancia il comando.');
  if (senders.length === 1) return senders[0];
  senders.forEach((s, i) => say(`${i + 1}) ${s.name} <${s.email}>`));
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const chosen = senders[Number(await rl.question('Numero del mittente da usare: ')) - 1];
  rl.close();
  if (!chosen) throw new Error('Scelta non valida.');
  return chosen;
}

// Il modello è uno solo per tutte le lingue del sito: prima l'italiano, poi l'inglese.
const SUBJECT = 'Conferma la tua iscrizione · Confirm your subscription';
const html = layout({
  lang: 'it', subject: SUBJECT, site: 'https://slopifytheair.com',
  preview: 'Manca solo un clic · Just one click to go',
  body: [
    title('Conferma la tua iscrizione'),
    paragraph('Hai chiesto di ricevere la newsletter di Azyria. Per completare l’iscrizione premi il pulsante.'),
    button('{{ params.DOIurl }}', 'Confermo l’iscrizione'),
    note('Se non sei stato tu, ignora questa email: senza conferma non riceverai la newsletter.'),
    line,
    `<div lang="en">${title('Confirm your subscription')}${
      paragraph('You asked to receive Azyria’s newsletter. To complete your subscription, press the button.')
    }${button('{{ params.DOIurl }}', 'Confirm my subscription')}${
      note('If it wasn’t you, ignore this email: without confirmation you won’t receive the newsletter.')}</div>`,
  ].join(''),
});

// "--html" mostra soltanto il modello, per guardarlo o copiarlo in Brevo.
if (process.argv.includes('--html')) {
  console.log(html);
  process.exit();
}

try {
  let list = (await all('/contacts/lists', 'lists')).find((l) => l.name === LIST);
  if (list) say(`Lista già presente: ${LIST}`);
  else {
    const folder = (await all('/contacts/folders', 'folders'))[0] ?? await brevo('/contacts/folders', { name: 'Azyria' });
    list = await brevo('/contacts/lists', { name: LIST, folderId: folder.id });
    say(`Lista creata: ${LIST}`);
  }

  let template = (await all('/smtp/templates', 'templates')).find((t) => t.name === TEMPLATE);
  if (template) {
    if (!template.isActive) throw new Error(`Il modello "${TEMPLATE}" esiste ma non è attivo: attivalo in Brevo e rilancia.`);
    await brevo(`/smtp/templates/${template.id}`, {
      subject: SUBJECT, sender: { name: SENDER, email: template.sender.email }, htmlContent: html,
    }, 'PUT');
    say(`Modello aggiornato: ${TEMPLATE}`);
  } else {
    const sender = await pickSender();
    template = await brevo('/smtp/templates', {
      templateName: TEMPLATE,
      subject: SUBJECT,
      sender: { name: SENDER, email: sender.email },
      htmlContent: html,
      tag: 'optin',
      isActive: true,
    });
    say(`Modello creato, mittente ${sender.email}`);
  }
  console.log(`BREVO_LIST_ID=${list.id}\nBREVO_DOI_TEMPLATE_ID=${template.id}`);
} catch (err) {
  say(err.message);
  process.exit(1);
}
