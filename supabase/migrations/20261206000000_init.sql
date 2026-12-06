-- Initial schema for the CS2 demo analyzer MVP.
-- Apply in the Supabase dashboard: SQL Editor -> paste this file -> Run.
-- (Or with the Supabase CLI: `supabase db push`.)

-- A parsed demo = one match.
create table if not exists matches (
  id            uuid primary key default gen_random_uuid(),
  map_name      text not null,
  server_name   text,
  total_rounds  integer not null default 0,
  score_t       integer not null default 0,
  score_ct      integer not null default 0,
  demo_filename text,
  created_at    timestamptz not null default now()
);

-- Known players, keyed by their SteamID64. Later this links to auth users.
create table if not exists players (
  steamid64  text primary key,
  name       text not null,
  created_at timestamptz not null default now()
);

-- Per-player stats for one match.
create table if not exists match_players (
  match_id                  uuid not null references matches(id) on delete cascade,
  steamid64                 text not null references players(steamid64),
  side                      text check (side in ('T','CT')),
  kills                     integer not null default 0,
  deaths                    integer not null default 0,
  kd                        numeric(6,3) not null default 0,
  adr                       numeric(7,1) not null default 0,
  headshot_percent          numeric(5,1) not null default 0,
  opening_duels_won         integer not null default 0,
  opening_duels_lost        integer not null default 0,
  opening_duel_win_percent  numeric(5,1) not null default 0,
  kills_per_round           numeric(5,2) not null default 0,
  clutches                  integer not null default 0,
  grenades_thrown           integer not null default 0,
  mvps                      integer not null default 0,
  rounds_played             integer not null default 0,
  primary key (match_id, steamid64)
);

-- One row per round.
create table if not exists rounds (
  match_id       uuid not null references matches(id) on delete cascade,
  round_number   integer not null,
  winner         text check (winner in ('T','CT')),
  end_tick       bigint,
  t_score_after  integer,
  ct_score_after integer,
  primary key (match_id, round_number)
);

-- One row per kill/death event (includes teamkills and world kills).
create table if not exists kills (
  id               bigint generated always as identity primary key,
  match_id         uuid not null references matches(id) on delete cascade,
  round_number     integer,
  tick             bigint,
  attacker_steamid text,
  attacker_name    text,
  victim_steamid   text,
  victim_name      text,
  weapon           text,
  headshot         boolean not null default false,
  is_teamkill      boolean not null default false,
  is_world_kill    boolean not null default false,
  attacker_x       real, attacker_y real, attacker_z real,
  victim_x         real, victim_y   real, victim_z   real,
  noscope          boolean not null default false,
  thrusmoke        boolean not null default false,
  penetration      boolean not null default false,
  revenge          boolean not null default false,
  dominated        boolean not null default false
);
create index if not exists kills_match_idx on kills(match_id);
create index if not exists kills_attacker_idx on kills(attacker_steamid);
create index if not exists kills_victim_idx on kills(victim_steamid);

-- One row per damage event (player_hurt), used for ADR and damage timelines.
create table if not exists damage_events (
  id               bigint generated always as identity primary key,
  match_id         uuid not null references matches(id) on delete cascade,
  round_number     integer,
  tick             bigint,
  attacker_steamid text,
  victim_steamid   text,
  damage           integer not null default 0,
  hitgroup         text,
  weapon           text
);
create index if not exists damage_match_idx on damage_events(match_id);
create index if not exists damage_attacker_idx on damage_events(attacker_steamid);
