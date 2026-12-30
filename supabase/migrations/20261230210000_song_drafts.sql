-- Bozze dei brani già pubblicati: modifiche salvate dal backoffice che il sito non mostra ancora.
-- Stanno fuori da songs, che i visitatori possono leggere.
create table public.song_drafts (
  song_id uuid primary key references public.songs (id) on delete cascade,
  changes jsonb not null default '{}' check (jsonb_typeof(changes) = 'object'), -- solo i campi modificati
  cover_path text, -- nel bucket privato limbo
  updated_at timestamptz not null default now()
);

alter table public.song_drafts enable row level security;
revoke all on public.song_drafts from anon, authenticated;
grant select, insert, update, delete on public.song_drafts to authenticated;
grant all on public.song_drafts to service_role;

create policy "solo gli admin gestiscono le bozze" on public.song_drafts
  for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.admins a where a.user_id = (select auth.uid())));
