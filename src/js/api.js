// api.js — tutte le chiamate a Supabase in un unico posto
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export async function fetchPublishedSongs() {
  const { data, error } = await supabase
    .from('songs')
    .select('*')
    .eq('status', 'published')
    .order('published_at', { ascending: false });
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

export async function fetchPublicStats() {
  const { data, error } = await supabase.rpc('public_stats');
  if (error) throw error;
  return data;
}
