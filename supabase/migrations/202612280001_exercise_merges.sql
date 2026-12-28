-- Exercise merge ledger and functions (migration B of two).
--
-- Lets a user merge one of their custom exercises into a library exercise from
-- the master list (migration A) and undo it later:
--   * custom_exercises.library_id: set on a merged custom row, which is then
--     hidden by the app (the row is kept, never deleted);
--   * exercise_merges: a per-user ledger of exactly which workout_logs and
--     routine entries each merge re-pointed, so unmerge restores them;
--   * merge_custom_exercise / unmerge_custom_exercise: SECURITY INVOKER
--     functions, so RLS applies and a user can only touch their own rows. Each
--     call is one transaction: it either completes or changes nothing.
--
-- How the references are re-pointed (the same ids are used everywhere):
--   * workout_logs.exercise_id (text): rows holding the custom id get the
--     library exercise id (global_exercises.id, e.g. ex_3 or lib_<name>).
--   * routines.exercises (jsonb array): each entry is an object with an "id"
--     key, or a bare string or number; the matching id is replaced in place
--     (shape and order kept). daily_overrides only references routines, so it
--     needs no change.
--   * Every log row of the custom exercise is re-pointed, whatever dates the
--     library exercise is already logged on (workout_logs allows several rows
--     per exercise and date). Several customs of one user may be merged into
--     the same library exercise, in any order; each merge has its own ledger
--     row listing exactly the log ids it moved, so unmerge restores only those.
--   * A routine that already contains the library exercise is NOT re-pointed
--     (that would put the exercise in it twice). It is reported in the result
--     and the custom exercise then stays visible so nothing is hidden with a
--     routine entry left. (Dropping the duplicate entry instead was left out:
--     restoring it exactly would need its position recorded for each entry shape.)
--
-- Privileges: the merge sets custom_exercises.library_id, so this grants UPDATE on
-- that single column (plus an owner-scoped UPDATE policy). To make sure that is
-- all authenticated can update, it first revokes any table-wide UPDATE the project
-- may carry from default grants (the app and onyx-mcp never update custom
-- exercises; they only select, insert and delete). Whether such a grant existed
-- is recorded in onyx_backup.custom_exercises_grants_pre_merge so the rollback can
-- restore it. exercise_merges is new, with owner-only RLS.
--
-- Run migration A first, then this file, both before deploying the app image.
-- Take a database backup first; this file also copies custom_exercises to the
-- onyx_backup schema. Before the first merge in the app, also run
-- supabase/ops/backup_before_merge.sql (copies logs and routines) and use the
-- app's JSON export. Rollback: supabase/rollbacks/202612280001_exercise_merges.down.sql
-- (it refuses while active merges exist; unmerge them in the app first).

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

  select string_agg(format('%s.%s is %s, expected %s', t, c, coalesce(actual, 'missing'), want), '; ') into bad
  from (values
    ('workout_logs', 'exercise_id', 'text'),
    ('routines', 'exercises', 'jsonb'),
    ('custom_exercises', 'user_id', 'uuid'),
    ('workout_logs', 'user_id', 'uuid'),
    ('routines', 'user_id', 'uuid')
  ) as w(t, c, want)
  left join lateral (
    select data_type as actual from information_schema.columns
    where table_schema = 'public' and table_name = w.t and column_name = w.c
  ) a on true
  where actual is distinct from want;
  if bad is not null then
    raise exception 'unexpected column types: %', bad;
  end if;
end
$$;

-- 1. Backup of the table this file alters (outside the schema the API exposes).
create schema if not exists onyx_backup;
revoke all on schema onyx_backup from public, anon, authenticated;
create table if not exists onyx_backup.custom_exercises_pre_merge as
  select * from public.custom_exercises;
alter table onyx_backup.custom_exercises_pre_merge enable row level security;
revoke all on table onyx_backup.custom_exercises_pre_merge from public, anon, authenticated;

-- 2. custom_exercises.library_id, writable by its owner (this column only).
alter table public.custom_exercises add column if not exists library_id text;

