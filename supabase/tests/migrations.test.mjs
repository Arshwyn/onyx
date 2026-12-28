// @vitest-environment node
// Runs the real migration and rollback files against a throwaway in-process
// Postgres (PGlite) with made-up data. The base schema below stands in for the
// one each Supabase project creates itself (see the README).
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const migrationsDir = new URL('../migrations/', import.meta.url)
const rollbacksDir = new URL('../rollbacks/', import.meta.url)
const MIGRATIONS = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()
const sqlFile = (dir, name) => readFileSync(new URL(name, dir), 'utf8')
const migration = (prefix) => sqlFile(migrationsDir, MIGRATIONS.find((f) => f.startsWith(prefix)))
const rollback = (prefix) => sqlFile(rollbacksDir, MIGRATIONS.find((f) => f.startsWith(prefix)).replace('.sql', '.down.sql'))

const ALICE = '00000000-0000-4000-8000-00000000000a'
const BOB = '00000000-0000-4000-8000-00000000000b'
const TARGET = 'lib_pull-ups'

const BASE = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

create table public.global_exercises (id text primary key, name text, category text, mechanic text);
create table public.custom_exercises (id bigint generated always as identity primary key, user_id uuid not null, name text, category text, mechanic text);
create table public.routines (id bigint generated always as identity primary key, user_id uuid not null, name text, exercises jsonb);
create table public.workout_logs (id bigint generated always as identity primary key, user_id uuid not null, date date, exercise_id text, sets jsonb);
create table public.daily_overrides (user_id uuid not null, date date not null, routine_id bigint not null, primary key (user_id, date));

