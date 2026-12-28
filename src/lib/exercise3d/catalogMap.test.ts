import { describe, it, expect } from 'vitest'
import {
  BUNDLED_IDS,
  NAME_TO_LIBRARY_ID,
  canShowForm,
  getLibraryExerciseId,
  normalizeExerciseName,
} from './catalogMap'

describe('normalizeExerciseName', () => {
  it('strips diacritics from precomposed and decomposed names', () => {
    expect(normalizeExerciseName('Développé Couché')).toBe('developpe couche')
    expect(normalizeExerciseName('Développé'.normalize('NFD'))).toBe('developpe')
  })

  it('lowercases, trims and collapses whitespace', () => {
    expect(normalizeExerciseName('  Bench   PRESS ')).toBe('bench press')
  })

  it('strips punctuation and dashes', () => {
    expect(normalizeExerciseName('Lat Pull-Down')).toBe('lat pull down')
    expect(normalizeExerciseName('Barbell (Back) Squat!')).toBe('barbell back squat')
  })
})

describe('getLibraryExerciseId', () => {
  it('matches spelling variants', () => {
    expect(getLibraryExerciseId('Lat Pull Down')).toBe('lat-pulldown')
    expect(getLibraryExerciseId('Lat Pulldown')).toBe('lat-pulldown')
    expect(getLibraryExerciseId('lat pull-down')).toBe('lat-pulldown')
    expect(getLibraryExerciseId('Barbell Bench Press')).toBe('barbell-bench-press')
  })

  it('returns null for unknown or unmatched custom names', () => {
    expect(getLibraryExerciseId('Plank')).toBeNull()
    expect(getLibraryExerciseId('My Custom Bench Thing')).toBeNull()
    expect(getLibraryExerciseId('')).toBeNull()
  })

  it('resolves every table entry to a bundled id', () => {
    for (const id of Object.values(NAME_TO_LIBRARY_ID)) {
      expect(BUNDLED_IDS as readonly string[]).toContain(id)
    }
  })
})

describe('canShowForm', () => {
  it('is true for mapped names and false otherwise', () => {
    expect(canShowForm('Bench Press')).toBe(true)
    expect(canShowForm('Lat Pull Down')).toBe(true)
    expect(canShowForm('Plank')).toBe(false)
  })
})

describe('bundled data', () => {
  // Only the file names are listed; the lazy loaders are never called.
  const clips = Object.keys(import.meta.glob('/public/exercise-3d/v1/clips/*.bin'))

  it.each([...BUNDLED_IDS])('%s has male and female clips on disk', (id) => {
    for (const sex of ['male', 'female']) {
      expect(clips).toContain(`/public/exercise-3d/v1/clips/${id}-${sex}.bin`)
    }
  })
})
