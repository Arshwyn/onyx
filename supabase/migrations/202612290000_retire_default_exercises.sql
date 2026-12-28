-- Retire the built-in default exercises (migration C of three).
--
-- The master list (migration A) made every library exercise a row of
-- public.global_exercises, but kept the 15 original defaults (ex_<n>) beside
-- them. This migration removes them: every ex_<n> row becomes, or is replaced by,
-- the library row lib_<library-id>, and everything that stored an ex_<n> id is
-- re-pointed to it, for every account at once. Afterwards no ex_* row exists and
-- nothing references an ex_* id.
--
-- Run it after A and B. It is applied by the project owner (SQL editor), never by
-- the app. Nothing is deleted from workout_logs, routines, exercise_merges or
-- custom_exercises; only exercise ids inside them change, and every change is
-- journalled so the rollback can put back exactly those values.
--
-- How a default maps to its library exercise:
--   * an ex_* row that already has a library_id (set by A's back-fill) maps to
--     that library_id, which must equal the expected target in the table below; its
--     row has no lib_ twin, so it is RENAMED to lib_<library-id> (mode 'rename');
--   * an ex_* row without a library_id (A could not match its short name) maps
--     through the same table, after checking its name; its lib_ row already
--     exists, so the ex_* row is DELETED (mode 'delete');
--   * any other ex_* row, a name that does not match, a library_id that differs
--     from the expected target, or two ex_* rows with one target stops the
--     migration with nothing changed.
-- In both modes the lib_ row ends with the name, category, mechanic, equipment,
-- muscle group and aliases of the current catalog (the seed below; a test keeps it
-- equal to tools/generate-exercise-catalog.mjs output), so default names such as
-- "pull up" or "leg curl" stay as aliases and Review matches still finds them.
--
-- How references are re-pointed (same shapes as the merge functions of B):
--   * workout_logs.exercise_id: rows holding ex_<n> get lib_<library-id>;
--   * routines.exercises (jsonb array): entries that are objects with an "id", or
--     bare strings, are replaced in place (shape and order kept). A routine that
--     already holds the target as well would end up with the exercise twice, so
--     the migration STOPS and lists those routine ids (ids only): remove one of the
--     two entries in the app, then run the file again;
--   * exercise_merges.library_exercise_id (the target of a merge), so unmerge
--     keeps finding the re-pointed logs and routine entries.
--   custom_exercises.library_id holds library ids, never ex_ ids (checked), and
--   daily_overrides only references routines.
--
-- Safety: one transaction; the five affected tables are locked against writes for
-- its few seconds; a preflight stops on any ex_<n> value it was not told about
-- (it scans every text, json and array column of the public schema); assertions
-- at the end abort the whole transaction; full copies of global_exercises,
-- workout_logs, routines, exercise_merges and custom_exercises, the mapping and
-- one journal per table go to the onyx_backup schema (first copy kept).
--
-- Order of operations (A, B and this file before the new app image is deployed):
--   1. Take a database backup (dashboard backup or pg_dump).
--   2. Optional dry run: change the final "commit;" to "rollback;", run the file,
--      read the notices (mapping, counts) and restore "commit;".
--   3. Run this file.
--   4. Deploy the app image. The new image also works if it ships first (it
--      changes nothing while ex_* rows exist), and the previous image keeps working
--      after this file (it reads ids from the database).
--   5. Optional, a day or so later, once every device has reloaded: run this file
--      again. With no ex_* rows left it only re-points ids written meanwhile by a
--      client that still held the old list, and asserts again.
-- Rollback: supabase/rollbacks/202612290000_retire_default_exercises.down.sql.

begin;

-- 0. Preflight: stop early (nothing is changed) if the schema is not as expected.
do $$
declare
  bad text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'global_exercises' and column_name = 'library_id'
  ) then
    raise exception 'run migration A (master exercise list) first: global_exercises.library_id is missing';
  end if;
  if to_regclass('public.exercise_merges') is null then
    raise exception 'run migration B (exercise merges) first: public.exercise_merges is missing';
  end if;

  select string_agg(format('%s.%s is %s, expected %s', t, c, coalesce(actual, 'missing'), want), '; ') into bad
  from (values
    ('global_exercises', 'id', 'text'),
    ('workout_logs', 'id', null),
    ('workout_logs', 'exercise_id', 'text'),
    ('routines', 'id', null),
    ('routines', 'exercises', 'jsonb'),
    ('exercise_merges', 'library_exercise_id', 'text')
  ) as w(t, c, want)
  left join lateral (
    select data_type as actual from information_schema.columns
    where table_schema = 'public' and table_name = w.t and column_name = w.c
  ) a on true
  where actual is distinct from want and not (want is null and actual is not null);
  if bad is not null then
    raise exception 'unexpected column types: %', bad;
  end if;

  if exists (select 1 from pg_constraint where confrelid = 'public.global_exercises'::regclass and contype = 'f') then
    raise exception 'a foreign key points at global_exercises: renaming ids is not safe, stop and review';
  end if;
