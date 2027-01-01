import Stripe from 'npm:stripe@14.25.0';
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { confirmOrder } from '../_shared/confirmation.ts';
import { consentFrom } from '../_shared/consent.ts';
import { fromMetadata } from '../_shared/items.ts';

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

  const session = event.data.object as Stripe.Checkout.Session;

  if (session.payment_status !== 'paid') {
    console.log(`Sessione non ancora pagata: ${session.id}`);
    return new Response('ok', { status: 200 });
  }

  const items = fromMetadata(session.metadata, session.amount_total ?? 0);

  // Un nuovo invio di Stripe non cambierebbe questi dati: si registra e si chiude.
  if (!items) {
    console.error(`Metadati non validi per la sessione ${session.id}`);
    return new Response('ok', { status: 200 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const consent = consentFrom(session.metadata);

  // Un evento ripetuto non modifica un ordine già registrato.
  const saveOrder = (userId: string | null) => supabase.rpc('record_paid_order', {
    p_session_id: session.id,
    p_user_id: userId,
    p_email: session.customer_details?.email?.toLowerCase() || null,
    p_amount_cents: session.amount_total ?? 0,
    p_items: items,
    p_consent_version: consent?.version ?? null,
    p_consent_text: consent?.text ?? null,
    p_consent_at: consent?.at ?? null,
  });

  const userId = session.metadata?.userId || null;
  let { error } = await saveOrder(userId);

  // 23503: account eliminato durante il pagamento. L'ordine va salvato comunque.
  if (error?.code === '23503' && userId) ({ error } = await saveOrder(null));

  if (error) {
    console.error('Errore salvataggio ordine:', error);
    return new Response('Database error', { status: 500 });
  }

  console.log(`Ordine salvato: ${session.id}`);

  // L'ordine è già al sicuro: con un errore Stripe ripete l'evento e si riprova solo l'email.
  try {
    await confirmOrder(supabase, session.id, session.metadata?.lang);
  } catch (err) {
    console.error('Conferma dell’ordine non inviata:', err instanceof Error ? err.message : err);
    return new Response('Email error', { status: 500 });
  }
  return new Response('ok', { status: 200 });
});
