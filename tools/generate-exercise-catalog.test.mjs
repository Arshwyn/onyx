import { describe, expect, it } from 'vitest'
import {
  autoAliases,
  buildCatalog,
  deriveEquipment,
  deriveGroup,
  deriveMechanic,
  normalizeName,
  renderMasterListMigration,
  renderSeedSql,
  serializeCatalog,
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

  it('renders deterministically', () => {
    expect(renderMasterListMigration(catalog, overrides, head, tail)).toBe(renderMasterListMigration(catalog, overrides, head, tail))
  })
})
