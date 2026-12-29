// config.js — configurazione pubblica del sito
// ATTENZIONE: qui vanno SOLO valori pubblici. Mai chiavi segrete.

export const SUPABASE_URL = 'https://ilulxdyvuqarfiqlteex.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_VPkDKEuJGYve3xidrMDP0A_vqHaGlpZ';

// Anti-spam Cloudflare Turnstile: chiave pubblica del sito, vuota finché non è attivo.
export const TURNSTILE_SITE_KEY = '';

// Prezzi mostrati nel carrello, in euro. L'importo incassato è quello impostato su Stripe:
// se cambia là, va aggiornato anche qui.
export const PRICES = { download: 1, strumentale: 1, canzone: 5 };

// Tag suggeriti nel backoffice. I filtri del sito nascono dai tag dei brani pubblicati.
export const TAGS = [
  'Ayahuasca',
  'Mystic',
  'Italian Sounding',
  'Ambient',
  'Elettronica',
];
