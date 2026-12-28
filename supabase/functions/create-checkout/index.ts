import Stripe from 'npm:stripe@14';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCustomer, paidOrders } from '../_shared/customer.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

  let kind: unknown, songId: unknown;
  try {
    ({ kind, songId } = await req.json());
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }

  if (kind !== 'download' && kind !== 'canzone') {
    return json({ error: 'kind non valido' }, 400);
  }

  try {
    const metadata: Record<string, string> = { kind };

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // L'accesso è facoltativo: chi compra da ospite ritrova l'ordine con l'email.
    const customer = await getCustomer(req, supabase);
    if (customer) metadata.userId = customer.id;

    // Si incassa solo per un brano pubblicato che ha davvero un master da consegnare.
    if (kind === 'download') {
      if (typeof songId !== 'string' || !UUID.test(songId)) {
        return json({ error: 'Scegli un brano valido' }, 400);
      }

      const { data: song, error } = await supabase
        .from('songs')
        .select('id, master_path')
        .eq('id', songId)
        .eq('status', 'published')
        .maybeSingle();

      if (error) throw error;
      if (!song?.master_path) {
        return json({ error: 'Brano non disponibile per il download' }, 404);
      }

      if (customer) {
        const orders = await paidOrders(supabase, customer);
        if (orders.some((o) => o.kind === 'download' && o.song_id === song.id)) {
          return json({ owned: true });
        }
      }
      metadata.songId = song.id;
    }

    const price = Deno.env.get(kind === 'download' ? 'PRICE_DOWNLOAD' : 'PRICE_CUSTOM');
    const site = Deno.env.get('SITE_URL')?.replace(/\/+$/, '');
    if (!price || !site) throw new Error('PRICE_* o SITE_URL non configurati');

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price, quantity: 1 }],
      metadata,
      ...(customer && { customer_email: customer.email }),
      success_url: `${site}/grazie.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/#sostieni`,
    });

    return json({ url: session.url });
  } catch (err) {
    console.error('Errore create-checkout:', err);
    return json({ error: 'Pagamento non disponibile, riprova tra poco' }, 500);
  }
});
