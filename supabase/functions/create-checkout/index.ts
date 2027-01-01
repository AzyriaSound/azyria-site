import Stripe from 'npm:stripe@14.25.0';
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { CONSENT_VERSION, consentMetadata } from '../_shared/consent.ts';
import { getCustomer, paidItems } from '../_shared/customer.ts';
import { FILES, isFile, MAX_ITEMS, type PaidItem, parseItems, priceId, toMetadata } from '../_shared/items.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }

  const items = parseItems(body?.items);
  if (!items) return json({ error: `Carrello non valido (massimo ${MAX_ITEMS} prodotti)` }, 400);

  // Senza questo consenso chi compra potrebbe recedere anche dopo aver scaricato l'MP3.
  const files = items.some((i) => isFile(i.kind));
  if (files && body.consent !== CONSENT_VERSION) {
    return json({ error: 'Per acquistare gli MP3 ricarica la pagina e spunta nel carrello la casella sul diritto di recesso' }, 400);
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // Si incassa solo per brani pubblicati che hanno davvero il file da consegnare.
    const songIds = [...new Set(items.flatMap((i) => i.songId ?? []))];
    const { data: songs, error } = songIds.length
      ? await supabase.from('songs')
        .select('id, title, master_path, instrumental_path')
        .in('id', songIds).eq('status', 'published')
      : { data: [], error: null };
    if (error) throw error;

    const songOf = (id: string | null) => songs!.find((s) => s.id === id);
    const missing = items.filter((i) => isFile(i.kind) && !songOf(i.songId)?.[FILES[i.kind].column]);
    if (missing.length) {
      return json({ error: 'Alcuni prodotti non sono più disponibili', unavailable: missing }, 409);
    }

    // L'accesso è facoltativo: chi compra da ospite ritrova l'ordine con l'email.
    const customer = await getCustomer(req, supabase);
    if (customer) {
      const bought = await paidItems(supabase, customer);
      const owned = items.filter((i) =>
        isFile(i.kind) && bought.some((b) => b.kind === i.kind && b.song_id === i.songId)
      );
      if (owned.length) return json({ owned });
    }

    const site = Deno.env.get('SITE_URL')?.replace(/\/+$/, '');
    if (!site) throw new Error('SITE_URL non configurato');

    // I prezzi restano quelli impostati su Stripe: dal browser non arriva mai un importo.
    const ids = [...new Set(items.map((i) => priceId(i.kind)))];
    const prices = new Map(
      await Promise.all(ids.map(async (id) => [id, await stripe.prices.retrieve(id)] as const)),
    );

    const paid: PaidItem[] = [];
    const line_items = items.map(({ kind, songId }) => {
      const { currency, unit_amount } = prices.get(priceId(kind))!;
      if (!unit_amount) throw new Error(`Prezzo Stripe senza importo fisso: ${kind}`);
      paid.push({ kind, song_id: songId, amount_cents: unit_amount });
      const english = !!body.lang && body.lang !== 'it';
      const suffix = isFile(kind) && kind === 'strumentale' && english ? ' (instrumental)' : isFile(kind) ? FILES[kind].suffix : '';
      const name = isFile(kind) ? songOf(songId)!.title + suffix : english ? 'Custom song' : 'Canzone su misura';
      return { quantity: 1, price_data: { currency, unit_amount, product_data: { name } } };
    });

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items,
      metadata: {
        ...toMetadata(paid),
        ...(customer && { userId: customer.id }),
        ...(files && consentMetadata()),
        lang: body.lang === 'it' ? 'it' : 'en',
      },
      ...(customer && { customer_email: customer.email }),
      success_url: `${site}/grazie.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/#carrello`,
    });

    return json({ url: session.url });
  } catch (err) {
    console.error('Errore create-checkout:', err);
    return json({ error: 'Pagamento non disponibile, riprova tra poco' }, 500);
  }
});
