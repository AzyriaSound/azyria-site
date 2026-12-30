// api.js — tutte le chiamate a Supabase in un unico posto
import { createClient } from './vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { setTagLists } from './tags.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Gli elenchi dei tag personalizzati nel backoffice.
export async function fetchTagLists() {
  const { data, error } = await supabase.from('tag_lists').select('category, tags');
  if (error) throw error;
  setTagLists(data);
  return data;
}

export async function fetchPublishedSongs() {
  const [{ data, error }] = await Promise.all([
    supabase.from('songs').select('*').eq('status', 'published').order('published_at', { ascending: false }),
    fetchTagLists().catch((err) => console.warn('Elenchi dei tag non disponibili, valgono quelli di partenza:', err)),
  ]);
  if (error) throw error;
  return data;
}

export async function fetchSongsByAnyTag(tags) {
  const { data, error } = await supabase
    .from('songs')
    .select('*')
    .eq('status', 'published')
    .overlaps('tags', tags)
    .order('published_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function fetchSongsByAllTags(tags) {
  const { data, error } = await supabase
    .from('songs')
    .select('*')
    .eq('status', 'published')
    .contains('tags', tags)
    .order('published_at', { ascending: false });
  if (error) throw error;
  return data;
}

export function publicUrl(bucket, path) {
  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

export async function fetchPhonePrefixes() {
  const { data, error } = await supabase.from('phone_prefixes')
    .select('country, prefix').order('position');
  if (error) throw error;
  return data;
}

export async function fetchEventTypes() {
  const { data, error } = await supabase.from('event_types').select('name').order('position');
  if (error) throw error;
  return data.map((type) => type.name);
}

export async function fetchPublicStats() {
  const { data, error } = await supabase.rpc('public_stats');
  if (error) throw error;
  return data;
}
