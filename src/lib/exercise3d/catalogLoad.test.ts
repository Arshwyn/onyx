import { describe, it, expect } from 'vitest'
import generated from './catalog.generated.json'
import overrides from './exercise-overrides.json'
import pin from '../../../tools/exercise-library.json'
import notices from '../../../THIRD-PARTY-NOTICES.md?raw'
import {
  BUNDLED_IDS,
  NAME_TO_LIBRARY_ID,
  canShowForm,
  getGeneratedEntry,
  getLibraryExerciseId,
  isExerciseCatalogLoaded,
  loadExerciseCatalog,
  resolveLibraryId,
} from './catalogMap'

// Reads the committed generated file only; the real library is never needed.
// Staleness against the library itself is checked by
// `node tools/generate-exercise-catalog.mjs <checkout> --check`.
describe('committed generated catalog', () => {
  const ids = generated.exercises.map((e) => e.id)

  it('records the pinned commit and holds all 680 entries', () => {
    expect(generated.source.commit).toBe(pin.commit)
    expect(generated.source.count).toBe(680)
    expect(generated.exercises).toHaveLength(680)
    expect(generated.source.catalogSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('uses the same commit as the third-party notices', () => {
    expect(notices).toContain(`commit \`${pin.commit.slice(0, 8)}\``)
  })

  it('has unique, sorted ids and no clip data', () => {
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual([...ids].sort())
    for (const e of generated.exercises) {
      expect(Object.keys(e).sort()).toEqual(['aliases', 'equipment', 'group', 'id', 'mistakes', 'muscles', 'name'])
    }
  })

  it('has overrides that point at existing ids', () => {
    for (const id of Object.values(overrides.synonyms)) expect(ids).toContain(id)
    for (const [from, to] of Object.entries(overrides.redirects)) {
      expect(ids).not.toContain(from)
      expect(ids).toContain(to)
    }
  })

  it('stays small enough to be loaded on demand (under 400 kB)', () => {
    expect(JSON.stringify(generated).length).toBeLessThan(400_000)
  })
})

describe('getLibraryExerciseId before and after loading the catalog', () => {
  it('resolves only the bundled lifts before loading', () => {
    expect(isExerciseCatalogLoaded()).toBe(false)
    expect(getLibraryExerciseId('Bench Press')).toBe('barbell-bench-press')
    expect(getLibraryExerciseId('Dumbbell Curl')).toBeNull()
  })

  it('resolves every library exercise once loaded and keeps the five lifts unchanged', async () => {
    await loadExerciseCatalog()
    expect(isExerciseCatalogLoaded()).toBe(true)
    expect(getLibraryExerciseId('Lat Pull Down')).toBe('lat-pulldown')
    expect(getLibraryExerciseId('Barbell Bench Press')).toBe('barbell-bench-press')
    expect(getLibraryExerciseId('Bench Press')).toBe('barbell-bench-press')
    expect(getLibraryExerciseId('Dumbbell Bench Press')).toBe('dumbbell-bench-press')
    expect(getLibraryExerciseId('Definitely Not An Exercise')).toBeNull()
    for (const [name, id] of Object.entries(NAME_TO_LIBRARY_ID)) {
      expect(getLibraryExerciseId(name)).toBe(id)
    }
  })

  it('resolves the short names of the built-in default exercises', async () => {
    await loadExerciseCatalog()
    const defaults: Record<string, string> = {
      'Pull Up': 'pull-ups',
      'Leg Curl': 'seated-leg-curl',
      'Face Pull': 'cable-rope-face-pulls',
      'Calf Raise': 'machine-seated-calf-raise',
      'Bicep Curl': 'dumbbell-curl',
      'Dumbbell Row': 'dumbbell-row-unilateral',
      Lunges: 'dumbbell-alternating-forward-lunge',
      'Tricep Extension': 'cable-rope-pushdown',
    }
    for (const [name, id] of Object.entries(defaults)) expect(getLibraryExerciseId(name)).toBe(id)
  })

  it('every generated exercise resolves by its own name', () => {
    for (const e of generated.exercises) expect(getLibraryExerciseId(e.name)).toBe(e.id)
  })

  it('still gates Exercise Guide on the bundled clips only', () => {
    expect(canShowForm('Bench Press')).toBe(true)
    expect(canShowForm('Dumbbell Bench Press')).toBe(false)
    for (const id of BUNDLED_IDS) expect(getGeneratedEntry(id)?.id).toBe(id)
  })

  it('passes unknown ids through the redirect resolver unchanged', () => {
    expect(resolveLibraryId('lat-pulldown')).toBe('lat-pulldown')
    expect(getGeneratedEntry('no-such-id')).toBeNull()
  })
})
