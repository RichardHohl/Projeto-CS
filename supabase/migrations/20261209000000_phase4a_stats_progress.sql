-- Phase 4A: new per-player stats + real job progress.
-- All additive — no existing data is touched.

alter table match_players
  add column if not exists assists integer not null default 0,
  add column if not exists flash_assists integer not null default 0,
  add column if not exists kast_percent numeric(5,1) not null default 0,
  add column if not exists rating numeric(5,2) not null default 0,
  add column if not exists multi_kills_2 integer not null default 0,
  add column if not exists multi_kills_3 integer not null default 0,
  add column if not exists multi_kills_4 integer not null default 0,
  add column if not exists aces integer not null default 0,
  add column if not exists clutch_lost integer not null default 0,
  add column if not exists utility_damage numeric(7,1) not null default 0;

alter table jobs
  add column if not exists progress integer not null default 0
    check (progress >= 0 and progress <= 100),
  add column if not exists stage text not null default 'na fila';
