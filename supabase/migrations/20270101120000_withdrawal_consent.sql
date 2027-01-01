-- Consenso alla perdita del diritto di recesso sui file MP3, chiesto nel carrello prima del pagamento.
-- Si conserva il testo accettato, così resta la prova anche se un giorno cambia.
ALTER TABLE public.orders
  ADD COLUMN withdrawal_consent_version text,
  ADD COLUMN withdrawal_consent_text text,
  ADD COLUMN withdrawal_consent_at timestamptz,
  -- Invio dell'email di conferma: null finché non è partita.
  ADD COLUMN confirmation_sent_at timestamptz;

GRANT SELECT, UPDATE (confirmation_sent_at) ON public.orders TO service_role;

DROP FUNCTION public.record_paid_order(text, uuid, text, int, jsonb);

-- Il consenso è facoltativo: la canzone su misura da sola non lo richiede.
CREATE FUNCTION public.record_paid_order(
  p_session_id text, p_user_id uuid, p_email text, p_amount_cents int, p_items jsonb,
  p_consent_version text DEFAULT NULL, p_consent_text text DEFAULT NULL, p_consent_at timestamptz DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_order_id uuid;
BEGIN
  INSERT INTO public.orders (stripe_session_id, kind, user_id, email, amount_cents, status,
    withdrawal_consent_version, withdrawal_consent_text, withdrawal_consent_at)
  VALUES (p_session_id, 'carrello', p_user_id, p_email, p_amount_cents, 'paid',
    p_consent_version, p_consent_text, p_consent_at)
  ON CONFLICT (stripe_session_id) DO NOTHING
  RETURNING id INTO v_order_id;

  IF v_order_id IS NULL THEN RETURN; END IF;

  INSERT INTO public.order_items (order_id, kind, song_id, amount_cents)
  SELECT v_order_id, i.kind, i.song_id, i.amount_cents
  FROM jsonb_to_recordset(p_items) AS i(kind text, song_id uuid, amount_cents int);
END;
$$;

REVOKE ALL ON FUNCTION public.record_paid_order(text, uuid, text, int, jsonb, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paid_order(text, uuid, text, int, jsonb, text, text, timestamptz) TO service_role;
