import Stripe from 'https://esm.sh/stripe@14?target=denonext';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);

const cryptoProvider = Stripe.createSubtleCryptoProvider();

// Il secondo evento serve ai metodi di pagamento che confermano in ritardo.
const PAID_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
];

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
    // L'errore completo contiene i dati del pagamento: nei log va solo il messaggio.
    console.error('Firma non valida:', err instanceof Error ? err.message : 'errore');
    return new Response('Webhook error', { status: 400 });
  }

  if (!PAID_EVENTS.includes(event.type)) {
    return new Response('ok', { status: 200 });
  }

  const session = event.data.object;

  if (session.payment_status !== 'paid') {
    console.log(`Sessione non ancora pagata: ${session.id}`);
    return new Response('ok', { status: 200 });
  }

  const kind = session.metadata?.kind;
  const songId = session.metadata?.songId || null;

  // Un nuovo invio di Stripe non cambierebbe questi dati: si registra e si chiude.
  if ((kind !== 'download' && kind !== 'canzone') || (kind === 'download' && !songId)) {
    console.error(`Metadati non validi per la sessione ${session.id}`);
    return new Response('ok', { status: 200 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // Un evento ripetuto non modifica un ordine già registrato.
  const saveOrder = (userId: string | null) => supabase.from('orders').upsert({
    stripe_session_id: session.id,
    kind,
    song_id: kind === 'download' ? songId : null,
    user_id: userId,
    email: session.customer_details?.email?.toLowerCase() || null,
    amount_cents: session.amount_total ?? 0,
    status: 'paid',
  }, { onConflict: 'stripe_session_id', ignoreDuplicates: true });

  const userId = session.metadata?.userId || null;
  let { error } = await saveOrder(userId);

  // 23503: account eliminato durante il pagamento. L'ordine va salvato comunque.
  if (error?.code === '23503' && userId) ({ error } = await saveOrder(null));

  if (error) {
    console.error('Errore salvataggio ordine:', error);
    return new Response('Database error', { status: 500 });
  }

  console.log(`Ordine salvato: ${session.id}`);
  return new Response('ok', { status: 200 });
});
