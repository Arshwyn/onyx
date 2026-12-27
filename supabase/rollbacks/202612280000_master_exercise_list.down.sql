-- Rollback for 202612280000_master_exercise_list.sql (migration A).
--
-- Roll back migration B first if it was applied (this script refuses otherwise).
-- Removes the lib_* rows the migration inserted, clears the four columns on the
-- ex_* rows and drops them. Every other row and column is left alone, and the
-- onyx_backup copy is kept.
--
-- It refuses to run if any workout log or routine already uses a lib_* id,
-- because deleting those rows would orphan that history. In that case keep the
-- migration in place, or re-point those rows yourself before rolling back.

begin;

do $$
declare
  n bigint;
begin
  if to_regclass('public.exercise_merges') is not null then
    raise exception 'public.exercise_merges exists: roll back migration B first';
  end if;

  select count(*) into n from public.workout_logs where exercise_id like 'lib\_%';
  if n > 0 then
    raise exception '% workout_logs rows use lib_* exercise ids; rolling back would orphan them', n;
  end if;

  select count(*) into n from public.routines where exercises::text like '%"lib\_%';
  if n > 0 then
    raise exception '% routines reference lib_* exercise ids; rolling back would orphan them', n;
  end if;
end
$$;

delete from public.global_exercises where id like 'lib\_%' and library_id = substr(id, 5);

drop index if exists public.global_exercises_library_id_key;

alter table public.global_exercises
  drop column if exists library_id,
  drop column if exists equipment,
  drop column if exists muscle_group,
  drop column if exists aliases;

-- Verify against the backup: the table must be exactly what it was.
do $$
begin
  if exists (
    select 1 from onyx_backup.global_exercises_pre_list b
    where not exists (select 1 from public.global_exercises g where g.id = b.id)
  ) or (select count(*) from public.global_exercises) <> (select count(*) from onyx_backup.global_exercises_pre_list) then
    raise exception 'global_exercises does not match the backup after rollback';
  end if;
end
$$;

commit;
