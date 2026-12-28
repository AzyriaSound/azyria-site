-- Permessi mancanti alle Edge Functions.
-- Online service_role non può leggere né scrivere play_events e requests:
-- ascolti e richieste di canzoni non verrebbero mai salvati.

GRANT SELECT, INSERT ON public.play_events TO service_role;
GRANT SELECT, INSERT ON public.requests TO service_role;

-- Visitatori e utenti: solo i permessi necessari, poi filtrati da RLS.
-- Il totale degli ascolti resta disponibile tramite public_stats().

REVOKE ALL ON public.admins, public.songs, public.contacts, public.requests,
  public.orders, public.play_events FROM anon, authenticated;

GRANT SELECT ON public.songs TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.songs TO authenticated;
GRANT SELECT ON public.admins, public.contacts, public.requests,
  public.orders TO authenticated;

-- Policy create a mano online con altri nomi, sostituite dalle migrazioni precedenti.

DROP POLICY IF EXISTS "public legge i pubblicati" ON public.songs;
DROP POLICY IF EXISTS "utente legge se stesso admin" ON public.admins;

-- Una sola richiesta di canzone per ordine, anche con invii simultanei.

CREATE UNIQUE INDEX IF NOT EXISTS requests_order_id_key
  ON public.requests (order_id);
