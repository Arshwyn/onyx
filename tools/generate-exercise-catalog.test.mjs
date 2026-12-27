import { describe, expect, it } from 'vitest'
import {
  autoAliases,
  buildCatalog,
  deriveEquipment,
  deriveGroup,
  deriveMechanic,
  normalizeName,
  renderSeedSql,
  serializeCatalog,
  validateOverrides,
} from './exercise-catalog-lib.mjs'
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
