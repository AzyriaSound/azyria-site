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

    const { songId } = await req.json();
    if (!songId) return json({ error: 'songId mancante' }, 400);

    // Client con service_role per operazioni privilegiate
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const storage = adminClient.storage;

    const { data: song, error: songErr } = await adminClient
      .from('songs')
      .select('id, slug, status, master_path, stream_path, cover_path')
      .eq('id', songId)
      .maybeSingle();

    if (songErr) throw songErr;
    if (!song) return json({ error: 'Brano non trovato' }, 404);
    if (song.status !== 'limbo') return json({ error: 'Brano già pubblicato' }, 409);

    // Il bucket stream è pubblico: il master, che si vende, non deve mai finirci.
    if (!song.master_path || !song.stream_path || song.stream_path === song.master_path) {
      return json({ error: 'Manca la versione leggera per lo streaming' }, 409);
    }

    async function fromLimbo(path: string) {
      const { data, error } = await storage.from('limbo').download(path);
      if (error) throw error;
      return data;
    }

    const master = await fromLimbo(song.master_path);
    const stream = await fromLimbo(song.stream_path);
    if (stream.size >= master.size) {
      return json({ error: 'La versione per lo streaming non è più leggera del master' }, 409);
    }

    async function upload(bucket: string, path: string, file: Blob, contentType: string) {
      // Con un Blob conta il tipo del file, non l'opzione contentType.
      const typed = new Blob([file], { type: contentType });
      const { error } = await storage.from(bucket).upload(path, typed, { upsert: true });
      if (error) throw error;
    }

    const masterPath = `${song.slug}-master.mp3`;
    const streamPath = `${song.slug}-stream.mp3`;
    let coverPath = null;

    await upload('masters', masterPath, master, 'audio/mpeg');
    await upload('stream', streamPath, stream, 'audio/mpeg');
    if (song.cover_path) {
      coverPath = `${song.slug}.jpg`;
      const cover = await fromLimbo(song.cover_path);
      await upload('covers', coverPath, cover, cover.type.startsWith('image/') ? cover.type : 'image/jpeg');
    }

    const { error: updErr } = await adminClient
      .from('songs')
      .update({
        master_path: masterPath,
        stream_path: streamPath,
        cover_path: coverPath,
        status: 'published',
        published_at: new Date().toISOString(),
      })
      .eq('id', songId);
    if (updErr) throw updErr;

    // Il Limbo si svuota solo a pubblicazione riuscita, così un errore non perde file.
    const used = [song.master_path, song.stream_path, song.cover_path].filter(Boolean);
    const { error: rmErr } = await storage.from('limbo').remove(used);
    if (rmErr) console.error('Pulizia del Limbo non riuscita:', rmErr);

    return json({ ok: true, masterPath, streamPath, coverPath });
  } catch (err) {
    console.error('Errore publish-song:', err);
    return json({ error: 'Pubblicazione non riuscita: ' + (err instanceof Error ? err.message : 'errore sconosciuto') }, 500);
  }
});
