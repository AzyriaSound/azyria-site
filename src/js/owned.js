// owned.js — brani già acquistati da chi guarda il sito, e loro download.
// Si riconoscono in due modi: dall'account, se ha fatto l'accesso, oppure dagli acquisti fatti
// con questo browser, ricordati dalla pagina "grazie". Il file lo consegna sempre il server.
import { supabase } from './api.js';
import { t } from './i18n.js';
import { readStore, toast, writeStore } from './ui.js';

const KEY = 'azyria_purchases'; // [{ kind, songId, sessionId }]
let account = new Set(); // "tipo:brano"

const readLocal = () => {
  const saved = readStore(KEY, []);
  return Array.isArray(saved) ? saved.filter((p) => p?.kind && p.songId && p.sessionId) : [];
};
let local = readLocal();

const keyOf = (kind, songId) => `${kind}:${songId}`;
const inBrowser = (kind, songId) => local.find((p) => p.kind === kind && p.songId === songId);
export const isOwned = (kind, songId) => account.has(keyOf(kind, songId)) || !!inBrowser(kind, songId);

export function rememberPurchase(sessionId, items) {
  const others = readLocal().filter((p) => !items.some((i) => i.kind === p.kind && i.songId === p.songId));
  writeStore(KEY, [...others, ...items.map(({ kind, songId }) => ({ kind, songId, sessionId }))]);
}

// Chiede al server il link di un file pagato in questo browser. Il server annota il download.
export async function purchaseLink(sessionId, { kind, songId }, source) {
  const { url } = await invoke('claim-download', { sessionId, kind, songId, source });
  return url;
}

async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw error;
  return data;
}

export async function downloadOwned(kind, songId) {
  toast(t('Preparing your download…'));
  try {
    let url;
    if (account.has(keyOf(kind, songId))) {
      ({ url } = await invoke('my-purchases', { songId, kind, source: 'catalogo' }));
    } else {
      url = await purchaseLink(inBrowser(kind, songId).sessionId, { kind, songId }, 'catalogo');
    }
    if (!url) throw new Error('File non disponibile');
    location.href = url;
  } catch (err) {
    console.warn('Download non riuscito:', err);
    toast(t('The download isn’t available right now. Try again shortly.'));
  }
}

export function setupOwned(onChange) {
  let userId = null;
  // Le chiamate a Supabase dentro questo evento lo bloccherebbero: si rimandano.
  supabase.auth.onAuthStateChange((_event, session) => setTimeout(async () => {
    const id = session?.user?.id ?? null;
    if (id === userId) return;
    userId = id;
    account = new Set();
    onChange();
    if (!id) return;
    try {
      const { songs } = await invoke('my-purchases', {});
      if (userId !== id) return; // nel frattempo è cambiato l'account
      account = new Set(songs.map((s) => keyOf(s.kind, s.id)));
      onChange();
    } catch (err) {
      console.warn('Acquisti non disponibili:', err);
    }
  }));
  const refresh = () => { local = readLocal(); onChange(); };
  window.addEventListener('storage', (e) => { if (e.key === KEY) refresh(); });
  window.addEventListener('azyria:purchase', refresh);
  window.addEventListener('pageshow', (e) => { if (e.persisted) refresh(); });
}
