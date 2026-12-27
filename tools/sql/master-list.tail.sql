
-- 4. Back-fill existing ex_* rows. A row is matched only when its normalised name
-- equals the normalised name or an alias of exactly ONE library exercise, and that
-- library exercise is claimed by exactly one ex_* row. Anything else stays as it is.
create temp table _ex_match on commit drop as
with ex as (
  select id, pg_temp.onyx_norm(name) as n
  from public.global_exercises
  where id like 'ex\_%' and library_id is null
),
cand as (
  select distinct ex.id as ex_id, s.library_id
  from ex
  join _master_seed s on pg_temp.onyx_norm(s.name) = ex.n or ex.n = any (coalesce(s.aliases, '{}'))
)
select c.ex_id, c.library_id
from cand c
where (select count(*) from cand c2 where c2.ex_id = c.ex_id) = 1
  and (select count(*) from cand c3 where c3.library_id = c.library_id) = 1;

-- The row keeps its own name; the library name and aliases become aliases so
-- custom exercises named after either can be matched to it.
update public.global_exercises g
set library_id = s.library_id,
    equipment = s.equipment,
    muscle_group = s.muscle_group,
    aliases = (
      select array_agg(distinct a order by a)
      from unnest(coalesce(s.aliases, '{}') || array[pg_temp.onyx_norm(s.name)]) as a
      where a <> pg_temp.onyx_norm(g.name)
    )
from _ex_match m
join _master_seed s on s.library_id = m.library_id
where g.id = m.ex_id and g.library_id is null;

-- 5. Insert the remaining library exercises as lib_<library id> rows.
insert into public.global_exercises (id, name, category, mechanic, library_id, equipment, muscle_group, aliases)
select s.id, s.name, s.category, s.mechanic, s.library_id, s.equipment, s.muscle_group, s.aliases
from _master_seed s
where not exists (select 1 from public.global_exercises g where g.library_id = s.library_id)
  and not exists (select 1 from public.global_exercises g where g.id = s.id);

-- 6. Assertions: any failure aborts the whole transaction, nothing is kept.
do $$
declare
  seed_count int;
  r record;
begin
  select count(*) into seed_count from _master_seed;

  -- Every pre-existing row is still there with the same id, name, category, mechanic.
  if exists (
    select 1 from onyx_backup.global_exercises_pre_list b
    where not exists (
      select 1 from public.global_exercises g
      where g.id = b.id and g.name is not distinct from b.name
        and g.category is not distinct from b.category and g.mechanic is not distinct from b.mechanic
    )
  ) then
    raise exception 'an existing global_exercises row was removed or changed';
  end if;

  if (select count(*) from public.global_exercises where id like 'ex\_%')
     <> (select count(*) from onyx_backup.global_exercises_pre_list where id like 'ex\_%') then
    raise exception 'the number of ex_* rows changed';
  end if;

  -- Every library exercise has exactly one row.
  if (select count(library_id) from public.global_exercises) <> seed_count then
    raise exception 'expected % rows with a library_id, found %', seed_count,
      (select count(library_id) from public.global_exercises);
  end if;
  if exists (select library_id from public.global_exercises group by library_id having library_id is not null and count(*) > 1) then
    raise exception 'duplicate library_id';
  end if;

  for r in
    select g.id, g.name, g.library_id from public.global_exercises g
    join _ex_match m on m.ex_id = g.id order by g.id
  loop
    raise notice 'matched: % (%) -> %', r.id, r.name, r.library_id;
  end loop;
  for r in
    select id, name from public.global_exercises
    where id like 'ex\_%' and library_id is null order by id
  loop
    raise notice 'unmatched, left as it is: % (%)', r.id, r.name;
  end loop;
end
$$;

commit;

-- Checks to run after the commit (all read-only):
--   select count(*) as total, count(library_id) as with_library_id from public.global_exercises;
--   select count(*) from public.global_exercises where id like 'ex\_%';            -- unchanged from before
--   select id, name, library_id from public.global_exercises where id like 'ex\_%' order by id;
--   select has_column_privilege('authenticated', 'public.global_exercises', 'library_id', 'SELECT');  -- true
--   select has_table_privilege('authenticated', 'public.global_exercises', 'INSERT');                  -- false
--   select polcmd from pg_policy where polrelid = 'public.global_exercises'::regclass;                 -- only r (select)
