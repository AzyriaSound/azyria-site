import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCustomer, paidOrders } from '../_shared/customer.ts';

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

// Senza songId: elenco degli acquisti. Con songId: link di download del brano.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let songId: unknown;
  try {
    songId = (await req.json())?.songId;
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }

  try {
    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    const customer = await getCustomer(req, admin);
    if (!customer) return json({ error: 'Accedi per vedere i tuoi acquisti' }, 401);

    const orders = await paidOrders(admin, customer);
    const downloads = orders.filter((o) => o.kind === 'download' && o.song_id);

    if (songId !== undefined) {
      if (!downloads.some((o) => o.song_id === songId)) {
        return json({ error: 'Non hai acquistato questo brano' }, 403);
      }
      const { data: song, error } = await admin
        .from('songs').select('title, master_path').eq('id', songId).maybeSingle();
      if (error) throw error;
      if (!song?.master_path) return json({ error: 'File non disponibile' }, 404);

      // Un'ora basta: il link si può richiedere di nuovo quando serve.
      const { data: signed, error: signErr } = await admin.storage
        .from('masters')
        .createSignedUrl(song.master_path, 3600, { download: `Azyria - ${song.title}.mp3` });
      if (signErr) throw signErr;
      return json({ url: signed.signedUrl });
    }

    const songIds = [...new Set(downloads.map((o) => o.song_id))];
    const custom = orders.filter((o) => o.kind === 'canzone');

    const [songs, requests] = await Promise.all([
      songIds.length
        ? admin.from('songs').select('id, title, cover_path, status').in('id', songIds)
        : { data: [], error: null },
      custom.length
        ? admin.from('requests').select('order_id').in('order_id', custom.map((o) => o.id))
        : { data: [], error: null },
    ]);
    if (songs.error) throw songs.error;
    if (requests.error) throw requests.error;

    const sent = new Set(requests.data!.map((r) => r.order_id));

    return json({
      songs: songIds.flatMap((id) => {
        const song = songs.data!.find((s) => s.id === id);
        const order = downloads.find((o) => o.song_id === id)!;
        return song
          ? [{ id, title: song.title, cover_path: song.cover_path, purchased_at: order.created_at }]
          : [];
      }),
      // L'identificativo serve solo per completare una richiesta non ancora inviata.
      custom: custom.map((o) => ({
        purchased_at: o.created_at,
        sent: sent.has(o.id),
        sessionId: sent.has(o.id) ? null : o.stripe_session_id,
      })),
    });
  } catch (err) {
    console.error('Errore my-purchases:', err);
    return json({ error: 'Errore nel recupero degli acquisti' }, 500);
  }
});
