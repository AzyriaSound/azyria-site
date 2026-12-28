import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const rateLimits = new Map<string, { start: number; count: number }>();
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function hashVisitorId(visitorId: string): Promise<string> {
  const data = new TextEncoder().encode(visitorId);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isRateLimited(visitorHash: string): boolean {
  const now = Date.now();
  const entry = rateLimits.get(visitorHash);

  if (!entry || now - entry.start >= WINDOW_MS) {
    rateLimits.set(visitorHash, { start: now, count: 1 });
    return false;
  }

  entry.count += 1;
  return entry.count > MAX_REQUESTS;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Metodo non consentito" }, 405);
  }

  try {
    const body = await req.json();
    const songId = body?.songId;
    const visitorId = body?.visitorId;

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (typeof songId !== "string" || !uuidPattern.test(songId)) {
      return jsonResponse({ error: "ID brano non valido" }, 400);
    }

    if (typeof visitorId !== "string" || !uuidPattern.test(visitorId)) {
      return jsonResponse(
        { error: "Identificatore visitatore non valido" },
        400,
      );
    }

    const visitorHash = await hashVisitorId(visitorId);

    if (isRateLimited(visitorHash)) {
      return jsonResponse(
        { error: "Troppe richieste. Riprova tra un minuto." },
        429,
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Configurazione Supabase mancante");
      return jsonResponse({ error: "Errore di configurazione" }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: song, error: songError } = await supabase
      .from("songs")
      .select("id")
      .eq("id", songId)
      .eq("status", "published")
      .maybeSingle();

    if (songError) {
      console.error("Errore verifica brano:", songError);
      return jsonResponse({ error: "Errore verifica brano" }, 500);
    }

    if (!song) {
      return jsonResponse({ error: "Brano non trovato o non pubblicato" }, 404);
    }

    const { error: insertError } = await supabase
      .from("play_events")
      .upsert(
        {
          song_id: songId,
          visitor_hash: visitorHash,
        },
        {
          onConflict: "song_id,visitor_hash,day",
          ignoreDuplicates: true,
        },
      );

    if (insertError) {
      console.error("Errore registrazione ascolto:", insertError);
      return jsonResponse({ error: "Errore registrazione ascolto" }, 500);
    }

    return jsonResponse({ ok: true });
  } catch (error) {
    console.error("Errore record-play:", error);
    return jsonResponse({ error: "Richiesta non valida" }, 400);
  }
});
