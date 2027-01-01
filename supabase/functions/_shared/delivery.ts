// Consegna di un file acquistato: si annota nel registro dei download e si restituisce il link firmato.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
import { FILES, mp3Name } from './items.ts';

const SOURCES = ['automatico', 'grazie', 'catalogo', 'account'] as const;
type Source = typeof SOURCES[number];

// Il browser dice da dove è partito il download; un valore sconosciuto vale quello della funzione chiamata.
export const sourceOf = (value: unknown, fallback: Source): Source =>
  SOURCES.find((s) => s === value) ?? fallback;

// null se il file non c'è: in quel caso non si annota nulla.
export async function deliver(
  db: SupabaseClient,
  item: { id: string; kind: keyof typeof FILES; songId: string },
  source: Source,
): Promise<string | null> {
  const { data: song, error } = await db
    .from('songs').select('title, master_path, instrumental_path').eq('id', item.songId).maybeSingle();
  if (error) throw error;
  const path = song?.[FILES[item.kind].column];
  if (!path) return null;

  // Un'ora basta: il link si può richiedere di nuovo quando serve.
  const { data: signed, error: signErr } = await db.storage
    .from('masters')
    .createSignedUrl(path, 3600, { download: mp3Name(song.title, item.kind) });
  if (signErr) throw signErr;

  const { error: logErr } = await db.from('downloads').insert({ order_item_id: item.id, source });
  if (logErr) throw logErr;
  return signed.signedUrl;
}