-- Record the table-level UPDATE state before changing it (first record is kept).
create table if not exists onyx_backup.custom_exercises_grants_pre_merge (
  role_name text primary key,
  had_table_update boolean not null
);
alter table onyx_backup.custom_exercises_grants_pre_merge enable row level security;
revoke all on table onyx_backup.custom_exercises_grants_pre_merge from public, anon, authenticated;
insert into onyx_backup.custom_exercises_grants_pre_merge (role_name, had_table_update)
values ('authenticated', has_table_privilege('authenticated', 'public.custom_exercises', 'UPDATE')),
       ('anon', has_table_privilege('anon', 'public.custom_exercises', 'UPDATE'))
on conflict (role_name) do nothing;

revoke update on public.custom_exercises from public, anon, authenticated;
grant update (library_id) on public.custom_exercises to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.custom_exercises'::regclass and polname = 'custom_exercises_update_own'
  ) then
    create policy custom_exercises_update_own on public.custom_exercises
      for update to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end
$$;

-- 3. The ledger. One row per merge; undone_at is set instead of deleting.
-- Ids are stored as text or jsonb so the ledger does not depend on the id types
-- of the tables it points at.
create table if not exists public.exercise_merges (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  custom_exercise_id text not null,
  custom_exercise_name text not null,
  library_exercise_id text not null,
  library_id text not null,
  workout_log_ids jsonb not null default '[]'::jsonb,
  routine_changes jsonb not null default '[]'::jsonb,
  skipped jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);

create unique index if not exists exercise_merges_one_active_per_custom
  on public.exercise_merges (user_id, custom_exercise_id) where undone_at is null;

alter table public.exercise_merges enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.exercise_merges'::regclass and polname = 'exercise_merges_select_own') then
    create policy exercise_merges_select_own on public.exercise_merges
      for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (select 1 from pg_policy where polrelid = 'public.exercise_merges'::regclass and polname = 'exercise_merges_insert_own') then
    create policy exercise_merges_insert_own on public.exercise_merges
      for insert to authenticated with check (auth.uid() = user_id);
  end if;
  if not exists (select 1 from pg_policy where polrelid = 'public.exercise_merges'::regclass and polname = 'exercise_merges_update_own') then
    create policy exercise_merges_update_own on public.exercise_merges
      for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end
$$;

revoke all on table public.exercise_merges from public, anon, authenticated;
grant select, insert on table public.exercise_merges to authenticated;
grant update (undone_at) on table public.exercise_merges to authenticated;

