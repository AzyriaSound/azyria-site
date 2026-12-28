import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

// Chiamata dalla pagina "grazie": dice se l'ordine è pagato e di che tipo è.
// Per i download restituisce anche il link firmato al master.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let sessionId: unknown;
  try {
    ({ sessionId } = await req.json());
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }
  if (typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9_]{10,250}$/.test(sessionId)) {
    return json({ error: 'sessionId non valido' }, 400);
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('kind, status, song_id')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (orderErr) throw orderErr;

    // Il webhook può arrivare qualche secondo dopo il ritorno da Stripe.
    if (!order || order.status !== 'paid') return json({ status: 'pending' });

    if (order.kind !== 'download') return json({ status: 'paid', kind: order.kind });

    const { data: song, error: songErr } = await supabase
      .from('songs')
      .select('title, master_path')
      .eq('id', order.song_id)
      .maybeSingle();

    if (songErr) throw songErr;
    if (!song?.master_path) {
      return json({ error: 'Brano non trovato o master mancante' }, 404);
    }

    // Firma URL (24 ore)
    const { data: signed, error: signErr } = await supabase.storage
      .from('masters')
      .createSignedUrl(song.master_path, 86400, {
        download: `Azyria - ${song.title}.mp3`,
      });

    if (signErr) throw signErr;

    return json({ status: 'paid', kind: 'download', url: signed.signedUrl });
  } catch (err) {
    console.error('Errore claim-download:', err);
    return json({ error: 'Errore nel recupero del download' }, 500);
  }
});
