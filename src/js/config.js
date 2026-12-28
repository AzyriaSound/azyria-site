// config.js — configurazione pubblica del sito
// ATTENZIONE: qui vanno SOLO valori pubblici. Mai chiavi segrete.

export const SUPABASE_URL = 'https://ilulxdyvuqarfiqlteex.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_VPkDKEuJGYve3xidrMDP0A_vqHaGlpZ';

// Anti-spam Cloudflare Turnstile: chiave pubblica del sito, vuota finché non è attivo.
export const TURNSTILE_SITE_KEY = '';

// Lista unica dei tag ammessi (usata anche nel backoffice)
export const TAGS = [
  'Ayahuasca',
  'Mystic',
  'Italian Sounding',
  'Ambient',
  'Elettronica',
];
