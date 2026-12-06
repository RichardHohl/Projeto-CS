-- Phase 4B: replay 2D — per-round position samples (JSONB) + bomb ticks.
-- Additive only; RLS on `rounds` already isolates via the parent match.

alter table rounds
  add column if not exists positions jsonb,
  add column if not exists bomb_planted_tick bigint,
  add column if not exists bomb_defused_tick bigint,
  add column if not exists bomb_exploded_tick bigint;
