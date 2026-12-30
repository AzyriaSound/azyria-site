import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Testo mostrato accanto alla casella in index.html (inglese) e in lang-it.js: è la prova del consenso.
// Nelle lingue tradotte in automatico questa frase resta in inglese.
// Le pagine aperte prima della versione inglese non indicano la lingua: mostravano l'italiano.
const CONSENT_TEXT = {
  en: 'I agree to receive Azyria’s newsletter and promotional messages by email. I can unsubscribe at any time.',
  it: 'Acconsento a ricevere via email la newsletter e le comunicazioni promozionali di Azyria. Posso disiscrivermi quando voglio.',
};

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function text(value: unknown, label: string, max: number, required = true): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (required && !clean) throw new UserError(`${label}: campo obbligatorio`);
  if (clean.length > max) throw new UserError(`${label}: testo troppo lungo`);
  return clean;
}

function emailOf(value: unknown): string {
  const email = text(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/.test(email)) {
    throw new UserError('Email non valida');
  }
  return email;
}

// Anti-spam di Cloudflare: attivo quando il segreto è configurato.
async function checkTurnstile(token: unknown) {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY');
  if (!secret) return;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret, response: typeof token === 'string' ? token : '' }),
  });
  if (!(await res.json()).success) throw new UserError('Verifica anti-spam non riuscita, riprova', 403);
}

async function subscribe(db: SupabaseClient, body: Record<string, unknown>) {
  const email = emailOf(body.email);
  const name = text(body.name, 'Nome', 100, false);
  if (body.consent !== true) throw new UserError('Serve il consenso per iscriverti');

  const { data: known, error: readErr } = await db
    .from('contacts').select('consent_at').eq('email', email).maybeSingle();
  if (readErr) throw readErr;
  // Evita che qualcuno riempia di conferme la casella di un'altra persona.
  if (known?.consent_at && known.consent_at > ago(10 * MINUTE)) return;

  const { count, error: countErr } = await db.from('contacts')
    .select('id', { count: 'exact', head: true }).gt('consent_at', ago(60 * MINUTE));
  if (countErr) throw countErr;
  if ((count ?? 0) >= 60) throw new UserError('Troppe iscrizioni in questo momento, riprova più tardi', 429);

  const key = Deno.env.get('BREVO_API_KEY');
  const listId = Number(Deno.env.get('BREVO_LIST_ID'));
  const templateId = Number(Deno.env.get('BREVO_DOI_TEMPLATE_ID'));
  const site = Deno.env.get('SITE_URL')?.replace(/\/+$/, '');
  if (!key || !listId || !templateId || !site) throw new Error('Brevo non configurato');

  // Brevo invia l'email di conferma e aggiunge alla lista solo chi conferma.
  const api = Deno.env.get('BREVO_API_URL') ?? 'https://api.brevo.com/v3';
  const res = await fetch(`${api}/contacts/doubleOptinConfirmation`, {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      email,
      includeListIds: [listId],
      templateId,
      redirectionUrl: `${site}/?iscrizione=confermata#community`,
    }),
  });
  if (!res.ok) throw new Error(`Brevo ha risposto ${res.status}`);
  await res.body?.cancel();

  const { error } = await db.from('contacts').upsert({
    email,
    ...(name && { name }),
    consent_marketing: true,
    consent_text: !body.lang || body.lang === 'it' ? CONSENT_TEXT.it : CONSENT_TEXT.en,
    consent_at: new Date().toISOString(),
    source: 'sito',
  }, { onConflict: 'email' });
  if (error) throw error;
}

// Il prefisso deve essere tra quelli del menu.
async function phoneOf(db: SupabaseClient, prefixValue: unknown, value: unknown): Promise<string> {
  const prefix = text(prefixValue, 'Prefisso', 5);
  const number = text(value, 'Telefono', 20).replace(/[\s().\/-]/g, '');
  if (number.startsWith('+') || number.startsWith('00')) {
    throw new UserError('Telefono: scrivi il numero senza prefisso, che si sceglie dal menu');
  }
  if (!/^\d{4,14}$/.test(number) || prefix.length - 1 + number.length > 15) {
    throw new UserError('Telefono non valido');
  }
  const { count, error } = await db.from('phone_prefixes')
    .select('position', { count: 'exact', head: true }).eq('prefix', prefix);
  if (error) throw error;
  if (!count) throw new UserError('Prefisso non valido');
  return `${prefix} ${number}`;
}

async function requestEvent(db: SupabaseClient, body: Record<string, unknown>) {
  const email = emailOf(body.email);
  const firstName = text(body.firstName, 'Nome', 60);
  const lastName = text(body.lastName, 'Cognome', 60);
  const organization = text(body.organization, 'Organizzazione', 100, false);
  const phone = await phoneOf(db, body.phonePrefix, body.phone);
  const type = text(body.type, 'Tipo di evento', 50);
  const { count: known, error: typeErr } = await db.from('event_types')
    .select('position', { count: 'exact', head: true }).eq('name', type);
  if (typeErr) throw typeErr;
  if (!known) throw new UserError('Questo tipo di evento non è più disponibile: ricarica la pagina e scegline un altro');
  const date = text(body.date, 'Data', 10, false);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Data non valida');
  const message = text(body.message, 'Messaggio', 2000);

  const recent = () => db.from('requests').select('id', { count: 'exact', head: true })
    .eq('kind', 'evento').gt('created_at', ago(60 * MINUTE));
  const [mine, all] = await Promise.all([recent().eq('email', email), recent()]);
  if (mine.error) throw mine.error;
  if (all.error) throw all.error;
  if ((mine.count ?? 0) >= 3 || (all.count ?? 0) >= 30) {
    throw new UserError('Hai già inviato più richieste, riprova più tardi', 429);
  }

  const { error } = await db.from('requests').insert({
    kind: 'evento',
    name: `${firstName} ${lastName}`,
    email,
    payload: { firstName, lastName, organization, phone, type, date, message },
    status: 'new',
  });
  if (error) throw error;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
    if (!body || typeof body !== 'object') throw new Error();
  } catch {
    return json({ error: 'Richiesta non valida' }, 400);
  }

  // Campo invisibile alle persone: se è compilato, è un programma automatico.
  if (body.website) return json({ ok: true });

  try {
    const action = body.form === 'newsletter' ? subscribe : body.form === 'evento' ? requestEvent : null;
    if (!action) return json({ error: 'Modulo non valido' }, 400);

    await checkTurnstile(body.turnstileToken);
    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    await action(db, body);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UserError) return json({ error: err.message }, err.status);
    console.error('Errore contact:', err);
    return json({ error: 'Invio non riuscito, riprova più tardi' }, 500);
  }
});
