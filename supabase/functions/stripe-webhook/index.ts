import Stripe from 'https://esm.sh/stripe@14?target=denonext';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);

const cryptoProvider = Stripe.createSubtleCryptoProvider();

Deno.serve(async (req) => {
  const signature = req.headers.get('Stripe-Signature');
  if (!signature) {
    return new Response('Missing signature', { status: 400 });
  }

  const body = await req.text();

  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      Deno.env.get('STRIPE_WEBHOOK_SECRET')!,
      undefined,
      cryptoProvider
    );
  } catch (err) {
    console.error('Firma non valida:', err.message);
    return new Response(`Webhook error: ${err.message}`, { status: 400 });
  }

  console.log(`Evento ricevuto: ${event.type}`);

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { error } = await supabase.from('orders').upsert({
      stripe_session_id: session.id,
      kind: session.metadata?.kind || 'download',
      song_id: session.metadata?.songId || null,
      email: session.customer_details?.email || null,
      amount_cents: session.amount_total || 0,
      status: 'paid',
    }, { onConflict: 'stripe_session_id' });

    if (error) {
      console.error('Errore upsert ordine:', error);
      return new Response('Database error', { status: 500 });
    }

    console.log(`Ordine salvato: ${session.id}`);
  }

  return new Response('ok', { status: 200 });
});
