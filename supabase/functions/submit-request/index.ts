import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MAX_DESCRIPTION = 1000; // come il campo in grazie.html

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

  let sessionId: unknown, rawDescription: unknown;
  try {
    ({ sessionId, description: rawDescription } = await req.json());
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }

  const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';
  if (typeof sessionId !== 'string' || !sessionId || !description) {
    return json({ error: 'sessionId e description richiesti' }, 400);
  }
  if (description.length > MAX_DESCRIPTION) {
    return json({ error: `Descrizione troppo lunga (massimo ${MAX_DESCRIPTION} caratteri)` }, 400);
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, status, email, order_items(kind)')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (orderErr) throw orderErr;
    if (!order) return json({ error: 'Ordine non trovato' }, 404);
    if (order.status !== 'paid') return json({ error: 'Ordine non pagato' }, 403);
    if (!order.order_items.some((i: { kind: string }) => i.kind === 'canzone')) {
      return json({ error: 'L’ordine non comprende una canzone su misura' }, 400);
    }

    const { error: insErr } = await supabase.from('requests').insert({
      kind: 'canzone',
      email: order.email,
      payload: { description },
      order_id: order.id,
      status: 'new',
    });

    // 23505: l'indice unico su order_id ammette una sola richiesta per ordine.
    if (insErr?.code === '23505') {
      return json({ ok: true, message: 'Richiesta già inviata' });
    }
    if (insErr) throw insErr;

    return json({ ok: true });
  } catch (err) {
    console.error('Errore submit-request:', err);
    return json({ error: 'Errore salvataggio richiesta' }, 500);
  }
});
