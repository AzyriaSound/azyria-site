-- La funzione contact salva le iscrizioni alla newsletter e le richieste di eventi.

GRANT SELECT, INSERT, UPDATE ON public.contacts TO service_role;

CREATE INDEX IF NOT EXISTS requests_created_at_idx ON public.requests (created_at DESC);
