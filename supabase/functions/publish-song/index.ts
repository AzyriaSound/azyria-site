import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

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

// Pubblica un brano del Limbo oppure, con publish: false, ce lo riporta.
// Il master di un brano già uscito (published_at) resta sempre in masters, che è privato:
// così chi lo ha comprato lo scarica anche mentre il brano è nel Limbo.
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
      .from('admins')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle();
    if (!adminRow) return json({ error: 'Accesso negato' }, 403);

    const { songId, publish = true, publishedAt } = await req.json();
    if (!songId) return json({ error: 'songId mancante' }, 400);

    // Pubblicando più brani insieme la data arriva dal backoffice: così l'ordine scelto vale anche
    // se uno va ripetuto. Cinque minuti di tolleranza per gli orologi non precisi.
    const date = publishedAt === undefined ? new Date() : new Date(publishedAt);
    if (!(date.getTime() <= Date.now() + 5 * 60_000)) {
      return json({ error: 'Data di pubblicazione non valida: controlla l’orologio del computer' }, 400);
    }

    // Client con service_role per operazioni privilegiate
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const storage = adminClient.storage;

    const { data: song, error: songErr } = await adminClient
      .from('songs')
      .select('id, slug, status, published_at, master_path, stream_path, cover_path')
      .eq('id', songId)
      .maybeSingle();

    if (songErr) throw songErr;
    if (!song) return json({ error: 'Brano non trovato' }, 404);

    async function read(bucket: string, path: string) {
      const { data, error } = await storage.from(bucket).download(path);
      if (error) throw error;
      return data;
    }

    async function upload(bucket: string, path: string, file: Blob, contentType: string) {
      // Con un Blob conta il tipo del file, non l'opzione contentType.
      const typed = new Blob([file], { type: contentType });
      const { error } = await storage.from(bucket).upload(path, typed, { upsert: true });
      if (error) throw error;
    }

    const imageType = (file: Blob) => file.type.startsWith('image/') ? file.type : 'image/jpeg';

    if (!publish) {
      if (song.status !== 'published') return json({ error: 'Brano non pubblicato' }, 409);
      if (song.stream_path) {
        await upload('limbo', song.stream_path, await read('stream', song.stream_path), 'audio/mpeg');
      }
      if (song.cover_path) {
        const cover = await read('covers', song.cover_path);
        await upload('limbo', song.cover_path, cover, imageType(cover));
      }
      const { error } = await adminClient.from('songs')
        .update({ status: 'limbo' }).eq('id', songId).eq('status', 'published');
      if (error) throw error;

      // I file pubblici si tolgono solo quando il brano è già nel Limbo.
      let clean = true;
      for (const [bucket, path] of [['stream', song.stream_path], ['covers', song.cover_path]]) {
        if (!path) continue;
        const { error: rmErr } = await storage.from(bucket).remove([path]);
        if (rmErr) {
          console.error(`File non eliminato da ${bucket}:`, rmErr);
          clean = false;
        }
      }
      return json({ ok: true, clean });
    }

    if (song.status !== 'limbo') return json({ error: 'Brano già pubblicato' }, 409);

    // Il bucket stream è pubblico: il master, che si vende, non deve mai finirci.
    if (!song.master_path || !song.stream_path || song.stream_path === song.master_path) {
      return json({ error: 'Manca la versione leggera per lo streaming' }, 409);
    }

    const released = !!song.published_at;
    const master = await read(released ? 'masters' : 'limbo', song.master_path);
    const stream = await read('limbo', song.stream_path);
    if (stream.size >= master.size) {
      return json({ error: 'La versione per lo streaming non è più leggera del master' }, 409);
    }

    // Alla seconda uscita servono nomi nuovi: i browser potrebbero ricordare i file di prima.
    const version = released ? `-${Date.now()}` : '';
    const masterPath = released ? song.master_path : `${song.slug}-master.mp3`;
    const streamPath = `${song.slug}-stream${version}.mp3`;
    let coverPath = null;

    if (!released) await upload('masters', masterPath, master, 'audio/mpeg');
    await upload('stream', streamPath, stream, 'audio/mpeg');
    if (song.cover_path) {
      coverPath = `${song.slug}${version}.jpg`;
      const cover = await read('limbo', song.cover_path);
      await upload('covers', coverPath, cover, imageType(cover));
    }

    const { error: updErr } = await adminClient
      .from('songs')
      .update({
        master_path: masterPath,
        stream_path: streamPath,
        cover_path: coverPath,
        status: 'published',
        // Un brano che torna online riprende il suo posto nel catalogo.
        published_at: song.published_at ?? date.toISOString(),
      })
      .eq('id', songId);
    if (updErr) throw updErr;

    // Il Limbo si svuota solo a pubblicazione riuscita, così un errore non perde file.
    const used = [released ? null : song.master_path, song.stream_path, song.cover_path].filter((path): path is string => !!path);
    const { error: rmErr } = await storage.from('limbo').remove(used);
    if (rmErr) console.error('Pulizia del Limbo non riuscita:', rmErr);

    return json({ ok: true, masterPath, streamPath, coverPath });
  } catch (err) {
    console.error('Errore publish-song:', err);
    return json({ error: 'Pubblicazione non riuscita: ' + (err instanceof Error ? err.message : 'errore sconosciuto') }, 500);
  }
});
