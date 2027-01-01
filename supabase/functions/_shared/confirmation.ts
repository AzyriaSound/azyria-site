// Email di conferma dell'ordine. Riporta il consenso dato nel carrello: la legge chiede di confermarlo
// su un supporto che il cliente può conservare.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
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
    seller: 'Seller', help: 'For help or refunds:',
  },
  it: {
    subject: 'Il tuo ordine su Slopify the Air', thanks: 'Grazie per il tuo acquisto!', order: 'Ordine', date: 'Data', total: 'Totale',
    custom: 'Canzone su misura', instrumental: ' (strumentale)', vat: 'partita IVA',
    again: 'Per riscaricare i tuoi brani accedi con questo indirizzo email:',
    consent: 'Diritto di recesso sui file MP3. Prima di pagare hai accettato questo testo:',
    customRight: 'Canzone su misura: puoi recedere dall’acquisto entro 14 giorni scrivendo a',
    right: 'Puoi recedere dall’acquisto entro 14 giorni scrivendo a',
    seller: 'Venditore', help: 'Per assistenza o rimborsi:',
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

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function orderEmail(order: Order, language: string | undefined, site: string) {
  const lang = language === 'it' ? 'it' : 'en';
  const w = WORDS[lang];
  const locale = lang === 'it' ? 'it-IT' : 'en-GB';
  const euro = (cents: number) => (cents / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR' });
  const when = (date: string) =>
    `${new Date(date).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} UTC`;

  const items = order.order_items.map(({ kind, amount_cents, songs }) => {
    const name = kind === 'canzone' ? w.custom : `${songs?.title ?? 'MP3'}${kind === 'strumentale' ? w.instrumental : ''}`;
    return `${name}: ${euro(amount_cents ?? 0)}`;
  });
  const files = order.order_items.some((i) => isFile(i.kind));
  const custom = order.order_items.some((i) => i.kind === 'canzone');

  // Ogni blocco è un paragrafo; le righe di un blocco vanno a capo.
  const blocks = [
    [w.thanks],
    [`${w.order}: ${order.id}`, `${w.date}: ${when(order.created_at)}`],
    [...items, `${w.total}: ${euro(order.amount_cents)}`],
  ];
  if (files) blocks.push([w.again, `${site}/account.html`]);
  if (files && order.withdrawal_consent_text) {
    blocks.push([w.consent, `“${order.withdrawal_consent_text}”`, when(order.withdrawal_consent_at!)]);
    if (custom) blocks.push([`${w.customRight} ${CONTACT}.`]);
  } else blocks.push([`${w.right} ${CONTACT}.`]);
  blocks.push([`${w.seller}: ${SELLER}, ${w.vat} BG206869207`, `${w.help} ${CONTACT}`]);

  return {
    subject: w.subject,
    textContent: blocks.map((lines) => lines.join('\n')).join('\n\n'),
    htmlContent: `<html lang="${lang}"><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222">${
      blocks.map((lines) => `<p>${lines.map(escape).join('<br>')}</p>`).join('')
    }</body></html>`,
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
