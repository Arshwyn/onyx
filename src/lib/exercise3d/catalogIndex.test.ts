import { describe, it, expect } from 'vitest'
import {
  buildIndex,
  followRedirects,
  lookupName,
  type GeneratedCatalog,
  type GeneratedExercise,
} from './catalogIndex'

const ex = (id: string, name: string, aliases: string[] = []): GeneratedExercise => ({
  id,
  name,
  group: 'Back',
  equipment: 'Cable',
  aliases,
  muscles: [['Lats', 1]],
  mistakes: [],
})

const catalog: GeneratedCatalog = {
  source: { repo: 'fixture', commit: 'abc', catalogSha256: 'x', count: 3 },
  exercises: [
    ex('lat-pulldown', 'Lat Pulldown', ['lat pull down']),
    ex('barbell-bench-press', 'Barbell Bench Press'),
    ex('wide-grip-lat-pulldown', 'Wide-Grip Lat Pulldown'),
  ],
}

const overrides = {
  synonyms: { 'bench press': 'barbell-bench-press', 'wide pulldown': 'old-wide-pulldown' },
  redirects: { 'old-wide-pulldown': 'wide-grip-lat-pulldown' },
}

describe('buildIndex and lookupName', () => {
  const index = buildIndex(catalog, overrides)

  it('resolves names, aliases and synonyms regardless of case and punctuation', () => {
    expect(lookupName(index, 'Lat Pull Down')).toBe('lat-pulldown')
    expect(lookupName(index, 'LAT-PULLDOWN')).toBe('lat-pulldown')
    expect(lookupName(index, 'Barbell Bench Press')).toBe('barbell-bench-press')
    expect(lookupName(index, 'Bench Press')).toBe('barbell-bench-press')
  })

  it('returns null for unknown or empty names', () => {
    expect(lookupName(index, 'Plank')).toBeNull()
    expect(lookupName(index, '')).toBeNull()
  })

  it('resolves a renamed id through the redirects', () => {
    expect(lookupName(index, 'Wide Pulldown')).toBe('wide-grip-lat-pulldown')
    expect(followRedirects('old-wide-pulldown', overrides.redirects)).toBe('wide-grip-lat-pulldown')
    expect(followRedirects('lat-pulldown', overrides.redirects)).toBe('lat-pulldown')
  })

  it('lets a synonym win over a catalog name and ignores targets that do not exist', () => {
    const idx = buildIndex(catalog, {
      synonyms: { 'lat pulldown': 'wide-grip-lat-pulldown', ghost: 'missing-id' },
      redirects: {},
    })
    expect(lookupName(idx, 'Lat Pulldown')).toBe('wide-grip-lat-pulldown')
    expect(lookupName(idx, 'ghost')).toBeNull()
  })

  it('does not hang on a redirect cycle', () => {
    expect(typeof followRedirects('a', { a: 'b', b: 'a' })).toBe('string')
  })
})
