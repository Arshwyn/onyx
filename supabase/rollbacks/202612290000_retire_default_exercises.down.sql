-- Rollback for 202612290000_retire_default_exercises.sql (migration C).
--
-- Puts the 15 ex_* rows back and re-points the ids that migration C changed:
--   * global_exercises: ex_* rows are restored from onyx_backup (a renamed row
--     goes back to its ex_* id; a lib_ row that C refreshed gets its earlier values);
--   * workout_logs, routines and exercise_merges: exactly the rows C journalled get
--     their ex_* id back, one entry at a time inside a routine (other edits of a
--     routine are kept). References made since to a lib_ row that C created by
--     renaming (those rows disappear again) are pointed back at the ex_* row too,
--     otherwise they would be orphaned. A routine that, since C, holds such an
--     entry twice keeps both (it is not de-duplicated).
-- It stops, changing nothing, if the backup or the mapping is missing. Afterwards
-- the backup and journal tables are kept, renamed with a "_rolled_back_<time>"
-- suffix, so migration C can be applied again later from a clean state.
--
-- Roll back this file before A or B (their rollbacks refuse while lib_ ids are used).

begin;

do $$
begin
  if to_regclass('onyx_backup.retired_exercise_ids') is null
     or to_regclass('onyx_backup.global_exercises_pre_retire') is null
     or to_regclass('onyx_backup.retire_log_changes') is null
     or to_regclass('onyx_backup.retire_routine_changes') is null
     or to_regclass('onyx_backup.retire_merge_changes') is null then
    raise exception 'the migration C backup tables are missing: nothing to roll back';
  end if;
  if not exists (select 1 from onyx_backup.retired_exercise_ids) then
    raise exception 'the mapping is empty: nothing to roll back';
  end if;
  if exists (
    select 1 from onyx_backup.retired_exercise_ids m
    where not exists (select 1 from onyx_backup.global_exercises_pre_retire b where b.id = m.ex_id)
  ) then
    raise exception 'an ex_* row is missing from the backup: stop and review';
  end if;
end
$$;

lock table public.global_exercises, public.workout_logs, public.routines,
  public.exercise_merges in share row exclusive mode;

