-- Voci del menu "Tipo di evento" nel modulo eventi, modificabili dal backoffice.
create table public.event_types (
  position int primary key,
  name text not null unique check (name = btrim(name) and length(name) between 1 and 50)
);

alter table public.event_types enable row level security;
revoke all on public.event_types from anon, authenticated;
grant select on public.event_types to anon, authenticated, service_role;
grant insert, delete on public.event_types to authenticated;

create policy "tutti leggono i tipi di evento" on public.event_types
  for select to anon, authenticated using (true);
create policy "admin aggiunge i tipi di evento" on public.event_types
  for insert to authenticated
  with check (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
create policy "admin elimina i tipi di evento" on public.event_types
  for delete to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));

-- Sostituisce tutto l'elenco in un colpo solo: se una voce non va bene, resta quello di prima.
-- Usa i permessi di chi la chiama, quindi funziona solo per gli amministratori.
create function public.set_event_types(names text[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.admins a where a.user_id = (select auth.uid())) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if coalesce(cardinality(names), 0) not between 1 and 50 then
    raise exception 'Elenco non valido';
  end if;
  delete from public.event_types where true;
  insert into public.event_types (position, name)
  select t.n, btrim(t.name) from unnest(names) with ordinality as t(name, n);
end $$;
revoke all on function public.set_event_types(text[]) from public, anon;
grant execute on function public.set_event_types(text[]) to authenticated;

insert into public.event_types (position, name) values
  (1, 'Serata / Rave'), (2, 'Cerimonia / Ritiro'), (3, 'Festival'), (4, 'Evento privato');

-- I prefissi telefonici restano nel modulo, ma non si modificano più dal backoffice.
drop function public.set_phone_prefixes(jsonb);
drop policy "admin aggiunge i prefissi" on public.phone_prefixes;
drop policy "admin elimina i prefissi" on public.phone_prefixes;
revoke insert, delete on public.phone_prefixes from authenticated;

-- "removed": brano tolto dal sito ma già acquistato. Resta solo per chi lo ha comprato.
alter table public.songs drop constraint songs_status_check;
alter table public.songs add constraint songs_status_check
  check (status in ('limbo', 'published', 'removed'));
grant select, update, delete on public.songs to service_role;
