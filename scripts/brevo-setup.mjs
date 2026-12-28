// Chiamato da brevo-setup.sh. Su stdout scrive solo gli id; i messaggi vanno su stderr.
import { createInterface } from 'node:readline/promises';

const API = process.env.BREVO_API_URL ?? 'https://api.brevo.com/v3';
const LIST = 'Newsletter Azyria';
const TEMPLATE = 'Conferma iscrizione newsletter Azyria';
const say = (...a) => console.error(...a);

async function brevo(path, body) {
  const res = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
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

const html = `<!DOCTYPE html>
<html lang="it"><body style="margin:0;background:#0e0e12;font-family:Arial,Helvetica,sans-serif;color:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0e0e12"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#18181f;border-radius:16px"><tr><td style="padding:32px;color:#ffffff">
<p style="margin:0 0 8px;color:#c4a6ff;font-size:13px">AZYRIA · NOTE SINTETICHE</p>
<h1 style="margin:0 0 16px;font-size:24px">Conferma la tua iscrizione</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5">Hai chiesto di ricevere la newsletter di Azyria. Per completare l’iscrizione premi il pulsante.</p>
<p style="margin:0 0 24px"><a href="{{ params.DOIurl }}" style="display:inline-block;background:#8b5cf6;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:999px">Confermo l’iscrizione</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#b3b3bd">Se non sei stato tu, ignora questa email: senza conferma non riceverai la newsletter.</p>
</td></tr></table></td></tr></table></body></html>`;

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
    say(`Modello già presente: ${TEMPLATE}`);
  } else {
    const sender = await pickSender();
    template = await brevo('/smtp/templates', {
      templateName: TEMPLATE,
      subject: 'Conferma la tua iscrizione ad Azyria',
      sender: { name: 'Azyria', email: sender.email },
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
