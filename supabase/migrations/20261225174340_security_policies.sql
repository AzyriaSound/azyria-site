
-- RLS su tutte le tabelle applicative

ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.play_events ENABLE ROW LEVEL SECURITY;

-- Admin: può leggere soltanto il proprio identificativo

DROP POLICY IF EXISTS "admin legge il proprio profilo"
ON public.admins;

CREATE POLICY "admin legge il proprio profilo"
ON public.admins
FOR SELECT
TO authenticated
USING (user_id = auth.uid());

-- Catalogo pubblico

DROP POLICY IF EXISTS "pubblico legge i pubblicati"
ON public.songs;

CREATE POLICY "pubblico legge i pubblicati"
ON public.songs
FOR SELECT
TO anon, authenticated
USING (status = 'published');

-- Gestione brani riservata all'amministratore

DROP POLICY IF EXISTS "admin gestisce brani"
ON public.songs;

CREATE POLICY "admin gestisce brani"
ON public.songs
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
);

-- Contatti: lettura solo amministratore

DROP POLICY IF EXISTS "admin legge contatti"
ON public.contacts;

CREATE POLICY "admin legge contatti"
ON public.contacts
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
);

-- Richieste: lettura solo amministratore

DROP POLICY IF EXISTS "admin legge richieste"
ON public.requests;

CREATE POLICY "admin legge richieste"
ON public.requests
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
);

-- Ordini: lettura solo amministratore

DROP POLICY IF EXISTS "admin legge ordini"
ON public.orders;

CREATE POLICY "admin legge ordini"
ON public.orders
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
);

-- Permessi di lettura e gestione del catalogo

GRANT SELECT ON public.songs TO anon, authenticated;

GRANT INSERT, UPDATE, DELETE
ON public.songs TO authenticated;

GRANT SELECT ON public.admins TO authenticated;

GRANT SELECT ON public.contacts,
public.requests,
public.orders TO authenticated;

-- Statistiche pubbliche aggregate

-- Online la funzione esiste già e restituisce json: il tipo non si può cambiare
-- con CREATE OR REPLACE, quindi va prima eliminata.
DROP FUNCTION IF EXISTS public.public_stats();

CREATE OR REPLACE FUNCTION public.public_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'songs',
    (SELECT count(*) FROM public.songs
     WHERE status = 'published'),
    'plays',
    (SELECT count(*) FROM public.play_events)
  );
$$;

REVOKE ALL ON FUNCTION public.public_stats() FROM PUBLIC;

GRANT EXECUTE
ON FUNCTION public.public_stats()
TO anon, authenticated;

-- Storage: lettura pubblica solo dei contenuti pubblici

DROP POLICY IF EXISTS "pubblico legge covers e stream"
ON storage.objects;

CREATE POLICY "pubblico legge covers e stream"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (
  bucket_id IN ('covers', 'stream')
);

-- Storage: gestione riservata agli amministratori

DROP POLICY IF EXISTS "admin gestisce i bucket"
ON storage.objects;

CREATE POLICY "admin gestisce i bucket"
ON storage.objects
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.admins a
    WHERE a.user_id = auth.uid()
  )
);

