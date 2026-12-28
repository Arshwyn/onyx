-- Unmerge restores routine entries by position.
--
-- Replaces merge_custom_exercise and unmerge_custom_exercise (from
-- 202612280001_exercise_merges.sql). Merge now also records each re-pointed
-- routine entry's position and its other fields in exercise_merges.routine_changes;
-- unmerge uses them to restore that entry rather than the first entry holding
-- the library exercise, which may be one added to the routine afterwards.
--
-- Functions only: no table, column, policy, grant or data changes. Merges
-- recorded before this file have no positions and unmerge as before. The app
-- does not read the new keys, so this file and the app image can be deployed in
-- either order. Safe to run again. Running migration B again puts the earlier
-- functions back, so run this file after it in that case.
--
-- Run after migration B. Rollback:
-- supabase/rollbacks/202612300000_unmerge_by_position.down.sql

begin;

-- 0. Preflight: stop early (nothing is changed) without migration B.
do $$
begin
  if to_regclass('public.exercise_merges') is null
     or to_regprocedure('public.merge_custom_exercise(text, text)') is null
     or to_regprocedure('public.unmerge_custom_exercise(bigint)') is null then
    raise exception 'run migration B (exercise merges) first';
  end if;
end
$$;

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
  v_positions jsonb;
  v_rest jsonb;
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

  -- Routines: replace the id in place, one ledger entry per routine with, for
  -- each replaced entry in order: its original id value, its position in the
  -- array (from 0) and its other fields, so unmerge can find that entry again.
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
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id),
           jsonb_agg(ord - 1 order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id),
           jsonb_agg(case when jsonb_typeof(e) = 'object' then e - 'id' else 'null'::jsonb end order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id)
    into v_new, v_orig, v_positions, v_rest
    from jsonb_array_elements(r.exercises) with ordinality as t(e, ord);

    update public.routines set exercises = v_new where id = r.routine_id and user_id = v_uid;
    v_routine_changes := v_routine_changes || jsonb_build_object(
      'routine_id', to_jsonb(r.routine_id), 'originals', v_orig, 'positions', v_positions, 'rest', v_rest);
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
  v_at int;
  v_claimed int[];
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
    if c.change ? 'positions' then
      -- For each recorded entry pick one holding the library exercise: the same
      -- other fields first, then the closest to the recorded position. On a tie
      -- the later one, since an entry inserted before it pushes it down.
      v_new := rt.exercises;
      v_claimed := '{}';
      for k in 0 .. v_n - 1
      loop
        select (ord - 1)::int into v_at
        from jsonb_array_elements(rt.exercises) with ordinality as t(e, ord)
        where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = m.library_exercise_id
          and (ord - 1)::int <> all (v_claimed)
        order by
          (case when jsonb_typeof(e) = 'object' then e - 'id' else 'null'::jsonb end)
            is distinct from (c.change -> 'rest' -> k),
          abs(ord - 1 - (c.change -> 'positions' ->> k)::int),
          ord desc
        limit 1;
        exit when not found;
        v_claimed := v_claimed || v_at;
        v_new := jsonb_set(v_new, array[v_at::text],
          case when jsonb_typeof(v_new -> v_at) = 'object'
               then jsonb_set(v_new -> v_at, '{id}', v_orig -> k)
               else v_orig -> k end);
      end loop;
    else
      -- Merged before positions were recorded: the first ones, in order.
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
    end if;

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

-- Assertions: any failure aborts the transaction and nothing is kept.
do $$
begin
  if exists (select 1 from pg_proc where proname in ('merge_custom_exercise', 'unmerge_custom_exercise')
             and pronamespace = 'public'::regnamespace
             and (prosecdef or proconfig is null)) then
    raise exception 'merge functions must be SECURITY INVOKER with a fixed search_path';
  end if;
  if has_function_privilege('anon', 'public.merge_custom_exercise(text, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.unmerge_custom_exercise(bigint)', 'EXECUTE') then
    raise exception 'anon must not reach the merge functions';
  end if;
  if not has_function_privilege('authenticated', 'public.merge_custom_exercise(text, text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.unmerge_custom_exercise(bigint)', 'EXECUTE') then
    raise exception 'authenticated cannot run the merge functions';
  end if;
end
$$;

commit;
