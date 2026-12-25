create extension if not exists pgcrypto;

create table admins (user_id uuid primary key references auth.users(id));

create table songs (
  id uuid primary key default gen_random_uuid(),
  slug text unique,
  title text not null,
  status text not null default 'limbo' check (status in ('limbo','published')),
  tags text[] not null default '{}',
  story text, lyrics_it text, lyrics_en text,
  duration_s int,
  stream_path text,
  master_path text,
  cover_path text,
  source text default 'upload',
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create index songs_tags_idx on songs using gin (tags);
create index songs_status_idx on songs (status, published_at desc);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  name text, email text not null unique,
  consent_marketing boolean not null default false,
  consent_text text, consent_at timestamptz,
  confirmed boolean not null default false,
  source text, created_at timestamptz not null default now()
);

create table requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('evento','canzone')),
  name text, email text not null,
  payload jsonb not null default '{}',
  order_id uuid,
  status text not null default 'new',
  created_at timestamptz not null default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  stripe_session_id text unique not null,
  kind text not null check (kind in ('download','canzone')),
  song_id uuid references songs(id),
  email text, amount_cents int,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

create table play_events (
  song_id uuid references songs(id) on delete cascade,
  visitor_hash text not null,
  day date not null default current_date,
  primary key (song_id, visitor_hash, day)
);
