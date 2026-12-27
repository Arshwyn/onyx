// Maps Onyx exercise names to ids of the talktofit-3d-exercises library.
//
// Onyx exercise ids cannot be used as the key (defaults are ex_1..ex_15,
// custom exercises get their own ids), so the match is by normalised name.
// Two sources: the small table below for the bundled lifts (always available,
// synchronous) and the full generated catalog (catalog.generated.json, built by
// tools/generate-exercise-catalog.mjs), which is loaded on demand with
// loadExerciseCatalog() so it stays out of the main chunk.
import {
  buildIndex,
  followRedirects,
  lookupName,
  normalizeExerciseName,
  type CatalogIndex,
  type ExerciseOverrides,
  type GeneratedCatalog,
  type GeneratedExercise,
} from './catalogIndex'
import overridesJson from './exercise-overrides.json'

export { normalizeExerciseName }

/** Library ids whose clip files ship in public/exercise-3d/<DATA_VERSION>/. */
export const BUNDLED_IDS = [
  'barbell-bench-press',
  'barbell-squat',
  'barbell-deadlift',
  'barbell-overhead-press',
  'lat-pulldown',
] as const

export type BundledId = (typeof BUNDLED_IDS)[number]

/** Versioned data folder; changed data ships under a new version. */
export const DATA_VERSION = 'v1'
export const DATA_BASE_URL = `/exercise-3d/${DATA_VERSION}`

export const NAME_TO_LIBRARY_ID: Record<string, string> = {
  'bench press': 'barbell-bench-press',
  'barbell bench press': 'barbell-bench-press',
  squat: 'barbell-squat',
  'barbell squat': 'barbell-squat',
  deadlift: 'barbell-deadlift',
  'barbell deadlift': 'barbell-deadlift',
  'overhead press': 'barbell-overhead-press',
  'barbell overhead press': 'barbell-overhead-press',
  'lat pull down': 'lat-pulldown',
  'lat pulldown': 'lat-pulldown',
}

const overrides = overridesJson as ExerciseOverrides

let index: CatalogIndex | null = null
let loading: Promise<void> | null = null

/** Loads the generated catalog (separate lazy chunk). Safe to call repeatedly. */
export function loadExerciseCatalog(): Promise<void> {
  loading ??= import('./catalog.generated.json')
    .then((m) => {
      index = buildIndex(m.default as unknown as GeneratedCatalog, overrides)
    })
    .catch((err) => {
      loading = null
      throw err
    })
  return loading
}

/** True once loadExerciseCatalog() has finished. */
export function isExerciseCatalogLoaded(): boolean {
  return index !== null
}

/**
 * Library id for an exercise name, or null. Before the catalog is loaded only
 * the bundled lifts resolve; afterwards every library exercise does.
 */
export function getLibraryExerciseId(name: string): string | null {
  const key = normalizeExerciseName(name)
  const bundled = NAME_TO_LIBRARY_ID[key]
  if (bundled) return bundled
  return index ? lookupName(index, name) : null
}

/** Maps a stored library id through the redirects of renamed or removed ids. */
export function resolveLibraryId(id: string): string {
  return followRedirects(id, overrides.redirects)
}

/** Catalog entry (muscles, mistakes, equipment) once the catalog is loaded. */
export function getGeneratedEntry(id: string): GeneratedExercise | null {
  return index?.byId.get(resolveLibraryId(id)) ?? null
}

/** True only when the name maps to a library exercise whose clips are bundled. */
export function canShowForm(name: string): boolean {
  const id = getLibraryExerciseId(name)
  return id !== null && (BUNDLED_IDS as readonly string[]).includes(id)
}
