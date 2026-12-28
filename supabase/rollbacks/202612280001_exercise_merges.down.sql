-- Rollback for 202612280001_exercise_merges.sql (migration B).
--
-- Refuses while any merge is active: unmerge those in the app first (Settings,
-- Review matches), otherwise the re-pointed logs and routines would keep the
-- library ids with no way back. The ledger table is kept (renamed) as a record
-- if it holds history; an empty one is dropped. The onyx_backup copy of
-- custom_exercises is kept.

begin;

do $$
begin
  if to_regclass('public.exercise_merges') is not null then
    if exists (select 1 from public.exercise_merges where undone_at is null) then
      raise exception 'active merges exist: unmerge them in the app first';
    end if;
  end if;
  if exists (select 1 from public.custom_exercises where library_id is not null) then
    raise exception 'merged (hidden) custom exercises exist: unmerge them in the app first';
  end if;
end
$$;

drop function if exists public.merge_custom_exercise(text, text);
drop function if exists public.unmerge_custom_exercise(bigint);

do $$
begin
  if to_regclass('public.exercise_merges') is not null then
    if (select count(*) from public.exercise_merges) = 0 then
      drop table public.exercise_merges;
    else
      -- keep the history, out of the API's reach
      alter table public.exercise_merges set schema onyx_backup;
      alter table onyx_backup.exercise_merges rename to exercise_merges_history;
      revoke all on table onyx_backup.exercise_merges_history from public, anon, authenticated;
    end if;
  end if;
end
$$;

drop policy if exists custom_exercises_update_own on public.custom_exercises;
revoke update (library_id) on public.custom_exercises from authenticated;
alter table public.custom_exercises drop column if exists library_id;

-- Restore a table-wide UPDATE grant if migration B found and removed one.
do $$
begin
  if to_regclass('onyx_backup.custom_exercises_grants_pre_merge') is not null then
    if exists (select 1 from onyx_backup.custom_exercises_grants_pre_merge where role_name = 'authenticated' and had_table_update) then
      grant update on public.custom_exercises to authenticated;
    end if;
    if exists (select 1 from onyx_backup.custom_exercises_grants_pre_merge where role_name = 'anon' and had_table_update) then
      grant update on public.custom_exercises to anon;
    end if;
  end if;
end
$$;

commit;
