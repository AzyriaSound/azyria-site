import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { deliver, sourceOf } from '../_shared/delivery.ts';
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
// Con songId e kind restituisce invece il link di quel file e lo annota nel registro dei download.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let sessionId: unknown, songId: unknown, kind: unknown, source: unknown;
  try {
    ({ sessionId, songId, kind, source } = await req.json());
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
      .select('status, order_items(id, kind, song_id, songs(title, master_path, instrumental_path))')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (orderErr) throw orderErr;

    // Il webhook può arrivare qualche secondo dopo il ritorno da Stripe.
    if (!order || order.status !== 'paid') return json({ status: 'pending' });

    // deno-lint-ignore no-explicit-any
    const items = order.order_items as any[];
    const files = items.filter((i) => isFile(i.kind));

    if (songId !== undefined) {
      const item = files.find((i) => i.song_id === songId && i.kind === kind);
      if (!item) return json({ error: 'Non hai acquistato questo brano' }, 403);
      const url = await deliver(supabase, { id: item.id, kind: item.kind, songId: item.song_id }, sourceOf(source, 'grazie'));
      return url ? json({ url }) : json({ error: 'File non disponibile' }, 404);
    }

    const downloads = files.map((i) => {
      const { column, suffix } = FILES[i.kind as keyof typeof FILES];
      return {
        kind: i.kind,
        songId: i.song_id,
        title: `${i.songs?.title ?? 'Brano'}${suffix}`,
        available: !!i.songs?.[column],
      };
    });

    return json({ status: 'paid', downloads, custom: items.some((i) => i.kind === 'canzone') });
  } catch (err) {
    console.error('Errore claim-download:', err);
    return json({ error: 'Errore nel recupero del download' }, 500);
  }
});
