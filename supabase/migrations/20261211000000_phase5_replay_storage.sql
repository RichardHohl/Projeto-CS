-- Phase 5: replay position data moves from Postgres JSONB to Supabase
-- Storage (one gzipped file per match). matches.replay_path points to the
-- object; rounds.positions stays for backward compatibility with matches
-- saved before this migration (new saves write NULL there).

alter table matches add column if not exists replay_path text;

-- Private bucket "replays". Objects are uploaded by the service role
-- (bypasses RLS); users only need read (signed URLs) and delete
-- (match deletion removes the file). Object paths are
-- "<user_id>/<match_id>.json.gz", so foldername(name)[1] = owner.

create policy "replays_owner_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'replays'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "replays_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'replays'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
