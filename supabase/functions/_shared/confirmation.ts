// Email di conferma dell'ordine. Riporta il consenso dato nel carrello: la legge chiede di confermarlo
// su un supporto che il cliente può conservare.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
import { escape, layout, line, link, note, paragraph, title } from './email.mjs';
import { isFile } from './items.ts';

const SELLER = 'ECOTECH LAB LTD, via Ivan Dimitrov-Kuklata 15, 1574 Sofia, Bulgaria';
const CONTACT = 'info@ecotechlab.eu';

const WORDS = {
  en: {
    subject: 'Your order on Slopify the Air', thanks: 'Thank you for your purchase!', order: 'Order', date: 'Date', total: 'Total',
    custom: 'Custom song', instrumental: ' (instrumental)', vat: 'VAT number',
    again: 'To download your songs again, sign in with this email address:',
    consent: 'Right of withdrawal for the MP3 files. Before paying, you accepted this text:',
    customRight: 'Custom song: you can withdraw from the purchase within 14 days by writing to',
    right: 'You can withdraw from the purchase within 14 days by writing to',
    seller: 'Seller', help: 'For help or refunds:', mySongs: 'My songs', terms: 'Terms of sale:',
  },
  it: {
    subject: 'Il tuo ordine su Slopify the Air', thanks: 'Grazie per il tuo acquisto!', order: 'Ordine', date: 'Data', total: 'Totale',
    custom: 'Canzone su misura', instrumental: ' (strumentale)', vat: 'partita IVA',
    again: 'Per riscaricare i tuoi brani accedi con questo indirizzo email:',
    consent: 'Diritto di recesso sui file MP3. Prima di pagare hai accettato questo testo:',
    customRight: 'Canzone su misura: puoi recedere dall’acquisto entro 14 giorni scrivendo a',
    right: 'Puoi recedere dall’acquisto entro 14 giorni scrivendo a',
    seller: 'Venditore', help: 'Per assistenza o rimborsi:', mySongs: 'I miei brani', terms: 'Condizioni di vendita:',
  },
};

export type Order = {
  id: string;
  created_at: string;
  amount_cents: number;
  withdrawal_consent_text: string | null;
  withdrawal_consent_at: string | null;
  order_items: { kind: string; amount_cents: number | null; songs: { title: string } | null }[];
};

export function orderEmail(order: Order, language: string | undefined, site: string) {
  const lang = language === 'it' ? 'it' : 'en';
  const w = WORDS[lang];
  const locale = lang === 'it' ? 'it-IT' : 'en-GB';
  const euro = (cents: number) => (cents / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR' });
  const when = (date: string) =>
    `${new Date(date).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} UTC`;

  const items = order.order_items.map(({ kind, amount_cents, songs }) => ({
    name: kind === 'canzone' ? w.custom : `${songs?.title ?? 'MP3'}${kind === 'strumentale' ? w.instrumental : ''}`,
    price: euro(amount_cents ?? 0),
  }));
  const files = order.order_items.some((i) => isFile(i.kind));
  const custom = order.order_items.some((i) => i.kind === 'canzone');
  const total = euro(order.amount_cents);
  const account = `${site}/account.html`;
  const terms = `${site}/terms.html`;

  // Le informazioni di legge: ogni blocco è un paragrafo, le sue righe vanno a capo.
  const legal: string[][] = [];
  if (files && order.withdrawal_consent_text) {
    legal.push([w.consent, `“${order.withdrawal_consent_text}”`, when(order.withdrawal_consent_at!)]);
    if (custom) legal.push([`${w.customRight} ${CONTACT}.`]);
  } else legal.push([`${w.right} ${CONTACT}.`]);
  const seller = [`${w.seller}: ${SELLER}, ${w.vat} BG206869207`, `${w.help} ${CONTACT}`];
  const about = [`${w.order}: ${order.id}`, `${w.date}: ${when(order.created_at)}`];

  const text = [
    [w.thanks], about,
    [...items.map((i) => `${i.name}: ${i.price}`), `${w.total}: ${total}`],
    ...(files ? [[w.again, account]] : []),
    ...legal, [w.terms, terms], seller,
  ];

  const lines = (block: string[]) => block.map(escape).join('<br>');
  const row = (name: string, price: string, style: string) =>
    `<tr><td style="padding:8px 12px 8px 0;${style}">${escape(name)}</td><td align="right" style="padding:8px 0;white-space:nowrap;${style}">${escape(price)}</td></tr>`;
  const font = "font-family:Poppins,'Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.5";
  const body = [
    title(escape(w.thanks)),
    note(lines(about)),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${
      items.map((i) => row(i.name, i.price, `${font};color:#ffffff;border-bottom:1px solid #3a3157`)).join('')
    }${row(w.total, total, `${font};font-weight:700;color:#ffd92e`)}</table>`,
    files ? paragraph(`${escape(w.again)} ${link(account, w.mySongs)}`) : '',
    line,
    ...legal.map((block) => note(lines(block))),
    note(`${escape(w.terms)} ${link(terms, escape(terms.replace(/^https?:\/\//, '')))}`),
    note(lines(seller)),
  ].join('');

  return {
    subject: w.subject,
    textContent: text.map((block) => block.join('\n')).join('\n\n'),
    htmlContent: layout({ lang, subject: w.subject, preview: `${w.total}: ${total}`, site, body }),
  };
}

// Invia la conferma una volta sola per ordine. Dà errore solo se ha senso riprovare.
export async function confirmOrder(db: SupabaseClient, sessionId: string, language?: string) {
  const key = Deno.env.get('BREVO_API_KEY');
  const template = Number(Deno.env.get('BREVO_DOI_TEMPLATE_ID'));
  const site = Deno.env.get('SITE_URL')?.replace(/\/+$/, '');
  if (!key || !template || !site) {
    console.error('Conferma dell’ordine non inviata: Brevo non configurato');
    return;
  }

  // Chi segna l'ordine per primo invia l'email: due eventi insieme non ne mandano due.
  const { data: order, error } = await db.from('orders')
    .update({ confirmation_sent_at: new Date().toISOString() })
    .eq('stripe_session_id', sessionId).is('confirmation_sent_at', null).not('email', 'is', null)
    .select('id, email, created_at, amount_cents, withdrawal_consent_text, withdrawal_consent_at, order_items(kind, amount_cents, songs(title))')
    .maybeSingle();
  if (error) throw error;
  if (!order) return;

  const api = Deno.env.get('BREVO_API_URL') ?? 'https://api.brevo.com/v3';
  const headers = { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' };
  let status = 0;
  try {
    // Lo stesso mittente dell'email di iscrizione, già verificato su Brevo.
    const found = await fetch(`${api}/smtp/templates/${template}`, { headers });
    status = found.status;
    if (!found.ok) throw new Error(`Brevo (mittente) ha risposto ${status}`);
    const { sender } = await found.json();
    const res = await fetch(`${api}/smtp/email`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: order.email }],
        replyTo: { email: CONTACT },
        ...orderEmail(order as unknown as Order, language, site),
      }),
    });
    status = res.status;
    if (!res.ok) throw new Error(`Brevo ha risposto ${status}`);
    await res.body?.cancel();
  } catch (err) {
    await db.from('orders').update({ confirmation_sent_at: null }).eq('id', order.id);
    // Un indirizzo rifiutato resta rifiutato: Stripe non deve ripetere l'evento per giorni.
    if (status === 400) {
      console.error(`Conferma dell’ordine ${order.id} rifiutata da Brevo`);
      return;
    }
    throw err;
  }
}
