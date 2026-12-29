import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { FILES, isFile } from '../_shared/items.ts';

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

// Chiamata dalla pagina "grazie": dice se l'ordine è pagato e cosa contiene.
// Per ogni file acquistato restituisce anche il link firmato.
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
      .select('status, order_items(kind, song_id, songs(title, artist, master_path, instrumental_path))')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (orderErr) throw orderErr;

    // Il webhook può arrivare qualche secondo dopo il ritorno da Stripe.
    if (!order || order.status !== 'paid') return json({ status: 'pending' });

    // deno-lint-ignore no-explicit-any
    const items = order.order_items as any[];
    const downloads = await Promise.all(items.filter((i) => isFile(i.kind)).map(async (i) => {
      const { column, suffix } = FILES[i.kind as keyof typeof FILES];
      const product = { kind: i.kind, songId: i.song_id };
      const title = `${i.songs?.title ?? 'Brano'}${suffix}`;
      const path = i.songs?.[column];
      // Un file mancante non deve bloccare la consegna degli altri.
      if (!path) return { ...product, title, url: null };

      // Firma URL (24 ore)
      const { data: signed, error } = await supabase.storage
        .from('masters')
        .createSignedUrl(path, 86400, { download: `${i.songs?.artist ?? 'Azyria'} - ${title}.mp3` });
      if (error) console.error('Firma del file non riuscita:', error);
      return { ...product, title, url: signed?.signedUrl ?? null };
    }));

    return json({ status: 'paid', downloads, custom: items.some((i) => i.kind === 'canzone') });
  } catch (err) {
    console.error('Errore claim-download:', err);
    return json({ error: 'Errore nel recupero del download' }, 500);
  }
});