create or replace function pg_temp.onyx_entry_id(e jsonb) returns text
  language sql immutable
  as $fn$ select (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' $fn$;

create or replace function pg_temp.onyx_repoint(entries jsonb, m jsonb) returns jsonb
  language sql immutable
  as $fn$
    select coalesce(jsonb_agg(
      case
        when jsonb_typeof(e) = 'object' and m ->> (e ->> 'id') is not null
          then jsonb_set(e, '{id}', to_jsonb(m ->> (e ->> 'id')))
        when jsonb_typeof(e) = 'string' and m ->> (e #>> '{}') is not null
          then to_jsonb(m ->> (e #>> '{}'))
        else e
      end order by ord), '[]'::jsonb)
    from jsonb_array_elements(entries) with ordinality as t(e, ord)
  $fn$;

-- 1. global_exercises. Renamed rows go first (this frees their unique library_id).
delete from public.global_exercises g
using onyx_backup.retired_exercise_ids m
where m.mode = 'rename' and g.id = m.global_id;

update public.global_exercises g
set name = b.name, category = b.category, mechanic = b.mechanic,
    equipment = b.equipment, muscle_group = b.muscle_group, aliases = b.aliases
from onyx_backup.retired_exercise_ids m
join onyx_backup.global_exercises_pre_retire b on b.id = m.global_id
where m.mode = 'delete' and g.id = m.global_id;

insert into public.global_exercises
select (jsonb_populate_record(null::public.global_exercises, to_jsonb(b))).*
from onyx_backup.global_exercises_pre_retire b
join onyx_backup.retired_exercise_ids m on m.ex_id = b.id
where not exists (select 1 from public.global_exercises g where g.id = m.ex_id);

-- 2. workout_logs: the journalled rows, then any later use of a renamed lib_ row.
update public.workout_logs w
set exercise_id = j.ex_id
from onyx_backup.retire_log_changes j
where w.id::text = j.row_id and w.exercise_id = j.new_id;

update public.workout_logs w
set exercise_id = m.ex_id
from onyx_backup.retired_exercise_ids m
where m.mode = 'rename' and w.exercise_id = m.global_id;

-- 3. routines: entry by entry.
update public.routines rt
set exercises = pg_temp.onyx_repoint(rt.exercises, (
  select jsonb_object_agg(d.new_id, d.ex_id)
  from (select distinct ex_id, new_id from onyx_backup.retire_routine_changes where row_id = rt.id::text) d))
where jsonb_typeof(rt.exercises) = 'array'
  and rt.id::text in (select row_id from onyx_backup.retire_routine_changes);

update public.routines rt
set exercises = pg_temp.onyx_repoint(rt.exercises, (
  select jsonb_object_agg(global_id, ex_id) from onyx_backup.retired_exercise_ids where mode = 'rename'))
where jsonb_typeof(rt.exercises) = 'array'
  and exists (
    select 1 from jsonb_array_elements(rt.exercises) e
    join onyx_backup.retired_exercise_ids m on m.mode = 'rename' and pg_temp.onyx_entry_id(e) = m.global_id
  );

-- 4. exercise_merges.
update public.exercise_merges em
set library_exercise_id = j.ex_id
from onyx_backup.retire_merge_changes j
where em.id::text = j.row_id and em.library_exercise_id = j.new_id;

update public.exercise_merges em
set library_exercise_id = m.ex_id
from onyx_backup.retired_exercise_ids m
where m.mode = 'rename' and em.library_exercise_id = m.global_id;

-- 5. Verify, then keep the backups under a new name.
do $$
declare
  suffix text := '_rolled_back_' || to_char(now(), 'YYYYMMDDHH24MISS');
  t text;
begin
  if (select count(*) from public.global_exercises where id like 'ex\_%')
     <> (select count(*) from onyx_backup.retired_exercise_ids) then
    raise exception 'the ex_* rows were not all restored';
  end if;
  if exists (
    select 1 from onyx_backup.retired_exercise_ids m
    join onyx_backup.global_exercises_pre_retire b on b.id = m.ex_id
    left join public.global_exercises g on g.id = m.ex_id
    where g.id is null or g.name is distinct from b.name or g.library_id is distinct from b.library_id
  ) then
    raise exception 'a restored global_exercises row differs from the backup';
  end if;
  if exists (select 1 from public.workout_logs w join onyx_backup.retired_exercise_ids m
             on m.mode = 'rename' and w.exercise_id = m.global_id) then
    raise exception 'a workout log still points at a removed lib_ row';
  end if;
  if exists (
    select 1 from public.routines r, jsonb_array_elements(r.exercises) e, onyx_backup.retired_exercise_ids m
    where jsonb_typeof(r.exercises) = 'array' and m.mode = 'rename' and pg_temp.onyx_entry_id(e) = m.global_id
  ) then
    raise exception 'a routine still points at a removed lib_ row';
  end if;
  if exists (select 1 from public.exercise_merges em join onyx_backup.retired_exercise_ids m
             on m.mode = 'rename' and em.library_exercise_id = m.global_id) then
    raise exception 'a merge record still points at a removed lib_ row';
  end if;
  if exists (
    select 1 from onyx_backup.retire_log_changes j
    join public.workout_logs w on w.id::text = j.row_id
    where w.exercise_id <> j.ex_id
  ) then
    raise exception 'a journalled log did not get its ex_* id back';
  end if;

  foreach t in array array[
    'global_exercises_pre_retire', 'workout_logs_pre_retire', 'routines_pre_retire',
    'exercise_merges_pre_retire', 'custom_exercises_pre_retire', 'retired_exercise_ids',
    'retire_log_changes', 'retire_routine_changes', 'retire_merge_changes'
  ] loop
    execute format('alter table onyx_backup.%I rename to %I', t, t || suffix);
  end loop;
end
$$;

commit;

-- Checks to run after the commit (all read-only):
--   select id, name, library_id from public.global_exercises where id like 'ex\_%' order by id;  -- the 15 defaults
--   select count(*) from public.workout_logs where exercise_id in (select id from public.global_exercises where id like 'ex\_%');
