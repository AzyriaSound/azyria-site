import Stripe from 'npm:stripe@14.25.0';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
import { fromMetadata } from '../_shared/items.ts';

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

async function isBought(db: SupabaseClient, songId: string): Promise<boolean> {
  const [items, orders] = await Promise.all([
    db.from('order_items').select('id', { count: 'exact', head: true }).eq('song_id', songId),
    db.from('orders').select('id', { count: 'exact', head: true }).eq('song_id', songId),
  ]);
  if (items.error) throw items.error;
  if (orders.error) throw orders.error;
  return (items.count ?? 0) + (orders.count ?? 0) > 0;
}

// Un pagamento resta aperto 24 ore e Stripe può avvisarci fino a 3 giorni dopo:
// chi sta comprando il brano adesso deve comunque riceverlo.
async function isBeingBought(songId: string): Promise<boolean> {
  try {
    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!);
    const since = Math.floor(Date.now() / 1000) - 4 * 86400;
    for await (const session of stripe.checkout.sessions.list({ created: { gte: since }, limit: 100 })) {
      if (session.status === 'expired') continue;
      if (fromMetadata(session.metadata, 0)?.some((i) => i.song_id === songId)) return true;
    }
    return false;
  } catch (err) {
    // Nel dubbio il file si conserva.
    console.error('Pagamenti in corso non verificabili:', err instanceof Error ? err.message : 'errore');
    return true;
  }
}

// Brano mai venduto: si cancellano dati e file.
// Brano venduto: sparisce dal sito, ma chi lo ha comprato può ancora scaricarlo.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'Non autenticato' }, 401);

  try {
    // Client con JWT dell'utente (per verificare che sia admin)
    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authorization } } },
    );
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'Non autenticato' }, 401);
    const { data: adminRow } = await userClient
      .from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
    if (!adminRow) return json({ error: 'Accesso negato' }, 403);

    const { songId } = await req.json();
    if (typeof songId !== 'string') return json({ error: 'songId mancante' }, 400);

    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const { data: song, error: songErr } = await db.from('songs')
      .select('id, status, published_at, master_path, stream_path, cover_path, instrumental_path')
      .eq('id', songId).maybeSingle();
    if (songErr) throw songErr;
    if (!song || song.status === 'removed') return json({ error: 'Brano non trovato' }, 404);

    // false se qualche file è rimasto: il brano è comunque già sparito dal sito.
    async function removeFiles(files: [bucket: string, path: string | null][]) {
      let clean = true;
      for (const [bucket, path] of files) {
        if (!path) continue;
        const { error } = await db.storage.from(bucket).remove([path]);
        if (error) {
          console.error(`File non eliminato da ${bucket}:`, error);
          clean = false;
        }
      }
      return clean;
    }

    const limbo = song.status === 'limbo';
    // Già uscito e poi riportato nel Limbo: può essere stato comprato, e il master è in masters.
    const released = !!song.published_at;
    const setStatus = async (status: string) => {
      const { error } = await db.from('songs').update({ status }).eq('id', songId);
      if (error) throw error;
    };

    // Prima si toglie dalla vendita, poi si controlla chi lo ha comprato: così nessuno
    // può iniziare un acquisto tra il controllo e la cancellazione.
    if (!limbo) await setStatus('removed');
    try {
      if (await isBought(db, songId) || (released && await isBeingBought(songId))) {
        if (limbo) {
          const { error } = await db.from('songs')
            .update({ status: 'removed', stream_path: null, cover_path: null }).eq('id', songId);
          if (error) throw error;
        }
        const clean = await removeFiles(limbo
          ? [['limbo', song.stream_path], ['limbo', song.cover_path]]
          : [['stream', song.stream_path]]);
        return json({ kept: true, clean });
      }
      const { error } = await db.from('songs').delete().eq('id', songId);
      if (error) throw error;
    } catch (err) {
      if (!limbo) await setStatus('published');
      throw err;
    }

    const clean = await removeFiles([
      [released ? 'masters' : 'limbo', song.master_path],
      [limbo ? 'limbo' : 'stream', song.stream_path],
      [limbo ? 'limbo' : 'covers', song.cover_path],
      ['masters', song.instrumental_path],
    ]);
    return json({ kept: false, clean });
  } catch (err) {
    console.error('Errore delete-song:', err);
    return json({ error: 'Cancellazione non riuscita, riprova tra poco' }, 500);
  }
});
