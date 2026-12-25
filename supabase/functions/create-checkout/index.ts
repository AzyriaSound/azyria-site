import Stripe from 'npm:stripe@14';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { kind, songId } = await req.json();

    if (kind !== 'download' && kind !== 'canzone') {
      return new Response(JSON.stringify({ error: 'kind non valido' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const price = Deno.env.get(kind === 'download' ? 'PRICE_DOWNLOAD' : 'PRICE_CUSTOM')!;
    const site = Deno.env.get('SITE_URL')!;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price, quantity: 1 }],
      metadata: { kind, songId: songId ?? '' },
      success_url: `${site}/grazie.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/#sostieni`,
    });

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