-- 4. merge_custom_exercise(custom id, library exercise id) -> jsonb report.
create or replace function public.merge_custom_exercise(p_custom_id text, p_global_id text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_uid uuid := auth.uid();
  v_custom record;
  v_target record;
  v_moved_logs jsonb;
  v_routine_changes jsonb := '[]'::jsonb;
  v_skipped_routines jsonb := '[]'::jsonb;
  v_new jsonb;
  v_orig jsonb;
  v_hidden boolean;
  v_merge_id bigint;
  r record;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  select id, name, library_id into v_custom
  from public.custom_exercises
  where id::text = p_custom_id and user_id = v_uid
  for update;
  if not found then
    raise exception 'custom exercise not found' using errcode = 'P0002';
  end if;
  if v_custom.library_id is not null then
    raise exception 'custom exercise is already merged' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.exercise_merges
    where user_id = v_uid and custom_exercise_id = p_custom_id and undone_at is null
  ) then
    raise exception 'custom exercise has an active merge: unmerge it first' using errcode = 'P0001';
  end if;

  select id, library_id into v_target
  from public.global_exercises
  where id = p_global_id and library_id is not null;
  if not found then
    raise exception 'target is not a library exercise' using errcode = 'P0002';
  end if;

  -- Logs: re-point every row of this user's custom exercise; the moved ids go in
  -- the ledger so unmerge restores exactly these rows (and no other row of the
  -- library exercise, including rows moved by another merge).
  with moved as (
    update public.workout_logs w
    set exercise_id = p_global_id
    where w.user_id = v_uid and w.exercise_id = p_custom_id
    returning w.id
  )
  select coalesce(jsonb_agg(to_jsonb(id)), '[]'::jsonb) into v_moved_logs from moved;

  -- Routines: replace the id in place, one ledger entry per routine with the
  -- original value of each replaced occurrence (in order).
  for r in
    select rt.id as routine_id, rt.exercises
    from public.routines rt
    where rt.user_id = v_uid and jsonb_typeof(rt.exercises) = 'array'
      and exists (
        select 1 from jsonb_array_elements(rt.exercises) e
        where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id
      )
    for update
  loop
    if exists (
      select 1 from jsonb_array_elements(r.exercises) e
      where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_global_id
    ) then
      v_skipped_routines := v_skipped_routines || to_jsonb(r.routine_id);
      continue;
    end if;

    select jsonb_agg(
             case when (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id
                  then case when jsonb_typeof(e) = 'object'
                            then jsonb_set(e, '{id}', to_jsonb(p_global_id))
                            else to_jsonb(p_global_id) end
                  else e end
             order by ord),
           jsonb_agg(case when jsonb_typeof(e) = 'object' then e -> 'id' else e end order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id)
    into v_new, v_orig
    from jsonb_array_elements(r.exercises) with ordinality as t(e, ord);

    update public.routines set exercises = v_new where id = r.routine_id and user_id = v_uid;
    v_routine_changes := v_routine_changes || jsonb_build_object('routine_id', to_jsonb(r.routine_id), 'originals', v_orig);
  end loop;

  -- Hide the custom exercise only when nothing was left behind.
  v_hidden := jsonb_array_length(v_skipped_routines) = 0;
  if v_hidden then
    update public.custom_exercises set library_id = v_target.library_id
    where id::text = p_custom_id and user_id = v_uid;
  end if;

  insert into public.exercise_merges
    (user_id, custom_exercise_id, custom_exercise_name, library_exercise_id, library_id,
     workout_log_ids, routine_changes, skipped)
  values
    (v_uid, p_custom_id, v_custom.name, p_global_id, v_target.library_id,
     v_moved_logs, v_routine_changes,
     jsonb_build_object('routines', v_skipped_routines))
  returning id into v_merge_id;

  return jsonb_build_object(
    'merge_id', v_merge_id,
    'repointed_logs', jsonb_array_length(v_moved_logs),
    'repointed_routines', jsonb_array_length(v_routine_changes),
    'skipped_routines', v_skipped_routines,
    'hidden', v_hidden
  );
end
$fn$;

-- 5. unmerge_custom_exercise(merge id) -> jsonb report. Restores exactly what the
-- ledger recorded; anything changed since (a log deleted, a routine entry removed)
-- is skipped and counted, never invented.
create or replace function public.unmerge_custom_exercise(p_merge_id bigint)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_uid uuid := auth.uid();
  m record;
  v_restored_logs int;
  v_restored_routines int := 0;
  v_unrestored_routines int := 0;
  v_new jsonb;
  v_orig jsonb;
  v_n int;
  c record;
  rt record;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  select * into m from public.exercise_merges
  where id = p_merge_id and user_id = v_uid and undone_at is null
  for update;
  if not found then
    raise exception 'merge not found or already undone' using errcode = 'P0002';
  end if;

  perform 1 from public.custom_exercises
  where id::text = m.custom_exercise_id and user_id = v_uid for update;
  if not found then
    raise exception 'the custom exercise no longer exists; cannot unmerge' using errcode = 'P0002';
  end if;

  with restored as (
    update public.workout_logs w
    set exercise_id = m.custom_exercise_id
    where w.user_id = v_uid and w.exercise_id = m.library_exercise_id
      and to_jsonb(w.id) in (select jsonb_array_elements(m.workout_log_ids))
    returning w.id
  )
  select count(*) into v_restored_logs from restored;

  for c in select value as change from jsonb_array_elements(m.routine_changes)
  loop
    select id, exercises into rt from public.routines
    where user_id = v_uid and to_jsonb(id) = (c.change -> 'routine_id') and jsonb_typeof(exercises) = 'array'
    for update;
    if not found then
      v_unrestored_routines := v_unrestored_routines + 1;
      continue;
    end if;

    v_orig := c.change -> 'originals';
    v_n := jsonb_array_length(v_orig);
    select jsonb_agg(
             case when (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = m.library_exercise_id
                       and rank_in_routine <= v_n
                  then case when jsonb_typeof(e) = 'object'
                            then jsonb_set(e, '{id}', v_orig -> ((rank_in_routine - 1)::int))
                            else v_orig -> ((rank_in_routine - 1)::int) end
                  else e end
             order by ord)
    into v_new
    from (
      select e, ord,
             case when (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = m.library_exercise_id
                  then count(*) filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = m.library_exercise_id)
                       over (order by ord)
                  end as rank_in_routine
      from jsonb_array_elements(rt.exercises) with ordinality as t(e, ord)
    ) x;

    if v_new is distinct from rt.exercises then
      update public.routines set exercises = v_new where id = rt.id and user_id = v_uid;
      v_restored_routines := v_restored_routines + 1;
    else
      v_unrestored_routines := v_unrestored_routines + 1;
    end if;
  end loop;

  update public.custom_exercises set library_id = null
  where id::text = m.custom_exercise_id and user_id = v_uid;

  update public.exercise_merges set undone_at = now() where id = m.id;

  return jsonb_build_object(
    'merge_id', m.id,
    'restored_logs', v_restored_logs,
    'recorded_logs', jsonb_array_length(m.workout_log_ids),
    'restored_routines', v_restored_routines,
    'unrestored_routines', v_unrestored_routines
  );
end
$fn$;

revoke execute on function public.merge_custom_exercise(text, text) from public, anon;
revoke execute on function public.unmerge_custom_exercise(bigint) from public, anon;
grant execute on function public.merge_custom_exercise(text, text) to authenticated;
grant execute on function public.unmerge_custom_exercise(bigint) to authenticated;

-- 6. Assertions: any failure aborts the transaction and nothing is kept.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'custom_exercises' and column_name = 'library_id') then
    raise exception 'custom_exercises.library_id missing';
  end if;
  if (select relrowsecurity from pg_class where oid = 'public.exercise_merges'::regclass) is not true then
    raise exception 'RLS is not enabled on exercise_merges';
  end if;
  if exists (select 1 from pg_proc where proname in ('merge_custom_exercise', 'unmerge_custom_exercise')
             and pronamespace = 'public'::regnamespace and prosecdef) then
    raise exception 'merge functions must be SECURITY INVOKER';
  end if;
  if has_function_privilege('anon', 'public.merge_custom_exercise(text, text)', 'EXECUTE')
     or has_table_privilege('anon', 'public.exercise_merges', 'SELECT') then
    raise exception 'anon must not reach the merge objects';
  end if;
  -- UPDATE on custom_exercises is the one library_id column and nothing else.
  if has_table_privilege('authenticated', 'public.custom_exercises', 'UPDATE')
     or has_table_privilege('anon', 'public.custom_exercises', 'UPDATE') then
    raise exception 'a table-wide UPDATE on custom_exercises is still granted';
  end if;
  if not has_column_privilege('authenticated', 'public.custom_exercises', 'library_id', 'UPDATE') then
    raise exception 'authenticated cannot update custom_exercises.library_id';
  end if;
  if exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.custom_exercises'::regclass and a.attnum > 0 and not a.attisdropped
      and a.attname <> 'library_id'
      and (has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
           or has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE'))
  ) then
    raise exception 'another custom_exercises column is updatable';
  end if;
  if (select count(*) from onyx_backup.custom_exercises_pre_merge) > (select count(*) from public.custom_exercises) then
    raise exception 'custom_exercises lost rows';
  end if;
end
$$;

commit;

-- Checks to run after the commit (all read-only):
--   select relname, relrowsecurity from pg_class where relname = 'exercise_merges';              -- true
--   select polname, polcmd from pg_policy where polrelid = 'public.exercise_merges'::regclass;  -- select, insert, update
--   select proname, prosecdef, proconfig from pg_proc
--     where proname in ('merge_custom_exercise', 'unmerge_custom_exercise');                    -- prosecdef false, search_path set
--   select has_function_privilege('anon', 'public.merge_custom_exercise(text, text)', 'EXECUTE'); -- false
--   select a.attname from pg_attribute a where a.attrelid = 'public.custom_exercises'::regclass
--     and a.attnum > 0 and not a.attisdropped and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE'); -- only library_id
--   select has_table_privilege('authenticated', 'public.custom_exercises', 'UPDATE');           -- false
--   select count(*) from public.exercise_merges;                                                  -- 0 until the first merge
--   select count(*) from public.custom_exercises where library_id is not null;                    -- 0 until the first merge
