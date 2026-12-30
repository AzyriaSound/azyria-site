-- Elenco dei tag di una categoria, se è stato personalizzato dal backoffice.
-- Le categorie senza riga usano l'elenco di partenza in src/js/tags.js.
create table public.tag_lists (
  category text primary key check (length(category) between 1 and 50),
  tags jsonb not null check (jsonb_typeof(tags) = 'array' and jsonb_array_length(tags) <= 300) -- [{ name, en }]
);

alter table public.tag_lists enable row level security;
revoke all on public.tag_lists from anon, authenticated;
grant select on public.tag_lists to anon, authenticated, service_role;
grant insert, update, delete on public.tag_lists to authenticated;

create policy "tutti leggono gli elenchi dei tag" on public.tag_lists
  for select to anon, authenticated using (true);
create policy "admin aggiunge gli elenchi dei tag" on public.tag_lists
  for insert to authenticated
  with check (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
create policy "admin modifica gli elenchi dei tag" on public.tag_lists
  for update to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
create policy "admin elimina gli elenchi dei tag" on public.tag_lists
  for delete to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