end
$$;

-- Writers wait for this transaction (reads continue).
lock table public.global_exercises, public.workout_logs, public.routines,
  public.exercise_merges, public.custom_exercises in share row exclusive mode;

-- Same normalisation as the app and migration A.
create or replace function pg_temp.onyx_norm(t text) returns text
  language sql immutable
  as $fn$ select trim(regexp_replace(regexp_replace(lower(t), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g')) $fn$;

-- The id an entry of routines.exercises refers to (object, string or number).
create or replace function pg_temp.onyx_entry_id(e jsonb) returns text
  language sql immutable
  as $fn$ select (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' $fn$;

-- Replaces ids in place using a jsonb object {old id: new id}; shape and order kept.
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

-- Lists "table.column (n rows)" for every text, json or array column of the public
-- schema that holds an ex_<n> value as a whole value or a quoted/listed item. With
-- known_ok the four columns this migration handles are skipped (preflight).
-- Never returns the values themselves.
create or replace function pg_temp.onyx_scan_ex(known_ok boolean) returns text
  language plpgsql
  as $fn$
declare
  r record;
  n bigint;
  leftovers text := '';
begin
  for r in
    select c.table_name, c.column_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and c.data_type in ('text', 'character varying', 'jsonb', 'json', 'ARRAY')
      and not (known_ok and (c.table_name, c.column_name) in (
        ('global_exercises', 'id'), ('workout_logs', 'exercise_id'),
        ('routines', 'exercises'), ('exercise_merges', 'library_exercise_id')))
    order by c.table_name, c.column_name
  loop
    execute format('select count(*) from public.%I where %I::text ~ %L',
                   r.table_name, r.column_name, '(^|["{,])ex_[0-9]+($|["},])') into n;
    if n > 0 then
      leftovers := leftovers || format('%s.%s (%s rows) ', r.table_name, r.column_name, n);
    end if;
  end loop;
  return nullif(trim(leftovers), '');
end
$fn$;

do $$
declare
  leftovers text := pg_temp.onyx_scan_ex(true);
begin
  if leftovers is not null then
    raise exception 'ex_<n> values were found outside the places this migration handles: %', leftovers;
  end if;
end
$$;

-- 1. Backups, kept outside the schema the API exposes. The first copy is kept if
-- the migration is run again.
create schema if not exists onyx_backup;
revoke all on schema onyx_backup from public, anon, authenticated;

create table if not exists onyx_backup.global_exercises_pre_retire as select * from public.global_exercises;
create table if not exists onyx_backup.workout_logs_pre_retire as select * from public.workout_logs;
create table if not exists onyx_backup.routines_pre_retire as select * from public.routines;
create table if not exists onyx_backup.exercise_merges_pre_retire as select * from public.exercise_merges;
create table if not exists onyx_backup.custom_exercises_pre_retire as select * from public.custom_exercises;

-- The mapping, kept for the rollback and for a later sweep run.
create table if not exists onyx_backup.retired_exercise_ids (
  ex_id text primary key,
  global_id text not null,
  library_id text not null,
  mode text not null check (mode in ('rename', 'delete'))
);
-- One journal per table: which row changed from which id to which id.
create table if not exists onyx_backup.retire_log_changes (
  row_id text not null, ex_id text not null, new_id text not null, run_at timestamptz not null default now()
);
create table if not exists onyx_backup.retire_routine_changes (
  row_id text not null, ex_id text not null, new_id text not null, run_at timestamptz not null default now()
);
create table if not exists onyx_backup.retire_merge_changes (
  row_id text not null, ex_id text not null, new_id text not null, run_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'global_exercises_pre_retire', 'workout_logs_pre_retire', 'routines_pre_retire',
    'exercise_merges_pre_retire', 'custom_exercises_pre_retire', 'retired_exercise_ids',
    'retire_log_changes', 'retire_routine_changes', 'retire_merge_changes'
  ] loop
    execute format('alter table onyx_backup.%I enable row level security', t);
    execute format('revoke all on table onyx_backup.%I from public, anon, authenticated', t);
  end loop;
end
$$;

-- 2. The 15 library exercises the defaults map to, staged in a temporary table
-- (dropped at the end of the transaction).
create temp table _retire_seed (
  id text primary key,
  name text not null,
  category text,
  mechanic text,
  library_id text not null unique,
  equipment text,
  muscle_group text,
  aliases text[]
) on commit drop;

-- Generated by tools/generate-exercise-catalog.mjs from library commit bb23e63eb1ffb52d192842584e12abadb783ffe4.
-- Do not edit by hand: regenerate instead.
-- Columns: id, name, category, mechanic, library_id, equipment, muscle_group, aliases.
insert into _retire_seed (id, name, category, mechanic, library_id, equipment, muscle_group, aliases) values
  ('lib_barbell-bench-press', 'Barbell Bench Press', 'Chest', 'compound', 'barbell-bench-press', 'Barbell', 'Chest', array['bench press']::text[]),
  ('lib_barbell-deadlift', 'Barbell Deadlift', 'Glutes', 'compound', 'barbell-deadlift', 'Barbell', 'Glutes', array['barbell dead lift', 'deadlift']::text[]),
  ('lib_barbell-overhead-press', 'Barbell Overhead Press', 'Shoulders', 'compound', 'barbell-overhead-press', 'Barbell', 'Shoulders', array['overhead press']::text[]),
  ('lib_barbell-squat', 'Barbell Squat', 'Quads', 'compound', 'barbell-squat', 'Barbell', 'Quads', array['back squat', 'squat']::text[]),
  ('lib_cable-rope-face-pulls', 'Cable Rope Face Pulls', 'Shoulders', 'compound', 'cable-rope-face-pulls', 'Cable', 'Shoulders', array['face pull']::text[]),
  ('lib_cable-rope-pushdown', 'Cable Rope Pushdown', 'Triceps', 'isolation', 'cable-rope-pushdown', 'Cable', 'Triceps', array['cable rope push down', 'tricep extension']::text[]),
  ('lib_dumbbell-alternating-forward-lunge', 'Dumbbell Alternating Forward Lunge', 'Quads', 'compound', 'dumbbell-alternating-forward-lunge', 'Dumbbell', 'Quads', array['lunges']::text[]),
  ('lib_dumbbell-curl', 'Dumbbell Curl', 'Biceps', 'compound', 'dumbbell-curl', 'Dumbbell', 'Biceps', array['bicep curl']::text[]),
  ('lib_dumbbell-lateral-raise', 'Dumbbell Lateral Raise', 'Shoulders', 'isolation', 'dumbbell-lateral-raise', 'Dumbbell', 'Shoulders', array['dumbbell lat raises', 'dumbbell lateral raises', 'lateral raise']::text[]),
  ('lib_dumbbell-row-unilateral', 'Dumbbell Row Unilateral', 'Back', 'compound', 'dumbbell-row-unilateral', 'Dumbbell', 'Back', array['dumbbell row']::text[]),
  ('lib_machine-leg-press', 'Machine Leg Press', 'Quads', 'compound', 'machine-leg-press', 'Machine', 'Quads', array['leg press']::text[]),
  ('lib_machine-seated-calf-raise', 'Machine Seated Calf Raise', 'Calves', 'isolation', 'machine-seated-calf-raise', 'Machine', 'Calves', array['calf raise']::text[]),
  ('lib_parallel-bar-dips', 'Parallel Bar Dips', 'Chest', 'compound', 'parallel-bar-dips', 'Bodyweight', 'Chest', array['dip', 'dips']::text[]),
  ('lib_pull-ups', 'Pull Ups', 'Back', 'compound', 'pull-ups', 'Bodyweight', 'Back', array['pull up', 'pullups']::text[]),
  ('lib_seated-leg-curl', 'Seated Leg Curl', 'Hamstrings', 'isolation', 'seated-leg-curl', 'Bodyweight', 'Hamstrings', array['leg curl']::text[]);

-- The expected mapping of the 15 defaults: id, name, library target. For a row A
-- already back-filled, its library_id must equal the target here; for a row A could
-- not match (no library_id) its name must match and this table gives the target.
create temp table _explicit_map (
  ex_id text primary key,
  ex_name text not null,
  library_id text not null
) on commit drop;
insert into _explicit_map (ex_id, ex_name, library_id) values
  ('ex_1', 'Squat', 'barbell-squat'),
  ('ex_2', 'Bench Press', 'barbell-bench-press'),
  ('ex_3', 'Deadlift', 'barbell-deadlift'),
  ('ex_4', 'Overhead Press', 'barbell-overhead-press'),
  ('ex_5', 'Dumbbell Row', 'dumbbell-row-unilateral'),
  ('ex_6', 'Lunges', 'dumbbell-alternating-forward-lunge'),
  ('ex_7', 'Pull Up', 'pull-ups'),
  ('ex_8', 'Dips', 'parallel-bar-dips'),
  ('ex_9', 'Lateral Raise', 'dumbbell-lateral-raise'),
  ('ex_10', 'Bicep Curl', 'dumbbell-curl'),
  ('ex_11', 'Tricep Extension', 'cable-rope-pushdown'),
  ('ex_12', 'Leg Press', 'machine-leg-press'),
  ('ex_13', 'Leg Curl', 'seated-leg-curl'),
  ('ex_14', 'Calf Raise', 'machine-seated-calf-raise'),
  ('ex_15', 'Face Pull', 'cable-rope-face-pulls');

-- 3. The mapping for the ex_* rows still present (a sweep run has none).
do $$
declare
  r record;
  v_target text;
  v_mode text;
begin
  for r in
    select g.id, g.name, g.library_id, e.ex_name, e.library_id as want
    from public.global_exercises g
    left join _explicit_map e on e.ex_id = g.id
    where g.id like 'ex\_%'
    order by g.id
  loop
    if r.library_id is not null then
      v_target := r.library_id;
      if r.want is not null and r.want <> r.library_id then
        raise exception '% has library_id % but the expected target is %', r.id, r.library_id, r.want;
      end if;
    elsif r.want is not null then
      if pg_temp.onyx_norm(r.name) <> pg_temp.onyx_norm(r.ex_name) then
        raise exception '% is named "%" but "%" was expected: stop and review the mapping', r.id, r.name, r.ex_name;
      end if;
      v_target := r.want;
    else
      raise exception '% ("%") has no library target: stop and extend the mapping', r.id, r.name;
    end if;

    if not exists (select 1 from _retire_seed where library_id = v_target) then
      raise exception '% maps to %, which is not one of the expected library exercises', r.id, v_target;
    end if;
    if exists (select 1 from onyx_backup.retired_exercise_ids where library_id = v_target and ex_id <> r.id) then
      raise exception 'two default exercises map to %', v_target;
    end if;

    if exists (select 1 from public.global_exercises where id = 'lib_' || v_target) then
      v_mode := 'delete';
      if (select library_id from public.global_exercises where id = 'lib_' || v_target) is distinct from v_target
         or r.library_id is not null then
        raise exception 'lib_% and % both claim library id %', v_target, r.id, v_target;
      end if;
    else
      v_mode := 'rename';
      if exists (select 1 from public.global_exercises where library_id = v_target and id <> r.id) then
        raise exception 'another row already holds library id % (target of %)', v_target, r.id;
      end if;
    end if;

    insert into onyx_backup.retired_exercise_ids (ex_id, global_id, library_id, mode)
    values (r.id, 'lib_' || v_target, v_target, v_mode)
    on conflict (ex_id) do nothing;
    raise notice 'mapping: % ("%") -> lib_% (%)', r.id, r.name, v_target, v_mode;
  end loop;
end
$$;

-- 4. A routine holding both an ex_* entry and its target would get a duplicate.
do $$
declare
  clash text;
begin
  select string_agg(id, ', ' order by id) into clash
  from (
    select distinct r.id::text as id
    from public.routines r
    join onyx_backup.retired_exercise_ids m on true
    where jsonb_typeof(r.exercises) = 'array'
      and exists (select 1 from jsonb_array_elements(r.exercises) a where pg_temp.onyx_entry_id(a) = m.ex_id)
      and exists (select 1 from jsonb_array_elements(r.exercises) b where pg_temp.onyx_entry_id(b) = m.global_id)
  ) s;
  if clash is not null then
    raise exception 'routines (id: %) hold both a default exercise and its library twin; remove one entry in the app and run again', clash;
  end if;
end
$$;

-- 5. Re-point the references, journalling every changed row.
do $$
declare
  m jsonb;
  n_logs bigint := (select count(*) from public.workout_logs);
  n_routines bigint := (select count(*) from public.routines);
  n_merges bigint := (select count(*) from public.exercise_merges);
  n bigint;
begin
  select coalesce(jsonb_object_agg(ex_id, global_id), '{}'::jsonb) into m from onyx_backup.retired_exercise_ids;

  with changed as (
    update public.workout_logs w
    set exercise_id = r.global_id
    from onyx_backup.retired_exercise_ids r
    where w.exercise_id = r.ex_id
    returning w.id::text as row_id, r.ex_id, r.global_id
  )
  insert into onyx_backup.retire_log_changes (row_id, ex_id, new_id)
  select row_id, ex_id, global_id from changed;
  get diagnostics n = row_count;
  raise notice 'workout_logs re-pointed: %', n;

  with hits as (
    select rt.id, r.ex_id, r.global_id
    from public.routines rt
    join onyx_backup.retired_exercise_ids r
      on jsonb_typeof(rt.exercises) = 'array'
     and exists (select 1 from jsonb_array_elements(rt.exercises) e where pg_temp.onyx_entry_id(e) = r.ex_id)
  ),
  journal as (
    insert into onyx_backup.retire_routine_changes (row_id, ex_id, new_id)
    select id::text, ex_id, global_id from hits
    returning 1
  )
  update public.routines rt
  set exercises = pg_temp.onyx_repoint(rt.exercises, m)
  where rt.id in (select id from hits);
  get diagnostics n = row_count;
  raise notice 'routines re-pointed: %', n;

  with changed as (
    update public.exercise_merges em
    set library_exercise_id = r.global_id
    from onyx_backup.retired_exercise_ids r
    where em.library_exercise_id = r.ex_id
    returning em.id::text as row_id, r.ex_id, r.global_id
  )
  insert into onyx_backup.retire_merge_changes (row_id, ex_id, new_id)
  select row_id, ex_id, global_id from changed;
  get diagnostics n = row_count;
  raise notice 'exercise_merges re-pointed: %', n;

  if (select count(*) from public.workout_logs) <> n_logs
     or (select count(*) from public.routines) <> n_routines
     or (select count(*) from public.exercise_merges) <> n_merges then
    raise exception 'a row count changed while re-pointing';
  end if;
end
$$;

-- 6. The canonical rows. Only while the ex_* row is still there.
-- 6a. lib_ row already exists: refresh it from the catalog, delete the ex_* row.
update public.global_exercises g
set name = s.name, category = s.category, mechanic = s.mechanic,
    equipment = s.equipment, muscle_group = s.muscle_group, aliases = s.aliases
from onyx_backup.retired_exercise_ids m
join _retire_seed s on s.library_id = m.library_id
where m.mode = 'delete' and g.id = m.global_id
  and exists (select 1 from public.global_exercises x where x.id = m.ex_id);

delete from public.global_exercises g
using onyx_backup.retired_exercise_ids m
where m.mode = 'delete' and g.id = m.ex_id;

-- 6b. Only the ex_* row exists: it becomes the lib_ row.
update public.global_exercises g
set id = m.global_id, name = s.name, category = s.category, mechanic = s.mechanic,
    library_id = s.library_id, equipment = s.equipment, muscle_group = s.muscle_group, aliases = s.aliases
from onyx_backup.retired_exercise_ids m
join _retire_seed s on s.library_id = m.library_id
where m.mode = 'rename' and g.id = m.ex_id;

-- 7. Assertions: any failure aborts the whole transaction, nothing is kept.
do $$
declare
  leftovers text;
begin
  if exists (select 1 from public.global_exercises where id like 'ex\_%') then
    raise exception 'an ex_* row is left in global_exercises';
  end if;
  if exists (
    select 1 from onyx_backup.retired_exercise_ids m
    where (select count(*) from public.global_exercises g where g.id = m.global_id and g.library_id = m.library_id) <> 1
  ) then
    raise exception 'a target library row is missing or has the wrong library_id';
  end if;
  if (select count(*) from public.global_exercises) <> (select count(library_id) from public.global_exercises) then
    raise exception 'a global_exercises row has no library_id';
  end if;
  if exists (select library_id from public.global_exercises group by library_id having count(*) > 1) then
    raise exception 'duplicate library_id';
  end if;
  if (select count(*) from onyx_backup.global_exercises_pre_retire where id like 'lib\_%')
     > (select count(*) from public.global_exercises where id like 'lib\_%') then
    raise exception 'lib_* rows were lost';
  end if;

  if exists (select 1 from public.workout_logs where exercise_id like 'ex\_%') then
    raise exception 'a workout log still holds an ex_* id';
  end if;
  if exists (
    select 1 from public.routines r, jsonb_array_elements(r.exercises) e
    where jsonb_typeof(r.exercises) = 'array' and pg_temp.onyx_entry_id(e) like 'ex\_%'
  ) then
    raise exception 'a routine still holds an ex_* id';
  end if;
  if exists (select 1 from public.exercise_merges where library_exercise_id like 'ex\_%') then
    raise exception 'a merge record still points at an ex_* id';
  end if;
  if exists (
    select 1 from onyx_backup.retire_log_changes j
    join public.workout_logs w on w.id::text = j.row_id
    where w.exercise_id <> j.new_id
  ) then
    raise exception 'a journalled log no longer holds its new id';
  end if;
  leftovers := pg_temp.onyx_scan_ex(false);
  if leftovers is not null then
    raise exception 'ex_<n> values are left in: %', leftovers;
  end if;
end
$$;

commit;

-- Checks to run after the commit (all read-only):
--   select count(*) from public.global_exercises where id like 'ex\_%';                                  -- 0
--   select count(*), count(library_id) from public.global_exercises;                                      -- equal (the library size)
--   select * from onyx_backup.retired_exercise_ids order by ex_id;                                        -- 15 rows: ex id, lib id, mode
--   select count(*) from public.workout_logs where exercise_id like 'ex\_%';                              -- 0
--   select count(*) from public.routines r, jsonb_array_elements(r.exercises) e
--     where jsonb_typeof(r.exercises) = 'array'
--       and (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' like 'ex\_%';       -- 0
--   select count(*) from public.exercise_merges where library_exercise_id like 'ex\_%';                   -- 0
--   select (select count(*) from onyx_backup.retire_log_changes) as logs,
--          (select count(*) from onyx_backup.retire_routine_changes) as routine_entries,
--          (select count(*) from onyx_backup.retire_merge_changes) as merges;                             -- what changed
--   select has_table_privilege('authenticated', 'public.global_exercises', 'INSERT');                     -- false
