// config.js — configurazione pubblica del sito
// ATTENZIONE: qui vanno SOLO valori pubblici. Mai chiavi segrete.

export const SUPABASE_URL = 'https://ilulxdyvuqarfiqlteex.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_VPkDKEuJGYve3xidrMDP0A_vqHaGlpZ';

// Anti-spam Cloudflare Turnstile: chiave pubblica del sito, vuota finché non è attivo.
export const TURNSTILE_SITE_KEY = '';

// Google Drive nel backoffice: ID client OAuth e chiave API. Sono codici pubblici per natura, limitati
// a questo sito dalla console Google; il "client secret" non serve e non va mai messo qui.
// Se sono vuoti il pulsante spiega che manca il collegamento.
export const GOOGLE_CLIENT_ID = '419598163921-9ne0718vhunn3qkqribvjt495fdumi5v.apps.googleusercontent.com';
export const GOOGLE_API_KEY = 'AIzaSyDdgGhZjks2vUSrAJH2_zYMgSs_MC5wErE';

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
