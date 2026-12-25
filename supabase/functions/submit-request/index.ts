import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { sessionId, description } = await req.json();
    if (!sessionId || !description) {
      return new Response(JSON.stringify({ error: 'sessionId e description richiesti' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('*')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (orderErr || !order) {
      return new Response(JSON.stringify({ error: 'Ordine non trovato' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (order.status !== 'paid') {
      return new Response(JSON.stringify({ error: 'Ordine non pagato' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (order.kind !== 'canzone') {
      return new Response(JSON.stringify({ error: 'Ordine non è per canzone su misura' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { data: existing } = await supabase
      .from('requests')
      .select('id')
      .eq('order_id', order.id)
      .maybeSingle();

    if (existing) {
      return new Response(JSON.stringify({ ok: true, message: 'Richiesta già inviata' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { error: insErr } = await supabase.from('requests').insert({
      kind: 'canzone',
      email: order.email,
      payload: { description },
      order_id: order.id,
      status: 'new',
    });

    if (insErr) {
      console.error('Errore inserimento richiesta:', insErr);
      return new Response(JSON.stringify({ error: 'Errore salvataggio richiesta' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
