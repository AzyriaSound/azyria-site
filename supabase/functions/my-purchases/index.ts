import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { getCustomer, paidItems } from '../_shared/customer.ts';
import { FILES, isFile, mp3Name } from '../_shared/items.ts';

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

// Senza songId: elenco degli acquisti. Con songId e kind: link di download del file.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let songId: unknown, kind: unknown;
  try {
    ({ songId, kind = 'download' } = await req.json());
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

    const items = await paidItems(admin, customer);
    const files = items.filter((i) => isFile(i.kind));

    if (songId !== undefined) {
      if (!isFile(kind) || !files.some((i) => i.song_id === songId && i.kind === kind)) {
        return json({ error: 'Non hai acquistato questo brano' }, 403);
      }
      const { column } = FILES[kind];
      const { data: song, error } = await admin
        .from('songs').select('title, master_path, instrumental_path').eq('id', songId).maybeSingle();
      if (error) throw error;
      const path = song?.[column];
      if (!path) return json({ error: 'File non disponibile' }, 404);

      // Un'ora basta: il link si può richiedere di nuovo quando serve.
      const { data: signed, error: signErr } = await admin.storage
        .from('masters')
        .createSignedUrl(path, 3600, { download: mp3Name(song.title, kind) });
      if (signErr) throw signErr;
      return json({ url: signed.signedUrl });
    }

    const songIds = [...new Set(files.map((i) => i.song_id))];
    const custom = items.filter((i) => i.kind === 'canzone').map((i) => i.orders);

    const [songs, requests] = await Promise.all([
      songIds.length
        ? admin.from('songs').select('id, title, status, cover_path').in('id', songIds)
        : { data: [], error: null },
      custom.length
        ? admin.from('requests').select('order_id').in('order_id', custom.map((o) => o.id))
        : { data: [], error: null },
    ]);
    if (songs.error) throw songs.error;
    if (requests.error) throw requests.error;

    const sent = new Set(requests.data!.map((r) => r.order_id));
    const seen = new Set<string>(); // lo stesso file comprato due volte compare una volta sola

    return json({
      songs: files.flatMap((i) => {
        const song = songs.data!.find((s) => s.id === i.song_id);
        const key = `${i.kind}:${i.song_id}`;
        if (!song || seen.has(key)) return [];
        seen.add(key);
        return [{
          id: song.id,
          kind: i.kind,
          title: song.title + FILES[i.kind as keyof typeof FILES].suffix,
          // La copertina di un brano riportato nel Limbo non è pubblica.
          cover_path: song.status === 'limbo' ? null : song.cover_path,
          purchased_at: i.orders.created_at,
        }];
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