alter table public.global_exercises enable row level security;
create policy read_all on public.global_exercises for select to authenticated using (true);
do $$
declare t text;
begin
  foreach t in array array['custom_exercises', 'routines', 'workout_logs', 'daily_overrides'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;
-- As in the README: no table-wide UPDATE on custom exercises.
revoke update on public.custom_exercises from anon, authenticated;

insert into public.global_exercises (id, name, category, mechanic) values ('ex_1', 'Squat', 'Legs', 'compound'), ('ex_7', 'Pull Up', 'Back', 'compound');
`

let migrated
let db

const rows = async (sql, params) => (await db.query(sql, params)).rows
const one = async (sql, params) => (await rows(sql, params))[0]
async function as(uid, fn) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${uid}', false)`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false)`)
  }
}

const addCustom = async (uid, name) =>
  String((await one('insert into public.custom_exercises (user_id, name) values ($1, $2) returning id', [uid, name])).id)
const addRoutine = async (uid, exercises) =>
  (await one('insert into public.routines (user_id, name, exercises) values ($1, $2, $3) returning id', [uid, 'R', JSON.stringify(exercises)])).id
const exercisesOf = async (id) => (await one('select exercises from public.routines where id = $1', [id])).exercises
const save = (id, exercises) => db.query('update public.routines set exercises = $2 where id = $1', [id, JSON.stringify(exercises)])
const merge = (uid, custom, target = TARGET) =>
  as(uid, async () => (await one('select public.merge_custom_exercise($1, $2) as r', [custom, target])).r)
const unmerge = (uid, id) => as(uid, async () => (await one('select public.unmerge_custom_exercise($1) as r', [id])).r)
const can = async (privilege, table) =>
  (await one(`select has_table_privilege('authenticated', $1, $2) as ok`, [table, privilege])).ok

beforeAll(async () => {
  migrated = new PGlite()
  await migrated.exec(BASE)
  for (const file of MIGRATIONS) await migrated.exec(sqlFile(migrationsDir, file))
}, 60000)
afterAll(() => migrated.close())
beforeEach(async () => {
  db = await migrated.clone()
}, 30000)
afterEach(() => db.close())

describe('migrations', () => {
  it('can all be applied a second time where they say so', async () => {
    await db.exec(migration('202612310000'))
    await db.exec(migration('202612310001'))
  })

  it('roll back newest first', async () => {
    for (const file of [...MIGRATIONS].reverse()) {
      if (file.startsWith('202610300000')) continue // has no rollback file
      await db.exec(sqlFile(rollbacksDir, file.replace('.sql', '.down.sql')))
    }
    expect(await rows('select id from public.global_exercises order by id')).toEqual([{ id: 'ex_1' }, { id: 'ex_7' }])
  })
})

describe('merge and unmerge', () => {
  it('moves logs and routine entries and puts them back', async () => {
    const custom = await addCustom(ALICE, 'Pullups')
    await db.query('insert into public.workout_logs (user_id, exercise_id) values ($1, $2)', [ALICE, custom])
    const routine = await addRoutine(ALICE, [{ id: custom, sets: 3 }, custom, 'other'])

    const report = await merge(ALICE, custom)
    expect(report).toMatchObject({ repointed_logs: 1, repointed_routines: 1, hidden: true })
    expect((await exercisesOf(routine)).map((e) => e.id ?? e)).toEqual([TARGET, TARGET, 'other'])

    await unmerge(ALICE, report.merge_id)
    expect(await exercisesOf(routine)).toEqual([{ id: custom, sets: 3 }, custom, 'other'])
    expect(await one('select exercise_id from public.workout_logs')).toEqual({ exercise_id: custom })
  })

  it("never touches another user's rows", async () => {
    const custom = await addCustom(ALICE, 'Pullups')
    const bobs = await addRoutine(BOB, [{ id: custom }])
    await db.query('insert into public.workout_logs (user_id, exercise_id) values ($1, $2)', [BOB, custom])
    await expect(merge(BOB, custom)).rejects.toThrow(/not found/)
    const { merge_id } = await merge(ALICE, custom)
    expect(await exercisesOf(bobs)).toEqual([{ id: custom }])
    expect(await one('select exercise_id from public.workout_logs')).toEqual({ exercise_id: custom })
    await expect(unmerge(BOB, merge_id)).rejects.toThrow(/not found/)
  })

  it('keeps the second custom entry, visible, where the routine already holds the target', async () => {
    const custom = await addCustom(ALICE, 'Pullups')
    const routine = await addRoutine(ALICE, [{ id: TARGET }, { id: custom }])
    expect(await merge(ALICE, custom)).toMatchObject({ skipped_routines: [routine], hidden: false })
    expect(await exercisesOf(routine)).toEqual([{ id: TARGET }, { id: custom }])
    expect(await one('select library_id from public.custom_exercises')).toEqual({ library_id: null })
  })
})

describe('unmerge finds the merged entry', () => {
  async function merged(entry = { sets: 3, reps: 8 }) {
    const custom = await addCustom(ALICE, 'Pullups')
    const routine = await addRoutine(ALICE, [{ id: 'other' }, { id: custom, ...entry }])
    const { merge_id } = await merge(ALICE, custom)
    const [, marked] = await exercisesOf(routine)
    return { custom, routine, merge_id, marked }
  }

  it('after an entry is inserted at its position and its sets are edited', async () => {
    const { custom, routine, merge_id, marked } = await merged()
    expect(marked.mergeMark).toEqual(expect.any(String))
    const added = { id: TARGET, sets: 3, reps: 8 }
    await save(routine, [{ id: 'other' }, added, { ...marked, sets: 5 }])
    await unmerge(ALICE, merge_id)
    expect(await exercisesOf(routine)).toEqual([{ id: 'other' }, added, { id: custom, sets: 5, reps: 8 }])
  })

  it('falls back to the other fields when the mark was dropped', async () => {
    const { custom, routine, merge_id } = await merged()
    await save(routine, [{ id: TARGET, sets: 1, reps: 1 }, { id: TARGET, sets: 3, reps: 8 }])
    await unmerge(ALICE, merge_id)
    expect(await exercisesOf(routine)).toEqual([{ id: TARGET, sets: 1, reps: 1 }, { id: custom, sets: 3, reps: 8 }])
  })

  it('handles a merge recorded before marks existed', async () => {
    await db.exec(rollback('202612310001'))
    const { custom, routine, merge_id, marked } = await merged()
    expect(marked.mergeMark).toBeUndefined()
    await db.exec(migration('202612310001'))
    await unmerge(ALICE, merge_id)
    expect((await exercisesOf(routine))[1]).toEqual({ id: custom, sets: 3, reps: 8 })
  })
})

describe('write restrictions', () => {
  it('accepts only master list library ids on custom exercises', async () => {
    const custom = await addCustom(ALICE, 'Pullups')
    const set = (value) => as(ALICE, () => db.query('update public.custom_exercises set library_id = $1 where id = $2', [value, custom]))
    await expect(set('made-up')).rejects.toThrow(/unknown library id/)
    await expect(
      as(ALICE, () => db.query(`insert into public.custom_exercises (user_id, name, library_id) values ($1, 'x', 'made-up')`, [ALICE])),
    ).rejects.toThrow(/unknown library id/)
    await set('pull-ups')
    await set(null)
  })

  it('refuses to apply over an unknown library id, changing nothing', async () => {
    await db.exec(rollback('202612310000'))
    await db.query(`insert into public.custom_exercises (user_id, name, library_id) values ($1, 'x', 'made-up')`, [ALICE])
    await expect(db.exec(migration('202612310000'))).rejects.toThrow(/nothing was changed/)
    await db.exec('rollback')
    expect(await can('INSERT', 'public.global_exercises')).toBe(true)
  })

  it('leaves users only SELECT on the master list', async () => {
    for (const p of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) expect(await can(p, 'public.global_exercises')).toBe(false)
    expect(await can('SELECT', 'public.global_exercises')).toBe(true)
    await db.exec(rollback('202612310000'))
    expect(await can('INSERT', 'public.global_exercises')).toBe(true)
  })

  it('lets only the merge function write the ledger', async () => {
    const insert = () =>
      as(ALICE, () =>
        db.query(`insert into public.exercise_merges (custom_exercise_id, custom_exercise_name, library_exercise_id, library_id) values ('1', 'x', 'y', 'z')`),
      )
    await expect(insert()).rejects.toThrow(/permission denied/)
    await db.exec(rollback('202612310001'))
    await insert()
  })
})
