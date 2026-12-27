// Maps Onyx exercise names to ids of the talktofit-3d-exercises library.
//
// This hand-written table is the stand-in for a generated name-to-id table
// built from the library's catalog.json. Onyx exercise ids cannot be used as
// the key (defaults are ex_1..ex_15, custom exercises get their own ids), so
// the match is by normalised name.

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

/** Lowercase, trim, drop punctuation and dashes, collapse whitespace. */
export function normalizeExerciseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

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

export function getLibraryExerciseId(name: string): string | null {
  return NAME_TO_LIBRARY_ID[normalizeExerciseName(name)] ?? null
}

/** True only when the name maps to a library exercise whose clips are bundled. */
export function canShowForm(name: string): boolean {
  const id = getLibraryExerciseId(name)
  return id !== null && (BUNDLED_IDS as readonly string[]).includes(id)
}
