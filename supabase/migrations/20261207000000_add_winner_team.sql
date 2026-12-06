-- Add winner_team to rounds: 'A' = team that started on T, 'B' = started on CT.
-- Needed because sides swap at halftime/OT, so winner ('T'/'CT' side) alone
-- doesn't identify the winning team.
alter table rounds add column if not exists winner_team text check (winner_team in ('A','B'));
