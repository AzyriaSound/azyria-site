-- Registro dei download: una riga ogni volta che il server consegna il link di un file acquistato e il download parte.
-- La prima riga di un prodotto è il momento in cui il cliente perde il diritto di recesso.
create table public.downloads (
  id bigint generated always as identity primary key,
  order_item_id uuid not null references public.order_items (id) on delete cascade,
  -- Da dove è partito: da solo dopo il pagamento, pulsante della pagina "grazie", catalogo, "I miei brani".
  source text not null check (source in ('automatico', 'grazie', 'catalogo', 'account')),
  created_at timestamptz not null default now()
);
create index downloads_order_item_id_idx on public.downloads (order_item_id);

alter table public.downloads enable row level security;
revoke all on public.downloads from anon, authenticated, service_role;
grant select on public.downloads to authenticated;
-- Il server può solo aggiungere righe: il registro non si modifica.
grant select, insert on public.downloads to service_role;

create policy "admin legge il registro dei download"
on public.downloads
for select
to authenticated
using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
