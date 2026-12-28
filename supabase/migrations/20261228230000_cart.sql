-- Carrello: un pagamento (orders) può contenere più prodotti (order_items).

ALTER TABLE public.songs ADD COLUMN IF NOT EXISTS instrumental_path text;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_kind_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_kind_check
  CHECK (kind IN ('download', 'canzone', 'carrello'));

CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('download', 'strumentale', 'canzone')),
  song_id uuid REFERENCES public.songs (id),
  amount_cents int,
  -- Solo la canzone su misura non è legata a un brano del catalogo.
  CHECK ((kind = 'canzone') = (song_id IS NULL)),
  UNIQUE NULLS NOT DISTINCT (order_id, kind, song_id)
);
CREATE INDEX order_items_song_id_idx ON public.order_items (song_id);

-- Gli acquisti già fatti diventano ordini con un solo prodotto.
INSERT INTO public.order_items (order_id, kind, song_id, amount_cents)
SELECT id, kind, song_id, amount_cents
FROM public.orders
WHERE (kind = 'download' AND song_id IS NOT NULL) OR (kind = 'canzone' AND song_id IS NULL);

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_items FROM anon, authenticated;
GRANT SELECT ON public.order_items TO authenticated;
GRANT SELECT, INSERT ON public.order_items TO service_role;

CREATE POLICY "admin legge prodotti degli ordini"
ON public.order_items
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = (SELECT auth.uid())));

-- Ordine e prodotti si salvano insieme o per niente.
-- Un evento Stripe ripetuto trova l'ordine già registrato e non cambia nulla.
CREATE FUNCTION public.record_paid_order(
  p_session_id text, p_user_id uuid, p_email text, p_amount_cents int, p_items jsonb
) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_order_id uuid;
BEGIN
  INSERT INTO public.orders (stripe_session_id, kind, user_id, email, amount_cents, status)
  VALUES (p_session_id, 'carrello', p_user_id, p_email, p_amount_cents, 'paid')
  ON CONFLICT (stripe_session_id) DO NOTHING
  RETURNING id INTO v_order_id;

  IF v_order_id IS NULL THEN RETURN; END IF;

  INSERT INTO public.order_items (order_id, kind, song_id, amount_cents)
  SELECT v_order_id, i.kind, i.song_id, i.amount_cents
  FROM jsonb_to_recordset(p_items) AS i(kind text, song_id uuid, amount_cents int);
END;
$$;

REVOKE ALL ON FUNCTION public.record_paid_order(text, uuid, text, int, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paid_order(text, uuid, text, int, jsonb) TO service_role;
