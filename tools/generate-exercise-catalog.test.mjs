import { describe, expect, it } from 'vitest'
import {
  autoAliases,
  buildCatalog,
  deriveEquipment,
  deriveGroup,
  deriveMechanic,
  normalizeName,
  renderMasterListMigration,
  mergedAliases,
  renderSeedSql,
  serializeCatalog,
  synonymAliases,
  validateOverrides,
} from './exercise-catalog-lib.mjs'
import { readFileSync } from 'node:fs'
import raw from './fixtures/catalog.sample.json'
import { normalizeExerciseName } from '../src/lib/exercise3d/catalogIndex'

const meta = { commit: 'abc123', catalogSha256: 'f'.repeat(64) }

describe('normalizeName', () => {
  it('matches the app normaliser', () => {
    for (const n of ['  Bench   PRESS ', 'Lat Pull-Down', 'Barbell (Back) Squat!', 'World’s Greatest Stretch', '']) {
      expect(normalizeName(n)).toBe(normalizeExerciseName(n))
    }
  })
})

describe('derivations', () => {
  it('derives equipment from the name, bodyweight by default', () => {
    expect(deriveEquipment('Barbell Bench Press')).toBe('Barbell')
    expect(deriveEquipment('Smith Machine Squat')).toBe('Smith machine')
    expect(deriveEquipment('Banded Row')).toBe('Band')
    expect(deriveEquipment('Push-Up')).toBe('Bodyweight')
  })

  it('derives a group and a mechanic from the muscles', () => {
    const m = [{ name: 'Lats', share: 1 }, { name: 'Biceps', share: 0.6 }]
    expect(deriveGroup(m)).toBe('Back')
    expect(deriveGroup([{ name: 'Mystery', share: 1 }])).toBe('Other')
    expect(deriveMechanic(m)).toBe('compound')
    expect(deriveMechanic([{ name: 'Biceps', share: 1 }, { name: 'Forearms', share: 0.3 }])).toBe('isolation')
  })

  it('adds joined and split spellings', () => {
    expect(autoAliases('Lat Pulldown')).toEqual(['lat pull down'])
    expect(autoAliases('Push Up')).toEqual(['pushup'])
    expect(autoAliases('Bicep Curl')).toEqual([])
  })
})

describe('buildCatalog', () => {
  const overrides = { synonyms: { 'lat pull down': 'lat-pulldown' }, redirects: { 'old-curl': 'dumbbell-curl' } }

  it('is deterministic and sorted by id', () => {
    const a = serializeCatalog(buildCatalog(raw, { ...meta, overrides }))
    const b = serializeCatalog(buildCatalog([...raw].reverse(), { ...meta, overrides }))
    expect(a).toBe(b)
    const parsed = JSON.parse(a)
    const ids = parsed.exercises.map((e) => e.id)
    expect(ids).toEqual([...ids].sort())
    expect(parsed.source).toEqual({ repo: 'talktofit-3d-exercises', ...meta, count: raw.length })
  })

  it('keeps the fields the app uses and drops clip data', () => {
    const e = buildCatalog(raw, meta).exercises.find((x) => x.id === 'lat-pulldown')
    expect(Object.keys(e)).toEqual(['id', 'name', 'group', 'equipment', 'aliases', 'muscles', 'mistakes'])
    expect(e.muscles[0]).toEqual(['Lats', 1])
    expect(e.aliases).toEqual(['lat pull down'])
  })

  it('drops an alias that is another exercise name', () => {
    // "push up" is the alias of Push-Up's neighbours but is the name of push-up itself.
    const byId = Object.fromEntries(buildCatalog(raw, meta).exercises.map((e) => [e.id, e]))
    expect(byId['pushup-hold'].aliases).toEqual(['push up hold'])
    expect(byId['wide-push-up'].aliases).toEqual(['wide pushup'])
  })

  it('rejects duplicate ids and duplicate names', () => {
    expect(() => buildCatalog([raw[0], raw[0]], meta)).toThrow(/Duplicate library id/)
    expect(() => buildCatalog([raw[0], { ...raw[1], name: 'lat  pulldown' }], meta)).toThrow(/share the name/)
    expect(() => buildCatalog([], meta)).toThrow()
  })

  it('rejects overrides that point at unknown ids', () => {
    expect(() => buildCatalog(raw, { ...meta, overrides: { synonyms: { x: 'nope' } } })).toThrow(/unknown id/)
    expect(() => validateOverrides({ redirects: { 'push-up': 'wide-push-up' } }, ['push-up', 'wide-push-up'])).toThrow(/still exists/)
    expect(() => validateOverrides({ synonyms: { 'Not Normal': 'push-up' } }, ['push-up'])).toThrow(/not normalised/)
  })
})

