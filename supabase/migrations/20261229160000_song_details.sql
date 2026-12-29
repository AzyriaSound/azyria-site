-- Testo in lingua originale, testo sincronizzato (.lrc), lingua e artista di ogni brano.
-- Le colonne lyrics_it e lyrics_en restano come copia di ciò che c'era prima.
alter table public.songs
  add column artist text not null default 'Azyria' check (artist <> ''),
  add column language text check (language ~ '^[a-z]{2,3}(-[A-Za-z]{2,4})?$'),
  add column lyrics text,
  add column synced_lyrics text;

update public.songs set lyrics = lyrics_it, language = 'it' where lyrics_it is not null;
