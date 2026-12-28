-- Library ids and the shared master list: hardening.
--
--   * custom_exercises.library_id only accepts NULL or a library id of the
--     master list (global_exercises.library_id), checked by a trigger;
--   * users keep SELECT on global_exercises and lose the write privileges that
--     default grants may have given them (RLS has no write policy either way).
--
-- No row is added, changed or deleted. Safe to run again. Run after migrations
-- A and B; take a database backup first. Deploy order with the app image does
-- not matter. Rollback:
-- supabase/rollbacks/202612310000_restrict_library_writes.down.sql

begin;

-- 0. Preflight: stop early (nothing is changed) if something is not as expected.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'custom_exercises' and column_name = 'library_id') then
    raise exception 'run migrations A and B first';
  end if;
  if exists (
    select 1 from public.custom_exercises c
    where c.library_id is not null
      and not exists (select 1 from public.global_exercises g where g.library_id = c.library_id)
  ) then
    raise exception 'custom_exercises holds a library_id that is not in the master list; nothing was changed';
  end if;
end
$$;

-- 1. Record the write grants before removing them (the first record is kept).
create schema if not exists onyx_backup;
revoke all on schema onyx_backup from public, anon, authenticated;
create table if not exists onyx_backup.global_exercises_grants_pre_restrict (
  role_name text not null,
  privilege text not null,
  primary key (role_name, privilege)
);
alter table onyx_backup.global_exercises_grants_pre_restrict enable row level security;
revoke all on table onyx_backup.global_exercises_grants_pre_restrict from public, anon, authenticated;
insert into onyx_backup.global_exercises_grants_pre_restrict (role_name, privilege)
select r.role_name, p.privilege
from unnest(array['anon', 'authenticated']) as r(role_name)
cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(privilege)
where has_table_privilege(r.role_name, 'public.global_exercises', p.privilege)
on conflict do nothing;

revoke insert, update, delete, truncate, references, trigger on public.global_exercises
  from public, anon, authenticated;

-- 2. The library id check. The column is read through to_jsonb so the function
-- keeps working if a rollback of migration B drops the column.
create or replace function public.check_custom_library_id()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_library_id text := to_jsonb(new) ->> 'library_id';
begin
  if v_library_id is not null
     and not exists (select 1 from public.global_exercises where library_id = v_library_id) then
    raise exception 'unknown library id' using errcode = '23514';
  end if;
  return new;
end
$fn$;

drop trigger if exists custom_exercises_library_id_check on public.custom_exercises;
create trigger custom_exercises_library_id_check
  before insert or update on public.custom_exercises
  for each row execute function public.check_custom_library_id();

-- 3. Assertions: any failure aborts the transaction and nothing is kept.
do $$
declare
  p text;
begin
  foreach p in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
    if has_table_privilege('authenticated', 'public.global_exercises', p)
       or has_table_privilege('anon', 'public.global_exercises', p) then
      raise exception '% on global_exercises is still granted', p;
    end if;
  end loop;
  if not has_table_privilege('authenticated', 'public.global_exercises', 'SELECT') then
    raise exception 'authenticated lost SELECT on global_exercises';
  end if;
  if not exists (select 1 from pg_trigger
                 where tgrelid = 'public.custom_exercises'::regclass and tgname = 'custom_exercises_library_id_check') then
    raise exception 'the library id check is missing';
  end if;
end
$$;

commit;
