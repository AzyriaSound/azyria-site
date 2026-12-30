-- Brano nato strumentale: non ha testi né una versione strumentale da vendere a parte.
alter table public.songs add column is_instrumental boolean not null default false;
