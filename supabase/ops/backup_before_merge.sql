-- Backup to run once before the first merge is applied in the app (after
-- migrations A and B). Copies the user tables a merge can change into the
-- onyx_backup schema, which the API does not expose. Read-only on the source
-- tables; safe to re-run (the first copy is kept: each table is created only if
-- it does not exist; drop a copy yourself to refresh it).
--
-- Restore (only if a merge went wrong and unmerge cannot fix it): compare with
-- the copy and update the affected rows by id, e.g.
--   update public.workout_logs w set exercise_id = b.exercise_id
--   from onyx_backup.workout_logs_pre_merge b where w.id = b.id and w.exercise_id <> b.exercise_id;
--   update public.routines r set exercises = b.exercises
--   from onyx_backup.routines_pre_merge b where r.id = b.id and r.exercises <> b.exercises;

begin;

create schema if not exists onyx_backup;
revoke all on schema onyx_backup from public, anon, authenticated;

create table if not exists onyx_backup.workout_logs_pre_merge as select * from public.workout_logs;
create table if not exists onyx_backup.routines_pre_merge as select * from public.routines;
create table if not exists onyx_backup.custom_exercises_pre_merge as select * from public.custom_exercises;

alter table onyx_backup.workout_logs_pre_merge enable row level security;
alter table onyx_backup.routines_pre_merge enable row level security;
alter table onyx_backup.custom_exercises_pre_merge enable row level security;
revoke all on table onyx_backup.workout_logs_pre_merge, onyx_backup.routines_pre_merge,
  onyx_backup.custom_exercises_pre_merge from public, anon, authenticated;

commit;

-- Row counts per user, to compare before and after (read-only):
--   select user_id, count(*) from public.workout_logs group by user_id;
--   select user_id, count(*) from public.routines group by user_id;
--   select user_id, count(*) from public.custom_exercises group by user_id;