describe('override synonyms as aliases', () => {
  const overrides = { synonyms: { 'pull down machine': 'lat-pulldown', 'push up': 'push-up' }, redirects: {} }

  it('merges synonyms into the catalog aliases, deduplicated, sorted, without the own name', () => {
    const byId = Object.fromEntries(buildCatalog(raw, { ...meta, overrides }).exercises.map((e) => [e.id, e]))
    expect(byId['lat-pulldown'].aliases).toEqual(['lat pull down', 'pull down machine'])
    expect(byId['push-up'].aliases).toEqual(['pushup'])
    expect(synonymAliases({ id: 'x', name: 'Dead Bug' }, { synonyms: { deadbug: 'x', 'dead bug': 'x', other: 'y' } })).toEqual(['deadbug'])
    expect(mergedAliases({ id: 'x', name: 'X', aliases: ['b', 'a'] }, { synonyms: { a: 'x', c: 'x' } })).toEqual(['a', 'b', 'c'])
  })

  it('keeps ids, names and the entry count', () => {
    const plain = buildCatalog(raw, meta).exercises
    const withSyn = buildCatalog(raw, { ...meta, overrides }).exercises
    expect(withSyn.map((e) => [e.id, e.name])).toEqual(plain.map((e) => [e.id, e.name]))
  })

  it('rejects a synonym that is the name of, or an alias of, another exercise', () => {
    expect(() => buildCatalog(raw, { ...meta, overrides: { synonyms: { 'push up': 'lat-pulldown' } } })).toThrow(/is the name of push-up/)
    expect(() => buildCatalog(raw, { ...meta, overrides: { synonyms: { pushup: 'lat-pulldown' } } })).toThrow(/already an alias of push-up/)
  })
})

