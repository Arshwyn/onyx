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
import {
  FALLBACK_DATA_BASE,
  hasHostedClip,
  hostedBaseFor,
  isHostedDataAvailable,
  loadHostedIndex,
  notifyDataChange,
} from './dataSource'

export { normalizeExerciseName }

/** Library ids whose clip files are baked into the image (the fallback set). */
export const BUNDLED_IDS = [
  'barbell-bench-press',
  'barbell-squat',
  'barbell-deadlift',
  'barbell-overhead-press',
  'lat-pulldown',
] as const

export type BundledId = (typeof BUNDLED_IDS)[number]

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

/**
 * True when the name maps to a library exercise whose clips can be served:
 * any id of the hosted set once its index is known, else the baked lifts.
 * Callers that render this should use useExerciseData() so they update when
 * the index and catalog arrive.
 */
export function canShowForm(name: string): boolean {
  const id = getLibraryExerciseId(name)
  return id !== null && (hasHostedClip(id) || (BUNDLED_IDS as readonly string[]).includes(id))
}

/**
 * Data folder to load a library id's files from: the hosted set when it has
 * the clip, else the baked folder for the five lifts, else null.
 */
export function getDataBaseUrl(libraryId: string): string | null {
  const hostedBase = hostedBaseFor(libraryId)
  if (hostedBase) return hostedBase
  return (BUNDLED_IDS as readonly string[]).includes(libraryId) ? FALLBACK_DATA_BASE : null
}

/**
 * Probes the hosted index and, only when it exists, loads the catalog so every
 * library name resolves. Without the hosted set nothing extra is downloaded.
 */
export async function ensureExerciseData(): Promise<void> {
  await loadHostedIndex()
  if (!isHostedDataAvailable() || isExerciseCatalogLoaded()) return
  try {
    await loadExerciseCatalog()
    notifyDataChange()
  } catch {
    // The catalog chunk could not load (offline): the baked lifts still work.
  }
}
