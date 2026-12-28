-- Collega gli ordini all'account di chi compra.
-- Gli acquisti fatti senza accesso restano validi e si ritrovano tramite l'email.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL;

UPDATE public.orders SET email = lower(email) WHERE email <> lower(email);

CREATE INDEX IF NOT EXISTS orders_user_id_idx ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS orders_email_idx ON public.orders (email);

-- Nessuna nuova policy: i clienti leggono i propri acquisti solo dalla funzione
-- my-purchases, perché orders contiene anche gli identificativi di pagamento.
