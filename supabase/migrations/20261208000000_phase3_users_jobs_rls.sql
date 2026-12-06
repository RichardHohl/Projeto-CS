-- Phase 3: user ownership + job queue + Row Level Security.
--
-- RLS explained in 3 lines each (also documented in SPEC.md):
--   matches:      a user can only SELECT/INSERT/UPDATE/DELETE rows where
--                 user_id = their auth.uid().
--   match_players/rounds/kills/damage_events: access is allowed only if the
--                 parent match belongs to the user (checked via EXISTS on
--                 matches.user_id = auth.uid()).
--   players:      shared catalog of steamids — readable by everyone,
--                 writable only by the service role (no policy = denied
--                 for anon/auth; inserts go through the API/worker).
--   jobs:         each user sees and manages only their own jobs.

alter table matches add column if not exists user_id uuid references auth.users(id) on delete cascade;
create index if not exists matches_user_idx on matches(user_id);

create table if not exists jobs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  filename     text not null,
  status       text not null default 'pending'
               check (status in ('pending','processing','done','failed')),
  error        text,
  match_id     uuid references matches(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists jobs_user_idx on jobs(user_id);
create index if not exists jobs_status_idx on jobs(status) where status in ('pending','processing');

-- ---------- RLS ----------
alter table matches enable row level security;
alter table match_players enable row level security;
alter table rounds enable row level security;
alter table kills enable row level security;
alter table damage_events enable row level security;
alter table players enable row level security;
alter table jobs enable row level security;

-- matches: owner-only access
create policy "matches_owner_select" on matches
  for select to authenticated using (user_id = auth.uid());
create policy "matches_owner_insert" on matches
  for insert to authenticated with check (user_id = auth.uid());
create policy "matches_owner_update" on matches
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "matches_owner_delete" on matches
  for delete to authenticated using (user_id = auth.uid());

-- child tables: access only through ownership of the parent match
create policy "match_players_via_match" on match_players
  for all to authenticated
  using (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()));

create policy "rounds_via_match" on rounds
  for all to authenticated
  using (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()));

create policy "kills_via_match" on kills
  for all to authenticated
  using (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()));

create policy "damage_events_via_match" on damage_events
  for all to authenticated
  using (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = match_id and m.user_id = auth.uid()));

-- players: everyone can read the shared steamid catalog; writes are
-- service-role only (no authenticated policy).
create policy "players_read_all" on players
  for select to authenticated using (true);

-- jobs: owner-only
create policy "jobs_owner_select" on jobs
  for select to authenticated using (user_id = auth.uid());
create policy "jobs_owner_insert" on jobs
  for insert to authenticated with check (user_id = auth.uid());
create policy "jobs_owner_update" on jobs
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "jobs_owner_delete" on jobs
  for delete to authenticated using (user_id = auth.uid());
