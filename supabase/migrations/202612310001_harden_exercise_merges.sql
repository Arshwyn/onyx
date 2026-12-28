-- Merge function hardening and a sturdier unmerge.
--
--   * merge_custom_exercise is now SECURITY DEFINER with an empty search_path,
--     so users no longer need (and lose) INSERT on the exercise_merges ledger:
--     only the merge writes it. The function takes the user from auth.uid() and
--     every statement is filtered to that user's rows.
--   * A merge marks each routine entry it re-points, and unmerge restores the
--     marked entry even after entries were inserted beside it or its sets and
--     reps were edited.
--
-- No table, column or row changes. Merges recorded before this file unmerge as
-- before. Safe to run again. Running migration B or 202612300000 again brings
-- back earlier functions, so run this file after either. Run after
-- 202612300000; take a database backup first. Deploy order with the app image
-- does not matter (an older app drops the marks when it saves a routine, which
-- only falls back to the earlier matching). Rollback:
-- supabase/rollbacks/202612310001_harden_exercise_merges.down.sql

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
security definer
set search_path = ''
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
  v_marks jsonb;
  v_token text;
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

  -- Routines: replace the id in place and mark each replaced object entry with
  -- a "mergeMark" the app keeps when it saves the routine. One ledger entry per
  -- routine with, for each replaced entry in order: its original id value, its
  -- position in the array (from 0), its other fields and its mark (null for a
  -- bare id), so unmerge can find that entry again.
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

    v_token := gen_random_uuid()::text;
    select jsonb_agg(
             case when (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id
                  then case when jsonb_typeof(e) = 'object'
                            then jsonb_set(e, '{id}', to_jsonb(p_global_id))
                                 || jsonb_build_object('mergeMark', v_token || ':' || ord)
                            else to_jsonb(p_global_id) end
                  else e end
             order by ord),
           jsonb_agg(case when jsonb_typeof(e) = 'object' then e -> 'id' else e end order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id),
           jsonb_agg(ord - 1 order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id),
           jsonb_agg(case when jsonb_typeof(e) = 'object' then e - 'id' - 'mergeMark' else 'null'::jsonb end order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id),
           jsonb_agg(case when jsonb_typeof(e) = 'object' then to_jsonb(v_token || ':' || ord) else 'null'::jsonb end order by ord)
             filter (where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = p_custom_id)
    into v_new, v_orig, v_positions, v_rest, v_marks
    from jsonb_array_elements(r.exercises) with ordinality as t(e, ord);

    update public.routines set exercises = v_new where id = r.routine_id and user_id = v_uid;
    v_routine_changes := v_routine_changes || jsonb_build_object(
      'routine_id', to_jsonb(r.routine_id), 'originals', v_orig, 'positions', v_positions, 'rest', v_rest, 'marks', v_marks);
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
      -- For each recorded entry pick one holding the library exercise: the one
      -- carrying its mark; else (bare id, mark dropped by another writer, or a
      -- merge without marks) the same other fields first, then the closest to
      -- the recorded position, and on a tie in distance the later one. That
      -- fallback can pick an entry added later, for example one inserted at the
      -- recorded position.
      v_new := rt.exercises;
      v_claimed := '{}';
      for k in 0 .. v_n - 1
      loop
        select (ord - 1)::int into v_at
        from jsonb_array_elements(rt.exercises) with ordinality as t(e, ord)
        where (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' = m.library_exercise_id
          and (ord - 1)::int <> all (v_claimed)
        order by
          (e ->> 'mergeMark' = c.change -> 'marks' ->> k) is not true,
          (case when jsonb_typeof(e) = 'object' then e - 'id' - 'mergeMark' else 'null'::jsonb end)
            is distinct from (c.change -> 'rest' -> k),
          abs(ord - 1 - (c.change -> 'positions' ->> k)::int),
          ord desc
        limit 1;
        exit when not found;
        v_claimed := v_claimed || v_at;
        v_new := jsonb_set(v_new, array[v_at::text],
          case when jsonb_typeof(v_new -> v_at) = 'object'
               then jsonb_set(v_new -> v_at, '{id}', v_orig -> k) - 'mergeMark'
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

-- The ledger is written by the merge function only.
drop policy if exists exercise_merges_insert_own on public.exercise_merges;
revoke insert on table public.exercise_merges from public, anon, authenticated;

-- Assertions: any failure aborts the transaction and nothing is kept.
do $$
begin
  if not exists (select 1 from pg_proc where oid = 'public.merge_custom_exercise(text, text)'::regprocedure
                 and prosecdef and proconfig is not null) then
    raise exception 'the merge function must be SECURITY DEFINER with a fixed search_path';
  end if;
  if exists (select 1 from pg_proc where oid = 'public.unmerge_custom_exercise(bigint)'::regprocedure
             and (prosecdef or proconfig is null)) then
    raise exception 'the unmerge function must stay SECURITY INVOKER with a fixed search_path';
  end if;
  if has_function_privilege('anon', 'public.merge_custom_exercise(text, text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.unmerge_custom_exercise(bigint)', 'EXECUTE') then
    raise exception 'anon must not reach the merge functions';
  end if;
  if not has_function_privilege('authenticated', 'public.merge_custom_exercise(text, text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.unmerge_custom_exercise(bigint)', 'EXECUTE') then
    raise exception 'authenticated cannot run the merge functions';
  end if;
  if has_table_privilege('authenticated', 'public.exercise_merges', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.exercise_merges', 'INSERT') then
    raise exception 'authenticated can still insert into exercise_merges';
  end if;
end
$$;

commit;
