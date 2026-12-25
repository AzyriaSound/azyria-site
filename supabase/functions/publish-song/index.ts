// Follow this setup guide to integrate the Deno language server with your editor:
// https://deno.land/manual/getting_started/setup_your_environment
// This enables autocomplete, go to definition, etc.

// Setup type definitions for built-in Supabase Runtime APIs
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

console.log("Hello from Functions!");

// This endpoint uses 'publishable' | 'secret' access, apiKey is required.
// Use publishable for Client-facing, key-validated endpoints
// Use secret for Server-to-server, internal calls
export default {
  fetch: withSupabase({ auth: ["publishable", "secret"] }, async (req, ctx) => {
    // Called by another service with a secret key
    // ctx.supabaseAdmin bypasses RLS — use for privileged operations
    /*
    if (ctx.authMode === "secret") {
      const { user_id } = await req.json();
      const { data } = await ctx.supabaseAdmin.auth.admin.getUserById(user_id);

      return Response.json({
        email: data?.user?.email,
      });
    }
    */

    const { name } = await req.json();

    return Response.json({
      message: `Hello ${name}!`,
    });
  }),
};

/* To invoke locally:

  1. Run `supabase start` (see: https://supabase.com/docs/reference/cli/supabase-start)
  2. Make an HTTP request:

  curl -i --location --request POST 'http://127.0.0.1:54321/functions/v1/publish-song' \
    --header 'apiKey: sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH' \
    --data '{"name":"Functions"}'

*/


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
    // Client con JWT dell'utente (per verificare che sia admin)
    const userClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: req.headers.get('Authorization')! } } }
    );

    const { data: { user } } = await userClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: 'Non autenticato' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Verifica che l'utente sia in admins
    const { data: adminRow } = await userClient
      .from('admins')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!adminRow) {
      return new Response(JSON.stringify({ error: 'Accesso negato' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Client con service_role per operazioni privilegiate
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { songId } = await req.json();
    if (!songId) {
      return new Response(JSON.stringify({ error: 'songId mancante' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Leggi la riga del brano
    const { data: song, error: songErr } = await adminClient
      .from('songs')
      .select('*')
      .eq('id', songId)
      .single();

    if (songErr || !song) {
      return new Response(JSON.stringify({ error: 'Brano non trovato' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Funzione helper: scarica da limbo, carica in dest, elimina da limbo
    async function moveFile(srcPath: string, destBucket: string, destPath: string) {
      // Scarica
      const { data: fileData, error: dlErr } = await adminClient.storage
        .from('limbo')
        .download(srcPath);
      if (dlErr) throw dlErr;

      // Carica nella destinazione
      const { error: ulErr } = await adminClient.storage
        .from(destBucket)
        .upload(destPath, fileData, { upsert: true });
      if (ulErr) throw ulErr;

      // Elimina da limbo
      await adminClient.storage.from('limbo').remove([srcPath]);
    }

    // Sposta master (il file MP3 attualmente in limbo)
    const masterPath = `${song.slug}-master.mp3`;
    await moveFile(song.master_path, 'masters', masterPath);

    // Sposta stream (se esiste un file stream separato)
    // Per ora, usiamo lo stesso file come stream (da migliorare con ffmpeg)
    const streamPath = `${song.slug}-stream.mp3`;
    // Riscarica da masters (o usa lo stesso file)
    const { data: masterData, error: mdErr } = await adminClient.storage
      .from('masters')
      .download(masterPath);
    if (mdErr) throw mdErr;
    await adminClient.storage.from('stream').upload(streamPath, masterData, { upsert: true });

    // Sposta copertina (se presente)
    let coverPath = null;
    if (song.cover_path) {
      coverPath = `${song.slug}.jpg`;
      await moveFile(song.cover_path, 'covers', coverPath);
    }

    // Aggiorna la riga in songs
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

    return new Response(JSON.stringify({ ok: true, masterPath, streamPath, coverPath }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