describe('renderSeedSql', () => {
  it('writes one escaped row per exercise with merged aliases', () => {
    const overrides = { synonyms: { 'pulldown machine': 'lat-pulldown' }, redirects: {} }
    const catalog = buildCatalog(raw, { ...meta, overrides })
    catalog.exercises.find((e) => e.id === 'lat-pulldown').name = "Lat Pull'down"
    const sql = renderSeedSql(catalog, overrides)
    expect(sql.match(/^ {2}\('lib_/gm)).toHaveLength(raw.length)
    expect(sql).toContain("'lib_lat-pulldown', 'Lat Pull''down'")
    expect(sql).toContain("array['lat pull down', 'pulldown machine']::text[]")
    expect(sql).toContain('on conflict (id) do nothing;')
    expect(renderSeedSql(catalog, overrides)).toBe(sql)
  })
})

describe('renderSeedSql options', () => {
  it('can target a staging table without the conflict clause', () => {
    const catalog = buildCatalog(raw, meta)
    const sql = renderSeedSql(catalog, {}, { target: '_stage', onConflict: false })
    expect(sql).toContain('insert into _stage (id, name')
    expect(sql).not.toContain('on conflict')
    expect(sql.trimEnd().endsWith(');')).toBe(true)
  })
})

describe('master list migration (migration A)', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const head = read('./sql/master-list.head.sql')
  const tail = read('./sql/master-list.tail.sql')
  const committed = read('../supabase/migrations/202612280000_master_exercise_list.sql')
  const catalog = JSON.parse(read('../src/lib/exercise3d/catalog.generated.json'))
  const overrides = JSON.parse(read('../src/lib/exercise3d/exercise-overrides.json'))

  it('the committed file is exactly what the generator produces from the committed catalog', () => {
    expect(renderMasterListMigration(catalog, overrides, head, tail)).toBe(committed)
  })

  it('stages one row per library exercise, 680 in total', () => {
    expect(catalog.exercises).toHaveLength(680)
    expect(committed.match(/^ {2}\('lib_/gm)).toHaveLength(680)
  })

  it('is additive: no delete, drop, truncate, grant, revoke on public tables or policy changes', () => {
    const code = committed.replace(/^--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''").replace(/on commit drop/g, '')
    expect(code).not.toMatch(/\b(delete|truncate|drop|grant|create policy|alter policy|disable row level security)\b/i)
    // Only the backup schema gets revoke statements.
    for (const m of code.matchAll(/\brevoke\b[^;]*;/gi)) expect(m[0]).toMatch(/onyx_backup/)
    expect((code.match(/\bbegin;/g) ?? []).length).toBe(1)
    expect((code.match(/\bcommit;/g) ?? []).length).toBe(1)
  })

  it('never updates existing names, categories or mechanics', () => {
    const update = committed.slice(committed.indexOf('update public.global_exercises'), committed.indexOf('-- 5.'))
    expect(update).not.toMatch(/\b(name|category|mechanic)\s*=/)
    expect(update).toMatch(/library_id\s*=/)
  })

  it('seeds the override synonyms as aliases of their library exercise', () => {
    const rows = new Map(
      [...committed.matchAll(/^ {2}\('lib_([^']+)', .*?(null|array\[(.*?)\]::text\[\])\)[,;]?$/gm)].map((m) => [
        m[1],
        m[3] ? [...m[3].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1]) : [],
      ]),
    )
    for (const [syn, id] of Object.entries(overrides.synonyms)) {
      const e = catalog.exercises.find((x) => x.id === id)
      if (normalizeName(e.name) === syn) continue
      expect(e.aliases, `${syn} in the catalog`).toContain(syn)
      expect(rows.get(id), `${syn} in the seed`).toContain(syn)
    }
    for (const e of catalog.exercises) expect(rows.get(e.id) ?? [], e.id).toEqual(e.aliases)
  })

  it('has no alias that is another library exercise name or alias', () => {
    const owner = new Map()
    for (const e of catalog.exercises) owner.set(normalizeName(e.name), e.id)
    for (const e of catalog.exercises) {
      for (const a of e.aliases) {
        expect(owner.has(a) && owner.get(a) !== e.id, `${a} is another name`).toBe(false)
        expect(owner.get(a) === undefined || owner.get(a) === e.id).toBe(true)
        owner.set(a, e.id)
      }
    }
  })

  it('claims the seven original ex_* rows plus the eight short default names (the back-fill rule)', () => {
    // Mirrors _ex_match in the migration: one library candidate per ex_* row, one ex_* row per library exercise.
    const globals = ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press', 'Dips', 'Lateral Raise', 'Leg Press', 'Dumbbell Row', 'Lunges', 'Pull Up', 'Bicep Curl', 'Tricep Extension', 'Leg Curl', 'Calf Raise', 'Face Pull']
    const cand = []
    for (const g of globals) {
      for (const e of catalog.exercises) {
        if (normalizeName(e.name) === normalizeName(g) || e.aliases.includes(normalizeName(g))) cand.push([g, e.id])
      }
    }
    const claimed = cand.filter(([g, l]) => cand.filter((c) => c[0] === g).length === 1 && cand.filter((c) => c[1] === l).length === 1)
    expect(claimed).toEqual([
      ['Squat', 'barbell-squat'],
      ['Bench Press', 'barbell-bench-press'],
      ['Deadlift', 'barbell-deadlift'],
      ['Overhead Press', 'barbell-overhead-press'],
      ['Dips', 'parallel-bar-dips'],
      ['Lateral Raise', 'dumbbell-lateral-raise'],
      ['Leg Press', 'machine-leg-press'],
      ['Dumbbell Row', 'dumbbell-row-unilateral'],
      ['Lunges', 'dumbbell-alternating-forward-lunge'],
      ['Pull Up', 'pull-ups'],
      ['Bicep Curl', 'dumbbell-curl'],
      ['Tricep Extension', 'cable-rope-pushdown'],
      ['Leg Curl', 'seated-leg-curl'],
      ['Calf Raise', 'machine-seated-calf-raise'],
      ['Face Pull', 'cable-rope-face-pulls'],
    ])
  })

  it('renders deterministically', () => {
    expect(renderMasterListMigration(catalog, overrides, head, tail)).toBe(renderMasterListMigration(catalog, overrides, head, tail))
  })
})

describe('retire default exercises migration (migration C)', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
  const sql = read('../supabase/migrations/202612290000_retire_default_exercises.sql')
  const down = read('../supabase/rollbacks/202612290000_retire_default_exercises.down.sql')
  const migrationA = read('../supabase/migrations/202612280000_master_exercise_list.sql')
  const catalog = JSON.parse(read('../src/lib/exercise3d/catalog.generated.json'))
  const overrides = JSON.parse(read('../src/lib/exercise3d/exercise-overrides.json'))
  const code = (text) => text.replace(/^--.*$/gm, '')

  const seedRows = (sql.match(/^ {2}\('lib_[^\n]*$/gm) ?? []).slice(0, 15)
  const explicit = [...sql.matchAll(/^ {2}\('(ex_\d+)', '([^']+)', '([^']+)'\)[,;]$/gm)].map((m) => [m[1], m[2], m[3]])

  it('embeds the 15 target rows exactly as the generator renders them from the committed catalog', () => {
    const ids = seedRows.map((r) => /^ {2}\('lib_([^']+)'/.exec(r)[1])
    expect(ids).toHaveLength(15)
    const rendered = renderSeedSql({ ...catalog, exercises: catalog.exercises.filter((e) => ids.includes(e.id)) }, overrides, { target: '_retire_seed', onConflict: false })
      .split('\n')
      .filter((l) => l.startsWith('  (\'lib_'))
    expect(rendered).toHaveLength(15)
    expect(seedRows.map((r) => r.replace(/[,;]$/, ''))).toEqual(rendered.map((r) => r.replace(/[,;]$/, '')))
  })

  it('lists all 15 defaults; the eight short names are aliases of their targets (the back-fill rule)', async () => {
    const { LEGACY_EXERCISE_IDS } = await import('../src/lib/legacyExerciseIds.ts')
    expect(Object.fromEntries(explicit.map(([id, , lib]) => [id, `lib_${lib}`]))).toEqual(LEGACY_EXERCISE_IDS)
    expect(explicit.filter(([id]) => ['ex_5', 'ex_6', 'ex_7', 'ex_10', 'ex_11', 'ex_13', 'ex_14', 'ex_15'].includes(id))).toEqual([
      ['ex_5', 'Dumbbell Row', 'dumbbell-row-unilateral'],
      ['ex_6', 'Lunges', 'dumbbell-alternating-forward-lunge'],
      ['ex_7', 'Pull Up', 'pull-ups'],
      ['ex_10', 'Bicep Curl', 'dumbbell-curl'],
      ['ex_11', 'Tricep Extension', 'cable-rope-pushdown'],
      ['ex_13', 'Leg Curl', 'seated-leg-curl'],
      ['ex_14', 'Calf Raise', 'machine-seated-calf-raise'],
      ['ex_15', 'Face Pull', 'cable-rope-face-pulls'],
    ])
    for (const [, name, id] of explicit) {
      const e = catalog.exercises.find((x) => x.id === id)
      expect(e, id).toBeDefined()
      const n = normalizeName(name)
      expect(normalizeName(e.name) === n || mergedAliases(e, overrides).includes(n), `${name} names ${id}`).toBe(true)
      expect(migrationA).toContain(`'lib_${id}'`)
    }
  })

  it('runs in one transaction that ends with the assertions and then commits', () => {
    const body = code(sql)
    expect(body.match(/^begin;$/gm)).toHaveLength(1)
    expect(body.match(/^commit;$/gm)).toHaveLength(1)
    expect(body.indexOf('an ex_* row is left in global_exercises')).toBeGreaterThan(0)
    expect(body.indexOf('commit;')).toBeGreaterThan(body.indexOf('an ex_* row is left in global_exercises'))
    expect(body).toMatch(/lock table public\.global_exercises, public\.workout_logs, public\.routines/)
  })

  it('backs up before it changes anything', () => {
    const body = code(sql)
    const backup = body.indexOf('create table if not exists onyx_backup.global_exercises_pre_retire')
    for (const stmt of ['update public.workout_logs', 'update public.routines', 'update public.exercise_merges', 'delete from public.global_exercises', 'update public.global_exercises']) {
      expect(body.indexOf(stmt), stmt).toBeGreaterThan(backup)
    }
  })

  it('never touches user tables other than re-pointing exercise ids, and leaves grants and policies alone', () => {
    const body = code(sql).replace(/'(?:[^']|'')*'/g, "''")
    expect(body).not.toMatch(/\b(truncate|create policy|alter policy|disable row level security)\b/i)
    expect(body).not.toMatch(/delete from public\.(workout_logs|routines|exercise_merges|custom_exercises)/i)
    expect(body).not.toMatch(/\bgrant\b/i)
  })

  it('every target of the app compatibility table is one of the seeded library rows, and the rollback mirrors the tables', async () => {
    const { LEGACY_EXERCISE_IDS } = await import('../src/lib/legacyExerciseIds.ts')
    const seedIds = seedRows.map((r) => /^ {2}\('(lib_[^']+)'/.exec(r)[1])
    expect(Object.values(LEGACY_EXERCISE_IDS).sort()).toEqual([...seedIds].sort())
    for (const t of ['retired_exercise_ids', 'retire_log_changes', 'retire_routine_changes', 'retire_merge_changes', 'global_exercises_pre_retire']) {
      expect(sql).toContain(`onyx_backup.${t}`)
      expect(down).toContain(`onyx_backup.${t}`)
    }
  })
})
