-- Rollback for 202612310000_restrict_library_writes.sql: removes the library id
-- check and puts back the write grants that were recorded. No data changes.

begin;

drop trigger if exists custom_exercises_library_id_check on public.custom_exercises;
drop function if exists public.check_custom_library_id();

do $$
declare
  g record;
begin
  if to_regclass('onyx_backup.global_exercises_grants_pre_restrict') is not null then
    for g in select role_name, privilege from onyx_backup.global_exercises_grants_pre_restrict loop
      execute format('grant %s on public.global_exercises to %I', g.privilege, g.role_name);
    end loop;
  end if;
end
$$;

commit;
