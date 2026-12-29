-- Voci del menu dei prefissi nel modulo eventi, modificabili dal backoffice.
create table public.phone_prefixes (
  position int primary key,
  country text not null unique check (country = btrim(country) and length(country) between 1 and 60),
  prefix text not null check (prefix ~ '^\+[1-9][0-9]{0,3}$')
);

alter table public.phone_prefixes enable row level security;
revoke all on public.phone_prefixes from anon, authenticated;
grant select on public.phone_prefixes to anon, authenticated, service_role;
grant insert, delete on public.phone_prefixes to authenticated;

create policy "tutti leggono i prefissi" on public.phone_prefixes
  for select to anon, authenticated using (true);
create policy "admin aggiunge i prefissi" on public.phone_prefixes
  for insert to authenticated
  with check (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
create policy "admin elimina i prefissi" on public.phone_prefixes
  for delete to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));

-- Sostituisce tutto l'elenco in un colpo solo: se una voce non va bene, resta quello di prima.
-- Usa i permessi di chi la chiama, quindi funziona solo per gli amministratori.
create function public.set_phone_prefixes(items jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.admins a where a.user_id = (select auth.uid())) then
    raise exception 'Accesso negato' using errcode = '42501';
  end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 300 then
    raise exception 'Elenco non valido';
  end if;
  delete from public.phone_prefixes where true;
  insert into public.phone_prefixes (position, country, prefix)
  select i.n, btrim(i.item ->> 'country'), btrim(i.item ->> 'prefix')
  from jsonb_array_elements(items) with ordinality as i(item, n);
end $$;
revoke all on function public.set_phone_prefixes(jsonb) from public, anon;
grant execute on function public.set_phone_prefixes(jsonb) to authenticated;

insert into public.phone_prefixes (position, country, prefix)
select row_number() over (order by country <> 'Italia', country), country, prefix
from (values
  ('Italia', '+39'), ('Albania', '+355'), ('Argentina', '+54'), ('Australia', '+61'), ('Austria', '+43'),
  ('Belgio', '+32'), ('Brasile', '+55'), ('Bulgaria', '+359'), ('Canada', '+1'), ('Cechia', '+420'),
  ('Cipro', '+357'), ('Croazia', '+385'), ('Danimarca', '+45'), ('Estonia', '+372'), ('Finlandia', '+358'),
  ('Francia', '+33'), ('Germania', '+49'), ('Giappone', '+81'), ('Grecia', '+30'), ('India', '+91'),
  ('Irlanda', '+353'), ('Lettonia', '+371'), ('Lituania', '+370'), ('Lussemburgo', '+352'), ('Malta', '+356'),
  ('Messico', '+52'), ('Norvegia', '+47'), ('Paesi Bassi', '+31'), ('Perù', '+51'), ('Polonia', '+48'),
  ('Portogallo', '+351'), ('Regno Unito', '+44'), ('Romania', '+40'), ('San Marino', '+378'), ('Serbia', '+381'),
  ('Slovacchia', '+421'), ('Slovenia', '+386'), ('Spagna', '+34'), ('Stati Uniti', '+1'), ('Svezia', '+46'),
  ('Svizzera', '+41'), ('Turchia', '+90'), ('Ucraina', '+380'), ('Ungheria', '+36')
) as v(country, prefix);
